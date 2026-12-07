// 2026-11-13 CSV-assisted counts: the count-resolution model (session/countSources.js) and the limit audit
// (session/limitAudit.js). Synthetic data only.
import { describe, it, expect } from 'vitest'
import { countIntegrity, csvCountOffer } from './countSources.js'
import { readAudit, auditRecord, restrictionState, validateCorrection, adoptedFrom, AUDIT_MAX_EVENTS } from './limitAudit.js'
import { disciplineState } from './discipline.js'
import { sessionCheck } from './check.js'

const LIMITS = { maxTrades: 3, maxLosses: 2 }

describe('countIntegrity', () => {
  it('11 trades / 21 losing is impossible under one definition (the production observation)', () => {
    expect(countIntegrity({ trades: 11, losses: 21 })).toEqual({ valid: false, problem: 'losses-exceed-trades' })
  })
  it('losing <= trades is valid; one missing stays explicitly incomplete (never 0)', () => {
    expect(countIntegrity({ trades: 2, losses: 2 }).valid).toBe(true)
    expect(countIntegrity({ trades: 2, losses: null })).toEqual({ valid: true, problem: 'incomplete' })
    expect(countIntegrity({ trades: null, losses: null })).toEqual({ valid: true, problem: null })
  })
  it('a non-whole or negative count is not accepted', () => {
    expect(countIntegrity({ trades: 1.5, losses: 0 }).problem).toBe('not-whole')
    expect(countIntegrity({ trades: -1, losses: 0 }).problem).toBe('not-whole')
  })
})

describe('csvCountOffer', () => {
  const csv = { trades: 2, losersGross: 0, breakEvenGross: 0, provisional: 0, accounts: 1, unproven: 0, grossCents: 130000, byAccount: { 'Sim Eval 3': 2 }, feesEntered: 0 }
  it('no CSV row, or no trades in it -> nothing offered (a CSV is never proof of zero trades)', () => {
    expect(csvCountOffer({ csv: null })).toBeNull()
    expect(csvCountOffer({ csv: { ...csv, trades: 0, provisional: 0 } })).toBeNull()
  })
  it('missing count -> adopt; the losing count needs confirmation (gross is before fees)', () => {
    const o = csvCountOffer({ csv, self: {} })
    expect(o.tradesAction).toBe('adopt')
    expect(o.adoptTrades).toBe(2)
    expect(o.lossesAction).toBe('after-trades') // trades first: losing <= trades
    expect(o.adoptLosses).toBeNull()
    const t = csvCountOffer({ csv, self: { trades: 2 } })
    expect(t.lossesAction).toBe('confirm')
    expect(t.adoptLosses).toBe(0)
    expect(o.coverage).toBe('complete')
    expect(o.accounts).toEqual([{ label: 'Sim Eval 3', trips: 2 }])
  })
  it("2 CSV round trips vs the owner's 11: the CSV is fewer, the 11 is kept (never lowered)", () => {
    const o = csvCountOffer({ csv, self: { trades: 11, losses: 21 } })
    expect(o.tradesAction).toBe('fewer')
    expect(o.adoptTrades).toBeNull()
    expect(o.adoptLosses).toBeNull()
  })
  it('a lower count is raised to what the CSV shows; open positions at the end of the file count as trades taken', () => {
    const o = csvCountOffer({ csv: { ...csv, provisional: 1 }, self: { trades: 1, losses: 0 } })
    expect(o.tradesSeen).toBe(3)
    expect(o.tradesAction).toBe('raise')
    expect(o.adoptTrades).toBe(3)
    expect(o.coverage).toBe('partial')
  })
  it('the losing offer never exceeds the trades; a higher losing count already entered is kept', () => {
    expect(csvCountOffer({ csv: { ...csv, losersGross: 1 }, self: { trades: 2, losses: 2 } }).lossesAction).toBe('more-recorded')
    expect(csvCountOffer({ csv: { ...csv, losersGross: 1 }, self: { trades: 2, losses: 0 } }).adoptLosses).toBe(1)
  })
  it('partial / overlapping exports: unproven trips are partial coverage; unknown when the CSV has no range', () => {
    expect(csvCountOffer({ csv: { ...csv, unproven: 2 } }).coverage).toBe('partial')
    const { unproven, ...noRange } = csv // eslint-disable-line no-unused-vars
    expect(csvCountOffer({ csv: noRange }).coverage).toBe('unknown')
  })
  it('supplied / estimated / unknown fees are named from the date fee state', () => {
    expect(csvCountOffer({ csv: { ...csv, fee: { state: 'estimated' } } }).feeState).toBe('estimated')
    expect(csvCountOffer({ csv: { ...csv, feesEntered: 1 } }).feeState).toBe('supplied')
    expect(csvCountOffer({ csv }).feeState).toBe('unknown')
  })
  it('during an open window the CSV is a snapshot (later trades are not in it)', () => {
    expect(csvCountOffer({ csv, windowOpen: true }).snapshot).toBe(true)
    expect(csvCountOffer({ csv, windowOpen: false }).snapshot).toBe(false)
  })
  it('several account labels are listed separately', () => {
    const o = csvCountOffer({ csv: { ...csv, trades: 3, accounts: 2, byAccount: { A: 1, B: 2 } } })
    expect(o.accounts.map((a) => a.label)).toEqual(['A', 'B'])
    expect(o.accountCount).toBe(2)
  })
})

