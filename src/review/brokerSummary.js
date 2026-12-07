// Trade Review Lab — V1.2 BROKER SUMMARY RECONCILIATION. PURE, deterministic.
//
// The trader may type what Tradovate's own summary says for one account and one date range (every figure optional:
// a figure not typed is "not supplied", never assumed). The Lab compares each supplied figure with ITS OWN rows for that
// account and those trading days — the comparison never changes, removes or hides a saved row, and a difference never
// blocks the Lab's analytics (it is shown, with what can explain it).
//
// Tradovate counts PLATFORM TRADE ROWS (one buy fill against one sell fill = one row of the Performance CSV); its
// winners / losers are rows with a positive / negative P&L. The Lab's round trips (flat -> flat) are a different count and
// are reported beside it, never compared with it.
//
// Fees and net exist ONLY as typed. Net is never derived for a figure the trader did not type unless both of its parts
// are known: the Lab's gross for the period and the typed fees.
//
// Stored in the history as the optional top-level list state.brokerSummaries (store.js), saved and restored with it:
//   { id, account, from, to, rows, grossCents, feesCents, netCents, winners, losers, note, enteredAt }
// from / to: ES trading days (YYYY-MM-DD, 18:00 ET roll — a row belongs to the trading day of its later timestamp).

import { tradingDayOf } from './time.js'

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const rowDay = (lot) => tradingDayOf(lot.exitMs) // as scope.js: a row's trading day is its later (closing) timestamp's

export const MAX_SUMMARIES = 200
export const SUMMARY_FIGURES = Object.freeze(['rows', 'grossCents', 'feesCents', 'netCents', 'winners', 'losers'])
const ID_RE = /^bs-[0-9a-f]{12}$/
const MAX_NOTE = 500
const MAX_LABEL = 80

const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const isCount = (v) => v === null || (Number.isSafeInteger(v) && v >= 0)
const isCents = (v) => v === null || Number.isSafeInteger(v)

// Validate one stored summary (archive / package / reducer). -> error string | null
export function summaryError(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return 'a broker summary is malformed'
  if (!ID_RE.test(String(s.id))) return 'a broker summary id is malformed'
  if (typeof s.account !== 'string' || !s.account.trim() || s.account.length > MAX_LABEL) return 'a broker summary account is malformed'
  if (!DAY_RE.test(String(s.from)) || !DAY_RE.test(String(s.to)) || s.from > s.to) return 'a broker summary date range is malformed'
  if (!isCount(s.rows) || !isCount(s.winners) || !isCount(s.losers)) return 'a broker summary count is malformed'
  if (!isCents(s.grossCents) || !isCents(s.netCents) || !isCents(s.feesCents) || (s.feesCents !== null && s.feesCents < 0)) return 'a broker summary amount is malformed'
  if (typeof s.note !== 'string' || s.note.length > MAX_NOTE) return 'a broker summary note is malformed'
  if (s.enteredAt !== null && (typeof s.enteredAt !== 'string' || Number.isNaN(Date.parse(s.enteredAt)))) return 'a broker summary time is malformed'
  return null
}
// Rebuild from the known fields only (unknown keys dropped, like the package validator).
export const cleanSummary = (s) => ({
  id: s.id, account: s.account, from: s.from, to: s.to,
  rows: s.rows, grossCents: s.grossCents, feesCents: s.feesCents, netCents: s.netCents, winners: s.winners, losers: s.losers,
  note: s.note, enteredAt: s.enteredAt,
})
export function summariesError(list) {
  if (list === undefined) return null
  if (!Array.isArray(list) || list.length > MAX_SUMMARIES) return 'broker summaries malformed'
  const ids = new Set()
  for (const s of list) { const e = summaryError(s); if (e) return e; if (ids.has(s.id)) return 'two broker summaries share an id'; ids.add(s.id) }
  return null
}

