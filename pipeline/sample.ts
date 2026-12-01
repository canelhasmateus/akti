import { hash53 } from '../src/lib/url'

export type Candidate = {
  id: string
  real: boolean
}

export function sampleIds(candidates: Candidate[], size: number, seed = 'akti'): string[] {
  const ordered = [...candidates].sort((one, other) => hash53(seed + one.id) - hash53(seed + other.id))
  const real = ordered.filter((candidate) => candidate.real)
  const rest = ordered.filter((candidate) => !candidate.real)
  const half = Math.min(Math.ceil(size / 2), real.length)
  const picked = [...real.slice(0, half), ...rest.slice(0, size - half)]
  const missing = size - picked.length
  return [...picked, ...real.slice(half, half + missing)].map((candidate) => candidate.id)
}
