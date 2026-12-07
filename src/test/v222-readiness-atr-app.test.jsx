// V2.2.2 — Session Check, in the real App: (A) the chosen readiness ratings are stated in words beside the selects, from
// the same entries the readiness gate evaluates, so copied page text is unambiguous; (B) Step 3 states the stop used for
// sizing (1.25 × ATR on the tick grid) and its per-contract risk beside the ATR. The engine, the gates and the sizing
// policy are unchanged. Synthetic inputs only; Firestore, the account API and the VIX feed are in-memory doubles.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'
import { rate as rateIn, ratingValue, isRating, ratingGroup } from './ratingHelpers.js'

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
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

beforeEach(() => {
  window.localStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-11-10T15:30:00Z')) // Tue Nov 10, 10:30 EST — trade date 2026-11-10, window open
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

const sc = () => document.getElementById('view-panel-check')
const settle = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }
async function open() { render(<App auth={auth} />); await settle(); fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ })) }
async function reload() { cleanup(); await open() }
const sel = (label) => within(sc()).getByLabelText(label, { exact: true })
const select = (label, v) => (isRating(label) ? rateIn(sc(), label, v) : fireEvent.change(sel(label), { target: { value: v } }))
const rate = (f, s, sl) => { select('Focus', String(f)); select('Stress', String(s)); select('Sleep', String(sl)) }
const summary = () => screen.getByTestId('readiness-summary').textContent.replace(/\s+/g, ' ').trim()
const gate = (label) => within(sc().querySelector('.gate-list')).getByText(label).closest('.gate').className
const step1 = () => document.getElementById('sc-readiness')
const openStep4 = () => { const b = within(sc()).queryByRole('button', { name: /^Step 3 · Risk & size/ }); if (b && b.getAttribute('aria-expanded') !== 'true') fireEvent.click(b) }
const typeAtr = (v) => fireEvent.change(within(sc()).getByLabelText('Current ATR — 5-minute ATR(14), points'), { target: { value: v } })
const typeBalance = (v) => fireEvent.change(within(sc()).getByLabelText('Account balance ($)'), { target: { value: v } })
const card = () => sc().querySelector('.size-card')
const basis = () => screen.queryByTestId('stop-basis')

