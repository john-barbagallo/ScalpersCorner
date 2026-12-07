// V1.3 (D2/D3) — Session Check entries on this device, in the real App: a reload restores them (labelled), a reached
// limit is never reset by a reload / a lower count / a cleared field, an unreadable record and a Journal trade today
// both keep the one-tap "Start session" away (fail closed), the 18:00 ET roll expires the record (also on the DST
// change), another tab's counts are adopted and a stale tap writes nothing, and remembered values are only suggestions.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'
import { rate as rateIn, ratingValue, isRating } from './ratingHelpers.js'

const journalDocs = { list: [] }
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData(journalDocs.list); return () => {} },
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
const { entriesKey } = await import('../session/entryStore.js')
const { labStorageScope } = await import('../review/storageScope.js')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }
const KEY = entriesKey(labStorageScope('u1'))

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-14T14:30:00Z')) // Wed 10:30 EDT, trade date 2026-10-14 (window open)
  journalDocs.list = []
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

describe('reload restores today\'s entries (D2)', () => {
  it('readiness, conditions and counts come back labelled "restored"; the check reads exactly as before', async () => {
    await open()
    select('Focus', '7'); select('Stress', '3'); select('Sleep', '8')
    fireEvent.change(within(sc()).getByLabelText('Current ATR — 5-minute ATR(14), points'), { target: { value: '6.5' } })
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken'))
    const before = { flow: flow().textContent.replace(/Recorded:.*$/, ''), loss: gateState('Loss limit'), readiness: gateState('Readiness') }
    expect(window.localStorage.getItem(KEY)).toBeTruthy()
    expect(window.localStorage.getItem(KEY)).not.toMatch(/u1@test|"u1"/) // no identifier in the stored record
    await reload()
    expect(screen.getByTestId('sc-restored').textContent).toMatch(/Restored from this device: 6 entries you made for trade date 2026-10-14/)
    expect(ratingValue(sc(), 'Focus')).toBe('7')
    expect(within(sc()).getByLabelText('Current ATR — 5-minute ATR(14), points').value).toBe('6.5')
    expect(flow().textContent).toMatch(/1 of 3 trades · 0 of 2 losing/)
    expect(noBtn('Start session — no trades yet')).toBeNull()
    expect(gateState('Loss limit')).toBe(before.loss)
    expect(gateState('Readiness')).toBe(before.readiness)
  })
})

describe('a reached limit is authoritative for the trade date', () => {
  it('a reload, a lower typed count or a cleared field never re-opens the session', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('Last trade was a loss (+1 losing)'))
    fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('Last trade was a loss (+1 losing)'))
    expect(flow().textContent).toMatch(/Limit reached/)
    act(() => { vi.setSystemTime(new Date('2026-10-14T14:33:00Z')); vi.advanceTimersByTime(2000) }) // the Undo minute is over
    await reload()
    expect(flow().textContent).toMatch(/Limit reached — done for this trade date/)
    // 2026-11-13: the rule is stated once, in the Restriction panel (UX review M5); the flow card points to it
    expect(flow().textContent).toMatch(/Kept on this device — see Restriction above/)
    expect(within(sc()).getByTestId('ca-limit').textContent).toMatch(/A lower count, a newer CSV or a correction never lifts it\. The one exception: if a “\+1” tap reached it by mistake, “Undo last change” appears under the count buttons for one minute after that tap/) // V3 wording (blind review)
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    // typing a lower count, or clearing it, does not lower the count the check reads
    const details = sc().querySelector('details.sflow__edit'); if (details) details.open = true
    fireEvent.change(within(sc()).getByLabelText('Losing trades this session'), { target: { value: '0' } })
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    fireEvent.click(within(sc()).getByRole('button', { name: 'Clear Losing trades this session' }))
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    expect(noBtn('Start session — no trades yet')).toBeNull()
    await reload()
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
  })
  it('the trader\'s own Undo (within its minute) of the change that reached the limit is the one way back', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken'))
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    fireEvent.click(btn('Undo last change'))
    expect(flow().textContent).toMatch(/2 of 3 trades/)
    expect(gateState('Loss limit')).toMatch(/gate--pass/)
    await reload()
    expect(flow().textContent).toMatch(/2 of 3 trades/)
  })
})

