import qr from 'qrcode-generator'
import { reportFile, reportText } from '../report'
import { useEffect, useState } from 'preact/hooks'
import { encode, snapshot } from '../codec'
import type { AppState, Clock } from '../model'

export function Share({
  state,
  clock,
  syncStatus,
  connect,
}: {
  state: AppState
  clock: Clock
  syncStatus: string
  connect: () => void
}) {
  const { scriptUrl, readKey } = state.settings
  const [data] = useState(() => snapshot(state, clock))
  const [link, setLink] = useState('')
  const [image, setImage] = useState<{ url: string; file: File }>()
  const [code, setCode] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    encode(data)
      .then((d) => {
        const url = new URL('view.html', location.href)
        const params = new URLSearchParams()
        if (scriptUrl) {
          params.set('s', scriptUrl)
          params.set('k', readKey)
        }
        params.set('d', d)
        url.hash = params.toString()
        setLink(url.href)
      })
      .catch(() => setNotice('Unable to prepare this link.'))
  }, [data])
  useEffect(() => {
    let active = true,
      url = ''
    reportFile(data)
      .then((file) => {
        if (!active) return
        url = URL.createObjectURL(file)
        setImage({ file, url })
      })
      .catch(() => setNotice('Image unavailable. You can still send the text.'))
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [data])
  function showCode() {
    if (code) {
      setCode('')
      return
    }
    try {
      const matrix = qr(0, 'L')
      matrix.addData(link, 'Byte')
      matrix.make()
      setCode(matrix.createDataURL(8, 32))
    } catch {
      setNotice('This log is too large for QR. Send the report instead.')
    }
  }
  const message = reportText(data, link)
  async function shareReport() {
    if (!image) return
    const files = [image.file]
    const copied = navigator.clipboard?.writeText(message).then(
      () => true,
      () => false,
    )
    try {
      if (navigator.canShare?.({ files }))
        await navigator.share({ files, text: message })
      else {
        const a = document.createElement('a')
        a.href = image.url
        a.download = image.file.name
        a.click()
      }
      setNotice(
        (await copied)
          ? 'Report text copied. Paste it if the app drops the text.'
          : 'Select the report text below to copy it.',
      )
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        setNotice('Could not share. Save the image below.')
    }
  }
  async function send() {
    try {
      if (navigator.share) await navigator.share({ url: link })
      else {
        await navigator.clipboard.writeText(link)
        setNotice('Link copied.')
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        setNotice('Select the link below to copy it.')
    }
  }
  return (
    <>
      <h2>Share</h2>
      {scriptUrl ? (
        <>
          <strong>Live sharing via Google Sheets</strong>
          <p role="status">{syncStatus || 'Live sharing enabled.'}</p>
          <p>
            This phone sends changes to your private Sheet. Send the link once.
            While open, {state.settings.doulaName}'s view checks the Sheet every
            5 seconds. If a check fails, the last available log stays visible.
          </p>
        </>
      ) : (
        <>
          <strong>Snapshot only</strong>
          <p>
            This link shows the log as it was when you opened Share. It does not
            update. Send a new snapshot after changes.
          </p>
        </>
      )}
      <p>
        Anyone with the link can read the first name, due date, contractions,
        events and notes.
      </p>
      {link && (
        <>
          <button class="primary" onClick={send}>
            {scriptUrl
              ? typeof navigator.share === 'function'
                ? 'Share live link'
                : 'Copy live link'
              : typeof navigator.share === 'function'
                ? 'Share snapshot'
                : 'Copy snapshot link'}
          </button>
          {!scriptUrl && (
            <>
              <p>
                Want automatic updates? Connect a private Google Sheet and send{' '}
                {state.settings.doulaName} a live link. It checks for changes
                every 5 seconds.
              </p>
              <button onClick={connect}>Connect Google Sheets</button>
            </>
          )}
          <button onClick={showCode}>
            {code ? 'Hide QR code' : 'Show QR code'}
          </button>
          {code && (
            <img
              src={code}
              alt="Doula link QR code"
              style={{ width: '100%', imageRendering: 'pixelated' }}
            />
          )}
          <a class="preview-link" href={link} target="_blank" rel="noreferrer">
            Open doula view
          </a>
          <label>
            Read-only link
            <input
              readOnly
              value={link}
              onFocus={(e) => e.currentTarget.select()}
            />
          </label>
        </>
      )}
      {link.length > 2000 && (
        <p>
          This long link may be cut off in messages. Send the image and text
          instead.
        </p>
      )}
      {image && (
        <button class="primary" onClick={shareReport}>
          {navigator.canShare?.({ files: [image.file] })
            ? 'Share report'
            : 'Download report'}
        </button>
      )}
      <p role="status">{notice}</p>
      <label>
        Report text
        <textarea
          rows={8}
          readOnly
          value={message}
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
      {image && <img src={image.url} width="100%" alt="Contraction report" />}
    </>
  )
}
