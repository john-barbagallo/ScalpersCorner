// Where each import format goes, and what kind of evidence it becomes — the plain-English lines the import UI shows
// BEFORE saving and AFTER saving (docs/cockpit2/IMPORT_DESTINATIONS.md). DATA + tiny formatters. PURE.
//
//   format                               record type                      evidence kind
//   Tradovate Performance                imports + lots (round trips)      reconstructed trades (flat-to-flat from fill pairs)
//   NinjaTrader Executions               imports + lots (round trips)      reconstructed trades (flat-to-flat from fills) with identity provenance
//   NinjaTrader Trades                   reportedTrades                    source-reported matched trades
//   NinjaTrader Performance Summary      platformSummaries                 aggregate account evidence (totals for a period)
//   TopstepX Trades                      — (preview only)                  —
//
// The three populations are never added together (importCoverage.js names overlaps; nothing combines them).

export const SUMMARY_FORMAT = 'ninjatrader-summary'

// before(account) -> what saving will do; after -> where to find it once saved (Review section names as the Lab shows them)
export const FORMAT_DESTINATION = Object.freeze({
  'tradovate-performance-v1': {
    kind: 'reconstructed',
    evidence: 'Reconstructed trades',
    before: (a) => `Saved as reconstructed trades (flat-to-flat round trips rebuilt from the file's fill pairs) in ${a}.`,
    after: 'Find them in Review: Overview, Performance and Daily review.',
  },
  'ninjatrader-executions-v1': {
    kind: 'reconstructed',
    evidence: 'Reconstructed trades with identity provenance',
    before: (a) => `Saved as reconstructed trades (flat-to-flat round trips rebuilt from the fills, each fill with its identity provenance) in ${a}. Not sent to the Journal.`,
    after: 'Find them in Review: Overview, Performance and Daily review; each fill\'s identity is under the last import.',
  },
  'ninjatrader-trades-v1': {
    kind: 'reported',
    evidence: 'Source-reported matched trades',
    before: (a) => `Saved as reported trades (NinjaTrader's own matched trades, a separate record) in ${a} — never added to your reconstructed trades.`,
    after: 'Find them in Review › Overview › Reported trades.',
  },
  [SUMMARY_FORMAT]: {
    kind: 'summary',
    evidence: 'Aggregate account evidence',
    before: (a) => `Saved as an account performance summary (totals for a period, a separate record) in ${a} — never counted as trades.`,
    after: 'Find it in Review › Overview › Account performance.',
  },
  'topstepx-trades-v1': {
    kind: 'preview',
    evidence: 'Preview only',
    before: () => 'Preview only — nothing is saved: whether TopstepX keeps a trade\'s Id in a later export, and what its Fees column includes, are not confirmed by a real export yet.',
    after: null,
  },
})

export const destinationOf = (formatId) => FORMAT_DESTINATION[formatId] || null
// the destination line for a format and an account (blank account -> "this account")
export const destinationLine = (formatId, account) => {
  const d = destinationOf(formatId)
  return d ? d.before(account && String(account).trim() ? String(account).trim() : 'this account') : ''
}
export const findItLine = (formatId) => (destinationOf(formatId) && destinationOf(formatId).after) || ''
