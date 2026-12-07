// V1.9 — Insights › Discipline › COMMITMENTS, self-reported: the active commitments (edit / retire / new), the one
// session waiting for an answer, answering an earlier session by choice, and the history as the owner gave it (the
// wording AS IT WAS, the answer, the note, the CSV figures beside it as context). Counts of the owner's answers; a share
// only from 10 assessed with its denominator. Never a verdict, never a cause ("following it made money" is never said).
// UX review: a way back to where the panel was opened from; focus kept after retire / save; answered sessions are not
// offered again under "an earlier session"; a completed next-session commitment reads "its session is over", not a mark.

import { useRef, useState } from 'react'
import { fmtSignedCents, fmtCents } from '../session/declaration.js'
import { activeCommitments, dueAssessment, assessableDays, assessmentRows, adherence, SHARE_MIN_ASSESSED } from '../discipline/select.js'
import { evidenceLine } from '../discipline/evidence.js'
import { CommitmentForm, shortDay, SCOPE_WORD, TARGET_WORD, OWN_WORDS } from './ReflectCommit.jsx'
import { DisciplineNext, ANSWER_WORD } from './DisciplineNext.jsx'
import { fmtTradeDate } from '../journal/journalView.js'

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const MONTH = (m) => { try { return new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) } catch { return m } }
const STATUS_WORD = { active: 'active', completed: 'its session is over', retired: 'retired', superseded: 'replaced by a newer wording' }
const CTX = (e) => (e && e.state === 'ready' ? `CSV · context, not proof: ${evidenceLine(e, { fmt: fmtSignedCents, fmtAbs: fmtCents })}` : evidenceLine(e, { fmt: fmtSignedCents, fmtAbs: fmtCents }))

function ActiveRow({ c, assessed, fromDay, onEdit, onRetire, afterChange }) {
  const [editing, setEditing] = useState(false)
  const [ask, setAsk] = useState(false)
  return (
    <li className="cm-item" data-testid="cm-active">
      {!editing ? (
        <>
          <p className="cm-item__t"><q>{c.text}</q></p>
          <p className="ex-sub">{SCOPE_WORD(c)} · {TARGET_WORD(c)} · {assessed ? plural(assessed, 'answer') : 'no answer yet'}</p>
          <div className="dn__row">
            <button type="button" className="ex-link" onClick={() => { setEditing(true); setAsk(false) }}>Edit</button>
            {!ask ? <button type="button" className="ex-link" onClick={() => setAsk(true)}>Retire</button> : null}
          </div>
          {ask ? (
            <div className="lab-notice lab-notice--warn" role="group" aria-label="Retire this commitment?">
              <p>Retire this commitment? It stops being shown and asked about; the answers you already gave stay here.</p>
              <span className="ah-actions"><button type="button" className="lab-btn" onClick={() => { onRetire(c.id); setAsk(false); afterChange('Commitment retired — its answers stay below.') }}>Retire it</button><button type="button" className="ex-link" onClick={() => setAsk(false)}>Keep it</button></span>
            </div>
          ) : null}
        </>
      ) : (
        <CommitmentForm initial={c} account={c.account} fromDay={fromDay} onSubmit={(input) => { const ok = onEdit(c.id, input); if (ok === false) return false; setEditing(false); afterChange(assessed ? 'Saved as a new version; the earlier answers keep the wording they were given for.' : 'Commitment updated.'); return true }} onCancel={() => setEditing(false)} submitLabel="Save commitment" assessed={assessed > 0} idSuffix={`-${c.id.slice(-6)}`} />
      )}
    </li>
  )
}

