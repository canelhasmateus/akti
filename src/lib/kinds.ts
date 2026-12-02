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

export const chooserKinds: readonly { kind: Kind; key: string }[] = [
  { kind: 'Queue', key: 'q' },
  { kind: 'Done', key: 'd' },
  { kind: 'Good', key: 'g' },
  { kind: 'Premium', key: 'p' },
  { kind: 'Bad', key: 'b' },
  { kind: 'History', key: 'h' },
  { kind: 'Revisit', key: 'r' },
  { kind: 'Tool', key: 't' },
  { kind: 'Wrote', key: 'w' }
]
