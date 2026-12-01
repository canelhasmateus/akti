import { describe, expect, it } from 'vitest'
import { parseLine, parseLog, parseStamp } from './log'

describe('parseStamp', () => {
  it('reads both date separators and a trailing space', () => {
    expect(parseStamp('2022-04-16 23:21:27')).toBe('2022-04-16 23:21:27')
    expect(parseStamp('2022/04/16 23:21:27 ')).toBe('2022-04-16 23:21:27')
  })

  it('rejects a date that does not exist', () => {
    expect(parseStamp('2022-02-30 10:00:00')).toBeUndefined()
    expect(parseStamp('yesterday')).toBeUndefined()
  })
})

describe('parseLine', () => {
  it('reads a row and normalises the case of its kind', () => {
    expect(parseLine('2022-04-16 23:21:27\thistory\thttps://austingil.com/overloads', 7)).toMatchObject({
      line: 7,
      at: '2022-04-16 23:21:27',
      kind: 'History',
      url: 'https://austingil.com/overloads',
      host: 'austingil.com'
    })
  })

  it('rejects an unknown kind and keeps its timestamp', () => {
    expect(parseLine('2023-01-03 00:25:47\tfalse\thttps://a.com/x', 3)).toMatchObject({
      line: 3,
      at: '2023-01-03 00:25:47',
      reason: 'unknown kind'
    })
  })

  it('rejects a row that is no url, has no timestamp or has other columns', () => {
    expect(parseLine('2020-01-01 00:00:00\tQueue\tMicrosoft&track=Software%20Engineer', 2)).toMatchObject({ reason: 'no url' })
    expect(parseLine('soon\tQueue\thttps://a.com', 2)).toMatchObject({ reason: 'no timestamp' })
    expect(parseLine('2020-01-01 00:00:00\thttps://a.com', 2)).toMatchObject({ reason: 'not 3 columns' })
  })
})

describe('parseLog', () => {
  it('skips the header and blank lines and numbers lines from 1', () => {
    const parsed = parseLog('datetime\tkind\turl\n2022-01-01 10:00:00\tQueue\ta.com\n\n2022-01-01 10:05:00\tSkip\tb.com\n')

    expect(parsed.rows.map((row) => [row.line, row.url])).toEqual([[2, 'https://a.com/']])
    expect(parsed.rejects.map((reject) => [reject.line, reject.reason])).toEqual([[4, 'unknown kind']])
  })
})
