// Step 3 · Risk & size — balance input states (owner report 2026-10-21: "Manual entry · entered 7:52 PM ET · $0" with the
// broker off). Root cause: the balance (and count) inputs were type="number"; Chrome steps a focused number input on
// ArrowDown or a mouse-wheel turn, and from empty with min 0 the step is 0 — recorded as a manual entry with a time.
// Now: a text input with a numeric keypad (nothing can step it), distinct states, and Step 3 closed by default.
// The sizing engine, the balance resolver and the Session Check are unchanged; these tests pin that.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'
import { parseEntry, partialGrouping } from '../ui/shell/SelfReportField.jsx'

const broker = { mode: 'off', asOfMinAgo: 1 }
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: async () => {}, recordOutcome: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => (broker.mode === 'off' ? { connected: false, reason: 'http-500' }
    : { connected: true, asOf: new Date(Date.now() - broker.asOfMinAgo * 60000).toISOString(), accounts: [{ id: 11, name: 'TPT-EVAL-SIM', archived: false }], balances: [{ accountId: 11, amount: 50000 }], positions: [] }),
  fetchAccountFills: async () => (broker.mode === 'off' ? { connected: false, reason: 'http-500' } : { connected: true, asOf: new Date().toISOString(), fills: [], openPosition: null, roundTrips: [] }),
}))
vi.mock('../feed/useVixFeed.js', () => ({
  useVixFeed: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
  default: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
}))

const { default: App } = await import('../App.jsx')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

let setItem
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-14T14:30:00Z')) // Wed 10:30 EDT, trade date 2026-10-14
  broker.mode = 'off'; broker.asOfMinAgo = 1
  setItem = vi.spyOn(Storage.prototype, 'setItem')
})
// V1.3 (D2/D3, owner-approved): the ONLY storage writes are this device's Session Check record and remembered values —
// hashed-scope keys, never a uid, email or broker figure (session/entryStore.js); 2026-11-13: + the limit audit
// (session/limitAudit.js, same hashed scope)
afterEach(() => {
  for (const [k, v] of setItem.mock.calls) {
    expect(String(k)).toMatch(/^tc-(session-(entries|remembered|limit-audit)|view|onboard|sc-step|intel-obs)-u-[0-9a-f]{32}$/) // + V1.5 last view, V3 Session Check step (sessionStorage), V2.4 readiness observation log (device only)
    expect(String(v)).not.toMatch(/u1@test|"u1"/)
  }
  cleanup(); vi.useRealTimers(); vi.restoreAllMocks()
})

const sc = () => document.getElementById('view-panel-check')
const step4 = () => document.getElementById('sc-size')
const toggle = () => within(sc()).getByRole('button', { name: /^Step 3 · Risk & size/ })
// Workflow Polish V1.1: the closed summary leads with the manual planned-stop risk; the balance state is the optional
// ATR-based suggestion's part of it (labelled), read here without its label
const summaryAll = () => step4().querySelector('.sc-step__summary').textContent
const summary = () => step4().querySelector('[data-testid="sc-size-sugg-state"]').textContent.replace(/^ATR-based size suggestion \(optional\): /, '')
const balance = () => within(sc()).getByLabelText('Account balance ($)', { selector: 'input' })
const settle = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }
const tick = (iso) => act(() => { vi.setSystemTime(new Date(iso)); vi.advanceTimersByTime(20000) })
async function open() {
  const r = render(<App auth={auth} />)
  await settle()
  fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
  return r
}
const type = (v) => fireEvent.change(balance(), { target: { value: v } })
// the Session Check result, which sizing must never change
const verdict = () => ({
  strip: sc().querySelector('.sc-summary .verdict').textContent, // V1.5: the one overall status
  gates: [...sc().querySelectorAll('.gate-list .gate')].map((g) => g.className + '|' + g.textContent),
})

