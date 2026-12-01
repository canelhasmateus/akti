import { describe, expect, it } from 'vitest'
import { Breaker, fetchItem, kindOf, type Deps } from './fetch'
import type { Got, Missed } from './web'

const bytes = (text: string) => new TextEncoder().encode(text)
const html = (text: string, status = 200): Got => ({ status, finalUrl: 'https://final.com/x', contentType: 'text/html; charset=utf-8', body: bytes(text), cut: false })
const snapshots = (timestamp?: string) =>
  html(JSON.stringify({ archived_snapshots: timestamp ? { closest: { status: '200', available: true, timestamp } } : {} }))

function depsFor(answers: Record<string, Got | Missed>, extra: Partial<Deps> = {}): Deps & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    get: async (url) => {
      asked.push(url)
      const key = Object.keys(answers).find((prefix) => url.startsWith(prefix))
      return key ? answers[key] : { error: 'ENOTFOUND' }
    },
    videoInfo: async () => ({ unavailable: 'no video' }),
    pdfText: async () => ({ text: 'pdf words', pages: 2 }),
    now: () => new Date('2026-12-01T12:00:00Z'),
    hostGate: () => (job) => job(),
    waybackGate: (job) => job(),
    youtubeGate: (job) => job(),
    wayback: new Breaker(2),
    youtube: new Breaker(2),
    ...extra
  }
}

const subject = { id: 'item1', url: 'https://a.com/x', savedDay: '2022-05-06' }

describe('kindOf', () => {
  it('trusts the first bytes over the content type', () => {
    expect(kindOf({ contentType: 'application/octet-stream', body: bytes('%PDF-1.7') })).toBe('pdf')
    expect(kindOf({ contentType: 'application/pdf', body: bytes('') })).toBe('pdf')
    expect(kindOf({ contentType: '', body: bytes('\n<!DOCTYPE html><html>') })).toBe('html')
    expect(kindOf({ contentType: 'image/png', body: bytes('PNG') })).toBe('other')
  })
})

describe('Breaker', () => {
  it('opens at its limit, widens the gap with each failure and resets on success', () => {
    const breaker = new Breaker(3)

    expect([breaker.open, breaker.gap(1000, 30_000)]).toEqual([false, 1000])
    breaker.fail('429')
    breaker.fail('429')
    expect([breaker.open, breaker.gap(1000, 30_000)]).toEqual([false, 4000])
    breaker.fail('429')
    expect([breaker.open, breaker.reason]).toEqual([true, '429'])
    for (let round = 0; round < 5; round++) breaker.fail('429')
    expect(breaker.gap(1000, 30_000)).toBe(30_000)
    breaker.ok()
    expect([breaker.open, breaker.gap(1000, 30_000)]).toEqual([false, 1000])
  })
})

