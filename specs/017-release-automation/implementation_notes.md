# Implementation notes: 017-release-automation

## 本番での設定（2026-12-13、53able のアカウントで実施）

- GitHub App `bittern-release`（App ID 6194363）を作成した。
  - 権限は Contents と Pull requests の Read and write。Metadata の Read は GitHub が必ず付ける。
  - Webhook は無効。インストール範囲は「Only on this account」。
  - インストール先は `53able/bittern` のみ（installation 192349113）。
  - 秘密鍵は1つ生成し、secret に登録した後、手元のコピーを削除した。
- ラベル `autorelease: pending` と `autorelease: tagged` を作成した。
- merge 方式を squash のみにした（merge commit と rebase は無効）。squash コミットのタイトルは PR タイトル、本文は PR 本文。
- main を保護した。
  - 必須チェックは `pr-title`・`typecheck`・`test`。いずれも GitHub Actions（app_id 15368）のものに限る。
  - `enforce_admins` を有効にし、PR を必須にした（承認数 0）。

## 受け入れ基準の確認結果

| 確認したこと | 結果 | 根拠 |
| --- | --- | --- |
| secret が未設定のとき、workflow が失敗し何も作らない | 確認済み | PR #2 の merge 後の実行 49097679137 が failure で終わった。ログは「secret が未設定です: RELEASE_APP_CLIENT_ID RELEASE_APP_PRIVATE_KEY」。リリースPRと tag はどちらも0件だった |
| v0.1.0 が 9ffc94f を指す | 確認済み | `gh release create` で作成した。tag の object は commit `9ffc94f950a065d0e7b5ba92898c04605439b2be` |
| 監査が Release のある tag で成功する | 確認済み | 手動実行 49097715726 が success |
| `feat`（破壊的変更を含む）の merge から5分以内にリリースPRができる | 確認済み | secret 登録後の再実行から24秒で PR #3 `chore(main): release 0.2.0` ができた。作成者は app/bittern-release |
| 0.x では破壊的変更でも minor が上がる | 確認済み | `feat!:` の PR #2 で 0.1.0 から 0.2.0 になった |
| リリースPRが版番号・lockfile・CHANGELOG の変更を含む | 確認済み | PR #3 の変更は manifest、CHANGELOG.md、package.json、package-lock.json の4ファイル。lockfile はルートの `version` 2行だけ |
| リリースPRで必須チェックが自動で走る | 確認済み | PR #3 で `pr-title`・`typecheck`・`test` が起動し、すべて pass |
| merge から10分以内に tag と Release が1つずつでき、本文に PR 番号付きの見出しが載る | 確認済み | PR #3 の merge から25秒で tag `v0.2.0`（988031b）と Release `v0.2.0` ができた。本文の見出しは「⚠ BREAKING CHANGES」と「機能」で、`#2` 付き |
| tag 時点の `package.json` の版 | 確認済み | `v0.2.0:package.json` の `version` は `0.2.0` |
| Release 作成後に再実行しても重複しない | 確認済み | 再実行は success。Release は2件、tag は v0.1.0 と v0.2.0 の2件のまま。開いているリリースPRは0件 |
| 規約違反のタイトルで merge できない | 未検証（本番） | 単体テストで検証済み。本番では、違反タイトルの PR が出たときに記録する |
| `fix:` だけで patch が上がる | 未検証 | 最初の `fix:` の PR で記録する |
| リリースしない型だけではリリースPRを作成・更新しない | 未検証 | 最初の `docs:` などの PR で記録する |
| 同時 merge でもリリースPRは1本 | 未検証 | 発生した時点で記録する |
| tag 作成後・Release 作成前の失敗からの再実行 | 未検証 | 発生した時点で記録する |
| 監査が本番で失敗し、通知が届く | 未検証 | 初めて失敗したときに記録する |

## 監視

secret 登録（2026-12-13 10:21 UTC 頃）の後2時間は、53able が Actions の実行結果と `release-audit` の毎時実行を見る。
