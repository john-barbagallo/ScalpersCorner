// V1.3 final release gate (the reviewer, 2026-10-31) — Session Check recovery from corrupted, missing, tampered and
// cross-tab-modified device state, in the real App: a reached limit never clears silently, recovery takes the owner's
// own entry, missing or inconsistent data never reads as zero activity, and a stale tab never lowers newer counts.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'
import { rate as rateIn, ratingValue, isRating } from './ratingHelpers.js'

vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
  fetchAccountFills: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
}))
vi.mock('../feed/useVixFeed.js', () => ({
  useVixFeed: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
  default: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
}))

const { default: App } = await import('../App.jsx')
const { entriesKey, entriesRecord } = await import('../session/entryStore.js')
const { makeEntry } = await import('../session/entries.js')
const { labStorageScope } = await import('../review/storageScope.js')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }
const KEY = entriesKey(labStorageScope('u1'))

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-14T14:30:00Z')) // Wed 10:30 EDT, trade date 2026-10-14 (window open)
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

const sc = () => document.getElementById('view-panel-check')
const flow = () => sc().querySelector('.sflow')
const gateState = (label) => within(sc().querySelector('.gate-list')).getByText(label).closest('.gate').className
const btn = (name) => within(sc()).getByRole('button', { name })
const noBtn = (name) => within(sc()).queryByRole('button', { name })
const settle = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }
async function open() {
  render(<App auth={auth} />)
  await settle()
  fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
}
async function reload() { cleanup(); await open() }
const select = (label, v) => (isRating(label) ? rateIn(sc(), label, v) : fireEvent.change(within(sc()).getByLabelText(label, { exact: true }), { target: { value: v } }))
const later = (s) => vi.setSystemTime(new Date(Date.now() + s * 1000))
const disk = () => JSON.parse(window.localStorage.getItem(KEY))
const fromOtherTab = (entries) => { const t = Date.now(); const r = entriesRecord(entries, '2026-10-14', t); window.localStorage.setItem(KEY, JSON.stringify(r)); return r }
const event = (newValue) => act(() => { window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue, storageArea: window.localStorage })) })
async function reachLimit() {
  fireEvent.click(btn('Start session — no trades yet'))
  fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken'))
  expect(flow().textContent).toMatch(/Limit reached/)
  act(() => { later(120); vi.advanceTimersByTime(2000) }) // past the Undo minute
}

describe('missing or inconsistent data is never zero activity', () => {
  it('a corrupted record after a reached limit: no count shown as 0, the loss gate is incomplete, no one-tap start', async () => {
    await open(); await reachLimit()
    cleanup()
    window.localStorage.setItem(KEY, '{"v":1,"tradeDate":"2026-10-14","entr')
    await open()
    expect(screen.getByTestId('sc-restore-invalid')).toBeTruthy()
    expect(flow().textContent).not.toMatch(/\b0 of 3 trades/)
    expect(flow().textContent).toMatch(/enter both counts/)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
    expect(noBtn('Start session — no trades yet')).toBeNull()
    expect(within(sc()).getByLabelText('Trades taken this session').value).toBe('')
  })
  it('a record lost on a used trade date reads as unknown, not as a fresh 0-trade day', async () => {
    await open(); await reachLimit()
    cleanup()
    window.localStorage.removeItem(KEY)
    await open()
    expect(screen.getByTestId('sc-restore-invalid')).toBeTruthy()
    expect(flow().textContent).not.toMatch(/\b0 of 3 trades/)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
    expect(noBtn('Start session — no trades yet')).toBeNull()
  })
  it('recovery is the owner\'s own entry of both counts; it is labelled as typed, and a reload still withholds the one-tap start', async () => {
    window.localStorage.setItem(KEY, 'garbage')
    await open()
    const details = sc().querySelector('details.sflow__edit'); if (details) details.open = true
    fireEvent.change(within(sc()).getByLabelText('Trades taken this session'), { target: { value: '3' } })
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/) // one count is not enough
    fireEvent.change(within(sc()).getByLabelText('Losing trades this session'), { target: { value: '0' } })
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    expect(screen.queryByTestId('sc-restored')).toBeNull()
    expect(disk().blockStart).toBe(true)
    await reload()
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    expect(noBtn('Start session — no trades yet')).toBeNull()
  })
})

describe('another tab modifies the record', () => {
  it('an unreadable record from another tab never clears this tab\'s reached limit', async () => {
    await open(); await reachLimit()
    window.localStorage.setItem(KEY, '{broken'); event('{broken')
    expect(screen.getByTestId('sc-restore-invalid')).toBeTruthy()
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    expect(noBtn('Start session — no trades yet')).toBeNull()
  })
  it('a record from a tab that never saw the limit (older counts, no latch) does not lift it', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken'))
    const stale = disk().entries // the other tab's view: 2 trades, written before this tab's third
    later(5)
    fireEvent.click(btn('+1 trade taken'))
    expect(flow().textContent).toMatch(/Limit reached/)
    later(5)
    const r = fromOtherTab({ ...stale, focus: makeEntry(6, Date.now()) }) // the stale tab edits Focus
    event(JSON.stringify(r))
    expect(flow().textContent).toMatch(/Limit reached/)
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    expect(disk().entries.limitLatch.value).toEqual({ trades: 3, losses: 0 })
  })
  it('a stale tab editing another field never writes its older counts over newer ones', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken')) // this tab: 1 of 3
    later(10)
    const t = Date.now()
    fromOtherTab({ ...disk().entries, trades: makeEntry(2, t), losses: makeEntry(0, t) }) // other tab: 2, event not seen yet
    later(10)
    select('Focus', '7') // this tab writes
    expect(disk().entries.trades.value).toBe(2)
    expect(disk().entries.focus.value).toBe(7)
    expect(flow().textContent).toMatch(/2 of 3 trades/)
  })
  it('the other tab\'s own Undo (newer counts below the limit) is adopted', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken'))
    later(5)
    const { limitLatch, ...rest } = disk().entries
    expect(limitLatch).toBeTruthy()
    const t = Date.now()
    const r = fromOtherTab({ ...rest, trades: makeEntry(2, t), losses: makeEntry(0, t) })
    event(JSON.stringify(r))
    expect(flow().textContent).toMatch(/2 of 3 trades/)
  })
})

describe('account isolation and the roll', () => {
  it('each signed-in user has their own record; another user\'s reached limit is never read', async () => {
    await open(); await reachLimit()
    cleanup()
    render(<App auth={{ user: { uid: 'u2', email: 'u2@test' }, projectId: 'test', signOut: () => {} }} />)
    await settle()
    fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
    expect(screen.queryByTestId('sc-restored')).toBeNull()
    expect(flow().textContent).not.toMatch(/Limit reached/)
    expect(entriesKey(labStorageScope('u2'))).not.toBe(KEY)
    expect(disk().entries.limitLatch.value).toEqual({ trades: 3, losses: 0 }) // u1's record untouched
  })
  it('a reached limit holds until 18:00 ET and not past it; the next trade date starts unknown', async () => {
    await open(); await reachLimit()
    vi.setSystemTime(new Date('2026-10-14T21:59:00Z')); await reload()
    expect(flow().textContent).toMatch(/Limit reached/)
    vi.setSystemTime(new Date('2026-10-14T22:01:00Z')); await reload()
    expect(flow().textContent).not.toMatch(/Limit reached/)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
  })
})
