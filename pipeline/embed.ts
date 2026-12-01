import { join } from 'node:path'
import { env, pipeline } from '@huggingface/transformers'
import { chunks, meanVector, type Model } from '../src/lib/embedding'
import { cacheDir } from './paths'

export type Embedder = (texts: string[], prefix: string) => Promise<Float32Array[]>

env.cacheDir = join(cacheDir, 'models')

export async function embedder(model: Model): Promise<Embedder> {
  const extract = await pipeline('feature-extraction', model.repo, { dtype: 'q8' })
  return async (texts, prefix) => {
    const found: Float32Array[] = []
    for (let start = 0; start < texts.length; start += 16) {
      const batch = texts.slice(start, start + 16).map((text) => prefix + text)
      const output = await extract(batch, { pooling: model.pooling, normalize: true })
      const data = output.data as Float32Array
      for (let row = 0; row < batch.length; row++) found.push(data.slice(row * model.dims, (row + 1) * model.dims))
    }
    return found
  }
}

export async function embedItem(embed: Embedder, model: Model, text: string): Promise<Float32Array | undefined> {
  const parts = chunks(text)
  if (parts.length === 0) return undefined
  return meanVector(await embed(parts, model.passagePrefix))
}

export function itemText(page: { title?: string; text: string }): string {
  return page.title && !page.text.startsWith(page.title) ? page.title + '\n' + page.text : page.text
}