describe('parseEntry: only what was typed, never clamped or guessed', () => {
  it('balances and counts', () => {
    expect(parseEntry('50000', { money: true })).toBe(50000)
    expect(parseEntry('$50,000', { money: true })).toBe(50000)
    expect(parseEntry(' 50,000.50 ', { money: true })).toBe(50000.5)
    expect(parseEntry('0', { money: true })).toBe(0)
    expect(parseEntry('1,250,000.50', { money: true })).toBe(1250000.5)
    for (const bad of ['', ' ', 'abc', '-100', '5e4', '0x10', '1/2', '$', 'Infinity', 'NaN', '50 000', '--1']) expect(parseEntry(bad, { money: true })).toBeNull()
    // commas only as thousands separators: a decimal comma is never read as 100x the amount (sizing UX review M1)
    for (const bad of ['500,00', '5,0000', '1,2,3', '50,0', ',500', '50,000,', '50,00.5']) expect(parseEntry(bad, { money: true })).toBeNull()
    for (const typing of ['50,', '50,0', '50,00', '$1,250,', '1,250,0']) expect(partialGrouping(typing)).toBe(true)
    for (const not of ['500,00x', '5,0000', 'abc', '50000']) expect(partialGrouping(not)).toBe(false)
    expect(parseEntry('3', { integer: true })).toBe(3)
    for (const bad of ['2.5', '-1', '1e1', '$3', '3,0']) expect(parseEntry(bad, { integer: true })).toBeNull()
  })
})

