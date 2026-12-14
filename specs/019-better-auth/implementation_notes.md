# Implementation notes: 019-better-auth

## T2
- plan の Files 以外に `scripts/build.mts` と `tests/provenance.test.mts` を変えた。第三者ライセンス一覧は `package.json` の直接依存と画面のバンドルしか拾わず、better-auth がサーバーで読み込む推移的な依存（kysely、jose など20件）が漏れるため。lockfile の本番用パッケージ（`dev`・`devOptional` 以外）をすべて載せる形に変え、テストも同じ範囲を検査する（以前は `scheduler` を個別に列挙していた）。来歴・法的表記の変更なので、レビューは 53able（High-risk reviewer）。
- シークレットの検査は `server.mts` を直接起動したときだけ行う。`createApp()` を import するテストやブラウザ試験には影響しない。T4 で `createHonoApp({authSecret})` に値を渡すまで、検査した値はまだ使っていない。
- 検査は DB を開く前に行う。未設定で起動しても `.data/` は作られない（テストで確認）。
- `npm ci` と `npm install` は、esbuild の postinstall を実行しなかった旨の警告（`npm warn install-scripts`）を出す。既存の環境の挙動で、ビルドとテストは通る。

## T3
- スキーマ変更は 2026-12-13 に利用者の「go」で承認を得た（T3 の前に変更内容を提示済み）。
- 版の管理は `PRAGMA user_version`（0 → 1）。`user_version` の更新も移行と同じトランザクションに入れ、失敗時は一緒に戻ることをテストで確認した。
- 退避はファイルのコピーではなく `VACUUM INTO` で作る。WAL に残ったページも含めた一貫した写しになるため。退避するのは、開く前からファイルがあった場合だけ（新規作成と `:memory:` では作らない）。
- 移行中の失敗は、同名の表 `account` がすでにある DB で再現した。`users` への列追加は済んだ後の段階で失敗し、すべて戻る。エラー文に退避ファイルのパスを入れる。
- better-auth 側の表（`session`・`account`・`verification`・`twoFactor`）は、T1 で `getMigrations()` が生成した形に合わせて手書きした。`userId` の索引3つは独自に足した。`getMigrations()` の差分0の確認は T4（better-auth の設定ができてから）。
- 既存テスト `tests/task-store.test.mts` が `INSERT INTO users VALUES(...)` を列名なしで書いていたため、列の追加で失敗した。列名を足して直した。本体のコードに列名なしの INSERT は無い（grep で確認）。

## T4
- **T7 の一部を前倒しした。** ビルドは画面も型検査してから出力するため、`ApiType` から register・login・logout が消えると `dist/` が作れず、T4 のテストを動かせない。画面のログイン・新規登録・ログアウトの3か所だけを `/api/auth` に切り替えた（`src/web/auth-api.ts`、`src/web/app.tsx`）。TOTP の2段目、エラー文の整理、`tests/browser.mts` は T7 に残す。
- **`fetch` は `src/web/rpc.ts` に置いた。** plan は `auth-api.ts` で素の `fetch` を使う想定だったが、既存の `tests/architecture.test.mts` が「画面で `fetch` を呼べるのは rpc.ts だけ」と定めている。通信関数 `authRequest` を rpc.ts に置き、`auth-api.ts` はそれを使う。
- **`/api/auth` には `Origin` が必要。** Node の `fetch` は `Sec-Fetch-Mode` を付けるため、better-auth は `Origin` の無い要求を 403 `MISSING_OR_NULL_ORIGIN` で拒否する（T1 は `Request` を直接渡したので出なかった）。ブラウザは同一オリジンの POST に `Origin` を付けるので画面には影響しない。API を直接使うクライアントは `Origin` を送る必要がある。README（T9）に書く。
- **レート制限の保存先をアプリごとにした。** better-auth の `storage: 'memory'` はプロセスで1つの `Map` を全インスタンスが共有する（`better-auth/dist/api/rate-limiter/index.mjs`）。テストのように1プロセスで複数のアプリを作ると互いの回数を数えてしまうため、同じ規則の `customStorage` をアプリごとに持たせた。本番（1プロセス1アプリ）での挙動は変わらない。T6a で制限の挙動をテストする。
- **`skipLibCheck: true` を `tsconfig.server.json`・`tsconfig.web.json`・`tests/tsconfig.json` に足した。** better-auth の型定義が DOM の型（`CryptoKey`、`JsonWebKey`）と `bun:sqlite` を参照し、`lib: ES2023` の型検査が通らないため。自前のコードの型検査は変わらない。
- **新規登録で Inbox を作る処理は `databaseHooks.user.create.after` に移した。** 以前は `accounts.register` が同じトランザクションで作っていた。better-auth のフックはユーザーの挿入後に別に実行されるため、フックが失敗するとユーザーだけが残る。
- **`/api/v2/register|login|logout` は、トークンが無ければ 401、有効なトークンがあれば 404。** 既存の規則「`/api/v2` では認証が経路の判定より先」（BND-009、`tests/http-auth.test.mts`）を保ったため。spec の AC「404 を返す」は、トークン付きの要求について満たす。
- 新規登録の `name` は画面から username と同じ値を送る（better-auth の sign-up は `name` を必須にしている）。
- 起動時とテストで better-auth の WARN が出る（`created` 列の型が date でない、クライアント IP が取れない）。後者は T6a で IP ヘッダーを付ければ消える。前者は残る。
- T4 終了時点の `npm test`: 87件中57件成功・30件失敗。失敗30件はすべて `createApp` にシークレットを渡していないことによる（`BETTER_AUTH_SECRET must be set`）。`npm run typecheck` は既存テスト18ファイルの同じ理由で失敗する。T5 で直す。

