import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'

export class Shelf<T> {
  private readonly ending: string

  constructor(
    private readonly directory: string,
    private readonly zipped = false
  ) {
    mkdirSync(directory, { recursive: true })
    this.ending = zipped ? '.json.gz' : '.json'
  }

  has(id: string): boolean {
    return existsSync(this.path(id))
  }

  read(id: string): T | undefined {
    if (!this.has(id)) return undefined
    try {
      const bytes = readFileSync(this.path(id))
      return JSON.parse((this.zipped ? gunzipSync(bytes) : bytes).toString('utf8')) as T
    } catch {
      this.remove(id)
      return undefined
    }
  }

  write(id: string, value: T): void {
    const text = JSON.stringify(value)
    const partial = this.path(id) + '.partial'
    writeFileSync(partial, this.zipped ? gzipSync(text) : text)
    renameSync(partial, this.path(id))
  }

  remove(id: string): void {
    rmSync(this.path(id), { force: true })
  }

  ids(): string[] {
    return readdirSync(this.directory)
      .filter((name) => name.endsWith(this.ending))
      .map((name) => name.slice(0, -this.ending.length))
  }

  private path(id: string): string {
    return join(this.directory, id + this.ending)
  }
}
