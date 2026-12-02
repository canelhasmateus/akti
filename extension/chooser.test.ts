import { parseHTML } from 'linkedom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chooserKinds } from '../src/lib/kinds'
import { chooserTag, errorDelay, openChooser, savedDelay, type Chooser } from './chooser'

type Opened = { target: Document; view: Window; root: ShadowRoot; chooser: Chooser; mode: string | undefined }
type Entries = Parameters<typeof openChooser>[2]

const page = { title: 'A long read about maps', host: 'example.com' }

function open(kinds: Entries = chooserKinds, shown = page): Opened {
  const { document: target, window: view } = parseHTML('<html><head><title>Page</title></head><body><p>text</p></body></html>') as unknown as {
    document: Document
    window: Window
  }
  const create = target.createElement.bind(target)
  const found: { root?: ShadowRoot; mode?: string } = {}
  target.createElement = ((tag: string) => {
    const made = create(tag)
    if (tag !== chooserTag) return made
    const attach = made.attachShadow.bind(made)
    made.attachShadow = (init: ShadowRootInit) => {
      found.mode = init.mode
      found.root = attach(init)
      return found.root
    }
    return made
  }) as Document['createElement']
  const chooser = openChooser(target, shown, kinds)
  return { target, view, root: found.root!, chooser, mode: found.mode }
}

function press(opened: Opened, key: string, more: Record<string, unknown> = {}): Event {
  const Made = (opened.view as unknown as { Event: typeof Event }).Event
  const event = Object.assign(new Made('keydown', { bubbles: true, cancelable: true }), { key, ...more })
  opened.target.dispatchEvent(event)
  return event
}

function click(opened: Opened, node: Element): void {
  const Made = (opened.view as unknown as { Event: typeof Event }).Event
  node.dispatchEvent(new Made('click', { bubbles: true, cancelable: true }))
}

function texts(opened: Opened, selector: string): string[] {
  return Array.from(opened.root.querySelectorAll(selector)).map((node) => node.textContent ?? '')
}

function selected(opened: Opened): string[] {
  return texts(opened, '.row.on .name')
}

function isOpen(opened: Opened): boolean {
  return opened.target.querySelector(chooserTag) !== null
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('openChooser', () => {
  it('shows the page and one row per kind inside a closed shadow root', () => {
    const opened = open()
    expect(opened.mode).toBe('closed')
    expect(isOpen(opened)).toBe(true)
    expect(opened.target.querySelector(chooserTag)?.parentNode).toBe(opened.target.documentElement)
    expect(texts(opened, '.title')).toEqual([page.title])
    expect(texts(opened, '.host')).toEqual([page.host])
    expect(texts(opened, '.row .key')).toEqual(chooserKinds.map((each) => each.key))
    expect(texts(opened, '.row .name')).toEqual(chooserKinds.map((each) => each.kind))
    expect(selected(opened)).toEqual([chooserKinds[0].kind])
  })

  it('chooses with a key and keeps the key from the page', async () => {
    const opened = open()
    const seen: string[] = []
    opened.view.addEventListener('keydown', (event) => seen.push((event as KeyboardEvent).key))
    const event = press(opened, 'G')
    expect(await opened.chooser.result).toBe('Good')
    expect(event.defaultPrevented).toBe(true)
    expect(seen).toEqual([])
    expect(isOpen(opened)).toBe(true)
    expect(texts(opened, '.status')).toEqual(['saving as Good…'])
    expect(texts(opened, '.row')).toEqual([])
  })

  it('chooses with a click on a row', async () => {
    const opened = open()
    click(opened, opened.root.querySelectorAll('.row')[3])
    expect(await opened.chooser.result).toBe(chooserKinds[3].kind)
  })

  it('moves with the arrows, wraps and chooses with Enter', async () => {
    const opened = open()
    press(opened, 'ArrowDown')
    press(opened, 'ArrowDown')
    expect(selected(opened)).toEqual([chooserKinds[2].kind])
    press(opened, 'ArrowUp')
    press(opened, 'ArrowUp')
    press(opened, 'ArrowUp')
    expect(selected(opened)).toEqual([chooserKinds[chooserKinds.length - 1].kind])
    press(opened, 'Enter')
    expect(await opened.chooser.result).toBe(chooserKinds[chooserKinds.length - 1].kind)
  })

  it('ignores keys that are no kind, repeats and shortcuts', async () => {
    const opened = open()
    press(opened, 'z')
    press(opened, 'd', { repeat: true })
    const shortcut = press(opened, 'd', { ctrlKey: true })
    expect(shortcut.defaultPrevented).toBe(false)
    expect(texts(opened, '.status')).toEqual([])
    opened.chooser.close()
    expect(await opened.chooser.result).toBeUndefined()
  })

  it('closes on Escape', async () => {
    const opened = open()
    press(opened, 'Escape')
    expect(await opened.chooser.result).toBeUndefined()
    expect(isOpen(opened)).toBe(false)
  })

  it('closes on a click outside the panel, not inside', async () => {
    const opened = open()
    click(opened, opened.root.querySelector('.head')!)
    expect(isOpen(opened)).toBe(true)
    click(opened, opened.root.querySelector('.backdrop')!)
    expect(await opened.chooser.result).toBeUndefined()
    expect(isOpen(opened)).toBe(false)
  })

  it('lets the page have its keys back after closing', () => {
    const opened = open()
    const seen: string[] = []
    opened.target.addEventListener('keydown', (event) => seen.push((event as KeyboardEvent).key))
    opened.chooser.close()
    opened.chooser.close()
    press(opened, 'd')
    expect(seen).toEqual(['d'])
  })

  it('shows the outcome for about a second, then closes', async () => {
    const opened = open()
    press(opened, 'd')
    expect(await opened.chooser.result).toBe('Done')
    opened.chooser.done('saved as Done', true)
    expect(texts(opened, '.status.ok')).toEqual(['saved as Done'])
    vi.advanceTimersByTime(savedDelay - 1)
    expect(isOpen(opened)).toBe(true)
    vi.advanceTimersByTime(1)
    expect(isOpen(opened)).toBe(false)
  })

  it('keeps an error a little longer', () => {
    const opened = open()
    press(opened, 'd')
    opened.chooser.done('url is not a url', false)
    expect(texts(opened, '.status.bad')).toEqual(['url is not a url'])
    vi.advanceTimersByTime(savedDelay)
    expect(isOpen(opened)).toBe(true)
    vi.advanceTimersByTime(errorDelay - savedDelay)
    expect(isOpen(opened)).toBe(false)
  })

  it('chooses only once', async () => {
    const opened = open()
    press(opened, 'd')
    press(opened, 'g')
    press(opened, 'Enter')
    expect(await opened.chooser.result).toBe('Done')
    expect(texts(opened, '.status')).toEqual(['saving as Done…'])
  })

  it('uses the kinds it is given and the host when there is no title', async () => {
    const opened = open([{ kind: 'Bad', key: 'x' }], { title: ' ', host: 'example.com' })
    expect(texts(opened, '.title')).toEqual(['example.com'])
    expect(texts(opened, '.row .name')).toEqual(['Bad'])
    press(opened, 'd')
    press(opened, 'x')
    expect(await opened.chooser.result).toBe('Bad')
  })
})
