// Trade Review Lab — whole-history report figures, NON-BLOCKING (V1.3, owner decision D5, 2026-10-31). PURE.
//
// V1.0–V1.2 let the owner type Tradovate's summary figures (rows, gross, fees) "for the whole saved history". They were
// checked against EVERYTHING saved, so the next ordinary import made the check fail and withheld every total — and the
// Journal sync — until the figures were retyped. D5 replaces that with the V1.2 broker-summary reconciliation, which is
// scoped to an account and dates and never blocks.
//
// Migration is NOT automatic and NOT destructive: figures already typed stay exactly as they are in the history (and in
// every backup / saved review — the stored state is never rewritten here). The Lab simply computes without them
// (withoutWholeHistoryFigures), and shows them beside the history as it is now, non-blocking, with two explicit owner
// actions: re-enter them as a broker summary over the dates they were typed for (the owner chooses the range — it was
// never recorded), or remove them. A report fee typed there therefore no longer feeds net; day fees and broker summaries do.

export const hasWholeHistoryFigures = (state) => {
  const e = (state && state.external) || {}
  return e.reportRows != null || e.reportGrossCents != null || e.reportFeesCents != null
}

// The state every Lab computation uses: the same state with the whole-history figures left out (never stored this way).
export function withoutWholeHistoryFigures(state) {
  if (!hasWholeHistoryFigures(state)) return state
  return { ...state, reportFeesSaved: state.external.reportFeesCents != null, external: { ...state.external, reportRows: null, reportGrossCents: null, reportFeesCents: null } }
}

// The typed figures beside the history as it is now. lab: deriveLab(...) of the same history (any state view).
// -> null when none are typed, else { rows, gross, fees, firstDay, lastDay, accounts } — each { typed, now, match }
export function wholeHistoryComparison(state, lab) {
  if (!hasWholeHistoryFigures(state)) return null
  const e = state.external
  const lots = (lab && lab.lots) || []
  const nowRows = lots.length + ((state.duplicates && state.duplicates.length) || 0)
  const nowGross = lots.reduce((a, l) => a + l.grossCents, 0)
  const days = [...new Set(((lab && lab.trips) || []).map((t) => t.tradingDay))].sort()
  const typedFees = Object.values(e.dayFeesCents || {}).filter((v) => Number.isSafeInteger(v))
  const cmp = (typed, now) => (typed == null ? null : { typed, now, match: now == null ? null : typed === now })
  return {
    rows: cmp(e.reportRows, nowRows),
    gross: cmp(e.reportGrossCents, nowGross),
    fees: e.reportFeesCents == null ? null : { typed: e.reportFeesCents, now: typedFees.length ? typedFees.reduce((a, b) => a + b, 0) : null, match: null, daysWithFees: typedFees.length },
    note: e.reportNote || '',
    firstDay: days[0] || null,
    lastDay: days[days.length - 1] || null,
    accounts: [...new Set(((lab && lab.trips) || []).map((t) => t.accountLabel))].sort(),
  }
}

// The external patch that removes them (an explicit owner action; the note goes too).
export const REMOVE_WHOLE_HISTORY_FIGURES = Object.freeze({ reportRows: null, reportGrossCents: null, reportFeesCents: null, reportNote: '' })
