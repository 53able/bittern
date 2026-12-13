// Checks that a pull request title follows the release convention (README「コントリビュート」).
// The squash commit takes the PR title, and release-please decides the version from it.
// Usage: node scripts/check-pr-title.mts "<PR title>"   exit 0 = ok, 1 = rejected
import { pathToFileURL } from 'node:url'

export const titleTypes = ['feat', 'fix', 'docs', 'test', 'chore', 'ci', 'refactor']

// `!` marks a breaking change, so only the types that make a release may carry it.
const pattern = new RegExp(
  `^(?:(?:${titleTypes.join('|')})(?:\\([a-z0-9._/-]+\\))?|(?:feat|fix)(?:\\([a-z0-9._/-]+\\))?!): \\S`,
)

// A title is one line: the squash commit subject must not swallow a body.
export function checkPrTitle(title: string): boolean {
  return !/[\r\n]/.test(title) && pattern.test(title)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const title = process.argv[2] ?? ''
  if (checkPrTitle(title)) {
    console.log(`ok: ${title}`)
  } else {
    console.error(`error: PR タイトルが規約に合いません: "${title}"
  形式: <type>[(scope)][!]: <要約>   例: feat(focus): 集中モードに問いを追加する
  type: ${titleTypes.join(', ')}
  リリース: feat=minor, fix=patch, feat! / fix! または本文の BREAKING CHANGE:=破壊的変更（0.x の間は minor）、それ以外はリリースしない
  ! は feat と fix にだけ付けられる。stacked PR の識別子はタイトルではなく scope か本文に書く`)
    process.exitCode = 1
  }
}
