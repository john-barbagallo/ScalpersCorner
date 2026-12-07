// EOD CSV review (owner request 2026-10-22), in the real App: after an end-of-day Performance CSV import, the
// completed-session review is filled in without any count being typed, leads the Session Check once no trade is
// possible for the rest of the day, and never completes, passes or rewrites a live check. SYNTHETIC day counts only
// (what the Lab hands the shell through labBridge); the engine, the limits and the window policy are untouched.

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
  useVixFeed: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
  default: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
}))

const { default: App } = await import('../App.jsx')
const { setLabDayCounts } = await import('../ui/review/labBridge.js')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

afterEach(() => { cleanup(); setLabDayCounts(null); vi.useRealTimers(); vi.restoreAllMocks() })
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn() })

const sc = () => document.getElementById('view-panel-check')
const flow = () => sc().querySelector('.sflow')
const review = () => sc().querySelector('.aftr')
const gateState = (label) => within(sc().querySelector('.gate-list')).getByText(label).closest('.gate').className
const verdict = () => sc().querySelector('.verdict__value').textContent
const btn = (name) => within(sc()).getByRole('button', { name })
const settle = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }
const tick = (iso) => act(() => { vi.setSystemTime(new Date(iso)); vi.advanceTimersByTime(20000) })
const csv = (days) => act(() => { setLabDayCounts(days) })
const START = 'Start session — no trades yet'
async function openAt(iso) {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date(iso))
  render(<App auth={auth} />)
  await settle()
  fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
}
// one day's counts as the Lab publishes them
const day = (o = {}) => ({ trades: 2, losersGross: 1, provisional: 0, accounts: 1, breakEvenGross: 0, unproven: 0, feesEntered: 0, winnersGross: 1, grossCents: 12500, ...o })
const EIGHT_TWO = day({ trades: 8, losersGross: 2, winnersGross: 6, grossCents: 50000 })

describe('same-day CSV import', () => {
  it('after the window closes: the review is one closed section after the steps, no count is asked for, the live check stays not complete', async () => {
    await openAt('2026-10-14T20:30:00Z') // Wed 16:30 EDT: window closed, trade date 2026-10-14 until 18:00
    csv({ '2026-10-14': day() })
    // V1.7: the current check comes first; the past session is a closed section after Step 3 (one tap to open)
    // V3: it sits with the Summary (the last thing in the steps column), after the four steps
    const past = sc().querySelector('.sc-steps > .sc-past-wrap > details.sc-past')
    expect(past).not.toBeNull()
    expect(sc().querySelector('.sc-steps').lastElementChild).toBe(past.parentElement)
    expect(past.open).toBe(false)
    expect(within(past).getByRole('heading', { level: 2 }).textContent).toBe('Past session from your CSV')
    expect(past.querySelector('summary').textContent).toMatch(/Past session from your CSV.*Wed, Oct 14, 2026: 2 reconstructed round trips · \+\$125\.00 before fees.*Review only — never part of this check/)
    const top = past.querySelector('.aftr')
    expect(top.textContent).toMatch(/Review only — not part of the current Session Check/)
    expect(top.textContent).toMatch(/Trade date 2026-10-14 · today — the SW-3 window has closed; this trade date ends at the 18:00 ET roll/)
    expect(top.textContent).toMatch(/Reconstructed round trips2 .*not your broker.s or evaluation firm.s own trade count/)
    expect(top.textContent).toMatch(/Before fees1 won · 1 lost · 0 break-even/)
    expect(top.textContent).toMatch(/Gross P&L\+\$125\.00 before fees/)
    expect(top.textContent).toMatch(/No counts were recorded in this tab for this trade date — none are needed to see this review/)
    expect(top.textContent).toMatch(/It never changes a Session Check verdict/)
    expect(sc().querySelector('.sc-current')).toBeNull()
    // the current-session card: no "Needed:" nag, the editor is not pushed open, and nothing is assumed
    expect(flow().querySelector('h3').textContent).toBe('Trade date 2026-10-14 · counts not recorded')
    expect(flow().textContent).toMatch(/no counts are needed now/)
    expect(flow().textContent).not.toMatch(/Needed:/)
    expect(flow().querySelector('details.sflow__edit').open).toBe(false)
    expect(flow().querySelector('details.sflow__edit summary').textContent).toBe('Enter this trade date’s counts (optional now)')
    expect(within(sc()).queryByRole('button', { name: START })).toBeNull()
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
    expect(sc().querySelector('#sc-discipline').textContent).toMatch(/not complete/)
    // Step 4 points to the review instead of repeating it
    expect(sc().querySelector('#sc-discipline .aftr')).toBeNull()
    const link = within(sc().querySelector('#sc-discipline')).getByRole('link', { name: 'Session review from your CSV' })
    fireEvent.click(link) // opens the closed section and lands on its heading
    expect(past.open).toBe(true)
    expect(document.activeElement.id).toBe('aftr-h')
  })

  it('while the window is open: the review is the same closed section and the CSV is still not a count', async () => {
    await openAt('2026-10-14T15:00:00Z') // 11:00 EDT, window open
    csv({ '2026-10-14': day() })
    expect(sc().querySelector('.aftr--top')).toBeNull()
    expect(sc().querySelector('#sc-discipline .aftr')).toBeNull()
    expect(sc().querySelector('details.sc-past .aftr')).not.toBeNull()
    expect(review().textContent).toMatch(/· this session — still open/)
    expect(flow().textContent).toMatch(/Needed:.*your imported CSV already shows round trips for trade date 2026-10-14 — enter your counts below, or use the CSV’s above once you have checked them \(the CSV alone never completes this check: you confirm\)/)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
  })
})

