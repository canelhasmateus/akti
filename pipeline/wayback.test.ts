import { describe, expect, it } from 'vitest'
import { dayOfSnapshot, readClosest, readEarliest, snapshotUrl } from './wayback'

describe('readClosest', () => {
  it('finds the snapshot, or none', () => {
    const found = '{"archived_snapshots": {"closest": {"status": "200", "available": true, "timestamp": "20220404092909"}}}'

    expect(readClosest(found)).toEqual({ found: '20220404092909' })
    expect(readClosest('{"archived_snapshots": {}}')).toEqual({ none: true })
    expect(readClosest('{"archived_snapshots": {"closest": {"status": "404", "available": true, "timestamp": "20220404092909"}}}')).toEqual({ none: true })
    expect(readClosest('<html>busy</html>')).toEqual({ error: 'wayback answer unreadable' })
  })
})

describe('readEarliest', () => {
  it('finds the first row after the header, or none', () => {
    expect(readEarliest('[["timestamp"],\n["20170404212610"]]')).toEqual({ found: '20170404212610' })
    expect(readEarliest('[]')).toEqual({ none: true })
    expect(readEarliest('')).toEqual({ none: true })
  })
})

describe('snapshot', () => {
  it('gives the raw snapshot address and its day', () => {
    expect(snapshotUrl('20170404212610', 'https://a.com/x')).toBe('https://web.archive.org/web/20170404212610id_/https://a.com/x')
    expect(dayOfSnapshot('20170404212610')).toBe('2017-04-04')
  })
})
