// Reports vX.Y.Z tags that still have no GitHub Release 20 hours after they were
// created (specs/017-release-automation, Observability). The fix is to re-run the
// release-please workflow.
// Usage: node scripts/release-audit.mts [--repo OWNER/NAME] [--input FILE] [--now ISO8601]
// --input takes a saved `gh api graphql` response (for tests).
// exit 0 = nothing missing, 1 = missing releases, 2 = usage error or too many refs to read at once
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const limit = 100
export const graceHours = 20

const query = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    refs(refPrefix: "refs/tags/", first: ${limit}, orderBy: {field: TAG_COMMIT_DATE, direction: DESC}) {
      totalCount
      nodes { name target { __typename ... on Commit { committedDate } ... on Tag { tagger { date } } } }
    }
    releases(first: ${limit}) { totalCount nodes { tagName } }
  }
}`

type TagTarget =
  | { __typename: 'Commit', committedDate: string }
  | { __typename: 'Tag', tagger: { date: string } }
  | { __typename: 'Tree' | 'Blob' }

export type AuditResponse = {
  data: { repository: {
    refs: { totalCount: number, nodes: { name: string, target: TagTarget }[] }
    releases: { totalCount: number, nodes: { tagName: string }[] }
  } }
}

export type MissingRelease = { name: string, at: string }

export class TooManyError extends Error {}

// Annotated tags carry their own date; for lightweight tags the commit date stands in.
// Date.parse handles both "Z" and "+09:00" offsets. A tag whose date cannot be read
// (one pointing at a tree or blob) is reported rather than silently skipped.
export function findMissingReleases(data: AuditResponse, now = new Date()): MissingRelease[] {
  const repository = data.data.repository
  for (const kind of ['refs', 'releases'] as const) {
    const total = repository[kind].totalCount
    if (total > limit) throw new TooManyError(`${kind} が ${total} 件あり、1回の取得上限（${limit}件）を超えています。ページングを追加してください`)
  }
  const released = new Set(repository.releases.nodes.map(release => release.tagName))
  return repository.refs.nodes
    .filter(ref => /^v\d+\.\d+\.\d+$/.test(ref.name) && !released.has(ref.name))
    .map(ref => ({ name: ref.name, at: tagDate(ref.target) }))
    .filter(tag => {
      const at = Date.parse(tag.at)
      return Number.isNaN(at) || now.getTime() - at >= graceHours * 3600 * 1000
    })
}

function tagDate(target: TagTarget): string {
  if (target.__typename === 'Tag') return target.tagger.date
  if (target.__typename === 'Commit') return target.committedDate
  return 'unknown'
}

function main(argv: string[]): number {
  const options: Record<'repo' | 'input' | 'now', string> = { repo: process.env.GITHUB_REPOSITORY ?? '', input: '', now: '' }
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '')
    const value = argv[i + 1]
    if ((key !== 'repo' && key !== 'input' && key !== 'now') || value === undefined) {
      console.error(`unknown argument: ${argv[i]}`)
      return 2
    }
    options[key] = value
  }
  let data: AuditResponse
  if (options.input) {
    data = JSON.parse(readFileSync(options.input, 'utf8'))
  } else {
    const [owner, name] = options.repo.split('/')
    if (!owner || !name) {
      console.error('--repo か GITHUB_REPOSITORY が必要です')
      return 2
    }
    data = JSON.parse(execFileSync('gh', ['api', 'graphql', '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `query=${query}`], { encoding: 'utf8' }))
  }
  let missing: MissingRelease[]
  try {
    missing = findMissingReleases(data, options.now ? new Date(options.now) : new Date())
  } catch (error) {
    if (!(error instanceof TooManyError)) throw error
    console.error(`error: ${error.message}`)
    return 2
  }
  if (missing.length > 0) {
    console.error(`error: 作成から${graceHours}時間経っても GitHub Release が無い tag があります（release-please workflow を再実行してください）:`)
    for (const tag of missing) console.error(`  ${tag.name}\t${tag.at}`)
    return 1
  }
  console.log(`ok: Release の無い vX.Y.Z tag（${graceHours}時間以上）はありません`)
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2))
