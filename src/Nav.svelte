<script lang="ts">
  import { appUrl } from './lib/origin'

  let { current, due, floating = false }: { current: 'home' | 'map' | 'review'; due?: number; floating?: boolean } = $props()
  const links = [
    { page: 'home', label: 'Home', href: '/' },
    { page: 'map', label: 'Map', href: '/map' },
    { page: 'review', label: 'Review', href: '/review' }
  ] as const
</script>

<nav class:floating aria-label="Akti">
  <a class="brand" href={appUrl('/')}>Akti</a>
  {#each links as link (link.page)}
    <a href={appUrl(link.href)} aria-current={current === link.page ? 'page' : undefined}>
      {link.label}{#if link.page === 'review' && due}<span class="count">{due}</span>{/if}
    </a>
  {/each}
</nav>

<style>
  nav { display: flex; align-items: center; gap: 2px; height: 42px; }
  nav.floating { background: rgba(24, 26, 31, 0.94); border: 1px solid var(--line); border-radius: 12px; padding: 0 6px; backdrop-filter: blur(8px); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45); }
  a { color: var(--muted); text-decoration: none; padding: 6px 10px; border-radius: 8px; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
  a:hover { color: var(--text); background: var(--raised); }
  a[aria-current='page'] { color: var(--text); background: var(--raised); }
  .brand { color: var(--accent); font-weight: 700; letter-spacing: 0.01em; margin-right: 6px; }
  .brand:hover { color: var(--accent); }
  .count { background: var(--accent); color: #1a1a1a; font-size: 11px; font-weight: 700; border-radius: 999px; padding: 0 6px; line-height: 17px; min-width: 7px; text-align: center; }
</style>
