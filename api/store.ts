import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'

export type Stored = { body: Uint8Array; etag: string }
export type When = { ifMatch?: string; ifNoneMatch?: '*' }
export type Store = {
  get(name: string): Promise<Stored | undefined>
  put(name: string, body: Uint8Array, when?: When): Promise<{ etag: string } | 'conflict'>
}

const etagOf = (body: Uint8Array) => `"${createHash('md5').update(body).digest('hex')}"`

function checks(current: Stored | undefined, when: When = {}): boolean {
  if (when.ifNoneMatch === '*' && current) return false
  if (when.ifMatch && current?.etag !== when.ifMatch) return false
  return true
}

export function memoryStore(): Store {
  const files = new Map<string, Stored>()
  return {
    async get(name) {
      return files.get(name)
    },
    async put(name, body, when) {
      if (!checks(files.get(name), when)) return 'conflict'
      const stored = { body, etag: etagOf(body) }
      files.set(name, stored)
      return { etag: stored.etag }
    }
  }
}

export function fileStore(dir: string): Store {
  let queue = Promise.resolve()
  const pathOf = (name: string) => {
    const path = resolve(dir, name)
    if (!path.startsWith(resolve(dir) + sep)) throw new Error(`bad name ${name}`)
    return path
  }
  const get = async (name: string): Promise<Stored | undefined> => {
    try {
      const body = new Uint8Array(await readFile(pathOf(name)))
      return { body, etag: etagOf(body) }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
  }
  return {
    get,
    put(name, body, when) {
      const run = queue.then(async () => {
        if (!checks(await get(name), when)) return 'conflict' as const
        const path = pathOf(name)
        await mkdir(dirname(path), { recursive: true })
        await writeFile(`${path}.tmp`, body)
        await rename(`${path}.tmp`, path)
        return { etag: etagOf(body) }
      })
      queue = run.then(() => undefined, () => undefined)
      return run
    }
  }
}

export async function s3Store(bucket: string, prefix = 'store/'): Promise<Store> {
  const s3 = await import('@aws-sdk/client-s3')
  const client = new s3.S3Client({})
  return {
    async get(name) {
      try {
        const answer = await client.send(new s3.GetObjectCommand({ Bucket: bucket, Key: prefix + name }))
        const body = await answer.Body!.transformToByteArray()
        return { body, etag: answer.ETag! }
      } catch (error) {
        if ((error as { name?: string }).name === 'NoSuchKey') return undefined
        throw error
      }
    },
    async put(name, body, when = {}) {
      try {
        const answer = await client.send(
          new s3.PutObjectCommand({ Bucket: bucket, Key: prefix + name, Body: body, IfMatch: when.ifMatch, IfNoneMatch: when.ifNoneMatch })
        )
        return { etag: answer.ETag! }
      } catch (error) {
        const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
        if (status === 412 || status === 409) return 'conflict'
        throw error
      }
    }
  }
}
