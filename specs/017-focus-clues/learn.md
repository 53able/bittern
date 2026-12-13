# Learn: 017-focus-clues

| 問い | 答え | 反映先 |
| --- | --- | --- |
| spec に漏れていた要件は？ | 添付のダウンロードに失敗したときの表示。手がかりの読み込み失敗（AC6）と区別する要件がなく、最初の実装は同じ表示を出していた | 実装とテストで対応（results.md）。spec の AC は変えていない |
| plan のアプローチは変わったか？ | 変わっていない。Files Affected に、API の受け渡し、型、関係名の共用の3ファイルが漏れていた | plan.md の Files Affected の後に追記 |
| Done when は緩すぎ/厳しすぎたか？ | T3 の「AC1〜AC9 を検証」は緩かった。テストは AC6 の問いの操作と、AC8 のタスク取得を確認しておらず、レビューで補った | tests/focus-clues-browser.mjs |
| rules / skill にすべきパターンは？ | 兄弟要素の key の重複。実装の手順が作るメモと HANDOFF が、このリポジトリの RI-002 と衝突すること | docs/review-items.md の RI-005 と RI-002、.gitignore |
| 次に spec にすべきものは？ | コメントの最新数件の取得方法、集中中の自動更新 | spec.md の Follow-on work |
| どのチェックがあれば防げたか？ | key の重複は、切り替え後に問いの欄が1つだけかの画面テスト（修正前に既存の question-browser が失敗、修正後に通過を確認）。メモの混入は `.gitignore` の除外 | tests/focus-clues-browser.mjs、.gitignore |

削除したルール: なし。RI-005 は画面の部品一般の注意で、既存の項目と重ならない。AGENTS.md は変えていない（リポジトリ全体で毎回必要な制約ではないため）。
