// R5 Shadow Ledger — the discretionary final-exam ledger (paper calls only, no trading connectivity).
// Firestore-backed, append-only. Displays the LAW, a new-call form, the dashboard, open calls (with exit
// logging), and graded calls. All grading math is in ../shadow/{grade,stats}.js (pure, tested).

import { useMemo, useState } from 'react'
import { assembleCalls, ledgerStats, KILL_R, N_INTERIM, N_FINAL, DEADLINE_ISO } from '../shadow/stats.js'
import { setupTagLabel, INSTRUMENTS, validateCallForm } from '../shadow/schema.js'
import { TagInput } from './controls.jsx'

const r2 = (x) => (x == null || !isFinite(x) ? '—' : (x >= 0 ? '+' : '') + x.toFixed(2))
const fmtTs = (ts) => {
  const ms = ts == null ? null : typeof ts === 'number' ? ts : typeof ts.toMillis === 'function' ? ts.toMillis() : typeof ts.seconds === 'number' ? ts.seconds * 1000 : Date.parse(ts)
  if (!ms || !isFinite(ms)) return 'pending…'
  try { return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) } catch { return '—' }
}

const EMPTY = { instrument: 'MES', direction: 'long', entry: '', stop: '', target: '', timeExit: '', setupTag: '', reason: '' }

function LawStrip() {
  return (
    <div className="sl-law">
      <b>THE LAW</b> (frozen — <span className="sl-mono">docs/SHADOW_LEDGER_LAW.md</span>): paper only ·
      every call logged before outcome, append-only (first exit grades) · every call grades incl. abandoned at
      stop · <b>PASS</b> = net expR&gt;0 after MES cost AND net-of-top-3&gt;0 at n={N_FINAL} ·
      <b> FAIL</b> otherwise or <b>kill-switch {KILL_R}R</b> · deadline {DEADLINE_ISO}.
    </div>
  )
}

function Tile({ label, value, tone, sub }) {
  return (
    <div className={`sl-tile ${tone ? 'sl-tile--' + tone : ''}`}>
      <div className="sl-tile__v">{value}</div>
      <div className="sl-tile__l">{label}</div>
      {sub ? <div className="sl-tile__s">{sub}</div> : null}
    </div>
  )
}

function Equity({ equity }) {
  const W = 460, H = 90, pad = 6
  if (!equity.length) return <div className="sl-eq-empty">Equity curve appears after the first graded call.</div>
  const cums = equity.map((e) => e.cum)
  const lo = Math.min(KILL_R, 0, ...cums), hi = Math.max(1, 0, ...cums)
  const x = (i) => pad + (i / Math.max(1, equity.length - 1)) * (W - 2 * pad)
  const y = (v) => pad + (1 - (v - lo) / (hi - lo || 1)) * (H - 2 * pad)
  const pts = equity.map((e, i) => `${x(i).toFixed(1)},${y(e.cum).toFixed(1)}`).join(' ')
  const last = cums[cums.length - 1]
  return (
    <svg className="sl-eq" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="cumulative net R equity curve">
      <line x1={pad} x2={W - pad} y1={y(0)} y2={y(0)} className="sl-eq__zero" />
      {lo <= KILL_R ? <line x1={pad} x2={W - pad} y1={y(KILL_R)} y2={y(KILL_R)} className="sl-eq__kill" /> : null}
      <polyline points={pts} className={`sl-eq__line ${last >= 0 ? 'sl-eq__line--pos' : 'sl-eq__line--neg'}`} />
    </svg>
  )
}

