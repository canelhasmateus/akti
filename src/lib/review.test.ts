import { describe, expect, it } from 'vitest'
import type { Grade } from './events'
import type { Kind } from './kinds'
import { daily, dayOf, newPerDay, randomPicks, reviewQueue, schedule, triagePicks, type GradeEntry, type ReviewItem } from './review'

const dayMs = 86_400_000
const now = new Date(2026, 5, 15, 12)

function item(id: string, status: Kind = 'Done', region: number | undefined = 0): ReviewItem {
  return { id, status, region }
}

function many(prefix: string, count: number, status: Kind = 'Done', regions = 1): ReviewItem[] {
  return Array.from({ length: count }, (unused, index) => item(`${prefix}${String(index).padStart(3, '0')}`, status, index % regions))
}

function daysFrom(base: Date, days: number): Date {
  return new Date(base.getTime() + days * dayMs)
}

function entry(at: Date, grade: Grade): GradeEntry {
  return { at: at.toISOString(), grade }
}

function graded(ids: string[], at: Date, grade: Grade = 'clear'): Map<string, GradeEntry[]> {
  return new Map(ids.map((id) => [id, [entry(at, grade)]]))
}

function ids(items: ReviewItem[]): string[] {
  return items.map((each) => each.id)
}

function gradeAtDue(grades: Grade[]): { entries: GradeEntry[]; intervals: number[] } {
  const entries: GradeEntry[] = []
  const intervals: number[] = []
  let at = new Date(2026, 0, 5, 9)
  for (const grade of grades) {
    entries.push(entry(at, grade))
    const due = schedule(entries)!.due
    intervals.push((due.getTime() - at.getTime()) / dayMs)
    at = due
  }
  return { entries, intervals }
}

