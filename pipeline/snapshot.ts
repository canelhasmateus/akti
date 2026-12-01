import { closeSync, openSync, renameSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { DuckDBConnection } from '@duckdb/node-api'
import { address } from '../src/lib/url'
import type { Page } from './page'
import { replaceConnections, writeParquet } from './tables'
import { excerptOf } from './text'

export type Waiting = {
  id: string
  reason: string
  retryAt: string
}

export type Counts = {
  fetched: number
  failed: number
  pending: number
  links: number
  textBytes: number
}

export function linkPairs(pages: Page[], known: Set<string>): [string, string][] {
  const seen = new Set<string>()
  const pairs: [string, string][] = []
  for (const page of pages) {
    for (const link of page.links) {
      const target = address(link)?.id
      if (!target || target === page.id || !known.has(target)) continue
      const pair = page.id + ' ' + target
      if (seen.has(pair)) continue
      seen.add(pair)
      pairs.push([page.id, target])
    }
  }
  return pairs
}

export async function writeSnapshot(
  connection: DuckDBConnection,
  directory: string,
  pages: Page[],
  waiting: Waiting[],
  known: Set<string>
): Promise<Counts> {
  const spans = writeTextPack(join(directory, 'text.pack'), pages)

  await connection.run(`
    create or replace table pages (
      id varchar, state varchar, reason varchar, retry_at varchar, kind varchar, via varchar, fetched_at varchar,
      title varchar, description varchar, image varchar, site varchar, lang varchar,
      published varchar, published_source varchar, words integer, text_source varchar, excerpt varchar,
      text_start bigint, text_bytes integer
    )
  `)
  const appender = await connection.createAppender('pages')
  const text = (value: string | undefined) => (value === undefined ? appender.appendNull() : appender.appendVarchar(value))
  for (const page of pages) {
    const span = spans.get(page.id)
    text(page.id)
    text(page.state)
    text(page.reason)
    text(undefined)
    text(page.kind)
    text(page.via)
    text(page.fetchedAt)
    text(page.title)
    text(page.description)
    text(page.image)
    text(page.site)
    text(page.lang)
    text(page.published)
    text(page.publishedSource)
    appender.appendInteger(page.words)
    text(page.textSource)
    text(excerptOf(page.textSource === 'summary' ? (page.description ?? '') : page.text))
    if (span) {
      appender.appendBigInt(BigInt(span.start))
      appender.appendInteger(span.bytes)
    } else {
      appender.appendNull()
      appender.appendNull()
    }
    appender.endRow()
  }
  for (const wait of waiting) {
    text(wait.id)
    text('pending')
    text(wait.reason)
    text(wait.retryAt)
    for (let column = 4; column < 19; column++) appender.appendNull()
    appender.endRow()
  }
  appender.closeSync()
  await writeParquet(
    connection,
    `select * replace (retry_at::timestamp as retry_at, fetched_at::timestamp as fetched_at, published::date as published)
     from pages order by id`,
    join(directory, 'pages.parquet')
  )

  const pairs = linkPairs(pages, known)
  await connection.run('create or replace table links (a varchar, b varchar)')
  const links = await connection.createAppender('links')
  for (const [from, to] of pairs) {
    links.appendVarchar(from)
    links.appendVarchar(to)
    links.endRow()
  }
  links.closeSync()
  await replaceConnections(connection, directory, 'link', `select a, b, 'link' as type, 1::float as score from links`)

  return {
    fetched: pages.filter((page) => page.state === 'fetched').length,
    failed: pages.filter((page) => page.state === 'failed').length,
    pending: waiting.length,
    links: pairs.length,
    textBytes: [...spans.values()].reduce((total, span) => total + span.bytes, 0)
  }
}

function writeTextPack(path: string, pages: Page[]): Map<string, { start: number; bytes: number }> {
  const spans = new Map<string, { start: number; bytes: number }>()
  const partial = path + '.partial'
  const file = openSync(partial, 'w')
  let start = 0
  for (const page of pages) {
    if (page.text === '') continue
    const zipped = gzipSync(page.text)
    writeSync(file, zipped)
    spans.set(page.id, { start, bytes: zipped.length })
    start += zipped.length
  }
  closeSync(file)
  renameSync(partial, path)
  return spans
}
