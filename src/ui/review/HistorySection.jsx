// Trade Review Lab — "Trading history": save and restore the full history archive (docs/cockpit2/HISTORY_ARCHIVE_SPEC.md).
//
// The archive is a private file on the owner's computer holding every imported trade row, the import records, conflicts,
// ideas, notes and typed fees. Restoring it rebuilds the history without the original CSVs; the file is verified
// before it is used and refused whole if anything is wrong. Browser-local only: the file is read in this tab, never
// uploaded. Restore REPLACES the session after an explicit decision when the session already holds work; the Lab then
// saves the restored history on this device too (autosave), so the decision says so.
// Before anything is replaced the decision shows WHICH history the file is (its identity and revision) against the
// history it would go into, and whether it already belongs to another of the trader's histories (restoreIdentity.js).
// A restore never renames a history; cancelling, or a check that fails, leaves the current history exactly as it was.

import { useRef, useState } from 'react'
import { parseArchive, compareWithSession, historySummary } from '../../review/archive.js'
import { restoreCheck, shortId } from '../../review/restoreIdentity.js'
import { readFileText } from './ImportSection.jsx'
import { InfoTip } from '../InfoTip.jsx'
import { plural } from './copy.js'
import { usd } from './format.js'

// Work worth protecting: imports, ideas, trade notes or typed figures.
export function sessionHasWork(lab) {
  const e = lab.external
  return lab.imports.length > 0 || (lab.platformSummaries || []).length > 0 || (lab.reportedTrades || []).length > 0 || Object.keys(lab.decisions.ideas).length > 0 || Object.keys(lab.decisions.tripNotes).length > 0 ||
    Object.keys(e.dayFeesCents).length > 0 || e.reportRows != null || e.reportGrossCents != null || e.reportFeesCents != null || Boolean(e.reportNote)
}

export const HISTORY_HELP =
  'Trading history = every trade row you have imported, plus your trade setups, trade notes, typed fees, broker summaries and fee rates (daily notes and your export-boundary answers are kept separately: Account & tools › Accounts & backup). The Lab saves it automatically in this browser on this device; Save trading history also writes it to one private backup file you can restore here or in another browser without your old CSVs — use it for an identical restore. A saved review is smaller: ideas, notes and the fees you typed only — no broker summaries or fee rates, so estimated and summary nets show as not known — and it needs the CSVs to show trades.'

const fmtSaved = (iso) => {
  try { return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) } catch { return iso }
}
const range = (a) => (a.firstTradeDate ? (a.firstTradeDate === a.lastTradeDate ? a.firstTradeDate : `${a.firstTradeDate} → ${a.lastTradeDate}`) : 'no trades')

// deviceOn: the history is saved automatically on this device; this line then reports the BACKUP FILE only.
export function HistoryStatus({ history, unsaved, deviceOn = false, lastExport = null }) {
  if (deviceOn) {
    const file = lastExport && lastExport.kind === 'history'
    return (
      <span className={`hist-status ${file && !unsaved ? 'hist-status--ok' : 'hist-status--none'}`}>
        Saved automatically on this device. Backup file: {file ? `download started ${fmtSaved(lastExport.at)}${unsaved ? ' · changed since' : ''}` : 'none saved in this session'}
      </span>
    )
  }
  if (!history || !history.archiveId || !history.savedAt) return <span className="hist-status hist-status--none">{unsaved ? 'Not saved as a history file yet' : 'No history file in use'}</span>
  const what = history.source === 'restored' ? 'restored revision' : history.source === 'device' ? 'restored from this device · revision' : 'download started · revision'
  return (
    <span className={`hist-status ${unsaved ? 'hist-status--warn' : 'hist-status--ok'}`}>
      {unsaved ? 'Changed since ' : ''}{what} {history.revision} · {fmtSaved(history.savedAt)}
    </span>
  )
}

