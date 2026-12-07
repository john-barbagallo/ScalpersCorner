import { describe, it, expect } from 'vitest'
import { commandCenter } from './commandCenter.js'
import { disciplineState } from './discipline.js'

const limits = { maxTrades: 3, maxLosses: 2 }
const d = (trades, losses) => disciplineState({ self: { trades, losses }, broker: {}, limits })

describe('command center figures (display only)', () => {
  it('counts are the check\'s own inputs; missing stays missing, never 0', () => {
    const c = commandCenter({ d: d(null, null), limits, riskPct: 0.01 })
    expect(c.phase).toBe('unknown')
    expect(c.trades).toEqual({ used: null, max: 3, left: null, share: null })
    expect(c.sliceCents).toBeNull()
    const t = commandCenter({ d: d(2, 1), limits, riskPct: 0.01 })
    expect(t).toMatchObject({ phase: 'trading', source: 'self', sourceText: 'self-reported by you', trades: { used: 2, left: 1 }, losses: { used: 1, left: 1, share: 0.5 } })
    expect(commandCenter({ d: d(3, 1), limits, riskPct: 0.01 }).phase).toBe('limit')
  })
  it('slice from the Session Check balance (typed or broker), else the plan; budget is derived', () => {
    const typed = commandCenter({ d: d(0, 0), limits, riskPct: 0.01, sizing: { balance: 50000, source: 'override', status: 'ok' }, plan: { balanceCents: 1000000 } })
    expect(typed).toMatchObject({ balance: { cents: 5000000, from: 'typed', stale: false }, sliceCents: 50000, budgetCents: 100000 })
    const broker = commandCenter({ d: d(0, 0), limits, riskPct: 0.01, sizing: { balance: 25000.5, source: 'live', status: 'stale' } })
    expect(broker.balance).toEqual({ cents: 2500050, from: 'broker', stale: true })
    expect(broker.sliceCents).toBe(25001)
    const plan = commandCenter({ d: d(0, 0), limits, riskPct: 0.01, sizing: { balance: null, status: 'suspended' }, plan: { balanceCents: 1000000 } })
    expect(plan).toMatchObject({ balance: { from: 'plan' }, sliceCents: 10000, budgetCents: 20000 })
    expect(commandCenter({ d: d(0, 0), limits, riskPct: 0.01, sizing: { balance: 0, status: 'ok' } }).sliceCents).toBeNull()
  })
  it('today\'s Journal: only a loss uses the budget', () => {
    const j = { records: 2, pending: 0, losses: 1, netCents: -15000, netComplete: true, byProvenance: { user: 2, broker: 0, unverified: 0 } }
    const c = commandCenter({ d: d(2, 1), limits, riskPct: 0.01, plan: { balanceCents: 5000000 }, journal: j })
    expect(c.journal.budgetShare).toBeCloseTo(0.15)
    expect(commandCenter({ d: d(2, 1), limits, riskPct: 0.01, plan: { balanceCents: 5000000 }, journal: { ...j, netCents: 900 } }).journal.budgetShare).toBe(0)
    expect(commandCenter({ d: d(2, 1), limits, riskPct: 0.01, journal: j }).journal.budgetShare).toBeNull()
  })
})
