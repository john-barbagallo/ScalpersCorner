// WORKFLOW POLISH V1.1 — Step 3 (Risk & size) status words. PURE, display only.
//
// Step 3 holds TWO different things, said apart (production walkthrough 2026-11-19: "sizing unavailable" was shown next to
// a working $30.00 planned-risk figure):
//   * the MANUAL planned-stop calculator — your stop × contracts × tick value, for every supported contract; it needs only
//     your own inputs (session/contractRisk.js riskForStop, unchanged);
//   * the OPTIONAL ATR-based size suggestion — ES / MES only, from a volatility reference and a balance
//     (session/sizeAvailability.js, unchanged). Its unavailability never describes the calculator.
// Nothing here computes money: the planned-risk figure is riskForStop's own total, formatted.

import { riskForStop, fmtUsdCents } from './contractRisk.js'
import { sizingSupported } from '../instruments/registry.js'

// -> 'planned risk $30.00' | 'planned risk: enter the number of contracts' | 'enter your planned stop and contracts'
export function manualRiskWord(root, stop, qty, unit) {
  const r = riskForStop(root, stop, qty, unit)
  if (r.status === 'ok' && r.totalCents != null) return `planned risk ${fmtUsdCents(r.totalCents)}`
  if (r.status === 'ok') return 'planned risk: enter the number of contracts'
  if (r.status === 'invalid' && r.field !== 'root') return 'planned risk: check your stop and contracts'
  return 'enter your planned stop and contracts'
}

// the optional suggestion's own state: never "sizing unavailable" on its own (it reads as if the calculator were off)
export function suggestionWord(root, available) {
  if (!sizingSupported(root)) return `no ATR-based size suggestion for ${root} (ES / MES only)`
  return available ? 'optional ATR-based size suggestion shown' : 'optional ATR-based size suggestion unavailable'
}

// the whole Step 3 state: plans saved (Daily Trading Workflow V1) · manual risk · optional suggestion
export function sizeStepWord({ root, stop = null, qty = null, unit = 'points', available = false, nPlans = 0 }) {
  return [
    nPlans ? `${nPlans} trade plan${nPlans === 1 ? '' : 's'} saved` : null,
    manualRiskWord(root, stop, qty, unit),
    suggestionWord(root, available),
  ].filter(Boolean).join(' · ')
}
