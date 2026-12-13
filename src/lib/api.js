import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { S, persist, toast } from './store.svelte.js';
import { t } from './i18n.js';
import { buzz, speak } from './notify.js';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';

const RPC_TIMEOUT = 15000;

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
  db: { timeout: RPC_TIMEOUT },
  realtime: { params: { eventsPerSecond: 20 } }
});

// A request on a dying 4G link can hang forever. Never wait longer than RPC_TIMEOUT
// (the fetch abort above may not reach the native HTTP layer, so race it as well).
export async function rpc(fn, args = {}) {
  let to;
  const timeout = new Promise((_, reject) => { to = setTimeout(() => reject(new Error('network timeout')), RPC_TIMEOUT + 1000); });
  try {
    const { data, error } = await Promise.race([sb.rpc(fn, args), timeout]);
    if (error) throw new Error(error.message);
    return data;
  } finally { clearTimeout(to); }
}

// ---------- lobby ----------
export const nearby = (lat, lng, km = 15) => rpc('volkov_nearby', { p_lat: lat, p_lng: lng, p_km: km });
export const gameInfo = (code) => rpc('volkov_game_info', { p_code: code });
export const createGame = (a) => rpc('volkov_create_game', {
  p_name: a.name, p_lat: a.lat ?? null, p_lng: a.lng ?? null, p_faction: a.faction, p_color: a.color, p_codeword: a.codeword
});
export const addFaction = (a) => rpc('volkov_add_faction', { p_code: a.code, p_name: a.name, p_color: a.color, p_codeword: a.codeword });
export const joinFaction = (factionId, codeword) => rpc('volkov_join', { p_faction_id: factionId, p_codeword: codeword });

/** After create/join: register the player and store the session. */
export async function enter(token) {
  const p = S.profile;
  const prev = S.session?.token === token ? S.session.player_id : null;
  const r = await rpc('volkov_hello', { p_token: token, p_player: prev, p_name: p.name, p_squad: p.squad, p_role: p.role });
  S.session = { token, player_id: r.player_id, faction: r.faction, game: r.game };
  S.players = {}; S.events = {}; S.unread = 0;
  rememberTeam();
  persist();
  return S.session;
}

/** Remember this phone's team setup so the next game is one tap (no codeword, no backend). */
export function rememberTeam() {
  const s = S.session, p = S.profile;
  if (!s?.faction) return;
  S.team = { faction: s.faction.name, color: s.faction.color, name: p.name, squad: p.squad, role: p.role,
    game: { code: s.game?.code, name: s.game?.name }, at: new Date().toISOString() };
}

export function forgetTeam() {
  S.team = null;
  S.profile = { name: '', squad: '', role: 'rifleman' };
  persist();
}

/** Faction in a game that matches the saved team: same name, else the only one with the same colour. */
export function teamFaction(factions) {
  const tm = S.team;
  if (!tm || !factions?.length) return null;
  const n = (x) => String(x || '').trim().toLowerCase();
  const byName = factions.find((f) => n(f.name) === n(tm.faction));
  if (byName) return byName;
  const byColor = factions.filter((f) => n(f.color) === n(tm.color));
  return byColor.length === 1 ? byColor[0] : null;
}

export async function updateProfile() {
  if (S.team && S.session) rememberTeam();
  persist();
  if (!S.session) return;
  const p = S.profile;
  await rpc('volkov_hello', { p_token: S.session.token, p_player: S.session.player_id, p_name: p.name, p_squad: p.squad, p_role: p.role });
  bcast('ping', {});
}

export function leave() {
  stopSync();
  S.session = null; S.players = {}; S.events = {};
  persist();
}

// ---------- live sync ----------
let channel = null, timer = null, since = null, joinedAt = 0, running = false;
let gen = 0;               // bumps on every start/stop so late answers of an old session are dropped
let ticking = null;        // in-flight sync promise (never more than one)
let chanBadSince = 0, chanRetry = null, chanTries = 0;
const appSubs = [];

const QUIET_AFTER = 120000; // events older than this (server time) are shown but not spoken/buzzed

function nameOf(pid) { return S.players[pid]?.name || '?'; }
const ms = (ts) => { const v = ts ? new Date(ts).getTime() : NaN; return Number.isNaN(v) ? null : v; };

