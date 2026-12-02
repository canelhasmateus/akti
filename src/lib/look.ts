import type { ConnectionType } from './events'
import type { Kind } from './kinds'
import { hash53 } from './url'

const statusColors: Record<Kind, string> = {
  Queue: '#8b93a1',
  History: '#7fa3c7',
  Tool: '#b48ad8',
  Explore: '#5cc6c0',
  Good: '#7ed67a',
  Done: '#6fa8ff',
  Bad: '#e2726b',
  Revisit: '#f0a35e',
  Premium: '#f2cf5b',
  Bookmark: '#c9a0dc',
  Utility: '#a48fd0',
  Resource: '#9cc2a5',
  Wrote: '#f58fb4'
}

const typeColors: Record<ConnectionType, string> = {
  time: '#f0a35e',
  link: '#6fa8ff',
  semantic: '#7ed6c4',
  manual: '#f2cf5b',
  came_from: '#f58fb4'
}

const typeLabels: Record<ConnectionType, string> = {
  time: 'saved together',
  link: 'links',
  semantic: 'similar',
  manual: 'connected by you',
  came_from: 'came from'
}

export function statusColor(kind: Kind): string {
  return statusColors[kind]
}

export function typeColor(type: ConnectionType): string {
  return typeColors[type]
}

export function typeLabel(type: ConnectionType): string {
  return typeLabels[type]
}

export function regionHue(region: number | undefined): number {
  return region === undefined ? 220 : (region * 137.508 + 200) % 360
}

export function regionColor(region: number | undefined, alpha = 1, light = 66): string {
  return `hsla(${regionHue(region).toFixed(0)}, 62%, ${light}%, ${alpha})`
}

export function hostColor(host: string): string {
  return `hsl(${hash53(host) % 360}, 38%, 32%)`
}

export function initial(host: string): string {
  return (host.replace(/^(?:www|m|en)\./, '')[0] ?? '?').toUpperCase()
}

const weights: Partial<Record<Kind, number>> = { Premium: 6, Good: 5, Wrote: 5, Done: 3, Revisit: 3, History: 2, Bad: 0 }

export function weight(kind: Kind): number {
  return weights[kind] ?? 1
}

export function ago(time: number | undefined, now = Date.now()): string {
  if (!time) return ''
  const days = Math.floor((now - time) / 86_400_000)
  if (days < 1) return 'today'
  if (days < 31) return `${days}d ago`
  if (days < 365) return `${Math.floor(days / 30.4)}mo ago`
  return `${(days / 365).toFixed(days < 3650 ? 1 : 0)}y ago`
}
