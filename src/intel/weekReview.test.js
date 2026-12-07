// Weekly Trading Review V1 — the composition engine on SYNTHETIC Tradovate CSVs (nothing real). Week boundaries in ET
// trading days (18:00 roll, DST), account isolation, import dedupe, evidence, fees, behaviour, rules, plans, determinism.
import { describe, it, expect } from 'vitest'
import { csvOf } from '../test/fixtures/v24Synthetic.js'
import { snapshotOf } from '../test/fixtures/execSnap.js'
import { statusIndex } from '../execution/evidence.js'
import { OFF_RULES } from '../guard/rules.js'
import { weekReview, weekOptions, weekBounds, addDays } from './weekReview.js'

const W1 = '2026-10-26', W2 = '2026-11-02' // DST ends Sunday 2026-11-01 02:00 ET, inside W1
// a pattern day: win 09:40, loss 10:00-10:02, re-entry 10:03 (1 min after the losing close) that loses, calm win 11:00
const patternDay = (day) => [
  { day, atMin: 9 * 60 + 40, hold: 2, dir: 'long', pts: 1 },
  { day, atMin: 10 * 60, hold: 2, dir: 'long', pts: -1 },
  { day, atMin: 10 * 60 + 3, hold: 2, dir: 'long', pts: -0.5 },
  { day, atMin: 11 * 60, hold: 2, dir: 'long', pts: 0.5 },
]
const A_TRIPS = [
  { day: '2026-10-23', atMin: 9 * 60 + 40, hold: 2, dir: 'long', pts: 1 }, // export bracket (first day)
  ...patternDay('2026-10-27'), ...patternDay('2026-10-29'),
  // Sunday 2026-11-01 17:50 ET (trading day Nov 1, week W1) closed 18:10 ET (trading day Nov 2, week W2): crosses the week
  { day: '2026-11-01', atMin: 17 * 60 + 50, hold: 20, dir: 'long', pts: 2 },
  // Sunday 18:30 ET = trading day Monday Nov 2 (W2), after the DST change
  { day: '2026-11-01', atMin: 18 * 60 + 30, hold: 2, dir: 'long', pts: 1 },
  ...patternDay('2026-11-03'), ...patternDay('2026-11-04'),
  { day: '2026-11-06', atMin: 9 * 60 + 40, hold: 2, dir: 'long', pts: 1 },
  { day: '2026-11-10', atMin: 9 * 60 + 40, hold: 2, dir: 'long', pts: 1 }, // export bracket (last day)
]
const B_TRIPS = [...patternDay('2026-11-03'), { day: '2026-11-05', atMin: 9 * 60 + 40, hold: 2, dir: 'short', pts: 3 }]
const A_CSV = csvOf(A_TRIPS, 771000000000), B_CSV = csvOf(B_TRIPS, 772000000000)
const files = (extra = []) => [[A_CSV, 'a.csv', 'Sim Eval A'], [B_CSV, 'b.csv', 'Sim Eval B'], ...extra]

function review(opts = {}, { flat = false, dayFees = {}, extra = [] } = {}) {
  const { state, lab, snap } = snapshotOf(files(extra), { flat, dayFees })
  const index = statusIndex(snap)
  return { r: weekReview({ lab, state, index, account: 'Sim Eval A', week: W2, ...opts }), lab, state }
}

