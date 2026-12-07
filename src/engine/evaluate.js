// Orchestrator — the pure decision pipeline. POST-TEARDOWN (Batch 1): the systematic strategy layer
// (regime → bias → detectors → score → grade) is retired. `evaluate()` now computes ONLY the two things the
// cockpit uses:
//
//   1) the HARD session-discipline gates → GO/NO-GO  (goNoGo = AND of gates ALONE — the §0 safety law),
//   2) the advisory position-size SUGGESTION.
//
// Both are computed UNCONDITIONALLY. (Historic bug this fixes: sizing used to live inside a "a setup fired"
// branch that could no longer fire once the strategy inputs were removed, so the size card silently returned
// 0/0/0. See docs/BATCH1_COMMIT0_FINDINGS.md.) The strategy fields on the output contract stay at their inert
// makeContract() defaults — nothing renders them.
//
// PURE. No React. This is the single entry point the UI calls on every change.

import { makeContract } from './contract.js'
import { evaluateGates } from './gates.js'
import { suggestSize } from './sizing.js'

export function evaluate(rawCtx = {}) {
  const out = makeContract()

  // Gates → GO/NO-GO, from gates ALONE. Always computed; no branch can bypass this.
  const gateResult = evaluateGates(rawCtx)
  out.gates = gateResult.gates
  out.goNoGo = gateResult.goNoGo
  out.reasons = gateResult.reasons // gate reasons only

  // Position-size suggestion — always computed (advisory; never auto-applied).
  out.sizeSuggestion = suggestSize({
    atrPoints: rawCtx.atrPoints,
    balance: rawCtx.balance,
    instrument: rawCtx.instrument,
  })

  return out
}

export default evaluate
