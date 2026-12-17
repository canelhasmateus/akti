// Writes .data/map.parquet: items, the page columns the app shows, and map positions, joined into one table.
// The app loads this single file instead of items + pages (by ranges) + positions: one round trip instead of a
// chain of them. It is stored uncompressed because deploy gzips it (Content-Encoding: gzip), which compresses
// text far better than Snappy does and makes decoding cheaper. Run by `pnpm ship data` before uploading.
import { join } from 'node:path'
import { DuckDBInstance } from '@duckdb/node-api'
import { dataDir } from './paths'
import { quote } from './tables'

const file = (name: string) => join(dataDir, name)
const connection = await (await DuckDBInstance.create(':memory:')).connect()
await connection.run(`copy (
  select i.id, i.url, i.host, i.status, i.status_at, i.saved_at, i.saves,
    p.title, p.image, p.site, p.published, p.published_source, p.kind, p.state, p.reason, p.words, p.text_start, p.text_bytes,
    pos.x, pos.y, pos.region, pos."row"
  from read_parquet(${quote(file('items.parquet'))}) i
  left join read_parquet(${quote(file('pages.parquet'))}) p using (id)
  left join read_parquet(${quote(file('positions.parquet'))}) pos using (id)
  order by pos."row" nulls last, i.id
) to ${quote(file('map.parquet'))} (format parquet, compression uncompressed)`)
console.log('wrote map.parquet')
