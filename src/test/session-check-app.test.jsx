// S3 — Session Check behaviour in the real App: missing inputs are INCOMPLETE (never a pass), self-reported
// counts are labelled and session-scoped (expire at the 18:00 ET roll), the broker's own values are shown beside
// a self-report with conflicts flagged, and disconnected broker data is never presented as current.
// The clock is faked (Date + intervals only); Firestore and the account API are in-memory doubles.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act, waitFor } from '@testing-library/react'
import { rate as rateIn, ratingValue, isRating } from './ratingHelpers.js'

const logged = []
const broker = { mode: 'off' }
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async (uid, d) => { logged.push(d) },
  recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => (broker.mode === 'off' ? { connected: false, reason: 'http-500' }
    : { connected: true, asOf: new Date(Date.now() - 60000).toISOString(), accounts: [{ id: 1, name: 'A' }], balances: [{ accountId: 1, amount: 50000 }], positions: [] }),
  fetchAccountFills: async () => (broker.mode === 'off' ? { connected: false, reason: 'http-500' }
    : { version: 2, connected: true, asOf: new Date(Date.now() - 60000).toISOString(), openPosition: null, openPositions: [], unattributedFills: [],
      roundTrips: [{ tripKey: 'k1', exitTs: new Date(Date.now() - 30 * 60000).toISOString(), realizedPnl: -20, grossPnl: -18, commission: 2, accountId: 11, attribution: 'order-join' }] }),
}))

const { default: App } = await import('../App.jsx')
// whole-App journeys (many renders per test): the time budget of the other App-level files (owner-ux-repairs,
// session-risk-app, ...). 2026-11-14: 3-4 s alone, but 18-22 s under full-suite load on a slow machine (A/B against
// 658f777 alone: same cost) — a budget, not an assertion; every expectation is unchanged.
vi.setConfig({ testTimeout: 60000 })
const { makeTradeDoc } = await import('../journal/schema.js')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

beforeEach(() => {
  logged.length = 0
  broker.mode = 'off'
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-14T14:30:00Z')) // Wed 10:30 EDT — inside window A
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

const sc = () => document.getElementById('view-panel-check')
const go = (name) => fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }))
const verdict = () => sc().querySelector('.verdict__value').textContent
const gateState = (label) => within(sc().querySelector('.gate-list')).getByText(label).closest('.gate').className
const select = (label, value) => (isRating(label) ? rateIn(sc(), label, value) : fireEvent.change(within(sc()).getByLabelText(new RegExp(`^${label}`)), { target: { value } }))
const type = (label, value) => fireEvent.change(within(sc()).getByLabelText(label), { target: { value } })
async function settle() { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }

function fillAll() {
  select('Focus', '7'); select('Stress', '3'); select('Sleep', '7')
  select('VIX bucket', 'NORMAL')
  type('Current ATR — 5-minute ATR(14), points', '4'); type('ATR baseline — 20-session reference', '4')
}

