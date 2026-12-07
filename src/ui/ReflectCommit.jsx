// V1.9 — REFLECT & COMMIT: the owner's reading of one trading day of one account label (three short questions) and
// ONE commitment for a future session, in the day's review (Journal › CSV trades, under the findings). Device-local
// (discipline/disciplineStore.js); the owner's own words — never prefilled, never read by a figure, check or limit.
// A finding the owner came from is shown as context and kept with the reflection (its key and title only).
// UX review: both parts stay folded until the owner opens them ("Reflect on it" opens the reflection; saving a reflection
// opens the commitment), so the day's trades are not pushed down by an always-open card.

import { useEffect, useState } from 'react'
import { fmtTradeDate } from '../journal/journalView.js'
import { COMMITMENT_MAX, REFLECT_MAX } from '../discipline/disciplineStore.js'

const SAVED_AT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
export const shortDay = (day) => fmtTradeDate(day).replace(/, \d{4}$/, '')
export const TARGET_WORD = (c) => (c.target === 'next' ? `the next session · ${shortDay(c.fromDay)}` : `every session from ${shortDay(c.fromDay)}`)
export const SCOPE_WORD = (c) => (c.account == null ? 'all accounts' : c.account)
export const OWN_WORDS = 'Your words — no figure, check or limit reads them.'
const focusId = (id) => setTimeout(() => document.getElementById(id)?.focus(), 0)

// one commitment's wording, scope and target. initial: a commitment to edit (its wording and choices) | null.
// account: the label of the day it is written from (the default scope). fromDay: the session it would start at.
// onSubmit(input) -> false when the device refused it (the form then says so).
export function CommitmentForm({ initial = null, account = null, fromDay, onSubmit, onCancel = null, submitLabel = 'Set commitment', assessed = false, idSuffix = '' }) {
  const [text, setText] = useState(initial ? initial.text : '')
  const [scope, setScope] = useState(initial ? (initial.account == null ? 'all' : 'label') : (account ? 'label' : 'all'))
  const [target, setTarget] = useState(initial ? initial.target : 'next')
  const [err, setErr] = useState('')
  const label = initial && initial.account != null ? initial.account : account
  const day = initial ? initial.fromDay : fromDay
  const submit = (e) => {
    e.preventDefault()
    if (!text.trim()) { setErr('Write the commitment in your own words first.'); return }
    const ok = onSubmit({ text: text.trim().slice(0, COMMITMENT_MAX), account: scope === 'label' && label ? label : null, target, fromDay: day })
    if (ok === false) { setErr(`Not saved: the wording is too long (${COMMITMENT_MAX} characters at most) or the session could not be set.`); return }
    setErr('')
    if (!initial) setText('')
  }
  const n = `cf${idSuffix}`
  return (
    <form className="cf" onSubmit={submit} data-testid={initial ? 'commitment-edit' : 'commitment-form'}>
      <label className="dn__text cf__text">
        <span>{initial ? 'Commitment (your wording)' : 'One commitment for the next session (your own words)'}</span>
        <textarea value={text} maxLength={COMMITMENT_MAX} rows={2} onChange={(e) => setText(e.target.value)} aria-describedby={`${n}-help`} />
      </label>
      <div className="cf__choices">
        <fieldset className="dn__plan cf__set">
          <legend>Applies to</legend>
          {label ? <label className="dn__opt"><input type="radio" name={`${n}-scope`} checked={scope === 'label'} onChange={() => setScope('label')} /> {label}</label> : null}
          <label className="dn__opt"><input type="radio" name={`${n}-scope`} checked={scope === 'all'} onChange={() => setScope('all')} /> All accounts</label>
        </fieldset>
        <fieldset className="dn__plan cf__set">
          <legend>For</legend>
          <label className="dn__opt"><input type="radio" name={`${n}-target`} checked={target === 'next'} onChange={() => setTarget('next')} /> {initial ? 'That session only' : 'The next session'}{day ? ` · ${shortDay(day)}` : ''}</label>
          <label className="dn__opt"><input type="radio" name={`${n}-target`} checked={target === 'ongoing'} onChange={() => setTarget('ongoing')} /> Ongoing{day ? ` · every session from ${shortDay(day)}` : ''}</label>
        </fieldset>
      </div>
      {assessed ? <p className="ex-sub" id={`${n}-help`}>This commitment already has an answer: saving makes a new version; the earlier answers keep the wording they were given for.</p> : <p className="ex-sub" id={`${n}-help`}>{OWN_WORDS} It is shown in the Session Check and asked about afterwards — it never blocks a trade or changes a check.</p>}
      <div className="dn__row">
        <button type="submit" className="lab-btn">{submitLabel}</button>
        {onCancel ? <button type="button" className="ex-link" onClick={onCancel}>Cancel</button> : null}
        {err ? <span className="ex-sub dn__fail" role="alert">{err}</span> : null}
      </div>
    </form>
  )
}

