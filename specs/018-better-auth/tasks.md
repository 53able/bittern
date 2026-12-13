# Tasks: 018-better-auth
Execution mode: per-task sessions（理由: 認証・スキーマ・画面・テスト17ファイルにまたがり、一括だと diff が大きすぎて一度にレビューできない。各タスクは spec.md・plan.md・直前タスクの結果の3つを読めば拾える）

## T1: better-auth の未確認事項を使い捨ての検証で確かめる
- [x] Status（2026-12-13 完了。S5・S6 は利用者の判断で解消し、spec・plan・tasks に反映済み）
- Done when: plan の未確認5点（node:sqlite での整数 id の user 作成、bearer のみでの 2FA サインイン完了、`created`（ISO 文字列）の読み書き、session トークンの DB 保存形式、`requireSignature: true` のトークン形式）の結果を `specs/018-better-auth/spike.md` に記録している
- Depends on: none
- Files: `specs/018-better-auth/spike.md`（検証コードは scratchpad に置きコミットしない）
- Verify: spike.md の5項目それぞれに「確認方法・結果」がある。S5・S6 に当たれば停止
- Story stop: after（結果を 53able に見せ、plan の修正要否を確認してから T2）

## T2: better-auth を依存に加え、シークレットを決める
- [x] Status（2026-12-13 完了。`npm run check` 77件成功。plan 外で `scripts/build.mts`・`tests/provenance.test.mts` も変更。implementation_notes.md 参照）
- Done when: `tests/auth-secret.test.mts` で、`BETTER_AUTH_SECRET` が未設定または32文字未満なら `node server.mts` が待ち受けずに終了コード1で終わり、32文字以上なら起動する、が通る
- Depends on: T1
- Files: `package.json`, `package-lock.json`, `server.mts`, `src/server/auth-secret.ts`, `tests/auth-secret.test.mts`
- Verify: `npm run build && node --test tests/auth-secret.test.mts tests/provenance.test.mts`

## T3: 認証用の表を作り、既存 DB を退避してから移行する
- [x] Status（2026-12-13 完了。`npm run check` 82件成功。`tests/task-store.test.mts` の初期データも修正。implementation_notes.md 参照）
- Done when: `tests/auth-migration.test.mts` で、旧スキーマの DB 複製に対し「退避ファイル作成・既存ユーザーの account 行複写・`user_version` 更新・再起動で再実行しない・途中失敗でロールバック・user 削除で `session`・`account`・`twoFactor` の行が消える（text の userId から整数 id への CASCADE）」が通る
- Depends on: T2
- Files: `src/server/database.ts`, `src/server/migrate-auth.ts`, `tests/auth-migration.test.mts`
- Verify: `npm run build && node --test tests/auth-migration.test.mts`

## T4: 認証を better-auth に差し替え、旧経路を消す
- [x] Status（2026-12-13 完了。`tests/auth.test.mts` 5件成功。画面のログイン3か所を前倒しで切り替え。`npm run check` は T5 まで失敗。implementation_notes.md 参照）
- Done when: `tests/auth.test.mts` で「username サインインのトークンで `/api/v2/user` が 200」「`/api/v2/register|login|logout` が 404」「移行済みユーザーが元のパスワードでログインし、移行前と同じ id のプロジェクトとタスクを読める」「getMigrations の差分0」「telemetry 無効」「サインイン応答に session cookie の `Set-Cookie` が無い」が通る
- Depends on: T3
- Files: `src/server/auth.ts`, `src/server/app.ts`, `src/server/middleware.ts`, `src/server/context.ts`, `src/server/accounts.ts`（削除）, `tests/auth.test.mts`
- Verify: `npm run build && node --test tests/auth.test.mts`

## T5: 既存テストと比較ハーネスを新しいログインに移す
- [x] Status
- Done when: `npm run check` が成功し、`git diff --stat docs/` が空である
- Depends on: T4, T7（画面の型検査が `npm run check` に含まれるため）
- Files: `tests/fixtures/session.mts`（新規）, register/login を使う既存テスト17ファイル, `tests/parity.mts`, `tests/compat.mts`, `tests/schedule-parity.mts`
- Verify: `npm run check && git diff --stat -- docs/`

