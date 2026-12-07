// Session Check · Discipline as a session flow, in the real App: Before trading -> Trading -> Limit reached, the
// 18:00 ET roll, a stale or disconnected broker, a conflicting self-report, and the CSV after the session.
// The loss-limit check itself is unchanged (engine + session/check.js); these tests pin that it still decides.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act, waitFor } from '@testing-library/react'

const broker = { mode: 'off' }
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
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
vi.mock('../feed/useVixFeed.js', () => ({
  useVixFeed: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
  default: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
}))

const { default: App } = await import('../App.jsx')
const { setLabDayCounts } = await import('../ui/review/labBridge.js')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-14T14:30:00Z')) // Wed 10:30 EDT, trade date 2026-10-14
  broker.mode = 'off'
})
afterEach(() => { cleanup(); setLabDayCounts(null); vi.useRealTimers(); vi.restoreAllMocks() })

const sc = () => document.getElementById('view-panel-check')
const flow = () => sc().querySelector('.sflow')
const gateState = (label) => within(sc().querySelector('.gate-list')).getByText(label).closest('.gate').className
const btn = (name) => within(sc()).getByRole('button', { name })
const settle = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }
async function open() {
  render(<App auth={auth} />)
  await settle()
  fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
}

describe('Before trading', () => {
  it('nothing is assumed: the step says what is needed before the first trade and the check stays incomplete', async () => {
    await open()
    expect(flow().textContent).toMatch(/Start trade date \d{4}-\d{2}-\d{2}/)
    expect(flow().textContent).toMatch(/The Session Check does not know your trades for trade date 2026-10-14 — nothing is assumed/)
    expect(flow().textContent).not.toMatch(/0 of 3/) // missing is never shown as zero
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
    // the count fields are not the first thing asked for before trading
    expect(sc().querySelector('.sflow__edit').open).toBe(false)
  })

  it('"Not started trading" is an explicit self-report of 0 / 0, labelled, and completes the loss-limit check', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    expect(flow().textContent).toMatch(/No trades yet — counts clear/)
    expect(flow().textContent).toMatch(/Trading also needs an open session window and the other session checks/)
    expect(flow().textContent).toMatch(/0 of 3 trades · 0 of 2 losing/)
    expect(sc().querySelector('.sflow [role="status"]').textContent).toBe('Recorded: 0 of 3 trades, 0 of 2 losing trades.')
    expect(flow().textContent).toMatch(/self-reported by you — not broker verified · trade date 2026-10-14/)
    expect(gateState('Loss limit')).toMatch(/gate--pass/)
    expect(within(sc().querySelector('.gate-list')).getByText(/self-reported — not broker verified/)).toBeTruthy()
    expect(within(sc()).getByLabelText('Trades taken this session').value).toBe('0')
  })
})

