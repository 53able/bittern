# 実装と検証

計画承認後に依存順で実施し、T0〜T12 を完了した。表の旧ファイル名は移行前の対象を示す。

| ID | 作業と主な対象 | 依存 | 完了条件・検証 | 基準 |
| --- | --- | --- | --- | --- |
| T0 | 現状を記録する。tests、boundary-inventory.json | なし | npm test と npm run test:browser が通り、現状の依存台帳を検査済み | A3、A6 |
| T1 | 変更前の複製と合成DBを準備する。tests/api.test.mjs、tests/views.test.mjs | T0 | 旧形式の添付と両完了経路の再取得値をテストで再現できる | A4、A5 |
| T2 | 型検査とビルドを追加する。package.json、tsconfig群、ロックファイル | T0 | npm ci 後に npm run typecheck と npm run build が通る | A1 |
| T3 | 日程規則を抽出する。schedule.mjs、src/tasks、tests/schedule.test.mjs | T1、T2 | DBなしで月末・相対通知・異常入力のテストが通る | A5、A7 |
| T4 | 完了と配置の契約を定義する。src/tasks、src/boards | T3 | メモリ実装で両経路の期待値と保存失敗を検証できる | A5、A7 |
| T5 | 保存とHTTPを結線する。server.mjs、views.mjs、src/server | T4 | 実SQLiteで途中失敗時のロールバックと日程25件の一致を確認する | A3、A5 |
| T6 | 認証、階層、通知を移す。src/server、notifications.mjs | T5 | api.test と基本15件が通り、再起動後も所有者が一致する | A2、A3、A4 |
| T7 | 詳細機能を移す。comments、labels、attachments | T5 | details.test と拡張36件が通り、旧添付のバイト列が一致する | A3、A4 |
| T8 | タブ同期を分離する。public/app.js、src/web/sync | T2 | ブラウザなしで再試行・通知集約・購読解除を検証できる | A6、A7 |
| T9 | 一覧と編集を型付けする。src/web、public/index.html | T8 | 型検査を通り、既存URLから全画面用モジュールを取得できる | A1、A2 |
| T10 | 依存検査を自動化する。tests、package.json | T4、T8 | 禁止import、循環、外部型流入の反例で失敗し、製品コードでは通る | A7 |
| T11 | 互換入口と配布を確認する。server.mjs、README.md、scenarios/live.mjs | T6、T7、T9、T10 | クリーンビルドから npm start と直接起動が成功し、全製品ロジックが strict 検査対象になる | A1、A2 |
| T12 | 全体を再検証する。tests、既存の比較記録 | T11 | npm test、npm run test:browser、旧DBの再起動確認がすべて通る | A3–A7 |

## 移行前の結果

- Node.js 26.13.1 で22件のテスト成功。記録済みの15件、36件、25件に一致。
- ブラウザ3本成功。タブ間の反映は3ミリ秒と6ミリ秒。通信障害を注入した場合は再試行で復帰した。
- 11ファイルの静的 import 9件は台帳上で禁止依存・循環ともに0件。実行時の呼び戻しは診断書に記載した。

## 移行後の結果

- A1・A2　Node.js 26.13.1 で npm ci、npm run typecheck、npm run build が成功。npm start で検証用アプリを起動し、ビルド後の node server.mjs でも 4198 番の画面とモジュール配信を確認。製品ソースはサーバー20本、画面11本。旧版の server.mjs と schedule.mjs の呼び出し方は薄い互換入口で維持した。
- A3　npm test は31件成功。Vikunja v2.8.0 の保存済み比較データの基本15件、詳細36件、日程25件で対象項目が一致。全 API の一致は検証していない。
- A4　旧版で2人分の合成データを作成し、新版で更新、新版を再起動、旧版で再度開いた。所属、所有者、添付バイト列、他アカウントからのアクセス拒否を確認。検証専用の旧版とスクリプトはローカルの out/legacy と out/upgrade-check.mjs に保存した。
- A5　tests/views.test.mjs は両経路で完了後の応答と再取得結果を検証。tests/task-store.test.mjs では列更新時に SQLite のトリガーで失敗を起こし、タスクと配置が両方戻ることを確認した。
- A6　npm run test:browser の3本が成功。同一ブラウザで全件からプロジェクトへ8 ms、逆は3 ms。通信障害を注入した試行は1802 msで自動復帰。下書き保持、同じ項目の後勝ち、休止復帰、別アカウントの分離を確認した。時間は今回のローカル実測値。
- A7　テスト用の保存先とタイマーで更新・同期を検証。tests/architecture.test.mjs は実ソースの依存を検査し、禁止した型や循環を含む反例を検出した。移行前は boundary-inventory.json、移行後は [boundary-inventory-after.json](boundary-inventory-after.json) を参照。31モジュール、72依存で方向違反・循環ともに0件。

単一アプリのまま規則と外部入出力を分離した。ボードや詳細機能の一部は機能単位で HTTP と SQL を同じファイルに置き、全機能に一律の保存インターフェースを追加していない。
