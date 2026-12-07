// Session window policy SW-3 (owner ruling 2026-10-21), in the real App: ONE window 10:00:00 ET (in) to 15:00:00 ET
// (out) on regular trading days of the market calendar; no Evening window, no midday exclusion. Pins the boundaries to
// the second, both DST changes, weekends, holidays, early-close days, a date outside the calendar, an open tab across
// several trading dates, a throttled tab / late tick, and that the window never overrides a failed or incomplete check.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'
import { rate as rateIn, ratingValue, isRating } from './ratingHelpers.js'

const logged = []
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async (uid, d) => { logged.push(d) }, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, reason: 'http-500' }),
  fetchAccountFills: async () => ({ connected: false, reason: 'http-500' }),
}))
vi.mock('../feed/useVixFeed.js', () => ({
  useVixFeed: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
  default: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
}))

const { default: App } = await import('../App.jsx')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

beforeEach(() => {
  logged.length = 0
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-14T14:30:00Z')) // Wed 10:30 EDT
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

const sc = () => document.getElementById('view-panel-check')
const card = () => sc().querySelector('.sc-win')
const head = () => card().querySelector('.sc-win__head').textContent
const pill = () => document.querySelector('.today-session .today-pill').textContent
const gateState = (label) => within(sc().querySelector('.gate-list')).getByText(label).closest('.gate').className
const verdict = () => sc().querySelector('.verdict__value').textContent
const btn = (name) => within(sc()).getByRole('button', { name })
const settle = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }
// a clock read at exactly this instant (the focus listener; the per-second timer is pinned separately below, since
// advancing it also advances the fake clock past the instant)
const at = (iso) => act(() => { vi.setSystemTime(new Date(iso)); window.dispatchEvent(new Event('focus')) })
const windowGo = () => !/gate--fail|gate--incomplete/.test(gateState('Session window'))
const select = (label, value) => (isRating(label) ? rateIn(sc(), label, value) : fireEvent.change(within(sc()).getByLabelText(new RegExp(`^${label}`)), { target: { value } }))
const type = (label, value) => fireEvent.change(within(sc()).getByLabelText(label), { target: { value } })
async function open({ everything = false } = {}) {
  render(<App auth={auth} />)
  await settle()
  fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
  if (everything) {
    select('Focus', '7'); select('Stress', '3'); select('Sleep', '7'); select('VIX bucket', 'NORMAL')
    type('Current ATR — 5-minute ATR(14), points', '20'); type('ATR baseline — 20-session reference', '20')
    fireEvent.click(btn('Start session — no trades yet'))
  }
}

describe('boundaries to the second (Wed 2026-10-14, EDT)', () => {
  it('09:59:59 blocked · 10:00:00 open · 14:59:59 open · 15:00:00 blocked — the status, countdown, Today pill and check agree', async () => {
    vi.setSystemTime(new Date('2026-10-14T13:00:00Z')) // 09:00:00
    await open()
    expect(head()).toBe('Session window: Opens at 10:00 AM ET · Opens in 1 h 00 min')
    expect(windowGo()).toBe(false)
    at('2026-10-14T13:59:59Z')
    expect(head()).toBe('Session window: Opens at 10:00 AM ET · Opens in 1 min')
    expect(windowGo()).toBe(false)
    at('2026-10-14T14:00:00Z')
    expect(head()).toBe('Session window: Open now · Closes in 5 h 00 min')
    expect(card().textContent).toMatch(/Closes at 3:00 PM ET\./)
    expect(windowGo()).toBe(true)
    expect(pill()).toMatch(/Session window: Open now · Closes in 5 h 00 min/)
    at('2026-10-14T16:15:00Z') // 12:15 — no midday exclusion
    expect(windowGo()).toBe(true)
    at('2026-10-14T18:59:59Z')
    expect(head()).toBe('Session window: Open now · Closes in 1 min')
    expect(windowGo()).toBe(true)
    at('2026-10-14T19:00:00Z')
    expect(head()).toBe('Session window: Closed for today')
    expect(card().textContent).toMatch(/Closed at 3:00 PM ET\. Next window: Thu, Oct 15, 10:00 AM–3:00 PM ET\./)
    expect(windowGo()).toBe(false)
    expect(pill()).toMatch(/Session window: Closed for today/)
  })

  it('the window changes within a second of the boundary (no 20-second lag)', async () => {
    vi.setSystemTime(new Date('2026-10-14T18:59:58Z'))
    await open()
    act(() => { vi.setSystemTime(new Date('2026-10-14T19:00:00.400Z')); vi.advanceTimersByTime(1000) })
    expect(windowGo()).toBe(false)
  })

  it('no Evening window and no switch for one', async () => {
    vi.setSystemTime(new Date('2026-10-14T22:30:00Z')) // 18:30 — the old window C
    await open()
    expect(windowGo()).toBe(false)
    expect(sc().textContent).not.toMatch(/Evening window|Include the Evening|window [ABC]\b/)
    expect(head()).toBe('Session window: Closed for today')
  })
})

describe('DST (America/New_York)', () => {
  it('spring forward: Mon 2026-03-09 opens at 14:00Z (EDT); the Friday before at 15:00Z (EST)', async () => {
    vi.setSystemTime(new Date('2026-03-06T14:59:59Z')) // Fri 09:59:59 EST
    await open()
    expect(windowGo()).toBe(false)
    at('2026-03-06T15:00:00Z')
    expect(windowGo()).toBe(true)
    at('2026-03-06T19:59:59Z') // 14:59:59 EST
    expect(windowGo()).toBe(true)
    at('2026-03-06T20:00:00Z')
    expect(windowGo()).toBe(false)
    at('2026-03-09T13:59:59Z') // Mon 09:59:59 EDT
    expect(windowGo()).toBe(false)
    at('2026-03-09T14:00:00Z')
    expect(windowGo()).toBe(true)
    at('2026-03-09T19:00:00Z') // 15:00 EDT
    expect(windowGo()).toBe(false)
  })

  it('fall back: Mon 2026-11-02 opens at 15:00Z (EST); the Friday before at 14:00Z (EDT)', async () => {
    vi.setSystemTime(new Date('2026-10-30T14:00:00Z')) // Fri 10:00 EDT
    await open()
    expect(windowGo()).toBe(true)
    at('2026-11-02T14:00:00Z') // Mon 09:00 EST
    expect(windowGo()).toBe(false)
    expect(head()).toBe('Session window: Opens at 10:00 AM ET · Opens in 1 h 00 min')
    at('2026-11-02T15:00:00Z')
    expect(windowGo()).toBe(true)
    at('2026-11-02T19:59:59Z')
    expect(windowGo()).toBe(true)
    at('2026-11-02T20:00:00Z')
    expect(windowGo()).toBe(false)
  })
})

describe('market calendar: never open when the market is closed', () => {
  it('weekend', async () => {
    vi.setSystemTime(new Date('2026-10-17T15:00:00Z')) // Sat 11:00
    await open()
    expect(windowGo()).toBe(false)
    expect(head()).toBe('Session window: Market closed')
    expect(card().textContent).toMatch(/Weekend: no window today\. Next window: Mon, Oct 19, 10:00 AM–3:00 PM ET\./)
    expect(pill()).toMatch(/Market closed/)
  })
  it('market holidays (Thanksgiving; Christmas) — next window skips them', async () => {
    vi.setSystemTime(new Date('2026-11-26T16:00:00Z')) // Thu 11:00 EST, Thanksgiving
    await open()
    expect(windowGo()).toBe(false)
    expect(card().textContent).toMatch(/U\.S\. market holiday \(no regular-hours session\): no window today\. Next window: Mon, Nov 30/)
    at('2026-12-25T16:00:00Z')
    expect(windowGo()).toBe(false)
    expect(card().textContent).toMatch(/Market holiday \(no session\): no window today\. Next window: Mon, Dec 28/)
  })
  it('early-close sessions are closed all day (no early-close time is guessed)', async () => {
    vi.setSystemTime(new Date('2026-11-27T15:00:00Z')) // Fri 10:00 EST, day after Thanksgiving
    await open()
    expect(windowGo()).toBe(false)
    expect(card().textContent).toMatch(/Early-close session \(the window is not used on a shortened day\): no window today/)
    at('2026-12-24T17:00:00Z') // Thu 12:00, Christmas Eve
    expect(windowGo()).toBe(false)
  })
  it('a date outside the calendar is unavailable — never assumed open', async () => {
    vi.setSystemTime(new Date('2028-01-03T16:00:00Z')) // Mon 11:00 EST
    await open()
    expect(windowGo()).toBe(false)
    expect(head()).toBe('Session window: Market status unavailable')
    expect(card().textContent).toMatch(/The market calendar covers 2025-01-01 to 2027-12-31 only — the window stays closed/)
    expect(sc().querySelector('.sflow__window').textContent).toBe('Market status unavailable — no trade until the market calendar can confirm a trading day.')
  })
  it('the last covered day says the next window is not known yet', async () => {
    vi.setSystemTime(new Date('2027-12-31T20:30:00Z')) // Fri 15:30 EST
    await open()
    expect(card().textContent).toMatch(/Next window: not known — the market calendar does not cover the next trading day yet\./)
  })
})

describe('the calendar says it is about to end (SC-R1.4)', () => {
  const note = () => sc().querySelector('[data-testid="calendar-coverage"]')
  it('60 days before the end: nothing; under 60: the last covered date, and that the window closes after it', async () => {
    vi.setSystemTime(new Date('2027-11-01T15:00:00Z'))
    await open()
    expect(note()).toBe(null)
    at('2027-11-02T15:00:00Z')
    expect(note().textContent).toMatch(/market calendar ends on 2027-12-31 \(59 days left\).*NO-GO/)
    expect(windowGo()).toBe(true) // it only says so: the window itself is unchanged
  })
})

describe('open tab across several trading dates', () => {
  it('Fri open -> Fri closed -> Sat market closed -> Sun 18:00 roll -> Mon before / open; counts expire at each roll', async () => {
    vi.setSystemTime(new Date('2026-10-16T18:00:00Z')) // Fri 14:00
    await open()
    fireEvent.click(btn('Start session — no trades yet'))
    expect(windowGo()).toBe(true)
    at('2026-10-16T19:00:00Z')
    expect(head()).toBe('Session window: Closed for today')
    at('2026-10-16T22:00:30Z') // Fri 18:00 roll (unchanged rule: the next calendar day) — Friday's counts expire
    expect(sc().querySelector('.sflow h3').textContent).toBe('Start trade date 2026-10-17')
    at('2026-10-17T15:00:00Z') // Sat 11:00
    expect(head()).toBe('Session window: Market closed')
    at('2026-10-18T22:00:30Z') // Sun 18:00 roll -> trade date Mon 10-19
    expect(sc().querySelector('.sflow h3').textContent).toBe('Start trade date 2026-10-19')
    at('2026-10-19T13:30:00Z') // Mon 09:30
    expect(head()).toBe('Session window: Opens at 10:00 AM ET · Opens in 30 min')
    at('2026-10-19T14:00:00Z')
    expect(windowGo()).toBe(true)
    expect(sc().querySelector('.sflow h3').textContent).toBe('Start trade date 2026-10-19')
  })
})

describe('stale tab and late clock reads', () => {
  it('a throttled hidden tab re-reads the clock when it is shown again', async () => {
    vi.setSystemTime(new Date('2026-10-14T18:30:00Z')) // 14:30, open
    await open()
    expect(windowGo()).toBe(true)
    vi.setSystemTime(new Date('2026-10-14T19:40:00Z')) // 15:40 — no timer has run
    expect(windowGo()).toBe(true) // what the throttled tab still shows
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(windowGo()).toBe(false)
    expect(head()).toBe('Session window: Closed for today')
  })
  it('safety review M1: an entry made at 15:00:00.2 (before the per-second read) redraws the window too — Log trade never journals a 14:59 GO', async () => {
    vi.setSystemTime(new Date('2026-10-14T18:59:30Z')) // 14:59:30, open
    await open({ everything: true })
    expect(windowGo()).toBe(true)
    vi.setSystemTime(new Date('2026-10-14T19:00:00.200Z'))
    select('Focus', '8') // any session entry refreshes the clock instant
    expect(windowGo()).toBe(false)
    fireEvent.click(btn('Log trade'))
    await settle()
    expect(logged).toHaveLength(1)
    expect(logged[0].result.gates.window).toMatchObject({ pass: false, status: 'after' })
    expect(logged[0].result.goNoGo).toBe('NO-GO')
    expect(logged[0].inputsSnapshot.timeET).toBe(900)
  })
  it('the same after Start session at 15:00:00.2', async () => {
    vi.setSystemTime(new Date('2026-10-14T18:59:30Z'))
    await open()
    select('Focus', '7'); select('Stress', '3'); select('Sleep', '7'); select('VIX bucket', 'NORMAL')
    type('Current ATR — 5-minute ATR(14), points', '20'); type('ATR baseline — 20-session reference', '20')
    vi.setSystemTime(new Date('2026-10-14T19:00:00.200Z'))
    fireEvent.click(btn('Start session — no trades yet'))
    expect(windowGo()).toBe(false)
    fireEvent.click(btn('Log trade'))
    await settle()
    expect(logged.every((d) => d.result.gates.window.pass === false)).toBe(true)
  })
  it('Log trade on a screen drawn for an earlier minute logs nothing and re-reads the clock', async () => {
    vi.setSystemTime(new Date('2026-10-14T18:59:30Z')) // 14:59:30, open
    await open({ everything: true })
    expect(verdict()).toBe('Checks complete')
    vi.setSystemTime(new Date('2026-10-14T19:00:00.300Z')) // 15:00:00.3 — the per-second read has not run yet
    fireEvent.click(btn('Log trade'))
    await settle()
    expect(logged).toHaveLength(0)
    expect(sc().textContent).toMatch(/The clock moved on since this screen was drawn — nothing was logged/)
    expect(windowGo()).toBe(false)
    fireEvent.click(btn('Log trade'))
    await settle()
    expect(logged).toHaveLength(1)
    expect(logged[0].result.gates.window).toMatchObject({ pass: false, status: 'after', policy: 'SW-3' })
    expect(logged[0].inputsSnapshot).toMatchObject({ windowPolicy: 'SW-3', eveningWindowEnabled: false, timeET: 900 })
  })
})

describe('the window never overrides another check', () => {
  it('inside the window: missing counts -> incomplete; a reached trade or loss limit -> failed', async () => {
    vi.setSystemTime(new Date('2026-10-14T15:00:00Z')) // 11:00
    await open()
    select('Focus', '7'); select('Stress', '3'); select('Sleep', '7'); select('VIX bucket', 'NORMAL')
    type('Current ATR — 5-minute ATR(14), points', '20'); type('ATR baseline — 20-session reference', '20')
    expect(windowGo()).toBe(true)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/) // broker disconnected, nothing self-reported
    expect(verdict()).not.toBe('Checks complete')
    fireEvent.click(btn('Start session — no trades yet'))
    expect(verdict()).toBe('Checks complete')
    fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('+1 trade taken'))
    expect(windowGo()).toBe(true)
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    expect(verdict()).toBe('Check failed')
  })
  it('inside the window: a failed readiness check fails the session check', async () => {
    vi.setSystemTime(new Date('2026-10-14T15:00:00Z'))
    await open({ everything: true })
    select('Stress', '8')
    expect(windowGo()).toBe(true)
    expect(gateState('Readiness')).toMatch(/gate--fail/)
    expect(verdict()).toBe('Check failed')
  })
  it('two losing trades reach the limit inside the window', async () => {
    vi.setSystemTime(new Date('2026-10-14T15:00:00Z'))
    await open({ everything: true })
    for (let i = 0; i < 2; i++) { fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('Last trade was a loss (+1 losing)')) }
    expect(windowGo()).toBe(true)
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
  })
})
