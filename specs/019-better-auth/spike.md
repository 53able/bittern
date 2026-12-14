# Spike: 019-better-auth T1

- 実施: 2026-12-13、better-auth 1.7.30、Node.js 26.13.1、`node:sqlite` の `:memory:`
- 方法: scratchpad で旧スキーマ（`users`・`sessions`・`projects`）と旧形式ハッシュのユーザー1件を作り、`auth.handler(new Request(...))` で HTTP 経路を叩いた。検証コードはコミットしていない。
- 設定: `user.modelName: 'users'`、`fields`（`emailVerified→email_verified`、`createdAt→created`、`updatedAt→updated_at`）、`generateId` は user だけ `false`、`username({min 1, max 64, validator 常に真, normalization なし})`、`bearer({requireSignature: true})`、`twoFactor()`、scrypt `salt:hex` の hash/verify、`advanced.ipAddress.ipAddressHeaders: ['x-bittern-client-ip']`

## plan の未確認5点

| # | 項目 | 結果 | 判定 |
| --- | --- | --- | --- |
| 1 | node:sqlite で整数 id の user を作れるか | 作れる。`users.id` は INTEGER のまま自動採番（新規ユーザーは 2）。API が返す id は文字列（`"2"`）。better-auth が作る `session`・`account`・`twoFactor` の `userId` 列は `text` で、整数の `users.id` を参照する（外部キー有効で挿入は成功）。 | 成立。`ON DELETE CASCADE` の動作は T3 で確認が必要 |
| 2 | Bearer だけで 2FA サインインを完了できるか | **できない。** 2FA ユーザーのサインインは `{twoFactorRedirect: true}` と HttpOnly cookie `better-auth.two_factor`（10分）を返す。cookie なしの `verify-totp` は 401 `INVALID_TWO_FACTOR_COOKIE`。cookie ありでも `Origin` が無いと 403 `MISSING_OR_NULL_ORIGIN`。cookie と `Origin` を付ければ 200 になり、`set-auth-token` で使えるトークンが返る。 | **S6 に該当**（spec「cookie には依存しない」と矛盾）。下記「判断が必要」 |
| 3 | `created`（ISO 文字列）を読み書きできるか | できる。既存行の `2026-01-02T03:04:05.000Z` をそのまま返し、新規行も同じ形式の TEXT で書く。ただし起動のたびに `Field created ... Expected date but got TEXT` などの WARN が3行出る。 | 成立。ログの扱いは T4 で決める |
| 4 | session トークンの DB 保存形式 | **平文。** `session.token` に32文字のトークンがそのまま入る。 | **S5（OQ1）に該当**。下記「判断が必要」 |
| 5 | `requireSignature: true` のトークン形式 | `set-auth-token` は `<DB のトークン>.<HMAC の base64>`。DB の生トークンだけを送ると拒否、署名を改ざんしても拒否。 | 成立。DB だけが漏れてもシークレットが無ければ使えない |

## plan に影響するその他の事実

