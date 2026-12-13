# 003　Hono 移行タスク

実行モードは1セッションで依存順に進める。共通の Context と起動処理が多くの機能に関わるため、同時編集は行わない。承認前は設計と現行版の検証まで。以下のファイル名は src 配下の TypeScript を基本とし、テストと設定はリポジトリ起点で示す。

| ID | 作業 | Depends on | Files | Done when | 対応 |
|---|---|---|---|---|---|
| T01 | 現行版を退避 | none | out/pre-hono/ | 退避版が一時 DB で起動し、停止後に同 DB を開ける | A2 |
| T02 | HTTP 契約を固定 | T01 | tests/http-contract.test.mjs | 旧版で URL・HEAD・405/404・重複クエリ・応答ヘッダー・空本文の表が通る | A4 |
| T03 | 認証順序を固定 | T01 | tests/http-auth.test.mjs | 公開範囲、認証前の未知 URL、失効・ログアウト・別所有者と不正入力の組合せが旧版で通る | A3 |
| T04 | 本文と添付の境界を固定 | T01 | tests/http-body.test.mjs | 64 KiB と20 MiB の上限・超過、長さ未指定、壊れた JSON、Content-Type なし、複数ファイルの旧版結果を再現できる | A4 |
| T05 | Hono を固定 | T02,T03,T04 | package.json、package-lock.json | npm ci 後に両パッケージを import できる | A1 |
| T06 | 境界検査を拡張 | T05 | tests/architecture.test.mjs | Hono 型を持ち込む反例が検出され、既存の規則が通る | A6 |
| T07 | HTTP 共通処理を作る | T06 | server/context.ts、server/middleware.ts、server/http.ts | 型付き認証情報、本文制限、例外変換が npm run typecheck を通る | A1,A4 |
| T08 | 本人取得を先行移行 | T07 | server/accounts.ts、server/app.ts、tests/hono.test.mjs | app.request で本人の取得・未認証・失効の期待値が一致する | A1,A3 |
| T09 | 公開経路とログアウトを移す | T08 | server/accounts.ts、tests/hono.test.mjs | 登録からログアウト後の拒否まで Hono 経由で成功する | A3 |
| T10 | 一覧と階層を移す | T09 | server/projects.ts、server/tasks.ts、server/app.ts | 所有者別の一覧、複数ソート、PATCH/PUT、変更なし304が契約に一致する | A1,A4 |
| T11 | ビューと列を移す | T10 | boards/views.ts、server/app.ts、tests/views.test.mjs | 固定パスと数値 ID が区別され、両完了経路の再取得結果が一致する | A1,A6 |
| T12 | コメント・関連・ラベルを移す | T11 | details/comments.ts、details/labels.ts、server/app.ts | bulk と逆向き関連を含む詳細のテストが通る | A1,A4 |
| T13 | 添付を移す | T12 | details/attachments.ts、server/app.ts、tests/http-body.test.mjs | 読込後の所有権再確認、複数件の途中失敗時の全取消、ダウンロードバイト列が検証できる | A4,A6 |
| T14 | 通知を移す | T13 | details/notifications.ts、server/app.ts、tests/hono.test.mjs | HEAD と GET の応答・通知生成件数がそれぞれ旧版に一致する | A1,A4 |
| T15 | 画面配信と Node 起動を結線 | T14 | server/assets.ts、server/app.ts、server.mjs | 許可したファイルだけを配信し、既存の listen・address・close と再起動テストが通る | A2,A4 |
| T16 | 旧 HTTP 処理を撤去 | T15 | server/context.ts、server/http.ts、server/app.ts | 旧 Route、順次探索、Node req/res 引数の機能ハンドラーが残らず、strict 検査が通る | A1,A6 |
| T17 | 配布手順と証跡を更新 | T16 | README.md、docs/boundaries.md、.replacement/evidence/harness.json | 依存を含めた起動手順と検証対象ファイルが実態に一致する | A2 |
| T18 | 移行結果を照合 | T17 | specs/003-hono/tasks.md、specs/003-hono/boundary-inventory-after.json | 下記の全検査が成功し、既存の比較データに変更がない | A1,A2,A3,A4,A5,A6 |

## 検証方法

- T02〜T04 は移行前に npm test で固定する。T07〜T15 は npm run typecheck と対象の app.request テストを行い、移行中の未結線機能は成功扱いしない。
- T15 以降は実ソケットで tests/http-*.test.mjs を実行し、添付の Content-Disposition、Range、保護ヘッダー、ストリームの413も比較する。
- T18 は npm ci、npm run typecheck、npm test、npm run test:browser を順に実行する。既存31件と追加テスト、公式版との比較15＋36＋25件、ブラウザ3本、SQLite 失敗注入、依存検査を個別に確認する。旧版で作った合成 DB のセッション・添付・タスクを新版で読み、再起動と旧版への切り戻しを試す。
- npm start とビルド後の node server.mjs は一時 DB と専用ポートで確認する。実 DB にはテスト用の書き込みを行わない。

## 計画レビュー

A1〜A6 に検証先あり。対象外の画面改修・DB 変更なし。既存のタスク更新契約を再利用し、採用しなかった Hono 機能と見直し条件は plan.md に記録した。認証と添付は、可能なら仕様作成者以外にもエラーの優先順と所有者確認の順序をレビューしてもらう。

## 実装後の結果

T01〜T18 完了。Node.js 26.13.1 で検証。実装前のソース・ロックファイル・配布物はローカルの out/pre-hono に退避した。契約テストは旧版の退避コピーと移行版の両方で実行した。

| 項目 | 結果 |
|---|---|
| A1・A2 | 全経路を Hono に登録。npm ci、npm run typecheck、npm start、ビルド後の直接起動が成功。旧版で作成した一時 DB を新版で更新し、新版の再起動と旧版への切り戻し後もセッション、タスク、添付バイト列、他所有者のアクセス拒否が一致 |
| A3・A4 | 実ソケットの追加6テストが新旧双方で成功。app.request でも2件成功。期限切れと同時ログインの分離、HEAD による通知生成件数を確認 |
| A5 | npm test は既存31件と追加8件が成功。公式版の固定比較15＋36＋25件が一致し、3ファイルの SHA-256 も維持。ブラウザ3本成功。タブ間の双方向反映は各4 ms、障害注入後の自動復帰は1774 ms |
| A6 | [移行後の依存台帳](boundary-inventory-after.json) は33モジュール・82依存。方向違反・循環なし。Hono 型流入の反例検出、列更新と複数添付それぞれの途中失敗からの復元を確認 |

初回の統合テストは分割送信で3件失敗した。@hono/node-server の遅延生成リクエストを、グローバル置換を無効にした状態で bodyLimit が再生成できず、上限内でも500になった。src/server/app.ts のアダプターで長さの定まらない POST・PUT・PATCH を標準 Request に変換した。アダプター更新時は tests/http-body.test.mjs と tests/http-contract.test.mjs を再実行し、変換を外しても成功するか確認する。

ローカルの4198番で画面、モジュール、未認証時の401を確認。利用者の実データに検証用の書き込みは行っていない。公式版の検証範囲は指定項目に限る。
