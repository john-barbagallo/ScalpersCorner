// Release gate: the market calendar still covers at least COVERAGE_WARN_DAYS (60) days from today, ET (SC-R1.4).
//   node tools/release/check-calendar.mjs        exit 0 = PASS, 1 = FAIL
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { coverageStatus, COVERAGE_WARN_DAYS } from '../../src/feed/calendarCoverage.js'

export function calendarVerdict(todayIso) {
  const s = coverageStatus(todayIso)
  return { ok: s.state === 'ok', detail: `the market calendar ends ${s.to}; ${s.daysLeft == null ? 'today is unreadable' : `${s.daysLeft} day(s) left`} (needs ${COVERAGE_WARN_DAYS})` }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const v = calendarVerdict(today)
  console.log(`${v.ok ? 'PASS' : 'FAIL'}  ${v.detail}`)
  process.exit(v.ok ? 0 : 1)
}