## T7
- ログイン画面は、パスワードの後に better-auth が `twoFactorRedirect` を返したら確認コードの入力に切り替える。「バックアップコードを使う」で入力欄を切り替え、「ログインに戻る」でパスワードからやり直す。2段目の cookie が期限切れか試行回数超過（`INVALID_TWO_FACTOR_COOKIE`・`TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE`）のときは、自動でパスワードの入力に戻す。
- 新規登録は、sign-up の応答に付くトークンでそのままログインする。以前は登録の後にログインを呼んでいた。サインインのレート制限（3回/10秒）を消費しないため。
- better-auth のエラーコードを日本語の文に置き換える表を `src/web/auth-api.ts` に置いた。表に無いコードは「認証に失敗しました（英語の原文）」と表示する。
- `tests/browser.mts`: 既存の流れの最後でタスク編集のダイアログが開いたままになるため、ログアウトの前に Escape で閉じる手順を足した。
- **要確認（T6c）:** 2FA を有効化する確認に使った TOTP コードを、同じ30秒の枠内でログインの2段目にもう一度使えた（`tests/browser.mts` で観測）。同じコードの再利用を拒まない可能性がある。RFC 6238 は再利用の拒否を推奨している。T6c でテストし、拒まない場合は報告する。

## T5
- 共通のヘルパーは `tests/fixtures/session.mts`（既存のディレクトリ内なので新しいトップレベルではない）。`authClient(origin, send?)` が `Origin` を付けて `/api/auth` を呼び、`signUp` は sign-up の応答のトークンを返す。テストでサインインを呼ぶのは、既存のトークンで入り直す箇所（views の再起動後、http-auth の失敗の比較）だけ。シークレットはプロセスごとに `randomBytes(32)` で作り、同じプロセスで DB を開き直してもトークンが有効なままにした。
- **better-auth は sign-up にも 3回/10秒の制限をかける**（`getDefaultSpecialRules`: `/sign-in`・`/sign-up`・`/change-password`・`/change-email`）。数え方は接続元と経路ごとなので、1つのサーバーで sign-up 3回と sign-in 3回までは続けて使える。既存テストはどれも1サーバーあたり3アカウント以下だった。
- **制限の数え方:** 最後に許可された要求から10秒経つまで回数は戻らない（`decideConsume` と `memoryRateLimit`）。画面から4回以上ログインするブラウザ試験（focus・question・sync）には `signInPacer()` を入れ、4回目の前だけ待たせた。制限は本番のまま（決定どおり）。focus と question はこれが無いと4回目のログインで止まった。
- **回帰を1件直した（本体）。** `Authorization: Bearer  <token>`（空白2つ）を、以前は 401 にしていたが、better-auth に渡すと通っていた（`tests/http-auth.test.mts` が検出）。`sessionGuard` で `^Bearer (\S+)$`（大文字小文字は区別しない、以前と同じ）に合わせてから渡すようにした。
- `src/web/rpc.ts` の `AuthRequestError` が引数プロパティ（`readonly status`）を使っており、`tests/tsconfig.json` の `erasableSyntaxOnly` で型検査が通らなかった。通常のフィールドに書き換えた。
- 比較ハーネス（parity・compat）: 記録済みの先頭2件は上流の `/register`・`/login` なので、その2件が記録どおりであることを確かめてから3件目以降を比べる。`--record`（上流相手）は従来どおり v2 で登録する。parity の改変検査は、同じ項目（PATCH の done）を指すよう添字を 6 から 4 にずらした。schedule-parity の記録には登録が含まれないので、接続の手順だけを分けた。`docs/*.json` は変えていない。
- `tests/http-auth.test.mts` の「register と login のエラー順」のテストは、経路が無くなったので「旧経路はトークン無しで 401」「パスワード違いと存在しないユーザーで応答が同じ」に置き換えた。`tests/http-contract.test.mts` の JSON 本文の上限のテストは、認証不要だった `/login` の代わりに、ログイン済みの `POST /projects` を使う（上限ちょうどの本文は 422 の検証エラーまで届く）。`tests/api.test.mts` の有効期限切れは 24時間から7日に変え、`Date.now` ではなく `t.mock.timers` で `Date` ごと進めた（better-auth は `new Date()` と比べる）。
- T9 の範囲だった残りのブラウザ試験6本も、型検査を通すためにここで移した（`npm run check` が `tests/*-browser.mts` も型検査する）。`npm run test:browser` の7本は個別に実行してすべて成功した。
- better-auth が起動ごとに「Base URL is not set」の WARN を出す。`baseURL` が無いと、信頼するオリジンを要求の Host から決める。CSRF の検査はブラウザが付ける Origin と比べるので通常は問題ないが、レビュー（S10）で確認してほしい点として残す。

