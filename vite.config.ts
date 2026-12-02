import { defineConfig } from 'vitest/config'
import { svelte } from '@sveltejs/vite-plugin-svelte'

const local = 'http://127.0.0.1:4180'

export default defineConfig({
  plugins: [svelte()],
  build: { rollupOptions: { input: { index: 'index.html', login: 'login.html' } } },
  server: { proxy: { '/api': local, '/data': local } },
  test: {
    include: ['src/**/*.test.ts', 'pipeline/**/*.test.ts', 'api/**/*.test.ts', 'extension/**/*.test.ts']
  }
})
