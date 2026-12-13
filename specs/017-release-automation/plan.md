# Plan: 017-release-automation
Spec: ./spec.md

## Approach
- 沿う既存パターンは、Node の ESM スクリプト（`scripts/build.mts`）と `node:test` のテスト（`tests/*.test.mts`。`npm test` の glob で自動的に拾われる）。検査ロジックは `scripts/` に `.mts`（Node の型除去で直接実行する）で置き、関数を export して `tests/release.test.mts` から呼ぶ。workflow はスクリプトを呼ぶだけの薄い層にする。手元の `npm run check` と CI が同じ検査を回すため。
- release-please は `release-type: node` で動かす。`package.json` と `package-lock.json` の `version`、`CHANGELOG.md` を release-please 自身が更新する。設定は `bootstrap-sha: 9ffc94f950a065d0e7b5ba92898c04605439b2be`、manifest `"0.1.0"`、`bump-minor-pre-major: true`（0.x で破壊的変更を minor にする）、`bump-patch-for-minor-pre-major: false`、`include-v-in-tag: true`、`include-component-in-tag: false`。`changelog-sections` は `feat`→「機能」、`fix`→「修正」、`docs` `test` `chore` `ci` `refactor` を `hidden`。
- 起点として `package.json` に `"version": "0.1.0"` を加え、`package-lock.json` のルート2か所の `version` を同じ値にする（`npm install --package-lock-only` で生成し、手で書かない）。
- 必須チェックは `.github/workflows/pr-checks.yml` の3 job：`pr-title`、`typecheck`、`test`。トリガーは `pull_request`（opened / edited / synchronize / reopened）。`edited` はタイトル修正で再検査させるため。`pull_request_target` は使わない（fork の PR に secret を渡さない）。Node は `engines` の下限に合わせて 24 系を使う。
- リリースPRは `create-github-app-token` で取得した Bittern 専用 App のトークンで作る。secret は `RELEASE_APP_CLIENT_ID`、`RELEASE_APP_PRIVATE_KEY`。secret が空なら最初のステップで不足している名前を出して失敗する。`concurrency: release-please`（`cancel-in-progress: false`）で直列にする。
- Observability：毎時17分（UTC）の `release-audit` workflow が `gh api graphql` で tag と Release を突き合わせ、20時間を超えて Release の無い `vX.Y.Z` tag があれば失敗する。tag 作成時刻は注釈付き tag なら tagger の日時、軽量 tag ならコミット日時で近似する。
- 外部 action はすべてコミット SHA で固定し、版名をコメントで残す。
- 来歴テストの `knownTopLevel` に `.github`、`release-please-config.json`、`.release-please-manifest.json`、`CHANGELOG.md` を足す（spec で承認済み）。`CHANGELOG.md` は release-please が初回のリリースPRで作るので、手では作らない。

## Trade-Offs
| 選択 | 採用理由 | 不採用案 | 切り替える条件 |
| --- | --- | --- | --- |
| release-please の `node` 型 | `package.json` と `package-lock.json` を標準で更新する。人間が承認するリリースPRを挟める | `simple` 型＋`extra-files`（lockfile のルート2か所を jsonpath で個別指定する必要がある）、semantic-release（承認点が無い） | `node` 型が `package-lock.json` の依存の項目まで書き換える、または CHANGELOG.md・package.json・package-lock.json・manifest 以外を変えると分かったら停止して相談 |
| 検査スクリプトを Node の `.mts`＋`node:test` にする（2026-12-13 変更：`.mjs` から） | GraphQL 応答の形を型で固定し、`npm run typecheck`（`scripts/tsconfig.json`）で検査できる。Node 24 の型除去でビルド無しに実行でき、`npm test` に自動で入る | `.mjs`（既存の `scripts/build.mts` と揃うが型検査が効かない）、bash＋jq（前例が無く、テスト入口が2つになる） | 型除去で扱えない構文（enum、namespace など）が必要になったら、ビルドを挟むか `.mjs` に戻す |
| PR タイトル検査を自作する | 依存ゼロで手元でも動く。第三者 action に PR タイトルを渡さない | `amannn/action-semantic-pull-request`（外部依存とトークン権限が増える） | 規則が正規表現で保守しにくくなったら |
| `typecheck` と `test` を別 job にする | spec の必須チェック名と1対1になり、どちらが落ちたかが一目で分かる | 1 job で `npm run check`（`npm ci` が1回で済む） | 2 job 合計の所要時間が10分を超え、待ち時間が問題になったら統合する。job 名を変えるので branch protection も同時に変える |
| CI の Node を 24 系にする | `engines` の下限（>=24.2）を保証する | 26 系（README の検証済み版。下限の破れを見逃す） | 24 系でだけ落ちるテストが出たら停止して相談（`engines` を上げるかの判断が要る） |
| 版の上がり方は設定値の単体テストと実運用で確かめる | 版を決めるのは release-please 本体で、手元で GitHub API 無しに動かせない。検証用の版を本番に出さない | sandbox リポジトリでの E2E（所有者の作業が増える。spec の Out of Scope） | 実運用で期待と違う版が出たら、sandbox での検証を spec 承認者に提案する |
| `release-audit` を毎時で追加する | tag から24時間以内に Release、という条件を機械で検出する | 標準の失敗通知だけ（再実行を忘れると検出できない） | 3か月で一度も検出が無く、保守負担のほうが大きいと判断したら削除 |

