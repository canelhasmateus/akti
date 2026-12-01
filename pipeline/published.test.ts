import { parseHTML } from 'linkedom'
import { describe, expect, it } from 'vitest'
import { dayInUrl, daysInMarkup, toDay } from './published'

const latest = new Date('2026-12-01T00:00:00Z')

function days(html: string) {
  const { document } = parseHTML(`<html><head>${html}</head><body></body></html>`) as unknown as { document: Document }
  const meta = new Map<string, string>()
  for (const tag of Array.from(document.querySelectorAll('meta'))) {
    const name = (tag.getAttribute('property') ?? tag.getAttribute('name'))?.toLowerCase()
    if (name) meta.set(name, tag.getAttribute('content') ?? '')
  }
  return daysInMarkup(document, meta, latest)
}

describe('toDay', () => {
  it('reads the usual forms', () => {
    expect(toDay('2021-05-03T22:10:00-03:00', latest)).toBe('2021-05-03')
    expect(toDay('2021/5/3', latest)).toBe('2021-05-03')
    expect(toDay('May 3, 2021', latest)).toBe('2021-05-03')
    expect(toDay('Mon, 03 May 2021 10:00:00 GMT', latest)).toBe('2021-05-03')
  })

  it('rejects no date, a date that does not exist, the far past and the future', () => {
    expect(toDay('soon', latest)).toBeUndefined()
    expect(toDay('12', latest)).toBeUndefined()
    expect(toDay('2021-02-31', latest)).toBeUndefined()
    expect(toDay('1969-12-31', latest)).toBeUndefined()
    expect(toDay('2027-01-01', latest)).toBeUndefined()
    expect(toDay(undefined, latest)).toBeUndefined()
  })
})

describe('dayInUrl', () => {
  it('reads a dated path and an arxiv id', () => {
    expect(dayInUrl('https://a.com/2019/07/14/post', latest)).toBe('2019-07-14')
    expect(dayInUrl('https://a.com/blog/2019/07/post', latest)).toBe('2019-07-01')
    expect(dayInUrl('https://a.com/2019-07-14-post', latest)).toBe('2019-07-14')
    expect(dayInUrl('https://arxiv.org/abs/1706.03762', latest)).toBe('2017-06-01')
  })

  it('finds nothing in other numbers', () => {
    expect(dayInUrl('https://a.com/questions/175215/how', latest)).toBeUndefined()
    expect(dayInUrl('https://a.com/2019/99/post', latest)).toBeUndefined()
    expect(dayInUrl('https://a.com/v/2019', latest)).toBeUndefined()
  })
})

describe('daysInMarkup', () => {
  it('prefers JSON-LD, nested in a graph', () => {
    const found = days(`
      <script type="application/ld+json">{"@graph": [{"@type": "WebSite"}, {"@type": "Article", "datePublished": "2020-02-02T10:00:00Z", "dateModified": "2021-03-03"}]}</script>
      <meta property="article:published_time" content="2019-01-01">`)

    expect(found).toEqual({ published: '2020-02-02', modified: '2021-03-03' })
  })

  it('reads meta tags, skips broken JSON-LD and falls back to a time element', () => {
    expect(days('<script type="application/ld+json">{broken</script><meta name="citation_publication_date" content="2018/11/05">')).toEqual({
      published: '2018-11-05',
      modified: undefined
    })
    const { document } = parseHTML('<html><body><time datetime="2017-04-04">April 4</time></body></html>') as unknown as { document: Document }
    expect(daysInMarkup(document, new Map(), latest).published).toBe('2017-04-04')
  })
})
