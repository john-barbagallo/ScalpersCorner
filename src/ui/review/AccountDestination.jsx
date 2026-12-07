// Trade Review Lab — WHICH account history the Lab shows and imports into (histories.js), in the trader's words.
//   HistoryLine      the history's name, type and status under the Lab title, with the way to the account list
//   ArchivedNote     an archived history: reviewing, notes and backups yes; CSV imports go to the current account
//   Destination      above the CSV picker: where the trades will go, and that the trader — not the CSV — says so
//   HeldImport       a CSV whose trades are already in another history waits for an explicit decision
// Presentation only: names and status, never trade data from another history.

import { useEffect, useRef, useState } from 'react'
import { InfoTip } from '../InfoTip.jsx'
import { plural } from './copy.js'

export const IDENTITY_HELP =
  'Tradovate Performance CSVs do not include an account number, so the cockpit cannot tell which account a file came from. ' +
  'You choose the destination; it is recorded as confirmed by you, not verified by the broker. Each account history is kept ' +
  'separately in this browser, with its own trades, fees, notes and totals.'

export const historyName = (h) => (h && h.label ? h.label : 'Your trading history')

export function HistoryLine({ history, onManage }) {
  if (!history) return null
  return (
    <div className="lab-acct" role="group" aria-label="Account history shown">
      <span className="lab-acct__name"><span className="lab-acct__k">Account history</span> <b>{historyName(history)}</b></span>
      {history.typeLabel ? <span className="lab-acct__meta">{history.typeLabel}</span> : null}
      <span className={`lab-acct__status lab-acct__status--${history.status}`}>{history.status === 'archived' ? 'Archived' : 'Current'}</span>
      {onManage ? <button type="button" className="lab-btn lab-acct__manage" onClick={onManage}>Accounts</button> : null}
    </div>
  )
}

export function ArchivedNote({ history, onOpenActive }) {
  return (
    <div className="lab-section lab-archived" role="note" id="lab-readonly-note" tabIndex={-1}>
      <b>This is an archived account history.</b> It is read-only: you can review it and save a backup file. CSV imports,
      restores and new notes go to your current account{history && history.activeLabel ? <>, <b>{history.activeLabel}</b></> : null}.
      {onOpenActive ? <> <button type="button" className="lab-btn" onClick={onOpenActive}>Open the current account</button></> : null}
    </div>
  )
}

// one name, compared as a trader reads it (case and spacing ignored)
const sameName = (a, b) => { const n = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase(); return n(a) !== '' && n(a) === n(b) }
// The label a CSV's trades are given (sourceLabel, the "Account name" field) and the account history they are SAVED INTO
// are two different things: the destination is always this history (the one shown, current); the label never routes.
// 2026-11-14 (blind tester): typing "Sim Eval 1" beside "This CSV is from Sim Eval 3" read as a contradiction. Both are
// now stated before the file is chosen, and a label that is ANOTHER history's name is flagged and needs its own explicit
// confirmation (the trades still go into this history, never into the one named).
// confirmed / onConfirm: the trader's explicit confirmation (required before choosing the file; reset when the label changes)
// the other history a label names (or null): one rule for the warning and for the form's confirmation reset
export function labelClash(history, sourceLabel) {
  const label = String(sourceLabel || '').trim()
  if (!history || !label || sameName(label, historyName(history))) return null
  return (history.others || []).find((o) => sameName(o.label, label)) || null
}
export function Destination({ history, confirmed, onConfirm, sourceLabel = '' }) {
  const name = historyName(history)
  const label = String(sourceLabel || '').trim()
  const clash = labelClash(history, label)
  return (
    <div className={`lab-dest${clash ? ' lab-dest--clash' : ''}`} data-testid="lab-dest">
      <div className="lab-dest__line">
        Importing into <b>{name}</b>{history.typeLabel ? <> · {history.typeLabel}</> : null}
        <span className="lab-dest__who"> · destination confirmed by you, not broker-verified</span>{' '}
        <InfoTip label="Account identity" text={IDENTITY_HELP} />
      </div>
      <p className="lab-dest__how" data-testid="lab-dest-how">
        Saved into the account history <b>{name}</b>{history.status === 'active' ? ' (current)' : ''} — the one open in the Review.
        {label ? <> Trades labelled <b>“{label}”</b>: the account name is a label only, it does not choose where they are saved.</> : null}
      </p>
      {clash ? (
        <p className="lab-dest__clash" id="lab-dest-clash" data-testid="lab-dest-clash">
          <b>“{label}” is also the name of {clash.status === 'archived' ? 'your archived account history' : 'your other account history'} {clash.label}.</b>{' '}
          This file would still be saved into <b>{name}</b>, not into {clash.label}. If it is {clash.label}&apos;s file, do not import it here;
          otherwise give these trades a label of their own, or confirm below.
        </p>
      ) : null}
      <label className="lab-dest__confirm">
        <input type="checkbox" checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} aria-describedby={clash ? 'lab-dest-clash' : undefined} />
        {clash
          ? <span>Import into <b>{name}</b> anyway, labelled “{label}”</span>
          : <span>This CSV is from <b>{name}&apos;s</b> trading account</span>}
      </label>
    </div>
  )
}

