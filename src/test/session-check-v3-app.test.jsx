// Session Check V3 (2026-11-14) in the real App: one step at a time (V3.1, 2026-11-17: Mindset · Market conditions ·
// Risk & size · Discipline, then a Summary), a step list with direct access, Back / Continue, a safety strip above every step, the
// summary built from the existing check states only, and the step remembered for this tab and trade date.
// PRESENTATION ONLY: the engine, the completion layer, the limits and the latch are unchanged — these tests also pin
// that the guided view never turns "unknown" into "passed" and never hides an active restriction.
// (jsdom has no stylesheet: inactive steps stay in the DOM; which one is shown is read from its class and aria-current.)

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'
import { rate, ratingValue } from './ratingHelpers.js'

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
const { revealTarget } = await import('../ui/shell/SessionCheckView.jsx')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-10-14T14:30:00Z')) // Wed 10:30 EDT — the window is open
})
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); vi.useRealTimers(); vi.restoreAllMocks() })

const sc = () => document.getElementById('view-panel-check')
const settle = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)) }) }
// release gate 2026-11-15: wait for a deferred focus by timer turns inside act — bounded (20 turns), never a fixed count.
// RTL waitFor cannot be used here: it polls with setInterval, which this file fakes (vi.useFakeTimers above), so it would
// only re-check on DOM changes, and moving focus changes nothing in the DOM (independent review, 3 / 70 failures)
const focusSettled = async (id) => { for (let i = 0; i < 20 && document.activeElement.id !== id; i++) await flush() }
async function open() {
  render(<App auth={auth} />)
  await settle()
  fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ }))
}
const shown = () => sc().querySelector('[data-sc-step].sc-step--active:not(.sc-past-wrap)').dataset.scStep
const current = () => within(sc().querySelector('.sc-stepper')).getAllByRole('button').find((b) => b.getAttribute('aria-current') === 'step')
const stepBtn = (key) => screen.getByTestId(`sc-goto-${key}`)
const strip = () => screen.getByTestId('sc-strip')
const btn = (name) => within(sc()).getByRole('button', { name })
const type = (label, value) => fireEvent.change(within(sc()).getByLabelText(label), { target: { value } })
const final = () => screen.getByTestId('sc-final')

describe('one step at a time', () => {
  it('a fresh check opens on Mindset; one step is shown, all four stay mounted; the step list names every state', async () => {
    await open()
    expect(shown()).toBe('mindset')
    expect(current().textContent).toMatch(/Step 1: Mindset/)
    expect(sc().querySelectorAll('[data-sc-step].sc-step--inactive:not(.sc-past-wrap)')).toHaveLength(4)
    expect(document.getElementById('sc-size')).toBeTruthy() // mounted, not shown
    expect(screen.getByTestId('sc-where').textContent).toBe('Step 1 of 4 · Mindset — Not complete')
    const list = within(sc().querySelector('.sc-stepper')).getAllByRole('button').map((b) => b.textContent.replace(/\s+/g, ' '))
    expect(list[0]).toMatch(/Mindset.*Not complete/)
    expect(list[2]).toMatch(/^3.*Risk & size.*enter your planned stop and contracts · optional ATR-based size suggestion unavailable/) // V3.1: Risk & size before Discipline; V1.1 polish: calculator and suggestion said apart
    expect(list[3]).toMatch(/^4.*Discipline/)
    expect(list[4]).toMatch(/Summary/)
  })

  it('Continue and Back move through the steps and put focus on the new step heading; the step list jumps directly', async () => {
    await open()
    fireEvent.click(btn(/^Continue to Market conditions/))
    await flush()
    expect(shown()).toBe('conditions')
    expect(document.activeElement.id).toBe('sc-conditions-h')
    fireEvent.click(btn(/^Back to Mindset/))
    await flush()
    expect(shown()).toBe('mindset')
    fireEvent.click(stepBtn('discipline'))
    await flush()
    expect(shown()).toBe('discipline')
    expect(document.activeElement.id).toBe('sc-discipline-h')
    expect(current().textContent).toMatch(/Discipline/)
  })

  it('values survive moving between steps (nothing is reset by navigation)', async () => {
    await open()
    rate(sc(), 'Focus', '7')
    fireEvent.click(stepBtn('conditions'))
    type('Current ATR — 5-minute ATR(14), points', '4')
    fireEvent.click(stepBtn('summary'))
    fireEvent.click(stepBtn('mindset'))
    expect(ratingValue(sc(), 'Focus')).toBe('7')
    expect(within(sc()).getByLabelText('Current ATR — 5-minute ATR(14), points').value).toBe('4')
  })
})

