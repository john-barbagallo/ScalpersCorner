// Account isolation in the real App: with several active broker accounts, Session Check step 4 asks which ONE
// account to size for and suggests no size until it is chosen; the choice is a session entry (memory only,
// expires at the 18:00 ET roll); an account that disappears gives no size; Log trade records the account.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act, waitFor } from '@testing-library/react'
import { rate as rateIn, ratingValue, isRating } from './ratingHelpers.js'

const logged = []
const broker = { accounts: [], balances: [], connected: true }
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async (uid, d) => { logged.push(d) },
  recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => (!broker.connected ? { connected: false, reason: 'http-500' } : { connected: true, asOf: new Date(Date.now() - 60000).toISOString(), accounts: broker.accounts, balances: broker.balances, positions: [] }),
  fetchAccountFills: async () => ({ version: 2, connected: true, asOf: new Date(Date.now() - 60000).toISOString(), openPosition: null, openPositions: [], unattributedFills: [], roundTrips: [] }),
}))

const { default: App } = await import('../App.jsx')
// whole-App journeys (many renders per test): the time budget of the other App-level files (owner-ux-repairs,
// session-risk-app, ...). 2026-11-14: 3-4 s alone, but 18-22 s under full-suite load on a slow machine (A/B against
// 658f777 alone: same cost) — a budget, not an assertion; every expectation is unchanged.
vi.setConfig({ testTimeout: 60000 })
const { makeTradeDoc } = await import('../journal/schema.js')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

const TWO = () => {
  broker.accounts = [{ id: 11, name: 'TPT-FUNDED-1', archived: false }, { id: 12, name: 'TPT-EVAL-2', archived: false }, { id: 13, name: 'OLD-EVAL', archived: true }]
  broker.balances = [{ accountId: 11, amount: 50000 }, { accountId: 12, amount: 40000 }, { accountId: 13, amount: 100000 }]
}
beforeEach(() => {
  logged.length = 0
  broker.connected = true
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-14T14:30:00Z')) // Wed 10:30 EDT
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

const sc = () => document.getElementById('view-panel-check')
const step4 = () => document.getElementById('sc-size')
const go = (name) => fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }))
const select = (label, value) => (isRating(label) ? rateIn(sc(), label, value) : fireEvent.change(within(sc()).getByLabelText(new RegExp(`^${label}`)), { target: { value } }))
const type = (label, value) => fireEvent.change(within(sc()).getByLabelText(label), { target: { value } })
async function open() {
  render(<App auth={auth} />)
  await waitFor(() => expect(screen.getAllByText('Broker: connected').length).toBeGreaterThan(0))
  go('Session Check')
  select('Focus', '7'); select('Stress', '3'); select('Sleep', '7'); select('VIX bucket', 'NORMAL')
  type('Current ATR — 5-minute ATR(14), points', '20'); type('ATR baseline — 20-session reference', '20')
}
const accountSelect = () => within(step4()).queryByLabelText(/^Account for sizing/)
const logTrade = async () => {
  fireEvent.click(within(sc()).getByRole('button', { name: 'Log trade' }))
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
  return makeTradeDoc(logged[logged.length - 1])
}

describe('one active account (plus an archived one)', () => {
  it('no selector; the account is used automatically and named; size unchanged', async () => {
    broker.accounts = [{ id: 11, name: 'TPT-FUNDED-1', archived: false }, { id: 13, name: 'OLD-EVAL', archived: true }]
    broker.balances = [{ accountId: 11, amount: 50000 }, { accountId: 13, amount: 100000 }]
    await open()
    expect(accountSelect()).toBeNull()
    expect(step4().querySelector('.size-card__num').textContent).toBe('4') // was 30 on the $150,000 sum
    expect(step4().textContent).toMatch(/Account: TPT-FUNDED-1 \(your only active account\)/)
    expect(step4().textContent).toMatch(/Broker: \$50,000 · TPT-FUNDED-1/)
    const doc = await logTrade()
    expect(doc.inputsSnapshot).toMatchObject({ balance: 50000, balanceAccountId: 11, balanceAccountName: 'TPT-FUNDED-1', balanceAccountSelection: 'auto' })
    expect(doc.sizeSuggestion).toMatchObject({ available: true, contracts: 4 })
  })
})

