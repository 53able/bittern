import { test } from 'node:test'
import assert from 'node:assert/strict'
import { access, readdir, readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
// Every shipped file must be text we can scan. Images, fonts or other binaries
// need a provenance review before this list grows.
const textExt = /\.(?:ts|tsx|mts|mjs|js|cjs|json|css|html|svg|md|py)$/
const shippedDirs = ['src', 'public', 'assets', 'scripts']
// Binary test media with a documented, reproducible origin.
const generatedFixtures = new Set(['png', 'webm', 'mp4'].map(ext => join('tests', 'fixtures', `attachment-preview.${ext}`)))
const allowedLicenses = new Set<string | undefined>(['MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD'])

async function walk(dir: string): Promise<string[]> {
  const out: string[] = []
  for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...await walk(path))
    else out.push(path)
  }
  return out
}

const shipped = async () => [
  ...(await Promise.all(shippedDirs.map(walk))).flat(),
  'server.mts', 'schedule.mts', 'package.json',
]

// Each committable top-level entry must have a known role: product, test,
// evidence or documentation. Recording projects, harness snapshots and other
// local workflow output belong in .gitignore, not in this list.
const knownTopLevel = new Set([
  '.gitignore', 'AGENTS.md', 'CLAUDE.md', 'LICENSE', 'NOTICE.md', 'README.md', 'package.json', 'package-lock.json',
  'server.mts', 'schedule.mts', 'tsconfig.json', 'tsconfig.server.json', 'tsconfig.web.json',
  'assets', 'docs', 'public', 'scripts', 'specs', 'src', 'tests',
  // Release automation (specs/017-release-automation). CHANGELOG.md is written by release-please.
  '.github', 'release-please-config.json', '.release-please-manifest.json', 'CHANGELOG.md',
])

test('every committable top-level entry has a reviewed role', () => {
  const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' })
  const top = new Set(listed.split('\0').filter(Boolean).map(path => path.split('/')[0]))
  for (const entry of top) {
    assert.ok(knownTopLevel.has(entry), `${entry}: add it to .gitignore or review its provenance and list it here`)
  }
})

test('shipped directories contain only scannable text formats', async () => {
  for (const path of await shipped()) assert.match(path, textExt, `${path}: unreviewed file format`)
})

test('binary test files come only from the documented fixture generator', async () => {
  for (const path of await walk('tests')) {
    if (!textExt.test(path)) assert.ok(generatedFixtures.has(path), `${path}: binary without documented provenance`)
  }
})

test('upstream license headers and copyright notices are absent', async () => {
  const markers = [
    /Vikunja is a to-?do list application/i,
    /Vikunja and contributors/i,
    /code\.vikunja\.io/i,
    /kolaente/i,
    /GNU Affero General Public License/i,
    /SPDX-License-Identifier:\s*AGPL/i,
  ]
  const self = join('tests', 'provenance.test.mts')
  const scanned = [
    ...await shipped(), ...await walk('tests'),
    ...await walk('docs'), ...await walk('specs'),
    'README.md', 'NOTICE.md',
  ]
    .filter(path => textExt.test(path) && path !== self)
  for (const path of scanned) {
    const text = await readFile(join(root, path), 'utf8')
    for (const marker of markers) assert.doesNotMatch(text, marker, `${path} matches ${marker}`)
  }
})

test('shipped product files do not use the upstream name', async () => {
  // Bittern is not affiliated with Vikunja. The name may appear only in docs and
  // compatibility tests that describe the comparison target, never in the product,
  // including code comments, so the shipped files cannot imply an association.
  for (const path of await shipped()) {
    const text = await readFile(join(root, path), 'utf8')
    assert.doesNotMatch(text, /vikunja/i, `${path}: upstream name in a shipped file`)
  }
})

// The product was renamed from Haru to Kotoi, then to Hitotoi, and then to Bittern,
// because of name conflicts and the owner's choice (specs/012-legal-residual/trademark.md).
// The former names may remain only in the records that explain the renames.
const formerName = /haru|kotoi|hitotoi/i
const formerNameRecords = [/^NOTICE\.md$/, /^docs\/glossary\.md$/, /^specs\/(?:012-legal-residual|013-rename-kotoi|014-rename-hitotoi|015-rename-bittern)\//, /^tests\/provenance\.test\.mts$/]

test('shipped product files do not use the former name', async () => {
  for (const path of await shipped()) {
    assert.doesNotMatch(await readFile(join(root, path), 'utf8'), formerName, `${path}: former name in a shipped file`)
  }
})

test('the former name appears only in the rename records', async () => {
  const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' })
  for (const path of listed.split('\0').filter(Boolean)) {
    const scannable = textExt.test(path) || ['LICENSE', '.gitignore'].includes(path)
    if (!scannable || formerNameRecords.some(record => record.test(path))) continue
    assert.doesNotMatch(await readFile(join(root, path), 'utf8'), formerName, `${path}: former name outside the rename records`)
  }
})

test('the project is MIT licensed in both LICENSE and package.json', async () => {
  const license = await readFile(join(root, 'LICENSE'), 'utf8').catch(() => assert.fail('LICENSE is missing'))
  assert.match(license, /^MIT License$/m)
  assert.match(license, /^Copyright \(c\) 2026 Bittern contributors$/m)
  assert.match(license, /Permission is hereby granted, free of charge, to any person obtaining a copy/)
  assert.match(license, /THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND/)
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.license, 'MIT')
  assert.equal(pkg.name, 'bittern-tasks')
})

test('every locked dependency declares an allowed license', async () => {
  const lock: { packages?: Record<string, { license?: string }> } = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'))
  for (const [name, info] of Object.entries(lock.packages ?? {})) {
    if (!name) continue
    assert.ok(allowedLicenses.has(info.license), `${name}: license ${info.license ?? 'missing'} is not allowed`)
  }
})

test('the build ships full license texts for bundled and runtime dependencies', async () => {
  const file = join(root, 'dist', 'THIRD-PARTY-LICENSES.txt')
  await access(file).catch(() => assert.fail('dist/THIRD-PARTY-LICENSES.txt is missing: run npm run build (npm test does this first)'))
  const notices = await readFile(file, 'utf8')
  // Every package installed for production can be loaded at runtime (better-auth pulls
  // in kysely, jose and others), so the notices must cover the whole production tree.
  const lock: { packages: Record<string, { version: string, license?: string, dev?: boolean, devOptional?: boolean }> } =
    JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'))
  const runtime = Object.entries(lock.packages).filter(([path, info]) => path && !info.dev && !info.devOptional)
  assert.ok(runtime.some(([path]) => path === 'node_modules/scheduler'), 'react-dom\'s scheduler should be a runtime package')
  for (const [path, info] of runtime) {
    const name = path.replace(/^.*node_modules\//, '')
    assert.ok(notices.includes(`${name}@${info.version} (${info.license})\n`),
      `${name} (${info.license}) is installed for production but missing from THIRD-PARTY-LICENSES.txt`)
  }
  assert.match(notices, /Permission is hereby granted, free of charge/)
})

test('the build includes the licenses for the copied glass components and generated CSS', async () => {
  const notices = await readFile(join(root, 'dist/THIRD-PARTY-LICENSES.txt'), 'utf8')
  for (const license of ['src/web/liquid-glass/LICENSE.md', 'node_modules/tailwindcss/LICENSE']) {
    const licenseText = await readFile(join(root, license), 'utf8')
    assert.ok(notices.includes(licenseText.trim()), `${license} is missing from the build notices`)
  }
})
