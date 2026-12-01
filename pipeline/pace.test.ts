import { describe, expect, it } from 'vitest'
import { gate, pool } from './pace'

describe('gate', () => {
  it('runs one job at a time, in order, with a gap after each, and survives a failure', async () => {
    const seen: string[] = []
    const through = gate(50, async (ms) => void seen.push('gap ' + ms))

    const first = through(async () => void seen.push('first'))
    const second = through(async () => {
      seen.push('second')
      throw new Error('broken')
    })
    const third = through(async () => {
      seen.push('third')
      return 'third'
    })

    await first
    await expect(second).rejects.toThrow('broken')
    expect(await third).toBe('third')
    expect(seen).toEqual(['first', 'gap 50', 'second', 'gap 50', 'third', 'gap 50'])
  })

  it('asks for the gap after each job', async () => {
    const seen: number[] = []
    let gap = 10
    const through = gate(() => gap, async (ms) => void seen.push(ms))

    await through(async () => void (gap = 40))
    await through(async () => undefined)
    await through(async () => undefined)

    expect(seen.slice(0, 2)).toEqual([40, 40])
  })
})

describe('pool', () => {
  it('does every task and never runs more than its size at once', async () => {
    let running = 0
    let most = 0
    const done: number[] = []

    await pool([1, 2, 3, 4, 5, 6, 7], 3, async (task) => {
      running++
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 2))
      done.push(task)
      running--
    })

    expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(most).toBe(3)
  })
})
