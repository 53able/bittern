# Tasks: 019-mcp-read
Execution mode: single-session（新しいファイルが中心で、diff は1回で読める量）

## T1: 現行のプロトコル版を確認する
- [x] Status
- Done when: 公式の仕様で確かめた、対応するプロトコルの版と必須メソッドの一覧が plan.md の Approach に追記されている
- Depends on: none
- Files: `specs/019-mcp-read/plan.md`
- Verify: 追記の出典 URL を開いて照合する

## T2: 読み取り専用で DB を開き、利用者を解決する
- [x] Status
- Done when: `BITTERN_USER` と `DB_PATH` から利用者 ID を得て、未設定・該当なし・DB なしの場合は DB ファイルを作らずに終了コード1で終わる（AC9）
- Depends on: none
- Files: `src/mcp/main.ts`, `src/server/database.ts`（export の追加だけ）
- Verify: `npm run typecheck`

## T3: プロトコル層を作る
- [x] Status
- Done when: 旧方式（initialize、ping）と現行版（server/discover、要求ごとの版の確認と -32022）の両方に応答し、不正な JSON と未知のメソッドには JSON-RPC 2.0 のエラーを返す
- Depends on: T1
- Files: `src/mcp/protocol.ts`
- Verify: `npm run typecheck`

## T4: 2つのツールを実装する
- [x] Status
- Done when: `list_tasks` と `get_task` が AC2〜AC6 の形で応答する
- Depends on: T2, T3
- Files: `src/mcp/tools.ts`, `package.json`（`scripts.mcp`）
- Verify: `npm run build && BITTERN_USER=<名前> node dist/mcp/main.js` に手で JSON-RPC を送って確認する

## T5: テストを追加する
- [x] Status
- Done when: `tests/mcp.test.mts` が AC1〜AC9 と AC11 を検証し、旧方式と現行版の両方のクライアントの流れで `npm test` の中で通る
- Depends on: T4
- Files: `tests/mcp.test.mts`
- Verify: `npm test`

## T6: README と境界台帳を更新し、全体を検証する
- [x] Status
- Done when: README に AC10 の3項目、`docs/boundaries.md` に BND-010 があり、`npm run typecheck` と `npm test` が通る
- Depends on: T5
- Files: `README.md`, `docs/boundaries.md`
- Verify: `npm run typecheck && npm test`

## AC と検証タスクの対応

| AC | タスク |
| --- | --- |
| AC1〜AC9、AC11 | T5 |
| AC10 | T6 |
| 依存を追加しない | T6 の `npm test`（`tests/provenance.test.mts`）と package.json の差分確認 |

## Story stops（Epic: 018 → 019）

- 018 focus-clues: after（完了後に作者が試用して確認し、それから 019 に進む）
- 019 mcp-read: before（T1 で確認したプロトコルの版を作者に示してから T2 以降に進む。2026-12-13 に提示し、両方の版に対応すると決定済み）
- 書き込み（未起票）: 019 の試用後に、画面に反映されない問題の方針を決めてから spec を書く

## Parallel streams

使わない。018 と 019 はファイルが重ならないので並列にできるが、018 の試用結果で 019 の優先度が変わりうるため、順に進める。