function onEvent(e, live, nowMs = Date.now() + S.skew) {
  if (!e || e.id == null) return;
  const isNew = !S.events[e.id];
  if (e.deleted) { delete S.events[e.id]; return; }
  if (!e.data || typeof e.data !== 'object') e = { ...e, data: {} };
  S.events[e.id] = e;
  if (!live || !isNew || e.player_id === S.session?.player_id) return;
  const at = ms(e.created_at) ?? nowMs;
  if (at < joinedAt + S.skew - 5000) return;
  const mine = S.players[S.session?.player_id];
  if (e.data.squad && mine && e.data.squad !== mine.squad) return; // squad-only message for another squad
  // after a long network gap the backlog arrives at once: count it, but don't shout old news
  const quiet = nowMs - at > QUIET_AFTER;
  if (e.kind === 'chat') {
    S.unread++;
    if (!quiet) buzz(false);
  } else if (quiet) {
    return;
  } else if (e.kind === 'alert') {
    const txt = `${nameOf(e.player_id)}: ${t('a_' + e.data.alert)}`;
    toast(txt, 'alert', 6000);
    buzz(true);
    speak(txt);
  } else if (e.kind === 'marker' && e.data.type === 'enemy') {
    buzz(false);
    speak(`${nameOf(e.player_id)}: ${t('m_enemy')}`);
  }
}

function onPlayer(p, live) {
  if (!p || p.id == null) return;
  const old = S.players[p.id];
  S.players[p.id] = { ...old, ...p };
  if (live && old && p.status && old.status !== p.status && p.id !== S.session?.player_id) {
    const txt = `${p.name || old.name} ${p.status === 'hit' ? t('is_hit') : t('respawned')}`;
    toast(txt, p.status === 'hit' ? 'alert' : 'info');
    if (p.status === 'hit') speak(txt);
  }
}

function safe(fn) {
  return (msg) => { try { fn(msg); } catch (er) { console.warn('volkov: bad message', er); } };
}

function tick() {
  if (!S.session || !running) return Promise.resolve();
  if (ticking) return ticking;            // slow 4G: don't stack requests on top of each other
  const g = gen, token = S.session.token;
  const me = (async () => {
    try {
      const r = await rpc('volkov_sync', { p_token: token, p_since: since });
      if (g !== gen) return;               // left / rejoined meanwhile
      const live = since !== null;
      // phone clock vs server clock (only trust a sane answer)
      const srv = ms(r?.now);
      if (srv != null && Math.abs(srv - Date.now()) < 6 * 3600e3) S.skew = Math.round(srv - Date.now());
      const now = Date.now() + S.skew;
      for (const p of r?.players || []) { try { onPlayer(p, live); } catch (er) { console.warn(er); } }
      for (const e of r?.events || []) { try { onEvent(e, live, now); } catch (er) { console.warn(er); } }
      since = r?.now ?? since;
      S.online = true;
      heartbeat();
    } catch (e) {
      if (g !== gen) return;
      S.online = false;
      if (/BAD_TOKEN/.test(e.message)) { toast(t('err_BAD_TOKEN'), 'alert'); leave(); }
    } finally {
      if (ticking === me) ticking = null;
    }
    checkChannel();
  })();
  ticking = me;
  return me;
}

// supabase-js hands back the *old* channel for the same topic until its leave has finished,
// so always wait for the removal before opening a fresh one.
let removing = Promise.resolve(), opening = false;
function dropChannel() {
  if (!channel) return;
  const old = channel; channel = null;
  removing = Promise.resolve(removing)
    .then(() => sb.removeChannel(old))
    .catch(() => {})
    .then(() => { try { old.teardown(); } catch { /* ignore */ } });
}

async function openChannel() {
  dropChannel();
  if (opening) return;
  opening = true;
  try { await removing; } finally { opening = false; }
  if (!running || !S.session || channel) return;
  // instant fan-out between phones; the 4 s sync is the source of truth
  const ch = sb.channel('vk-' + S.session.token.slice(0, 32), { config: { broadcast: { self: false } } });
  channel = ch;
  chanBadSince = Date.now();
  ch
    .on('broadcast', { event: 'ev' }, safe(({ payload }) => onEvent(payload, true)))
    .on('broadcast', { event: 'pos' }, safe(({ payload }) => onPlayer(payload, true)))
    .on('broadcast', { event: 'ping' }, () => tick())
    .subscribe((status) => {
      if (ch !== channel) return;          // an old channel we already replaced
      if (status === 'SUBSCRIBED') { chanBadSince = 0; chanTries = 0; return; }
      if (!chanBadSince) chanBadSince = Date.now();
      // realtime-js retries errors/timeouts itself; a CLOSED channel stays closed, so reopen it
      if (status === 'CLOSED') scheduleReopen();
    });
}

function scheduleReopen() {
  if (chanRetry || !running) return;
  const wait = Math.min(30000, 2000 * 2 ** chanTries++);
  chanRetry = setTimeout(() => { chanRetry = null; openChannel(); }, wait);
}

/** Channel stuck (zombie socket after sleep, or never joined): rebuild it. */
function checkChannel(force = false) {
  if (!running || chanRetry || opening || document.visibilityState === 'hidden') return;
  if (!channel) return scheduleReopen();
  const joined = channel.state === 'joined';
  if (joined) { chanBadSince = 0; return; }
  if (!chanBadSince) chanBadSince = Date.now();
  if (force || Date.now() - chanBadSince > 20000) { chanBadSince = Date.now(); openChannel(); }
}

