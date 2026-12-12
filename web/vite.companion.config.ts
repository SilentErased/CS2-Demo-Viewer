import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: '../backend/internal/site/dist',
    emptyOutDir: false,
    rollupOptions: { input: resolve(import.meta.dirname, 'replay.html') }
  }
})
