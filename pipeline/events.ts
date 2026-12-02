import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { fold, pairKey, parseLines, type AktiEvent, type CaptureEvent, type ConnectionType } from '../src/lib/events'
import { address, type Address } from '../src/lib/url'
import { parseCapture, type Capture } from './captured'
import type { LogRow } from './log'

export type Skipped = { event: string; type: AktiEvent['type']; reason: string }
export type EventRows = { rows: LogRow[]; captures: number; statuses: number; skipped: Skipped[] }
export type Link = { a: string; b: string; type: ConnectionType; score: number }
export type Pair = { a: string; b: string; type: ConnectionType }

const logOffsetMs = -3 * 3_600_000
const computed: readonly string[] = ['time', 'link', 'semantic']

export function readEvents(directory: string): AktiEvent[] {
  const path = join(directory, 'events.jsonl')
  return existsSync(path) ? parseLines(readFileSync(path, 'utf8')) : []
}

export function readCapture(directory: string, id: string): Capture | undefined {
  const path = join(directory, 'captures', id + '.json.gz')
  if (!existsSync(path)) return undefined
  try {
    return parseCapture(JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')))
  } catch {
    return undefined
  }
}

export function logStamp(at: string): string {
  return new Date(Date.parse(at) + logOffsetMs).toISOString().slice(0, 19).replace('T', ' ')
}

export function lastLine(rows: { line: number }[]): number {
  return rows.reduce((last, row) => Math.max(last, row.line), 0)
}

export function eventRows(events: AktiEvent[], logRows: LogRow[], after = lastLine(logRows)): EventRows {
  const places = knownPlaces(events, logRows)
  const found: EventRows = { rows: [], captures: 0, statuses: 0, skipped: [] }
  for (const event of events) {
    if (event.type !== 'capture' && event.type !== 'set_status') continue
    const place = event.type === 'capture' ? ownPlace(event) : places.get(event.item)
    if (!place) {
      found.skipped.push({ event: event.id, type: event.type, reason: event.type === 'capture' ? 'url does not give item ' + event.item : 'unknown item ' + event.item })
      continue
    }
    const line = after + found.rows.length + 1
    found.rows.push({ line, at: logStamp(event.at), kind: event.kind, url: place.url, key: place.key, id: place.id, host: place.host })
    if (event.type === 'capture') found.captures++
    else found.statuses++
  }
  return found
}

export function eventConnections(events: AktiEvent[], itemIds: Set<string>): Link[] {
  const overlay = fold(events)
  const links: Link[] = []
  for (const manual of overlay.manual) {
    if (!itemIds.has(manual.a) || !itemIds.has(manual.b)) continue
    const [low, high] = manual.a < manual.b ? [manual.a, manual.b] : [manual.b, manual.a]
    links.push({ a: low, b: high, type: 'manual', score: 1 })
  }
  const seen = new Set<string>()
  for (const event of events) {
    if (event.type !== 'capture' || !event.from) continue
    const origin = address(event.from)?.id
    const target = event.item
    if (!origin || origin === target || !itemIds.has(origin) || !itemIds.has(target)) continue
    if (seen.has(origin + ' ' + target) || overlay.dismissed.has(pairKey(origin, target, 'came_from'))) continue
    seen.add(origin + ' ' + target)
    links.push({ a: origin, b: target, type: 'came_from', score: 1 })
  }
  return links
}

export function dismissedPairs(events: AktiEvent[]): Pair[] {
  return [...fold(events).dismissed]
    .map((key) => key.split('|'))
    .filter(([, , type]) => computed.includes(type))
    .map(([low, high, type]) => ({ a: low, b: high, type: type as ConnectionType }))
}

function ownPlace(event: CaptureEvent): Address | undefined {
  const place = address(event.url)
  return place?.id === event.item ? place : undefined
}

function knownPlaces(events: AktiEvent[], logRows: LogRow[]): Map<string, Address> {
  const places = latestPlaces(logRows)
  for (const event of events) {
    const place = event.type === 'capture' ? ownPlace(event) : undefined
    if (place) places.set(place.id, place)
  }
  return places
}

function latestPlaces(logRows: LogRow[]): Map<string, Address> {
  const latest = new Map<string, LogRow>()
  for (const row of logRows) {
    const known = latest.get(row.id)
    if (!known || row.at > known.at || (row.at === known.at && row.line > known.line)) latest.set(row.id, row)
  }
  return new Map([...latest].map(([id, row]) => [id, { url: row.url, key: row.key, id: row.id, host: row.host }]))
}