describe('fetchItem', () => {
  it('keeps a live html page', async () => {
    const outcome = await fetchItem(subject, depsFor({ 'https://a.com/x': html('<html>hello</html>') }))

    expect(outcome).toEqual({
      raw: {
        id: 'item1',
        url: 'https://a.com/x',
        fetchedAt: '2026-12-01T12:00:00.000Z',
        via: 'live',
        kind: 'html',
        status: 200,
        finalUrl: 'https://final.com/x',
        contentType: 'text/html; charset=utf-8',
        lastModified: undefined,
        html: '<html>hello</html>'
      }
    })
  })

  it('turns a pdf into text', async () => {
    const pdf: Got = { status: 200, finalUrl: 'https://a.com/x', contentType: 'application/pdf', body: bytes('%PDF-1.4'), cut: false }
    const outcome = await fetchItem(subject, depsFor({ 'https://a.com/x': pdf }))

    expect(outcome).toMatchObject({ raw: { kind: 'pdf', pdf: { text: 'pdf words', pages: 2 } } })
  })

  it('follows a redirect written in the page, once', async () => {
    const redirect = { ...html('<meta http-equiv="refresh" content="0; url=/moved">'), finalUrl: 'https://a.com/x' }
    const moved = { ...html('<html>moved here</html>'), finalUrl: 'https://a.com/moved' }
    const deps = depsFor({ 'https://a.com/x': redirect, 'https://a.com/moved': moved })

    expect(await fetchItem(subject, deps)).toMatchObject({ raw: { url: 'https://a.com/x', finalUrl: 'https://a.com/moved', html: '<html>moved here</html>' } })
    expect(deps.asked).toEqual(['https://a.com/x', 'https://a.com/moved'])
  })

  it('reads a dead page from the snapshot closest to the day it was saved', async () => {
    const deps = depsFor({
      'https://a.com/x': html('gone', 404),
      'https://archive.org/wayback/available': snapshots('20220501000000'),
      'https://web.archive.org/web/20220501000000id_/https://a.com/x': html('<html>archived</html>')
    })
    const outcome = await fetchItem(subject, deps)

    expect(deps.asked[1]).toBe('https://archive.org/wayback/available?url=https%3A%2F%2Fa.com%2Fx&timestamp=20220506')
    expect(outcome).toMatchObject({ raw: { via: 'wayback', dead: 'status 404', snapshot: '20220501000000', kind: 'html', html: '<html>archived</html>', finalUrl: 'https://a.com/x' } })
  })

  it('fails with a reason when the page is dead and was never archived', async () => {
    const outcome = await fetchItem(subject, depsFor({ 'https://archive.org/wayback/available': snapshots() }))

    expect(outcome).toMatchObject({ raw: { kind: 'other', dead: 'ENOTFOUND', failed: 'ENOTFOUND, no snapshot' } })
  })

  it('leaves the item pending while the archive does not answer, then stops asking it', async () => {
    const deps = depsFor({ 'https://archive.org/wayback/available': html('busy', 503) })

    expect(await fetchItem(subject, deps)).toEqual({ pending: 'ENOTFOUND; wayback status 503', waitMs: 3_600_000 })
    await fetchItem(subject, deps)
    const asked = deps.asked.length
    expect(await fetchItem(subject, deps)).toEqual({ pending: 'ENOTFOUND; wayback paused: wayback status 503', waitMs: 3_600_000 })
    expect(deps.asked.length).toBe(asked + 1)
  })

  it('reads a video and its transcript', async () => {
    const video = { id: 'abc', title: 'Monads', track: { lang: 'en', url: 'https://captions/abc', auto: true } }
    const deps = depsFor(
      { 'https://captions/abc': html(JSON.stringify({ events: [{ segs: [{ utf8: 'hello there' }] }] })) },
      { videoInfo: async () => ({ video }) }
    )
    const outcome = await fetchItem({ id: 'item2', url: 'https://www.youtube.com/watch?v=abc' }, deps)

    expect(outcome).toMatchObject({ raw: { kind: 'youtube_video', via: 'youtube', video: { title: 'Monads', lang: 'en' }, transcript: 'hello there' } })
    expect(deps.asked).toEqual(['https://captions/abc'])
  })

  it('keeps a video without captions and fails one that is gone', async () => {
    const bare = await fetchItem({ id: 'item2', url: 'https://youtu.be/abc' }, depsFor({}, { videoInfo: async () => ({ video: { id: 'abc', title: 'Silent' } }) }))
    const gone = await fetchItem({ id: 'item2', url: 'https://youtu.be/abc' }, depsFor({}))

    expect(bare).toMatchObject({ raw: { video: { title: 'Silent' } } })
    expect(bare).not.toHaveProperty('raw.transcript')
    expect(gone).toMatchObject({ raw: { kind: 'youtube_video', failed: 'no video' } })
  })

  it('marks a video pending on a rate limit and pauses YouTube after repeats', async () => {
    let calls = 0
    const deps = depsFor({}, {
      videoInfo: async () => {
        calls++
        return { limited: 'HTTP Error 429' }
      }
    })
    const video = { id: 'item2', url: 'https://www.youtube.com/watch?v=abc' }

    expect(await fetchItem(video, deps)).toEqual({ pending: 'youtube: HTTP Error 429', waitMs: 7_200_000 })
    await fetchItem(video, deps)
    expect(await fetchItem(video, deps)).toEqual({ pending: 'youtube paused: HTTP Error 429', waitMs: 7_200_000 })
    expect(calls).toBe(2)
  })
})
