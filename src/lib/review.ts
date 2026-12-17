import { createEmptyCard, fsrs, Rating, type Card, type Grade as FsrsGrade } from 'ts-fsrs'
import type { Grade } from './events'
import { isRead, type Kind } from './kinds'

export type ReviewItem = { id: string; status: Kind; region: number | undefined }
export type GradeEntry = { at: string; grade: Grade }
export type Scheduled = { due: Date; retired: boolean; reviews: number; lapses: number; stability: number; last: GradeEntry }

export const newPerDay = 3
export const daily = 5

type Replay = { card: Card; retired: boolean }
type Ranked<Value> = { value: Value; rank: number; id: string }

const scheduler = fsrs({ enable_fuzz: false, enable_short_term: false })

const ratings: Record<Exclude<Grade, 'retire'>, FsrsGrade> = {
  forgot: Rating.Again,
  vague: Rating.Hard,
  clear: Rating.Good
}

function hash(text: string): number {
  let value = 0x811c9dc5
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index)
    value = Math.imul(value, 0x01000193)
  }
  value ^= value >>> 16
  value = Math.imul(value, 0x85ebca6b)
  value ^= value >>> 13
  value = Math.imul(value, 0xc2b2ae35)
  value ^= value >>> 16
  return value >>> 0
}

function compareText(left: string, right: string): number {
  if (left < right) return -1
  return left > right ? 1 : 0
}

function compareRanked<Value>(left: Ranked<Value>, right: Ranked<Value>): number {
  return left.rank - right.rank || compareText(left.id, right.id)
}

function inRankOrder<Value>(ranked: Ranked<Value>[]): Value[] {
  return [...ranked].sort(compareRanked).map((entry) => entry.value)
}