## T6a
- `createApp` の fetch ラッパーで、`/api/auth/` への要求だけ、受信した `x-bittern-client-ip`・`X-Forwarded-For`・`X-Real-IP`・`Forwarded` を消し、ソケットのアドレス（`env.incoming.socket.remoteAddress`）を `x-bittern-client-ip` に入れる。better-auth が読むのはこのヘッダーだけ（`advanced.ipAddress.ipAddressHeaders`）。ヘッダー名は `src/server/auth.ts` の `clientIpHeader` を両方で使う。
- 逆向きのプロキシの後ろに置くと、全員がプロキシのアドレスで数えられ、1人の失敗が全員を止める。現状は 127.0.0.1 で待ち受ける単一プロセスの前提（spec の Out of Scope と同じ）。プロキシ対応は別の spec で扱う。
- `tests/auth-rate-limit.test.mts`（2件）: 3回失敗の後は正しいパスワードでも 429・`X-Retry-After` は 1〜10、別のユーザー名でも 429（数え方は接続元×経路）、9秒後はまだ 429・10秒後に 200。`X-Forwarded-For` などを毎回変えても4〜6回目は 429。時間は `t.mock.timers` で `Date` を進める。
- テストが効くことの確認: ビルド後の `dist/server/app.js` でヘッダーの削除と設定を消すと、2件目が失敗した（元に戻して再ビルド済み）。
- `createHonoApp` を `app.request` で直接使うテスト（hono・rpc-client）はソケットが無いので IP が無く、better-auth は経路ごとの共有の数え方に落ちる（WARN が出る）。本番の経路（`createApp`）では出ない。
- `npm run check` 89件成功、`tests/browser.mts` 成功。

## T6b
- `src/server/auth.ts` にセッションの期限を明記した（`expiresIn` 7日、`updateAge` 1日）。better-auth の既定値と同じで、挙動は変わらない。
- `tests/auth-sessions.test.mts`（3件）:
  - セッション一覧は自分の3件だけを返す（他人のセッションは含まない）。`revoke-other-sessions` の後、他の2つのトークンは 401、自分と他人のトークンは 200、一覧は1件。
  - 6日目に使ったトークンは12日目も 200、使わなかったトークンは12日目に 401。最後の利用から7日を過ぎた19日目に 401。`Date` を `t.mock.timers` で進める。
  - 誤った現在のパスワードは 400 `INVALID_PASSWORD` で、他のセッションも失効しない。正しい現在のパスワードと `revokeOtherSessions: true` で変更でき、新しいトークンが返る。変更後は旧パスワードのサインインが 401、新パスワードで 200。
- **呼び出した側の旧トークンも失効する。** パスワード変更（`revokeOtherSessions: true`）の後、呼び出しに使ったトークンも 401 になり、応答の `set-auth-token` が新しいトークンになる。画面（T8）はトークンを差し替える必要がある。テストで固定した。
- テストが効くことの確認: ビルド後の `dist/server/auth.js` で `updateAge` を30日にすると延長のテストが失敗した（元に戻した）。
- レート制限の回数に収めるため、各テストのサインインは2回以下、パスワード変更は2回にした。
- `npm run check` 92件成功、`docs/` の差分なし。

