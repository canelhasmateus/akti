import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DuckDBInstance } from '@duckdb/node-api'
import { youtubeVideo } from '../src/lib/url'
import { Shelf } from './cache'
import { withCaptures } from './captured'
import { readCapture } from './events'
import { Breaker, fetchItem, type Deps, type Raw, type Subject } from './fetch'
import { gate, gates, pool } from './pace'
import { pageVersion, toPage, type Page } from './page'
import { cacheDir, dataDir } from './paths'
import { pdfText } from './pdf'
import { sampleIds } from './sample'
import { writeSnapshot, type Waiting } from './snapshot'
import { all, quote } from './tables'
import { dayOfSnapshot, earliest } from './wayback'
import { archiveAware } from './web'
import { videoInfo } from './youtube'

type Earliest = { timestamp?: string }

const args = process.argv.slice(2)
const everything = args.includes('--all')
const retryFailed = args.includes('--retry-failed')
const retryPending = args.includes('--retry-pending')
const offline = args.includes('--offline')
const fetchOnly = args.includes('--fetch-only')
const sizeArg = args.indexOf('--sample')
const sampleSize = sizeArg >= 0 ? Number(args[sizeArg + 1]) : 500
const gapArg = args.indexOf('--wayback-gap')
const waybackGap = gapArg >= 0 ? Number(args[gapArg + 1]) : 4000
const slow = gapArg >= 0

const raws = new Shelf<Raw>(join(cacheDir, 'raw'), true)
const pages = new Shelf<Page>(join(cacheDir, 'pages'), true)
const pendings = new Shelf<Waiting>(join(cacheDir, 'pending'))
const earliests = new Shelf<Earliest>(join(cacheDir, 'earliest'))

const instance = await DuckDBInstance.create(':memory:')
const connection = await instance.connect()
const rows = await all(connection, `select id, url, saved_at::varchar as saved_at from read_parquet(${quote(join(dataDir, 'items.parquet'))}) order by id`)
const items = rows.map((row) => ({
  id: String(row.id),
  url: String(row.url),
  savedDay: row.saved_at ? String(row.saved_at).slice(0, 10) : undefined
}))
const chosen = new Set(everything ? items.map((item) => item.id) : sampleIds(items.map((item) => ({ id: item.id, real: item.savedDay !== undefined })), sampleSize))
const subjects = items.filter((item) => chosen.has(item.id))

const wayback = new Breaker(slow ? 40 : 6)
const youtube = new Breaker(3)
const deps: Deps = {
  get: archiveAware,
  videoInfo,
  pdfText,
  now: () => new Date(),
  hostGate: gates(1000),
  waybackGate: gate(() => wayback.gap(waybackGap, slow ? 600_000 : 120_000)),
  youtubeGate: gate(() => youtube.gap(2500, 60_000)),
  wayback,
  youtube
}

let done = 0
const tally = { cached: 0, fetched: 0, failed: 0, pending: 0, waiting: 0 }

async function settle(subject: Subject): Promise<void> {
  let raw = raws.read(subject.id)
  if (raw?.failed && retryFailed) raw = undefined
  if (raw) tally.cached++
  if (!raw && !offline) {
    const waiting = pendings.read(subject.id)
    if (waiting && !retryPending && Date.parse(waiting.retryAt) > Date.now()) {
      tally.waiting++
    } else {
      const outcome = await fetchItem(subject, deps).catch((error) => ({ pending: 'crash: ' + String(error), waitMs: 3_600_000 }))
      if ('raw' in outcome) {
        raw = outcome.raw
        raws.write(subject.id, raw)
        pendings.remove(subject.id)
        if (raw.failed) tally.failed++
        else tally.fetched++
      } else {
        pendings.write(subject.id, { id: subject.id, reason: outcome.pending, retryAt: new Date(Date.now() + outcome.waitMs).toISOString() })
        tally.pending++
      }
    }
  }
  if (raw) await derive(subject, raw)
  done++
  if (done % 25 === 0 || done === subjects.length) console.log(`${done}/${subjects.length} ${JSON.stringify(tally)}`)
}

async function derive(subject: Subject, raw: Raw): Promise<void> {
  const known = pages.read(subject.id)
  const fresh = known?.version === pageVersion && known.fetchedAt === raw.fetchedAt
  const datable = !raw.failed && raw.kind !== 'youtube_video'
  if (fresh && (known.published || !datable || earliests.has(subject.id) || offline)) return

  let page = toPage(raw)
  if (!page.published && datable) {
    if (!earliests.has(subject.id) && !offline && !deps.wayback.open) {
      const lookup = await deps.waybackGate(() => earliest(deps.get, subject.url))
      if ('error' in lookup) deps.wayback.fail(lookup.error)
      else {
        deps.wayback.ok()
        earliests.write(subject.id, 'found' in lookup ? { timestamp: lookup.found } : {})
      }
    }
    const timestamp = earliests.read(subject.id)?.timestamp
    if (timestamp) page = { ...page, published: dayOfSnapshot(timestamp), publishedSource: 'wayback' }
  }
  pages.write(subject.id, page)
}

const videos = subjects.filter((subject) => youtubeVideo(new URL(subject.url)))
const others = subjects.filter((subject) => !youtubeVideo(new URL(subject.url)))
console.log(`ingest: ${subjects.length} items, ${videos.length} videos`)
await Promise.all([pool(others, 8, settle), pool(videos, 1, settle)])
if (fetchOnly) {
  console.log(JSON.stringify({ at: new Date().toISOString(), asked: subjects.length, run: tally, pages: pages.ids().length, pending: pendings.ids().length }))
  process.exit(0)
}

const havePages: Page[] = []
for (const id of pages.ids()) {
  const page = pages.read(id)
  if (page) havePages.push(page)
}
const pageIds = new Set(havePages.map((page) => page.id))
const waiting = pendings.ids().map((id) => pendings.read(id)).filter((wait): wait is Waiting => wait !== undefined && !pageIds.has(wait.id))
const known = new Set(items.map((item) => item.id))
const captured = withCaptures(
  items,
  havePages.filter((page) => known.has(page.id)),
  waiting.filter((wait) => known.has(wait.id)),
  (id) => readCapture(dataDir, id)
)
const live = captured.pages.sort((one, other) => (one.id < other.id ? -1 : 1))

mkdirSync(dataDir, { recursive: true })
const counts = await writeSnapshot(connection, dataDir, live, captured.waiting, known)

const by = (key: (page: Page) => string | undefined) => {
  const found: Record<string, number> = {}
  for (const page of live) {
    const name = key(page) ?? 'none'
    found[name] = (found[name] ?? 0) + 1
  }
  return found
}
const report = {
  at: new Date().toISOString(),
  asked: subjects.length,
  run: tally,
  ...counts,
  capturedTexts: captured.texts,
  kinds: by((page) => page.kind),
  via: by((page) => page.via),
  textSources: by((page) => page.textSource),
  publishedSources: by((page) => page.publishedSource),
  failures: by((page) => (page.state === 'failed' ? page.reason?.replace(/\d{5,}|https?:\S+/g, '…').slice(0, 60) : undefined)),
  paused: { wayback: deps.wayback.open ? deps.wayback.reason : undefined, youtube: deps.youtube.open ? deps.youtube.reason : undefined }
}
writeFileSync(join(dataDir, 'ingest.json'), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report, null, 2))
