import { isDead, type Get } from './web'

export type Lookup = { found: string } | { none: true } | { error: string }

export function snapshotUrl(timestamp: string, url: string): string {
  return `https://web.archive.org/web/${timestamp}id_/${url}`
}

export function dayOfSnapshot(timestamp: string): string {
  return `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}`
}

export async function closest(get: Get, url: string, day: string): Promise<Lookup> {
  const query = `https://archive.org/wayback/available?url=${encodeURIComponent(url)}&timestamp=${day.replaceAll('-', '')}`
  const result = await get(query, { timeoutMs: 40_000 })
  const dead = isDead(result)
  if (dead || 'error' in result) return { error: 'wayback ' + dead }
  return readClosest(text(result.body))
}

export async function earliest(get: Get, url: string): Promise<Lookup> {
  const query =
    'https://web.archive.org/cdx/search/cdx?output=json&limit=1&fl=timestamp&filter=statuscode:200&url=' + encodeURIComponent(url)
  const result = await get(query, { timeoutMs: 60_000 })
  const dead = isDead(result)
  if (dead || 'error' in result) return { error: 'wayback ' + dead }
  return readEarliest(text(result.body))
}

export function readClosest(body: string): Lookup {
  try {
    const closest = JSON.parse(body)?.archived_snapshots?.closest
    if (!closest) return { none: true }
    if (closest.available && closest.status === '200' && /^\d{14}$/.test(closest.timestamp)) return { found: closest.timestamp }
    return { none: true }
  } catch {
    return { error: 'wayback answer unreadable' }
  }
}

export function readEarliest(body: string): Lookup {
  try {
    const rows = JSON.parse(body.trim() === '' ? '[]' : body)
    const timestamp = Array.isArray(rows) ? rows[1]?.[0] : undefined
    return typeof timestamp === 'string' && /^\d{14}$/.test(timestamp) ? { found: timestamp } : { none: true }
  } catch {
    return { error: 'wayback answer unreadable' }
  }
}

function text(body: Uint8Array): string {
  return new TextDecoder().decode(body)
}
