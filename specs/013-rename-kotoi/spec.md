# 013 製品名を Haru から Kotoi に変更する

> 公開前の J-PlatPat の確認で「ＫＯＴＯＩ」に先の出願（商願2026-087760、第9類・第42類）が見つかり、[014](../014-rename-hitotoi/spec.md) で Hitotoi に再変更した。以下は当時の記録。

## Goal

「Haru」には、同じ名前のタスク管理アプリと、第9類の登録商標「HARU」がある（[012 の商標調査](../012-legal-residual/trademark.md)）。公開前に、製品名を **Kotoi**（「事・問い」から）に変更する。

## 決定事項

| 問い | 回答 |
| --- | --- |
| 新しい名前 | Kotoi（簡易調査では完全一致の製品や登録なし） |
| 内部の識別子 | ブラウザの保存キー、タブ間通信のチャンネル名、ドラッグのデータ形式も含めてすべて変える。保存済みのデータ（集中モードの選択、問い）は引き継がない |
| 過去の作業記録 | specs 001〜011 の Haru も Kotoi に置き換える。用語集に「旧名 Haru」と書く |
| 例外 | 012 の商標調査の記録（`trademark.md`）と、012・013 で名前の変更の経緯を説明する箇所は Haru のまま残す |

## Acceptance Criteria

| ID | 条件 |
| --- | --- |
| AC1 | 配布物（`src`、`public`、`assets`、`scripts`、`server.mjs`、`schedule.mjs`、`package.json`）に「haru」（大文字小文字を問わない）が含まれない。来歴テストがこれを確認する |
| AC2 | コミット対象の全ファイルで「haru」が出てくるのは、許可した経緯の記録（`NOTICE.md` の公開前の確認、`docs/glossary.md` の旧名の行、`specs/012-legal-residual/`、`specs/013-rename-kotoi/`）だけ。来歴テストがこれを確認する |
| AC3 | 画面のタイトル、アイコン、サーバーの起動ログ、`package.json` の `name` が Kotoi になっている |
| AC4 | `npm run typecheck`、`npm test`、`npm run test:browser` が成功する。保存キーやチャンネル名を変えても、タブ間の同期と集中モードの動作が変わらない |
| AC5 | README の、集中モードや問いを無効にする手順が新しいキー名になっている |

## Out of Scope

- 保存済みのブラウザデータの移行
- 作成済みの動画（`out/`、Git 管理外）のファイル名や表示素材の変更
- ローカルの作業ディレクトリ名と T3 のプロジェクト名
- API の経路と項目名（もともと Haru という名前を含まない）

## Open Questions

なし

## 結果（2026-12-13）

- T1: 来歴テストに名前の検査を2件追加し、置き換え前の状態で失敗することを確認した。
- T2: 135ファイルで、`HARU`・`Haru`・`haru` をそれぞれ `KOTOI`・`Kotoi`・`kotoi` に置き換えた。対象は保存キー、チャンネル名、ドラッグのデータ形式、環境変数 `KOTOI_TEST_REACT`・`KOTOI_SCHEDULE_REFERENCE_PORT`、パッケージ名 `kotoi-tasks`、アイコン「K」。置き換える前に、「haru」を一部に含む別の単語がないことを確認した。
- T3: `npm run test:browser` の全スクリプトが成功した。
- T4: 文書と過去の記録を置き換えた。012 の調査記録は、当時の名前のまま残した。NOTICE.md に、旧名から変更した経緯を記載した。
- 型検査、`npm test`（66件）、比較76件が成功した。
