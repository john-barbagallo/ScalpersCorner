// Account isolation (review ruling, 2026-10-15): sizing reads ONE named broker account, never the sum of several.
// Archived accounts are ignored; with one eligible account it is used and named; with several, no size until the
// trader chooses one; a choice that is no longer an eligible account gives no size (never a silent switch).
// Also: a missing or invalid ATR gives "Sizing unavailable" with the reason on the live card, matching the journal.

import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { resolveSizingBalance, eligibleAccounts, liveBalanceFromSnapshot } from './balance.js'
import { evaluate } from '../engine/index.js'
import { suggestSize } from '../engine/sizing.js'
import { atrState } from '../engine/reads/index.js'
import { buildEngineCtx } from '../session/engineInputs.js'
import { sizeAvailability } from '../session/sizeAvailability.js'
import { makeEntry, currentValue, isExpired } from '../session/entries.js'
import { buildInputsSnapshot, journalSize } from '../journal/provenance.js'
import { makeTradeDoc } from '../journal/schema.js'
import { computeCockpitReads } from '../engine/reads/index.js'
import SizeSuggestion from '../ui/SizeSuggestion.jsx'
import { buildTrades } from '../review/reconstruct.js'
import { toCsv, parse, row } from '../test/fixtures/review/fixtures.js'

afterEach(cleanup)

const NOW = Date.parse('2026-10-15T14:30:00Z') // Thu 10:30 EDT
const acct = (id, name, archived = false) => ({ id, name, archived })
const snapOf = (accounts, balances, ageMin = 1) => ({ connected: true, asOf: new Date(NOW - ageMin * 60000).toISOString(), accounts, balances: balances.map(([accountId, amount]) => ({ accountId, amount })), positions: [] })
const ONE = snapOf([acct(11, 'TPT-FUNDED-1')], [[11, 50000]])
const TWO = snapOf([acct(11, 'TPT-FUNDED-1'), acct(12, 'TPT-EVAL-2')], [[11, 50000], [12, 40000]])
const counts = { count: 0, source: 'live', status: 'ok' }

function pipeline({ snapshot = null, override = null, accountId = null, atr = 20, instrument = 'MES' } = {}) {
  const sizing = resolveSizingBalance({ snapshot, override, accountId, nowMs: NOW })
  const result = evaluate(buildEngineCtx({
    ctx: { instrument, eveningWindowEnabled: false }, readiness: { focus: 7, stress: 3, sleep: 7 }, vixBucket: 'NORMAL',
    atrState: atrState(atr, 20), atr, timeET: 630, sizing, tradeCount: counts, dayLosses: counts,
  }))
  return { sizing, result }
}
const card = (p, atr = 20) => render(<SizeSuggestion size={p.result.sizeSuggestion} sizing={p.sizing} atr={atr} />).container

describe('one eligible account', () => {
  it('is used automatically and named; the size is the unchanged formula on its own balance', () => {
    const p = pipeline({ snapshot: ONE })
    expect(p.sizing).toMatchObject({ balance: 50000, source: 'live', status: 'ok', account: { id: 11, name: 'TPT-FUNDED-1', selection: 'auto' }, accountProblem: null, accountCount: 1 })
    expect(p.result.sizeSuggestion).toEqual(suggestSize({ atrPoints: 20, balance: 50000, instrument: 'MES' }))
    expect(p.result.sizeSuggestion.contracts).toBe(4)
    const c = card(p)
    expect(c.querySelector('.size-card__num').textContent).toBe('4')
    expect(c.textContent).toMatch(/Account: TPT-FUNDED-1 \(your only active account\)/)
  })
  it('an archived second account does not count: the remaining one is still used automatically', () => {
    const s = snapOf([acct(11, 'TPT-FUNDED-1'), acct(12, 'OLD-EVAL', true)], [[11, 50000], [12, 40000]])
    expect(eligibleAccounts(s).map((a) => a.id)).toEqual([11])
    expect(pipeline({ snapshot: s }).sizing).toMatchObject({ balance: 50000, account: { id: 11, selection: 'auto' } })
  })
})

