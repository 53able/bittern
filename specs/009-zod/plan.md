# 009　Zod導入計画（全24経路承認済み）

[仕様案](spec.md) ・ [実装タスク](tasks.md)

## Approach
[Zod 4.6.7](https://github.com/colinhacks/zod/releases/tag/v4.6.7) を固定する。現在の rpcInput は型情報をHonoに渡すだけで、readJson と各機能が検証を担う。新しいヘルパーはスキーマを受け取り、[z.input](https://zod.dev/basics) を hc 用に公開する。検証に成功した箇所では safeParse の data（z.output）を使う。移行中は既存ヘルパーと併用し、全経路が切り替わった時点で旧形式を削除する。

機能ごとに項目スキーマを組み合わせて作成・置換・差分更新を表す。判定順が重要な箇所は同じスキーマの項目を順番に検証し、エラーを既存の reject と RequestError に対応付ける。Zodのエラー配列順や文言には依存しない。日程の整合性や所有権などの業務判定は既存の処理に残す。

## Trade-Offs
- [Hono標準のJSON validator](https://hono.dev/docs/guides/validation#manual-validator) はContent-Typeに依存する。readJsonを残すと検証位置の管理が必要だが、ヘッダー省略と権限判定順を維持できる。全クライアントでヘッダーが必須になり、判定順の互換試験が通る場合に一括検証を再検討する。
- [Zodのobject](https://zod.dev/api#objects) は既定で未知キーを除く。後段で参照する値を落とさないよう、必要な項目を明示し、旧処理が参照する元の入力を保持する。RPC型は既知キーに限定する。[optional内の既定値](https://zod.dev/v4/changelog#defaults-applied-within-optional-fields) と一律の型変換は避ける。未知キー拒否はAPI仕様改定時に検討する。
- サーバーに限定するとフォームの即時フィードバックは現状のまま。画面でも同じ検証が必要になった時点で配信量と共有範囲を再評価する。

## Files Affected と呼び出し元
- package.json、package-lock.json、src/server/http.ts、新規 src/server/validation.ts。jsonLimit、readJson、rpcQuery、rpcFiles、空応答の契約を維持する。
- src/server/{projects,task-input,tasks}.ts。src/web/{api,editor,schedule} が使う型の公開名を保つ。作成時はバケットによる状態決定、更新時は所有権とproject_idの検証が先行する。
- src/server/{app,accounts}.ts。登録時のメール判定とログイン時の文字数・空白処理を区別し、パスワード照合、セッション発行を維持する。
- src/boards/views.ts、src/details/{labels,comments,notifications}.ts。ボードは本文を一度だけ読み、対象解決後に項目を検証する。通知は配信処理、read検証、対象検索の順を保つ。
- scripts/build.mjs、tests/{http-auth,http-body,http-contract,api,views,details}.test.mjs、tests/rpc-types.ts、新規 tests/validation.test.mjs、specs/009-zod/results.md。

## Feature flag
不要。永続化と公開APIの変更がなく、各段階の差分を独立して戻せる。互換試験に差が出た段階で次への展開を止める。

## Sequencing
移行前の実測を固定し、共通部とプロジェクト・タスクで型推論と差分更新を確認する。その方式が成立してから認証と残りの機能へ適用する。旧ヘルパーは最後の利用元が消えてから撤去し、全体を再検証する。

## Stop conditions / Escalation
同等の設計案が残る、同じ原因で3回連続失敗、タスク内の修正が累計5回に達する、仕様と現行動作の矛盾、テスト外のデータ削除・移行が必要な場合は停止する。認証失敗の情報量、照合手順、トークン発行条件、権限による応答差が変わる場合も停止する。秘密を除いた再現条件、期待値と実測値、影響、選択肢と推奨案を依頼者に伝え、回答まで該当変更を保留する。
