import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { DuckDBInstance } from '@duckdb/node-api'
import { describe, expect, it } from 'vitest'
import { address } from '../src/lib/url'
import { toPage } from './page'
import { linkPairs, writeSnapshot } from './snapshot'
import { all, quote } from './tables'

const idOf = (url: string) => address(url)!.id
const words = 'meaning '.repeat(40).trim()
const pageFor = (url: string, links: string[]) => ({
  ...toPage({ id: idOf(url), url, fetchedAt: '2026-12-01T12:00:00.000Z', kind: 'other', via: 'live', plain: `${words} ${url}` }),
  links
})

const one = pageFor('https://a.com/one', ['http://www.b.com/two/#top', 'https://b.com/two', 'https://a.com/one#self', 'https://unknown.com'])
const two = pageFor('https://b.com/two', ['https://youtu.be/abc'])
const known = new Set([one.id, two.id, idOf('https://www.youtube.com/watch?v=abc')])

describe('linkPairs', () => {
  it('keeps links between items, once per pair, in any form of the url', () => {
    expect(linkPairs([one, two], known)).toEqual([
      [one.id, two.id],
      [two.id, idOf('https://www.youtube.com/watch?v=abc')]
    ])
  })
})

describe('writeSnapshot', () => {
  it('writes pages, a text pack read by range, and link connections', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'akti-snapshot-'))
    const connection = await (await DuckDBInstance.create(':memory:')).connect()
    const failed = toPage({ id: 'gone0000000', url: 'https://gone.com/a-page', fetchedAt: '2026-12-01T12:00:00.000Z', kind: 'other', via: 'live', failed: 'status 404, no snapshot' })
    const waiting = [{ id: 'wait0000000', reason: 'youtube: HTTP Error 429', retryAt: '2026-12-01T14:00:00.000Z' }]

    const counts = await writeSnapshot(connection, directory, [one, two, failed], waiting, known)

    expect(counts).toMatchObject({ fetched: 2, failed: 1, pending: 1, links: 2 })
    const rows = await all(connection, `select id, state, reason, retry_at::varchar as retry_at, text_start::integer as start, text_bytes as bytes from read_parquet(${quote(join(directory, 'pages.parquet'))}) order by state, id`)
    expect(rows.map((row) => [row.id, row.state, row.reason, row.retry_at])).toEqual([
      ['gone0000000', 'failed', 'status 404, no snapshot', null],
      ...[one.id, two.id].sort().map((id) => [id, 'fetched', null, null]),
      ['wait0000000', 'pending', 'youtube: HTTP Error 429', '2026-12-01 14:00:00']
    ])

    const pack = readFileSync(join(directory, 'text.pack'))
    const row = rows.find((candidate) => candidate.id === two.id)!
    const start = Number(row.start)
    expect(gunzipSync(pack.subarray(start, start + Number(row.bytes))).toString()).toBe(two.text)

    const links = await all(connection, `select a, b, type from read_parquet(${quote(join(directory, 'connections.parquet'))})`)
    expect(links).toHaveLength(2)
    expect(links.every((link) => link.type === 'link')).toBe(true)
  })
})