describe('multiple eligible accounts', () => {
  it('no choice -> NO size (was 7 contracts on the $90,000 sum); the card asks for an account', () => {
    const p = pipeline({ snapshot: TWO })
    expect(p.sizing).toMatchObject({ balance: null, status: 'suspended', accountProblem: 'needs-selection', accountCount: 2, account: null, live: null })
    expect(p.result.sizeSuggestion.contracts).toBe(0) // engine sees no balance
    const c = card(p)
    expect(c.querySelector('.size-card')).toBeNull()
    expect(c.textContent).toMatch(/Sizing unavailable — You have 2 active broker accounts — choose the account to size for/)
  })
  it('a typed balance does not bypass the choice when several accounts are known', () => {
    const p = pipeline({ snapshot: TWO, override: 50000 })
    expect(p.sizing).toMatchObject({ balance: null, status: 'suspended', accountProblem: 'needs-selection' })
    expect(pipeline({ snapshot: TWO, override: 50000, accountId: '12' }).sizing).toMatchObject({ balance: 50000, source: 'override', account: { id: 12, selection: 'chosen' }, live: 40000 })
  })
  it('choosing an account sizes from THAT account only (string or number id)', () => {
    for (const [id, bal, n] of [['11', 50000, 4], [11, 50000, 4], ['12', 40000, 3], [12, 40000, 3]]) {
      const p = pipeline({ snapshot: TWO, accountId: id })
      expect(p.sizing).toMatchObject({ balance: bal, live: bal, account: { selection: 'chosen' } })
      expect(p.result.sizeSuggestion).toEqual(suggestSize({ atrPoints: 20, balance: bal, instrument: 'MES' }))
      expect(p.result.sizeSuggestion.contracts).toBe(n)
    }
    expect(card(pipeline({ snapshot: TWO, accountId: '12' })).textContent).toMatch(/Account: TPT-EVAL-2 \(chosen for this session\)/)
  })
  it('three accounts and an archived one: only the three active ones are offered', () => {
    const s = snapOf([acct(1, 'A'), acct(2, 'B', true), acct(3, 'C'), acct(4, 'D')], [[1, 1], [2, 2], [3, 3], [4, 4]])
    expect(eligibleAccounts(s).map((a) => a.name)).toEqual(['A', 'C', 'D'])
    expect(pipeline({ snapshot: s }).sizing.accountCount).toBe(3)
  })
})

describe('archived accounts', () => {
  it('an archived account can never be chosen, even by id', () => {
    const s = snapOf([acct(11, 'TPT-FUNDED-1'), acct(12, 'OLD', true)], [[11, 50000], [12, 40000]])
    expect(pipeline({ snapshot: s, accountId: 12 }).sizing).toMatchObject({ balance: null, status: 'suspended', accountProblem: 'not-found' })
  })
  it('only archived accounts -> no size (no-account); a typed balance works only in a labelled MANUAL-ONLY context', () => {
    const s = snapOf([acct(12, 'OLD', true)], [[12, 40000]])
    expect(pipeline({ snapshot: s }).sizing).toMatchObject({ balance: null, status: 'suspended', accountProblem: 'no-account', accountContext: null })
    const m = pipeline({ snapshot: s, override: 25000 }).sizing
    expect(m).toMatchObject({ balance: 25000, source: 'override', account: null, live: null, ageMs: null, accountContext: 'manual-only', manualOnlyReason: 'no-active-account' })
  })
  it('a duplicated account id is offered once', () => {
    const s = snapOf([acct(11, 'A'), acct(11, 'A'), acct(12, 'B')], [[11, 50000], [12, 40000]])
    expect(eligibleAccounts(s).map((a) => a.id)).toEqual([11, 12])
  })
  it('a balance row with no listed account is never used', () => {
    const s = snapOf([acct(11, 'A')], [[99, 1e6]])
    expect(pipeline({ snapshot: s }).sizing).toMatchObject({ balance: null, status: 'suspended', accountProblem: 'no-balance' })
  })
})

