<script>
  import { S } from './lib/store.svelte.js';
  import { t } from './lib/i18n.js';
  import Start from './screens/Start.svelte';
  import MapView from './screens/MapView.svelte';
  import Toast from './components/Toast.svelte';

  $effect(() => { document.body.classList.toggle('night', S.night); });
  $effect(() => { document.documentElement.lang = S.lang; });

  // An exception while rendering must never leave a black screen mid-game:
  // show a way back (retry keeps the session, so you rejoin the same game).
  function onCrash(err) { console.error('volkov: screen crashed', err); }
</script>

<svelte:boundary onerror={onCrash}>
  {#if S.session}
    <MapView />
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
  .crash button { min-width: 200px; padding: 14px; }
</style>
