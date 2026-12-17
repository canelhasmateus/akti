<script lang="ts">
  import { app } from './lib/app.svelte'
  import { readVectors } from './lib/data'
  import { queryEmbedder } from './lib/embedder'
  import { model } from './lib/embedding'
  import { isRead, kinds } from './lib/kinds'
  import { statusColor } from './lib/look'
  import { keywordHits, meaningHits, mergeHits, type Found } from './lib/search'
  import Thumb from './Thumb.svelte'

  let {
    onpick,
    onhits,
    initial = '',
    initialStatus = 'any',
    autofocus = false,
    shortcut = false,
    compact = false,
    placeholder = 'Search titles, sites, notes, or by meaning'
  }: {
    onpick: (id: string) => void
    onhits?: (ids: string[]) => void
    initial?: string
    initialStatus?: string
    autofocus?: boolean
    shortcut?: boolean
    compact?: boolean
    placeholder?: string
  } = $props()

  let query = $state(initial)
  let status = $state(initialStatus)
  let open = $state(initial !== '')
  let cursor = $state(0)
  let meaning = $state.raw<{ query: string; status: string; hits: Found[] }>()
  let meaningState = $state<'idle' | 'loading' | 'failed'>('idle')
  let input: HTMLInputElement
  let box: HTMLDivElement
  let vectors: Promise<Int8Array> | undefined

  const keep = $derived.by(() => {
    const world = app.world
    const wanted = status
    return (id: string) => {
      const item = world?.byId.get(id)
      if (!item) return false
      if (wanted === 'any') return true
      if (wanted === 'read') return isRead(item.status)
      if (wanted === 'unread') return !isRead(item.status)
      return item.status === wanted
    }
  })
  // Only touch app.index once there is a query: building it walks every item.
  const keyword = $derived(query.trim() !== '' && app.index ? keywordHits(app.index, query, keep) : [])
  const hits = $derived(mergeHits(keyword, meaning && meaning.query === query && meaning.status === status ? meaning.hits : []))

  $effect(() => {
    const asked = query.trim()
    const wanted = status
    const filter = keep
    const world = app.world
    if (asked.length < 3 || !world) return
    const timer = setTimeout(async () => {
      meaningState = 'loading'
      try {
        vectors ??= readVectors()
        const [embed, rows] = await Promise.all([queryEmbedder(), vectors])
        const vector = await embed(asked)
        meaning = { query: asked === query.trim() ? query : asked, status: wanted, hits: meaningHits(rows, model.dims, vector, world.byRow, filter) }
        meaningState = 'idle'
      } catch (failure) {
        console.warn('meaning search failed', failure)
        vectors = undefined
        meaningState = 'failed'
      }
    }, 250)
    return () => clearTimeout(timer)
  })

  $effect(() => {
    hits
    cursor = 0
  })
  // The map highlights search hits; with no query, a status filter alone highlights every item with that status.
  $effect(() => {
    if (!onhits) return
    if (query.trim()) onhits(hits.map((hit) => hit.id))
    else if (status !== 'any' && app.world) onhits(app.world.items.filter((item) => keep(item.id)).map((item) => item.id))
    else onhits([])
  })

  // Only statuses that are actually used, with how many items carry each.
  const used = $derived.by(() => {
    const counts = new Map<string, number>()
    for (const item of app.world?.items ?? []) counts.set(item.status, (counts.get(item.status) ?? 0) + 1)
    return kinds.filter((kind) => counts.has(kind)).map((kind) => ({ kind, count: counts.get(kind)! }))
  })

  function global(event: KeyboardEvent) {
    if (!shortcut || event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
    const target = event.target as HTMLElement | null
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
    event.preventDefault()
    focus()
  }

  $effect(() => {
    if (autofocus) input.focus({ preventScroll: true })
  })

  function pick(id: string) {
    open = false
    input.blur()
    onpick(id)
  }

  function onkey(event: KeyboardEvent) {
    if (event.key === 'ArrowDown') cursor = Math.min(cursor + 1, hits.length - 1)
    else if (event.key === 'ArrowUp') cursor = Math.max(cursor - 1, 0)
    else if (event.key === 'Enter' && hits[cursor]) pick(hits[cursor].id)
    else if (event.key === 'Escape') {
      if (query) query = ''
      else {
        open = false
        input.blur()
      }
    } else return
    event.preventDefault()
    event.stopPropagation()
  }

  export function focus() {
    input.focus()
    input.select()
  }
</script>

<svelte:window onkeydown={global} />
<div class="search" class:open={open && query.trim() !== ''} bind:this={box}
  onfocusout={(event) => { if (!box.contains(event.relatedTarget as Node | null)) open = false }}>
  <div class="box">
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5 21 21" /></svg>
    <input
      bind:this={input}
      bind:value={query}
      {placeholder}
      aria-label={placeholder}
      spellcheck="false"
      autocomplete="off"
      onfocus={() => (open = true)}
      oninput={() => (open = true)}
      onkeydown={onkey}
    />
    {#if shortcut && !query}<kbd aria-hidden="true">/</kbd>{/if}
    <select bind:value={status} aria-label="Filter by status">
      <option value="any">any status</option>
      <option value="read">read</option>
      <option value="unread">not read</option>
      {#each used as entry (entry.kind)}
        <option value={entry.kind}>{entry.kind} ({entry.count})</option>
      {/each}
    </select>
  </div>
  {#if open && query.trim() !== ''}
    <ul class="results" class:compact>
      {#each hits as hit, index (hit.id)}
        {@const item = app.item(hit.id)}
        {#if item}
          <li>
            <button class:cursor={index === cursor} onclick={() => pick(item.id)} onmouseenter={() => (cursor = index)}>
              <Thumb image={item.image} host={item.host} size={36} />
              <span class="words">
                <span class="title">{item.title}</span>
                <span class="meta">
                  <i style:background={statusColor(item.status)}></i>{item.status} · {item.host}
                </span>
              </span>
              <span class="why {hit.why}">{hit.why === 'keyword' ? 'keyword' : 'similar ' + hit.score.toFixed(2)}</span>
            </button>
          </li>
        {/if}
      {/each}
      {#if !app.world}
        <li class="note">Loading your library…</li>
      {:else if hits.length === 0 && meaningState !== 'loading'}
        <li class="note">Nothing found.</li>
      {/if}
      {#if meaningState === 'loading'}
        <li class="note">Searching by meaning…</li>
      {:else if meaningState === 'failed'}
        <li class="note">Search by meaning is unavailable; showing keyword hits only.</li>
      {/if}
    </ul>
  {/if}
</div>

<style>
  .search {
    width: min(560px, calc(100vw - 32px));
    background: rgba(24, 26, 31, 0.94);
    border: 1px solid var(--line);
    border-radius: 12px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
    backdrop-filter: blur(8px);
  }

  .box {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 10px 0 12px;
    height: 42px;
  }

  svg {
    width: 17px;
    height: 17px;
    fill: none;
    stroke: var(--muted);
    stroke-width: 2;
    stroke-linecap: round;
    flex: none;
  }

  input {
    flex: 1;
    min-width: 0;
    background: none;
    border: 0;
    outline: 0;
    font-size: 15px;
  }

  input::placeholder {
    color: var(--faint);
  }

  select {
    background: var(--raised);
    border: 1px solid var(--line);
    border-radius: 7px;
    padding: 4px 6px;
    color: var(--muted);
    font-size: 12px;
  }

  .results {
    list-style: none;
    margin: 0;
    padding: 6px;
    border-top: 1px solid var(--line);
    max-height: min(70vh, 640px);
    overflow-y: auto;
  }

  .results.compact {
    max-height: min(42vh, 380px);
  }

  .results button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 6px 8px;
    border: 0;
    border-radius: 8px;
    background: none;
    text-align: left;
  }

  .results button.cursor {
    background: var(--raised);
  }

  .words {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .title {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .meta {
    color: var(--muted);
    font-size: 12px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .meta i {
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    margin-right: 5px;
  }

  .why {
    flex: none;
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    color: var(--muted);
    border: 1px solid var(--line);
  }

  .why.meaning {
    color: #7ed6c4;
    border-color: rgba(126, 214, 196, 0.35);
  }

  .note {
    padding: 8px 10px;
    color: var(--muted);
    font-size: 12px;
  }
</style>