describe('Session Check — completion states', () => {
  it('a fresh session shows nothing passed by default: readiness, conditions and discipline are incomplete', async () => {
    render(<App auth={auth} />)
    await settle()
    go('Session Check')
    expect(verdict()).toBe('Checks incomplete')
    expect(gateState('Readiness')).toMatch(/gate--incomplete/)
    expect(gateState('Conditions')).toMatch(/gate--incomplete/)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
    expect(gateState('Session window')).toMatch(/gate--pass/)
    // no rating, bucket or ATR is pre-filled
    expect(ratingValue(sc(), 'Focus')).toBe('')
    expect(within(sc()).getByLabelText(/^VIX bucket/).value).toBe('')
    expect(within(sc()).getByLabelText('Current ATR — 5-minute ATR(14), points').value).toBe('')
    // ATR state, in Step 2 (the command center above the steps has its own 'not entered' counts)
    expect(within(document.getElementById('sc-conditions')).getByText('not entered')).toBeTruthy()
  })

  it('with the broker disconnected, both counts must be self-reported; then the check completes, labelled', async () => {
    render(<App auth={auth} />)
    await settle()
    go('Session Check')
    fillAll()
    expect(verdict()).toBe('Checks incomplete') // counts still missing
    expect(sc().querySelector('.sc-need').textContent).toMatch(/enter both counts/)
    type('Trades taken this session', '1')
    expect(verdict()).toBe('Checks incomplete') // one count is not enough
    type('Losing trades this session', '0')
    expect(verdict()).toBe('Checks complete')
    expect(within(sc()).getAllByText(/Self-reported — not broker verified · trade date 2026-10-14 · expires 18:00 ET/)).toHaveLength(2)
    expect(within(sc()).getAllByText('Broker: not available').length).toBeGreaterThan(0)
  })

  it('self-reported counts at the cap fail the discipline check', async () => {
    render(<App auth={auth} />)
    await settle()
    go('Session Check')
    fillAll()
    type('Trades taken this session', '3'); type('Losing trades this session', '1')
    expect(verdict()).toBe('Check failed')
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
  })

  it('every entry expires at the 18:00 ET roll — the next trade date starts incomplete, with a notice', async () => {
    render(<App auth={auth} />)
    await settle()
    go('Session Check')
    fillAll()
    type('Trades taken this session', '1'); type('Losing trades this session', '0')
    act(() => { vi.setSystemTime(new Date('2026-10-14T21:59:00Z')); vi.advanceTimersByTime(20000) }) // 17:59 EDT
    expect(within(sc()).getByLabelText('Trades taken this session').value).toBe('1')
    act(() => { vi.setSystemTime(new Date('2026-10-14T22:00:30Z')); vi.advanceTimersByTime(20000) }) // 18:00 EDT
    expect(within(sc()).getByLabelText('Trades taken this session').value).toBe('')
    expect(ratingValue(sc(), 'Focus')).toBe('')
    expect(within(sc()).getAllByText('Your entry for trade date 2026-10-14 expired at the 18:00 ET roll.')).toHaveLength(2) // trades + losses
    expect(within(sc()).getByText(/Your ratings for trade date 2026-10-14 expired/)).toBeTruthy()
    expect(sc().textContent).toMatch(/trade date 2026-10-15/)
  })

  it('a partial readiness entry that breaches a floor fails at once', async () => {
    render(<App auth={auth} />)
    await settle()
    go('Session Check')
    select('Stress', '8')
    expect(gateState('Readiness')).toMatch(/gate--fail/)
    expect(verdict()).toBe('Check failed')
  })
})

describe('Session Check — broker connected: live values beside self-reports', () => {
  it('shows the broker counts, uses them when nothing is self-reported, and flags a conflicting self-report', async () => {
    broker.mode = 'live'
    render(<App auth={auth} />)
    await waitFor(() => expect(screen.getAllByText('Broker: connected').length).toBeGreaterThan(0))
    go('Session Check')
    fillAll()
    expect(verdict()).toBe('Checks complete') // 1 trade, 1 loss from the broker
    const tradesBox = within(sc()).getByLabelText('Trades taken this session').closest('.srf')
    expect(within(tradesBox).getByText(/Broker:/).textContent).toMatch(/Broker: 1/)
    type('Trades taken this session', '0')
    expect(within(tradesBox).getByText(/Differs from the broker \(1\)/)).toBeTruthy()
    expect(verdict()).toBe('Checks incomplete') // a conflicting self-report never completes the check
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
    expect(within(tradesBox).getByText(/Self-reported — not broker verified/)).toBeTruthy()
    // the broker's value stays visible beside the self-report
    expect(within(tradesBox).getByText(/Broker:/).textContent).toMatch(/Broker: 1/)
  })

  it('a broker read older than 10 minutes is labelled stale, never current', async () => {
    broker.mode = 'live'
    render(<App auth={auth} />)
    await waitFor(() => expect(screen.getAllByText('Broker: connected').length).toBeGreaterThan(0))
    act(() => { vi.setSystemTime(new Date('2026-10-14T14:45:00Z')); vi.advanceTimersByTime(20000) })
    expect(screen.getAllByText('Broker: stale').length).toBeGreaterThan(0)
    go('Session Check')
    expect(within(sc()).getAllByText(/STALE — not current/).length).toBeGreaterThan(0)
    fillAll()
    expect(verdict()).toBe('Checks incomplete') // stale broker counts are not current evidence
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
  })
})

