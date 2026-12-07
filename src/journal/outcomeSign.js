// SC-014 (SC-R3, owner ruling D1 = A, 2026-12-03): whether a recorded trade won or lost — ONE rule for every module.
// The recorded P&L decides when the trade has one (fees can turn a +0.06R gross trade into a loss: it lost money);
// only a trade with no recorded P&L takes its sign from R, and `from: 'r'` lets the caller say so. Exactly 0 is neither
// a win nor a loss (a scratch). PURE. pnl, r: numbers or null (already strict-parsed by the caller).
export function outcomeSign({ pnl = null, r = null } = {}) {
  const fin = (v) => typeof v === 'number' && Number.isFinite(v)
  if (fin(pnl)) return { sign: Math.sign(pnl) || 0, from: 'pnl' }
  if (fin(r)) return { sign: Math.sign(r) || 0, from: 'r' }
  return { sign: null, from: null }
}
