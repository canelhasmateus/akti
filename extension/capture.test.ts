import { parseHTML } from 'linkedom'
import { describe, expect, it } from 'vitest'
import { chooserKinds } from '../src/lib/kinds'
import {
  cameFrom,
  cleanOrigin,
  defaultOrigin,
  enqueue,
  flush,
  keyToKind,
  maxText,
  outcomeMessage,
  pageText,
  queueKey,
  readQueue,
  send,
  serial,
  submit,
  tidyText,
  toCapture,
  toOrigin,
  track,
  type Answer,
  type Capture,
  type Fetch,
  type Storage
} from './capture'

const origin = 'https://akti.test'

function page(html: string): Document {
  return (parseHTML(`<html><head><title>Page</title></head><body>${html}</body></html>`) as unknown as { document: Document }).document
}

function rendered(texts: Record<string, string>): Document {
  return { querySelector: (selector: string) => (selector in texts ? { innerText: texts[selector] } : null) } as unknown as Document
}

function memory(initial: Record<string, unknown> = {}, limit = Infinity): Storage & { values: Record<string, unknown> } {
  const values = { ...initial }
  return {
    values,
    get: async (key) => values[key],
    set: async (key, value) => {
      if (JSON.stringify(value).length > limit) throw new Error('quota')
      values[key] = value
    }
  }
}

function answer(status: number, body = ''): Answer {
  return { ok: status >= 200 && status < 300, status, text: async () => body }
}

function server(reply: (capture: Capture) => Answer | 'down'): Fetch & { calls: { url: string; init: RequestInit; capture: Capture }[] } {
  const calls: { url: string; init: RequestInit; capture: Capture }[] = []
  const request = async (url: string, init: RequestInit): Promise<Answer> => {
    const capture = JSON.parse(String(init.body)) as Capture
    calls.push({ url, init, capture })
    const result = reply(capture)
    if (result === 'down') throw new TypeError('Failed to fetch')
    return result
  }
  return Object.assign(request, { calls })
}

function capture(url: string): Capture {
  return { url, kind: 'Queue', title: url, text: 'words' }
}

describe('tidyText', () => {
  it('collapses whitespace inside each line and keeps the lines', () => {
    expect(tidyText('  First   line\t here \r\n\n\n\n second\u00a0 line  \n')).toBe('First line here\n\nsecond line')
  })
})

describe('pageText', () => {
  it('prefers article, then main, then body', () => {
    expect(pageText(page('<nav>menu</nav><main>around<article>the article</article></main>'))).toBe('the article')
    expect(pageText(page('<nav>menu</nav><main>the main</main>'))).toBe('the main')
    expect(pageText(page('<nav>menu</nav><p>the body</p>'))).toBe('menu\nthe body')
  })

  it('skips an empty article', () => {
    expect(pageText(page('<article>  </article><main>the main</main>'))).toBe('the main')
  })

  it('collapses whitespace per line', () => {
    expect(pageText(rendered({ article: '  A   title \n\n\n\n  a    paragraph  ' }))).toBe('A title\n\na paragraph')
  })

  it('caps the text', () => {
    expect(pageText(rendered({ body: 'x'.repeat(maxText + 500) }))).toHaveLength(maxText)
  })

  it('is empty for a page without text', () => {
    expect(pageText(rendered({}))).toBe('')
  })
})

