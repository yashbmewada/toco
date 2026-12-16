import qr from 'qrcode-generator'
import { reportFile, reportText } from '../report'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { encode, snapshot } from '../codec'
import { displayNames } from '../guidance'
import type { AppState, Clock, Share as Room } from '../model'
import { createRoom, viewerLink } from '../share/room'
import { retireShare } from '../store'
import { relayUrl, statuses, type SyncStatus } from '../share/send'
import { time } from './History'

// A localhost link from the Mac demo would open the recipient's own device.
const viewerPage = () => new URL('view.html', import.meta.env.MODE === 'demo'
  ? 'https://yashbmewada.github.io/toco/'
  : location.href).href
const aborted = (e: unknown) =>
  e instanceof DOMException && e.name === 'AbortError'

function Qr({ link }: { link: string }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  function toggle() {
    if (code) return setCode('')
    try {
      const matrix = qr(0, 'L')
      matrix.addData(link, 'Byte')
      matrix.make()
      setCode(matrix.createDataURL(8, 32))
    } catch {
      setError('This log is too long for a QR code. Send the link instead.')
    }
  }
  return (
    <>
      <button onClick={toggle}>{code ? 'Hide QR code' : 'Show QR code'}</button>
      {code && (
        <img
          src={code}
          alt="Link QR code"
          style={{ width: '100%', imageRendering: 'pixelated' }}
        />
      )}
      {error && <p>{error}</p>}
    </>
  )
}

function LinkField({ label, link }: { label: string; link: string }) {
  return (
    <label>
      {label}
      <input
        readOnly
        value={link}
        onFocus={(e) => e.currentTarget.select()}
        onClick={(e) => e.currentTarget.select()}
      />
    </label>
  )
}

/** Shown beside "Sharing is on." */
const problems: SyncStatus[] = [
  'offline',
  'elsewhere',
  'tooLong',
  'busy',
  'deleting',
]
/** Shown once sharing has stopped. */
const afterStop: SyncStatus[] = ['lost', 'deleted', 'deleting']

