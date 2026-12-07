// DISCIPLINE GUARD V1 — the trader's optional pre-session commitments (Session Check › Discipline). Advisory only: they
// never change the session checks, the GO / NO-GO or the loss limits, and never block an order.
// A save is a NEW version, effective from the moment it is saved; earlier versions are kept, so trades already made are
// only ever judged against the rules saved before them. Loosening a rule in force asks for a deliberate confirmation.
import { useEffect, useMemo, useRef, useState } from 'react'
import { PRESET_RULES, OFF_RULES, rulesError, weakenings, describeRules, anyOn } from '../../guard/rules.js'
import { versionsInScope, currentVersion } from '../../guard/detect.js'
import { newGuardId } from '../../guard/guardStore.js'
import { fmtEtDateTime } from '../../review/time.js'

const clone = (r) => JSON.parse(JSON.stringify(r))
const num = (v) => (/^[0-9]{1,4}$/.test(String(v).trim()) ? Number(String(v).trim()) : NaN)

// typed as text with a numeric keypad (never stepped by the browser); the text stays as typed, the rule gets its number (L7)
function NumberField({ label, value, onChange, unit, testId, disabled, invalid }) {
  const [raw, setRaw] = useState(Number.isFinite(value) ? String(value) : '')
  useEffect(() => { if (num(raw) !== value && Number.isFinite(value)) setRaw(String(value)) }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="sl-f gd-num"><span>{label}</span>
      <span className="gd-num__in"><input type="text" inputMode="numeric" pattern="[0-9]*" value={raw} disabled={disabled} aria-invalid={invalid ? 'true' : undefined} aria-describedby={invalid ? 'gd-error' : undefined}
        onChange={(ev) => { setRaw(ev.target.value); onChange(num(ev.target.value)) }} data-testid={testId} />{unit ? <span aria-hidden="true"> {unit}</span> : null}</span>
    </label>
  )
}

