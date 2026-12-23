import { defineConfig } from 'vite'
import { resolve } from 'node:path'

export default defineConfig({
  build: {
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        portal: resolve(__dirname, 'portal/index.html'),
        portal2: resolve(__dirname, 'portal2/index.html'),
        portal3: resolve(__dirname, 'portal3/index.html'),
        portal4: resolve(__dirname, 'portal4/index.html'),
        portal5: resolve(__dirname, 'portal5/index.html'),
      },
    },
  },
})
