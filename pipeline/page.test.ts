import { describe, expect, it } from 'vitest'
import type { Raw } from './fetch'
import { toPage } from './page'

const base = { id: 'item1', fetchedAt: '2026-12-01T12:00:00.000Z' }
const words = 'meaning '.repeat(40).trim()

describe('toPage', () => {
  it('reads an html page', () => {
    const html = `<html lang="en"><head><title>A post</title><meta property="article:published_time" content="2020-02-02"></head><body><article><p>${words} ${words} ${words}</p><p><a href="/next">next</a> ${words}</p></article></body></html>`
    const page = toPage({ ...base, url: 'https://a.com/2019/01/post', kind: 'html', via: 'live', finalUrl: 'https://a.com/2019/01/post', html })

    expect(page).toMatchObject({ state: 'fetched', kind: 'html', title: 'A post', lang: 'en', published: '2020-02-02', publishedSource: 'markup', textSource: 'main', links: ['https://a.com/next'] })
    expect(page.words).toBeGreaterThan(100)
  })

  it('dates a page by its url, then by a settled Last-Modified', () => {
    const html = `<html><body><p>${words}</p></body></html>`
    const byUrl = toPage({ ...base, url: 'https://a.com/2019/01/post', kind: 'html', via: 'live', html, lastModified: 'Mon, 03 May 2021 10:00:00 GMT' })
    const byHeader = toPage({ ...base, url: 'https://a.com/post', kind: 'html', via: 'live', html, lastModified: 'Mon, 03 May 2021 10:00:00 GMT' })
    const justServed = toPage({ ...base, url: 'https://a.com/post', kind: 'html', via: 'live', html, lastModified: 'Mon, 30 Nov 2026 10:00:00 GMT' })

    expect([byUrl.published, byUrl.publishedSource]).toEqual(['2019-01-01', 'url'])
    expect([byHeader.published, byHeader.publishedSource]).toEqual(['2021-05-03', 'modified'])
    expect(justServed.published).toBeUndefined()
  })

  it('reads a video with its transcript, and falls back to its description', () => {
    const video = { id: 'abc', title: 'Monads', description: 'About monads, see https://a.com/notes.', channel: 'Math', uploaded: '2017-01-09', lang: 'en' }
    const raw: Raw = { ...base, url: 'https://www.youtube.com/watch?v=abc', kind: 'youtube_video', via: 'youtube', video, transcript: words }

    expect(toPage(raw)).toMatchObject({ title: 'Monads', site: 'Math', published: '2017-01-09', publishedSource: 'youtube', textSource: 'transcript', text: words, links: ['https://a.com/notes'] })
    expect(toPage({ ...raw, transcript: undefined })).toMatchObject({ textSource: 'summary', text: 'Monads\nAbout monads, see https://a.com/notes.\nyoutube watch abc' })
  })

  it('reads a pdf, taking the title from its first line when the metadata has none', () => {
    const page = toPage({ ...base, url: 'https://a.com/paper.pdf', kind: 'pdf', via: 'live', pdf: { text: `\n\nAttention Is All You Need\n${words}`, title: 'paper.dvi', created: '2017-06-12T10:00:00Z' } })

    expect(page).toMatchObject({ title: 'Attention Is All You Need', published: '2017-06-12', publishedSource: 'pdf', textSource: 'pdf' })
  })

  it('gives a failed item the words of its url', () => {
    const page = toPage({ ...base, url: 'https://a.com/2019/01/why-momentum-works', kind: 'other', via: 'live', failed: 'status 404, no snapshot' })

    expect(page).toMatchObject({ state: 'failed', reason: 'status 404, no snapshot', text: 'why momentum works', textSource: 'summary', published: '2019-01-01', links: [] })
  })
})
