import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import type { ApiClient } from './api.js'
import { AttachmentPreview, attachmentPreviewType, saveAttachment } from './attachment-preview.js'
import { relationNames } from './details.js'
import { errorMessage } from './errors.js'
import { collectPages, read, readFile } from './rpc.js'
import type { Attachment, Comment, Task } from './models.js'

const shown = 3
const displayDate = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' })

interface Clues {
  comments: Comment[]
  total: number
  attachments: Attachment[]
  relations: { kind: string, label: string, task: { id: number, title: string, done?: boolean } }[]
}

// Read-only view of what the details form shows, so the focused task's history is visible
// without leaving focus. The parent remounts this per focus generation, which discards
// results that belong to a previously focused task.
export function FocusClues({ api, task }: { api: ApiClient, task: Task }) {
  const heading = useId()
  const [clues, setClues] = useState<Clues>()
  const [error, setError] = useState('')
  const [downloadError, setDownloadError] = useState('')
  const [preview, setPreview] = useState<{ attachment: Attachment, mime: string }>()
  const previewEnabled = new URLSearchParams(location.search).get('attachment-preview') !== 'off'
  const taskId = String(task.id)
  const files = api.client.tasks[':taskId{[0-9]+}'].attachments[':fileId{[0-9]+}']

  useEffect(() => {
    let live = true
    const comments = api.client.tasks[':taskId{[0-9]+}'].comments
    Promise.all([
      api.task(task.id),
      collectPages(query => read(comments.$get({ param: { taskId }, query })), 50),
    ]).then(([latest, list]) => {
      if (!live) return
      const related = latest.related_tasks ?? {}
      setClues({
        comments: list.slice(-shown).reverse(),
        total: list.length,
        attachments: latest.attachments ?? [],
        relations: Object.entries(relationNames).flatMap(([kind, label]) =>
          (related[kind] ?? []).map(other => ({ kind, label, task: other }))),
      })
    }, cause => { if (live) setError(errorMessage(cause)) })
    return () => { live = false }
  }, [api, task.id, taskId])

  function load(file: Attachment, signal?: AbortSignal) {
    return readFile(files.$get({ param: { taskId, fileId: String(file.id) } }, { init: { signal } }))
  }

  // A failed download must not read as a failed clue load: the clues themselves are fine.
  async function download(file: Attachment) {
    setDownloadError('')
    try { saveAttachment(await load(file), file.file.name) }
    catch (cause) { setDownloadError(file.file.name + ' をダウンロードできませんでした（' + errorMessage(cause) + '）') }
  }

  return <section id="focusClues" className="focus-clues" aria-labelledby={heading} aria-busy={!clues && !error || undefined}>
    <h2 id={heading}>手がかり</h2>
    {error && <p className="focus-clues-error" role="alert" data-clue-error>手がかりを読み込めませんでした（{error}）</p>}
    {!error && !clues && <p className="focus-clues-loading">読み込み中…</p>}
    {clues && <>
      <ClueSection title="コメント" empty={!clues.comments.length}>
        {clues.comments.map(comment => {
          const created = new Date(comment.created)
          return <li key={comment.id} data-clue-comment={comment.id}>
            {Number.isFinite(created.getTime()) && <time dateTime={comment.created}>{displayDate.format(created)}</time>}
            <p>{comment.comment}</p>
          </li>
        })}
      </ClueSection>
      {clues.total > shown && <p className="focus-clues-total" data-clue-total>全{clues.total}件のうち新しい{shown}件</p>}
      <ClueSection title="添付ファイル" empty={!clues.attachments.length}>
        {clues.attachments.map(file => {
          const mime = previewEnabled ? attachmentPreviewType(file.file) : undefined
          return <li key={file.id}>
            <button type="button" data-clue-attachment={file.id} data-clue-preview={mime ? file.id : undefined}
              onClick={() => mime ? setPreview({ attachment: file, mime }) : void download(file)}>{file.file.name}</button>
          </li>
        })}
      </ClueSection>
      {downloadError && <p className="focus-clues-error" role="alert" data-clue-download-error>{downloadError}</p>}
      <ClueSection title="関連タスク" empty={!clues.relations.length}>
        {clues.relations.map(({ kind, label, task: other }) => <li key={kind + ':' + other.id} data-clue-relation={other.id}>
          <span className="tag">{label}</span> <span>{other.title}</span>
          {other.done && <span className="focus-clues-done">完了</span>}
        </li>)}
      </ClueSection>
    </>}
    {preview && <AttachmentPreview key={preview.attachment.id} attachment={preview.attachment} mime={preview.mime}
      load={signal => load(preview.attachment, signal)} close={() => setPreview(undefined)} />}
  </section>
}

function ClueSection({ title, empty, children }: { title: string, empty: boolean, children: ReactNode }) {
  const heading = useId()
  return <section className="focus-clues-section" aria-labelledby={heading}>
    <h3 id={heading}>{title}</h3>
    {empty ? <p className="focus-clues-empty" data-clue-empty>なし</p> : <ul>{children}</ul>}
  </section>
}