describe('several active accounts', () => {
  it('no size until an account is chosen; archived accounts are not offered; the sum is never used', async () => {
    TWO()
    await open()
    const sel = accountSelect()
    expect(sel).not.toBeNull()
    expect([...sel.options].map((o) => o.textContent)).toEqual(['— choose an account —', 'TPT-FUNDED-1 · $50,000', 'TPT-EVAL-2 · $40,000'])
    expect(step4().querySelector('.size-card')).toBeNull()
    expect(step4().textContent).toMatch(/Sizing unavailable — You have 2 active broker accounts/)
    expect(step4().textContent).toMatch(/Broker: choose an account above/)
    expect(step4().textContent).not.toMatch(/90,000|190,000/)
    expect(sc().querySelector('.verdict__value').textContent).toBe('Checks complete') // sizing never affects the checks
    const none = await logTrade()
    expect(none.sizeSuggestion).toEqual({ available: false, reason: 'account-not-selected', stopPts: 25, contracts: null })
    expect(none.inputsSnapshot).toMatchObject({ balance: null, balanceAccountProblem: 'needs-selection', balanceAccountCount: 2 })

    select('Account for sizing', '12')
    expect(step4().querySelector('.size-card__num').textContent).toBe('3') // 1% of $40,000 at a 25-pt MES stop
    expect(step4().textContent).toMatch(/Account: TPT-EVAL-2 \(chosen for this session\)/)
    expect(step4().textContent).toMatch(/Broker: \$40,000 · TPT-EVAL-2/)
    const doc = await logTrade()
    expect(doc.inputsSnapshot).toMatchObject({ balance: 40000, balanceProvenance: 'broker-live', balanceAccountId: 12, balanceAccountName: 'TPT-EVAL-2', balanceAccountSelection: 'chosen' })
    expect(doc.sizeSuggestion).toMatchObject({ available: true, contracts: 3 })
  })

  it('a typed balance is used only for the account it was typed for', async () => {
    TWO()
    await open()
    select('Account for sizing', '11')
    type('Account balance ($)', '30000')
    expect(step4().querySelector('.size-card__num').textContent).toBe('2')
    expect(step4().textContent).toMatch(/Balance entered by you — not a broker value/)
  })

  it('a balance typed while the chosen account is archived is never used, even after it is restored (review MEDIUM)', async () => {
    TWO()
    await open()
    select('Account for sizing', '12')
    broker.accounts = [{ id: 11, name: 'TPT-FUNDED-1', archived: true }, { id: 12, name: 'TPT-EVAL-2', archived: true }]
    await act(async () => { vi.advanceTimersByTime(5 * 60 * 1000) })
    await waitFor(() => expect(step4().textContent).toMatch(/no longer an active broker account/))
    type('Account balance ($)', '80000')
    expect(step4().querySelector('.size-card')).toBeNull()
    expect(step4().textContent).toMatch(/Not used until you choose an active account above/)
    broker.accounts = [{ id: 11, name: 'TPT-FUNDED-1', archived: false }, { id: 12, name: 'TPT-EVAL-2', archived: false }]
    await act(async () => { vi.advanceTimersByTime(5 * 60 * 1000) })
    await waitFor(() => expect(step4().textContent).toMatch(/Account: TPT-EVAL-2 \(chosen for this session\)/))
    expect(step4().querySelector('.size-card__num').textContent).toBe('3') // its own $40,000, never the $80,000 typed while archived
    expect(step4().textContent).not.toMatch(/Balance entered by you/)
    const doc = await logTrade()
    expect(doc.inputsSnapshot).toMatchObject({ balance: 40000, balanceProvenance: 'broker-live', balanceAccountId: 12 })
  })

  it('a typed balance never follows a switch to another account (review MEDIUM)', async () => {
    TWO()
    await open()
    select('Account for sizing', '11')
    type('Account balance ($)', '50000')
    expect(step4().querySelector('.size-card__num').textContent).toBe('4')
    select('Account for sizing', '12') // switch: the $50,000 was typed for TPT-FUNDED-1, not TPT-EVAL-2
    expect(step4().querySelector('.size-card__num').textContent).toBe('3') // TPT-EVAL-2's own broker balance ($40,000)
    expect(step4().textContent).not.toMatch(/Balance entered by you/)
    expect(step4().textContent).toMatch(/Not used: entered for a different account/)
    const doc = await logTrade()
    expect(doc.inputsSnapshot).toMatchObject({ balance: 40000, balanceProvenance: 'broker-live', balanceAccountId: 12 })
    select('Account for sizing', '11') // back to the account it was typed for: it applies again
    expect(step4().querySelector('.size-card__num').textContent).toBe('4')
    expect(step4().textContent).toMatch(/Balance entered by you/)
  })

  it('a balance typed before an account is chosen is not used, and says so', async () => {
    TWO()
    await open()
    type('Account balance ($)', '30000')
    expect(step4().textContent).toMatch(/Not used until you choose an active account above/)
    expect(step4().textContent).not.toMatch(/Self-reported — not broker verified/)
    select('Account for sizing', '11')
    expect(step4().querySelector('.size-card__num').textContent).toBe('4') // the broker's $50,000, not the earlier typed figure
  })

  it('the chosen account disappearing on the next broker poll gives no size, never a switch', async () => {
    TWO()
    await open()
    select('Account for sizing', '12')
    expect(step4().querySelector('.size-card__num').textContent).toBe('3')
    broker.accounts = [{ id: 11, name: 'TPT-FUNDED-1', archived: false }]
    broker.balances = [{ accountId: 11, amount: 50000 }]
    await act(async () => { vi.advanceTimersByTime(5 * 60 * 1000) })
    await waitFor(() => expect(step4().querySelector('.size-card')).toBeNull())
    expect(step4().textContent).toMatch(/no longer an active broker account — choose again/)
    expect(accountSelect()).not.toBeNull() // still offered so the trader can choose again
    select('Account for sizing', '11')
    expect(step4().querySelector('.size-card__num').textContent).toBe('4')
  })

  it('the choice expires at the 18:00 ET roll and must be made again', async () => {
    TWO()
    await open()
    select('Account for sizing', '11')
    expect(step4().querySelector('.size-card__num').textContent).toBe('4')
    act(() => { vi.setSystemTime(new Date('2026-10-14T22:00:30Z')); vi.advanceTimersByTime(20000) }) // 18:00 EDT
    expect(step4().querySelector('.size-card')).toBeNull()
    expect(accountSelect().value).toBe('')
    expect(step4().textContent).toMatch(/Your account choice for trade date 2026-10-14 expired at the 18:00 ET roll/)
  })
})

