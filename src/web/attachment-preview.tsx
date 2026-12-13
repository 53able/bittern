import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { SyntheticEvent } from 'react'
import { ActionButton } from './glass-controls.js'
import type { Attachment } from './models.js'

const mimeByExtension: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
}
const previewTypes = new Set(Object.values(mimeByExtension))

export function attachmentPreviewType(file: Attachment['file']) {
  const mime = file.mime?.split(';', 1)[0].trim().toLowerCase()
  if (mime && mime !== 'application/octet-stream') return previewTypes.has(mime) ? mime : undefined
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1].toLowerCase()
  return extension && Object.hasOwn(mimeByExtension, extension) ? mimeByExtension[extension] : undefined
}

// A renamed SVG or HTML file must not reach the image decoder as a supported raster format.
async function matchesImageType(blob: Blob, mime: string) {
  const bytes = new Uint8Array(await blob.slice(0, 64).arrayBuffer())
  const text = String.fromCharCode(...bytes)
  switch (mime) {
    case 'image/jpeg': return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    case 'image/png': return text.startsWith('\x89PNG\r\n\x1a\n')
    case 'image/gif': return text.startsWith('GIF87a') || text.startsWith('GIF89a')
    case 'image/webp': return text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP'
    case 'image/avif': {
      if (text.slice(4, 8) !== 'ftyp') return false
      const ftypSize = new DataView(bytes.buffer).getUint32(0)
      const majorBrand = text.slice(8, 12)
      if (majorBrand === 'avif' || majorBrand === 'avis') return true
      for (let i = 16; i + 4 <= Math.min(ftypSize, text.length); i += 4) {
        const brand = text.slice(i, i + 4)
        if (brand === 'avif' || brand === 'avis') return true
      }
      return false
    }
    default: return false
  }
}

export function saveAttachment(blob: Blob, filename: string) {
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(href), 30000)
}

function canCaptureFrame(video: HTMLVideoElement) {
  return video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !video.seeking &&
    !video.error && video.videoWidth > 0 && video.videoHeight > 0
}

function screenshotFilename(filename: string, currentTime: number) {
  const total = Math.floor(currentTime * 1000)
  const hours = Math.floor(total / 3600000)
  const minutes = Math.floor(total / 60000) % 60
  const seconds = Math.floor(total / 1000) % 60
  const milliseconds = total % 1000
  const pad = (value: number, digits: number) => String(value).padStart(digits, '0')
  const position = `${pad(hours, 2)}h${pad(minutes, 2)}m${pad(seconds, 2)}s${pad(milliseconds, 3)}`
  return `${filename.replace(/\.[^.]+$/, '')}-${position}.png`
}

interface PreviewProps {
  attachment: Attachment
  mime: string
  load: (signal: AbortSignal) => Promise<Blob>
  close: () => void
}

