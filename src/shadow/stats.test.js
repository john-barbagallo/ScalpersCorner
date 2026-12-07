// R5 Shadow Ledger — event assembly, immutability (first-exit-grades), worst-case, dashboard stats.
import { describe, it, expect } from 'vitest'
import { assembleCalls, ledgerStats, KILL_R } from './stats.js'

// helpers to build an event stream with sortable numeric createdAt (ms)
let seq = 1000
const call = (id, over = {}) => ({ id, kind: 'call', createdAt: seq++, instrument: 'MES', direction: 'long', entry: 100, stop: 90, setupTag: 'P1-exhaustion-reversion', reason: 'r', ...over })
const exit = (callId, exitPrice, over = {}) => ({ id: 'x' + seq, kind: 'exit', callId, exitPrice, createdAt: seq++, ...over })

describe('assembleCalls — event folding', () => {
  it('links exits to calls; open call has exit=null', () => {
    const calls = assembleCalls([call('a'), exit('a', 110), call('b')])
    const a = calls.find((c) => c.id === 'a')
    const b = calls.find((c) => c.id === 'b')
    expect(a.exit).toBe(110)
    expect(a.open).toBe(false)
    expect(b.exit).toBe(null)
    expect(b.open).toBe(true)
  })
})

describe('immutability — FIRST logged exit grades; later exits are flagged corrections, not re-grades', () => {
  it('uses the earliest exit for the grade even if a "better" one is appended later', () => {
    const events = [
      call('a'), // long 100 / stop 90 (risk 10)
      exit('a', 90, { createdAt: 2000 }), // first exit = at stop => -1R
      exit('a', 130, { createdAt: 3000 }), // later "correction" to a big win — must NOT change the grade
    ]
    const calls = assembleCalls(events)
    const a = calls.find((c) => c.id === 'a')
    expect(a.exit).toBe(90) // first stands
    expect(a.corrected).toBe(true) // correction preserved + flagged
    expect(a.grade.grossR).toBeCloseTo(-1.0, 6) // graded on the first exit, not the later one
  })
})

describe('worst-case grading of abandoned/open calls', () => {
  it('open call marks to its stop (-1R gross) in the worst-case view; not counted as graded n', () => {
    const s = ledgerStats(assembleCalls([call('a'), exit('a', 110), call('b')]))
    expect(s.n).toBe(1) // only the exited call is graded
    expect(s.nOpen).toBe(1)
    // worst-case: graded (+~0.9R) + open-at-stop (-~1.1R)
    expect(s.worstCaseCum).toBeLessThan(s.totalNet)
    expect(s.openWorst).toBeCloseTo(-1.0996, 4)
  })
})

describe('dashboard stats', () => {
  it('expR, net-of-top3', () => {
    // three winners of +1R gross and one -1R; cost ~0.0996/trade
    const events = [
      call('a'), exit('a', 110),
      call('b'), exit('b', 110),
      call('c'), exit('c', 110),
      call('d'), exit('d', 90),
    ]
    const s = ledgerStats(assembleCalls(events))
    expect(s.n).toBe(4)
    // total gross = +1+1+1-1 = +2; cost 4*0.0996=0.3984; net ~1.6016
    expect(s.totalNet).toBeCloseTo(1.6016, 3)
    expect(s.expR).toBeCloseTo(0.4004, 3)
    // net minus top-3 winners (three ~+0.9R) => ~ -1.0996 (the losing call remains)
    expect(s.netMinusTop3).toBeCloseTo(-1.0996, 3)
    expect(s.perTag['P1-exhaustion-reversion'].n).toBe(4)
  })

  it('kill-switch trips on running cumulative <= -15R at any point', () => {
    // 16 straight losers (-1.0996R each) crosses -15 partway through
    const events = []
    for (let i = 0; i < 16; i++) { events.push(call('L' + i), exit('L' + i, 90)) }
    const s = ledgerStats(assembleCalls(events))
    expect(s.runningMin).toBeLessThanOrEqual(KILL_R)
    expect(s.killed).toBe(true)
    expect(s.verdict).toMatch(/kill-switch/)
  })

  it('not killed and accumulating below n=50', () => {
    const s = ledgerStats(assembleCalls([call('a'), exit('a', 110)]))
    expect(s.killed).toBe(false)
    expect(s.toInterim).toBe(49)
    expect(s.toFinal).toBe(99)
    expect(s.verdict).toBe('accumulating')
  })
})
