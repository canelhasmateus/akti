<script lang="ts">
  import { onMount } from 'svelte'
  import { app } from './lib/app.svelte'
  import type { Placed, World } from './lib/data'
  import { edgesOf } from './lib/graph'
  import { regionColor, statusColor, typeColor, weight } from './lib/look'
  import { ease, fit, pickCards, readPlace, toScreen, toWorld, writePlace, zoomAt, type View } from './lib/view'
  import Focus from './Focus.svelte'
  import Nav from './Nav.svelte'
  import Search from './Search.svelte'
  import Toast from './Toast.svelte'
  import { reviewQueue } from './lib/review'

  const place = readPlace(location.search)
  let canvas: HTMLCanvasElement
  let size = $state({ width: innerWidth, height: innerHeight })
  let view = $state<View>({ x: 0, y: 0, k: 1 })
  let focus = $state<string | undefined>(place.focus)
  let hop = $state(place.hop)
  let ready = false
  const card = { width: 190, height: 52 }
  const images = new Map<string, HTMLImageElement>()

  // Search hits are highlighted on the map; everything else is dimmed while a query is active.
  let highlight = $state.raw(new Set<string>())
  let hover = $state<{ id: string; x: number; y: number }>()
  const dueCount = $derived.by(() => {
    const world = app.world
    if (!world) return undefined
    const queue = reviewQueue({ items: world.items.map((item) => ({ id: item.id, status: item.status, region: item.region })), grades: app.overlay.grades, now: new Date() })
    return queue.due.length + queue.fresh.length
  })
  const hovered = $derived(hover ? app.item(hover.id) : undefined)

  const near = $derived(app.world ? app.world.spacing * view.k > 26 : false)
  const focusEdges = $derived(focus && app.world ? edgesOf(app.world, app.overlay, focus) : [])

  // Dots are drawn in one path per colour instead of one fill per item.
  type Batch = { color: string; members: Placed[] }
  const batches = $derived.by<Batch[]>(() => {
    const world = app.world
    if (!world) return []
    const groups = new Map<string, Placed[]>()
    for (const item of world.placed) {
      const color = regionColor(item.region, item.status === 'Queue' ? 0.45 : 0.9)
      const members = groups.get(color)
      if (members) members.push(item)
      else groups.set(color, [item])
    }
    return [...groups].map(([color, members]) => ({ color, members }))
  })

  function onScreen(pad = 40): Placed[] {
    const world = app.world
    if (!world) return []
    const { x, y, k } = view
    const hw = size.width / 2
    const hh = size.height / 2
    const out: Placed[] = []
    for (const item of world.placed) {
      const sx = (item.x - x) * k + hw
      const sy = (item.y - y) * k + hh
      if (sx > -pad && sy > -pad && sx < size.width + pad && sy < size.height + pad) out.push(item)
    }
    return out
  }

  const cards = $derived.by(() => {
    if (!near) return []
    const spots = onScreen()
      .map((item) => {
        const [sx, sy] = toScreen(view, size, item.x, item.y)
        return { id: item.id, sx, sy, item, rank: (item.id === focus ? 100 : 0) + (highlight.has(item.id) ? 50 : 0) + weight(item.status) }
      })
      .sort((a, b) => b.rank - a.rank)
    return pickCards(spots, card, 160)
  })

  function image(url: string | undefined) {
    if (!url) return undefined
    let found = images.get(url)
    if (!found) {
      found = new Image()
      found.referrerPolicy = 'no-referrer'
      found.onload = () => schedule()
      found.src = url
      images.set(url, found)
    }
    return found.complete && found.naturalWidth ? found : undefined
  }

  let frame = 0
  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw() })
  }

  function resizeCanvas() {
    if (!canvas) return
    const ratio = devicePixelRatio
    const width = Math.round(size.width * ratio)
    const height = Math.round(size.height * ratio)
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
  }

  const labelWidths = new Map<string, number>()
  function draw() {
    const world = app.world
    const context = canvas?.getContext('2d')
    if (!context || !world) return
    const ratio = devicePixelRatio
    const { x: vx, y: vy, k } = view
    const hw = size.width / 2
    const hh = size.height / 2
    const right = size.width + 8
    const bottom = size.height + 8
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, size.width, size.height)
    context.lineWidth = 1
    for (const region of world.regions) {
      const sx = (region.x - vx) * k + hw
      const sy = (region.y - vy) * k + hh
      const r = region.r * k
      if (sx + r < 0 || sy + r < 0 || sx - r > size.width || sy - r > size.height) continue
      context.beginPath()
      context.arc(sx, sy, r, 0, Math.PI * 2)
      context.fillStyle = regionColor(region.id, 0.06)
      context.fill()
      context.strokeStyle = regionColor(region.id, 0.25)
      context.stroke()
    }
    const focused = focus ? world.byId.get(focus) : undefined
    if (focused && focused.x !== undefined) {
      const [fx, fy] = toScreen(view, size, focused.x, focused.y!)
      for (const edge of focusEdges) {
        const other = world.byId.get(edge.other)
        if (!other || other.x === undefined) continue
        const [ox, oy] = toScreen(view, size, other.x, other.y!)
        context.beginPath()
        context.moveTo(fx, fy)
        context.lineTo(ox, oy)
        context.strokeStyle = typeColor(edge.type)
        context.globalAlpha = 0.35 + 0.5 * Math.min(1, edge.score)
        context.lineWidth = edge.type === 'manual' ? 2.5 : 1.2
        context.stroke()
        context.globalAlpha = 1
      }
    }
    const radius = Math.max(1.5, Math.min(5, world.spacing * k * 0.12))
    const tiny = radius < 2.2
    const searching = highlight.size > 0
    context.globalAlpha = searching ? 0.15 : 1
    for (const batch of batches) {
      context.fillStyle = batch.color
      if (tiny) {
        // At overview zoom a dot is a couple of pixels: squares look the same and are far cheaper than arcs.
        const side = radius * 1.8
        const half = side / 2
        for (const item of batch.members) {
          const sx = (item.x - vx) * k + hw
          const sy = (item.y - vy) * k + hh
          if (sx < -8 || sy < -8 || sx > right || sy > bottom) continue
          context.fillRect(sx - half, sy - half, side, side)
        }
      } else {
        context.beginPath()
        for (const item of batch.members) {
          const sx = (item.x - vx) * k + hw
          const sy = (item.y - vy) * k + hh
          if (sx < -8 || sy < -8 || sx > right || sy > bottom) continue
          context.moveTo(sx + radius, sy)
          context.arc(sx, sy, radius, 0, Math.PI * 2)
        }
        context.fill()
      }
    }
    context.globalAlpha = 1
    if (searching) {
      context.fillStyle = '#f2cf5b'
      context.strokeStyle = 'rgba(242, 207, 91, 0.45)'
      context.lineWidth = 6
      for (const id of highlight) {
        const item = world.byId.get(id)
        if (!item || item.x === undefined) continue
        const sx = (item.x - vx) * k + hw
        const sy = (item.y! - vy) * k + hh
        if (sx < -8 || sy < -8 || sx > right || sy > bottom) continue
        context.beginPath()
        context.arc(sx, sy, Math.max(4, radius + 1.5), 0, Math.PI * 2)
        context.stroke()
        context.fill()
      }
      context.lineWidth = 1
    }
    if (hover && hover.id !== focus) {
      const item = world.byId.get(hover.id)
      if (item && item.x !== undefined) {
        const [hx, hy] = toScreen(view, size, item.x, item.y!)
        context.beginPath()
        context.arc(hx, hy, radius + 3, 0, Math.PI * 2)
        context.strokeStyle = '#ffffff'
        context.lineWidth = 1.5
        context.stroke()
        context.lineWidth = 1
      }
    }
    if (focused && focused.x !== undefined) {
      const [fx, fy] = toScreen(view, size, focused.x, focused.y!)
      context.beginPath()
      context.arc(fx, fy, radius + 6, 0, Math.PI * 2)
      context.strokeStyle = '#f2cf5b'
      context.lineWidth = 2
      context.stroke()
      context.lineWidth = 1
      context.beginPath()
      context.arc(fx, fy, radius + 3, 0, Math.PI * 2)
      context.fillStyle = regionColor(focused.region, 0.95)
      context.fill()
    }
    if (near) {
      for (const spot of cards) drawCard(context, spot.item, spot.sx, spot.sy)
    } else {
      context.globalAlpha = searching ? 0.3 : 1
      drawLabels(context, world.regions, vx, vy, k, hw, hh)
      context.globalAlpha = 1
    }
  }

  // Region labels, biggest regions first; a label that would overlap one already drawn is skipped.
  function drawLabels(context: CanvasRenderingContext2D, regions: World['regions'], vx: number, vy: number, k: number, hw: number, hh: number) {
    context.textAlign = 'center'
    const taken: { l: number; t: number; r: number; b: number }[] = []
    const ordered = [...regions].sort((a, b) => b.items - a.items)
    for (const region of ordered) {
      const sx = (region.x - vx) * k + hw
      const sy = (region.y - vy) * k + hh - region.r * k
      if (sx < -200 || sx > size.width + 200 || sy < -20 || sy > size.height + 40) continue
      let width = labelWidths.get(region.label)
      if (width === undefined) {
        context.font = '600 13px system-ui'
        width = context.measureText(region.label).width
        labelWidths.set(region.label, width)
      }
      const box = { l: sx - width / 2 - 4, t: sy - 20, r: sx + width / 2 + 4, b: sy + 12 }
      if (taken.some((o) => box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t)) continue
      taken.push(box)
      const vague = region.label === 'untitled pages' || region.label === 'miscellaneous'
      context.font = vague ? 'italic 12px system-ui' : '600 13px system-ui'
      context.fillStyle = vague ? '#6a7280' : regionColor(region.id, 1, 80)
      context.fillText(region.label, sx, sy - 6)
      context.font = '11px system-ui'
      context.fillStyle = '#8a8f98'
      context.fillText(`${region.items}`, sx, sy + 8)
    }
  }

  function drawCard(context: CanvasRenderingContext2D, item: Placed, sx: number, sy: number) {
    const left = sx - card.width / 2
    const top = sy - card.height / 2
    context.fillStyle = item.id === focus ? '#2a3140' : '#1b1f27'
    context.strokeStyle = item.id === focus ? '#7aa2ff' : '#2c313b'
    context.beginPath()
    context.roundRect(left, top, card.width, card.height, 7)
    context.fill()
    context.stroke()
    const picture = image(item.image)
    if (picture) {
      context.save()
      context.beginPath()
      context.roundRect(left + 5, top + 5, 42, 42, 5)
      context.clip()
      const scale = Math.max(42 / picture.naturalWidth, 42 / picture.naturalHeight)
      context.drawImage(picture, left + 26 - (picture.naturalWidth * scale) / 2, top + 26 - (picture.naturalHeight * scale) / 2, picture.naturalWidth * scale, picture.naturalHeight * scale)
      context.restore()
    } else {
      context.fillStyle = regionColor(item.region, 0.5)
      context.beginPath()
      context.roundRect(left + 5, top + 5, 42, 42, 5)
      context.fill()
      context.fillStyle = '#fff'
      context.font = '600 18px system-ui'
      context.textAlign = 'center'
      context.fillText(item.host.slice(0, 1).toUpperCase(), left + 26, top + 32)
    }
    context.textAlign = 'left'
    context.fillStyle = '#e6e8ec'
    context.font = '12px system-ui'
    const words = item.title.split(' ')
    const lines: string[] = ['']
    for (const word of words) {
      const next = lines[lines.length - 1] ? lines[lines.length - 1] + ' ' + word : word
      if (context.measureText(next).width > card.width - 64) {
        if (lines.length === 2) { lines[1] += '…'; break }
        lines.push(word)
      } else lines[lines.length - 1] = next
    }
    lines.forEach((line, index) => context.fillText(line, left + 53, top + 17 + index * 14))
    context.fillStyle = '#8a8f98'
    context.font = '10px system-ui'
    context.fillText(item.host, left + 53, top + 46)
    context.beginPath()
    context.arc(left + card.width - 9, top + 9, 3.5, 0, Math.PI * 2)
    context.fillStyle = statusColor(item.status)
    context.fill()
  }

  $effect(() => {
    void size
    resizeCanvas()
    schedule()
  })
  $effect(() => {
    void [view, focus, batches, focusEdges, cards, highlight, hover]
    schedule()
  })
  // Chrome throttles replaceState; write the URL once the view has settled, not on every frame.
  let placeTimer = 0
  $effect(() => {
    const next = writePlace(view, focus, hop)
    if (!ready) return
    clearTimeout(placeTimer)
    placeTimer = window.setTimeout(() => history.replaceState(null, '', location.pathname + next), 250)
  })

  let animation = 0
  function flyTo(target: View) {
    cancelAnimationFrame(animation)
    const from = view
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 600)
      view = ease(from, target, t)
      if (t < 1) animation = requestAnimationFrame(step)
    }
    animation = requestAnimationFrame(step)
  }
  function pick(id: string, fly = true) {
    focus = id
    hover = undefined
    const item = app.item(id)
    if (!fly || item?.x === undefined || !app.world) return
    // Keep the item clear of the side panel (right) or the bottom sheet (narrow screens).
    const k = Math.max(view.k, 40 / app.world.spacing)
    const wide = size.width > 760
    flyTo({ x: item.x + (wide ? 200 / k : 0), y: item.y! + (wide ? 0 : size.height * 0.22 / k), k })
  }

  function hit(sx: number, sy: number): string | undefined {
    if (near) {
      for (const spot of cards) if (Math.abs(spot.sx - sx) < card.width / 2 && Math.abs(spot.sy - sy) < card.height / 2) return spot.id
    }
    let best: string | undefined
    let bestDistance = 64
    for (const item of onScreen(10)) {
      const [x, y] = toScreen(view, size, item.x, item.y)
      const distance = (x - sx) ** 2 + (y - sy) ** 2
      if (distance < bestDistance) { bestDistance = distance; best = item.id }
    }
    return best
  }

  // Pointer handling: one pointer pans (or clicks), two pointers pinch-zoom.
  const pointers = new Map<number, { x: number; y: number }>()
  let drag: { x: number; y: number; moved: boolean } | undefined
  let pinch: { distance: number; x: number; y: number } | undefined
  function pinchOf(): { distance: number; x: number; y: number } {
    const [a, b] = [...pointers.values()]
    return { distance: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  }
  function down(event: PointerEvent) {
    cancelAnimationFrame(animation)
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    canvas.setPointerCapture(event.pointerId)
    hover = undefined
    if (pointers.size === 2) {
      pinch = pinchOf()
      drag = undefined
    } else if (pointers.size === 1) drag = { x: event.clientX, y: event.clientY, moved: false }
  }
  let hoverFrame = 0
  function move(event: PointerEvent) {
    if (pointers.has(event.pointerId)) pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pinch && pointers.size === 2) {
      const next = pinchOf()
      let moved = zoomAt(view, size, next.x, next.y, next.distance / Math.max(1, pinch.distance))
      moved = { ...moved, x: moved.x - (next.x - pinch.x) / moved.k, y: moved.y - (next.y - pinch.y) / moved.k }
      view = moved
      pinch = next
      return
    }
    if (!drag) {
      if (event.pointerType !== 'mouse') return
      const { clientX, clientY } = event
      cancelAnimationFrame(hoverFrame)
      hoverFrame = requestAnimationFrame(() => {
        const id = hit(clientX, clientY)
        hover = id ? { id, x: clientX, y: clientY } : undefined
      })
      return
    }
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true
    if (!drag.moved) return
    view = { ...view, x: view.x - dx / view.k, y: view.y - dy / view.k }
    drag.x = event.clientX
    drag.y = event.clientY
  }
  function up(event: PointerEvent) {
    pointers.delete(event.pointerId)
    if (pointers.size < 2) pinch = undefined
    if (drag && !drag.moved && pointers.size === 0) {
      const id = hit(event.clientX, event.clientY)
      if (id) pick(id, false)
      else focus = undefined
    }
    if (pointers.size === 0) drag = undefined
  }
  function leave() {
    cancelAnimationFrame(hoverFrame)
    hover = undefined
  }
  function wheel(event: WheelEvent) {
    event.preventDefault()
    cancelAnimationFrame(animation)
    hover = undefined
    // Trackpad pinch arrives as ctrl+wheel with small deltas; scale it up so it feels the same as a mouse wheel.
    const delta = event.ctrlKey ? event.deltaY * 4 : event.deltaY
    view = zoomAt(view, size, event.clientX, event.clientY, Math.exp(-delta * 0.0015))
  }
  function zoomBy(factor: number) {
    flyTo(zoomAt(view, size, size.width / 2, size.height / 2, factor))
  }
  function fitMatches() {
    const world = app.world
    if (!world) return
    const points = [...highlight].map((id) => world.byId.get(id)).filter((item): item is Placed => item?.x !== undefined)
    if (points.length === 0) return
    const xs = points.map((item) => item.x)
    const ys = points.map((item) => item.y)
    const pad = world.spacing * 6
    const target = fit({ minX: Math.min(...xs) - pad, minY: Math.min(...ys) - pad, maxX: Math.max(...xs) + pad, maxY: Math.max(...ys) + pad }, { width: size.width, height: size.height * 0.6 })
    // Results list covers the top of the screen: aim at the lower part.
    flyTo({ ...target, y: target.y - (size.height * 0.15) / target.k })
  }
  function fitAll() {
    if (app.world) flyTo(fit(app.world.bounds, size))
  }
  function dblclick(event: MouseEvent) {
    flyTo(zoomAt(view, size, event.clientX, event.clientY, event.shiftKey ? 0.5 : 2.2))
  }
  function keys(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
    if (event.key === 'Escape' && focus) focus = undefined
    else if (event.key === '+' || event.key === '=') zoomBy(1.6)
    else if (event.key === '-') zoomBy(1 / 1.6)
    else if (event.key === '0') fitAll()
    else return
    event.preventDefault()
  }

  onMount(() => {
    document.title = 'Map · Akti'
    const resize = () => (size = { width: innerWidth, height: innerHeight })
    addEventListener('resize', resize)
    app.load(true).then(() => {
      if (app.world) {
        const start = fit(app.world.bounds, size)
        view = { x: place.view.x ?? start.x, y: place.view.y ?? start.y, k: place.view.k ?? start.k }
        // A link that names an item (from Home or Review) should land on it, not on the whole map.
        if (place.focus && place.view.x === undefined) pick(place.focus)
      }
      ready = true
    })
    return () => {
      removeEventListener('resize', resize)
      cancelAnimationFrame(frame)
      clearTimeout(placeTimer)
    }
  })
  void toWorld