describe('next-day CSV import (after the 18:00 ET roll)', () => {
  it('yesterday’s CSV fills the completed review; today’s check starts unknown and is never certified by it', async () => {
    await openAt('2026-10-14T22:30:00Z') // 18:30 EDT -> trade date 2026-10-15
    csv({ '2026-10-14': EIGHT_TWO })
    const top = sc().querySelector('details.sc-past .aftr')
    expect(top.textContent).toMatch(/Trade date 2026-10-14 · completed at the 18:00 ET roll/)
    expect(top.textContent).toMatch(/Session Check thennot seen in this tab while the window was open/)
    expect(flow().querySelector('h3').textContent).toBe('Start trade date 2026-10-15')
    expect(btn(START)).toBeTruthy()
    expect(flow().textContent).not.toMatch(/of 3 trades/)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
  })

  it('the next morning before the window: the live check leads again, the review is in Step 4, clearly historical', async () => {
    await openAt('2026-10-15T13:00:00Z') // Thu 09:00 EDT
    csv({ '2026-10-14': EIGHT_TWO })
    expect(sc().querySelector('.aftr--top')).toBeNull()
    expect(review().textContent).toMatch(/Review only — not part of the current Session Check.*Trade date 2026-10-14 · completed/)
    expect(btn(START)).toBeTruthy()
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
  })
})

describe('after the roll the new trade date is pressed for counts again (review finding M1)', () => {
  it('Wed 19:30 ET, CSV already shows evening trades on the new trade date: Needed, editor open, review in its section', async () => {
    await openAt('2026-10-14T23:30:00Z') // 19:30 EDT -> trade date 2026-10-15, its window still ahead
    csv({ '2026-10-14': day(), '2026-10-15': day({ trades: 2 }) })
    expect(sc().querySelector('details.sc-past .aftr')).not.toBeNull()
    expect(flow().querySelector('h3').textContent).toBe('Counts needed — your CSV shows trades')
    expect(flow().textContent).toMatch(/Needed:.*your imported CSV already shows round trips for trade date 2026-10-15/)
    expect(flow().textContent).not.toMatch(/no counts are needed now/)
    expect(review().textContent).toMatch(/Trade date 2026-10-15 · this session — still open/)
    expect(review().textContent).not.toMatch(/· today — the SW-3 window has closed/)
  })

  it('Sunday 19:30 ET (market-closed calendar day, Monday trade date): pressed for counts, mismatch opens the editor', async () => {
    await openAt('2026-10-18T23:30:00Z') // Sun 19:30 EDT -> trade date 2026-10-19
    fireEvent.click(btn(START))
    csv({ '2026-10-19': day({ trades: 1, losersGross: 0, winnersGross: 1 }) })
    expect(flow().querySelector('details.sflow__edit').open).toBe(true)
    expect(flow().textContent).toMatch(/shows more trades than recorded/)
  })

  it('a holiday before the roll is still the closed day itself: not pressed for', async () => {
    await openAt('2026-11-26T17:00:00Z') // Thanksgiving 12:00 EST, trade date 2026-11-26 (no window)
    csv({ '2026-11-26': day() })
    expect(flow().textContent).toMatch(/No SW-3 window remains for trade date 2026-11-26/)
  })
})

