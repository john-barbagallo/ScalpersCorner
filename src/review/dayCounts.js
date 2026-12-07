// Trade Review Lab — the per-trade-date COUNTS the Session Check / Session declaration read (labBridge day counts).
// PURE. Moved out of TradeReviewLab.jsx unchanged (V1.8, so the CSV -> declaration path is testable end to end), plus
// V1.8 rows / byAccount.
//
// Keyed by the trade date a round trip EXITED in. A provisional round trip is counted separately, never as a settled
// trade; a loser is gross < 0 (before commission — fees are typed per day, never per trade). breakEvenGross: settled
// trips at exactly 0 before fees; unproven: settled trips the imported files alone do not prove complete (journal
// candidates' completeness); feesEntered / feesCents: the day's fee the owner typed in the Lab.
// V1.8 (CSV-first): rows — the export rows (matched lots) behind the day's settled round trips; byAccount — each account
// label's own settled round trips (the sum is `trades`: labels are rebuilt separately and never merged).
//
// lab: deriveLab(state) · jcand: journalCandidates(...) or null · dayFeesCents: state.external.dayFeesCents
// -> { 'YYYY-MM-DD': row } | null (no reconciled history)
// ownerFlat (2026-11-13 acceptance): the trips the owner confirmed at the export boundaries (Yes answers) — counted
// separately as ownerConfirmed (of the unproven ones): the owner's confirmation, never file proof
import { ownerFlatId } from './ownerFlat.js'
import { rootOfContract } from '../instruments/registry.js'
// V3.2 (evidence-assisted declaration): byRoot — each contract root's settled round trips that date (the sum is `trades`;
// a symbol whose root is not read is counted under '?', never guessed). Display / coverage only.
export function labDayCounts(lab, jcand, dayFeesCents = {}, ownerFlat = null) {
  if (!lab || !lab.analytics) return null
  const proven = new Set(jcand ? jcand.candidates.map((c) => c.tripKey) : [])
  // the owner's answers are keyed by ownerFlatId(tripKey, checkKey) (review/ownerFlat.js) — the trip's CURRENT check key
  const answerId = new Map(jcand && ownerFlat ? (jcand.pending || []).map((c) => [c.tripKey, ownerFlatId(c.tripKey, c.check && c.check.key)]) : [])
  const fees = dayFeesCents || {}
  const days = {}
  for (const t of lab.trips) {
    const d = days[t.tradingDay] || (days[t.tradingDay] = { trades: 0, losersGross: 0, provisional: 0, accounts: new Set(), breakEvenGross: 0, unproven: 0, winnersGross: 0, grossCents: 0, rows: 0, byAccount: {}, byRoot: {}, ownerConfirmed: 0 })
    if (t.provisional) { d.provisional++; continue }
    d.trades++
    if (t.grossCents < 0) d.losersGross++
    if (t.grossCents === 0) d.breakEvenGross++
    if (t.grossCents > 0) d.winnersGross++
    d.grossCents += t.grossCents
    if (!proven.has(t.tripKey)) { d.unproven++; if (ownerFlat && answerId.get(t.tripKey) && ownerFlat.has(answerId.get(t.tripKey))) d.ownerConfirmed++ }
    d.accounts.add(t.accountLabel)
    d.rows += t.lotUids.length
    d.byAccount[t.accountLabel] = (d.byAccount[t.accountLabel] || 0) + 1
    const root = rootOfContract(t.symbol) || '?'
    d.byRoot[root] = (d.byRoot[root] || 0) + 1
  }
  return Object.fromEntries(Object.entries(days).map(([k, d]) => [k, {
    trades: d.trades, losersGross: d.losersGross, provisional: d.provisional, accounts: d.accounts.size, breakEvenGross: d.breakEvenGross,
    unproven: d.unproven, feesEntered: fees[k] != null ? 1 : 0, feesCents: fees[k] != null ? fees[k] : null, winnersGross: d.winnersGross,
    grossCents: d.grossCents, rows: d.rows, byAccount: d.byAccount, byRoot: d.byRoot, ...(ownerFlat ? { ownerConfirmed: d.ownerConfirmed } : {}),
  }]))
}