describe('dayOf', () => {
  it('gives the local calendar day', () => {
    expect(dayOf(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect(dayOf(new Date(2026, 10, 30, 0, 0))).toBe('2026-11-30')
  })
})

describe('schedule', () => {
  it('returns undefined without grades', () => {
    expect(schedule([])).toBeUndefined()
  })

  it('pushes a clear grade at least a day out', () => {
    const at = new Date(2026, 0, 5, 9)
    const scheduled = schedule([entry(at, 'clear')])!
    expect(scheduled.due.getTime() - at.getTime()).toBeGreaterThanOrEqual(dayMs)
    expect(scheduled).toMatchObject({ retired: false, reviews: 1, lapses: 0, last: entry(at, 'clear') })
  })

  it.each(['forgot', 'vague', 'clear'] as const)('never schedules %s under a day', (grade) => {
    const { intervals } = gradeAtDue([grade, grade, grade])
    for (const interval of intervals) expect(interval).toBeGreaterThanOrEqual(1)
  })

  it('grows the interval with repeated clear grades', () => {
    const { intervals } = gradeAtDue(['clear', 'clear', 'clear', 'clear'])
    expect(intervals[1]).toBeGreaterThan(intervals[0])
    expect(intervals[2]).toBeGreaterThan(intervals[1])
    expect(intervals[3]).toBeGreaterThan(intervals[2])
  })

  it('shortens the interval after a forgot', () => {
    const { entries, intervals } = gradeAtDue(['clear', 'clear', 'clear', 'forgot'])
    expect(intervals[3]).toBeLessThan(intervals[2])
    expect(schedule(entries)).toMatchObject({ reviews: 4, lapses: 1 })
  })

  it('gives vague a shorter interval than clear', () => {
    const vague = gradeAtDue(['clear', 'clear', 'vague']).intervals[2]
    const clear = gradeAtDue(['clear', 'clear', 'clear']).intervals[2]
    expect(vague).toBeLessThan(clear)
  })

  it('retires an item and keeps the card state', () => {
    const { entries } = gradeAtDue(['clear', 'clear'])
    const before = schedule(entries)!
    const retire = entry(daysFrom(before.due, 1), 'retire')
    const retired = schedule([...entries, retire])!
    expect(retired.retired).toBe(true)
    expect(retired).toMatchObject({ due: before.due, reviews: 2, stability: before.stability, last: retire })
  })

  it('continues from the state before the retire when graded again', () => {
    const { entries } = gradeAtDue(['clear', 'clear'])
    const due = schedule(entries)!.due
    const again = entry(daysFrom(due, 5), 'clear')
    const resumed = schedule([...entries, entry(daysFrom(due, 1), 'retire'), again])!
    expect(resumed.retired).toBe(false)
    expect(resumed).toEqual(schedule([...entries, again]))
  })

  it('gives the same schedule for grades out of order', () => {
    const { entries } = gradeAtDue(['clear', 'forgot', 'vague', 'clear'])
    const shuffled = [entries[2], entries[0], entries[3], entries[1]]
    expect(schedule(shuffled)).toEqual(schedule(entries))
    expect(schedule([...entries].reverse())).toEqual(schedule(entries))
  })

  it('gives the same output for the same input and leaves it untouched', () => {
    const { entries } = gradeAtDue(['clear', 'vague', 'forgot'])
    const reversed = [...entries].reverse()
    const copy = [...reversed]
    expect(schedule(reversed)).toEqual(schedule(reversed))
    expect(reversed).toEqual(copy)
  })
})

describe('reviewQueue', () => {
  it('uses the limits of the target', () => {
    expect(newPerDay).toBe(3)
    expect(daily).toBe(5)
  })

  it('never exceeds 5 with 3 new', () => {
    const queue = reviewQueue({ items: many('new', 20), grades: new Map(), now })
    expect(queue).toMatchObject({ due: [], doneToday: 0, left: 5 })
    expect(queue.fresh).toHaveLength(3)
  })

  it('cuts due items to the daily limit and leaves no room for new ones', () => {
    const old = many('old', 9)
    const queue = reviewQueue({ items: [...old, ...many('new', 9)], grades: graded(ids(old), daysFrom(now, -30)), now })
    expect(queue.due).toHaveLength(5)
    expect(queue.fresh).toEqual([])
  })

  it('fills what remains after due with new items', () => {
    const old = many('old', 4)
    const queue = reviewQueue({ items: [...old, ...many('new', 9)], grades: graded(ids(old), daysFrom(now, -30)), now })
    expect(queue.due).toHaveLength(4)
    expect(queue.fresh).toHaveLength(1)
  })

  it('orders due by due date then id', () => {
    const grades = new Map([
      ['late', [entry(daysFrom(now, -10), 'clear')]],
      ['beta', [entry(daysFrom(now, -20), 'clear')]],
      ['alfa', [entry(daysFrom(now, -20), 'clear')]]
    ])
    const queue = reviewQueue({ items: [item('late'), item('beta'), item('alfa')], grades, now })
    expect(queue.due).toEqual(['alfa', 'beta', 'late'])
  })

  it('includes items due later today and leaves out items due tomorrow', () => {
    const tonight = entry(new Date(2026, 5, 14, 23), 'forgot')
    const tomorrow = entry(new Date(2026, 5, 15, 1), 'forgot')
    const grades = new Map([
      ['tonight', [tonight]],
      ['tomorrow', [tomorrow]]
    ])
    expect(schedule([tonight])!.due.getTime()).toBeGreaterThan(now.getTime())
    const queue = reviewQueue({ items: [item('tonight'), item('tomorrow')], grades, now })
    expect(queue.due).toEqual(['tonight'])
    expect(queue.doneToday).toBe(1)
  })

  it('reduces left by the items graded today', () => {
    const old = many('old', 9)
    const grades = graded(ids(old), daysFrom(now, -30))
    for (const id of ['old000', 'old001']) grades.get(id)!.push(entry(new Date(2026, 5, 15, 8), 'clear'), entry(new Date(2026, 5, 15, 9), 'clear'))
    const queue = reviewQueue({ items: old, grades, now })
    expect(queue).toMatchObject({ doneToday: 2, left: 3 })
    expect(queue.due).toHaveLength(3)
    expect(queue.due).not.toContain('old000')
  })

  it('counts items first graded today against the new limit', () => {
    const grades = graded(['new000', 'new001'], new Date(2026, 5, 15, 8))
    const queue = reviewQueue({ items: many('new', 20), grades, now })
    expect(queue).toMatchObject({ doneToday: 2, left: 3 })
    expect(queue.fresh).toHaveLength(1)
  })

  it('offers nothing once the day is done', () => {
    const done = many('done', 5)
    const grades = graded(ids(done), new Date(2026, 5, 15, 8))
    for (const each of many('old', 4)) grades.set(each.id, [entry(daysFrom(now, -30), 'clear')])
    const queue = reviewQueue({ items: [...done, ...many('old', 4), ...many('new', 4)], grades, now })
    expect(queue).toEqual({ due: [], fresh: [], doneToday: 5, left: 0 })
  })

  it('honours custom limits', () => {
    const queue = reviewQueue({ items: many('new', 20), grades: new Map(), now, newPerDay: 2, daily: 10 })
    expect(queue.fresh).toHaveLength(2)
    expect(queue.left).toBe(10)
  })

  it('puts Premium and Good first in fresh', () => {
    const items = [...many('done', 6, 'Done'), ...many('history', 6, 'History'), ...many('good', 3, 'Good'), ...many('premium', 2, 'Premium')]
    const queue = reviewQueue({ items, grades: new Map(), now, newPerDay: 20, daily: 20 })
    expect(queue.fresh).toHaveLength(17)
    expect([...queue.fresh.slice(0, 2)].sort()).toEqual(['premium000', 'premium001'])
    expect([...queue.fresh.slice(2, 5)].sort()).toEqual(['good000', 'good001', 'good002'])
    expect(reviewQueue({ items, grades: new Map(), now }).fresh.map((id) => id.slice(0, 4))).toEqual(['prem', 'prem', 'good'])
  })

  it('keeps the fresh order within a day and changes it between days', () => {
    const items = many('new', 30)
    const fresh = (at: Date) => reviewQueue({ items, grades: new Map(), now: at, newPerDay: 30, daily: 30 }).fresh
    expect(fresh(new Date(2026, 5, 15, 23))).toEqual(fresh(new Date(2026, 5, 15, 1)))
    expect(fresh(new Date(2026, 5, 16, 12))).not.toEqual(fresh(now))
    expect([...fresh(new Date(2026, 5, 16, 12))].sort()).toEqual(ids(items))
  })

  it('never lets Bad, Queue or other unread items enter review', () => {
    const unread: Kind[] = ['Bad', 'Queue', 'Tool', 'Explore', 'Revisit', 'Bookmark', 'Utility', 'Resource']
    const items = [...unread.map((status) => item(`new${status}`, status)), ...unread.map((status) => item(`old${status}`, status))]
    const grades = graded(ids(items).filter((id) => id.startsWith('old')), daysFrom(now, -30))
    const queue = reviewQueue({ items, grades, now, newPerDay: 50, daily: 50 })
    expect(queue.due).toEqual([])
    expect(queue.fresh).toEqual([])
  })

  it('lets every read status except Bad enter review', () => {
    const read: Kind[] = ['Done', 'Good', 'Premium', 'History', 'Wrote']
    const queue = reviewQueue({ items: read.map((status) => item(status, status)), grades: new Map(), now, newPerDay: 50, daily: 50 })
    expect([...queue.fresh].sort()).toEqual([...read].sort())
  })

  it('never brings a retired item due', () => {
    const grades = new Map([['gone', [entry(daysFrom(now, -400), 'clear'), entry(daysFrom(now, -390), 'retire')]]])
    expect(schedule(grades.get('gone')!)!.retired).toBe(true)
    for (const days of [0, 30, 3650]) {
      const queue = reviewQueue({ items: [item('gone')], grades, now: daysFrom(now, days) })
      expect(queue.due).toEqual([])
      expect(queue.fresh).toEqual([])
    }
  })
})

describe('triagePicks', () => {
  const waiting = many('wait', 60, 'Queue', 6)
  const regionOf = new Map(waiting.map((each) => [each.id, each.region]))

  it('picks from different regions when enough regions exist', () => {
    const picks = triagePicks({ items: waiting, snoozed: new Map(), now, count: 6 })
    expect(picks).toHaveLength(6)
    expect(new Set(picks.map((id) => regionOf.get(id))).size).toBe(6)
  })

  it('goes round the regions again when it needs more', () => {
    const picks = triagePicks({ items: waiting, snoozed: new Map(), now, count: 12 })
    expect(new Set(picks).size).toBe(12)
    expect(new Set(picks.slice(0, 6).map((id) => regionOf.get(id))).size).toBe(6)
    expect(new Set(picks.slice(6).map((id) => regionOf.get(id))).size).toBe(6)
  })

  it('treats items without a region as one group', () => {
    const items = [...many('lost', 5, 'Queue').map((each) => ({ ...each, region: undefined })), item('home', 'Queue', 1)]
    const picks = triagePicks({ items, snoozed: new Map(), now, count: 2 })
    expect(picks).toContain('home')
    expect(picks.filter((id) => id.startsWith('lost'))).toHaveLength(1)
  })

  it('only picks Queue items', () => {
    const items = [item('read', 'Done', 1), item('bad', 'Bad', 2), item('wait', 'Queue', 3)]
    expect(triagePicks({ items, snoozed: new Map(), now, count: 5 })).toEqual(['wait'])
  })

  it('skips snoozed items and brings them back when the snooze ends', () => {
    const items = [item('asleep', 'Queue', 1), item('awake', 'Queue', 2), item('other', 'Queue', 3)]
    const snoozed = new Map([
      ['asleep', daysFrom(now, 30).toISOString()],
      ['awake', daysFrom(now, -1).toISOString()]
    ])
    expect([...triagePicks({ items, snoozed, now, count: 5 })].sort()).toEqual(['awake', 'other'])
    expect(triagePicks({ items, snoozed, now: daysFrom(now, 31), count: 5 })).toContain('asleep')
  })

  it('skips excluded items', () => {
    const first = triagePicks({ items: waiting, snoozed: new Map(), now, count: 6 })
    const second = triagePicks({ items: waiting, snoozed: new Map(), now, count: 6, exclude: new Set(first) })
    expect(second).toHaveLength(6)
    expect(second.filter((id) => first.includes(id))).toEqual([])
  })

  it('is stable within a day and differs on another day', () => {
    const picks = (at: Date) => triagePicks({ items: waiting, snoozed: new Map(), now: at, count: 6 })
    expect(picks(new Date(2026, 5, 15, 0, 5))).toEqual(picks(new Date(2026, 5, 15, 23, 55)))
    expect(picks(now)).toEqual(triagePicks({ items: [...waiting].reverse(), snoozed: new Map(), now, count: 6 }))
    expect(picks(new Date(2026, 5, 16, 12))).not.toEqual(picks(now))
  })

  it('returns what there is when fewer items exist', () => {
    expect(triagePicks({ items: many('wait', 2, 'Queue'), snoozed: new Map(), now, count: 6 })).toHaveLength(2)
    expect(triagePicks({ items: waiting, snoozed: new Map(), now, count: 0 })).toEqual([])
  })
})

describe('randomPicks', () => {
  const items = [...many('read', 20, 'Done'), ...many('wait', 20, 'Queue'), ...many('bad', 20, 'Bad')]

  it('honours exclude', () => {
    const first = randomPicks({ items, now, count: 10 })
    const second = randomPicks({ items, now, count: 10, exclude: new Set(first) })
    expect(new Set(first).size).toBe(10)
    expect(second).toHaveLength(10)
    expect(second.filter((id) => first.includes(id))).toEqual([])
    expect(randomPicks({ items, now, count: 10, exclude: new Set(ids(items)) })).toEqual([])
  })

  it('picks items of any status', () => {
    const picks = randomPicks({ items, now, count: 60 })
    expect([...picks].sort()).toEqual(ids(items).sort())
  })

  it('is stable within a day and differs on another day', () => {
    const picks = (at: Date) => randomPicks({ items, now: at, count: 10 })
    expect(picks(new Date(2026, 5, 15, 0, 5))).toEqual(picks(new Date(2026, 5, 15, 23, 55)))
    expect(picks(now)).toEqual(randomPicks({ items: [...items].reverse(), now, count: 10 }))
    expect(picks(new Date(2026, 5, 16, 12))).not.toEqual(picks(now))
  })
})

describe('preview and interval', () => {
  it('brings forgotten items back sooner than clear ones', async () => {
    const { preview } = await import('./review')
    const now = new Date('2026-01-10T10:00:00Z')
    const next = preview([], now)
    expect(next.retire).toBeUndefined()
    expect(next.forgot!.getTime()).toBeLessThanOrEqual(next.vague!.getTime())
    expect(next.vague!.getTime()).toBeLessThanOrEqual(next.clear!.getTime())
  })
  it('words intervals', async () => {
    const { interval } = await import('./review')
    const now = new Date('2026-01-10T10:00:00Z')
    const later = (days: number) => new Date(now.getTime() + days * 86_400_000)
    expect(interval(undefined, now)).toBe('never')
    expect(interval(later(1), now)).toBe('tomorrow')
    expect(interval(later(4), now)).toBe('4 days')
    expect(interval(later(21), now)).toBe('3 weeks')
    expect(interval(later(150), now)).toBe('5 months')
    expect(interval(later(730), now)).toBe('2 years')
  })
})
