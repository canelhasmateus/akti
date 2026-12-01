export const kinds = [
  'Queue',
  'History',
  'Tool',
  'Explore',
  'Good',
  'Done',
  'Bad',
  'Revisit',
  'Premium',
  'Bookmark',
  'Utility',
  'Resource',
  'Wrote'
] as const

export type Kind = (typeof kinds)[number]

export const readKinds: readonly Kind[] = ['Done', 'Good', 'Premium', 'History', 'Wrote', 'Bad']

const byLowerCase = new Map<string, Kind>(kinds.map((kind) => [kind.toLowerCase(), kind]))

export function toKind(text: string): Kind | undefined {
  return byLowerCase.get(text.trim().toLowerCase())
}

export function isRead(kind: Kind): boolean {
  return readKinds.includes(kind)
}