describe('Mindset', () => {
  it('"Next: Rate …" lands on the first rating not given yet (review MEDIUM)', async () => {
    await open()
    rate(sc(), 'Focus', '7')
    fireEvent.click(screen.getByTestId('sc-next'))
    expect(document.activeElement.getAttribute('type')).toBe('radio')
    expect(document.activeElement.closest('[data-testid]').dataset.testid).toBe('rate-stress')
  })

  it('nothing is chosen until the trader chooses; one tap rates; Clear returns it to not rated', async () => {
    await open()
    for (const l of ['Focus', 'Stress', 'Sleep']) expect(ratingValue(sc(), l)).toBe('')
    expect(within(screen.getByTestId('rate-focus')).getByText('Not rated')).toBeTruthy()
    rate(sc(), 'Focus', '7')
    expect(screen.getByTestId('readiness-summary').textContent).toMatch(/Focus 7\/10/)
    rate(sc(), 'Focus', '')
    expect(ratingValue(sc(), 'Focus')).toBe('')
    expect(screen.getByTestId('readiness-summary').textContent).toMatch(/Focus not rated/)
  })

  it('one factor past its limit is named as the blocker (read from the engine), whatever the others are', async () => {
    await open()
    rate(sc(), 'Focus', '9'); rate(sc(), 'Stress', '8'); rate(sc(), 'Sleep', '9')
    expect(screen.getByTestId('sc-readiness-blocking').textContent).toMatch(/Readiness failed: Stress 8 — 7 or higher fails readiness/)
    expect(screen.getByTestId('rate-stress-blocking')).toBeTruthy()
    expect(screen.queryByTestId('rate-focus-blocking')).toBeNull()
    expect(current().textContent).toMatch(/Mindset.*Failed/)
    rate(sc(), 'Stress', '6')
    expect(screen.queryByTestId('sc-readiness-blocking')).toBeNull()
  })

  it('the thresholds shown are the engine’s own (focus/sleep 4 or lower, stress 7 or higher)', async () => {
    await open()
    expect(screen.getByTestId('rate-focus').textContent).toMatch(/higher is better · 4 or lower fails/)
    expect(screen.getByTestId('rate-stress').textContent).toMatch(/lower is better · 7 or higher fails/)
  })
})

describe('WebKit first tap: no focusable container holds a control (2026-11-17)', () => {
  // Safari does not focus a tapped button: it focuses the nearest FOCUSABLE ANCESTOR. When that ancestor is a large
  // region (the status aside, the steps, the declaration) the focus moves the page between mousedown and mouseup and the
  // click never fires — "Prepare the session" needed two taps. Every focus target in Session Check must be control-free.
  it('every tabIndex=-1 element in Session Check is free of buttons, fields and links', async () => {
    await open()
    const holders = [...sc().querySelectorAll('[tabindex]')].filter((el) => el.getAttribute('tabindex') === '-1' && el.querySelector('button, input, select, textarea, a[href], summary'))
    expect(holders.map((el) => el.id || el.className)).toEqual([])
    expect(document.getElementById('sc-summary').hasAttribute('tabindex')).toBe(false)
  })
  it('a way back to the status focuses the control-free status block (keyboard and screen reader land on the verdict)', async () => {
    await open()
    const st = document.getElementById('sc-summary-status')
    expect(st.getAttribute('tabindex')).toBe('-1')
    expect(st.closest('#sc-summary')).toBeTruthy()
    expect(st.querySelector('.verdict')).toBeTruthy()
    st.focus()
    expect(document.activeElement).toBe(st)
  })
})

