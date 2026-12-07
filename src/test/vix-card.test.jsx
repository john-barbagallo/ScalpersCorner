// Session Check · VIX card — every feed state the trader can meet, rendered in the real App. The feed is the
// previous session's Cboe close (feed/vixStatus.js); thresholds and gates are untouched (config.vixCutoffs).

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
const feed = { current: null }
const refresh = vi.fn()
vi.mock('../feed/useVixFeed.js', () => ({
  useVixFeed: () => ({ ...feed.current, refresh }),
  default: () => ({ ...feed.current, refresh }),
}))

const { default: App } = await import('../App.jsx')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-19T14:30:00Z')) // Mon 10:30 EDT, trade date 2026-10-19 -> needs Fri 10-16 close
  refresh.mockReset()
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

const sc = () => document.getElementById('view-panel-check')
const card = () => sc().querySelector('.vix-card')
const gateState = (label) => within(sc().querySelector('.gate-list')).getByText(label).closest('.gate').className
async function open() {
  render(<App auth={auth} />)
  await act(async () => { await Promise.resolve() })
  fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
}
const okFeed = (value, date, extra = {}) => ({ status: 'ok', data: { value, date, asOf: '2026-10-19T14:02:00Z', bucket: value > 22 ? 'HIGH' : value < 15 ? 'LOW' : 'NORMAL' }, error: '', lastCheck: null, ...extra })

describe('holiday-session wording', () => {
  it('a holiday-session reference is never called a close on the chip or the button', async () => {
    vi.setSystemTime(new Date('2026-01-20T15:00:00Z')) // Tue after MLK: reference is the MLK holiday-session row
    feed.current = okFeed(18.84, '01/19/2026')
    await open()
    expect(card().textContent).toMatch(/Previous value \(holiday session\)/)
    expect(card().textContent).toMatch(/Holiday-session value \(regular hours closed; overnight session to 11:30 am ET\)/)
    expect(within(sc()).getByRole('button', { name: 'Use this value (NORMAL) for this session' })).toBeTruthy()
    expect(card().textContent).not.toMatch(/Previous close/)
  })
})

describe('VIX card states', () => {
  it('fresh: value, bucket, provider, close date and the ET time the source was read', async () => {
    feed.current = okFeed(19.99, '10/16/2026')
    await open()
    const t = card().textContent
    expect(t).toMatch(/VIX 19\.99/)
    expect(t).toMatch(/NORMAL/)
    expect(t).toMatch(/Previous close/)
    expect(t).toMatch(/Observation\s*Close of Fri, Oct 16, 2026 · Cboe daily VIX history/)
    expect(t).toMatch(/Published\s*time not provided by the feed/)
    expect(t).toMatch(/Fetched\s*source read by Scalpers Corner at 10:02 am ET/)
    expect(t).toMatch(/Reference\s*trade date Mon, Oct 19, 2026 uses the Fri, Oct 16, 2026 value/)
    expect(t).not.toMatch(/live VIX|current VIX/i)
  })

  it('rate limited / network failure: no value at all, nothing older in its place, Conditions incomplete', async () => {
    feed.current = { status: 'error', data: null, error: 'vix-rate-limited', lastCheck: null }
    await open()
    expect(card().textContent).toMatch(/Unavailable/)
    expect(card().textContent).toMatch(/rate limited/)
    expect(card().textContent).toMatch(/Nothing older is shown in its place/)
    expect(card().querySelector('.vix-card__value').textContent).toBe('VIX —')
    expect(within(sc()).queryByRole('button', { name: /Use this close/ })).toBeNull()
    expect(gateState('Conditions')).toMatch(/gate--incomplete/)
    cleanup()
    feed.current = { status: 'error', data: null, error: 'Failed to fetch', lastCheck: null }
    await open()
    expect(card().textContent).toMatch(/did not get through/)
  })

  it('invalid value from the source: not shown, not offered', async () => {
    feed.current = okFeed(0.4, '10/16/2026')
    await open()
    expect(card().textContent).toMatch(/Unreadable/)
    expect(card().textContent).toMatch(/not a believable VIX value/)
    expect(card().textContent).not.toMatch(/VIX 0\.4/)
    expect(within(sc()).queryByRole('button', { name: /Use this close/ })).toBeNull()
  })

  it('stale close (source stuck days behind): value shown as Not updated, no bucket, never confirmable', async () => {
    feed.current = okFeed(25.1, '10/13/2026')
    await open()
    const t = card().textContent
    expect(t).toMatch(/Not updated/)
    expect(t).toMatch(/needs the close of Fri, Oct 16, 2026/)
    expect(t).toMatch(/3 sessions behind/)
    expect(card().querySelector('.vix-card__bucket')).toBeNull()
    expect(within(sc()).queryByRole('button', { name: /Use this close/ })).toBeNull()
    expect(gateState('Conditions')).toMatch(/gate--incomplete/)
  })

  it('manual refresh: one press asks the source; the result line says only what was verified', async () => {
    feed.current = okFeed(19.99, '10/16/2026', { lastCheck: { atMs: Date.parse('2026-10-19T14:29:00Z'), ok: true, changed: false } })
    await open()
    expect(card().textContent).toMatch(/Checked at 10:29 am ET: no newer close yet/)
    fireEvent.click(within(card()).getByRole('button', { name: 'Refresh' }))
    expect(refresh).toHaveBeenCalledTimes(1)
    cleanup()
    feed.current = { status: 'loading', data: null, error: '', lastCheck: { atMs: Date.parse('2026-10-19T14:29:00Z'), ok: true, changed: false } }
    await open()
    const b = within(card()).getByRole('button', { name: 'Checking…' })
    expect(b.getAttribute('aria-disabled')).toBe('true') // stays focusable (a disabled button drops keyboard focus)
    fireEvent.click(b)
    expect(refresh).toHaveBeenCalledTimes(1) // still only the earlier press: a press while checking asks nothing new
    expect(card().textContent).not.toMatch(/Checked at/) // nothing is claimed while the request is in flight
    cleanup()
    feed.current = { status: 'error', data: null, error: 'vix-http-502', lastCheck: { atMs: Date.parse('2026-10-19T14:30:00Z'), ok: false, changed: false } }
    await open()
    expect(card().textContent).toMatch(/Checked at 10:30 am ET: the VIX source could not be read — no reading/)
  })

  it('self-reported bucket is labelled as such and the verdict is identical to a confirmed feed bucket', async () => {
    feed.current = okFeed(23.5, '10/16/2026')
    await open()
    const use = within(sc()).getByRole('button', { name: 'Use this close (HIGH) for this session' })
    use.focus(); fireEvent.click(use)
    expect(document.activeElement.className).toBe('vix-card__used') // focus is not lost when the button goes away
    const viaFeed = gateState('Conditions')
    expect(viaFeed).toMatch(/gate--fail/) // HIGH fails the volatility check — threshold unchanged
    cleanup()
    feed.current = { status: 'error', data: null, error: 'Failed to fetch', lastCheck: null }
    await open()
    fireEvent.change(within(sc()).getByLabelText(/^VIX bucket/), { target: { value: 'HIGH' } })
    expect(card().textContent).toMatch(/self-reported by you for trade date Mon, Oct 19, 2026; not from the feed/)
    expect(gateState('Conditions')).toBe(viaFeed)
  })
})
