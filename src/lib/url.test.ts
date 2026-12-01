import { describe, expect, it } from 'vitest'
import { address, repair, youtubeVideo } from './url'

describe('repair', () => {
  it('gives a row without a scheme https', () => {
    expect(repair('distill.pub')?.href).toBe('https://distill.pub/')
  })

  it('trims and encodes inner spaces', () => {
    expect(repair(' https://a.com/Art of Systems.pdf ')?.href).toBe('https://a.com/Art%20of%20Systems.pdf')
  })

  it.each(['Microsoft&track=Software%20Engineer', 'http://', 'http://javascript:', 'http://you', 'http:///listings/items', ''])(
    'rejects %j',
    (raw) => {
      expect(repair(raw)).toBeUndefined()
    }
  )
})

describe('address', () => {
  it('gives one key to the scheme, www and trailing slash variants', () => {
    const keys = ['http://www.a.com/post/', 'https://a.com/post', 'a.com/post#comments'].map((raw) => address(raw)?.key)

    expect(new Set(keys)).toEqual(new Set(['a.com/post']))
  })

  it('drops tracking parameters from the url and the key', () => {
    const found = address('https://eng.lyft.com/post-141c?source=rss----25cd---4&gi=bf74&utm_medium=email&page=2')

    expect(found?.url).toBe('https://eng.lyft.com/post-141c?page=2')
    expect(found?.key).toBe('eng.lyft.com/post-141c?page=2')
  })

  it('keeps parameters that name the page', () => {
    expect(address('https://dataorienteddesign.com/site.php?postid=118')?.key).toBe('dataorienteddesign.com/site.php?postid=118')
    expect(address('https://a.com/x?source=search')?.key).toBe('a.com/x?source=search')
  })

  it('keeps a hash route and drops an anchor', () => {
    expect(address('https://a.com/#/docs/intro')?.key).toBe('a.com#/docs/intro')
    expect(address('https://a.com/docs#/')?.key).toBe('a.com/docs')
  })

  it('gives every form of a YouTube video one key and keeps the url', () => {
    const forms = [
      'https://www.youtube.com/watch?v=abc_-123&t=42s',
      'https://youtube.com/watch?list=PL1&v=abc_-123',
      'https://youtu.be/abc_-123',
      'https://www.youtube.com/shorts/abc_-123'
    ].map((raw) => address(raw))

    expect(new Set(forms.map((form) => form?.key))).toEqual(new Set(['youtube.com/watch?v=abc_-123']))
    expect(forms[0]?.url).toBe('https://www.youtube.com/watch?v=abc_-123&t=42s')
  })

  it('gives the host without www and a stable id of 11 characters', () => {
    const found = address('https://www.a.com/post')

    expect(found?.host).toBe('a.com')
    expect(found?.id).toMatch(/^[0-9a-z]{11}$/)
    expect(found?.id).toBe(address('http://a.com/post/')?.id)
    expect(found?.id).not.toBe(address('https://a.com/other')?.id)
  })
})

describe('youtubeVideo', () => {
  it('finds no video in a channel', () => {
    expect(youtubeVideo(new URL('https://www.youtube.com/channel/UC123'))).toBeUndefined()
    expect(youtubeVideo(new URL('https://www.youtube.com/@leddoo'))).toBeUndefined()
  })
})
