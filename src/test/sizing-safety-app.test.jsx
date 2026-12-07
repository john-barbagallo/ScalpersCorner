// Sizing safety in the real App: a negative or $0 balance — from the broker or typed — shows no contract count,
// says why, keeps the broker's own figure visible, is recorded as refused in the journal, and never touches the
// session checks (sizing is optional context; the cockpit stays advisory). A valid balance sizes as before.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act, waitFor } from '@testing-library/react'
import { rate as rateIn, ratingValue, isRating } from './ratingHelpers.js'

const logged = []
const broker = { amount: -500 }
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async (uid, d) => { logged.push(d) },
  recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: true, asOf: new Date(Date.now() - 60000).toISOString(), accounts: [{ id: 1, name: 'A' }], balances: [{ accountId: 1, amount: broker.amount }], positions: [] }),
  fetchAccountFills: async () => ({ version: 2, connected: true, asOf: new Date(Date.now() - 60000).toISOString(), openPosition: null, openPositions: [], unattributedFills: [], roundTrips: [] }),
}))

const { default: App } = await import('../App.jsx')
const { makeTradeDoc } = await import('../journal/schema.js')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

beforeEach(() => {
  logged.length = 0
  broker.amount = -500
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-14T14:30:00Z')) // Wed 10:30 EDT — inside window A
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

const sc = () => document.getElementById('view-panel-check')
const step4 = () => document.getElementById('sc-size')
const go = (name) => fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }))
const verdict = () => sc().querySelector('.verdict__value').textContent
const select = (label, value) => (isRating(label) ? rateIn(sc(), label, value) : fireEvent.change(within(sc()).getByLabelText(new RegExp(`^${label}`)), { target: { value } }))
const type = (label, value) => fireEvent.change(within(sc()).getByLabelText(label), { target: { value } })
function fillAll() {
  select('Focus', '7'); select('Stress', '3'); select('Sleep', '7')
  select('VIX bucket', 'NORMAL')
  type('Current ATR — 5-minute ATR(14), points', '4'); type('ATR baseline — 20-session reference', '4')
}
async function open() {
  render(<App auth={auth} />)
  await waitFor(() => expect(screen.getAllByText('Broker: connected').length).toBeGreaterThan(0))
  go('Session Check')
  fillAll()
}

describe('negative broker balance', () => {
  it('no contract count, the reason, and the broker figure marked not usable; the checks are unaffected', async () => {
    await open()
    expect(step4().querySelector('.size-card')).toBeNull()
    expect(step4().textContent).toMatch(/Sizing unavailable — The broker balance is negative \(-\$500\)/)
    expect(step4().textContent).toMatch(/Broker: -\$500 · A · 1m old · not usable for sizing/)
    // the step list says Step 3's state once (V1.1: not repeated on the toggle)
    expect(document.querySelector('[data-testid="sc-goto-size"]').textContent).toMatch(/optional ATR-based size suggestion unavailable/)
    expect(verdict()).toBe('Checks complete') // sizing is optional context; no gate reads the balance
    expect(step4().textContent).not.toMatch(/-1|-\d+ contracts/i)
  })

  it('a valid typed balance sizes as before, labelled, with the broker figure still shown', async () => {
    await open()
    type('Account balance ($)', '50000')
    expect(step4().querySelector('.size-card__num').textContent).toBe('20')
    expect(step4().textContent).toMatch(/Balance entered by you — not a broker value/)
    expect(step4().textContent).toMatch(/suggestion — confirm before entry/)
    expect(step4().textContent).toMatch(/Differs from the broker \(-\$500\)/)
  })

  it('a typed $0 gives no size and says so; a negative or unreadable entry is refused at the field', async () => {
    await open()
    type('Account balance ($)', '0')
    expect(step4().querySelector('.size-card')).toBeNull()
    expect(step4().textContent).toMatch(/The balance you entered is \$0\./)
    fireEvent.click(within(sc()).getByRole('button', { name: /^Step 3 · Risk & size/ })) // Step 3 is closed by default; its alert is read open
    type('Account balance ($)', '-100')
    expect(within(step4()).getByRole('alert').textContent).toMatch(/0 or more/)
    expect(step4().querySelector('.size-card')).toBeNull()
  })

  it('Log trade records the refused balance and no size; the engine never saw a negative balance', async () => {
    await open()
    fireEvent.click(within(sc()).getByRole('button', { name: 'Log trade' }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    const doc = makeTradeDoc(logged[0])
    expect(doc.inputsSnapshot).toMatchObject({ balance: null, balanceStatus: 'invalid', balanceInvalid: 'negative', balanceRejected: -500 })
    expect(doc.sizeSuggestion).toEqual({ available: false, reason: 'balance-invalid', stopPts: 5, contracts: null })
    expect(doc.engineDiagnostic.sizeSuggestion.contracts).toBe(0)
    expect(doc.sessionCheckState).toBe('complete')
  })
})

describe('positive broker balance (unchanged)', () => {
  it('sizes from the live balance exactly as before', async () => {
    broker.amount = 50000
    await open()
    expect(step4().querySelector('.size-card__num').textContent).toBe('20')
    expect(step4().textContent).not.toMatch(/Sizing unavailable/)
  })
})
