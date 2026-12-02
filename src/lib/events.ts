import { kinds, type Kind } from './kinds'

export const connectionTypes = ['time', 'link', 'semantic', 'manual', 'came_from'] as const
export type ConnectionType = (typeof connectionTypes)[number]

export const grades = ['forgot', 'vague', 'clear', 'retire'] as const
export type Grade = (typeof grades)[number]

type Stamp = { id: string; at: string }

export type CaptureEvent = Stamp & { type: 'capture'; item: string; url: string; title?: string; kind: Kind; from?: string; words?: number }
export type CommentEvent = Stamp & { type: 'comment'; item: string; text: string }
export type EditCommentEvent = Stamp & { type: 'edit_comment'; comment: string; text: string }
export type ConnectEvent = Stamp & { type: 'connect'; a: string; b: string; note?: string }
export type DismissEvent = Stamp & { type: 'dismiss'; a: string; b: string; connection: ConnectionType }
export type SetStatusEvent = Stamp & { type: 'set_status'; item: string; kind: Kind }
export type GradeEvent = Stamp & { type: 'grade'; item: string; grade: Grade }
export type SnoozeEvent = Stamp & { type: 'snooze'; item: string; until: string }

export type AktiEvent =
  | CaptureEvent
  | CommentEvent
  | EditCommentEvent
  | ConnectEvent
  | DismissEvent
  | SetStatusEvent
  | GradeEvent
  | SnoozeEvent

export type EventType = AktiEvent['type']
export type Draft = AktiEvent extends infer E ? (E extends AktiEvent ? Omit<E, 'id' | 'at'> & Partial<Stamp> : never) : never

export const maxComment = 20_000

export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9))
  return Array.from(bytes, (byte) => byte.toString(36).padStart(2, '0')).join('').slice(0, 14)
}

export function stamp(draft: Draft, now = new Date()): AktiEvent {
  return { ...draft, id: draft.id ?? newId(), at: draft.at ?? now.toISOString() } as AktiEvent
}

const itemId = /^[0-9a-z]{11}$/
const eventId = /^[0-9a-z]{6,32}$/

function isItem(value: unknown): value is string {
  return typeof value === 'string' && itemId.test(value)
}

function isText(value: unknown, most = maxComment): value is string {
  return typeof value === 'string' && value.length <= most
}

function isTime(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value))
}

function isKind(value: unknown): value is Kind {
  return typeof value === 'string' && (kinds as readonly string[]).includes(value)
}

export function parseEvent(value: unknown): AktiEvent | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  if (typeof raw.id !== 'string' || !eventId.test(raw.id) || !isTime(raw.at)) return undefined
  const base = { id: raw.id, at: new Date(raw.at).toISOString() }
  switch (raw.type) {
    case 'capture': {
      if (!isItem(raw.item) || !isText(raw.url, 4000) || !isKind(raw.kind)) return undefined
      const event: CaptureEvent = { ...base, type: 'capture', item: raw.item, url: raw.url, kind: raw.kind }
      if (isText(raw.title, 1000) && raw.title !== '') event.title = raw.title
      if (isText(raw.from, 4000) && raw.from !== '') event.from = raw.from
      if (typeof raw.words === 'number' && Number.isFinite(raw.words)) event.words = Math.round(raw.words)
      return event
    }
    case 'comment':
      if (!isItem(raw.item) || !isText(raw.text) || raw.text.trim() === '') return undefined
      return { ...base, type: 'comment', item: raw.item, text: raw.text }
    case 'edit_comment':
      if (typeof raw.comment !== 'string' || !eventId.test(raw.comment) || !isText(raw.text)) return undefined
      return { ...base, type: 'edit_comment', comment: raw.comment, text: raw.text }
    case 'connect': {
      if (!isItem(raw.a) || !isItem(raw.b) || raw.a === raw.b) return undefined
      const event: ConnectEvent = { ...base, type: 'connect', a: raw.a, b: raw.b }
      if (isText(raw.note, 2000) && raw.note !== '') event.note = raw.note
      return event
    }
    case 'dismiss':
      if (!isItem(raw.a) || !isItem(raw.b) || !(connectionTypes as readonly unknown[]).includes(raw.connection)) return undefined
      return { ...base, type: 'dismiss', a: raw.a, b: raw.b, connection: raw.connection as ConnectionType }
    case 'set_status':
      if (!isItem(raw.item) || !isKind(raw.kind)) return undefined
      return { ...base, type: 'set_status', item: raw.item, kind: raw.kind }
    case 'grade':
      if (!isItem(raw.item) || !(grades as readonly unknown[]).includes(raw.grade)) return undefined
      return { ...base, type: 'grade', item: raw.item, grade: raw.grade as Grade }
    case 'snooze':
      if (!isItem(raw.item) || !isTime(raw.until)) return undefined
      return { ...base, type: 'snooze', item: raw.item, until: new Date(raw.until).toISOString() }
    default:
      return undefined
  }
}

