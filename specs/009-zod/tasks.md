# 009　実装タスク

全24経路の移行と検証が完了。[検証記録](results.md)

|ID|作業|Files|Depends on|Done when|Verify|
|---|---|---|---|---|---|
|S1a|HTTP契約を固定|tests/http-auth.test.mjs, tests/http-body.test.mjs, tests/http-contract.test.mjs|none|AC2。本文境界と複合エラーの移行前期待値が通る|npm test|
|S1b|更新契約を固定|tests/api.test.mjs, tests/views.test.mjs, tests/details.test.mjs|none|AC3。省略・解除・未知キーと失敗後の再取得が現行実装で通る|npm test|
|S1c|依存を固定|package.json, package-lock.json|S1a, S1b|AC4。追加直接依存がzod 4.6.7のみ|npm ls zod --depth=0|
|S1d|検証とRPC型の共通部|src/server/http.ts, src/server/validation.ts, tests/validation.test.mjs|S1c|AC1・2。型推論とエラー変換の試験が通る|npm run typecheck && npm test|
|S2a|プロジェクト3経路|src/server/projects.ts, tests/rpc-types.ts|S1d|AC1・3。作成と置換のタイトル必須、差分更新の省略を型とHTTPで確認できる|npm run typecheck && npm test|
|S2b|タスク3経路|src/server/task-input.ts, src/server/tasks.ts, tests/rpc-types.ts|S2a|AC1〜3。所有権の優先、日程、バケット、304の回帰試験が通る|npm run typecheck && npm test|
|S3a|登録とログイン|src/server/app.ts, src/server/accounts.ts, tests/http-auth.test.mjs|S2b|AC1・2。登録失敗と共通401が移行前に一致する|npm run typecheck && npm test|
|S3b|ボード6経路|src/boards/views.ts, tests/views.test.mjs|S2b|AC1〜3。対象解決順と列移動の試験が通る|npm run typecheck && npm test|
|S3c|ラベル5経路|src/details/labels.ts, tests/details.test.mjs|S2b|AC1・3。一括設定の省略・nullと不正IDの試験が通る|npm run typecheck && npm test|
|S3d|コメント・関連・通知5経路|src/details/comments.ts, src/details/notifications.ts, tests/details.test.mjs|S3c|AC1〜3。関連種別と通知の422・403の判定順が一致する|npm run typecheck && npm test|
|S4a|旧型指定を撤去|src/server/http.ts, tests/rpc-types.ts, scripts/build.mjs|S3a, S3b, S3d|AC1・4。24経路すべてがスキーマ由来で、ブラウザにZodが入るとビルドが失敗する|npm run typecheck && npm run build|
|S4b|結果を記録|specs/009-zod/results.md|S4a|AC1〜4。全試験の成功と配信量を記録済み|npm run typecheck && npm test && npm run test:browser|

整合確認　AC1〜4に検証タスクあり。対象は2＋3＋3＋6＋5＋4＋1＝24経路。DB移行なし。共有HTTP処理と認証は仕様作成者以外によるレビューを推奨する。
