import { resolve } from 'node:path'
import { dataDir, root } from '../pipeline/paths'
import { fileStore } from './store'
import { server } from './node'

const port = Number(process.env.PORT ?? 4180)
server({ store: fileStore(dataDir), login: false }, dataDir, resolve(root, 'dist')).listen(port, '127.0.0.1', () =>
  console.log(`akti on http://127.0.0.1:${port} (data ${dataDir})`)
)