describe('review findings L1 / L3', () => {
  it('a picked completed date returns to the latest at the roll', async () => {
    await openAt('2026-10-14T20:30:00Z')
    csv({ '2026-10-12': day(), '2026-10-13': day(), '2026-10-14': day() })
    fireEvent.change(within(review()).getByLabelText('Completed trade date'), { target: { value: '2026-10-12' } })
    expect(review().textContent).toMatch(/Trade date 2026-10-12 · completed/)
    tick('2026-10-14T22:00:30Z')
    expect(review().textContent).toMatch(/Trade date 2026-10-14 · completed/)
    expect(review().textContent).not.toMatch(/Trade date 2026-10-12/)
  })

  it('a day with only provisional trips shows no gross figure, never $0.00', async () => {
    await openAt('2026-10-14T20:30:00Z')
    csv({ '2026-10-14': day({ trades: 0, losersGross: 0, winnersGross: 0, grossCents: 0, provisional: 2 }) })
    expect(review().textContent).toMatch(/Gross P&Lno settled round trips/)
    expect(review().textContent).not.toMatch(/\$0\.00/)
  })
})

describe('UX review fixes', () => {
  it('the completed-date picker sits with the completed row, after today’s row, with weekday and round trips', async () => {
    await openAt('2026-10-14T20:30:00Z')
    csv({ '2026-10-12': day({ trades: 4 }), '2026-10-13': day({ trades: 1 }), '2026-10-14': day() })
    const kids = [...review().children].map((el) => el.className || el.tagName)
    expect(kids.indexOf('aftr__pick')).toBeGreaterThan(kids.findIndex((c) => c === 'aftr__row'))
    const sel = within(review()).getByLabelText('Completed trade date')
    expect(sel.getAttribute('aria-describedby')).toBe('aftr-done')
    expect([...sel.options].map((o) => o.textContent)).toEqual(['2026-10-13 · Tue, Oct 13 · 1 round trip', '2026-10-12 · Mon, Oct 12 · 4 round trips'])
  })

  it('the next morning a link near the top leads to yesterday’s review in Step 4', async () => {
    await openAt('2026-10-15T13:00:00Z')
    csv({ '2026-10-14': day() })
    const link = within(sc().querySelector('.sc-review-link')).getByRole('link', { name: 'Review of trade date 2026-10-14 from your CSV' })
    fireEvent.click(link)
    expect(document.activeElement.id).toBe('aftr-h')
  })

  it('the review heading is an h3 in its section, after the window and while it is open (V1.7: never on top)', async () => {
    await openAt('2026-10-14T20:30:00Z')
    csv({ '2026-10-14': day() })
    expect(document.getElementById('aftr-h').tagName).toBe('H3')
    expect(sc().querySelector('.sc-review-link')).toBeNull()
    cleanup(); setLabDayCounts(null)
    await openAt('2026-10-14T15:00:00Z')
    csv({ '2026-10-14': day() })
    expect(document.getElementById('aftr-h').tagName).toBe('H3')
  })
})

describe('no CSV imported', () => {
  it('no review anywhere; after the window the Session Check is unchanged', async () => {
    await openAt('2026-10-14T20:30:00Z')
    expect(review()).toBeNull()
    expect(sc().querySelector('.sc-current')).toBeNull()
    expect(flow().querySelector('h3').textContent).toBe('Start trade date 2026-10-14')
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
  })
})