## T6c
- TOTP の計算 `totp()` を `tests/browser.mts` から `tests/fixtures/session.mts` に移し、`tests/auth-2fa.test.mts` と共有した。
- `tests/auth-2fa.test.mts`（5件）:
  - パスワードだけでは何も開けない。better-auth はパスワードの段階でも `set-auth-token` を返すが、そのセッションはすでに削除されている。`/api/v2/user` は 401、`get-session` は `null`、`list-sessions`・`two-factor/disable`・`change-password` は 401（2FA を外したりパスワードを変えたりはできない）。
  - パスワードの後、`better-auth.two_factor`（HttpOnly）の cookie と `Origin` を付けた TOTP でトークンが得られ、`/api/v2` で使える。パスワードの段階の応答に session の cookie は無い。
  - cookie なしは 401、`Origin` なしは 403。
  - バックアップコードは1回だけ使える（2回目は 401、別のコードは 200）。
  - TOTP を2回誤った後（有効化の確認と合わせて3回）、正しいコードでも 429。
- **TOTP コードを再利用できる（未解決）。** 有効化の確認に使ったコードを、ログインの2段目にもう一度使うと 200 でトークンが得られた。better-auth 1.7.30 の `verify-totp` は使用済みのコードを記録せず、検証の幅も前後1区間（`@better-auth/utils` の `verifyTOTP` の `window = 1`、プラグインから変更できない）なので、1つのコードが最大約90秒、何度でも通る。RFC 6238 は再利用の拒否を推奨している。テストには入れていない（弱点を正しい挙動として固定しないため）。**2026-12-14 利用者の選択: 既知の制約として記録する。** spec の Out of Scope に移し、README への記載を T9 の Done when に足した。
- `npm run check` 97件成功、`docs/` の差分なし、`tests/browser.mts` 成功。

## T8
- アカウント設定は `src/web/account.tsx` の `<dialog id="settings-dialog">`。サイドバー下の「アカウント設定」（`#account-settings`）で開く。`#settings` は既存のプロジェクト設定ボタンが使っているので避けた。
- 中身は3つ:
  - パスワード: 現在のパスワード・新しいパスワード・「ほかの端末をログアウトする」（既定でオン）。
  - ログイン中の端末: この端末を先頭に、User-Agent・IP・最終更新・期限を表示。「ほかの端末をすべてログアウト」。
  - 二要素認証: 有効化はパスワード → otpauth URI と秘密鍵を文字で表示（QR は範囲外）、バックアップコード10個 → 確認コードで有効。無効化はパスワード。
- `list-sessions` の生トークンは `auth-api.ts` の `listSessions()` で捨て、自分の行かどうかの判定（署名付きトークンの `.` より前と比べる）にだけ使う。画面の文字にトークンが無いことをテストで確かめた。
- パスワード変更・2FA の有効化/無効化の応答に `set-auth-token` があれば、そのトークンに差し替える（`auth-api.ts` の `replace`）。差し替え前に始まった `/api/v2` の要求は、既存の仕組み（`assertSession`）で「ログイン状態が変わりました」になる。
- `authRequest`（`rpc.ts`）は本文が `undefined` なら GET を送るようにした（`list-sessions`・`get-session`）。
- 2FA の状態は `/api/v2/user` に無いので、`/api/auth/get-session` の `user.twoFactorEnabled` を読む。
- エラー文の表に `INVALID_PASSWORD`（パスワードが違います）を足した。
- CSS は `public/style.css` に `.settings` と `#sessions` などを足し、ラベルと危険ボタンの既存の規則を `.settings` にも当てた。
- `tests/account-browser.mts`（4段階、サインインは3回で 10秒の枠内）: 端末一覧と他端末の失効（API で作った2つのトークンが 401）、誤った現在のパスワードではトークンが変わらない、変更後は新しいトークンで画面が続く（旧は 401）、2FA を画面で有効化 → ログアウト → 確認コードでログイン → 画面で無効化（`get-session` で false）。`package.json` の `test:browser` に足した。
- `npm run check` 97件成功、`docs/` の差分なし、`npm run test:browser` 8本すべて成功。画面の配置はスクリーンショットで確認した。

## T9
- README: 起動手順に `BETTER_AUTH_SECRET` の生成と設定を足し、未設定時の挙動と「毎回同じ値」を書いた。「認証」の節（`/api/auth` の経路、`Origin` が必要、cookie を発行しない、署名付きトークンと平文保存、7日の期限と延長、レート制限と接続元の数え方、プロキシ配下は非対応、2FA の2段目の cookie、TOTP コードの再利用という既知の制約）と、「0.2.x からの移行とロールバック」を足した。互換範囲から register・login・logout を外し、`createApp`・`createHonoApp` の引数、検証の節（比較データの先頭2件を外すこと、ブラウザ試験の範囲）を更新した。
- ロールバック手順には、WAL の `db.sqlite-wal`・`db.sqlite-shm` を消す手順を入れた（`src/server/database.ts` が `journal_mode = WAL`）。写しは `VACUUM INTO` なので単体で完結している。
- `docs/boundaries.md` の BND-001 を `/api/auth`・署名付きトークン・better-auth の表・移行・失効に合わせた。
- 残りのブラウザ試験の移行は T5 で済んでいた。
- `npm run check` 97件成功、`docs/*.json` の差分なし、`npm run test:browser` 8本すべて成功。
- 全タスク（T1〜T9）完了。残りは停止条件 S4（実際の `.data/db.sqlite` での初回の移行の前に承認）と S10（PR の前に 53able のレビュー）。コミットはまだしていない。

