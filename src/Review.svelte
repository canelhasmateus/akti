<script lang="ts">
  import { onMount } from 'svelte'
  import { app } from './lib/app.svelte'
  import { excerptOf, readText } from './lib/data'
  import { grades, type Grade } from './lib/events'
  import { reviewQueue, triagePicks, type ReviewItem } from './lib/review'
  import { appUrl } from './lib/origin'
  import Markdown from './Markdown.svelte'
  import Thumb from './Thumb.svelte'

  const now = new Date()
  let revealed = $state(false)
  let excerpt = $state('')
  let recall = $state('')
  let skipped = $state(new Set<string>())

  const items = $derived<ReviewItem[]>(app.world?.items.map((item) => ({ id: item.id, status: item.status, region: item.region })) ?? [])
  const queue = $derived(app.world ? reviewQueue({ items, grades: app.overlay.grades, now }) : undefined)
  const current = $derived(queue ? [...queue.due, ...queue.fresh].find((id) => !skipped.has(id)) : undefined)
  const item = $derived(app.item(current))
  const triage = $derived(app.world ? triagePicks({ items, snoozed: app.overlay.snoozed, now, count: 6, exclude: skipped }) : [])
  const labels: Record<Grade, string> = { forgot: 'Forgot', vague: 'Vague', clear: 'Clear', retire: 'Retire' }

  $effect(() => {
    const shown = item
    revealed = false
    recall = ''
    excerpt = ''
    if (shown) readText(shown).then((body) => { if (item === shown) excerpt = excerptOf(body, shown.title) }).catch(() => {})
  })

  async function grade(value: Grade) {
    if (!current) return
    const id = current
    if (await app.send({ type: 'grade', item: id, grade: value })) skipped = new Set([...skipped, id])
  }
  async function triageAs(id: string, action: 'read' | 'snooze' | 'drop') {
    const sent =
      action === 'snooze'
        ? await app.send({ type: 'snooze', item: id, until: new Date(Date.now() + 30 * 86400_000).toISOString() })
        : await app.send({ type: 'set_status', item: id, kind: action === 'read' ? 'Done' : 'Bad' })
    if (sent) skipped = new Set([...skipped, id])
  }
  onMount(() => app.load(true))
</script>

<main>
  <nav><a href="/">Akti</a> <a href="/map">Map</a> <span>{queue ? `${queue.doneToday} done today, ${queue.left} left` : ''}</span></nav>
  {#if app.loading}
    <p class="muted">loading…</p>
  {:else if item}
    <article>
      <header>
        <Thumb image={item.image} host={item.host} size={64} />
        <div>
          <h1>{item.title}</h1>
          <div class="muted">{item.host} · <a href={appUrl(`/map?focus=${item.id}`)}>on the map →</a></div>
        </div>
      </header>
      {#if !revealed}
        <p class="muted">What do you remember about this? Write it down, then reveal.</p>
        <textarea bind:value={recall} rows="4" placeholder="Your recall (saved as a note if you keep it)"></textarea>
        <button class="main" onclick={() => (revealed = true)}>Reveal</button>
      {:else}
        {#each app.overlay.comments.get(item.id) ?? [] as entry (entry.id)}
          <div class="note"><Markdown text={entry.text} /></div>
        {/each}
        {#if excerpt}<blockquote>{excerpt}</blockquote>{:else}<p class="muted">No text saved for this page.</p>{/if}
        <p><a href={item.url} target="_blank" rel="noreferrer">Open the page</a>
          {#if recall.trim()}· <button class="link" onclick={() => app.send({ type: 'comment', item: item.id, text: recall.trim() }).then(() => (recall = ''))}>keep my recall as a note</button>{/if}</p>
        <div class="grades">
          {#each grades as value (value)}<button class={value} onclick={() => grade(value)}>{labels[value]}</button>{/each}
        </div>
      {/if}
    </article>
  {:else}
    <p class="muted">Nothing due. Come back tomorrow.</p>
  {/if}

  {#if triage.length}
    <h2>From the queue</h2>
    {#each triage as id (id)}
      {@const entry = app.item(id)}
      {#if entry}
        <div class="row">
          <Thumb image={entry.image} host={entry.host} size={32} />
          <a href={entry.url} target="_blank" rel="noreferrer">{entry.title}</a>
          <span class="actions">
            <button onclick={() => triageAs(id, 'read')}>Read</button>
            <button onclick={() => triageAs(id, 'snooze')}>Snooze 30d</button>
            <button onclick={() => triageAs(id, 'drop')}>Drop</button>
          </span>
        </div>
      {/if}
    {/each}
  {/if}
</main>

<style>
  main { max-width: 760px; margin: 0 auto; padding: 24px; }
  nav { display: flex; gap: 16px; margin-bottom: 24px; }
  nav a, a { color: var(--accent); }
  nav span, .muted { color: var(--muted); }
  article { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 20px; }
  header { display: flex; gap: 14px; align-items: center; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  textarea { width: 100%; box-sizing: border-box; background: var(--raised); color: var(--text); border: 1px solid var(--line); border-radius: 6px; padding: 8px; font: inherit; }
  button { cursor: pointer; background: var(--raised); color: var(--text); border: 1px solid var(--line); border-radius: 6px; padding: 5px 12px; }
  .main { margin-top: 8px; }
  .link { background: none; border: none; color: var(--accent); padding: 0; }
  blockquote { border-left: 3px solid var(--line); margin: 12px 0; padding-left: 12px; color: var(--muted); white-space: pre-wrap; }
  .note { border-left: 3px solid var(--accent); padding-left: 10px; margin: 10px 0; }
  .grades { display: flex; gap: 8px; margin-top: 12px; }
  .forgot { border-color: #d66; } .vague { border-color: #db4; } .clear { border-color: #6c6; } .retire { border-color: #888; }
  h2 { font-size: 14px; color: var(--muted); text-transform: uppercase; margin-top: 32px; }
  .row { display: flex; align-items: center; gap: 10px; padding: 6px 0; border-bottom: 1px solid var(--line); }
  .row a { color: var(--text); flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-decoration: none; }
  .actions { display: flex; gap: 4px; }
  .actions button { font-size: 12px; padding: 3px 8px; }
</style>