describe('During the session', () => {
  it('one trade taken, then a loss; a loss cannot exceed the trades; undo restores the last count', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    expect(btn('Last trade was a loss (+1 losing)').disabled).toBe(true)
    fireEvent.click(btn('+1 trade taken'))
    expect(flow().textContent).toMatch(/Trading/)
    expect(flow().textContent).toMatch(/1 of 3 trades · 0 of 2 losing/)
    expect(flow().textContent).toMatch(/Before another trade:.*Limit reached after 2 more trades or 2 more losing trades\. A count, not permission to trade/)
    expect(sc().querySelector('.sflow [role="status"]').textContent).toBe('Recorded: 1 of 3 trades, 0 of 2 losing trades.')
    fireEvent.click(btn('Last trade was a loss (+1 losing)'))
    expect(flow().textContent).toMatch(/1 of 3 trades · 1 of 2 losing/)
    fireEvent.click(btn('Undo last change'))
    expect(flow().textContent).toMatch(/1 of 3 trades · 0 of 2 losing/)
    expect(gateState('Loss limit')).toMatch(/gate--pass/)
  })

  it('limit reached: the check fails exactly as before and no +1 is offered', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    for (let i = 0; i < 3; i++) fireEvent.click(btn('+1 trade taken'))
    expect(flow().textContent).toMatch(/Limit reached — done for this trade date/)
    expect(flow().textContent).toMatch(/3 of 3 trades reached — no more trades until the 18:00 ET roll/)
    expect(within(sc()).queryByRole('button', { name: '+1 trade taken' })).toBeNull()
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
  })

  it('keyboard focus never falls to the page when the pressed button goes away', async () => {
    await open()
    const b = btn('Start session — no trades yet'); b.focus(); fireEvent.click(b)
    expect(document.activeElement.className).toBe('sflow__phase')
    expect(document.activeElement.textContent).toBe('No trades yet — counts clear')
    expect(document.activeElement.tagName).toBe('H3')
    for (let i = 0; i < 3; i++) { const p = btn('+1 trade taken'); p.focus(); fireEvent.click(p) }
    expect(document.activeElement.textContent).toMatch(/Limit reached/)
    const u = btn('Undo last change'); u.focus(); fireEvent.click(u)
    expect(document.activeElement.textContent).toBe('Trading')
  })

  it('the same counts typed in the fields give the identical check (verdict invariance)', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('Last trade was a loss (+1 losing)'))
    const viaButtons = [gateState('Loss limit'), sc().querySelector('.verdict__value').textContent]
    cleanup()
    await open()
    fireEvent.change(within(sc()).getByLabelText('Trades taken this session'), { target: { value: '1' } })
    fireEvent.change(within(sc()).getByLabelText('Losing trades this session'), { target: { value: '1' } })
    expect([gateState('Loss limit'), sc().querySelector('.verdict__value').textContent]).toEqual(viaButtons)
  })

  it('18:00 ET roll: the counts expire, the flow returns to Before your first trade, nothing carries over', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken'))
    act(() => { vi.setSystemTime(new Date('2026-10-14T22:00:30Z')); vi.advanceTimersByTime(20000) }) // 18:00 EDT
    expect(flow().textContent).toMatch(/Start trade date \d{4}-\d{2}-\d{2}/)
    expect(flow().textContent).toMatch(/trade date 2026-10-15/)
    expect(within(sc()).queryByRole('button', { name: 'Undo last change' })).toBeNull()
    expect(sc().querySelector('.sflow__edit').open).toBe(true) // shows the expiry notice
    expect(sc().textContent).toMatch(/Your entry for trade date 2026-10-14 expired at the 18:00 ET roll/)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
  })
})

describe('UX review fixes (App)', () => {
  it('outside the session window the card says so before anything else, at every phase but the limit', async () => {
    vi.setSystemTime(new Date('2026-10-14T20:30:00Z')) // 16:30 EDT: after the 10:00–15:00 window (SW-3)
    await open()
    expect(sc().querySelector('.sflow__window').textContent).toBe('Outside the session window — no trade until the window opens on the next trading day.')
    fireEvent.click(btn('Start session — no trades yet'))
    expect(sc().querySelector('.sflow__window')).toBeTruthy()
  })
  it('inside a window there is no window line', async () => {
    await open()
    expect(sc().querySelector('.sflow__window')).toBeNull()
  })
  it('the CSV for this trade date showing more than recorded is pointed out in the card (display only)', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken'))
    const before = gateState('Loss limit')
    act(() => { setLabDayCounts({ '2026-10-14': { trades: 2, losersGross: 0, provisional: 0, accounts: 1 } }) })
    expect(sc().querySelector('.sflow__csv').textContent).toMatch(/shows more trades than recorded here — correct the counts before another trade/)
    expect(sc().querySelector('.sflow__edit').open).toBe(true)
    expect(gateState('Loss limit')).toBe(before)
    expect(flow().textContent).toMatch(/1 of 3 trades/)
  })
})