// discipline: the record; tradeDate / sessionOver / fromDay from the shell; evidenceFor(account, day) -> evidence;
// accounts: the labels of the current history (for a new commitment's scope); onBack / backLabel: the way back to
// where this panel was opened from (Today, the Session Check, a day's review)
export function CommitmentsPanel({ discipline, tradeDate, sessionOver, fromDay, evidenceFor, accounts = [], onAdd, onEdit, onRetire, onAssess, saveFailed = false, onBack = null, backLabel = null }) {
  const [adding, setAdding] = useState(false)
  const [earlier, setEarlier] = useState(null) // { id, day }
  const [showAll, setShowAll] = useState(false)
  const [msg, setMsg] = useState('')
  const activeH = useRef(null)
  const afterChange = (text) => { setMsg(text); setTimeout(() => activeH.current && activeH.current.focus(), 0) }
  const active = activeCommitments(discipline, null)
  const due = dueAssessment(discipline, { tradeDate, sessionOver })
  const rows = assessmentRows(discipline)
  const a = adherence(rows)
  const byC = (id) => rows.filter((r) => r.commitmentId === id).length
  const shown = showAll ? rows : rows.slice(0, 12)
  const pastOnes = Object.values(discipline.commitments).filter((c) => c.status !== 'active').sort((x, y) => y.updatedAtMs - x.updatedAtMs)
  const earlierC = earlier ? discipline.commitments[earlier.id] : null
  const earlierDays = earlierC ? assessableDays(discipline, earlierC, { tradeDate, sessionOver }).filter((d) => !d.assessed) : []
  return (
    <section className="panel cm" aria-labelledby="cm-h" data-testid="commitments-panel">
      <h2 id="cm-h" tabIndex={-1}>Commitments <span className="ex-sub">— self-reported</span></h2>
      {onBack ? <p className="dn__row cm__back"><button type="button" className="ex-link" onClick={onBack}>{backLabel || 'Back'}</button></p> : null}
      <p className="ex-sub">Intentions you wrote for your sessions and whether you say you followed them. Kept on this device; backed up with your daily notes. Nothing here is a score, and none of it is read by a check, a limit or a figure.</p>
      {due ? (
        <div className="cm__next" data-testid="cm-next">
          <DisciplineNext due={due} evidence={evidenceFor(due.commitment.account, due.day)} nextDay={fromDay} onAssess={onAssess} saveFailed={saveFailed} />
        </div>
      ) : null}
      <h3 className="cm__h" id="cm-active-h" ref={activeH} tabIndex={-1}>Active</h3>
      {msg ? <p className="ex-sub" role="status" aria-live="polite">{msg}</p> : null}
      {active.length ? (
        <ul className="cm__list">{active.map((c) => <ActiveRow key={c.id} c={c} assessed={byC(c.id)} fromDay={fromDay} onEdit={onEdit} onRetire={onRetire} afterChange={afterChange} />)}</ul>
      ) : <p className="ex-sub">No active commitment. One at a time works best: write it from a day&apos;s review, or here.</p>}
      {adding ? (
        <CommitmentForm account={accounts[0] || null} fromDay={fromDay} onSubmit={(input) => { const ok = onAdd({ ...input, from: null }); if (ok === false) return false; setAdding(false); afterChange('Commitment set — it is shown in the Session Check before that session and asked about afterwards.'); return true }} onCancel={() => setAdding(false)} idSuffix="-cm" />
      ) : <p className="dn__row"><button type="button" className="lab-btn" onClick={() => setAdding(true)}>New commitment</button></p>}
      {active.length ? (
        <details className="lab-more cm__earlier">
          <summary>Answer for an earlier session</summary>
          <div className="cal-sub">Only the most recent session is asked about above. Earlier sessions of an active commitment that have no answer yet can be answered here, by your choice — none is overdue. Answers already given are listed below.</div>
          <div className="dn__row">
            <label className="dn__text"><span>Commitment</span>
              <select value={earlier ? earlier.id : ''} onChange={(e) => setEarlier(e.target.value ? { id: e.target.value, day: '' } : null)}>
                <option value="">Choose…</option>
                {active.map((c) => <option key={c.id} value={c.id}>{c.text.length > 60 ? `${c.text.slice(0, 59)}…` : c.text}</option>)}
              </select>
            </label>
            {earlierC ? (
              <label className="dn__text"><span>Session</span>
                <select value={earlier.day} onChange={(e) => setEarlier({ ...earlier, day: e.target.value })}>
                  <option value="">Choose…</option>
                  {earlierDays.map((d) => <option key={d.day} value={d.day}>{fmtTradeDate(d.day)}</option>)}
                </select>
              </label>
            ) : null}
          </div>
          {earlierC && earlier.day ? (
            <DisciplineNext due={{ commitment: earlierC, day: earlier.day, isToday: earlier.day === tradeDate }} evidence={evidenceFor(earlierC.account, earlier.day)} onAssess={(x) => { const ok = onAssess(x); if (ok !== false) setEarlier({ ...earlier, day: '' }); return ok }} saveFailed={saveFailed} compact />
          ) : earlierC && !earlierDays.length ? <p className="ex-sub">Every session of this commitment that is over has its answer.</p> : null}
        </details>
      ) : null}
      <h3 className="cm__h">Your answers</h3>
      {rows.length ? (
        <>
          <p className="cm__counts" data-testid="cm-counts">
            <b>{plural(a.n, 'answer')}</b>: {a.followed} followed · {a.notFollowed} not followed · {a.na} couldn’t assess
            {a.share ? <> · <span data-testid="cm-share">{a.share.followed} of {a.share.assessed} assessed sessions followed</span></> : a.assessed > 0 ? <> · <span className="ex-sub">a share is shown from {SHARE_MIN_ASSESSED} assessed sessions ({a.assessed} so far)</span></> : null}
            <span className="ex-sub"> — your own answers; “couldn’t assess” is never counted either way.</span>
          </p>
          {a.byMonth.length > 1 ? (
            <ul className="cm__months" data-testid="cm-months" aria-label="By month">
              {a.byMonth.map((m) => <li key={m.month}><b>{MONTH(m.month)}</b>: {m.followed} followed · {m.notFollowed} not followed · {m.na} couldn’t assess</li>)}
            </ul>
          ) : null}
          <ul className="cm__rows" data-testid="cm-rows">
            {shown.map((r) => (
              <li key={r.id} className={`cm-row cm-row--${r.answer}`}>
                <span className="cm-row__day">{fmtTradeDate(r.day)}</span>
                <span className="cm-row__ans">{ANSWER_WORD[r.answer]}</span>
                <span className="cm-row__text"><q>{r.text}</q> <span className="ex-sub">· {r.commitment ? SCOPE_WORD(r.commitment) : 'commitment not on this device'}{r.status && r.status !== 'active' ? ` · ${STATUS_WORD[r.status]}` : ''}</span></span>
                {r.note ? <span className="cm-row__note">{r.note}</span> : null}
                {r.commitment ? <span className="cm-row__ev ex-sub">{CTX(evidenceFor(r.account, r.day))}</span> : null}
              </li>
            ))}
          </ul>
          {rows.length > shown.length ? <p className="dn__row"><button type="button" className="ex-link" onClick={() => setShowAll(true)}>Show all {rows.length}</button></p> : null}
        </>
      ) : <p className="ex-sub">No answers yet. After a session with a commitment, Today asks how it went.</p>}
      {pastOnes.length ? (
        <details className="lab-more">
          <summary>Earlier commitments ({pastOnes.length})</summary>
          <ul className="cm__list">{pastOnes.map((c) => <li key={c.id} className="cm-item cm-item--past"><p className="cm-item__t"><q>{c.text}</q></p><p className="ex-sub">{SCOPE_WORD(c)} · {TARGET_WORD(c)} · {STATUS_WORD[c.status]} · {plural(byC(c.id), 'answer')}</p></li>)}</ul>
        </details>
      ) : null}
      <p className="ex-note">{OWN_WORDS} Profit and loss are never set beside these as a cause: a rule can be followed on a losing day and broken on a winning one.</p>
    </section>
  )
}