export function Share({
  state,
  clock,
  syncStatus,
  sentAt,
  mutate,
}: {
  state: AppState
  clock: Clock
  syncStatus?: SyncStatus
  sentAt?: number
  mutate: (change: (state: AppState) => void) => Promise<AppState>
}) {
  const { name, partner, doula } = displayNames(state.settings)
  const shared =
    name +
    "'s name, " +
    (partner ? 'your first name, ' : '') +
    'due date, contractions and notes'
  const share = state.share
  const [data] = useState(() => snapshot(state, clock))
  const [d, setD] = useState('')
  const [image, setImage] = useState<{ url: string; file: File }>()
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState<Room>()
  const [stopping, askStop] = useState(false)
  // Every store read is a new object, so re-encode only when the shared content changes.
  const content = useMemo(
    () =>
      JSON.stringify([state.contractions, state.events, state.settings]),
    [state],
  )
  useEffect(() => {
    let active = true
    encode(snapshot(state, clock))
      .then((value) => active && setD(value))
      .catch(() => setNotice('Unable to prepare a link.'))
    return () => {
      active = false
    }
  }, [content])
  useEffect(() => {
    let active = true,
      url = ''
    reportFile(data)
      .then((file) => {
        if (!active) return
        url = URL.createObjectURL(file)
        setImage({ file, url })
      })
      .catch(() =>
        setNotice('The picture is unavailable. You can still send the text.'),
      )
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [data])

  const snapshotLink = useMemo(
    () => (d ? viewerLink(viewerPage(), undefined, d) : ''),
    [d],
  )
  const followLink = useMemo(
    () => (d && share ? viewerLink(viewerPage(), share, d) : ''),
    [d, share?.id, share?.key],
  )
  const message = useMemo(
    () => reportText(data, followLink || snapshotLink),
    [data, followLink, snapshotLink],
  )

  async function send(link: string) {
    const text = 'Follow ' + name + "'s contractions on Toco:"
    try {
      if (typeof navigator.share === 'function')
        await navigator.share({ text, url: link })
      else {
        await navigator.clipboard.writeText(text + ' ' + link)
        setNotice('Link copied. Paste it into a message.')
      }
    } catch (e) {
      if (!aborted(e))
        setNotice('Could not open sharing. Copy the link instead.')
    }
  }
  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link)
      setNotice('Link copied.')
    } catch {
      setNotice('Select the link to copy it.')
    }
  }
  async function startSharing() {
    if (!pending || !d) return
    const room = pending
    setPending(undefined)
    // Open the share sheet before any await so the tap still counts as a user action.
    const sent = send(viewerLink(viewerPage(), room, d))
    try {
      await mutate((s) => {
        s.share ??= room
      })
    } catch (e) {
      setNotice(String(e))
    }
    await sent
  }
  async function stopSharing() {
    askStop(false)
    try {
      await mutate(retireShare)
      setNotice('')
    } catch (e) {
      setNotice(String(e))
    }
  }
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
      if (!aborted(e)) setNotice('Could not share. Save the picture below.')
    }
  }

  const stopControls = (warning: string) =>
    stopping ? (
      <>
        <p>{warning}</p>
        <button onClick={stopSharing}>Stop sharing</button>
        <button onClick={() => askStop(false)}>Keep sharing</button>
      </>
    ) : (
      <button onClick={() => askStop(true)}>Stop sharing</button>
    )

  const snapshotControls = snapshotLink && (
    <>
      <button
        class={relayUrl ? '' : 'primary'}
        onClick={() => send(snapshotLink)}
      >
        {typeof navigator.share === 'function'
          ? 'Send a snapshot link'
          : 'Copy snapshot link'}
      </button>
      <LinkField label="Snapshot link" link={snapshotLink} />
      <a class="preview-link" href={snapshotLink} target="_blank" rel="noreferrer">
        Preview the snapshot
      </a>
      <Qr key={snapshotLink} link={snapshotLink} />
      {snapshotLink.length > 2000 && (
        <p>
          This long link may be cut off in messages. Send the picture instead.
        </p>
      )}
    </>
  )

  return (
    <>
      <h2>Share</h2>
      {!relayUrl ? (
        <>
          <p>
            Send {doula || 'someone'} a link to {name}'s log as it is now. It
            won't update, so send a new one after changes.
          </p>
          <p>
            Anyone with the link can read {shared}.
          </p>
          {snapshotControls}
        </>
      ) : share?.ended ? (
        <>
          <p role="status">Sharing ended when you left for the hospital.</p>
          {stopControls(
            'This removes the shared log. People keep what they already saw.',
          )}
        </>
      ) : share ? (
        <>
          <p role="status">
            Sharing is on.{' '}
            {syncStatus && problems.includes(syncStatus)
              ? statuses[syncStatus]
              : sentAt
                ? 'Last update sent ' + time(sentAt) + '.'
                : ''}
          </p>
          {followLink && (
            <>
              <LinkField label="Follow link" link={followLink} />
              <small>Anyone with this link can read the log. Send it privately.</small>
              <button class="primary" onClick={() => copy(followLink)}>Copy link</button>
              <p role="status">{notice}</p>
              {typeof navigator.share === 'function' && (
                <button onClick={() => send(followLink)}>Send the link again</button>
              )}
              <a class="preview-link" href={followLink} target="_blank" rel="noreferrer">
                Preview the follow page
              </a>
              <Qr key={followLink} link={followLink} />
            </>
          )}
          <details>
            <summary>More options</summary>
            {stopControls(
              'The link stops updating. People keep what they already saw.',
            )}
          </details>
        </>
      ) : (
        <>
          <p>
            Let {doula || 'someone'} follow {name}'s contractions from their
            own phone.
          </p>
          {syncStatus && afterStop.includes(syncStatus) && (
            <p role="status">{statuses[syncStatus]}</p>
          )}
          {pending ? (
            <>
              <p>
                {shared[0].toUpperCase() + shared.slice(1)} will leave this phone,
                locked so only people with the link can read them.
              </p>
              <button class="primary" disabled={!d} onClick={startSharing}>
                Share
              </button>
              <button onClick={() => setPending(undefined)}>Not now</button>
            </>
          ) : (
            <button
              class="primary"
              onClick={() => setPending(createRoom(clock.now()))}
            >
              {doula ? 'Let ' + doula + ' follow' : 'Share a follow link'}
            </button>
          )}
        </>
      )}
      {(!followLink || share?.ended) && <p role="status">{notice}</p>}
      <details>
        <summary>Send a picture of tonight</summary>
        {image && (
          <button onClick={shareReport}>
            {navigator.canShare?.({ files: [image.file] })
              ? 'Send the picture'
              : 'Download the picture'}
          </button>
        )}
        <label>
          Report text
          <textarea
            rows={8}
            readOnly
            value={message}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
        {image && (
          <img src={image.url} width="100%" alt="Contraction report" />
        )}
      </details>
      {relayUrl && (
        <details>
          <summary>No signal? Send a snapshot</summary>
          <p>
            A snapshot shows the log as it is now and never updates. Anyone with
            the link can read {shared}.
          </p>
          {snapshotControls}
        </details>
      )}
    </>
  )
}
