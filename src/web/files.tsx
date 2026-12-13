import { useLayoutEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import type { TaskDetailsProps } from './details.js'
import { AttachmentPreview, attachmentPreviewType, saveAttachment } from './attachment-preview.js'
import { readFile } from './rpc.js'
import { errorMessage } from './errors.js'
import type { Attachment } from './models.js'

export function Files({ item, api, notify, refresh }: TaskDetailsProps) {
  const [files, setFiles] = useState(item.attachments || [])
  const [preview, setPreview] = useState<{
    attachment: Attachment
    mime: string
    load: (signal: AbortSignal) => Promise<Blob>
  }>()
  const previewEnabled = new URLSearchParams(location.search).get('attachment-preview') !== 'off'
  const [busy, setBusy] = useState(false)
  const live = useRef(false)
  const pending = useRef(false)
  const taskId = String(item.id)
  const attachments = api.client.tasks[':taskId{[0-9]+}'].attachments
  const fileRoute = attachments[':fileId{[0-9]+}']
  useLayoutEffect(() => {
    live.current = true
    return () => { live.current = false }
  }, [])

  async function update(write: () => Promise<unknown>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try {
      await write()
      if (!live.current) return
      await refresh()
      if (!live.current) return
      const latest = await api.task(item.id)
      if (live.current) setFiles(latest.attachments || [])
    } catch (error) {
      if (live.current) notify(errorMessage(error))
    } finally {
      pending.current = false
      if (live.current) setBusy(false)
    }
  }

  function upload(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const selected = Array.from(input.files ?? [])
    if (!selected.length) return
    input.value = ''
    void update(() => attachments.$post({ param: { taskId }, form: { files: selected } }))
  }

  function loadFile(file: Attachment, signal?: AbortSignal) {
    return readFile(fileRoute.$get({ param: { taskId, fileId: String(file.id) } }, { init: { signal } }))
  }

  async function download(file: Attachment) {
    try {
      const blob = await loadFile(file)
      if (live.current) saveAttachment(blob, file.file.name)
    } catch (error) {
      if (live.current) notify(errorMessage(error))
    }
  }

  return <section className="attachments" aria-busy={busy || undefined}>
    <label>添付ファイル <small>一度に合計20 MiBまで（通信分を含む）</small>
      <input type="file" multiple onChange={upload} disabled={busy} />
    </label>
    {files.map(file => {
      const mime = previewEnabled ? attachmentPreviewType(file.file) : undefined
      return <div className="attachment-row" key={file.id}>
        <button type="button" data-preview={mime ? file.id : undefined} data-download={mime ? undefined : file.id}
          onClick={() => mime
            ? setPreview({attachment: file, mime, load: signal => loadFile(file, signal)})
            : void download(file)}>
          {file.file.name} · {file.file.size} B
        </button>
        <button type="button" data-remove={file.id} disabled={busy} onClick={() => {
          if (window.confirm('添付ファイルを削除しますか？')) void update(() => fileRoute.$delete({ param: { taskId, fileId: String(file.id) } }))
        }}>削除</button>
      </div>
    })}
    {preview && <AttachmentPreview key={preview.attachment.id} {...preview}
      close={() => setPreview(undefined)} />}
  </section>
}
