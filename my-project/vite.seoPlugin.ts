import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import { applySeoHtml } from './seo/html'
import type { PublicPageId } from './seo/site'

const ROUTE_PAGES: { id: PublicPageId; dir: string }[] = [
  { id: 'pricing', dir: 'pricing' },
  { id: 'organizations', dir: 'organizations' },
  { id: 'privacy', dir: 'privacy' },
  { id: 'support', dir: 'support' },
]

export function seoHtmlPlugin(): Plugin {
  let outDir = ''

  return {
    name: 'padder-seo-html',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return applySeoHtml(html, 'home')
      },
    },
    closeBundle() {
      const indexPath = path.join(outDir, 'index.html')
      if (!fs.existsSync(indexPath)) return
      const built = fs.readFileSync(indexPath, 'utf8')
      for (const route of ROUTE_PAGES) {
        const html = applySeoHtml(built, route.id)
        const dir = path.join(outDir, route.dir)
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'index.html'), html)
        fs.writeFileSync(path.join(outDir, `${route.dir}.html`), html)
      }
    },
  }
}
