import { model } from './embedding'

type Embed = (text: string) => Promise<Float32Array>

let ready: Promise<Embed> | undefined

export function queryEmbedder(): Promise<Embed> {
  ready ??= (async () => {
    const { pipeline } = await import('@huggingface/transformers')
    const extract = await pipeline('feature-extraction', model.repo, { dtype: 'q8' })
    return async (text: string) => {
      const output = await extract([model.queryPrefix + text], { pooling: model.pooling, normalize: true })
      return (output.data as Float32Array).slice(0, model.dims)
    }
  })()
  ready.catch(() => {
    ready = undefined
  })
  return ready
}
