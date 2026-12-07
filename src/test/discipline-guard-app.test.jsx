// S3 — Session Check behaviour in the real App: missing inputs are INCOMPLETE (never a pass), self-reported
// counts are labelled and session-scoped (expire at the 18:00 ET roll), the broker's own values are shown beside
// a self-report with conflicts flagged, and disconnected broker data is never presented as current.
// The clock is faked (Date + intervals only); Firestore and the account API are in-memory doubles.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act, waitFor } from '@testing-library/react'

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
const type = (label, value) => fireEvent.change(within(sc()).getByLabelText(label), { target: { value } })
async function settle() { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }


// DISCIPLINE GUARD V1 — the App wiring: Today's card, the Session Check's optional rules, the device record per sign-in.
describe('Discipline guard in the app (advisory, device-local)', () => {
  it('Today shows the optional guard; a voluntary pause is saved under this sign-in and survives a reload; the Session Check holds the rules apart from its checks', async () => {
    localStorage.clear()
    const first = render(<App auth={auth} />)
    await settle()
    const card = screen.getByTestId('guard-today')
    expect(within(card).getByTestId('guard-rules-line').textContent).toMatch(/the guard is off/)
    fireEvent.click(within(card).getByTestId('guard-start'))
    const keys = Object.keys(localStorage).filter((k) => k.startsWith('tc-guard-'))
    expect(keys).toHaveLength(1)
    expect(within(screen.getByTestId('guard-today')).getByTestId('guard-active')).toBeTruthy()
    first.unmount()
    vi.setSystemTime(new Date('2026-10-14T14:33:00Z'))
    render(<App auth={auth} />)
    await settle()
    expect(within(screen.getByTestId('guard-today')).getByTestId('guard-left').textContent).toMatch(/7:00/)
    // the rules: in Step 4, in their own disclosure, never part of the session checks
    go('Session Check')
    const g = sc().querySelector('[data-testid="sc-guard"]')
    expect(g).toBeTruthy()
    expect(g.textContent).toMatch(/advisory, never a session check/)
    expect(within(sc().querySelector('.gate-list')).queryByText(/guard/i)).toBeNull()
    expect(document.body.textContent).not.toMatch(/broker trading blocked|orders disabled|account locked|safe to trade/i)
  })
})
