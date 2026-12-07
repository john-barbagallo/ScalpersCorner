// Per-check pass / fail / incomplete + reason. These are the four session checks (the §6 gates).

import { InfoTip } from './InfoTip.jsx'
import { CHECK_LABELS } from '../session/checkSummary.js'
import { StateIcon } from './Icon.jsx'

// the same names the summary and Today use (one label per check, everywhere)
const GATE_LABEL = CHECK_LABELS

// §6 rules, plain-English.
const GATE_HINT = {
  window:
    'Passes only from 10:00 AM to 3:00 PM ET (in at 10:00:00, out at 3:00:00) on regular U.S. trading days — never on weekends, market holidays or early-close days, or when the market calendar cannot confirm the day. One window, chosen by you on Oct 21, 2026 — not a tested edge.',
  lossLimit: 'Stops the day after 2 losses OR the hard 3-trade cap.',
  readiness:
    'WORST-OF: Focus ≤ 4, or Sleep ≤ 4, or Stress ≥ 7 → FAIL. One bad factor fails it — never averaged.',
  volatility: 'Fails if ATR is EXTREME (>2× baseline) or VIX is HIGH (the extreme bucket).',
}

const WORD = { pass: 'passed', fail: 'failed', incomplete: 'not complete' }

// states (optional): { [gate]: { state: 'pass'|'fail'|'incomplete', text } } from the session-check layer. An
// INCOMPLETE check (inputs missing for this session) is shown as incomplete — never as a pass, and never as a
// failure the trader caused. Without `states`, the engine's own pass/fail is shown unchanged.
export default function GateChecklist({ gates, states }) {
  return (
    <div className="gate-list">
      {Object.entries(gates).map(([key, g]) => {
        const st = states?.[key]?.state || (g.pass ? 'pass' : 'fail')
        const text = states?.[key]?.text || g.detail || (g.pass ? 'pass' : g.reason)
        return (
          <div key={key} className={`gate gate--${st}`}>
            <span className="gate__icon" aria-hidden="true"><StateIcon state={st} /></span>
            <span className="gate__name">
              {GATE_LABEL[key] || key}<span className="lab-vh"> {WORD[st]}</span>
              {GATE_HINT[key] ? <InfoTip text={GATE_HINT[key]} label={GATE_LABEL[key]} /> : null}
            </span>
            <span className="gate__reason">{text}</span>
          </div>
        )
      })}
    </div>
  )
}