describe('re-review fixes (App)', () => {
  it('a CSV already showing trades for this trade date: no "Not started trading"; asks for the counts', async () => {
    await open()
    act(() => { setLabDayCounts({ '2026-10-14': { trades: 2, losersGross: 1, provisional: 0, accounts: 1 } }) })
    expect(within(sc()).queryByRole('button', { name: 'Start session — no trades yet' })).toBeNull()
    expect(flow().textContent).toMatch(/your imported CSV already shows round trips for trade date 2026-10-14 — enter your counts/)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
  })

  it('an Undo whose minute passed (sleep, no tick yet) reverses nothing when clicked', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken'))
    vi.setSystemTime(new Date('2026-10-14T17:30:00Z')) // 3 h later, no clock tick yet: the button is still on screen
    fireEvent.click(btn('Undo last change'))
    expect(flow().textContent).toMatch(/Limit reached/)
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
  })

  it('a +1 in the seconds after the 18:00 roll (before the tick) writes nothing into the new trade date', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken'))
    vi.setSystemTime(new Date('2026-10-14T22:00:05Z')) // 18:00:05 EDT, card still shows trade date 10-14
    fireEvent.click(btn('+1 trade taken'))
    expect(flow().textContent).toMatch(/Start trade date \d{4}-\d{2}-\d{2}/) // the new trade date has no counts
    expect(flow().textContent).toMatch(/trade date 2026-10-15/)
    expect(within(sc()).getByLabelText('Trades taken this session').value).toBe('')
  })

  it('the outside-window line does not repeat itself', async () => {
    vi.setSystemTime(new Date('2026-10-14T13:30:00Z')) // 09:30 EDT: before the window
    await open()
    const line = sc().querySelector('.sflow__window').textContent
    expect(line.match(/outside (the )?session window/gi).length).toBe(1)
    expect(line).toBe('Outside the session window — no trade before it opens at 10:00 AM ET.')
  })
})

describe('safety review fixes (App)', () => {
  it('M2: a half-entered count is never overwritten by "Not started trading"', async () => {
    await open()
    fireEvent.change(within(sc()).getByLabelText('Trades taken this session'), { target: { value: '2' } })
    expect(within(sc()).queryByRole('button', { name: 'Start session — no trades yet' })).toBeNull()
    expect(flow().textContent).toMatch(/finish entering both counts/)
    expect(within(sc()).getByLabelText('Trades taken this session').value).toBe('2')
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
  })

  it('M3: Undo lasts one minute and is dropped when the counts are changed another way', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken'))
    expect(flow().textContent).toMatch(/Limit reached/)
    expect(btn('Undo last change')).toBeTruthy()
    act(() => { vi.setSystemTime(new Date('2026-10-14T14:31:30Z')); vi.advanceTimersByTime(20000) }) // 90 s later
    expect(within(sc()).queryByRole('button', { name: 'Undo last change' })).toBeNull()
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    cleanup()
    // V1.3 (D2): a reload on the same trade date brings the reached limit back — never a fresh "Start session"
    await open()
    expect(flow().textContent).toMatch(/Limit reached/)
    expect(within(sc()).queryByRole('button', { name: 'Start session — no trades yet' })).toBeNull()
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    cleanup()
    window.localStorage.clear() // another device / a cleared browser: a first visit again
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken'))
    fireEvent.change(within(sc()).getByLabelText('Trades taken this session'), { target: { value: '3' } })
    expect(within(sc()).queryByRole('button', { name: 'Undo last change' })).toBeNull() // a typed edit is never undone by it
  })
})

