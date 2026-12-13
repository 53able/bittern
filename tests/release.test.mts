import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkPrTitle } from '../scripts/check-pr-title.mts'
import { findMissingReleases, TooManyError, type AuditResponse } from '../scripts/release-audit.mts'

const json = (path: string) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'))

test('PR titles follow the release convention', () => {
  for (const title of ['feat: x', 'fix(api): x', 'feat!: x', 'fix!: x', 'docs: 日本語の要約', 'ci: x', 'refactor(web): x', 'test: x',
    'chore(main): release 0.2.0']) {
    assert.ok(checkPrTitle(title), title)
  }
  for (const title of ['Add x', 'feature: x', 'feat:x', 'feat: ', 'docs!: x', 'chore!: x', 'Feat: x', 'feat(API): x',
    '[bittern-icon] PR-00: x', 'feat: x\n']) {
    assert.ok(!checkPrTitle(title), JSON.stringify(title))
  }
})

test('release-please starts at v0.1.0 and keeps breaking changes on minor while 0.x', () => {
  const config = json('release-please-config.json')
  const root = config.packages['.']
  assert.equal(config['bootstrap-sha'], '9ffc94f950a065d0e7b5ba92898c04605439b2be')
  assert.equal(root['release-type'], 'node')
  assert.equal(root['include-v-in-tag'], true)
  assert.equal(root['include-component-in-tag'], false)
  assert.equal(root['bump-minor-pre-major'], true)
  assert.equal(root['bump-patch-for-minor-pre-major'], false)
  assert.deepEqual(root['extra-files'] ?? [], [])
})

test('release notes list only feat and fix, under Japanese headings', () => {
  const sections: { type: string, section?: string, hidden?: boolean }[] = json('release-please-config.json').packages['.']['changelog-sections']
  assert.deepEqual(sections.filter(s => !s.hidden).map(s => [s.type, s.section]), [['feat', '機能'], ['fix', '修正']])
  // Every type the title check accepts must be known to release-please, or it would be listed under a default heading.
  assert.deepEqual(sections.map(s => s.type).sort(), ['chore', 'ci', 'docs', 'feat', 'fix', 'refactor', 'test'])
})

test('manifest, package.json and package-lock.json agree on the version', () => {
  const version = json('.release-please-manifest.json')['.']
  const lock = json('package-lock.json')
  assert.match(version, /^\d+\.\d+\.\d+$/)
  assert.equal(json('package.json').version, version)
  assert.equal(lock.version, version)
  assert.equal(lock.packages[''].version, version)
})

const hours = (n: number) => n * 3600 * 1000
const now = new Date('2026-12-14T12:00:00Z')
type Ref = AuditResponse['data']['repository']['refs']['nodes'][number]
const commit = (name: string, date: string): Ref => ({ name, target: { __typename: 'Commit', committedDate: date } })
const annotated = (name: string, date: string): Ref => ({ name, target: { __typename: 'Tag', tagger: { date } } })
const response = (refs: Ref[], releases: string[], totals: { refs?: number, releases?: number } = {}): AuditResponse => ({
  data: { repository: {
    refs: { totalCount: totals.refs ?? refs.length, nodes: refs },
    releases: { totalCount: totals.releases ?? releases.length, nodes: releases.map(tagName => ({ tagName })) },
  } },
})
const ago = (n: number) => new Date(now.getTime() - hours(n)).toISOString()

test('audit reports version tags without a release after 20 hours', () => {
  const data = response([
    commit('v0.3.0', ago(21)),
    commit('v0.2.1', ago(19.9)),
    commit('v0.2.0', ago(48)),
    commit('legacy/initial', ago(500)),
    commit('v0.1.0-rc.1', ago(500)),
    // 2026-12-13T23:00+09:00 = 14:00Z, 22 hours before now
    annotated('v0.1.1', '2026-12-13T23:00:00+09:00'),
    // 2026-12-14T00:30+09:00 = 2026-12-13T15:30Z, 20.5 hours before now
    annotated('v0.1.2', '2026-12-14T00:30:00+09:00'),
  ], ['v0.2.0'])
  assert.deepEqual(findMissingReleases(data, now).map(tag => tag.name), ['v0.3.0', 'v0.1.1', 'v0.1.2'])
})

test('audit reports a version tag whose date cannot be read', () => {
  const tree = { name: 'v0.4.0', target: { __typename: 'Tree' as const } }
  assert.deepEqual(findMissingReleases(response([tree], []), now), [{ name: 'v0.4.0', at: 'unknown' }])
})

test('audit passes when every version tag has a release', () => {
  assert.deepEqual(findMissingReleases(response([commit('v0.1.0', ago(100))], ['v0.1.0']), now), [])
  assert.deepEqual(findMissingReleases(response([], []), now), [])
})

test('audit refuses to judge from a truncated list', () => {
  assert.throws(() => findMissingReleases(response([], [], { refs: 101 }), now), TooManyError)
  assert.throws(() => findMissingReleases(response([], [], { releases: 101 }), now), TooManyError)
})
