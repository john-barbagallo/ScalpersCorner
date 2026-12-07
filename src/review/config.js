// Trade Review Lab — constants. NOT the scoring engine's config (src/engine/config.js is untouched): nothing
// here can reach goNoGo, the gates or sizing. These only describe instruments and how suggestions are offered.

// Supported instruments: symbol ROOT -> $ per 1.00 point. A root not listed here is rejected at import with a
// clear message (no guessed contract economics).
export const POINT_VALUE_USD = Object.freeze({ ES: 50, MES: 5 })

// The export carries no time zone. The importer requires an explicit interpretation; this is only the
// pre-selected, visibly labelled assumption (the Tradovate desktop default for a US account is Eastern).
export const DEFAULT_REPORT_TIMEZONE = 'America/New_York'
export const REPORT_TIMEZONES = Object.freeze([
  { value: 'America/New_York', label: 'US Eastern (America/New_York)' },
  { value: 'America/Chicago', label: 'US Central (America/Chicago)' },
  { value: 'America/Denver', label: 'US Mountain (America/Denver)' },
  { value: 'America/Los_Angeles', label: 'US Pacific (America/Los_Angeles)' },
  { value: 'UTC', label: 'UTC' },
  { value: 'Europe/London', label: 'UK (Europe/London)' },
])

// Idea SUGGESTIONS only (never confirmations): consecutive same-direction round trips on the same account,
// contract and trading day, the next entry within this many minutes of the previous exit.
export const SUGGEST_MAX_GAP_MIN = 30

// Re-entry gap buckets (minutes from the previous attempt's exit to the next attempt's entry).
export const REENTRY_GAP_BUCKETS = Object.freeze([
  { key: 'lt2', label: '< 2 min', max: 2 },
  { key: '2to5', label: '2–5 min', max: 5 },
  { key: '5to15', label: '5–15 min', max: 15 },
  { key: 'ge15', label: '≥ 15 min', max: Infinity },
])
