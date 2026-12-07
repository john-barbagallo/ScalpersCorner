// SERVER RESET (financial review F-H1 / F-M1 / F-M4): after an owner reset the server holds back every fill before the
// reset start + 2 min, so the reset's trade date would read FEWER trades / losses than really happened. Those trade
// dates never get verified broker counts; the Session Check asks for the real counts (no one-tap "no trades yet").
// SYNTHETIC data only. The engine (src/engine) is untouched: only the count resolvers' verification and the workflow.
import { describe, it, expect } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import { resolveTradeCount, resetBlocksTradeDate, RESET_TODAY_REASON, etSessionDayKey } from './tradeCount.js'
import { resolveDayLosses } from './dayLosses.js'
import { disciplineState } from '../session/discipline.js'
import { ResetHeldNote } from '../ui/AccountPanel.jsx'
import { SessionFlow } from '../ui/shell/SessionFlow.jsx'

afterEach(() => cleanup())
const NOW = Date.parse('2026-10-22T15:00:00Z') // Thu 11:00 ET -> trade date 2026-10-22
const v2 = (o = {}) => ({ version: 2, connected: true, asOf: new Date(NOW - 60000).toISOString(), roundTrips: [], openPositions: [], openPosition: null, unattributedFills: [], ...o })
// a broker-verified sealed reset (doc §22: the seal session = the naive trade date of the seal)
const reset = (cutIso) => ({ generation: 1, state: 'done', cutoffAt: cutIso, heldUntil: new Date(Date.parse(cutIso) + 120000).toISOString(), filtered: 4, boundaryBasis: 'broker-read', boundaryVerified: true, sealSession: { tradeDate: etSessionDayKey(new Date(Date.parse(cutIso) + 120000)), nextOpenAt: null }, unresolvedCount: 0, quarantinedCount: 0, unresolved: [], quarantined: [] })
const limits = { maxTrades: 3, maxLosses: 2 }

describe('F-H1: the reset trade date never has verified broker counts', () => {
  it('a reset earlier TODAY -> trade count and day losses are UNAVAILABLE (self-report), never a verified 0', () => {
    const f = v2({ reset: reset('2026-10-22T13:30:00Z') })
    const tc = resolveTradeCount({ fills: f, nowMs: NOW })
    const dl = resolveDayLosses({ fills: f, nowMs: NOW })
    expect(tc).toMatchObject({ count: null, status: 'unavailable' })
    expect(dl).toMatchObject({ count: null, status: 'unavailable' })
    expect(tc.reason).toContain(RESET_TODAY_REASON)
  })
  it('a reset on an EARLIER trade date does not block today', () => {
    const f = v2({ reset: reset('2026-10-20T13:30:00Z') })
    expect(resolveTradeCount({ fills: f, nowMs: NOW })).toMatchObject({ count: 0, status: 'ok' })
  })
  it('the guard band crossing the 18:00 ET roll blocks the NEXT trade date too', () => {
    const r = reset('2026-10-21T21:59:30Z') // 17:59:30 ET on 10-21; held until 18:01:30 ET = trade date 10-22
    expect(resetBlocksTradeDate(r, NOW)).toBe(true)
  })
  it('an unreadable reset time blocks (fail closed); no reset never blocks', () => {
    expect(resetBlocksTradeDate({ cutoffAt: 'garbage' }, NOW)).toBe(true)
    expect(resetBlocksTradeDate(null, NOW)).toBe(false)
    expect(resolveTradeCount({ fills: v2(), nowMs: NOW })).toMatchObject({ count: 0, status: 'ok' })
  })
  it('a self-report still works on the reset day (the trader enters the real counts)', () => {
    const f = v2({ reset: reset('2026-10-22T13:30:00Z') })
    expect(resolveTradeCount({ fills: f, nowMs: NOW, override: 2 })).toMatchObject({ count: 2, source: 'override' })
  })
})

