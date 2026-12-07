// V1.2 release gate (2026-10-31): Overview, Daily review and Performance agree on gross, fees and net in EVERY scope.
// Matrix: scope kinds x fee sources (none, day fees, day + report fee, a matching broker summary) on SYNTHETIC
// histories, including a day held only in part and a day two accounts traded. The three views are fed exactly as
// TradeReviewLab.jsx feeds them (scopedAnalytics -> Overview / Daily; scoped trips + scoped external -> Performance).

import { parsePerformanceCsv } from './performance.js'
import { emptyState, addImport, setBrokerSummaries, brokerSummariesOf } from './store.js'
import { deriveLab } from './index.js'
import { sha256Hex } from './sha256.js'
import { scopeOptions, normalizeScope, resolveScope, scopedAnalytics } from './scope.js'
import { summaryForScope } from './brokerSummary.js'
import { performanceView, defaultFilters } from './performanceAnalytics.js'
import { buildCsv, PERIOD_A_CSV, PERIOD_B_CSV, PERIOD_B_SUMMARY, periodBTrips } from '../test/fixtures/v12Synthetic.js'

const TZ = 'America/New_York'
const imp = (state, text, fileName, accountLabel = 'Sim Eval 1') => {
  const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: TZ }
  const parsed = parsePerformanceCsv(text, meta)
  expect(parsed.ok).toBe(true)
  return addImport(state, parsed, meta).state
}
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const SUM = { id: 'bs-0000000000aa', account: 'Sim Eval 1', note: '', enteredAt: '2026-04-23T12:00:00.000Z', ...PERIOD_B_SUMMARY }
const MORNING = buildCsv(periodBTrips().slice(0, 4).map((t) => ({ ...t, day: '2026-04-15' })), { firstId: 900000100000 })

const HISTORIES = {
  'two periods': () => imp(imp(emptyState(), PERIOD_A_CSV, 'earlier.csv'), PERIOD_B_CSV, 'later.csv'),
  'a partial-day file': () => imp(imp(emptyState(), PERIOD_B_CSV, 'later.csv'), MORNING, 'morning.csv'),
  'two accounts': () => imp(imp(emptyState(), PERIOD_B_CSV, 'later.csv'), PERIOD_A_CSV, 'other.csv', 'Sim Eval 2'),
}
const FEES = {
  none: (s) => s,
  'day fees': (s) => ({ ...s, external: { ...s.external, dayFeesCents: Object.fromEntries(deriveLab(s).analytics.daily.map((d, i) => [d.day, 1000 + 100 * i])) } }),
  // a report fee total that agrees with the day fees (one that disagrees fails Reconciliation: tested below)
  'day + report fees': (s) => { const d = FEES['day fees'](s); return { ...d, external: { ...d.external, reportFeesCents: sum(Object.values(d.external.dayFeesCents)) } } },
  'broker summary': (s) => setBrokerSummaries(s, [SUM]),
}
const SCOPES = (opts) => [
  { kind: 'all' }, { kind: 'latest' },
  ...opts.imports.map((i) => ({ kind: 'import', importId: i.importId })),
  { kind: 'range', from: '2026-04-15', to: '2026-04-22' }, { kind: 'range', from: '2026-04-14', to: '2026-04-15' }, { kind: 'range', from: '2026-04-16', to: '2026-04-16' },
]

// the three views, fed as TradeReviewLab.jsx feeds them
function views(s, req, account) {
  const lab = deriveLab(s)
  const opts = scopeOptions(lab, s, account)
  const res = resolveScope(lab, s, normalizeScope(req, opts))
  const fit = summaryForScope(brokerSummariesOf(s), lab, res)
  const a = scopedAnalytics(lab, s, res, { singleAccount: opts.accounts.length <= 1, summaryFees: fit ? fit.summary.feesCents : null })
  const withheld = new Set(a.withheldFeeDays)
  const daily = a.daily.map((d) => (withheld.has(d.day) ? { ...d, feesCents: s.external.dayFeesCents[d.day], netCents: null, feeWithheld: true } : d))
  const pv = performanceView({ ...lab, trips: res.trips }, { ...s, external: a.external, decisions: a.decisions }, defaultFilters(res.trips))
  return { lab, res, a, daily, pv }
}

