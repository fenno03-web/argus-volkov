import { Capacitor, registerPlugin } from '@capacitor/core';
import { Device } from '@capacitor/device';
import { S } from './store.svelte.js';
import { sendPosition } from './api.js';
import { t } from './i18n.js';

const BackgroundGeolocation = registerPlugin('BackgroundGeolocation');
const native = Capacitor.isNativePlatform();

let watchId = null, webWatch = null, wakeLock = null, battTimer = null, battery = null;
let run = 0; // bumps on start/stop: a slow start that finishes after stop must undo itself

async function readBattery() {
  try {
    if (native) {
      const b = await Device.getBatteryInfo();
      battery = b.batteryLevel != null ? Math.round(b.batteryLevel * 100) : null;
    } else if (navigator.getBattery) {
      const b = await navigator.getBattery();
      battery = Math.round(b.level * 100);
    }
  } catch { /* unknown */ }
}

function onFix(lat, lng, acc, heading) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  const prev = S.myPos;
  if (heading == null || Number.isNaN(heading)) heading = prev?.heading ?? null;
  S.myPos = { lat, lng, acc, heading };
  S.myPosAt = Date.now();
  S.gpsError = null;
  sendPosition(S.myPos, battery);
}

async function keepAwake() {
  if (native || !('wakeLock' in navigator)) return;
  document.removeEventListener('visibilitychange', reAwake);
  document.addEventListener('visibilitychange', reAwake);
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch { /* not allowed (yet) */ }
}
async function reAwake() {
  if (document.visibilityState === 'visible' && webWatch !== null) {
    try { wakeLock = await navigator.wakeLock.request('screen'); } catch { /* ignore */ }
  }
}

// Denied is permanent until the user changes it; timeouts / no signal are temporary.
function webGpsError(err) {
  if (err?.code === 1) S.gpsError = t('gps_denied');
  else if (!S.myPos || Date.now() - S.myPosAt > 30000) S.gpsError = t('gps_searching');
}

export async function startTracking() {
  const r = ++run;
  clearInterval(battTimer);
  battTimer = setInterval(readBattery, 60000);
  readBattery();
  if (native) {
    let id;
    try {
      id = await BackgroundGeolocation.addWatcher(
      {
        backgroundTitle: t('bg_title'),
        backgroundMessage: t('bg_msg'),
        requestPermissions: true,
        stale: false,
        distanceFilter: 2
      },
      (loc, err) => {
        if (r !== run) return;
        if (err) { S.gpsError = err.code === 'NOT_AUTHORIZED' ? t('gps_denied') : t('gps_off'); return; }
        if (loc) onFix(loc.latitude, loc.longitude, loc.accuracy, loc.bearing);
      }
      );
    } catch {
      if (r === run) S.gpsError = t('gps_off');
      return;
    }
    if (r !== run) { try { await BackgroundGeolocation.removeWatcher({ id }); } catch { /* ignore */ } return; }
    watchId = id;
  } else if ('geolocation' in navigator) {
    if (webWatch !== null) navigator.geolocation.clearWatch(webWatch);
    webWatch = navigator.geolocation.watchPosition(
      (p) => { if (r === run) onFix(p.coords.latitude, p.coords.longitude, p.coords.accuracy, p.coords.heading); },
      (err) => { if (r === run) webGpsError(err); },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 }
    );
    keepAwake();
  } else {
    S.gpsError = t('gps_off');
  }
}

export async function stopTracking() {
  run++;
  clearInterval(battTimer); battTimer = null;
  S.gpsError = null; S.myPos = null; S.myPosAt = 0;
  if (webWatch !== null) { navigator.geolocation.clearWatch(webWatch); webWatch = null; }
  document.removeEventListener('visibilitychange', reAwake);
  const id = watchId, wl = wakeLock;
  watchId = null; wakeLock = null;
  if (id) { try { await BackgroundGeolocation.removeWatcher({ id }); } catch { /* ignore */ } }
  try { await wl?.release(); } catch { /* ignore */ }
}

/** One-off position for the lobby (nearby games / new game location). */
export function getOnce() {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  });
}

export function distM(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

export function isNative() { return native; }
