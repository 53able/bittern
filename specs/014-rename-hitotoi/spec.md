# 014 製品名を Kotoi から Hitotoi に変更する

## Goal

公開前に J-PlatPat で確認したところ、「ＫＯＴＯＩ」に第9類・第42類（電子計算機用プログラム、その提供）の先の出願（商願2026-087760）があった（[012 の商標調査](../012-legal-residual/trademark.md)）。製品名を **Hitotoi**（「一つの問い」から）に変更する。Hitotoi は J-PlatPat と USPTO で同一の商標が0件だった。

## 方針

[013](../013-rename-kotoi/spec.md) と同じ。内部の識別子も含めてすべて変え、保存済みのブラウザデータは引き継がない。012・013 の記録は当時の名前のまま残す。LICENSE の著作権者は「Hitotoi contributors」、公開するリポジトリ名は `hitotoi` にする。

## Acceptance Criteria

| ID | 条件 |
| --- | --- |
| AC1 | 配布物に「haru」「kotoi」（大文字小文字を問わない）が含まれない。来歴テストが確認する |
| AC2 | コミット対象の全ファイルで旧名が出てくるのは、経緯の記録（`NOTICE.md`、`docs/glossary.md`、`specs/012`〜`014`）だけ。来歴テストが確認する |
| AC3 | 画面のタイトル、アイコン、起動ログ、`package.json` の `name`、LICENSE の著作権者が Hitotoi になっている |
| AC4 | `npm run typecheck`、`npm test`、`npm run test:browser` が成功する |
| AC5 | `main` を親のないコミット1件で作り直し、clone 先で `npm ci`、型検査、`npm test` が成功する |

## Out of Scope

013 と同じ（データ移行、動画、ローカル名、API）。

## 結果（2026-12-13）

- 来歴テストの旧名の検査を `/haru|kotoi/i` に広げ、置き換え前の状態で失敗することを確認した。
- 経緯の記録（012〜014、NOTICE.md、用語集、来歴テスト）以外で、`KOTOI`・`Kotoi`・`kotoi` を `HITOTOI`・`Hitotoi`・`hitotoi` に置き換えた。対象は保存キー、チャンネル名、ドラッグのデータ形式、環境変数、パッケージ名 `hitotoi-tasks`、LICENSE の著作権者、アイコン「H」。置き換える前に、「kotoi」を一部に含む別の単語がないことを確認した。
- NOTICE.md と用語集は手で直した。NOTICE.md の一括置換で経緯の「次の名前 Kotoi」まで置き換わったため、元に戻した。
- 型検査、`npm test`（66件）、比較76件、`npm run test:browser`（PASS 43件）が成功した。
