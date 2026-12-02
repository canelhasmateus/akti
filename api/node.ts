import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { handle, type Env } from './handler'

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.parquet': 'application/octet-stream', '.wasm': 'application/wasm'
}

export function parseRange(header: string | undefined, size: number): [number, number] | 'bad' | undefined {
  if (!header) return undefined
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match || (!match[1] && !match[2])) return 'bad'
  let start: number, end: number
  if (!match[1]) {
    start = Math.max(0, size - Number(match[2]))
    end = size - 1
  } else {
    start = Number(match[1])
    end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  }
  return start > end || start >= size ? 'bad' : [start, end]
}

async function sendFile(dir: string, name: string, request: IncomingMessage, response: ServerResponse, fallback?: string): Promise<void> {
  let path = resolve(dir, '.' + decodeURIComponent(name))
  if (path !== resolve(dir) && !path.startsWith(resolve(dir) + sep)) return void response.writeHead(403).end()
  let info = await stat(path).catch(() => undefined)
  if (info?.isDirectory()) {
    path = resolve(path, 'index.html')
    info = await stat(path).catch(() => undefined)
  }
  if (!info && fallback) {
    path = resolve(dir, fallback)
    info = await stat(path).catch(() => undefined)
  }
  if (!info) return void response.writeHead(404).end()
  const etag = `"${info.size.toString(36)}-${info.mtimeMs.toString(36)}"`
  const headers = { 'content-type': types[extname(path)] ?? 'application/octet-stream', 'accept-ranges': 'bytes', etag, 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range, content-length, etag' }
  const range = parseRange(request.headers.range, info.size)
  if (range === 'bad') return void response.writeHead(416, { 'content-range': `bytes */${info.size}` }).end()
  if (range) {
    response.writeHead(206, { ...headers, 'content-range': `bytes ${range[0]}-${range[1]}/${info.size}`, 'content-length': range[1] - range[0] + 1 })
    if (request.method === 'HEAD') return void response.end()
    return void createReadStream(path, { start: range[0], end: range[1] }).pipe(response)
  }
  response.writeHead(200, { ...headers, 'content-length': info.size })
  if (request.method === 'HEAD') return void response.end()
  createReadStream(path).pipe(response)
}

export function server(env: Env, dataDir: string, appDir: string) {
  return createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (url.pathname.startsWith('/api/')) {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(chunk as Buffer)
      const answer = await handle(
        new Request(url, { method: request.method, headers: request.headers as Record<string, string>, body: ['GET', 'HEAD'].includes(request.method!) ? undefined : Buffer.concat(chunks) }),
        env
      )
      response.writeHead(answer.status, Object.fromEntries(answer.headers))
      return void response.end(Buffer.from(await answer.arrayBuffer()))
    }
    if (url.pathname.startsWith('/data/')) return sendFile(dataDir, url.pathname.slice(5), request, response)
    return sendFile(appDir, url.pathname, request, response, 'index.html')
  })
}