export function parseLines(text: string): AktiEvent[] {
  const events: AktiEvent[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const event = parseEvent(JSON.parse(line))
      if (event) events.push(event)
    } catch {
      continue
    }
  }
  return events
}

export function toLines(events: AktiEvent[]): string {
  return events.map((event) => JSON.stringify(event) + '\n').join('')
}

export type Comment = { id: string; item: string; at: string; text: string; edited?: string }
export type Manual = { id: string; a: string; b: string; at: string; note?: string }
export type Capture = { item: string; url: string; title?: string; kind: Kind; at: string; from?: string }

export type Overlay = {
  status: Map<string, { kind: Kind; at: string }>
  comments: Map<string, Comment[]>
  manual: Manual[]
  dismissed: Set<string>
  grades: Map<string, { at: string; grade: Grade }[]>
  snoozed: Map<string, string>
  captures: Map<string, Capture>
}

export function pairKey(a: string, b: string, connection: ConnectionType): string {
  return a < b ? `${a}|${b}|${connection}` : `${b}|${a}|${connection}`
}

export function fold(events: AktiEvent[]): Overlay {
  const overlay: Overlay = {
    status: new Map(),
    comments: new Map(),
    manual: [],
    dismissed: new Set(),
    grades: new Map(),
    snoozed: new Map(),
    captures: new Map()
  }
  const byId = new Map<string, Comment>()
  for (const event of events) {
    switch (event.type) {
      case 'capture': {
        const first = overlay.captures.get(event.item)
        overlay.captures.set(event.item, {
          item: event.item,
          url: event.url,
          title: event.title ?? first?.title,
          kind: event.kind,
          at: first?.at ?? event.at,
          from: event.from ?? first?.from
        })
        overlay.status.set(event.item, { kind: event.kind, at: event.at })
        break
      }
      case 'comment': {
        const comment: Comment = { id: event.id, item: event.item, at: event.at, text: event.text }
        byId.set(event.id, comment)
        const list = overlay.comments.get(event.item) ?? []
        list.push(comment)
        overlay.comments.set(event.item, list)
        break
      }
      case 'edit_comment': {
        const comment = byId.get(event.comment)
        if (!comment) break
        if (event.text.trim() === '') {
          overlay.comments.set(comment.item, (overlay.comments.get(comment.item) ?? []).filter((other) => other !== comment))
          byId.delete(event.comment)
        } else {
          comment.text = event.text
          comment.edited = event.at
        }
        break
      }
      case 'connect':
        overlay.dismissed.delete(pairKey(event.a, event.b, 'manual'))
        if (!overlay.manual.some((manual) => pairKey(manual.a, manual.b, 'manual') === pairKey(event.a, event.b, 'manual')))
          overlay.manual.push({ id: event.id, a: event.a, b: event.b, at: event.at, note: event.note })
        break
      case 'dismiss':
        overlay.dismissed.add(pairKey(event.a, event.b, event.connection))
        if (event.connection === 'manual')
          overlay.manual = overlay.manual.filter((manual) => pairKey(manual.a, manual.b, 'manual') !== pairKey(event.a, event.b, 'manual'))
        break
      case 'set_status':
        overlay.status.set(event.item, { kind: event.kind, at: event.at })
        break
      case 'grade': {
        const list = overlay.grades.get(event.item) ?? []
        list.push({ at: event.at, grade: event.grade })
        overlay.grades.set(event.item, list)
        break
      }
      case 'snooze':
        overlay.snoozed.set(event.item, event.until)
        break
    }
  }
  return overlay
}
