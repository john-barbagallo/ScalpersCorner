// SESSION RISK COMMAND CENTER — the top of Session Check (Session Management & Risk Intelligence V1): where the session
// stands against the frozen limits, the risk slice and its derived budget, today's recorded Journal trades, the session
// plan, and the way to the end-of-session declaration. V1.5: it sits in the Session status column under the overall
// status (one column everywhere) and states no overall status of its own — only the counts phase when it is severe.
// Display only (session/commandCenter.js): the loss-limit check is decided in Step 4 exactly as before.

import { useEffect, useId, useState } from 'react'
import { commandCenter } from '../../session/commandCenter.js'
import { validatePlan, fmtCents, fmtSignedCents, centsToField, declarationStatus, DECLARATION_LIMITS, planInstrumentGroups, planInstrumentLabel, isPlanInstrument, LEGACY_PLAN_INSTRUMENTS } from '../../session/declaration.js'
import { STATUS_TEXT, liveCountsDiscrepancy } from '../../session/sessionReconcile.js'
import { InfoTip } from '../InfoTip.jsx'

const pct = (x) => `${Math.round(x * 100)}%`

function Meter({ label, c, unit, id }) {
  const known = c.used != null
  const full = known && c.used >= c.max
  return (
    <div className={`cc-meter${full ? ' cc-meter--full' : ''}`}>
      <div className="cc-meter__top">
        <span className="cc-meter__label" id={id}>{label}</span>
        <span className="cc-meter__v">{known ? <>{c.used} <span className="mt-muted">of {c.max}</span></> : <span className="sc-missing">not entered</span>}</span>
      </div>
      {known ? (
        <div className="cc-meter__bar" role="meter" aria-labelledby={id} aria-valuemin={0} aria-valuemax={c.max} aria-valuenow={Math.min(c.used, c.max)} aria-valuetext={`${c.used} of ${c.max} ${unit}`}>
          <span style={{ width: `${Math.round(c.share * 100)}%` }} />
        </div>
      ) : <div className="cc-meter__bar cc-meter__bar--unknown" aria-hidden="true" />}
      {/* not entered: the value says so once (the counts line below names the source) */}
      {known ? <span className="cc-meter__note">{full ? 'limit reached' : `${c.left} left before the limit`}</span> : null}
    </div>
  )
}

