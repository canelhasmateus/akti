export type Address = {
  url: string
  key: string
  id: string
  host: string
}

const trackers = new Set([
  'fbclid',
  'gclid',
  'gi',
  'igshid',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  'email_work_card'
])

const videoPaths = /^\/(?:shorts|embed|live)\/([\w-]+)/

export function address(raw: string): Address | undefined {
  const url = repair(raw)
  if (!url) return undefined
  url.search = withoutTrackers(url.search)
  const key = keyOf(url)
  return { url: url.href, key, id: idOf(key), host: hostOf(url) }
}

export function repair(raw: string): URL | undefined {
  const text = raw.trim()
  if (text === '') return undefined
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : 'https://' + text
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return undefined
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  if (!url.hostname.includes('.')) return undefined
  return url
}

export function youtubeVideo(url: URL): string | undefined {
  const host = url.hostname.replace(/^(?:www|m|music)\./, '')
  if (host === 'youtu.be') return url.pathname.split('/')[1] || undefined
  if (host !== 'youtube.com') return undefined
  if (url.pathname === '/watch') return url.searchParams.get('v') || undefined
  return videoPaths.exec(url.pathname)?.[1]
}

export function idOf(key: string): string {
  return hash53(key).toString(36).padStart(11, '0')
}

function hostOf(url: URL): string {
  return url.hostname.replace(/^www\./, '')
}

function keyOf(url: URL): string {
  const video = youtubeVideo(url)
  if (video) return 'youtube.com/watch?v=' + video
  const port = url.port ? ':' + url.port : ''
  const path = url.pathname.replace(/\/+$/, '')
  const route = /^#[/!]./.test(url.hash) ? url.hash : ''
  return hostOf(url) + port + path + url.search + route
}

function withoutTrackers(search: string): string {
  const kept = search
    .replace(/^\?/, '')
    .split('&')
    .filter((pair) => pair !== '' && !isTracker(pair))
  return kept.length > 0 ? '?' + kept.join('&') : ''
}

function isTracker(pair: string): boolean {
  const cut = pair.indexOf('=')
  const name = cut < 0 ? pair : pair.slice(0, cut)
  const value = cut < 0 ? '' : pair.slice(cut + 1)
  if (name.startsWith('utm_') || trackers.has(name)) return true
  return name === 'source' && value.startsWith('rss')
}

export function hash53(text: string): number {
  let high = 0xdeadbeef
  let low = 0x41c6ce57
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    high = Math.imul(high ^ code, 2654435761)
    low = Math.imul(low ^ code, 1597334677)
  }
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909)
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909)
  return 4294967296 * (2097151 & low) + (high >>> 0)
}
