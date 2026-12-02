import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api'
import { describe, expect, it } from 'vitest'
import type { AktiEvent, Draft } from '../src/lib/events'
import { address } from '../src/lib/url'
import { importTables } from './fold'
import { parseLog } from './log'
import { all, quote, summarise } from './tables'

const idOf = (url: string) => address(url)!.id
let count = 0
const event = (draft: Draft, at: string): AktiEvent => ({ ...draft, id: 'event' + String(++count).padStart(4, '0'), at }) as AktiEvent
const capture = (url: string, kind: 'Queue' | 'Done' | 'Good', at: string, from?: string) =>
  event({ type: 'capture', item: idOf(url), url, kind, ...(from ? { from } : {}) }, at)

const lines = [
  'datetime\tkind\turl',
  '2022-01-01 10:00:00\tQueue\thttps://a.com/post',
  '2022-01-01 10:05:00\tQueue\thttps://b.com/near',
  'broken line',
  '2022-03-03 09:00:00\tfalse\thttps://rejected.com'
]
const post = idOf('https://a.com/post')
const near = idOf('https://b.com/near')
const fresh = idOf('https://c.com/new')
const [low, high] = [post, near].sort()

async function folded(events: AktiEvent[], directory = mkdtempSync(join(tmpdir(), 'akti-fold-'))) {
  const connection: DuckDBConnection = await (await DuckDBInstance.create(':memory:')).connect()
  const counts = await importTables(connection, directory, parseLog(lines.join('\n')), events)
  const read = (name: string, sql: string) => all(connection, sql.replace('$file', `read_parquet(${quote(join(directory, name))})`))
  return {
    connection,
    directory,
    counts,
    items: () => read('items.parquet', 'select id, url, status, saved_at::varchar as saved_at, status_at::varchar as status_at, saves from $file order by url'),
    history: () => read('history.parquet', 'select id, ts::varchar as ts, kind, line from $file order by line'),
    connections: () => read('connections.parquet', 'select a, b, type, round(score::double, 3) as score from $file order by type, a, b')
  }
}

