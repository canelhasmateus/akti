<script lang="ts">
  import { onMount } from 'svelte'
  import { app } from './lib/app.svelte'
  import { ago } from './lib/look'
  import { appUrl } from './lib/origin'
  import { randomPicks, reviewQueue, triagePicks, type ReviewItem } from './lib/review'
  import Nav from './Nav.svelte'
  import Search from './Search.svelte'
  import Thumb from './Thumb.svelte'
  import Toast from './Toast.svelte'

  type Card = { id: string; url: string; title: string; host: string; image?: string; saved?: number }
  type Shelf = { due: Card[]; queue: Card[]; random: Card[]; day: string; at?: number }

  // onshelf runs after the shelf is on screen (main.ts snapshots it for an instant next paint).
  let { onshelf, typed = '' }: { onshelf?: () => void; typed?: string } = $props()
  // A new tab should never compete with typing: refresh data at most this often, and only when idle.
  const refreshEvery = 3 * 60_000
  const key = 'akti.newtab'
  const now = new Date()
  let saved = $state<Shelf | undefined>(read())
  let hidden = $state(new Set<string>())

  function read(): Shelf | undefined {
    try { return JSON.parse(localStorage.getItem(key) ?? '') } catch { return undefined }
  }
  // Fill the screen: two full rows of queue picks and of old reads, for however many columns fit.
  const columns = Math.max(1, Math.floor((Math.min(innerWidth, 1800) - 56 + 12) / (300 + 12)))
  const rows = innerHeight > 1100 ? 3 : 2
  const fresh = $derived.by<Shelf | undefined>(() => {
    const world = app.world
    if (!world) return undefined
    const items: ReviewItem[] = world.items.map((item) => ({ id: item.id, status: item.status, region: item.region }))
    const toCard = (id: string): Card[] => {
      const item = world.byId.get(id)
      return item ? [{ id, url: item.url, title: item.title, host: item.host, image: item.image, saved: item.savedAt }] : []
    }
    const queue = reviewQueue({ items, grades: app.overlay.grades, now })
    const due = [...queue.due, ...queue.fresh]
    const picks = triagePicks({ items, snoozed: app.overlay.snoozed, now, count: Math.max(6, columns * rows), exclude: new Set(due) })
    const random = randomPicks({ items: items.filter((item) => item.status !== 'Queue'), now, count: Math.max(6, columns * rows), exclude: new Set([...due, ...picks]) })
    return { due: due.flatMap(toCard), queue: picks.flatMap(toCard), random: random.flatMap(toCard), day: now.toDateString() }
  })
  const shelf = $derived(fresh ?? saved)
  const visible = (cards: Card[]) => cards.filter((card) => !hidden.has(card.id))
  $effect(() => { if (fresh) localStorage.setItem(key, JSON.stringify({ ...fresh, at: Date.now() })) })
  $effect(() => { if (shelf) onshelf?.() })

  let loading: Promise<void> | undefined
  function load(): Promise<void> {
    loading ??= app.load(false)
    return loading
  }

  function triage(card: Card, action: 'done' | 'later' | 'drop') {
    hidden = new Set([...hidden, card.id])
    const restore = () => { hidden = new Set([...hidden].filter((id) => id !== card.id)) }
    const short = card.title.length > 40 ? card.title.slice(0, 40) + '…' : card.title
    if (action === 'later') app.later(`Snoozed for 30 days: ${short}`, { type: 'snooze', item: card.id, until: new Date(Date.now() + 30 * 86400_000).toISOString() })
    else app.later(`${action === 'done' ? 'Marked done' : 'Dropped'}: ${short}`, { type: 'set_status', item: card.id, kind: action === 'done' ? 'Done' : 'Bad' })
    const undo = app.toast?.undo
    if (app.toast && undo) app.toast = { ...app.toast, undo: () => { undo(); restore() } }
  }

  function open(id: string) {
    const item = app.item(id)
    if (item) window.open(item.url, '_top')
  }

  onMount(() => {
    document.title = 'Akti'
    const warm = (window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 1500)))(() => app.warmMap(), { timeout: 8000 })
    void warm
    const current = saved && saved.day === now.toDateString() && Date.now() - (saved.at ?? 0) < refreshEvery
    if (current) return
    if (!saved) return void load()
    const idle = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 200))
    const handle = idle(() => void load(), { timeout: 2000 })
    return () => (window.cancelIdleCallback ?? clearTimeout)(handle)
  })
</script>

