// Trade Review Lab — what the copy saved ON THIS DEVICE is doing (review/autosave.js), in the trader's words.
// Never says "backup" or "cloud": the device copy lives in this browser profile only; the backup is the file that
// "Save trading history" downloads.

import { useState } from 'react'

const fmtWhen = (iso) => { try { return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) } catch { return String(iso) } }
const hhmm = (iso) => { try { return new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) } catch { return '' } }

// Status chip for the sticky save bar. ps = autosave state; hasWork = the session holds anything worth saving.
// -> { cls: 'ok'|'warn'|'fail'|'none', text, more, tail? } (more = the part hidden on a phone; tail = the save time)
export function deviceStatus(ps, hasWork) {
  switch (ps.phase) {
    case 'starting': return { cls: 'none', text: 'Opening saved history…', more: '' }
    case 'unavailable': return { cls: 'warn', text: 'Local storage unavailable', more: '' }
    case 'corrupt':
    case 'incompatible': return { cls: 'fail', text: 'Not saving', more: ': device copy unreadable' }
    case 'conflict': return { cls: 'fail', text: 'Not saving', more: ': changed in another tab' }
    default: break
  }
  if (ps.save === 'saving') return { cls: 'none', text: 'Saving…', more: '' }
  if (ps.save === 'failed') return { cls: 'fail', text: 'Save failed', more: '' }
  if (ps.save === 'unsaved' || (ps.save === 'idle' && hasWork)) return { cls: 'warn', text: 'Unsaved changes', more: '' }
  if (ps.save === 'saved' && ps.lastSavedAt) return { cls: 'ok', text: 'Saved', more: ' on this device', tail: ` · ${hhmm(ps.lastSavedAt)}` }
  return { cls: 'none', text: 'Nothing to save yet', more: '' }
}

// The notice under the save bar when the device copy needs the trader (never shown while everything saves).
//   onKeep: keep this tab's history on the device over an unreadable copy (sets it aside)
//   onLoadLatest: load the newest device copy (after another tab saved); onRetry: try the failed save again
//   previous: the valid 'previous' copy ({ revision, savedAt, trips }) when the current one cannot be read; onOpenPrevious
//   loads it into this tab (nothing is written until "Keep"); onDownloadUnreadable / onRemoveSetAside: the unreadable
//   copies leave the device only as a download, and are removed only on request after that download
export default function DeviceStatus({ ps, hasWork, tabUnsaved, onKeep, onLoadLatest, onRetry, onSaveFile, canSaveFile, previous, onOpenPrevious, onDownloadUnreadable, onRemoveSetAside }) {
  const [confirmLoad, setConfirmLoad] = useState(false)
  const [downloaded, setDownloaded] = useState(null) // { keys, count } of set-aside copies the download holds EXACTLY, or null
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const run = async (fn) => { setBusy(true); try { await fn() } finally { setBusy(false); setConfirmLoad(false) } }
  if (ps.phase === 'unavailable') {
    return (
      <div className="lab-notice dev-note dev-note--warn" role="note">
        <b>This browser cannot save the history on this device</b> ({ps.message || 'local storage is unavailable'} — for example a
        private window, or site data is blocked). Your work stays in this tab only: use <b>Save trading history</b> to keep a file.
      </div>
    )
  }
  if (ps.phase === 'corrupt' || ps.phase === 'incompatible') {
    return (
      <div className="lab-notice lab-notice--error dev-note" role="alert">
        <p><b>The history saved on this device could not be opened</b> — {ps.message}. It has not been changed or deleted,
          and nothing is being saved over it.</p>
        <p>Restore your latest trading history file (Save / restore), or carry on in this tab. When you are ready,
          keep this tab&apos;s history on this device: the unreadable copy is set aside, not deleted.</p>
        {previous ? (
          <p>The version saved before it is readable (revision {previous.revision}, {previous.trips} trade{previous.trips === 1 ? '' : 's'}, saved {fmtWhen(previous.savedAt)}).{' '}
            <button type="button" className="lab-btn" onClick={() => run(onOpenPrevious)} disabled={busy}>Open the previous version</button>
            {' '}It opens in this tab only; keep it on this device when it looks right.</p>
        ) : null}
        {ps.error && ps.keepRefused ? <p className="dev-note__err" role="status">Not kept: {ps.error}.{ps.keepRefused === 'quarantine-full' ? ' Download them, then you can remove the set-aside copies.' : ''}</p> : null}
        <span className="hist-review__actions">
          <button type="button" className="lab-btn" onClick={() => run(onKeep)} disabled={!hasWork || busy}>Keep this history on this device</button>
          <button type="button" className="lab-btn" onClick={onSaveFile} disabled={!canSaveFile}>Save trading history</button>
          <button type="button" className="lab-btn" onClick={() => run(async () => { const d = await onDownloadUnreadable(); setDownloaded(d || null) })} disabled={busy}>Download the unreadable copies</button>
        </span>
        {downloaded ? (
          confirmRemove ? (
            <span className="hist-review__actions" role="group" aria-label="Confirm removing the set-aside copies">
              <span className="cal-sub">Remove the {downloaded.count} set-aside cop{downloaded.count === 1 ? 'y' : 'ies'} from this device? Check the download arrived first.</span>
              <button type="button" className="lab-btn lab-btn--danger" onClick={() => run(async () => { await onRemoveSetAside(downloaded.keys); setDownloaded(null) })} disabled={busy}>Remove them</button>
              <button type="button" className="lab-btn" onClick={() => setConfirmRemove(false)}>Cancel</button>
            </span>
          ) : (
            <span className="hist-review__actions">
              <span className="cal-sub">Download started. Check that it arrived in your downloads folder.</span>
              <button type="button" className="lab-btn" onClick={() => setConfirmRemove(true)}>Remove the set-aside copies…</button>
            </span>
          )
        ) : null}
      </div>
    )
  }
  if (ps.phase === 'conflict') {
    return (
      <div className="lab-notice lab-notice--error dev-note" role="alert">
        <p><b>This history was changed in another tab or window.</b> This tab stopped saving so it cannot overwrite the newer copy.</p>
        {confirmLoad ? (
          <span className="hist-review__actions" role="group" aria-label="Confirm loading the latest history">
            <span className="cal-sub">This tab&apos;s unsaved changes will be discarded.</span>
            <button type="button" className="lab-btn lab-btn--danger" onClick={() => run(onLoadLatest)} disabled={busy}>Discard and load the latest</button>
            <button type="button" className="lab-btn" onClick={() => setConfirmLoad(false)}>Cancel</button>
          </span>
        ) : (
          <span className="hist-review__actions">
            <button type="button" className="lab-btn" onClick={() => (tabUnsaved ? setConfirmLoad(true) : run(onLoadLatest))} disabled={busy}>Load the latest saved history</button>
            <button type="button" className="lab-btn" onClick={onSaveFile} disabled={!canSaveFile}>Save this tab&apos;s history to a file</button>
          </span>
        )}
      </div>
    )
  }
  if (ps.phase === 'ready' && ps.save === 'failed') {
    return (
      <div className="lab-notice lab-notice--error dev-note" role="alert">
        <b>Save failed</b> — {ps.error || 'the browser did not complete the save'}. The last copy saved on this device is unchanged.{' '}
        <button type="button" className="lab-btn" onClick={() => run(onRetry)} disabled={busy}>Try again</button>
      </div>
    )
  }
  return null
}