## Files Affected
- `scripts/check-pr-title.mts` — 新規。`checkPrTitle(title)` を export。CLI は引数のタイトルを検査し、違反なら終了コード1と形式の説明を出す
- `scripts/release-audit.mts` — 新規。`findMissingReleases(data, now)` を export。CLI は `gh api graphql` で取得し、欠落があれば終了コード1と tag 名を出す。件数が取得上限（100）を超えたら終了コード2
- `tests/release.test.mts` — 新規。タイトル規約、release-please の設定値、`package.json` と manifest の版の一致、監査の判定を fixture で検査
- `release-please-config.json`、`.release-please-manifest.json` — 新規
- `package.json`、`package-lock.json` — `version: 0.1.0` を追加（lockfile は `npm install --package-lock-only` で更新）
- `.github/workflows/pr-checks.yml`、`.github/workflows/release-please.yml`、`.github/workflows/release-audit.yml` — 新規
- `scripts/tsconfig.json` — 新規。`scripts/*.mts` の型検査用（`erasableSyntaxOnly`）。`npm run typecheck` から呼ぶ
- `package.json` — `typecheck` に `tsc -p scripts/tsconfig.json` を追加
- `tests/provenance.test.mts` — `knownTopLevel` に4項目を追加し、走査対象の拡張子に `.mts` を加える
- `AGENTS.md` — Never の push 規則に、自動化が GitHub 上で作る `vX.Y.Z` tag とリリースPRブランチの例外を追記
- `README.md` — 「コントリビュート」節（PR タイトル規約と版の意味、差し戻し手順、自動化の停止と再開）、版を指定した取得（`git clone --branch vX.Y.Z`）
- `docs/release-setup.md` — 新規。所有者向け手順（App 作成、secret、ラベル、squash のみ、branch protection、v0.1.0 の作成、本番での確認手順）
- `specs/017-release-automation/implementation_notes.md` — 新規。本番での確認結果の記録

## Feature flag
不要。理由：アプリの実行時コードではなく CI の設定だから。spec の Rollback 条件は `gh workflow disable release-please.yml` で満たし、手順を README と `docs/release-setup.md` に書く。

## Sequencing
1. 来歴テストの許可リスト（理由：`.github/` などを置いた時点で `npm test` が落ちるため、最初に足す）
2. 検査スクリプトとテスト：PR タイトル、監査（理由：workflow から呼ぶ前に手元で真偽を確かめる。互いに独立）
3. release-please の設定・manifest・`package.json` の版（理由：設定値のテストが対象ファイルを読む）
4. workflow 3本（理由：1〜3のスクリプト名と job 名に依存する。job 名は branch protection の設定値になる）
5. AGENTS.md・README・`docs/release-setup.md`（理由：job 名、secret 名、ファイル名を参照する）
6. 実装PRを作る（実装者はここで止まり、所有者に `docs/release-setup.md` を渡す）。タイトルは当初 `ci:` だった。2026-12-13、`.mts` 化で直接起動のコマンドが変わり spec の破壊的変更にあたるため、`feat!:` に変えた
7. 所有者が App・ラベル・merge 方式・branch protection を設定し、実装PRで3つの必須チェックが走るのを確かめてから merge する。secret は merge 後の失敗確認まで登録しない（理由：secret 未設定時の失敗を本番で一度だけ確かめるため）
8. 所有者が v0.1.0 を作ってから secret を登録し、workflow を再実行する（理由：最初のリリースPR 0.2.0 の比較元を v0.1.0 にするため。実装PRの `feat!:` で、0.x の破壊的変更が minor になることも確かめられる）
9. 導入後の実 PR で残りの受け入れ基準を確かめ、`implementation_notes.md` に記録する

