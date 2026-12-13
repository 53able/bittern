# Release checklist: 017-release-automation（PR #2）

確認日：2026-12-13。対象はアプリの実行時コードではなく、CI・リリースの設定と、`.mjs` から `.mts` への改名。

- [x] plan.md の Feature flag 判断どおり: 不要（理由：アプリの実行時コードではなく CI の設定。停止は `gh workflow disable release-please.yml`）
- [x] flag 不要時のロールバック手順：
  - 自動化だけを止める：`gh workflow disable`。手順は docs/release-setup.md の「停止と再開」にある。
  - 実装PRごと戻す：差し戻しの PR では必須チェックが報告されなくなる。先に必須チェックを外してから revert する。手順は docs/release-setup.md の「実装PRそのものを差し戻すとき」にある（2026-12-13 追加）。
  - 確認方法：停止後に main へ merge しても、release-please の実行が起きないこと。
- [x] 展開方式：段階的な有効化。canary などの割合指定は使わない（CI 設定のため）。
  1. App・ラベル・merge 方式・保護を設定する。
  2. 実装PRを merge し、secret 未設定で止まることを確かめる。
  3. v0.1.0 を作る。
  4. secret を登録し、リリースPR 0.2.0 ができることを確かめる。
  5. リリースPRを merge し、tag と Release ができることを確かめる。
  - 各段で次に進む条件は、docs/release-setup.md の各手順に書いた確認コマンドの結果。
- [x] 自動ロールバック条件：N/A。リリースは人間がリリースPRを merge したときだけ起きる。誤ったリリースは次の patch で前に進めて直す（README「コントリビュート」）。
- [x] migration：N/A。SQLite のスキーマ変更とデータの移行は無い。
- [x] expand-and-contract：N/A
- [x] backfill：N/A
- [x] 冪等性：
  - release-please は既存の tag と Release を見て処理を飛ばす。
  - workflow は `concurrency: release-please`（`cancel-in-progress: false`）で直列にする。
  - 監査は読み取りだけ。
  - 再実行で重複しないことの本番での確認は、手順6の #5 で行う。
- [x] roll-forward 計画：誤った版は、revert の `fix:` とリリースPRで次の patch を出す。tag と Release は削除しない（README）。
- [x] 大規模移行：N/A
- [x] Observability：
  - `release-audit` が毎時17分（UTC）に、20時間を超えて Release の無い `vX.Y.Z` tag を検出する。日時を読めない tag も報告する。
  - workflow の失敗は GitHub の標準通知で届く。
- [x] rollback.md：作らない。戻しにくいのは tag・Release の作成とリポジトリ設定だけ。tag と Release は「削除しない」運用で、設定は API で戻せる。戻し方は docs/release-setup.md にまとめた。
- [x] flag debt：N/A（flag なし）
- [x] 初回ロールアウト後の監視：53able が、手順5（secret 登録）の後2時間見る。
  - 見るもの：Actions の実行結果、`release-audit` の毎時実行2回分、リリースPRと通常の PR で必須チェックが走るか。
  - 異常時は `gh workflow disable release-please.yml` で止め、Issue に起票する。
- [ ] 自動検知の発火の事前検証：**一部が未検証。**
  - 検証済み：secret 未設定時の停止は、手順3で本番で確かめる。監査の判定は単体テスト（tests/release.test.mts）で検証済み。
  - 未検証：監査が本番で失敗し、通知が届くこと。条件（Release の無い古い tag）を本番で作らない方針のため。初回の失敗時に通知の到達を確かめ、implementation_notes.md に記録する。

## 判定

リリース（PR #2 の merge）を進めてよい。ただし、先に次の2点が要る。

1. **所有者の設定が未実施：** docs/release-setup.md の手順1・2がまだ行われていない。2026-12-13 時点で、main は未保護、merge commit も rebase も許可、`autorelease` ラベルは0件、secret は0件。手順1・2を済ませてから merge する。
2. **PR #2 のタイトル変更：** `feat!: リリースを自動化し、直接起動を node server.mts に変える` にする。直接起動のコマンドが変わることを、v0.2.0 の release notes に破壊的変更として載せるため。