describe('Step 3 balance states (broker not connected)', () => {
  it('untouched: not entered — no value, no entry time, no "manual" claim; Step 3 closed and optional', async () => {
    await open()
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(summary()).toMatch(/^No balance entered — size suggestion unavailable\.$/)
    // the calculator and the optional suggestion are said apart: "unavailable" is never said of the calculator
    expect(summaryAll()).toMatch(/^MES · Enter your planned stop and contracts\. ATR-based size suggestion \(optional\): No balance entered — size suggestion unavailable\. Optional — never affects the session checks\.$/)
    expect(balance().value).toBe('')
    expect(balance().type).toBe('text')
    expect(balance().getAttribute('inputmode')).toBe('decimal')
    // no claim that anything was entered (the help text "it will be labelled as entered by you" is an instruction, not a claim)
    expect(step4().textContent).not.toMatch(/Manual balance|Manual entry|entered at \d|You entered|Balance entered by you/)
    expect(step4().textContent).toMatch(/Broker: not available/)
  })

  it('arrow keys and the mouse wheel cannot create a balance or a count (the reported $0)', async () => {
    await open()
    fireEvent.click(toggle())
    for (const label of ['Account balance ($)', 'Trades taken this session', 'Losing trades this session']) {
      const el = within(sc()).getByLabelText(label, { selector: 'input' })
      expect(el.type).toBe('text') // a text input is never stepped by the browser
      el.focus()
      fireEvent.keyDown(el, { key: 'ArrowDown' }); fireEvent.wheel(el, { deltaY: 120 })
      expect(el.value).toBe('')
    }
    expect(step4().textContent).not.toMatch(/Manual balance|You entered \$0/)
    // the Step 2 number fields keep their keypad but refuse stepping: both default actions are prevented
    const atr = within(sc()).getByLabelText('Current ATR — 5-minute ATR(14), points')
    atr.focus()
    expect(fireEvent.keyDown(atr, { key: 'ArrowDown' })).toBe(false)
    expect(fireEvent.keyDown(atr, { key: 'ArrowUp' })).toBe(false)
    expect(fireEvent.wheel(atr, { deltaY: 120 })).toBe(false)
    expect(fireEvent.keyDown(atr, { key: '5' })).toBe(true) // typing is unaffected
  })

  it('the loss-limit check never passes from an accidental zero: only typed counts can pass it (integration item 9)', async () => {
    await open()
    fireEvent.click(toggle())
    const lossGate = () => sc().querySelector('.gate-list .gate:nth-child(2)')
    expect(lossGate().textContent).toMatch(/^Loss limit/) // Concept C: the state icon is an SVG (no glyph text)
    expect(lossGate().querySelector('svg.icon')).toBeTruthy()
    const before = lossGate().className
    expect(before).not.toMatch(/gate--pass/)
    for (const label of ['Trades taken this session', 'Losing trades this session']) {
      const el = within(sc()).getByLabelText(label, { selector: 'input' })
      el.focus()
      for (let i = 0; i < 3; i++) { fireEvent.keyDown(el, { key: 'ArrowDown' }); fireEvent.keyDown(el, { key: 'ArrowUp' }); fireEvent.wheel(el, { deltaY: 120 }); fireEvent.wheel(el, { deltaY: -120 }) }
      fireEvent.focusOut(el)
      expect(el.value).toBe('')
    }
    expect(lossGate().className).toBe(before) // still not a pass
    expect(sc().textContent).not.toMatch(/0 of 3 trades used/)
    // typing the counts is the only way in
    fireEvent.change(within(sc()).getByLabelText('Trades taken this session', { selector: 'input' }), { target: { value: '0' } })
    fireEvent.change(within(sc()).getByLabelText('Losing trades this session', { selector: 'input' }), { target: { value: '0' } })
    expect(lossGate().className).toMatch(/gate--pass/)
  })

  it('the count editor stays open while counts are typed into it (combined UX review M1, pre-existing)', async () => {
    await open()
    const details = sc().querySelector('details.sflow__edit')
    const trades = within(sc()).getByLabelText('Trades taken this session', { selector: 'input' })
    const losses = within(sc()).getByLabelText('Losing trades this session', { selector: 'input' })
    fireEvent.change(trades, { target: { value: '3' } }) // one count entered: the editor opens
    expect(details.open).toBe(true)
    losses.focus()
    fireEvent.change(losses, { target: { value: '0' } }) // both entered: it used to close here, hiding the focused field
    expect(details.open).toBe(true)
    expect(document.activeElement).toBe(losses)
    fireEvent.change(losses, { target: { value: '-1' } }) // a refused entry stays visible with its reason
    expect(details.open).toBe(true)
    expect(within(details).getByRole('alert')).toBeTruthy()
  })

  it('a refused balance is said in the closed summary, never "no balance entered" (combined UX review L1)', async () => {
    await open()
    fireEvent.click(toggle())
    type('5O000')
    fireEvent.focusOut(balance())
    fireEvent.click(toggle())
    expect(summary()).toMatch(/^Balance not used — the text typed was refused; no balance is entered\./)
    fireEvent.click(toggle())
    type('')
    expect(summary()).toMatch(/^No balance entered/)
  })

  it('an explicit $0 is its own state: said, timed, no size; Clear returns to not entered', async () => {
    await open()
    fireEvent.click(toggle())
    type('0')
    expect(step4().textContent).toMatch(/You entered \$0 at 10:30 am ET — optional ATR-based size suggestion unavailable \(it needs a balance above \$0\)\. Clear returns this to not entered\./)
    expect(step4().querySelector('.size-card')).toBeNull()
    expect(summary()).toMatch(/^You entered \$0 at 10:30 am ET — size suggestion unavailable\./)
    fireEvent.click(within(sc()).getByRole('button', { name: 'Clear Account balance ($)' }))
    expect(balance().value).toBe('')
    expect(summary()).toMatch(/^No balance entered — size suggestion unavailable\./)
    expect(step4().textContent).not.toMatch(/You entered \$0|Manual balance|entered at/)
  })

  it('a positive balance: manual, timed, not broker verified; typed "$50,000" keeps its text and sizes', async () => {
    await open()
    fireEvent.click(toggle())
    fireEvent.change(within(sc()).getByLabelText('Current ATR — 5-minute ATR(14), points'), { target: { value: '4' } })
    type('$50,000')
    expect(balance().value).toBe('$50,000')
    expect(step4().textContent).toMatch(/Manual balance: \$50,000 · entered at 10:30 am ET · not broker verified · trade date 2026-10-14 · expires 18:00 ET/)
    expect(summary()).toMatch(/^Manual balance: \$50,000 · entered at 10:30 am ET · not broker verified\./)
    expect(step4().querySelector('.size-card')).toBeTruthy()
    expect(step4().textContent).toMatch(/Balance entered by you — not a broker value/)
  })

  it('invalid text is refused at the field, clears the value and never reads as entered', async () => {
    await open()
    fireEvent.click(toggle())
    type('50000')
    for (const bad of ['abc', '-100', '5e4']) {
      type(bad)
      expect(within(step4()).getByRole('alert').textContent).toMatch(/Not used: type a balance of 0 or more in dollars/)
      expect(balance().getAttribute('aria-invalid')).toBe('true')
      expect(summary()).toMatch(/^Balance not used — the text typed was refused; no balance is entered\./) // never "entered", never "no balance" (review L1)
      expect(step4().textContent).not.toMatch(/Manual balance|You entered \$0/)
      expect(step4().querySelector('.size-card')).toBeNull()
    }
  })

  it('typing "50,000" never flashes an error; a half-typed group left behind is refused on leaving the field', async () => {
    await open()
    fireEvent.click(toggle())
    for (const step of ['5', '50', '50,', '50,0', '50,00']) {
      type(step)
      expect(within(step4()).queryByRole('alert')).toBeNull()
    }
    type('50,000')
    expect(step4().textContent).toMatch(/Manual balance: \$50,000 · entered at/)
    type('50,0')
    fireEvent.focusOut(balance()) // React's onBlur listens to focusout
    expect(within(step4()).getByRole('alert').textContent).toMatch(/Not used/)
    expect(step4().textContent).not.toMatch(/Manual balance/)
    // "500,00" (a decimal comma) could still be "500,000" being typed: no value, never $50,000; refused on leaving
    type('500,00')
    expect(step4().textContent).not.toMatch(/Manual balance/)
    expect(summary()).toMatch(/^No balance entered/) // nothing is used while it is unfinished
    fireEvent.focusOut(balance())
    expect(within(step4()).getByRole('alert')).toBeTruthy()
    type('5,0000') // not a thousands grouping and not on the way to one: refused at once
    expect(within(step4()).getByRole('alert')).toBeTruthy()
    expect(step4().textContent).not.toMatch(/Manual balance/)
  })

  it('Clear keeps keyboard focus in the field (sizing UX review M2)', async () => {
    await open()
    fireEvent.click(toggle())
    type('50000')
    const clearBtn = within(sc()).getByRole('button', { name: 'Clear Account balance ($)' })
    clearBtn.focus()
    fireEvent.click(clearBtn)
    expect(document.activeElement).toBe(balance())
    expect(balance().value).toBe('')
  })

  it('a reload on the same trade date restores the entry (V1.3 D2: kept on this device, labelled); the roll still expires it', async () => {
    const r = await open()
    fireEvent.click(toggle()); type('50000')
    r.unmount()
    await open()
    fireEvent.click(toggle())
    expect(balance().value).toMatch(/50,?000/)
    expect(screen.getByTestId('sc-restored').textContent).toMatch(/Restored from this device/)
  })

  it('the 18:00 ET roll expires it: said, not used for sizing', async () => {
    await open()
    fireEvent.click(toggle())
    fireEvent.change(within(sc()).getByLabelText('Current ATR — 5-minute ATR(14), points'), { target: { value: '4' } })
    type('50000')
    expect(step4().querySelector('.size-card')).toBeTruthy()
    tick('2026-10-14T22:00:30Z') // 18:00:30 EDT → trade date 2026-10-15
    expect(balance().value).toBe('')
    expect(step4().textContent).toMatch(/Balance expired — your entry for trade date 2026-10-14 expired at the 18:00 ET roll\. Confirm a current value to calculate sizing\./)
    expect(summary()).toMatch(/^Balance expired — confirm a current value to calculate sizing\./)
    expect(step4().querySelector('.size-card')).toBeNull()
  })

  it('an evaluation account is never treated as risk capital: the note says what the app does not know', async () => {
    await open()
    fireEvent.click(toggle())
    const note = step4().querySelector('.sc-eval').textContent.replace(/\s+/g, ' ')
    expect(note).toMatch(/^Evaluation account: any size shown here is illustrative only — not an approved position size\. Its nominal size \(for example \$50,000\) is not money available to risk/)
    expect(note).toMatch(/does not check a drawdown limit, contract limits or margin/)
    expect(sc().textContent).toMatch(/The CSV is never used to infer equity or remaining drawdown/)
  })

  it('the illustrative label sits directly under a shown size, and the size itself is unchanged (review ruling 4)', async () => {
    await open()
    fireEvent.click(toggle())
    fireEvent.change(within(sc()).getByLabelText('Current ATR — 5-minute ATR(14), points'), { target: { value: '4' } })
    type('50000')
    const card = step4().querySelector('.size-card')
    expect(card).toBeTruthy()
    expect(card.closest('.size-wrap').nextElementSibling).toBe(step4().querySelector('.sc-eval'))
    expect(card.textContent).toMatch(/20/) // MES at the cap: 1% of $50,000 ÷ (5 pts × $5) — the frozen formula, unchanged
  })

  // Workflow Polish V1.1 (mobile / a11y review H1, H2): the optional suggestion's disclosure opens when a size appears and is
  // never closed by the app — not under a focused field, not because the inputs changed
  it('the suggestion disclosure opens for a new size, never closes under the trader, and its summary carries the warning', async () => {
    await open()
    fireEvent.click(toggle())
    const sug = () => step4().querySelector('[data-testid="sc-sugg"]')
    expect(sug().open).toBe(false) // unavailable: closed
    fireEvent.click(sug().querySelector('summary')); expect(sug().open).toBe(true) // the trader opens it to see what it needs
    fireEvent.click(sug().querySelector('summary')); expect(sug().open).toBe(false) // ... and closes it again
    fireEvent.change(within(sc()).getByLabelText('Current ATR — 5-minute ATR(14), points'), { target: { value: '4' } })
    type('50000')
    await settle()
    // a size appeared: the disclosure re-opens, so the size and its evaluation-account note are seen
    expect(sug().open).toBe(true)
    expect(step4().querySelector('.size-card')).toBeTruthy()
    expect(step4().querySelector('[data-testid="sc-sugg-state"]').textContent).toBe('Size suggestion shown — illustrative on an evaluation account, not an approved size; confirm before entry')
    // the trader clears the balance while typing a new one: the size goes, the disclosure (and focus) stay
    balance().focus()
    type('')
    await settle()
    expect(sug().open).toBe(true)
    expect(document.activeElement).toBe(balance())
    // the heading is its own <h3> (not inside the summary button)
    expect(step4().querySelector('h3[data-testid="sc-ref-h"]').closest('summary')).toBeNull()
  })
})

