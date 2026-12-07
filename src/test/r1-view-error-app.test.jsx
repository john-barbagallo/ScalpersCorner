// SC-R1.5 (audit SC-005): one view of the app fails while drawing — the rest of the app stays, nothing stored changes.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'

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
const fail = vi.hoisted(() => ({ today: false, check: false }))
vi.mock('../ui/shell/TodayView.jsx', async (orig) => { const m = await orig(); return { ...m, default: (p) => { if (fail.today) throw new Error('synthetic failure 778899'); return m.default(p) } } })
vi.mock('../ui/shell/SessionCheckView.jsx', async (orig) => { const m = await orig(); return { ...m, default: (p) => { if (fail.check) throw new Error('synthetic failure 778899'); return m.default(p) } } })

const { default: App } = await import('../App.jsx')
const { goView } = await import('./nav.js')
const panel = (k) => document.getElementById(`view-panel-${k}`)
const boot = async () => {
  render(<App auth={{ user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
}
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); window.localStorage.clear(); fail.today = fail.check = false; vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('a failing view', () => {
  it('Today fails: the Session Check and the Journal still work, Try again brings Today back', async () => {
    fail.today = true
    window.localStorage.setItem('tc-synthetic', 'kept')
    await boot()
    expect(within(panel('today')).getByRole('alert').textContent).toMatch(/Today could not be shown/)
    expect(within(panel('today')).getByRole('alert').textContent).not.toContain('778899')
    goView('Session Check')
    expect(panel('check').querySelector('#sc-readiness')).toBeTruthy()
    goView('Journal')
    expect(panel('journal').hidden).toBe(false)
    expect(window.localStorage.getItem('tc-synthetic')).toBe('kept')
    fail.today = false
    goView('Today')
    fireEvent.click(within(panel('today')).getByRole('button', { name: 'Try again' }))
    expect(within(panel('today')).queryByRole('alert')).toBe(null)
  })
  it('the Session Check fails: it says NO-GO, never a blank or a go', async () => {
    fail.check = true
    await boot()
    goView('Session Check')
    expect(within(panel('check')).getByRole('alert').textContent).toMatch(/Session Check could not be shown.*Treat this as NO-GO/)
    expect(screen.queryByText(/^GO$/)).toBe(null)
  })
})
