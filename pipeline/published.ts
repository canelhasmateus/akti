export type PublishedSource = 'markup' | 'url' | 'youtube' | 'pdf' | 'modified' | 'wayback'

export type Published = {
  day: string
  source: PublishedSource
}

const publishedNames = [
  'article:published_time',
  'og:article:published_time',
  'datepublished',
  'citation_publication_date',
  'citation_online_date',
  'citation_date',
  'dc.date.issued',
  'dc.date',
  'dcterms.created',
  'dcterms.date',
  'date',
  'pubdate',
  'publish_date',
  'publish-date',
  'parsely-pub-date',
  'sailthru.date',
  'article.published'
]

const modifiedNames = [
  'article:modified_time',
  'og:updated_time',
  'datemodified',
  'dcterms.modified',
  'last-modified',
  'revised'
]

export function toDay(text: string | undefined | null, latest: Date = new Date()): string | undefined {
  if (!text) return undefined
  const clean = text.trim()
  if (!/(?:19|20)\d\d/.test(clean)) return undefined
  const plain = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(clean)
  const day = plain ? `${plain[1]}-${plain[2].padStart(2, '0')}-${plain[3].padStart(2, '0')}` : parsed(clean)
  if (!day) return undefined
  const time = Date.parse(day + 'T00:00:00Z')
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== day) return undefined
  if (day < '1970-01-01' || time > latest.getTime() + 86_400_000) return undefined
  return day
}

export function dayInUrl(url: string, latest: Date = new Date()): string | undefined {
  const arxiv = /arxiv\.org\/(?:abs|pdf)\/(\d\d)(0[1-9]|1[0-2])\.\d{4,5}/.exec(url)
  if (arxiv) return toDay(`20${arxiv[1]}-${arxiv[2]}-01`, latest)
  const dated = /\/((?:19|20)\d\d)[/-](0[1-9]|1[0-2])(?:[/-](0[1-9]|[12]\d|3[01]))?(?=[/-]|$)/.exec(url)
  if (dated) return toDay(`${dated[1]}-${dated[2]}-${dated[3] ?? '01'}`, latest)
  return undefined
}

export function daysInMarkup(
  document: Document,
  meta: Map<string, string>,
  latest: Date = new Date()
): { published?: string; modified?: string } {
  const linked = jsonLd(document)
  const published = firstDay(
    [
      findKey(linked, ['datePublished', 'uploadDate', 'dateCreated']),
      ...publishedNames.map((name) => meta.get(name)),
      timeIn(document)
    ],
    latest
  )
  const modified = firstDay([findKey(linked, ['dateModified']), ...modifiedNames.map((name) => meta.get(name))], latest)
  return { published, modified }
}

function parsed(text: string): string | undefined {
  const time = Date.parse(text)
  if (Number.isNaN(time)) return undefined
  return new Date(time).toISOString().slice(0, 10)
}

function firstDay(candidates: (string | undefined)[], latest: Date): string | undefined {
  for (const candidate of candidates) {
    const day = toDay(candidate, latest)
    if (day) return day
  }
  return undefined
}

function timeIn(document: Document): string | undefined {
  const marked = document.querySelector('time[itemprop="datePublished"], time[pubdate]')
  const chosen = marked ?? document.querySelector('time[datetime]')
  return chosen?.getAttribute('datetime') ?? undefined
}

function jsonLd(document: Document): unknown[] {
  const found: unknown[] = []
  for (const script of Array.from(document.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      found.push(JSON.parse(script.textContent ?? ''))
    } catch {
      continue
    }
  }
  return found
}

function findKey(value: unknown, keys: string[], depth = 0): string | undefined {
  if (depth > 6 || value === null || typeof value !== 'object') return undefined
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findKey(entry, keys, depth + 1)
      if (found) return found
    }
    return undefined
  }
  const record = value as Record<string, unknown>
  for (const key of keys) {
    if (typeof record[key] === 'string') return record[key]
  }
  for (const entry of Object.values(record)) {
    const found = findKey(entry, keys, depth + 1)
    if (found) return found
  }
  return undefined
}
