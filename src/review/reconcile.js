// Trade Review Lab — reconciliation gate. PURE.
//
// Analytics are only trustworthy once the imported report reconciles to itself (and to any figures the owner typed
// from Tradovate's own summary). A FAILED check blocks every aggregate figure in the UI — the round trips stay
// visible with their flags, but no totals, rates or conclusions are drawn from data that does not add up.
// Fees are never derived: the Performance report has none, so fee figures exist only when the owner supplies them.

const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const usd = (c) => (c < 0 ? '-$' : '$') + (Math.abs(c) / 100).toFixed(2)

// -> { ok, checks: [{ id, label, status: 'pass'|'fail'|'warn'|'info', detail }] }
export function reconcileState(state, built) {
  const lots = Object.values(state.lots)
  const checks = []
  const add = (id, label, status, detail) => checks.push({ id, label, status, detail })

  if (!lots.length) {
    add('data', 'Imported data', 'info', 'Nothing imported yet.')
    return { ok: false, checks }
  }
  const rows = sum(state.imports.map((i) => i.rowCount))
  add('data', 'Imported data', 'pass',
    `${state.imports.length} file${state.imports.length === 1 ? '' : 's'}, ${rows} source rows, ${lots.length} unique matched lots.`)

  add('conflicts', 'No conflicting duplicates', state.conflicts.length ? 'fail' : 'pass',
    state.conflicts.length
      ? state.conflicts.map((c) => `${c.reason}: ${c.kept.fileName} line ${c.kept.line} vs ${c.other.fileName} line ${c.other.line}`).join(' · ')
      : 'Every fill pair has one consistent record.')

  if (state.duplicates.length) {
    add('duplicates', 'Repeated rows inside a file', 'warn',
      state.duplicates.map((d) => `${d.fileName} line ${d.line} repeats line ${d.firstLine} exactly — counted once`).join(' · '))
  }

  const bad = lots.filter((l) => l.reportedPnlCents !== l.grossCents)
  add('row-pnl', 'Row P&L matches prices', bad.length ? 'fail' : 'pass',
    bad.length
      ? bad.map((l) => `line ${l.source.line}: file says ${usd(l.reportedPnlCents)}, prices give ${usd(l.grossCents)}`).join(' · ')
      : 'Every row\'s pnl equals (sell − buy) × qty × point value.')

  const recErrors = built.issues.filter((i) => i.severity === 'error')
  add('reconstruction', 'Round trips reconstruct cleanly', recErrors.length ? 'fail' : 'pass',
    recErrors.length ? recErrors.map((i) => i.message).join(' · ')
      : `${built.trips.length} round trips; every row belongs to exactly one; every contract nets flat within the data.`)
  add('edges', 'Export edges', 'info',
    'The report lists closed contracts only: a position already open when the export starts, or still open when it ends, cannot be seen. The first and last trade of each contract are marked.')

  const lotGross = sum(lots.map((l) => l.grossCents))
  const tripGross = sum(built.trips.map((t) => t.grossCents))
  add('gross-total', 'Round-trip gross equals row gross', lotGross === tripGross ? 'pass' : 'fail',
    `rows ${usd(lotGross)} · round trips ${usd(tripGross)}`)

  const ext = state.external
  if (ext.reportRows != null) {
    const n = lots.length + state.duplicates.length
    add('ref-rows', 'Matches report row count', n === ext.reportRows ? 'pass' : 'fail',
      `report says ${ext.reportRows} rows · imported ${n}`)
  }
  if (ext.reportGrossCents != null) {
    add('ref-gross', 'Matches report gross P&L', lotGross === ext.reportGrossCents ? 'pass' : 'fail',
      `report says ${usd(ext.reportGrossCents)} · imported ${usd(lotGross)}`)
  }

  const days = [...new Set(built.trips.map((t) => t.tradingDay))]
  const dayFees = days.filter((d) => ext.dayFeesCents[d] != null)
  // a fee typed for a day that shows no round trip (e.g. a later import moved that trade's exit to another
  // day) would silently drop out of net — fail instead, naming the day.
  const strayFees = Object.keys(ext.dayFeesCents).filter((d) => !days.includes(d)).sort()
  if (strayFees.length) {
    add('fees-stray', 'Every fee you entered belongs to a shown trading day', 'fail',
      `fees entered for ${strayFees.map((d) => `${d} (${usd(ext.dayFeesCents[d])})`).join(', ')} but no round trip exits on that day — move or clear them`)
  }
  if (ext.reportFeesCents != null && dayFees.length === days.length && days.length) {
    const s = sum(dayFees.map((d) => ext.dayFeesCents[d]))
    add('fees-agree', 'Daily fees add up to the report fees', s === ext.reportFeesCents ? 'pass' : 'fail',
      `daily ${usd(s)} · report ${usd(ext.reportFeesCents)}`)
  }
  const feeDetail = ext.reportFeesCents != null
    ? `Report total fees ${usd(ext.reportFeesCents)} supplied by you (not in the CSV); never allocated to trades.`
    : dayFees.length ? `Fees entered for ${dayFees.length} of ${days.length} trading days (not in the CSV).`
      : 'The Performance CSV has no fee column — net P&L unavailable until fees are supplied.'
  add('fees', 'Fee coverage', 'info', feeDetail)

  const zones = [...new Set(state.imports.map((i) => i.timeZone))]
  add('timezone', 'Timestamp interpretation', zones.length > 1 ? 'warn' : 'info',
    `Report times read as ${zones.join(' and ')} (the CSV states no zone). Trading day rolls at 18:00 America/New_York.`)

  const ok = !checks.some((c) => c.status === 'fail')
  return { ok, checks }
}