describe('cameFrom', () => {
  const url = 'https://site.test/post'

  it('uses the referrer when it is another page', () => {
    expect(cameFrom(url, 'https://other.test/list?page=2', { opener: 'https://opener.test/a' })).toBe('https://other.test/list?page=2')
  })

  it('ignores a referrer that is the page itself', () => {
    expect(cameFrom(url, url)).toBeUndefined()
    expect(cameFrom(`${url}#part`, url, { opener: 'https://opener.test/a' })).toBe('https://opener.test/a')
  })

  it('falls back to the page that opened the tab', () => {
    expect(cameFrom(url, '', { opener: 'https://opener.test/a' })).toBe('https://opener.test/a')
  })

  it('falls back to the previous page of the tab', () => {
    expect(cameFrom(url, '', { url, previous: 'https://site.test/list' })).toBe('https://site.test/list')
  })

  it('takes the page that opened the tab before the previous page of the tab', () => {
    expect(cameFrom(url, '', { previous: 'https://site.test/list', opener: 'https://opener.test/a' })).toBe('https://opener.test/a')
    expect(cameFrom(url, '', { previous: 'https://site.test/list', opener: url })).toBe('https://site.test/list')
  })

  it('replaces a referrer cut down to its origin by the tracked page of that origin', () => {
    expect(cameFrom(url, 'https://opener.test/', { opener: 'https://opener.test/thread?id=7' })).toBe('https://opener.test/thread?id=7')
    expect(cameFrom(url, 'https://opener.test/', { opener: 'https://elsewhere.test/a' })).toBe('https://opener.test/')
    expect(cameFrom(url, 'https://opener.test/')).toBe('https://opener.test/')
  })

  it('ignores what is not a web page', () => {
    expect(cameFrom(url, 'android-app://com.example', { opener: 'chrome://newtab/', previous: 'about:blank' })).toBeUndefined()
    expect(cameFrom(url, undefined)).toBeUndefined()
  })
})

describe('track', () => {
  it('remembers the page before the current one', () => {
    const first = track({ opener: 'https://opener.test/a' }, 'https://site.test/one')
    expect(first).toEqual({ opener: 'https://opener.test/a', url: 'https://site.test/one' })
    expect(track(first, 'https://site.test/two')).toEqual({ opener: 'https://opener.test/a', url: 'https://site.test/two', previous: 'https://site.test/one' })
  })

  it('keeps the previous page across a hash change and a non-web page', () => {
    const trail = { url: 'https://site.test/two', previous: 'https://site.test/one' }
    expect(track(trail, 'https://site.test/two#part')).toEqual({ url: 'https://site.test/two#part', previous: 'https://site.test/one' })
    expect(track(trail, 'chrome://newtab/')).toBe(trail)
  })
})

describe('keyToKind', () => {
  it('finds the kind of every chooser key', () => {
    for (const each of chooserKinds) expect(keyToKind(each.key)).toBe(each.kind)
  })

  it('ignores case and unknown keys', () => {
    expect(keyToKind('D')).toBe('Done')
    expect(keyToKind('z')).toBeUndefined()
    expect(keyToKind('Enter')).toBeUndefined()
    expect(keyToKind('')).toBeUndefined()
  })

  it('uses the kinds it is given', () => {
    expect(keyToKind('x', [{ kind: 'Bad', key: 'x' }])).toBe('Bad')
    expect(keyToKind('d', [{ kind: 'Bad', key: 'x' }])).toBeUndefined()
  })
})

describe('toCapture', () => {
  it('builds the body of the capture route', () => {
    const built = toCapture({ url: 'https://site.test/post', title: ' A post ', text: 'words', referrer: '' }, 'Good', { opener: 'https://opener.test/a' })
    expect(built).toEqual({ url: 'https://site.test/post', kind: 'Good', title: 'A post', from: 'https://opener.test/a', text: 'words' })
  })

  it('leaves out what the page does not have', () => {
    expect(toCapture({ url: 'https://site.test/post', title: '', text: '', referrer: '' }, 'Queue')).toEqual({ url: 'https://site.test/post', kind: 'Queue' })
  })
})

describe('cleanOrigin', () => {
  it('trims, drops trailing slashes and defaults', () => {
    expect(cleanOrigin(' https://akti.canelhas.io// ')).toBe('https://akti.canelhas.io')
    expect(cleanOrigin('')).toBe(defaultOrigin)
    expect(cleanOrigin(undefined)).toBe(defaultOrigin)
  })
})