export function NeedsReview({ flags, onShowIdea, onMarkReviewed }) {
  if (!flags.length) return null
  const ideas = [...new Set(flags.map((f) => f.ideaId).filter(Boolean))]
  const keys = flags.map((f) => f.tripKey)
  return (
    <div className="lab-notice lab-notice--warn hist-review" role="alert">
      <b>{plural(flags.length, 'annotated trade')} changed since you last reviewed {flags.length === 1 ? 'it' : 'them'}.</b>{' '}
      {flags.some((f) => f.change === 'missing') ? 'Some no longer exist in the rebuilt history (their idea keeps the old reference and is listed as waiting for its trades). ' : ''}
      Check {ideas.length ? `idea${ideas.length === 1 ? '' : 's'} ${ideas.join(', ')}` : 'the trade notes'} before relying on {ideas.length === 1 ? 'its' : 'their'} figures.
      <span className="hist-review__actions">
        {ideas.map((id) => <button key={id} type="button" className="lab-btn" onClick={() => onShowIdea(id)}>Show {id}</button>)}
        <button type="button" className="lab-btn" onClick={() => onMarkReviewed(keys)}>Mark as reviewed</button>
      </span>
    </div>
  )
}

const destName = (history) => (history && history.label ? `“${history.label}”` : 'this history')
// a device-only history carries no file save time: none is shown rather than a made-up one
const fileWhat = (m) => `history ${shortId(m.archiveId)} · revision ${m.revision}${m.savedAt && !Number.isNaN(Date.parse(m.savedAt)) ? ` · saved ${fmtSaved(m.savedAt)}` : ''}`
const whereLabel = (o) => `${o.status === 'archived' ? 'archived history' : 'your current account'} “${o.label}”`
// what the file is, relative to the history it would replace (restoreIdentity.js relations)
function relationLine(chk, file, cur) {
  switch (chk.relation) {
    case 'same-unsaved': return 'This file is the version this history was last saved as. Your changes since then would be replaced.'
    case 'newer': return `This file is a newer version of this history (revision ${file.revision}; this history is at revision ${cur.revision}).`
    case 'older': return `This file is an OLDER version of this history (revision ${file.revision}; this history is at revision ${cur.revision}). Restoring goes back to it.`
    case 'diverged': return `This file and this history are two copies of the same history, both at revision ${cur.revision}, changed separately: their content differs.`
    case 'different': return `This file is a DIFFERENT history. Replacing gives this history the file’s content and identity (${shortId(file.archiveId)} instead of ${shortId(cur.archiveId)}).`
    case 'unidentified': return 'This history has work that was never saved as a history file, so it has no identity to compare with yet.'
    default: return 'Nothing is in this history yet.'
  }
}
// relations where the trader confirms on purpose before Replace is offered
const needsAck = (chk) => ['different', 'older', 'diverged'].includes(chk.relation) || chk.alsoIn.length > 0 || chk.unchecked.length > 0

