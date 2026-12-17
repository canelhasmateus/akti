import { parquetReadObjects, type AsyncBuffer } from 'hyparquet'
import { connectionTypes, type ConnectionType, type Overlay } from './events'
import { toKind, type Kind } from './kinds'
import { appUrl } from './origin'
import { address } from './url'

export type Item = {
  id: string
  url: string
  host: string
  status: Kind
  statusAt: number
  savedAt: number | undefined
  saves: number
  title: string
  titled: boolean
  image: string | undefined
  kind: string | undefined
  state: string | undefined
  reason: string | undefined
  site: string | undefined
  published: string | undefined
  publishedSource: string | undefined
  words: number
  textStart: number | undefined
  textBytes: number | undefined
  x: number | undefined
  y: number | undefined
  region: number | undefined
  row: number | undefined
}

export type Placed = Item & { x: number; y: number }
export type Region = { id: number; label: string; x: number; y: number; r: number; items: number }
export type Edge = { other: string; type: ConnectionType; score: number; out: boolean }
/** What the app needs from the connection graph: the edges of one item, and whether any are loaded. */
export type EdgeLookup = { get(id: string): Edge[] | undefined; readonly size: number }

/** Connections in compressed-row form, cheap to post from a worker (typed arrays transfer without copying). */
export type PackedEdges = { ids: string[]; offsets: Int32Array; others: Int32Array; types: Uint8Array; scores: Float32Array; out: Uint8Array }

export function packEdges(edges: Map<string, Edge[]>): PackedEdges {
  const ids = [...edges.keys()]
  const index = new Map<string, number>()
  const order: string[] = []
  const slot = (id: string) => {
    let at = index.get(id)
    if (at === undefined) { at = order.length; index.set(id, at); order.push(id) }
    return at
  }
  for (const id of ids) slot(id)
  let total = 0
  for (const list of edges.values()) total += list.length
  const offsets = new Int32Array(ids.length + 1)
  const others = new Int32Array(total)
  const types = new Uint8Array(total)
  const scores = new Float32Array(total)
  const out = new Uint8Array(total)
  let at = 0
  ids.forEach((id, row) => {
    offsets[row] = at
    for (const edge of edges.get(id)!) {
      others[at] = slot(edge.other)
      types[at] = connectionTypes.indexOf(edge.type)
      scores[at] = edge.score
      out[at] = edge.out ? 1 : 0
      at++
    }
  })
  offsets[ids.length] = at
  return { ids: order, offsets, others, types, scores, out }
}

/** Reads packed edges, expanding one item's list only when it is asked for. */
export function unpackEdges(packed: PackedEdges): EdgeLookup {
  const rows = new Map<string, number>()
  const listed = packed.offsets.length - 1
  for (let row = 0; row < listed; row++) rows.set(packed.ids[row], row)
  const cache = new Map<string, Edge[]>()
  return {
    size: listed,
    get(id) {
      const cached = cache.get(id)
      if (cached) return cached
      const row = rows.get(id)
      if (row === undefined) return undefined
      const list: Edge[] = []
      for (let at = packed.offsets[row]; at < packed.offsets[row + 1]; at++) {
        list.push({ other: packed.ids[packed.others[at]], type: connectionTypes[packed.types[at]], score: packed.scores[at], out: packed.out[at] === 1 })
      }
      cache.set(id, list)
      return list
    }
  }
}

export type Bounds = { minX: number; minY: number; maxX: number; maxY: number }

export type World = {
  items: Item[]
  byId: Map<string, Item>
  placed: Placed[]
  byRow: (Item | undefined)[]
  regions: Region[]
  edges: EdgeLookup
  bounds: Bounds
  spacing: number
}

type Row = Record<string, unknown>
export type Tables = { items: Row[]; pages: Row[]; positions: Row[]; regions: Row[]; connections: Row[] }

