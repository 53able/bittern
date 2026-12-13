import { AuthRequestError, authRequest, session } from './rpc.js'

// Sign-up, sign-in and sign-out through better-auth. The Bearer token arrives in the
// set-auth-token header and is kept where /api/v2 calls read it (session in rpc.ts).
// The second factor is confirmed with a short-lived HttpOnly cookie that the browser
// keeps for this same-origin request (specs/018-better-auth).

const messages: Record<string, string> = {
  INVALID_USERNAME_OR_PASSWORD: 'ユーザー名またはパスワードが違います',
  USERNAME_IS_ALREADY_TAKEN: 'このユーザー名は使われています',
  USER_ALREADY_EXISTS: 'このユーザー名またはメールアドレスは使われています',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'このメールアドレスは使われています',
  INVALID_EMAIL: 'メールアドレスの形式が正しくありません',
  PASSWORD_TOO_SHORT: 'パスワードは8〜128文字にしてください',
  PASSWORD_TOO_LONG: 'パスワードは8〜128文字にしてください',
  INVALID_CODE: '確認コードが違います',
  INVALID_PASSWORD: 'パスワードが違います',
  INVALID_BACKUP_CODE: 'バックアップコードが違うか、使用済みです',
  ACCOUNT_TEMPORARILY_LOCKED: '確認に続けて失敗したため、一時的にロックしました。しばらくしてからお試しください',
}
/** The two-factor challenge is gone and the password has to be entered again. */
const restart = new Set(['TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE', 'INVALID_TWO_FACTOR_COOKIE'])

export class SignInRestart extends Error {}
/** A signed-in request got 401: the token expired or was revoked elsewhere. */
export class SessionExpired extends Error {}

function translated(error: unknown): Error {
  if (!(error instanceof AuthRequestError)) return error instanceof Error ? error : Error(String(error))
  if (error.code && restart.has(error.code)) return new SignInRestart('確認の期限が切れたか、試行回数を超えました。もう一度ログインしてください')
  if (error.code && messages[error.code]) return Error(messages[error.code])
  if (error.status === 429) return Error('試行が多すぎます。しばらく待ってから、もう一度お試しください')
  return Error('認証に失敗しました（' + error.message + '）')
}

/**
 * list-sessions returns each session's raw token, which /revoke-session needs. The tokens
 * stay in this module, keyed by session id, and never reach the page. They are dropped
 * when the user signs in, signs out or their session ends.
 */
const sessionTokens = new Map<string, string>()

async function request(path: string, body: unknown, token?: string | null) {
  try { return await authRequest(path, body, token) }
  catch (error) {
    // Only better-auth's "no session" answer means the token is gone. Other 401s, such as
    // INVALID_CODE for a mistyped enrolment code, keep the user signed in.
    if (token && error instanceof AuthRequestError && error.status === 401 && error.code === 'UNAUTHORIZED') {
      sessionTokens.clear()
      throw new SessionExpired('ログインの有効期限が切れました。もう一度ログインしてください')
    }
    throw translated(error)
  }
}

function start(token: string | null) {
  if (!token) throw Error('ログインを完了できませんでした')
  sessionTokens.clear()
  session.start(token)
}

/** Creates the account and signs in with the token better-auth returns for it. */
export async function signUp(input: {username: string, email: string, password: string}) {
  start((await request('/sign-up/email', {...input, name: input.username})).token)
}

export async function signIn(input: {username: string, password: string}): Promise<'signed-in' | 'second-factor'> {
  const {data, token} = await request('/sign-in/username', input)
  if (data && typeof data === 'object' && 'twoFactorRedirect' in data && data.twoFactorRedirect) return 'second-factor'
  start(token)
  return 'signed-in'
}

export async function verifySecondFactor(code: string, backup: boolean) {
  start((await request(backup ? '/two-factor/verify-backup-code' : '/two-factor/verify-totp', {code})).token)
}

export async function signOut() {
  sessionTokens.clear()
  await request('/sign-out', {}, session.token())
}

// Account settings. They use the current Bearer token. Changing the password with
// revokeOtherSessions, and turning two-factor on or off, replace this session too:
// the old token stops working, so the new one from set-auth-token takes its place.

function replace(token: string | null) {
  if (token) session.start(token)
}

export interface SessionSummary {
  id: string, current: boolean, createdAt: string, updatedAt: string, expiresAt: string,
  ipAddress: string | null, userAgent: string | null,
}

/** The user's sessions, without their tokens. */
export async function listSessions(): Promise<SessionSummary[]> {
  const {data} = await request('/list-sessions', undefined, session.token())
  const own = session.token()?.split('.')[0]
  const rows = Array.isArray(data) ? data as (Omit<SessionSummary, 'current'> & {token: string})[] : []
  sessionTokens.clear()
  for (const row of rows) sessionTokens.set(row.id, row.token)
  return rows.map(({token, id, createdAt, updatedAt, expiresAt, ipAddress, userAgent}) =>
    ({id, current: token === own, createdAt, updatedAt, expiresAt, ipAddress, userAgent}))
}

/** Signs out one other session from the last list. */
export async function revokeSession(id: string) {
  const token = sessionTokens.get(id)
  if (!token) throw Error('一覧が古くなりました。開き直してください')
  // better-auth answers 200 {status: false} when nothing was deleted.
  const {data} = await request('/revoke-session', {token}, session.token())
  if ((data as {status?: unknown} | null)?.status !== true) throw Error('その端末をログアウトできませんでした。開き直してください')
}

export async function revokeOtherSessions() {
  await request('/revoke-other-sessions', {}, session.token())
}

export async function changePassword(currentPassword: string, newPassword: string, revokeOtherSessions: boolean) {
  replace((await request('/change-password', {currentPassword, newPassword, revokeOtherSessions}, session.token())).token)
}

export async function twoFactorEnabled() {
  const {data} = await request('/get-session', undefined, session.token())
  const user = data && typeof data === 'object' && 'user' in data ? data.user : null
  return !!(user && typeof user === 'object' && 'twoFactorEnabled' in user && user.twoFactorEnabled)
}

/** Starts enrolment; two-factor is on only after confirmTwoFactor. */
export async function enableTwoFactor(password: string) {
  const {data, token} = await request('/two-factor/enable', {password}, session.token())
  replace(token)
  return data as {totpURI: string, backupCodes: string[]}
}

export async function confirmTwoFactor(code: string) {
  replace((await request('/two-factor/verify-totp', {code}, session.token())).token)
}

export async function disableTwoFactor(password: string) {
  replace((await request('/two-factor/disable', {password}, session.token())).token)
}