describe('what the CSV cannot prove', () => {
  it('incomplete export and an open position are named; fees missing vs entered; older data says not known', async () => {
    await openAt('2026-10-14T22:30:00Z')
    csv({
      '2026-10-13': day({ unproven: 3, trades: 5, provisional: 1, feesEntered: 0 }),
      '2026-10-14': day({ feesEntered: 1 }),
      '2026-10-12': { trades: 1, losersGross: 0, provisional: 0, accounts: 1 },
    })
    const sel = within(review()).getByLabelText('Completed trade date')
    expect([...sel.options].map((o) => o.value)).toEqual(['2026-10-14', '2026-10-13', '2026-10-12']) // latest first
    expect(review().textContent).toMatch(/Feesentered in the Lab/)
    fireEvent.change(sel, { target: { value: '2026-10-13' } })
    expect(review().textContent).toMatch(/Trade date 2026-10-13 · completed/)
    expect(review().textContent).toMatch(/Export coverage3 of 5 not proven complete by the imported files/)
    expect(review().textContent).toMatch(/Incomplete positions1 provisional round trip \(a position open at the end of the file\) — not counted/)
    expect(review().textContent).toMatch(/Feesnot entered — net P&L and the losing count after commission are not known/)
    fireEvent.change(sel, { target: { value: '2026-10-12' } })
    expect(review().textContent).toMatch(/Before feeswinners not known · 0 lost/)
    expect(review().textContent).toMatch(/Gross P&Lnot known/)
    expect(review().textContent).not.toMatch(/\$0\.00/)
  })

  it('eight round trips with two gross losers: stated against the limits, never turned into a count', async () => {
    await openAt('2026-10-14T20:30:00Z')
    csv({ '2026-10-14': EIGHT_TWO })
    const t = review().textContent
    expect(t).toMatch(/Reconstructed round trips8 /)
    expect(t).toMatch(/Before fees6 won · 2 lost · 0 break-even/)
    expect(t).toMatch(/Gross P&L\+\$500\.00 before fees/)
    // V1.7 terminology: a reconstructed round trip is not necessarily one trade — never stated as a verified breach
    expect(t).toMatch(/8 round trips — more than the 3-trade limit, if each round trip is counted as one trade\. 2 lost before fees — at or above the 2-losing-trade limit, counted the same way\./)
    expect(t).toMatch(/not a verified limit breach; the Session Check uses the counts you enter/)
    expect(t).not.toMatch(/limit was reached/)
    expect(flow().textContent).not.toMatch(/8 of 3|of 3 trades/)
    expect(gateState('Loss limit')).toMatch(/gate--incomplete/)
  })

  it('a losing day shows a negative gross figure', async () => {
    await openAt('2026-10-14T20:30:00Z')
    csv({ '2026-10-14': day({ grossCents: -23750 }) })
    expect(review().querySelector('.aftr__neg').textContent).toBe('−$237.50')
  })
})

describe('conflicting self-reported counts', () => {
  it('the CSV shows more than recorded: warned, the counts and the failed/complete state stay as recorded', async () => {
    await openAt('2026-10-14T14:30:00Z') // 10:30 EDT, window open
    fireEvent.click(btn(START))
    fireEvent.click(btn('+1 trade taken'))
    tick('2026-10-14T20:30:00Z') // 16:30, window closed
    const before = [gateState('Loss limit'), verdict()]
    csv({ '2026-10-14': day({ trades: 3, losersGross: 1, winnersGross: 2 }) })
    const t = review().textContent
    expect(t).toMatch(/This session: 1 trade, 0 losing \(self-reported\)\. The CSV shows more completed trades than this session recorded\. The CSV proves more losing trades than were recorded/)
    expect(flow().textContent).toMatch(/1 of 3 trades · 0 of 2 losing/)
    expect(flow().textContent).toMatch(/shows more trades than recorded/)
    expect([gateState('Loss limit'), verdict()]).toEqual(before)
    // once no trade is possible the editor is not forced open; the warning stays
    expect(flow().querySelector('details.sflow__edit').open).toBe(false)
  })

  it('while the window is open a CSV showing more still opens the count editor (unchanged)', async () => {
    await openAt('2026-10-14T14:30:00Z')
    fireEvent.click(btn(START))
    fireEvent.click(btn('+1 trade taken'))
    csv({ '2026-10-14': day({ trades: 3 }) })
    expect(flow().querySelector('details.sflow__edit').open).toBe(true)
  })
})

