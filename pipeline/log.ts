import { toKind, type Kind } from '../src/lib/kinds'
import { address } from '../src/lib/url'

export type LogRow = {
  line: number
  at: string
  kind: Kind
  url: string
  key: string
  id: string
  host: string
}

export type Reject = {
  line: number
  at?: string
  reason: string
  text: string
}

export type ParsedLog = {
  rows: LogRow[]
  rejects: Reject[]
}

const header = 'datetime\tkind\turl'
const stamp = /^(\d{4})[-/](\d{2})[-/](\d{2}) (\d{2}):(\d{2}):(\d{2})$/

export function parseLog(text: string): ParsedLog {
  const parsed: ParsedLog = { rows: [], rejects: [] }
  text.split('\n').forEach((content, index) => {
    const line = index + 1
    if (content.trim() === '' || (line === 1 && content.trim() === header)) return
    const result = parseLine(content, line)
    if ('reason' in result) parsed.rejects.push(result)
    else parsed.rows.push(result)
  })
  return parsed
}

export function parseLine(text: string, line: number): LogRow | Reject {
  const fields = text.replace(/\r$/, '').split('\t')
  if (fields.length !== 3) return { line, reason: 'not 3 columns', text }
  const at = parseStamp(fields[0])
  if (!at) return { line, reason: 'no timestamp', text }
  const kind = toKind(fields[1])
  if (!kind) return { line, at, reason: 'unknown kind', text }
  const found = address(fields[2])
  if (!found) return { line, at, reason: 'no url', text }
  return { line, at, kind, ...found }
}

export function parseStamp(text: string): string | undefined {
  const match = stamp.exec(text.trim())
  if (!match) return undefined
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number)
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second))
  const real =
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  if (!real) return undefined
  return `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:${match[6]}`
}
