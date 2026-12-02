import MiniSearch from 'minisearch'
import type { Item } from './data'
import { nearest } from './embedding'

export type Doc = { id: string; title: string; host: string; comments: string }
export type Found = { id: string; why: 'keyword' | 'meaning'; score: number }

export function buildIndex(docs: Doc[]): MiniSearch<Doc> {
  const index = new MiniSearch<Doc>({
    fields: ['title', 'host', 'comments'],
    storeFields: [],
    tokenize: (value) => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((token) => token !== ''),
    searchOptions: { boost: { title: 3, comments: 2 }, prefix: true, fuzzy: (term) => (term.length > 4 ? 0.2 : false), combineWith: 'AND' }
  })
  index.addAll(docs)
  return index
}

export function keywordHits(index: MiniSearch<Doc>, query: string, keep: (id: string) => boolean, most = 12): Found[] {
  if (query.trim() === '') return []
  const found: Found[] = []
  for (const hit of index.search(query)) {
    if (!keep(hit.id)) continue
    found.push({ id: hit.id, why: 'keyword', score: hit.score })
    if (found.length >= most) break
  }
  return found
}

export function meaningHits(
  vectors: Int8Array,
  dims: number,
  query: Float32Array,
  byRow: (Item | undefined)[],
  keep: (id: string) => boolean,
  most = 12,
  floor = 0.2
): Found[] {
  const found: Found[] = []
  for (const hit of nearest(vectors, dims, query, most * 6)) {
    const item = byRow[hit.row]
    if (!item || hit.score < floor || !keep(item.id)) continue
    found.push({ id: item.id, why: 'meaning', score: hit.score })
    if (found.length >= most) break
  }
  return found
}

export function mergeHits(keyword: Found[], meaning: Found[], most = 20): Found[] {
  const seen = new Set(keyword.map((hit) => hit.id))
  return [...keyword, ...meaning.filter((hit) => !seen.has(hit.id))].slice(0, most)
}