describe('fail closed', () => {
  it('an unreadable record restores nothing, says so, and never offers the one-tap start (also after the next reload)', async () => {
    window.localStorage.setItem(KEY, '{"v":1,"tradeDate":"2026-10-14","entries":{"trades":{"value":0')
    await open()
    expect(screen.getByTestId('sc-restore-invalid').textContent).toMatch(/could not be read/)
    expect(noBtn('Start session — no trades yet')).toBeNull()
    expect(flow().textContent).toMatch(/could not be restored/)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
    select('Focus', '6') // the trader enters something: the new record carries the block
    await reload()
    expect(noBtn('Start session — no trades yet')).toBeNull()
  })
  it('a tampered record (checksum) is not used', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken'))
    cleanup()
    const rec = JSON.parse(window.localStorage.getItem(KEY))
    rec.entries.trades.value = 0; delete rec.entries.limitLatch
    window.localStorage.setItem(KEY, JSON.stringify(rec))
    await open()
    expect(noBtn('Start session — no trades yet')).toBeNull()
    expect(gateState('Loss limit')).not.toMatch(/gate--pass/)
  })
  it('a Journal record for today keeps the one-tap start away, and says why', async () => {
    journalDocs.list = [{ id: 'm1', kind: 'manual', ts: '2026-10-14T14:05:00Z', tradeDate: '2026-10-14', instrument: 'MES', direction: 'long', manual: { entryTs: '2026-10-14T14:00:00Z', exitTs: '2026-10-14T14:05:00Z' }, outcomeRecorded: true, outcome: { pnl: -20 } }]
    await open()
    expect(noBtn('Start session — no trades yet')).toBeNull()
    expect(flow().textContent).toMatch(/your Journal already holds 1 record for trade date 2026-10-14/)
  })
})

describe('the 18:00 ET roll (and the DST change)', () => {
  it('entries expire at 18:00 ET — on the DST change the roll is 23:00Z, not 22:00Z — and the expired record is removed', async () => {
    vi.setSystemTime(new Date('2026-11-01T21:30:00Z')) // Sun Nov 1, 16:30 EST (DST ended 02:00): trade date 2026-11-01
    await open()
    select('Focus', '7')
    expect(JSON.parse(window.localStorage.getItem(KEY)).tradeDate).toBe('2026-11-01')
    vi.setSystemTime(new Date('2026-11-01T22:30:00Z')) // 17:30 EST — would be past the roll under EDT; still 11-01
    await reload()
    expect(ratingValue(sc(), 'Focus')).toBe('7')
    vi.setSystemTime(new Date('2026-11-01T23:01:00Z')) // 18:01 EST: the roll
    await reload()
    expect(ratingValue(sc(), 'Focus')).toBe('')
    expect(screen.queryByTestId('sc-restored')).toBeNull()
    expect(window.localStorage.getItem(KEY)).toBeNull() // the expired record was removed at load
  })
  it('a tab left open across the roll: its entries expire on the clock tick and nothing is written into the new trade date', async () => {
    vi.setSystemTime(new Date('2026-10-14T21:58:00Z')) // 17:58 EDT
    await open()
    select('Focus', '7')
    act(() => { vi.setSystemTime(new Date('2026-10-14T22:00:30Z')); vi.advanceTimersByTime(2000) }) // 18:00:30 EDT
    expect(ratingValue(sc(), 'Focus')).toBe('')
    const rec = window.localStorage.getItem(KEY)
    expect(rec == null || JSON.parse(rec).tradeDate === '2026-10-14').toBe(true)
  })
})

describe('several tabs', () => {
  it('another tab\'s counts are adopted; a +1 from a tab that has not caught up writes nothing', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken')) // 1 of 3
    // another tab recorded a second trade: its record is on the device, but this tab has not seen the event yet
    const rec = JSON.parse(window.localStorage.getItem(KEY))
    const { entriesRecord } = await import('../session/entryStore.js')
    const { makeEntry } = await import('../session/entries.js')
    const t = Date.now()
    const other = entriesRecord({ ...Object.fromEntries(Object.entries(rec.entries)), trades: makeEntry(2, t), losses: makeEntry(0, t) }, '2026-10-14', t)
    window.localStorage.setItem(KEY, JSON.stringify(other))
    fireEvent.click(btn('+1 trade taken')) // based on the stale 1: refused, the newer counts are shown
    expect(sc().querySelector('.sflow [role="status"]').textContent).toMatch(/changed in another tab/)
    expect(flow().textContent).toMatch(/2 of 3 trades/)
    // the storage event from the other tab is adopted directly
    const third = entriesRecord({ ...other.entries, trades: makeEntry(3, t + 1), losses: makeEntry(0, t + 1) }, '2026-10-14', t + 1)
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: JSON.stringify(third) })) })
    expect(flow().textContent).toMatch(/Limit reached/)
  })
})

