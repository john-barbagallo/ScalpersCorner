// PREMIUM COCKPIT V1 — the desks: layout model, per-identity storage (no cross-account leakage), the accessible
// "Customize layout" control, critical panels never hideable, a running pause never hidden, the session band drawn from
// the window gate only, and the Performance desk's hidden cards not mounted.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, act } from '@testing-library/react'
import { DESKS, defaultPrefs, sanitizePrefs, setShown, move, visiblePanels, readPrefs, writePrefs, prefsKey, isDefault } from './deskLayout.js'
import { SessionBand } from './DeskKit.jsx'
import TodayView from '../shell/TodayView.jsx'

afterEach(cleanup)

function memStore() {
  const m = new Map()
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)) }, removeItem: (k) => { m.delete(k) }, keys: () => [...m.keys()] }
}

describe('desk layout model', () => {
  it('only optional panels are customizable; critical ones are never in the prefs', () => {
    const d = defaultPrefs('scalper')
    expect(d.order).toEqual(['recent', 'guard', 'tools'])
    const forged = sanitizePrefs('scalper', { v: 1, order: ['check', 'tools', 'review', 'nope', 'tools'], hidden: ['check', 'review', 'upkeep', 'guard', 'tools'] })
    expect(forged.order).toEqual(['tools', 'recent', 'guard'])
    expect(forged.hidden).toEqual(['tools']) // the guard is LOCKED: movable, never hidden
    expect(setShown('scalper', defaultPrefs('scalper'), 'guard', false).hidden).toEqual([])
  })
  it('show / hide, move (ends stay put) and restore', () => {
    let p = defaultPrefs('performance')
    p = setShown('performance', p, 'give', false)
    expect(visiblePanels('performance', p)).not.toContain('give')
    p = move('performance', p, 'month', -1)
    expect(p.order[0]).toBe('month')
    p = move('performance', p, 'disc', 1)
    expect(p.order.at(-1)).toBe('disc')
    p = move('performance', p, 'disc', -1)
    expect(p.order.slice(-2)).toEqual(['disc', 'find'])
    expect(isDefault('performance', p)).toBe(false)
    expect(isDefault('performance', defaultPrefs('performance'))).toBe(true)
  })
  it('kept per signed-in scope and desk: another identity never sees it; no scope keeps nothing; bad JSON falls back', () => {
    const s = memStore()
    expect(writePrefs(s, 'scope-a', 'scalper', setShown('scalper', defaultPrefs('scalper'), 'tools', false))).toBe(true)
    expect(readPrefs(s, 'scope-a', 'scalper').hidden).toEqual(['tools'])
    expect(readPrefs(s, 'scope-b', 'scalper')).toEqual(defaultPrefs('scalper'))
    expect(readPrefs(s, 'scope-a', 'performance')).toEqual(defaultPrefs('performance'))
    expect(prefsKey(null, 'scalper')).toBeNull()
    expect(writePrefs(s, null, 'scalper', defaultPrefs('scalper'))).toBe(false)
    s.setItem(prefsKey('scope-c', 'scalper'), '{not json')
    expect(readPrefs(s, 'scope-c', 'scalper')).toEqual(defaultPrefs('scalper'))
    // restoring the default removes the key (nothing left behind)
    writePrefs(s, 'scope-a', 'scalper', defaultPrefs('scalper'))
    expect(s.keys()).not.toContain(prefsKey('scope-a', 'scalper'))
  })
  it('every desk panel has a label', () => {
    for (const d of Object.values(DESKS)) for (const p of d.panels) expect(p.label).toBeTruthy()
  })
})

describe('session band: drawn from the window gate only', () => {
  it('a window day: the window and now are drawn, and said in words', () => {
    render(<SessionBand gate={{ status: 'open', opensAt: 600, closesAt: 900 }} nowMin={630} headline="Open now" countdown="Closes in 4 h 30 min" />)
    const img = screen.getByRole('img')
    expect(img.getAttribute('aria-label')).toBe('Trading window 10:00 AM ET to 3:00 PM ET. Open now, Closes in 4 h 30 min.')
    expect(document.querySelector('.sband__win')).not.toBeNull()
    expect(document.querySelector('.sband__now')).not.toBeNull()
  })
  it('a closed market: no window is drawn', () => {
    render(<SessionBand gate={{ status: 'market-closed', opensAt: 600, closesAt: 900 }} nowMin={630} headline="Market closed" />)
    expect(document.querySelector('.sband__win')).toBeNull()
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe('Market closed. No trading window today.')
  })
})

const gates = (w) => ({ readiness: { state: 'incomplete' }, volatility: { state: 'incomplete' }, lossLimit: { state: 'incomplete' }, window: { state: w } })
const checkOf = (state, g) => ({ state, gates: g, items: Object.entries(g).map(([key, x]) => ({ key, label: key, state: x.state })) })
const base = {
  clock: '09:20 ET', tradeDate: '2026-03-06', windowOpen: false, windowStatus: { state: 'before', headline: 'Opens at 10:00 AM ET', countdown: 'in 40 min' },
  windowGate: { status: 'before', opensAt: 600, closesAt: 900 }, nowMin: 560,
  broker: { state: 'off', label: 'Broker import off', detail: '', importOff: true }, check: checkOf('incomplete', gates('fail')),
  onOpenCheck: () => {}, onOpenLab: () => {}, onLogTrade: () => {}, logStatus: '', journalCount: 0, onOpenBroker: () => {}, pending: 0, reviewUnsaved: false,
  guardCard: <section data-testid="fake-guard">guard</section>,
  execSnap: { status: 'ready', accounts: [] }, // a history exists (Recent trading days appears only then)
}

