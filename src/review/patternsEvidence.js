// Insights › Patterns — WHY a CSV round trip is or is not in the pattern figures, per account label (2026-11-12 owner
// acceptance: a 2-day export showed 27 round trips and nothing but zeros). PURE: no React, storage, network or clock.
//
// It reads the execution snapshot's account block only (review/executionSnapshot.js) and changes no rule: a round trip
// is COUNTED when its start and end are proven by the files ('proven') or by the owner's flat check ('owner'); every
// other status keeps its exact gross and stays out of every count, rate, group and order-based figure. This module
// only says how many are waiting, for which reason, and what (if anything) the trader can do about each reason:
//   check       — first / last trading day of an export: the owner's flat check can prove it;
//   edge        — the files show a position carried in / still open, or an export missing between its fills: a wider
//                 export can resolve it, a flat check cannot;
//   provisional — fills in the same second on opposite sides: the CSV cannot order them; nothing in the app resolves it;
//   ineligible  — unreadable or shared fill ids: nothing in the app resolves it.
// "After the flat check" figures are an upper bound computed from the same statuses — no trip is assumed flat.

const WAITING = Object.freeze(['check', 'edge', 'provisional', 'ineligible'])
const COUNTED = new Set(['proven', 'owner'])

// a: one account block of an execution snapshot (status 'ready'); liveCheckKeys: the flat-check groups Journal sync can
// actually ask right now (signed in, sync on, Journal read, a trade of the group still new) — null = not known.
// -> evidence summary
export function patternsEvidence(a, { liveCheckKeys = null } = {}) {
  const b = (a && a.coverage && a.coverage.boundary) || {}
  const list = (a && a.list) || []
  const imported = list.length
  const counted = list.filter((t) => COUNTED.has(t.status)).length
  const waiting = Object.fromEntries(WAITING.map((k) => [k, list.filter((t) => t.status === k).length]))
  // sessions (exit trading day of this account) in which every round trip is counted now / would be after the flat check
  const byDay = new Map()
  for (const t of list) { if (!byDay.has(t.day)) byDay.set(t.day, []); byDay.get(t.day).push(t.status) }
  const days = [...byDay.keys()].sort()
  const sessionsProven = days.filter((d) => byDay.get(d).every((s) => COUNTED.has(s))).length
  const sessionsAfterCheck = days.filter((d) => byDay.get(d).every((s) => COUNTED.has(s) || s === 'check')).length
  const notCounted = list.filter((t) => !COUNTED.has(t.status))
  const checkTrips = list.filter((t) => t.status === 'check')
  // one flat check per account label + contract + covered period (journalCandidates): how many this label needs
  const checkGroups = new Set(checkTrips.map((t) => t.checkKey || `?${t.symbol}`)).size
  const answerable = liveCheckKeys ? checkTrips.filter((t) => t.checkKey && liveCheckKeys.has(t.checkKey)).length : checkTrips.length
  const waitDays = [...new Set(notCounted.map((t) => t.day))].sort()
  return {
    imported,
    counted,
    notCounted: imported - counted,
    provenByFiles: b.proven || 0,
    confirmedByOwner: b.owner || 0,
    waiting,
    // what the owner can still do: only the flat check, and only for 'check' trips
    resolvableByCheck: waiting.check,
    checkGroups,
    // of the 'check' trips, how many the flat check can be answered for on this device now
    answerableNow: answerable,
    // something the trader can still do: answer a flat check, or import a wider export (an edge)
    resolvable: waiting.check + waiting.edge > 0,
    countedAfterCheck: counted + waiting.check,
    sessions: days.length,
    sessionsProven,
    sessionsAfterCheck,
    // the trips not counted, described apart: their exact gross (from the rows, before fees) — never as complete trips
    waitingGrossCents: notCounted.reduce((x, t) => x + t.grossCents, 0),
    waitingFirstDay: waitDays[0] || null,
    waitingLastDay: waitDays[waitDays.length - 1] || null,
    firstDay: days[0] || null,
    lastDay: days[days.length - 1] || null,
    state: imported === 0 ? 'empty' : counted === 0 ? 'awaiting' : counted < imported ? 'partial' : 'complete',
  }
}
