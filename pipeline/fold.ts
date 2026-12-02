import type { DuckDBConnection } from '@duckdb/node-api'
import type { AktiEvent } from '../src/lib/events'
import { dismissedPairs, eventConnections, eventRows, lastLine, type Skipped } from './events'
import type { ParsedLog } from './log'
import { all, buildTables, dropConnections, fill, quote, replaceConnections, writeTables } from './tables'

export type Folded = {
  read: number
  captureRows: number
  statusRows: number
  manualConnections: number
  cameFromConnections: number
  dismissedConnections: number
  skipped: Skipped[]
}

export async function importTables(connection: DuckDBConnection, directory: string, parsed: ParsedLog, events: AktiEvent[]): Promise<Folded> {
  const extra = eventRows(events, parsed.rows, Math.max(lastLine(parsed.rows), lastLine(parsed.rejects)))
  await buildTables(connection, { rows: [...parsed.rows, ...extra.rows], rejects: parsed.rejects })
  await writeTables(connection, directory)

  const items = await all(connection, 'select id from items')
  const links = eventConnections(events, new Set(items.map((item) => String(item.id))))
  await fill(connection, 'event_connections', [['a', 'varchar'], ['b', 'varchar'], ['type', 'varchar'], ['score', 'double']], links.map((link) => [link.a, link.b, link.type, link.score]))
  for (const type of ['manual', 'came_from']) {
    await replaceConnections(connection, directory, type, `select a, b, type, score::float as score from event_connections where type = ${quote(type)}`)
  }

  return {
    read: events.length,
    captureRows: extra.captures,
    statusRows: extra.statuses,
    manualConnections: links.filter((link) => link.type === 'manual').length,
    cameFromConnections: links.filter((link) => link.type === 'came_from').length,
    dismissedConnections: await dropConnections(connection, directory, dismissedPairs(events)),
    skipped: extra.skipped
  }
}
