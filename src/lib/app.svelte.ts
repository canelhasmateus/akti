import { getEvents, postEvents, SignedOut } from './api'
import { applyOverlay, buildEdges, buildWorld, fetchTable, parseTable, readTables, unpackEdges, type Item, type PackedEdges, type World } from './data'
import { fold, stamp, type AktiEvent, type Draft, type Overlay } from './events'
import { readCache } from './cache'
import { appUrl } from './origin'
import { buildIndex, type Doc } from './search'

const eventsKey = 'akti.events'

function readCachedEvents(): AktiEvent[] | undefined {
  try {
    const text = localStorage.getItem(eventsKey)
    return text ? (JSON.parse(text) as AktiEvent[]) : undefined
  } catch {
    return undefined
  }
}

function writeCachedEvents(events: AktiEvent[]): void {
  try {
    localStorage.setItem(eventsKey, JSON.stringify(events))
  } catch {
    // Storage full or disabled: the next visit simply waits for the server.
  }
}

class App {
  base = $state.raw<World>()
  events = $state.raw<AktiEvent[]>([])
  error = $state('')
  loading = $state(true)
  offline = $state(false)
  signedOut = $state(false)

  overlay: Overlay = $derived(fold(this.events))
  world: World | undefined = $derived(this.base ? applyOverlay(this.base, this.overlay) : undefined)
  index = $derived.by(() => {
    const world = this.world
    if (!world) return undefined
    const comments = this.overlay.comments
    const docs: Doc[] = world.items.map((item) => ({
      id: item.id,
      title: item.title,
      host: item.host,
      comments: (comments.get(item.id) ?? []).map((comment) => comment.text).join('\n')
    }))
    return buildIndex(docs)
  })

  async load(full = true): Promise<void> {
    this.loading = true
    try {
      this.settledBase = false
      const [world, events] = await Promise.all([this.readWorld(full), this.readEvents()])
      // The worker may have sent a newer world or the edges while events were still loading.
      const latest = this.waitingWorld ?? world
      this.base = this.waitingEdges ? { ...latest, edges: this.waitingEdges } : latest
      this.waitingWorld = undefined
      this.waitingEdges = undefined
      this.settledBase = true
      // Actions taken before loading finished (Home triage on the snapshot) must survive the load.
      const known = new Set(events.map((event) => event.id))
      this.events = [...events, ...this.events.filter((event) => !known.has(event.id))]
      this.error = ''
    } catch (failure) {
      this.error = failure instanceof Error ? failure.message : String(failure)
    } finally {
      this.loading = false
    }
  }

