import { describe, expect, it } from 'vitest'
import { address } from '../src/lib/url'
import { parseCapture, withCapture, withCaptures, type Capture } from './captured'
import { pageVersion, toPage } from './page'

const idOf = (url: string) => address(url)!.id
const long = (word: string) => Array.from({ length: 40 }, () => word).join(' ')
const item = { id: idOf('https://a.com/2024/05/post'), url: 'https://a.com/2024/05/post' }
const fetchedAt = '2026-12-01T12:00:00.000Z'
const html = (title: string, body: string) => `<html><head><title>${title}</title></head><body><article><p>${body}</p></article></body></html>`
const fetched = toPage({ id: item.id, url: item.url, fetchedAt, kind: 'html', via: 'live', html: html('Fetched title', long('fetched')) })
const untitled = toPage({ id: item.id, url: item.url, fetchedAt, kind: 'other', via: 'live', plain: long('plain') })
const failed = toPage({ id: item.id, url: item.url, fetchedAt, kind: 'other', via: 'live', failed: 'status 404, no snapshot' })
const capture = (text: string, title?: string): Capture => ({ url: item.url, title, text, at: '2026-12-02T15:00:00.000Z' })

describe('parseCapture', () => {
  it('reads what the API stores, with an empty title or origin as none', () => {
    expect(parseCapture({ url: 'https://a.com', title: ' A ', text: 'words', from: '', at: '2026-12-02T15:00:00Z' })).toEqual({
      url: 'https://a.com',
      title: 'A',
      text: 'words',
      from: undefined,
      at: '2026-12-02T15:00:00.000Z'
    })
    expect(parseCapture({ url: 'https://a.com', at: '2026-12-02T15:00:00Z' })?.text).toBe('')
  })

  it('reads nothing from a capture without a url or a time', () => {
    expect(parseCapture({ url: 'https://a.com', text: 'words', at: 'soon' })).toBeUndefined()
    expect(parseCapture({ text: 'words', at: '2026-12-02T15:00:00Z' })).toBeUndefined()
    expect(parseCapture(null)).toBeUndefined()
  })
})

describe('withCapture', () => {
  it('replaces the fetched text with the captured text and recounts the words', () => {
    const page = withCapture(item, fetched, capture(`  ${long('captured')}  \n\n\n\nlast   line`, 'Captured title'))

    expect(page).toMatchObject({
      state: 'fetched',
      via: 'live',
      kind: 'html',
      fetchedAt,
      title: 'Fetched title',
      text: `${long('captured')}\n\nlast line`,
      textSource: 'capture',
      words: 42,
      published: fetched.published,
      links: fetched.links
    })
  })

  it('takes the title of the capture when the page has none', () => {
    expect(untitled.title).toBeUndefined()
    expect(withCapture(item, untitled, capture(long('captured'), 'Captured title'))).toMatchObject({ title: 'Captured title', textSource: 'capture' })
    expect(withCapture(item, untitled, capture('', 'Captured title'))).toMatchObject({ title: 'Captured title', textSource: 'plain', text: untitled.text })
  })

  it('keeps the fetched text when the capture has fewer than 30 words', () => {
    expect(withCapture(item, fetched, capture('only a few words'))).toEqual(fetched)
  })

  it('turns a failed fetch into a fetched page that came from the capture', () => {
    const page = withCapture(item, failed, capture(`${long('captured')} https://b.com/linked.`, 'Captured title'))

    expect(page).toMatchObject({
      version: pageVersion,
      id: item.id,
      url: item.url,
      state: 'fetched',
      via: 'capture',
      kind: 'html',
      fetchedAt: '2026-12-02T15:00:00.000Z',
      title: 'Captured title',
      textSource: 'capture',
      words: 41,
      published: '2024-05-01',
      publishedSource: 'url',
      links: ['https://b.com/linked']
    })
    expect(page?.reason).toBeUndefined()
  })

  it('makes a page for an item that was never fetched, a video included', () => {
    const video = { id: idOf('https://youtu.be/abc'), url: 'https://www.youtube.com/watch?v=abc' }

    expect(withCapture(item, undefined, capture(long('captured')))).toMatchObject({ state: 'fetched', via: 'capture', kind: 'html', textSource: 'capture', words: 40 })
    expect(withCapture(video, undefined, capture(long('captured')))).toMatchObject({ kind: 'youtube_video', published: undefined, publishedSource: undefined })
  })

  it('falls back to the title, the few captured words and the url words when the capture is thin and nothing was fetched', () => {
    expect(withCapture(item, failed, capture('only a few words', 'Captured title'))).toMatchObject({
      state: 'fetched',
      via: 'capture',
      title: 'Captured title',
      description: 'only a few words',
      text: 'Captured title\nonly a few words\npost',
      textSource: 'summary',
      words: 7
    })
  })

  it('leaves a failed or missing page alone when the capture has neither text nor title', () => {
    expect(withCapture(item, failed, capture(''))).toEqual(failed)
    expect(withCapture(item, undefined, capture('  '))).toBeUndefined()
  })
})

describe('withCaptures', () => {
  it('merges captures into the pages of the items and drops the wait of an item a capture covers', () => {
    const other = { id: idOf('https://b.com/two'), url: 'https://b.com/two' }
    const pending = { id: idOf('https://c.com/three'), url: 'https://c.com/three' }
    const waitingToo = { id: idOf('https://d.com/four'), url: 'https://d.com/four' }
    const otherPage = toPage({ id: other.id, url: other.url, fetchedAt, kind: 'other', via: 'live', plain: long('other') })
    const captures = new Map([
      [item.id, capture(long('captured'))],
      [pending.id, capture(long('pending'), 'Pending title')]
    ])
    const waiting = [pending, waitingToo].map((target) => ({ id: target.id, reason: 'wayback paused', retryAt: '2026-12-02T16:00:00.000Z' }))

    const merged = withCaptures([item, other, pending, waitingToo], [fetched, otherPage], waiting, (id) => captures.get(id))

    expect(merged.pages.map((page) => [page.id, page.textSource, page.via])).toEqual([
      [item.id, 'capture', 'live'],
      [other.id, 'plain', 'live'],
      [pending.id, 'capture', 'capture']
    ])
    expect(merged.waiting.map((wait) => wait.id)).toEqual([waitingToo.id])
    expect(merged.texts).toBe(2)
  })
})
