<script>
  // Direction card: big arrow + distance + bearing to the chosen marker or teammate.
  import { onDestroy, untrack } from 'svelte';
  import { S, toast } from '../lib/store.svelte.js';
  import { t } from '../lib/i18n.js';
  import { distM } from '../lib/geo.js';
  import { buzz } from '../lib/notify.js';
  import { C, targetInfo, bearing, cardinal, headingLive, stopNavigate, startHeading } from '../lib/compass.svelte.js';
  import { MARKERS } from '../lib/config.js';
  let { oncenter } = $props();

  let tick = $state(0);
  const timer = setInterval(() => tick++, 1000);
  onDestroy(() => clearInterval(timer));

  const tgt = $derived(targetInfo());
  const live = $derived((tick, C.heading, headingLive()));
  const me = $derived(S.myPos);
  const dist = $derived(me && tgt ? distM(me, tgt) : null);
  const brg = $derived(me && tgt ? bearing(me, tgt) : null);
  const arrived = $derived(dist != null && dist < 8);

  // keep a running angle so the arrow never spins the long way round 359 -> 0
  let rot = $state(0);
  $effect(() => {
    if (brg == null) return;
    const want = live ? brg - C.heading : brg;
    untrack(() => { rot += ((want - rot) % 360 + 540) % 360 - 180; });
  });

  // target vanished (marker deleted, player left)
  $effect(() => {
    if (C.target && !tgt) { toast(t('nav_gone')); stopNavigate(); }
  });

  let buzzed = false;
  $effect(() => {
    if (arrived && !buzzed) { buzzed = true; buzz(false); }
    if (!arrived && dist != null && dist > 15) buzzed = false;
  });

  const title = $derived.by(() => {
    if (!tgt) return '';
    if (tgt.type === 'player') return tgt.name;
    const lbl = t('m_' + tgt.type);
    return tgt.name ? `${lbl} · ${tgt.name}` : lbl;
  });
  const glyph = $derived(tgt && tgt.type !== 'player' ? (MARKERS.find((m) => m.type === tgt.type)?.glyph || '') : '');
  const fmt = (m) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`);
</script>

{#if tgt}
  <div class="compass" class:arrived role="status">
    <button class="dial" onclick={startHeading} aria-label={t('nav_heading')}>
      <span class="ring">
        {#if !live}<span class="n">N</span>{/if}
        {#if brg != null}
          <svg class="arrow" viewBox="0 0 100 100" style="transform:rotate({rot}deg)" aria-hidden="true">
            <path d="M50 6 L78 80 L50 64 L22 80 Z" />
          </svg>
        {:else}
          <span class="q">?</span>
        {/if}
      </span>
    </button>
    <button class="info" onclick={() => oncenter?.(tgt)}>
      <span class="dist">{#if dist == null}{t('no_gps')}{:else if arrived}{t('nav_arrived')}{:else}{fmt(dist)}{/if}</span>
      <span class="brg mono">{#if brg != null}{cardinal(brg, S.lang)} {Math.round(brg)}°{/if}{#if me?.acc > 15} · ±{Math.round(me.acc)} m{/if}</span>
      <span class="who">{#if glyph}<b>{glyph}</b> {/if}{title}</span>
      <span class="mode">{live ? t('nav_live') : C.denied ? t('nav_denied') : t('nav_northup')}</span>
    </button>
    <button class="stop" onclick={stopNavigate} aria-label={t('nav_stop')}>✕<small>{t('nav_stop')}</small></button>
  </div>
{/if}

<style>
  .compass { position: absolute; left: 10px; right: 10px; bottom: calc(var(--safe-bottom) + 78px); z-index: 3; display: flex; align-items: stretch; gap: 8px;
    background: color-mix(in srgb, var(--bg) 93%, transparent); border: 1px solid var(--gold); border-radius: 16px; padding: 8px; box-shadow: 0 4px 18px #000a; }
  .compass.arrived { border-color: var(--green); }
  button { padding: 0; border: 0; background: none; text-align: left; }
  .dial { flex: none; }
  .ring { position: relative; display: grid; place-items: center; width: 92px; height: 92px; border-radius: 50%;
    border: 2px solid var(--line); background: radial-gradient(var(--panel2), var(--bg)); }
  .n { position: absolute; top: 2px; left: 50%; transform: translateX(-50%); font-size: 12px; font-weight: 900; color: var(--muted); }
  .arrow { width: 72px; height: 72px; transition: transform .25s linear; }
  .arrow path { fill: var(--gold); stroke: #000; stroke-width: 3; stroke-linejoin: round; }
  .arrived .arrow path { fill: var(--green); }
  .q { font-size: 34px; font-weight: 900; color: var(--muted); }
  .info { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 1px; }
  .dist { font-size: 34px; font-weight: 900; line-height: 1.05; color: var(--text); font-variant-numeric: tabular-nums; }
  .arrived .dist { color: var(--green); font-size: 26px; }
  .brg { font-size: 16px; font-weight: 700; color: var(--gold); }
  .who { font-size: 14px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .who b { color: var(--gold); margin-right: 4px; }
  .mode { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; }
  .stop { flex: none; width: 58px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
    border: 1px solid var(--line); border-radius: 12px; background: var(--panel2); font-size: 22px; font-weight: 900; }
  .stop small { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
</style>
