import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DuckDBInstance } from '@duckdb/node-api'
import { readEvents } from './events'
import { importTables } from './fold'
import { parseLog } from './log'
import { dataDir, logPath } from './paths'
import { rules, summarise } from './tables'

const parsed = parseLog(readFileSync(logPath, 'utf8'))
const instance = await DuckDBInstance.create(':memory:')
const connection = await instance.connect()

mkdirSync(dataDir, { recursive: true })
const { skipped, ...folded } = await importTables(connection, dataDir, parsed, readEvents(dataDir))

const report = {
  log: logPath,
  rules,
  ...(await summarise(connection)),
  events: { ...folded, skipped: skipped.length },
  rejected: parsed.rejects.length,
  rejects: parsed.rejects,
  skippedEvents: skipped
}
writeFileSync(join(dataDir, 'import.json'), JSON.stringify(report, null, 2) + '\n')

const { rejects, skippedEvents, ...counts } = report
console.log(JSON.stringify(counts, null, 2))
for (const reject of rejects) {
  console.log(`skipped line ${reject.line} (${reject.reason}): ${reject.text}`)
}
for (const event of skippedEvents) {
  console.log(`skipped ${event.type} event ${event.event} (${event.reason})`)
}