describe('F-M1: the Session Check on the reset trade date', () => {
  const broker = { trades: { value: null, status: 'unavailable' }, losses: { value: null, status: 'unavailable' } }
  it('no one-tap "Start session — no trades yet"; counts must be entered', () => {
    const d = disciplineState({ self: {}, broker, limits, resetToday: true })
    expect(d).toMatchObject({ phase: 'unknown', canNotStart: false, resetToday: true, attention: 'need-counts' })
    expect(disciplineState({ self: {}, broker, limits }).canNotStart).toBe(true) // unchanged without a reset
  })
  it('entered counts behave as before (a limit is still a limit)', () => {
    expect(disciplineState({ self: { trades: 3, losses: 1 }, broker, limits, resetToday: true }).phase).toBe('limit')
  })
})

describe('F-M4: held fills are shown, never dropped silently', () => {
  it('names how many fills were held and that today must be self-reported', () => {
    render(<ResetHeldNote reset={reset('2026-10-22T13:30:00Z')} nowMs={NOW} />)
    const t = screen.getByRole('note').textContent
    // doc §22: the permanent statement — the reset session's fills are not imported automatically
    expect(t).toMatch(/Fills from the reset’s own session \(trade date 2026-10-22\) are not imported automatically/)
    expect(t).toMatch(/enter them yourself/)
    expect(t).not.toMatch(/rests on your statement/) // a broker-verified boundary
  })
  it('LOW-2: on a later trade date the note shows only while fills are held, and names the reset date', () => {
    const later = Date.parse('2026-10-26T15:00:00Z')
    const { unmount } = render(<ResetHeldNote reset={reset('2026-10-22T13:30:00Z')} nowMs={later} />)
    const t = screen.getByRole('note').textContent
    expect(t).toMatch(/\(trade date 2026-10-22\)/)
    expect(t).toMatch(/Today's counts are not affected/)
    expect(t).not.toMatch(/enter them yourself/)
    unmount()
    // item C: for a SEALED reset the statement is permanent (it never disappears silently)
    render(<ResetHeldNote reset={{ ...reset('2026-10-22T13:30:00Z'), filtered: 0 }} nowMs={later} />)
    expect(screen.getByRole('note').textContent).toMatch(/not imported automatically/)
  })
  it('UX L-N4a: on the reset day the count editor is open and titled "Enter today’s counts"', () => {
    const d = disciplineState({ self: {}, broker: { trades: { value: null, status: 'unavailable' }, losses: { value: null, status: 'unavailable' } }, limits, resetToday: true })
    const { container } = render(<SessionFlow d={d} limits={limits} tradeDate="2026-10-22" recordCounts={() => true}><span>editor</span></SessionFlow>)
    const det = container.querySelector('details.sflow__edit')
    expect(det.open).toBe(true)
    expect(det.querySelector('summary').textContent).toBe('Enter today’s counts')
  })
})

describe('live position check after a reset (replaces the cut detection)', () => {
  it('a broker/fills mismatch makes the counts unverified and shows the durable note with the way out', () => {
    const f = v2({ reset: { ...reset('2026-10-20T13:30:00Z'), filtered: 0, positionMismatch: 1, withheld: 2 } })
    expect(resolveTradeCount({ fills: f, nowMs: NOW })).toMatchObject({ count: null, status: 'unavailable' })
    render(<ResetHeldNote reset={f.reset} nowMs={NOW} />)
    const t = screen.getByRole('note').textContent
    expect(t).toMatch(/Broker position doesn’t match the fills since the reset \(1 contract\) — enter these trades yourself/)
    expect(t).toMatch(/clears by itself as soon as they agree again/)
  })
  it('positions matching: on a later day counts are verified; the permanent seal-session statement stays', () => {
    const f = v2({ reset: { ...reset('2026-10-20T13:30:00Z'), filtered: 0, positionMismatch: 0, withheld: 0 } })
    expect(resolveTradeCount({ fills: f, nowMs: NOW })).toMatchObject({ status: 'ok' })
    render(<ResetHeldNote reset={f.reset} nowMs={NOW} />)
    expect(screen.getByRole('note').textContent).toMatch(/not imported automatically.*Today's counts are not affected/)
  })
})

describe('286a425 re-review: positions unreadable after a reset (sec LOW, fail-closed)', () => {
  const base = (check) => v2({ reset: { ...reset('2026-10-20T13:30:00Z'), state: 'done', filtered: 0, positionMismatch: 0, withheld: 0, positionsCheck: check } })
  it('unreadable -> counts NOT verified; checked / outside-window -> verified', () => {
    expect(resolveTradeCount({ fills: base('unreadable'), nowMs: NOW })).toMatchObject({ count: null, status: 'unavailable' })
    expect(resolveDayLosses({ fills: base('unreadable'), nowMs: NOW })).toMatchObject({ count: null, status: 'unavailable' })
    expect(resolveTradeCount({ fills: base('unreadable'), nowMs: NOW }).reason).toMatch(/positions could not be checked since the reset/)
    expect(resolveTradeCount({ fills: base('checked'), nowMs: NOW })).toMatchObject({ status: 'ok' })
    expect(resolveTradeCount({ fills: base('outside-window'), nowMs: NOW })).toMatchObject({ status: 'ok' })
  })
  it('the account panel says so (drafts still offered for confirmation)', () => {
    render(<ResetHeldNote reset={base('unreadable').reset} nowMs={NOW} />)
    expect(screen.getByRole('note').textContent).toMatch(/positions could not be checked since the reset.*counts are not verified/)
  })
  it('the mismatch note never blames a position from before the reset as the only cause (neutral copy)', () => {
    render(<ResetHeldNote reset={{ ...base('checked').reset, positionMismatch: 1, withheld: 1 }} nowMs={NOW} />)
    expect(screen.getByRole('note').textContent).toMatch(/a position opened in the reset session \(not imported\), a fill the broker has not listed yet, or an earlier position closed since/)
  })
})

// the reviewer 2026-10-23 rulings 2/3/5 + items C/D/H (doc §22): the client side of the proven-new reconciliation contract
describe('doc §22: seal session, unresolved / quarantined fills, owner-statement boundary', () => {
  const sealed = (over = {}) => ({ ...reset('2026-10-20T13:30:00Z'), filtered: 0, positionMismatch: 0, withheld: 0, positionsCheck: 'checked', ...over })
  const item = (iso, td, over = {}) => ({ timestamp: iso, tradeDate: td, instrument: 'MESZ6', side: 'buy', qty: 1, price: 5000, ...over })
  it('item C: the seal session trade date (the broker label, possibly later than the naive one) never has verified counts', () => {
    // reset on 10-20; the broker labelled the seal session 10-22 (e.g. a holiday shift): 10-21 and 10-22 are blocked too
    const r = sealed({ sealSession: { tradeDate: '2026-10-22', nextOpenAt: '2026-10-22T22:00:00.000Z' } })
    expect(resetBlocksTradeDate(r, NOW)).toBe(true)
    expect(resolveTradeCount({ fills: v2({ reset: r }), nowMs: NOW })).toMatchObject({ count: null, status: 'unavailable' })
    expect(resetBlocksTradeDate(sealed({ sealSession: { tradeDate: '2026-10-20', nextOpenAt: null } }), NOW)).toBe(false)
    expect(resetBlocksTradeDate(sealed({ sealSession: { tradeDate: 'garbage' } }), NOW)).toBe(true) // fail closed
  })
  it('item C: a full next-session day after the reset gives VERIFIED counts as normal', () => {
    // SC-037: a round trip now needs a known P&L to be counted for day losses (an unknown net fails closed); these are winners
    const trips = [1, 2, 3].map((i) => ({ accountId: 9, exitTs: `2026-10-22T1${i}:30:00Z`, attribution: 'verified', realizedPnl: 10 }))
    const f = v2({ roundTrips: trips, reset: sealed() })
    expect(resolveTradeCount({ fills: f, nowMs: NOW })).toMatchObject({ count: 3, status: 'ok', source: 'live' })
    expect(resolveDayLosses({ fills: f, nowMs: NOW }).status).not.toBe('unavailable')
  })
  it('unresolved or quarantined fills of TODAY make the counts unverified; of an earlier day they do not', () => {
    const today = sealed({ unresolvedCount: 1, unresolved: [item('2026-10-22T14:00:00Z', '2026-10-22')] })
    expect(resolveTradeCount({ fills: v2({ reset: today }), nowMs: NOW })).toMatchObject({ count: null, status: 'unavailable' })
    expect(resolveTradeCount({ fills: v2({ reset: today }), nowMs: NOW }).reason).toMatch(/not imported after the reset/)
    const quarantinedToday = sealed({ quarantinedCount: 1, quarantined: [item('2026-10-22T14:00:00Z', null)] })
    expect(resolveTradeCount({ fills: v2({ reset: quarantinedToday }), nowMs: NOW })).toMatchObject({ status: 'unavailable' })
    const unreadable = sealed({ unresolvedCount: 1, unresolved: [item('garbage', null)] })
    expect(resolveTradeCount({ fills: v2({ reset: unreadable }), nowMs: NOW })).toMatchObject({ status: 'unavailable' })
    const countNoList = sealed({ unresolvedCount: 2, unresolved: undefined })
    expect(resolveTradeCount({ fills: v2({ reset: countNoList }), nowMs: NOW })).toMatchObject({ status: 'unavailable' })
    const earlier = sealed({ unresolvedCount: 1, unresolved: [item('2026-10-20T15:00:00Z', '2026-10-20')] })
    expect(resolveTradeCount({ fills: v2({ reset: earlier }), nowMs: NOW })).toMatchObject({ status: 'ok' })
  })
  it('the panel lists every unresolved and quarantined fill with its status (no ids), and says to enter them by hand', () => {
    const r = sealed({ unresolvedCount: 2, unresolved: [item('2026-10-20T15:00:00Z', '2026-10-20'), item('2026-10-20T15:30:00Z', null, { side: 'sell', price: 5004 })], quarantinedCount: 1, quarantined: [item('2026-10-21T14:00:00Z', '2026-10-21')] })
    render(<ResetHeldNote reset={r} nowMs={NOW} />)
    const t = screen.getByRole('note').textContent
    expect(t).toMatch(/Not proven to be after the reset \(2, status: unresolved\), including any made while the reset ran \(Oct 20, 09:30 ET–Oct 20, 09:32 ET\) — enter them by hand only if you made them at or after Oct 20, 09:30 ET/)
    expect(t).toMatch(/Oct 20, 11:30 ET · MESZ6 · sell 1 @ 5,004.00 · trade date unreadable/) // ET, no seconds (UX-L3)
    expect(t).toMatch(/Not imported — the account could not be identified \(1, status: quarantined\).*if a fill stays here, enter that trade by hand/)
    expect(screen.getByRole('note').querySelectorAll('li')).toHaveLength(3)
  })
  it('ruling 3: an owner-statement boundary is said to rest on the statement; a broker mismatch then CONTRADICTS it (withheld, never verified)', () => {
    const r = sealed({ boundaryBasis: 'owner-statement', boundaryVerified: false })
    const { unmount } = render(<ResetHeldNote reset={r} nowMs={NOW} />)
    expect(screen.getByRole('note').textContent).toMatch(/The reset boundary rests on your statement \(no open position\) and is not verified by the broker/)
    unmount()
    const bad = { ...r, positionMismatch: 1, withheld: 1 }
    render(<ResetHeldNote reset={bad} nowMs={NOW} />)
    expect(screen.getByRole('note').textContent).toMatch(/The broker’s position does not match your no-open-position statement at the reset \(1 contract\) — those contracts are withheld/)
    expect(screen.getByRole('note').textContent).toMatch(/1 trade withheld \(a round trip or an open position\)/)
    const tc = resolveTradeCount({ fills: v2({ reset: bad }), nowMs: NOW })
    expect(tc).toMatchObject({ count: null, status: 'unavailable' })
    expect(tc.reason).toMatch(/does not match your no-open-position statement/)
  })
  it('a boundary of unknown basis (field absent) is never presented as verified', () => {
    const r = sealed({ boundaryVerified: undefined, boundaryBasis: undefined })
    render(<ResetHeldNote reset={r} nowMs={NOW} />)
    expect(screen.getByRole('note').textContent).toMatch(/not verified by the broker/)
  })
})

// UX + security review of f33293e: before-reset fills apart, ET times, long lists, the not-finished note
describe('f33293e review: the account panel note', () => {
  const sealed = (over = {}) => ({ ...reset('2026-10-20T13:30:00Z'), filtered: 0, positionMismatch: 0, withheld: 0, positionsCheck: 'checked', sealSession: { tradeDate: '2026-10-20', nextOpenAt: '2026-10-20T22:00:00.000Z' }, ...over })
  const item = (iso, td, over = {}) => ({ timestamp: iso, tradeDate: td, instrument: 'MESZ6', side: 'buy', qty: 1, price: 5000, ...over })
  it('S-LOW2 / UX-M2: fills from BEFORE the reset are listed apart as already erased (do not re-enter); the header gives the reset times in ET', () => {
    render(<ResetHeldNote reset={sealed({ unresolvedBeforeCount: 1, unresolvedBefore: [item('2026-10-20T13:00:00Z', '2026-10-20')], unresolvedCount: 1, unresolved: [item('2026-10-20T15:00:00Z', '2026-10-20')] })} nowMs={NOW} />)
    const t = screen.getByRole('note').textContent
    expect(t).toMatch(/^After the reset of your trading data \(started Oct 20, 09:30 ET, sealed Oct 20, 09:32 ET\):/)
    expect(t).toMatch(/From before the reset started at Oct 20, 09:30 ET \(broker time\) — these were part of the records you erased; do not re-enter them unless you know you made one after Oct 20, 09:30 ET \(1\):Oct 20, 09:00 ET/)
    expect(t).toMatch(/Not proven to be after the reset \(1, status: unresolved\)/)
    expect(t).not.toMatch(/:\d\d:\d\d/) // no seconds anywhere
  })
  it('a before-reset fill of TODAY also keeps the counts unverified', () => {
    const r = sealed({ unresolvedBeforeCount: 1, unresolvedBefore: [item('2026-10-22T13:00:00Z', '2026-10-22')] })
    expect(resolveTradeCount({ fills: v2({ reset: r }), nowMs: NOW })).toMatchObject({ status: 'unavailable' })
  })
  it('UX-L3: "Since the session that opened …" once it is past; "From the session that opens … on" before; the trade date is said once', () => {
    const { unmount } = render(<ResetHeldNote reset={sealed()} nowMs={NOW} />)
    const t = screen.getByRole('note').textContent
    expect(t).toMatch(/Since the session that opened Oct 20, 18:00 ET, fills matched to an account are imported as usual/)
    expect(t.match(/trade date 2026-10-20/g)).toHaveLength(1)
    unmount()
    render(<ResetHeldNote reset={sealed()} nowMs={Date.parse('2026-10-20T15:00:00Z')} />)
    expect(screen.getByRole('note').textContent).toMatch(/From the session that opens Oct 20, 18:00 ET on/)
  })
  it('UX-L1: every listed fill can be shown (details), and a truncated list points to the Tradovate history', () => {
    const many = Array.from({ length: 25 }, (_, i) => item(`2026-10-20T15:${String(i).padStart(2, '0')}:00Z`, '2026-10-20'))
    const { container } = render(<ResetHeldNote reset={sealed({ unresolvedCount: 130, unresolved: many })} nowMs={NOW} />)
    expect(container.querySelectorAll('li')).toHaveLength(25)
    expect(container.querySelector('details summary').textContent).toBe('Show the other 5') // UX-N2
    expect(container.textContent).toMatch(/…and 105 more — see your Tradovate fill history for the full list\./)
  })
  it('F-MEDIUM copy: a mismatch clears "when the unmatched fill leaves the 30-day window"', () => {
    render(<ResetHeldNote reset={sealed({ positionMismatch: 1, withheld: 2 })} nowMs={NOW} />)
    const t = screen.getByRole('note').textContent
    expect(t).toMatch(/at the latest when the unmatched fill leaves the 30-day window/)
    expect(t).toMatch(/2 trades withheld \(a round trip or an open position\)/)
  })
  it('UX-L8: running / sealing / failed: fills are held until the reset is sealed — do not trade', () => {
    for (const state of ['running', 'sealing', 'failed']) {
      const { unmount } = render(<ResetHeldNote reset={{ generation: 1, state, cutoffAt: '2026-10-22T13:30:00Z', heldUntil: null, filtered: 3 }} nowMs={NOW} />)
      expect(screen.getByRole('note').textContent).toMatch(/Broker fills are held until the reset is sealed \(3 fills held\)\. Do not trade until the reset is sealed\./i)
      unmount()
    }
  })
  it('UX-L5: the reset-day reason says fills are not imported (not "erased")', () => {
    expect(RESET_TODAY_REASON).toBe('today’s broker fills are not imported after the reset — enter your real counts')
  })
})

// 04bb334 re-reviews: UX-N3 / N5, fin LOW-1 copy
describe('04bb334 review: the account panel note', () => {
  const sealed = (over = {}) => ({ ...reset('2026-10-20T13:30:00Z'), filtered: 0, positionMismatch: 0, withheld: 0, positionsCheck: 'checked', sealSession: { tradeDate: '2026-10-20', nextOpenAt: '2026-10-20T22:00:00.000Z' }, ...over })
  const item = (iso, td) => ({ timestamp: iso, tradeDate: td, instrument: 'MESZ6', side: 'buy', qty: 1, price: 5000 })
  it('UX-N5: the unresolved / quarantined titles agree in number', () => {
    render(<ResetHeldNote reset={sealed({ unresolvedCount: 1, unresolved: [item('2026-10-20T15:00:00Z', '2026-10-20')], quarantinedCount: 1, quarantined: [item('2026-10-21T15:00:00Z', '2026-10-21')] })} nowMs={NOW} />)
    const t = screen.getByRole('note').textContent
    expect(t).toMatch(/enter it by hand only if you made it at or after Oct 20, 09:30 ET/)
    expect(t).toMatch(/It is matched again on every refresh/)
  })
  it('UX-N3: times carry the year when it is not the current one', () => {
    render(<ResetHeldNote reset={sealed()} nowMs={Date.parse('2027-02-01T15:00:00Z')} />)
    expect(screen.getByRole('note').textContent).toMatch(/started Oct 20, 2026, 09:30 ET/)
  })
  it('fin LOW-1: while the broker position does not match, the note says ALL broker drafts are withheld', () => {
    render(<ResetHeldNote reset={sealed({ positionMismatch: 1, withheld: 4, withheldAll: true })} nowMs={NOW} />)
    const t = screen.getByRole('note').textContent
    expect(t).toMatch(/every broker draft is withheld until they match; enter your trades yourself\. 4 trades withheld \(round trips and any open position\)\./)
    expect(t).not.toMatch(/those contracts are withheld/)
  })
  it('UX L-b: an owner-statement mismatch with every draft withheld never says only "those contracts" are withheld', () => {
    render(<ResetHeldNote reset={sealed({ boundaryVerified: false, positionMismatch: 1, withheld: 2, withheldAll: true })} nowMs={NOW} />)
    const t = screen.getByRole('note').textContent
    expect(t).toMatch(/does not match your no-open-position statement at the reset \(1 contract\) — every broker draft is withheld until they match/)
    expect(t).not.toMatch(/those contracts are withheld/)
  })
})
