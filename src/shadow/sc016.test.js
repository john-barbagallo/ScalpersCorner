// SC-016 (SC-R3, owner ruling D3 = A2, 2026-12-03, permission to edit the frozen stats.js): the Shadow Ledger follows its
// Law (docs/SHADOW_LEDGER_LAW.md) as written.
//   * the verdict point stays at 100 calls with a logged exit, or the 2027-04-30 deadline; AT the verdict point every
//     still-open call grades at its stop (rule 3) — in the expectancy and the net-of-top-3;
//   * the kill-switch counts every open call at its stop from the moment it is placed until its first exit replaces that
//     with the real result, and results count in the order they became KNOWN (exit time, not call time). Follow-up ruling
//     2026-12-03: if that running total EVER reaches -15R the ledger is killed for good ("-15R ends it").
// Before the verdict point the figures are unchanged (logged exits only; open calls in the worst-case view). SYNTHETIC.
import { describe, it, expect } from 'vitest'
import { assembleCalls, ledgerStats, KILL_R } from './stats.js'

const COST = 0.996 / 10 // entry 100, stop 90: 1R = 10 points
const call = (id, createdAt) => ({ id, kind: 'call', createdAt, instrument: 'MES', direction: 'long', entry: 100, stop: 90, setupTag: 'x', reason: 'r' })
const exit = (id, exitPrice, createdAt) => ({ id: 'x' + id, kind: 'exit', callId: id, exitPrice, createdAt })
const AFTER_DEADLINE = Date.parse('2027-05-02T00:00:00Z')
const BEFORE = Date.parse('2026-12-03T00:00:00Z')

describe('SC-016: the verdict grades every still-open call at its stop', () => {
  // the audit example: 10 winners (+2R gross) and 14 calls left open, read after the deadline — was PASS
  const audit = () => {
    const ev = []; let t = Date.parse('2026-08-01')
    for (let k = 0; k < 10; k++) { ev.push(call('w' + k, (t += 1000))); ev.push(exit('w' + k, 120, (t += 1000))) }
    for (let k = 0; k < 14; k++) ev.push(call('o' + k, (t += 1000)))
    return ev
  }
  it('the audit example is a FAIL: the 14 open calls at their stop leave nothing beyond the top 3', () => {
    const s = ledgerStats(assembleCalls(audit()), { now: AFTER_DEADLINE })
    expect(s.verdictReady).toBe(true)
    expect(s.verdictBasis.n).toBe(24)
    expect(s.verdictBasis.openAtStop).toBe(14)
    expect(s.verdictBasis.totalNet).toBeCloseTo(10 * (2 - COST) + 14 * (-1 - COST), 10)
    expect(s.verdictBasis.netMinusTop3).toBeCloseTo(7 * (2 - COST) + 14 * (-1 - COST), 10)
    expect(s.passCriteriaMet).toBe(false)
    expect(s.verdict).toBe('FAIL')
    expect(s.killed).toBe(false) // never -15R at any moment
  })
  it('before the verdict point nothing about the read changes: logged exits only, open calls in the worst-case view', () => {
    const s = ledgerStats(assembleCalls(audit()), { now: BEFORE })
    expect(s.verdictReady).toBe(false)
    expect(s.n).toBe(10)
    expect(s.expR).toBeCloseTo(2 - COST, 10)
    expect(s.verdict).toBe('accumulating')
    expect(s.verdictBasis).toMatchObject({ n: 10, openAtStop: 0 })
  })
})

describe('SC-016: the kill-switch counts open calls at their stop, in the order results became known', () => {
  it('a winner CALLED first but exited LAST does not hide 14 losses that closed before it (the audit example)', () => {
    const ev = [call('w', 1)]
    for (let k = 0; k < 14; k++) { ev.push(call('l' + k, 1000 + k)); ev.push(exit('l' + k, 90, 100000 + k)) }
    ev.push(exit('w', 130, 900000))
    const s = ledgerStats(assembleCalls(ev), { now: BEFORE })
    expect(s.killed).toBe(true)
    expect(s.runningMin).toBeLessThanOrEqual(KILL_R)
    expect(s.verdict).toBe('FAIL — kill-switch (-15R)')
  })
  it('14 calls open at once, each at its stop, reach -15.4R: killed for good, though all 14 later win', () => {
    const ev = []
    for (let k = 0; k < 14; k++) ev.push(call('o' + k, 1000 + k))
    for (let k = 0; k < 14; k++) ev.push(exit('o' + k, 130, 50000 + k))
    const s = ledgerStats(assembleCalls(ev), { now: BEFORE })
    expect(s.totalNet).toBeCloseTo(14 * (3 - COST), 10) // the results themselves are winners
    expect(s.runningMin).toBeCloseTo(14 * (-1 - COST), 10)
    expect(s.killed).toBe(true)
  })
  it('13 open at once stay above the line; a call that exits at once never counts at its stop afterwards', () => {
    const ev = []
    for (let k = 0; k < 13; k++) ev.push(call('o' + k, 1000 + k))
    ev.push(call('a', 2000)); ev.push(exit('a', 130, 2000)) // placed and closed in the same instant
    const s = ledgerStats(assembleCalls(ev), { now: BEFORE })
    expect(s.killed).toBe(false)
    expect(s.runningMin).toBeCloseTo(13 * (-1 - COST), 10)
  })
})
