# 007　Zustand導入タスク

Execution mode　single-session。T1〜T7 完了。[検証結果](results.md)

|ID|作業|Files|Depends on|Done when|Verify|
|---|---|---|---|---|---|
|T1|セッションと取得順の回帰試験を追加|tests/sync-browser.mjs|none|AC1・AC2。別アカウントへの再ログイン、遅延応答の逆転、片側の取得失敗を再現する試験が現行版で通る|npm run build && node tests/sync-browser.mjs|
|T2|通知操作の回帰試験を追加|tests/browser.mjs|none|AC3。通知更新だけでは列の取得回数が増えず、通知から最新のタスクが開く|npm run build && node tests/browser.mjs|
|T3|依存を追加|package.json, package-lock.json|none|AC5。追加の直接依存がzustandだけでクリーンインストールに成功する|npm ci && npm ls --depth=0|
|T4|ストアを作成し単体試験を追加|src/web/workspace-store.ts, tests/workspace-store.test.mjs|T3|AC1・AC2・AC3。独立した2ストア、一覧の一括更新、通知更新時の参照維持の試験が通る|npm run build && node --test tests/workspace-store.test.mjs|
|T5|一覧と集中照合を接続|src/web/workspace.ts, src/web/app.tsx|T1, T4|AC1・AC2・AC4。取得順の回帰試験と集中モード試験が通り、確定済み一覧の二重管理が残らない|npm run build && node tests/sync-browser.mjs && node tests/focus-browser.mjs|
|T6|通知の購読を分離|src/web/inbox.tsx, src/web/workspace.ts, src/web/app.tsx|T2, T5|AC3。通知の試験が通り、Workspace本体で通知配列を購読していない|npm run build && node tests/browser.mjs|
|T7|全体を検証し測定結果を記録|README.md, specs/007-zustand/results.md|T6|AC1〜AC5。全検査が成功し、単一JSの容量と導入前との差が記録されている|npm run typecheck && npm test && npm run test:browser && wc -c dist/web/app.js|

## Parallel streams

T1〜T3はファイルが独立する。依存の再インストールとビルドで node_modules と dist を共有するため、同じ作業ツリーでは直列に実行する。T5とT6は同じファイルに触れるので分離しない。

## Review

受け入れ条件は全5件に検証先がある。ストア単体、実ブラウザでの結合と同期、既存のHTTP契約と応答比較を含む。認証・DB移行は対象外。実装前にストアの範囲と所有者をユーザーが確認する。共有処理のレビューでは、別の担当者が取得世代とセッション破棄の順序を重点確認する。