describe('Session Check — balance and sizing provenance', () => {
  it('no broker and no entry -> sizing unavailable; a typed balance is labelled and sizes the suggestion', async () => {
    render(<App auth={auth} />)
    await settle()
    go('Session Check')
    expect(within(sc()).getByText(/Sizing unavailable/)).toBeTruthy()
    type('Current ATR — 5-minute ATR(14), points', '4') // a size needs a stop width too (no ATR -> "Sizing unavailable", never "0 contracts")
    expect(within(sc()).getByText(/Sizing unavailable/)).toBeTruthy()
    type('Account balance ($)', '50000')
    expect(within(sc()).getByText(/Balance entered by you — not a broker value/)).toBeTruthy()
    expect(within(sc()).queryByText(/Sizing unavailable/)).toBeNull()
  })

  it('one ATR: the Step 2 ATR is the stop ATR in Step 3 (no second, unlinked input)', async () => {
    render(<App auth={auth} />)
    await settle()
    go('Session Check')
    expect(within(sc()).getByText('not entered yet')).toBeTruthy()
    fireEvent.click(within(sc()).getByRole('button', { name: /^Step 3 · Risk & size/ })) // Step 3 is closed by default
    expect(within(sc()).getByRole('button', { name: /Go to Market conditions · enter ATR/ })).toBeTruthy()
    // numeric inputs in the whole check: ATR, ATR baseline (number, no stepping), trades, losses, balance (text with a
    // numeric keypad, so the browser can never step them to 0) — no second ATR
    expect(sc().querySelectorAll('input[type=number]')).toHaveLength(2)
    // + V3.2: the stop distance and the number of contracts of Risk & size's dollar risk (the trader's own; never an ATR)
    // + V4: the optional risk budget the trader types (dollars; never read from a balance)
    // + Execution Intelligence V1: the optional "Save this as a trade plan" adds intended entry and initial target (decimal text)
    const gd = sc().querySelector('[data-testid="sc-guard"]'); gd.open = true; fireEvent(gd, new Event('toggle')) // the optional rules render once opened
    const numeric = [...sc().querySelectorAll('input[type=text][inputmode=numeric], input[type=text][inputmode=decimal]')]
    // + Discipline Guard V1: the optional, advisory personal rules (seconds, counts, minutes — never an ATR), in their own disclosure
    expect(numeric.filter((i) => !i.closest('.sc-guard'))).toHaveLength(8)
    expect(numeric.filter((i) => i.closest('.sc-guard'))).toHaveLength(5)
    expect(within(sc()).getAllByLabelText('Current ATR — 5-minute ATR(14), points')).toHaveLength(1)
    type('Current ATR — 5-minute ATR(14), points', '6')
    expect(sc().querySelector('.sc-derived').textContent).toMatch(/6 pts/)
    expect(sc().querySelector('.sc-derived').textContent).toMatch(/6 pts \(the ATR entered in Step 2 · Market conditions\)/)
    expect(within(sc()).getByRole('button', { name: /Change in Step 2 · Market conditions/ })).toBeTruthy()
  })
})

