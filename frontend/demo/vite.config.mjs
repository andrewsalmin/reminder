import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// Only npm run demo loads this configuration. Never produce a demo build.
export default defineConfig(({command}) => {
  if (command !== 'serve') throw new Error('Demo is local only')
  return {
    server: {host: '127.0.0.1', port: 5173, strictPort: true},
    resolve: {alias: [
      {find: /^\.\/client$/, replacement: fileURLToPath(new URL('./client.mjs', import.meta.url))}
    ]},
    plugins: [{
      name: 'local-preview',
      transformIndexHtml: {
        order: 'pre',
        handler: html => html
          .replace(/<script src="https:\/\/telegram\.org\/[^"]+"><\/script>/, '')
          .replace('<title>', '<title>[Локально] ')
      }
    }]
  }
})