describe('Scalper desk (Today)', () => {
  it('Customize layout: hide and reorder optional panels with buttons; critical panels are named, never offered; restore', () => {
    localStorage.clear()
    render(<TodayView {...base} layoutScope="scope-x" />)
    expect(screen.getByRole('heading', { level: 2, name: 'Scalper desk' })).toBeTruthy()
    const cust = screen.getByTestId('desk-customize-scalper')
    const boxes = within(cust).getAllByRole('checkbox').filter((b) => !b.disabled).map((b) => b.closest('label').textContent.trim())
    expect(boxes).toEqual(['Recent trading days', 'Journal & review'])
    const lockedBox = within(cust).getByRole('checkbox', { name: 'Show Discipline guard' })
    expect(lockedBox.disabled).toBe(true); expect(lockedBox.checked).toBe(true)
    expect(cust.textContent).toMatch(/Always shown: Session Check, the daily trading review, data maintenance and the Discipline guard/)
    const order = () => [...document.querySelectorAll('[data-testid=desk-optional] > .desk-slot')].map((e) => e.dataset.panel)
    expect(order()).toEqual(['recent', 'guard', 'tools'])
    fireEvent.click(within(cust).getByRole('button', { name: 'Move Journal & review up' }))
    expect(cust.querySelector('[role=status]').textContent).toMatch(/^Journal & review moved up, now 2 of 3./)
    expect(order()).toEqual(['recent', 'tools', 'guard'])
    fireEvent.click(within(cust).getByRole('checkbox', { name: /Recent trading days/ }))
    expect(order()).toEqual(['tools', 'guard'])
    expect(screen.queryByTestId('today-recent')).toBeNull() // hidden = not mounted
    expect(within(cust).getByRole('button', { name: 'Move Recent trading days up' }).disabled).toBe(true)
    // kept under this identity only
    cleanup(); render(<TodayView {...base} layoutScope="scope-x" />)
    expect(order()).toEqual(['tools', 'guard'])
    cleanup(); render(<TodayView {...base} layoutScope="scope-other" />)
    expect(order()).toEqual(['recent', 'guard', 'tools'])
    cleanup(); render(<TodayView {...base} layoutScope="scope-x" />)
    fireEvent.click(within(screen.getByTestId('desk-customize-scalper')).getByRole('button', { name: 'Restore default layout' }))
    expect(order()).toEqual(['recent', 'guard', 'tools'])
    // the critical panels are always there
    expect(screen.getByTestId('today-review')).toBeTruthy()
    expect(screen.getByTestId('today-check-state')).toBeTruthy()
    expect(screen.getByTestId('today-upkeep')).toBeTruthy()
  })
  it('the Discipline guard (the voluntary pause) cannot be hidden, even by a forged stored layout, and stays in one slot', () => {
    localStorage.clear()
    localStorage.setItem(prefsKey('scope-y', 'scalper'), JSON.stringify({ v: 1, order: ['guard', 'recent', 'tools'], hidden: ['guard', 'recent'] }))
    render(<TodayView {...base} layoutScope="scope-y" />)
    const g = screen.getByTestId('fake-guard')
    expect(g.closest('.desk-slot').dataset.panel).toBe('guard')
    expect([...document.querySelectorAll('[data-testid=desk-optional] > .desk-slot')].map((e) => e.dataset.panel)).toEqual(['guard', 'tools'])
  })
  it('Escape closes Customize layout and returns focus to its summary', () => {
    render(<TodayView {...base} layoutScope="scope-z" />)
    const cust = screen.getByTestId('desk-customize-scalper')
    cust.open = true
    const box = within(cust).getByRole('checkbox', { name: /Recent trading days/ }); box.focus()
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(cust.open).toBe(false)
    expect(document.activeElement).toBe(cust.querySelector('summary'))
  })
  it('Recent trading days: newest first, gross as the CSV states it, "Not known" never $0, labels on their own rows', () => {
    const snap = { status: 'ready', accounts: [
      { account: 'A', days: [{ day: '2026-03-05', grossCents: 12500, trips: 3 }, { day: '2026-03-06', grossCents: null, trips: 2, notCounted: 2 }] },
      { account: 'B', days: [{ day: '2026-03-06', grossCents: -4000, trips: 1 }] },
    ] }
    render(<TodayView {...base} execSnap={snap} />)
    const rows = [...screen.getByTestId('today-recent').querySelectorAll('tbody tr')].map((r) => r.textContent)
    expect(rows[0]).toMatch(/Mar 6.*A.*Not known.*net not known.*2 · 2 not counted/)
    expect(rows[1]).toMatch(/Mar 6.*B.*−\$40\.00.*1/)
    expect(rows[2]).toMatch(/Mar 5.*A.*\+\$125\.00.*3/)
    expect(screen.getByTestId('today-recent').textContent).toMatch(/labels never combined/)
  })
  it('no CSV on this device: no Recent trading days panel (Import trades says what to do)', () => {
    render(<TodayView {...base} execSnap={null} />)
    expect(screen.queryByTestId('today-recent')).toBeNull()
  })
  it('the session band is in the desk header and says the window in words', () => {
    render(<TodayView {...base} />)
    expect(screen.getByTestId('session-band').querySelector('[role=img]').getAttribute('aria-label')).toMatch(/^Trading window 10:00 AM ET to 3:00 PM ET\. Opens at 10:00 AM ET, in 40 min\.$/)
  })
})

