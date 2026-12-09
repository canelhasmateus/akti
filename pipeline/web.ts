import { execFile } from 'node:child_process'
export type Got = {
  status: number
  finalUrl: string
  contentType: string
  lastModified?: string
  body: Uint8Array
  cut: boolean
}

export type Missed = {
  error: string
}

export type Get = (url: string, limits?: Limits) => Promise<Got | Missed>

export type Limits = {
  maxBytes?: number
  timeoutMs?: number
}

const headers = {
  'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9,pt-BR;q=0.8,pt;q=0.7'
}

export const get: Get = async (url, limits = {}) => {
  const maxBytes = limits.maxBytes ?? 3_000_000
  try {
    const response = await fetch(url, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(limits.timeoutMs ?? 25_000)
    })
    const { body, cut } = await readBody(response, maxBytes)
    return {
      status: response.status,
      finalUrl: response.url || url,
      contentType: response.headers.get('content-type') ?? '',
      lastModified: response.headers.get('last-modified') ?? undefined,
      body,
      cut
    }
  } catch (error) {
    return { error: describe(error) }
  }
}

export function isDead(result: Got | Missed): string | undefined {
  if ('error' in result) return result.error
  if (result.status >= 400) return 'status ' + result.status
  return undefined
}

export function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const cause = (error as { cause?: { code?: string; message?: string } }).cause
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'timeout'
  return cause?.code ?? cause?.message ?? error.message
}

async function readBody(response: Response, maxBytes: number): Promise<{ body: Uint8Array; cut: boolean }> {
  if (!response.body) return { body: new Uint8Array(), cut: false }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  let cut = false
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.length
    if (size >= maxBytes) {
      cut = true
      await reader.cancel()
      break
    }
  }
  const body = new Uint8Array(Math.min(size, maxBytes))
  let offset = 0
  for (const chunk of chunks) {
    const part = chunk.subarray(0, body.length - offset)
    body.set(part, offset)
    offset += part.length
  }
  return { body, cut }
}

export const curlGet: Get = (url, limits = {}) => {
  const maxBytes = limits.maxBytes ?? 3_000_000
  const seconds = Math.ceil((limits.timeoutMs ?? 25_000) / 1000)
  const args = ['-sL', '--compressed', '--max-time', String(seconds), '--max-redirs', '10', '-D', '-', '-o', '-', '-w', '\n__AKTI__%{http_code} %{url_effective}', '-A', headers['user-agent'], '-H', `accept: ${headers.accept}`, '-H', `accept-language: ${headers['accept-language']}`, url]
  return new Promise((resolve) => {
    execFile('curl', args, { encoding: 'buffer', maxBuffer: maxBytes + 1_000_000, timeout: (seconds + 5) * 1000 }, (error, stdout) => {
      const out = stdout as Buffer
      const mark = out.lastIndexOf('\n__AKTI__')
      if (mark < 0) return resolve({ error: error ? describe(error) : 'curl gave no answer' })
      const [code, ...rest] = out.subarray(mark + 9).toString().split(' ')
      if (code === '000') return resolve({ error: error ? curlError(error) : 'curl failed' })
      const { head, body } = lastHead(out.subarray(0, mark))
      const header = (name: string) => head.match(new RegExp(`^${name}:\\s*(.*)$`, 'im'))?.[1]?.trim()
      const cut = body.length > maxBytes
      resolve({ status: Number(code), finalUrl: rest.join(' ') || url, contentType: header('content-type') ?? '', lastModified: header('last-modified'), body: new Uint8Array(cut ? body.subarray(0, maxBytes) : body), cut })
    })
  })
}

function curlError(error: Error): string {
  const code = (error as { code?: number }).code
  return code === 28 ? 'timeout' : code === 6 ? 'ENOTFOUND' : code === 7 ? 'ECONNREFUSED' : `curl exit ${code}`
}

function lastHead(out: Buffer): { head: string; body: Buffer } {
  let start = 0
  let head = ''
  while (out.subarray(start, start + 5).toString() === 'HTTP/') {
    const end = out.indexOf('\r\n\r\n', start)
    if (end < 0) break
    head = out.subarray(start, end).toString()
    start = end + 4
  }
  return { head, body: out.subarray(start) }
}

export const archiveAware: Get = (url, limits) => (/^https:\/\/(web\.)?archive\.org\//.test(url) ? curlGet(url, limits) : get(url, limits))