describe("manual-only context (review Phase A refinement): never an archived account's identity, balance or age", () => {
  const ARCH = snapOf([acct(77, 'ARCHIVED-EVAL-77', true), acct(78, 'ARCHIVED-PA-78', true)], [[77, 123456], [78, -999]], 45)
  const leaks = (o) => /77|78|ARCHIVED|123456|-999|123,456/.test(JSON.stringify(o))
  it('the resolver result carries nothing from the archived accounts (valid, invalid and chosen-archived cases)', () => {
    for (const c of [{ override: 25000 }, { override: 0 }, { override: -5 }, { override: 25000, accountId: 77 }, { override: 25000, accountId: '78' }]) {
      const r = resolveSizingBalance({ snapshot: ARCH, nowMs: NOW, ...c })
      if (c.accountId == null) expect(r.accountContext).toBe('manual-only')
      else expect(r).toMatchObject({ balance: null, accountProblem: 'not-found', accountContext: null }) // an archived id is never adopted
      expect(r.account).toBeNull()
      expect(r.live).toBeNull()
      expect(leaks(r)).toBe(false)
    }
  })
  it('the size card labels it manual-only; the journal records the context and no archived identity', () => {
    const p = { sizing: resolveSizingBalance({ snapshot: ARCH, override: 50000, nowMs: NOW }) }
    p.result = evaluate(buildEngineCtx({ ctx: { instrument: 'MES' }, readiness: { focus: 7, stress: 3, sleep: 7 }, vixBucket: 'NORMAL', atrState: 'NORMAL', atr: 20, timeET: 630, sizing: p.sizing, tradeCount: counts, dayLosses: counts }))
    const c = card(p)
    expect(c.querySelector('.size-card__num').textContent).toBe('4')
    expect(c.textContent).toMatch(/Manual-only balance — not linked to any broker account \(the broker lists no active account; archived accounts are never used\)/)
    expect(c.textContent).not.toMatch(/Account: /)
    const snap = buildInputsSnapshot({ ctx: { instrument: 'MES', atrPoints: 20 }, readsRaw: {}, reads: {}, readiness: null, vix: null, atr: 20, atrBaseline: 20, atrState: 'NORMAL', sizing: p.sizing, tradeCount: counts, dayLosses: counts, check: null, timeET: 630, tradeDate: '2026-10-15' })
    expect(snap).toMatchObject({ balance: 50000, balanceProvenance: 'self-reported', balanceAccountContext: 'manual-only', balanceManualOnlyReason: 'no-active-account', balanceAccountId: null, balanceAccountName: null, balanceAccountProblem: 'no-account' })
    expect(leaks(snap)).toBe(false)
  })
  it("offline: a typed balance is manual-only (broker not connected); one active account: a typed balance is that account's", () => {
    expect(resolveSizingBalance({ snapshot: { connected: false }, override: 30000, nowMs: NOW })).toMatchObject({ accountContext: 'manual-only', manualOnlyReason: 'broker-not-connected', account: null })
    expect(resolveSizingBalance({ snapshot: ONE, override: 30000, nowMs: NOW })).toMatchObject({ accountContext: 'broker-account', account: { id: 11 }, live: 50000 })
    expect(resolveSizingBalance({ snapshot: ONE, nowMs: NOW })).toMatchObject({ accountContext: 'broker-account' })
    expect(resolveSizingBalance({ snapshot: TWO, nowMs: NOW })).toMatchObject({ accountContext: null })
  })
  it('sizing never reads fills: the resolver output is identical whatever round trips exist', () => {
    const withFills = { ...ARCH, fills: [{ accountId: 77, qty: 1 }], roundTrips: [{ tripKey: 'x' }] }
    expect(resolveSizingBalance({ snapshot: withFills, override: 25000, nowMs: NOW })).toEqual(resolveSizingBalance({ snapshot: ARCH, override: 25000, nowMs: NOW }))
  })
})

describe('account removal or stale selection', () => {
  it('a chosen account that disappears gives NO size — never a silent switch to the remaining account', () => {
    const after = snapOf([acct(11, 'TPT-FUNDED-1')], [[11, 50000]])
    const p = pipeline({ snapshot: after, accountId: '12' })
    expect(p.sizing).toMatchObject({ balance: null, status: 'suspended', accountProblem: 'not-found', account: null })
    expect(card(p).textContent).toMatch(/no longer an active broker account — choose again/)
  })
  it('a chosen account that becomes archived gives no size', () => {
    const after = snapOf([acct(11, 'A'), acct(12, 'B', true)], [[11, 50000], [12, 40000]])
    expect(pipeline({ snapshot: after, accountId: 12 }).sizing.accountProblem).toBe('not-found')
  })
  it('not connected: no accounts are known, the stored choice is ignored and a typed balance is used as before', () => {
    expect(pipeline({ snapshot: { connected: false }, accountId: '12', override: 50000 }).sizing).toMatchObject({ balance: 50000, source: 'override', accountProblem: null })
    expect(pipeline({ snapshot: null, accountId: '12' }).sizing).toMatchObject({ balance: null, status: 'suspended', accountProblem: null })
  })
})

