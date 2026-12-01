import { describe, expect, it } from 'vitest'
import { choose, dateRng } from './random'

describe('dateRng', () => {
  it('gives the same sequence for two moments of the same day', () => {
    const morning = dateRng(new Date('2026-12-01T08:00:00Z'))
    const evening = dateRng(new Date('2026-12-01T20:00:00Z'))

    expect([morning(), morning(), morning()]).toEqual([evening(), evening(), evening()])
  })

  it('gives another sequence on the next day', () => {
    const today = dateRng(new Date('2026-12-01T08:00:00Z'))
    const tomorrow = dateRng(new Date('2026-12-02T08:00:00Z'))

    expect([today(), today(), today()]).not.toEqual([tomorrow(), tomorrow(), tomorrow()])
  })

  it('stays inside [0, 1)', () => {
    const rng = dateRng(new Date('2026-12-01T08:00:00Z'))

    for (let round = 0; round < 200; round++) {
      const value = rng()
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(1)
    }
  })
})

describe('choose', () => {
  const letters = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']

  it('returns the asked number of distinct elements of the array', () => {
    const chosen = choose(letters, 4)

    expect(chosen).toHaveLength(4)
    expect(new Set(chosen).size).toBe(4)
    for (const letter of chosen) {
      expect(letters).toContain(letter)
    }
  })

  it('returns every element when no number is given', () => {
    expect([...choose(letters)].sort()).toEqual(letters)
  })

  it('repeats its choice for the same seeded generator', () => {
    const day = new Date('2026-12-01T08:00:00Z')

    expect(choose(letters, 3, dateRng(day))).toEqual(choose(letters, 3, dateRng(day)))
  })
})
