# 008　Hono RPC 実装タスク

Execution mode　Epic-sized。4ストーリーを順番に実装する。各ストーリー内は1セッションで順次実行し、別セッションでも [仕様](spec.md) と [計画](plan.md) と直前の検証結果から再開できるようにする。T1〜T16 完了。T2 は型専用参照に変更した。[検証結果](results.md)

|ID|作業|Files|Depends on|Done when|Verify|
|---|---|---|---|---|---|
|T1|既存契約を固定|tests/http-contract.test.mjs, tests/http-body.test.mjs, tests/http-auth.test.mjs|none|AC2・3。ヘッダー省略、認証順序、正規表現、HEAD・405、空応答が移行前に通る|npm test|
|T2|型宣言を毎回生成|scripts/build.mjs, package.json, tsconfig.web.json|none|AC1。既存distがない環境で型検査とビルドが成功する|npm run typecheck && npm run build|
|T3|応答と入力の型を保持|src/server/http.ts, src/server/context.ts|T1|AC1・3。応答種別の型を保持しHTTP契約試験が通る|npm test|
|T4|認証ルートを公開|src/server/app.ts, src/server/accounts.ts, tests/rpc-types.ts|T2, T3|AC1・2。実ルート由来の登録・ログインの型で正常例と意図した型エラー例が通る|npm run typecheck && npm test|
|T5|共通通信層を作る|src/web/rpc.ts, src/web/api.ts, tests/rpc-client.test.mjs|T4|AC2・3。トークン変更、401、204・304、失敗時の通知抑止、成功時の通知回数の試験が通る|npm test|
|T6|認証の呼び出しを移す|src/web/app.tsx, src/web/api.ts, src/web/workspace.ts|T5|AC2。登録、再ログイン、別アカウント切り替えが成功する|npm run test:browser|
|T7|一覧と更新の実ルート型を公開|src/server/projects.ts, src/server/tasks.ts, src/server/app.ts|T6|AC1・3。プロジェクトとタスクの各経路が型に含まれ、HTTP契約を維持する|npm run typecheck && npm test|
|T8|ボードと通知の実ルート型を公開|src/boards/views.ts, src/details/notifications.ts, src/server/app.ts|T7|AC1・3。列移動と通知の実経路を型付きで参照できる|npm run typecheck && npm test|
|T9|ページングと操作を型付け|src/web/rpc.ts, src/web/models.ts, tests/rpc-types.ts|T8|AC1・3。不正なパス・メソッド・入力・応答参照は失敗し、正しい呼び出しが通る|npm run typecheck|
|T10|一覧・ボード・通知を接続|src/web/workspace.ts, src/web/inbox.tsx, src/web/app.tsx|T9|AC3。複数ページ、通知競合、列移動、集中完了と同期の試験が通る|npm run test:browser|
|T11|作成と差分更新を接続|src/web/editor.tsx, src/web/schedule.tsx, src/web/rpc.ts|T9|AC3。未編集値の保持、変更の解除、繰り返しの試験が通る|npm run test:browser|
|T12|詳細ルーターの型を保持|src/details/comments.ts, src/details/labels.ts, src/details/attachments.ts|T10, T11|AC4。詳細ルートの入出力型を保持し既存の応答比較が通る|npm test|
|T13|詳細ルートを結合|src/server/app.ts, tests/rpc-types.ts, src/web/rpc.ts|T12|AC1・4。関連種別と添付IDの正常例、必須値欠落の型エラー例が通る|npm run typecheck|
|T14|詳細と添付を接続|src/web/details.tsx, src/web/files.tsx, tests/details-browser.mjs|T13|AC4。詳細操作、複数添付、取得内容の一致、失敗時の表示を確認できる|npm run test:browser|
|T15|旧経路を撤去|src/web/api.ts, src/web/rpc.ts, tests/architecture.test.mjs|T14|AC5。任意パスと応答型を受ける旧APIがなく、ブラウザにサーバー実装が入らない|npm test && npm run typecheck|
|T16|検証結果を記録|README.md, specs/008-hono-rpc/results.md|T15|AC1〜5。全検査が成功し、対象経路・JS容量・未確認範囲が記録されている|npm run typecheck && npm test && npm run test:browser|

## 検証上の注意

T2で tests/rpc-types.ts が存在する段階から型検査に含まれるようにする。失敗例には @ts-expect-error を用い、型の緩みによる未使用エラーも検出する。T7・T8・T12では実ルート型の推論結果を生成宣言で確認し、T9・T13で正負の検査を自動化する。T2の配信チェックはesbuildの入力一覧を使う。公開型が広いままの実装を合格にしない。

## Story stops / Parallel streams

- A　T1〜T6。開始前に今回の承認を待つ。型検査と認証の契約を実証できたら続行する。
- B　T7〜T11。開始・終了時の追加承認なし。型・契約・ブラウザ試験の成功が前提。
- C　T12〜T14。開始・終了時の追加承認なし。ファイル互換を維持できない場合は計画の停止条件に従う。
- D　T15〜T16。全検査後に結果を報告して終了する。
- T1とT2は独立する。ビルド先と共通通信層の競合を避けるため既定は直列。共通経路のレビューでは実装者以外が認証順、型の欠落、304処理、書き込み回数を重点確認する。
