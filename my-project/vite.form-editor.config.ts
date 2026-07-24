import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** Build TipTap form-editor UI into browser-extension/ for the MV3 iframe. */
export default defineConfig({
  envDir: __dirname,
  plugins: [
    react(),
    // chrome-extension:// pages can fail to load module scripts with crossorigin.
    {
      name: 'strip-crossorigin',
      transformIndexHtml(html) {
        return html.replace(/\s+crossorigin(?:="[^"]*")?/g, '')
      },
    },
  ],
  root: path.resolve(__dirname, 'src/extension-form-editor'),
  base: './',
  build: {
    outDir: path.resolve(__dirname, 'browser-extension'),
    emptyOutDir: false,
    sourcemap: false,
    modulePreload: false,
    rollupOptions: {
      input: path.resolve(__dirname, 'src/extension-form-editor/form-editor.html'),
      output: {
        entryFileNames: 'form-editor/[name].js',
        chunkFileNames: 'form-editor/[name]-[hash].js',
        assetFileNames: 'form-editor/[name][extname]',
      },
    },
  },
})
