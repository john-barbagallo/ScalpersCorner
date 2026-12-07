// §25 broker import off in the real App: the panel says "Broker import off" (no Retry, no setup link), the 5-minute
// broker poll stops after the first import-off answer, and the trade/loss counts ask for the trader's own entries.
// The account API and Firestore are inert doubles — no network.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act, within } from '@testing-library/react'

const calls = { snap: 0, fills: 0 }
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {}, addCsvTrips: async () => [],
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => { calls.snap++; return { connected: false, importOff: true, reason: 'import-off' } },
  fetchAccountFills: async () => { calls.fills++; return { connected: false, importOff: true, reason: 'import-off' } },
}))

const { default: App } = await import('../App.jsx')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('broker import off (App)', () => {
  it('stops the broker poll after the import-off answer; the Account panel says so with no Retry or setup link', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    Element.prototype.scrollIntoView = vi.fn()
    render(<App auth={auth} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(calls).toEqual({ snap: 1, fills: 1 })
    // three poll periods later: still the one call each
    await act(async () => { await vi.advanceTimersByTimeAsync(16 * 60 * 1000) })
    expect(calls).toEqual({ snap: 1, fills: 1 })
    const box = document.querySelector('.acct-importoff')
    expect(box).toBeTruthy()
    expect(box.textContent).toMatch(/Broker import off/)
    expect(box.textContent).toMatch(/does not read your Tradovate account/)
    expect(within(box).queryByRole('button')).toBeNull() // nothing here can turn import on
    expect(document.body.textContent).not.toMatch(/TRADOVATE_ACCOUNT_SETUP/)
  })
})
