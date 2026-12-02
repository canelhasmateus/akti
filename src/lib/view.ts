import type { Bounds } from './data'

export type View = { x: number; y: number; k: number }
export type Size = { width: number; height: number }
export type Spot = { id: string; sx: number; sy: number }

export const minZoom = 0.05
export const maxZoom = 60

export function fit(bounds: Bounds, size: Size, pad = 70): View {
  const wide = Math.max(1, bounds.maxX - bounds.minX)
  const high = Math.max(1, bounds.maxY - bounds.minY)
  const k = Math.min((size.width - 2 * pad) / wide, (size.height - 2 * pad) / high)
  return { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2, k: clamp(k, minZoom, maxZoom) }
}

export function toScreen(view: View, size: Size, x: number, y: number): [number, number] {
  return [(x - view.x) * view.k + size.width / 2, (y - view.y) * view.k + size.height / 2]
}

export function toWorld(view: View, size: Size, sx: number, sy: number): [number, number] {
  return [(sx - size.width / 2) / view.k + view.x, (sy - size.height / 2) / view.k + view.y]
}

export function zoomAt(view: View, size: Size, sx: number, sy: number, factor: number): View {
  const k = clamp(view.k * factor, minZoom, maxZoom)
  const [x, y] = toWorld(view, size, sx, sy)
  return { x: x - (sx - size.width / 2) / k, y: y - (sy - size.height / 2) / k, k }
}

export function pickCards<T extends Spot>(spots: T[], card: Size, most: number, gap = 6): T[] {
  const taken: T[] = []
  const cells = new Map<string, T[]>()
  const wide = card.width + gap
  const high = card.height + gap
  for (const spot of spots) {
    if (taken.length >= most) break
    const column = Math.floor(spot.sx / wide)
    const line = Math.floor(spot.sy / high)
    let free = true
    for (let dx = -1; dx <= 1 && free; dx++) {
      for (let dy = -1; dy <= 1 && free; dy++) {
        for (const other of cells.get(`${column + dx},${line + dy}`) ?? []) {
          if (Math.abs(other.sx - spot.sx) < wide && Math.abs(other.sy - spot.sy) < high) {
            free = false
            break
          }
        }
      }
    }
    if (!free) continue
    taken.push(spot)
    const key = `${column},${line}`
    const cell = cells.get(key)
    if (cell) cell.push(spot)
    else cells.set(key, [spot])
  }
  return taken
}

export type Place = { view: Partial<View>; focus?: string; hop: boolean; query?: string; status?: string }

export function readPlace(search: string): Place {
  const params = new URLSearchParams(search)
  const view: Partial<View> = {}
  for (const name of ['x', 'y', 'k'] as const) {
    const value = Number(params.get(name) ?? NaN)
    if (Number.isFinite(value) && (name !== 'k' || value > 0)) view[name] = value
  }
  return {
    view,
    focus: params.get('focus') || undefined,
    hop: params.get('hop') === '1',
    query: params.get('q') || undefined,
    status: params.get('status') || undefined
  }
}

export function writePlace(view: View, focus: string | undefined, hop: boolean): string {
  const params = new URLSearchParams()
  params.set('x', view.x.toFixed(1))
  params.set('y', view.y.toFixed(1))
  params.set('k', view.k.toFixed(3))
  if (focus) params.set('focus', focus)
  if (hop) params.set('hop', '1')
  return '?' + params.toString()
}

export function ease(from: View, to: View, t: number): View {
  const s = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
  return {
    x: from.x + (to.x - from.x) * s,
    y: from.y + (to.y - from.y) * s,
    k: from.k * Math.pow(to.k / from.k, s)
  }
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value))
}