## レビュー対応（adversarial-review-gate 1回目: REQUEST_CHANGES）
2026-12-14 利用者の選択: blocker と安全系の warning を直す。HANDOFF はコミットしない。
- **blocker: 本番で session cookie が漏れる。** `NODE_ENV=production` では better-auth が cookie 名に `__Secure-` を付け、除去の正規表現をすり抜けていた。better-auth の cookie は接頭辞にかかわらず `two_factor` 以外をすべて落とすように変えた。`tests/auth-hardening.test.mts` で、`NODE_ENV=production` の `server.mts` を起動して確かめる。cookie が無いこと、`__Secure-better-auth.two_factor` で2段目が通ることを見る。古い正規表現に戻すとこのテストは失敗した。
- **blocker: ユーザー名を trim していない。** username プラグインの正規化を `trim` にし、検証を正規化の後にした（登録・ログインとも）。大文字と小文字は入力のまま保存し、比較は従来どおり `COLLATE NOCASE` で行う。空白だけの名前は 400、`PADDED ` は `padded` と同じ名前として 400、` padded ` でログインできることをテストで確かめた。
- `/api/auth` に `/api/v2` と同じ 64 KiB の本文上限を付けた（`jsonLimit`。長さ不明の本文も 413）。
- 使う経路だけを許可リスト（`authRoutes`）に入れ、ほかの経路（`/sign-in/email`、`update-user`、`list-accounts` など）は better-auth に渡さず 404 にした。これで `/sign-in/email` を使って試行回数を倍にすることはできない。レート制限の記録も、許可した経路の分しか増えない。
- レート制限の記録の掃除を、要求のたびの全件走査から1分に1回へ変えた。
- `Host` の検査: `/api/auth` は `127.0.0.1`・`localhost`・`[::1]` と待ち受けのポートの組み合わせ以外を 403 にする。better-auth は `baseURL` が無いと `Host` から自分のオリジンを決めるため、DNS リバインディングで `Origin` と `Host` が揃うのを防ぐ。`baseURL` は固定しない（ポートは起動時に決まり、テストは 0 番で起動する）。起動時の WARN は残る。
- 検査と IP の付け替えは Hono の経路の中に移した（`c.env.incoming` を使う。共通のセキュリティヘッダーが 403 にも付く）。`app.request` で直接呼ぶ場合はソケットが無いので、Host の検査を行わず、IP も付けない。転送系ヘッダーはどちらの場合も消す。
- **移行の同時起動:** 2つのプロセスが同時に初回起動すると、次の3つの理由で失敗していた（テストで再現）。
  - `user_version` の確認がトランザクションの外にあった。
  - 退避ファイル名がミリ秒単位で衝突した。
  - `busy_timeout` を `journal_mode` より後に設定していた。
  - 対策として、書き込みロックの中で `user_version` を読み直す、退避ファイル名にプロセス ID を付ける、`busy_timeout` を先に設定する、既存の表作成も書き込みロックの中で行う、の4つを入れた。12回（同時起動36回）続けて成功した。
- 画面: `/api/auth` がトークン付きの要求に 401 を返したら `SessionExpired` にし、アカウント設定からログイン画面に戻す。`tests/account-browser.mts` に、別の場所でトークンを失効させてから設定を開く手順を足した。
- 2FA の 429 のテストは時刻を固定し、10秒の窓と30秒のコードがテストの途中で切り替わらないようにした。
- README: ユーザー名の規則、公開する経路、本文の上限、`Host` の検査と WARN、退避ファイル名、同時起動について書き足した。互換範囲の「既存環境の移行」は「Vikunja の既存環境からの移行」に直した。
- `.gitignore` に `specs/*/HANDOFF-*.md` を足した。
- **直していない warning（理由）:**
  - `users.password_hash` に旧ハッシュが残る: 消すには移行と変更時の処理を足す必要があり、範囲外とした。plan の「ロールバック後も新規ユーザーの照合形式が同じ」は誤りで、新規ユーザーの `password_hash` は空。README の手順は写しの復元なので、ロールバックへの影響は無い。
  - Inbox の作成が別のトランザクション: better-auth のフックの仕組み上、同じトランザクションにできない。失敗するのは `projects` への INSERT が失敗したときに限る。
  - 個別の端末の失効: 受け入れ条件に無く、作るとほかのセッションの生トークンを画面に持たせることになる。
  - diff の行数: PR 本文に分割しない理由を書く。
