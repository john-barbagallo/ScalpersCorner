// S4 — the daily CSV workflow on the EXISTING in-memory Lab: one export per completed trading day, overlapping
// exports, deterministic de-duplication, preserved ideas, account isolation, reconciliation after every import,
// conflict flags, and which trade dates are covered. Synthetic rows only (the owner's real export is never committed).

import { emptyState, setDecisions } from './store.js'
import { deriveLab } from './index.js'
import { dateCoverage } from './coverage.js'
import { confirmIdea, annotateIdea, annotateTrip } from './ideas.js'
import { buildPackage, parsePackage, applyPackage } from './package.js'
import { importText, toCsv, row } from '../test/fixtures/review/fixtures.js'

// one ES round trip per trade date: buy 10:00, sell 10:10 ET, +1 point = $50
const D = { mon: '10/05/2026', tue: '10/06/2026', wed: '10/07/2026', thu: '10/08/2026', fri: '10/09/2026', nextMon: '10/12/2026' }
const tripRow = (date, n) => row({ sym: 'ESZ6', buy: String(800000 + n * 10), sell: String(800001 + n * 10), bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: `${date} 10:00:00`, st: `${date} 10:10:00`, dur: '10min 0sec' })
const ROWS = { mon: tripRow(D.mon, 1), tue: tripRow(D.tue, 2), wed: tripRow(D.wed, 3), thu: tripRow(D.thu, 4), fri: tripRow(D.fri, 5), nextMon: tripRow(D.nextMon, 6) }
const csv = (...days) => toCsv(days.map((d) => ROWS[d]))

const A = csv('mon', 'tue', 'wed') // Monday's export already overlapping Wednesday
const B = csv('wed', 'thu') // Thursday's export, overlaps Wednesday
const C = csv('nextMon') // next Monday's export (Friday never exported)

function load(...files) {
  let s = emptyState()
  const notices = []
  for (const [text, name, opts] of files) {
    const r = importText(s, text, { fileName: name, ...(opts || {}) })
    s = r.state
    notices.push(r.notice)
  }
  return { s, lab: deriveLab(s), notices }
}

describe('overlapping daily exports', () => {
  it('union by fill pair: the overlapping Wednesday counts once, gross reconciles after every import', () => {
    let s = emptyState()
    for (const [text, name] of [[A, 'mon.csv'], [B, 'thu.csv'], [C, 'nextmon.csv']]) {
      s = importText(s, text, { fileName: name }).state
      const lab = deriveLab(s)
      expect(lab.recon.ok).toBe(true)
      expect(lab.recon.checks.find((c) => c.id === 'gross-total').status).toBe('pass')
    }
    const lab = deriveLab(s)
    expect(lab.trips).toHaveLength(5)
    expect(Object.keys(s.lots)).toHaveLength(5)
    expect(s.imports.find((i) => i.fileName === 'thu.csv').alreadyKnown).toBe(1)
  })

  it('deterministic: any import order gives the same round trips, keys and totals', () => {
    const one = load([A, 'a'], [B, 'b'], [C, 'c']).lab.trips
    const two = load([C, 'c'], [B, 'b'], [A, 'a']).lab.trips
    const pick = (t) => ({ k: t.tripKey, g: t.grossCents, d: t.tradingDay })
    expect(two.map(pick)).toEqual(one.map(pick))
  })

  it('re-importing an identical file changes nothing', () => {
    const { s, notices } = load([A, 'mon.csv'], [A, 'mon.csv'])
    expect(s.imports).toHaveLength(1)
    expect(notices[1].level).toBe('info')
    expect(notices[1].message).toMatch(/already imported/)
  })

  it('a conflicting row for the same fill pair is flagged and blocks reconciliation — never a silent replace', () => {
    const changed = toCsv([ROWS.wed.replace('$50.00', '$75.00').replace('5001.00', '5001.50')])
    const { s, lab } = load([A, 'mon.csv'], [changed, 'edited.csv'])
    expect(s.conflicts).toHaveLength(1)
    expect(lab.recon.ok).toBe(false)
    // the first-seen record is kept unchanged
    const wed = Object.values(s.lots).find((l) => l.buyFillId === '800030')
    expect(wed.reportedPnlCents).toBe(5000)
  })

  it('the same fills under a second account name are a conflict (account isolation)', () => {
    const { s, lab } = load([A, 'mon.csv'], [B, 'thu.csv', { accountLabel: 'Eval B' }])
    expect(s.conflicts.length).toBeGreaterThan(0)
    expect(s.conflicts[0].reason).toMatch(/already imported under account "Eval A"/)
    expect(lab.recon.ok).toBe(false)
  })

  it('a confirmed idea keeps its trades and notes when a later, overlapping export is imported', () => {
    let { s, lab } = load([A, 'mon.csv'])
    const wedKey = lab.trips.find((t) => t.tradingDay === '2026-10-07').tripKey
    let d = confirmIdea(s.decisions, [wedKey], lab.tripsByKey).decisions
    d = annotateIdea(d, 'I1', { thesis: 'opening drive' }).decisions
    d = annotateTrip(d, wedKey, { note: 'entered early' }).decisions
    s = setDecisions(s, d)
    s = importText(s, B, { fileName: 'thu.csv' }).state
    const after = deriveLab(s)
    expect(after.trips.find((t) => t.tripKey === wedKey)).toBeTruthy()
    expect(s.decisions.ideas.I1.tripKeys).toEqual([wedKey])
    expect(s.decisions.ideas.I1.thesis).toBe('opening drive')
    expect(s.decisions.tripNotes[wedKey].note).toBe('entered early')
  })
})