export function newSummaryId(rand) {
  const a = new Uint8Array(6)
  if (rand) rand(a)
  else if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') globalThis.crypto.getRandomValues(a)
  else for (let i = 0; i < 6; i++) a[i] = Math.floor(Math.random() * 256)
  return 'bs-' + [...a].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// The Lab's own figures for one account and trading-day range.
export function labFigures(lab, account, from, to) {
  const rows = lab.lots.filter((l) => l.accountLabel === account && rowDay(l) >= from && rowDay(l) <= to)
  const uids = new Set(rows.map((l) => `${l.accountLabel}::${l.lotKey}`))
  const trips = [], partial = []
  for (const t of lab.trips) {
    if (t.accountLabel !== account) continue
    const n = t.lotUids.filter((u) => uids.has(u)).length
    if (n && n === t.lotUids.length) trips.push(t)
    else if (n) partial.push(t)
  }
  const acctRows = lab.lots.filter((l) => l.accountLabel === account)
  const before = acctRows.filter((l) => rowDay(l) < from), after = acctRows.filter((l) => rowDay(l) > to)
  const days = [...new Set(rows.map(rowDay))].sort()
  // per trading day: rows and the file each row was first imported from (so a difference can be traced to a file)
  const byDay = (list) => [...new Set(list.map(rowDay))].sort().map((day) => {
    const own = list.filter((l) => rowDay(l) === day)
    return { day, rows: own.length, files: [...new Set(own.map((l) => l.source.fileName))].sort() }
  })
  return {
    rows: rows.length,
    grossCents: sum(rows.map((l) => l.grossCents)),
    winners: rows.filter((l) => l.grossCents > 0).length,
    losers: rows.filter((l) => l.grossCents < 0).length,
    flatRows: rows.filter((l) => l.grossCents === 0).length,
    contracts: sum(rows.map((l) => l.qty)),
    roundTrips: trips.length,
    tripWinners: trips.filter((t) => t.grossCents > 0).length,
    tripLosers: trips.filter((t) => t.grossCents < 0).length,
    provisionalTrips: trips.filter((t) => t.provisional).length,
    partialTrips: partial.map((t) => ({ tripKey: t.tripKey, tradingDay: t.tradingDay })),
    days,
    rowsBefore: before.length, rowsAfter: after.length,
    daysBefore: [...new Set(before.map(rowDay))].sort(), daysAfter: [...new Set(after.map(rowDay))].sort(),
    rowsByDay: byDay(rows), outsideByDay: byDay([...before, ...after]),
    rowUids: uids,
  }
}

// Weekdays (Mon–Fri) in from..to that hold no row: no trading, or an export not imported — the CSV cannot tell which.
export function emptyWeekdays(from, to, days) {
  const have = new Set(days)
  const out = []
  const d = new Date(Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10)))
  const end = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10))
  for (let n = 0; d.getTime() <= end && n < 400; n++, d.setUTCDate(d.getUTCDate() + 1)) {
    const wd = d.getUTCDay()
    const key = d.toISOString().slice(0, 10)
    if (wd >= 1 && wd <= 5 && !have.has(key)) out.push(key)
  }
  return out
}

const cmp = (supplied, lab) => (supplied == null ? { supplied: null, lab, status: 'not-supplied', diff: null }
  : lab == null ? { supplied, lab: null, status: 'not-comparable', diff: null }
    : { supplied, lab, status: supplied === lab ? 'match' : 'differs', diff: lab - supplied })

