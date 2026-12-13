import { readFile } from 'node:fs/promises'
import type { Hono } from 'hono'
import type { Env } from './context.js'

const assets = new Map<string, string>([
  ['/icon.svg', 'image/svg+xml'],
  ['/', 'text/html'], ['/app.js', 'text/javascript'], ['/style.css', 'text/css'], ['/details.css', 'text/css'], ['/schedule.css', 'text/css'],
])

// Match only published URLs, independent of the host filesystem's case rules.
export function registerAssets(app: Hono<Env>) {
  for (const [path, type] of assets) {
    const file = new URL('../web/' + (path === '/' ? 'index.html' : path.slice(1)), import.meta.url)
    app.get(path, async c => {
      const contents = await readFile(file)
      return c.body(contents, 200, {'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-cache'})
    })
  }
}
