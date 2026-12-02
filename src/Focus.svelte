<script lang="ts">
  import { app } from './lib/app.svelte'
  import { connectionsOf, secondHop } from './lib/graph'
  import { chooserKinds } from './lib/kinds'
  import { ago, statusColor, typeColor, typeLabel } from './lib/look'
  import Markdown from './Markdown.svelte'
  import Search from './Search.svelte'
  import Thumb from './Thumb.svelte'

  let { id, hop, onpick, onhop }: { id: string; hop: boolean; onpick: (id: string) => void; onhop: (on: boolean) => void } = $props()

  const item = $derived(app.item(id))
  const groups = $derived(app.world ? connectionsOf(app.world, app.overlay, id) : [])
  const hops = $derived(hop && app.world ? secondHop(app.world, app.overlay, id, groups) : [])
  const comments = $derived(app.overlay.comments.get(id) ?? [])
  let draft = $state('')
  let editing = $state<string>()
  let editText = $state('')
  let connecting = $state(false)

  async function comment() {
    if (!draft.trim()) return
    if (await app.send({ type: 'comment', item: id, text: draft.trim() })) draft = ''
  }
  async function saveEdit(comment: string) {
    if (await app.send({ type: 'edit_comment', comment, text: editText })) editing = undefined
  }
</script>

{#if item}
  <aside>
    <header>
      <Thumb image={item.image} host={item.host} size={56} />
      <div>
        <a class="title" href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
        <div class="meta">
          {item.host}
          {#if item.published}· published {item.published.slice(0, 10)}{/if}
          {#if item.savedAt}· saved {ago(item.savedAt)}{/if}
        </div>
      </div>
    </header>

    <div class="status">
      {#each chooserKinds as choice (choice.kind)}
        <button
          class:on={item.status === choice.kind}
          style="--dot:{statusColor(choice.kind)}"
          onclick={() => app.send({ type: 'set_status', item: id, kind: choice.kind })}>{choice.kind}</button>
      {/each}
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
            <button onclick={() => saveEdit(entry.id)}>save</button>
            <button class="link" onclick={() => (editing = undefined)}>cancel</button>
          {:else}
            <Markdown text={entry.text} />
          {/if}
        </div>
      {/each}
      <textarea placeholder="Add a note (Markdown)" bind:value={draft} rows="2"
        onkeydown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) comment() }}></textarea>
      <button onclick={comment} disabled={!draft.trim()}>Add note</button>
    </section>

    <section>
      <h3>Connections
        <label class="hop"><input type="checkbox" checked={hop} onchange={(event) => onhop(event.currentTarget.checked)} /> second hop</label>
      </h3>
      {#if connecting}
        <Search onpick={(other) => { if (other !== id) app.send({ type: 'connect', a: id, b: other }); connecting = false }} />
      {:else}
        <button onclick={() => (connecting = true)}>Connect to…</button>
      {/if}
      {#each groups as group (group.type)}
        <h4 style="color:{typeColor(group.type)}">{typeLabel(group.type)} <span>{group.total}</span></h4>
        {#each group.edges as edge (edge.other)}
          {@const other = app.item(edge.other)}
          {#if other}
            <div class="edge">
              <button class="link pick" onclick={() => onpick(other.id)}>{other.title}</button>
              <span class="host">{other.host}</span>
              {#if group.type !== 'came_from'}
                <button class="link x" title="dismiss" onclick={() => app.send({ type: 'dismiss', a: id, b: other.id, connection: group.type })}>×</button>
              {/if}
            </div>
          {/if}
        {/each}
      {/each}
      {#if hops.length}
        <h4>Second hop</h4>
        {#each hops.slice(0, 24) as entry (entry.from + entry.other + entry.type)}
          {@const other = app.item(entry.other)}
          {#if other}
            <div class="edge"><button class="link pick" onclick={() => onpick(other.id)}>{other.title}</button>
              <span class="host" style="color:{typeColor(entry.type)}">via {app.item(entry.from)?.title.slice(0, 24)}</span></div>
          {/if}
        {/each}
      {/if}
    </section>
  </aside>
{/if}

<style>
  aside { position: absolute; top: 64px; right: 12px; bottom: 12px; width: 380px; overflow-y: auto; background: var(--panel);
    border: 1px solid var(--line); border-radius: 10px; padding: 14px; box-shadow: 0 10px 40px #0008; }
  header { display: flex; gap: 10px; }
  .title { color: var(--text); font-weight: 600; text-decoration: none; }
  .title:hover { text-decoration: underline; }
  .meta, .when, .host { color: var(--muted); font-size: 12px; }
  .status { display: flex; flex-wrap: wrap; gap: 4px; margin: 12px 0; }
  .status button { font-size: 12px; padding: 2px 7px; border-radius: 10px; border: 1px solid var(--line); background: none; color: var(--muted); cursor: pointer; }
  .status button.on { border-color: var(--dot); color: var(--text); background: var(--raised); }
  h3 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); display: flex; justify-content: space-between; }
  h4 { font-size: 12px; margin: 10px 0 4px; }
  h4 span { color: var(--faint); }
  .hop { text-transform: none; font-weight: normal; }
  textarea { width: 100%; box-sizing: border-box; background: var(--raised); color: var(--text); border: 1px solid var(--line); border-radius: 6px; padding: 6px; font: inherit; }
  button { cursor: pointer; }
  section > button, .comment > button { background: var(--raised); color: var(--text); border: 1px solid var(--line); border-radius: 6px; padding: 3px 9px; margin-top: 4px; }
  .link { background: none; border: none; color: var(--accent); padding: 0; font: inherit; }
  .comment { border-left: 2px solid var(--line); padding-left: 8px; margin: 8px 0; }
  .edge { display: flex; gap: 6px; align-items: baseline; font-size: 13px; padding: 2px 0; }
  .pick { color: var(--text); text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 220px; }
  .x { color: var(--faint); margin-left: auto; }
</style>
