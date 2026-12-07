import { describe, it, expect } from 'vitest'
import { tradingFindings, findingOptions, normalizeFilters, ruleFromFinding, progressSince, setupIndex } from './findings.js'
import { FINDINGS } from './findingsConfig.js'
import { OFF_RULES, PRESET_RULES } from '../guard/rules.js'

// 09:30 ET on 2026-11-02 (EST, UTC-5) = 14:30Z; one calendar day per trading day
const BASE = Date.UTC(2026, 10, 2, 14, 30)
const DAY = 86400000
const MIN = 60000
let seq = 0
// a round trip in the Lab's shape (only the fields the engines read)
function trip({ d = 0, at, hold = 2, gross, acct = 'EVAL-A', sym = 'MESZ6', qty = 1, provisional = false, key = null }) {
  const entryMs = BASE + d * DAY + at * MIN
  const exitMs = entryMs + hold * MIN
  const day = new Date(BASE + d * DAY).toISOString().slice(0, 10)
  return { tripKey: key || `${acct}|${sym}|t${++seq}|x`, accountLabel: acct, symbol: sym, direction: 'long', entryMs, exitMs, qty, grossCents: gross, provisional, entryTradingDay: day, tradingDay: day, platform: 'tradovate' }
}
const proven = (trips, over = {}) => new Map(trips.map((t) => [t.tripKey, { status: over[t.tripKey] || 'proven' }]))

// 12 days. Each day: a win at 09:30, a loss at 10:00 (closes 10:02), a QUICK re-entry at 10:03 (1 min after the losing
// close) that loses, and a calm entry at 11:00 that wins. Quick group = 12 entries, rest = 36.
function postLossHistory({ days = 12, acct = 'EVAL-A' } = {}) {
  const t = [], quick = []
  for (let d = 0; d < days; d++) {
    t.push(trip({ d, at: 0, gross: 5000, acct }))
    t.push(trip({ d, at: 30, gross: -4000, acct }))
    const q = trip({ d, at: 33, gross: -3000, acct }); t.push(q); quick.push(q.tripKey)
    t.push(trip({ d, at: 90, gross: 2500, acct }))
  }
  return { trips: t, quick }
}
const run = (trips, index, f = {}, o = {}) => {
  const opts = findingOptions(trips, o.decisions || null)
  return tradingFindings(trips, index, normalizeFilters(f, opts), o)
}