// allowRestore: false for an ARCHIVED account history (restores go to the current account). findElsewhere / history:
// a file whose trades are already in another of the trader's histories always asks first (histories.js).
// otherIdentities(): the archive identities of the trader's OTHER histories (a file already kept as one of them asks).
export default function HistorySection({ s, lab, dispatch, onSave, saving, compact = false, deviceOn = false, allowRestore = true, findElsewhere = null, confirmCurrent = null, otherIdentities = null, history = null }) {
  const [pending, setPending] = useState(null) // { restored, cmp, chk, current }
  const [ack, setAck] = useState(false)
  const fileRef = useRef(null)
  // UX review: the question closes on Cancel / Replace — focus goes to the file input (Cancel) or the section heading
  const cancelAsk = () => { setPending(null); setTimeout(() => fileRef.current && fileRef.current.focus(), 0) }
  const [busy, setBusy] = useState('')
  const unsaved = s.dirty || s.history.unsaved
  const sum = historySummary(s.lab, lab.trips)
  const has = sessionHasWork(s.lab)
  // the LATEST session, read when a decision is taken (the file is read asynchronously — imports can land meanwhile)
  const latest = useRef(s)
  latest.current = s

  const onFile = async (e) => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    if (!file) return
    setPending(null)
    if (file.size > 50_000_000) return dispatch({ type: 'rejected', notice: { level: 'error', message: `${file.name} is too large to be a trading history file.` } })
    setBusy('Checking the history file…')
    let res
    try {
      const text = await readFileText(file)
      // let "Checking…" paint before the (synchronous) verification of a long history
      await new Promise((r) => setTimeout(r, 0))
      res = parseArchive(text)
    } catch {
      res = { error: `${file.name} could not be read — select the history file again` }
    } finally {
      setBusy('')
    }
    if (res.error) return dispatch({ type: 'rejected', notice: { level: 'error', message: `History file not restored — ${res.error}. Nothing was changed.` } })
    let elsewhere = []
    let others = []
    dispatch({ type: 'reading', on: true })
    let current = true
    try {
      if (findElsewhere) {
        // fails CLOSED like the identity check: a search that throws is reported as unchecked, never as "nowhere else"
        try { elsewhere = await findElsewhere(Object.values(res.restored.state.lots).map((l) => l.lotKey)) } catch { elsewhere = [{ id: '?', label: 'your other histories', status: 'archived', unchecked: true }] }
      }
      // fails CLOSED: identities that cannot be read are listed as unchecked, never treated as "not here"
      if (otherIdentities) {
        try { others = await otherIdentities() } catch { others = [{ id: '?', label: 'your other histories', status: 'archived', unchecked: true }] }
      }
      if (confirmCurrent) current = await confirmCurrent()
    } finally { dispatch({ type: 'reading', on: false }) }
    if (!current) return dispatch({ type: 'rejected', notice: { level: 'error', message: `History file not restored — ${history && history.label ? history.label : 'this history'} is no longer your current account (a fresh account was started, perhaps in another tab). Nothing was changed.` } })
    decide(res.restored, file.name, elsewhere, others)
  }
  // Decide against the session as it is NOW: already loaded / restore into an empty, never-saved session with nothing
  // matching elsewhere / otherwise ask, showing the file's identity against this history's.
  const decide = (r, fileName, elsewhere = [], others = []) => {
    const cur = latest.current
    const curUnsaved = cur.dirty || cur.history.unsaved
    const chk = restoreCheck({ current: cur.history, file: r.meta, hasWork: sessionHasWork(cur.lab), unsaved: curUnsaved, others })
    if (chk.relation === 'same') {
      setPending(null)
      return dispatch({ type: 'feedback', level: 'info', text: `That history file (revision ${r.meta.revision}) is already loaded — nothing changed.` })
    }
    if (chk.quiet && !elsewhere.length) { setPending(null); return dispatch({ type: 'restore', restored: r, fileName, focus: true, note: `It is history ${shortId(r.meta.archiveId)}.` }) }
    setAck(false)
    setPending({ restored: r, cmp: compareWithSession(cur.lab, r), fileName, lots: cur.lab.lots, decisions: cur.lab.decisions, external: cur.lab.external, history: cur.history, elsewhere, others, chk })
  }
  const onReplace = async () => {
    let current = allowRestore
    if (current && confirmCurrent) {
      dispatch({ type: 'reading', on: true })
      try { current = await confirmCurrent() } finally { dispatch({ type: 'reading', on: false }) }
    }
    if (!current) {
      setPending(null)
      return dispatch({ type: 'rejected', notice: { level: 'error', message: 'History file not restored — this history is no longer your current account. Nothing was changed.' } })
    }
    if (needsAck(pending.chk) && !ack) return
    // storage review: another tab may have kept this file as one of its histories while the question was open —
    // re-read the other histories' identities; anything new asks again (and clears the confirmation)
    let others = pending.others
    if (otherIdentities) {
      dispatch({ type: 'reading', on: true })
      try { others = await otherIdentities() } catch { others = [{ id: '?', label: 'your other histories', status: 'archived', unchecked: true }] } finally { dispatch({ type: 'reading', on: false }) }
    }
    const cur = latest.current
    // the session (or its saved identity) changed while the question was open: show the updated comparison and ask again
    if (cur.lab.lots !== pending.lots || cur.lab.decisions !== pending.decisions || cur.lab.external !== pending.external || cur.history.archiveId !== pending.history.archiveId || cur.history.revision !== pending.history.revision) return decide(pending.restored, pending.fileName, pending.elsewhere, others)
    const fresh = restoreCheck({ current: cur.history, file: pending.restored.meta, hasWork: sessionHasWork(cur.lab), unsaved: cur.dirty || cur.history.unsaved, others })
    const key = (c) => JSON.stringify([c.alsoIn.map((o) => [o.id, o.sameContent]), c.unchecked.map((o) => o.id)])
    if (key(fresh) !== key(pending.chk)) return decide(pending.restored, pending.fileName, pending.elsewhere, others)
    const m = pending.restored.meta
    const keepName = history && history.label ? ` “${history.label}” keeps its name.` : ''
    dispatch({ type: 'restore', restored: pending.restored, fileName: pending.fileName, focus: true, note: pending.chk.relation === 'different' ? `This history is now history ${shortId(m.archiveId)} (it was ${shortId(pending.history.archiveId)}).${keepName}` : `It is history ${shortId(m.archiveId)}.${keepName}` })
    setPending(null)
  }

  return (
    <div className={`lab-section hist ${compact ? 'hist--compact' : ''}`} id="lab-history">
      <h3 className="sl-h3" id="hist-h" tabIndex={-1}>Trading history <InfoTip text={HISTORY_HELP} label="Trading history" /></h3>
      {!compact ? (
        <div className="hist-summary">
          <div><HistoryStatus history={s.history} unsaved={unsaved && has} deviceOn={deviceOn} lastExport={s.lastExport} /></div>
          {sum.accounts.length ? (
            <ul className="hist-accts">
              {sum.accounts.map((a) => <li key={a.account}><b>{a.account}</b>: {plural(a.trips, 'trade')} · {range(a)}</li>)}
            </ul>
          ) : <div className="cal-sub">Nothing imported yet.</div>}
          <div className="cal-sub">
            {plural(sum.lots, 'matched lot')} from {plural(sum.imports, 'import')}
            {s.lab.conflicts.length ? <> · <b className="hist-bad">{plural(s.lab.conflicts.length, 'conflict')} — totals withheld until resolved (see Overview)</b></> : null}
            {sum.lots ? <> · {lab.recon.ok ? 'reconciled' : <b className="hist-bad">reconciliation failed</b>}</> : null}
          </div>
        </div>
      ) : (
        <div className="cal-sub">Nothing is saved on this device yet. Import a CSV above, or restore a trading history file saved earlier (for example from another browser).</div>
      )}
      <div className="hist-actions">
        {!compact ? (
          <button type="button" className="primary" onClick={onSave} disabled={!has || saving}>{saving ? 'Verifying…' : 'Save trading history'}</button>
        ) : null}
        {allowRestore ? (
          <label className="lab-file lab-file--small">
            <span>Restore trading history</span>
            <input type="file" accept=".json,application/json" aria-label="Trading history file" onChange={onFile} disabled={Boolean(busy)} ref={fileRef} />
          </label>
        ) : null}
      </div>
      {busy ? <div className="cal-sub" role="status">{busy}</div> : null}
      {pending && allowRestore ? (
        <div className="lab-notice lab-notice--warn hist-replace" role="alert">
          <p><b>{sessionHasWork(s.lab) ? 'Replace this session with the history file?' : `Restore this file into ${history && history.label ? history.label : 'this history'}?`}</b></p>
          {pending.elsewhere && pending.elsewhere.length ? (
            <p>
              <b>{pending.elsewhere.map((m) => (m.unchecked ? `${m.status === 'archived' ? 'archived history' : 'history'} “${m.label}” could not be checked` : `${plural(m.matches, 'trade')} in this file ${m.matches === 1 ? 'is' : 'are'} already in ${m.status === 'archived' ? 'archived history' : 'history'} “${m.label}”`)).join('; ')}.</b>{' '}
              It may be that account&apos;s backup — to keep it as its own history, use <b>Restore a backup as an archived history</b> under Accounts instead.
            </p>
          ) : null}
          <dl className="hist-ident">
            <div><dt>From the file</dt><dd>{pending.fileName} · {fileWhat(pending.restored.meta)}</dd></div>
            <div><dt>Into</dt><dd>{destName(history)} · {pending.history.archiveId ? fileWhat(pending.history) : 'not yet saved as a history file'}</dd></div>
          </dl>
          <p className="hist-ident__what"><b>{relationLine(pending.chk, pending.restored.meta, pending.history)}</b></p>
          {pending.chk.alsoIn.map((o) => (
            <p key={o.id}><b>This file’s history is also kept as {whereLabel(o)}{o.sameContent ? ' (the same content)' : ' (another version of it)'}.</b> Restoring it here makes a second copy; to look at that one, open it under Accounts instead.</p>
          ))}
          {pending.chk.unchecked.length ? <p><b>{pending.chk.unchecked.map((o) => `“${o.label}”`).join(', ')} could not be checked</b>, so this file may already be kept there.</p> : null}
          <p>
            File: revision {pending.restored.meta.revision}, saved {fmtSaved(pending.restored.meta.savedAt)} ·{' '}
            {pending.restored.manifest.accounts.map((a) => `${a.account} ${plural(a.trips, 'trade')} (${range(a)})`).join(' · ') || 'no trades'}
            {pending.restored.manifest.counts.conflicts ? ` · ${plural(pending.restored.manifest.counts.conflicts, 'conflict')}` : ''}
            {pending.restored.manifest.reconciled === false ? ' · does not reconcile: no total shown' : pending.restored.manifest.grossCents != null ? ` · gross ${usd(pending.restored.manifest.grossCents)}` : ''}
          </p>
          <p>
            This session: {plural(pending.cmp.sessionLots, 'matched lot')}, {plural(pending.cmp.sessionIdeas, 'idea')}.{' '}
            {pending.cmp.onlyInSession ? <b>{plural(pending.cmp.onlyInSession, 'lot')} in this session {pending.cmp.onlyInSession === 1 ? 'is' : 'are'} not in the file and will be removed (import the CSV again afterwards). </b> : null}
            {pending.cmp.differing ? <b>{plural(pending.cmp.differing, 'lot')} differ{pending.cmp.differing === 1 ? 's' : ''} between the two. </b> : null}
            {pending.history.archiveId ? <>Ideas, notes and fees are replaced by the file&apos;s, and the history saved on this device is replaced by it too.</> : <>Its trades, ideas, notes and fees become this history, and are saved on this device.</>}{unsaved ? ' Your latest changes are not in a history file yet.' : ''}
            {' '}The history keeps its name and its place in your account list. Cancel leaves it exactly as it is.
          </p>
          {needsAck(pending.chk) ? (
            <><label className="hist-ack"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I have checked which history this file is, and want it here</label>
            {!ack ? <div className="cal-sub" id="hist-ack-hint">Tick the box above to enable {sessionHasWork(s.lab) ? 'Replace' : 'Restore here'}.</div> : null}</>
          ) : null}
          <span className="hist-review__actions">
            {unsaved || (sessionHasWork(s.lab) && needsAck(pending.chk)) ? <button type="button" className="lab-btn" onClick={onSave}>Save current history first</button> : null}
            <button type="button" className="lab-btn lab-btn--danger" onClick={onReplace} disabled={needsAck(pending.chk) && !ack} aria-describedby={needsAck(pending.chk) && !ack ? 'hist-ack-hint' : undefined}>{sessionHasWork(s.lab) ? 'Replace' : 'Restore here'}</button>
            <button type="button" className="lab-btn" onClick={cancelAsk}>Cancel</button>
          </span>
        </div>
      ) : null}
    </div>
  )
}
