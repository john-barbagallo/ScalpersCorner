// Session Check with broker fills that are NOT verified (an older server pairs fills across accounts and contracts):
// the broker's trade / loss counts are not used, the step says why and asks for both self-reports. SYNTHETIC data.
// DETERMINISTIC CLOCK: every timestamp below is absolute and the clock is pinned (as in session-check-app.test.jsx).
// The fixtures used to be "now − 10 min", so between 18:00 and 18:10 ET the unattributed fill fell on the PREVIOUS
// ES trading day and the "today" assertion failed. That boundary is now tested on purpose (last describe).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'

let shape = 'old'
const NOW = '2026-10-14T14:30:00Z' // Wed 10:30 EDT, mid-session
let unattributedAt = '2026-10-14T14:20:00Z' // 10:20 EDT, today
vi.mock('../journal/firestore.js', () => ({ subscribeJournal: (uid, onData) => { onData([]); return () => {} }, logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {} }))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: true, asOf: '2026-10-14T14:29:00Z', accounts: [{ id: 11, name: 'SIM', archived: false }], balances: [{ accountId: 11, amount: 50000 }], positions: [] }),
  fetchAccountFills: async () => {
    const trips = [{ tripKey: 'k1', fillIds: [1, 2], exitTs: '2026-10-14T14:00:00Z', realizedPnl: -20, accountId: 11, attribution: 'order-join' }]
    const base = { connected: true, asOf: new Date(Date.now() - 60000).toISOString(), roundTrips: trips, openPosition: null }
    return shape === 'old' ? base : { ...base, version: 2, openPositions: [], unattributedFills: shape === 'unattributed' ? [{ id: 3, timestamp: unattributedAt }] : [] }
  },
}))
const { default: App } = await import('../App.jsx')
beforeEach(() => {
  unattributedAt = '2026-10-14T14:20:00Z'
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }) // timeouts stay real (waitFor)
  vi.setSystemTime(new Date(NOW))
})
afterEach(() => { cleanup(); vi.useRealTimers() })
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }
const check = () => document.getElementById('view-panel-check')

describe('Session Check and unverified broker counts', () => {
  it('older server response: counts not used, the reason is shown, both self-reports required', async () => {
    shape = 'old'
    render(<App auth={auth} />)
    fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
    await waitFor(() => expect(check().textContent).toMatch(/The broker.s counts are not used: the broker data is not separated by account and contract \(older server\)/))
    expect(check().textContent).toMatch(/Enter both counts yourself for this session/)
  })
  it('an unattributed fill today: counts not used, reason shown', async () => {
    shape = 'unattributed'
    render(<App auth={auth} />)
    fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
    await waitFor(() => expect(check().textContent).toMatch(/some of today.s fills could not be matched to an account/))
  })
  it('verified response: the broker counts are used, no self-report demanded', async () => {
    shape = 'v2'
    render(<App auth={auth} />)
    fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
    // the broker's own trade count is shown only once the fills arrived AND verified, so the absence check below
    // cannot pass before the data lands
    await waitFor(() => expect(check().textContent).toMatch(/Trades taken this session\W*Broker: \d/))
    expect(check().textContent).not.toMatch(/counts are not used|enter both counts/i)
  })
})

describe('Today / Session Check wording with unverified counts', () => {
  it('the session check says the broker counts are not verified (not "not connected"), and the loss limit is incomplete', async () => {
    shape = 'old'
    render(<App auth={auth} />)
    fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
    await waitFor(() => expect(check().textContent).toMatch(/the broker.s counts are not verified \(account \/ contract\) and no self-report entered/))
    expect(check().textContent).not.toMatch(/broker not connected and no self-report/)
  })
})

describe('the 18:00 ET trading-day roll (deterministic)', () => {
  // clock 18:05 EDT on Wed 2026-10-14 = trading day Thu 2026-10-15
  it('an unattributed fill at 17:55 ET belongs to the previous trading day: it does not block the new session', async () => {
    vi.setSystemTime(new Date('2026-10-14T22:05:00Z'))
    shape = 'unattributed'
    unattributedAt = '2026-10-14T21:55:00Z'
    render(<App auth={auth} />)
    fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
    // the broker's own trade count is shown only once the fills arrived AND verified, so the absence check below
    // cannot pass before the data lands
    await waitFor(() => expect(check().textContent).toMatch(/Trades taken this session\W*Broker: \d/))
    expect(check().textContent).not.toMatch(/could not be matched to an account/)
  })
  it('an unattributed fill at 18:02 ET is in the new trading day: counts not used', async () => {
    vi.setSystemTime(new Date('2026-10-14T22:05:00Z'))
    shape = 'unattributed'
    unattributedAt = '2026-10-14T22:02:00Z'
    render(<App auth={auth} />)
    fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
    await waitFor(() => expect(check().textContent).toMatch(/some of today.s fills could not be matched to an account/))
  })
})
