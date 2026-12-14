import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type Metafile } from 'esbuild'
import { compile as compileUtilities } from 'tailwindcss'
import ts from 'typescript'

// Do not publish a mixed set of modules when either compilation fails.
const staging = mkdtempSync('.bittern-build-')
const previous = resolve(staging, 'previous')
const output = resolve(staging, 'dist')
const glassSource = 'src/web/liquid-glass'
function compile(project: string, directory: string) {
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', project, '--outDir', directory],
    { stdio: 'inherit' })
}
try {
  compile('tsconfig.server.json', output)
  // Type-only imports follow the server's actual route graph. Keep the extra
  // compiler output (including contract tests) outside the published directory.
  const checked = resolve(staging, 'checked')
  compile('tsconfig.web.json', checked)
  cpSync(resolve(checked, 'src/web'), resolve(output, 'web'), {
    recursive: true,
    // Vendored components are delivered inside app.js.
    filter: source => source !== resolve(checked, glassSource),
  })
  const {metafile} = await build({
    metafile: true,
    entryPoints: ['src/web/app.tsx'],
    outfile: resolve(output, 'web/app.js'),
    tsconfig: 'tsconfig.web.json',
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2023',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  for (const file of Object.keys(metafile.inputs)) {
    if (file.includes('node_modules/zod/')) throw Error('Zod in browser bundle: ' + file)
    if (file.startsWith('src/') && !file.startsWith('src/web/')) {
      throw Error('Server implementation in browser bundle: ' + file)
    }
  }
  writeThirdPartyLicenses(metafile, resolve(output, 'THIRD-PARTY-LICENSES.txt'))
  cpSync('assets/icon.svg', resolve(output, 'web/icon.svg'))
  for (const file of ['index.html', 'details.css', 'schedule.css']) {
    cpSync('public/' + file, resolve(output, 'web', file))
  }
  const utilities = await buildGlassUtilities()
  writeFileSync(resolve(output, 'web/style.css'), utilities + '\n' + readFileSync('public/style.css', 'utf8'))
  if (existsSync('dist')) renameSync('dist', previous)
  try {
    renameSync(output, 'dist')
  } catch (error) {
    if (existsSync(previous)) renameSync(previous, 'dist')
    throw error
  }
} finally {
  if (!existsSync(previous) || existsSync('dist')) rmSync(staging, {recursive: true, force: true})
}

async function buildGlassUtilities() {
  const { build: css } = await compileUtilities(readFileSync('public/glass-utilities.css', 'utf8'), {
    async loadStylesheet(id) {
      const path = fileURLToPath(import.meta.resolve(id))
      return { path, base: dirname(path), content: readFileSync(path, 'utf8') }
    },
  })
  const candidates = new Set<string>()
  // Collect complete utility tokens from the copied JSX, including strings used in templates.
  function scan(node: ts.Node) {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      for (const token of node.text.split(/\s+/)) if (token) candidates.add(token)
    }
    ts.forEachChild(node, scan)
  }
  for (const file of readdirSync(glassSource).filter(name => name.endsWith('.tsx'))) {
    scan(ts.createSourceFile(file, readFileSync(resolve(glassSource, file), 'utf8'), ts.ScriptTarget.Latest))
  }
  return css([...candidates])
}

// MIT and similar licenses require their notices to travel with every copy.
// Minification drops most of them, so collect the full texts for everything
// bundled into the browser app and everything the server loads at runtime.
function writeThirdPartyLicenses(metafile: Metafile, target: string) {
  // The server loads transitive production packages too (better-auth uses kysely,
  // jose and others), so list every non-dev package from the lockfile.
  const lock: {packages: Record<string, {dev?: boolean, devOptional?: boolean}>} =
    JSON.parse(readFileSync('package-lock.json', 'utf8'))
  const packages = new Map(Object.entries(lock.packages)
    .filter(([path, info]) => path && !info.dev && !info.devOptional && existsSync(path))
    .map(([path]) => [resolve(path), path.replace(/^.*node_modules\//, '')]))
  packages.set(resolve('node_modules/tailwindcss'), 'tailwindcss')
  for (const file of Object.keys(metafile.inputs)) {
    // Use the innermost node_modules segment so nested copies are listed too.
    const match = file.match(/^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\//)
    if (match) packages.set(resolve(match[1]), match[2])
  }
  const sections = [...packages].sort(([, a], [, b]) => a.localeCompare(b)).map(([dir, name]) => {
    const pkg = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'))
    const texts = readdirSync(dir, {withFileTypes: true})
      .filter(entry => entry.isFile() && /^(?:licen[cs]e|copying|notice)/i.test(entry.name))
      .map(entry => readFileSync(resolve(dir, entry.name), 'utf8').trim())
    if (texts.length === 0) throw Error('License text not found for ' + name + ' in ' + dir)
    return `${name}@${pkg.version} (${pkg.license})\n\n${texts.join('\n\n')}\n`
  })
  sections.push('Liquid Glass UI (MIT)\n\n' + readFileSync(resolve(glassSource, 'LICENSE.md'), 'utf8').trim())
  writeFileSync(target, sections.join('\n' + '-'.repeat(72) + '\n\n'))
}
