// Concept C modernization (owner + review approval 2026-11-01): theme preference, icon system, account menu, Journal and
// Insights as main views with sub-views, the Lab's "Add a CSV" disclosure, and the design-token discipline of the CSS.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react'
import fs from 'node:fs'
import path from 'node:path'
import { readTheme, saveTheme, applyTheme, THEME_KEY } from '../ui/theme/theme.js'
import { Icon, StateIcon } from '../ui/Icon.jsx'

vi.mock('../journal/firestore.js', () => ({ subscribeJournal: (uid, onData) => { onData([]); return () => {} }, logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {}, addCsvTrips: async () => [] }))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
  fetchAccountFills: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
}))
const { default: App } = await import('../App.jsx')
const auth = { user: { uid: 'u1', email: 'owner@test' }, projectId: 'test', signOut: vi.fn() }

afterEach(() => { cleanup(); applyTheme('dark'); window.localStorage.removeItem(THEME_KEY) })

describe('theme preference', () => {
  const store = (v) => ({ v, getItem() { return this.v }, setItem(k, x) { this.v = x }, removeItem() { this.v = null } })
  it('dark by default; light only when chosen; anything else reads as dark', () => {
    expect(readTheme(store(null))).toBe('dark')
    expect(readTheme(store('light'))).toBe('light')
    expect(readTheme(store('neon'))).toBe('dark')
    expect(readTheme({ getItem() { throw new Error('blocked') } })).toBe('dark')
  })
  it('saving applies it to <html> and keeps only a light choice', () => {
    const s = store(null)
    expect(saveTheme('light', s)).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(s.v).toBe('light')
    expect(saveTheme('dark', s)).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe(undefined)
    expect(s.v).toBe(null)
    expect(saveTheme('light', { setItem() { throw new Error('blocked') }, removeItem() {} })).toBe('light') // storage blocked: still applied
  })
})

describe('icon system', () => {
  it('decorative by default, named when labelled; every gate state has an icon', () => {
    const { container } = render(<><Icon name="info" /><Icon name="pass" label="Passed" />{['pass', 'fail', 'incomplete', 'info'].map((s) => <StateIcon key={s} state={s} />)}</>)
    const svgs = container.querySelectorAll('svg')
    expect(svgs).toHaveLength(6)
    expect(svgs[0].getAttribute('aria-hidden')).toBe('true')
    expect(screen.getByRole('img', { name: 'Passed' })).toBeTruthy()
    expect(render(<Icon name="no-such-icon" />).container.innerHTML).toBe('')
  })
})

describe('app shell', () => {
  it('the account menu: Escape closes it and returns focus; choosing Light applies the light theme', () => {
    render(<App auth={auth} />)
    const btn = screen.getByRole('button', { name: /Account & tools/ })
    fireEvent.click(btn)
    const menu = document.getElementById('app-menu')
    expect(within(menu).getByText('owner@test')).toBeTruthy()
    expect(menu.querySelector('.broker-chip')).toBeTruthy() // the broker (import-off) state is in the menu too (phones hide the header chip)
    fireEvent.click(within(menu).getByRole('button', { name: 'Light' }))
    expect(within(menu).getByRole('button', { name: 'Light' }).getAttribute('aria-pressed')).toBe('true')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(window.localStorage.getItem(THEME_KEY)).toBe('light')
    fireEvent.keyDown(within(menu).getByRole('button', { name: 'Light' }), { key: 'Escape' })
    expect(document.getElementById('app-menu')).toBe(null)
    expect(document.activeElement).toBe(btn)
  })
  it('Journal and Insights are main views with sub-views; the Journal opens on your own entries', () => {
    render(<App auth={auth} />)
    fireEvent.click(document.getElementById('view-tab-journal'))
    expect(document.getElementById('view-panel-journal').hidden).toBe(false)
    expect(document.getElementById('journal-panel-entries').hidden).toBe(false)
    expect(document.getElementById('journal-panel-csv').hidden).toBe(true)
    expect(within(document.getElementById('journal-panel-entries')).getByRole('button', { name: /Add a trade/ })).toBeTruthy()
    fireEvent.click(document.getElementById('view-tab-insights'))
    expect(document.getElementById('insights-panel-dashboard').hidden).toBe(false) // V2.0: Insights opens on the Dashboard
    fireEvent.click(document.getElementById('insights-tab-execution'))
    expect(document.getElementById('insights-panel-execution').hidden).toBe(false)
    fireEvent.click(document.getElementById('insights-tab-discipline'))
    expect(document.getElementById('insights-panel-discipline').hidden).toBe(false)
    expect(screen.getByTestId('discipline-divider')).toBeTruthy()
  })
  it('the account menu closes when focus leaves it; it marks the Tools view as the current place', () => {
    render(<App auth={auth} />)
    const btn = screen.getByRole('button', { name: /Account & tools/ })
    fireEvent.click(btn)
    fireEvent.blur(within(document.getElementById('app-menu')).getByRole('button', { name: /^My Playbook/ }), { relatedTarget: document.getElementById('view-tab-today') })
    expect(document.getElementById('app-menu')).toBe(null)
    expect(btn.getAttribute('aria-controls')).toBe(null)
    fireEvent.click(btn)
    fireEvent.click(within(document.getElementById('app-menu')).getByRole('button', { name: /^Market reads/ }))
    expect(btn.getAttribute('aria-current')).toBe('page')
    fireEvent.click(document.getElementById('view-tab-today'))
    expect(btn.getAttribute('aria-current')).toBe(null)
  })
  it('sign-out lives in the account menu', () => {
    render(<App auth={auth} />)
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBe(null)
    fireEvent.click(screen.getByRole('button', { name: /Account & tools/ }))
    fireEvent.click(within(document.getElementById('app-menu')).getByRole('button', { name: 'Sign out' }))
    expect(auth.signOut).toHaveBeenCalledTimes(1)
  })
})