function NewCallForm({ onSubmit, tagSuggestions }) {
  const [form, setForm] = useState(EMPTY)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const upd = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const submit = async () => {
    const v = validateCallForm(form)
    setErrors(v.errors)
    if (!v.ok) return
    setBusy(true); setErr('')
    try {
      await onSubmit(form)
      setForm(EMPTY); setErrors({})
    } catch { setErr('Could not submit the call — check Firestore + rules.') } finally { setBusy(false) }
  }

  return (
    <div className="sl-form">
      <div className="sl-form__row">
        <label className="sl-f">
          <span>Instrument</span>
          <select value={form.instrument} onChange={(e) => upd('instrument', e.target.value)}>
            {INSTRUMENTS.map((i) => <option key={i} value={i}>{i}</option>)}
          </select>
        </label>
        <label className="sl-f">
          <span>Direction</span>
          <select value={form.direction} onChange={(e) => upd('direction', e.target.value)}>
            <option value="long">Long</option>
            <option value="short">Short</option>
          </select>
        </label>
        <label className="sl-f">
          <span>Entry</span>
          <input type="number" step="0.25" value={form.entry} onChange={(e) => upd('entry', e.target.value)} />
          {errors.entry ? <em className="sl-err">{errors.entry}</em> : null}
        </label>
        <label className="sl-f">
          <span>Stop (=1R)</span>
          <input type="number" step="0.25" value={form.stop} onChange={(e) => upd('stop', e.target.value)} />
          {errors.stop ? <em className="sl-err">{errors.stop}</em> : null}
        </label>
        <label className="sl-f">
          <span>Target (opt)</span>
          <input type="number" step="0.25" value={form.target} onChange={(e) => upd('target', e.target.value)} />
          {errors.target ? <em className="sl-err">{errors.target}</em> : null}
        </label>
      </div>
      <div className="sl-form__row">
        <label className="sl-f sl-f--wide">
          <span>Setup tag (free text)</span>
          <TagInput
            value={form.setupTag}
            onChange={(v) => upd('setupTag', v)}
            suggestions={tagSuggestions || []}
            placeholder="your setup name — reuse a suggestion or type a new one"
          />
        </label>
        <label className="sl-f sl-f--wide">
          <span>Time-based exit plan (opt)</span>
          <input type="text" placeholder="e.g. close of +5th session" value={form.timeExit} onChange={(e) => upd('timeExit', e.target.value)} />
        </label>
      </div>
      <label className="sl-f sl-f--full">
        <span>One-line reason (required)</span>
        <input type="text" value={form.reason} onChange={(e) => upd('reason', e.target.value)} placeholder="why this call, in one line" />
        {errors.reason ? <em className="sl-err">{errors.reason}</em> : null}
      </label>
      {err ? <div className="auth-error">{err}</div> : null}
      <button className="primary" onClick={submit} disabled={busy}>{busy ? '…' : 'Submit call (immutable)'}</button>
    </div>
  )
}

function ExitForm({ call, onLogExit }) {
  const [exitPrice, setExitPrice] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async () => {
    if (exitPrice === '' || !isFinite(Number(exitPrice))) { setErr('Exit price required'); return }
    setBusy(true); setErr('')
    try { await onLogExit(call.id, { exitPrice, note }); setExitPrice(''); setNote('') }
    catch { setErr('Could not log exit.') } finally { setBusy(false) }
  }
  return (
    <div className="sl-exit">
      <input type="number" step="0.25" placeholder="exit price" value={exitPrice} onChange={(e) => setExitPrice(e.target.value)} />
      <input type="text" placeholder="note (opt)" value={note} onChange={(e) => setNote(e.target.value)} />
      <button className="primary" onClick={save} disabled={busy}>{busy ? '…' : 'Log exit'}</button>
      {err ? <em className="sl-err">{err}</em> : null}
    </div>
  )
}

