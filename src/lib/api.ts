import { parseEvent, parseLines, type AktiEvent, type Draft } from './events'
import type { Kind } from './kinds'
import { appUrl } from './origin'

export class SignedOut extends Error {}

async function call(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(appUrl(path), { credentials: 'include', ...init })
  if (response.status === 401) throw new SignedOut('signed out')
  return response
}

async function post(path: string, body: unknown, keepalive = false): Promise<Response> {
  return call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), keepalive })
}

async function reason(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string }
    return body.error ?? String(response.status)
  } catch {
    return String(response.status)
  }
}

export async function getEvents(): Promise<AktiEvent[]> {
  const response = await call('/api/events')
  if (!response.ok) throw new Error(`events: ${response.status}`)
  return parseLines(await response.text())
}

export async function postEvents(events: Draft[], keepalive = false): Promise<AktiEvent[]> {
  const response = await post('/api/events', { events }, keepalive)
  if (!response.ok) throw new Error(await reason(response))
  const body = (await response.json()) as { events?: unknown[] }
  return (body.events ?? []).map(parseEvent).filter((event): event is AktiEvent => event !== undefined)
}

export async function postCapture(capture: { url: string; kind: Kind; title?: string; from?: string; text?: string }): Promise<AktiEvent | undefined> {
  const response = await post('/api/capture', capture)
  if (!response.ok) throw new Error(await reason(response))
  return parseEvent(((await response.json()) as { event?: unknown }).event)
}

export async function getSession(): Promise<string | undefined> {
  try {
    const response = await call('/api/session')
    return response.ok ? ((await response.json()) as { email?: string }).email : undefined
  } catch {
    return undefined
  }
}
