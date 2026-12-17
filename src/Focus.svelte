<script lang="ts">
  import { app } from './lib/app.svelte'
  import { connectionsOf, secondHop } from './lib/graph'
  import { chooserKinds, type Kind } from './lib/kinds'
  import { ago, statusColor, typeColor, typeLabel } from './lib/look'
  import Markdown from './Markdown.svelte'
  import Search from './Search.svelte'
  import Thumb from './Thumb.svelte'

  let { id, hop, onpick, onhop, onclose }: { id: string; hop: boolean; onpick: (id: string) => void; onhop: (on: boolean) => void; onclose: () => void } = $props()

  const shown = 8
  const item = $derived(app.item(id))
  const groups = $derived(app.world ? connectionsOf(app.world, app.overlay, id, 200) : [])
  const hops = $derived(hop && app.world ? secondHop(app.world, app.overlay, id, groups.map((group) => ({ ...group, edges: group.edges.slice(0, shown) }))) : [])
  const comments = $derived(app.overlay.comments.get(id) ?? [])
  let draft = $state('')
  let editing = $state<string>()
  let editText = $state('')
  let connecting = $state(false)
  let expanded = $state(new Set<string>())

  // Statuses grouped by what they mean, each with the same key as the extension's save chooser.
  const keyOf = new Map(chooserKinds.map((choice) => [choice.kind, choice.key]))
  const sets: { label: string; kinds: Kind[] }[] = [
    { label: 'To read', kinds: ['Queue', 'Revisit'] },
    { label: 'Read', kinds: ['Done', 'Good', 'Premium', 'Bad'] },
    { label: 'Kind', kinds: ['History', 'Tool', 'Wrote'] }
  ]
  const listed = new Set(sets.flatMap((set) => set.kinds))

  $effect(() => {
    void id
    connecting = false
    editing = undefined
    expanded = new Set()
  })

  function setStatus(kind: Kind) {
    if (!item || item.status === kind) return
    app.later(`Marked ${kind}`, { type: 'set_status', item: id, kind })
  }

  async function comment() {
    if (!draft.trim()) return
    if (await app.send({ type: 'comment', item: id, text: draft.trim() })) draft = ''
  }
  async function saveEdit(comment: string) {
    if (await app.send({ type: 'edit_comment', comment, text: editText })) editing = undefined
  }

  function keys(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
    if (event.key === 'o' && item) {
      window.open(item.url, '_blank', 'noreferrer')
      event.preventDefault()
      return
    }
    const choice = chooserKinds.find((entry) => entry.key === event.key)
    if (!choice) return
    event.preventDefault()
    setStatus(choice.kind)
  }
</script>

<svelte:window onkeydown={keys} />

