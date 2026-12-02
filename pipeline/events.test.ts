import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { AktiEvent, Draft } from '../src/lib/events'
import { address } from '../src/lib/url'
import { dismissedPairs, eventConnections, eventRows, logStamp, readCapture, readEvents } from './events'
import { parseLog } from './log'

const idOf = (url: string) => address(url)!.id
const sorted = (one: string, other: string) => (one < other ? [one, other] : [other, one])
let count = 0
const event = (draft: Draft, at = '2026-12-02T15:00:00.000Z'): AktiEvent => ({ ...draft, id: 'event' + String(++count).padStart(4, '0'), at }) as AktiEvent
const capture = (url: string, extra: Partial<{ kind: 'Queue' | 'Done' | 'Good'; from: string; at: string }> = {}) =>
  event({ type: 'capture', item: idOf(url), url, kind: extra.kind ?? 'Queue', ...(extra.from ? { from: extra.from } : {}) }, extra.at)

const log = parseLog(['datetime\tkind\turl', '2022-01-01 10:00:00\tQueue\thttp://www.a.com/post/', '2022-01-02 10:00:00\tGood\thttps://a.com/post', 'broken line'].join('\n'))
const post = idOf('https://a.com/post')
const fresh = idOf('https://b.com/new')
const other = idOf('https://c.com/other')

describe('readEvents', () => {
  it('reads no events when the file is missing', () => {
    expect(readEvents(mkdtempSync(join(tmpdir(), 'akti-events-')))).toEqual([])
  })

  it('reads one event per line and leaves out lines that are no event', () => {
    const directory = mkdtempSync(join(tmpdir(), 'akti-events-'))
    const saved = capture('https://b.com/new')
    writeFileSync(join(directory, 'events.jsonl'), JSON.stringify(saved) + '\nnot json\n{"type":"capture"}\n')

    expect(readEvents(directory)).toEqual([saved])
  })
})

describe('readCapture', () => {
  it('reads the gzipped capture of an item, and nothing when there is none or it is broken', () => {
    const directory = mkdtempSync(join(tmpdir(), 'akti-events-'))
    mkdirSync(join(directory, 'captures'))
    writeFileSync(join(directory, 'captures', fresh + '.json.gz'), gzipSync(JSON.stringify({ url: 'https://b.com/new', title: 'New', text: 'some text', from: '', at: '2026-12-02T15:00:00Z' })))
    writeFileSync(join(directory, 'captures', other + '.json.gz'), 'not gzip')

    expect(readCapture(directory, fresh)).toEqual({ url: 'https://b.com/new', title: 'New', text: 'some text', from: undefined, at: '2026-12-02T15:00:00.000Z' })
    expect(readCapture(directory, other)).toBeUndefined()
    expect(readCapture(directory, post)).toBeUndefined()
  })
})

describe('logStamp', () => {
  it('writes the instant as the wall clock the log uses, three hours behind UTC', () => {
    expect(logStamp('2026-12-02T15:04:05.000Z')).toBe('2026-12-02 12:04:05')
    expect(logStamp('2026-12-02T01:04:05.000Z')).toBe('2026-12-01 22:04:05')
  })
})

describe('eventRows', () => {
  it('turns a capture into a log row, numbered after the last line of the log', () => {
    const found = eventRows([capture('https://www.b.com/new/?utm_source=x', { kind: 'Done' })], log.rows)

    expect(found).toMatchObject({ captures: 1, statuses: 0, skipped: [] })
    expect(found.rows).toEqual([{ line: 4, at: '2026-12-02 12:00:00', kind: 'Done', url: 'https://www.b.com/new/', key: 'b.com/new', id: fresh, host: 'b.com' }])
  })

  it('numbers after a later line when told where the log ends', () => {
    expect(eventRows([capture('https://b.com/new')], log.rows, 9).rows[0].line).toBe(10)
  })

  it('turns set_status into a row for the url of the item, from the log or from a capture', () => {
    const found = eventRows(
      [
        event({ type: 'set_status', item: fresh, kind: 'Good' }, '2026-12-02T14:00:00.000Z'),
        capture('https://b.com/new'),
        event({ type: 'set_status', item: post, kind: 'Bad' }, '2026-12-02T16:00:00.000Z')
      ],
      log.rows
    )

    expect(found).toMatchObject({ captures: 1, statuses: 2, skipped: [] })
    expect(found.rows.map((row) => [row.line, row.at, row.kind, row.url, row.id])).toEqual([
      [4, '2026-12-02 11:00:00', 'Good', 'https://b.com/new', fresh],
      [5, '2026-12-02 12:00:00', 'Queue', 'https://b.com/new', fresh],
      [6, '2026-12-02 13:00:00', 'Bad', 'https://a.com/post', post]
    ])
  })

  it('reports and skips a status for an unknown item and a capture whose url is not its item', () => {
    const lost = event({ type: 'set_status', item: other, kind: 'Done' })
    const wrong = event({ type: 'capture', item: other, url: 'https://b.com/new', kind: 'Queue' })
    const noUrl = event({ type: 'capture', item: other, url: 'chrome://newtab', kind: 'Queue' })

    const found = eventRows([lost, wrong, noUrl, event({ type: 'comment', item: other, text: 'ignored' })], log.rows)

    expect(found.rows).toEqual([])
    expect(found.skipped).toEqual([
      { event: lost.id, type: 'set_status', reason: 'unknown item ' + other },
      { event: wrong.id, type: 'capture', reason: 'url does not give item ' + other },
      { event: noUrl.id, type: 'capture', reason: 'url does not give item ' + other }
    ])
  })
})

