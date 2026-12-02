import { getEvents, postEvents, SignedOut } from './api'
import { applyOverlay, buildWorld, readTables, type Item, type World } from './data'
import { fold, stamp, type AktiEvent, type Draft, type Overlay } from './events'
import { appUrl } from './origin'
import { buildIndex, type Doc } from './search'

class App {
  base = $state.raw<World>()
  events = $state.raw<AktiEvent[]>([])
  error = $state('')
  loading = $state(true)
  offline = $state(false)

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
      const [tables, events] = await Promise.all([readTables(full), this.readEvents()])
      this.base = buildWorld(tables)
      this.events = events
      this.error = ''
    } catch (failure) {
      this.error = failure instanceof Error ? failure.message : String(failure)
    } finally {
      this.loading = false
    }
  }

  private async readEvents(): Promise<AktiEvent[]> {
    try {
      const events = await getEvents()
      this.offline = false
      return events
    } catch (failure) {
      if (failure instanceof SignedOut) {
        location.assign(appUrl('/login.html'))
        return []
      }
      this.offline = true
      return []
    }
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
