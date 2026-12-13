# 設計診断と境界決定

## 観察と変更コスト

対象は HTTP の受け渡し。src/server/app.ts は認証、順次探索、例外変換、ファイル配信、DB の生存期間を一括管理する。src/server/context.ts の Route は Node の req/res と真偽値を要求し、Extension はルートとタスク表示の加工を兼ねる。直接 node:http を参照する7本に加え、Route の利用側も移行対象になる。現行の静的グラフは [台帳](boundary-inventory.json) を参照。未追跡ソースのため変更頻度と担当チームの履歴は不明。以下の所有者はコード上の責任を表す。

| 利用者・目的 | 現在の所有箇所と変更理由 | 入出力・依存・同時変更先 | 維持を確認するテスト |
|---|---|---|---|
| 利用者が登録・認証する | server/accounts、app。認証契約 | 資格情報と Bearer から利用者を決定。SQLite、暗号処理 | api、sync-browser |
| 利用者が一覧・階層を編集する | server/projects、tasks、task-input。HTTP 変換 | ID・クエリ・JSON から一覧や更新結果へ。database、http、context と連動 | api、parity |
| 利用者が予定・列を更新する | tasks/model・schedule、boards/filter・placement は規則、tasks/update は更新手順 | TaskChanges から TaskWrite へ。server/task-store、boards/views が保存 | task-update、task-store、views、schedule-parity |
| 利用者が詳細と通知を扱う | details/comments・labels・attachments・notifications は HTTP と SQL、relations は関係規則 | JSON または multipart から一覧・バイト列へ。表示加工は app も使用 | details、compat、details-browser |
| ブラウザが画面を開く | server/app、web/app。配布と起動 | HTML、CSS、ESM を dist/web から取得。web/tab-sync は再試行規則、他の web モジュールは画面側 | browser、sync-browser |

現状では HTTP 変更が共通 Context と各機能に波及する。初回は全機能の再検証が必要。移行後は URL の追加を該当ルーターと契約テストに閉じ、横断変更は共通ミドルウェアで検証する。全機能を同じ npm build と単一リリースで扱い、外部チームの同時リリースは想定しない。追加の運用負荷は実行時依存2件の保守。

## 状態と失敗時の回復

| 状態 | 所有・更新 | 並行性と回復 |
|---|---|---|
| DB 接続 | app ごとの生成元 | Node close と直接テストの終了で各接続を一度だけ破棄。プロセス全体に共有しない |
| 認証セッション | accounts が発行、照合、失効 | リクエストごとに利用者 ID とハッシュを保持。期限切れは再認証。別リクエストへ共有しない |
| タスクと列 | task-store と既存の列移動処理 | 同期トランザクション内に await を持ち込まない。失敗で一括取消。応答喪失時は再取得し、完了を自動再送しない |
| 添付 | attachments が親タスクを照合 | 非同期読込後も再照合し一括保存。途中失敗でロールバック |
| 通知・下書き | notifications が期限到来時に登録、web が下書きを所有 | 読取時の重複防止、同項目の後勝ち、再取得の再試行を維持 |

## 境界の比較と提案

| 案 | 得るもの | 残る結合と判定 |
|---|---|---|
| 境界なし | 最小の初期変更 | Hono が旧ディスパッチを包むだけで二重管理になるため不採用 |
| ソース単位 | HTTP と規則を別々にテスト | ビルドは共有。今回採用 |
| 独立パッケージ | 別バージョンで配布可能 | 契約調整を要する。別の配布先ができたら再検討 |
| 別プロセス | 障害を隔離 | SQLite の所有、再試行、監視が複雑化。独立運用の要件が出たら再検討 |

既存の一次元境界 TaskStore は tasks/update が所有する。実装は server/task-store、代替はメモリ実装。Hono の Context を渡さず、利用者 ID、Task、変更値を渡す。起動入口は互換用の窓口。各機能の SQL は残るため、フレームワークから全データアクセスが独立するとは言えない。汎用 Repository や HTTP を写す別の型は増やさない。将来同じ規則が複数の入力経路に複製された時点で、その規則の抽出を見直す。

## 検証

移行前に npm test が31件成功し、固定比較15＋36＋25件が一致した。npm run test:browser は3本成功し、双方向反映は4 ms と3 ms。依存台帳の検査は31モジュール、72依存で違反・循環ゼロ。静的検査だけではミドルウェアの順序、通知一覧取得による書き込み、HEAD の挙動を判定できない。Hono 移行後の検査は未実行。
