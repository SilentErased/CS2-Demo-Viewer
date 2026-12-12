import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'

const companion = 'http://localhost:38472'

export default defineConfig({
  plugins: [react(), tailwind()],
  build: { outDir: '../backend/internal/site/dist', emptyOutDir: true },
  server: {
    host: 'localhost',
    proxy: Object.fromEntries(['/health', '/api', '/map_assets', '/match', '/setup-3d', '/assets', '/fonts', '/maps', '/players', '/weapons', '/viewmodels', '/effects', '/sounds', '/weapons.png', '/showcase.mp4', '/detail.png'].map((path) => [
      path,
      {
        target: companion,
        changeOrigin: true,
        ws: true,
        rewriteWsOrigin: true,
        configure(proxy) { proxy.on('proxyReq', (request) => request.setHeader('Origin', companion)) }
      }
    ]))
  }
})
