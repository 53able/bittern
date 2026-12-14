# Plan: 019-better-auth
Spec: ./spec.md

## Approach
- `src/server/auth.ts`（新規）で `betterAuth()` を1つ作る。`database` には `openDatabase()` が返す同じ `DatabaseSync` を渡し、テストの `:memory:` でも同じ接続を共有する。プラグインは `username`、`bearer`（`requireSignature: true`）、`twoFactor`（TOTP）。
- `src/server/app.ts` で `app.on(['GET','POST'], '/api/auth/*', ...)` を `/api/v2` より前に登録する。`auth.handler(c.req.raw)` の応答から `better-auth.session_token`・`better-auth.session_data` の `Set-Cookie` を除き、`better-auth.two_factor` だけを通す。レート制限と Origin 検査は `auth.handler` 経由でしか効かないため、サインイン等をサーバー内部から `auth.api` で呼ぶ経路は作らない。
- `sessionGuard`（`src/server/middleware.ts`）は `auth.api.getSession({headers})` の結果から `ownerId = Number(user.id)` を設定する。`Env` から `hash` を除く。`/api/v2` の各ルーターは `ownerId` だけに依存しているので変更しない。
- スキーマは現行パターン（`database.ts` の `CREATE TABLE IF NOT EXISTS`）に沿って手書き SQL で持つ。better-auth の `getMigrations()` は実行時には使わず、テストで「作成・追加すべき表と列が0件」を確かめる検査にだけ使う。
- user モデルは `modelName: 'users'`、`fields` で既存列に対応付ける。不足列（`name`、`email_verified`、`image`、`updated_at`、`display_username`、`two_factor_enabled`）は `ALTER TABLE ADD COLUMN` で既定値付きで足す。`users.password_hash`（NOT NULL）は表を再構築せず、user の追加項目として既定値 `''` を入れて満たす。パスワードの実体は better-auth の account 表（`provider_id = 'credential'`）に置く。
- 移行（`src/server/migrate-auth.ts`、新規）：`PRAGMA user_version` で版を管理する。未移行なら、DB ファイルを `.data/db.sqlite.pre-019-<時刻>` に退避し、1トランザクションで列追加・新表作成・既存 `users.password_hash` を account 表へ複写・`user_version` 更新を行う。旧 `sessions` 表は残す。
- パスワードの hash/verify は現行と同じ scrypt `salt:hex`（salt 16バイト、鍵長64）を `emailAndPassword.password` に渡し、既存ハッシュと新規ハッシュを同じ形式に揃える。
- username プラグインは現行規則（1〜64文字、文字種制限なし、表示名の正規化なし）に設定し、大小無視の一意性は既存の `COLLATE NOCASE` に任せる。
- プラグインの列は各プラグインの `schema.user.fields` で snake_case の既存列に対応付ける（`displayUsername→display_username`、`twoFactorEnabled→two_factor_enabled`）。対応付けないと camelCase の列が別に作られる（T1）。
- シークレットは `createHonoApp({authSecret})` の引数で受け取る。`server.mts` の起動時に `src/server/auth-secret.ts`（新規）が `BETTER_AUTH_SECRET` を読み、未設定または32文字未満なら待ち受け前に終了コード1で終わる。テストは毎回生成した値を引数で渡す。ブラウザ試験の起動にも環境変数を渡す。
- レート制限：`enabled: true`、`storage: 'memory'`、`customRules` で `/sign-in/username` を `/sign-in/email` と同じ 3回/10秒にする。IP は `createApp` の fetch ラッパーで受信した `X-Forwarded-For` と専用ヘッダーを消し、ソケットのアドレスを専用ヘッダー（例：`x-bittern-client-ip`）に入れて `advanced.ipAddress.ipAddressHeaders` に指定する（`rateLimit` の下ではない。T1）。制限は接続元 IP × 経路の単位。
- 画面：`src/web/auth-api.ts`（新規）で `/api/auth/*` を素の `fetch` で呼び、`set-auth-token` ヘッダーを `session.start()` に渡す。2FA の2段目は同一オリジンの `fetch` が cookie と `Origin` を自動で付けることに頼る。2FA の有効化とパスワード変更はトークンを作り直すので、応答の `set-auth-token` で差し替える。`list-sessions` の応答に含まれる他セッションのトークンは画面に出さない。better-auth のクライアントライブラリは使わない。`/api/v2` の呼び出し（`rpc.ts`）は Bearer 送信のまま。アカウント設定画面（パスワード変更、セッション、2FA）を `src/web/account.tsx`（新規）に置く。
- 比較ハーネス（`tests/parity.mts`・`compat.mts`・`schedule-parity.mts`）は、Bittern 側のトークン取得を `/api/auth` に変え、照合時に期待値から `/register`・`/login` の2件を除く。`docs/*.json` は変更しない。