function byDayHash(items: ReviewItem[], day: string): ReviewItem[] {
  return inRankOrder(items.map((item) => ({ value: item, rank: hash(item.id + day), id: item.id })))
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export function dayOf(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function nextDayStart(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime()
}

function inTimeOrder(grades: GradeEntry[]): GradeEntry[] {
  return [...grades].sort((left, right) => Date.parse(left.at) - Date.parse(right.at) || compareText(left.grade, right.grade))
}

function replay(state: Replay, entry: GradeEntry): Replay {
  if (entry.grade === 'retire') return { card: state.card, retired: true }
  return { card: scheduler.next(state.card, new Date(entry.at), ratings[entry.grade]).card, retired: false }
}

export function schedule(grades: GradeEntry[]): Scheduled | undefined {
  const ordered = inTimeOrder(grades)
  const first = ordered[0]
  const last = ordered[ordered.length - 1]
  if (!first || !last) return undefined
  const start: Replay = { card: createEmptyCard(new Date(first.at)), retired: false }
  const { card, retired } = ordered.reduce(replay, start)
  return { due: card.due, retired, reviews: card.reps, lapses: card.lapses, stability: card.stability, last }
}

function entersReview(item: ReviewItem): boolean {
  return isRead(item.status) && item.status !== 'Bad'
}

function gradedOn(entries: GradeEntry[], day: string): boolean {
  return entries.some((entry) => dayOf(new Date(entry.at)) === day)
}

function startedOn(entries: GradeEntry[], day: string): boolean {
  const first = inTimeOrder(entries)[0]
  return first !== undefined && dayOf(new Date(first.at)) === day
}

function isGraded(item: ReviewItem, grades: Map<string, GradeEntry[]>): boolean {
  return (grades.get(item.id)?.length ?? 0) > 0
}

function dueIds(items: ReviewItem[], grades: Map<string, GradeEntry[]>, before: number): string[] {
  const ranked = items.flatMap((item) => {
    const scheduled = schedule(grades.get(item.id) ?? [])
    if (!scheduled || scheduled.retired || scheduled.due.getTime() >= before) return []
    return [{ value: item.id, rank: scheduled.due.getTime(), id: item.id }]
  })
  return inRankOrder(ranked)
}

function freshGroup(status: Kind): number {
  if (status === 'Premium') return 0
  return status === 'Good' ? 1 : 2
}

function freshIds(items: ReviewItem[], grades: Map<string, GradeEntry[]>, day: string): string[] {
  const ungraded = byDayHash(items.filter((item) => !isGraded(item, grades)), day)
  return [0, 1, 2].flatMap((group) => ungraded.filter((item) => freshGroup(item.status) === group)).map((item) => item.id)
}

export function reviewQueue(input: {
  items: ReviewItem[]
  grades: Map<string, GradeEntry[]>
  now: Date
  newPerDay?: number
  daily?: number
}): { due: string[]; fresh: string[]; doneToday: number; left: number } {
  const today = dayOf(input.now)
  const histories = [...input.grades.values()]
  const doneToday = histories.filter((entries) => gradedOn(entries, today)).length
  const startedToday = histories.filter((entries) => startedOn(entries, today)).length
  const left = Math.max(0, (input.daily ?? daily) - doneToday)
  const eligible = input.items.filter(entersReview)
  const due = dueIds(eligible, input.grades, nextDayStart(input.now)).slice(0, left)
  const room = Math.min(left - due.length, (input.newPerDay ?? newPerDay) - startedToday)
  const fresh = freshIds(eligible, input.grades, today).slice(0, Math.max(0, room))
  return { due, fresh, doneToday, left }
}

function isSnoozed(item: ReviewItem, snoozed: Map<string, string>, now: Date): boolean {
  const until = snoozed.get(item.id)
  return until !== undefined && Date.parse(until) > now.getTime()
}

function byRegion(items: ReviewItem[]): Map<number | undefined, ReviewItem[]> {
  const groups = new Map<number | undefined, ReviewItem[]>()
  for (const item of items) {
    const group = groups.get(item.region)
    if (group) group.push(item)
    else groups.set(item.region, [item])
  }
  return groups
}

function regionsInDayOrder(groups: Map<number | undefined, ReviewItem[]>, day: string): ReviewItem[][] {
  const ranked = [...groups].map(([region, items]) => {
    const id = region === undefined ? 'none' : String(region)
    return { value: byDayHash(items, day), rank: hash(`region ${id} ${day}`), id }
  })
  return inRankOrder(ranked)
}

function roundRobin(groups: ReviewItem[][], count: number): string[] {
  const wanted = Math.max(0, count)
  const rounds = Math.min(wanted, Math.max(0, ...groups.map((group) => group.length)))
  const picks = [...Array(rounds).keys()].flatMap((round) => groups.flatMap((group) => group.slice(round, round + 1)))
  return picks.slice(0, wanted).map((item) => item.id)
}

export function triagePicks(input: {
  items: ReviewItem[]
  snoozed: Map<string, string>
  now: Date
  count: number
  exclude?: Set<string>
}): string[] {
  const day = dayOf(input.now)
  const waiting = input.items.filter(
    (item) => item.status === 'Queue' && !isSnoozed(item, input.snoozed, input.now) && !input.exclude?.has(item.id)
  )
  return roundRobin(regionsInDayOrder(byRegion(waiting), day), input.count)
}

export function randomPicks(input: { items: ReviewItem[]; now: Date; count: number; exclude?: Set<string> }): string[] {
  const allowed = input.items.filter((item) => !input.exclude?.has(item.id))
  return byDayHash(allowed, dayOf(input.now))
    .slice(0, Math.max(0, input.count))
    .map((item) => item.id)
}

/** When each grade would bring the item back, for showing on the grade buttons. */
export function preview(history: GradeEntry[], now: Date): Record<Grade, Date | undefined> {
  const at = now.toISOString()
  const next = (grade: Exclude<Grade, 'retire'>) => schedule([...history, { at, grade }])?.due
  return { forgot: next('forgot'), vague: next('vague'), clear: next('clear'), retire: undefined }
}

/** "tomorrow", "4 days", "3 weeks", "5 months", "2 years". */
export function interval(due: Date | undefined, now: Date): string {
  if (!due) return 'never'
  const days = Math.max(0, Math.round((due.getTime() - now.getTime()) / 86_400_000))
  if (days <= 1) return days === 0 ? 'today' : 'tomorrow'
  if (days < 14) return `${days} days`
  if (days < 60) return `${Math.round(days / 7)} weeks`
  if (days < 365) return `${Math.round(days / 30.4)} months`
  const years = days / 365
  return `${years < 10 ? years.toFixed(1).replace(/\.0$/, '') : Math.round(years)} years`
}
