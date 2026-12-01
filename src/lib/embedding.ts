export type Model = {
  name: string
  repo: string
  dims: number
  pooling: 'mean' | 'cls'
  queryPrefix: string
  passagePrefix: string
}

export const model: Model = { name: 'minilm', repo: 'Xenova/all-MiniLM-L6-v2', dims: 384, pooling: 'mean', queryPrefix: '', passagePrefix: '' }

export const chunkWords = 180
export const maxChunks = 8

export function chunks(text: string, size = chunkWords, most = maxChunks): string[] {
  const words = text.match(/\S+/g) ?? []
  const every: string[] = []
  for (let start = 0; start < words.length; start += size) every.push(words.slice(start, start + size).join(' '))
  if (every.length <= most) return every
  return Array.from({ length: most }, (_, index) => every[Math.round((index * (every.length - 1)) / (most - 1))])
}

export function meanVector(vectors: Float32Array[]): Float32Array {
  const mean = new Float32Array(vectors[0].length)
  for (const vector of vectors) for (let index = 0; index < mean.length; index++) mean[index] += vector[index]
  return normalize(mean)
}

export function normalize(vector: Float32Array): Float32Array {
  let total = 0
  for (const value of vector) total += value * value
  const length = Math.sqrt(total) || 1
  return vector.map((value) => value / length)
}

export function quantize(vector: Float32Array): Int8Array {
  const out = new Int8Array(vector.length)
  for (let index = 0; index < vector.length; index++) out[index] = Math.max(-127, Math.min(127, Math.round(vector[index] * 127)))
  return out
}

export type Hit = { row: number; score: number }

export function nearest(vectors: Int8Array, dims: number, query: Int8Array | Float32Array, count: number, skip = -1): Hit[] {
  const rows = vectors.length / dims
  const scale = query instanceof Int8Array ? 127 * 127 : 127
  const best: Hit[] = []
  for (let row = 0; row < rows; row++) {
    if (row === skip) continue
    let dot = 0
    const start = row * dims
    for (let index = 0; index < dims; index++) dot += vectors[start + index] * query[index]
    if (best.length === count && dot <= best[count - 1].score) continue
    let at = best.length
    while (at > 0 && best[at - 1].score < dot) at--
    best.splice(at, 0, { row, score: dot })
    if (best.length > count) best.pop()
  }
  return best.map((hit) => ({ row: hit.row, score: hit.score / scale }))
}
