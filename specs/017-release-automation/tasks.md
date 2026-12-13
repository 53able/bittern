# Tasks: 017-release-automation
Execution mode: single-session（既定）。T1〜T8 は合計15ファイル程度の小さな diff で、job 名・secret 名・スクリプト名をタスク間で共有するため、1セッションで続けて実装する。T9 で実装者は止まる。T10〜T12 は所有者（53able）が行う。

## T1: 来歴テストに新しいトップレベル項目を許可する
- [x] Status
- Done when: `tests/provenance.test.mts` の `knownTopLevel` に `.github`、`release-please-config.json`、`.release-please-manifest.json`、`CHANGELOG.md` があり、`npm test` が成功する
- Depends on: none
- Files: `tests/provenance.test.mts`
- Verify: `npm test`

## T2: PR タイトルの検査スクリプトを作る
- [x] Status
- Done when: `node --test tests/release.test.mts` が成功する。このテストは `feat: x`、`fix(api): x`、`feat!: x`、`fix!: x`、`docs: 日本語の要約`、`chore(main): release 0.2.0` が通り、`Add x`、`feature: x`、`feat:x`、`feat: `、`docs!: x`、`[bittern-icon] PR-00: x` が落ちることを確かめる
- Depends on: none
- Files: `scripts/check-pr-title.mts`, `tests/release.test.mts`
- Verify: `node --test tests/release.test.mts && node scripts/check-pr-title.mts 'ci: x' && ! node scripts/check-pr-title.mts 'Add x'`

## T3: Release 欠落の監査スクリプトを作る
- [x] Status
- Done when: `node --test tests/release.test.mts` が成功する。このテストは fixture の GraphQL 応答で、20時間以上経ち Release の無い `vX.Y.Z` tag だけが報告され、20時間未満・Release あり・`legacy/initial` のような版でない tag・`+09:00` 付きの tagger 日時が正しく扱われ、件数が100を超えると上限超過として扱われることを確かめる
- Depends on: none
- Files: `scripts/release-audit.mts`, `tests/release.test.mts`
- Verify: `node --test tests/release.test.mts`

## T4: release-please の設定と起点の版を入れる
- [x] Status
- Done when: `node --test tests/release.test.mts` が成功する。このテストは、設定の `release-type` が `node`、`bootstrap-sha` が `9ffc94f950a065d0e7b5ba92898c04605439b2be`、`bump-minor-pre-major` が true、表示する節が `feat`（機能）と `fix`（修正）だけで、manifest・`package.json`・`package-lock.json` のルートの版がすべて `0.1.0` で一致することを確かめる
- Depends on: T1
- Files: `release-please-config.json`, `.release-please-manifest.json`, `package.json`, `package-lock.json`, `tests/release.test.mts`
- Verify: `node --test tests/release.test.mts && git diff package-lock.json`（ルートの `version` 2行の追加と、npm によるルートの `license` キーの位置の移動だけ。依存の項目は変わらない）

## T5: PR 検査の workflow を作る
- [x] Status
- Done when: `actionlint .github/workflows/pr-checks.yml` が警告0で終わり、job が `pr-title`、`typecheck`、`test` の3つで、外部 action がすべて40桁の SHA で固定されている
- Depends on: T1, T2
- Files: `.github/workflows/pr-checks.yml`
- Verify: `actionlint .github/workflows/pr-checks.yml && grep -cE '^  (pr-title|typecheck|test):' .github/workflows/pr-checks.yml`（出力 3）、`grep -E 'uses: ' .github/workflows/*.yml | grep -vcE '@[0-9a-f]{40} '`（出力 0）

## T6: release-please の workflow を作る
- [x] Status
- Done when: `actionlint .github/workflows/release-please.yml` が警告0で終わり、secret 2つの未設定を名前付きで報告して失敗するステップが、トークン取得より前にある
- Depends on: T1, T4
- Files: `.github/workflows/release-please.yml`
- Verify: `actionlint .github/workflows/release-please.yml`

## T7: 監査の定期 workflow を作る
- [x] Status
- Done when: `actionlint .github/workflows/release-audit.yml` が警告0で終わり、トリガーが `schedule`（`17 * * * *`）と `workflow_dispatch` の2つで、T3 のスクリプトを呼ぶ
- Depends on: T1, T3
- Files: `.github/workflows/release-audit.yml`
- Verify: `actionlint .github/workflows/release-audit.yml`

