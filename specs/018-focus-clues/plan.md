# Plan: 018-focus-clues
Spec: ./spec.md

## Approach

集中画面（`src/web/focus-view.tsx` の `FocusPanel`）に、問いと同じ扱いで新しい部品 `FocusClues` を差し込む。問いの `FocusQuestion` が `?questions=off` で描画されない実装と同じ形で、`?clues=off` のときは描画も通信もしない。

- データ取得はタスク詳細（`src/web/details.tsx`）と同じ経路を使う。関連タスクと添付は `api.task(id)` の `related_tasks` と `attachments`、コメントは `tasks/:taskId/comments` の一覧を使う。
- 添付のプレビューは `src/web/attachment-preview.tsx` の `AttachmentPreview` と `attachmentPreviewType` を再利用する。
- 一件の切り替えでは、`FocusQuestion` と同じく `key` に利用者IDと世代（`state.generation`）を入れて部品を作り直し、前の一件の結果を捨てる。古い要求の応答は、部品が外れていれば反映しない。

## Trade-Offs

| 選択 | 採用理由 | 不採用案 | 切り替える条件 |
| --- | --- | --- | --- |
| 既存 API を画面側で組み合わせる | サーバーと互換範囲に触れない | 手がかり用の新しい API | 通信回数が問題になる（集中を開くたびに体感で遅い）とき |
| 表示専用 | 編集の同期や競合を持ち込まない | 欄からコメント投稿 | 1週間の試用で、投稿のために詳細へ戻る回数が目立つとき |
| コメントは最新3件 | 集中画面を一覧化しない | 全件をスクロール表示 | 3件では経緯が追えないと試用で分かったとき |
| 世代を `key` にした作り直し | `FocusQuestion` と同じ方式で、取り違えを防げる | 部品内で ID を比較して破棄 | なし（既存方式に合わせる） |

## Files Affected

- `src/web/focus-clues.tsx` — 新規。取得、3区分の表示、プレビューの開閉。
- `src/web/focus-view.tsx` — `FocusClues` の差し込みと `?clues=off` の判定。
- `public/style.css` — 手がかり欄の配置。
- `tests/focus-clues-browser.mts` — 新規の画面テスト。
- `package.json` — `test:browser` に上記テストを追加する。
- `README.md` — 集中モードの節に手がかり欄と `?clues=off` を追記する。

実装時に、`src/web/app.tsx`（API の受け渡し）、`src/web/models.ts`（関連タスクの `done` の型）、`src/web/details.tsx`（関係名の export）も変更した。挙動は変えていない。理由は results.md に記録した。

## Feature flag

`?clues=off`（URL パラメーター）。既存の `?questions=off` と同じ形式で、問題があれば利用者が個別に止められる。

## Sequencing

1. 取得と表示の部品を作る（ほかの全工程がこれに依存する）。
2. 集中画面に差し込み、無効化パラメーターを入れる（部品が必要）。
3. 画面テストと README（差し込み後でないと確認できない）。

## Stop conditions / Escalation（問い合わせ先: 作者、待機中は変更を進めない）

- 同等の2案で判断できない → 作者に質問して待機する。
- 同じ原因でテストが3回連続で失敗する、または修正の試行が計5回に達する → 停止して報告する。
- spec と矛盾する既存の挙動を見つけた（例：集中の切り替えで `generation` が変わらない）→ 停止して報告する。
- サーバー、API、SQLite スキーマの変更が必要になった → Constraints に反するため停止して報告する。
