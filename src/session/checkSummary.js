// A precise, DISPLAY-ONLY summary of a sessionCheck() result. PURE (no React/network).
//
// The overall state (failed / incomplete / complete) is decided by session/check.js and is not changed here. This
// only says how many checks are in each state and which ones, so "Check failed" is never a vague red banner when
// most inputs are simply not entered yet: "1 failed · 2 incomplete · 1 passed — Failed: Session window".

export const CHECK_LABELS = { readiness: 'Readiness', volatility: 'Conditions', lossLimit: 'Loss limit', window: 'Session window' }
const ORDER = ['readiness', 'volatility', 'lossLimit', 'window']

// check: sessionCheck() output ({ state, gates: { key: { state, text, missing } } })
export function checkSummary(check) {
  const gates = (check && check.gates) || {}
  const keys = ORDER.filter((k) => gates[k]).concat(Object.keys(gates).filter((k) => !ORDER.includes(k)))
  const by = (s) => keys.filter((k) => gates[k].state === s)
  const failed = by('fail'), incomplete = by('incomplete'), passed = by('pass')
  const parts = []
  if (failed.length) parts.push(`${failed.length} failed`)
  if (incomplete.length) parts.push(`${incomplete.length} incomplete`)
  if (passed.length) parts.push(`${passed.length} passed`)
  const label = (k) => CHECK_LABELS[k] || k
  return {
    counts: { failed: failed.length, incomplete: incomplete.length, passed: passed.length, total: keys.length },
    line: parts.join(' · '),
    failedNames: failed.map(label),
    incompleteNames: incomplete.map(label),
    // the first check still waiting for input, in step order — the obvious next thing to do
    next: incomplete.length ? { key: incomplete[0], label: label(incomplete[0]), text: gates[incomplete[0]].text || null } : null,
  }
}

export default checkSummary