/** Back from pocket / lock screen / tunnel: sync now and make sure the channel is alive. */
let hiddenAt = 0;
function wake() {
  if (!running) return;
  const long = hiddenAt && Date.now() - hiddenAt > 30000;
  hiddenAt = 0;
  try { sb.realtime.connect(); } catch { /* ignore */ }
  tick();
  // after a long sleep the socket may look 'joined' but be dead: start the channel over
  if (long && !chanRetry && !opening) openChannel(); else checkChannel(true);
}
function onVis() {
  if (document.visibilityState === 'visible') wake();
  else if (!hiddenAt) hiddenAt = Date.now();
}
function onOnline() { wake(); }
function onOffline() { S.online = false; }

export function startSync() {
  if (running || !S.session) return;
  running = true; gen++; since = null; joinedAt = Date.now(); ticking = null; chanTries = 0;
  clearInterval(timer);
  timer = setInterval(tick, 4000);
  tick();
  openChannel();
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  if (Capacitor.isNativePlatform()) {
    const g = gen;
    const keep = (h) => { if (g === gen && running) appSubs.push(h); else h.remove(); };
    App.addListener('pause', () => { if (!hiddenAt) hiddenAt = Date.now(); }).then(keep).catch(() => {});
    App.addListener('resume', wake).then(keep).catch(() => {});
  }
}

export function stopSync() {
  running = false; gen++;
  clearInterval(timer); timer = null;
  clearTimeout(chanRetry); chanRetry = null;
  dropChannel();
  document.removeEventListener('visibilitychange', onVis);
  window.removeEventListener('online', onOnline);
  window.removeEventListener('offline', onOffline);
  for (const h of appSubs.splice(0)) { try { h.remove(); } catch { /* ignore */ } }
  ticking = null;
  lastSent = 0; lastOk = 0; sending = false;
}

function bcast(event, payload) {
  try { channel?.send({ type: 'broadcast', event, payload })?.catch?.(() => {}); } catch { /* ignore */ }
}

// ---------- actions ----------
export async function sendEvent(kind, data) {
  const s = S.session;
  const e = await rpc('volkov_event', { p_token: s.token, p_player: s.player_id, p_kind: kind, p_data: data });
  S.events[e.id] = e;
  bcast('ev', e);
  return e;
}

export async function deleteEvent(id) {
  const s = S.session;
  const e = await rpc('volkov_event', { p_token: s.token, p_player: s.player_id, p_kind: 'del', p_data: { id } });
  delete S.events[id];
  if (e) bcast('ev', e);
}

export async function setStatus(status) {
  const s = S.session;
  const p = S.players[s.player_id];
  if (p) p.status = status;
  await rpc('volkov_status', { p_token: s.token, p_player: s.player_id, p_status: status });
  if (p) bcast('pos', { ...p, status, updated_at: new Date().toISOString() });
}

let lastSent = 0, lastOk = 0, lastLat = 0, lastLng = 0, sending = false, lastBattery = null;
export async function sendPosition(pos, battery) {
  const s = S.session;
  if (!s || sending || !pos) return;
  const now = Date.now();
  const moved = Math.abs(pos.lat - lastLat) + Math.abs(pos.lng - lastLng) > 0.00003;
  if (now - lastSent < 3000 && !moved) return;
  if (now - lastSent < 1500) return;
  sending = true; lastSent = now; lastLat = pos.lat; lastLng = pos.lng; lastBattery = battery ?? lastBattery;
  const g = gen;
  try {
    await rpc('volkov_pos', { p_token: s.token, p_player: s.player_id, p_lat: pos.lat, p_lng: pos.lng,
      p_heading: pos.heading ?? null, p_acc: pos.acc ?? null, p_battery: battery ?? null });
    if (g !== gen || S.session !== s) return;
    lastOk = Date.now();
    const p = S.players[s.player_id] || { id: s.player_id, name: S.profile.name, squad: S.profile.squad, role: S.profile.role, status: 'ok' };
    const upd = { ...p, lat: pos.lat, lng: pos.lng, heading: pos.heading, acc: pos.acc, battery, pos_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    S.players[s.player_id] = upd;
    bcast('pos', upd);
    S.online = true;
  } catch { if (g === gen) S.online = false; }
  finally { if (g === gen) sending = false; }
}

/**
 * Standing still (sniper, defending a flag) gives no new GPS fixes on Android (distance filter),
 * and a failed send was never retried, so teammates saw you go grey/"stale".
 * Re-send the last fix every 30 s while it is still fresh (< 5 min old).
 */
function heartbeat() {
  const p = S.myPos;
  if (!p || !S.myPosAt || Date.now() - S.myPosAt > 300000) return;
  if (Date.now() - lastOk < 30000) return;
  lastSent = 0;
  sendPosition(p, lastBattery);
}

export const getTracks = () => rpc('volkov_tracks_get', { p_token: S.session.token, p_from: null });