describe('selection expiry at 18:00 ET', () => {
  it('a choice made before the roll is gone after it (session entry, in memory)', () => {
    const before = Date.parse('2026-10-15T21:59:00Z') // 17:59 EDT
    const after = Date.parse('2026-10-15T22:00:00Z') // 18:00 EDT -> next trade date
    const e = makeEntry('12', before)
    expect(currentValue(e, before)).toBe('12')
    expect(currentValue(e, after)).toBeNull()
    expect(isExpired(e, after)).toBe(true)
    // after the roll the resolver sees no choice -> needs a new one
    expect(resolveSizingBalance({ snapshot: TWO, accountId: currentValue(e, after), nowMs: after })).toMatchObject({ balance: null, accountProblem: 'needs-selection' })
  })
  it('the roll is DST-safe (18:00 EST in winter)', () => {
    const e = makeEntry('11', Date.parse('2026-12-15T22:59:00Z')) // 17:59 EST
    expect(currentValue(e, Date.parse('2026-12-15T23:00:00Z'))).toBeNull() // 18:00 EST
  })
})

describe('negative, zero and unreadable balances (per account)', () => {
  it('the chosen account is invalid -> no size; another account being invalid does not matter', () => {
    const s = snapOf([acct(1, 'A'), acct(2, 'B'), acct(3, 'C'), acct(4, 'D')], [[1, 50000], [2, -500], [3, 0], [4, 'x']])
    expect(pipeline({ snapshot: s, accountId: 2 }).sizing).toMatchObject({ status: 'invalid', invalid: 'negative', rejected: -500 })
    expect(pipeline({ snapshot: s, accountId: 3 }).sizing).toMatchObject({ status: 'invalid', invalid: 'zero' })
    expect(pipeline({ snapshot: s, accountId: 4 }).sizing).toMatchObject({ status: 'invalid', invalid: 'non-finite', live: null })
    expect(pipeline({ snapshot: s, accountId: 1 }).sizing).toMatchObject({ status: 'ok', balance: 50000 })
  })
  it('a negative evaluation account can no longer drag a funded account to "unavailable" or shrink its size', () => {
    const s = snapOf([acct(1, 'FUNDED'), acct(2, 'EVAL')], [[1, 50000], [2, -60000]])
    expect(pipeline({ snapshot: s, accountId: 1 }).result.sizeSuggestion.contracts).toBe(4)
  })
  it('two cash rows for one account are never summed: unreadable', () => {
    const s = snapOf([acct(1, 'A')], [[1, 30000], [1, 20000]])
    expect(pipeline({ snapshot: s }).sizing).toMatchObject({ status: 'invalid', invalid: 'non-finite', balance: null })
  })
})

describe('no sizing from combined balances (property)', () => {
  it('for any set of accounts, a live balance used for sizing is exactly ONE account\'s amount', () => {
    let seed = 11
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    for (let i = 0; i < 1500; i++) {
      const n = 1 + Math.floor(rnd() * 4)
      const accounts = Array.from({ length: n }, (_, k) => acct(k + 1, `A${k + 1}`, rnd() < 0.25))
      const amounts = accounts.map((a) => [a.id, Math.round((rnd() - 0.1) * 100000)])
      const s = snapOf(accounts, amounts)
      const pick = rnd() < 0.5 ? null : String(1 + Math.floor(rnd() * (n + 1)))
      const r = resolveSizingBalance({ snapshot: s, accountId: pick, nowMs: NOW })
      const eligible = accounts.filter((a) => !a.archived)
      if (r.balance != null) {
        expect(r.account).not.toBeNull()
        const own = amounts.find(([id]) => id === r.account.id)[1]
        expect(r.balance).toBe(own)
        expect(eligible.map((a) => a.id)).toContain(r.account.id)
        if (pick == null) expect(eligible).toHaveLength(1)
        else expect(String(r.account.id)).toBe(pick)
      } else {
        expect(['suspended', 'invalid']).toContain(r.status)
      }
      if (eligible.length > 1 && pick == null) expect(r.accountProblem).toBe('needs-selection')
    }
  })
  it('liveBalanceFromSnapshot never returns a sum', () => {
    expect(liveBalanceFromSnapshot(TWO)).toBeNull()
    expect(liveBalanceFromSnapshot(TWO, 11) + liveBalanceFromSnapshot(TWO, 12)).toBe(90000)
    expect([liveBalanceFromSnapshot(TWO, 11), liveBalanceFromSnapshot(TWO, 12)]).not.toContain(90000)
  })
})

