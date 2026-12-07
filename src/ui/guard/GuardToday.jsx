// DISCIPLINE GUARD V1 — Today's compact card: the rules in force, and the trader's VOLUNTARY pause.
// Advisory only: it never blocks an order, locks an account or says "safe to trade"; its end is never a GO.
import { memo, useEffect, useRef, useState } from 'react'
import { Icon } from '../Icon.jsx'
import { pauseState, startPause, endEarly, fmtRemaining, PAUSE_LABEL } from '../../guard/pause.js'
import { versionsInScope, rulesInForce } from '../../guard/detect.js'
import { describeRules } from '../../guard/rules.js'
import { newGuardId } from '../../guard/guardStore.js'
import { fmtEtTime } from '../../review/time.js'

const hhmm = (ms) => `${fmtEtTime(ms).slice(0, 5)} ET`
const CHOICES = [5, 10, 15, 30, 60]
// a screen reader hears "4 minutes 32 seconds", never a time of day (security / a11y review L4)
const spoken = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return [h ? `${h} hour${h === 1 ? '' : 's'}` : '', m ? `${m} minute${m === 1 ? '' : 's'}` : '', `${x} second${x === 1 ? '' : 's'}`].filter(Boolean).join(' ') }
export const ADVISORY_PAUSE = 'Advisory — your own pause. It does not block orders, lock your account or reach your broker, and you can still manage an open position on your trading platform. When it ends, that is not a GO.'
const ADVISORY_OFF = 'Advisory — a pause is your own choice. It does not block orders, lock your account or reach your broker. When it ends, that is not a GO.'

