// CLOUD HISTORY P0 — SYNTHETIC histories for the cloud codec / sync / migration tests (nothing real; ids 9xx… and 7xx…).
// rich(): two account labels, an overlapping export (rows re-seen), a duplicate row inside one file, a conflicting row (same
// fill ids, different price), ideas + trade notes + a day fee; big(): one file large enough to need several chunks.
import { emptyState, setDayFee, setDecisions } from '../../review/store.js'
import { deriveLab } from '../../review/index.js'
import { confirmIdea, annotateTrip } from '../../review/ideas.js'
import { prepareArchive } from '../../review/archive.js'
import { importText, SYNTHETIC_CSV, BRACKETED_CSV, BODY, toCsv, row } from './review/fixtures.js'
import { csvOf, tradingDays } from './v24Synthetic.js'

export const ARCHIVE_ID = 'th-' + 'c'.repeat(32)
export const META = { archiveId: ARCHIVE_ID, revision: 1, savedAt: '2026-11-24T12:00:00.000Z', commit: 'test' }

export function rich() {
  let s = emptyState()
  s = importText(s, SYNTHETIC_CSV, { fileName: 'mon.csv', accountLabel: 'Eval A' }).state
  s = importText(s, BRACKETED_CSV, { fileName: 'wider.csv', accountLabel: 'Eval A' }).state // re-sees every row of mon.csv
  // a second account label (kept apart), with a row repeated inside its own file
  const b1 = row({ sym: 'MESH6', buy: '900000000401', sell: '900000000402', bp: '5020.00', sp: '5021.00', pnl: '$5.00', bt: '03/04/2026 10:00:00', st: '03/04/2026 10:04:00' })
  const b2 = row({ sym: 'MESH6', buy: '900000000403', sell: '900000000404', bp: '5025.00', sp: '5024.00', pnl: '$(5.00)', bt: '03/05/2026 11:00:00', st: '03/05/2026 11:02:00' })
  const dup = toCsv([b1, b1, b2])
  s = importText(s, dup, { fileName: 'other.csv', accountLabel: 'Eval B' }).state
  // a later file whose row has the same fill ids as an earlier one but a different price -> a conflict, never an overwrite
  const f = BODY[2].split(',')
  f[11] = f[11].replace(/:(\d\d)$/, (m, sec) => `:${String((Number(sec) + 7) % 60).padStart(2, '0')}`) // same fills, another exit second
  s = importText(s, toCsv([f.join(','), row({ sym: 'ESH6', buy: '900000000301', sell: '900000000302', bp: '5100.00', sp: '5101.00', pnl: '$50.00', bt: '03/12/2026 10:00:00', st: '03/12/2026 10:05:00' })]), { fileName: 'clash.csv', accountLabel: 'Eval A' }).state
  s = setDayFee(s, '2026-03-03', 425)
  const lab = deriveLab(s)
  const a = lab.trips.filter((t) => t.accountLabel === 'Eval A')
  let d = confirmIdea(s.decisions, [a[0].tripKey], lab.tripsByKey).decisions
  d = annotateTrip(d, a[0].tripKey, { plannedStop: '4999.00', note: 'Synthetic: waited for the pullback.' }).decisions
  d = annotateTrip(d, a[1].tripKey, { note: 'Synthetic: early entry.' }).decisions
  return setDecisions(s, d)
}

// a reconciled history (no conflict): what the Journal sync reads (an unreconciled history offers no trades to sync)
export function clean() {
  let s = importText(emptyState(), SYNTHETIC_CSV, { fileName: 'mon.csv', accountLabel: 'Eval A' }).state
  s = importText(s, BRACKETED_CSV, { fileName: 'wider.csv', accountLabel: 'Eval A' }).state
  return setDayFee(s, '2026-03-03', 425)
}

// one account, one file of ~n trades (a heavy year is ~3,000): its evidence spans several chunks
export function big(n = 3000) {
  const days = tradingDays('2025-11-03', '2026-10-30')
  const per = Math.ceil(n / days.length)
  const trips = days.flatMap((day) => Array.from({ length: per }, (_, i) => ({ day, atMin: 570 + i * 20, hold: 3, dir: i % 2 ? 'short' : 'long', pts: (i % 5) - 2 }))).slice(0, n)
  return importText(emptyState(), csvOf(trips, 701000000000), { fileName: 'year.csv', accountLabel: 'Eval Y' }).state
}

export const archiveOf = (state, meta = META) => {
  const p = prepareArchive(state, meta, {})
  if (p.error) throw new Error(p.error)
  return p.archive
}
