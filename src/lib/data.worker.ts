// Downloads and decodes the parquet tables and builds the World off the main thread.
// The decoded World is cached in IndexedDB under the data files' ETags: a repeat visit posts the cached
// World at once, asks the server for the current ETags, and only downloads and decodes again when they changed.
// Structured clone keeps the shared references inside a World (items, byId, placed) intact.
import { buildEdges, buildWorld, fetchTable, packEdges, parseTable, readTables, type PackedEdges, type World } from './data'
import { readCache, writeCache, type Cached } from './cache'
import { appUrl } from './origin'

// known: the page already read the cache itself (its tags, and whether it had edges); do not post it back.
type Ask = { id: number; full: boolean; warm?: boolean; known?: { tags: string; edges: boolean } }

const tables = (full: boolean) => (full ? ['map', 'regions', 'connections'] : ['map'])
/** One string that changes whenever any of the data files changes. */
async function tagsOf(names: string[]): Promise<string> {
  const tags = await Promise.all(
    names.map(async (name) => {
      const response = await fetch(appUrl(`/data/${name}.parquet`), { method: 'HEAD', credentials: 'include', cache: 'no-cache' })
      if (response.status === 404) return `${name}:none`
      if (!response.ok) throw new Error(`${name}: ${response.status}`)
      return `${name}:${response.headers.get('etag') ?? response.headers.get('last-modified') ?? response.headers.get('content-length')}`
    })
  )
  // Bump when buildWorld changes what it produces, so cached worlds are rebuilt.
  return ['world:2', ...tags].join('|')
}

function transfer(edges: PackedEdges): Transferable[] {
  return [edges.offsets.buffer, edges.scores.buffer, edges.others.buffer, edges.types.buffer, edges.out.buffer]
}

self.onmessage = async (event: MessageEvent<Ask>) => {
  const { id, full, warm } = event.data
  // warm: only bring the cache up to date (Home does this when idle); post nothing heavy back.
  const post = (message: Record<string, unknown>, transfer?: Transferable[]) => { if (!warm || 'done' in message || 'error' in message) self.postMessage(message, transfer ? { transfer } : undefined) }
  const key = full ? 'full' : 'cards'
  try {
    // Ask for the current ETags in parallel, but never make the cached world wait for them.
    const checking = tagsOf(tables(full)).catch(() => undefined)
    const known = event.data.known
    const cached = known ? undefined : await readCache(key).catch(() => undefined)
    if (cached) {
      post({ id, world: cached.world })
      if (cached.edges) post({ id, edges: cached.edges })
    }
    const have = known ?? (cached ? { tags: cached.tags, edges: !!cached.edges } : undefined)
    if (have) {
      const tags = await checking
      // Same files on the server (or the server is unreachable): the cache is current.
      if (!tags || tags === have.tags) {
        // The map was cached before its connections were ready (a short visit): fetch just those.
        if (full && !have.edges) {
          const stored = cached ?? (await readCache(key))
          if (stored) {
            const edges = packEdges(buildEdges(stored.world.byId, await parseTable(await fetchTable('connections'))))
            await writeCache(key, { ...stored, edges })
            post({ id, edges }, transfer(edges))
          }
        }
        return post({ id, done: true })
      }
    }
    // From here on, download right away; the ETags are only needed when storing the result.
    // Start the connections download right away; decode it only after the world has been sent.
    const connections = full ? fetchTable('connections') : undefined
    connections?.catch(() => undefined)
    const world = { ...buildWorld(await readTables(full)), edges: new Map() }
    post({ id, world, fresh: !!have })
    // Store the world right away (a short first visit should still make the next one fast), then add the edges.
    const tags = (await checking) ?? ''
    await writeCache(key, { tags, world })
    if (connections) {
      const edges = packEdges(buildEdges(world.byId, await parseTable(await connections)))
      await writeCache(key, { tags, world, edges })
      post({ id, edges }, transfer(edges))
    }
    post({ id, done: true })
  } catch (failure) {
    post({ id, error: failure instanceof Error ? failure.message : String(failure) })
  }
}