describe('date coverage — imported vs missing trade dates', () => {
  it('lists traded dates, and the un-exported Friday as not covered', () => {
    const { s, lab } = load([A, 'mon.csv'], [B, 'thu.csv'], [C, 'nextmon.csv'])
    const [cov] = dateCoverage(s, lab.trips)
    expect(cov.account).toBe('Eval A')
    expect(cov.first).toBe('2026-10-05')
    expect(cov.last).toBe('2026-10-12')
    const st = Object.fromEntries(cov.days.map((d) => [d.day, d.status]))
    expect(st).toEqual({
      '2026-10-05': 'traded', '2026-10-06': 'traded', '2026-10-07': 'traded', '2026-10-08': 'traded',
      '2026-10-09': 'not-covered', '2026-10-12': 'traded',
    }) // weekend 10-10 / 10-11 not listed
    expect(cov.counts).toEqual({ traded: 5, noTrades: 0, notCovered: 1 })
  })

  it('a weekday inside one export with no trades is "no-trades", not missing', () => {
    const { s, lab } = load([csv('mon', 'wed'), 'monwed.csv'])
    const [cov] = dateCoverage(s, lab.trips)
    expect(cov.days.find((d) => d.day === '2026-10-06').status).toBe('no-trades')
  })

  it('coverage is per account', () => {
    const other = toCsv([row({ sym: 'MESZ6', buy: '700001', sell: '700002', bp: '5000.00', sp: '5001.00', pnl: '$5.00', bt: `${D.fri} 10:00:00`, st: `${D.fri} 10:10:00`, dur: '10min 0sec' })])
    const { s, lab } = load([A, 'a.csv'], [other, 'b.csv', { accountLabel: 'Eval B' }])
    const cov = dateCoverage(s, lab.trips)
    expect(cov.map((c) => c.account)).toEqual(['Eval A', 'Eval B'])
    expect(cov[1].days.map((d) => d.day)).toEqual(['2026-10-09'])
  })
})

describe('restore after reload (existing saved-review contract)', () => {
  it('a saved review re-attaches to the same CSVs imported in any order; it holds no trade rows', () => {
    let { s, lab } = load([A, 'mon.csv'], [B, 'thu.csv'])
    const wedKey = lab.trips.find((t) => t.tradingDay === '2026-10-07').tripKey
    s = setDecisions(s, annotateIdea(confirmIdea(s.decisions, [wedKey], lab.tripsByKey).decisions, 'I1', { thesis: 'x' }).decisions)
    const pkg = buildPackage(s, '2026-10-14T21:00:00Z')
    const text = JSON.stringify(pkg)
    // identities + decisions only: no prices, timestamps, quantities or P&L. Fill ids appear ONLY inside the
    // tripKeys that ideas / notes reference — not enough to rebuild a trade.
    expect(text).not.toMatch(/5001|5000\.00|10:10:00|\$50\.00|"qty"|grossCents|buyPrice/)
    expect(pkg.decisions.ideas.I1.tripKeys[0]).toMatch(/^Eval A\|ESZ6\|800030\|800031$/)
    // without the CSVs the package restores decisions but NO trades
    const bare = applyPackage(emptyState(), parsePackage(text).pkg)
    expect(deriveLab(bare.state).trips).toHaveLength(0)
    expect(bare.notice.level).toBe('warn')
    // re-import in the other order, then load: the idea re-attaches
    let r = load([B, 'thu.csv'], [A, 'mon.csv']).s
    r = applyPackage(r, parsePackage(text).pkg).state
    expect(deriveLab(r).trips.some((t) => t.tripKey === wedKey)).toBe(true)
    expect(r.decisions.ideas.I1.tripKeys).toEqual([wedKey])
  })
})
