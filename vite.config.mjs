import { defineConfig } from 'vite'
import { marketApi } from './server/market.mjs'
import { handleEvents } from './server/events.mjs'

function configure(server) {
  marketApi(server)
  server.middlewares.use('/api/events', handleEvents)
}

export default defineConfig({
  build: { outDir: 'dist/client' },
  server: { host: '0.0.0.0', allowedHosts: ['terminal.local'] },
  plugins: [{
    name: 'etf-quotes',
    configureServer: configure,
    configurePreviewServer: configure,
  }],
})
