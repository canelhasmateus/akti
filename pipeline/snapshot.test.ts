import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { DuckDBInstance } from '@duckdb/node-api'
import { describe, expect, it } from 'vitest'
import { address } from '../src/lib/url'
import { withCaptures } from './captured'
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

  it('writes the captured text of an item in place of the fetched text, and of an item that was never fetched', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'akti-snapshot-'))
    const connection = await (await DuckDBInstance.create(':memory:')).connect()
    const only = { id: idOf('https://c.com/captured'), url: 'https://c.com/captured' }
    const captured = `${'captured '.repeat(60).trim()} https://b.com/two`
    const captures = new Map([
      [one.id, { url: one.url, text: captured, at: '2026-12-02T15:00:00.000Z' }],
      [only.id, { url: only.url, title: 'Only captured', text: captured, at: '2026-12-02T15:00:00.000Z' }]
    ])
    const waiting = [{ id: only.id, reason: 'wayback paused', retryAt: '2026-12-02T16:00:00.000Z' }]
    const merged = withCaptures([one, two, only].map((page) => ({ id: page.id, url: page.url })), [one, two], waiting, (id) => captures.get(id))
    const pages = merged.pages.sort((left, right) => (left.id < right.id ? -1 : 1))

    const counts = await writeSnapshot(connection, directory, pages, merged.waiting, new Set([...known, only.id]))

    expect(counts).toMatchObject({ fetched: 3, failed: 0, pending: 0 })
    const rows = await all(connection, `select id, state, via, title, words, text_source, excerpt, text_start::integer as start, text_bytes as bytes from read_parquet(${quote(join(directory, 'pages.parquet'))})`)
    const row = (id: string) => rows.find((candidate) => candidate.id === id)!
    expect(row(one.id)).toMatchObject({ state: 'fetched', via: 'live', words: 61, text_source: 'capture' })
    expect(row(only.id)).toMatchObject({ state: 'fetched', via: 'capture', title: 'Only captured', words: 61, text_source: 'capture' })
    expect(row(two.id)).toMatchObject({ via: 'live', text_source: 'plain' })
    expect(String(row(only.id).excerpt)).toMatch(/^captured captured .*…$/)

    const pack = readFileSync(join(directory, 'text.pack'))
    for (const id of [one.id, only.id]) {
      const start = Number(row(id).start)
      expect(gunzipSync(pack.subarray(start, start + Number(row(id).bytes))).toString()).toBe(captured)
    }
    const links = await all(connection, `select a, b from read_parquet(${quote(join(directory, 'connections.parquet'))}) where type = 'link' order by a, b`)
    expect(links).toContainEqual({ a: only.id, b: two.id })
  })
})
