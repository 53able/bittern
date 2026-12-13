# 016 Bittern アイコンの実装計画

[承認済み仕様](spec.md)に基づき、制作から検証までを一度に行う。

## Approach / Trade-Offs

README が既に64pxで参照する SVG を原画とし、ビルド時に同じファイルを配信用にコピーする。解像度別の書き出しは不要。16pxで輪郭が潰れる場合はまず原画を簡略化する。別図柄が必要になったら利用者に相談する。

## Files Affected / Sequencing

1. `assets/icon.svg` を描き、3サイズで確認する。
2. `scripts/build.mjs` と `src/server/assets.ts` で既存の静的配信リストに1件加え、`public/index.html` から参照する。
3. `src/web/app.tsx` の両画面で同じブランド表示を使う。`public/style.css` の既存の文字色と集中モード用スタイルは維持する。
4. `tests/browser.mjs` でログイン前後を確認する。APIや保存形式は変えない。

## Feature flag

表示素材の変更のみでデータ移行がなく、差し戻せるため不要。

## Stop conditions / Escalation

仕様と既存動作の矛盾、設計上の判断保留、同じ原因で3回のテスト失敗、合計5回の修正試行、テスト外データの変更が必要になった場合は該当作業を止め、利用者に状況を伝える。
