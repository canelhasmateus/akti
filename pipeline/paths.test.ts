import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

async function paths(env: Record<string, string>) {
  vi.resetModules()
  for (const name of ['AKTI_DATA', 'AKTI_CACHE']) vi.stubEnv(name, env[name] ?? '')
  return import('./paths')
}

afterEach(() => vi.unstubAllEnvs())

describe('paths', () => {
  it('keeps data and cache inside the repo by default', async () => {
    const found = await paths({})

    expect(found.dataDir).toBe(resolve(found.root, '.data'))
    expect(found.cacheDir).toBe(resolve(found.root, '.cache'))
  })

  it('takes the data and cache directories from the environment', async () => {
    const found = await paths({ AKTI_DATA: '/tmp/akti-probe/data', AKTI_CACHE: '/tmp/akti-probe/cache' })

    expect(found.dataDir).toBe('/tmp/akti-probe/data')
    expect(found.cacheDir).toBe('/tmp/akti-probe/cache')
  })
})