describe('the live verdict is preserved', () => {
  it('what this tab showed in the window is kept as it was; a clean CSV later never upgrades a failed check', async () => {
    await openAt('2026-10-14T14:30:00Z')
    fireEvent.click(btn(START))
    for (let i = 0; i < 3; i++) fireEvent.click(btn('+1 trade taken'))
    expect(gateState('Loss limit')).toMatch(/gate--fail/)
    tick('2026-10-14T14:31:00Z')
    tick('2026-10-14T22:30:00Z') // past the roll
    csv({ '2026-10-14': day({ trades: 3, losersGross: 0, winnersGross: 3, grossCents: 30000 }) })
    const t = review().textContent
    expect(t).toMatch(/Session Check thenCheck failed · Discipline failed · counts self-reported \(last shown in this tab while the window was open, at 10:31 AM ET — kept as it was; this CSV does not change it\)/)
    expect(t).toMatch(/Recorded in this tab during that session: 3 trades, 0 losing \(self-reported\)\. Trade count matches/)
    expect(flow().querySelector('h3').textContent).toBe('Start trade date 2026-10-15')
  })

  it('an incomplete check seen in the window stays incomplete', async () => {
    await openAt('2026-10-14T14:30:00Z')
    tick('2026-10-14T14:31:00Z')
    tick('2026-10-14T22:30:00Z')
    csv({ '2026-10-14': day() })
    expect(review().textContent).toMatch(/Session Check thenChecks incomplete · Discipline not complete · counts not verified/)
  })
})

describe('trade-date rollover', () => {
  it('Friday 18:00 ET rolls to the weekend trade date; Friday’s CSV is the completed review', async () => {
    await openAt('2026-10-16T22:05:00Z') // Fri 18:05 EDT -> trade date 2026-10-17
    csv({ '2026-10-15': day(), '2026-10-16': EIGHT_TWO })
    expect(sc().querySelector('.sc-current')).toBeNull()
    expect(sc().querySelector('details.sc-past summary').textContent).toMatch(/Fri, Oct 16, 2026: 8 reconstructed round trips/)
    expect(review().textContent).toMatch(/Trade date 2026-10-16 · completed/)
    expect(review().textContent).not.toMatch(/Trade date 2026-10-17/)
  })

  it('17:59 ET is still the same trade date (today’s row); 18:00 moves it to the completed review', async () => {
    await openAt('2026-10-14T21:59:00Z')
    csv({ '2026-10-14': day() })
    expect(review().textContent).toMatch(/Trade date 2026-10-14 · today/)
    tick('2026-10-14T22:00:30Z')
    expect(review().textContent).toMatch(/Trade date 2026-10-14 · completed at the 18:00 ET roll/)
    expect(review().textContent).not.toMatch(/· today/)
  })

  it('after a market holiday the last session with trades is found (no weekday arithmetic)', async () => {
    await openAt('2026-11-27T16:00:00Z') // Fri after Thanksgiving (2026-11-26 closed), 11:00 EST
    csv({ '2026-11-25': day() })
    expect(review().textContent).toMatch(/Trade date 2026-11-25 · completed/)
  })

  it('a CSV day after the current trade date (clock skew) is never shown as completed', async () => {
    await openAt('2026-10-14T20:30:00Z')
    csv({ '2026-10-15': day() })
    expect(review()).toBeNull()
  })
})

describe('Journal sync stays separate', () => {
  it('the review writes nothing and points to the confirmed Journal step', async () => {
    const fs = await import('../journal/firestore.js')
    const spy = vi.spyOn(fs, 'importRoundTrip')
    await openAt('2026-10-14T20:30:00Z')
    csv({ '2026-10-14': EIGHT_TWO })
    expect(review().textContent).toMatch(/adding trades to the Journal stays a separate step you confirm/)
    expect(spy).not.toHaveBeenCalled()
  })
})
