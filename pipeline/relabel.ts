// Recomputes region labels from current titles without moving anything on the map.
// Usage: tsx pipeline/relabel.ts [--dry]
import { join } from 'node:path'
import { DuckDBInstance } from '@duckdb/node-api'
import { regionLabels } from './layout'
import { dataDir } from './paths'
import { all, fill, quote, writeParquet } from './tables'

const dry = process.argv.includes('--dry')
const file = (name: string) => join(dataDir, name)
const connection = await (await DuckDBInstance.create(':memory:')).connect()

const rows = await all(connection, `
  select p.region, pg.title
  from read_parquet(${quote(file('positions.parquet'))}) p
  left join read_parquet(${quote(file('pages.parquet'))}) pg using (id)`)
const regions = await all(connection, `select id, label, x, y, r from read_parquet(${quote(file('regions.parquet'))}) order by id`)

const titles = new Map<number, string[]>()
const sizes = new Map<number, number>()
for (const row of rows) {
  const region = Number(row.region)
  sizes.set(region, (sizes.get(region) ?? 0) + 1)
  if (row.title) titles.set(region, [...(titles.get(region) ?? []), String(row.title)])
}
const ids = regions.map((region) => Number(region.id))
const fresh = regionLabels(ids.map((id) => titles.get(id) ?? []))
// A region where most pages never loaded has no topic to name.
const labels = ids.map((id, index) => ((titles.get(id)?.length ?? 0) < 0.3 * (sizes.get(id) ?? 0) ? 'untitled pages' : fresh[index] || 'miscellaneous'))

for (const [index, region] of regions.entries()) if (region.label !== labels[index]) console.log(`${String(region.label).padEnd(30)} -> ${labels[index]}  (${titles.get(Number(region.id))?.length ?? 0}/${sizes.get(Number(region.id))} titled)`)
if (!dry) {
  await fill(connection, 'regions', [['id', 'integer'], ['label', 'varchar'], ['x', 'double'], ['y', 'double'], ['r', 'double']],
    regions.map((region, index) => [Number(region.id), labels[index], Number(region.x), Number(region.y), Number(region.r)]))
  await writeParquet(connection, `select r.id, r.label, r.x::float as x, r.y::float as y, r.r::float as r, (select count(*) from read_parquet(${quote(file('positions.parquet'))}) p where p.region = r.id)::integer as items from regions r order by r.id`, file('regions.parquet'))
  console.log('wrote regions.parquet')
}
