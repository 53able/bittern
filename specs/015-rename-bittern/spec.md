# 015 製品名を Hitotoi から Bittern に変更する

## Goal

公開前に、利用者（作成者）が製品名を動物の名前にすると決めた。J-PlatPat と USPTO で5候補を確認し（[012 の商標調査](../012-legal-residual/trademark.md)）、**Bittern**（サンカノゴイ）を採用する。Bittern は USPTO の有効な商標が0件、J-PlatPat ではソフトウェアの区分（第9類・第42類）に同一の称呼の商標がない。

## 方針

[013](../013-rename-kotoi/spec.md)、[014](../014-rename-hitotoi/spec.md) と同じ。内部の識別子も含めてすべて変え、保存済みのブラウザデータは引き継がない。012〜014 の記録は当時の名前のまま残す。LICENSE の著作権者は「Bittern contributors」、公開するリポジトリ名は `bittern` にする。

## Acceptance Criteria

| ID | 条件 |
| --- | --- |
| AC1 | 配布物に「haru」「kotoi」「hitotoi」（大文字小文字を問わない）が含まれない。来歴テストが確認する |
| AC2 | コミット対象の全ファイルで旧名が出てくるのは、経緯の記録（`NOTICE.md`、`docs/glossary.md`、`specs/012`〜`015`）だけ。来歴テストが確認する |
| AC3 | 画面のタイトル、アイコン、起動ログ、`package.json` の `name`、LICENSE の著作権者が Bittern になっている |
| AC4 | `npm run typecheck`、`npm test`、`npm run test:browser` が成功する |
| AC5 | `main` を親のないコミット1件で作り直し、clone 先で `npm ci`、型検査、`npm test` が成功する |

## 残るリスク

- J-PlatPat の称呼の類似検索（第9類・第42類）で、「ＢｉｔＵＮ」（ビタン）と「ＰＩＴＴＡＮ」（ピッタン）が出た。同一ではないが、読みが近い。
- 調査は作成者がブラウザで行ったもので、専門家の調査ではない。EUIPO などは未調査。

## Out of Scope

013 と同じ（データ移行、動画、ローカル名、API）。

## 結果（2026-12-13）

- 来歴テストの旧名の検査を `/haru|kotoi|hitotoi/i` に広げ、置き換え前の状態で3件失敗することを確認した。
- 経緯の記録（012〜015、NOTICE.md、用語集、来歴テスト）以外で、`HITOTOI`・`Hitotoi`・`hitotoi` を `BITTERN`・`Bittern`・`bittern` に置き換えた。アイコンの文字は「B」にした。
- NOTICE.md と用語集は手で直した。NOTICE.md の残るリスクを、Bittern の調査結果に差し替えた。
- 型検査、`npm test`（66件）、`npm run test:browser`（PASS 43件）が成功した。
- `main` を親のないコミット1件で作り直した。`--no-tags` で空のディレクトリに clone し、`npm ci`、型検査、`npm test`（66件）が成功した。clone 先の旧名は経緯の記録にだけある（AC5）。
