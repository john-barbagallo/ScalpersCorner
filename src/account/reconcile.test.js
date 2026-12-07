import { describe, it, expect } from 'vitest'
import { reconcile, journalRealizedToday, journalPnlToday, brokerRealizedToday, RECONCILE_TOLERANCE_USD } from './reconcile.js'

// Monday 2026-07-13, 10:00 ET (EDT) => 14:00Z. Session day = 2026-07-13.
const NOW = Date.parse('2026-07-13T14:00:00Z')
const je = (pnl, ts = '2026-07-13T14:30:00Z', recorded = true) => ({ outcomeRecorded: recorded, outcome: { pnl }, ts })
const snap = (amounts, connected = true) => ({ connected, balances: amounts.map((realizedPnL, i) => ({ accountId: i, realizedPnL })) })

describe('journalRealizedToday — sums today’s recorded realized $', () => {
  it('sums today’s confirmed outcomes and excludes yesterday + unrecorded', () => {
    const journal = [
      je(100), je(-40),
      je(999, '2026-07-10T18:00:00Z'), // Friday — excluded
      je(50, '2026-07-13T14:30:00Z', false), // unrecorded — excluded
    ]
    expect(journalRealizedToday(journal, NOW)).toBe(60)
  })
})

describe('brokerRealizedToday — Tradovate cashBalance.realizedPnL summed', () => {
  it('sums across accounts; null when not connected', () => {
    expect(brokerRealizedToday(snap([80, -20]))).toBe(60)
    expect(brokerRealizedToday(snap([80], false))).toBeNull()
    expect(brokerRealizedToday(null)).toBeNull()
  })
})

describe('reconcile — journal vs broker for today', () => {
  it('MATCHED within tolerance', () => {
    const r = reconcile({ journal: [je(100), je(-40)], snapshot: snap([60]), nowMs: NOW })
    expect(r.status).toBe('matched')
    expect(r.matched).toBe(true)
    expect(r.delta).toBe(0)
  })
  it('DIVERGED positive delta → broker shows more than the journal (unconfirmed trips)', () => {
    const r = reconcile({ journal: [je(60)], snapshot: snap([160]), nowMs: NOW }) // broker +160, journal +60
    expect(r.status).toBe('diverged')
    expect(r.delta).toBe(100) // broker - journal
    expect(r.broker).toBe(160)
    expect(r.journal).toBe(60)
  })
  it('a commission-sized delta stays within tolerance (matched)', () => {
    const r = reconcile({ journal: [je(100)], snapshot: snap([100 + RECONCILE_TOLERANCE_USD]), nowMs: NOW })
    expect(r.matched).toBe(true)
  })
  it('UNAVAILABLE when the snapshot is not connected (no phantom 0 reconcile)', () => {
    const r = reconcile({ journal: [je(100)], snapshot: { connected: false }, nowMs: NOW })
    expect(r.status).toBe('unavailable')
    expect(r.broker).toBeNull()
  })
})

describe('missing P&L is never a silent $0 (financial safety follow-up A)', () => {
  it('a missing P&L (null / blank / unreadable) is left out of the sum and counted as missing; a genuine $0 counts', () => {
    const j = journalPnlToday([je(100), je(null), je(''), je('n/a'), je(undefined), je(0), je('-40')], NOW)
    expect(j).toEqual({ sum: 60, counted: 3, missing: 4 }) // 100 + 0 + (-40); four without a P&L
    expect(journalRealizedToday([je(100), je(null)], NOW)).toBe(100)
  })
  it('an entry with no outcome object at all is missing, not $0', () => {
    expect(journalPnlToday([{ outcomeRecorded: true, ts: '2026-07-13T14:30:00Z' }], NOW)).toEqual({ sum: 0, counted: 0, missing: 1 })
  })
  it('INCOMPLETE: with a missing P&L the verdict and the delta are withheld, the count is reported', () => {
    // before: null was counted as $0, so 100 + "0" vs broker 160 read as "diverged, +60 — unconfirmed trips"
    const r = reconcile({ journal: [je(100), je(null)], snapshot: snap([160]), nowMs: NOW })
    expect(r.status).toBe('incomplete')
    expect(r.matched).toBeNull()
    expect(r.delta).toBeNull()
    expect(r.missingPnl).toBe(1)
    expect(r.journal).toBe(100)
    expect(r.partialDelta).toBe(60) // information only
  })
  it('a missing P&L can no longer make a mismatch look MATCHED either', () => {
    // journal 60 + missing vs broker 60: the old code said "matched" although one trade's result is unknown
    const r = reconcile({ journal: [je(60), je(null)], snapshot: snap([60]), nowMs: NOW })
    expect(r.status).toBe('incomplete')
  })
  it('genuine $0 trades keep the old verdicts exactly', () => {
    expect(reconcile({ journal: [je(0), je(60)], snapshot: snap([60]), nowMs: NOW })).toMatchObject({ status: 'matched', delta: 0, missingPnl: 0 })
    expect(reconcile({ journal: [je(0)], snapshot: snap([100]), nowMs: NOW })).toMatchObject({ status: 'diverged', delta: 100 })
  })
  it('missing P&L on other days or unrecorded entries does not affect today', () => {
    expect(reconcile({ journal: [je(60), je(null, '2026-07-10T18:00:00Z'), je(null, '2026-07-13T14:30:00Z', false)], snapshot: snap([60]), nowMs: NOW }).status).toBe('matched')
  })
  it('with every P&L present the result is exactly the previous computation (property)', () => {
    let seed = 7
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    for (let k = 0; k < 200; k++) {
      const pn = Array.from({ length: 1 + Math.floor(rnd() * 6) }, () => Math.round((rnd() - 0.5) * 40000) / 100)
      const broker = Math.round((rnd() - 0.5) * 40000) / 100
      const old = pn.reduce((a, b) => a + b, 0)
      const r = reconcile({ journal: pn.map((x) => je(x)), snapshot: snap([broker]), nowMs: NOW })
      expect(r.journal).toBe(old)
      expect(r.delta).toBe(broker - old)
      expect(r.matched).toBe(Math.abs(broker - old) <= RECONCILE_TOLERANCE_USD)
    }
  })
  it('never rewrites a journal record (pure: inputs unchanged)', () => {
    const journal = [je(100), je(null)]
    const before = JSON.stringify(journal)
    reconcile({ journal, snapshot: snap([160]), nowMs: NOW })
    expect(JSON.stringify(journal)).toBe(before)
  })
})

describe('review notes', () => {
  it('an entry with an unreadable time is not counted as today and does not crash the reconcile', () => {
    expect(journalPnlToday([je(10), je(null, 'not a date')], NOW)).toEqual({ sum: 10, counted: 1, missing: 0 })
  })
  it('incomplete carries how many trades DID have a P&L', () => {
    expect(reconcile({ journal: [je(null)], snapshot: snap([10]), nowMs: NOW })).toMatchObject({ status: 'incomplete', counted: 0, missingPnl: 1 })
  })
})
