import { copyFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { build } from 'esbuild'
import { defineConfig, type Plugin } from 'vite'

const here = fileURLToPath(new URL('.', import.meta.url))
const source = resolve(here, 'extension')
const output = resolve(here, 'dist-extension')

function scripts(): Plugin {
  const shared = { bundle: true, minify: true, target: 'chrome120', legalComments: 'none', logLevel: 'warning' } as const
  return {
    name: 'akti-extension-scripts',
    apply: 'build',
    async closeBundle() {
      await build({ ...shared, entryPoints: [resolve(source, 'content.ts')], outfile: resolve(output, 'content.js'), format: 'iife' })
      await build({ ...shared, entryPoints: [resolve(source, 'background.ts')], outfile: resolve(output, 'background.js'), format: 'esm' })
      await copyFile(resolve(source, 'manifest.json'), resolve(output, 'manifest.json'))
      // Written last: an unpacked install reloads itself when this changes (see devReload in background.ts).
      await writeFile(resolve(output, 'build.json'), JSON.stringify({ build: String(Date.now()) }))
    }
  }
}

export default defineConfig({
  root: source,
  base: './',
  publicDir: false,
  plugins: [svelte({ configFile: resolve(here, 'svelte.config.js') }), scripts()],
  build: {
    outDir: output,
    emptyOutDir: true,
    target: 'chrome120',
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: {
        newtab: resolve(source, 'newtab.html'),
        options: resolve(source, 'options.html'),
        'chooser-demo': resolve(source, 'chooser-demo.html')
      }
    }
  }
})
