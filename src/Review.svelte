<script lang="ts">
  import { onMount } from 'svelte'
  import { app } from './lib/app.svelte'
  import { excerptOf, readText, type Item } from './lib/data'
  import { grades, type Draft, type Grade } from './lib/events'
  import { ago } from './lib/look'
  import { appUrl } from './lib/origin'
  import { interval, preview, reviewQueue, triagePicks, type ReviewItem } from './lib/review'
  import Markdown from './Markdown.svelte'
  import Nav from './Nav.svelte'
  import Thumb from './Thumb.svelte'
  import Toast from './Toast.svelte'

  const now = new Date()
  const asked = new URLSearchParams(location.search).get('item') ?? undefined
  let revealed = $state(false)
  let blank = $state(false)
  let excerpt = $state<string>()
  let recall = $state('')
  let keep = $state(true)
  let done = $state(new Set<string>())
  let total = $state(0)
  let box = $state<HTMLTextAreaElement>()

  const items = $derived<ReviewItem[]>(app.world?.items.map((item) => ({ id: item.id, status: item.status, region: item.region })) ?? [])
  const queue = $derived(app.world ? reviewQueue({ items, grades: app.overlay.grades, now }) : undefined)
  const list = $derived.by(() => {
    if (!queue) return []
    const ids = [...queue.due, ...queue.fresh].filter((id) => !done.has(id))
    return asked && ids.includes(asked) ? [asked, ...ids.filter((id) => id !== asked)] : ids
  })
  const current = $derived(list[0])
  const item = $derived(app.item(current))
  const notes = $derived(current ? (app.overlay.comments.get(current) ?? []) : [])
  const next = $derived(current ? preview(app.overlay.grades.get(current) ?? [], now) : undefined)
  const history = $derived(current ? (app.overlay.grades.get(current) ?? []) : [])
  const triage = $derived(app.world ? triagePicks({ items, snoozed: app.overlay.snoozed, now, count: 6, exclude: done }) : [])
  const labels: Record<Grade, string> = { forgot: 'Forgot', vague: 'Vague', clear: 'Clear', retire: 'Retire' }
  const hints: Record<Grade, string> = { forgot: 'Did not remember it', vague: 'Remembered parts', clear: 'Remembered it well', retire: 'Stop reviewing this' }

  // The total for "2 of 5" is fixed when the session's list first appears, so it does not shrink as you go.
  $effect(() => { if (queue && total === 0) total = list.length })
  $effect(() => { document.title = list.length ? `Review (${list.length}) · Akti` : 'Review · Akti' })

  $effect(() => {
    const shown = item
    revealed = false
    blank = false
    recall = ''
    keep = true
    excerpt = undefined
    if (!shown) return
    readText(shown).then((body) => { if (item === shown) excerpt = excerptOf(body, shown.title) }).catch(() => { if (item === shown) excerpt = '' })
    queueMicrotask(() => box?.focus({ preventScroll: true }))
  })

  function reveal(nothing = false) {
    blank = nothing
    revealed = true
  }

  function grade(value: Grade) {
    if (!current || !item) return
    // Read everything about this item before hiding it: item and next switch to the following one at once.
    const id = current
    const text = `${labels[value]}: ${short(item)}${value === 'retire' ? '' : ` · back in ${interval(next?.[value], now)}`}`
    const drafts: Draft[] = [{ type: 'grade', item: id, grade: value }]
    if (keep && recall.trim()) drafts.push({ type: 'comment', item: id, text: `Recall ${new Date().toISOString().slice(0, 10)}: ${recall.trim()}` })
    done = new Set([...done, id])
    app.later(text, ...drafts)
    wrapUndo(() => { done = new Set([...done].filter((other) => other !== id)) })
  }

  function triageAs(entry: Item, action: 'done' | 'later' | 'drop') {
    done = new Set([...done, entry.id])
    if (action === 'later') app.later(`Snoozed for 30 days: ${short(entry)}`, { type: 'snooze', item: entry.id, until: new Date(Date.now() + 30 * 86400_000).toISOString() })
    else app.later(`${action === 'done' ? 'Marked done' : 'Dropped'}: ${short(entry)}`, { type: 'set_status', item: entry.id, kind: action === 'done' ? 'Done' : 'Bad' })
    wrapUndo(() => { done = new Set([...done].filter((other) => other !== entry.id)) })
  }

  function wrapUndo(restore: () => void) {
    const undo = app.toast?.undo
    if (app.toast && undo) app.toast = { ...app.toast, undo: () => { undo(); restore() } }
  }

  function short(entry: Item): string {
    return entry.title.length > 40 ? entry.title.slice(0, 40) + '…' : entry.title
  }

  function keys(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null
    const typing = target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)
    if (!revealed) {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && recall.trim()) { event.preventDefault(); reveal() }
      return
    }
    if (typing || event.metaKey || event.ctrlKey || event.altKey) return
    const index = Number(event.key) - 1
    if (index >= 0 && index < grades.length) { event.preventDefault(); grade(grades[index]) }
  }

  onMount(() => app.load(true))