describe('eventConnections', () => {
  const items = new Set([post, fresh, other])
  const [low, high] = sorted(post, fresh)

  it('gives one manual connection per pair, lower id first', () => {
    const events = [event({ type: 'connect', a: high, b: low }), event({ type: 'connect', a: low, b: high, note: 'again' })]

    expect(eventConnections(events, items)).toEqual([{ a: low, b: high, type: 'manual', score: 1 }])
  })

  it('leaves none after a dismiss, and one after connecting again', () => {
    const made = event({ type: 'connect', a: post, b: fresh })
    const dropped = event({ type: 'dismiss', a: fresh, b: post, connection: 'manual' })

    expect(eventConnections([made, dropped], items)).toEqual([])
    expect(eventConnections([made, dropped, event({ type: 'connect', a: post, b: fresh })], items)).toHaveLength(1)
  })

  it('leaves out a manual connection to something that is no item', () => {
    expect(eventConnections([event({ type: 'connect', a: post, b: fresh })], new Set([post]))).toEqual([])
  })

  it('points came_from from the page the capture came from to the captured item, once', () => {
    const events = [capture('https://b.com/new', { from: 'http://www.a.com/post/?utm_source=x' }), capture('https://b.com/new', { from: 'https://a.com/post' })]

    expect(eventConnections(events, items)).toEqual([{ a: post, b: fresh, type: 'came_from', score: 1 }])
  })

  it('needs both ends of came_from to be items, and two different ones', () => {
    const fromUnknown = capture('https://b.com/new', { from: 'https://unknown.com/page' })
    const fromItself = capture('https://b.com/new', { from: 'https://b.com/new#section' })
    const fromNowhere = capture('https://b.com/new', { from: 'chrome://newtab' })

    expect(eventConnections([fromUnknown, fromItself, fromNowhere], items)).toEqual([])
    expect(eventConnections([capture('https://b.com/new', { from: 'https://a.com/post' })], new Set([post]))).toEqual([])
    expect(eventConnections([capture('https://b.com/new', { from: 'https://a.com/post' })], new Set([fresh]))).toEqual([])
  })

  it('leaves out a came_from the user dismissed', () => {
    const events = [capture('https://b.com/new', { from: 'https://a.com/post' }), event({ type: 'dismiss', a: fresh, b: post, connection: 'came_from' })]

    expect(eventConnections(events, items)).toEqual([])
  })
})

describe('dismissedPairs', () => {
  it('lists the dismissed time, link and semantic pairs, lower id first, once each', () => {
    const [low, high] = sorted(post, fresh)
    const events = [
      event({ type: 'dismiss', a: high, b: low, connection: 'link' }),
      event({ type: 'dismiss', a: low, b: high, connection: 'link' }),
      event({ type: 'dismiss', a: low, b: high, connection: 'semantic' }),
      event({ type: 'dismiss', a: low, b: high, connection: 'time' }),
      event({ type: 'dismiss', a: low, b: high, connection: 'manual' }),
      event({ type: 'dismiss', a: low, b: high, connection: 'came_from' })
    ]

    expect(dismissedPairs(events)).toEqual([
      { a: low, b: high, type: 'link' },
      { a: low, b: high, type: 'semantic' },
      { a: low, b: high, type: 'time' }
    ])
  })
})