### 呼び出し元の依存（Brownfield）
- `accounts.authenticate` の呼び出し元は `sessionGuard` だけ。依存しているのは「401 で `Authentication required` を返す」「`ownerId` が数値」の2点。前者は `sessionGuard` 内で better-auth の結果が null のとき同じ `reject(401, ...)` を投げて保つ。
- `c.get('hash')` の利用は `/logout` だけ（廃止）。
- `registration`・`credentials`（Zod）と `rpcInput` の利用は `/register`・`/login` だけ。`ApiType` から消えるため、`src/web/app.tsx` の `api.client.register/login` は型エラーになる。T7 で置き換えるまで `npm run typecheck` は失敗するため、T4〜T7 は同じ作業ブランチ上で続けて行い、途中で main 向けに出さない。
- テストの register/login ヘルパーは 17 ファイルに散在する（`grep -l /login tests/*.mts`）。

## Trade-Offs
| 選択 | 採用理由 | 不採用案 | 切り替える条件 |
| --- | --- | --- | --- |
| better-auth で置き換え | 利用者の選択。レート制限・セッション管理・2FA を自前で書かずに済む | 自前で強化（依存0、スキーマ自由） | T1 で bearer のみの 2FA サインインが成立しない、または `node:sqlite`（ドキュメント上 RC）で整数 id が扱えない → 停止して再選択 |
| 既存 `users` 表に対応付け | `projects.owner_id` を書き換えずに済み、移行が列追加と複写で終わる | better-auth 既定の `user` 表を新設して id 対応表を持つ | `fields` 対応付けで日時列 `created`（ISO 文字列）を better-auth の `createdAt` として読めない → `created` を対応付けず `created_at` 列を別に追加する案へ |
| `password_hash` を既定値 `''` の追加項目で満たす | 表の再構築（外部キーを持つ表の作り直し）を避ける | 表を再構築して列を削除 | 追加項目の既定値が insert に入らない → 表の再構築案（追加の承認が必要） |
| 現行形式の scrypt を hash/verify に渡す | 既存ハッシュをそのまま使え、ロールバック後の旧版でも新規ユーザーの照合形式が同じ | better-auth 既定ハッシュ＋旧形式を verify で判別 | better-auth の既定形式に移る必要が出たとき（今回は無し） |
| 手書き SQL ＋ `getMigrations()` で差分0を検査 | 現行パターンと同じで、起動時の DDL が差分レビューで読める | 起動時に `runMigrations()` | better-auth の版上げで差分検査が頻繁に壊れる → 実行時移行へ |
| レート制限を memory に保存 | 単一プロセス前提で表が増えない | `storage: 'database'` | 複数プロセス化、または再起動で制限が消えることが問題になったとき |
| 画面は素の fetch | 依存（nanostores 等）を画面の束に入れない。呼ぶ経路は約10個 | `better-auth/react` クライアント | 呼ぶ経路が増えて型の手書きが負担になったとき |
| `requireSignature: true` | DB の平文トークンだけでは認証できない（T1 で確認） | 既定（false） | なし（署名を外すと DB 漏えいでなりすませる） |
| シークレットは環境変数のみ | `.data/` ごと漏れても署名を作れない（利用者が選択） | `.data/auth-secret` に自動生成 | なし（変えるなら spec の変更） |
| session cookie を除去 | `/api/auth` の認証も Bearer に揃え、ログアウト後に cookie のセッションを残さない（利用者が選択） | 既定のまま返す | better-auth の版上げで cookie 名が変わった → テストが検出するので名前を更新 |