describe('Issue A — the chosen readiness ratings, in words', () => {
  it('7/4/8: selected, stated, part of the copied text, and evaluated as 7/4/8 (Readiness passes)', async () => {
    await open()
    rate(7, 4, 8)
    expect([ratingValue(sc(), 'Focus'), ratingValue(sc(), 'Stress'), ratingValue(sc(), 'Sleep')]).toEqual(['7', '4', '8'])
    expect(summary()).toBe('Your ratings: Focus 7/10 · Stress 4/10 · Sleep 8/10')
    // what a copy of Step 1 carries (V3: each scale also states its own choice, "Focus 7/10"), and the summary line
    const copied = step1().textContent.replace(/\s+/g, ' ')
    expect(copied).toMatch(/Focus 7\/10/)
    expect(copied).toMatch(/Your ratings: Focus 7\/10 · Stress 4\/10 · Sleep 8\/10/)
    expect(gate('Readiness')).toMatch(/gate--pass/)
  })

  it('missing answers read "not rated" and the check stays incomplete; clearing a rating returns it to "not rated"', async () => {
    await open()
    expect(summary()).toBe('Your ratings: Focus not rated · Stress not rated · Sleep not rated')
    expect(gate('Readiness')).toMatch(/gate--incomplete/)
    select('Focus', '7')
    expect(summary()).toBe('Your ratings: Focus 7/10 · Stress not rated · Sleep not rated')
    expect(gate('Readiness')).toMatch(/gate--incomplete/)
    select('Stress', '4'); select('Sleep', '8')
    expect(gate('Readiness')).toMatch(/gate--pass/)
    select('Stress', '')
    expect(summary()).toBe('Your ratings: Focus 7/10 · Stress not rated · Sleep 8/10')
    expect(gate('Readiness')).toMatch(/gate--incomplete/)
  })

  it('the summary and the gate agree at every threshold, minimum and maximum (policy unchanged)', async () => {
    await open()
    const cases = [
      [[7, 4, 8], 'pass'], [[1, 1, 1], 'fail'], [[10, 10, 10], 'fail'], [[10, 1, 10], 'pass'],
      [[4, 1, 10], 'fail'], [[5, 1, 10], 'pass'], [[10, 1, 4], 'fail'], [[10, 1, 5], 'pass'],
      [[10, 6, 10], 'pass'], [[10, 7, 10], 'fail'], // high stress with otherwise favourable inputs fails
    ]
    for (const [[f, s, sl], want] of cases) {
      rate(f, s, sl)
      expect(summary()).toBe(`Your ratings: Focus ${f}/10 · Stress ${s}/10 · Sleep ${sl}/10`)
      expect(gate('Readiness')).toMatch(new RegExp(`gate--${want}`))
    }
  })

  it('reload restores the ratings and the summary; the 18:00 ET roll expires them to "not rated"', async () => {
    await open()
    rate(7, 4, 8)
    await reload()
    expect(summary()).toBe('Your ratings: Focus 7/10 · Stress 4/10 · Sleep 8/10')
    expect(gate('Readiness')).toMatch(/gate--pass/)
    vi.setSystemTime(new Date('2026-11-10T23:01:00Z')) // 18:01 EST: trade date 2026-11-11
    await reload()
    expect(summary()).toBe('Your ratings: Focus not rated · Stress not rated · Sleep not rated')
    expect(gate('Readiness')).toMatch(/gate--incomplete/)
  })

  it('a tab left open across the roll: the summary goes to "not rated" with the selects, on the clock tick', async () => {
    vi.setSystemTime(new Date('2026-11-10T22:58:00Z')) // 17:58 EST
    await open()
    rate(7, 4, 8)
    act(() => { vi.setSystemTime(new Date('2026-11-10T23:00:30Z')); vi.advanceTimersByTime(2000) })
    expect(ratingValue(sc(), 'Focus')).toBe('')
    expect(summary()).toBe('Your ratings: Focus not rated · Stress not rated · Sleep not rated')
  })

  it('keyboard / touch input (V3: a radio choice — a tap, or arrow keys, both produce a click) updates the summary at once', async () => {
    await open()
    const f = within(ratingGroup(sc(), 'Focus')).getByRole('radio', { name: 'Focus 6' })
    f.focus()
    fireEvent.click(f)
    expect(document.activeElement).toBe(f)
    expect(f.checked).toBe(true)
    expect(summary()).toMatch(/Focus 6\/10/)
  })

  it('screen-reader semantics: each rating is a named group of ten native radios; the summary is plain text (no live region, no duplicate announcement)', async () => {
    await open()
    for (const l of ['Focus', 'Stress', 'Sleep']) {
      const g = ratingGroup(sc(), l)
      expect(g.tagName).toBe('FIELDSET')
      const radios = within(g).getAllByRole('radio')
      expect(radios.map((r) => r.getAttribute('aria-label') || r.labels[0].textContent.replace(/^\d+/, '').trim())).toEqual(Array.from({ length: 10 }, (_, i) => `${l} ${i + 1}`))
      expect(radios.every((r) => !r.checked)).toBe(true) // nothing pre-chosen
    }
    const s = screen.getByTestId('readiness-summary')
    expect(s.tagName).toBe('P')
    expect(s.getAttribute('aria-live')).toBeNull()
    expect(s.getAttribute('role')).toBeNull()
    expect(s.closest('[aria-live]')).toBeNull()
    // only the "·" separators are hidden from a reader (no "middle dot" between ratings); every rating is read
    const hidden = [...s.querySelectorAll('[aria-hidden]')]
    expect(hidden).toHaveLength(2)
    for (const h of hidden) expect(h.textContent).toBe(' · ')
    expect(s.querySelectorAll('.lab-vh')).toHaveLength(0)
  })

  it('readiness never touches the discipline or loss-limit checks', async () => {
    await open()
    const before = [gate('Loss limit'), gate('Session window')]
    rate(1, 10, 1)
    expect(gate('Readiness')).toMatch(/gate--fail/)
    expect([gate('Loss limit'), gate('Session window')]).toEqual(before)
  })
})

