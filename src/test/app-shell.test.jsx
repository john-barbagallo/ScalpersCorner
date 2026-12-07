// Cockpit 2.0 — navigation shell. Every view stays mounted while hidden, so switching views never destroys
// typed work: Lab imports + confirmed ideas, session-check inputs, journal drafts. Firestore and the account API
// are replaced with inert in-memory doubles (no network, no browser storage).

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { SYNTHETIC_CSV } from './fixtures/review/fixtures.js'
import { rate as rateIn, ratingValue, isRating } from './ratingHelpers.js'

const logged = []
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async (uid, d) => { logged.push(d) },
  recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, reason: 'http-500' }),
  fetchAccountFills: async () => ({ connected: false, reason: 'http-500' }),
}))

const { default: App } = await import('../App.jsx')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

let setItemSpy
beforeEach(() => {
  logged.length = 0
  Element.prototype.scrollIntoView = vi.fn()
  setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
})
afterEach(() => {
  // no silent browser persistence: the ONLY writes are the owner-approved Session Check device record (V1.3 D2/D3)
  for (const [k] of setItemSpy.mock.calls) expect(String(k)).toMatch(/^tc-(session-(entries|remembered)|view|onboard|sc-step|intel-obs)-u-[0-9a-f]{32}$/) // + V1.5 last view, V3 Session Check step (sessionStorage), V2.4 readiness observation log (device only)
  cleanup()
  vi.restoreAllMocks()
})

const primary = (name) => screen.getByRole('tab', { name: new RegExp(`^${name}`) })
const go = (name) => fireEvent.click(primary(name))
const panel = (key) => document.getElementById(`view-panel-${key}`)

describe('navigation shell', () => {
  it('lands on Today with five primary views (Concept C); only one is visible, all are mounted', async () => {
    render(<App auth={auth} />)
    for (const n of ['Today', 'Session Check', 'Trade Review Lab', 'Journal', 'Insights']) expect(primary(n)).toBeTruthy()
    expect(screen.queryByRole('tab', { name: /^More/ })).toBe(null) // no hidden catch-all: Journal and Insights are one tap away
    expect(primary('Today').getAttribute('aria-selected')).toBe('true')
    expect(panel('today').hidden).toBe(false)
    for (const k of ['check', 'lab', 'journal', 'insights', 'more']) {
      expect(panel(k).hidden).toBe(true)
      expect(panel(k).childElementCount).toBeGreaterThan(0) // mounted, just hidden
    }
    await waitFor(() => expect(screen.getAllByText('Broker: not connected').length).toBeGreaterThan(0))
  })

  it('arrow keys move between primary views (automatic activation)', () => {
    render(<App auth={auth} />)
    fireEvent.keyDown(primary('Today'), { key: 'ArrowRight' })
    expect(primary('Session Check').getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(primary('Session Check'))
    fireEvent.keyDown(primary('Session Check'), { key: 'End' })
    expect(primary('Insights').getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(primary('Insights'), { key: 'ArrowRight' })
    expect(primary('Today').getAttribute('aria-selected')).toBe('true')
  })

  it('Today opens the Session Check and the Lab', () => {
    render(<App auth={auth} />)
    fireEvent.click(panel('today').querySelector('.tdy-check .tdy-cta')) // the Session Check card's own action
    expect(panel('check').hidden).toBe(false)
    go('Today')
    fireEvent.click(screen.getByRole('button', { name: 'Open Review' }))
    expect(panel('lab').hidden).toBe(false)
  })

  it('Session Check groups its controls into four steps; typed inputs survive switching views', () => {
    render(<App auth={auth} />)
    go('Session Check')
    const sc = panel('check')
    for (const t of ['Step 1 · Mindset', 'Step 2 · Market conditions', 'Step 3 · Risk & size', 'Step 4 · Discipline', '^Summary$']) { // V3: four steps + the summary
      expect(within(sc).getByRole('heading', { name: new RegExp(t) })).toBeTruthy()
    }
    rateIn(sc, 'Focus', '3')
    go('Journal')
    go('Today')
    expect(within(panel('today')).getByText('Readiness').closest('li').className).toMatch(/fail/)
    go('Session Check')
    expect(ratingValue(sc, 'Focus')).toBe('3')
  })

  it('the account menu holds every secondary tool, the theme and sign-out', () => {
    render(<App auth={auth} />)
    const btn = screen.getByRole('button', { name: /Account & tools/ })
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(btn)
    const menu = document.getElementById('app-menu')
    const items = within(menu).getAllByRole('button').map((b) => b.textContent)
    for (const n of ['My Playbook', 'Research Library', 'Market reads', 'Accounts & backup', 'Sign out']) expect(items.some((x) => x.startsWith(n))).toBe(true)
    expect(within(menu).getByRole('button', { name: 'Dark' }).getAttribute('aria-pressed')).toBe('true') // dark is the default
    fireEvent.click(within(menu).getByRole('button', { name: /^Research Library/ }))
    expect(panel('more').hidden).toBe(false)
    expect(document.getElementById('app-menu')).toBe(null) // choosing closes the menu
    const sub = within(panel('more')).getByRole('tablist', { name: 'Tools' })
    const names = within(sub).getAllByRole('tab').map((t) => t.textContent)
    for (const n of ['My Playbook', 'Research Library', 'Market reads', 'Accounts & backup']) expect(names.some((x) => x.startsWith(n))).toBe(true)
    // the paper exam is research: it lives inside the Research Library, not beside the daily tools
    expect(names.some((x) => /Paper exam/.test(x))).toBe(false)
  })

  it('Lab work (import + confirmed idea) survives switching to every other view and back', async () => {
    render(<App auth={auth} />)
    go('Trade Review Lab')
    const lab = panel('lab')
    fireEvent.change(within(lab).getByLabelText('Account label'), { target: { value: 'Eval A' } })
    fireEvent.change(within(lab).getByLabelText('Performance CSV file'), { target: { files: [new File([SYNTHETIC_CSV], 'Performance.csv', { type: 'text/csv' })] } })
    await waitFor(() => expect(within(lab).getByRole('tab', { name: /^Trade setups/ })).toBeTruthy(), { timeout: 5000 })
    fireEvent.click(within(lab).getByRole('tab', { name: /^Trade setups/ }))
    fireEvent.click(within(lab).getAllByRole('button', { name: 'Same setup' })[0])
    await waitFor(() => expect(document.getElementById('lab-idea-I1')).toBeTruthy(), { timeout: 5000 })
    expect(primary('Trade Review Lab').textContent).toMatch(/unsaved review work/)

    for (const v of ['Today', 'Session Check', 'Journal', 'Insights']) {
      go(v)
      expect(panel('lab').hidden).toBe(true)
    }
    expect(screen.getByTestId('today-unsaved').textContent).toMatch(/Review has work that is not saved yet\./) // V1.6.1: a warning at the top of Today
    go('Trade Review Lab')
    expect(document.getElementById('lab-idea-I1')).toBeTruthy()
    expect(within(lab).getByRole('tab', { name: /^Trade setups/ }).getAttribute('aria-selected')).toBe('true')
  })
})

describe('hidden views stay hidden (CSS guard — jsdom does not apply stylesheets)', () => {
  it('a display rule on a tab panel can never override its hidden attribute', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const css = fs.readFileSync(path.join(process.cwd(), 'src', 'index.css'), 'utf8')
    expect(css).toMatch(/\.tabpanel\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/)
  })
})
