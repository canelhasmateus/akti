import { existsSync, statSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DuckDBInstance } from '@duckdb/node-api'
import { UMAP } from 'umap-js'
import { model, nearest, quantize, type Hit } from '../src/lib/embedding'
import { hash53 } from '../src/lib/url'
import { Shelf } from './cache'
import { embedItem, embedder, itemText, type Embedder } from './embed'
import { closest, kmeans, mulberry, placeBeside, regionLabels, type Point } from './layout'
import type { Page } from './page'
import { cacheDir, dataDir } from './paths'
import { all, fill, quote, replaceConnections, writeParquet } from './tables'
import { urlWords } from './text'

const relayout = process.argv.includes('--relayout')
const semanticK = 8
const graphK = 15
const file = (name: string) => join(dataDir, name)
const pages = new Shelf<Page>(join(cacheDir, 'pages'), true)
const vectorDir = join(cacheDir, 'vectors')
mkdirSync(vectorDir, { recursive: true })

const connection = await (await DuckDBInstance.create(':memory:')).connect()
const items = (
  await all(connection, `select p.id, i.url, p.title from read_parquet(${quote(file('pages.parquet'))}) p join read_parquet(${quote(file('items.parquet'))}) i using (id) order by p.id`)
).map((row) => ({ id: String(row.id), url: String(row.url), titled: Boolean(row.title), title: row.title ? String(row.title) : urlWords(String(row.url)) }))

let embed: Embedder | undefined
const matrix = new Int8Array(items.length * model.dims)
let embedded = 0
const moved = new Set<string>()
const started = Date.now()
for (const [row, item] of items.entries()) {
  const path = join(vectorDir, item.id + '.i8')
  const pageFile = join(cacheDir, 'pages', item.id + '.json.gz')
  const stale = existsSync(path) && existsSync(pageFile) && statSync(pageFile).mtimeMs > statSync(path).mtimeMs
  if (!existsSync(path) || stale) {
    embed ??= await embedder(model)
    const page = pages.read(item.id)
    const text = (page ? itemText(page) : '') || urlWords(item.url) || item.url
    const vector = (await embedItem(embed, model, text)) ?? new Float32Array(model.dims)
    writeFileSync(path, quantize(vector))
    if (stale) moved.add(item.id)
    embedded++
    if (embedded % 100 === 0) console.log(`embedded ${embedded} (${row + 1}/${items.length}) in ${Math.round((Date.now() - started) / 1000)} s`)
  }
  const stored = readFileSync(path)
  if (stored.length !== model.dims) throw new Error(`vector of ${item.id} has ${stored.length} bytes`)
  matrix.set(new Int8Array(stored.buffer, stored.byteOffset, model.dims), row * model.dims)
}
writeFileSync(file('vectors.bin.partial'), matrix)
renameSync(file('vectors.bin.partial'), file('vectors.bin'))

const neighbours: Hit[][] = items.map((_, row) => nearest(matrix, model.dims, matrix.subarray(row * model.dims, (row + 1) * model.dims), graphK, row))
const semantic = neighbours.flatMap((hits, row) => hits.slice(0, semanticK).map((hit) => [items[row].id, items[hit.row].id, hit.score]))
await fill(connection, 'semantic', [['a', 'varchar'], ['b', 'varchar'], ['score', 'double']], semantic)
await replaceConnections(connection, dataDir, 'semantic', `select a, b, 'semantic' as type, score::float as score from semantic`)

type Placed = { point: Point; region: number }
const placed = new Map<string, Placed>()
let regions: { id: number; label: string; x: number; y: number; r: number }[] = []
const keep = !relayout && existsSync(file('positions.parquet')) && existsSync(file('regions.parquet'))
if (keep) {
  for (const row of await all(connection, `select id, x, y, region from read_parquet(${quote(file('positions.parquet'))})`)) {
    if (!moved.has(String(row.id))) placed.set(String(row.id), { point: [Number(row.x), Number(row.y)], region: Number(row.region) })
  }
  regions = (await all(connection, `select id, label, x, y, r from read_parquet(${quote(file('regions.parquet'))}) order by id`)).map((row) => ({
    id: Number(row.id), label: String(row.label), x: Number(row.x), y: Number(row.y), r: Number(row.r)
  }))
}