export const pageColumns = ['id', 'state', 'reason', 'kind', 'title', 'image', 'site', 'published', 'published_source', 'words', 'text_start', 'text_bytes']
export const cardColumns = ['id', 'title', 'image', 'text_start', 'text_bytes']

export async function readTable(name: string, columns?: string[]): Promise<Row[]> {
  const url = appUrl(`/data/${name}.parquet`)
  if (columns) {
    const file = await rangeFile(url)
    if (file) return (await parquetReadObjects({ file, columns })) as Row[]
  }
  return parseTable(await fetchTable(name), columns)
}

export async function fetchTable(name: string): Promise<ArrayBuffer | undefined> {
  const response = await fetch(appUrl(`/data/${name}.parquet`), { credentials: 'include' })
  if (response.status === 404) return undefined
  if (!response.ok) throw new Error(`${name}: ${response.status}`)
  return await response.arrayBuffer()
}

export async function parseTable(file: ArrayBuffer | undefined, columns?: string[]): Promise<Row[]> {
  return file ? ((await parquetReadObjects({ file, columns })) as Row[]) : []
}

async function rangeFile(url: string): Promise<AsyncBuffer | undefined> {
  const tail = 256 * 1024
  const response = await fetch(url, { credentials: 'include', headers: { Range: `bytes=-${tail}` } })
  if (response.status !== 206) return undefined
  const total = Number(/\/(\d+)\s*$/.exec(response.headers.get('content-range') ?? '')?.[1] ?? NaN)
  if (!Number.isFinite(total)) return undefined
  const end = await response.arrayBuffer()
  const from = total - end.byteLength
  const parts = new Map<string, Promise<ArrayBuffer>>()
  return {
    byteLength: total,
    slice(start: number, stop = total) {
      if (start >= from) return end.slice(start - from, stop - from)
      const key = `${start}-${stop}`
      let part = parts.get(key)
      if (!part) {
        part = fetch(url, { credentials: 'include', headers: { Range: `bytes=${start}-${stop - 1}` } }).then((got) => {
          if (got.status !== 206) throw new Error(`range: ${got.status}`)
          return got.arrayBuffer()
        })
        parts.set(key, part)
      }
      return part
    }
  }
}

// Connections are only needed once something is focused, so they are read separately (see App.load).
export async function readTables(full = true): Promise<Tables> {
  return (await readMapTables(full)) ?? (await readSplitTables(full))
}

/** One request for everything the map shows (pipeline/mapfile.ts); undefined if the file is not deployed. */
async function readMapTables(full: boolean): Promise<Tables | undefined> {
  const regions = full ? readTable('regions') : Promise.resolve([])
  regions.catch(() => undefined)
  const file = await fetchTable('map')
  if (!file) return undefined
  const rows = await parseTable(file)
  return { items: rows, pages: rows, positions: rows.filter((row) => row.x != null), regions: await regions, connections: [] }
}

async function readSplitTables(full: boolean): Promise<Tables> {
  const [items, pages, positions, regions] = await Promise.all([
    readTable('items'),
    readTable('pages', full ? pageColumns : cardColumns),
    readTable('positions'),
    full ? readTable('regions') : Promise.resolve([])
  ])
  return { items, pages, positions, regions, connections: [] }
}