## Stop conditions / Escalation（問い合わせ先: 53able（AGENTS.md の Owners）。待機中は変更を進めない）
- 同等の2案で判断できない → 53able に質問し待機
- 同じ原因でテスト3連続失敗 / 修正試行が計5回 → 停止して報告
- spec と矛盾する既存挙動 → 停止して報告
- テスト外環境でのデータ削除・移行の前 → 承認を待つ
- 外部に公開される操作の前は承認を待つ。対象は、ブランチの push、実装PRの作成、本番の tag と Release の作成、リポジトリ設定の変更、PR の merge
- release-please の `node` 型が CHANGELOG.md・package.json・package-lock.json・manifest 以外を変える、または lockfile の依存の項目を書き換えると分かった → 停止して報告
- 外部 action の安定版を SHA で固定できない（リリースが無い、アーカイブ済み等）→ 停止して報告
- `npm test` が CI（ubuntu、Node 24）でだけ失敗する → 原因を報告して停止（テストを無効化しない）
- 実装者は GitHub App・secret・リポジトリ設定を作れない。Sequencing 7 に入る時点で止まり、`docs/release-setup.md` を所有者に渡して待つ

## 追加（2026-12-13、利用者の指示）：リポジトリ全体の `.mts` 化
リリース自動化とは独立した変更だが、利用者の指示でこの PR に含める。
- `.mjs` をすべて `.mts` に改名する（`server.mts`、`schedule.mts`、`scripts/*.mts`、`tests/**/*.mts`）。Node 24 の型除去で直接実行し、ビルドは挟まない。
- 型検査：`scripts/tsconfig.json` と `tests/tsconfig.json`（ともに strict、`erasableSyntaxOnly`）を `npm run typecheck` から呼ぶ。`tests/tsconfig.json` は入口の `server.mts`・`schedule.mts` も含む。
- テストと入口は実行時に `dist/` のビルド結果を読む。import を `#dist/*`（`package.json` の `imports` で `./dist/*`）に変え、型検査では `paths` で同じ名前を `src/*` に向ける。`dist/` に `.d.ts` を出す案は、Hono ルーターの推論型が長すぎて宣言を出力できない（TS7056）ため採らない。`rootDirs` は `dist/` が存在すると `.js` が先に解決されるため採らない。
- 型付けは注釈だけに限り、テストの入力・アサーション・記録済み応答は変えない。`any`、`as unknown as`、`@ts-ignore` は使わない。

## 承認の記録（2026-12-13、このセッションの依頼者による）
adversarial-review-gate で、spec・plan に承認の記録が無いと指摘された変更。いずれもこのセッションで依頼者が選択肢から承認した。依頼者がリポジトリ所有者（53able）本人かは、この記録からは確認できない。merge 時に 53able が改めて承認する。
- `CLAUDE.md` の新規追加（中身は `@AGENTS.md` の1行）と、`tests/provenance.test.mts` の `knownTopLevel` への追加（harness-setup 時）。
- AGENTS.md の拡張：Commands、Owners（すべて 53able）、When uncertain、Ask first への3項目（比較データの再取得、SQLite のテーブル・列の変更、CI・リリース設定とブランチ保護の変更）（harness-setup 時）。
- AGENTS.md の Never の push 規則の書き換え：「公開するのは main だけ」から「main 向け PR の作業ブランチだけ。ブランチ名を指定して push し、main は PR の merge で更新する」へ（T9 の前）。理由：main を PR 必須にすると、旧規則のままでは守れない。`--mirror`・`--all`・`--tags` の禁止と、その理由は残している。