let fresh = 0
if (placed.size === 0) {
  const umap = new UMAP({ nNeighbors: graphK, minDist: 0.25, nEpochs: items.length > 5000 ? 200 : 500, random: mulberry(42) })
  umap.setPrecomputedKNN(neighbours.map((hits) => hits.map((hit) => hit.row)), neighbours.map((hits) => hits.map((hit) => 1 - hit.score)))
  const flat = umap.fit(Array.from({ length: items.length }, (_, row) => [row]))
  const points = flat.map(([x, y]): Point => [Math.round(x * 1000) / 10, Math.round(y * 1000) / 10])
  const count = Math.max(6, Math.min(80, Math.round(Math.sqrt(items.length) / 1.5)))
  const { centres, assign } = kmeans(points, count, mulberry(7))
  const labels = regionLabels(centres.map((_, region) => items.filter((item, row) => assign[row] === region && item.titled).map((item) => item.title)))
  regions = centres.map((centre, region) => {
    const reach = points.filter((_point, row) => assign[row] === region).map((point) => Math.hypot(point[0] - centre[0], point[1] - centre[1])).sort((one, other) => one - other)
    return { id: region, label: labels[region] || 'untitled pages', x: centre[0], y: centre[1], r: reach[Math.floor(reach.length * 0.9)] ?? 0 }
  })
  items.forEach((item, row) => placed.set(item.id, { point: points[row], region: assign[row] }))
  fresh = items.length
} else {
  const centres = regions.map((region): Point => [region.x, region.y])
  for (const [row, item] of items.entries()) {
    if (placed.has(item.id)) continue
    const known = nearest(matrix, model.dims, matrix.subarray(row * model.dims, (row + 1) * model.dims), 60, row)
      .filter((hit) => placed.has(items[hit.row].id))
      .slice(0, semanticK)
      .map((hit) => ({ point: placed.get(items[hit.row].id)!.point, score: hit.score }))
    const jitter: Point = [(hash53('x' + item.id) % 2001) / 1000 - 1, (hash53('y' + item.id) % 2001) / 1000 - 1]
    const point = known.length > 0 ? placeBeside(known, jitter) : ([jitter[0] * 50, jitter[1] * 50] as Point)
    placed.set(item.id, { point: [Math.round(point[0] * 10) / 10, Math.round(point[1] * 10) / 10], region: closest(point, centres) })
    fresh++
  }
}

await fill(connection, 'positions', [['id', 'varchar'], ['x', 'double'], ['y', 'double'], ['region', 'integer'], ['row', 'integer']],
  items.map((item, row) => [item.id, placed.get(item.id)!.point[0], placed.get(item.id)!.point[1], placed.get(item.id)!.region, row]))
await writeParquet(connection, 'select id, x::float as x, y::float as y, region, "row" from positions order by "row"', file('positions.parquet'))
await fill(connection, 'regions', [['id', 'integer'], ['label', 'varchar'], ['x', 'double'], ['y', 'double'], ['r', 'double']],
  regions.map((region) => [region.id, region.label, region.x, region.y, region.r]))
await writeParquet(connection, `select r.id, r.label, r.x::float as x, r.y::float as y, r.r::float as r, (select count(*) from positions p where p.region = r.id)::integer as items from regions r order by r.id`, file('regions.parquet'))

const report = { at: new Date().toISOString(), model: model.repo, items: items.length, embedded, placed: fresh, kept: items.length - fresh, semantic: semantic.length, regions: regions.map((region) => region.label) }
writeFileSync(file('place.json'), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 2))
