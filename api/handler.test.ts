import { describe, expect, it } from 'vitest'
import { handle, type Env } from './handler'
import { memoryStore } from './store'
import { parseRange } from './node'
import { sign, verify } from './session'

const item = 'abcdefghijk'
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://x${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } })

describe('handler', () => {
  it('appends and returns events', async () => {
    const env: Env = { store: memoryStore(), login: false }
    const saved = await handle(post('/api/events', { events: [{ type: 'comment', item, text: 'hi' }] }), env)
    expect(saved.status).toBe(200)
    await handle(post('/api/events', { events: [{ type: 'set_status', item, kind: 'Done' }] }), env)
    const text = await (await handle(new Request('http://x/api/events'), env)).text()
    expect(text.trim().split('\n')).toHaveLength(2)
  })
  it('rejects bad events', async () => {
    const env: Env = { store: memoryStore(), login: false }
    expect((await handle(post('/api/events', { events: [{ type: 'nope' }] }), env)).status).toBe(400)
  })
  it('stores captures', async () => {
    const env: Env = { store: memoryStore(), login: false }
    const answer = await handle(post('/api/capture', { url: 'https://example.com/a', kind: 'Queue', text: 'some words' }), env)
    const { item: id } = await answer.json()
    expect(await env.store.get(`captures/${id}.json.gz`)).toBeDefined()
  })
  it('needs a session when login is on', async () => {
    const login = { secret: 's', clientId: 'c', allowed: ['me@x.com'], check: async (token: string) => token }
    const env: Env = { store: memoryStore(), login }
    expect((await handle(new Request('http://x/api/session'), env)).status).toBe(401)
    expect((await handle(post('/api/login', { credential: 'other@x.com' }), env)).status).toBe(403)
    const ok = await handle(post('/api/login', { credential: 'me@x.com' }), env)
    const cookie = ok.headers.get('set-cookie')!.split(';')[0]
    expect((await handle(new Request('http://x/api/session', { headers: { cookie } }), env)).status).toBe(200)
  })
  it('allows extension origins', async () => {
    const env: Env = { store: memoryStore(), login: false }
    const answer = await handle(new Request('http://x/api/session', { headers: { origin: 'chrome-extension://abc' } }), env)
    expect(answer.headers.get('access-control-allow-origin')).toBe('chrome-extension://abc')
  })
})

describe('session', () => {
  it('signs and expires', () => {
    const token = sign('a@b.c', 'k', 0)
    expect(verify(token, 'k', 1000)).toBe('a@b.c')
    expect(verify(token, 'other', 1000)).toBeUndefined()
    expect(verify(token, 'k', 8 * 24 * 3600 * 1000)).toBeUndefined()
  })
})

describe('range', () => {
  it('parses', () => {
    expect(parseRange('bytes=0-9', 100)).toEqual([0, 9])
    expect(parseRange('bytes=-10', 100)).toEqual([90, 99])
    expect(parseRange('bytes=95-', 100)).toEqual([95, 99])
    expect(parseRange('bytes=200-', 100)).toBe('bad')
  })
})