describe('Trading Intelligence V1 — findings', () => {
  it('a supported finding names exactly the trades it is about', () => {
    const { trips, quick } = postLossHistory()
    const r = run(trips, proven(trips))
    const f = r.findings.find((x) => x.key === 'post-loss-quick')
    expect(f).toBeTruthy()
    expect(f.status).toBe('notable')
    expect(f.tripKeys).toEqual(quick)
    expect(f.group.n).toBe(12)
    expect(f.rest.n).toBe(36)
    expect(f.group.avgCents).toBe(-3000)
    expect(f.uncertain).toBe(0)
    expect(f.strength.level).toBe('repeated')
    expect(f.strength.days).toBe(12)
    expect(f.rule).toEqual({ key: 'loss', values: { min: FINDINGS.postLossMin } })
    // ranked: the losing-run finding is about other trades or none; no card repeats another's trades
    const sigs = r.findings.map((x) => x.tripKeys.join(','))
    expect(new Set(sigs).size).toBe(sigs.length)
  })

  it('too little evidence gives honest empty states, never a confident card', () => {
    const { trips } = postLossHistory({ days: 4 })
    const r = run(trips, proven(trips))
    expect(r.findings).toEqual([])
    const f = r.insufficient.find((x) => x.key === 'post-loss-quick')
    expect(f.group.n).toBe(4)
    expect(f.need.group).toBe(FINDINGS.groupMin)
    expect(run([], null).entries).toBe(0)
    expect(run([], null).findings).toEqual([])
  })

  it('uncertain evidence is counted apart, never added in', () => {
    const { trips, quick } = postLossHistory()
    // three quick re-entries and one losing trade they lean on are not export-boundary confirmed
    const over = { [quick[0]]: 'check', [quick[1]]: 'check', [quick[2]]: 'ineligible' }
    const r = run(trips, proven(trips, over))
    const f = r.all.find((x) => x.key === 'post-loss-quick')
    expect(f.group.n).toBe(9)
    expect(f.uncertain).toBe(3)
    expect(f.uncertainKeys).toEqual(quick.slice(0, 3))
    expect(f.status).toBe('insufficient') // 9 < 10: the uncertain ones never top it up
    // without a status index nothing is complete
    const n = run(trips, null)
    expect(n.complete).toBe(0)
    expect(n.findings).toEqual([])
  })

  it('different accounts never cross-contaminate', () => {
    const a = postLossHistory({ acct: 'EVAL-A' })
    // account B enters 1 minute after each of A's losing closes: it must not be a quick re-entry of A's, nor B's own
    const b = []
    for (let d = 0; d < 12; d++) { b.push(trip({ d, at: 33, gross: 1000, acct: 'EVAL-B' })); b.push(trip({ d, at: 120, gross: 900, acct: 'EVAL-B' })) }
    const all = [...a.trips, ...b]
    const rA = run(all, proven(all), { account: 'EVAL-A' })
    expect(rA.findings.find((x) => x.key === 'post-loss-quick').tripKeys).toEqual(a.quick)
    expect(rA.entries).toBe(48)
    const rB = run(all, proven(all), { account: 'EVAL-B' })
    expect(rB.entries).toBe(24)
    expect(rB.all.find((x) => x.key === 'post-loss-quick').status).toBe('absent')
    // an unknown account falls back to the first label, never to "all accounts"
    expect(normalizeFilters({ account: 'nope' }, findingOptions(all)).account).toBe('EVAL-A')
  })

  it('a duplicate import of the same trades is counted once', () => {
    const { trips } = postLossHistory()
    const twice = [...trips, ...trips.map((t) => ({ ...t }))]
    const r1 = run(trips, proven(trips)), r2 = run(twice, proven(trips))
    expect(r2.entries).toBe(r1.entries)
    expect(r2.findings.map((x) => [x.key, x.group.n, x.rest.n])).toEqual(r1.findings.map((x) => [x.key, x.group.n, x.rest.n]))
  })

  it('filters never change what "the last loss" was', () => {
    // the loss is on MES; the quick re-entry is on ES. Filtering to ES keeps the ES entry a post-loss entry.
    const t = []
    const quick = []
    for (let d = 0; d < 12; d++) {
      t.push(trip({ d, at: 30, gross: -4000, sym: 'MESZ6' }))
      const q = trip({ d, at: 33, gross: -3000, sym: 'ESZ6' }); t.push(q); quick.push(q.tripKey)
      t.push(trip({ d, at: 90, gross: 2500, sym: 'ESZ6' }))
    }
    const r = run(t, proven(t), { root: 'ES' })
    expect(r.entries).toBe(24)
    const f = r.all.find((x) => x.key === 'post-loss-quick')
    expect(f.tripKeys).toEqual(quick)
    // date filter: only the last 5 days
    const days = findingOptions(t).days
    const r5 = run(t, proven(t), { from: days[7], to: days[11] })
    expect(r5.entries).toBe(15)
  })

  it('setup findings use only the trader’s confirmed, tagged ideas', () => {
    const t = []
    const ideas = {}
    for (let d = 0; d < 12; d++) {
      const a = trip({ d, at: 0, gross: -1500 }), b = trip({ d, at: 60, gross: 2000 }), c = trip({ d, at: 200, gross: 100 })
      t.push(a, b, c)
      ideas[`i${d}a`] = { id: `i${d}a`, tripKeys: [a.tripKey], setupTag: 'ORB fade ' }
      ideas[`i${d}b`] = { id: `i${d}b`, tripKeys: [b.tripKey], setupTag: 'VWAP reclaim' }
    }
    const decisions = { ideas }
    expect(setupIndex(decisions).get(t[0].tripKey)).toBe('ORB fade')
    const r = run(t, proven(t), {}, { decisions })
    const f = r.findings.find((x) => x.key === 'setup')
    expect(f.setup).toBe('ORB fade')
    expect(f.group.n).toBe(12)
    expect(f.rest.n).toBe(12) // the untagged trades are not a setup
    const only = run(t, proven(t), { setup: 'VWAP reclaim' }, { decisions })
    expect(only.entries).toBe(12)
  })

  it('size over plan needs attached plans; without them it says so', () => {
    const { trips } = postLossHistory()
    const r = run(trips, proven(trips))
    expect(r.all.find((x) => x.key === 'size-over-plan')).toMatchObject({ status: 'absent', plansMissing: true })
    const planRows = trips.map((t, i) => ({ tripKey: t.tripKey, plan: { baseline: { qty: 1 } }, linkState: 'linked', m: { peakQty: i % 4 === 2 ? 3 : 1 } }))
    const r2 = run(trips, proven(trips), {}, { planRows })
    const s = r2.all.find((x) => x.key === 'size-over-plan')
    expect(s.group.n).toBe(12)
    expect(s.status).toBe('notable')
  })

  it('a rule from a finding is never looser than the rules in force', () => {
    const f = { rule: { key: 'loss', values: { min: 5 } } }
    expect(ruleFromFinding(f, OFF_RULES)).toMatchObject({ change: 'add', rules: { loss: { on: true, min: 5 } } })
    const strict = { ...OFF_RULES, loss: { on: true, min: 10 } }
    expect(ruleFromFinding(f, strict)).toMatchObject({ change: 'same', rules: { loss: { on: true, min: 10 } } })
    const loose = { ...OFF_RULES, loss: { on: true, min: 2 } }
    expect(ruleFromFinding(f, loose)).toMatchObject({ change: 'tighten', rules: { loss: { on: true, min: 5 } } })
    // the other rules are left exactly as they were
    expect(ruleFromFinding(f, PRESET_RULES).rules.gap).toEqual(PRESET_RULES.gap)
    expect(ruleFromFinding({ rule: null }, OFF_RULES)).toBeNull()
  })

  it('progress keeps the original evidence and measures only what came after', () => {
    const { trips } = postLossHistory()
    const r = run(trips, proven(trips))
    const f = r.findings.find((x) => x.key === 'post-loss-quick')
    const at = BASE + 12 * DAY // adopted after day 12
    const adoption = { id: 'fa-x', at, account: 'EVAL-A', finding: f.key, evidence: { group: f.group, rest: f.rest, tripKeys: f.tripKeys } }
    // nothing after yet
    const p0 = progressSince(adoption, trips, proven(trips))
    expect(p0.after.entries).toBe(0)
    expect(p0.enough).toBe(false)
    expect(p0.before.group.n).toBe(12)
    // 4 more days: one quick re-entry in 4 days, calm otherwise
    const later = []
    for (let d = 12; d < 16; d++) {
      later.push(trip({ d, at: 0, gross: 1000 }), trip({ d, at: 30, gross: -2000 }), trip({ d, at: 60, gross: 800 }))
      if (d === 13) later.push(trip({ d, at: 33, gross: -500 }))
    }
    const all = [...trips, ...later]
    const p = progressSince(adoption, all, proven(all))
    expect(p.after.complete).toBe(13)
    expect(p.after.inside).toBe(1)
    expect(p.after.days).toBe(4)
    // owner correction 2026-11-23: 13 counted trades over 4 days is not enough to compare (needs 20 over 5)
    expect(p.enough).toBe(false)
    expect(p.need).toEqual({ trades: 20, days: 5 })
    expect(p.remaining).toEqual({ trades: 7, days: 1 })
    // the stored evidence is returned as stored, even if the history now holds other trades before the adoption
    const extraOld = trip({ d: 3, at: 34, gross: -100 })
    const p2 = progressSince(adoption, [...all, extraOld], proven([...all, extraOld]))
    expect(p2.before).toBe(adoption.evidence)
    expect(p2.beforeShare).toBeCloseTo(12 / 48)
  })

  it('provisional (same-second) trades never count', () => {
    const { trips, quick } = postLossHistory()
    const t = trips.map((x) => (x.tripKey === quick[0] ? { ...x, provisional: true } : x))
    const r = run(t, proven(t))
    expect(r.uncertain).toBe(1)
    expect(r.all.find((x) => x.key === 'post-loss-quick').uncertainKeys).toEqual([quick[0]])
  })
})