// reflection: the stored reflection | null. findingCtx: { key, title } the owner came from | null (a new object opens
// the reflection). active: the commitment that applies to this label's next session | null; activeAssessed: it has an
// answer already. The save handlers return false when the device refused the words.
export function ReflectCommit({ account, day, reflection, onSaveReflection, findingCtx = null, active = null, activeAssessed = false, fromDay, onAddCommitment, onEditCommitment, onRetireCommitment, onOpenCommitments = null, saveFailed = false }) {
  const [happened, setHappened] = useState(reflection ? reflection.happened : '')
  const [intended, setIntended] = useState(reflection ? reflection.intended : '')
  const [differently, setDifferently] = useState(reflection ? reflection.differently : '')
  const [msg, setMsg] = useState('')
  const [reflOpen, setReflOpen] = useState(Boolean(findingCtx))
  const [commitOpen, setCommitOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [retireAsk, setRetireAsk] = useState(false)
  const [cmsg, setCmsg] = useState('')
  useEffect(() => { if (findingCtx) setReflOpen(true) }, [findingCtx])
  // a reflection changed elsewhere (another tab) or another day opened: adopt it unless mid-edit
  const [base, setBase] = useState({ id: `${account}|${day}`, atMs: reflection ? reflection.atMs : 0, r: reflection })
  if (base.id !== `${account}|${day}` || base.atMs !== (reflection ? reflection.atMs : 0)) {
    const clean = happened === (base.r ? base.r.happened : '') && intended === (base.r ? base.r.intended : '') && differently === (base.r ? base.r.differently : '')
    setBase({ id: `${account}|${day}`, atMs: reflection ? reflection.atMs : 0, r: reflection })
    if (clean || base.id !== `${account}|${day}`) { setHappened(reflection ? reflection.happened : ''); setIntended(reflection ? reflection.intended : ''); setDifferently(reflection ? reflection.differently : ''); setMsg(''); setEditing(false); setRetireAsk(false); setCmsg('') }
  }
  const ctx = findingCtx || (reflection && reflection.finding ? { key: reflection.finding, title: reflection.findingTitle } : null)
  const save = (e) => {
    e.preventDefault()
    const any = happened.trim() || intended.trim() || differently.trim()
    const ok = onSaveReflection(account, day, any ? { happened, intended, differently, finding: ctx ? ctx.key : null, findingTitle: ctx ? ctx.title : null, atMs: Date.now() } : null)
    if (ok === false) { setMsg(`Not saved: a field is too long (${REFLECT_MAX} characters at most).`); return }
    setMsg(any ? 'Reflection saved on this device.' : 'Reflection removed.')
    if (any && !active) setCommitOpen(true) // the natural next step
  }
  const remove = () => { setHappened(''); setIntended(''); setDifferently(''); onSaveReflection(account, day, null); setMsg('Reflection removed.'); focusId('rc-h') }
  const add = (input) => {
    const ok = onAddCommitment({ ...input, from: { day, account, finding: ctx ? ctx.key : null } })
    if (ok === false) return false
    setCmsg('Commitment set — it is shown in the Session Check before that session and asked about afterwards.'); focusId('rc-commit-h'); return true
  }
  const edit = (input) => {
    const ok = onEditCommitment(active.id, input)
    if (ok === false) return false
    setEditing(false); setCmsg(activeAssessed ? 'Saved as a new version; the earlier answers keep the wording they were given for.' : 'Commitment updated.'); focusId('rc-commit-h'); return true
  }
  const retire = () => { onRetireCommitment(active.id); setRetireAsk(false); setCmsg('Commitment retired — its earlier answers stay in your history.'); focusId('rc-commit-h') }
  const status = (n) => (n ? `Saved ${SAVED_AT.format(new Date(n.atMs))}` : '')
  const reflSummary = reflection ? `Your reflection · saved ${SAVED_AT.format(new Date(reflection.atMs))} · open to edit` : 'Reflect on this day (optional)'
  return (
    <section className="ex-card rc" aria-labelledby="rc-h" data-testid="reflect-commit">
      <h3 className="ex-card__h" id="rc-h" tabIndex={-1}>Reflect &amp; commit · {shortDay(day)} <span className="ex-sub">— {account}, optional</span></h3>
      <details className="rc__fold" open={reflOpen} onToggle={(e) => setReflOpen(e.currentTarget.open)} data-testid="rc-reflection-fold">
        <summary>{reflSummary}</summary>
        <form className="rc__form" onSubmit={save} data-testid="rc-reflection" aria-label="Reflection">
          {ctx ? <p className="ex-sub rc__ctx" data-testid="rc-context">{findingCtx ? 'Reflecting on' : 'Started from'}: {ctx.title}. <span>What the CSV shows is above; why is yours to say.</span></p> : null}
          <label className="dn__text"><span>What happened?</span><textarea value={happened} maxLength={REFLECT_MAX} rows={2} onChange={(e) => setHappened(e.target.value)} /></label>
          <label className="dn__text"><span>What was my intention?</span><textarea value={intended} maxLength={REFLECT_MAX} rows={2} onChange={(e) => setIntended(e.target.value)} /></label>
          <label className="dn__text"><span>What would I do differently?</span><textarea value={differently} maxLength={REFLECT_MAX} rows={2} onChange={(e) => setDifferently(e.target.value)} /></label>
          <div className="dn__row">
            <button type="submit" className="lab-btn">Save reflection</button>
            {reflection ? <button type="button" className="ex-link" onClick={remove}>Remove reflection</button> : null}
            <span className={`ex-sub${saveFailed || /^Not saved/.test(msg) ? ' dn__fail' : ''}`} role="status" aria-live="polite">{saveFailed ? 'Could not save on this device (storage full or blocked) — kept only until you reload.' : msg || status(reflection)}</span>
          </div>
        </form>
      </details>
      <div className="rc__commit" data-testid="rc-commitment" role="group" aria-labelledby="rc-commit-h">
        <h4 className="rc__h" id="rc-commit-h" tabIndex={-1}>Commitment for the next session</h4>
        {active && !editing ? (
          <>
            <p className="rc__active"><q>{active.text}</q> <span className="ex-sub">· {SCOPE_WORD(active)} · {TARGET_WORD(active)}</span></p>
            <div className="dn__row">
              <button type="button" className="ex-link" onClick={() => { setEditing(true); setRetireAsk(false) }}>Edit</button>
              {!retireAsk ? <button type="button" className="ex-link" onClick={() => setRetireAsk(true)}>Retire</button> : null}
              {onOpenCommitments ? <button type="button" className="ex-link" onClick={onOpenCommitments}>All commitments</button> : null}
            </div>
            {retireAsk ? (
              <div className="lab-notice lab-notice--warn" role="group" aria-label="Retire this commitment?">
                <p>Retire this commitment? It stops being shown and asked about; the answers you already gave stay in your history.</p>
                <span className="ah-actions"><button type="button" className="lab-btn" onClick={retire}>Retire it</button><button type="button" className="ex-link" onClick={() => setRetireAsk(false)}>Keep it</button></span>
              </div>
            ) : null}
          </>
        ) : active && editing ? (
          <CommitmentForm initial={active} account={account} fromDay={fromDay} onSubmit={edit} onCancel={() => setEditing(false)} submitLabel="Save commitment" assessed={activeAssessed} idSuffix="-rc" />
        ) : (
          <details className="rc__fold" open={commitOpen} onToggle={(e) => setCommitOpen(e.currentTarget.open)} data-testid="rc-commit-fold">
            <summary>Set a commitment for the next session{fromDay ? ` (${shortDay(fromDay)})` : ''}</summary>
            <CommitmentForm account={account} fromDay={fromDay} onSubmit={add} idSuffix="-rc" />
          </details>
        )}
        {cmsg ? <p className="ex-sub" role="status" aria-live="polite">{cmsg}</p> : null}
      </div>
      <p className="ex-note">Kept on this device only — not in your cloud Journal or the history files; back it up with your daily notes under Account &amp; tools › Accounts &amp; backup. {OWN_WORDS}</p>
    </section>
  )
}