describe('Broker states', () => {
  it('broker disconnected: needs the trader (same as no broker)', async () => {
    await open()
    expect(flow().textContent).toMatch(/The Session Check does not know your trades for trade date 2026-10-14 — nothing is assumed/)
  })

  it('broker live: its verified counts are used, labelled, and cannot be bumped', async () => {
    broker.mode = 'live'
    render(<App auth={auth} />)
    await waitFor(() => expect(screen.getAllByText('Broker: connected').length).toBeGreaterThan(0))
    fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
    expect(flow().textContent).toMatch(/1 of 3 trades · 1 of 2 losing/)
    expect(flow().textContent).toMatch(/from your broker — verified per account and contract/)
    expect(within(sc()).queryByRole('button', { name: '+1 trade taken' })).toBeNull()
    expect(within(sc()).queryByRole('button', { name: 'Start session — no trades yet' })).toBeNull()
  })

  it('stale broker data is not used; the step says so and asks before another trade', async () => {
    broker.mode = 'live'
    render(<App auth={auth} />)
    await waitFor(() => expect(screen.getAllByText('Broker: connected').length).toBeGreaterThan(0))
    act(() => { vi.setSystemTime(new Date('2026-10-14T14:45:00Z')); vi.advanceTimersByTime(20000) })
    fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
    expect(flow().textContent).toMatch(/broker’s counts are stale|broker's counts are stale/)
    expect(flow().textContent).toMatch(/Before another trade/)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
  })

  it('a conflicting self-report opens the counts and blocks completion until resolved', async () => {
    broker.mode = 'live'
    render(<App auth={auth} />)
    await waitFor(() => expect(screen.getAllByText('Broker: connected').length).toBeGreaterThan(0))
    fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
    fireEvent.change(within(sc()).getByLabelText('Trades taken this session'), { target: { value: '0' } })
    fireEvent.change(within(sc()).getByLabelText('Losing trades this session'), { target: { value: '0' } })
    expect(flow().textContent).toMatch(/Your count differs from the broker/)
    expect(sc().querySelector('.sflow__edit').open).toBe(true)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
  })
})

describe('After the session — the CSV is retrospective evidence only', () => {
  it('CSV imported for this trade date: shown beside the session, the check and verdict unchanged', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken'))
    const before = [gateState('Loss limit'), sc().querySelector('.verdict__value').textContent]
    act(() => { setLabDayCounts({ '2026-10-14': { trades: 2, losersGross: 1, provisional: 0, accounts: 1 } }) })
    const a = sc().querySelector('.aftr')
    expect(a.textContent).toMatch(/Trade date 2026-10-14 · this session — still open/)
    expect(a.textContent).toMatch(/Reconstructed round trips2 .*Before fees.*· 1 lost/)
    expect(a.textContent).toMatch(/This session: 2 trades, 0 losing \(self-reported\)/)
    expect(a.textContent).toMatch(/Trade count matches/)
    expect(a.textContent).toMatch(/The CSV proves more losing trades than were recorded/)
    act(() => { setLabDayCounts({ '2026-10-14': { trades: 3, losersGross: 0, provisional: 0, accounts: 1 } }) })
    expect(sc().querySelector('.aftr').textContent).toMatch(/The CSV shows more completed trades than this session recorded/)
    act(() => { setLabDayCounts({ '2026-10-14': { trades: 1, losersGross: 0, provisional: 0, accounts: 1 } }) })
    expect(sc().querySelector('.aftr').textContent).toMatch(/The CSV shows fewer completed trades — a position still open/)
    expect(a.textContent).toMatch(/never changes a Session Check verdict you saw during the session/)
    expect([gateState('Loss limit'), sc().querySelector('.verdict__value').textContent]).toEqual(before) // no backfill
    expect(flow().textContent).toMatch(/2 of 3 trades · 0 of 2 losing/) // the CSV never replaces the session's count
  })

  it('after the roll, the CSV for the trade date that ended is shown alone, never as the new session\'s count', async () => {
    await open()
    act(() => { vi.setSystemTime(new Date('2026-10-14T22:00:30Z')); vi.advanceTimersByTime(20000) })
    act(() => { setLabDayCounts({ '2026-10-14': { trades: 3, losersGross: 2, provisional: 1, accounts: 2 } }) })
    const a = sc().querySelector('.aftr')
    expect(a.textContent).toMatch(/Trade date 2026-10-14 · completed at the 18:00 ET roll/)
    expect(a.textContent).toMatch(/Reconstructed round trips3 across 2 account labels, added together here.*Before fees.*· 2 lost.*Incomplete positions1 provisional round trip/)
    expect(flow().textContent).toMatch(/Start trade date \d{4}-\d{2}-\d{2}/)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
  })

  it('no CSV -> no after-session section', async () => {
    await open()
    expect(sc().querySelector('.aftr')).toBeNull()
  })
})
