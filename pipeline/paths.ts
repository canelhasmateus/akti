import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

export const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
export const dataDir = resolve(root, '.data')
export const cacheDir = resolve(root, '.cache')
export const logPath = process.env.AKTI_LOG ?? resolve(root, '../gnosis/limni/vault/articles.tsv')
