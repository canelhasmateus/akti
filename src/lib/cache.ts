// The decoded World, cached in IndexedDB under the data files' ETags. Used by the page (to show a cached map
// without waiting for a worker to start) and by the data worker (to refresh it).
import type { PackedEdges, World } from './data'

export type Cached = { tags: string; world: World; edges?: PackedEdges }

const version = 1

function database(): Promise<IDBDatabase | undefined> {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open('akti', version)
      request.onupgradeneeded = () => request.result.createObjectStore('worlds')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(undefined)
    } catch {
      resolve(undefined)
    }
  })
}

export async function readCache(key: string): Promise<Cached | undefined> {
  const db = await database()
  if (!db) return undefined
  return new Promise((resolve) => {
    const request = db.transaction('worlds').objectStore('worlds').get(key)
    request.onsuccess = () => { resolve(request.result as Cached | undefined); db.close() }
    request.onerror = () => { resolve(undefined); db.close() }
  })
}

export async function writeCache(key: string, value: Cached): Promise<void> {
  const db = await database()
  if (!db) return
  await new Promise<void>((resolve) => {
    const transaction = db.transaction('worlds', 'readwrite')
    transaction.objectStore('worlds').put(value, key)
    transaction.oncomplete = () => { resolve(); db.close() }
    transaction.onerror = () => { resolve(); db.close() }
  })
}

