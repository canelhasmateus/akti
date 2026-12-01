import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api'
import { describe, expect, it } from 'vitest'
import { parseLog } from './log'
import { all, buildTables, quote, summarise, writeTables } from './tables'

async function tablesFor(lines: string[]): Promise<DuckDBConnection> {
  const instance = await DuckDBInstance.create(':memory:')
  const connection = await instance.connect()
  await buildTables(connection, parseLog(['datetime\tkind\turl', ...lines].join('\n')))
  return connection
}

const bulk = Array.from({ length: 21 }, (_, index) => `2020-01-01 00:00:00\tQueue\thttps://bulk.com/${index}`)

describe('buildTables', () => {
  it('makes one item per distinct url, with the latest kind as its status', async () => {
    const connection = await tablesFor([
      '2022-01-01 10:00:00\tQueue\thttp://www.a.com/post/',
      '2022-01-02 10:00:00\tGood\thttps://a.com/post',
      '2022-01-01 12:00:00\tQueue\thttps://b.com'
    ])

    const items = await all(connection, 'select url, host, status, saved_at::varchar as saved_at, status_at::varchar as status_at, saves from items order by host')

    expect(items).toEqual([
      { url: 'https://a.com/post', host: 'a.com', status: 'Good', saved_at: '2022-01-01 10:00:00', status_at: '2022-01-02 10:00:00', saves: 2 },
      { url: 'https://b.com/', host: 'b.com', status: 'Queue', saved_at: '2022-01-01 12:00:00', status_at: '2022-01-01 12:00:00', saves: 1 }
    ])
  })

  it('lets the later line win between two rows of one timestamp', async () => {
    const connection = await tablesFor(['2022-01-01 10:00:00\tQueue\ta.com', '2022-01-01 10:00:00\tDone\ta.com'])

    expect(await all(connection, 'select status from items')).toEqual([{ status: 'Done' }])
  })

  it('marks a timestamp shared by more than 20 rows as a placeholder', async () => {
    const twenty = Array.from({ length: 20 }, (_, index) => `2021-05-05 00:00:00\tQueue\thttps://twenty.com/${index}`)
    const connection = await tablesFor([...bulk, ...twenty, '2020-01-01 00:00:00\tfalse\thttps://rejected.com'])

    const stamps = await all(connection, 'select ts::varchar as ts, placeholder, count(*)::integer as rows from history group by all order by ts')

    expect(stamps).toEqual([
      { ts: '2020-01-01 00:00:00', placeholder: true, rows: 21 },
      { ts: '2021-05-05 00:00:00', placeholder: false, rows: 20 }
    ])
  })

  it('gives an item saved only on a placeholder no real timestamp, and a real row wins over it', async () => {
    const connection = await tablesFor([...bulk, '2023-03-03 09:00:00\tDone\thttps://bulk.com/0'])

    const items = await all(connection, `select status, saved_at::varchar as saved_at, status_at::varchar as status_at from items where url in ('https://bulk.com/0', 'https://bulk.com/1') order by url`)

    expect(items).toEqual([
      { status: 'Done', saved_at: '2023-03-03 09:00:00', status_at: '2023-03-03 09:00:00' },
      { status: 'Queue', saved_at: null, status_at: null }
    ])
  })

  it('connects items saved within 30 minutes, once per pair, and never through a placeholder', async () => {
    const connection = await tablesFor([
      ...bulk,
      '2022-01-01 10:00:00\tQueue\thttps://a.com',
      '2022-01-01 10:30:00\tQueue\thttps://b.com',
      '2022-01-01 11:00:01\tQueue\thttps://c.com',
      '2022-01-01 10:45:00\tDone\thttps://a.com',
      '2022-01-01 10:10:00\tDone\thttps://a.com'
    ])

    const pairs = await all(
      connection,
      `select least(x.host, y.host) as one, greatest(x.host, y.host) as other, type, round(score::double, 3) as score
       from time_connections join items x on x.id = a join items y on y.id = b order by one, other`
    )

    expect(pairs).toEqual([
      { one: 'a.com', other: 'b.com', type: 'time', score: 0.5 },
      { one: 'a.com', other: 'c.com', type: 'time', score: 0.499 }
    ])
  })

  it('summarises the tables', async () => {
    const connection = await tablesFor([...bulk, '2022-01-01 10:00:00\tGood\thttps://a.com', '2022-01-01 10:05:00\tQueue\thttps://b.com'])

    expect(await summarise(connection)).toEqual({
      rows: 23,
      placeholderRows: 21,
      realRows: 2,
      items: 23,
      itemsWithRealTimestamp: 2,
      statuses: { Queue: 22, Good: 1 },
      timeConnections: 1,
      itemsWithTimeConnection: 2
    })
  })
})

describe('writeTables', () => {
  it('writes Parquet, and a second run replaces time connections and keeps the other types', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'akti-tables-'))
    const file = quote(join(directory, 'connections.parquet'))
    const first = await tablesFor(['2022-01-01 10:00:00\tQueue\thttps://a.com', '2022-01-01 10:05:00\tQueue\thttps://b.com'])
    await writeTables(first, directory)
    await first.run(`copy (select * from read_parquet(${file}) union all select 'x', 'y', 'link', 1::float) to ${file} (format parquet)`)

    const second = await tablesFor(['2022-01-01 10:00:00\tQueue\thttps://a.com', '2022-01-01 12:00:00\tQueue\thttps://b.com'])
    await writeTables(second, directory)

    expect(await all(second, `select a, b, type from read_parquet(${file})`)).toEqual([{ a: 'x', b: 'y', type: 'link' }])
    expect(await all(second, `select count(*)::integer as items from read_parquet(${quote(join(directory, 'items.parquet'))})`)).toEqual([{ items: 2 }])
    expect(await all(second, `select count(*)::integer as rows from read_parquet(${quote(join(directory, 'history.parquet'))})`)).toEqual([{ rows: 2 }])
  })
})