- `npm run check` 103件成功、`docs/*.json` の差分なし、`npm run test:browser` 8本すべて成功。

## レビュー対応（再レビュー1回目: REQUEST_CHANGES）
前回の blocker 2件は fixed と判定された。新しく次の指摘があった。
- **blocker: シークレットを変えると 2FA のアカウントが復旧できない。** better-auth は TOTP の秘密鍵とバックアップコードを `BETTER_AUTH_SECRET` で暗号化しているので、値を変えると2段目が `invalid tag`（500）で失敗する。
  - 対策として `scripts/reset-two-factor.mts <ユーザー名>` を足した（Bittern を止めて実行）。そのアカウントの `twoFactor` 行とセッションを消し、`two_factor_enabled` を 0 にする。
  - README の起動手順と spec の制約に、影響と復旧手順を書いた。
  - `tests/auth-recovery.test.mts`: シークレットを変えると TOTP もバックアップコードも通らないこと、スクリプトの後はパスワードだけでログインできること、存在しないユーザーや引数なしは失敗することを確かめる。
- warning: 2FA の登録で確認コードを間違えるとログアウトされていた。better-auth の `verify-totp` は、トークン付きでも 401 `INVALID_CODE` を返すため。期限切れとして扱うのを 401 かつ `code === 'UNAUTHORIZED'` に限った。`tests/account-browser.mts` に、誤ったコードでも登録とセッションが続く手順を足した。
- warning: `implementation_notes.md` が RI-002 に当たる → **却下（理由）**: `specs/017-release-automation/implementation_notes.md` がすでにコミットされている前例があり、判断の根拠を記録した文書として扱う。セッション間の引き継ぎメモ（HANDOFF）だけを `.gitignore` に入れた。
- nit: 別のポートへの転送では 403 になる → README に書いた。
- nit: 退避ファイルを確かめたら削除する → README に書いた（全員のパスワードハッシュが入っているため）。
- nit: 退避（`VACUUM INTO`）が書き込みロックの外にある → 直さない（理由）: SQLite はトランザクションの中で `VACUUM` できない（`cannot VACUUM from within a transaction` を確認）。同時起動で写しが2つできることはあるが、データは失われない。
- nit: `username` を省略した sign-up が 422 と ERROR ログになる → 直さない: 不整合は残らず、画面は必ず送る。
- #8（個別の端末の失効）は rejected-deferral（warning）と判定された。理由「生トークンを画面に持たせることを spec が禁じる」は不正確だった。plan が禁じているのは画面への**表示**で、`list-sessions` は元からクライアントに生トークンを返している。実装するか spec の Goal を直すかは利用者が判断する。
- `npm run check` 105件成功、`docs/*.json` の差分なし、`npm run test:browser` 8本すべて成功。

## 個別の端末の失効（再レビュー1回目の #8 を受けて）
利用者の判断で実装した（spec の Goal 2「個別失効」に合わせる）。
- `authRoutes` に `POST /revoke-session` を足した。`tests/auth-hardening.test.mts` の 404 一覧から外した。
- `src/web/auth-api.ts`: `list-sessions` が返す生トークンをモジュール内の Map（id→トークン）にだけ持ち、`SessionSummary` には入れない。`revokeSession(id)` はその Map から引いて送る。一覧が古く id が無ければ送らずにエラーにする。
- `src/web/account.tsx`: 現在の端末以外の行に「この端末をログアウト」を付けた。現在の端末はサイドバーのログアウトで抜ける。
- better-auth の `revoke-session` は、他人のトークンを渡しても 200 `{status:true}` を返すが、削除するのは呼び出した本人のセッションだけ。`tests/auth-sessions.test.mts` で他人のセッションが 200 のままであることを確かめる。
- `tests/account-browser.mts`: ダイアログの outerHTML（属性を含む）に3つのトークンのどれも入らないこと、1台だけ 401 になり残りと自分は 200 のままであることを確かめる。
- `npm run check` 106件成功、`docs/*.json` の差分なし、`npm run test:browser` 8本すべて成功（52 PASS）。