describe('Issue B — the stop used for sizing, beside the ATR', () => {
  it('ATR 12 on ES with $49,421: ATR 12 pts, stop used for sizing 15 pts (1.25 × ATR), $750 per ES contract, 0 ES — and why', async () => {
    await open()
    typeAtr('12')
    openStep4()
    select('Contract', 'ES')
    typeBalance('49421')
    expect(sc().querySelector('.sc-derived').textContent).toMatch(/12 pts \(the ATR entered in Step 2 · Market conditions\)/)
    expect(basis().textContent.replace(/\s+/g, ' ')).toBe('Volatility reference (not your planned stop): 15 pts — 1.25 × your 12-pt ATR. 15 pts × $50 per point = $750 risk per ES contract.')
    expect(card().textContent).toMatch(/0contracts \(ES\)/)
    expect(card().textContent).toMatch(/15stop \(pts\)/)
    expect(card().textContent).toMatch(/\$750risk \/ contract/)
    expect(within(sc()).getByText(/0 contracts is a real result, not an error/)).toBeTruthy()
    expect(within(sc()).getByText(/1% of balance is below the risk of one contract at this stop width/)).toBeTruthy()
  })

  it('a live ATR edit with Step 3 open updates the stop, the risk and the size together (no stale stop)', async () => {
    await open()
    typeAtr('12'); openStep4(); select('Contract', 'ES'); typeBalance('49421')
    typeAtr('10')
    expect(basis().textContent).toMatch(/^Volatility reference \(not your planned stop\): 12\.5 pts — 1\.25 × your 10-pt ATR\. 12\.5 pts × \$50 per point = \$625 risk per ES contract\.$/)
    expect(card().textContent).toMatch(/12\.5stop \(pts\)/)
    typeAtr('12.1')
    expect(basis().textContent).toMatch(/15\.25 pts — 1\.25 × your 12\.1-pt ATR = 15\.125 pts, rounded to the nearest 0\.25-pt tick\. 15\.25 pts × \$50 per point = \$762\.50 risk per ES contract\./)
    expect(card().textContent).toMatch(/15\.25stop \(pts\)/)
    typeAtr('')
    expect(basis()).toBeNull()
    expect(within(sc()).getByText(/Sizing unavailable/)).toBeTruthy()
  })

  it('ES <-> MES switching: same stop, per-contract risk and size follow the instrument', async () => {
    await open()
    typeAtr('12'); openStep4(); typeBalance('49421')
    select('Contract', 'MES')
    expect(basis().textContent).toMatch(/15 pts × \$5 per point = \$75 risk per MES contract/)
    expect(card().textContent).toMatch(/6contracts \(MES\)/)
    select('Contract', 'ES')
    expect(basis().textContent).toMatch(/= \$750 risk per ES contract/)
    expect(card().textContent).toMatch(/0contracts \(ES\)/)
  })

  it('the per-instrument cap still applies (ATR 1, $1,000,000 on ES -> 2, capped)', async () => {
    await open()
    typeAtr('1'); openStep4(); select('Contract', 'ES'); typeBalance('1000000')
    expect(card().textContent).toMatch(/2contracts \(ES\)/)
    expect(within(sc()).getByText(/CAPPED at 2/)).toBeTruthy()
    expect(basis().textContent).toMatch(/1\.25 pts — 1\.25 × your 1-pt ATR\. 1\.25 pts × \$50 per point = \$62\.50 risk per ES contract/)
  })

  it('the evaluation-account warning and the suggestion label are unchanged', async () => {
    await open()
    typeAtr('12'); openStep4(); typeBalance('49421')
    expect(sc().querySelector('.sc-eval').textContent).toMatch(/Evaluation account: any size shown here is illustrative only — not an approved position size\./)
    expect(sc().querySelector('.sc-eval').textContent).toMatch(/drawdown allowance is usually much smaller/)
    expect(card().textContent).toMatch(/suggestion — confirm before entry/)
  })

  it('reload: the ATR comes back and the stop explanation with it', async () => {
    await open()
    typeAtr('12'); openStep4(); select('Contract', 'ES')
    await reload()
    openStep4()
    expect(basis().textContent).toMatch(/Volatility reference \(not your planned stop\): 15 pts — 1\.25 × your 12-pt ATR/)
  })

  it('accessibility: the ATR field is labelled "ATR" with an info tip that says the stop is NOT the ATR', async () => {
    await open()
    openStep4()
    const tip = within(document.getElementById('sc-size')).getByRole('button', { name: /ATR and the volatility reference/ })
    expect(tip).toBeTruthy()
    expect(within(document.getElementById('sc-size')).queryByText(/^Stop ATR/)).toBeNull()
  })
})