describe('impossible counts never pass the check', () => {
  const gates = (lossPass) => ({ readiness: { pass: true }, volatility: { pass: true }, lossLimit: { pass: lossPass, detail: 'x' }, window: { pass: true } })
  const inputs = { readiness: { focus: 8, stress: 3, sleep: 8 }, vixBucket: 'NORMAL', atr: 10, atrBaseline: 10, countsSelfReported: true }
  it('below the limits but losing > trades -> INCOMPLETE (not pass), named', () => {
    const c = sessionCheck({ gates: gates(true) }, { ...inputs, countsInvalid: true })
    expect(c.gates.lossLimit.state).toBe('incomplete')
    expect(c.gates.lossLimit.text).toMatch(/more losing trades than trades taken/)
  })
  it('a count that breaches a limit still FAILS (invalid never softens a failure)', () => {
    expect(sessionCheck({ gates: gates(false) }, { ...inputs, countsInvalid: true }).gates.lossLimit.state).toBe('fail')
  })
  it('discipline: phase invalid below a limit (no +1), the limit still reads as the limit at 11 / 21', () => {
    const d = disciplineState({ self: { trades: 0, losses: 1 }, limits: LIMITS, invalid: true })
    expect(d.phase).toBe('invalid')
    expect(d.canRecord).toBe(false)
    const l = disciplineState({ self: { trades: 11, losses: 21 }, limits: LIMITS, invalid: true, latched: true })
    expect(l.phase).toBe('limit')
    expect(l.attention).toBe('invalid')
  })
})