describe('toOrigin', () => {
  it('keeps the origin of a web address', () => {
    expect(toOrigin(' https://akti.canelhas.io/map?x=1 ')).toBe('https://akti.canelhas.io')
    expect(toOrigin('http://localhost:4180/')).toBe('http://localhost:4180')
  })

  it('defaults when empty and refuses what is no web address', () => {
    expect(toOrigin('  ')).toBe(defaultOrigin)
    expect(toOrigin('akti.canelhas.io')).toBeUndefined()
    expect(toOrigin('ftp://akti.canelhas.io')).toBeUndefined()
  })
})

describe('outcomeMessage', () => {
  it('says what happened', () => {
    expect(outcomeMessage({ state: 'saved' }, 'Done')).toEqual({ message: 'saved as Done', ok: true })
    expect(outcomeMessage({ state: 'queued', error: 'Akti is unreachable' }, 'Done')).toEqual({ message: 'queued as Done: Akti is unreachable', ok: false })
    expect(outcomeMessage({ state: 'rejected', error: 'no url' }, 'Done')).toEqual({ message: 'no url', ok: false })
  })
})

describe('send', () => {
  it('posts the capture with the session', async () => {
    const request = server(() => answer(200, '{}'))
    expect(await send(capture('https://site.test/a'), origin, request)).toEqual({ state: 'saved' })
    expect(request.calls).toHaveLength(1)
    expect(request.calls[0].url).toBe('https://akti.test/api/capture')
    expect(request.calls[0].init.method).toBe('POST')
    expect(request.calls[0].init.credentials).toBe('include')
    expect(request.calls[0].init.headers).toEqual({ 'content-type': 'application/json' })
    expect(request.calls[0].capture).toEqual(capture('https://site.test/a'))
  })

  it('asks for a retry on a network failure and on a 5xx', async () => {
    expect(await send(capture('https://site.test/a'), origin, server(() => 'down'))).toEqual({ state: 'retry', error: 'Akti is unreachable', down: true })
    expect(await send(capture('https://site.test/a'), origin, server(() => answer(503)))).toEqual({ state: 'retry', error: 'Akti answered 503', down: false })
  })

  it('reports the error of a 4xx', async () => {
    expect(await send(capture('nope'), origin, server(() => answer(400, '{"error":"url is not a url"}')))).toEqual({ state: 'rejected', error: 'url is not a url', status: 400 })
    expect(await send(capture('https://site.test/a'), origin, server(() => answer(401, '')))).toEqual({ state: 'rejected', error: 'not signed in to Akti (401)', status: 401 })
    expect(await send(capture('https://site.test/a'), origin, server(() => answer(413, '<html>')))).toEqual({ state: 'rejected', error: 'refused (413)', status: 413 })
  })
})

describe('queue', () => {
  it('is empty before anything is kept', async () => {
    expect(await readQueue(memory())).toEqual([])
    expect(await readQueue(memory({ [queueKey]: 'broken' }))).toEqual([])
  })

  it('appends and answers the length', async () => {
    const storage = memory()
    expect(await enqueue(storage, capture('https://site.test/a'))).toBe(1)
    expect(await enqueue(storage, capture('https://site.test/b'))).toBe(2)
    expect((await readQueue(storage)).map((each) => each.url)).toEqual(['https://site.test/a', 'https://site.test/b'])
  })

  it('keeps a capture without its text when the storage is full', async () => {
    const storage = memory({}, 200)
    const heavy = { ...capture('https://site.test/a'), text: 'x'.repeat(500) }
    expect(await enqueue(storage, heavy)).toBe(1)
    expect(await readQueue(storage)).toEqual([{ url: 'https://site.test/a', kind: 'Queue', title: 'https://site.test/a' }])
  })
})