## レビュー対応（再レビュー2回目: APPROVE、blocker 0・nit 8）
- N1: `src/server/auth.ts` のコメント「a rollback can still read new ones」は誤りだった。共有するのは形式だけで、新規・変更後のパスワードは `account.password` にしか無く、戻すには退避の復元が要る、と直した。
- N2: `skipLibCheck` の理由を plan の Files Affected に足した。
- N3: 生トークンの Map を、ログイン・ログアウト・期限切れのときにも消すようにした。
- N4: `revoke-session` が 200 `{status:false}`（何も消えなかった）を返したら、成功と表示せずエラーにした。
- 直さない（理由）:
  - N5 開くときの読み込み失敗で一覧が「読み込み中…」のまま → 閉じて開き直せば再読み込みされる。失敗の通知は出る。
  - N6 行ごとのボタン名が同じ → 各行の見出し（端末・IP・最終更新）と同じ `li` に入っている。改善は別の作業にする。
  - N7 `database.ts` の DDL が失敗したとき ROLLBACK・close しない → 起動は失敗してプロセスが終わる。DB の内容は変わらない。
  - N8 `/api/auth` に `Cache-Control: no-store` が無い → 応答に検証子が無く、ループバックの Host にしか応えない。別の作業で全 API にまとめて付ける方がよい。
- 修正後: `npm run check` 106件成功、`docs/*.json` の差分なし、`npm run test:browser` 8本すべて成功（52 PASS）。

## レビュー対応（PR #7 のコードレビュー: REQUEST_CHANGES、blocker 3・suggestion 3）
利用者の指示で6件すべて直した。それぞれ回帰テストを足し、5件は修正を外すとテストが失敗することを確かめた（6件目は画面のバンドルで外せないため未確認）。
- blocker 1: パスワード変更の応答を待つ間にログアウトすると、遅れて届いたトークンで再びログイン状態になった。設定の要求は送信時のトークンを覚え、応答時に変わっていれば応答を捨て、そのトークンのセッションをサーバー側でログアウトする（`settingsRequest`）。一覧の取得も同じ検査をする。`tests/rpc-client.test.mts`。
- blocker 2: Inbox の作成だけが失敗すると、ユーザー・account・session が残り、同じ内容で再登録できなかった。better-auth の after フックは登録のトランザクションの外で走るため、失敗したら users の行を消して（account・session・twoFactor は ON DELETE CASCADE で消える）例外を投げ直す。`tests/auth.test.mts` でトリガーにより失敗させ、表が空になることと再登録できることを確かめる。
- blocker 3: 移行前の写しが umask に従い 0644 になっていた。`VACUUM INTO` は空の既存ファイルに書き込みその権限を保つので、先に 0600 で作る。`tests/auth-migration.test.mts`。
- suggestion: 同時起動で移行後の内容が `pre-019` の名前で残りうる → 写しの `user_version` を確かめ、移行済みなら消す（`backUpBeforeMigration`）。単体の試験と、2プロセス同時起動の試験で全写しが version 0 であることを確かめる。
- suggestion: `createApp()` を直接呼ぶと、短いシークレットでも DB を作って移行してから例外になった → `createHonoApp` で DB を開く前に検査する。`tests/auth-secret.test.mts`。
- suggestion: 変更は成功したのに一覧の再取得に失敗するとエラーだけが出た → 成功の文言に続けて「一覧を更新できませんでした」を出す。期限切れ（SessionExpired）は従来どおりログイン画面へ戻す。`tests/account-browser.mts`。
- 修正後: `npm run check` 110件成功、`docs/*.json` の差分なし、`npm run test:browser` 8本すべて成功（52 PASS）。

## レビュー対応（PR #7 の再レビュー: REQUEST_CHANGES、blocker 1・suggestion 3）
利用者の指示で4件すべて対応した。
- blocker: ログアウトの要求が届く前にパスワード変更の応答が返ると、新しいトークンが保存されてからログアウトで消え、サーバーには新しいセッションが残った。`signOut` は画面のトークンを先に消してからサーバーへ送る。処理中の設定の応答は、どちらの順で届いてもトークンの変化を見て、自分のトークンをサーバー側でログアウトする。ログアウトの 401（パスワード変更などで既に失効）は成功として扱う。`tests/rpc-client.test.mts` で2つの順序を確かめ、修正を外すと失敗することを確認した。
- suggestion: 古いセッションへの 401 が、その後にログインした別アカウントを期限切れ扱いにしていた。エラーの応答でも、送信時と今のトークンが違えば「ログイン状態が変わりました」にする。同じく回帰テストと、外すと失敗することを確認した。
- suggestion: 登録の取り消しは完全な原子性ではない → 既知の制約として spec の Out of Scope と README に書いた。消すこと自体に失敗したときは標準エラーにユーザー id を出す。Inbox のないアカウントもログインとプロジェクト作成はできる（画面は残りのプロジェクトを開く）。
- suggestion: 再読み込みに失敗すると、古い状態のまま変更ボタンが押せた → 読み込めなかったら変更を止め、「読み込み直す」ボタンを出す。開いたときの読み込み失敗も同じ（再レビュー2回目の N5 も解消）。`tests/account-browser.mts`。
- 修正後: `npm run check` 112件成功、`docs/*.json` の差分なし、`npm run test:browser` 8本すべて成功（52 PASS）。

