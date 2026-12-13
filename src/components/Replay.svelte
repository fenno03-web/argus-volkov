<script>
  import { onMount, onDestroy } from 'svelte';
  import { S } from '../lib/store.svelte.js';
  import { t } from '../lib/i18n.js';
  import { getTracks } from '../lib/api.js';
  import { squadColor } from '../lib/mapstyle.js';
  import Sheet from './Sheet.svelte';
  let { map, onclose } = $props();

  let rows = $state(null);   // [pid, lat, lng, epoch, status]
  let t0 = $state(0), t1 = $state(0), cur = $state(0);
  let playing = $state(false);
  let speed = $state(60);
  let raf = null, last = 0, gone = false;
  let tracks = [];           // [{ pid, pts: rows sorted by time }]

  onMount(async () => {
    let r;
    try { r = await getTracks(); } catch { r = null; }
    if (gone) return;
    // a 5 h game is 100k+ points: no Math.min(...arr) (call-stack limit), no per-frame copies
    const ok = (Array.isArray(r) ? r : [])
      .filter((x) => Array.isArray(x))
      .map((x) => [x[0], +x[1], +x[2], +x[3], x[4]])
      .filter((x) => Number.isFinite(x[1]) && Number.isFinite(x[2]) && Number.isFinite(x[3]));
    ok.sort((a, b) => a[3] - b[3]);
    const by = new Map();
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const x of ok) {
      if (!by.has(x[0])) by.set(x[0], []);
      by.get(x[0]).push(x);
      if (x[2] < minX) minX = x[2]; if (x[2] > maxX) maxX = x[2];
      if (x[1] < minY) minY = x[1]; if (x[1] > maxY) maxY = x[1];
    }
    tracks = [...by].map(([pid, pts]) => ({ pid, pts }));
    if (ok.length) {
      t0 = ok[0][3]; t1 = ok[ok.length - 1][3]; cur = t0;
      try { map.fitBounds([[minX, minY], [maxX, maxY]], { padding: 60, maxZoom: 18 }); } catch { /* map gone */ }
    }
    rows = ok;
    draw();
  });

  onDestroy(() => {
    gone = true; playing = false;
    cancelAnimationFrame(raf);
    try { map.getSource('replay')?.setData({ type: 'FeatureCollection', features: [] }); } catch { /* map already removed */ }
  });

  // index of the first point with time > t
  function after(pts, t) {
    let lo = 0, hi = pts.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (pts[m][3] > t) hi = m; else lo = m + 1; }
    return lo;
  }

  function draw() {
    if (!rows || gone) return;
    const feats = [];
    for (const { pid, pts } of tracks) {
      const end = after(pts, cur);
      if (!end) continue;
      const p = S.players[pid];
      const color = squadColor(p?.squad);
      const recent = pts.slice(after(pts, cur - 600), end); // 10 min trail
      if (recent.length >= 2) feats.push({ type: 'Feature', properties: { color }, geometry: { type: 'LineString', coordinates: recent.map((r) => [r[2], r[1]]) } });
      const lastPt = pts[end - 1];
      if (cur - lastPt[3] < 120) feats.push({ type: 'Feature', properties: { color: lastPt[4] === 'hit' ? '#777' : color }, geometry: { type: 'Point', coordinates: [lastPt[2], lastPt[1]] } });
    }
    map.getSource('replay')?.setData({ type: 'FeatureCollection', features: feats });
  }

  function loop(ts) {
    if (!playing || gone) return;
    const dt = last ? (ts - last) / 1000 : 0; last = ts;
    cur = Math.min(t1, cur + dt * speed);
    draw();
    if (cur >= t1) { playing = false; return; }
    raf = requestAnimationFrame(loop);
  }
  function toggle() {
    if (cur >= t1) cur = t0;
    playing = !playing; last = 0;
    if (playing) raf = requestAnimationFrame(loop);
  }
  const clock = (s) => new Date(s * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
</script>

<Sheet title={t('replay')} {onclose}>
  {#if rows === null}
    <p class="muted">{t('loading')}</p>
  {:else if rows.length === 0}
    <p class="muted">{t('no_tracks')}</p>
  {:else}
    <div class="time mono">{clock(cur)}</div>
    <input type="range" min={t0} max={t1} step="1" bind:value={cur} oninput={() => { cur = +cur; draw(); }} />
    <div class="row">
      <button class="primary grow" onclick={toggle}>{playing ? t('pause') : t('play')}</button>
      {#each [30, 60, 120] as sp}
        <button class:on={speed === sp} onclick={() => (speed = sp)}>{sp}×</button>
      {/each}
    </div>
  {/if}
</Sheet>

<style>
  .time { text-align: center; font-size: 22px; font-weight: 700; color: var(--gold); }
  input[type=range] { padding: 0; margin: 12px 0; accent-color: var(--gold); }
  .row button.on { border-color: var(--gold); color: var(--gold); }
</style>