describe('Weekly Trading Review V1 — week and account boundaries', () => {
  it('weeks are Monday–Sunday of ET trading days; DST and the 18:00 roll are respected', () => {
    expect(weekBounds(W2)).toEqual({ from: '2026-11-02', to: '2026-11-08' })
    expect(addDays('2026-10-26', 6)).toBe('2026-11-01')
    const { lab } = review()
    const sun = lab.trips.find((t) => t.accountLabel === 'Sim Eval A' && t.entryTradingDay === '2026-11-02' && t.tradingDay === '2026-11-02' && new Date(t.entryMs).getUTCDate() === 1)
    expect(sun).toBeTruthy() // fills on calendar Sunday Nov 1 at 18:30 ET belong to Monday's trading day
    const o = weekOptions(lab.trips, 'Sim Eval A')
    expect(o.accounts).toEqual(['Sim Eval A', 'Sim Eval B'])
    expect(o.weeks).toEqual(['2026-10-19', W1, W2, '2026-11-09'])
  })

  it('results are the trades CLOSED in the week; behaviour the positions ENTERED in it; a crossing trade is said', () => {
    const { r, lab } = review()
    const A = lab.trips.filter((t) => t.accountLabel === 'Sim Eval A')
    const closedW2 = A.filter((t) => t.tradingDay >= '2026-11-02' && t.tradingDay <= '2026-11-08')
    expect(r.results.closed).toBe(closedW2.length)
    expect(r.results.closed).toBe(1 + 1 + 8 + 1) // the crossing trade, the Sunday-evening trade, two pattern days, Friday
    expect(r.results.carriedIn).toHaveLength(1)
    expect(r.frequency.entries).toBe(r.results.closed - 1) // the crossing trade was ENTERED in W1
    expect(r.results.grossCents).toBe(closedW2.reduce((a, t) => a + t.grossCents, 0))
  })

  it('one account only: another account’s trades in the same week never appear', () => {
    const { r, lab } = review()
    const bKeys = new Set(lab.trips.filter((t) => t.accountLabel === 'Sim Eval B').map((t) => t.tripKey))
    const every = [...r.results.keys, ...r.behaviour.flatMap((b) => [...b.tripKeys, ...b.uncertainKeys]), ...r.plans.eligibleKeys, ...r.conclusions.supported.flatMap((s) => s.keys)]
    expect(every.some((k) => bKeys.has(k))).toBe(false)
  })

  it('import dedupe: the same export imported twice changes nothing', () => {
    const a = review().r
    const b = review({}, { extra: [[A_CSV, 'a-again.csv', 'Sim Eval A']] }).r
    expect(b.results).toEqual(a.results)
    expect(b.behaviour).toEqual(a.behaviour)
  })

  it('deterministic: the same inputs give the same review', () => {
    expect(JSON.stringify(review().r)).toBe(JSON.stringify(review().r))
  })
})

