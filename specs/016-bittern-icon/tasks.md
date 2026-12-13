# 016 アイコン制作と組み込み

1セッションで依存順に進める。

| タスク | 依存 | 対象 | 完了条件と検証 |
| --- | --- | --- | --- |
| T1 原画を描く | なし | assets/icon.svg | AC1〜4、7、9を原画と16・32・64pxの実寸表示で確認 |
| T2 配信する | T1 | scripts/build.mjs、src/server/assets.ts、public/index.html | AC8のタブ用URLから原画と同じSVGを取得できる |
| T3 画面に載せる | T2 | src/web/app.tsx、public/style.css | AC5、6、10、11をログイン前後で確認 |
| T4 回帰検証 | T3 | tests/browser.mjs | AC5、6、8、10、11の画面テストと型検査・既存テストが通る |
