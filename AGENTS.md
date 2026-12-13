# AGENTS.md

Bittern は Vikunja のクリーンルーム実装です。リポジトリ全体で毎回守る制約だけを書きます。用語は [docs/glossary.md](docs/glossary.md)、レビュー観点は [docs/review-items.md](docs/review-items.md) を参照してください。

## Never

- 上流（Vikunja）のソースコードを読まない。読んだ人やセッションは Bittern の実装を書かない。理由: クリーンルームの前提が崩れ、AGPL-3.0 の派生物とみなされる恐れがある。代わりに、公開ドキュメントか比較用環境の HTTP 応答で確認する。
- 上流のコード・CSS・SVG・翻訳文・ドキュメント本文をコピーしない。比較データ（`docs/*.json`）には、テストが送った値とステータスなどの射影だけを保存する。
- 製品名・アイコン・画面・ログ・動画の表示素材に「Vikunja」を使わない。名前は比較対象を事実として示す場合に限る（[NOTICE.md](NOTICE.md)）。
- `git push --mirror`、`--all`、`--tags` を使わない。公開するのは `main` だけにする（`git push <リモート> main`）。理由: 作業ブランチ、T3 のチェックポイント参照、タグ `legacy/initial` には、旧名と作業用ファイルを含む過去の内容が残っている。

## Ask first

- 依存パッケージの追加。ライセンスが `tests/provenance.test.mjs` の許可リスト外なら追加しない。
- 新しいトップレベルのファイルやディレクトリの追加。録画素材や作業記録のスナップショットのようなローカルの作業用ファイルは `.gitignore` に入れる。

## Always

- 変更後に `npm run typecheck` と `npm test` を実行する。来歴の検査（`tests/provenance.test.mjs`）も含まれる。
- NOTICE.md や README に法的な主張を書くときは、リポジトリで確認できる事実か、作成者の自己申告かを区別する。
