<script lang="ts">
  import { app } from './lib/app.svelte'
</script>

{#if app.toast || app.error}
  <div class="toast" role="status" aria-live="polite">
    {#if app.toast}
      <span>{app.toast.text}</span>
      {#if app.toast.undo}<button onclick={() => app.toast?.undo?.()}>Undo</button>{/if}
    {:else}
      <span class="bad">{app.error}</span>
      <button onclick={() => (app.error = '')} aria-label="Dismiss">×</button>
    {/if}
  </div>
{/if}

<style>
  .toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 50; display: flex; align-items: center; gap: 14px;
    background: #262a33; border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5); max-width: calc(100vw - 32px); }
  button { background: none; border: 0; color: var(--accent); font-weight: 600; padding: 2px 4px; }
  .bad { color: #ff9b94; }
</style>
