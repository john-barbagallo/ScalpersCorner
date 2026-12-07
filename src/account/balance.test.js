import { describe, it, expect } from 'vitest'
import { resolveSizingBalance, liveBalanceFromSnapshot, BALANCE_STALE_MS } from './balance.js'

// A live snapshot as the account functions return it: cashBalance rows carry `amount`.
const snap = (amount, ageMs = 0, connected = true) => ({
  connected,
  asOf: new Date(1_700_000_000_000 - ageMs).toISOString(),
  accounts: [{ id: 1, name: 'TPT-1' }],
  balances: amount == null ? [] : [{ accountId: 1, amount }],
})
const NOW = 1_700_000_000_000

describe('liveBalanceFromSnapshot — Tradovate cashBalance.amount', () => {
  it('returns the amount from a connected snapshot', () => {
    expect(liveBalanceFromSnapshot(snap(1234.56))).toBe(1234.56)
  })
  it('NEVER sums across accounts (account isolation): one account by id, or none until one is chosen', () => {
    const two = { connected: true, accounts: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }], balances: [{ accountId: 1, amount: 1000 }, { accountId: 2, amount: 250 }] }
    expect(liveBalanceFromSnapshot(two)).toBeNull() // was 1250
    expect(liveBalanceFromSnapshot(two, 1)).toBe(1000)
    expect(liveBalanceFromSnapshot(two, 2)).toBe(250)
  })
  it('is null when not connected, no balances, or non-finite', () => {
    expect(liveBalanceFromSnapshot(snap(1000, 0, false))).toBeNull()
    expect(liveBalanceFromSnapshot(snap(null))).toBeNull()
    expect(liveBalanceFromSnapshot({ connected: true, balances: [{ amount: 'x' }] })).toBeNull()
    expect(liveBalanceFromSnapshot(null)).toBeNull()
  })
})

describe('resolveSizingBalance — sizes from a fresh live snapshot', () => {
  it('uses the live balance and reports source=live, status=ok', () => {
    const r = resolveSizingBalance({ snapshot: snap(1500), nowMs: NOW })
    expect(r.balance).toBe(1500)
    expect(r.source).toBe('live')
    expect(r.status).toBe('ok')
  })
})

describe('resolveSizingBalance — SAFE DEGRADATION (blank beats wrong)', () => {
  it('SUSPENDS (balance null) when the account is not connected — never defaults', () => {
    const r = resolveSizingBalance({ snapshot: snap(1500, 0, false), nowMs: NOW })
    expect(r.status).toBe('suspended')
    expect(r.balance).toBeNull()
    expect(r.reason).toMatch(/suspended/)
  })
  it('SUSPENDS when there is no snapshot at all', () => {
    const r = resolveSizingBalance({ snapshot: null, nowMs: NOW })
    expect(r.status).toBe('suspended')
    expect(r.balance).toBeNull()
  })
  it('does NOT fall back to a last-known/manual value on failure', () => {
    // even with an override of null and a dead snapshot, nothing is invented
    const r = resolveSizingBalance({ snapshot: undefined, override: null, nowMs: NOW })
    expect(r.balance).toBeNull()
  })
  it('FLAGS a stale snapshot (older than the threshold) but still returns the balance', () => {
    const r = resolveSizingBalance({ snapshot: snap(1500, BALANCE_STALE_MS + 60_000), nowMs: NOW })
    expect(r.status).toBe('stale')
    expect(r.balance).toBe(1500)
    expect(r.ageMs).toBeGreaterThan(BALANCE_STALE_MS)
  })
  it('is fresh (ok) just under the stale threshold', () => {
    const r = resolveSizingBalance({ snapshot: snap(1500, BALANCE_STALE_MS - 60_000), nowMs: NOW })
    expect(r.status).toBe('ok')
  })
})

describe('resolveSizingBalance — manual override (A.3)', () => {
  it('an override wins over live and is marked source=override', () => {
    const r = resolveSizingBalance({ snapshot: snap(1500), override: 8000, nowMs: NOW })
    expect(r.balance).toBe(8000)
    expect(r.source).toBe('override')
    expect(r.live).toBe(1500) // live is still exposed so the UI can show "live is $X"
  })
  it('an override applies even when live is unavailable (source=override, not suspended)', () => {
    const r = resolveSizingBalance({ snapshot: null, override: 8000, nowMs: NOW })
    expect(r.status).toBe('ok')
    expect(r.source).toBe('override')
    expect(r.balance).toBe(8000)
  })
  it('an empty/blank override is treated as no override (falls through to live/suspend)', () => {
    expect(resolveSizingBalance({ snapshot: snap(1500), override: '', nowMs: NOW }).source).toBe('live')
    expect(resolveSizingBalance({ snapshot: null, override: null, nowMs: NOW }).status).toBe('suspended')
  })
})

describe('REGRESSION GUARD — the specific bug class this closes', () => {
  it('a non-null sizing balance can only come from live or a MARKED override — never a bare manual number', () => {
    // there is no parameter for a plain hand-typed balance; the only manual entry point is `override`,
    // which always resolves to source==='override'. Enumerate the ways a balance can be non-null:
    const live = resolveSizingBalance({ snapshot: snap(1500), nowMs: NOW })
    const override = resolveSizingBalance({ snapshot: null, override: 999, nowMs: NOW })
    const suspended = resolveSizingBalance({ snapshot: null, nowMs: NOW })
    expect(live.balance).not.toBeNull()
    expect(live.source).toBe('live')
    expect(override.balance).not.toBeNull()
    expect(override.source).toBe('override') // manual number ⇒ marker source, always
    expect(suspended.balance).toBeNull() // no live, no override ⇒ nothing invented
    // therefore: balance != null ⇒ source ∈ {live, override}; a manual value ⇒ source==='override'
    for (const r of [live, override, suspended]) {
      if (r.balance != null) expect(['live', 'override']).toContain(r.source)
    }
  })
})
