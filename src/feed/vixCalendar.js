// Cboe VIX daily-record calendar — PURE data + helpers (no React/network). Maintained by hand; covers the dates listed
// in COVERAGE only. Outside it the reference close cannot be determined and the feed is never confirmable (fail closed).
//
// What a "VIX trading day" is here: a calendar day for which Cboe's daily VIX history (VIX_History.csv) has a row.
// Verified against the file itself (rows present / absent, fetched 2026-10-19) and Cboe's U.S. Options holiday
// schedule (cboe.com/about/hours/us-options, 2026):
//   - NO_RECORD: no session at all (New Year's Day, Good Friday, Christmas): the file has no row.
//   - HOLIDAY_GTH: SPX/VIX regular hours CLOSED, but the overnight Global Trading Hours session runs to 11:30 ET and
//     the file DOES have a row (MLK, Presidents', Memorial, Juneteenth, Independence Day, Labor Day, Thanksgiving).
//     These are NYSE holidays on which ES also trades; the row is a holiday-session value, not a 16:15 ET close.
//   - EARLY_CLOSE: regular hours end at 13:00 ET (the day after Thanksgiving, Christmas Eve; 2025 also July 3).
// 2025 HOLIDAY_GTH days are the 2025 NYSE holidays whose rows exist in the file; 2026 days are from Cboe's schedule.
// 2027 days are from the NYSE and Cboe published schedules, read 2026-12-02 (docs/cockpit2/MARKET_CALENDAR_2027.md): COVERAGE
// ends 2027-12-31 and must be extended before trade dates in 2028 (feed/calendarCoverage.js warns from 60 days before).

export const COVERAGE = { from: '2025-01-01', to: '2027-12-31' }

export const NO_RECORD = new Set([
  '2025-01-01', '2025-04-18', '2025-12-25',
  '2026-01-01', '2026-04-03', '2026-12-25',
  '2027-01-01', '2027-03-26', '2027-12-24',
])

export const HOLIDAY_GTH = new Set([
  '2025-01-20', '2025-02-17', '2025-05-26', '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27',
  '2026-01-19', '2026-02-16', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26',
  '2027-01-18', '2027-02-15', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25',
])

export const EARLY_CLOSE = new Set([
  '2025-07-03', '2025-11-28', '2025-12-24',
  '2026-11-27', '2026-12-24',
  '2027-11-26',
])

const DAY = 86400000
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
const weekend = (iso) => { const w = new Date(iso + 'T00:00:00Z').getUTCDay(); return w === 0 || w === 6 }
export const covered = (iso) => iso >= COVERAGE.from && iso <= COVERAGE.to

// Does Cboe publish a daily VIX row for this calendar day? null when the day is outside COVERAGE.
export function hasVixRecord(iso) {
  if (!covered(iso)) return null
  return !weekend(iso) && !NO_RECORD.has(iso)
}

// The kind of session behind a day's row: 'regular' | 'early-close' | 'holiday-gth' (null if no row / not covered).
export function sessionKind(iso) {
  if (!hasVixRecord(iso)) return null
  return HOLIDAY_GTH.has(iso) ? 'holiday-gth' : EARLY_CLOSE.has(iso) ? 'early-close' : 'regular'
}

// VIX days strictly between two ISO dates, a < b (for "n sessions behind").
export function vixDaysBetween(a, b) {
  let n = 0
  for (let d = addDays(a, 1); d <= b; d = addDays(d, 1)) if (hasVixRecord(d)) n++
  return n
}

// Walk back from the day before tradeDate to the last day with a VIX row. Every day walked must be covered.
// -> 'YYYY-MM-DD' or null (calendar does not cover the walk).
export function lastVixDayBefore(tradeDate) {
  let d = addDays(tradeDate, -1)
  for (let i = 0; i < 15; i++, d = addDays(d, -1)) {
    const r = hasVixRecord(d)
    if (r == null) return null
    if (r) return d
  }
  return null
}