// The history was archived while this tab still held changes to it (another tab started a fresh account): they were NOT
// saved into it (archived histories are read-only, enforced by the database itself). Explicit recovery only.
// listedCurrent: the account list still names this history current (a switch that could not finish) -> offer Reopen.
export function StrandedChanges({ history, stranded, listedCurrent, onSaveArchived, onDownload, onLeave, onOpenActive, onReopen }) {
  const [leaving, setLeaving] = useState(false)
  return (
    <div className="lab-notice lab-notice--warn lab-stranded" role="alert">
      {listedCurrent ? (
        <p><b>{historyName(history)} is marked archived on this device, but your account list still names it current.</b>{' '}
          This can happen when a fresh start did not finish. Reopen it to keep working in it.</p>
      ) : (
        <p><b>{historyName(history)} was archived in another tab or window.</b> It is now read-only, so nothing more is saved into it.</p>
      )}
      {stranded ? <p>This tab still holds changes that were <b>not saved</b> into it. Keep them before you leave this view:</p> : null}
      <span className="hist-review__actions">
        {listedCurrent && onReopen ? <button type="button" className="lab-btn" onClick={onReopen}>Reopen {historyName(history)}</button> : null}
        {stranded && onSaveArchived ? <button type="button" className="lab-btn" onClick={onSaveArchived}>Save them as a separate archived history</button> : null}
        {stranded ? <button type="button" className="lab-btn" onClick={onDownload}>Download them as a file</button> : null}
        {stranded ? (leaving
          ? <><span className="cal-sub">Leave them? They are not saved anywhere.</span> <button type="button" className="lab-btn lab-btn--danger" onClick={onLeave}>Yes, leave them</button> <button type="button" className="lab-btn" onClick={() => setLeaving(false)}>Keep them</button></>
          : <button type="button" className="lab-btn" onClick={() => setLeaving(true)}>Leave them…</button>) : null}
        {!listedCurrent && !stranded && onOpenActive ? <button type="button" className="lab-btn" onClick={onOpenActive}>Open the current account</button> : null}
      </span>
    </div>
  )
}

const fmtTradeDay = (d) => { try { return new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) } catch { return d } }

export function HeldImport({ held, history, onImport, onCancel }) {
  const head = useRef(null)
  // the decision appears where the file was chosen: bring it into view and give it focus
  useEffect(() => {
    if (!held || !head.current) return
    head.current.scrollIntoView({ block: 'center' })
    head.current.focus({ preventScroll: true })
  }, [held])
  if (!held) return null
  const total = held.parsed.lots.length
  // 2026-11-14 (blind tester): "anyway" takes the WHOLE file — say so, with the count already in the other history(ies)
  const already = held.matches.reduce((n, m) => Math.max(n, m.matches || 0, m.overlap ? m.overlap.rows : 0), 0)
  return (
    <div className="lab-notice lab-notice--warn lab-held" role="alert">
      <p ref={head} tabIndex={-1} className="lab-held__h"><b>{held.meta.fileName} was not imported yet.</b></p>
      <ul>
        {held.matches.map((m) => (m.unchecked
          ? <li key={m.id}>{m.status === 'archived' ? 'Archived history' : 'History'} <b>{m.label}</b> could not be checked (it cannot be read right now), so this file may hold its trades.</li>
          : <li key={m.id}>
            {m.matches ? <>{plural(m.matches, 'trade')} of {total} {m.matches === 1 ? 'is' : 'are'} already in {m.status === 'archived' ? 'archived history' : 'history'} <b>{m.label}</b>.</> : null}
            {m.overlap ? <>{m.matches ? ' ' : null}{plural(m.overlap.rows, 'trade')} of {total} {m.overlap.rows === 1 ? 'is' : 'are'} labelled “{m.overlap.accountLabel}” and dated on or before {fmtTradeDay(m.overlap.lastDay)}, the last trading day of archived history <b>{m.label}</b> under that same label.</> : null}
          </li>
        ))}
      </ul>
      <p>
        {held.matches.some((m) => m.matches || m.unchecked)
          ? <>Matching fills suggest this file may belong to that account. </>
          : <>One account is not in two evaluations at once, so trades dated inside the archived evaluation are most likely its trades. </>}
        The CSV has no account number, so the cockpit cannot
        prove it either way — only import it into <b>{historyName(history)}</b> if you are sure it is that account&apos;s file.
        {held.matches.some((m) => m.overlap) ? <> If this is your new evaluation, give its imports a label of their own (for example “{historyName(history)}”) so the two never share one.</> : null}
      </p>
      {already ? (
        <p className="lab-held__all" data-testid="lab-held-all">
          <b>Importing takes the whole file:</b> all {plural(total, 'trade')}, including the {already} above, which then count in{' '}
          <b>{historyName(history)}</b>&apos;s figures too. There is no partial import: to leave them out, cancel and export a CSV without those days.
        </p>
      ) : null}
      <span className="hist-review__actions">
        <button type="button" className="lab-btn" onClick={onCancel}>Cancel — do not import</button>
        <button type="button" className="lab-btn" onClick={onImport}>Import all {plural(total, 'trade')} into {historyName(history)} anyway</button>
      </span>
    </div>
  )
}