export default function ShadowLedger({ events, error, onSubmitCall, onLogExit, tagSuggestions }) {
  const calls = useMemo(() => assembleCalls(events || []), [events])
  const stats = useMemo(() => ledgerStats(calls, { now: Date.now() }), [calls])
  const open = calls.filter((c) => c.open && c.grade.valid)
  const graded = calls.filter((c) => !c.open && c.grade.valid)

  const verdictTone = stats.killed || stats.verdict === 'FAIL' || stats.verdict === 'below bar (interim)' ? 'bad'
    : stats.verdict === 'PASS' || stats.verdict === 'on track (interim)' ? 'good' : 'neutral'

  return (
    <div className="panel sl-panel">
      <h2>Shadow Ledger — the discretionary final exam <span className="sl-paper">paper only · no trading connectivity</span></h2>
      <LawStrip />
      {error ? <div className="auth-error">{error}</div> : null}

      <div className="sl-dash">
        <Tile label={`graded (→ ${N_INTERIM}/${N_FINAL})`} value={stats.n} sub={`${stats.toInterim} to interim · ${stats.toFinal} to final`} />
        <Tile label="net expR (after MES cost)" value={r2(stats.expR) + 'R'} tone={stats.expR > 0 ? 'good' : stats.n ? 'bad' : ''} />
        <Tile label="total net R" value={r2(stats.totalNet) + 'R'} sub={`net-of-top3 ${r2(stats.netMinusTop3)}R`} tone={stats.netMinusTop3 > 0 ? 'good' : stats.n ? 'bad' : ''} />
        <Tile label={`kill-switch (${KILL_R}R)`} value={r2(stats.distToKill) + 'R'} sub={`worst-case ${r2(stats.worstCaseDistToKill)}R (incl. ${stats.nOpen} open)`} tone={stats.killed ? 'bad' : stats.worstCaseDistToKill < 5 ? 'warn' : 'good'} />
        <Tile label="deadline" value={stats.daysToDeadline + 'd'} sub={DEADLINE_ISO} />
        <Tile label="verdict" value={stats.verdict} tone={verdictTone} />
      </div>

      <div className="sl-eq-wrap">
        <div className="sl-eq-title">cumulative net R{stats.killed ? ' · KILLED' : ''}</div>
        <Equity equity={stats.equity} />
      </div>

      {Object.keys(stats.perTag).length ? (
        <div className="sl-tags">
          {Object.entries(stats.perTag).sort((a, b) => b[1].n - a[1].n).map(([t, v]) => (
            <span key={t} className="sl-tagchip"><b>{setupTagLabel(t)}</b> · n{v.n} · {r2(v.netR)}R</span>
          ))}
        </div>
      ) : null}

      <h3 className="sl-h3">New call</h3>
      <NewCallForm onSubmit={onSubmitCall} tagSuggestions={tagSuggestions} />

      <h3 className="sl-h3">Open calls · {open.length}</h3>
      {open.length === 0 ? <div className="reads-hint">No open calls. Submit one above when a playbook setup appears.</div> : (
        <div className="sl-list">
          {open.map((c) => (
            <div key={c.id} className="sl-call sl-call--open">
              <div className="sl-call__head">
                <span className={`sl-dir sl-dir--${c.direction}`}>{c.direction}</span>
                <span className="sl-call__px">{c.instrument} {c.entry} / stop {c.stop}{c.target != null ? ` / tgt ${c.target}` : ''}</span>
                <span className="sl-call__tag">{setupTagLabel(c.setupTag)}</span>
                <span className="sl-call__ts">{fmtTs(c.createdAt)}</span>
                <span className="sl-call__wc" title="worst-case R if abandoned (grades at stop)">wc {r2(c.grade.netR)}R</span>
              </div>
              {c.reason ? <div className="sl-call__reason">{c.reason}{c.timeExit ? ` · plan: ${c.timeExit}` : ''}</div> : null}
              <ExitForm call={c} onLogExit={onLogExit} />
            </div>
          ))}
        </div>
      )}

      <h3 className="sl-h3">Graded calls · {graded.length}</h3>
      {graded.length === 0 ? <div className="reads-hint">No graded calls yet.</div> : (
        <div className="sl-list">
          {graded.map((c) => (
            <div key={c.id} className="sl-call">
              <div className="sl-call__head">
                <span className={`sl-r ${c.grade.netR >= 0 ? 'sl-r--pos' : 'sl-r--neg'}`}>{r2(c.grade.netR)}R</span>
                <span className={`sl-dir sl-dir--${c.direction}`}>{c.direction}</span>
                <span className="sl-call__px">{c.instrument} {c.entry}→{c.exit} (stop {c.stop})</span>
                <span className="sl-call__tag">{setupTagLabel(c.setupTag)}</span>
                <span className="sl-call__ts">{fmtTs(c.createdAt)}</span>
                {c.corrected ? <span className="sl-corrected" title="a later exit was logged; the FIRST exit grades (LAW rule 2)">corrected·first-grades</span> : null}
              </div>
              {c.reason ? <div className="sl-call__reason">{c.reason}</div> : null}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