## main（Glass Controls, #6）との統合と、その後の改善提案（コミット f45f686）
競合した6ファイルは、両方の変更を残す形で解いた。
- `package.json`・`package-lock.json`: `better-auth` と `@ui-sdk/*` の両方を残す。
- `scripts/build.mts`: 第三者ライセンス一覧は、こちらの「lockfile の本番用パッケージをすべて載せる」方式を残し、main 側の `tailwindcss` の追加を足した。main 側の「`package.json` の直接依存だけ」に戻すと、better-auth の推移的な依存（kysely、jose など）が漏れるため。
- `tests/provenance.test.mts`: 本番用パッケージすべてを対象にしたまま、main 側の照合方法（版とライセンスの完全一致）に合わせた。
- `public/style.css`: 設定画面の規則を残し、危険ボタンの枠色は main 側の値に揃えた。
- `src/web/app.tsx`: 2段目の確認コードの画面とサイドバーの「アカウント設定」を、Glass Controls の部品（`FieldSurface`・`ActionButton`）に載せた。設定画面の中は素の `<button>` のまま（Glass Controls の spec は、ほかの画面にも素のボタンを残している）。
- 自動で統合された `tests/react-list-browser.mts` に、旧 `/api/v2/login` の呼び出しが残っていたので、`authClient().signIn` に直した。
- 改善提案: ログアウトの通信に失敗したら、端末のトークンを先に消してから警告を出す。設定画面は、初回と開き直したときの読み込みが終わるまで変更を止める（古い読み込みが新しい画面のロックを解かないよう、読み込みに番号を付ける）。

## レビュー対応（統合後の再レビュー: APPROVE、改善提案 4）
利用者の指示で4件すべて対応した。
- ログアウト失敗の警告が4秒で消えていた → 通常の通知とは別に、閉じるまで残る警告（`#sign-out-warning`）にした。次のログインをまたいで残り、「アカウント設定」の「ログイン中の端末」で残ったセッションをログアウトするよう案内する。`tests/account-browser.mts` で、4秒後も残ること、ログインをまたいで残ること、閉じると消えることを確かめる。
- PR #7 の本文を、現在の件数・コミット・統合とレビュー対応に合わせて書き直した。
- この記録に、統合時の判断（上の節）とこの回の対応を足した。
- spec の番号が `018-glass-controls` と重なっていた → 先に main に入った Glass Controls を 018 のままにし、こちらを `specs/019-better-auth` に変えた（利用者の指示による。利用者が Spec approver の 53able 本人だというのは、PR #7 の担当者が 53able であることからの推定で、確認はしていない）。移行前の写しの名前も `pre-019-…` に変えた。どちらもまだ main に入っていないので、既存の環境への影響はない。過去のコミットメッセージの「spec 018」はそのまま。
- 修正後: `npm run check` 113件成功、`docs/*.json` の差分なし、`npm run test:browser` 8本すべて成功（57 PASS）。

## レビュー対応（未 push の3コミットの再レビュー: APPROVE、改善提案 3）
利用者の指示で3件すべて対応した。
- ログアウト失敗の警告が、狭い画面でログインフォームに重なっていた（320px でパスワード欄、390px でログインとアカウント作成のボタン）。画面に固定して重ねるのをやめ、ページの先頭に通常の要素として置いた。どの幅でも操作部品に重ならない。`tests/account-browser.mts` で、320・390・1280px でログインの入力欄とボタンに重ならないこと、ログイン後のサイドバーの「アカウント設定」「ログアウト」にも重ならないことを、要素の矩形の交差で確かめる。
- 試験が二要素認証のコード入力前に警告を閉じていた → ログインを完了してからも残ることを確かめ、その後に閉じるようにした。
- 上の節の「Spec approver の 53able が指示」を、確認できた事実（利用者の指示であり、53able 本人かは推定）に合わせて書き直した。
- 修正後: `npm run check` 113件成功、`docs/*.json` の差分なし、`npm run test:browser` 8本すべて成功（57 PASS）。警告を以前の固定表示に戻すと、320px の重なりの検査が失敗することを確かめた。
