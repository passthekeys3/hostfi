// Builds the docs search index from the finished pages.
// Next puts them in .next/server/app, or on Vercel (16.5 and later) in a folder with a generated name.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const routeCache = '.next/server/route-cache/APP_PAGE'
const folders = ['.next/server/app']
if (existsSync(routeCache)) {
  for (const name of readdirSync(routeCache)) folders.push(join(routeCache, name, '$'))
}

const site = folders.find((folder) => existsSync(join(folder, 'docs.html')))
if (!site) {
  console.error('No built docs pages found, so search cannot be built. Looked in:', folders)
  process.exit(1)
}

execFileSync('pagefind', ['--site', site, '--output-path', 'public/_pagefind'], { stdio: 'inherit' })
