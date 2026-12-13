# 013 Tasks

実行モード: 1つのセッションで依存の順に進める。置き換えは機械的なので、タスクごとにセッションを分ける必要はない。

| ID | 作業 | Depends on | Files | Done when | AC |
| --- | --- | --- | --- | --- | --- |
| T1 | 来歴テストに「haru」の出現場所の検査を追加する | none | `tests/provenance.test.mjs` | 置き換え前の状態で、新しい検査2件が失敗する | AC1, AC2 |
| T2 | 配布物と単体テストを Kotoi に置き換える | T1 | `src/web/*`、`public/index.html`、`assets/icon.svg`、`scripts/build.mjs`、`server.mjs`、`package.json`、`package-lock.json`、`.gitignore`、`tests/*.test.mjs` | `npm run typecheck` と `npm test` が成功する。配布物の検査（AC1）が通る | AC1, AC3 |
| T3 | ブラウザテストを置き換えて通す | T2 | `tests/*-browser.mjs`、`tests/browser.mjs`、`tests/schedule-parity.mjs` | `npm run test:browser` が成功する | AC4 |
| T4 | 文書と過去の記録を置き換える | T2 | `README.md`、`NOTICE.md`、`AGENTS.md`、`docs/glossary.md`、`specs/001`〜`012`（例外を除く） | 全ファイルの検査（AC2）が通る。README の無効化手順が新しいキー名になっている | AC2, AC5 |

## 整合性チェック

- [x] AC1〜AC5 は、いずれかのタスクの Done when で確認する
- [x] Out of Scope（データ移行、動画、ローカル名、API）に触れるタスクはない
- [x] 011 の来歴テストの方式を拡張している
- [x] Trade-Offs に、不採用の案と切り替える条件を書いた
- [x] テストの種類を網羅している（単体、結合、ブラウザ）。API とマイグレーションは変更しない
- [x] 検査を先に追加し、置き換えはそのあとに行う
