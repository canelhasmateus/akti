<script lang="ts">
  import { onMount } from 'svelte'
  import { app } from './lib/app.svelte'
  import { appUrl } from './lib/origin'
  import { randomPicks, reviewQueue, triagePicks, type ReviewItem } from './lib/review'
  import Thumb from './Thumb.svelte'

  type Card = { id: string; url: string; title: string; host: string; image?: string }
  type Shelf = { due: Card[]; queue: Card[]; random: Card[]; day: string; at?: number }

  // onshelf runs after the shelf is on screen (the extension snapshots it for an instant next paint).
  let { onshelf }: { onshelf?: () => void } = $props()
  // A new tab should never compete with the address bar: refresh data at most this often, and only when idle.
  const refreshEvery = 3 * 60_000
  const key = 'akti.newtab'
  const now = new Date()
  let saved = $state<Shelf | undefined>(read())

  function read(): Shelf | undefined {
    try { return JSON.parse(localStorage.getItem(key) ?? '') } catch { return undefined }
  }
  const fresh = $derived.by<Shelf | undefined>(() => {
    const world = app.world
    if (!world) return undefined
    const items: ReviewItem[] = world.items.map((item) => ({ id: item.id, status: item.status, region: item.region }))
    const toCard = (id: string): Card[] => {
      const item = world.byId.get(id)
      return item ? [{ id, url: item.url, title: item.title, host: item.host, image: item.image }] : []
    }
    const queue = reviewQueue({ items, grades: app.overlay.grades, now })
    const due = [...queue.due, ...queue.fresh]
    const picks = triagePicks({ items, snoozed: app.overlay.snoozed, now, count: 6, exclude: new Set(due) })
    const random = randomPicks({ items: items.filter((item) => item.status !== 'Queue'), now, count: 4, exclude: new Set([...due, ...picks]) })
    return { due: due.flatMap(toCard), queue: picks.flatMap(toCard), random: random.flatMap(toCard), day: now.toDateString() }
  })
  const shelf = $derived(fresh ?? saved)
  $effect(() => { if (fresh) localStorage.setItem(key, JSON.stringify({ ...fresh, at: Date.now() })) })
  $effect(() => { if (shelf) onshelf?.() })
  onMount(() => {
    const current = saved && saved.day === now.toDateString() && Date.now() - (saved.at ?? 0) < refreshEvery
    if (current) return
    if (!saved) return void app.load(false)
    const idle = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 200))
    const handle = idle(() => void app.load(false), { timeout: 2000 })
    return () => (window.cancelIdleCallback ?? clearTimeout)(handle)
  })
</script>

{#snippet list(title: string, cards: Card[])}
  {#if cards.length}
    <h2>{title}</h2>
    <div class="grid">
      {#each cards as card (card.id)}
        <div class="card">
          <a class="open" href={card.url}>
            <Thumb image={card.image} host={card.host} size={44} />
            <span><span class="title">{card.title}</span><span class="host">{card.host}</span></span>
          </a>
          <a class="map" href={appUrl(`/map?focus=${card.id}`)} title="Show on the map">→</a>
        </div>
      {/each}
    </div>
  {/if}
{/snippet}

<main>
  <nav><strong>Akti</strong> <a href={appUrl('/map')}>Map</a> <a href={appUrl('/review')}>Review{shelf?.due.length ? ` (${shelf.due.length})` : ''}</a></nav>
  {#if shelf}
    {@render list('Due for review', shelf.due)}
    {@render list('From the queue', shelf.queue)}
    {@render list('Something old', shelf.random)}
  {:else if app.error}
    <p class="muted">{app.error}</p>
  {:else}
    <p class="muted">loading…</p>
  {/if}
</main>

<style>
  main { max-width: 980px; margin: 0 auto; padding: 32px 24px; }
  nav { display: flex; gap: 18px; align-items: baseline; margin-bottom: 12px; }
  nav a { color: var(--accent); text-decoration: none; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); margin: 26px 0 10px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 10px; }
  .card { display: flex; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; }
  .card:hover { border-color: var(--accent); }
  .open { flex: 1; display: flex; gap: 10px; padding: 10px; text-decoration: none; color: var(--text); min-width: 0; }
  .open > span { display: flex; flex-direction: column; min-width: 0; }
  .title { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; font-size: 14px; }
  .host { color: var(--muted); font-size: 12px; }
  .map { padding: 10px; color: var(--faint); text-decoration: none; align-self: center; }
  .map:hover { color: var(--accent); }
  .muted { color: var(--muted); }
</style>