## T6a: ログイン試行のレート制限を確かめる
- [x] Status
- Done when: `tests/auth-rate-limit.test.mts` で、同じ接続元からのサインイン失敗が上限超過で 429、窓の経過後に再試行可、`X-Forwarded-For` を毎回変えても回避できない、が通る
- Depends on: T4
- Files: `src/server/auth.ts`（rateLimit 設定）, `src/server/app.ts`（IP ヘッダーの付け替え）, `tests/auth-rate-limit.test.mts`
- Verify: `npm run build && node --test tests/auth-rate-limit.test.mts`

## T6b: セッション管理とパスワード変更を確かめる
- [x] Status
- Done when: `tests/auth-sessions.test.mts` で、セッション一覧・個別失効（他人のセッションは消えない）・他セッション一括失効・7日期限と延長・`revokeOtherSessions` 付きパスワード変更・誤った現在のパスワードの拒否が通る
- Depends on: T6a（`auth.ts` の所有権が重なるため直列）
- Files: `src/server/auth.ts`（session 設定）, `tests/auth-sessions.test.mts`
- Verify: `npm run build && node --test tests/auth-sessions.test.mts`

## T6c: TOTP とバックアップコードを確かめる
- [x] Status
- Done when: `tests/auth-2fa.test.mts` で、2FA 有効ユーザーがパスワードだけではトークンを得られず、2段目の cookie と `Origin` を付けた TOTP または未使用バックアップコードで得られる、使用済みコードの拒否、TOTP 失敗の 429 が通る
- Depends on: T6b（同上）
- Files: `src/server/auth.ts`（twoFactor 設定）, `tests/auth-2fa.test.mts`
- Verify: `npm run build && node --test tests/auth-2fa.test.mts`

## T7: ログイン画面を /api/auth に切り替え、TOTP の2段目を足す
- [x] Status（2026-12-13 完了。web の型検査成功、`tests/browser.mts` 全 PASS（ログアウト・新規登録・TOTP を追加）。implementation_notes.md 参照）
- Done when: `tsc -p tsconfig.web.json --noEmit` が成功し、`tests/browser.mts` のログイン・新規登録・ログアウトの手順が新しい経路で通る
- Depends on: T4
- Files: `src/web/auth-api.ts`（新規）, `src/web/app.tsx`, `src/web/rpc.ts`, `src/web/api.ts`, `tests/browser.mts`
- Verify: `npx tsc -p tsconfig.web.json --noEmit && npm run build && node tests/browser.mts`

## T8: アカウント設定画面（パスワード・セッション・2FA）を作る
- [x] Status
- Done when: `tests/account-browser.mts`（新規）で、パスワード変更、他セッションの失効、2FA の有効化→ログアウト→TOTP でのログイン→無効化が通る
- Depends on: T7
- Files: `src/web/account.tsx`（新規）, `src/web/app.tsx`, `public/` の CSS, `tests/account-browser.mts`, `package.json`（`test:browser` に追加）
- Verify: `npm run build && node tests/account-browser.mts`

## T9: README・境界台帳・ブラウザ試験を最終形に合わせる
- [x] Status
- Done when: README の認証・互換範囲・ロールバック手順・既知の制約（TOTP コードの再利用、T6c）と `docs/boundaries.md` の BND-001 が実装と一致し、`npm run check` と `npm run test:browser` が成功する
- Depends on: T6c, T8
- Files: `README.md`, `docs/boundaries.md`, 残りの `tests/*-browser.mts`
- Verify: `npm run check && npm run test:browser`

## Story stops（Epic-sized）
- Story A（T1 検証）: after — 結果で plan が変わり得る
- Story B（T2〜T5、T7 置き換えと移行）: before T3（スキーマ変更の承認：AGENTS.md の Ask first）、after T5（利用者の実 DB で移行する前に S4 の承認）。T4〜T7・T5 の間は `npm run check` が赤になるため、この区間で main 向け PR を出さない
- Story C（T6a〜T6c 強化の確認）: none
- Story D（T7〜T9 画面と文書）: after — PR 作成前に 53able の人間レビュー（S10）

## Parallel streams
- 順序: T1 → T2 → T3 → T4 → T7 → T5、T6a〜T6c は T4 の後に並列。
- T6a〜T6c（サーバー、`src/server/auth.ts`・`src/server/app.ts`・`tests/auth-*.test.mts` を所有）と T7（画面、`src/web/*`・`tests/browser.mts` を所有）は T4 の後に並列可。T6 系が経路や応答形を変えた場合は T7 に知らせる。
- それ以外は依存順に直列。
