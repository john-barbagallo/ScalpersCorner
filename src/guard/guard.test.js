// DISCIPLINE GUARD V1 — synthetic scenarios (invented fill ids and prices in the Tradovate Performance format; never a
// real account). Entries come from the Lab's own reconstruction (deriveLab), never from CSV rows.
import { describe, it, expect } from 'vitest'
import { emptyState } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { toCsv, row, importText } from '../test/fixtures/review/fixtures.js'
import { PRESET_RULES, OFF_RULES, rulesError, weakenings, describeRules, anyOn } from './rules.js'
import { entryEvents, features, guardReview, versionsInScope, rulesInForce } from './detect.js'
import { startPause, pauseState, endEarly, nextRoll, pauseError } from './pause.js'
import { guardKey, guardRecord, readGuard, guardSection, guardDigest, readGuardSection, planGuardRestore, applyGuardRestore, prunePauses, PAUSES_MAX, newGuardId } from './guardStore.js'

// one round trip: n -> fill ids 91000000nnn1 / nnn2; times 'HH:MM:SS' ET on 03/06/2026 unless `day`
const PT = { ESH6: 50, MESH6: 5, NQH6: 20 }
function trip(n, { sym = 'ESH6', long = true, qty = 1, at, out, ep = 5000, xp = 5001, day = '03/06/2026', inId, outId }) {
  const a = inId || `91000000${String(n).padStart(3, '0')}1`, b = outId || `91000000${String(n).padStart(3, '0')}2`
  const pnl = (long ? xp - ep : ep - xp) * qty * PT[sym]
  const money = pnl < 0 ? `$(${Math.abs(pnl).toFixed(2)})` : `$${pnl.toFixed(2)}`
  return long
    ? row({ sym, buy: a, sell: b, qty, bp: ep.toFixed(2), sp: xp.toFixed(2), pnl: money, bt: `${day} ${at}`, st: `${day} ${out}` })
    : row({ sym, buy: b, sell: a, qty, bp: xp.toFixed(2), sp: ep.toFixed(2), pnl: money, bt: `${day} ${out}`, st: `${day} ${at}` })
}
const labOf = (rows, opts = {}) => deriveLab(importText(emptyState(), toCsv(rows), opts).state)
const proven = (lab, except = {}) => new Map(lab.trips.map((t) => [t.tripKey, { status: except[t.tripKey] || (t.provisional ? 'provisional' : 'proven') }]))
const review = (rows, rules = PRESET_RULES, extra = {}) => { const lab = labOf(rows); return { lab, r: guardReview(lab.trips, proven(lab), { rules, ...extra }) } }
const RULES = (patch) => ({ ...PRESET_RULES, ...patch })

