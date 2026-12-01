import { describe, expect, it } from 'vitest'
import { excerptOf, tidy, urlWords, wordCount } from './text'

describe('tidy', () => {
  it('collapses spaces, trims lines and keeps one blank line between paragraphs', () => {
    expect(tidy('  one \t two\u00a0three \r\n\n\n\n  four  ')).toBe('one two three\n\nfour')
  })
})

describe('wordCount', () => {
  it('counts words', () => {
    expect(wordCount('one two\nthree')).toBe(3)
    expect(wordCount('  ')).toBe(0)
  })
})

describe('excerptOf', () => {
  it('keeps a short text and cuts a long one at a word', () => {
    expect(excerptOf('short\ntext')).toBe('short text')
    expect(excerptOf('alpha beta gamma delta', 14)).toBe('alpha beta…')
  })
})

describe('urlWords', () => {
  it('gives the words of a url', () => {
    expect(urlWords('https://www.blog.example.com/2021/05/why-momentum%20works_now.html?id=12')).toBe(
      'blog example why momentum works now id'
    )
  })
})