describe('existing valid single-account sizing equivalence', () => {
  it('fresh, stale and typed balances on one account size exactly as the engine formula does', () => {
    for (const balance of [0.01, 2500, 50000, 150000, 1e9]) for (const atr of [0.25, 4, 20]) for (const instrument of ['MES', 'ES']) {
      for (const c of [{ snapshot: snapOf([acct(1, 'A')], [[1, balance]]) }, { snapshot: snapOf([acct(1, 'A')], [[1, balance]], 30) }, { override: balance }]) {
        const { sizing, result } = pipeline({ ...c, atr, instrument })
        expect(sizing.balance).toBe(balance)
        expect(result.sizeSuggestion).toEqual(suggestSize({ atrPoints: atr, balance, instrument }))
      }
    }
  })
})

describe('missing ATR (Phase 2)', () => {
  it('no ATR -> "Sizing unavailable" with the reason, no "0 contracts" card', () => {
    const p = pipeline({ snapshot: ONE, atr: null })
    const c = card(p, null)
    expect(c.querySelector('.size-card')).toBeNull()
    expect(c.textContent).toMatch(/Sizing unavailable — no ATR entered/)
    expect(c.textContent).not.toMatch(/0 contracts/)
  })
  it('an unusable ATR (0, negative, unreadable, absurd) -> unavailable, "no stop width"', () => {
    expect(card(pipeline({ snapshot: ONE, atr: 'x' }), 'x').textContent).toMatch(/no ATR entered/) // unreadable = not entered, as the journal says
    cleanup()
    for (const atr of [0, -4, 1e308]) {
      const c = card(pipeline({ snapshot: ONE, atr }), atr)
      expect(c.querySelector('.size-card')).toBeNull()
      expect(c.textContent).toMatch(/gives no stop width/)
      cleanup()
    }
  })
  it('no ATR and no balance: both reasons are said', () => {
    const c = card(pipeline({ snapshot: TWO, atr: null }), null)
    expect(c.textContent).toMatch(/no ATR entered.*Also: You have 2 active broker accounts/)
  })
  it('a legitimate 0 contracts (small balance) is still shown as a real result', () => {
    const p = pipeline({ snapshot: snapOf([acct(1, 'A')], [[1, 1000]]), atr: 20 })
    const c = card(p)
    expect(c.querySelector('.size-card__num').textContent).toBe('0')
    expect(c.textContent).toMatch(/0 contracts is a real result/)
  })
})

