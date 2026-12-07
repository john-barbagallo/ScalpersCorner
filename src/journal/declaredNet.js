// NET BY TRADE DATE, FROM THE OWNER'S SESSION DECLARATIONS (V1.3). PURE.
//
// A CSV round trip's P&L is gross until its own fee is typed; fees are a per-trade-date figure, never split across
// trades. The confirmed session declaration (session/declaration.js) is where the owner states a trade date's gross,
// fees and net — so Insights shows the net per trade date from there, beside the per-trade figures, never mixed into
// them. Only COMPLETE declarations count; a reopened one is left out (and counted as such).

// sessions: { [tradeDate]: sessionDoc } · bounds: { from, to } (inclusive 'YYYY-MM-DD', either may be null)
export function declaredNetByDate(sessions, bounds = {}) {
  const rows = []
  let reopened = 0
  for (const [date, doc] of Object.entries(sessions || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    if ((bounds.from && date < bounds.from) || (bounds.to && date > bounds.to)) continue
    const d = doc && doc.declaration
    if (!d) continue
    if (d.status !== 'complete') { reopened++; continue }
    rows.push({ date, trades: d.trades, grossCents: d.grossCents ?? null, feesCents: d.feesCents ?? null, netCents: d.netCents ?? null })
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : 1))
  const withNet = rows.filter((r) => Number.isSafeInteger(r.netCents))
  const sum = (xs, k) => xs.reduce((a, r) => a + r[k], 0)
  return {
    rows,
    reopened,
    days: rows.length,
    netDays: withNet.length,
    netCents: withNet.length ? sum(withNet, 'netCents') : null,
    feesCents: withNet.length && withNet.every((r) => Number.isSafeInteger(r.feesCents)) ? sum(withNet, 'feesCents') : null,
    grossCents: withNet.every((r) => Number.isSafeInteger(r.grossCents)) && withNet.length ? sum(withNet, 'grossCents') : null,
  }
}