{#if item}
  <aside aria-label="Selected item">
    <div class="grip" aria-hidden="true"></div>
    <header>
      <Thumb image={item.image} host={item.host} size={56} />
      <div class="head">
        <a class="title" href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
        <div class="meta">
          {item.site ?? item.host}
          {#if item.published}· published {item.published.slice(0, 10)}{/if}
          {#if item.savedAt}· saved {ago(item.savedAt)}{/if}
        </div>
      </div>
      <button class="close" onclick={onclose} aria-label="Close" title="Close (Esc)">×</button>
    </header>

    <div class="actions">
      <a class="btn primary" href={item.url} target="_blank" rel="noreferrer">Open <kbd>o</kbd></a>
    </div>

    <div class="status" role="group" aria-label="Status">
      {#each sets as set (set.label)}
        <div class="set">
          <span class="set-label">{set.label}</span>
          {#each set.kinds as kind (kind)}
            <button class:on={item.status === kind} style="--dot:{statusColor(kind)}" aria-pressed={item.status === kind} onclick={() => setStatus(kind)}>
              <i></i>{kind}<kbd>{keyOf.get(kind)}</kbd>
            </button>
          {/each}
        </div>
      {/each}
      {#if !listed.has(item.status)}
        <div class="set"><span class="set-label">Other</span>
          <button class="on" style="--dot:{statusColor(item.status)}" aria-pressed="true"><i></i>{item.status}</button>
        </div>
      {/if}
    </div>

    <section>
      <h3>Notes</h3>
      {#each comments as entry (entry.id)}
        <div class="comment">
          <div class="when">{entry.at.slice(0, 16).replace('T', ' ')}{entry.edited ? ' (edited)' : ''}
            <button class="link" onclick={() => { editing = entry.id; editText = entry.text }}>edit</button>
          </div>
          {#if editing === entry.id}
            <textarea bind:value={editText} rows="3"></textarea>
            <div class="row">
              <button class="btn" onclick={() => saveEdit(entry.id)}>Save</button>
              <button class="btn quiet" onclick={() => (editing = undefined)}>Cancel</button>
            </div>
          {:else}
            <Markdown text={entry.text} />
          {/if}
        </div>
      {/each}
      <textarea placeholder="Add a note (Markdown). Ctrl+Enter saves." bind:value={draft} rows="2"
        onkeydown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) comment() }}></textarea>
      {#if draft.trim()}<button class="btn" onclick={comment}>Add note</button>{/if}
    </section>

    <section>
      <h3>Connections</h3>
      {#if connecting}
        <Search onpick={(other) => { if (other !== id) app.send({ type: 'connect', a: id, b: other }); connecting = false }} autofocus placeholder="Find an item to connect" />
        <button class="btn quiet" onclick={() => (connecting = false)}>Cancel</button>
      {:else}
        <button class="btn" onclick={() => (connecting = true)}>+ Connect to…</button>
      {/if}
      {#if app.world && app.world.edges.size === 0}<p class="muted">Loading connections…</p>{/if}
      {#each groups as group (group.type)}
        <h4 style="color:{typeColor(group.type)}">{typeLabel(group.type)} <span>{group.total}</span></h4>
        {#each expanded.has(group.type) ? group.edges : group.edges.slice(0, shown) as edge (edge.other)}
          {@const other = app.item(edge.other)}
          {#if other}
            <div class="edge">
              <button class="link pick" onclick={() => onpick(other.id)} title={other.title}>{other.title}</button>
              <span class="host">{other.host}</span>
              {#if group.type !== 'came_from'}
                <button class="link x" title="Hide this connection" aria-label="Hide connection to {other.title}"
                  onclick={() => app.later('Connection hidden', { type: 'dismiss', a: id, b: other.id, connection: group.type })}>×</button>
              {/if}
            </div>
          {/if}
        {/each}
        {#if group.edges.length > shown}
          <button class="link more" onclick={() => (expanded = new Set(expanded.has(group.type) ? [...expanded].filter((type) => type !== group.type) : [...expanded, group.type]))}>
            {expanded.has(group.type) ? 'Show fewer' : `Show all ${group.edges.length}`}
          </button>
        {/if}
      {/each}
      {#if groups.length}
        <label class="hop" title="Also list what the items above are connected to">
          <input type="checkbox" checked={hop} onchange={(event) => onhop(event.currentTarget.checked)} /> Show connections of connections
        </label>
      {/if}
      {#if hops.length}
        <h4>Connections of connections</h4>
        {#each hops.slice(0, 24) as entry (entry.from + entry.other + entry.type)}
          {@const other = app.item(entry.other)}
          {#if other}
            <div class="edge"><button class="link pick" onclick={() => onpick(other.id)} title={other.title}>{other.title}</button>
              <span class="host" style="color:{typeColor(entry.type)}">via {app.item(entry.from)?.title.slice(0, 24)}</span></div>
          {/if}
        {/each}
      {/if}
    </section>
  </aside>
{/if}

<style>
  aside { position: fixed; top: 66px; right: 12px; bottom: 12px; width: 380px; overflow-y: auto; overscroll-behavior: contain; background: var(--panel);
    border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px 20px; box-shadow: 0 10px 40px #0008; z-index: 15; box-sizing: border-box; }
  .grip { display: none; }
  header { display: flex; gap: 12px; align-items: flex-start; }
  .head { flex: 1; min-width: 0; }
  .title { color: var(--text); font-weight: 600; text-decoration: none; font-size: 15px; line-height: 1.3; }
  .title:hover { text-decoration: underline; }
  .meta, .when, .host { color: var(--muted); font-size: 12px; }
  .meta { margin-top: 4px; }
  .close { flex: none; background: none; border: 0; color: var(--muted); font-size: 22px; line-height: 1; width: 30px; height: 30px; border-radius: 8px; margin: -4px -6px 0 0; }
  .close:hover { background: var(--raised); color: var(--text); }
  .actions { display: flex; gap: 8px; margin: 12px 0 4px; }
  .actions kbd { color: #5a4a10; border-color: #c9a93a; }
  .status { display: flex; flex-direction: column; gap: 6px; margin: 12px 0 4px; }
  .set { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
  .set-label { width: 54px; color: var(--faint); font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; }
  .status button { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; padding: 3px 8px; border-radius: 999px; border: 1px solid var(--line); background: none; color: var(--muted); }
  .status button:hover { color: var(--text); border-color: #474d5a; }
  .status button i { width: 7px; height: 7px; border-radius: 50%; background: var(--dot); opacity: 0.6; }
  .status button kbd { font-size: 10px; padding: 0 3px; }
  .status button.on { border-color: var(--dot); color: var(--text); background: var(--raised); }
  .status button.on i { opacity: 1; }
  section { margin-top: 18px; }
  h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin: 0 0 8px; }
  h4 { font-size: 12px; margin: 14px 0 4px; }
  h4 span { color: var(--faint); font-weight: normal; }
  .hop { display: flex; align-items: center; gap: 6px; margin-top: 12px; color: var(--muted); font-size: 12px; }
  textarea { width: 100%; box-sizing: border-box; background: var(--raised); color: var(--text); border: 1px solid var(--line); border-radius: 8px; padding: 8px; font: inherit; resize: vertical; }
  textarea:focus { border-color: #5a5f6b; }
  section > .btn, .row { margin-top: 6px; }
  .row { display: flex; gap: 6px; }
  .link { background: none; border: none; color: var(--accent); padding: 0; font: inherit; }
  .more { font-size: 12px; margin-top: 4px; }
  .comment { border-left: 2px solid var(--line); padding-left: 10px; margin: 10px 0; }
  .edge { display: flex; gap: 6px; align-items: baseline; font-size: 13px; padding: 3px 0; }
  .pick { color: var(--text); text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 0 1 auto; }
  .pick:hover { text-decoration: underline; }
  .edge .host { flex: none; max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .x { color: var(--faint); margin-left: auto; padding: 0 4px; font-size: 15px; }
  .x:hover { color: var(--text); }
  .muted { color: var(--muted); font-size: 12px; }
  @media (max-width: 760px) {
    aside { top: auto; left: 0; right: 0; bottom: 0; width: auto; max-height: 58vh; border-radius: 16px 16px 0 0; border-bottom: 0; padding-top: 8px; }
    .grip { display: block; width: 40px; height: 4px; border-radius: 2px; background: var(--line); margin: 0 auto 10px; }
  }
</style>