- `getMigrations()` は、行がある `users` に既定値なしの必須列（`name`）を足す移行を `UnsafeMigrationError` で拒否する。先に手書き SQL で列を足せば、差分0の検査として使える（`toBeCreated: 0, toBeAdded: 0` を確認）。plan の方針どおり。
- プラグインの列（`displayUsername`、`twoFactorEnabled`）は、各プラグインの `schema.user.fields` で対応付けないと camelCase の列が別に作られる。
- 既存ユーザーは旧パスワードでログインでき、大小を変えたユーザー名（`legacy user`）でも一致した（`COLLATE NOCASE`）。新規ユーザーの `users.password_hash` は追加項目の既定値 `''` が入り、表の再構築は不要。パスワード変更後のハッシュも `salt:hex` 形式。
- **通常のサインインも HttpOnly の session cookie（7日）を返す。** 画面は sessionStorage の Bearer を使うが、ブラウザには cookie も残る。cookie は `/api/v2` では使われないが、`/api/auth/*` では有効になる（cookie が付く要求は `Origin` 検査の対象）。
- レート制限の設定位置は `advanced.ipAddress.ipAddressHeaders`（`rateLimit` の下ではない）。IP が取れないと全員で1つの枠を共有する（WARN が出る）。
- レート制限は「接続元 IP × 経路」単位で、ユーザー名単位ではない。同じ IP からの `/sign-in/username` は 3回/10秒で 429 になり、`X-Forwarded-For` を変えても効く（専用ヘッダーだけを見るため）。専用ヘッダーの IP を変えると制限されない。サーバーは 127.0.0.1 で待ち受けるため、実際には経路ごとに全員で1つの枠になる。
- 2FA: 1回のサインインで TOTP を5回誤ると 400 `TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE` になり、パスワード入力からやり直しになる。アカウントのロックは既定で有効、10回失敗で15分（ライブラリ同梱のコードの既定値）。`/two-factor/*` も 3回/10秒のレート制限を受ける。
- 2FA の有効化（`verify-totp`）はセッションを作り直し、新しい `set-auth-token` を返す。画面はトークンを差し替える必要がある。
- バックアップコードは1回だけ使える（2回目は 401 `INVALID_BACKUP_CODE`）。TOTP の秘密鍵とバックアップコードは DB 上で暗号化されている。
- `list-sessions` は他のセッションの生トークンを応答本文に含める（署名が無いので Bearer としては使えない）。画面には出さない。
- `change-password` に `revokeOtherSessions: true` を付けると、他のセッションは失効し、自分には新しいトークンが返る。
- `auth.api.*`（例: `signInUsername`）はサーバー内から呼べるが、ドキュメント上レート制限の対象外。plan どおり使わない。

## 判断が必要（T2 に進む前）

> 2026-12-13 回答: 1 は案A（2段目だけ cookie を許す）、2 はシークレットを環境変数に限る（案B）、3 は案A（session cookie を除去）。spec・plan・tasks に反映済み。

1. **S6: 2FA の2段目は cookie が必要**
   - 案A（推奨）: spec の制約を「`/api/v2` は Bearer のみ。`/api/auth` の 2FA の2段目に限り、better-auth の HttpOnly cookie（10分）と同一オリジンの `Origin` を使う」に改める。画面は同一オリジンの `fetch` なので、cookie と `Origin` はブラウザが自動で付ける。API を直接使うクライアントは cookie を扱う必要がある。
   - 案B: 2FA を今回の範囲から外し、spec の Out of Scope へ移す。
2. **S5（OQ1）: session トークンは DB に平文**
   - `requireSignature: true` で、DB ファイルだけが漏れてもトークンは使えない。ただしシークレットは `.data/auth-secret` に置く予定なので、`.data` ごと漏れれば使える。現行は SHA-256 のハッシュで保存しており、DB 単体の漏えいへの耐性はどちらも同等、`.data` ごとの漏えいでは現行より弱い。
   - 案A（推奨）: 受け入れ、README に記載する。
   - 案B: シークレットを `.data` の外（環境変数を必須にする）に置く。spec の「初回起動で生成し .data に保存」を変える必要がある。
3. **session cookie を返すかどうか**（spec の「cookie には依存しない」に関係する）
   - 案A（推奨）: Hono 側で `/api/auth/*` の応答から `better-auth.session_token`・`better-auth.session_data` の `Set-Cookie` を除き、`better-auth.two_factor` だけを通す。ログアウト後に cookie のセッションが残らず、`/api/auth` の CSRF 対策を Bearer に揃えられる。
   - 案B: 既定のまま cookie も返す。

## spec・plan の修正候補（承認後に反映する）

- spec AC「同じユーザー名へのサインイン失敗」→「同じ接続元からのサインイン失敗」（ライブラリはユーザー名単位で制限しない）。
- plan に「プラグイン列の `schema` での対応付け」「`advanced.ipAddress` の設定位置」「2FA 有効化時のトークン差し替え」「`list-sessions` のトークンを画面に出さない」「起動時の型 WARN の扱い」を追記する。
- T3 の Done when に「user 削除で `session`・`account`・`twoFactor` の行が消える（text の userId から整数 id への CASCADE）」を足す。
