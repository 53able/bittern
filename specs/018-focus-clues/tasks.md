# Tasks: 018-focus-clues
Execution mode: single-session（3タスクの結合が強く、diff は1回で読める量）

## T1: 手がかり部品を作る
- [x] Status
- Done when: `FocusClues` がタスク1件のコメント最新3件・添付名・関連タスクを3区分で描画し、`npm run typecheck` が通る
- Depends on: none
- Files: `src/web/focus-clues.tsx`, `public/style.css`
- Verify: `npm run typecheck`

## T2: 集中画面に差し込む
- [x] Status
- Done when: 集中画面の問いの下に手がかり欄が出て、`?clues=off` では欄が出ない
- Depends on: T1
- Files: `src/web/focus-view.tsx`
- Verify: `npm start` で手動確認（自動の確認は T3）

## T3: 画面テストを追加する
- [x] Status
- Done when: `tests/focus-clues-browser.mts` が AC1〜AC9 を検証して通る
- Depends on: T2
- Files: `tests/focus-clues-browser.mts`, `package.json`
- Verify: `npm run build && node tests/focus-clues-browser.mts`

## T4: README と全体の検証
- [x] Status
- Done when: README の集中モードの節に手がかり欄と `?clues=off` が書かれ、`npm run typecheck`、`npm test`、`npm run test:browser` がすべて通る
- Depends on: T3
- Files: `README.md`
- Verify: `npm run typecheck && npm test && npm run test:browser`

## AC と検証タスクの対応

| AC | タスク |
| --- | --- |
| AC1〜AC9 | T3 |
| Constraints（サーバー無変更、互換比較に加えない） | T4 の `npm test`（parity・compat・schedule-parity が変わらず通る） |