describe('safety stays visible from every step', () => {
  it('the limits are stated before any count; a reached limit is shown on every step and in the summary', async () => {
    await open()
    expect(strip().textContent).toMatch(/Limits 3 trades · 2 losing — counts not entered/)
    fireEvent.click(stepBtn('discipline'))
    fireEvent.click(btn('Start session — no trades yet'))
    for (let i = 0; i < 3; i++) fireEvent.click(btn('+1 trade taken'))
    for (const k of ['mindset', 'conditions', 'size', 'summary']) {
      fireEvent.click(stepBtn(k))
      expect(strip().textContent).toMatch(/Trades 3 of 3/)
      expect(screen.getByTestId('sc-strip-restriction').textContent).toMatch(/ACTIVE — no more trades until the 18:00 ET roll/)
    }
    // 2026-11-14: the restriction LEADS the check — one control, before the post-session import line and the step list
    expect(screen.getAllByTestId('sc-strip-restriction')).toHaveLength(1)
    const alert = screen.getByTestId('sc-strip-restriction')
    expect(alert.closest('[data-sc-step]')).toBe(null) // outside the steps: on every step
    for (const later of [screen.getByTestId('sc-after-import'), screen.getByTestId('sc-stepper'), strip()]) expect(alert.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(sc().querySelector('.sc--v3').firstElementChild).toBe(alert)
    expect(screen.getByTestId('sc-final-actions').textContent).toMatch(/Daily limit reached — no more trades until the 18:00 ET roll/)
    expect(final().textContent).toMatch(/Restriction ACTIVE/)
    // the strip leads to the restriction itself
    fireEvent.click(screen.getByTestId('sc-strip-restriction'))
    await flush()
    expect(shown()).toBe('discipline')
  })

  it('a lower typed count does not clear the restriction anywhere in the guided view', async () => {
    await open()
    fireEvent.click(stepBtn('discipline'))
    fireEvent.click(btn('Start session — no trades yet'))
    for (let i = 0; i < 3; i++) fireEvent.click(btn('+1 trade taken'))
    act(() => { vi.setSystemTime(new Date('2026-10-14T14:32:00Z')) }) // past the one-minute Undo
    const ed = sc().querySelector('details.sflow__edit'); if (ed && !ed.open) ed.open = true
    type(/^Trades taken this session/, '1')
    fireEvent.click(stepBtn('summary'))
    expect(screen.getByTestId('sc-strip-restriction')).toBeTruthy()
    expect(screen.getByTestId('sc-final-actions').textContent).toMatch(/Daily limit reached/)
  })
})

describe('how close to the limits', () => {
  it('one loss from the stop: the strip says so (amber) on every step', async () => {
    await open()
    fireEvent.click(stepBtn('discipline'))
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(btn('+1 trade taken')); fireEvent.click(btn('Last trade was a loss (+1 losing)'))
    fireEvent.click(stepBtn('mindset'))
    expect(screen.getByTestId('sc-strip-close').textContent).toMatch(/1 losing trade left before the limit/)
    expect(screen.getByTestId('sc-strip-counts').className).toMatch(/sc-strip__item--incomplete/)
  })
})

describe('partial counts', () => {
  it('one count entered: the strip and summary show it and name the other as not entered (the check stays incomplete)', async () => {
    await open()
    fireEvent.click(stepBtn('discipline'))
    const ed = sc().querySelector('details.sflow__edit'); if (ed && !ed.open) ed.open = true
    type(/^Trades taken this session/, '2')
    expect(screen.getByTestId('sc-strip-counts').textContent).toMatch(/Trades 2 of 3 · Losing not entered/)
    fireEvent.click(stepBtn('summary'))
    const row = [...final().querySelectorAll('.sc-final__row')].find((r) => /^Discipline/.test(r.querySelector('.sc-final__name').textContent))
    expect(row.textContent).toMatch(/Not complete.*2 of 3 trades · losing not entered — self-reported by you — the other count is not entered yet/)
  })
})

describe('the trading window', () => {
  it('before it opens: shown as "not open yet" — never as a failure the trader caused — while the check stays failed (engine unchanged)', async () => {
    vi.setSystemTime(new Date('2026-10-14T13:00:00Z')) // 09:00 EDT
    await open()
    // the state is still failed (NO-GO): the counts and the failed line say so; the headline says why, in amber
    expect(sc().querySelector('.verdict__value').textContent).toBe('Window not open yet — NO-GO until it opens')
    expect(sc().querySelector('.verdict').className).toMatch(/verdict--incomplete/)
    expect(sc().querySelector('.verdict__counts').textContent).toMatch(/^1 failed/)
    expect(sc().querySelector('.verdict__detail--fail').textContent).toMatch(/Session window \(not open yet\)/)
    expect(screen.getByTestId('sc-import-hint').textContent).toMatch(/Import your Performance CSV/)
    expect(screen.getByTestId('sc-strip-window').textContent).toMatch(/Opens at 10:00/)
    expect(stepBtn('discipline').textContent).toMatch(/Not complete|Window not open yet/)
    fireEvent.click(stepBtn('summary'))
    const row = [...final().querySelectorAll('.sc-final__row')].find((r) => /Trading window/.test(r.textContent))
    expect(row.className).toMatch(/sc-final__row--wait/)
    expect(row.textContent).toMatch(/Not open yet — the check stays NO-GO until it opens/)
    expect(screen.getByTestId('sc-final-actions').textContent).toMatch(/Wait for the session window to open/)
  })

  it('any other failure brings back the red "Check failed" headline (the window wait never hides a real failure)', async () => {
    vi.setSystemTime(new Date('2026-10-14T13:00:00Z')) // 09:00 EDT
    await open()
    rate(sc(), 'Stress', '8')
    expect(sc().querySelector('.verdict__value').textContent).toBe('Check failed')
    expect(sc().querySelector('.verdict').className).toMatch(/verdict--failed/)
    expect(strip().textContent).toMatch(/Check failed/)
  })
})

describe('the summary', () => {
  it('unknown is never passed: a fresh check lists every missing input as outstanding, with a way to each step', async () => {
    await open()
    fireEvent.click(stepBtn('summary'))
    expect(screen.getByTestId('sc-final-overall').textContent).toMatch(/^Checks incomplete/)
    const rows = [...final().querySelectorAll('.sc-final__row')].map((r) => r.textContent.replace(/\s+/g, ' '))
    expect(rows[0]).toMatch(/Mindset Not complete/)
    expect(rows[1]).toMatch(/Market conditions Not complete.*VIX not set/)
    expect(rows[2]).toMatch(/Risk & size Optional/) // V3.1: in step order
    expect(rows[3]).toMatch(/Trading window/)
    expect(rows[4]).toMatch(/Discipline Not complete.*Not entered — limits 3 trades · 2 losing trades/)
    const acts = screen.getByTestId('sc-final-actions').textContent
    expect(acts).toMatch(/Rate Focus, Stress and Sleep/)
    expect(acts).toMatch(/Not entered for this session: VIX, ATR, ATR baseline/)
    fireEvent.click(within(final()).getAllByRole('button', { name: 'Go to Market conditions' })[0])
    await flush()
    expect(shown()).toBe('conditions')
  })

  it('a complete check says so, states it is advisory, and never calls itself a session declaration', async () => {
    await open()
    rate(sc(), 'Focus', '7'); rate(sc(), 'Stress', '3'); rate(sc(), 'Sleep', '7')
    fireEvent.change(within(sc()).getByLabelText(/^VIX bucket/), { target: { value: 'NORMAL' } })
    type('Current ATR — 5-minute ATR(14), points', '4'); type('ATR baseline — 20-session reference', '4')
    fireEvent.click(stepBtn('discipline'))
    fireEvent.click(btn('Start session — no trades yet'))
    fireEvent.click(stepBtn('summary'))
    expect(screen.getByTestId('sc-final-overall').textContent).toMatch(/^Checks complete/)
    expect(screen.getByTestId('sc-final-actions').textContent).toMatch(/Nothing outstanding/)
    expect(final().textContent).toMatch(/not permission or a recommendation to trade/)
    expect(final().textContent).toMatch(/This check is not a session declaration/)
    expect(final().textContent).toMatch(/now: Not declared/)
  })
})

describe('optional sizing', () => {
  it('Continue from Market conditions offers Risk & size closed, with a way past it to Discipline; choosing it directly opens it', async () => {
    await open()
    fireEvent.click(stepBtn('conditions'))
    fireEvent.click(btn(/^Continue to Risk & size/))
    await flush()
    expect(shown()).toBe('size')
    expect(btn(/^Step 3 · Risk & size/).getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(btn(/^Skip sizing — go to Discipline/))
    await flush()
    expect(shown()).toBe('discipline')
    fireEvent.click(btn(/^Continue to Summary/))
    await flush()
    expect(shown()).toBe('summary')
    fireEvent.click(stepBtn('size'))
    expect(btn(/^Step 3 · Risk & size/).getAttribute('aria-expanded')).toBe('true')
  })

  it('the ATR entered is not the stop: the conditions step names the engine’s stop once sizing has one', async () => {
    await open()
    fireEvent.click(stepBtn('conditions'))
    type('Current ATR — 5-minute ATR(14), points', '12')
    fireEvent.click(stepBtn('size'))
    fireEvent.change(within(sc()).getByLabelText('Account balance ($)'), { target: { value: '50000' } })
    fireEvent.click(stepBtn('conditions'))
    expect(screen.getByTestId('sc-cond-stop').textContent).toMatch(/Volatility reference: 15 pts — 1.25 × your 12-pt ATR\. The optional size suggestion \(Step 3\) assumes it; it is not your planned stop\./)
  })
})

describe('resume and navigation from elsewhere', () => {
  it('a reload of this tab returns to the step that was open (this trade date only); the 18:00 ET roll starts over', async () => {
    await open()
    fireEvent.click(stepBtn('discipline'))
    cleanup()
    await open()
    expect(shown()).toBe('discipline')
    cleanup()
    vi.setSystemTime(new Date('2026-10-14T22:01:00Z')) // 18:01 EDT: trade date 2026-10-15
    await open()
    expect(shown()).toBe('mindset')
  })

  it('a jump to a target inside another step shows that step first (e.g. the session declaration)', async () => {
    await open()
    expect(shown()).toBe('mindset')
    act(() => { revealTarget('sc-declare') })
    expect(shown()).toBe('discipline')
  })
})

// 2026-11-14 (Session Check V3 gate): a first-time trader could not see where the day's CSV goes without reaching Step 4
// or the summary. One post-session line at the top of the check opens the importer itself, with a way back.
// (The Review's side - importer opened and focused, the back link - is pinned in import-discoverability.test.jsx; here
// the shell's request to the Review is read from the bridge, since this App test keeps the Review closed.)
describe('after trading: import your CSV', () => {
  it('sits at the top of the check on every step, says it is post-session and not needed before trading, and is not an alert', async () => {
    await open()
    const line = screen.getByTestId('sc-after-import')
    expect(line.textContent).toBe('After trading · Import your CSV — not needed before you trade · Go to the session declaration (after trading — not part of the pre-trade check)') // V3.1: the declaration, directly
    expect(line.closest('[data-sc-step]')).toBe(null) // outside the steps: shown whichever step is open
    expect(line.getAttribute('role')).toBe(null)
    expect(line.closest('[role=alert],[role=status],[aria-live]')).toBe(null)
    expect(line.compareDocumentPosition(screen.getByTestId('sc-stepper')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const b = within(line).getByRole('button', { name: 'Import your CSV' })
    expect(b.getAttribute('aria-describedby')).toBe('sc-after-import-note')
    // the pre-trade flow and its states are untouched by it
    expect(shown()).toBe('mindset')
    expect(sc().querySelector('.verdict__value').textContent).not.toMatch(/import/i)
    for (const k of ['mindset', 'conditions', 'discipline', 'size', 'summary']) { fireEvent.click(stepBtn(k)); expect(screen.getByTestId('sc-after-import')).toBe(line) }
  })
  it('all three import links ask the Review for its importer, with the way back to the link and the step kept', async () => {
    const bridge = await import('../ui/review/labBridge.js')
    const calls = []
    await open()
    // the Review's own opener is replaced by a recorder for this test (registered last, so it is the one called)
    const unregister = bridge.registerLabOpener((target, arg) => calls.push({ target, arg }))
    // Review V2: the way back is the cockpit's back link at the top of Review (any way in from the check)
    const back = () => within(document.getElementById('view-panel-lab')).getByTestId('review-back-check')
    try {
      fireEvent.click(stepBtn('discipline'))
      fireEvent.click(within(screen.getByTestId('sc-after-import')).getByRole('button', { name: 'Import your CSV' }))
      await flush()
      expect(document.getElementById('view-panel-lab').hidden).toBe(false)
      expect(sc().hidden).toBe(true)
      expect(calls.at(-1).target).toBe('import')
      expect(back().textContent).toMatch(/Back to Session Check/)
      fireEvent.click(back())
      await flush()
      expect(sc().hidden).toBe(false)
      // the way back focuses its link once the check is shown again (two deferred steps: the check renders, then the link
      // is revealed and focused) — wait for that final state (focusSettled), never a fixed number of timer turns
      await focusSettled('sc-after-import-btn')
      expect(document.activeElement.id).toBe('sc-after-import-btn')
      expect(shown()).toBe('discipline')
      expect(within(document.getElementById('view-panel-lab')).queryByTestId('review-back-check')).toBe(null) // used once
      // back returns to the link that was used (independent review 2026-11-14), on its step
      fireEvent.click(within(screen.getByTestId('sc-import-hint')).getByRole('button', { name: 'Import your Performance CSV' }))
      await flush()
      expect(calls.at(-1).target).toBe('import')
      fireEvent.click(back()); await flush()
      await focusSettled('sc-import-hint-btn')
      expect(document.activeElement.id).toBe('sc-import-hint-btn')
      expect(shown()).toBe('discipline')
      fireEvent.click(stepBtn('summary'))
      fireEvent.click(within(final()).getByRole('button', { name: 'import and review your Performance CSV' }))
      await flush()
      expect(calls.at(-1).target).toBe('import')
      fireEvent.click(back()); await flush()
      await focusSettled('sc-final-import-btn')
      expect(document.activeElement.id).toBe('sc-final-import-btn')
      expect(shown()).toBe('summary')
      // and it stays there: no late focus from an earlier way back lands afterwards (no stale signal)
      await flush(); await flush()
      expect(document.activeElement.id).toBe('sc-final-import-btn')
      // three importer requests; Review V2.1: each way back also tells the Review it was left (an importer left open closes)
      expect(calls.filter((c) => c.target === 'import')).toHaveLength(3)
      expect(calls.filter((c) => c.target === 'away')).toHaveLength(3)
      // V3 finding 3: the main navigation into Review from the check offers the same way back (to the top of the check);
      // leaving Review another way drops it
      fireEvent.click(document.getElementById('view-tab-lab')); await flush()
      expect(back()).toBeTruthy()
      fireEvent.click(document.getElementById('view-tab-journal')); await flush()
      fireEvent.click(document.getElementById('view-tab-lab')); await flush()
      expect(within(document.getElementById('view-panel-lab')).queryByTestId('review-back-check')).toBe(null)
    } finally { unregister() }
  })
})

// Review V2 (Session Check V3 acceptance finding 1): ATR, baseline and the calculated stop are three different numbers —
// said once in Market conditions, and the stop always has a place that says what it waits for
describe('ATR, baseline and the calculated stop are told apart', () => {
  it('the legend names all three; before a stop exists its place says why, with the way to Step 3', async () => {
    await open()
    fireEvent.click(stepBtn('conditions'))
    expect(screen.getByTestId('sc-atr-legend').textContent).toMatch(/Three different numbers: ATR — today's reading, you enter it · baseline — its usual level over 20 sessions, you enter it · volatility reference — 1\.25 × your ATR, calculated for the optional ES \/ MES size suggestion\. None of them is your planned stop: you enter that in Step 3 · Risk & size\./)
    expect(screen.getByTestId('sc-cond-stop-pending').textContent).toMatch(/^Volatility reference \(1\.25 × ATR\): calculated once you enter your ATR\./)
    fireEvent.click(within(screen.getByTestId('sc-cond-stop-pending')).getByRole('button', { name: 'Open Risk & size (Step 3)' }))
    await flush()
    expect(shown()).toBe('size')
    fireEvent.click(stepBtn('conditions'))
    type('Current ATR — 5-minute ATR(14), points', '12')
    fireEvent.click(stepBtn('size'))
    fireEvent.change(within(sc()).getByLabelText('Account balance ($)'), { target: { value: '50000' } })
    fireEvent.click(stepBtn('conditions'))
    expect(screen.queryByTestId('sc-cond-stop-pending')).toBe(null)
    expect(screen.getByTestId('sc-cond-stop').textContent).toMatch(/Volatility reference: 15 pts — 1.25 × your 12-pt ATR\. The optional size suggestion \(Step 3\) assumes it; it is not your planned stop\./)
  })
})

// SESSION CHECK V3.1 (owner decision 2026-11-17): Risk & size (optional) is Step 3, BEFORE Discipline (Step 4), so risk is
// considered with readiness and conditions; the session declaration is an after-trading activity reached directly.
// Presentation only: the same checks, limits, latch and engines decide everything.
describe('V3.1 order: Risk & size before Discipline', () => {
  const where = () => screen.getByTestId('sc-where').textContent
  it('Continue walks Mindset → Market conditions → Risk & size → Discipline → Summary, focus on each heading; Back walks it in reverse', async () => {
    await open()
    expect(where()).toMatch(/^Step 1 of 4 · Mindset/)
    fireEvent.click(btn(/^Continue to Market conditions/)); await focusSettled('sc-conditions-h')
    expect(shown()).toBe('conditions'); expect(where()).toMatch(/^Step 2 of 4 · Market conditions/)
    fireEvent.click(btn(/^Continue to Risk & size/)); await focusSettled('sc-size-h')
    expect(shown()).toBe('size'); expect(where()).toMatch(/^Step 3 of 4 · Risk & size/)
    expect(document.activeElement.id).toBe('sc-size-h')
    fireEvent.click(btn(/^Step 3 · Risk & size/)) // offered closed: open it
    fireEvent.click(btn(/^Continue to Discipline/)); await focusSettled('sc-discipline-h')
    expect(shown()).toBe('discipline'); expect(where()).toMatch(/^Step 4 of 4 · Discipline/)
    expect(document.activeElement.id).toBe('sc-discipline-h')
    fireEvent.click(btn(/^Continue to Summary/)); await focusSettled('sc-final-h')
    expect(shown()).toBe('summary')
    // reverse
    fireEvent.click(stepBtn('discipline')); await flush()
    fireEvent.click(btn(/^Back to Risk & size/)); await focusSettled('sc-size-h')
    expect(shown()).toBe('size')
    expect(btn(/^Step 3 · Risk & size/).getAttribute('aria-expanded')).toBe('true') // reached by Back: shown open
    fireEvent.click(btn(/^Back to Market conditions/)); await flush()
    expect(shown()).toBe('conditions')
    // every move is a native button (keyboard: Tab + Enter/Space), never a link-only or pointer-only control
    for (const b of sc().querySelectorAll('.sc-stepnav button, .sc-stepper button')) expect(b.getAttribute('type')).toBe('button')
  })

  it('sizing can be skipped straight to Discipline; Discipline can be opened directly from the step list; a reload resumes on Risk & size', async () => {
    await open()
    fireEvent.click(stepBtn('conditions')); await flush()
    fireEvent.click(stepBtn('size')); await flush() // from the step BEFORE it, but by the step list: opened
    expect(shown()).toBe('size'); expect(btn(/^Step 3 · Risk & size/).getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(btn(/^Step 3 · Risk & size/)) // close it again for the Continue path below
    fireEvent.click(stepBtn('discipline')); await flush()
    expect(shown()).toBe('discipline'); expect(current().textContent).toMatch(/Step 4: Discipline/)
    fireEvent.click(stepBtn('conditions')); fireEvent.click(btn(/^Continue to Risk & size/)); await flush()
    fireEvent.click(btn(/^Skip sizing — go to Discipline/)); await flush()
    expect(shown()).toBe('discipline')
    fireEvent.click(stepBtn('size')); await flush()
    cleanup()
    await open()
    expect(shown()).toBe('size')
    expect(where()).toMatch(/^Step 3 of 4 · Risk & size/)
  })

  it('an active restriction stays first on the page along the new path, Discipline included', async () => {
    await open()
    fireEvent.click(stepBtn('discipline'))
    fireEvent.click(btn('Start session — no trades yet'))
    for (let i = 0; i < 3; i++) fireEvent.click(btn('+1 trade taken'))
    for (const k of ['mindset', 'conditions', 'size', 'discipline', 'summary']) {
      fireEvent.click(stepBtn(k)); await flush()
      expect(shown()).toBe(k)
      expect(sc().querySelector('.sc--v3').firstElementChild).toBe(screen.getByTestId('sc-strip-restriction'))
    }
  })

  it('the session declaration is after trading: reached directly from any step, labelled as such, after the counts, never an outstanding pre-trade action', async () => {
    await open()
    expect(shown()).toBe('mindset') // nothing entered: the pre-trade steps are not walked first
    fireEvent.click(screen.getByTestId('sc-after-declare'))
    await focusSettled('sc-declare-start')
    expect(shown()).toBe('discipline')
    expect(document.activeElement.id).toBe('sc-declare-start') // V3.2: the line beside the form, never its focusable ancestor
    expect(document.getElementById('sc-declare').hasAttribute('tabindex')).toBe(false)
    const after = screen.getByTestId('sc-declare-after')
    expect(after.textContent).toBe('After trading · Not part of the pre-trade check — declare the session when you are done for the day.')
    const counts = within(sc().querySelector('#sc-discipline')).getAllByRole('button', { name: /Start session — no trades yet/ })[0]
    expect(counts.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(stepBtn('summary'))
    expect(screen.getByTestId('sc-final-actions').textContent).not.toMatch(/declar/i)
    expect(final().textContent).toMatch(/This check is not a session declaration\. When you are done for the day: .*go to the session declaration \(Discipline · After trading\)/)
    // a11y review: a distinct name from the declaration's own "Declare this session", described as after-trading; focus
    // lands on a named region
    const go = screen.getByTestId('sc-after-declare')
    expect(go.textContent).toBe('Go to the session declaration')
    expect(document.getElementById(go.getAttribute('aria-describedby')).textContent).toMatch(/after trading — not part of the pre-trade check/)
    expect(document.getElementById('sc-declare').getAttribute('role')).toBe('region')
    expect(document.getElementById('sc-declare').getAttribute('aria-label')).toBe('Session declaration — after trading')
  })

  it('Risk & size says size suggestions cover ES and MES only, open and closed', async () => {
    await open()
    fireEvent.click(stepBtn('conditions')); fireEvent.click(btn(/^Continue to Risk & size/)); await flush()
    expect(document.getElementById('sc-size-summary').textContent).toMatch(/^MES · Enter your planned stop and contracts\. ATR-based size suggestion \(optional\): .* Optional — never affects the session checks\.$/)
    fireEvent.click(btn(/^Step 3 · Risk & size/))
    expect(screen.getByTestId('sc-size-scope').textContent).toMatch(/^Planned-stop risk works for every supported contract: your stop × contracts × the tick value — and, with a risk budget you type, the whole contracts that fit within it\. Separate and optional: the ATR-based size suggestion \(ES and MES only\), which assumes a volatility reference — not your planned stop\. Neither affects the session checks\.$/)
  })
})

// V3.2 (owner / PM 2026-11-17): Risk & size understands the 16 curated contracts without guessing a trading-risk policy
describe('V3.2 Risk & size: the curated futures', () => {
  const contract = () => within(sc()).getByTestId('sc-contract')
  const pick = (root) => fireEvent.change(contract(), { target: { value: root } })
  const toSize = async () => { fireEvent.click(stepBtn('size')); await flush() }
  const sizeWithAtr = async () => {
    fireEvent.click(stepBtn('conditions'))
    type('Current ATR — 5-minute ATR(14), points', '12')
    await toSize()
    fireEvent.change(within(sc()).getByLabelText('Account balance ($)'), { target: { value: '50000' } })
  }
  it('the picker lists all 16 contracts by market; ES / MES keep the size suggestion exactly as before', async () => {
    await open(); await sizeWithAtr()
    const opts = [...contract().querySelectorAll('option')].map((o) => o.value)
    expect(opts).toEqual(['ES', 'MES', 'NQ', 'MNQ', 'YM', 'MYM', 'RTY', 'M2K', 'GC', 'MGC', 'SI', 'SIL', 'CL', 'MCL', 'NG', 'MNG'])
    expect([...contract().querySelectorAll('optgroup')].map((g) => g.label)).toEqual(['S&P 500', 'Nasdaq-100', 'Dow Jones', 'Russell 2000', 'Gold', 'Silver', 'WTI crude oil', 'Natural gas'])
    expect(contract().value).toBe('MES')
    // MES: 1.25 × 12 = 15-pt stop, $75 per contract, 1% of $50,000 = $500 -> 6 contracts (engine, unchanged)
    expect(sc().querySelector('#sc-size').textContent).toMatch(/15 pts/)
    expect(screen.queryByTestId('size-unsupported')).toBeNull()
    pick('ES')
    expect(screen.getByTestId('sc-contract-spec').textContent).toMatch(/Tick size0\.25 points.*Tick value\$12\.50 per contract.*Point value \(multiplier\)\$50 per 1\.00 point/)
    expect(screen.queryByTestId('size-unsupported')).toBeNull()
  })
  it("NQ: its own tick and point value, NO size (never the engine's MES fallback), the ES ATR not applied; the dollar risk of the trader's own stop", async () => {
    await open(); await sizeWithAtr()
    pick('NQ')
    expect(screen.getByTestId('sc-contract-spec').textContent).toMatch(/NQ · E-mini Nasdaq-100.*Tick size0\.25 points.*Tick value\$5\.00 per contract.*\$20 per 1\.00 point.*One NQ moves 10 times the dollars of one MNQ/)
    expect(screen.getByTestId('size-unsupported').textContent).toMatch(/^No size suggestion — The size suggestion's stop \(1\.25 × your ATR\)/)
    expect(screen.getByTestId('sc-size-atr-scope').textContent).toMatch(/not applied to NQ: no ATR stop, no size/)
    expect(sc().querySelector('#sc-size').textContent).not.toMatch(/contracts?.*suggestion — confirm/)
    fireEvent.change(screen.getByTestId('sc-risk-stop'), { target: { value: '10' } })
    expect(screen.getByTestId('sc-risk-out').textContent).toMatch(/40 ticks × \$5\.00 = \$200\.00 per contract · enter the number of contracts for the total/)
    fireEvent.change(screen.getByTestId('sc-risk-qty'), { target: { value: '2' } })
    expect(screen.getByTestId('sc-risk-out').textContent).toMatch(/\$200\.00 per contract · × 2 = \$400\.00 at risk/)
    fireEvent.change(screen.getByTestId('sc-risk-stop'), { target: { value: '10.1' } })
    expect(screen.getByTestId('sc-risk-stop').getAttribute('aria-invalid')).toBeNull() // a11y review: no error while typing
    expect(screen.getByTestId('sc-risk-out').textContent).toMatch(/No figure until the planned stop is corrected/)
    fireEvent.blur(screen.getByTestId('sc-risk-stop'))
    expect(screen.getByTestId('sc-risk-stop').getAttribute('aria-invalid')).toBe('true')
    expect(sc().querySelector('#sc-size .mt-err').textContent).toMatch(/NQ moves in ticks of 0\.25 points — 10\.1 is not a whole number of ticks/)
    expect(within(sc()).queryAllByRole('alert').filter((a) => a.closest('#sc-size'))).toHaveLength(0)
    // no balance is asked for a contract that gets no size; the conditions step says no stop comes from the ATR
    expect(within(sc()).queryByLabelText('Account balance ($)')).toBeNull()
    expect(screen.getByTestId('sc-size-balance-scope').textContent).toMatch(/No balance is asked for NQ/)
    fireEvent.click(stepBtn('conditions'))
    expect(screen.getByTestId('sc-cond-stop-none').textContent).toMatch(/NQ is chosen in Risk & size: no stop is calculated from this ATR/)
    fireEvent.click(stepBtn('size'))
    // the session checks are untouched by the contract: sizing is optional, the summary names NQ
    expect(document.getElementById('sc-size-summary').textContent).toMatch(/^NQ · .*No ATR-based size suggestion for NQ \(ES \/ MES only\)\./)
    fireEvent.click(stepBtn('summary')); await flush()
    expect(final().textContent).toMatch(/Risk & size.*NQ: dollar risk of your own stop only — no size suggestion\./)
  })
  it('the contract, stop and quantity survive a reload of the same trade date; the 18:00 ET roll clears the stop and quantity', async () => {
    await open(); await toSize()
    pick('CL')
    fireEvent.change(screen.getByTestId('sc-risk-stop'), { target: { value: '0.25' } })
    fireEvent.change(screen.getByTestId('sc-risk-qty'), { target: { value: '3' } })
    expect(screen.getByTestId('sc-risk-out').textContent).toMatch(/25 ticks × \$10\.00 = \$250\.00 per contract · × 3 = \$750\.00 at risk/)
    cleanup()
    await open(); await toSize()
    expect(contract().value).toBe('CL')
    expect(screen.getByTestId('sc-risk-stop').value).toBe('0.25')
    expect(screen.getByTestId('sc-risk-out').textContent).toMatch(/\$750\.00 at risk/)
    cleanup()
    vi.setSystemTime(new Date('2026-10-14T22:01:00Z')) // 18:01 EDT: the next trade date
    await open(); await toSize()
    expect(screen.getByTestId('sc-risk-stop').value).toBe('')
  })
  it('a reached limit: the restriction stays first on every step with any contract, and switching contracts never lifts the latch', async () => {
    await open()
    fireEvent.click(stepBtn('discipline'))
    fireEvent.click(btn('Start session — no trades yet'))
    for (let i = 0; i < 3; i++) fireEvent.click(btn('+1 trade taken'))
    await toSize()
    for (const root of ['NQ', 'MGC', 'ES', 'SIL']) {
      pick(root); await flush()
      for (const k of ['mindset', 'conditions', 'size', 'discipline', 'summary']) {
        fireEvent.click(stepBtn(k)); await flush()
        expect(sc().querySelector('.sc--v3').firstElementChild).toBe(screen.getByTestId('sc-strip-restriction'))
      }
      fireEvent.click(stepBtn('size')); await flush()
    }
    cleanup()
    await open() // the latch is on record: a reload with a different contract still restricts
    expect(sc().querySelector('.sc--v3').firstElementChild).toBe(screen.getByTestId('sc-strip-restriction'))
    expect(within(sc()).getByTestId('sc-contract').value).toBe('SIL')
  })
  it('every other step state is unaffected by the contract choice (sizing never touches a check)', async () => {
    await open()
    const before = [...sc().querySelectorAll('[data-testid^="sc-goto-"]')].map((b) => b.textContent)
    await toSize(); pick('GC'); await flush()
    const after = [...sc().querySelectorAll('[data-testid^="sc-goto-"]')].map((b) => b.textContent)
    expect(after.filter((t) => !/Risk & size/.test(t))).toEqual(before.filter((t) => !/Risk & size/.test(t)))
  })
})