{#snippet cardView(card: Card, actions: boolean, href = card.url)}
  <div class="card">
    <a class="open" {href}>
      <Thumb image={card.image} host={card.host} size={44} />
      <span class="words">
        <span class="title">{card.title}</span>
        <span class="host">{card.host}{#if card.saved}<span class="dot">·</span>saved {ago(card.saved)}{/if}</span>
      </span>
    </a>
    <span class="tools">
      {#if actions}
        <button onclick={() => triage(card, 'done')} title="I read it">Done</button>
        <button onclick={() => triage(card, 'later')} title="Hide for 30 days">Later</button>
        <button onclick={() => triage(card, 'drop')} title="Not interested">Drop</button>
      {/if}
      <a href={appUrl(`/map?focus=${card.id}`)} title="Show on the map" aria-label="Show {card.title} on the map">Map</a>
    </span>
  </div>
{/snippet}

<div class="page wide">
  <header>
    <Nav current="home" due={shelf ? visible(shelf.due).length : undefined} />
    <div class="search" role="search" onfocusin={() => void load()}>
      <Search onpick={open} shortcut initial={typed} placeholder="Search your library" />
    </div>
  </header>

  {#if shelf}
    {#if visible(shelf.due).length}
      <section>
        <div class="head">
          <h2>Due for review</h2>
          <a class="btn primary" href={appUrl('/review')}>Start review <span aria-hidden="true">→</span></a>
        </div>
        <div class="grid">
          {#each visible(shelf.due) as card (card.id)}{@render cardView(card, false, appUrl(`/review?item=${card.id}`))}{/each}
        </div>
      </section>
    {/if}
    {#if visible(shelf.queue).length}
      <section>
        <div class="head"><h2>From your queue</h2><span class="hint">one per topic, new picks every day</span></div>
        <div class="grid">
          {#each visible(shelf.queue) as card (card.id)}{@render cardView(card, true)}{/each}
        </div>
      </section>
    {/if}
    {#if visible(shelf.random).length}
      <section>
        <div class="head"><h2>Something you read before</h2></div>
        <div class="grid">
          {#each visible(shelf.random) as card (card.id)}{@render cardView(card, false)}{/each}
        </div>
      </section>
    {/if}
  {:else if app.signedOut}
    <p class="muted"><a class="btn primary" href={appUrl('/login.html')} target="_top">Sign in to Akti</a></p>
  {:else if app.error}
    <p class="muted">{app.error}</p>
  {:else}
    <div class="grid skeleton" aria-label="Loading">{#each Array(9) as _}<div class="card"></div>{/each}</div>
  {/if}
</div>
<Toast />

<style>
  .wide { max-width: 1800px; }
  header { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; margin-bottom: 8px; }
  .search { flex: 1; min-width: 260px; max-width: 560px; margin-left: auto; }
  section { margin-top: 28px; }
  .head { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; min-height: 32px; }
  h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin: 0; font-weight: 600; }
  .head .btn { margin-left: auto; font-size: 13px; padding: 5px 12px; }
  .hint { color: var(--faint); font-size: 12px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 10px; }
  .card { position: relative; display: flex; align-items: stretch; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; min-height: 66px; transition: border-color 0.12s; }
  .card:hover, .card:focus-within { border-color: #474d5a; }
  .open { flex: 1; display: flex; align-items: center; gap: 12px; padding: 10px 12px; text-decoration: none; color: var(--text); min-width: 0; }
  .words { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .title { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; font-size: 14px; line-height: 1.3; }
  .host { color: var(--muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dot { margin: 0 5px; color: var(--faint); }
  .tools { position: absolute; right: 8px; top: 8px; display: flex; gap: 4px; opacity: 0; transition: opacity 0.12s; }
  .card:hover .tools, .card:focus-within .tools { opacity: 1; }
  .tools button, .tools a { font-size: 12px; background: #262a33; border: 1px solid var(--line); color: var(--text); border-radius: 6px; padding: 2px 8px; text-decoration: none; }
  .tools button:hover, .tools a:hover { border-color: var(--accent); }
  @media (hover: none) {
    .card { flex-wrap: wrap; }
    .tools { position: static; opacity: 1; width: 100%; justify-content: flex-end; padding: 0 10px 10px; box-sizing: border-box; }
  }
  .skeleton .card { min-height: 66px; animation: pulse 1.2s ease-in-out infinite alternate; }
  @keyframes pulse { from { opacity: 0.45 } to { opacity: 0.8 } }
  .muted { color: var(--muted); }
</style>