describe('importTables', () => {
  it('writes the same tables as the log alone when there are no events', async () => {
    const run = await folded([])

    expect(run.counts).toEqual({ read: 0, captureRows: 0, statusRows: 0, manualConnections: 0, cameFromConnections: 0, dismissedConnections: 0, skipped: [] })
    expect(await summarise(run.connection)).toMatchObject({ rows: 2, items: 2, timeConnections: 1 })
    expect(await run.connections()).toEqual([{ a: low, b: high, type: 'time', score: 0.833 }])
  })

  it('makes an item of a captured url, with the kind of the capture as its status', async () => {
    const run = await folded([capture('https://www.c.com/new/?utm_source=x', 'Done', '2026-12-02T15:00:00.000Z')])

    expect(run.counts).toMatchObject({ read: 1, captureRows: 1, statusRows: 0 })
    expect((await run.items()).find((item) => item.id === fresh)).toEqual({
      id: fresh,
      url: 'https://www.c.com/new/',
      status: 'Done',
      saved_at: '2026-12-02 12:00:00',
      status_at: '2026-12-02 12:00:00',
      saves: 1
    })
    expect((await run.history()).at(-1)).toEqual({ id: fresh, ts: '2026-12-02 12:00:00', kind: 'Done', line: 6 })
  })

  it('changes the status with a later set_status, for a captured item and for one of the log', async () => {
    const run = await folded([
      capture('https://c.com/new', 'Queue', '2026-12-02T15:00:00.000Z'),
      event({ type: 'set_status', item: fresh, kind: 'Good' }, '2026-12-02T16:00:00.000Z'),
      event({ type: 'set_status', item: post, kind: 'Done' }, '2026-12-02T17:00:00.000Z'),
      event({ type: 'set_status', item: idOf('https://nowhere.com'), kind: 'Done' }, '2026-12-02T18:00:00.000Z')
    ])

    const items = await run.items()

    expect(run.counts).toMatchObject({ read: 4, captureRows: 1, statusRows: 2 })
    expect(run.counts.skipped).toMatchObject([{ type: 'set_status', reason: 'unknown item ' + idOf('https://nowhere.com') }])
    expect(items.map((item) => [item.url, item.status, item.status_at, item.saves])).toEqual([
      ['https://a.com/post', 'Done', '2026-12-02 14:00:00', 2],
      ['https://b.com/near', 'Queue', '2022-01-01 10:05:00', 1],
      ['https://c.com/new', 'Good', '2026-12-02 13:00:00', 2]
    ])
    expect(items.find((item) => item.id === post)?.saved_at).toBe('2022-01-01 10:00:00')
  })

  it('adds a history row and keeps one item when the captured url is already in the log', async () => {
    const run = await folded([capture('http://www.a.com/post/', 'Good', '2026-12-02T15:00:00.000Z')])

    const items = await run.items()

    expect(items).toHaveLength(2)
    expect(items.find((item) => item.id === post)).toMatchObject({ status: 'Good', saved_at: '2022-01-01 10:00:00', status_at: '2026-12-02 12:00:00', saves: 2 })
    expect((await run.history()).filter((row) => row.id === post).map((row) => [row.ts, row.kind, row.line])).toEqual([
      ['2022-01-01 10:00:00', 'Queue', 2],
      ['2026-12-02 12:00:00', 'Good', 6]
    ])
  })

  it('connects by time two urls captured within 30 minutes', async () => {
    const run = await folded([capture('https://c.com/new', 'Queue', '2026-12-02T15:00:00.000Z'), capture('https://d.com/next', 'Queue', '2026-12-02T15:15:00.000Z')])

    const [first, second] = [fresh, idOf('https://d.com/next')].sort()
    expect((await run.connections()).filter((link) => link.a === first)).toEqual([{ a: first, b: second, type: 'time', score: 0.5 }])
  })

  it('writes manual and came_from connections, and none for a manual pair dismissed later', async () => {
    const made = event({ type: 'connect', a: near, b: post }, '2026-12-02T15:00:00.000Z')
    const captured = capture('https://c.com/new', 'Queue', '2026-12-02T15:00:00.000Z', 'https://a.com/post')
    const lost = capture('https://d.com/next', 'Queue', '2026-12-05T15:00:00.000Z', 'https://not-an-item.com')
    const first = await folded([made, captured, lost])

    expect(first.counts).toMatchObject({ manualConnections: 1, cameFromConnections: 1 })
    expect((await first.connections()).filter((link) => link.type !== 'time')).toEqual([
      { a: post, b: fresh, type: 'came_from', score: 1 },
      { a: low, b: high, type: 'manual', score: 1 }
    ])

    const second = await folded([made, captured, lost, event({ type: 'dismiss', a: post, b: near, connection: 'manual' }, '2026-12-02T16:00:00.000Z')], first.directory)

    expect(second.counts).toMatchObject({ manualConnections: 0, cameFromConnections: 1 })
    expect((await second.connections()).map((link) => link.type)).toEqual(['came_from', 'time'])
  })

  it('replaces only its own types on a re-run and drops the computed connections the user dismissed', async () => {
    const made = event({ type: 'connect', a: post, b: near }, '2026-12-02T15:00:00.000Z')
    const first = await folded([made])
    const file = quote(join(first.directory, 'connections.parquet'))
    await first.connection.run(
      `copy (select * from read_parquet(${file})
             union all select ${quote(near)}, ${quote(post)}, 'link', 1::float
             union all select ${quote(post)}, ${quote(near)}, 'semantic', 0.7::float
             union all select ${quote(post)}, ${quote(fresh)}, 'semantic', 0.6::float
             union all select 'stale', 'pair', 'manual', 1::float
             union all select 'stale', 'pair', 'came_from', 1::float) to ${file} (format parquet)`
    )

    const dismissals = (['link', 'time'] as const).map((connection) => event({ type: 'dismiss', a: post, b: near, connection }, '2026-12-02T16:00:00.000Z'))
    const second = await folded([made, ...dismissals], first.directory)

    expect(second.counts).toMatchObject({ manualConnections: 1, cameFromConnections: 0, dismissedConnections: 2 })
    expect((await second.connections()).map((link) => [link.a, link.b, link.type])).toEqual([
      [low, high, 'manual'],
      ...[[post, fresh, 'semantic'], [post, near, 'semantic']].sort((one, other) => (one[1] < other[1] ? -1 : 1))
    ])
  })
})