describe('V1.2 release gate — gross, fees and net are consistent across Overview, Daily review and Performance', () => {
  let cases = 0
  const nets = { both: 0, report: 0, days: 0, summary: 0, overviewOnly: 0 }
  for (const [hName, make] of Object.entries(HISTORIES)) {
    for (const [fName, addFees] of Object.entries(FEES)) {
      it(`${hName} · ${fName}: every scope of every account`, () => {
        const s = addFees(make())
        const lab = deriveLab(s)
        const typedTotal = sum(Object.values(s.external.dayFeesCents))
        for (const account of scopeOptions(lab, s).accounts) {
          for (const req of SCOPES(scopeOptions(lab, s, account))) {
            const { res, a, daily, pv } = views(s, req, account)
            const tag = `${account} ${JSON.stringify(req)}`
            if (!res.trips.length) continue
            cases++
            const o = a.overview
            // GROSS: one figure in all three views, from the scope's whole round trips only
            expect(o.totalCents, tag).toBe(res.tripGrossCents)
            expect(sum(daily.map((d) => d.grossCents)), tag).toBe(o.totalCents)
            expect(pv.header.grossInView, tag).toBe(o.totalCents)
            // FEES: never more than what was typed for the scope; a withheld day keeps its typed fee but has no net
            for (const d of daily) {
              if (d.feeWithheld) { expect(d.netCents, tag).toBeNull(); expect(a.external.dayFeesCents[d.day], tag).toBeUndefined() }
              else if (d.feesCents != null) expect(d.netCents, tag).toBe(d.grossCents - d.feesCents)
            }
            if (o.fees.mode === 'days') {
              expect(o.fees.feesCents, tag).toBeLessThanOrEqual(typedTotal)
              expect(sum(daily.map((d) => d.netCents)), tag).toBe(o.netCents) // Daily nets add up to the Overview net
            }
            if (o.fees.mode === 'report') expect(res.outsideRows === 0 && res.otherAccountRows === 0 || o.fees.feesCents === SUM.feesCents, tag).toBe(true)
            // NET: Overview and Performance never show two different numbers. Performance may show none where Overview
            // shows one only for its own accepted, stricter rules (fewer than 10 trades; a trade crossing a date edge).
            if (o.netCents == null) expect(pv.header.net.netCents, tag).toBeNull()
            else if (pv.header.net.netCents == null) expect(['low-sample', 'edge'], tag).toContain(pv.header.net.state)
            else {
              expect(pv.header.net.netCents, tag).toBe(o.netCents)
              expect(pv.header.net.feesCents, tag).toBe(o.fees.feesCents)
              nets.both++
              nets[fName === 'broker summary' ? 'summary' : o.fees.mode]++
            }
            if (o.netCents != null && pv.header.net.netCents == null) nets.overviewOnly++
          }
        }
      })
    }
  }
  it('the matrix exercised real cases, with nets compared from day fees, report fees and broker summaries', () => {
    expect(cases).toBeGreaterThan(60)
    expect(nets.days).toBeGreaterThan(0)
    expect(nets.report).toBeGreaterThan(0)
    expect(nets.summary).toBeGreaterThan(0)
  })
  it('a report fee total that disagrees with the day fees withholds every figure in every view (unchanged V1.1 rule)', () => {
    const d = FEES['day fees'](HISTORIES['two periods']())
    const s = { ...d, external: { ...d.external, reportFeesCents: sum(Object.values(d.external.dayFeesCents)) + 1 } }
    const lab = deriveLab(s)
    expect(lab.recon.ok).toBe(false)
    const opts = scopeOptions(lab, s)
    for (const req of SCOPES(opts)) {
      const res = resolveScope(lab, s, normalizeScope(req, opts))
      expect(scopedAnalytics(lab, s, res)).toBeNull()
      expect(performanceView({ ...lab, trips: res.trips }, s, defaultFilters(res.trips)).withheld).toBe(true)
    }
  })
})