export function buildWorld(tables: Tables): World {
  const byId = new Map<string, Item>()
  const items: Item[] = []
  for (const row of tables.items) {
    const url = String(row.url)
    const host = String(row.host)
    const item: Item = {
      id: String(row.id),
      url,
      host,
      status: toKind(String(row.status)) ?? 'Queue',
      statusAt: millis(row.status_at) ?? 0,
      savedAt: millis(row.saved_at),
      saves: Number(row.saves ?? 1),
      title: urlTitle(url, host),
      titled: false,
      image: undefined,
      kind: undefined,
      state: undefined,
      reason: undefined,
      site: undefined,
      published: undefined,
      publishedSource: undefined,
      words: 0,
      textStart: undefined,
      textBytes: undefined,
      x: undefined,
      y: undefined,
      region: undefined,
      row: undefined
    }
    items.push(item)
    byId.set(item.id, item)
  }
  for (const row of tables.pages) {
    const item = byId.get(String(row.id))
    if (!item) continue
    const title = text(row.title)
    // Some sites title every page with just their name; the URL says more than that.
    if (title && !namesOnlySite(title, item.host, text(row.site))) {
      item.title = title
      item.titled = true
    }
    item.image = absolute(text(row.image), item.url)
    item.kind = text(row.kind)
    item.state = text(row.state)
    item.reason = text(row.reason)
    item.site = text(row.site)
    item.published = day(row.published)
    item.publishedSource = text(row.published_source)
    item.words = Number(row.words ?? 0)
    if (row.text_start != null && row.text_bytes != null) {
      item.textStart = Number(row.text_start)
      item.textBytes = Number(row.text_bytes)
    }
  }
  const placed: Placed[] = []
  const byRow: (Item | undefined)[] = []
  for (const row of tables.positions) {
    const item = byId.get(String(row.id))
    if (!item) continue
    item.x = Number(row.x)
    item.y = Number(row.y)
    item.region = row.region == null ? undefined : Number(row.region)
    item.row = row.row == null ? undefined : Number(row.row)
    if (item.row !== undefined) byRow[item.row] = item
    placed.push(item as Placed)
  }
  const regions: Region[] = tables.regions.map((row) => ({
    id: Number(row.id),
    label: String(row.label),
    x: Number(row.x),
    y: Number(row.y),
    r: Number(row.r),
    items: Number(row.items)
  }))
  const bounds = boundsOf(placed, regions)
  return { items, byId, placed, byRow, regions, edges: buildEdges(byId, tables.connections), bounds, spacing: spacingOf(placed, regions) }
}

export function buildEdges(byId: Map<string, Item>, connections: Row[]): Map<string, Edge[]> {
  const edges = new Map<string, Edge[]>()
  for (const row of connections) {
    const type = row.type as ConnectionType
    if (!connectionTypes.includes(type)) continue
    const a = String(row.a)
    const b = String(row.b)
    if (a === b || !byId.has(a) || !byId.has(b)) continue
    const score = Number(row.score ?? 0)
    push(edges, a, { other: b, type, score, out: true })
    push(edges, b, { other: a, type, score, out: false })
  }
  return edges
}

function namesOnlySite(title: string, host: string, site: string | undefined): boolean {
  const plain = (value: string) => value.toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9]+/g, '')
  const name = plain(title)
  return name === plain(host) || name === plain(host.replace(/\.[a-z]+$/, '')) || (site !== undefined && name === plain(site) && name.length > 0)
}

export function urlTitle(url: string, host: string): string {
  try {
    const parsed = new URL(url)
    const parts = parsed.pathname.split('/').filter((part) => part !== '')
    const last = parts.at(-1)
    if (!last) return host
    const words = decodeURIComponent(last).replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_+]+/g, ' ').trim()
    return words.length < 3 || /^[\d\s]+$/.test(words) ? `${host}/${parts.join('/')}` : words.charAt(0).toUpperCase() + words.slice(1)
  } catch {
    return host || url
  }
}

function boundsOf(placed: Placed[], regions: Region[]): Bounds {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  const grow = (x: number, y: number, r: number) => {
    bounds.minX = Math.min(bounds.minX, x - r)
    bounds.minY = Math.min(bounds.minY, y - r)
    bounds.maxX = Math.max(bounds.maxX, x + r)
    bounds.maxY = Math.max(bounds.maxY, y + r)
  }
  for (const item of placed) grow(item.x, item.y, 0)
  for (const region of regions) grow(region.x, region.y, region.r)
  return Number.isFinite(bounds.minX) ? bounds : { minX: -1, minY: -1, maxX: 1, maxY: 1 }
}