describe('limit audit', () => {
  const D = '2026-11-13'
  const reached = { tradeDate: D, kind: 'reached', atMs: 1, trades: 11, losses: 21 }
  it('round-trips sealed; a tampered log is reported as invalid, never silently replaced', () => {
    const rec = auditRecord([], reached, D)
    expect(readAudit(JSON.stringify(rec)).events).toEqual([reached])
    const bad = { ...rec, events: [{ ...reached, trades: 0 }] }
    expect(readAudit(JSON.stringify(bad)).invalid).toBe(true)
    expect(readAudit('{').invalid).toBe(true)
  })
  it('keeps history across trade dates (90 days) and caps the count', () => {
    const old = { ...reached, tradeDate: '2026-07-01' }
    expect(auditRecord([old], reached, D).events).toEqual([reached])
    const many = Array.from({ length: AUDIT_MAX_EVENTS + 5 }, (_, i) => ({ ...reached, atMs: i }))
    expect(auditRecord(many, reached, D).events).toHaveLength(AUDIT_MAX_EVENTS)
  })
  it('restriction: ACTIVE with a latch; AWAITING CORRECTION with a correction against that latch; none without a latch', () => {
    const latch = { trades: 11, losses: 21 }
    expect(restrictionState({ latch, events: [reached], tradeDate: D }).state).toBe('active')
    const corr = { tradeDate: D, kind: 'correction', atMs: 2, trades: 11, losses: 21, corrected: { trades: 2, losses: 1 }, note: 'typed 21 instead of 1' }
    const r = restrictionState({ latch, events: [reached, corr], tradeDate: D })
    expect(r.state).toBe('corrected')
    expect(restrictionState({ latch, events: [reached], tradeDate: D, invalid: true }).state).toBe('awaiting-correction')
    expect(r.correction.corrected).toEqual({ trades: 2, losses: 1 })
    // a later, higher reading is a new limit: ACTIVE again
    expect(restrictionState({ latch: { trades: 12, losses: 21 }, events: [reached, corr], tradeDate: D }).state).toBe('active')
    expect(restrictionState({ latch: null, events: [reached], tradeDate: D }).state).toBeNull()
  })
  it('an earlier trade date with a limit reached is HISTORY (with its correction); an undone one is not', () => {
    const y = '2026-11-12'
    const r = restrictionState({ latch: null, events: [{ ...reached, tradeDate: y }, { tradeDate: y, kind: 'correction', atMs: 3, trades: 11, losses: 21, corrected: { trades: 2, losses: 1 }, note: 'typed 21 instead of 1' }], tradeDate: D })
    expect(r.history).toHaveLength(1)
    expect(r.history[0].correction.trades).toBe(2)
    const u = restrictionState({ latch: null, events: [{ ...reached, tradeDate: y }, { tradeDate: y, kind: 'undone', atMs: 2, trades: 3, losses: 0 }], tradeDate: D })
    expect(u.history).toHaveLength(0)
  })
  it('validateCorrection: whole counts, losing <= trades, a real change, an explanation and the acknowledgement', () => {
    const latch = { trades: 11, losses: 21 }
    const ok = { trades: '2', losses: '1', note: 'typed 21 instead of 1', acknowledged: true }
    expect(validateCorrection(ok, latch)).toMatchObject({ ok: true, corrected: { trades: 2, losses: 1 } })
    expect(validateCorrection({ ...ok, losses: '3' }, latch).why).toBe('losses-exceed-trades')
    expect(validateCorrection({ ...ok, trades: '11', losses: '21' }, latch).why).toBe('losses-exceed-trades')
    expect(validateCorrection({ ...ok, trades: '1.5' }, latch).why).toBe('counts')
    expect(validateCorrection({ ...ok, note: 'oops' }, latch).why).toBe('note')
    expect(validateCorrection({ ...ok, acknowledged: false }, latch).why).toBe('acknowledge')
    expect(validateCorrection(ok, null).why).toBe('no-latch')
  })
  it('adoptedFrom: provenance only while the entry in force is exactly that adoption', () => {
    const ev = { tradeDate: D, kind: 'csv-adopted', atMs: 1000, field: 'trades', value: 2 }
    expect(adoptedFrom([ev], D, 'trades', { value: 2, enteredAtMs: 1000 })).toBe(ev)
    expect(adoptedFrom([ev], D, 'trades', { value: 3, enteredAtMs: 9000 })).toBeNull()
  })
})

