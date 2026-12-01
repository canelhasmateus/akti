import { youtubeVideo } from '../src/lib/url'
import { decode, refreshTarget } from './extract'
import type { Gate } from './pace'
import type { PdfText } from './pdf'
import { closest, snapshotUrl } from './wayback'
import { isDead, type Get, type Got } from './web'
import { readJson3, type Video, type VideoAnswer } from './youtube'

export type ContentKind = 'youtube_video' | 'pdf' | 'html' | 'other'

export type Raw = {
  id: string
  url: string
  fetchedAt: string
  kind: ContentKind
  via: 'live' | 'wayback' | 'youtube'
  failed?: string
  dead?: string
  snapshot?: string
  status?: number
  finalUrl?: string
  contentType?: string
  lastModified?: string
  html?: string
  plain?: string
  pdf?: PdfText
  video?: Video
  transcript?: string
}

export type Outcome = { raw: Raw } | { pending: string; waitMs: number }

export type Subject = {
  id: string
  url: string
  savedDay?: string
}

export type Deps = {
  get: Get
  videoInfo: (id: string) => Promise<VideoAnswer>
  pdfText: (body: Uint8Array) => Promise<PdfText | { error: string }>
  now: () => Date
  hostGate: (host: string) => Gate
  waybackGate: Gate
  youtubeGate: Gate
  wayback: Breaker
  youtube: Breaker
}

export class Breaker {
  private failures = 0
  reason = ''

  constructor(private readonly limit: number) {}

  get open(): boolean {
    return this.failures >= this.limit
  }

  gap(base: number, most: number): number {
    return Math.min(most, base * 2 ** this.failures)
  }

  fail(reason: string): void {
    this.failures++
    this.reason = reason
  }

  ok(): void {
    this.failures = 0
  }
}

const hour = 3_600_000
const pageBytes = 40_000_000
const htmlBytes = 4_000_000
const defaultDay = '2022-04-01'

export async function fetchItem(subject: Subject, deps: Deps): Promise<Outcome> {
  const video = youtubeVideo(new URL(subject.url))
  return video ? fetchVideo(subject, video, deps) : fetchPage(subject, deps)
}

export function kindOf(page: Pick<Got, 'contentType' | 'body'>): ContentKind {
  const type = page.contentType.toLowerCase()
  const head = new TextDecoder('latin1').decode(page.body.subarray(0, 1024)).trimStart().toLowerCase()
  if (head.startsWith('%pdf-') || type.includes('application/pdf')) return 'pdf'
  if (type.includes('html') || head.startsWith('<!doctype html') || head.startsWith('<html')) return 'html'
  return 'other'
}

async function fetchPage(subject: Subject, deps: Deps): Promise<Outcome> {
  const base = { id: subject.id, url: subject.url, fetchedAt: deps.now().toISOString() }
  const host = new URL(subject.url).hostname
  const live = await deps.hostGate(host)(() => deps.get(subject.url, { maxBytes: pageBytes }))
  const dead = isDead(live)
  if (!dead && !('error' in live)) {
    const raw = await rawOf({ ...base, via: 'live' }, live, deps)
    const target = raw.html === undefined ? undefined : refreshTarget(raw.html, raw.finalUrl ?? subject.url)
    if (!target) return { raw }
    const moved = await deps.hostGate(new URL(target).hostname)(() => deps.get(target, { maxBytes: pageBytes }))
    return { raw: isDead(moved) || 'error' in moved ? raw : await rawOf({ ...base, via: 'live' }, moved, deps) }
  }

  if (deps.wayback.open) return { pending: `${dead}; wayback paused: ${deps.wayback.reason}`, waitMs: hour }
  const lookup = await deps.waybackGate(() => closest(deps.get, subject.url, subject.savedDay ?? defaultDay))
  if ('error' in lookup) {
    deps.wayback.fail(lookup.error)
    return { pending: `${dead}; ${lookup.error}`, waitMs: hour }
  }
  deps.wayback.ok()
  if ('none' in lookup) return { raw: { ...base, kind: 'other', via: 'live', dead, failed: `${dead}, no snapshot` } }

  const snapshot = await deps.waybackGate(() => deps.get(snapshotUrl(lookup.found, subject.url), { maxBytes: pageBytes, timeoutMs: 60_000 }))
  const lost = isDead(snapshot)
  if (lost || 'error' in snapshot) {
    const passing = !('error' in snapshot) && snapshot.status < 500 && snapshot.status !== 429
    if (passing) return { raw: { ...base, kind: 'other', via: 'wayback', dead, snapshot: lookup.found, failed: `${dead}, snapshot ${lost}` } }
    deps.wayback.fail('snapshot ' + lost)
    return { pending: `${dead}; snapshot ${lost}`, waitMs: hour }
  }
  return { raw: await rawOf({ ...base, via: 'wayback', dead, snapshot: lookup.found }, snapshot, deps) }
}

async function rawOf(base: Omit<Raw, 'kind'>, page: Got, deps: Deps): Promise<Raw> {
  const kind = kindOf(page)
  const raw: Raw = {
    ...base,
    kind,
    status: page.status,
    finalUrl: base.via === 'wayback' ? base.url : page.finalUrl,
    contentType: page.contentType,
    lastModified: base.via === 'wayback' ? undefined : page.lastModified
  }
  if (kind === 'pdf') {
    if (page.cut) return { ...raw, failed: 'pdf larger than 40 MB' }
    const text = await deps.pdfText(page.body)
    return 'error' in text ? { ...raw, failed: text.error } : { ...raw, pdf: text }
  }
  if (kind === 'html') return { ...raw, html: decode(page.body.subarray(0, htmlBytes), page.contentType) }
  const readable = /^text\/|json|xml/.test(page.contentType.toLowerCase())
  return readable ? { ...raw, plain: decode(page.body.subarray(0, htmlBytes), page.contentType) } : raw
}

async function fetchVideo(subject: Subject, id: string, deps: Deps): Promise<Outcome> {
  const base = { id: subject.id, url: subject.url, fetchedAt: deps.now().toISOString(), kind: 'youtube_video', via: 'youtube' } as const
  if (deps.youtube.open) return { pending: 'youtube paused: ' + deps.youtube.reason, waitMs: 2 * hour }

  const answer = await deps.youtubeGate(() => deps.videoInfo(id))
  if ('limited' in answer) {
    deps.youtube.fail(answer.limited)
    return { pending: 'youtube: ' + answer.limited, waitMs: 2 * hour }
  }
  if ('unavailable' in answer) return { raw: { ...base, failed: answer.unavailable } }

  const { track, ...video } = answer.video
  if (!track) {
    deps.youtube.ok()
    return { raw: { ...base, video } }
  }
  const captions = await deps.youtubeGate(() => deps.get(track.url, { timeoutMs: 40_000 }))
  const lost = isDead(captions)
  if (lost || 'error' in captions) {
    deps.youtube.fail('captions ' + lost)
    return { pending: 'youtube captions: ' + lost, waitMs: 2 * hour }
  }
  deps.youtube.ok()
  try {
    const transcript = readJson3(new TextDecoder().decode(captions.body))
    return { raw: { ...base, video: { ...video, lang: video.lang ?? track.lang.slice(0, 2) }, transcript: transcript || undefined } }
  } catch {
    return { raw: { ...base, video } }
  }
}
