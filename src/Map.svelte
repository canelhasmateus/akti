<script lang="ts">
  import { onMount } from 'svelte'
  import { app } from './lib/app.svelte'
  import type { Placed } from './lib/data'
  import { edgesOf } from './lib/graph'
  import { regionColor, statusColor, typeColor, weight } from './lib/look'
  import { ease, fit, pickCards, readPlace, toScreen, toWorld, writePlace, zoomAt, type View } from './lib/view'
  import Focus from './Focus.svelte'
  import Search from './Search.svelte'

  const place = readPlace(location.search)
  let canvas: HTMLCanvasElement
  let size = $state({ width: innerWidth, height: innerHeight })
  let view = $state<View>({ x: 0, y: 0, k: 1 })
  let focus = $state<string | undefined>(place.focus)
  let hop = $state(place.hop)
  let ready = false
  const card = { width: 190, height: 52 }
  const images = new Map<string, HTMLImageElement>()

  const near = $derived(app.world ? app.world.spacing * view.k > 26 : false)
  const visible = $derived.by(() => {
    const world = app.world
    if (!world) return []
    const pad = 40
    return world.placed.filter((item) => {
      const [sx, sy] = toScreen(view, size, item.x, item.y)
      return sx > -pad && sy > -pad && sx < size.width + pad && sy < size.height + pad
    })
  })
  const cards = $derived.by(() => {
    if (!near) return []
    const spots = visible
      .map((item) => {
        const [sx, sy] = toScreen(view, size, item.x, item.y)
        return { id: item.id, sx, sy, item, rank: (item.id === focus ? 100 : 0) + weight(item.status) }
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
      found.onload = () => draw()
      found.src = url
      images.set(url, found)
    }
    return found.complete && found.naturalWidth ? found : undefined
  }

  function draw() {
    const world = app.world
    const context = canvas?.getContext('2d')
    if (!context || !world) return
    const ratio = devicePixelRatio
    canvas.width = size.width * ratio
    canvas.height = size.height * ratio
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, size.width, size.height)
    for (const region of world.regions) {
      const [sx, sy] = toScreen(view, size, region.x, region.y)
      context.beginPath()
      context.arc(sx, sy, region.r * view.k, 0, Math.PI * 2)
      context.fillStyle = regionColor(region.id, 0.06)
      context.fill()
      context.strokeStyle = regionColor(region.id, 0.25)
      context.stroke()
    }
    const focused = focus ? world.byId.get(focus) : undefined
    if (focused && focused.x !== undefined) {
      const [fx, fy] = toScreen(view, size, focused.x, focused.y!)
      for (const edge of edgesOf(world, app.overlay, focused.id)) {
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
    const radius = Math.max(1.5, Math.min(5, world.spacing * view.k * 0.12))
    for (const item of visible) {
      const [sx, sy] = toScreen(view, size, item.x, item.y)
      context.beginPath()
      context.arc(sx, sy, item.id === focus ? radius + 3 : radius, 0, Math.PI * 2)
      context.fillStyle = regionColor(item.region, item.status === 'Queue' ? 0.45 : 0.9)
      context.fill()
    }
    if (near) {
      for (const spot of cards) drawCard(context, spot.item, spot.sx, spot.sy)
    } else {
      context.textAlign = 'center'
      context.font = '600 13px system-ui'
      for (const region of world.regions) {
        const [sx, sy] = toScreen(view, size, region.x, region.y)
        context.fillStyle = regionColor(region.id, 1, 80)
        context.fillText(region.label, sx, sy - region.r * view.k - 6)
        context.font = '11px system-ui'
        context.fillStyle = '#8a8f98'
        context.fillText(`${region.items}`, sx, sy - region.r * view.k + 8)
        context.font = '600 13px system-ui'
      }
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
    void [view, size, focus, app.world, app.overlay, cards]
    draw()
  })
  $effect(() => {
    void [view, focus, hop]
    if (ready) history.replaceState(null, '', location.pathname + writePlace(view, focus, hop))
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
  function pick(id: string) {
    focus = id
    const item = app.item(id)
    if (item?.x !== undefined && app.world) flyTo({ x: item.x - (190 / 2) / Math.max(view.k, 1), y: item.y!, k: Math.max(view.k, 40 / app.world.spacing) })
  }

  function hit(sx: number, sy: number): string | undefined {
    if (near) {
      for (const spot of cards) if (Math.abs(spot.sx - sx) < card.width / 2 && Math.abs(spot.sy - sy) < card.height / 2) return spot.id
    }
    let best: string | undefined
    let bestDistance = 64
    for (const item of visible) {
      const [x, y] = toScreen(view, size, item.x, item.y)
      const distance = (x - sx) ** 2 + (y - sy) ** 2
      if (distance < bestDistance) { bestDistance = distance; best = item.id }
    }
    return best
  }

  let drag: { x: number; y: number; moved: boolean } | undefined
  function down(event: PointerEvent) {
    drag = { x: event.clientX, y: event.clientY, moved: false }
    canvas.setPointerCapture(event.pointerId)
  }
  function move(event: PointerEvent) {
    if (!drag) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true
    if (!drag.moved) return
    view = { ...view, x: view.x - dx / view.k, y: view.y - dy / view.k }
    drag.x = event.clientX
    drag.y = event.clientY
  }
  function up(event: PointerEvent) {
    if (drag && !drag.moved) {
      const id = hit(event.clientX, event.clientY)
      if (id) focus = id
      else focus = undefined
    }
    drag = undefined
  }
  function wheel(event: WheelEvent) {
    event.preventDefault()
    cancelAnimationFrame(animation)
    view = zoomAt(view, size, event.clientX, event.clientY, Math.exp(-event.deltaY * 0.0015))
  }

  onMount(() => {
    const resize = () => (size = { width: innerWidth, height: innerHeight })
    addEventListener('resize', resize)
    app.load(true).then(() => {
      if (app.world) {
        const start = fit(app.world.bounds, size)
        view = { x: place.view.x ?? start.x, y: place.view.y ?? start.y, k: place.view.k ?? start.k }
      }
      ready = true
    })
    return () => removeEventListener('resize', resize)
  })
  void toWorld
</script>

<canvas bind:this={canvas} style="width:{size.width}px;height:{size.height}px" onpointerdown={down} onpointermove={move} onpointerup={up} onwheel={wheel}></canvas>
<div class="top">
  <a class="home" href="/">Akti</a>
  <a class="home" href="/review">Review</a>
  <div class="search"><Search onpick={pick} initial={place.query ?? ''} initialStatus={place.status ?? 'any'} /></div>
  {#if app.loading}<span class="note">loading…</span>{/if}
  {#if app.error}<span class="note bad">{app.error}</span>{/if}
  {#if app.offline}<span class="note">offline: notes are not saved</span>{/if}
</div>
{#if focus}
  <Focus id={focus} {hop} onpick={pick} onhop={(on) => (hop = on)} />
{/if}

<style>
  canvas { position: fixed; inset: 0; cursor: grab; touch-action: none; }
  .top { position: fixed; top: 12px; left: 12px; right: 12px; display: flex; gap: 12px; align-items: flex-start; pointer-events: none; }
  .top > * { pointer-events: auto; }
  .search { width: 520px; }
  .home { color: var(--text); text-decoration: none; font-weight: 600; padding: 8px 4px; }
  .note { color: var(--muted); padding: 8px; font-size: 13px; }
  .bad { color: #ff8080; }
</style>