// The earlier, UNSCOPED device copy (saved before histories were separated per sign-in). Never claimed automatically:
// the trader imports it into their own history after confirming, or says it is not theirs. Either way the earlier
// copy is left exactly as it is.
export function LegacyOffer({ offer, hasWork, onImport, onDecline, onSaveFile, canSaveFile }) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const run = async (fn) => { setBusy(true); try { await fn() } finally { setBusy(false); setConfirm(false) } }
  if (offer.kind !== 'ok') {
    return (
      <div className="lab-notice lab-notice--warn dev-note" role="note">
        <p><b>An earlier history was found on this browser, but it cannot be read</b> — {offer.message}. Nothing was imported,
          and it was left exactly as it is.</p>
        <span className="hist-review__actions"><button type="button" className="lab-btn" onClick={() => run(onDecline)} disabled={busy}>Don&apos;t show this again</button></span>
      </div>
    )
  }
  // deliberately NEUTRAL: whoever signs in first sees this, so no account names, counts or dates are shown — the
  // details appear only after the trader chose to import it
  return (
    <div className="lab-notice lab-notice--info dev-note" role="note">
      <p><b>An earlier trading history was found on this browser</b>, saved before histories were kept separately for each
        sign-in. It is not part of your history. Import it only if it is yours.</p>
      {confirm ? (
        <span className="hist-review__actions" role="group" aria-label="Confirm importing the earlier history">
          <span className="cal-sub">{hasWork ? 'This replaces the history in this tab and the one saved for your sign-in on this device. ' : ''}The earlier copy itself is not changed or deleted.</span>
          {hasWork ? <button type="button" className="lab-btn" onClick={onSaveFile} disabled={!canSaveFile}>Save history first</button> : null}
          <button type="button" className={`lab-btn ${hasWork ? 'lab-btn--danger' : ''}`} onClick={() => run(onImport)} disabled={busy}>Import it</button>
          <button type="button" className="lab-btn" onClick={() => setConfirm(false)}>Cancel</button>
        </span>
      ) : (
        <span className="hist-review__actions">
          <button type="button" className="lab-btn" onClick={() => setConfirm(true)} disabled={busy}>Import it into my history…</button>
          <button type="button" className="lab-btn" onClick={() => run(onDecline)} disabled={busy}>It is not mine — don&apos;t ask again</button>
        </span>
      )}
    </div>
  )
}
