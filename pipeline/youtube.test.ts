import { describe, expect, it } from 'vitest'
import { classify, pickTrack, readInfo, readJson3 } from './youtube'

const track = (name: string) => [{ ext: 'vtt', url: name + '.vtt' }, { ext: 'json3', url: name + '.json3' }]

describe('pickTrack', () => {
  it('prefers manual subtitles in the language of the video', () => {
    const info = { language: 'pt', subtitles: { en: track('manual-en'), 'pt-BR': track('manual-pt') }, automatic_captions: { 'pt-orig': track('auto-pt') } }

    expect(pickTrack(info)).toEqual({ lang: 'pt-BR', url: 'manual-pt.json3', auto: false })
  })

  it('then the original automatic captions, never a translation first', () => {
    const info = { language: 'en', subtitles: {}, automatic_captions: { pt: track('translated'), en: track('auto-en'), 'en-orig': track('auto-orig') } }

    expect(pickTrack(info)).toEqual({ lang: 'en', url: 'auto-orig.json3', auto: true })
  })

  it('finds the original captions when the video names no language, and skips the live chat', () => {
    const info = { subtitles: { live_chat: track('chat') }, automatic_captions: { en: track('auto-en'), 'ja-orig': track('auto-ja') } }

    expect(pickTrack(info)).toEqual({ lang: 'ja', url: 'auto-ja.json3', auto: true })
  })

  it('gives nothing without captions', () => {
    expect(pickTrack({ language: 'en' })).toBeUndefined()
  })

  it('matches a regional language tag against named tracks, among several original captions', () => {
    const info = { language: 'en-US', subtitles: { 'en-ehkg1hFWq8A': track('manual-en') }, automatic_captions: { 'ar-orig': track('auto-ar'), 'en-orig': track('auto-en') } }

    expect(pickTrack(info)).toEqual({ lang: 'en-ehkg1hFWq8A', url: 'manual-en.json3', auto: false })
    expect(pickTrack({ ...info, subtitles: {} })).toEqual({ lang: 'en', url: 'auto-en.json3', auto: true })
    expect(pickTrack({ ...info, language: undefined, subtitles: {} })).toEqual({ lang: 'en', url: 'auto-en.json3', auto: true })
  })
})

describe('readInfo', () => {
  it('keeps what the item needs', () => {
    const video = readInfo({ id: 'abc', title: 'Monads', description: ' About monads ', channel: 'Math', upload_date: '20170109', duration: 103, thumbnail: 'https://i/abc.jpg', language: 'en-US' })

    expect(video).toEqual({ id: 'abc', title: 'Monads', description: 'About monads', channel: 'Math', uploaded: '2017-01-09', seconds: 103, image: 'https://i/abc.jpg', lang: 'en', track: undefined })
  })
})

describe('readJson3', () => {
  it('joins the segments into one text', () => {
    const body = JSON.stringify({ events: [{ segs: [{ utf8: 'in this' }, { utf8: ' video' }] }, { tStartMs: 5 }, { segs: [{ utf8: '\n' }] }, { segs: [{ utf8: 'we define\nmonads' }] }] })

    expect(readJson3(body)).toBe('in this video we define monads')
    expect(readJson3('{}')).toBe('')
  })
})

describe('classify', () => {
  it('tells a rate limit from a video that is gone', () => {
    expect(classify('ERROR: [youtube] abc: Sign in to confirm you’re not a bot.')).toHaveProperty('limited')
    expect(classify('ERROR: unable to download video data: HTTP Error 429: Too Many Requests')).toHaveProperty('limited')
    expect(classify('ERROR: [youtube] abc: Video unavailable. This video is private')).toEqual({ unavailable: 'Video unavailable. This video is private' })
  })
})
