// V1.9 — the loop's NEXT STEP on Today (and Insights › Discipline): the ONE session waiting for the owner's answer
// ("How did it go?" — followed / not followed / could not assess), else the commitment for the next session, else a
// quiet pointer to where one is set. The answer is the owner's own; the CSV figures beside it are context, not proof,
// and pre-select nothing. Never a list of overdue sessions. UX review: the optional word comes BEFORE the answer and can
// still be added after it; focus lands on the saved line; ids are unique per instance (every panel stays mounted).

import { useEffect, useId, useRef, useState } from 'react'
import { fmtSignedCents, fmtCents } from '../session/declaration.js'
import { evidenceLine } from '../discipline/evidence.js'
import { ASSESS_NOTE_MAX } from '../discipline/disciplineStore.js'
import { shortDay, SCOPE_WORD, TARGET_WORD } from './ReflectCommit.jsx'

export const ANSWER_WORD = { followed: 'Followed', not_followed: 'Not followed', na: 'Couldn’t assess' }
const EVIDENCE_K = 'From your CSV · context, not proof: '

// due: { commitment, day, isToday } | null; active: the commitment for the next session | null; evidence: the day's
// evidence (discipline/evidence.js) for the due session. onAssess(...) -> false when the device refused the answer.
// reflectTargets: [{ day, account }] where a commitment can be written from (Today: the latest CSV day's labels).
export function DisciplineNext({ due = null, active = null, evidence = null, nextDay = null, onAssess, onOpenCommitments = null, onOpenReflect = null, reflectTargets = [], saveFailed = false, compact = false }) {
  const id = useId()
  const [note, setNote] = useState('')
  const [done, setDone] = useState(null) // { commitmentId, day, answer, note }
  const [refused, setRefused] = useState(false)
  const [forId, setForId] = useState(null)
  const savedRef = useRef(null)
  if (due && forId !== `${due.commitment.id}|${due.day}`) { setForId(`${due.commitment.id}|${due.day}`); setNote(''); setRefused(false) }
  useEffect(() => { if (done && savedRef.current) savedRef.current.focus() }, [done])
  const answer = (a) => {
    const ok = onAssess({ commitmentId: due.commitment.id, day: due.day, answer: a, note: note.trim() })
    if (ok === false) { setRefused(true); return }
    setDone({ commitmentId: due.commitment.id, day: due.day, answer: a, note: note.trim() }); setNote(''); setRefused(false)
  }
  const addWord = (e) => {
    e.preventDefault()
    const ok = onAssess({ commitmentId: done.commitmentId, day: done.day, answer: done.answer, note: note.trim() })
    if (ok === false) { setRefused(true); return }
    setDone({ ...done, note: note.trim() }); setRefused(false)
  }
  const noteField = (label) => (
    <label className="dn__text"><span>{label}</span><textarea value={note} maxLength={ASSESS_NOTE_MAX} rows={2} onChange={(e) => setNote(e.target.value)} /></label>
  )
  if (due) {
    const c = due.commitment
    return (
      <div className="dnx dnx--due" data-testid="discipline-due" role="group" aria-labelledby={`${id}-h`}>
        <p className="dnx__k" id={`${id}-h`}><b>How did it go?</b> <span className="tdy-muted">· {shortDay(due.day)}{due.isToday ? ' (today)' : ''} · {SCOPE_WORD(c)}</span></p>
        <p className="dnx__text"><q>{c.text}</q> <span className="tdy-muted">— your commitment, in your words</span></p>
        <p className="dnx__ev tdy-muted" data-testid="discipline-evidence">{evidence && evidence.state === 'ready' ? EVIDENCE_K : ''}{evidenceLine(evidence, { fmt: fmtSignedCents, fmtAbs: fmtCents })}</p>
        {!compact ? (
          <details className="dnx__more">
            <summary>Add a word about it (optional) — saved with your answer</summary>
            {noteField('Your note')}
          </details>
        ) : null}
        <div className="dnx__acts" role="group" aria-label="Did you follow it? Your own answer">
          <button type="button" className="tdy-act" onClick={() => answer('followed')}>Followed</button>
          <button type="button" className="tdy-act" onClick={() => answer('not_followed')}>Not followed</button>
          <button type="button" className="tdy-act tdy-act--quiet" onClick={() => answer('na')}>Couldn’t assess</button>
        </div>
        <p className="dnx__src tdy-muted">Self-reported: only you can say whether you followed it. A green day does not mean you did; a red day does not mean you did not.</p>
        {refused ? <p className="dn__fail ex-sub" role="alert">Not saved: the note is too long ({ASSESS_NOTE_MAX} characters at most) — shorten it and answer again.</p> : null}
        {saveFailed ? <p className="dn__fail ex-sub" role="alert">Could not save on this device (storage full or blocked) — your answer is kept only until you reload.</p> : null}
      </div>
    )
  }
  const targets = reflectTargets.filter((t) => t && t.day && t.account)
  return (
    <div className={`dnx${active ? ' dnx--active' : ' dnx--none'}`} data-testid={active ? 'discipline-active' : 'discipline-none'}>
      {done ? (
        <div className="dnx__done" data-testid="discipline-saved">
          <p className="ex-sub" role="status" aria-live="polite" ref={savedRef} tabIndex={-1}>Saved for {shortDay(done.day)}: <b>{ANSWER_WORD[done.answer]}</b> — your own answer, kept on this device.{done.note ? <> Your note: <q>{done.note}</q></> : null}</p>
          {!compact ? (
            <details className="dnx__more">
              <summary>{done.note ? 'Change the word you added' : 'Add a word to this answer (optional)'}</summary>
              <form onSubmit={addWord}>{noteField('Your note, saved with the answer')}<p className="dn__row"><button type="submit" className="lab-btn">Save note</button></p></form>
            </details>
          ) : null}
          {refused ? <p className="dn__fail ex-sub" role="alert">Not saved: the note is too long ({ASSESS_NOTE_MAX} characters at most).</p> : null}
        </div>
      ) : null}
      {active ? (
        <>
          <p className="dnx__k"><b>Your commitment for the next session</b> <span className="tdy-muted">· {SCOPE_WORD(active)} · {TARGET_WORD(active)}</span></p>
          <p className="dnx__text"><q>{active.text}</q></p>
          {onOpenCommitments ? <p className="dnx__acts"><button type="button" className="sc-link-btn tdy-link" onClick={onOpenCommitments}>View or edit<span className="lab-vh"> your commitments in Insights › Discipline</span></button></p> : null}
        </>
      ) : (
        <p className="dnx__k tdy-muted">No commitment for the next session{nextDay ? ` (${shortDay(nextDay)})` : ''} yet.{' '}
          {onOpenReflect && targets.length ? targets.map((t) => (
            <button key={`${t.account}|${t.day}`} type="button" className="sc-link-btn tdy-link" onClick={() => onOpenReflect(t.day, t.account)}>
              Reflect &amp; set one{targets.length > 1 ? ` · ${t.account}` : ''}<span className="lab-vh"> — {shortDay(t.day)}{targets.length > 1 ? '' : `, ${t.account}`}</span>
            </button>
          )) : onOpenCommitments ? <button type="button" className="sc-link-btn tdy-link" onClick={onOpenCommitments}>Set one</button> : null}
        </p>
      )}
    </div>
  )
}
