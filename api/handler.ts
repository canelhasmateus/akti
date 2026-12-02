import { gzipSync } from 'node:zlib'
import { parseLines, parseEvent, stamp, toLines, type AktiEvent, type Draft } from '../src/lib/events'
import { address } from '../src/lib/url'
import { kinds, type Kind } from '../src/lib/kinds'
import type { Store } from './store'
import { cookieName, googleCheck, readCookie, sessionCookie, sign, verify, type GoogleCheck } from './session'

export type Env = {
  store: Store
  login: false | { secret: string; clientId: string; allowed: string[]; check?: GoogleCheck; extraCookies?: (email: string) => string[] }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

function cors(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') ?? ''
  if (/^(chrome-extension:\/\/[a-z]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(origin))
    return { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST', vary: 'origin' }
  return {}
}

export async function append(store: Store, events: AktiEvent[]): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await store.get('events.jsonl')
    const before = current ? new TextDecoder().decode(current.body) : ''
    const text = before + (before && !before.endsWith('\n') ? '\n' : '') + toLines(events)
    const done = await store.put('events.jsonl', new TextEncoder().encode(text), current ? { ifMatch: current.etag } : { ifNoneMatch: '*' })
    if (done !== 'conflict') return
  }
  throw new Error('events.jsonl kept changing')
}

async function body(request: Request): Promise<Record<string, unknown> | undefined> {
  try {
    const value = await request.json()
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

async function route(request: Request, env: Env, path: string): Promise<Response> {
  const method = request.method
  const email = env.login ? verify(readCookie(request.headers.get('cookie')), env.login.secret) : 'local'

  if (path === '/api/login' && method === 'POST') {
    if (!env.login) return json(200, { email: 'local' })
    const credential = (await body(request))?.credential
    if (typeof credential !== 'string') return json(400, { error: 'credential missing' })
    const who = await (env.login.check ?? googleCheck)(credential, env.login.clientId)
    if (!who || !env.login.allowed.includes(who)) return json(403, { error: 'not allowed' })
    const headers = new Headers({ 'content-type': 'application/json' })
    headers.append('set-cookie', sessionCookie(sign(who, env.login.secret)))
    for (const cookie of env.login.extraCookies?.(who) ?? []) headers.append('set-cookie', cookie)
    return new Response(JSON.stringify({ email: who }), { status: 200, headers })
  }
  if (path === '/api/logout' && method === 'POST')
    return new Response(null, { status: 204, headers: { 'set-cookie': `${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` } })

  if (!email) return json(401, { error: 'signed out' })

  if (path === '/api/session' && method === 'GET') return json(200, { email })

  if (path === '/api/events' && method === 'GET') {
    const current = await env.store.get('events.jsonl')
    return new Response(current ? new TextDecoder().decode(current.body) : '', { status: 200, headers: { 'content-type': 'application/x-ndjson', ...(current ? { etag: current.etag } : {}) } })
  }

  if (path === '/api/events' && method === 'POST') {
    const drafts = (await body(request))?.events
    if (!Array.isArray(drafts) || drafts.length === 0 || drafts.length > 500) return json(400, { error: 'events must be a list of 1 to 500' })
    const events: AktiEvent[] = []
    for (const draft of drafts) {
      const event = parseEvent(stamp(draft as Draft))
      if (!event) return json(400, { error: `bad event ${JSON.stringify(draft).slice(0, 200)}` })
      events.push(event)
    }
    await append(env.store, events)
    return json(200, { events })
  }

  if (path === '/api/capture' && method === 'POST') {
    const given = await body(request)
    const where = typeof given?.url === 'string' ? address(given.url) : undefined
    if (!where) return json(400, { error: 'url missing or bad' })
    if (typeof given!.kind !== 'string' || !(kinds as readonly string[]).includes(given!.kind)) return json(400, { error: 'kind missing or bad' })
    const title = typeof given!.title === 'string' ? given!.title.slice(0, 500) : undefined
    const text = typeof given!.text === 'string' ? given!.text.slice(0, 2_000_000) : undefined
    const from = typeof given!.from === 'string' ? address(given!.from)?.url : undefined
    const at = new Date().toISOString()
    if (text) await env.store.put(`captures/${where.id}.json.gz`, gzipSync(JSON.stringify({ url: where.url, title, text, from, at })))
    const words = text ? text.split(/\s+/).filter(Boolean).length : undefined
    const event = parseEvent(stamp({ type: 'capture', item: where.id, url: where.url, kind: given!.kind as Kind, title, from, words } as Draft))
    if (!event) return json(400, { error: 'bad capture' })
    await append(env.store, [event])
    return json(200, { item: where.id, event })
  }

  return json(404, { error: 'not found' })
}

export async function handle(request: Request, env: Env): Promise<Response> {
  const path = new URL(request.url).pathname
  const headers = cors(request)
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  let answer: Response
  try {
    answer = await route(request, env, path)
  } catch (error) {
    console.error(error)
    answer = json(500, { error: 'server error' })
  }
  for (const [key, value] of Object.entries(headers)) answer.headers.set(key, value)
  return answer
}

export { parseLines }