function spacingOf(placed: Placed[], regions: Region[]): number {
  if (placed.length === 0) return 1
  const area = regions.reduce((total, region) => total + Math.PI * region.r * region.r, 0)
  return area > 0 ? Math.sqrt(area / placed.length) : 1
}

function push(edges: Map<string, Edge[]>, id: string, edge: Edge): void {
  const list = edges.get(id)
  if (list) list.push(edge)
  else edges.set(id, [edge])
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function millis(value: unknown): number | undefined {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'number') return value
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'string') return Date.parse(value) || undefined
  return undefined
}

function day(value: unknown): string | undefined {
  const time = millis(value)
  return time === undefined ? undefined : new Date(time).toISOString().slice(0, 10)
}

function absolute(image: string | undefined, base: string): string | undefined {
  if (!image) return undefined
  try {
    const url = new URL(image, base)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined
  } catch {
    return undefined
  }
}

export function applyOverlay(world: World, overlay: Overlay): World {
  if (overlay.status.size === 0 && overlay.captures.size === 0) return world
  const byId = new Map(world.byId)
  const changed = new Map<string, Item>()
  for (const capture of overlay.captures.values()) {
    if (byId.has(capture.item)) continue
    const found = address(capture.url)
    const host = found?.host ?? ''
    const item: Item = {
      id: capture.item,
      url: capture.url,
      host,
      status: capture.kind,
      statusAt: Date.parse(capture.at),
      savedAt: Date.parse(capture.at),
      saves: 1,
      title: capture.title ?? urlTitle(capture.url, host),
      titled: capture.title !== undefined,
      image: undefined,
      kind: undefined,
      state: 'captured',
      reason: undefined,
      site: undefined,
      published: undefined,
      publishedSource: undefined,
      words: 0,
      textStart: undefined,
      textBytes: undefined,
      x: undefined,
      y: undefined,
      region: undefined,
      row: undefined
    }
    byId.set(item.id, item)
    changed.set(item.id, item)
  }
  for (const [id, status] of overlay.status) {
    const item = byId.get(id)
    const at = Date.parse(status.at)
    if (!item || at < item.statusAt || (item.status === status.kind && item.statusAt === at)) continue
    const next = { ...item, status: status.kind, statusAt: at }
    byId.set(id, next)
    changed.set(id, next)
  }
  if (changed.size === 0) return world
  const swap = <T extends Item>(item: T): T => (changed.get(item.id) as T | undefined) ?? item
  const items = world.items.map(swap)
  for (const item of changed.values()) if (!world.byId.has(item.id)) items.push(item)
  return {
    ...world,
    items,
    byId,
    placed: world.placed.map(swap),
    byRow: world.byRow.map((item) => (item ? swap(item) : undefined))
  }
}

export function excerptOf(body: string, title: string, most = 700): string {
  const lines = body.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  if (lines[0] === title.trim()) lines.shift()
  const joined = lines.join(' ')
  if (joined.length <= most) return joined
  const cut = joined.slice(0, most)
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), most - 40)) + '…'
}

export async function readText(item: Item): Promise<string> {
  if (item.textStart === undefined || !item.textBytes) return ''
  const response = await fetch(appUrl('/data/text.pack'), {
    credentials: 'include',
    headers: { Range: `bytes=${item.textStart}-${item.textStart + item.textBytes - 1}` }
  })
  if (!response.ok) throw new Error(`text: ${response.status}`)
  const whole = new Uint8Array(await response.arrayBuffer())
  const bytes = response.status === 206 ? whole : whole.subarray(item.textStart, item.textStart + item.textBytes)
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))
  return await new Response(stream).text()
}

export async function readVectors(): Promise<Int8Array> {
  const response = await fetch(appUrl('/data/vectors.bin'), { credentials: 'include' })
  if (!response.ok) throw new Error(`vectors: ${response.status}`)
  return new Int8Array(await response.arrayBuffer())
}
