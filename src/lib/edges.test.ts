import { describe, expect, it } from 'vitest'
import { packEdges, unpackEdges, type Edge } from './data'

describe('packed edges', () => {
  it('round-trips every edge of every item', () => {
    const edges = new Map<string, Edge[]>([
      ['a', [{ other: 'b', type: 'semantic', score: 0.5, out: true }, { other: 'c', type: 'link', score: 1, out: false }]],
      ['b', [{ other: 'a', type: 'semantic', score: 0.5, out: false }]],
      ['c', [{ other: 'a', type: 'link', score: 1, out: true }]]
    ])
    const lookup = unpackEdges(packEdges(edges))
    expect(lookup.size).toBe(3)
    for (const [id, list] of edges) expect(lookup.get(id)).toEqual(list)
    expect(lookup.get('missing')).toBeUndefined()
  })
})