describe('rules', () => {
  it('presets are valid, illustrative and every rule can be read: what it counts and when it resets', () => {
    expect(rulesError(PRESET_RULES)).toBeNull()
    expect(rulesError(OFF_RULES)).toBeNull()
    expect(anyOn(OFF_RULES)).toBe(false)
    const d = describeRules(PRESET_RULES)
    expect(d.map((x) => x.key)).toEqual(['gap', 'window', 'loss', 'streak'])
    for (const x of d) { expect(x.counts.length).toBeGreaterThan(20); expect(x.resets.length).toBeGreaterThan(20) }
    expect(d[0].counts).toMatch(/Adding contracts, partial exits, stop or bracket changes and closing are not new positions/)
    expect(d[2].counts).toMatch(/before fees \(gross/)
  })
  it('out-of-range or unknown fields are refused', () => {
    expect(rulesError(RULES({ gap: { on: true, sec: 5 } }))).toMatch(/10 seconds/)
    expect(rulesError(RULES({ window: { on: true, min: 3, max: 2 } }))).toMatch(/1 or 5 minutes/)
    expect(rulesError({ ...PRESET_RULES, lockAccount: true })).toMatch(/unknown fields/)
  })
  it('a weaker rule is named (needs confirmation); a stricter one is not', () => {
    expect(weakenings(PRESET_RULES, RULES({ loss: { on: true, min: 10 } }))).toEqual([])
    expect(weakenings(PRESET_RULES, RULES({ loss: { on: true, min: 2 } }))).toEqual(['pause after a loss shortened to 2 min'])
    expect(weakenings(PRESET_RULES, RULES({ gap: { on: false, sec: 60 } }))).toEqual(['time between new positions turned off'])
    expect(weakenings(PRESET_RULES, RULES({ scope: 'contract' }))).toEqual(['measured per contract instead of across the whole account'])
    expect(weakenings(OFF_RULES, PRESET_RULES)).toEqual([])
  })
})

describe('entries = reconstructed position openings, never CSV rows', () => {
  it('two trades 30 seconds apart: the second is inside a 60 s gap rule', () => {
    const { r } = review([trip(1, { at: '10:00:00', out: '10:00:10' }), trip(2, { at: '10:00:30', out: '10:01:00' })])
    expect(r.entries).toBe(2)
    expect(r.whatIf.gap).toMatchObject({ n: 1, uncertain: 0 })
  })
  it('two trades six minutes apart: no rule is reached', () => {
    const { r } = review([trip(1, { at: '10:00:00', out: '10:00:10' }), trip(2, { at: '10:06:00', out: '10:07:00' })])
    expect(r.whatIf.gap.n + r.whatIf.window.n + r.whatIf.loss.n + r.whatIf.streak.n).toBe(0)
  })
  it('one order split across fills (two buy fills in the same second, one exit) = ONE entry', () => {
    const { r } = review([
      row({ buy: '910000000011', sell: '910000000013', qty: 1, bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '03/06/2026 10:00:00', st: '03/06/2026 10:01:00' }),
      row({ buy: '910000000012', sell: '910000000013', qty: 1, bp: '5000.25', sp: '5001.00', pnl: '$37.50', bt: '03/06/2026 10:00:00', st: '03/06/2026 10:01:00' }),
    ])
    expect(r.entries).toBe(1)
    expect(r.why).toEqual({})
    expect(r.whatIf.gap.n + r.whatIf.window.n).toBe(0)
  })
  it('a scale-in is part of the open position; flat in between makes a new, independent entry', () => {
    const scale = review([
      row({ buy: '910000000101', sell: '910000000103', qty: 1, bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: '03/06/2026 10:00:00', st: '03/06/2026 10:03:00' }),
      row({ buy: '910000000102', sell: '910000000103', qty: 1, bp: '5001.00', sp: '5002.00', pnl: '$50.00', bt: '03/06/2026 10:00:40', st: '03/06/2026 10:03:00' }),
    ])
    expect(scale.r.entries).toBe(1)
    expect(scale.r.whatIf.gap.n).toBe(0)
    const indep = review([trip(1, { at: '10:00:00', out: '10:00:20' }), trip(2, { at: '10:00:40', out: '10:03:00' })])
    expect(indep.r.entries).toBe(2)
    expect(indep.r.whatIf.gap.n).toBe(1)
  })
  it('a reversal: the losing short closes and the long opens on the same fill — a post-loss entry at 0 min, not "order unknown"', () => {
    const { r } = review([
      row({ buy: '910000000202', sell: '910000000201', qty: 1, bp: '5002.00', sp: '5000.00', pnl: '$(100.00)', bt: '03/06/2026 10:02:00', st: '03/06/2026 10:00:00' }),
      row({ buy: '910000000202', sell: '910000000203', qty: 1, bp: '5002.00', sp: '5004.00', pnl: '$100.00', bt: '03/06/2026 10:02:00', st: '03/06/2026 10:05:00' }),
    ])
    expect(r.entries).toBe(2)
    const long = [...r.byKey.values()].find((x) => x.e.reversalIn)
    expect(long.f.lastClosed.grossCents).toBe(-10000)
    expect(long.f.minAfterClose).toBe(0)
    expect(long.f.closeTie).toBe(false)
    expect(r.whatIf.loss).toMatchObject({ n: 1, uncertain: 0 })
  })
  it('duplicate and overlapping imports never add entries', () => {
    const rows = [trip(1, { at: '10:00:00', out: '10:00:10' }), trip(2, { at: '10:00:30', out: '10:01:00' })]
    let s = importText(emptyState(), toCsv(rows)).state
    s = importText(s, toCsv(rows), { fileName: 'again.csv' }).state
    s = importText(s, toCsv([rows[1], trip(3, { at: '10:20:00', out: '10:21:00' })]), { fileName: 'wider.csv' }).state
    const lab = deriveLab(s)
    const r = guardReview(lab.trips, proven(lab), { rules: PRESET_RULES })
    expect(r.entries).toBe(3)
    expect(r.whatIf.gap.n).toBe(1)
  })
})

describe('post-loss: the trade that actually CLOSED before the entry', () => {
  it('a new entry 2 minutes after a losing exit is inside a 5-minute pause (gross loss)', () => {
    const { r } = review([trip(1, { at: '10:00:00', out: '10:00:30', xp: 4999 }), trip(2, { at: '10:02:30', out: '10:03:00' })])
    expect(r.whatIf.loss).toMatchObject({ n: 1, uncertain: 0, grossCents: 5000 })
    expect(r.afterLoss.buckets.find((b) => b.key === 'u5')).toMatchObject({ n: 1, wins: 1 })
  })
  it('an entry BEFORE the earlier loss closed is not after a loss (overlapping; said apart)', () => {
    const { r } = review([
      trip(1, { at: '10:00:00', out: '10:05:00', xp: 4999 }),
      trip(2, { sym: 'MESH6', at: '10:03:00', out: '10:04:00' }),
    ])
    expect(r.whatIf.loss.n).toBe(0)
    expect(r.overlapping).toBe(1)
    expect(r.afterLoss.n).toBe(0)
  })
  it('two losses in a row, then an entry 10 minutes later: inside the 15-min run pause, outside the 5-min loss pause', () => {
    const { r } = review([
      trip(1, { at: '10:00:00', out: '10:01:00', xp: 4999 }), trip(2, { at: '10:03:00', out: '10:04:00', xp: 4999 }),
      trip(3, { at: '10:14:00', out: '10:15:00', xp: 5002 }),
    ])
    expect(r.whatIf.streak).toMatchObject({ n: 1, grossCents: 10000 })
    expect(r.whatIf.loss.n).toBe(1) // trade 2 entered 2 min after trade 1's loss
    expect(r.afterRun).toMatchObject({ run: 2, n: 1 })
  })
  it('a scratch (exactly 0) is not a loss and ends a losing run', () => {
    const { r } = review([
      trip(1, { at: '10:00:00', out: '10:01:00', xp: 4999 }), trip(2, { at: '10:03:00', out: '10:04:00', xp: 5000 }),
      trip(3, { at: '10:05:00', out: '10:06:00' }),
    ])
    expect(r.whatIf.loss.n).toBe(2) // the scratch's entry (2 min) and the next entry (4 min after the loss): a scratch does not end the pause
    expect(r.whatIf.streak.n).toBe(0)
  })
  it('review M2: a later win on another contract does not end the pause after a loss (account scope)', () => {
    const { r } = review([
      trip(1, { sym: 'MESH6', at: '09:58:00', out: '10:00:00', xp: 4999 }),
      trip(2, { at: '09:59:00', out: '10:00:30', xp: 5002 }),
      trip(3, { sym: 'MESH6', at: '10:01:00', out: '10:02:00' }),
    ])
    expect(r.whatIf.loss.keys).toEqual([r.byKey.size && [...r.byKey.values()].find((x) => x.e.entryMs === Date.parse('2026-03-06T15:01:00Z')).e.tripKey])
  })
  it('review M1: a re-entry in the same second as a loss on ANOTHER contract stays in the post-loss figures, uncertain', () => {
    const { r } = review([
      trip(1, { sym: 'MESH6', at: '09:58:00', out: '10:00:00', xp: 4999 }),
      trip(2, { at: '10:00:00', out: '10:01:00' }),
    ])
    expect(r.afterLoss).toMatchObject({ n: 1, uncertain: 1 })
    expect(r.whatIf.loss).toMatchObject({ n: 1, uncertain: 1 })
  })
  it('verification L6: a loss and a win closing in the same second never hide the post-loss entry (kept, uncertain)', () => {
    const { r } = review([
      trip(1, { sym: 'MESH6', at: '09:58:00', out: '10:00:00', xp: 4999 }),
      trip(2, { sym: 'NQH6', at: '09:59:00', out: '10:00:00', xp: 5002 }),
      trip(3, { at: '10:00:00', out: '10:01:00' }),
    ])
    expect(r.afterLoss).toMatchObject({ n: 1, uncertain: 1 })
  })
  it('review L1: a loss held across the 18:00 ET roll still precedes an entry just after it', () => {
    const { r } = review([trip(1, { at: '17:55:00', out: '18:02:00', xp: 4999 }), trip(2, { at: '18:03:00', out: '18:04:00' })])
    expect(r.whatIf.loss.n).toBe(1)
  })
  it('the trading day rolls at 18:00 ET: a loss at 17:59 does not reach an entry at 18:01', () => {
    const { r } = review([trip(1, { at: '17:58:00', out: '17:59:00', xp: 4999 }), trip(2, { at: '18:01:00', out: '18:02:00' })])
    expect(r.whatIf.loss.n).toBe(0)
    expect(r.whatIf.gap.n).toBe(0)
  })
})

describe('scope, accounts, ambiguity and evidence', () => {
  it('cross-contract trading on one account: inside the gap rule account-wide, not per contract', () => {
    const rows = [trip(1, { at: '10:00:00', out: '10:00:10' }), trip(2, { sym: 'MESH6', at: '10:00:20', out: '10:00:50' })]
    expect(review(rows).r.whatIf.gap.n).toBe(1)
    expect(review(rows, RULES({ scope: 'contract' })).r.whatIf.gap.n).toBe(0)
  })
  it('separate evaluations / accounts are never combined', () => {
    let s = importText(emptyState(), toCsv([trip(1, { at: '10:00:00', out: '10:00:10', xp: 4999 })]), { accountLabel: 'Eval A' }).state
    s = importText(s, toCsv([trip(2, { at: '10:00:30', out: '10:01:00' })]), { accountLabel: 'Eval B', fileName: 'b.csv' }).state
    const lab = deriveLab(s)
    const r = guardReview(lab.trips, proven(lab), { rules: PRESET_RULES })
    expect(r.entries).toBe(2)
    expect(r.accounts).toEqual(['Eval A', 'Eval B'])
    expect(r.whatIf.gap.n + r.whatIf.loss.n).toBe(0)
    expect(guardReview(lab.trips, proven(lab), { rules: PRESET_RULES, account: 'Eval B' }).entries).toBe(1)
  })
  it('same-second entries on two contracts: inside the gap rule but UNCERTAIN (the order is not proven)', () => {
    const { r } = review([trip(1, { at: '10:00:00', out: '10:00:10' }), trip(2, { sym: 'MESH6', at: '10:00:00', out: '10:00:40' })])
    expect(r.whatIf.gap).toMatchObject({ n: 1, uncertain: 1 })
    expect(r.sameSecond).toBeGreaterThan(0)
  })
  it('provisional fills (same-second opposite sides) make the entry uncertain, never dropped', () => {
    const { r } = review([
      row({ buy: '910000000301', sell: '910000000302', qty: 1, bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '03/06/2026 10:00:00', st: '03/06/2026 10:00:00' }),
      trip(4, { at: '10:00:30', out: '10:01:00' }),
    ])
    expect(r.entries).toBe(2)
    expect(r.why['same-second']).toBe(1)
    expect(r.whatIf.gap).toMatchObject({ n: 1, uncertain: 1 })
  })
  it('incomplete export coverage: unconfirmed boundaries are uncertain; no status known -> every entry uncertain', () => {
    const lab = labOf([trip(1, { at: '10:00:00', out: '10:00:10' }), trip(2, { at: '10:00:30', out: '10:01:00' })])
    const r = guardReview(lab.trips, proven(lab, { [lab.trips[1].tripKey]: 'check' }), { rules: PRESET_RULES })
    expect(r).toMatchObject({ entries: 2, complete: 1, uncertain: 1 })
    expect(r.whatIf.gap.uncertain).toBe(1)
    const none = guardReview(lab.trips, null, { rules: PRESET_RULES })
    expect(none).toMatchObject({ complete: 0, uncertain: 2 })
    expect(none.why['status-unknown']).toBe(2)
  })
  it('review L5: contract scope never merges two unrecognised symbols', () => {
    const ev = entryEvents([{ tripKey: 'a', accountLabel: 'A', symbol: 'FOO', entryMs: 1, exitMs: 2, entryTradingDay: 'd', tradingDay: 'd' }, { tripKey: 'b', accountLabel: 'A', symbol: 'BAR', entryMs: 3, exitMs: 4, entryTradingDay: 'd', tradingDay: 'd' }], null)
    expect(features(ev, 'contract').get('b').prev).toBeNull()
  })
  it('the rolling window counts new positions in any 5 minutes, this one included', () => {
    const rows = [0, 1, 2, 3].map((i) => trip(10 + i, { at: `10:0${i}:00`, out: `10:0${i}:30` }))
    const { r } = review(rows, RULES({ gap: { on: false, sec: 60 }, window: { on: true, min: 5, max: 3 } }))
    expect(r.whatIf.window.n).toBe(1)
  })
})

describe('what-if (today’s rules) versus adherence (rules saved BEFORE the entry)', () => {
  const rows = [
    trip(1, { at: '10:00:00', out: '10:00:10' }), trip(2, { at: '10:00:45', out: '10:01:00' }), // 45 s gap at 10:00:45
    trip(3, { at: '11:30:00', out: '11:30:10' }), trip(4, { at: '11:30:45', out: '11:31:00' }), // 45 s gap at 11:30:45
  ]
  const lab = labOf(rows)
  const at = (hms) => Date.parse(`2026-03-06T${hms}-05:00`)
  it('a rule created after the trades: what-if counts them, adherence calls none of them outside a rule', () => {
    const versions = [{ id: 'gv-later01', at: at('16:00:00'), h: 'h-primary', e: null, rules: PRESET_RULES, weakened: [] }]
    const scoped = versionsInScope(versions, { historyId: 'h-primary' })
    const r = guardReview(lab.trips, proven(lab), { rules: PRESET_RULES, rulesAt: (ms) => rulesInForce(scoped, ms) })
    expect(r.whatIf.gap.n).toBe(2)
    expect(r.adherence).toMatchObject({ checked: 0, beforeAny: 4 })
    expect(r.adherence.outside.gap.n).toBe(0)
  })
  it('a rule edited during the session: each entry is judged by the version in force when it was made', () => {
    const versions = [
      { id: 'gv-first01', at: at('09:00:00'), h: 'h-primary', e: null, rules: PRESET_RULES, weakened: [] },
      { id: 'gv-secnd01', at: at('11:00:00'), h: 'h-primary', e: null, rules: RULES({ gap: { on: true, sec: 30 } }), weakened: ['time between new positions shortened to 30 s'] },
    ]
    const scoped = versionsInScope(versions, { historyId: 'h-primary' })
    const r = guardReview(lab.trips, proven(lab), { rules: RULES({ gap: { on: true, sec: 30 } }), rulesAt: (ms) => rulesInForce(scoped, ms) })
    expect(r.whatIf.gap.n).toBe(0)
    expect(r.adherence.checked).toBe(4)
    expect(r.adherence.outside.gap.n).toBe(1)
    expect(r.adherence.outside.gap.keys).toEqual([lab.trips[1].tripKey])
  })
  it('review M3: entries made while the saved rules were all OFF are said so, never "before any rule"', () => {
    const versions = [
      { id: 'gv-on000001', at: at('09:00:00'), h: 'h-primary', e: null, rules: PRESET_RULES, weakened: [] },
      { id: 'gv-off00001', at: at('09:30:00'), h: 'h-primary', e: null, rules: OFF_RULES, weakened: ['time between new positions turned off'] },
    ]
    const scoped = versionsInScope(versions, { historyId: 'h-primary' })
    const r = guardReview(lab.trips, proven(lab), { rules: PRESET_RULES, rulesAt: (ms) => rulesInForce(scoped, ms) })
    expect(r.adherence).toMatchObject({ checked: 0, beforeAny: 0, whileOff: 4 })
  })
  it('another history’s versions are never used', () => {
    const versions = [{ id: 'gv-other01', at: at('09:00:00'), h: 'h-other', e: null, rules: PRESET_RULES, weakened: [] }]
    expect(versionsInScope(versions, { historyId: 'h-primary' })).toEqual([])
  })
})

describe('voluntary pause', () => {
  const now = Date.parse('2026-03-06T15:00:00Z')
  const scope = { historyId: 'h-primary' }
  it('persisted start/end instants: a reload keeps the remaining time; navigation cannot reset it', () => {
    const { pause } = startPause('loss', { minutes: 5, now, id: 'gp-test001', h: 'h-primary' })
    expect(pause).toMatchObject({ source: 'user-reported', endAt: now + 300000 })
    const g = readGuard(guardRecord({ versions: [], pauses: [pause] }))
    expect(g.invalid).toBe(false)
    expect(pauseState(g.pauses, now + 120000, scope)).toMatchObject({ remainingMs: 180000, clockBehind: false })
    expect(pauseState(g.pauses, now + 300000, scope).active).toBeNull()
    expect(pauseState(g.pauses, now + 300000, scope).lastEnded.id).toBe('gp-test001')
    expect(pauseState(g.pauses, now, { historyId: 'h-other' }).active).toBeNull()
  })
  it('a device clock moved back is said, and the pause stays (never silently cleared)', () => {
    const { pause } = startPause('pause', { minutes: 10, now, id: 'gp-test002', h: 'h-primary' })
    const st = pauseState([pause], now - 3600000, scope)
    expect(st.active.id).toBe('gp-test002')
    expect(st).toMatchObject({ clockBehind: true, remainingMs: null })
  })
  it('ending early needs a confirmation and keeps the record', () => {
    const { pause } = startPause('pause', { minutes: 10, now, id: 'gp-test003', h: 'h-primary' })
    expect(endEarly(pause, { now: now + 1000, confirmed: false }).error).toMatch(/confirmation/)
    const q = endEarly(pause, { now: now + 1000, confirmed: true }).pause
    expect(q.endedAt).toBe(now + 1000)
    expect(pauseState([q], now + 2000, scope).active).toBeNull()
  })
  it('stop for the day lasts until the next 18:00 ET roll (DST-safe)', () => {
    expect(new Date(nextRoll(Date.parse('2026-03-06T20:00:00Z'))).toISOString()).toBe('2026-03-06T23:00:00.000Z')
    expect(new Date(nextRoll(Date.parse('2026-03-08T12:00:00Z'))).toISOString()).toBe('2026-03-08T22:00:00.000Z')
    const { pause } = startPause('stop-day', { now, id: 'gp-test004' })
    expect(pause.minutes).toBeNull()
    expect(pauseError(pause)).toBeNull()
  })
  it('out-of-range minutes are refused', () => {
    expect(startPause('pause', { minutes: 0, now, id: 'gp-test005' }).error).toBeTruthy()
    expect(startPause('pause', { minutes: 481, now, id: 'gp-test006' }).error).toBeTruthy()
  })
})

describe('store, backup and restore', () => {
  const scope = 'u-' + 'a'.repeat(32)
  const v = { id: 'gv-abc1234', at: 1772800000000, h: 'h-primary', e: null, rules: PRESET_RULES, weakened: [] }
  const p = startPause('pause', { minutes: 5, now: 1772800000000, id: 'gp-abc1234', h: 'h-primary' }).pause
  it('the key is per sign-in; an altered record is unreadable and reported', () => {
    expect(guardKey(scope)).toBe(`tc-guard-${scope}`)
    expect(guardKey('nope')).toBeNull()
    const raw = guardRecord({ versions: [v], pauses: [p] })
    expect(readGuard(raw)).toMatchObject({ invalid: false })
    expect(readGuard(raw.replace('"sec":60', '"sec":61')).invalid).toBe(true)
    expect(readGuard('{').invalid).toBe(true)
    expect(readGuard(null)).toEqual({ versions: [], pauses: [], invalid: false })
  })
  it('the backup section round-trips with its digest; restore is additive and never overwrites this device', () => {
    const sec = guardSection({ versions: [v], pauses: [p] }, scope)
    expect(guardDigest(sec)).toMatch(/^[0-9a-f]{64}$/)
    const back = readGuardSection(JSON.parse(JSON.stringify(sec)))
    expect(back.owner).toBe(scope)
    const plan = planGuardRestore({ versions: [], pauses: [], invalid: false }, back, { scope })
    expect(plan).toMatchObject({ status: 'ok', same: 0 })
    expect(applyGuardRestore({ versions: [], pauses: [] }, plan)).toEqual({ versions: [v], pauses: [p] })
    const again = planGuardRestore({ versions: [v], pauses: [p], invalid: false }, back, { scope })
    expect(again).toMatchObject({ status: 'ok', same: 2, addV: [], addP: [] })
    const changed = planGuardRestore({ versions: [{ ...v, at: v.at + 1 }], pauses: [], invalid: false }, back, { scope })
    expect(changed.kept).toEqual(['gv-abc1234'])
    expect(planGuardRestore({ versions: [], pauses: [], invalid: false }, back, { scope: 'u-' + 'b'.repeat(32) }).status).toBe('other-user')
    expect(planGuardRestore({ versions: [], pauses: [], invalid: true }, back, { scope }).status).toBe('local-unreadable')
  })
  it('pruning drops only the oldest ENDED pauses', () => {
    const many = Array.from({ length: PAUSES_MAX + 3 }, (_, i) => ({ ...p, id: `gp-x${String(i).padStart(5, '0')}`, startAt: 1e12 + i * 1e6, endAt: 1e12 + i * 1e6 + 6e4 }))
    const out = prunePauses(many, 1e12 + (PAUSES_MAX + 3) * 1e6)
    expect(out).toHaveLength(PAUSES_MAX)
    expect(out[0].id).toBe('gp-x00003')
  })
  it('ids are well formed', () => {
    expect(newGuardId('gv')).toMatch(/^gv-[0-9a-z]{6,40}$/)
  })
})

describe('features are rule-independent and deterministic', () => {
  it('the same trips in a different order give the same features', () => {
    const lab = labOf([trip(1, { at: '10:00:00', out: '10:00:10', xp: 4999 }), trip(2, { at: '10:01:00', out: '10:02:00' })])
    const a = features(entryEvents(lab.trips, proven(lab)), 'account')
    const b = features(entryEvents([...lab.trips].reverse(), proven(lab)), 'account')
    for (const [k, f] of a) expect(b.get(k).minAfterClose).toBe(f.minAfterClose)
  })
})