describe('Step 3 with the broker', () => {
  it('connected: the broker balance, named; a typed value is labelled beside it', async () => {
    broker.mode = 'one'
    await open()
    await settle()
    expect(summary()).toMatch(/^Broker balance: \$50,000 · TPT-EVAL-SIM\./)
    expect(step4().textContent).toMatch(/Broker: \$50,000 · TPT-EVAL-SIM/)
    // with the broker balance in use the field never says "no balance" (sizing UX review H1)
    fireEvent.click(toggle())
    fireEvent.change(within(sc()).getByLabelText('Current ATR — 5-minute ATR(14), points'), { target: { value: '4' } })
    expect(step4().querySelector('.size-card')).toBeTruthy()
    expect(step4().textContent).toMatch(/No manual balance — the broker balance above is used\./)
    expect(step4().textContent).not.toMatch(/No balance entered/)
    // "Optional" said once while open; the toggle is described by the one-line state
    expect(step4().textContent.match(/never affects the session checks|Neither affects the session checks/g)).toHaveLength(1)
    expect(toggle().getAttribute('aria-describedby')).toBe('sc-size-summary')
  })

  it('after the roll, a broker balance in use comes first: the expired manual entry never reads as "no size" (safety review L1)', async () => {
    broker.mode = 'one'
    await open()
    await settle()
    fireEvent.click(toggle())
    fireEvent.change(within(sc()).getByLabelText('Current ATR — 5-minute ATR(14), points'), { target: { value: '4' } })
    type('40000')
    expect(summary()).toMatch(/^Manual balance: \$40,000/)
    tick('2026-10-14T22:00:30Z')
    await settle()
    expect(summary()).toMatch(/^Broker balance: \$50,000 · TPT-EVAL-SIM/)
    expect(step4().textContent).toMatch(/Your manual balance for trade date 2026-10-14 expired at the 18:00 ET roll — the broker balance above is used\./)
    expect(step4().textContent).not.toMatch(/Confirm a current value/)
  })

  it('a stale broker response is never shown as current', async () => {
    broker.mode = 'one'; broker.asOfMinAgo = 25
    await open()
    await settle()
    expect(summary()).toMatch(/^Broker balance: \$50,000 · TPT-EVAL-SIM · STALE \(25m old\) — not current\./)
    expect(step4().textContent).toMatch(/STALE — not current/)
  })
})

describe('sizing stays optional: no balance state changes the Session Check', () => {
  it('the verdict and every check are identical for not entered, $0, invalid, positive and expired-free states', async () => {
    await open()
    const base = verdict()
    fireEvent.click(toggle())
    for (const v of ['0', 'abc', '50000', '$75,000', '']) {
      type(v)
      expect(verdict()).toEqual(base)
    }
    fireEvent.click(toggle())
    expect(verdict()).toEqual(base)
  })
})

describe('Step 3 opens from every way to it', () => {
  it('the step link opens it; the heading toggles it; nothing typed is lost by closing', async () => {
    await open()
    fireEvent.click(within(within(sc()).getByRole('navigation', { name: 'Session Check steps' })).getByRole('button', { name: /^Step 3: Risk & size/ })) // V3: the step list's button
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    type('50000')
    fireEvent.click(toggle())
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(document.getElementById('sc-size-body').hidden).toBe(true)
    expect(summary()).toMatch(/^Manual balance: \$50,000/)
    fireEvent.click(toggle())
    expect(balance().value).toBe('50000')
  })
})
