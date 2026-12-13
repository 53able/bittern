# Boundary Ledger

## Scope

- Change ID: CHG-001
- Change: 公開 API v2 から個人用タスク管理を独立実装
- Impact class: low
- Included: 使い捨ての比較環境、ローカルの新規データ
- Excluded: 既存データの移行、共有、外部通知、公開運用

## Boundaries

| Boundary ID | Boundary | Entry | Output | Persistent state | Side effect | Failure / retry | Dependency | Owner | Source evidence | Confidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BND-001 | 認証 | register, login | token | アカウント | ローカルのみ | 重複時はログイン、失効時は再認証 | SQLite | src/server/accounts.ts, src/server/middleware.ts | tests/hono.test.mjs, tests/http-auth.test.mjs | observed | continue |
| BND-002 | プロジェクト | projects | id | 所有者ごとの領域 | 配下のタスクも削除 | 作成の応答喪失時は再取得 | SQLite | src/server/projects.ts | https://vikunja.io/help/projects/ | inferred | continue |
| BND-003 | タスク | projects/{id}/tasks | title, done | ローカルDB | 完了を各ビューに反映 | 更新失敗は再読込、削除済みは再作成しない | SQLite | src/server/tasks.ts | https://vikunja.io/help/tasks/ | inferred | continue |
| BND-004 | ボード | views, buckets | 列とタスク | SQLite | 完了と配置の同期 | 上限エラー時は列を再取得 | プロジェクト | src/boards/views.ts | docs/compat-v2.json, tests/views.test.mjs | observed | continue |
| BND-005 | コメント・ラベル・関連 | comments, labels, relations | コメント、ラベル、逆向きの関連 | SQLite | 関連を双方に表示 | 重複時は再取得、コメントは再送前に一覧を確認 | タスク所有者 | src/details/comments.ts, src/details/labels.ts | docs/compat-v2.json, tests/details.test.mjs | observed | continue |
| BND-006 | 添付 | attachments | メタデータとバイト列 | SQLite | 親タスク削除で消去 | 不明時は一覧を照合してから再送 | タスク所有者 | src/details/attachments.ts | docs/compat-v2.json, tests/http-body.test.mjs | observed | continue |
| BND-007 | 繰り返し | PATCH task, PUT bucket/tasks | 次の期限・列・通知時刻 | SQLite | 同一タスクを再開 | 完了再送前に期限を確認 | タスク所有者 | src/tasks/schedule.ts | docs/schedule-v2.json, tests/views.test.mjs | observed | continue |
| BND-008 | アプリ内通知 | notifications | 一覧・既読状態 | SQLite | 取得時に期限到来分を作成 | 同じタスクと時刻で重複防止 | タスク所有者 | src/details/notifications.ts | tests/api.test.mjs, tests/browser.mjs | observed | continue |
| BND-009 | HTTP 配信 | GET, HEAD, /api/v2/ | 本文とヘッダー | なし | 静的ファイル取得 | 不明な画面は404、保護対象は認証を先に確認 | Hono, Node.js | src/server/app.ts, src/server/assets.ts | tests/http-contract.test.mjs | observed | continue |
| BND-010 | MCP 読み取り | stdio の JSON-RPC（initialize または server/discover、tools/list、tools/call） | 1人分のタスク、コメント、ラベル、添付のメタデータ、関連 | SQLite（読み取り専用で開く） | なし。取得内容は AI クライアントへ渡る | 応答ごとに独立、未対応の版は -32022 か対応版を返す | SQLite、`BITTERN_USER` | src/mcp/main.ts, src/mcp/protocol.ts, src/mcp/tools.ts | tests/mcp.test.mjs, specs/018-mcp-read/plan.md | observed | continue |

## Stop decision

- Status: continue
- Missing information: 本番の権限・復旧手順は対象外。
- Next investigation or owner confirmation: 開発者が隔離DBで作成・完了・再開・削除・空タイトル・再取得を比較。障害時はプロセスを停止し、退避したDBを復元する。部分成功時は保存済みの各リソースを確認する。
