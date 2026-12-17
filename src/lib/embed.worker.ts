// Runs the query embedding model off the main thread so typing never freezes the page.
import { model } from './embedding'

type Extract = (texts: string[], options: { pooling: 'mean' | 'cls'; normalize: boolean }) => Promise<{ data: Float32Array }>
let extract: Promise<Extract> | undefined

function load(): Promise<Extract> {
  extract ??= import('@huggingface/transformers').then(
    ({ pipeline }) => pipeline('feature-extraction', model.repo, { dtype: 'q8' }) as unknown as Promise<Extract>
  )
  extract.catch(() => (extract = undefined))
  return extract
}

self.onmessage = async (event: MessageEvent<{ id: number; text?: string }>) => {
  const { id, text } = event.data
  try {
    const run = await load()
    if (text === undefined) return self.postMessage({ id, vector: undefined })
    const output = await run([model.queryPrefix + text], { pooling: model.pooling, normalize: true })
    const vector = output.data.slice(0, model.dims)
    self.postMessage({ id, vector }, { transfer: [vector.buffer] })
  } catch (failure) {
    self.postMessage({ id, error: failure instanceof Error ? failure.message : String(failure) })
  }
}
