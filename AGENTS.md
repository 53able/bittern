# AGENTS.md

Bittern は Vikunja のクリーンルーム実装です。リポジトリ全体で毎回守る制約だけを書きます。用語は [docs/glossary.md](docs/glossary.md)、レビュー観点は [docs/review-items.md](docs/review-items.md) を参照してください。

## Commands

- 検証の入口: `npm run check`（ビルド、型検査、`npm test`。来歴の検査 `tests/provenance.test.mts` を含む）
- 1ファイルだけ試す: `npm run build && node --test tests/<名前>.test.mts`（テストは `dist/` を読むので先にビルドする）
- ブラウザの試験: `npm run test:browser`（`agent-browser` コマンドが必要。`npm run check` には含まない）

## Never

- 上流（Vikunja）のソースコードを読まない。読んだ人やセッションは Bittern の実装を書かない。理由: クリーンルームの前提が崩れ、AGPL-3.0 の派生物とみなされる恐れがある。代わりに、公開ドキュメントか比較用環境の HTTP 応答で確認する。
- 上流のコード・CSS・SVG・翻訳文・ドキュメント本文をコピーしない。比較データ（`docs/*.json`）には、テストが送った値とステータスなどの射影だけを保存する。
- 製品名・アイコン・画面・ログ・動画の表示素材に「Vikunja」を使わない。名前は比較対象を事実として示す場合に限る（[NOTICE.md](NOTICE.md)）。
- `git push --mirror`、`--all`、`--tags` を使わない。公開するのは main 向け PR の作業ブランチだけにし、ブランチ名を指定して push する（`git push -u <リモート> <ブランチ>`）。main は PR の merge で更新する。理由: 作業ブランチ、T3 のチェックポイント参照、タグ `legacy/initial` には、旧名と作業用ファイルを含む過去の内容が残っている。例外は、リリース自動化（release-please）が GitHub 上で作る `vX.Y.Z` tag とリリースPRのブランチだけ。手元で tag を作って push しない（代わりにリリースPRを merge する）。

## Ask first

- 依存パッケージの追加。ライセンスが `tests/provenance.test.mts` の許可リスト外なら追加しない。
- 新しいトップレベルのファイルやディレクトリの追加。承認後に `tests/provenance.test.mts` の `knownTopLevel` に足す。録画素材や作業記録のスナップショットのようなローカルの作業用ファイルは、代わりに `.gitignore` に入れる。
- 比較データ（`docs/*.json`）の再取得（`--record`）。理由: 差分が README の互換範囲の主張を変える。
- SQLite のテーブル・列の変更。理由: 既存の `.data/db.sqlite` を読めなくなる恐れがある。
- CI・リリースの設定とブランチ保護の変更。理由: 必須チェックを外すと、この文書の制約を機械で守れなくなる。

## Always

- 変更後とコミット前に `npm run check` を実行する。
- 画面（`src/web/`、`public/`）に触れる変更では、`npm run test:browser` も実行する。agent-browser がない環境では、画面テストを省いたことを報告する。理由: 兄弟要素の key の重複など、画面テストでしか検出できない不具合がある（018-focus-clues）。
- NOTICE.md や README に法的な主張を書くときは、リポジトリで確認できる事実か、作成者の自己申告かを区別する。

## Owners

- Spec approver: 53able
- High-risk reviewer（認証、SQLite スキーマ、CI・リリース設定、来歴と法的な表記）: 53able
- MCP list owner: 53able
- Escalation（停止時の問い合わせ先）: GitHub Issue（https://github.com/53able/bittern/issues）

## When uncertain

推測で進めない。同等に見える2案がある、spec と既存の挙動が矛盾する、取り消しにくい操作の前、のいずれかでは停止して Owners に質問する。