// d: discipline state · limits · riskPct · sizing (Session Check balance) · session: today's stored doc · journal:
// journalDayOf(today) · check: sessionCheck(...) · onSavePlan(plan) -> Promise · onGoStep(id) · onGoDeclare()
export default function RiskCommandCenter({ tradeDate, d, limits, riskPct, sizing, session = null, journal = null, check = null, onSavePlan = null, onGoStep = null, onGoCounts = null, onGoDeclare = null, sessionsError = null }) {
  const uid = useId().replace(/:/g, '')
  const plan = session && session.plan ? session.plan : null
  const cc = commandCenter({ d, limits, riskPct, sizing, plan, journal })
  const [planOpen, setPlanOpen] = useState(false)
  const [pf, setPf] = useState({ note: '', instrument: '', balance: '' })
  const [pErr, setPErr] = useState(null)
  const [pSaid, setPSaid] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { setPlanOpen(false); setPSaid('') }, [tradeDate])
  const openPlan = () => {
    setPf({ note: plan ? plan.note || '' : '', instrument: plan && plan.instrument ? plan.instrument : '', balance: plan && plan.balanceCents ? centsToField(plan.balanceCents) : '' })
    setPErr(null); setPSaid(''); setPlanOpen(true)
  }
  const savePlan = async (ev) => {
    ev.preventDefault()
    if (busy || !onSavePlan) return
    const v = validatePlan(pf)
    if (!v.ok) {
      setPErr(v.errors)
      const first = ['note', 'instrument', 'balance'].find((k) => v.errors[k])
      setTimeout(() => document.getElementById(`${uid}-${{ note: 'note', instrument: 'inst', balance: 'bal' }[first]}`)?.focus(), 0)
      return
    }
    setBusy(true); setPErr(null)
    try { await onSavePlan(v.value); setPlanOpen(false); setPSaid('Session plan saved for trade date ' + tradeDate + '.') }
    catch (e) {
      // older server rules (before the 16-root plan enum) refuse a newer root: say so plainly, keep the form open
      const olderRules = e && e.code === 'permission-denied' && v.value.instrument != null && !LEGACY_PLAN_INSTRUMENTS.includes(v.value.instrument)
      setPSaid(e && e.code === 'erased' ? 'Not saved: your trading data was reset — reload the cockpit.'
        : olderRules ? `Not saved: your account does not accept ${v.value.instrument} for a session plan yet. Choose MES or ES, or leave the instrument not set, and save again.`
        : `Not saved: ${(e && e.message) || 'error'}.`)
    }
    finally { setBusy(false) }
  }
  const declSt = declarationStatus(session)
  // a confirmed declaration that the live counts do not match is SHOWN here; the counts are never changed by it
  const liveGap = declSt === 'complete' ? liveCountsDiscrepancy(session.declaration, { trades: cc.trades.used, losses: cc.losses.used }) : null
  const balanceFrom = { typed: 'the balance you typed in Step 3', broker: 'your broker balance (Step 3)', plan: 'the balance in your session plan' }[cc.balance.from]

  return (
    <section className={`panel cc cc--${cc.phase}`} aria-labelledby={`${uid}-h`} id="sc-command">
      <div className="cc__head">
        <h2 id={`${uid}-h`} className="cc__h">Limits, risk &amp; plan</h2>
        <span className="cc__date">trade date {tradeDate}</span>
        {/* the overall status is stated once, above; the counts phase is SHOWN here only when it is severe (limit
            reached, counts conflict) and otherwise only announced */}
        {/* not a live region (a11y review M2, 2026-11-14): one tap already announces the recorded counts (SessionFlow) and the
            overall status (Verdict); a third announcement was clipped by screen readers */}
        <span className={cc.phase === 'limit' || cc.phase === 'conflict' ? `cc-phase cc-phase--${cc.phase}` : 'lab-vh'}>{cc.phaseText}</span>
      </div>
      <div className="cc__grid">
        <div className="cc__col cc__col--counts">
          <h3 className="cc__sub">Limits <InfoTip label="Session limits" text={`The frozen limits of the loss-limit check: at most ${limits.maxTrades} trades and ${limits.maxLosses} losing trades per ES trade date — once either is reached, the check blocks a new trade (rolls at 18:00 ET). The counts here are the check's own inputs (Step 4) — never read from the Journal.`} /></h3>
          <Meter label="Trades" c={cc.trades} unit="trades" id={`${uid}-mt`} />
          <Meter label="Losing trades" c={cc.losses} unit="losing trades" id={`${uid}-ml`} />
          <p className="cc__src">Counts: <b>{cc.sourceText}</b>.{cc.attention === 'conflict' ? ' Your count and the broker\'s differ — resolve it in Step 4.' : cc.attention === 'stale' ? ' The broker count is stale.' : ''}</p>
          {onGoCounts || onGoStep ? <button type="button" className="sc-link-btn" onClick={() => (onGoCounts ? onGoCounts() : onGoStep('sc-discipline'))}>{cc.trades.used == null ? 'Enter counts in Step 4' : 'Update counts in Step 4'} <span aria-hidden="true">↓</span></button> : null}
        </div>
        <div className="cc__col cc__col--risk">
          <h3 className="cc__sub">Risk <InfoTip label="Risk slice and budget" text={`Slice = ${pct(riskPct)} of a balance (the size suggestion's risk). Budget = ${limits.maxLosses} × slice, DERIVED: what the loss limit costs if each losing trade loses exactly 1R. Illustrative — not your firm's drawdown limit, never enforced, never a check.`} /></h3>
          {cc.sliceCents == null ? (
            <p className="cc__empty">No balance yet (optional) — add one in Step 3 or the session plan to see the {pct(riskPct)} slice.</p>
          ) : (
            <dl className="cc-dl">
              <div><dt>Risk slice per trade</dt><dd>{fmtCents(cc.sliceCents)} <span className="cc-tag">{pct(riskPct)} of {fmtCents(cc.balance.cents)}</span></dd></div>
              <div><dt>Derived loss budget</dt><dd>{fmtCents(cc.budgetCents)} <span className="cc-tag cc-tag--derived">derived · {limits.maxLosses} × slice</span></dd></div>
              <div><dt>Balance from</dt><dd>{balanceFrom}{cc.balance.stale ? ' (stale)' : ''}</dd></div>
            </dl>
          )}
          {cc.journal && cc.journal.records ? (
            <p className="cc__journal">
              Journal today: <b>{cc.journal.records}</b> recorded{cc.journal.netCents != null ? <>, net <b className={cc.journal.netCents < 0 ? 'cc-neg' : 'cc-pos'}>{fmtSignedCents(cc.journal.netCents)}</b>{cc.journal.netComplete ? '' : ' (partial)'}</> : null}
              {cc.journal.budgetShare != null && cc.journal.budgetShare > 0 ? <> · {pct(cc.journal.budgetShare)} of the derived budget</> : null}
              <span className="cc__fine"> Recorded trades only — the Journal may not hold every trade; the check never reads it.</span>
            </p>
          ) : <p className="cc__journal cc__fine">No Journal records for this trade date yet.</p>}
        </div>
        <div className="cc__col cc__col--plan">
          <h3 className="cc__sub">Plan &amp; close</h3>
          {plan && !planOpen ? (
            <div className="cc-plan">
              {plan.note ? <p className="cc-plan__note">{plan.note}</p> : <p className="cc__fine">No note.</p>}
              <p className="cc__fine">{plan.instrument ? `Instrument ${planInstrumentLabel(plan.instrument)}` : 'No instrument'}{plan.balanceCents ? ` · balance ${fmtCents(plan.balanceCents)} (yours)` : ''} · saved to your account</p>
            </div>
          ) : !planOpen ? <p className="cc__fine">A short plan saved for this trade date (optional).</p> : null}
          {planOpen ? (
            <form className="cc-planform" onSubmit={savePlan} noValidate>
              <div className={`mt-field${pErr && pErr.note ? ' mt-field--err' : ''}`}>
                <label htmlFor={`${uid}-note`}>Plan for this session</label>
                <textarea id={`${uid}-note`} value={pf.note} maxLength={DECLARATION_LIMITS.note} onChange={(ev) => setPf((x) => ({ ...x, note: ev.target.value }))} placeholder="Setups I will take, what I will skip, when I stop." aria-invalid={pErr && pErr.note ? true : undefined} aria-describedby={`${uid}-note-help${pErr && pErr.note ? ` ${uid}-note-err` : ''}`} />
                <span className="mt-help" id={`${uid}-note-help`}>{pf.note.length}/{DECLARATION_LIMITS.note}</span>
                {pErr && pErr.note ? <span className="mt-err" id={`${uid}-note-err`}>{pErr.note}</span> : null}
              </div>
              <div className="mt-row">
                <div className={`mt-field${pErr && pErr.instrument ? ' mt-field--err' : ''}`}>
                  <label htmlFor={`${uid}-inst`}>Instrument</label>
                  {/* every registry root (firestore.rules validPlan lists the same 16) — a label only. A stored value this
                      build does not know is shown as stored, never silently replaced */}
                  <select id={`${uid}-inst`} value={pf.instrument} onChange={(ev) => setPf((x) => ({ ...x, instrument: ev.target.value }))} aria-invalid={pErr && pErr.instrument ? true : undefined} aria-describedby={`${uid}-inst-help${pErr && pErr.instrument ? ` ${uid}-inst-err` : ''}`} data-testid="plan-instrument">
                    <option value="">— not set —</option>
                    {pf.instrument && !isPlanInstrument(pf.instrument) ? <option value={pf.instrument}>{`${planInstrumentLabel(pf.instrument)} (saved earlier, not in this list)`}</option> : null}
                    {planInstrumentGroups().map((g) => (
                      <optgroup key={g.family} label={g.label}>
                        {g.roots.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                      </optgroup>
                    ))}
                  </select>
                  <span className="mt-help" id={`${uid}-inst-help`} data-testid="plan-instrument-scope">A label for this plan only — nothing is calculated from it. Size suggestions stay ES and MES only (Risk &amp; size).</span>
                  {pErr && pErr.instrument ? <span className="mt-err" id={`${uid}-inst-err`}>{pErr.instrument}</span> : null}
                </div>
                <div className={`mt-field${pErr && pErr.balance ? ' mt-field--err' : ''}`}>
                  <label htmlFor={`${uid}-bal`}>Balance for the slice (optional)</label>
                  <input id={`${uid}-bal`} inputMode="decimal" autoComplete="off" maxLength={16} value={pf.balance} onChange={(ev) => setPf((x) => ({ ...x, balance: ev.target.value }))} aria-invalid={pErr && pErr.balance ? true : undefined} aria-describedby={`${uid}-bal-help${pErr && pErr.balance ? ` ${uid}-bal-err` : ''}`} />
                  <span className="mt-help" id={`${uid}-bal-help`}>Yours, illustrative. Used for Risk Intelligence when Step 3 has none.</span>
                  {pErr && pErr.balance ? <span className="mt-err" id={`${uid}-bal-err`}>{pErr.balance}</span> : null}
                </div>
              </div>
              <div className="mt-actions mt-actions--main">
                <button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save plan'}</button>
                <button type="button" onClick={() => setPlanOpen(false)}>Cancel</button>
              </div>
            </form>
          ) : onSavePlan ? <div className="mt-actions"><button type="button" onClick={openPlan}>{plan ? 'Edit plan' : 'Prepare the session'}</button></div> : null}
          <p className="cc-close">Session declaration: <b>{STATUS_TEXT[declSt === 'complete' ? 'complete' : declSt]}</b></p>
          {liveGap && liveGap.kind !== 'consistent' ? <p className="ss-warn" data-testid="cc-live-gap">{liveGap.text}</p> : null}
          {/* V1.7: a shortcut to Step 4's declaration, which carries the one primary — never a second solid button */}
          {onGoDeclare ? <div className="mt-actions"><button type="button" onClick={onGoDeclare}>{declSt === 'complete' ? 'Review the declaration' : 'Declare this session (end of day)'}</button></div> : null}
          {sessionsError ? <p className="ss-warn" role="alert">Your session plans and declarations could not be read: {sessionsError}</p> : null}
          <p className="lab-vh" role="status" aria-live="polite">{pSaid}</p>
          {pSaid ? <p className={`ss-said${/^Not /.test(pSaid) ? ' ss-said--err' : ''}`}>{pSaid}</p> : null}
        </div>
      </div>
    </section>
  )
}