</script>

<svelte:window onkeydown={keys} />
<canvas bind:this={canvas} class:pointing={!!hover} style="width:{size.width}px;height:{size.height}px"
  onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onpointerleave={leave} onwheel={wheel} ondblclick={dblclick}
  aria-label="Map of your library. Use the search box to find items."></canvas>

<div class="top">
  <Nav current="map" due={dueCount} floating />
  <div class="search">
    <Search onpick={(id) => pick(id)} onhits={(ids) => (highlight = new Set(ids))} shortcut compact initial={place.query ?? ''} initialStatus={place.status ?? 'any'} />
  </div>
</div>

{#if hover && hovered && !(near && cards.some((spot) => spot.id === hover?.id))}
  <div class="tip" style="left:{Math.min(hover.x + 14, size.width - 300)}px;top:{hover.y + 14}px" aria-hidden="true">
    <div class="tip-title">{hovered.title}</div>
    <div class="tip-meta"><i style:background={statusColor(hovered.status)}></i>{hovered.status} · {hovered.host}</div>
  </div>
{/if}

{#if app.loading && !app.world}
  <div class="loading" role="status"><span class="spinner"></span>Loading your map…</div>
{/if}
{#if app.offline}<div class="offline">Offline: changes are not saved</div>{/if}

{#if highlight.size > 0}
  <button class="matches" onclick={fitMatches}>Zoom to {highlight.size} {highlight.size === 1 ? 'match' : 'matches'}</button>
{/if}

<div class="controls" class:shifted={!!focus}>
  <button onclick={() => zoomBy(1.6)} aria-label="Zoom in" title="Zoom in (+)">+</button>
  <button onclick={() => zoomBy(1 / 1.6)} aria-label="Zoom out" title="Zoom out (−)">−</button>
  <button onclick={fitAll} aria-label="Show everything" title="Show everything (0)">⤢</button>
</div>

{#if focus}
  <Focus id={focus} {hop} onpick={(id) => pick(id)} onhop={(on) => (hop = on)} onclose={() => (focus = undefined)} />
{/if}
<Toast />

<style>
  canvas { position: fixed; inset: 0; cursor: grab; touch-action: none; }
  canvas:active { cursor: grabbing; }
  canvas.pointing { cursor: pointer; }
  .top { position: fixed; top: 12px; left: 12px; right: 12px; display: flex; gap: 10px; align-items: flex-start; pointer-events: none; flex-wrap: wrap; z-index: 10; }
  /* :global: the nav is its own component, so a scoped `*` would not match it and clicks fell through to the canvas. */
  .top > :global(*) { pointer-events: auto; }
  .search { flex: 1 1 320px; max-width: 560px; min-width: 0; }
  .tip { position: fixed; z-index: 20; max-width: 280px; pointer-events: none; background: rgba(24, 26, 31, 0.97); border: 1px solid var(--line); border-radius: 8px; padding: 7px 10px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5); }
  .tip-title { font-size: 13px; line-height: 1.3; }
  .tip-meta { color: var(--muted); font-size: 11px; margin-top: 3px; }
  .tip-meta i { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 5px; }
  .loading { position: fixed; inset: 0; display: grid; place-content: center; grid-auto-flow: column; gap: 10px; align-items: center; color: var(--muted); pointer-events: none; }
  .spinner { width: 16px; height: 16px; border: 2px solid var(--line); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg) } }
  .offline { position: fixed; left: 12px; bottom: 12px; color: var(--muted); font-size: 12px; }
  .matches { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 12; background: var(--accent); color: #1a1a1a; font-weight: 600; border: 0; border-radius: 999px; padding: 8px 16px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5); }
  .controls { position: fixed; right: 12px; bottom: 12px; display: flex; flex-direction: column; background: rgba(24, 26, 31, 0.94); border: 1px solid var(--line); border-radius: 10px; overflow: hidden; z-index: 10; }
  .controls.shifted { right: 404px; }
  .controls button { width: 38px; height: 38px; background: none; border: 0; color: var(--text); font-size: 18px; }
  .controls button + button { border-top: 1px solid var(--line); }
  .controls button:hover { background: var(--raised); }
  @media (max-width: 760px) {
    .controls.shifted { right: 12px; bottom: calc(58vh + 12px); }
  }
</style>