describe('Log trade — journal provenance (S3)', () => {
  it('an untouched cockpit logs "not entered" values, never placeholder readings', async () => {
    render(<App auth={auth} />)
    await settle()
    fireEvent.click(within(document.getElementById('view-panel-today')).getByRole('button', { name: 'Log trade' }))
    await settle()
    expect(logged).toHaveLength(1)
    const snap = logged[0].inputsSnapshot
    expect(snap.provenanceVersion).toBe(3)
    // the stored record (makeTradeDoc, as journal/firestore.js writes it): the check is the verdict, not the engine
    const doc = makeTradeDoc(logged[0])
    expect(doc.sessionCheckState).toBe('incomplete')
    expect(doc.goNoGo).toBeNull()
    expect(doc.engineDiagnostic.basis).toMatch(/^diagnostic only/)
    expect(doc.sizeSuggestion).toMatchObject({ available: false, reason: 'atr-not-entered', contracts: null })
    expect(snap.readsRaw.close).toBeNull()
    expect(snap.readsProvenance.close).toBe('not-entered')
    expect(snap.readiness).toBeNull()
    expect(snap.regimeSignals.vixBucket).toBeNull()
    expect(snap.atr.state).toBeNull()
    expect(snap.sessionCheck.state).toBe('incomplete')
    expect(snap.tradeDate).toBe('2026-10-14')
    expect(JSON.stringify(snap)).not.toMatch(/5005|5012|4990/)
    expect(screen.getAllByText(/Logged to the journal at/).length).toBeGreaterThan(0)
  })

  it('entered values are logged with their source', async () => {
    render(<App auth={auth} />)
    await settle()
    go('Session Check')
    fillAll()
    type('Trades taken this session', '1'); type('Losing trades this session', '0')
    fireEvent.click(within(sc()).getByRole('button', { name: 'Log trade' }))
    await settle()
    const snap = logged[0].inputsSnapshot
    expect(snap.readiness).toEqual({ focus: 7, stress: 3, sleep: 7 })
    expect(snap.vixSource).toBe('user-entered')
    expect(snap.atr).toMatchObject({ value: 4, baseline: 4, state: 'NORMAL', provenance: 'user-entered' })
    expect(snap.tradeCountProvenance).toBe('self-reported')
    expect(snap.sessionCheck.state).toBe('complete')
    const doc = makeTradeDoc(logged[0])
    expect(doc.sessionCheckState).toBe('complete')
    expect(doc.goNoGo).toBeNull()
    // broker disconnected and no balance typed: the stop is known, the contract count is not suggested
    expect(doc.sizeSuggestion).toEqual({ available: false, reason: 'balance-not-available', stopPts: 5, contracts: null })
  })

  it('with a typed balance the record carries the labelled size suggestion', async () => {
    render(<App auth={auth} />)
    await settle()
    go('Session Check')
    fillAll()
    type('Trades taken this session', '1'); type('Losing trades this session', '0')
    type('Account balance ($)', '50000')
    fireEvent.click(within(sc()).getByRole('button', { name: 'Log trade' }))
    await settle()
    const doc = makeTradeDoc(logged[0])
    expect(doc.sessionCheckState).toBe('complete')
    expect(doc.sizeSuggestion).toEqual({ available: true, reason: null, stopPts: 5, contracts: 20, label: 'suggestion — confirm before entry' })
    expect(doc.inputsSnapshot.balanceProvenance).toBe('self-reported')
  })
})

describe('self-reported counts accept only whole numbers of 0 or more (review L2)', () => {
  it('a negative or fractional count is refused, clears the value and says why', async () => {
    render(<App auth={auth} />)
    await settle()
    go('Session Check')
    type('Trades taken this session', '2')
    type('Trades taken this session', '2.5')
    expect(within(sc()).getByRole('alert').textContent).toMatch(/whole number of 0 or more/)
    expect(within(sc()).queryByText(/Self-reported — not broker verified/)).toBeNull()
    type('Trades taken this session', '-1')
    expect(within(sc()).getByLabelText('Trades taken this session').getAttribute('aria-invalid')).toBe('true')
    type('Trades taken this session', '1')
    expect(within(sc()).queryByRole('alert')).toBeNull()
  })
})
