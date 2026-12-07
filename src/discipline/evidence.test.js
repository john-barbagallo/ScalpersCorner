// V1.9 evidence beside a self-assessment: context from the CSV, never proof. SYNTHETIC only.
import { describe, it, expect } from 'vitest'
import { dayEvidence, evidenceLine } from './evidence.js'

const fmt = (c) => `${c < 0 ? '−' : c > 0 ? '+' : ''}$${(Math.abs(c) / 100).toFixed(2)}`
const fmtAbs = (c) => `$${(Math.abs(c) / 100).toFixed(2)}`
const trip = (k, day, h, gross, status = 'proven') => ({ tripKey: k, status, day, entryMs: Date.parse(`${day}T${h}:00:00Z`), exitMs: Date.parse(`${day}T${h}:30:00Z`), qty: 1, grossCents: gross })
const snap = (over = {}) => ({
  status: 'ready', history: { archived: false },
  accounts: [{ account: 'Sim Eval 1', list: [trip('a', '2026-06-09', 14, 40000), trip('b', '2026-06-09', 15, -20000), trip('c', '2026-06-09', 16, -8000, 'check')], days: [{ day: '2026-06-09', trips: 3, grossCents: 12000, wins: 1, losses: 2, notCounted: 0 }] }],
  ...over,
})

describe('dayEvidence', () => {
  it('no snapshot or no day row: nothing verified (never read as anything)', () => {
    expect(dayEvidence(null, 'Sim Eval 1', '2026-06-09').state).toBe('none')
    expect(dayEvidence(snap(), 'Sim Eval 1', '2026-06-10').state).toBe('none')
    expect(dayEvidence(snap(), 'Sim Eval 2', '2026-06-09').state).toBe('none')
    expect(evidenceLine(dayEvidence(null, 'A', '2026-06-09'), { fmt, fmtAbs })).toBe('No CSV for this day on this device — nothing here is verified.')
  })
  it('a withheld history says so', () => {
    expect(dayEvidence({ status: 'withheld', accounts: [] }, 'A', '2026-06-09').state).toBe('withheld')
  })
  it('the day row, the giveback and the unproven count, in words with their provenance', () => {
    const e = dayEvidence(snap(), 'Sim Eval 1', '2026-06-09')
    expect(e).toMatchObject({ state: 'ready', trips: 3, grossCents: 12000, wins: 1, losses: 2, unproven: 1, giveback: { peakCents: 40000, givebackCents: 28000, tradesAfterPeak: 2 } })
    expect(evidenceLine(e, { fmt, fmtAbs })).toBe('+$120.00 gross · 3 round trips · 1 won · 2 lost · $280.00 given back after the best closed-trade point · 1 not proven yet')
  })
  it('all accounts on a day with two labels: counted together, figures left per label', () => {
    const s = snap({ accounts: [...snap().accounts, { account: 'Sim Eval 2', list: [trip('z', '2026-06-09', 14, -5000)], days: [{ day: '2026-06-09', trips: 1, grossCents: -5000, wins: 0, losses: 1, notCounted: 0 }] }] })
    const e = dayEvidence(s, null, '2026-06-09')
    expect(e).toMatchObject({ state: 'ready', several: 2, trips: 4, grossCents: null })
    expect(evidenceLine(e, { fmt, fmtAbs })).toMatch(/^2 account labels traded this day .* never added\.$/)
    expect(dayEvidence(s, 'Sim Eval 2', '2026-06-09')).toMatchObject({ trips: 1, grossCents: -5000, giveback: null })
    // all accounts asked, one label traded: the label is named with its figures
    expect(evidenceLine(dayEvidence(snap(), null, '2026-06-09'), { fmt, fmtAbs })).toMatch(/^Sim Eval 1: \+\$120\.00 gross/)
  })
  it("a giveback under the day's review line (GIVEBACK_SHARE) is not named here either", () => {
    const s = snap({ accounts: [{ account: 'Sim Eval 1', list: [trip('a', '2026-06-09', 14, 40000), trip('b', '2026-06-09', 15, -5000)], days: [{ day: '2026-06-09', trips: 2, grossCents: 35000, wins: 1, losses: 1, notCounted: 0 }] }] })
    expect(dayEvidence(s, 'Sim Eval 1', '2026-06-09').giveback).toBe(null)
  })
  it('an archived history is named', () => {
    const e = dayEvidence(snap({ history: { archived: true, label: 'Old' } }), 'Sim Eval 1', '2026-06-09')
    expect(e.archived).toBe(true)
    expect(evidenceLine(e, { fmt, fmtAbs })).toMatch(/archived history$/)
  })
})
