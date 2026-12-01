import { describe, expect, it } from 'vitest'
import { chunks, meanVector, nearest, normalize, quantize } from './embedding'

describe('chunks', () => {
  it('cuts a text into runs of words', () => {
    expect(chunks('a b c d e', 2)).toEqual(['a b', 'c d', 'e'])
    expect(chunks('  ')).toEqual([])
  })

  it('keeps the first, the last and evenly spaced chunks of a long text', () => {
    const text = Array.from({ length: 100 }, (_, index) => 'w' + index).join(' ')

    expect(chunks(text, 10, 4)).toEqual(['w0', 'w30', 'w60', 'w90'].map((first) => chunks(text, 10, 99).find((chunk) => chunk.startsWith(first + ' '))))
  })
})

describe('vectors', () => {
  it('averages to a unit vector and quantizes to int8', () => {
    const mean = meanVector([new Float32Array([1, 0]), new Float32Array([0, 1])])

    expect(Array.from(mean).map((value) => Math.round(value * 1000))).toEqual([707, 707])
    expect(Array.from(quantize(normalize(new Float32Array([3, -4]))))).toEqual([76, -102])
  })

  it('finds the nearest rows, best first, without the row itself', () => {
    const rows = [[1, 0], [0.9, 0.1], [0, 1], [-1, 0]].map((row) => quantize(normalize(new Float32Array(row))))
    const vectors = new Int8Array(rows.flatMap((row) => Array.from(row)))

    expect(nearest(vectors, 2, rows[0], 2, 0).map((hit) => hit.row)).toEqual([1, 2])
    expect(nearest(vectors, 2, normalize(new Float32Array([0, 1])), 1)[0]).toMatchObject({ row: 2 })
    expect(nearest(vectors, 2, rows[0], 1, 0)[0].score).toBeCloseTo(0.994, 2)
  })
})
