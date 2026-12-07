// SC-R1.4 — how long the hand-maintained market calendar (vixCalendar.js) still reaches. PURE: the caller passes today's ET
// date. The release gate (tools/release/verify-release.mjs) fails, and Session Check says so, from COVERAGE_WARN_DAYS on.
// This never opens or closes anything: a date outside COVERAGE is already fail-closed.
import { COVERAGE } from './vixCalendar.js'

export const COVERAGE_WARN_DAYS = 60
const DAY = 86400000

// -> { state: 'ok' | 'warn' | 'expired', daysLeft, to }  (daysLeft: covered days after today; null when today is unreadable)
export function coverageStatus(todayIso) {
  const t = typeof todayIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(todayIso) ? Date.parse(todayIso + 'T00:00:00Z') : NaN
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== todayIso) return { state: 'expired', daysLeft: null, to: COVERAGE.to }
  const daysLeft = Math.round((Date.parse(COVERAGE.to + 'T00:00:00Z') - t) / DAY)
  return { state: daysLeft < 0 ? 'expired' : daysLeft < COVERAGE_WARN_DAYS ? 'warn' : 'ok', daysLeft, to: COVERAGE.to }
}
