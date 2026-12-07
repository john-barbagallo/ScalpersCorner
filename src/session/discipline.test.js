import { describe, it, expect } from 'vitest'
import { disciplineState, reconcileWithCsv } from './discipline.js'
import config from '../engine/config.js'

const limits = config.gates.lossLimit // frozen: 3 trades / 2 losses
const off = { trades: { status: 'unavailable', value: null }, losses: { status: 'unavailable', value: null } }
const live = (t, l) => ({ trades: { status: 'ok', value: t }, losses: { status: 'ok', value: l } })
const stale = (t, l) => ({ trades: { status: 'stale', value: t }, losses: { status: 'stale', value: l } })

describe('disciplineState — where the trader is in the session (presentation only)', () => {
  it('limits come from the frozen config, unchanged', () => {
    expect(limits).toEqual({ maxTrades: 3, maxLosses: 2 })
  })
  it('before the first trade with no broker: unknown, counts NOT read as zero, and the next step is named', () => {
    const d = disciplineState({ self: { trades: null, losses: null }, broker: off, limits })
    expect(d).toMatchObject({ phase: 'unknown', source: 'none', trades: null, losses: null, attention: 'need-counts', canRecord: false })
  })
  it('only one count self-reported is still unknown (both are needed)', () => {
    expect(disciplineState({ self: { trades: 0, losses: null }, broker: off, limits }).phase).toBe('unknown')
  })
  it('"Not started trading" = an explicit self-report of 0 / 0', () => {
    const d = disciplineState({ self: { trades: 0, losses: 0 }, broker: off, limits })
    expect(d).toMatchObject({ phase: 'not-started', source: 'self', tradesLeft: 3, lossesLeft: 2, canRecord: true, canAddLoss: false, attention: null })
  })
  it('one trade taken', () => {
    const d = disciplineState({ self: { trades: 1, losses: 0 }, broker: off, limits })
    expect(d).toMatchObject({ phase: 'trading', tradesLeft: 2, lossesLeft: 2, canRecord: true, canAddLoss: true })
  })
  it('limit reached on trades or on losses; no quick +1 at the limit', () => {
    expect(disciplineState({ self: { trades: 3, losses: 0 }, broker: off, limits })).toMatchObject({ phase: 'limit', tradesLeft: 0, canRecord: false })
    expect(disciplineState({ self: { trades: 2, losses: 2 }, broker: off, limits })).toMatchObject({ phase: 'limit', lossesLeft: 0, canRecord: false })
  })
  it('broker live and verified: its counts are used and cannot be bumped by +1', () => {
    expect(disciplineState({ self: {}, broker: live(0, 0), limits })).toMatchObject({ phase: 'not-started', source: 'broker', canRecord: false })
    expect(disciplineState({ self: {}, broker: live(1, 1), limits })).toMatchObject({ phase: 'trading', source: 'broker', canRecord: false })
  })
  it('broker disconnected: same as no broker — needs the trader', () => {
    expect(disciplineState({ self: {}, broker: off, limits }).attention).toBe('need-counts')
  })
  it('stale broker data is never used as a count; the next step says so', () => {
    const d = disciplineState({ self: {}, broker: stale(1, 0), limits })
    expect(d).toMatchObject({ phase: 'unknown', source: 'stale', trades: null, attention: 'stale' })
  })
  it('a self-report beside a stale broker is used (labelled self) — the check layer still decides completion', () => {
    expect(disciplineState({ self: { trades: 1, losses: 0 }, broker: stale(1, 0), limits })).toMatchObject({ phase: 'trading', source: 'self' })
  })
  it('conflicting self-report vs broker: attention before another trade', () => {
    const d = disciplineState({ self: { trades: 1, losses: 0 }, broker: live(2, 0), conflict: true, limits })
    expect(d).toMatchObject({ source: 'self', attention: 'conflict' })
  })
})

describe('safety review fixes', () => {
  it('M1: a STALE broker read at a limit is shown as the limit (with attention), never as a fresh session', () => {
    const d = disciplineState({ self: {}, broker: stale(3, 2), limits })
    expect(d).toMatchObject({ phase: 'limit', source: 'stale', staleLimit: true, attention: 'stale', canNotStart: false, canRecord: false })
  })
  it('M1: "Not started trading" is not offered when any broker read (live or stale) shows a trade or loss', () => {
    expect(disciplineState({ self: {}, broker: stale(1, 0), limits }).canNotStart).toBe(false)
    expect(disciplineState({ self: {}, broker: stale(0, 0), limits }).canNotStart).toBe(true)
  })
  it('M2: "Not started trading" is not offered over a half-entered self-report', () => {
    expect(disciplineState({ self: { trades: 2, losses: null }, broker: off, limits })).toMatchObject({ phase: 'unknown', canNotStart: false })
    expect(disciplineState({ self: { trades: null, losses: 1 }, broker: off, limits }).canNotStart).toBe(false)
    expect(disciplineState({ self: {}, broker: off, limits }).canNotStart).toBe(true)
  })
})

describe('re-review fixes', () => {
  it('imported CSV evidence for this trade date blocks "Not started trading" (provisional trips count too)', () => {
    expect(disciplineState({ self: {}, broker: off, limits, csvToday: { trades: 2, provisional: 0 } })).toMatchObject({ canNotStart: false, csvActivity: true, phase: 'unknown', trades: null })
    expect(disciplineState({ self: {}, broker: off, limits, csvToday: { trades: 0, provisional: 1 } }).canNotStart).toBe(false)
    expect(disciplineState({ self: {}, broker: off, limits, csvToday: { trades: 0, provisional: 0 } }).canNotStart).toBe(true)
  })
})