describe('design-token discipline (CSS)', () => {
  const css = (f) => fs.readFileSync(path.join(process.cwd(), 'src', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  it('no colour literal outside the token file; no px font size anywhere; no text below the 12px floor', () => {
    for (const f of ['index.css', 'ui/theme/components.css']) {
      const c = css(f)
      expect(c.match(/#[0-9a-fA-F]{3,8}\b/g) || []).toEqual([])
      expect(c.match(/font-size:\s*[\d.]+px/g) || []).toEqual([])
    }
    const tokens = css('ui/theme/tokens.css')
    const xs = tokens.match(/--fs-xs:\s*([\d.]+)rem/)
    expect(Number(xs[1]) * 16).toBe(12)
  })
  it('Scalpers blue is #1F57E6 (light) / #6B95FF (dark); IBM Plex Sans with tabular figures', () => {
    const tokens = css('ui/theme/tokens.css')
    expect(tokens).toMatch(/--blue-600:\s*#1f57e6/i)
    expect(tokens).toMatch(/--blue-400:\s*#6b95ff/i)
    expect(tokens).toMatch(/font-family:\s*'IBM Plex Sans'/)
    expect(css('ui/theme/components.css')).toMatch(/body \{[^}]*font-variant-numeric:\s*tabular-nums/)
    expect(fs.existsSync(path.join(process.cwd(), 'src', 'ui', 'theme', 'fonts', 'IBM-Plex-OFL.txt'))).toBe(true)
  })
  // 2026-11-14 (Session Check V3 gate): a hovered — or on touch, last-tapped — nav tab looked like a second selected one
  // (measured in Chromium and WebKit; the computed styles are in the gate receipt). Guard the rules that prevent it.
  it('primary nav: a hover never fills a tab; the selected tab keeps its tint and accent under the pointer', () => {
    const c = css('ui/theme/components.css')
    expect(c).toMatch(/\.app-nav__tabs \.tabs__tab:hover:not\(:disabled\) \{ background: transparent; color: var\(--c-muted\); \}/)
    expect(c).toMatch(/@media \(hover: hover\) \{ \.app-nav__tabs \.tabs__tab:not\(\.tabs__tab--on\):hover:not\(:disabled\) \{ color: var\(--c-text\); \} \}/)
    expect(c).toMatch(/\.app-nav__tabs \.tabs__tab--on:hover:not\(:disabled\) \{ color: var\(--c-accent\); \}/)
    expect(c).toMatch(/@media \(min-width: 600px\) \{ \.app-nav__tabs \.tabs__tab--on:hover:not\(:disabled\) \{ background: var\(--c-accent-soft\); \} \}/)
  })
})

describe('focus guard (WCAG 2.4.11)', () => {
  it('scrolls a focused control out from under the fixed bottom bar, and leaves visible ones alone', async () => {
    const { installFocusGuard } = await import('../ui/theme/focusGuard.js')
    document.body.innerHTML = '<header class="app__header"></header><nav class="app-nav" style="position:fixed"></nav><button id="b">x</button>'
    const rect = (top, h) => () => ({ top, bottom: top + h, height: h, left: 0, right: 10, width: 10 })
    document.querySelector('.app__header').getBoundingClientRect = rect(0, 56)
    document.querySelector('.app-nav').getBoundingClientRect = rect(510, 58)
    const b = document.getElementById('b')
    const scrollBy = vi.fn()
    const off = installFocusGuard({ document, innerHeight: 568, getComputedStyle: (e) => ({ position: e.classList.contains('app-nav') ? 'fixed' : 'static' }), scrollBy })
    b.getBoundingClientRect = rect(513, 44)
    b.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    expect(scrollBy).toHaveBeenCalledWith(0, 557 - 510 + 12)
    b.getBoundingClientRect = rect(200, 44)
    b.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    expect(scrollBy).toHaveBeenCalledTimes(1)
    off()
    document.body.innerHTML = ''
  })
})
