import { extractHtml, linksInText } from './extract'
import type { ContentKind, Raw } from './fetch'
import { dayInUrl, toDay, type PublishedSource } from './published'
import { maxText, tidy, urlWords, wordCount } from './text'

export const pageVersion = 2

export type TextSource = 'main' | 'transcript' | 'pdf' | 'plain' | 'summary' | 'capture'

export type Page = {
  version: number
  id: string
  url: string
  kind: ContentKind
  state: 'fetched' | 'failed'
  reason?: string
  via: Raw['via'] | 'capture'
  fetchedAt: string
  title?: string
  description?: string
  image?: string
  site?: string
  lang?: string
  published?: string
  publishedSource?: PublishedSource
  text: string
  textSource: TextSource
  words: number
  links: string[]
}

type Found = Partial<Pick<Page, 'title' | 'description' | 'image' | 'site' | 'lang' | 'links'>> & {
  text?: string
  textSource?: TextSource
  dates: [string | undefined, PublishedSource][]
}

export const thin = 30
const month = 30 * 86_400_000

export function toPage(raw: Raw): Page {
  const fetched = new Date(raw.fetchedAt)
  const found = raw.failed ? { dates: [] } : read(raw, fetched)
  const dates: [string | undefined, PublishedSource][] = [...found.dates, [dayInUrl(raw.url, fetched), 'url']]
  dates.sort((one, other) => rank(one[1]) - rank(other[1]))
  const dated = dates.find(([day]) => day !== undefined)

  const full = tidy(found.text ?? '').slice(0, maxText)
  const enough = wordCount(full) >= thin
  const summary = tidy([found.title, found.description, urlWords(raw.url)].filter(Boolean).join('\n'))
  const text = enough ? full : summary

  return {
    version: pageVersion,
    id: raw.id,
    url: raw.url,
    kind: raw.kind,
    state: raw.failed ? 'failed' : 'fetched',
    reason: raw.failed,
    via: raw.via,
    fetchedAt: raw.fetchedAt,
    title: found.title,
    description: found.description?.slice(0, 1000),
    image: found.image,
    site: found.site,
    lang: found.lang,
    published: dated?.[0],
    publishedSource: dated?.[1],
    text,
    textSource: enough ? (found.textSource ?? 'summary') : 'summary',
    words: wordCount(text),
    links: found.links ?? []
  }
}

function rank(source: PublishedSource): number {
  return ['markup', 'url', 'youtube', 'pdf', 'modified', 'wayback'].indexOf(source)
}

function read(raw: Raw, fetched: Date): Found {
  if (raw.kind === 'youtube_video') {
    const video = raw.video
    return {
      title: video?.title,
      description: video?.description,
      image: video?.image,
      site: video?.channel,
      lang: video?.lang,
      text: raw.transcript ?? video?.description,
      textSource: raw.transcript ? 'transcript' : 'summary',
      links: linksInText(video?.description ?? ''),
      dates: [[video?.uploaded, 'youtube']]
    }
  }
  if (raw.kind === 'pdf' && raw.pdf) {
    const title = raw.pdf.title && !/^(untitled|microsoft word|.*\.(docx?|tex|dvi|pdf))/i.test(raw.pdf.title) ? raw.pdf.title : firstLine(raw.pdf.text)
    return {
      title,
      text: raw.pdf.text,
      textSource: 'pdf',
      links: linksInText(raw.pdf.text),
      dates: [[toDay(raw.pdf.created, fetched), 'pdf'], [toDay(raw.pdf.modified, fetched), 'modified']]
    }
  }
  if (raw.kind === 'html' && raw.html !== undefined) {
    const page = extractHtml(raw.html, raw.finalUrl ?? raw.url, fetched)
    return {
      ...page,
      textSource: 'main',
      dates: [[page.published, 'markup'], [page.modified, 'modified'], [settled(raw.lastModified, fetched), 'modified']]
    }
  }
  if (raw.plain !== undefined) {
    return { text: raw.plain, textSource: 'plain', links: linksInText(raw.plain), dates: [[settled(raw.lastModified, fetched), 'modified']] }
  }
  return { dates: [] }
}

function settled(lastModified: string | undefined, fetched: Date): string | undefined {
  const day = toDay(lastModified, fetched)
  return day && Date.parse(day) < fetched.getTime() - month ? day : undefined
}

function firstLine(text: string): string | undefined {
  const line = text.split('\n').map((candidate) => candidate.trim()).find((candidate) => candidate.length > 3)
  return line?.slice(0, 200)
}