describe('no layout storage without an identity', () => {
  it('without a scope the control says nothing is kept', async () => {
    render(<TodayView {...base} layoutScope={null} />)
    await act(async () => {})
    expect(screen.getByTestId('desk-customize-scalper').textContent).toMatch(/Not kept after you leave/)
  })
})

describe('final polish: what needs you, said once at the top of the Scalper desk', () => {
  const review = (over = {}) => ({ state: 'ready', openGroups: 1, openTrips: 5, trips: 5, accounts: [{ account: 'A', trips: 5, counted: 0, feesNeedAttention: false }], ...over })
  it('a running voluntary pause: its end, the trader’s own, never a lock, "not a GO"; the guard card stays in its one slot', () => {
    render(<TodayView {...base} layoutScope="scope-p" pause={{ label: 'Voluntary pause', until: '11:40 ET', endAt: Date.now() + 600000 }} />)
    const f = screen.getByTestId('desk-flag-pause')
    expect(f.textContent).toMatch(/^Voluntary pause until 11:40 ET · your own, it does not block orders; its end is not a GO\.Show the guard$/)
    expect(f.textContent).not.toMatch(/\block|\bblocked\b|is a GO|you may trade/i)
    expect(screen.getByTestId('fake-guard').closest('.desk-slot').dataset.panel).toBe('guard')
    expect(within(screen.getByTestId('desk-flags')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Show the guard'])
  })
  it('a pause past its saved end shows no flag; no pause, no flag list', () => {
    render(<TodayView {...base} pause={{ label: 'Voluntary pause', until: '09:00 ET', endAt: Date.now() - 1000 }} />)
    expect(screen.queryByTestId('desk-flag-pause')).toBeNull()
    expect(screen.queryByTestId('desk-flags')).toBeNull()
  })
  it('the pause flag goes at its saved end instant, not at the next shell minute', () => {
    vi.useFakeTimers()
    try {
      render(<TodayView {...base} pause={{ label: 'Voluntary pause', until: '11:40 ET', endAt: Date.now() + 5000 }} />)
      expect(screen.getByTestId('desk-flag-pause')).toBeTruthy()
      act(() => { vi.advanceTimersByTime(5100) })
      expect(screen.queryByTestId('desk-flag-pause')).toBeNull()
    } finally { vi.useRealTimers() }
  })
  it('round trips waiting for export-boundary answers: said with the count (in the gross, not counted) and the way to answer', () => {
    const onBoundaries = vi.fn()
    render(<TodayView {...base} importReview={review()} onBoundaries={onBoundaries} />)
    const f = screen.getByTestId('desk-flag-evidence')
    expect(f.textContent).toMatch(/^5 round trips not counted yet · in your gross; they wait for your export-boundary answers\./)
    fireEvent.click(within(f).getByRole('button', { name: 'Answer export-boundary questions (5)' }))
    expect(onBoundaries).toHaveBeenCalledWith(null)
    cleanup()
    render(<TodayView {...base} importReview={review()} onBoundaries={onBoundaries} flatReason="read-failed" />)
    expect(within(screen.getByTestId('desk-flag-evidence')).queryByRole('button')).toBeNull() // questions unavailable: no action offered
  })
})

describe('final polish: the phone header', () => {
  it('on a phone the explanation sits behind "About this desk"; the state strip stays in view', () => {
    const mm = window.matchMedia
    window.matchMedia = (q) => ({ matches: q === '(max-width: 599px)', media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
    try {
      render(<TodayView {...base} />)
      const about = screen.getByTestId('desk-about')
      expect(about.tagName).toBe('DETAILS')
      expect(about.textContent).toMatch(/^About this desk.*Advisory only — nothing here places, blocks or confirms an order\./)
      expect(document.querySelector('.desk-head__titles .desk-head__sub')).toBeNull()
      expect(document.querySelector('.today-session .today-pill').textContent).toMatch(/^○ Session window: /)
    } finally { window.matchMedia = mm }
  })
  it('on a wider screen there is no disclosure: the explanation is in view', () => {
    render(<TodayView {...base} />)
    expect(screen.queryByTestId('desk-about')).toBeNull()
    expect(document.querySelector('.desk-head__titles .desk-head__sub').textContent).toMatch(/Advisory only/)
  })
})
