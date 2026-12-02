import type { Edge, World } from './data'
import { connectionTypes, pairKey, type ConnectionType, type Overlay } from './events'
import { address } from './url'

export type Group = { type: ConnectionType; edges: Edge[]; total: number }
export type Hop = { from: string; other: string; type: ConnectionType; score: number }

export const perType = 8

export function edgesOf(world: World, overlay: Overlay, id: string): Edge[] {
  const best = new Map<string, Edge>()
  const add = (edge: Edge) => {
    if (edge.other === id || overlay.dismissed.has(pairKey(id, edge.other, edge.type))) return
    const key = edge.type + edge.other
    const known = best.get(key)
    if (!known || edge.score > known.score || (edge.score === known.score && edge.out && !known.out)) best.set(key, edge)
  }
  for (const edge of world.edges.get(id) ?? []) add(edge)
  for (const manual of overlay.manual) {
    if (manual.a === id) add({ other: manual.b, type: 'manual', score: 1, out: true })
    else if (manual.b === id) add({ other: manual.a, type: 'manual', score: 1, out: true })
  }
  for (const capture of overlay.captures.values()) {
    if (!capture.from) continue
    const from = address(capture.from)?.id
    if (!from || from === capture.item) continue
    if (capture.item === id) add({ other: from, type: 'came_from', score: 1, out: false })
    else if (from === id) add({ other: capture.item, type: 'came_from', score: 1, out: true })
  }
  return [...best.values()]
}

export function connectionsOf(world: World, overlay: Overlay, id: string, most = perType): Group[] {
  const edges = edgesOf(world, overlay, id)
  const groups: Group[] = []
  for (const type of connectionTypes) {
    const mine = edges.filter((edge) => edge.type === type).sort(byScore)
    if (mine.length > 0) groups.push({ type, edges: mine.slice(0, most), total: mine.length })
  }
  return groups
}

export function secondHop(world: World, overlay: Overlay, id: string, first: Group[], most = 3): Hop[] {
  const near = new Set<string>([id])
  for (const group of first) for (const edge of group.edges) near.add(edge.other)
  const hops: Hop[] = []
  const seen = new Set<string>()
  for (const from of near) {
    if (from === id) continue
    const edges = edgesOf(world, overlay, from)
      .filter((edge) => !near.has(edge.other))
      .sort(byScore)
      .slice(0, most)
    for (const edge of edges) {
      const key = pairKey(from, edge.other, edge.type)
      if (seen.has(key)) continue
      seen.add(key)
      hops.push({ from, other: edge.other, type: edge.type, score: edge.score })
    }
  }
  return hops
}

function byScore(left: Edge, right: Edge): number {
  return right.score - left.score || (left.other < right.other ? -1 : 1)
}