</script>

<svelte:window onkeydown={keys} />

<div class="page">
  <Nav current="review" due={queue ? list.length : undefined} />

  <div class="column">
    {#if app.loading && !app.world}
      <article class="skeleton" aria-label="Loading"></article>
    {:else if item}
      <div class="progress" aria-label="Progress">
        <span>{Math.min(total, total - list.length + 1)} of {total}</span>
        <div class="bar"><div style="width:{total ? ((total - list.length) / total) * 100 : 0}%"></div></div>
      </div>
      <article>
        <header>
          <Thumb image={item.image} host={item.host} size={64} />
          <div class="head">
            <h1><a href={item.url} target="_blank" rel="noreferrer">{item.title}</a></h1>
            <div class="muted">
              {item.site ?? item.host}
              {#if item.savedAt}· saved {ago(item.savedAt)}{/if}
              {#if history.length}· reviewed {history.length}×{:else}· first review{/if}
              · <a href={appUrl(`/map?focus=${item.id}`)}>on the map</a>
            </div>
          </div>
        </header>

        {#if !revealed}
          <label class="prompt" for="recall">What do you remember about this? Write a line or two, then check.</label>
          <textarea id="recall" bind:this={box} bind:value={recall} rows="4" placeholder="Key idea, why it mattered, what you'd tell a friend…"></textarea>
          <div class="row">
            <button class="btn primary" disabled={!recall.trim()} onclick={() => reveal()}>Check my recall <kbd>Ctrl ↵</kbd></button>
            <button class="btn quiet" onclick={() => reveal(true)}>I don't remember</button>
          </div>
        {:else}
          <div class="compare">
            {#if recall.trim()}
              <div class="side">
                <h2>You wrote</h2>
                <p class="yours">{recall}</p>
                <label class="keep"><input type="checkbox" bind:checked={keep} /> Save as a note</label>
              </div>
            {/if}
            <div class="side">
              {#if notes.length}
                <h2>Your notes</h2>
                {#each notes as entry (entry.id)}<div class="note"><Markdown text={entry.text} /></div>{/each}
              {/if}
              <h2>From the page</h2>
              {#if excerpt === undefined}<p class="muted">Loading…</p>
              {:else if excerpt}<blockquote>{excerpt}</blockquote>
              {:else}<p class="muted">No text was saved for this page. <a href={item.url} target="_blank" rel="noreferrer">Open it</a> to check.</p>{/if}
            </div>
          </div>
          <div class="grades" role="group" aria-label="How well did you remember it?">
            {#each grades as value, index (value)}
              <button class="grade {value}" class:suggested={blank && value === 'forgot'} title={hints[value]} onclick={() => grade(value)}>
                <span class="label">{labels[value]} <kbd>{index + 1}</kbd></span>
                <span class="when">{value === 'retire' ? 'never again' : interval(next?.[value], now)}</span>
              </button>
            {/each}
          </div>
        {/if}
      </article>
    {:else if queue}
      <article class="empty">
        <h1>All caught up</h1>
        <p class="muted">{queue.doneToday ? `You reviewed ${queue.doneToday} today.` : 'Nothing is due today.'} New reviews appear as you mark things Done, Good or Premium.</p>
        <div class="row"><a class="btn" href={appUrl('/')}>Home</a><a class="btn" href={appUrl('/map')}>Explore the map</a></div>
      </article>
    {:else if app.error}
      <p class="muted">{app.error}</p>
    {/if}

    {#if triage.length}
      <h2 class="section">From your queue <span>read it, push it back, or let it go</span></h2>
      <ul class="queue">
        {#each triage as id (id)}
          {@const entry = app.item(id)}
          {#if entry}
            <li>
              <Thumb image={entry.image} host={entry.host} size={36} />
              <a class="words" href={entry.url} target="_blank" rel="noreferrer">
                <span class="title">{entry.title}</span>
                <span class="host">{entry.host}{#if entry.savedAt} · saved {ago(entry.savedAt)}{/if}</span>
              </a>
              <span class="actions">
                <button class="btn" onclick={() => triageAs(entry, 'done')} title="I read it">Done</button>
                <button class="btn" onclick={() => triageAs(entry, 'later')} title="Hide for 30 days">Later</button>
                <button class="btn" onclick={() => triageAs(entry, 'drop')} title="Not interested">Drop</button>
              </span>
            </li>
          {/if}
        {/each}
      </ul>
    {/if}
  </div>
</div>
<Toast />

<style>
  .column { max-width: 760px; margin: 18px auto 0; }
  a { color: var(--accent); }
  .muted { color: var(--muted); }
  .progress { display: flex; align-items: center; gap: 12px; color: var(--muted); font-size: 12px; margin-bottom: 10px; }
  .bar { flex: 1; height: 4px; border-radius: 2px; background: var(--raised); overflow: hidden; }
  .bar div { height: 100%; background: var(--accent); transition: width 0.25s; }
  article { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 22px; }
  article.skeleton { height: 260px; animation: pulse 1.2s ease-in-out infinite alternate; }
  @keyframes pulse { from { opacity: 0.45 } to { opacity: 0.8 } }
  header { display: flex; gap: 16px; align-items: center; }
  .head { min-width: 0; }
  h1 { font-size: 20px; margin: 0 0 6px; line-height: 1.3; }
  h1 a { color: var(--text); text-decoration: none; }
  h1 a:hover { text-decoration: underline; }
  .head .muted { font-size: 13px; }
  .prompt { display: block; color: var(--muted); margin: 20px 0 8px; }
  textarea { width: 100%; box-sizing: border-box; background: var(--raised); color: var(--text); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; font: inherit; line-height: 1.5; resize: vertical; }
  textarea:focus { border-color: #5a5f6b; }
  .row { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
  .btn.primary kbd { color: #5a4a10; border-color: #c9a93a; }
  .compare { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 20px; margin-top: 18px; }
  .side h2 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin: 0 0 8px; }
  .side h2:not(:first-child) { margin-top: 16px; }
  .yours { white-space: pre-wrap; margin: 0; padding: 10px 12px; background: var(--raised); border-radius: 8px; line-height: 1.5; }
  .keep { display: flex; gap: 6px; align-items: center; color: var(--muted); font-size: 12px; margin-top: 8px; }
  blockquote { margin: 0; padding-left: 12px; border-left: 3px solid var(--line); color: var(--muted); line-height: 1.55; max-height: 260px; overflow-y: auto; }
  .note { border-left: 3px solid var(--accent); padding-left: 10px; margin: 8px 0; }
  .grades { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 22px; }
  .grade { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 10px 6px; border-radius: 10px; background: var(--raised); border: 1px solid var(--line); color: var(--text); }
  .grade .label { font-weight: 600; display: flex; gap: 6px; align-items: center; }
  .grade .when { color: var(--muted); font-size: 12px; }
  .grade:hover { background: #262a33; }
  .forgot { border-color: #8a4040; } .forgot:hover { border-color: #d66; }
  .vague { border-color: #7d6a2a; } .vague:hover { border-color: #db4; }
  .clear { border-color: #3d6e3d; } .clear:hover { border-color: #6c6; }
  .retire { border-color: var(--line); color: var(--muted); }
  .suggested { box-shadow: 0 0 0 2px #d66 inset; }
  .empty h1 { margin-bottom: 8px; }
  .section { font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin: 36px 0 10px; font-weight: 600; }
  .section span { text-transform: none; letter-spacing: 0; color: var(--faint); font-weight: normal; margin-left: 8px; }
  .queue { list-style: none; margin: 0; padding: 0; }
  .queue li { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--line); }
  .words { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; text-decoration: none; color: var(--text); }
  .words .title { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; line-height: 1.3; }
  .words:hover .title { text-decoration: underline; }
  .words .host { color: var(--muted); font-size: 12px; }
  .actions { display: flex; gap: 4px; flex: none; }
  .actions .btn { font-size: 12px; padding: 4px 9px; }
  @media (max-width: 600px) {
    .grades { grid-template-columns: repeat(2, 1fr); }
    .queue li { flex-wrap: wrap; }
    .actions { width: 100%; padding-left: 48px; }
  }
</style>
