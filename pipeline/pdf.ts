import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export type PdfText = {
  text: string
  title?: string
  created?: string
  modified?: string
  pages?: number
}

const maxPages = 100

export async function pdfText(body: Uint8Array): Promise<PdfText | { error: string }> {
  const directory = mkdtempSync(join(tmpdir(), 'akti-pdf-'))
  const file = join(directory, 'page.pdf')
  try {
    writeFileSync(file, body)
    const text = await run('pdftotext', ['-l', String(maxPages), '-enc', 'UTF-8', file, '-'])
    const info = await run('pdfinfo', ['-isodates', file]).catch(() => '')
    return { text, ...readPdfInfo(info) }
  } catch (error) {
    return { error: 'pdftotext: ' + (error instanceof Error ? error.message.split('\n')[0] : String(error)) }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

export function readPdfInfo(output: string): Omit<PdfText, 'text'> {
  const fields = new Map<string, string>()
  for (const line of output.split('\n')) {
    const cut = line.indexOf(':')
    if (cut > 0) fields.set(line.slice(0, cut).trim(), line.slice(cut + 1).trim())
  }
  const pages = Number(fields.get('Pages'))
  return {
    title: fields.get('Title') || undefined,
    created: fields.get('CreationDate') || undefined,
    modified: fields.get('ModDate') || undefined,
    pages: Number.isFinite(pages) && pages > 0 ? pages : undefined
  }
}

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 120_000, maxBuffer: 200_000_000 }, (error, stdout) => {
      if (error) reject(error)
      else resolve(stdout)
    })
  })
}
