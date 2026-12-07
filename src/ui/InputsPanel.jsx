// InputsPanel — the SESSION-DISCIPLINE inputs the trader still sets manually. After the fill-wiring commits
// the only hand-typed inputs left are readiness (genuinely subjective) and the ATR/instrument sizing inputs;
// balance, trade count, and day losses are all read LIVE in the Dashboard read-out. The VIX context input
// also lives in the Dashboard beside the volatility gate. The engine recomputes gates + size on every change.

import { Select, NumberField } from './controls.jsx'

const ONE_TO_TEN = Array.from({ length: 10 }, (_, i) => String(i + 1))

const HINTS = {
  focus: 'Self-rating 1–10 (higher is better). Readiness gate FAILS if Focus ≤ 4 (worst-of).',
  stress: 'Self-rating 1–10 (lower is better). Readiness gate FAILS if Stress ≥ 7 (worst-of ceiling).',
  sleep: 'Self-rating 1–10 (higher is better). Readiness gate FAILS if Sleep ≤ 4 (worst-of).',
  atrPoints:
    'Current ATR in points. Drives the stop (1.25 × ATR, snapped to a tick) and the size suggestion.',
  instrument: 'MES ($5/pt) or ES ($50/pt). Sets the per-point dollar value used for sizing.',
}

export default function InputsPanel({ ctx, set, setSection }) {
  return (
    <div className="panel">
      <h2>Inputs — session discipline</h2>
      <div className="reads-hint">
        VWAP zone, profile location, CVD, and ATR state are <b>computed</b> from the Layer-1 reads panel above —
        live context for a discretionary read against the playbook (<span className="sl-mono">PLAYBOOK.md</span>).
      </div>

      <h3>Readiness (1–10)</h3>
      <div className="field-row-3">
        <Select label="Focus" hint={HINTS.focus} value={String(ctx.readiness.focus)} onChange={(v) => setSection('readiness', 'focus', Number(v))} options={ONE_TO_TEN} />
        <Select label="Stress" hint={HINTS.stress} value={String(ctx.readiness.stress)} onChange={(v) => setSection('readiness', 'stress', Number(v))} options={ONE_TO_TEN} />
        <Select label="Sleep" hint={HINTS.sleep} value={String(ctx.readiness.sleep)} onChange={(v) => setSection('readiness', 'sleep', Number(v))} options={ONE_TO_TEN} />
      </div>

      <h3>Sizing</h3>
      <div className="field-row-3">
        <NumberField label="ATR (points)" hint={HINTS.atrPoints} value={ctx.atrPoints} min={0} step={0.25} onChange={(v) => set('atrPoints', v)} />
        <Select label="Instrument" hint={HINTS.instrument} value={ctx.instrument} onChange={(v) => set('instrument', v)} options={['MES', 'ES']} />
        <div />
      </div>
      <div className="reads-hint">
        Account balance, trades taken and day losses come from the broker when it is connected; otherwise you
        enter them yourself beside the checks, and they are labelled as entered by you — never as broker values.
      </div>

      {/* No session-window control: the window is policy SW-3 (10:00–15:00 ET, regular trading days), not a setting. */}
    </div>
  )
}