describe('journal provenance — the live card and the journal agree', () => {
  const BLANK = { close: '', vwap: '', sigma: '', poc: '', vah: '', val: '', tickSize: 0.25, cvdPriceChange: '', cvdChange: '', cvdSwing: '' }
  function record(c) {
    const { sizing, result } = pipeline(c)
    const atr = 'atr' in c ? c.atr : 20
    const reads = computeCockpitReads({ ...BLANK, atr: atr ?? '', atrBaseline: 20 })
    const inputsSnapshot = buildInputsSnapshot({
      ctx: { instrument: 'MES', atrPoints: atr, eveningWindowEnabled: false }, readsRaw: BLANK, reads, readiness: { focus: 7, stress: 3, sleep: 7 },
      vix: { bucket: 'NORMAL', source: 'user' }, atr, atrBaseline: 20, atrState: reads.atrState, sizing, tradeCount: counts, dayLosses: counts,
      check: { state: 'complete', gates: { window: { state: 'pass' } } }, timeET: 630, tradeDate: '2026-10-15',
    })
    const doc = JSON.parse(JSON.stringify(makeTradeDoc({ ts: '2026-10-15T14:30:00Z', inputsSnapshot, result })))
    return { doc, live: sizeAvailability({ atr, stopPts: result.sizeSuggestion.stopPts, sizing }) }
  }
  it('records which ONE account the balance came from, and how it was selected', () => {
    expect(record({ snapshot: ONE }).doc.inputsSnapshot).toMatchObject({ balance: 50000, balanceProvenance: 'broker-live', balanceAccountId: 11, balanceAccountName: 'TPT-FUNDED-1', balanceAccountSelection: 'auto', balanceAccountProblem: null, balanceAccountCount: 1 })
    expect(record({ snapshot: TWO, accountId: '12' }).doc.inputsSnapshot).toMatchObject({ balance: 40000, balanceAccountId: 12, balanceAccountName: 'TPT-EVAL-2', balanceAccountSelection: 'chosen', balanceAccountCount: 2 })
    expect(record({ snapshot: TWO, accountId: '12', override: 30000 }).doc.inputsSnapshot).toMatchObject({ balance: 30000, balanceProvenance: 'self-reported', balanceAccountId: 12, balanceAccountSelection: 'chosen' })
    expect(record({ snapshot: null, override: 30000 }).doc.inputsSnapshot).toMatchObject({ balance: 30000, balanceAccountId: null, balanceAccountProblem: null, balanceAccountCount: 0 })
  })
  it('no choice / a vanished choice is recorded as no size with its own reason and label', () => {
    const a = record({ snapshot: TWO }).doc
    expect(a.inputsSnapshot).toMatchObject({ balance: null, balanceAccountProblem: 'needs-selection', balanceAccountId: null, balanceProvenance: 'not-available' })
    expect(a.sizeSuggestion).toEqual({ available: false, reason: 'account-not-selected', stopPts: 25, contracts: null })
    expect(journalSize({ id: 'a', ...a }).label).toBe('no size · account not chosen')
    const b = record({ snapshot: ONE, accountId: '12' }).doc
    expect(b.sizeSuggestion.reason).toBe('account-not-found')
    expect(journalSize({ id: 'b', ...b }).label).toBe('no size · chosen account not found')
  })
  it('for every case the live card availability and the stored journal size agree (same reason)', () => {
    const cases = [
      { snapshot: ONE }, { snapshot: TWO }, { snapshot: TWO, accountId: 11 }, { snapshot: ONE, accountId: 99 },
      { snapshot: ONE, atr: null }, { snapshot: ONE, atr: 0 }, { snapshot: ONE, atr: -4 }, { snapshot: TWO, atr: null },
      { snapshot: snapOf([acct(1, 'A')], [[1, -500]]) }, { snapshot: snapOf([acct(1, 'A')], [[1, 'x']]) }, { override: 0 },
      { snapshot: null }, { override: 50000 }, { snapshot: snapOf([acct(1, 'A', true)], [[1, 5]]) }, { snapshot: snapOf([acct(1, 'A')], []) },
      { snapshot: ONE, override: 1000 }, { snapshot: snapOf([acct(1, 'A')], [[1, 50000]], 30) },
    ]
    for (const c of cases) {
      const { doc, live } = record(c)
      expect({ c, available: doc.sizeSuggestion.available, reason: doc.sizeSuggestion.reason }).toEqual({ c, available: live.available, reason: live.reason })
    }
  })
  it('an existing (pre-repair) record without account fields still reads exactly as before', () => {
    const legacyV2 = { id: 'x', ts: 't', inputsSnapshot: { provenanceVersion: 2, atr: { value: 4 }, balance: 50000, balanceProvenance: 'broker-live' }, sizeSuggestion: { available: true, stopPts: 5, contracts: 20 } }
    expect(journalSize(legacyV2).label).toBe('20c')
  })
})

describe('CSV archive account separation (Trade Review Lab — unchanged, guarded)', () => {
  it('opposite rows in two account labels at the same time are never paired into one trade', () => {
    const a = parse(toCsv([row({ buy: '1', sell: '2', bp: '5000.00', sp: '5004.00', pnl: '$200.00', bt: '03/03/2026 10:00:00', st: '03/03/2026 10:05:00' })]), { accountLabel: 'A' }).lots
    const b = parse(toCsv([row({ buy: '3', sell: '4', bp: '5001.00', sp: '5000.00', pnl: '$(50.00)', bt: '03/03/2026 10:01:00', st: '03/03/2026 10:02:00' })]), { accountLabel: 'B' }).lots
    const { trips, issues } = buildTrades([...a, ...b])
    expect(issues).toEqual([])
    expect(trips.map((t) => [t.accountLabel, t.grossCents])).toEqual([['A', 20000], ['B', -5000]])
    for (const t of trips) expect(new Set(t.lotUids.map((u) => u.split('::')[0])).size).toBe(1)
  })
})
