import { describe, expect, it } from 'vitest'
import { closest, kmeans, mulberry, placeBeside, regionLabels, type Point } from './layout'

describe('mulberry', () => {
  it('repeats for a seed and stays inside [0, 1)', () => {
    const one = mulberry(7)
    const other = mulberry(7)
    const values = Array.from({ length: 50 }, one)

    expect(values).toEqual(Array.from({ length: 50 }, other))
    expect(values.every((value) => value >= 0 && value < 1)).toBe(true)
    expect(new Set(values).size).toBe(50)
  })
})

describe('kmeans', () => {
  it('separates three groups, the same way on every run', () => {
    const random = mulberry(1)
    const group = (x: number, y: number): Point[] => Array.from({ length: 20 }, () => [x + random(), y + random()])
    const points = [...group(0, 0), ...group(50, 0), ...group(0, 50)]

    const found = kmeans(points, 3, mulberry(2))

    expect(new Set(found.assign.slice(0, 20)).size).toBe(1)
    expect(new Set(found.assign.slice(20, 40)).size).toBe(1)
    expect(new Set(found.assign).size).toBe(3)
    expect(kmeans(points, 3, mulberry(2))).toEqual(found)
    expect(closest([49, 1], found.centres)).toBe(found.assign[20])
  })
})

describe('placeBeside', () => {
  it('lands between its neighbours, nearer the closer one, moved by its jitter', () => {
    const neighbours = [{ point: [0, 0] as Point, score: 0.9 }, { point: [100, 0] as Point, score: 0.3 }]

    expect(placeBeside(neighbours, [0, 0])).toEqual([25, 0])
    const moved = placeBeside(neighbours, [1, -1])
    expect(moved[0]).toBeGreaterThan(25)
    expect(moved[1]).toBeLessThan(0)
    expect(Math.abs(moved[0] - 25)).toBeLessThan(40)
  })
})

describe('regionLabels', () => {
  it('names a region by the words its titles share and others lack', () => {
    const labels = regionLabels([
      ['Rust compiler speed', 'The Rust borrow checker', 'Writing a compiler in Rust', 'Notes on data'],
      ['Bayesian data analysis', 'Bayesian inference for data', 'Priors in Bayesian models', 'Notes on data'],
      ['One lonely title']
    ])

    expect(labels).toEqual(['rust · compiler', 'bayesian · data', 'lonely · title'])
  })
})

describe('regionLabels cleanup', () => {
  it('gives every region a different label and ignores failed-page titles', () => {
    const labels = regionLabels([
      ['Neural networks for learning', 'Learning neural nets', 'Neural learning tricks', 'Deep learning neural'],
      ['Learning with neural models', 'Neural learning again', 'More neural learning', 'Neural learning basics'],
      ['Redirecting…', 'Redirect', 'Bayes rule', 'Bayesian thinking', 'Bayes and Bayesian priors']
    ])
    expect(new Set(labels).size).toBe(3)
    expect(labels[2]).not.toContain('redirect')
    expect(labels[2]).not.toMatch(/bayes · bayesian|bayesian · bayes/)
  })
})
