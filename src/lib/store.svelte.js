// Global app state (Svelte 5 runes). Persisted bits go to localStorage.
const KEY = 'volkov.v1';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, d = '') => (typeof v === 'string' ? v : d);

// Persisted data can be anything (old versions, half-written storage, manual edits).
// Never let a bad value crash startup: keep what is valid, drop the rest.
function load() {
  let raw;
  try { raw = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { raw = null; }
  return isObj(raw) ? raw : {};
}
function cleanProfile(p) {
  if (!isObj(p)) return { name: '', squad: '', role: 'rifleman' };
  return { name: str(p.name), squad: str(p.squad), role: str(p.role, 'rifleman') || 'rifleman' };
}
function cleanSession(s) {
  if (!isObj(s) || typeof s.token !== 'string' || !s.token || s.player_id == null) return null;
  if (!isObj(s.faction) || !isObj(s.game) || typeof s.game.code !== 'string') return null;
  return s;
}
function cleanTeam(tm) {
  if (!isObj(tm) || typeof tm.faction !== 'string') return null;
  return { ...tm, name: str(tm.name), squad: str(tm.squad), role: str(tm.role, 'rifleman'), game: isObj(tm.game) ? tm.game : {} };
}
const saved = load();

export const S = $state({
  lang: saved.lang === 'nl' || saved.lang === 'en' ? saved.lang : (navigator.language?.startsWith('nl') ? 'nl' : 'en'),
  night: !!saved.night,
  speech: saved.speech !== false,
  eggs: !!saved.eggs,
  field: typeof saved.field === 'string' ? saved.field : 'auto',   // 'auto' | 'none' | field id
  fieldOpacity: Number.isFinite(saved.fieldOpacity) ? saved.fieldOpacity : 0.85,
  mapStyle: saved.mapStyle === 'osm' ? 'osm' : 'sat',
  presetCorners: isObj(saved.presetCorners) ? saved.presetCorners : {}, // preset id -> last aligned corners
  profile: cleanProfile(saved.profile),
  team: cleanTeam(saved.team),    // last used team on this phone: { faction, color, name, squad, role, game:{code,name}, at }
  session: cleanSession(saved.session), // { token, player_id, faction:{id,name,color}, game:{id,code,name,lat,lng} }
  // live (not persisted)
  players: {},   // id -> player
  events: {},    // id -> event
  myPos: null,   // { lat, lng, heading, acc }
  myPosAt: 0,    // Date.now() of the last GPS fix
  skew: 0,       // server clock minus phone clock (ms), from the sync answers
  gpsError: null,
  online: true,
  unread: 0,
  toast: null,
  squadOnly: false
});

export function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      lang: S.lang, night: S.night, speech: S.speech, eggs: S.eggs, field: S.field, fieldOpacity: S.fieldOpacity, mapStyle: S.mapStyle, presetCorners: S.presetCorners,
      profile: S.profile, team: S.team, session: S.session
    }));
  } catch { /* storage unavailable */ }
}

let toastTimer;
export function toast(text, kind = 'info', ms = 3500) {
  S.toast = { text, kind };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (S.toast = null), ms);
}

export function me() {
  return S.session ? S.players[S.session.player_id] : null;
}
