export type Point = [number, number]

const stop = new Set(
  ('the and for with from that this your you are how why what when can use using into not all its our has have was will one two new more than ' +
    'part via about get out but who their they them his her over under vs introduction intro guide tutorial video talk blog post github home page ' +
    'www com org pdf youtube medium part episode lecture chapter best top way ways things make made making work works does did doing just like ' +
    'towardsdatascience watch towards science engineering first last need know should could would there here were been being every most some any ' +
    'redirect redirecting moved found error denied forbidden attention required moment loading untitled login sign welcome index')
    .split(' ')
)

export function mulberry(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

export function kmeans(points: Point[], count: number, random: () => number, rounds = 40): { centres: Point[]; assign: number[] } {
  const k = Math.min(count, points.length)
  const centres: Point[] = [points[Math.floor(random() * points.length)]]
  const near = points.map((point) => distance2(point, centres[0]))
  while (centres.length < k) {
    const total = near.reduce((sum, value) => sum + value, 0)
    let target = random() * total
    let pick = 0
    while (pick < points.length - 1 && target > near[pick]) target -= near[pick++]
    centres.push(points[pick])
    points.forEach((point, index) => (near[index] = Math.min(near[index], distance2(point, points[pick]))))
  }
  let assign = points.map((point) => closest(point, centres))
  for (let round = 0; round < rounds; round++) {
    const sums = centres.map(() => [0, 0, 0])
    points.forEach((point, index) => {
      const sum = sums[assign[index]]
      sum[0] += point[0]
      sum[1] += point[1]
      sum[2]++
    })
    sums.forEach((sum, index) => {
      if (sum[2] > 0) centres[index] = [sum[0] / sum[2], sum[1] / sum[2]]
    })
    const next = points.map((point) => closest(point, centres))
    const moved = next.some((region, index) => region !== assign[index])
    assign = next
    if (!moved) break
  }
  return { centres, assign }
}

export function closest(point: Point, centres: Point[]): number {
  let best = 0
  for (let index = 1; index < centres.length; index++) {
    if (distance2(point, centres[index]) < distance2(point, centres[best])) best = index
  }
  return best
}

export function placeBeside(neighbours: { point: Point; score: number }[], jitter: Point): Point {
  const total = neighbours.reduce((sum, neighbour) => sum + Math.max(neighbour.score, 0.01), 0)
  const centre: Point = [0, 0]
  for (const neighbour of neighbours) {
    const weight = Math.max(neighbour.score, 0.01) / total
    centre[0] += neighbour.point[0] * weight
    centre[1] += neighbour.point[1] * weight
  }
  const spread = neighbours.reduce((sum, neighbour) => sum + Math.sqrt(distance2(neighbour.point, centre)), 0) / neighbours.length
  const reach = spread * 0.3 + 8
  return [centre[0] + jitter[0] * reach, centre[1] + jitter[1] * reach]
}

// Titles of pages that failed to load say nothing about the topic.
const junkTitle = /^(redirect|redirecting|moved|301|302|404|not found|page not found|access denied|just a moment|attention required|error|untitled|loading|sign in|log in)\b/i

/** Names each region by the words its titles share and other regions lack. Labels are unique, and never pair a word with its own variant. */
export function regionLabels(titles: string[][], most = 2): string[] {
  const clean = titles.map((group) => group.filter((title) => !junkTitle.test(title.trim())))
  const counts = clean.map((group) => {
    const count = new Map<string, number>()
    for (const title of group) for (const word of new Set(wordsOf(title))) count.set(word, (count.get(word) ?? 0) + 1)
    return count
  })
  const everywhere = new Map<string, number>()
  for (const count of counts) for (const [word, uses] of count) everywhere.set(word, (everywhere.get(word) ?? 0) + uses)
  const total = clean.reduce((sum, group) => sum + group.length, 0)
  const ranked = counts.map((count, index) => {
    const size = clean[index].length
    const least = size > 3 ? 2 : 1
    return [...count.entries()]
      .filter(([, uses]) => uses >= least)
      .map(([word, uses]) => [word, uses * Math.log(uses / size / (everywhere.get(word)! / total))] as const)
      .filter(([, score]) => score > 0)
      .sort((one, other) => other[1] - one[1] || (one[0] < other[0] ? -1 : 1))
      .map(([word]) => word)
  })
  const used = new Set<string>()
  const labels = new Array<string>(titles.length).fill('')
  // Bigger regions choose first, so they get the most telling words.
  const order = clean.map((group, index) => ({ index, size: group.length })).sort((one, other) => other.size - one.size || one.index - other.index)
  for (const { index } of order) {
    const words = ranked[index]
    const picked: string[] = []
    for (const word of words) {
      if (picked.length === most) break
      if (picked.some((other) => sameStem(other, word))) continue
      const trial = [...picked, word]
      if (trial.length === most && used.has([...trial].sort().join('|'))) continue
      picked.push(word)
    }
    if (picked.length === 0) continue
    used.add([...picked].sort().join('|'))
    labels[index] = picked.join(' · ')
  }
  return labels
}

function sameStem(one: string, other: string): boolean {
  const length = Math.min(one.length, other.length, 4)
  return length >= 4 && one.slice(0, length) === other.slice(0, length)
}

function wordsOf(title: string): string[] {
  return (title.toLowerCase().match(/\p{L}[\p{L}\p{N}+#-]{2,}/gu) ?? []).filter((word) => !stop.has(word))
}

function distance2(one: Point, other: Point): number {
  return (one[0] - other[0]) ** 2 + (one[1] - other[1]) ** 2
}
