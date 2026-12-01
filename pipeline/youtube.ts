import { execFile } from 'node:child_process'
import { toDay } from './published'

export type Track = {
  lang: string
  url: string
  auto: boolean
}

export type Video = {
  id: string
  title?: string
  description?: string
  channel?: string
  uploaded?: string
  seconds?: number
  image?: string
  lang?: string
  track?: Track
}

export type VideoAnswer = { video: Video } | { unavailable: string } | { limited: string }

type Formats = Record<string, { ext?: string; url?: string }[]>

export function readInfo(info: Record<string, unknown>): Video {
  const date = typeof info.upload_date === 'string' ? info.upload_date : undefined
  return {
    id: String(info.id),
    title: text(info.title),
    description: text(info.description)?.slice(0, 5000),
    channel: text(info.channel) ?? text(info.uploader),
    uploaded: date ? toDay(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`) : undefined,
    seconds: typeof info.duration === 'number' ? info.duration : undefined,
    image: text(info.thumbnail),
    lang: text(info.language)?.slice(0, 2),
    track: pickTrack(info)
  }
}

export function pickTrack(info: Record<string, unknown>): Track | undefined {
  const manual = (info.subtitles ?? {}) as Formats
  const auto = (info.automatic_captions ?? {}) as Formats
  const lang = text(info.language)?.split('-')[0]
  const manualKeys = Object.keys(manual).filter((key) => key !== 'live_chat')
  const originals = Object.keys(auto).filter((key) => key.endsWith('-orig'))
  const sameLanguage = (key: string, wanted: string) => key === wanted || key.startsWith(wanted + '-')

  const choices: [Formats, string | undefined][] = [
    [manual, lang && manualKeys.find((key) => sameLanguage(key, lang))],
    [auto, lang && originals.find((key) => sameLanguage(key, lang))],
    [auto, originals.length === 1 ? originals[0] : undefined],
    [manual, manualKeys.find((key) => sameLanguage(key, 'en'))],
    [auto, originals.find((key) => sameLanguage(key, 'en'))],
    [manual, manualKeys[0]],
    [auto, originals[0]],
    [auto, lang],
    [auto, 'en']
  ]
  for (const [formats, key] of choices) {
    const url = key ? formats[key]?.find((format) => format.ext === 'json3')?.url : undefined
    if (key && url) return { lang: key.replace(/-orig$/, ''), url, auto: formats === auto }
  }
  return undefined
}

export function readJson3(body: string): string {
  const events = (JSON.parse(body).events ?? []) as { segs?: { utf8?: string }[] }[]
  return events
    .map((event) => (event.segs ?? []).map((segment) => segment.utf8 ?? '').join(''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function classify(stderr: string): { unavailable: string } | { limited: string } {
  const line = stderr.split('\n').find((candidate) => candidate.startsWith('ERROR')) ?? stderr.trim().split('\n').pop() ?? ''
  const reason = line.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?([\w-]+:\s*)?/, '').trim().slice(0, 200) || 'yt-dlp failed'
  if (/429|too many requests|not a bot|rate.?limit|timed out|timeout|temporar|unable to download (webpage|api)/i.test(stderr)) {
    return { limited: reason }
  }
  return { unavailable: reason }
}

export function videoInfo(id: string): Promise<VideoAnswer> {
  const args = ['--quiet', 'yt-dlp', '--js-runtimes', 'node', '--skip-download', '--no-warnings', '--no-playlist', '-J', 'https://www.youtube.com/watch?v=' + id]
  return new Promise((resolve) => {
    execFile('uvx', args, { timeout: 120_000, maxBuffer: 100_000_000 }, (error, stdout, stderr) => {
      if (error) {
        resolve(error.killed ? { limited: 'yt-dlp timeout' } : classify(stderr || error.message))
        return
      }
      try {
        resolve({ video: readInfo(JSON.parse(stdout)) })
      } catch {
        resolve({ limited: 'yt-dlp answer unreadable' })
      }
    })
  })
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}