## T8: AGENTS.md・README・所有者向け手順書を書く
- [x] Status
- Done when: AGENTS.md に tag とリリースPRブランチの例外があり、README に「コントリビュート」節（型と版の意味、差し戻し手順、停止と再開）と `git clone --branch vX.Y.Z` があり、`docs/release-setup.md` に App の権限・secret 名2つ・ラベル2つ・squash のみの設定・必須チェック名3つ・v0.1.0 の作成コマンド・T10〜T12 の確認手順がある。そのうえで `npm run check` が成功する
- Depends on: T5, T6, T7
- Files: `AGENTS.md`, `README.md`, `docs/release-setup.md`
- Verify: `grep -c 'clone --branch vX.Y.Z' README.md`（1以上）、`grep -cE 'RELEASE_APP_CLIENT_ID|RELEASE_APP_PRIVATE_KEY|pr-title|typecheck|autorelease: pending' docs/release-setup.md`（5以上）、`npm run check`

## T9: 実装PRを作る（実装者はここで止まる）
- [ ] Status
- Done when: main 向けの PR が作られ、PR 本文に `docs/release-setup.md` へのリンクがある。タイトルは当初 `ci: リリース作業を release-please で自動化する`。2026-12-13 に `.mts` 化で直接起動のコマンドが変わったため、`feat!: リリースを自動化し、直接起動を node server.mts に変える` に変えた
- Depends on: T8
- Files: なし
- Verify: `gh pr view --json title,baseRefName`。push と PR 作成の前に利用者の承認を得る

## T10: 本番を設定し、実装PRを merge する（所有者）
- [ ] Status
- Done when: 実装PRで `pr-title`・`typecheck`・`test` が成功してから merge され、merge 直後の release-please の実行が「secret が未設定です」で失敗し、リリースPRも tag も作られていない
- Depends on: T9
- Files: なし（App、ラベル、merge 方式、branch protection）
- Verify: `gh api repos/53able/bittern/branches/main/protection --jq '.required_status_checks.contexts'`（3つ）、`gh run list --workflow release-please.yml -L 1`（failure）、`gh pr list --label 'autorelease: pending'`（0件）

## T11: v0.1.0 を作り、secret を登録する（所有者）
- [ ] Status
- Done when: `gh release view v0.1.0 --json tagName,targetCommitish` が `9ffc94f` を指す Release を返す。かつ secret 登録後の再実行で、5分以内に `0.2.0` のリリースPRが1本作られ、必須チェックが走る（実装PRが `feat!:` のため。0.x では破壊的変更も minor）
- Depends on: T10
- Files: なし
- Verify: 上記の `gh` コマンドと `gh workflow run release-audit.yml` の成功

## T12: 導入後の実 PR で残りの受け入れ基準を確かめる（所有者・実装者）
- [ ] Status
- Done when: `implementation_notes.md` に、最初の `feat:` または `fix:` の merge から5分以内にリリースPRが作られたこと、リリースPRで必須チェックが走ったこと、リリースPR merge 後10分以内に tag と Release が1つずつできたこと、tag 時点の `package.json` の版、Release 作成後に workflow を再実行しても重複しなかったことが記録されている。未発生の項目（`feat!:`、同時 merge、途中失敗）は「未検証」と記録されている
- Depends on: T11
- Files: `specs/017-release-automation/implementation_notes.md`
- Verify: 手動（`docs/release-setup.md` の確認手順）

## 受け入れ基準との対応
| spec の基準 | 検証するタスク |
| --- | --- |
| v0.1.0 が 9ffc94f を指す | T11 |
| feat: で5分以内にリリースPR（版・lockfile・CHANGELOG） | T4（設定）、T12（実運用） |
| 0.x で fix は patch、破壊的変更は minor | T4（設定）、T11（実装PRの `feat!:` で 0.2.0）、T12（fix は実運用） |
| リリースしない型ではリリースPRを作らない | T4（設定）、T12（実運用） |
| merge から10分以内に tag と Release、本文に PR 番号付き日本語見出し | T4（節見出しの設定）、T12 |
| tag 時点の package.json の版 | T4（版の一致）、T12 |
| 規約違反タイトルで merge 不可 | T2、T5、T10（branch protection） |
| 型エラー・テスト失敗で merge 不可 | T5、T10 |
| リリースPRで必須チェックが起動 | T6（App トークン）、T12 |
| 途中失敗後の再実行で重複しない | T12（Release 作成後の再実行。途中失敗は未検証） |
| secret 未設定で失敗し何も作らない | T6、T10 |
| 同時 merge でもリリースPRは1本 | T6（concurrency）、T12（発生まで未検証） |
| 20時間を超えた欠落を監査が検出 | T3、T7、T11 |
| 誤リリースの差し戻し手順が README にある | T8 |
| workflow 無効化で停止 | T8 |

## Parallel streams
使わない。T2・T3 は独立だが、どちらも小さく `tests/release.test.mts` を共有するため。
