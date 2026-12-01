import { describe, expect, it } from 'vitest'
import { sampleIds, type Candidate } from './sample'

const candidates: Candidate[] = Array.from({ length: 400 }, (_, index) => ({ id: 'item' + index, real: index % 4 === 0 }))
const realIds = new Set(candidates.filter((candidate) => candidate.real).map((candidate) => candidate.id))

describe('sampleIds', () => {
  it('picks the size asked for, half of it with a real timestamp', () => {
    const picked = sampleIds(candidates, 60)

    expect(new Set(picked).size).toBe(60)
    expect(picked.filter((id) => realIds.has(id))).toHaveLength(30)
  })

  it('picks the same items for the same seed, whatever the input order, and others for another seed', () => {
    const picked = sampleIds(candidates, 60)

    expect(sampleIds([...candidates].reverse(), 60)).toEqual(picked)
    expect(sampleIds(candidates, 60, 'other')).not.toEqual(picked)
  })

  it('keeps its earlier picks when items are added', () => {
    const before = sampleIds(candidates.slice(0, 300), 300)
    const after = sampleIds(candidates, 400)

    expect(before.every((id) => after.includes(id))).toBe(true)
  })

  it('fills from the other half when one half is short', () => {
    expect(sampleIds(candidates, 300).filter((id) => realIds.has(id))).toHaveLength(100)
    expect(sampleIds(candidates.filter((candidate) => candidate.real), 20)).toHaveLength(20)
    expect(sampleIds(candidates, 1000)).toHaveLength(400)
  })
})
