<script>
  import { S } from './lib/store.svelte.js';
  import { t } from './lib/i18n.js';
  import Start from './screens/Start.svelte';
  // The map (maplibre, two thirds of the app's code) loads on its own: the start screen is up at once
  // and the map is fetched in the background while you type your name.
  const loadMap = () => import('./screens/MapView.svelte');
  let mapView = $state(null);
  $effect(() => { if (S.session && !mapView) loadMap().then((m) => (mapView = m.default)); });
  setTimeout(() => loadMap().then((m) => (mapView ??= m.default)), 1200);
  import Toast from './components/Toast.svelte';

  $effect(() => { document.body.classList.toggle('night', S.night); });
  $effect(() => { document.documentElement.lang = S.lang; });

  // An exception while rendering must never leave a black screen mid-game:
  // show a way back (retry keeps the session, so you rejoin the same game).
  function onCrash(err) { console.error('volkov: screen crashed', err); }
</script>

<svelte:boundary onerror={onCrash}>
  {#if S.session}
    {#if mapView}{@const MapView = mapView}<MapView />{:else}<div class="maploading"></div>{/if}
  {:else}
    <Start />
  {/if}
  {#snippet failed(error, reset)}
    <div class="crash">
      <p>{t('crash')}</p>
      <button class="primary" onclick={reset}>{t('reload')}</button>
      <button onclick={() => location.reload()}>↻</button>
    </div>
  {/snippet}
</svelte:boundary>
<Toast />

<style>
  .crash { position: fixed; inset: 0; display: flex; flex-direction: column; gap: 12px; align-items: center; justify-content: center; padding: 24px; text-align: center; }
  .maploading { position: fixed; inset: 0; background: var(--bg, #0b0c0a); }
  .crash button { min-width: 200px; padding: 14px; }
</style>
