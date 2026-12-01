import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import { daysInMarkup } from './published'
import { tidy } from './text'

export type Extracted = {
  title?: string
  description?: string
  image?: string
  site?: string
  lang?: string
  published?: string
  modified?: string
  text: string
  links: string[]
}

const maxHtml = 4_000_000
const maxLinks = 500
const thin = 200
const blocks = new Set([
  'address', 'article', 'aside', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3',
  'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'tr', 'ul'
])
const cells = new Set(['td', 'th'])

export function extractHtml(html: string, base: string, latest: Date = new Date()): Extracted {
  const { document } = parseHTML(html.slice(0, maxHtml)) as unknown as { document: Document }
  if (!document.documentElement) return { text: '', links: [] }
  const meta = metaOf(document)
  const days = daysInMarkup(document, meta, latest)
  const pageTitle = clean(document.querySelector('title')?.textContent)
  const heading = clean(document.querySelector('h1')?.textContent)
  const lang = document.documentElement?.getAttribute('lang')?.slice(0, 2).toLowerCase() || undefined
  const everyLink = linksIn(document, base)

  for (const noise of Array.from(document.querySelectorAll('script, style, noscript, template, svg, iframe'))) noise.remove()
  const bodyText = document.body ? blockText(document.body) : ''

  const article = read(document)
  const mainText = article ? blockText(article.content) : ''
  const useMain = mainText.length >= thin

  return {
    title: clean(meta.get('og:title')) ?? clean(meta.get('twitter:title')) ?? clean(article?.title) ?? pageTitle ?? heading,
    description: clean(meta.get('og:description')) ?? clean(meta.get('description')) ?? clean(meta.get('twitter:description')),
    image: absolute(meta.get('og:image') ?? meta.get('og:image:url') ?? meta.get('twitter:image'), base),
    site: clean(meta.get('og:site_name')),
    lang,
    published: days.published,
    modified: days.modified,
    text: useMain ? mainText : bodyText,
    links: useMain && article ? linksIn(article.content, base) : everyLink
  }
}

export function decode(body: Uint8Array, contentType: string): string {
  const head = new TextDecoder('latin1').decode(body.subarray(0, 4096))
  const label = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? 'utf-8'
  try {
    return new TextDecoder(label).decode(body)
  } catch {
    return new TextDecoder('utf-8').decode(body)
  }
}

export function linksInText(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s<>"')\]]+/g) ?? []
  return unique(found.map((link) => link.replace(/[.,;:!?]+$/, ''))).slice(0, maxLinks)
}

export function refreshTarget(html: string, base: string): string | undefined {
  if (html.length > 20_000) return undefined
  const tag = /<meta[^>]+http-equiv=["']?refresh["']?[^>]*>/i.exec(html)?.[0]
  const target = tag && /content=["']?\s*\d+\s*;\s*url=\s*['"]?([^"'>\s]+)/i.exec(tag)?.[1]
  const found = absolute(target ?? undefined, base)
  return found && found !== base ? found : undefined
}

export function blockText(root: Node): string {
  const parts: string[] = []
  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      parts.push(node.nodeValue ?? '')
      return
    }
    if (node.nodeType !== 1) return
    const tag = (node as Element).tagName.toLowerCase()
    const edge = blocks.has(tag) ? '\n' : cells.has(tag) ? ' ' : ''
    parts.push(edge)
    for (const child of Array.from(node.childNodes)) walk(child)
    parts.push(edge)
  }
  walk(root)
  return tidy(parts.join('')).replace(/\n{2,}/g, '\n')
}

function read(document: Document): { title?: string | null; content: Element } | undefined {
  try {
    const article = new Readability<Element>(document, { serializer: (element) => element as Element }).parse()
    return article?.content ? { title: article.title, content: article.content } : undefined
  } catch {
    return undefined
  }
}

function metaOf(document: Document): Map<string, string> {
  const found = new Map<string, string>()
  for (const meta of Array.from(document.querySelectorAll('meta'))) {
    const name = (meta.getAttribute('property') ?? meta.getAttribute('name') ?? meta.getAttribute('itemprop'))?.toLowerCase()
    const content = meta.getAttribute('content')?.trim()
    if (name && content && !found.has(name)) found.set(name, content)
  }
  return found
}

function linksIn(scope: Document | Element, base: string): string[] {
  const found: string[] = []
  for (const anchor of Array.from(scope.querySelectorAll('a[href]'))) {
    const link = absolute(anchor.getAttribute('href') ?? undefined, base)
    if (link) found.push(link)
  }
  return unique(found).slice(0, maxLinks)
}

function absolute(link: string | undefined, base: string): string | undefined {
  if (!link) return undefined
  try {
    const url = new URL(link.trim(), base)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined
  } catch {
    return undefined
  }
}

function clean(text: string | null | undefined): string | undefined {
  const flat = text?.replace(/\s+/g, ' ').trim()
  return flat ? flat.slice(0, 500) : undefined
}

function unique(values: string[]): string[] {
  return [...new Set(values)]
}