describe('final review: the card reads each count as the gate does (half-entered self-report)', () => {
  it('broker live 0/0, self trades = 3, losses blank -> limit (the gate fails on the entered 3), never "broker verified"', () => {
    const d = disciplineState({ self: { trades: 3, losses: null }, broker: live(0, 0), conflict: true, limits })
    expect(d).toMatchObject({ phase: 'limit', hit: 'trades', source: 'mixed', trades: 3, losses: 0, canRecord: false })
  })
  it('broker live 2/0, self trades = 1, losses blank -> counts disagree (never ready), labelled mixed', () => {
    expect(disciplineState({ self: { trades: 1, losses: null }, broker: live(2, 0), conflict: true, limits })).toMatchObject({ phase: 'conflict', source: 'mixed', trades: 1, losses: 0, canRecord: false })
  })
  it('a half self-report that AGREES with the broker reads trading, labelled mixed (not verified)', () => {
    expect(disciplineState({ self: { trades: 2, losses: null }, broker: live(2, 0), conflict: false, limits })).toMatchObject({ phase: 'trading', source: 'mixed', trades: 2, losses: 0, canRecord: false })
  })
  it('self losses = 2 with no broker -> limit even though trades are not entered', () => {
    expect(disciplineState({ self: { trades: null, losses: 2 }, broker: off, limits })).toMatchObject({ phase: 'limit', hit: 'losses' })
  })
  it('self trades = 1 beside a STALE broker loss count -> not usable (stale), never a ready tally', () => {
    const d = disciplineState({ self: { trades: 1, losses: null }, broker: stale(1, 0), limits })
    expect(d).toMatchObject({ phase: 'unknown', trades: null, attention: 'stale' })
  })
})

describe('re-review: never "ready" while counts disagree; self values read like the resolvers', () => {
  it('self 0/0 against a broker showing trades -> "conflict" phase, no +1, never not-started', () => {
    const d = disciplineState({ self: { trades: 0, losses: 0 }, broker: live(2, 1), conflict: true, limits })
    expect(d).toMatchObject({ phase: 'conflict', attention: 'conflict', canRecord: false, canNotStart: false })
    // the gate reads the entered 0/0 here (a self-report wins over a stale read), and the check is incomplete
    const s = disciplineState({ self: { trades: 0, losses: 0 }, broker: stale(3, 0), conflict: true, limits })
    expect(s).toMatchObject({ phase: 'conflict', canRecord: false })
  })
  it('the override rule exactly: "" is not entered, fractions truncate, negatives clamp', () => {
    expect(disciplineState({ self: { trades: '', losses: null }, broker: off, limits })).toMatchObject({ phase: 'unknown', canNotStart: true })
    expect(disciplineState({ self: { trades: 1.9, losses: -2 }, broker: off, limits })).toMatchObject({ phase: 'trading', trades: 1, losses: 0 })
  })
})

describe('reconcileWithCsv — retrospective, display only', () => {
  const csv = { trades: 3, losersGross: 1, provisional: 1, accounts: 1 }
  it('no CSV for the trade date -> nothing to show', () => {
    expect(reconcileWithCsv(null, null)).toBeNull()
  })
  it('compares trades exactly; losses only as "the CSV proves at least N"', () => {
    const s = disciplineState({ self: { trades: 3, losses: 1 }, broker: off, limits })
    expect(reconcileWithCsv({ ...csv, provisional: 0 }, s)).toMatchObject({ csvTrades: 3, csvLosersGross: 1, sessionTrades: 3, tradesMatch: true, lossesUnderRecorded: false, sessionSource: 'self' })
    const under = disciplineState({ self: { trades: 2, losses: 0 }, broker: off, limits })
    expect(reconcileWithCsv({ ...csv, provisional: 0 }, under)).toMatchObject({ tradesMatch: false, lossesUnderRecorded: true })
  })
  it('a session with no counts, or a trade date that has rolled, shows the CSV alone (no match claimed)', () => {
    const none = disciplineState({ self: {}, broker: off, limits })
    expect(reconcileWithCsv(csv, none)).toMatchObject({ sessionTrades: null, tradesMatch: null, lossesUnderRecorded: null })
    expect(reconcileWithCsv(csv, null)).toMatchObject({ sessionTrades: null, tradesMatch: null })
  })
  it('L4/L5: no match verdict while the CSV has provisional trips or several accounts', () => {
    const s = disciplineState({ self: { trades: 3, losses: 1 }, broker: off, limits })
    expect(reconcileWithCsv({ trades: 2, losersGross: 1, provisional: 1, accounts: 1 }, s)).toMatchObject({ tradesMatch: null, lossesUnderRecorded: null, notComparedWhy: 'provisional' })
    expect(reconcileWithCsv({ trades: 5, losersGross: 3, provisional: 0, accounts: 2 }, s)).toMatchObject({ tradesMatch: null, lossesUnderRecorded: null, notComparedWhy: 'accounts' })
  })
  it('never mutates its inputs (no backfill)', () => {
    const s = Object.freeze(disciplineState({ self: { trades: 1, losses: 0 }, broker: off, limits }))
    const c = Object.freeze({ ...csv })
    expect(() => reconcileWithCsv(c, s)).not.toThrow()
  })
})

describe('combined Session Check review: the after-session row makes no claim from an unknown losing count', () => {
  it('stale broker trades at the limit with losses unavailable -> no "CSV proves more losers" warning', () => {
    const d = { phase: 'limit', trades: 3, losses: null, source: 'stale' }
    const r = reconcileWithCsv({ trades: 3, losersGross: 1, provisional: 0, accounts: 1 }, d)
    expect(r.sessionLosses).toBeNull()
    expect(r.lossesUnderRecorded).toBeNull()
  })
})