describe('Trading Intelligence V1 — financial review fixes', () => {
  it('H1: the post-loss pattern is the pause rule’s own test (a win in between does not end it)', () => {
    // each day: loss on MES 10:00–10:02, a WIN on ES closes 10:03, then an ES entry 10:04 (2 min after the losing close)
    const t = [], keys = []
    for (let d = 0; d < 12; d++) {
      t.push(trip({ d, at: 0, hold: 2, gross: -4000, sym: 'MESZ6' }))
      t.push(trip({ d, at: 1, hold: 2, gross: 1000, sym: 'ESZ6' }))
      const q = trip({ d, at: 4, gross: -2000, sym: 'ESZ6' }); t.push(q); keys.push(q.tripKey)
      t.push(trip({ d, at: 90, gross: 3000 }), trip({ d, at: 150, gross: 2000 }))
    }
    const f = run(t, proven(t)).all.find((x) => x.key === 'post-loss-quick')
    expect(f.tripKeys).toEqual(keys)
  })

  it('H1: the losing-run pattern needs the run AND the pause window (an entry hours later is not in it)', () => {
    const t = [], quick = []
    for (let d = 0; d < 12; d++) {
      t.push(trip({ d, at: 0, gross: -1000 }), trip({ d, at: 5, gross: -1000 }))
      const q = trip({ d, at: 10, gross: -500 }); t.push(q); quick.push(q.tripKey) // 3 min after the 2nd loss closed
      t.push(trip({ d, at: 200, gross: 800 })) // hours later, still after the run: NOT in the pattern
    }
    const f = run(t, proven(t)).all.find((x) => x.key === 'losing-run')
    expect(f.tripKeys).toEqual(quick)
    expect(f.title).toBe('New positions within 15 min after 2+ losses in a row')
  })

  it('H2: the weakest window is shown only when it repeated, and says it was picked as the lowest', () => {
    const { trips } = postLossHistory()
    const r = run(trips, proven(trips))
    const w = r.all.find((x) => x.key === 'time-window')
    expect(w.pickedLowestOf).toBeGreaterThanOrEqual(2)
    if (w.status === 'notable') expect(w.strength.level).toBe('repeated')
    // over only 4 days nothing "lowest of" can be notable
    const few = postLossHistory({ days: 6 })
    const w2 = run(few.trips, proven(few.trips)).all.find((x) => x.key === 'time-window')
    expect(w2.status).not.toBe('notable')
    // re-check N1: lower than the rest overall, but not in the newer trades -> demoted, and marked so (the UI then never
    // calls it "no weaker result")
    const t = []
    for (let d = 0; d < 12; d++) t.push(trip({ d, at: 0, gross: d < 6 ? -5000 : 2000 }), trip({ d, at: 90, gross: 1000 }), trip({ d, at: 150, gross: 1000 }))
    const w3 = run(t, proven(t)).all.find((x) => x.key === 'time-window')
    expect(w3.group.avgCents).toBeLessThan(w3.rest.avgCents)
    expect(w3.status).toBe('checked')
    expect(w3.notRepeated).toBe(true)
  })

  it('M1: "repeated" needs a real sample in each half, never one trade', () => {
    // the quick re-entries sit mostly in the older half
    const t = []
    for (let d = 0; d < 18; d++) {
      t.push(trip({ d, at: 0, gross: 5000 }), trip({ d, at: 30, gross: -4000 }), trip({ d, at: 90, gross: 2500 }))
      if (d < 11 || d === 17) t.push(trip({ d, at: 33, gross: -3000 })) // 12 in all; the newer half holds only 4 of them
    }
    const f = run(t, proven(t)).all.find((x) => x.key === 'post-loss-quick')
    expect(f.status).toBe('notable')
    expect(f.strength.level).toBe('observed')
  })

  it('M5: a rest entry that leans on an unproven trade is not counted either', () => {
    const { trips, quick } = postLossHistory()
    // day 0's 10:03 re-entry (a losing close) is not export-boundary confirmed: it is an uncertain member of the pattern, and
    // the 11:00 entry of day 0 — "not in the pattern" only because that unproven loss closed 55 min earlier — is not counted
    const r = run(trips, proven(trips, { [quick[0]]: 'check' }))
    const f = r.all.find((x) => x.key === 'post-loss-quick')
    expect(f.uncertainKeys).toEqual([quick[0]])
    expect(f.uncertainRest).toBe(1)
    expect(f.restKeys).not.toContain(trips[3].tripKey)
  })

  it('the after side needs BOTH floors, inclusive: 20 counted trades over 5 distinct trading days', () => {
    expect(FINDINGS.progressMin).toBe(20)
    expect(FINDINGS.progressDays).toBe(5)
    const adoption = { id: 'fa-x', at: BASE - DAY, account: 'EVAL-A', finding: 'post-loss-quick', evidence: { group: { n: 10 }, rest: { n: 30 } } }
    // calm entries spread over the given days (2 h apart, all wins: never in the pattern)
    const calm = (perDay) => perDay.flatMap((n, d) => Array.from({ length: n }, (_, i) => trip({ d, at: i * 120, gross: 500 })))
    const at = (perDay) => { const t = calm(perDay); return progressSince(adoption, t, proven(t)) }
    const p19 = at([4, 4, 4, 4, 3]) // 19 trades, 5 days
    expect([p19.after.complete, p19.after.days, p19.enough]).toEqual([19, 5, false])
    expect(p19.remaining).toEqual({ trades: 1, days: 0 })
    const p20d4 = at([5, 5, 5, 5]) // 20 trades, 4 days
    expect([p20d4.after.complete, p20d4.after.days, p20d4.enough]).toEqual([20, 4, false])
    expect(p20d4.remaining).toEqual({ trades: 0, days: 1 })
    const p20 = at([4, 4, 4, 4, 4]) // exactly 20 trades over exactly 5 days
    expect([p20.after.complete, p20.after.days, p20.enough]).toEqual([20, 5, true])
    expect(p20.remaining).toEqual({ trades: 0, days: 0 })
    // a day whose only trades are NOT counted (evidence incomplete) never counts as a trading day
    const t = calm([5, 5, 5, 5, 2])
    const day5 = t.slice(20).map((x) => x.tripKey)
    const pU = progressSince(adoption, t, proven(t, Object.fromEntries(day5.map((k) => [k, 'check']))))
    expect([pU.after.complete, pU.after.days, pU.enough]).toEqual([20, 4, false])
    expect(pU.after.uncertain).toBe(2)
  })

  it('M2: progress keeps the contract filter it was adopted under', () => {
    const t = []
    for (let d = 0; d < 4; d++) {
      t.push(trip({ d, at: 30, gross: -4000, sym: 'ESZ6' }), trip({ d, at: 33, gross: -100, sym: 'ESZ6' }), trip({ d, at: 90, gross: 100, sym: 'MESZ6' }), trip({ d, at: 120, gross: 100, sym: 'MESZ6' }))
    }
    const adoption = { id: 'fa-x', at: BASE - DAY, account: 'EVAL-A', finding: 'post-loss-quick', filters: { root: 'ES' }, evidence: { group: { n: 1 }, rest: { n: 1 } } }
    const p = progressSince(adoption, t, proven(t))
    expect(p.after.entries).toBe(8) // ES only
    expect(p.after.inside).toBe(4)
  })
})