function GuardToday({ guard, scope, onUpdate, onRules = null, onReview = null, clock = Date.now }) {
  const [, setTick] = useState(0)
  const now = clock() // read on every render: a rule saved a moment ago is in force at once
  const st = guard && !guard.invalid ? pauseState(guard.pauses, now, scope) : { active: null, remainingMs: null, clockBehind: false, lastEnded: null }
  const active = st.active
  const activeId = active ? active.id : null
  // the countdown is read from the SAVED end instant every tick (a reload, a tab switch or a sleeping device never resets it)
  // only while a pause runs: otherwise nothing here depends on the second (the shell's own clock re-renders Today)
  useEffect(() => {
    if (!activeId) return undefined
    const tick = () => setTick((n) => n + 1)
    const id = setInterval(tick, 1000)
    const vis = () => { if (!document.hidden) tick() }
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', vis) }
  }, [activeId])
  const [minutes, setMinutes] = useState(10)
  const [confirm, setConfirm] = useState(null) // 'end' | 'stop-day' | null
  const [msg, setMsg] = useState(null)
  // an id to focus once it is rendered (the pressed control may be gone; the new state may arrive a render later)
  const focusPending = useRef(null)
  const setFocusTo = (id) => { focusPending.current = { id, left: 3 }; setTick((n) => n + 1) } // expires after a few renders (verification L1)
  const wasActive = useRef(activeId)
  // a pause that ends by the clock is said once (polite), never per second; a confirmation never outlives its pause (L8)
  useEffect(() => {
    if (wasActive.current && !activeId && st.lastEnded && st.lastEnded.id === wasActive.current && st.lastEnded.endedAt == null) setMsg({ ok: true, text: `Your pause ended at ${hhmm(st.lastEnded.endAt)}. That is not a GO — the Session Check decides the session checks.` })
    if (wasActive.current !== activeId) setConfirm(null) // any open question belongs to the state it was asked in (verification L2)
    wasActive.current = activeId
  }, [activeId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const f = focusPending.current
    if (!f) return
    const el = document.getElementById(f.id)
    if (el) { el.focus(); focusPending.current = null } else if (--f.left <= 0) focusPending.current = null
  })

  if (!guard) return null
  const scoped = guard.invalid ? [] : versionsInScope(guard.versions, scope)
  const inForce = rulesInForce(scoped, now)
  const rules = inForce && !inForce.off ? inForce : null
  const on = rules ? describeRules(rules).filter((r) => r.on) : []
  const lossMin = rules && rules.loss.on ? rules.loss.min : 5

  const start = (kind, mins) => {
    const t = clock()
    const r = startPause(kind, { minutes: mins, now: t, id: newGuardId('gp', t), h: scope.historyId || null, e: scope.historyId ? null : scope.evalId || null })
    setConfirm(null)
    if (r.error) { setMsg({ ok: false, text: `Not started: ${r.error}.` }); setFocusTo('guard-msg'); return }
    const res = onUpdate((g) => ({ versions: g.versions, pauses: [...g.pauses, r.pause] }))
    setMsg(res.ok ? { ok: true, text: `${PAUSE_LABEL[kind]} started — until ${hhmm(r.pause.endAt)}.` } : { ok: false, text: `Not started: ${res.message}.` })
    setFocusTo(res.ok ? 'guard-state' : 'guard-start') // the pressed button is gone once the pause shows (a11y M1)
  }
  const end = () => {
    const t = clock()
    const res = onUpdate((g) => {
      const cur = g.pauses.find((p) => p.id === activeId)
      if (!cur) return { error: 'this pause is no longer on this device' }
      const r = endEarly(cur, { now: t, confirmed: true })
      return r.error ? r : { versions: g.versions, pauses: g.pauses.map((p) => (p.id === cur.id ? r.pause : p)) }
    })
    setConfirm(null)
    wasActive.current = null
    setMsg(res.ok ? { ok: true, text: 'Pause ended early. It stays recorded as ended early. This is not a GO — the Session Check decides the session checks.' } : { ok: false, text: `Not changed: ${res.message}.` })
    setFocusTo('guard-msg')
  }
  const ask = (what) => { setConfirm(what); setFocusTo('guard-confirm-q') }
  const keep = (backTo) => { setConfirm(null); setFocusTo(backTo) }
  const recentEnd = !active && st.lastEnded && now - (st.lastEnded.endedAt || st.lastEnded.endAt) < 2 * 3600000 && now >= (st.lastEnded.endedAt || st.lastEnded.endAt)

  const confirmBox = (question, yes, onYes, backTo) => (
    <div className="tdy-guard__confirm" role="group" aria-labelledby="guard-confirm-q" data-testid="guard-confirm">
      <p id="guard-confirm-q" tabIndex={-1}>{question}</p>
      <button type="button" className="tdy-act" onClick={onYes} data-testid="guard-confirm-yes">{yes}</button>{' '}
      <button type="button" className="tdy-act tdy-act--quiet" onClick={() => keep(backTo)} data-testid="guard-confirm-no">{confirm === 'end' ? 'Keep the pause' : 'Not now'}</button>
    </div>
  )

  return (
    <section className={`panel tdy-sec tdy-guard${active ? ' tdy-guard--active' : ''}`} aria-labelledby="tdy-guard-h" data-testid="guard-today">
      <div className="pnl-h"><span className="pnl-h__icon" aria-hidden="true"><Icon name="shield" size={18} /></span><h2 id="tdy-guard-h" className="pnl-h__t">Discipline guard <span className="tdy-muted">· optional, advisory</span></h2></div>
      {guard.invalid ? (
        <p className="lab-notice lab-notice--error" role="alert" data-testid="guard-unreadable">The discipline guard records on this device cannot be read, so no rule or pause is shown and nothing is saved over them.</p>
      ) : active ? (
        <div className="tdy-guard__pause" data-testid="guard-active">
          <p className="tdy-guard__state" id="guard-state" tabIndex={-1}><b>{PAUSE_LABEL[active.kind]}</b>{st.clockBehind
            ? <> · until <b>{hhmm(active.endAt)}</b></>
            : <> · <b data-testid="guard-left"><span aria-hidden="true">{fmtRemaining(st.remainingMs)}</span><span className="lab-vh">{spoken(st.remainingMs)}</span></b> left · until {hhmm(active.endAt)}</>}
          </p>
          {active.kind === 'loss' ? <p className="tdy-muted" data-testid="guard-user-reported">The loss is user-reported: it does not change your imported P&amp;L, the Journal, your declaration or today’s loss count.</p> : null}
          {st.clockBehind ? <p className="tdy-muted" data-testid="guard-clock">This device’s clock reads earlier than when the pause started, so the time left is not known here; the pause stays until its saved end.</p> : null}
          <p className="tdy-muted" data-testid="guard-advisory">{ADVISORY_PAUSE}</p>
          <div className="tdy-stage__acts">
            {onReview ? <button type="button" className="tdy-act" onClick={onReview} data-testid="guard-resume-review">Resume reviewing · Review › Execution</button> : null}
            {confirm !== 'end' ? <button type="button" id="guard-end" className="tdy-act tdy-act--quiet" onClick={() => ask('end')} data-testid="guard-end">End pause early…</button> : null}
          </div>
          {confirm === 'end' ? confirmBox('End this pause before its time? It stays recorded as ended early.', 'Yes, end it now', end, 'guard-end') : null}
        </div>
      ) : (
        <>
          <p className="tdy-stage__line" data-testid="guard-rules-line">
            {on.length ? <>Your rules: {on.map((r) => r.title).join(' · ')}</> : inForce && inForce.off ? <>Your rules are turned off — the guard is off. It is optional.</> : <>No personal rules saved — the guard is off. It is optional.</>}
          </p>
          {recentEnd ? <p className="tdy-muted" data-testid="guard-ended">Your pause ended at {hhmm(st.lastEnded.endedAt || st.lastEnded.endAt)}{st.lastEnded.endedAt ? ' (ended early)' : ''}. That is not a GO — the Session Check decides the session checks.</p> : null}
          {/* compact on a phone (a11y M4): the controls are one tap away, never pushing the Session Check down */}
          <details className="lab-more tdy-guard__more" data-testid="guard-more">
            <summary id="guard-more-sum">Take a voluntary pause…</summary>
            <div className="tdy-guard__start">
              <label className="sl-f tdy-guard__min"><span>Pause for</span>
                <select value={minutes} onChange={(ev) => setMinutes(Number(ev.target.value))} data-testid="guard-minutes">{CHOICES.map((m) => <option key={m} value={m}>{m} min</option>)}</select>
              </label>
              <button type="button" id="guard-start" className="tdy-act" onClick={() => start('pause', minutes)} data-testid="guard-start">Start a voluntary pause</button>
              <button type="button" className="tdy-act" onClick={() => start('loss', lossMin)} data-testid="guard-loss">I just closed a losing trade · pause {lossMin} min</button>
              {confirm !== 'stop-day' ? <button type="button" id="guard-stopday" className="tdy-act tdy-act--quiet" onClick={() => ask('stop-day')} data-testid="guard-stopday">I’ve reached my stop for today…</button> : null}
            </div>
            {confirm === 'stop-day' ? confirmBox('Pause until the next trading day (18:00 ET)? This is your own decision; it stays recorded.', 'Yes, stop for today', () => start('stop-day', null), 'guard-stopday') : null}
            <p className="tdy-muted">{ADVISORY_OFF}</p>
          </details>
        </>
      )}
      {!guard.invalid ? (
        <p className="tdy-guard__links">
          {onRules ? <button type="button" className="sc-link-btn tdy-link" onClick={onRules} data-testid="guard-open-rules">Personal rules · Session Check</button> : null}
          {onRules && onReview && !active ? ' · ' : null}
          {onReview && !active ? <button type="button" className="sc-link-btn tdy-link" onClick={onReview} data-testid="guard-open-review">Rapid re-entries · Review › Execution</button> : null}
        </p>
      ) : null}
      <div id="guard-msg" tabIndex={-1} role="status" aria-live="polite" className={msg ? `lab-notice lab-notice--${msg.ok ? 'ok' : 'error'}` : 'lab-vh'} data-testid="guard-msg">{msg ? msg.text : ''}</div>
    </section>
  )
}

// memoised: the shell re-renders Today every second; this card re-renders only when its record or scope changes (or its own
// one-second tick while a pause runs)
export default memo(GuardToday)
