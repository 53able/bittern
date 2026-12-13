import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  changePassword, confirmTwoFactor, disableTwoFactor, enableTwoFactor, listSessions, revokeOtherSessions, revokeSession,
  SessionExpired, twoFactorEnabled, type SessionSummary,
} from './auth-api.js'
import { errorMessage } from './errors.js'

type Notify = (message: string) => void
type Enrolment = {uri: string, secret: string, backupCodes: string[]}

const time = (value: string) => new Date(value).toLocaleString('ja-JP')

/** Password, sessions and two-factor settings (specs/018-better-auth). */
export function AccountSettings({open, onClose, onExpired, notify, children}: {
  open: boolean, onClose: () => void, onExpired: () => void, notify: Notify, children?: ReactNode,
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [sessions, setSessions] = useState<SessionSummary[]>()
  const [twoFactor, setTwoFactor] = useState<boolean>()
  const [enrolment, setEnrolment] = useState<Enrolment>()
  const [busy, setBusy] = useState(false)
  // Set when the settings could not be read back: what is shown may be out of date, so
  // nothing can be changed until they are reloaded.
  const [stale, setStale] = useState(false)
  const locked = busy || stale

  async function load() {
    const [list, enabled] = await Promise.all([listSessions(), twoFactorEnabled()])
    setSessions(list.toSorted((a, b) => Number(b.current) - Number(a.current)))
    setTwoFactor(enabled)
    setStale(false)
  }
  /** Loads the settings; on failure they are marked stale and the reason is shown. */
  async function reload() {
    try {
      await load()
    } catch (error) {
      if (!(error instanceof SessionExpired)) setStale(true)
      throw error
    }
  }
  useLayoutEffect(() => {
    if (!open) return
    dialog.current?.showModal()
    reload().catch(failed)
  }, [open])
  /** An expired session goes back to the sign-in screen, as /api/v2 does on 401. */
  function failed(error: unknown) {
    if (error instanceof SessionExpired) {
      dialog.current?.close()
      onExpired() // clears the notice, so the message follows it
    }
    notify(errorMessage(error))
  }
  function close() {
    dialog.current?.close()
    setEnrolment(undefined)
    onClose()
  }

  /** Runs one settings action; the form is reset only when it succeeds. */
  async function act(event: FormEvent<HTMLFormElement> | null, action: (form: FormData) => Promise<string | void>) {
    event?.preventDefault()
    if (locked) return
    const target = event?.currentTarget
    setBusy(true)
    try {
      const message = await action(target ? new FormData(target) : new FormData())
      target?.reset()
      // The change is done even if the list cannot be refreshed, so say both.
      try {
        await reload()
      } catch (error) {
        if (error instanceof SessionExpired) throw error
        notify((message ? message + '。' : '') + '一覧を更新できませんでした（' + errorMessage(error) + '）。開き直してください')
        return
      }
      if (message) notify(message)
    } catch (error) {
      failed(error)
    } finally {
      setBusy(false)
    }
  }
  const field = (form: FormData, name: string) => String(form.get(name) ?? '')

  return <dialog id="settings-dialog" ref={dialog} onCancel={close}>
    <div className="settings">
      <header><h2>アカウント設定</h2><button type="button" id="settings-close" onClick={close}>閉じる</button></header>
      {stale && <p id="settings-stale">設定を読み込めませんでした。読み込み直すまで変更できません。
        <button type="button" id="settings-reload" disabled={busy} onClick={async () => {
          setBusy(true)
          try { await reload() } catch (error) { failed(error) } finally { setBusy(false) }
        }}>読み込み直す</button></p>}

      <section aria-labelledby="password-heading">
        <h3 id="password-heading">パスワード</h3>
        <form id="password-form" onSubmit={event => act(event, async form => {
          await changePassword(field(form, 'current'), field(form, 'next'), form.get('revoke') === 'on')
          return 'パスワードを変更しました'
        })}>
          <label>現在のパスワード<input name="current" type="password" required autoComplete="current-password"/></label>
          <label>新しいパスワード（8〜128文字）
            <input name="next" type="password" required minLength={8} maxLength={128} autoComplete="new-password"/></label>
          <label className="check"><input name="revoke" type="checkbox" defaultChecked/>ほかの端末をログアウトする</label>
          <button className="primary" disabled={locked}>パスワードを変更</button>
        </form>
      </section>

      <section aria-labelledby="sessions-heading">
        <h3 id="sessions-heading">ログイン中の端末</h3>
        {!sessions ? <p>読み込み中…</p> : <ul id="sessions">
          {sessions.map(item => <li key={item.id} data-current={item.current || undefined}>
            <strong>{item.current ? 'この端末' : item.userAgent || '不明な端末'}</strong>
            {item.current && item.userAgent && <small>{item.userAgent}</small>}
            <small>{item.ipAddress ?? 'IP 不明'} ・ 最終更新 {time(item.updatedAt)} ・ 期限 {time(item.expiresAt)}</small>
            {!item.current && <button type="button" className="revoke" data-session={item.id} disabled={locked}
              onClick={() => act(null, async () => {
                await revokeSession(item.id)
                return 'その端末をログアウトしました'
              })}>この端末をログアウト</button>}
          </li>)}
        </ul>}
        <button type="button" id="revoke-others" disabled={locked || !sessions || sessions.length < 2}
          onClick={() => act(null, async () => {
            await revokeOtherSessions()
            return 'ほかの端末をログアウトしました'
          })}>ほかの端末をすべてログアウト</button>
      </section>

      <section aria-labelledby="two-factor-heading">
        <h3 id="two-factor-heading">二要素認証（TOTP）</h3>
        <p id="two-factor-state">{twoFactor === undefined ? '確認中…' : twoFactor ? '有効です' : enrolment ? '設定中です' : '無効です'}</p>
        {twoFactor === true && <form id="two-factor-disable" onSubmit={event => act(event, async form => {
          await disableTwoFactor(field(form, 'password'))
          return '二要素認証を無効にしました'
        })}>
          <label>パスワード<input name="password" type="password" required autoComplete="current-password"/></label>
          <button className="danger" disabled={locked}>無効にする</button>
        </form>}
        {twoFactor === false && !enrolment && <form id="two-factor-enable" onSubmit={event => act(event, async form => {
          const {totpURI, backupCodes} = await enableTwoFactor(field(form, 'password'))
          setEnrolment({uri: totpURI, secret: new URL(totpURI).searchParams.get('secret') ?? '', backupCodes})
        })}>
          <label>パスワード<input name="password" type="password" required autoComplete="current-password"/></label>
          <button className="primary" disabled={locked}>有効にする</button>
        </form>}
        {twoFactor === false && enrolment && <div id="two-factor-enrolment">
          <p>認証アプリにこの URI を登録するか、秘密鍵を手入力してください。表示されたコードを入力すると有効になります。</p>
          <label>otpauth URI<code id="totp-uri">{enrolment.uri}</code></label>
          <label>秘密鍵<code id="totp-secret">{enrolment.secret}</code></label>
          <p>バックアップコード（各1回だけ使えます。今だけ表示します。安全な場所に控えてください）</p>
          <ol id="backup-codes">{enrolment.backupCodes.map(code => <li key={code}><code>{code}</code></li>)}</ol>
          <form id="two-factor-confirm" onSubmit={event => act(event, async form => {
            await confirmTwoFactor(field(form, 'code').trim())
            setEnrolment(undefined)
            return '二要素認証を有効にしました'
          })}>
            <label>確認コード<input id="totp-code" name="code" required inputMode="numeric" autoComplete="one-time-code"/></label>
            <div className="actions">
              <button type="button" disabled={busy} onClick={() => setEnrolment(undefined)}>やめる</button>
              <button className="primary" disabled={locked}>確認して有効にする</button>
            </div>
          </form>
        </div>}
      </section>
    </div>
    {children}
  </dialog>
}
