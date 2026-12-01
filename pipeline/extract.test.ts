import { describe, expect, it } from 'vitest'
import { decode, extractHtml, linksInText, refreshTarget } from './extract'

const paragraph = 'Momentum gives gradient descent a short term memory, and that memory changes how fast it converges. '

const article = `<!doctype html>
<html lang="en-US">
<head>
  <title>Why Momentum Works | Distill</title>
  <meta property="og:title" content="Why Momentum Really Works">
  <meta name="description" content="A look at momentum.">
  <meta property="og:image" content="/img/thumb.png">
  <meta property="og:site_name" content="Distill">
  <meta property="article:published_time" content="2017-04-04T20:00:00Z">
  <script>var tracked = "not text"</script>
</head>
<body>
  <nav><a href="/about">About</a><a href="https://twitter.com/distill">Twitter</a></nav>
  <article>
    <h1>Why Momentum Really Works</h1>
    <p>${paragraph.repeat(4)}<a href="https://arxiv.org/abs/1607.01981">a paper</a></p>
    <p>${paragraph.repeat(4)}<a href="notes/polyak.html#history">Polyak</a> <a href="mailto:a@b.c">mail</a></p>
    <p>${paragraph.repeat(4)}</p>
  </article>
  <footer><a href="/privacy">Privacy</a></footer>
</body>
</html>`

describe('extractHtml', () => {
  it('reads the metadata, the main text and the links inside it', () => {
    const found = extractHtml(article, 'https://distill.pub/2017/momentum/')

    expect(found).toMatchObject({
      title: 'Why Momentum Really Works',
      description: 'A look at momentum.',
      image: 'https://distill.pub/img/thumb.png',
      site: 'Distill',
      lang: 'en',
      published: '2017-04-04'
    })
    expect(found.text).toContain('short term memory')
    expect(found.text.split('\n')).toHaveLength(3)
    expect(found.text.split('\n')[1]).toMatch(/converges\. Polyak mail$/)
    expect(found.text).not.toContain('not text')
    expect(found.text).not.toContain('Privacy')
    expect(found.links).toEqual(['https://arxiv.org/abs/1607.01981', 'https://distill.pub/2017/momentum/notes/polyak.html#history'])
  })

  it('falls back to the body text and every link on a page without an article', () => {
    const found = extractHtml('<html><head><title> A   list </title></head><body><a href="/one">One</a> <a href="/one">Again</a> <a href="javascript:void(0)">no</a></body></html>', 'https://a.com/list')

    expect(found.title).toBe('A list')
    expect(found.text).toBe('One Again no')
    expect(found.links).toEqual(['https://a.com/one'])
  })

  it('keeps blocks on their own lines and cells apart', () => {
    const found = extractHtml('<html><body><div>Sara<span>N</span></div><div>Follow</div><ul><li>one</li><li>two</li></ul><table><tr><td>a</td><td>b</td></tr></table>x<br>y</body></html>', 'https://a.com')

    expect(found.text).toBe('SaraN\nFollow\none\ntwo\na b\nx\ny')
  })

  it('survives an empty page', () => {
    expect(extractHtml('', 'https://a.com')).toMatchObject({ text: '', links: [] })
  })
})

describe('decode', () => {
  it('uses the charset of the header, then of the page, then utf-8', () => {
    const latin = new Uint8Array([0x63, 0x61, 0x66, 0xe9])

    expect(decode(latin, 'text/html; charset=ISO-8859-1')).toBe('café')
    expect(decode(new Uint8Array([...new TextEncoder().encode('<meta charset="latin1">'), 0xe9]), 'text/html')).toContain('é')
    expect(decode(new TextEncoder().encode('café'), 'text/html; charset=nonsense')).toBe('café')
  })
})

describe('linksInText', () => {
  it('finds each url once, without trailing punctuation', () => {
    expect(linksInText('See https://a.com/x. Also (https://b.com/y), and https://a.com/x again')).toEqual(['https://a.com/x', 'https://b.com/y'])
  })
})

describe('refreshTarget', () => {
  it('finds where a small redirect page points', () => {
    const page = '<html><head><noscript><meta http-equiv="refresh" content="1; url=latest/" /></noscript></head><body>Redirecting</body></html>'

    expect(refreshTarget(page, 'https://a.com/docs/')).toBe('https://a.com/docs/latest/')
    expect(refreshTarget('<meta http-equiv="refresh" content="300">', 'https://a.com/')).toBeUndefined()
    expect(refreshTarget('<meta http-equiv="refresh" content="0; url=https://a.com/">', 'https://a.com/')).toBeUndefined()
    expect(refreshTarget('<p>plain</p>', 'https://a.com/')).toBeUndefined()
  })
})