describe('Weekly Trading Review V1 — evidence, fees, behaviour, rules, plans', () => {
  it('evidence completeness uses the snapshot statuses; an owner flat answer moves a trade to counted', () => {
    const plain = review().r.evidence, flat = review({}, { flat: true }).r.evidence
    expect(plain.ready).toBe(true)
    const total = (e) => e.counted.length + e.check.length + e.edge.length + e.provisional.length + e.other.length
    expect(total(plain)).toBe(review().r.results.closed)
    expect(flat.counted.length).toBeGreaterThanOrEqual(plain.counted.length)
    expect(flat.check.length).toBe(0)
  })

  it('fees: no source -> unknown, no net (gross only); every day typed -> a user-supplied net; one day missing -> unknown again', () => {
    const none = review().r
    expect(none.fees.state).toBe('unknown')
    expect(none.fees.netCents).toBeNull()
    expect(none.conclusions.uncertain.some((u) => u.key === 'fees' && /no net figure/.test(u.text))).toBe(true)
    const days = [...new Set(none.results.byDay.map((d) => d.day))]
    const fees = Object.fromEntries(days.map((d) => [d, 450]))
    const typed = review({}, { dayFees: fees }).r
    if (typed.fees.state === 'actual') expect(typed.fees.netCents).toBe(typed.results.grossCents - typed.fees.feesCents)
    else expect(typed.fees.netCents).toBeNull() // a typed fee the fee view cannot place (e.g. shared with another account) is never used
    const part = review({}, { dayFees: Object.fromEntries(days.slice(1).map((d) => [d, 450])) }).r
    expect(part.fees.state).toBe('unknown')
    expect(part.fees.netCents).toBeNull()
  })

  it('behaviour: the Findings definitions on this week’s entries — post-loss re-entries counted with their exact trades', () => {
    const { r, lab } = review({}, { flat: true })
    const pl = r.behaviour.find((b) => b.key === 'post-loss-quick')
    expect(pl.n + pl.uncertain).toBe(2) // 10:03 on Nov 3 and Nov 4
    for (const k of [...pl.tripKeys, ...pl.uncertainKeys]) {
      const t = lab.trips.find((x) => x.tripKey === k)
      expect(t.accountLabel).toBe('Sim Eval A')
      expect(['2026-11-03', '2026-11-04']).toContain(t.entryTradingDay)
    }
    expect(r.frequency.counted).toBeLessThan(20)
    expect(r.conclusions.uncertain.some((u) => u.key === 'sample')).toBe(true) // a single week is said as counts, not patterns
  })

  it('rules: entries are judged only against the rule saved BEFORE them; before any rule they are "before any rule"', () => {
    const loss = { ...OFF_RULES, loss: { on: true, min: 5 } }
    const savedAt = Date.UTC(2026, 10, 4, 5) // Nov 4 00:00 ET: the rule exists for Nov 4 only
    const rulesAt = (ms) => (ms >= savedAt ? loss : null)
    const { r } = review({ rulesAt, rulesNow: loss }, { flat: true })
    expect(r.rules.beforeAny).toBeGreaterThan(0)
    expect(r.rules.checked).toBeGreaterThan(0)
    const o = r.rules.outside.find((x) => x.key === 'loss')
    expect(o.n).toBe(1) // only Nov 4's 10:03 re-entry; Nov 3's came before the rule was saved
    expect(o.name).toBe('5 min pause after a losing trade')
    expect(r.conclusions.questions[0].key).toBe('rules')
    expect(r.conclusions.questions[0].keys).toEqual(o.keys)
  })

  it('review M1: a rule match on unconfirmed evidence is named apart and never counted as a fact', () => {
    const loss = { ...OFF_RULES, loss: { on: true, min: 5 } }
    const { state, lab, snap } = snapshotOf(files(), { flat: true })
    const index = new Map([...statusIndex(snap)].map(([k, v]) => [k, { ...v }]))
    const quick = lab.trips.filter((t) => t.accountLabel === 'Sim Eval A' && t.entryTradingDay === '2026-11-04').sort((a, b) => a.entryMs - b.entryMs)[2]
    index.set(quick.tripKey, { status: 'check' }) // its own evidence is now incomplete
    const r = weekReview({ lab, state, index, account: 'Sim Eval A', week: W2, rulesAt: () => loss, rulesNow: loss })
    const o = r.rules.outside.find((x) => x.key === 'loss')
    expect(o.uncertainKeys).toContain(quick.tripKey)
    expect(o.keys).not.toContain(quick.tripKey)
    expect(r.conclusions.uncertain.some((u) => u.key === 'rules-uncertain' && u.keys.includes(quick.tripKey))).toBe(true)
    expect(r.conclusions.supported.filter((x) => x.key.startsWith('r-')).flatMap((x) => x.keys)).not.toContain(quick.tripKey)
  })

  it('plans: none attached -> every trade is "no plan, no R"; no average R is invented', () => {
    const { r } = review()
    expect(r.plans.withPlan).toBe(0)
    expect(r.plans.avgGrossR).toBeNull()
    expect(r.plans.noPlan.length).toBe(r.plans.trades)
    expect(r.conclusions.uncertain.some((u) => u.key === 'no-plan')).toBe(true)
  })

  it('at most two questions, each naming its trades; nothing causal or advisory in any line', () => {
    const { r } = review({}, { flat: true })
    expect(r.conclusions.questions.length).toBeGreaterThan(0)
    expect(r.conclusions.questions.length).toBeLessThanOrEqual(2)
    const text = [...r.conclusions.supported, ...r.conclusions.uncertain, ...r.conclusions.questions].map((x) => x.text).join(' ')
    expect(text).not.toMatch(/\b(because|caused|you should|signal|buy|sell|tilt|revenge|emotion|would have saved)\b/i)
  })

  it('an empty week and a week of another account are honest empty states', () => {
    const { state, lab, snap } = snapshotOf(files())
    const r = weekReview({ lab, state, index: statusIndex(snap), account: 'Sim Eval B', week: W1 })
    expect(r.results.closed).toBe(0)
    expect(r.fees).toBeNull()
    expect(r.conclusions.empty).toBe(true)
  })
})
