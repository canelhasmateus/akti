import { chooserKinds, type Kind } from '../src/lib/kinds'
import { keyToKind } from './capture'

export const chooserTag = 'akti-chooser'
export const savedDelay = 1000
export const errorDelay = 2500

export type Chooser = { result: Promise<Kind | undefined>; done(message: string, ok: boolean): void; close(): void }

type Entry = { kind: Kind; key: string }
type State = 'choosing' | 'waiting' | 'done' | 'closed'

const keyEvents = ['keydown', 'keypress', 'keyup']
const pointerEvents = ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']

const css = `
:host {
  all: initial !important;
  display: block !important;
  position: fixed !important;
  inset: 0 !important;
  z-index: 2147483647 !important;
}
* { box-sizing: border-box; }
.backdrop {
  position: absolute;
  inset: 0;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 12vh 16px 16px;
  overflow: auto;
  background: rgba(0, 0, 0, 0.32);
  color: #e9e7e2;
  color-scheme: dark;
  font: 14px/1.4 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  text-align: left;
}
.panel {
  width: 360px;
  max-width: 100%;
  overflow: hidden;
  border: 1px solid #2d2f36;
  border-radius: 12px;
  outline: none;
  background: #17181c;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.55);
}
.head {
  padding: 14px 16px 12px;
  border-bottom: 1px solid #2d2f36;
}
.title, .host {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.title { font-weight: 600; }
.host {
  margin-top: 2px;
  color: #9a9ca5;
  font-size: 12px;
}
.rows {
  display: grid;
  gap: 2px;
  padding: 6px;
}
.row {
  all: unset;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 6px 10px;
  border-radius: 8px;
  cursor: pointer;
}
.row.on { background: #2a2c34; }
.key {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 1px solid #40434d;
  border-radius: 5px;
  background: #202228;
  color: #cfd1d8;
  font: 12px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.hint {
  padding: 8px 16px 10px;
  border-top: 1px solid #2d2f36;
  color: #7d808a;
  font-size: 11px;
}
.status {
  padding: 14px 16px 16px;
  overflow-wrap: anywhere;
}
.status.wait { color: #9a9ca5; }
.status.ok { color: #7fd69a; }
.status.bad { color: #f2867a; }
`

function element<Tag extends keyof HTMLElementTagNameMap>(target: Document, tag: Tag, className: string, text?: string): HTMLElementTagNameMap[Tag] {
  const made = target.createElement(tag)
  if (className) made.className = className
  if (text !== undefined) made.textContent = text
  return made
}

function addStyle(target: Document, root: ShadowRoot): void {
  const Sheet = target.defaultView?.CSSStyleSheet
  if (!Sheet || !('adoptedStyleSheets' in root)) {
    root.append(element(target, 'style', '', css))
    return
  }
  const sheet = new Sheet()
  sheet.replaceSync(css)
  root.adoptedStyleSheets = [sheet]
}

export function openChooser(target: Document, page: { title: string; host: string }, kinds: readonly Entry[] = chooserKinds): Chooser {
  const view = target.defaultView
  const focused = target.activeElement as HTMLElement | null
  const host = target.createElement(chooserTag)
  const root = host.attachShadow({ mode: 'closed' })
  const backdrop = element(target, 'div', 'backdrop')
  const panel = element(target, 'div', 'panel')
  const head = element(target, 'div', 'head')
  const list = element(target, 'div', 'rows')
  const hint = element(target, 'div', 'hint', '↑ ↓ enter to choose · esc to close')
  const status = element(target, 'div', 'status')
  let state: State = 'choosing'
  let selected = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let settle: (kind: Kind | undefined) => void = () => undefined
  const result = new Promise<Kind | undefined>((resolve) => {
    settle = resolve
  })

  const rows = kinds.map((entry, index) => {
    const row = element(target, 'button', 'row')
    row.setAttribute('type', 'button')
    row.append(element(target, 'span', 'key', entry.key), element(target, 'span', 'name', entry.kind))
    row.addEventListener('click', () => choose(entry.kind))
    row.addEventListener('mousemove', () => select(index))
    return row
  })

  function select(index: number): void {
    if (rows.length === 0) return
    selected = (index + rows.length) % rows.length
    rows.forEach((row, at) => row.classList.toggle('on', at === selected))
  }

  function show(message: string, tone: 'wait' | 'ok' | 'bad'): void {
    list.remove()
    hint.remove()
    status.className = `status ${tone}`
    status.textContent = message
    panel.append(status)
  }

  function close(): void {
    if (state === 'closed') return
    state = 'closed'
    clearTimeout(timer)
    for (const type of keyEvents) view?.removeEventListener(type, onKey, true)
    host.remove()
    settle(undefined)
    if (focused?.isConnected) focused.focus?.({ preventScroll: true })
  }

  function choose(kind: Kind): void {
    if (state !== 'choosing') return
    state = 'waiting'
    show(`saving as ${kind}…`, 'wait')
    settle(kind)
  }

  function done(message: string, ok: boolean): void {
    if (state === 'closed') return
    state = 'done'
    show(message, ok ? 'ok' : 'bad')
    clearTimeout(timer)
    timer = setTimeout(close, ok ? savedDelay : errorDelay)
  }

  function onKey(event: Event): void {
    const pressed = event as KeyboardEvent
    if (pressed.ctrlKey || pressed.metaKey || pressed.altKey) return
    pressed.preventDefault()
    pressed.stopImmediatePropagation()
    if (pressed.type !== 'keydown') return
    if (pressed.key === 'Escape' || (pressed.key === 'Enter' && state === 'done')) {
      close()
      return
    }
    if (state !== 'choosing') return
    if (pressed.key === 'ArrowDown' || (pressed.key === 'Tab' && !pressed.shiftKey)) {
      select(selected + 1)
      return
    }
    if (pressed.key === 'ArrowUp' || pressed.key === 'Tab') {
      select(selected - 1)
      return
    }
    const kind = pressed.key === 'Enter' ? kinds[selected]?.kind : pressed.repeat ? undefined : keyToKind(pressed.key, kinds)
    if (kind) choose(kind)
  }

  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-label', 'Save to Akti')
  panel.setAttribute('tabindex', '-1')
  head.append(element(target, 'div', 'title', page.title.trim() || page.host), element(target, 'div', 'host', page.host))
  list.append(...rows)
  panel.append(head, list, hint)
  backdrop.append(panel)
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close()
  })
  for (const type of pointerEvents) root.addEventListener(type, (event) => event.stopPropagation())
  for (const type of keyEvents) view?.addEventListener(type, onKey, true)
  addStyle(target, root)
  root.append(backdrop)
  select(0)
  target.documentElement.append(host)
  panel.focus?.({ preventScroll: true })

  return { result, done, close }
}