// lead: "Save my rules" is the step's PRIMARY unless the session declaration is the emphasised action (window shut / limit)
export default function GuardRules({ guard, scope, onUpdate, clock = Date.now, lead = true }) {
  const scoped = useMemo(() => (guard && !guard.invalid ? versionsInScope(guard.versions, scope) : []), [guard, scope])
  const cur = currentVersion(scoped)
  const inForce = cur ? cur.rules : OFF_RULES
  const [draft, setDraft] = useState(() => clone(inForce))
  const [ask, setAsk] = useState(null) // [weakening text] awaiting confirmation
  const [msg, setMsg] = useState(null)
  const askRef = useRef(null)
  const msgRef = useRef(null)
  const [focusMsg, setFocusMsg] = useState(0)
  useEffect(() => { if (focusMsg && msgRef.current) msgRef.current.focus() }, [focusMsg])
  const curId = cur ? cur.id : null
  useEffect(() => { setDraft(clone(cur ? cur.rules : OFF_RULES)); setAsk(null) }, [curId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ask && askRef.current) askRef.current.focus() }, [ask])
  if (!guard) return null
  if (guard.invalid) return <p className="lab-notice lab-notice--error" role="alert" data-testid="guard-rules-unreadable">The discipline guard records on this device cannot be read, so your rules are not shown and nothing is saved over them.</p>

  const set = (path, v) => setDraft((d) => { const n = clone(d); const [a, b] = path.split('.'); if (b) n[a][b] = v; else n[a] = v; return n })
  const err = rulesError(draft)
  const changed = JSON.stringify(draft) !== JSON.stringify(inForce)
  // only the rule that is wrong is marked invalid (verification L4)
  const bad = (k) => draft[k].on && rulesError({ ...OFF_RULES, scope: draft.scope, [k]: draft[k] }) != null
  const save = (confirmed) => {
    if (err) return setMsg({ ok: false, text: `Not saved: ${err}.` })
    const w = weakenings(inForce, draft)
    if (w.length && !confirmed) { setAsk(w); return }
    const t = clock()
    const v = { id: newGuardId('gv', t), at: t, h: scope.historyId || null, e: scope.historyId ? null : scope.evalId || null, rules: clone(draft), weakened: w }
    const r = onUpdate((g) => ({ versions: [...g.versions, v], pauses: g.pauses }))
    setAsk(null)
    setFocusMsg((n) => n + 1) // the Save / confirm control is gone or disabled now: focus the outcome (a11y M1)
    setMsg(r.ok ? { ok: true, text: anyOn(draft) ? `Saved — in force from ${fmtEtDateTime(t)} ET for this account history. Trades made before then are never judged by these rules.` : 'Saved — the guard is off from now. Earlier rule versions are kept for the trades made under them.' } : { ok: false, text: `Not saved: ${r.message}.` })
  }
  const d = describeRules(draft)
  const row = (k, children) => {
    const x = d.find((y) => y.key === k)
    return (
      <fieldset className="gd-rule" data-testid={`gd-rule-${k}`}>
        <legend><label><input type="checkbox" checked={draft[k].on} onChange={(ev) => set(`${k}.on`, ev.target.checked)} data-testid={`gd-on-${k}`} /> {x.title}</label></legend>
        <div className="gd-rule__fields">{children}</div>
        <p className="sc-note gd-rule__def"><b>Counts:</b> {x.counts} <b>Resets:</b> {x.resets}</p>
      </fieldset>
    )
  }

  return (
    <div className="gd-rules" data-testid="guard-rules">
      <p className="sc-note" data-testid="gd-advisory"><b>Advisory only.</b> These are your own commitments. They never block an order, lock your account or change the session checks — Scalpers Corner has no broker connection. They are shown on Today and checked against your imported trades afterwards (Review › Execution). The presets are illustrative starting points, not recommended or optimal thresholds.</p>
      <p className="sc-note" data-testid="gd-current">{cur && anyOn(cur.rules) ? <>In force since {fmtEtDateTime(cur.at)} ET for this account history.</> : <>No rules in force for this account history — the guard is off.</>}</p>
      <fieldset className="gd-scope">
        <legend>Measure the rules</legend>
        <label><input type="radio" name="gd-scope" checked={draft.scope === 'account'} onChange={() => set('scope', 'account')} data-testid="gd-scope-account" /> across all contracts on one account</label>
        <label><input type="radio" name="gd-scope" checked={draft.scope === 'contract'} onChange={() => set('scope', 'contract')} data-testid="gd-scope-contract" /> for each contract on its own</label>
        <p className="sc-note">Different accounts and account histories are never combined.</p>
      </fieldset>
      {row('gap', <NumberField label="Seconds between new positions" value={draft.gap.sec} unit="s" testId="gd-gap-sec" invalid={bad('gap')} onChange={(v) => set('gap.sec', v)} disabled={!draft.gap.on} />)}
      {row('window', <>
        <NumberField label="New positions at most" value={draft.window.max} unit="" testId="gd-win-max" invalid={bad('window')} onChange={(v) => set('window.max', v)} disabled={!draft.window.on} />
        <label className="sl-f gd-num"><span>In any</span><select value={draft.window.min} onChange={(ev) => set('window.min', Number(ev.target.value))} disabled={!draft.window.on} data-testid="gd-win-min"><option value={1}>1 minute</option><option value={5}>5 minutes</option></select></label>
      </>)}
      {row('loss', <NumberField label="Pause after a losing trade" value={draft.loss.min} unit="min" testId="gd-loss-min" invalid={bad('loss')} onChange={(v) => set('loss.min', v)} disabled={!draft.loss.on} />)}
      {row('streak', <>
        <NumberField label="Losing trades in a row" value={draft.streak.n} unit="" testId="gd-streak-n" invalid={bad('streak')} onChange={(v) => set('streak.n', v)} disabled={!draft.streak.on} />
        <NumberField label="Then pause" value={draft.streak.min} unit="min" testId="gd-streak-min" invalid={bad('streak')} onChange={(v) => set('streak.min', v)} disabled={!draft.streak.on} />
      </>)}
      {err ? <p id="gd-error" aria-live="polite" className="lab-notice lab-notice--error" data-testid="gd-error">{err[0].toUpperCase() + err.slice(1)}.</p> : null}
      {ask ? (
        <div className="gd-confirm" role="group" aria-labelledby="gd-confirm-q" data-testid="gd-confirm">
          <p id="gd-confirm-q" tabIndex={-1} ref={askRef}><b>This loosens a rule you committed to:</b> {ask.join('; ')}. Save it anyway? The change is recorded from now; earlier trades keep the rules they were made under.</p>
          <button type="button" onClick={() => save(true)} data-testid="gd-confirm-yes">Yes, save the looser rules</button>{' '}
          <button type="button" className="primary" onClick={() => { setAsk(null); setDraft(clone(inForce)); setMsg({ ok: true, text: 'Kept your current rules; nothing was saved.' }); setFocusMsg((n) => n + 1) }} data-testid="gd-confirm-no">Keep my current rules</button>
        </div>
      ) : (
        <div className="actions">
          <button type="button" className={lead ? 'primary' : undefined} onClick={() => save(false)} disabled={!changed || Boolean(err)} data-testid="gd-save">Save my rules</button>
          <button type="button" onClick={() => setDraft(clone(PRESET_RULES))} data-testid="gd-preset">Fill in the illustrative presets</button>
        </div>
      )}
      <div ref={msgRef} id="gd-msg" tabIndex={-1} role="status" aria-live="polite" className={msg ? `lab-notice lab-notice--${msg.ok ? 'ok' : 'error'}` : 'lab-vh'} data-testid="gd-msg">{msg ? msg.text : ''}</div>
      {scoped.length ? (
        <details className="lab-more" data-testid="gd-history">
          <summary>Rule history ({scoped.length} saved version{scoped.length === 1 ? '' : 's'})</summary>
          <ol className="gd-history">{[...scoped].reverse().map((v) => (
            <li key={v.id}>{fmtEtDateTime(v.at)} ET — {anyOn(v.rules) ? describeRules(v.rules).filter((x) => x.on).map((x) => x.title).join(' · ') : 'guard off'}{v.rules.scope === 'contract' ? ' (each contract)' : ''}{v.weakened.length ? <span className="mt-muted"> · loosened: {v.weakened.join('; ')}</span> : null}</li>
          ))}</ol>
        </details>
      ) : null}
    </div>
  )
}
