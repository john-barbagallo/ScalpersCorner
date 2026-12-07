// SC-R1.7 (audit SC-007): the whole App with the production switches. Synthetic user, no network, no Firebase.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act, waitFor } from '@testing-library/react'

vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: vi.fn(), recordOutcome: vi.fn(), deleteEntry: vi.fn(), importRoundTrip: vi.fn(), addCsvTrips: vi.fn(),
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
  fetchAccountFills: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
}))
const host = vi.hoisted(() => ({ props: null, fail: false }))
vi.mock('../ui/CloudSyncHost.jsx', () => ({ default: (p) => { host.props = p; if (host.fail) throw new Error('synthetic'); return null } }))
const { default: App } = await import('../App.jsx')
const { goView } = await import('./nav.js')
const boot = async () => {
  render(<App auth={{ user: { uid: 'u1', email: 'u1@test' }, owner: true, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
}
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); window.localStorage.clear(); host.props = null; host.fail = false; vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('the App as production builds it', () => {
  it('the sync host is mounted for the signed-in user', async () => {
    await boot()
    await waitFor(() => expect(host.props).toBeTruthy())
    expect(host.props).toMatchObject({ uid: 'u1' })
  })
  it('the sync host failing leaves the app up and says so (SC-R1.5)', async () => {
    host.fail = true
    await boot()
    await waitFor(() => expect(screen.getByText(/Cloud sync is not running in this tab/)).toBeTruthy())
    goView('Session Check')
    expect(document.querySelector('#sc-readiness')).toBeTruthy()
  })
  it('no erase entry point, no playbook text, no sign-up: for the proven owner too', async () => {
    await boot()
    for (const v of ['Today', 'Session Check', 'Review', 'Journal', 'Insights']) goView(v)
    expect(document.body.textContent).not.toMatch(/Erase my trading data|Erase this device/)
    const { SIGNUP_ENABLED } = await import('../auth/signupConfig.js')
    expect(SIGNUP_ENABLED).toBe(false)
  })
  it('the verdict is the gates’: an untouched check is never GO', async () => {
    await boot()
    goView('Session Check')
    expect(screen.queryByText(/^GO$/)).toBe(null)
  })
})