  /** Bring the map's cache up to date in the background (Home calls this when idle), so opening the map is instant. */
  warmMap(): void {
    try {
      const last = Number(localStorage.getItem('akti.warm') ?? 0)
      if (Date.now() - last < 10 * 60_000) return
      localStorage.setItem('akti.warm', String(Date.now()))
      const worker = new Worker(new URL('./data.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = () => worker.terminate()
      worker.onerror = () => worker.terminate()
      worker.postMessage({ id: 0, full: true, warm: true })
    } catch {
      // No workers or storage: the map simply loads on demand.
    }
  }

  /** Decode data in a worker so the page stays responsive; fall back to the main thread if workers are unavailable. */
  private async readWorld(full: boolean): Promise<World> {
    // Read the cached map here rather than waiting for a worker to start, read it and copy it back.
    const cached = await readCache(full ? 'full' : 'cards').catch(() => undefined)
    let worker: Worker
    try {
      worker = new Worker(new URL('./data.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      return cached?.world ?? this.readWorldHere(full)
    }
    const takeEdges = (edges: PackedEdges) => {
      const lookup = unpackEdges(edges)
      if (this.settledBase && this.base) this.base = { ...this.base, edges: lookup }
      else this.waitingEdges = lookup
    }
    return new Promise<World>((resolve, reject) => {
      let settled = false
      if (cached) {
        settled = true
        resolve(cached.world)
        if (cached.edges) takeEdges(cached.edges)
      }
      worker.onmessage = (event: MessageEvent<{ world?: World; edges?: PackedEdges; error?: string; done?: boolean; fresh?: boolean }>) => {
        const { world, edges, error, done } = event.data
        if (error) {
          worker.terminate()
          if (!settled) { settled = true; reject(new Error(error)) }
          else console.warn('data refresh failed', error)
        } else if (world) {
          if (!settled) { settled = true; resolve(world) }
          // A newer world after the cached one: swap it in, keeping any edges until fresh ones arrive.
          else if (this.settledBase && this.base) this.base = { ...world, edges: this.base.edges }
          else this.waitingWorld = world
        } else if (edges) takeEdges(edges)
        else if (done) worker.terminate()
      }
      worker.onerror = (event) => {
        worker.terminate()
        if (!settled) {
          settled = true
          console.warn('data worker failed, decoding here', event.message)
          this.readWorldHere(full).then(resolve, reject)
        }
      }
      worker.postMessage({ id: 0, full, known: cached ? { tags: cached.tags, edges: !!cached.edges } : undefined })
    })
  }

  private async readWorldHere(full: boolean): Promise<World> {
    const connections = full ? fetchTable('connections') : undefined
    connections?.catch(() => undefined)
    const world = buildWorld(await readTables(full))
    if (connections) void this.addEdges(connections)
    return world
  }

  private async addEdges(bytes: Promise<ArrayBuffer | undefined>): Promise<void> {
    try {
      const file = await bytes
      await new Promise((done) => setTimeout(done, 50))
      const rows = await parseTable(file)
      const base = this.base
      if (base) this.base = { ...base, edges: buildEdges(base.byId, rows) }
    } catch (failure) {
      console.warn('connections failed', failure)
    }
  }

  /** Last known events, shown at once; the server copy replaces them when it arrives (the API is a slow hop). */
  private async readEvents(): Promise<AktiEvent[]> {
    const fresh = this.fetchEvents()
    const cached = readCachedEvents()
    if (!cached) return (await fresh) ?? []
    void fresh.then((events) => {
      if (!events) return
      // Keep local events the server has not seen yet (inside their undo window, or still being posted).
      const known = new Set(events.map((event) => event.id))
      this.events = [...events, ...this.events.filter((event) => !known.has(event.id))]
    })
    return cached
  }

  private async fetchEvents(): Promise<AktiEvent[] | undefined> {
    try {
      const events = await getEvents()
      this.offline = false
      writeCachedEvents(events)
      return events
    } catch (failure) {
      if (failure instanceof SignedOut) {
        localStorage.removeItem(eventsKey)
        // Google sign-in refuses to load in a frame; inside the extension's new tab, offer a link instead.
        if (window.top !== window) this.signedOut = true
        else location.assign(appUrl('/login.html'))
        return []
      }
      this.offline = true
      return undefined
    }
  }

  private settledBase = false
  private waitingWorld: World | undefined
  private waitingEdges: World['edges'] | undefined

  toast = $state<{ text: string; undo?: () => void; id: number }>()
  private toastTimer = 0
  private pending = new Map<number, { events: AktiEvent[]; timer: number }>()
  private nextPending = 0

  say(text: string, undo?: () => void, ms = 6000): void {
    clearTimeout(this.toastTimer)
    const id = Date.now()
    this.toast = { text, undo, id }
    this.toastTimer = window.setTimeout(() => { if (this.toast?.id === id) this.toast = undefined }, ms)
  }

  /** Apply drafts now, save them after a short window, and offer Undo in a toast meanwhile. */
  later(text: string, ...drafts: Draft[]): void {
    const mine = drafts.map((draft) => stamp(draft))
    const ids = new Set(mine.map((event) => event.id))
    this.events = [...this.events, ...mine]
    const key = this.nextPending++
    const timer = window.setTimeout(() => void this.commit(key), 6000)
    this.pending.set(key, { events: mine, timer })
    this.say(text, () => {
      const waiting = this.pending.get(key)
      if (!waiting) return
      clearTimeout(waiting.timer)
      this.pending.delete(key)
      this.events = this.events.filter((event) => !ids.has(event.id))
      this.toast = undefined
    })
  }

  private async commit(key: number, keepalive = false): Promise<void> {
    const waiting = this.pending.get(key)
    if (!waiting) return
    clearTimeout(waiting.timer)
    this.pending.delete(key)
    try {
      await postEvents(waiting.events, keepalive)
    } catch (failure) {
      const ids = new Set(waiting.events.map((event) => event.id))
      this.events = this.events.filter((event) => !ids.has(event.id))
      this.error = 'not saved: ' + (failure instanceof Error ? failure.message : String(failure))
    }
  }

  /** Save anything still inside its undo window (called when the page is going away). */
  flush(): void {
    for (const key of [...this.pending.keys()]) void this.commit(key, true)
  }

  async send(...drafts: Draft[]): Promise<boolean> {
    const mine = drafts.map((draft) => stamp(draft))
    const ids = new Set(mine.map((event) => event.id))
    this.events = [...this.events, ...mine]
    try {
      await postEvents(mine)
      this.error = ''
      return true
    } catch (failure) {
      this.events = this.events.filter((event) => !ids.has(event.id))
      this.error = 'not saved: ' + (failure instanceof Error ? failure.message : String(failure))
      return false
    }
  }

  item(id: string | undefined): Item | undefined {
    return id ? this.world?.byId.get(id) : undefined
  }
}

export const app = new App()
if (typeof window !== 'undefined') addEventListener('pagehide', () => app.flush())
