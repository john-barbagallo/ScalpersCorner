// Review M2 — the VIX feed's bucket is a SUGGESTION until the trader confirms it for the current session; the
// confirmed value is a session-scoped entry that expires at the 18:00 ET roll like every other input.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'

vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, reason: 'http-500' }),
  fetchAccountFills: async () => ({ connected: false, reason: 'http-500' }),
}))
vi.mock('../feed/useVixFeed.js', () => ({
  useVixFeed: () => ({ status: 'ok', data: { value: 16.4, bucket: 'NORMAL', date: '2026-10-13' }, error: '', refresh: () => {} }),
  default: () => ({ status: 'ok', data: { value: 16.4, bucket: 'NORMAL', date: '2026-10-13' }, error: '', refresh: () => {} }),
}))

const { default: App } = await import('../App.jsx')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-14T14:30:00Z'))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

const sc = () => document.getElementById('view-panel-check')
const gateState = (label) => within(sc().querySelector('.gate-list')).getByText(label).closest('.gate').className

describe('VIX feed value needs confirmation for the session', () => {
  it('the close is suggested, not used, until confirmed; then labelled; after the roll an older close is NOT offered', async () => {
    render(<App auth={auth} />)
    await act(async () => { await Promise.resolve() })
    fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
    const card = () => sc().querySelector('.vix-card')
    expect(within(sc()).getByLabelText(/^VIX bucket/).value).toBe('')
    // trade date 2026-10-14 needs the 2026-10-13 close: the feed has it
    expect(card().textContent).toMatch(/VIX 16\.4/)
    expect(card().textContent).toMatch(/Previous close/)
    expect(card().textContent).toMatch(/Close of Tue, Oct 13, 2026/)
    expect(card().textContent).toMatch(/not a live quote/)
    expect(card().textContent).toMatch(/Not set for this session/)
    expect(gateState('Conditions')).toMatch(/gate--incomplete/)

    fireEvent.click(within(sc()).getByRole('button', { name: 'Use this close (NORMAL) for this session' }))
    expect(within(sc()).getByLabelText(/^VIX bucket/).value).toBe('NORMAL')
    expect(card().textContent).toMatch(/the Tue, Oct 13, 2026 close \(VIX 16\.4\), confirmed by you for trade date Wed, Oct 14, 2026/)

    act(() => { vi.setSystemTime(new Date('2026-10-14T22:00:30Z')); vi.advanceTimersByTime(20000) }) // 18:00 EDT roll
    // trade date 2026-10-15 needs the 2026-10-14 close; the feed still ends at 10-13 -> not updated, not confirmable
    expect(within(sc()).getByLabelText(/^VIX bucket/).value).toBe('')
    expect(card().textContent).toMatch(/Not updated/)
    expect(card().textContent).toMatch(/needs the close of Wed, Oct 14, 2026/)
    expect(within(sc()).queryByRole('button', { name: /Use this close/ })).toBeNull()
    expect(gateState('Conditions')).toMatch(/gate--incomplete/)
  })
})
