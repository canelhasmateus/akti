import { youtubeVideo } from '../src/lib/url'
import { linksInText } from './extract'
import type { ContentKind } from './fetch'
import { pageVersion, thin, type Page } from './page'
import { dayInUrl } from './published'
import type { Waiting } from './snapshot'
import { maxText, tidy, urlWords, wordCount } from './text'

export type Capture = { url: string; title?: string; text: string; from?: string; at: string }
export type Target = { id: string; url: string }
export type Captured = { pages: Page[]; waiting: Waiting[]; texts: number }

export function parseCapture(value: unknown): Capture | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  if (typeof raw.url !== 'string' || typeof raw.at !== 'string' || Number.isNaN(Date.parse(raw.at))) return undefined
  return {
    url: raw.url,
    title: filled(raw.title),
    text: typeof raw.text === 'string' ? raw.text : '',
    from: filled(raw.from),
    at: new Date(raw.at).toISOString()
  }
}

export function withCapture(item: Target, page: Page | undefined, capture: Capture): Page | undefined {
  const full = tidy(capture.text).slice(0, maxText)
  const title = capture.title?.slice(0, 1000)
  const enough = wordCount(full) >= thin
  if (page?.state === 'fetched') {
    const titled: Page = { ...page, title: page.title ?? title }
    return enough ? { ...titled, text: full, textSource: 'capture', words: wordCount(full) } : titled
  }
  if (full === '' && !title) return page
  const text = enough ? full : tidy([title, full, urlWords(item.url)].filter(Boolean).join('\n'))
  const day = page?.published ?? dayInUrl(item.url, new Date(capture.at))
  return {
    version: pageVersion,
    id: item.id,
    url: item.url,
    kind: page && page.kind !== 'other' ? page.kind : kindOfUrl(item.url),
    state: 'fetched',
    via: 'capture',
    fetchedAt: capture.at,
    title,
    description: enough || full === '' ? undefined : full.slice(0, 1000),
    published: day,
    publishedSource: page?.published ? page.publishedSource : day ? 'url' : undefined,
    text,
    textSource: enough ? 'capture' : 'summary',
    words: wordCount(text),
    links: linksInText(full)
  }
}

export function withCaptures(items: Target[], pages: Page[], waiting: Waiting[], captureOf: (id: string) => Capture | undefined): Captured {
  const fetched = new Map(pages.map((page) => [page.id, page]))
  const merged: Page[] = []
  for (const item of items) {
    const capture = captureOf(item.id)
    const page = fetched.get(item.id)
    const result = capture ? withCapture(item, page, capture) : page
    if (result) merged.push(result)
  }
  const have = new Set(merged.map((page) => page.id))
  return {
    pages: merged,
    waiting: waiting.filter((wait) => !have.has(wait.id)),
    texts: merged.filter((page) => page.textSource === 'capture').length
  }
}

function kindOfUrl(url: string): ContentKind {
  return youtubeVideo(new URL(url)) ? 'youtube_video' : 'html'
}

function filled(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}
