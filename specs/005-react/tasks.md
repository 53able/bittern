# 005　実装タスク

Execution mode　single-session。T1〜T10 完了。パスはリポジトリ基準。[検証結果](results.md)

|ID|作業・AC|Files|Depends on|Done when|Verify|
|---|---|---|---|---|---|
|T1|既存動作を記録 AC1–5|tests/react-list-browser.mjs|none|既存リストの操作結果と計測値を再現できる|node tests/react-list-browser.mjs --baseline|
|T2|依存と型検査を準備 AC4|package.json, package-lock.json, tsconfig.web.json|T1|npm ci 後にTSXを含め型検査が通る|npm ci && npm run typecheck|
|T3|境界検査を広げる AC4|tests/architecture.test.mjs|T2|TSXからの禁止依存を動的importでも検出できる|node --test tests/architecture.test.mjs|
|T4|表示データを共通化 AC1|src/web/task-list.ts, tests/list-rows.test.mjs|T1|表示条件の単体試験と旧版の操作比較が通る|npm test && node tests/react-list-browser.mjs --baseline|
|T5|専用ルートで行を描く AC1,2|src/web/react-list.tsx, scripts/build.mjs|T3,T4|本番バンドルを単独でブラウザに読み込める|npm run build && node tests/react-list-browser.mjs --bundle|
|T6|公開パスを限定 AC4|src/server/assets.ts, tests/hono.test.mjs|T5|GET・HEADと未許可パスの拒否が既存契約を満たす|npm test|
|T7|表示の切替と破棄を結合 AC1–4|src/web/app.ts, src/web/task-list.ts, tests/react-list-browser.mjs|T6|両設定で表示往復、読み込み失敗、ログアウト、操作回数の検査が通る|npm run build && node tests/react-list-browser.mjs --both|
|T8|基本操作と詳細画面で試行設定を切り替える AC1,3|tests/browser.mjs, tests/details-browser.mjs|T7|試行設定で両スクリプトがReactの行を確認して通る|BITTERN_TEST_REACT=on node tests/browser.mjs && BITTERN_TEST_REACT=on node tests/details-browser.mjs|
|T9|同期と集中モードを回帰検査 AC2,3|tests/sync-browser.mjs, tests/focus-browser.mjs, tests/react-list-browser.mjs|T8|両設定で既存試験が通り、React有効時にAC2を満たす|npm run test:browser && BITTERN_TEST_REACT=on npm run test:browser && node tests/react-list-browser.mjs --both|
|T10|比較結果をまとめる AC4,5|specs/005-react/results.md|T9|全検査が成功し、両方式の測定値と採否の提案がある|npm run typecheck && npm test && node tests/react-list-browser.mjs --compare|

T1で比較用スクリプトの各モードを用意する。T5の単体読み込みはT6のHono配信を使い、アプリの起動なしで確認した。T8とT9の環境変数はテスト側から対象タブの試行フラグを設定するために使う。

## Parallel streams / review
T2–T3とT4は編集箇所が分かれるが、ビルド先を共有するため検証は直列で行う。レビュー時には実装担当以外が、イベントの二重実行、同一行へのフォーカス復帰、ログアウト時の破棄を重点確認する。比較結果をレビューするまで既定値は変更しない。
