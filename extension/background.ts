import {
  cleanOrigin,
  flush,
  isWeb,
  originKey,
  queueKey,
  readQueue,
  serial,
  submit,
  toCapture,
  track,
  type CaptureMessage,
  type Fetch,
  type Flushed,
  type Message,
  type Outcome,
  type Storage,
  type Trail
} from './capture'

const alarm = 'retry'
const retryMinutes = 5
const local: Storage = {
  get: async (key) => (await chrome.storage.local.get(key))[key],
  set: (key, value) => chrome.storage.local.set({ [key]: value })
}
const request: Fetch = (url, init) => fetch(url, init)
const queued = serial()
const tracked = serial()

function trailKey(tabId: number): string {
  return `trail:${tabId}`
}

async function readTrail(tabId: number): Promise<Trail> {
  const key = trailKey(tabId)
  return ((await chrome.storage.session.get(key))[key] as Trail | undefined) ?? {}
}

function writeTrail(tabId: number, trail: Trail): Promise<void> {
  return chrome.storage.session.set({ [trailKey(tabId)]: trail })
}

async function origin(): Promise<string> {
  return cleanOrigin(await local.get(originKey))
}

function text(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function retry(): Promise<Flushed> {
  return queued(async () => flush(local, await origin(), request))
}

async function capture(message: CaptureMessage, tabId: number | undefined): Promise<Outcome> {
  const trail = tabId === undefined ? {} : await tracked(() => readTrail(tabId))
  const body = toCapture(message.page, message.kind, trail)
  const outcome = await queued(async () => submit(body, local, await origin(), request))
  if (outcome.state !== 'queued') void retry()
  return outcome
}

async function badge(): Promise<void> {
  const waiting = (await readQueue(local)).length
  await chrome.action.setBadgeBackgroundColor({ color: '#b3541e' })
  await chrome.action.setBadgeText({ text: waiting ? String(waiting) : '' })
}

async function refuse(tabId: number): Promise<void> {
  await chrome.action.setBadgeText({ tabId, text: '!' })
  setTimeout(() => void chrome.action.setBadgeText({ tabId }), 2000)
}

async function open(tab: chrome.tabs.Tab | undefined): Promise<void> {
  const target = tab ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]
  if (target?.id === undefined) return
  try {
    await chrome.scripting.executeScript({ target: { tabId: target.id }, files: ['content.js'] })
  } catch {
    await refuse(target.id)
  }
}

// Unpacked installs only: reload when dist-extension holds a newer build than the one running.
// The running build's stamp lives in session storage, which survives worker restarts but not a reload.
const buildAlarm = 'build'
const buildKey = 'build'

async function diskBuild(): Promise<string | undefined> {
  try {
    const response = await fetch(chrome.runtime.getURL('build.json'), { cache: 'no-store' })
    return ((await response.json()) as { build?: string }).build
  } catch {
    return undefined
  }
}

// The Web Store adds update_url to the manifest; an unpacked (Load unpacked) install has none.
async function unpacked(): Promise<boolean> {
  return !('update_url' in chrome.runtime.getManifest())
}

async function markBuild(): Promise<void> {
  if (!(await unpacked())) return
  const build = await diskBuild()
  if (build) await chrome.storage.session.set({ [buildKey]: build })
  void chrome.alarms.create(buildAlarm, { periodInMinutes: 0.5 })
}

async function devReload(): Promise<void> {
  if (!(await unpacked())) return
  const running = (await chrome.storage.session.get(buildKey))[buildKey] as string | undefined
  const build = await diskBuild()
  if (!running) {
    if (build) await chrome.storage.session.set({ [buildKey]: build })
    return
  }
  if (build && build !== running) chrome.runtime.reload()
}

function start(): void {
  void markBuild()
  void chrome.alarms.create(alarm, { periodInMinutes: retryMinutes })
  void badge()
  void retry()
}

chrome.runtime.onInstalled.addListener(start)
chrome.runtime.onStartup.addListener(start)

chrome.alarms.onAlarm.addListener((fired) => {
  if (fired.name === alarm) void retry()
  if (fired.name === buildAlarm) void devReload()
})

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'capture') void open(tab)
})

chrome.action.onClicked.addListener((tab) => void open(tab))

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && queueKey in changes) void badge()
})

chrome.runtime.onMessage.addListener((message: Message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return undefined
  if (message.type === 'capture') {
    capture(message, sender.tab?.id).then(respond, (error) => respond({ state: 'rejected', error: text(error) }))
    return true
  }
  if (message.type === 'flush') {
    retry().then(respond, () => respond(undefined))
    return true
  }
  return undefined
})

chrome.tabs.onCreated.addListener((tab) => {
  void devReload()
  const { id, openerTabId } = tab
  const first = tab.pendingUrl || tab.url
  if (id === undefined || openerTabId === undefined || (first && first !== 'about:blank' && !isWeb(first))) return
  void tracked(async () => {
    const live = await chrome.tabs.get(openerTabId).catch(() => undefined)
    const opener = live?.url || (await readTrail(openerTabId)).url
    if (isWeb(opener)) await writeTrail(id, { ...(await readTrail(id)), opener })
  })
})

chrome.tabs.onUpdated.addListener((tabId, change) => {
  const { url } = change
  if (!url) return
  void tracked(async () => {
    const trail = await readTrail(tabId)
    const next = track(trail, url)
    if (next !== trail) await writeTrail(tabId, next)
  })
})

chrome.tabs.onRemoved.addListener((tabId) => {
  void tracked(() => chrome.storage.session.remove(trailKey(tabId)))
})
