import { chooserKinds, type Kind } from '../src/lib/kinds'

export const maxText = 100_000
export const defaultOrigin = 'https://akti.canelhas.io'
export const originKey = 'origin'
export const queueKey = 'queue'
export const pageOriginKey = 'akti.origin'
export const sendTimeout = 15_000

export type Capture = { url: string; kind: Kind; title?: string; from?: string; text?: string }
export type Page = { url: string; title: string; text: string; referrer: string }
export type Trail = { url?: string; previous?: string; opener?: string }
export type Outcome = { state: 'saved' } | { state: 'queued'; error: string } | { state: 'rejected'; error: string }
export type Sent = { state: 'saved' } | { state: 'retry'; error: string; down: boolean } | { state: 'rejected'; error: string; status: number }
export type Flushed = { sent: number; dropped: number; left: number }
export type CaptureMessage = { type: 'capture'; kind: Kind; page: Page }
export type FlushMessage = { type: 'flush' }
export type Message = CaptureMessage | FlushMessage
export type Storage = { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void> }
export type Answer = { ok: boolean; status: number; text(): Promise<string> }
export type Fetch = (url: string, init: RequestInit) => Promise<Answer>

export function tidyText(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function pageText(target: Document): string {
  for (const selector of ['article', 'main', 'body']) {
    const found = target.querySelector<HTMLElement>(selector)
    const text = found ? tidyText(found.innerText ?? found.textContent ?? '') : ''
    if (text) return text.slice(0, maxText)
  }
  return ''
}

function parsed(url: string | undefined): URL | undefined {
  if (!url) return undefined
  try {
    const found = new URL(url)
    return found.protocol === 'http:' || found.protocol === 'https:' ? found : undefined
  } catch {
    return undefined
  }
}

export function isWeb(url: string | undefined): boolean {
  return parsed(url) !== undefined
}

function withoutHash(url: string): string {
  const at = url.indexOf('#')
  return at < 0 ? url : url.slice(0, at)
}

export function samePage(first: string, second: string): boolean {
  return withoutHash(first) === withoutHash(second)
}

function bareOrigin(url: string): boolean {
  const found = parsed(url)
  return found !== undefined && found.pathname === '/' && found.search === ''
}

export function cameFrom(url: string, referrer: string | undefined, trail: Trail = {}): string | undefined {
  const usable = (candidate: string | undefined): candidate is string => isWeb(candidate) && !samePage(candidate!, url)
  const tracked = [trail.opener, trail.previous].filter(usable)
  if (!usable(referrer)) return tracked[0]
  if (!bareOrigin(referrer)) return referrer
  const origin = parsed(referrer)!.origin
  return tracked.find((candidate) => parsed(candidate)!.origin === origin) ?? referrer
}

export function track(trail: Trail, url: string): Trail {
  if (!isWeb(url)) return trail
  if (trail.url === undefined || samePage(trail.url, url)) return { ...trail, url }
  return { ...trail, url, previous: trail.url }
}

export function keyToKind(key: string, kinds: readonly { kind: Kind; key: string }[] = chooserKinds): Kind | undefined {
  const wanted = key.toLowerCase()
  return kinds.find((each) => each.key.toLowerCase() === wanted)?.kind
}

export function toCapture(page: Page, kind: Kind, trail?: Trail): Capture {
  const capture: Capture = { url: page.url, kind }
  const title = page.title.trim()
  const from = cameFrom(page.url, page.referrer, trail)
  if (title) capture.title = title
  if (from) capture.from = from
  if (page.text) capture.text = page.text.slice(0, maxText)
  return capture
}

export function cleanOrigin(value: unknown): string {
  const text = typeof value === 'string' ? value.trim().replace(/\/+$/, '') : ''
  return text || defaultOrigin
}

export function toOrigin(text: string): string | undefined {
  const trimmed = text.trim()
  if (!trimmed) return defaultOrigin
  return parsed(trimmed)?.origin
}

export function outcomeMessage(outcome: Outcome, kind: Kind): { message: string; ok: boolean } {
  if (outcome.state === 'saved') return { message: `saved as ${kind}`, ok: true }
  if (outcome.state === 'queued') return { message: `queued as ${kind}: ${outcome.error}`, ok: false }
  return { message: outcome.error, ok: false }
}

export function serial(): <Result>(task: () => Promise<Result>) => Promise<Result> {
  let last: Promise<unknown> = Promise.resolve()
  return (task) => {
    const next = last.then(task, task)
    last = next.catch(() => undefined)
    return next
  }
}

async function reason(answer: Answer): Promise<string> {
  const fallback = answer.status === 401 || answer.status === 403 ? `not signed in to Akti (${answer.status})` : `refused (${answer.status})`
  try {
    const body: unknown = JSON.parse(await answer.text())
    const error = (body as { error?: unknown } | null)?.error
    return typeof error === 'string' && error ? error : fallback
  } catch {
    return fallback
  }
}

export async function send(capture: Capture, origin: string, request: Fetch): Promise<Sent> {
  let answer: Answer
  try {
    answer = await request(`${origin}/api/capture`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(capture),
      signal: AbortSignal.timeout(sendTimeout)
    })
  } catch {
    return { state: 'retry', error: 'Akti is unreachable', down: true }
  }
  if (answer.ok) return { state: 'saved' }
  if (answer.status >= 400 && answer.status < 500) return { state: 'rejected', error: await reason(answer), status: answer.status }
  return { state: 'retry', error: `Akti answered ${answer.status}`, down: false }
}

export async function readQueue(storage: Storage): Promise<Capture[]> {
  const value = await storage.get(queueKey)
  return Array.isArray(value) ? (value as Capture[]) : []
}

export async function enqueue(storage: Storage, capture: Capture): Promise<number> {
  const queue = await readQueue(storage)
  try {
    await storage.set(queueKey, [...queue, capture])
  } catch {
    const { text, ...light } = capture
    await storage.set(queueKey, [...queue, light])
  }
  return queue.length + 1
}

export async function submit(capture: Capture, storage: Storage, origin: string, request: Fetch): Promise<Outcome> {
  const sent = await send(capture, origin, request)
  if (sent.state === 'saved') return sent
  if (sent.state === 'rejected') return { state: 'rejected', error: sent.error }
  try {
    await enqueue(storage, capture)
  } catch {
    return { state: 'rejected', error: `${sent.error} and the queue is full` }
  }
  return { state: 'queued', error: sent.error }
}

export async function flush(storage: Storage, origin: string, request: Fetch): Promise<Flushed> {
  const queue = await readQueue(storage)
  const kept: Capture[] = []
  let sent = 0
  let dropped = 0
  for (const [index, capture] of queue.entries()) {
    const result = await send(capture, origin, request)
    const signedOut = result.state === 'rejected' && (result.status === 401 || result.status === 403)
    if (signedOut || (result.state === 'retry' && result.down)) {
      kept.push(...queue.slice(index))
      break
    }
    if (result.state === 'retry') {
      kept.push(capture)
      continue
    }
    if (result.state === 'saved') sent += 1
    else dropped += 1
    await storage.set(queueKey, [...kept, ...queue.slice(index + 1)])
  }
  return { sent, dropped, left: kept.length }
}
