import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DuckDBInstance } from '@duckdb/node-api'
import { parseLog } from './log'
import { dataDir, logPath } from './paths'
import { buildTables, rules, summarise, writeTables } from './tables'

const parsed = parseLog(readFileSync(logPath, 'utf8'))
const instance = await DuckDBInstance.create(':memory:')
const connection = await instance.connect()

await buildTables(connection, parsed)
mkdirSync(dataDir, { recursive: true })
await writeTables(connection, dataDir)

const report = {
  log: logPath,
  rules,
  ...(await summarise(connection)),
  rejected: parsed.rejects.length,
  rejects: parsed.rejects
}
writeFileSync(join(dataDir, 'import.json'), JSON.stringify(report, null, 2) + '\n')

const { rejects, ...counts } = report
console.log(JSON.stringify(counts, null, 2))
for (const reject of rejects) {
  console.log(`skipped line ${reject.line} (${reject.reason}): ${reject.text}`)
}
