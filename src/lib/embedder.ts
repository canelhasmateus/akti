type Embed = (text: string) => Promise<Float32Array>
type Reply = { id: number; vector?: Float32Array; error?: string }

let ready: Promise<Embed> | undefined

export function queryEmbedder(): Promise<Embed> {
  ready ??= new Promise<Embed>((resolve, reject) => {
    const worker = new Worker(new URL('./embed.worker.ts', import.meta.url), { type: 'module' })
    const waiting = new Map<number, { resolve: (vector: Float32Array) => void; reject: (failure: Error) => void }>()
    let next = 0
    const ask = (text?: string) =>
      new Promise<Float32Array>((resolve, reject) => {
        const id = next++
        waiting.set(id, { resolve, reject })
        worker.postMessage({ id, text })
      })
    worker.onmessage = (event: MessageEvent<Reply>) => {
      const { id, vector, error } = event.data
      const pending = waiting.get(id)
      waiting.delete(id)
      if (error) pending?.reject(new Error(error))
      else pending?.resolve(vector ?? new Float32Array())
    }
    worker.onerror = (event) => {
      const failure = new Error(event.message || 'embedder worker failed')
      for (const pending of waiting.values()) pending.reject(failure)
      waiting.clear()
      reject(failure)
    }
    ask().then(() => resolve((text) => ask(text)), reject)
  })
  ready.catch(() => {
    ready = undefined
  })
  return ready
}