export function AttachmentPreview({attachment, mime, load, close}: PreviewProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const player = useRef<HTMLVideoElement>(null)
  const [frameReady, setFrameReady] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [captureError, setCaptureError] = useState('')
  const captureRequest = useRef<AbortController>(undefined)
  const [file, setFile] = useState<{ blob: Blob, url?: string }>()
  const [error, setError] = useState('')
  const [downloadError, setDownloadError] = useState('')
  const [downloading, setDownloading] = useState(false)
  const downloadRequest = useRef<AbortController>(undefined)
  const [ready, setReady] = useState(false)
  const reported = useRef(false)
  const image = mime.startsWith('image/')
  const screenshotEnabled = !image && new URLSearchParams(location.search).get('attachment-screenshot') !== 'off'

  useLayoutEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => {
      downloadRequest.current?.abort()
      captureRequest.current?.abort()
      modal.close()
    }
  }, [])

  function fail(kind: 'fetch' | 'decode', message: string) {
    if (reported.current) return
    reported.current = true
    console.warn('bittern-attachment-preview-failure', kind)
    setError(message)
  }

  useEffect(() => {
    const request = new AbortController()
    let url: string | undefined
    void (async () => {
      let blob: Blob
      try {
        blob = await load(request.signal)
      } catch (cause) {
        if (!request.signal.aborted) {
          const missing = cause instanceof Error && ['This task attachment does not exist.', 'Task not found'].includes(cause.message)
          fail('fetch', missing ? '添付ファイルが見つかりません。' : '添付ファイルを読み込めませんでした。')
        }
        return
      }
      if (request.signal.aborted) return
      if (image && !await matchesImageType(blob, mime).catch(() => false)) {
        if (request.signal.aborted) return
        setFile({blob})
        fail('decode', 'この画像を表示できません。')
        return
      }
      if (request.signal.aborted) return
      url = URL.createObjectURL(blob.slice(0, blob.size, mime))
      setFile({blob, url})
    })()
    return () => {
      request.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [image, load, mime])

  async function download() {
    if (downloadRequest.current) return
    const request = new AbortController()
    downloadRequest.current = request
    setDownloading(true)
    setDownloadError('')
    try {
      const blob = file?.blob ?? await load(request.signal)
      if (!request.signal.aborted) saveAttachment(blob, attachment.file.name)
    } catch {
      if (!request.signal.aborted) setDownloadError('ダウンロードできませんでした。')
    } finally {
      downloadRequest.current = undefined
      if (!request.signal.aborted) setDownloading(false)
    }
  }

  function updateFrameAvailability(event: SyntheticEvent<HTMLVideoElement>) {
    setFrameReady(canCaptureFrame(event.currentTarget))
  }

  async function screenshot() {
    const video = player.current
    if (!video || !canCaptureFrame(video) || captureRequest.current) return
    const request = new AbortController()
    captureRequest.current = request
    setCapturing(true)
    setCaptureError('')
    try {
      const filename = screenshotFilename(attachment.file.name, video.currentTime)
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const context = canvas.getContext('2d')
      if (!context) throw Error('Canvas context unavailable')
      context.drawImage(video, 0, 0)
      const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
      if (request.signal.aborted) return
      if (!png) throw Error('PNG encoding failed')
      saveAttachment(png, filename)
    } catch {
      if (!request.signal.aborted) {
        console.warn('bittern-attachment-screenshot-failure')
        setCaptureError('スクリーンショットを作成できませんでした')
      }
    } finally {
      captureRequest.current = undefined
      if (!request.signal.aborted) setCapturing(false)
    }
  }

  return <dialog ref={dialog} className="attachment-preview" aria-labelledby={title}
    onCancel={event => { event.stopPropagation(); event.preventDefault(); close() }}>
    <header>
      <h2 id={title}>{attachment.file.name}</h2>
      <ActionButton type="button" data-preview-close onClick={close}>閉じる</ActionButton>
    </header>
    <div className="attachment-preview-media">
      {error ? <p role="alert">{error}</p> : <>
        {!ready && <p role="status">プレビューを読み込み中…</p>}
        {file?.url && (image
          ? <img src={file.url} alt={attachment.file.name} onLoad={() => setReady(true)}
              onError={() => fail('decode', 'この画像を表示できません。')} />
          : <video ref={player} controls playsInline preload={screenshotEnabled ? 'auto' : 'metadata'} src={file.url}
              onLoadedMetadata={() => setReady(true)}
              onLoadedData={updateFrameAvailability} onCanPlay={updateFrameAvailability}
              onSeeking={() => setFrameReady(false)} onSeeked={updateFrameAvailability}
              onWaiting={updateFrameAvailability} onEmptied={() => setFrameReady(false)}
              onError={() => fail('decode', 'このブラウザで動画を再生できません。')} />)}
      </>}
    </div>
    <footer>
      {captureError && <p role="alert">{captureError}</p>}
      {downloadError && <p role="alert">{downloadError}</p>}
      {screenshotEnabled && <ActionButton type="button" data-preview-screenshot
        disabled={!frameReady || !!error || capturing} onClick={() => void screenshot()}>
        スクリーンショットを撮る
      </ActionButton>}
      <ActionButton type="button" className="primary" data-preview-download disabled={downloading} onClick={() => void download()}>
        {downloading ? '取得中…' : 'ダウンロード'}
      </ActionButton>
    </footer>
  </dialog>
}
