import { cleanOrigin, originKey, pageOriginKey, queueKey, readQueue, toOrigin, type FlushMessage, type Flushed, type Storage } from './capture'

const local: Storage = {
  get: async (key) => (await chrome.storage.local.get(key))[key],
  set: (key, value) => chrome.storage.local.set({ [key]: value })
}
const form = document.getElementById('form') as HTMLFormElement
const field = document.getElementById('origin') as HTMLInputElement
const saved = document.getElementById('saved') as HTMLElement
const waiting = document.getElementById('waiting') as HTMLElement
const button = document.getElementById('send') as HTMLButtonElement
const sent = document.getElementById('sent') as HTMLElement

function note(target: HTMLElement, message: string, ok = true): void {
  target.textContent = message
  target.classList.toggle('bad', !ok)
}

async function showQueue(): Promise<void> {
  waiting.textContent = String((await readQueue(local)).length)
}

async function save(): Promise<void> {
  const origin = toOrigin(field.value)
  if (!origin) {
    note(saved, 'Not a web address, for example https://akti.canelhas.io', false)
    return
  }
  await local.set(originKey, origin)
  localStorage.setItem(pageOriginKey, origin)
  field.value = origin
  note(saved, 'Saved')
}

async function sendNow(): Promise<void> {
  button.disabled = true
  note(sent, 'Sending…')
  try {
    const flushed = await chrome.runtime.sendMessage<FlushMessage, Flushed | undefined>({ type: 'flush' })
    if (!flushed) throw new Error('no answer')
    const dropped = flushed.dropped ? `, ${flushed.dropped} refused` : ''
    note(sent, `${flushed.sent} sent${dropped}, ${flushed.left} still waiting`, flushed.left === 0 && flushed.dropped === 0)
  } catch (error) {
    note(sent, `Could not send: ${error instanceof Error ? error.message : String(error)}`, false)
  }
  button.disabled = false
  await showQueue()
}

async function start(): Promise<void> {
  field.value = cleanOrigin(await local.get(originKey))
  await showQueue()
}

form.addEventListener('submit', (event) => {
  event.preventDefault()
  void save()
})
button.addEventListener('click', () => void sendNow())
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && queueKey in changes) void showQueue()
})
void start()