describe('no active account / broker offline', () => {
  it('every account archived: a typed balance is used only as an explicitly labelled MANUAL-ONLY balance', async () => {
    broker.accounts = [{ id: 13, name: 'OLD-EVAL', archived: true }]
    broker.balances = [{ accountId: 13, amount: 100000 }]
    await open()
    expect(accountSelect()).toBeNull()
    expect(step4().querySelector('.size-card')).toBeNull()
    expect(step4().textContent).toMatch(/lists no active \(non-archived\) account/)
    expect(step4().textContent).toMatch(/Broker: no active account — a balance you enter is manual-only/)
    type('Account balance ($)', '50000')
    expect(step4().querySelector('.size-card__num').textContent).toBe('4')
    expect(step4().textContent).toMatch(/Manual-only balance — not linked to any broker account/)
    expect(step4().textContent).toMatch(/Balance entered by you — not a broker value/)
    expect(step4().textContent).not.toMatch(/OLD-EVAL|100,000|Not used/)
    const doc = await logTrade()
    expect(doc.inputsSnapshot).toMatchObject({ balance: 50000, balanceAccountContext: 'manual-only', balanceManualOnlyReason: 'no-active-account', balanceAccountId: null, balanceAccountName: null })
    expect(JSON.stringify(doc.inputsSnapshot)).not.toMatch(/OLD-EVAL|100000/)
    // the archived account is restored to active: the manual-only figure does NOT become that account's balance
    broker.accounts = [{ id: 13, name: 'OLD-EVAL', archived: false }]
    await act(async () => { vi.advanceTimersByTime(5 * 60 * 1000) })
    await waitFor(() => expect(step4().textContent).toMatch(/Account: OLD-EVAL \(your only active account\)/))
    expect(step4().querySelector('.size-card__num').textContent).toBe('8') // its own $100,000, not the manual $50,000
    expect(step4().textContent).toMatch(/Not used: entered for a different account/)
    expect(step4().textContent).not.toMatch(/Manual-only balance/)
  })
  it('an invalid typed balance in the manual-only context: no size, labelled manual-only, recorded as refused', async () => {
    broker.accounts = [{ id: 13, name: 'OLD-EVAL', archived: true }]
    broker.balances = [{ accountId: 13, amount: 100000 }]
    await open()
    type('Account balance ($)', '0')
    expect(step4().querySelector('.size-card')).toBeNull()
    expect(step4().textContent).toMatch(/The balance you entered is \$0\..*Manual-only balance — not linked to any broker account/)
    const doc = await logTrade()
    expect(doc.inputsSnapshot).toMatchObject({ balance: null, balanceStatus: 'invalid', balanceInvalid: 'zero', balanceAccountContext: 'manual-only', balanceAccountId: null })
    expect(doc.sizeSuggestion.reason).toBe('balance-invalid')
  })
  it('typed offline, then the broker connects with every account archived: not used (offline and no-account never match)', async () => {
    broker.connected = false
    render(<App auth={auth} />)
    await waitFor(() => expect(screen.getAllByText(/Broker:/).length).toBeGreaterThan(0))
    go('Session Check')
    type('Current ATR — 5-minute ATR(14), points', '20')
    type('Account balance ($)', '30000')
    expect(step4().querySelector('.size-card__num').textContent).toBe('2')
    broker.connected = true
    broker.accounts = [{ id: 13, name: 'OLD-EVAL', archived: true }]
    broker.balances = [{ accountId: 13, amount: 100000 }]
    await act(async () => { vi.advanceTimersByTime(5 * 60 * 1000) })
    await waitFor(() => expect(step4().querySelector('.size-card')).toBeNull())
    expect(step4().textContent).toMatch(/Not used: entered for a different account/)
    expect(step4().textContent).not.toMatch(/OLD-EVAL|100,000/)
  })
  it('typed while offline -> not used once the broker connects with an account; used again if it goes offline', async () => {
    broker.connected = false
    render(<App auth={auth} />)
    await waitFor(() => expect(screen.getAllByText(/Broker:/).length).toBeGreaterThan(0))
    go('Session Check')
    type('Current ATR — 5-minute ATR(14), points', '20')
    type('Account balance ($)', '30000')
    expect(step4().querySelector('.size-card__num').textContent).toBe('2')
    broker.connected = true
    broker.accounts = [{ id: 11, name: 'TPT-FUNDED-1', archived: false }]
    broker.balances = [{ accountId: 11, amount: 50000 }]
    await act(async () => { vi.advanceTimersByTime(5 * 60 * 1000) })
    await waitFor(() => expect(step4().querySelector('.size-card__num').textContent).toBe('4')) // the account's own balance
    expect(step4().textContent).toMatch(/Not used: entered for a different account/)
    broker.connected = false
    await act(async () => { vi.advanceTimersByTime(5 * 60 * 1000) })
    await waitFor(() => expect(step4().querySelector('.size-card__num').textContent).toBe('2'))
    expect(step4().textContent).toMatch(/Balance entered by you/)
  })
})

describe('missing ATR on the live card (Phase 2)', () => {
  it('shows "Sizing unavailable — no ATR entered", not "0 contracts"; the journal says the same', async () => {
    broker.accounts = [{ id: 11, name: 'TPT-FUNDED-1', archived: false }]
    broker.balances = [{ accountId: 11, amount: 50000 }]
    render(<App auth={auth} />)
    await waitFor(() => expect(screen.getAllByText('Broker: connected').length).toBeGreaterThan(0))
    go('Session Check')
    expect(step4().querySelector('.size-card')).toBeNull()
    expect(step4().textContent).toMatch(/Sizing unavailable — no ATR entered/)
    expect(step4().textContent).not.toMatch(/0 contracts/)
    // the step list says Step 3's state once (V1.1: not repeated on the toggle)
    expect(document.querySelector('[data-testid="sc-goto-size"]').textContent).toMatch(/optional ATR-based size suggestion unavailable/)
    const doc = await logTrade()
    expect(doc.sizeSuggestion).toEqual({ available: false, reason: 'atr-not-entered', stopPts: null, contracts: null })
  })
})