// -> { summary, lab, figures: { rows, grossCents, winners, losers, netCents, feesCents }, consistency, status, explain, coverage }
export function reconcileSummary(summary, lab) {
  const f = labFigures(lab, summary.account, summary.from, summary.to)
  const fees = summary.feesCents
  const labNet = fees != null ? f.grossCents - fees : null
  const figures = {
    rows: cmp(summary.rows, f.rows),
    grossCents: cmp(summary.grossCents, f.grossCents),
    winners: cmp(summary.winners, f.winners),
    losers: cmp(summary.losers, f.losers),
    // net is compared only when fees were typed (the Lab's gross − the typed fees); fees themselves have nothing to match
    netCents: cmp(summary.netCents, labNet),
    feesCents: { supplied: fees, lab: null, status: fees == null ? 'not-supplied' : 'typed', diff: null },
  }
  // the typed figures among themselves: gross − fees = net (Tradovate's own arithmetic)
  const consistency = []
  if (summary.grossCents != null && fees != null && summary.netCents != null && summary.grossCents - fees !== summary.netCents) {
    consistency.push(`the typed gross minus the typed fees is ${summary.grossCents - fees} cents, but the typed net is ${summary.netCents} — check the three figures`)
  }
  if (summary.rows != null && summary.winners != null && summary.losers != null && summary.winners + summary.losers > summary.rows) {
    consistency.push('the typed winners and losers add up to more than the typed rows')
  }
  const compared = Object.values(figures).filter((x) => x.status === 'match' || x.status === 'differs')
  const differs = compared.filter((x) => x.status === 'differs')
  const status = !compared.length ? 'nothing-to-compare' : differs.length || consistency.length ? 'differs' : 'matches'

  // what can explain a difference (facts about the saved rows; nothing is assumed)
  const explain = []
  if (lab.recon && lab.recon.checks.some((c) => c.id === 'fill-pairing')) explain.push('Your files contradict each other on some fills, so the figures beside the summary count those executions twice: the Lab\'s figure is the unreliable one here. See Reconciliation.')
  const rd = figures.rows.status === 'differs' ? figures.rows.diff : 0
  if (!f.rows) explain.push('The Lab holds no rows of this account on these trading days: import the export that covers them, or check the account and dates of the summary.')
  else if (rd < 0) explain.push(`The Lab holds ${-rd} fewer row${rd === -1 ? '' : 's'} than the summary for these dates: an export covering part of the period may not be imported yet.`)
  else if (rd > 0) explain.push(`The Lab holds ${rd} more row${rd === 1 ? '' : 's'} than the summary for these dates: check the summary's dates and account, and whether another account's export was imported under this label.`)
  if (figures.rows.status === 'match' && figures.grossCents.status === 'differs') explain.push('Same number of rows but a different gross: check the time zone chosen for the import, which moves rows across days, and the summary\'s dates.')
  if (f.partialTrips.length) explain.push(`${f.partialTrips.length} round trip${f.partialTrips.length === 1 ? ' has' : 's have'} rows on both sides of the period's edge: those rows are counted by day, the round trip is left out of the round-trip count.`)
  const coverage = {
    days: f.days,
    rowsByDay: f.rowsByDay,
    outsideByDay: f.outsideByDay,
    emptyWeekdays: emptyWeekdays(summary.from, summary.to, f.days),
    rowsBefore: f.rowsBefore, rowsAfter: f.rowsAfter, daysBefore: f.daysBefore, daysAfter: f.daysAfter,
  }
  return { summary, lab: f, figures, consistency, status, explain, coverage }
}

// The summary that may supply fees to a scope: same account, its period's rows are EXACTLY the scope's rows, and its
// typed rows and gross both match. Anything less and the scope's net stays unavailable (never estimated).
export function summaryForScope(summaries, lab, res) {
  // a scope a round trip only partly belongs to has trip gross != row gross: no net for it
  if (!res || !res.lots.length || res.partialTrips.length) return null
  const scopeUids = new Set(res.lots.map((l) => `${l.accountLabel}::${l.lotKey}`))
  const fits = []
  for (const s of summaries || []) {
    if (s.account !== res.scope.account || s.feesCents == null || s.rows == null || s.grossCents == null) continue
    const r = reconcileSummary(s, lab)
    if (r.status !== 'matches' || r.lab.rowUids.size !== scopeUids.size) continue
    if ([...scopeUids].every((u) => r.lab.rowUids.has(u))) fits.push({ summary: s, reconciliation: r })
  }
  // two matching summaries with different fees for the same rows: which is right is not known — no net from either
  if (new Set(fits.map((f) => f.summary.feesCents)).size > 1) return null
  return fits[0] || null
}