describe('review fixes', () => {
  const D = '2026-11-13'
  it('fin M1: a correction that raises a count (latch 3/0 corrected to 2/1 -> floor 3/1) still stands', () => {
    const corr = { tradeDate: D, kind: 'correction', atMs: 2, trades: 3, losses: 0, corrected: { trades: 2, losses: 1 }, note: 'one of them was a loss' }
    expect(restrictionState({ latch: { trades: 3, losses: 1 }, events: [corr], tradeDate: D }).state).toBe('corrected')
    expect(restrictionState({ latch: { trades: 4, losses: 1 }, events: [corr], tradeDate: D }).state).toBe('active') // a new reading
  })
  it('fin L5: a latch raised digit by digit keeps the first and the latest reading only', () => {
    let ev = []
    for (const t of [3, 11, 111, 1111]) ev = auditRecord(ev, { tradeDate: D, kind: 'reached', atMs: t, trades: t, losses: 0 }, D).events
    expect(ev.map((e) => e.trades)).toEqual([3, 1111])
  })
  it('fin H1: a huge typed count is still recorded (no refusal, no crash)', () => {
    expect(auditRecord([], { tradeDate: D, kind: 'reached', atMs: 1, trades: 99999, losses: 0 }, D).events).toHaveLength(1)
  })
})

describe('focused re-review (dea4bbf)', () => {
  it('trades recorded below the CSV losers: losses wait for the trades (never a button the app refuses)', () => {
    const o = csvCountOffer({ csv: { trades: 3, losersGross: 2, provisional: 0, accounts: 1 }, self: { trades: 1 } })
    expect(o.tradesAction).toBe('raise')
    expect(o.lossesAction).toBe('after-trades')
    expect(o.adoptLosses).toBeNull()
    expect(csvCountOffer({ csv: { trades: 3, losersGross: 2, provisional: 0, accounts: 1 }, self: { trades: 3 } }).lossesAction).toBe('confirm')
  })
})

describe('acceptance fixes (2026-11-13)', () => {
  it('the declaration names Log trade snapshots when the Journal holds more records than declared', async () => {
    const { sessionDiscrepancies } = await import('./sessionReconcile.js')
    const snap = (id) => ({ id, ts: '2026-11-12T15:10:00Z', tradeDate: '2026-11-12', provenance: { v: 1 }, inputs: {}, result: {} })
    const csv = (id) => ({ id, source: 'tradovate-csv', tradeDate: '2026-11-12', ts: '2026-11-12T15:10:00Z' })
    const { journalDayOf } = await import('./sessionReconcile.js')
    const j = journalDayOf([snap('a'), snap('b'), csv('c'), csv('d')], '2026-11-12')
    const xs = sessionDiscrepancies({ declaration: { trades: 2, losses: 0, allAccounts: true }, csv: null, journal: j })
    const c = xs.find((x) => x.key === 'journal-trades')
    expect(c.kind).toBe('conflict')
    expect(c.text).toMatch(/2 of them are Log trade snapshots without a result: if a snapshot and a CSV trade are the same trade, delete the snapshot in Journal › Entries/)
  })
  it('owner-confirmed export boundaries are counted apart from file proof (labDayCounts)', async () => {
    const { labDayCounts } = await import('../review/dayCounts.js')
    const { ownerFlatId } = await import('../review/ownerFlat.js')
    const trip = (k, day) => ({ tripKey: k, tradingDay: day, grossCents: 100, accountLabel: 'A', lotUids: ['x'] })
    const lab = { analytics: {}, trips: [trip('t1', '2026-11-12'), trip('t2', '2026-11-12')] }
    const jcand = { candidates: [], pending: [{ tripKey: 't1', check: { key: 'flat-v1|A' } }, { tripKey: 't2', check: { key: 'flat-v1|A' } }] }
    // the shell publishes answers as ownerFlatId digests (App.jsx ownerFlat), never raw trip keys
    expect(labDayCounts(lab, jcand, {}, new Set(['t1']))['2026-11-12'].ownerConfirmed).toBe(0)
    const r = labDayCounts(lab, jcand, {}, new Set([ownerFlatId('t1', 'flat-v1|A')]))['2026-11-12']
    expect(r.unproven).toBe(2)
    expect(r.ownerConfirmed).toBe(1)
  })
})