describe('submit', () => {
  it('saves without touching the queue', async () => {
    const storage = memory()
    expect(await submit(capture('https://site.test/a'), storage, origin, server(() => answer(200)))).toEqual({ state: 'saved' })
    expect(await readQueue(storage)).toEqual([])
  })

  it('queues on a network failure and on a 5xx', async () => {
    const storage = memory()
    expect(await submit(capture('https://site.test/a'), storage, origin, server(() => 'down'))).toEqual({ state: 'queued', error: 'Akti is unreachable' })
    expect(await submit(capture('https://site.test/b'), storage, origin, server(() => answer(500)))).toEqual({ state: 'queued', error: 'Akti answered 500' })
    expect((await readQueue(storage)).map((each) => each.url)).toEqual(['https://site.test/a', 'https://site.test/b'])
  })

  it('drops and reports a 4xx', async () => {
    const storage = memory()
    expect(await submit(capture('nope'), storage, origin, server(() => answer(400, '{"error":"url is not a url"}')))).toEqual({ state: 'rejected', error: 'url is not a url' })
    expect(await readQueue(storage)).toEqual([])
  })

  it('reports a capture it could neither send nor keep', async () => {
    const storage = memory({}, 10)
    expect(await submit(capture('https://site.test/a'), storage, origin, server(() => 'down'))).toEqual({ state: 'rejected', error: 'Akti is unreachable and the queue is full' })
  })
})

describe('flush', () => {
  const queued = ['https://site.test/a', 'https://site.test/b', 'https://site.test/c'].map(capture)

  it('sends the queue in order and empties it', async () => {
    const storage = memory({ [queueKey]: queued })
    const request = server(() => answer(200))
    expect(await flush(storage, origin, request)).toEqual({ sent: 3, dropped: 0, left: 0 })
    expect(request.calls.map((call) => call.capture.url)).toEqual(queued.map((each) => each.url))
    expect(await readQueue(storage)).toEqual([])
  })

  it('stops at the first network failure and keeps the rest', async () => {
    const storage = memory({ [queueKey]: queued })
    const request = server((each) => (each.url.endsWith('/a') ? answer(200) : 'down'))
    expect(await flush(storage, origin, request)).toEqual({ sent: 1, dropped: 0, left: 2 })
    expect(request.calls).toHaveLength(2)
    expect((await readQueue(storage)).map((each) => each.url)).toEqual(['https://site.test/b', 'https://site.test/c'])
  })

  it('keeps a 5xx, drops a 4xx and goes on', async () => {
    const storage = memory({ [queueKey]: queued })
    const request = server((each) => (each.url.endsWith('/a') ? answer(502) : each.url.endsWith('/b') ? answer(400, '{"error":"bad"}') : answer(200)))
    expect(await flush(storage, origin, request)).toEqual({ sent: 1, dropped: 1, left: 1 })
    expect(request.calls).toHaveLength(3)
    expect((await readQueue(storage)).map((each) => each.url)).toEqual(['https://site.test/a'])
  })

  it('takes each capture off the queue as soon as it is sent', async () => {
    const storage = memory({ [queueKey]: queued })
    const lengths: number[] = []
    const request = server(() => {
      lengths.push((storage.values[queueKey] as unknown[]).length)
      return answer(200)
    })
    await flush(storage, origin, request)
    expect(lengths).toEqual([3, 2, 1])
  })

  it('keeps the queue while Akti is signed out', async () => {
    const storage = memory({ [queueKey]: queued })
    const request = server((each) => (each.url.endsWith('/a') ? answer(200) : answer(401)))
    expect(await flush(storage, origin, request)).toEqual({ sent: 1, dropped: 0, left: 2 })
    expect(request.calls).toHaveLength(2)
    expect((await readQueue(storage)).map((each) => each.url)).toEqual(['https://site.test/b', 'https://site.test/c'])
  })

  it('does nothing with an empty queue', async () => {
    const request = server(() => answer(200))
    expect(await flush(memory(), origin, request)).toEqual({ sent: 0, dropped: 0, left: 0 })
    expect(request.calls).toHaveLength(0)
  })
})

describe('serial', () => {
  it('runs one task at a time, in order, past a failure', async () => {
    const run = serial()
    const seen: string[] = []
    const slow = run(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      seen.push('slow')
    })
    const failing = run(async () => {
      seen.push('failing')
      throw new Error('boom')
    })
    const last = run(async () => {
      seen.push('last')
      return 3
    })
    await slow
    await expect(failing).rejects.toThrow('boom')
    expect(await last).toBe(3)
    expect(seen).toEqual(['slow', 'failing', 'last'])
  })
})
