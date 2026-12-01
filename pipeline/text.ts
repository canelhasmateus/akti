export const maxText = 100_000

const dull = new Set(['www', 'com', 'org', 'net', 'io', 'html', 'htm', 'php', 'aspx', 'index', 'http', 'https'])

export function tidy(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function wordCount(text: string): number {
  return text.match(/\S+/g)?.length ?? 0
}

export function excerptOf(text: string, size = 320): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= size) return flat
  const cut = flat.slice(0, size)
  const space = cut.lastIndexOf(' ')
  return (space > size / 2 ? cut.slice(0, space) : cut) + '…'
}

export function urlWords(url: string): string {
  let readable = url
  try {
    readable = decodeURIComponent(url)
  } catch {
    readable = url
  }
  return readable
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 1 && !/^\d+$/.test(word) && !dull.has(word.toLowerCase()))
    .join(' ')
}
