import { defineConfig } from 'vitest/config'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  plugins: [svelte(), viteSingleFile()],
  test: {
    include: ['src/**/*.test.ts', 'pipeline/**/*.test.ts']
  }
})