## Files Affected
- `package.json`, `package-lock.json` — `better-auth` を追加
- `src/server/auth.ts`（新規）— `betterAuth()` の設定
- `src/server/auth-secret.ts`（新規）— 環境変数のシークレットの検査（保存しない）
- `src/server/migrate-auth.ts`（新規）— 退避と移行
- `src/server/database.ts` — 新表と列追加の DDL、移行の呼び出し
- `server.mts` — 起動前のシークレット検査
- `src/server/app.ts` — `/api/auth/*` の登録、session cookie の除去、`/register`・`/login`・`/logout` の削除、IP ヘッダーの付け替え
- `src/server/middleware.ts` — `sessionGuard` の置き換え
- `src/server/context.ts` — `Env` から `hash` を削除
- `src/server/accounts.ts` — 削除（scrypt の hash/verify は `auth.ts` へ移す）
- `src/web/auth-api.ts`（新規）、`src/web/app.tsx`、`src/web/account.tsx`（新規）、`src/web/rpc.ts`、`src/web/api.ts`、CSS — 画面
- `tests/auth.test.mts`・`tests/auth-migration.test.mts`・`tests/auth-secret.test.mts`・`tests/auth-rate-limit.test.mts`・`tests/auth-sessions.test.mts`・`tests/auth-2fa.test.mts`（新規）、`tests/account-browser.mts`（新規）、`tests/fixtures/session.mts`（新規、共通ログインヘルパー）
- 既存テスト 17 ファイル — register/login ヘルパーの差し替え
- `tests/parity.mts`, `tests/compat.mts`, `tests/schedule-parity.mts` — トークン取得と照合範囲
- `README.md`, `docs/boundaries.md`（BND-001）— 認証の説明と互換範囲
- `tsconfig.server.json`, `tsconfig.web.json`, `tests/tsconfig.json` — `skipLibCheck: true`（実装中に追加）。better-auth の型定義が DOM の型（`CryptoKey`、`JsonWebKey`）と `bun:sqlite` を参照し、`lib: ES2023` では通らないため。自前のコードの型検査は変わらない

## Feature flag
不要（理由: spec に Rollback 基準は無く、旧認証と新認証を同時に持つと攻撃面が2倍になる）。代わりのロールバック手順：プロセスを停止し、退避ファイル `.data/db.sqlite.pre-019-*` を `db.sqlite` に戻し、前の版（v0.2.x）で起動する。移行後に作ったユーザー・データは失われる。この手順を README に書く。

## Sequencing
1. T1 検証（理由: 未確認事項（node:sqlite での整数 id、bearer のみの 2FA、日時列の形式、トークン保存形式、署名付きトークン）の答えで T2 以降の設計が変わる）
2. T2 依存追加とシークレット（理由: T3 以降が import する）
3. T3 スキーマと移行（理由: better-auth が起動時に表を要求する）
4. T4 認証の差し替え（理由: T3 の表が必要。ここで旧経路を消す）
5. T7 ログイン画面（理由: T4 で `ApiType` から register/login が消え、画面の型検査が通らなくなる）
6. T5 既存テストと比較ハーネスの移行（理由: `npm run check` を緑に戻す。画面の型検査を含むので T7 の後）
7. T6a→T6b→T6c 強化機能のサーバー側テスト（レート制限、セッションとパスワード、2FA）（理由: T4 の設定に対する受け入れ確認。`auth.ts` を共有するので直列。T7・T5 と並列可）
8. T8 アカウント設定画面（理由: T7 の auth-api.ts を使う）
9. T9 文書とブラウザ試験（理由: 最終形の挙動を記述する）

## Stop conditions / Escalation（問い合わせ先: 53able〈High-risk reviewer: 認証・SQLite スキーマ・来歴〉、GitHub Issue https://github.com/53able/bittern/issues 。待機中は変更を進めない）
- S1 同等の2案で判断できない → 53able に質問し待機
- S2 同じ原因でテスト3連続失敗 / 修正試行が計5回 → 停止して報告
- S3 spec と矛盾する既存挙動 → 停止して報告
- S4 テスト外の DB（利用者の `.data/db.sqlite` を含む）で移行を初めて実行する前 → 承認を待つ。テストは `:memory:` と一時ディレクトリの複製だけで行う
- S5（解消済み）session トークンの平文保存 → シークレットを環境変数に限ることで受け入れ（2026-12-13）
- S6（解消済み）2FA の2段目は cookie が必要 → 2段目だけ cookie を許す（2026-12-13）。今後 `node:sqlite` で整数 id の user を作れなくなった場合は停止して報告
- S7 `users` 表の再構築や既存列の型変更が必要になった → spec の制約外。停止して承認を待つ
- S8 `npm install` で許可リスト外のライセンスが lockfile に入った → 追加をやめて報告
- S9 `docs/*.json` の変更や `--record` が必要になった → AGENTS.md の Ask first。停止して確認
- S10 認証の差分が出来上がった時点で、見た目が正しくても PR 作成前に 53able の人間レビューを依頼する（自己承認しない）
