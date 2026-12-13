// Compass / direction to a target (marker or teammate).
// Phone heading comes from DeviceOrientation; without it the arrow is "north-up" (bearing only).
import { S } from './store.svelte.js';

export const C = $state({
  target: null,      // { kind: 'player' | 'marker', id }
  heading: null,     // degrees clockwise from north (top of the screen), null = unknown
  denied: false      // iOS: permission refused
});

let listening = false, lastEvt = 0, smooth = null;

function screenAngle() {
  const a = screen.orientation?.angle ?? window.orientation ?? 0;
  return Number(a) || 0;
}

function setHeading(h) {
  if (h == null || Number.isNaN(h)) return;
  h = (h + screenAngle() + 360) % 360;
  // circular low-pass so the arrow does not jitter
  if (smooth == null) smooth = h;
  else {
    const d = ((h - smooth + 540) % 360) - 180;
    smooth = (smooth + d * 0.35 + 360) % 360;
  }
  lastEvt = Date.now();
  C.heading = Math.round(smooth);
}

function onOri(e) {
  if (e.webkitCompassHeading != null) setHeading(e.webkitCompassHeading); // iOS, already true heading
  else if (e.absolute && e.alpha != null) setHeading(360 - e.alpha);
}
function onAbs(e) { if (e.alpha != null) setHeading(360 - e.alpha); }

/** Start listening to the phone heading. Call straight from a tap (iOS asks permission there). */
export function startHeading() {
  if (typeof window === 'undefined') return;
  const DOE = window.DeviceOrientationEvent;
  if (!DOE) return;
  const go = () => {
    if (listening) return;
    listening = true;
    if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute', onAbs);
    window.addEventListener('deviceorientation', onOri);
  };
  if (typeof DOE.requestPermission === 'function' && !headingLive()) {
    // must run inside the tap handler, no await before this. Only an explicit 'denied' stops us:
    // some browsers answer 'prompt' and still deliver events.
    DOE.requestPermission()
      .then((r) => { C.denied = r === 'denied'; if (r !== 'denied') go(); })
      .catch(() => go());
  } else go();
}

export function stopHeading() {
  if (!listening) return;
  listening = false;
  window.removeEventListener('deviceorientationabsolute', onAbs);
  window.removeEventListener('deviceorientation', onOri);
  C.heading = null; smooth = null;
}

/** Heading counts as live only if an event came in recently. */
export function headingLive() { return C.heading != null && Date.now() - lastEvt < 3000; }

export function navigateTo(kind, id) {
  startHeading();
  C.target = { kind, id };
}
export function stopNavigate() {
  C.target = null;
  stopHeading();
}

/** Current lat/lng + name of the target, or null if it is gone. */
export function targetInfo(tg = C.target) {
  if (!tg) return null;
  if (tg.kind === 'player') {
    const p = S.players[tg.id];
    if (!p || p.lat == null) return null;
    return { lat: p.lat, lng: p.lng, name: p.name || '?', type: 'player', hit: p.status === 'hit' };
  }
  const e = S.events[tg.id];
  if (!e || e.kind !== 'marker') return null;
  return { lat: e.data.lat, lng: e.data.lng, name: e.data.label || null, type: e.data.type };
}

/** Initial bearing from a to b, degrees clockwise from north. */
export function bearing(a, b) {
  const r = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}

const CARD = { nl: ['N', 'NO', 'O', 'ZO', 'Z', 'ZW', 'W', 'NW'], en: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] };
export function cardinal(deg, lang = 'nl') {
  return (CARD[lang] || CARD.nl)[Math.round(deg / 45) % 8];
}
