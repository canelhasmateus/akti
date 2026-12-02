import { existsSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import type { DuckDBConnection } from '@duckdb/node-api'
import type { ParsedLog } from './log'

export type Rules = {
  placeholderRows: number
  windowMinutes: number
}

export type Summary = {
  rows: number
  placeholderRows: number
  realRows: number
  items: number
  itemsWithRealTimestamp: number
  statuses: Record<string, number>
  timeConnections: number
  itemsWithTimeConnection: number
}

export const rules: Rules = { placeholderRows: 20, windowMinutes: 30 }

export async function buildTables(connection: DuckDBConnection, parsed: ParsedLog, chosen: Rules = rules): Promise<void> {
  await loadLog(connection, parsed)
  const window = chosen.windowMinutes * 60

  await connection.run(`
    create or replace table stamps as
    select line, at_text::timestamp as ts, kind, url, host, id from log
  `)
  await connection.run(`
    create or replace table placeholders as
    select ts from stamps group by ts having count(*) > ${chosen.placeholderRows}
  `)
  await connection.run(`
    create or replace table history as
    select id, ts, kind, ts in (select ts from placeholders) as placeholder, line, url, host
    from stamps
    where id is not null
    order by line
  `)
  await connection.run(`
    create or replace table items as
    with latest as (
      select id, url, host, kind, ts, placeholder
      from history
      qualify row_number() over (partition by id order by ts desc, line desc) = 1
    ),
    totals as (
      select id, min(ts) filter (not placeholder) as saved_at, count(*)::integer as saves
      from history
      group by id
    )
    select
      latest.id,
      latest.url,
      latest.host,
      latest.kind as status,
      totals.saved_at,
      case when latest.placeholder then null else latest.ts end as status_at,
      totals.saves
    from latest join totals using (id)
    order by latest.id
  `)
  await connection.run(`
    create or replace table time_connections as
    select
      earlier.id as a,
      later.id as b,
      'time' as type,
      (1 - min(abs(epoch(later.ts) - epoch(earlier.ts))) / ${window})::float as score
    from history earlier
    join history later
      on earlier.id < later.id
      and later.ts between earlier.ts - interval ${window} second and earlier.ts + interval ${window} second
    where not earlier.placeholder and not later.placeholder
    group by earlier.id, later.id
    order by a, b
  `)
}

export async function writeTables(connection: DuckDBConnection, directory: string): Promise<void> {
  await writeParquet(connection, 'select id, url, host, status, saved_at, status_at, saves from items order by id', join(directory, 'items.parquet'))
  await writeParquet(connection, 'select id, ts, kind, placeholder, line from history order by line', join(directory, 'history.parquet'))
  await replaceConnections(connection, directory, 'time', 'select a, b, type, score from time_connections')
}

export async function replaceConnections(connection: DuckDBConnection, directory: string, type: string, select: string): Promise<void> {
  const path = join(directory, 'connections.parquet')
  const kept = existsSync(path)
    ? `select a, b, type, score from read_parquet(${quote(path)}) where type <> ${quote(type)}`
    : 'select null::varchar as a, null::varchar as b, null::varchar as type, null::float as score where false'
  await writeParquet(connection, `select a, b, type, score from (${kept} union all ${select}) order by type, a, b`, path)
}

export async function dropConnections(connection: DuckDBConnection, directory: string, pairs: { a: string; b: string; type: string }[]): Promise<number> {
  const path = join(directory, 'connections.parquet')
  if (pairs.length === 0 || !existsSync(path)) return 0
  await fill(connection, 'dismissed', [['a', 'varchar'], ['b', 'varchar'], ['type', 'varchar']], pairs.map((pair) => [pair.a, pair.b, pair.type]))
  const gone = `exists (select 1 from dismissed where dismissed.type = found.type and dismissed.a = least(found.a, found.b) and dismissed.b = greatest(found.a, found.b))`
  const counted = await all(connection, `select count(*)::integer as dropped from read_parquet(${quote(path)}) found where ${gone}`)
  await writeParquet(connection, `select a, b, type, score from read_parquet(${quote(path)}) found where not ${gone} order by type, a, b`, path)
  return Number(counted[0].dropped)
}

export async function summarise(connection: DuckDBConnection): Promise<Summary> {
  const counts = await one(
    connection,
    `select
      (select count(*) from history)::integer as rows,
      (select count(*) from history where placeholder)::integer as placeholder_rows,
      (select count(*) from items)::integer as items,
      (select count(*) from items where saved_at is not null)::integer as items_with_real_timestamp,
      (select count(*) from time_connections)::integer as time_connections,
      (select count(*) from (select a from time_connections union select b from time_connections))::integer as items_with_time_connection`
  )
  const statuses = await all(connection, 'select status, count(*)::integer as items from items group by status order by items desc, status')
  return {
    rows: Number(counts.rows),
    placeholderRows: Number(counts.placeholder_rows),
    realRows: Number(counts.rows) - Number(counts.placeholder_rows),
    items: Number(counts.items),
    itemsWithRealTimestamp: Number(counts.items_with_real_timestamp),
    statuses: Object.fromEntries(statuses.map((row) => [String(row.status), Number(row.items)])),
    timeConnections: Number(counts.time_connections),
    itemsWithTimeConnection: Number(counts.items_with_time_connection)
  }
}

export async function all(connection: DuckDBConnection, sql: string): Promise<Record<string, unknown>[]> {
  const reader = await connection.runAndReadAll(sql)
  return reader.getRowObjectsJson() as Record<string, unknown>[]
}

export function quote(text: string): string {
  return "'" + text.replaceAll("'", "''") + "'"
}

export async function fill(
  connection: DuckDBConnection,
  table: string,
  columns: [string, 'varchar' | 'double' | 'integer'][],
  rows: (string | number | null | undefined)[][]
): Promise<void> {
  await connection.run(`create or replace table ${table} (${columns.map(([name, type]) => `"${name}" ${type}`).join(', ')})`)
  const appender = await connection.createAppender(table)
  for (const row of rows) {
    columns.forEach(([, type], index) => {
      const value = row[index]
      if (value === null || value === undefined) appender.appendNull()
      else if (type === 'varchar') appender.appendVarchar(String(value))
      else if (type === 'integer') appender.appendInteger(Number(value))
      else appender.appendDouble(Number(value))
    })
    appender.endRow()
  }
  appender.closeSync()
}

async function one(connection: DuckDBConnection, sql: string): Promise<Record<string, unknown>> {
  return (await all(connection, sql))[0]
}

export async function writeParquet(connection: DuckDBConnection, select: string, path: string): Promise<void> {
  const partial = path + '.partial'
  await connection.run(`copy (${select}) to ${quote(partial)} (format parquet, compression snappy)`)
  renameSync(partial, path)
}

async function loadLog(connection: DuckDBConnection, parsed: ParsedLog): Promise<void> {
  await connection.run(`
    create or replace table log (
      line integer, at_text varchar, kind varchar, url varchar, host varchar, id varchar, key varchar
    )
  `)
  const appender = await connection.createAppender('log')
  for (const row of parsed.rows) {
    appender.appendInteger(row.line)
    appender.appendVarchar(row.at)
    appender.appendVarchar(row.kind)
    appender.appendVarchar(row.url)
    appender.appendVarchar(row.host)
    appender.appendVarchar(row.id)
    appender.appendVarchar(row.key)
    appender.endRow()
  }
  for (const reject of parsed.rejects) {
    if (!reject.at) continue
    appender.appendInteger(reject.line)
    appender.appendVarchar(reject.at)
    appender.appendNull()
    appender.appendNull()
    appender.appendNull()
    appender.appendNull()
    appender.appendNull()
    appender.endRow()
  }
  appender.closeSync()

  const clashes = await all(connection, 'select id from log where id is not null group by id having count(distinct key) > 1')
  if (clashes.length > 0) {
    throw new Error('two urls share an id: ' + clashes.map((row) => row.id).join(', '))
  }
}