describe('remembered values are dated suggestions (D3)', () => {
  it('the ATR baseline and a manual balance are offered on the next trade date and used only after a tap', async () => {
    await open()
    fireEvent.change(within(sc()).getByLabelText('ATR baseline — 20-session reference'), { target: { value: '6' } })
    fireEvent.click(within(sc()).getByRole('button', { name: /Step 3 · Risk & size/ }))
    fireEvent.change(within(sc()).getByLabelText('Account balance ($)'), { target: { value: '50000' } })
    cleanup()
    vi.setSystemTime(new Date('2026-10-15T14:30:00Z')) // next trade date
    await open()
    expect(within(sc()).getByLabelText('ATR baseline — 20-session reference').value).toBe('') // never used silently
    const s = screen.getByTestId('sc-suggest-ATR-baseline')
    expect(s.textContent).toMatch(/Last ATR baseline you entered: 6 pts on Wed,? Oct 14, 2026/)
    fireEvent.click(within(s).getByRole('button', { name: 'Use 6 pts for today' }))
    expect(within(sc()).getByLabelText('ATR baseline — 20-session reference').value).toBe('6')
    fireEvent.click(within(sc()).getByRole('button', { name: /Step 3 · Risk & size/ }))
    expect(within(sc()).getByLabelText('Account balance ($)').value).toBe('')
    fireEvent.click(within(screen.getByTestId('sc-suggest-manual-balance')).getByRole('button', { name: /Use \$50,000 for today/ }))
    expect(within(sc()).getByLabelText('Account balance ($)').value).toMatch(/50,?000/)
  })
  it('a value older than the horizon is shown as too old, with no button', async () => {
    await open()
    fireEvent.change(within(sc()).getByLabelText('ATR baseline — 20-session reference'), { target: { value: '6' } })
    cleanup()
    vi.setSystemTime(new Date('2026-10-26T14:30:00Z'))
    await open()
    const s = screen.getByTestId('sc-suggest-ATR-baseline')
    expect(s.textContent).toMatch(/too old to suggest/)
    expect(within(s).queryByRole('button')).toBeNull()
  })
})

describe('review fixes (fin M3 / L7, sec M1)', () => {
  it('a record lost on a trade date this device already used fails closed (not a first visit)', async () => {
    await open()
    select('Focus', '7') // writes today's record and marks the trade date as seen on this device
    cleanup()
    window.localStorage.removeItem(KEY) // lost: cleared by hand, another tool, a partial wipe
    await open()
    expect(noBtn('Start session — no trades yet')).toBeNull()
    expect(screen.getByTestId('sc-restore-invalid')).toBeTruthy()
  })
  it('another tab removing today\'s record fails closed in this tab', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: null, storageArea: window.localStorage })) })
    expect(screen.getByTestId('sc-restore-invalid')).toBeTruthy()
  })
  it('clearing every field empties today\'s record too (a reload does not bring cleared values back)', async () => {
    await open()
    select('Focus', '7')
    select('Focus', '')
    await reload()
    expect(ratingValue(sc(), 'Focus')).toBe('')
  })
  it('a write never lowers a latch another tab holds', async () => {
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    const { entriesRecord } = await import('../session/entryStore.js')
    const { makeEntry } = await import('../session/entries.js')
    const t = Date.now()
    const rec = JSON.parse(window.localStorage.getItem(KEY))
    window.localStorage.setItem(KEY, JSON.stringify(entriesRecord({ ...rec.entries, trades: makeEntry(3, t), losses: makeEntry(0, t), limitLatch: makeEntry({ trades: 3, losses: 0 }, t) }, '2026-10-14', t)))
    select('Focus', '6') // this tab has not seen the other tab's event yet and writes
    expect(JSON.parse(window.localStorage.getItem(KEY)).entries.limitLatch.value).toEqual({ trades: 3, losses: 0 })
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
  })
})

describe('review fix (sec M1): another signed-in user never gets the previous user\'s entries', () => {
  it('switching the user on the same App instance writes nothing of user A under user B\'s key', async () => {
    const { rerender } = render(<App auth={auth} />)
    await settle()
    fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
    select('Focus', '7')
    const authB = { user: { uid: 'u2', email: 'u2@test' }, projectId: 'test', signOut: () => {} }
    rerender(<App auth={authB} />)
    await settle()
    const KEY_B = entriesKey(labStorageScope('u2'))
    const recB = window.localStorage.getItem(KEY_B)
    expect(recB == null || !JSON.parse(recB).entries.focus).toBe(true)
    fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
    expect(ratingValue(sc(), 'Focus')).toBe('')
  })
})
