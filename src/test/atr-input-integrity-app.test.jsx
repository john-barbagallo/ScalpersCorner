// ATR input integrity (2026-11-11), in the real App: an ATR of 0 (or below) no longer completes the Session Check,
// is never shown or logged as an observed ATR state, and says at the field what to do. A valid ATR restores the normal
// behaviour at once. Labels and help text follow the established DSC convention. Engine, thresholds and sizing unchanged.
// Synthetic inputs only; Firestore, the account API and the VIX feed are in-memory doubles.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'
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
  fetchAccountSnapshot: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
  fetchAccountFills: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
}))
vi.mock('../feed/useVixFeed.js', () => ({
  useVixFeed: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
  default: () => ({ status: 'off', data: null, error: '', lastCheck: null, refresh: () => {} }),
}))

const { default: App } = await import('../App.jsx')
const { makeTradeDoc } = await import('../journal/schema.js')
const auth = { user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }

const ATR = 'Current ATR — 5-minute ATR(14), points'
const BASE = 'ATR baseline — 20-session reference'

beforeEach(() => {
  logged.length = 0
  window.localStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-11-10T15:30:00Z')) // Tue Nov 10, 10:30 EST — trade date 2026-11-10, window open
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

const sc = () => document.getElementById('view-panel-check')
const step2 = () => document.getElementById('sc-conditions')
const settle = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve() }) }
async function open() { render(<App auth={auth} />); await settle(); fireEvent.click(screen.getByRole('tab', { name: /^Session Check/ })) }
async function reload() { cleanup(); await open() }
const field = (label) => within(sc()).getByLabelText(label, { exact: true })
const type = (label, v) => fireEvent.change(field(label), { target: { value: v } })
const select = (label, v) => (isRating(label) ? rateIn(sc(), label, v) : fireEvent.change(within(sc()).getByLabelText(new RegExp(`^${label}`)), { target: { value: v } }))
const verdict = () => sc().querySelector('.verdict__value').textContent
const verdictText = () => sc().querySelector('.sc-summary__panel').textContent
const gate = (label) => within(sc().querySelector('.gate-list')).getByText(label).closest('.gate')
const readout = () => step2().querySelector('.sc-readout').textContent.replace(/\s+/g, ' ').trim()
const openStep4 = () => { const b = within(sc()).queryByRole('button', { name: /^Step 3 · Risk & size/ }); if (b && b.getAttribute('aria-expanded') !== 'true') fireEvent.click(b) }

// every other check passing (readiness, VIX, both counts self-reported — broker import is off)
function passOthers({ base = '4' } = {}) {
  select('Focus', '7'); select('Stress', '3'); select('Sleep', '7')
  select('VIX bucket', 'NORMAL')
  type('Trades taken this session', '0'); type('Losing trades this session', '0')
  type(BASE, base)
}

describe('ATR = 0 never completes the Session Check', () => {
  it('control: a valid ATR with every other check passing -> "Checks complete"', async () => {
    await open()
    passOthers(); type(ATR, '4')
    expect(verdict()).toBe('Checks complete')
    expect(readout()).toBe('ATR state : NORMAL · from your entries')
  })

  it('ATR 0 with every other check passing: incomplete, no LOW state, field explanation, never "every check passed"', async () => {
    await open()
    passOthers(); type(ATR, '0')
    expect(verdict()).toBe('Checks incomplete')
    expect(verdictText()).not.toMatch(/every check passed/)
    expect(gate('Conditions').className).toMatch(/gate--incomplete/)
    expect(gate('Conditions').textContent).toMatch(/ATR must be greater than zero/)
    expect(readout()).toBe('ATR state : not classified — ATR and baseline must both be greater than zero')
    expect(readout()).not.toMatch(/LOW|NORMAL/)
    // the field-level message, linked to the input for screen readers
    const input = field(ATR)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    const err = document.getElementById(input.getAttribute('aria-describedby'))
    expect(err.textContent).toBe('Enter an ATR greater than zero.')
    // Step 2 (Conditions) is incomplete, not passed
    expect(document.querySelector('.sc-stepper__item:nth-child(2)').className).toMatch(/--incomplete/)
  })

  it('a day that would classify EXTREME: the real ATR fails the check; 0 typed instead is incomplete, never complete', async () => {
    await open()
    passOthers({ base: '4' }); type(ATR, '9')
    expect(readout()).toBe('ATR state : EXTREME · from your entries')
    expect(verdict()).toBe('Check failed')
    type(ATR, '0')
    expect(verdict()).toBe('Checks incomplete')
  })

  it('negative ATR: incomplete with the same explanation', async () => {
    await open()
    passOthers(); type(ATR, '-2')
    expect(verdict()).toBe('Checks incomplete')
    expect(within(step2()).getByText('Enter an ATR greater than zero.')).toBeTruthy()
  })

  it('blank ATR: incomplete, "not entered", no field error (unchanged)', async () => {
    await open()
    passOthers()
    expect(verdict()).toBe('Checks incomplete')
    expect(readout()).toBe('ATR state : not entered')
    expect(field(ATR).getAttribute('aria-invalid')).toBeNull()
    expect(within(step2()).queryByText('Enter an ATR greater than zero.')).toBeNull()
  })

  it('the minimum valid ATR (one tick, 0.25) completes; a valid ATR after 0 restores everything at once', async () => {
    await open()
    passOthers({ base: '0.25' }); type(ATR, '0')
    expect(verdict()).toBe('Checks incomplete')
    type(ATR, '0.25')
    expect(verdict()).toBe('Checks complete')
    expect(readout()).toBe('ATR state : NORMAL · from your entries')
    expect(field(ATR).getAttribute('aria-invalid')).toBeNull()
    expect(within(step2()).queryByText('Enter an ATR greater than zero.')).toBeNull()
  })

  it('baseline 0: incomplete, its own explanation, no state; baseline blank: "not entered"', async () => {
    await open()
    passOthers({ base: '0' }); type(ATR, '4')
    expect(verdict()).toBe('Checks incomplete')
    expect(gate('Conditions').textContent).toMatch(/ATR baseline must be greater than zero/)
    expect(field(BASE).getAttribute('aria-invalid')).toBe('true')
    expect(within(step2()).getByText('Enter a baseline greater than zero.')).toBeTruthy()
    expect(readout()).not.toMatch(/NORMAL|LOW|HIGH|EXTREME/)
    type(BASE, '')
    expect(readout()).toBe('ATR state : not entered')
    expect(gate('Conditions').textContent).toMatch(/not entered for this session: ATR baseline/)
  })
})

describe('persistence, the 18:00 ET roll, and ES / MES', () => {
  it('a typed 0 is kept as typed on reload and still incomplete; the roll expires it', async () => {
    await open()
    passOthers(); type(ATR, '0')
    await reload()
    expect(field(ATR).value).toBe('0')
    expect(verdict()).toBe('Checks incomplete')
    expect(within(step2()).getByText('Enter an ATR greater than zero.')).toBeTruthy()
    vi.setSystemTime(new Date('2026-11-10T23:01:00Z')) // 18:01 EST: trade date 2026-11-11
    await reload()
    expect(field(ATR).value).toBe('')
    expect(readout()).toBe('ATR state : not entered')
    expect(within(step2()).queryByText('Enter an ATR greater than zero.')).toBeNull()
  })

  it('a typed negative ATR / baseline is kept on reload and never discards the other entries of the trade date', async () => {
    await open()
    passOthers({ base: '-4' }); type(ATR, '-2')
    await reload()
    expect(sc().querySelector('[data-testid=sc-restore-invalid]')).toBeNull()
    expect(field(ATR).value).toBe('-2')
    expect(field(BASE).value).toBe('-4')
    expect(ratingValue(sc(), 'Focus')).toBe('7') // the rest of the record survived
    expect(within(sc()).getByLabelText(/^VIX bucket/).value).toBe('NORMAL')
    expect(verdict()).toBe('Checks incomplete')
    expect(gate('Conditions').textContent).toMatch(/ATR and ATR baseline must be greater than zero/)
    type(ATR, '4'); type(BASE, '4')
    expect(verdict()).toBe('Checks complete')
  })

  it('a valid ATR restored on reload completes as before', async () => {
    await open()
    passOthers(); type(ATR, '4')
    await reload()
    expect(field(ATR).value).toBe('4')
    expect(verdict()).toBe('Checks complete')
  })

  it('ES <-> MES: ATR 0 stays incomplete with no size; ATR 12 keeps its 15-pt stop and per-contract risk', async () => {
    await open()
    passOthers(); type(ATR, '0'); openStep4()
    for (const inst of ['ES', 'MES']) {
      select('Contract', inst)
      expect(verdict()).toBe('Checks incomplete')
      expect(within(sc()).getByText(/Sizing unavailable/)).toBeTruthy()
    }
    type(ATR, '12'); type('Account balance ($)', '49421')
    select('Contract', 'ES')
    expect(screen.getByTestId('stop-basis').textContent).toMatch(/15 pts × \$50 per point = \$750 risk per ES contract/)
    select('Contract', 'MES')
    expect(screen.getByTestId('stop-basis').textContent).toMatch(/15 pts × \$5 per point = \$75 risk per MES contract/)
  })
})

describe('Log trade with an invalid ATR', () => {
  it('stores the typed 0 as invalid with no ATR state; the record verdict is incomplete; no size', async () => {
    await open()
    passOthers(); type(ATR, '0')
    fireEvent.click(within(sc()).getByRole('button', { name: 'Log trade' }))
    await settle()
    expect(logged).toHaveLength(1)
    const snap = logged[0].inputsSnapshot
    expect(snap.atr).toEqual({ value: 0, baseline: 4, state: null, provenance: 'invalid' })
    expect(snap.computedReads.atrState).toBeNull()
    expect(snap.sessionCheck.state).toBe('incomplete')
    const doc = makeTradeDoc(logged[0])
    expect(doc.sessionCheckState).toBe('incomplete')
    expect(doc.sizeSuggestion).toMatchObject({ available: false, reason: 'no-stop-width', contracts: null })
  })
})

describe('field clarity — labels and help text', () => {
  it('the labels, and the copied Step 2 text, carry the new wording', async () => {
    await open()
    expect(field(ATR).id).toBe('sc-atr-input')
    expect(field(BASE).id).toBe('sc-atr-base-input')
    const copied = step2().textContent.replace(/\s+/g, ' ')
    expect(copied).toMatch(/Current ATR — 5-minute ATR\(14\), points/)
    expect(copied).toMatch(/ATR baseline — 20-session reference/)
    expect(copied).not.toMatch(/ATR \(points\)|ATR baseline \(20-session\)/)
  })

  it('the help text states the DSC method, compatibility, what is not verified, and that the DSC shows no value', async () => {
    await open()
    fireEvent.click(within(step2()).getByRole('button', { name: `Info: ${ATR}` }))
    const atrTip = within(step2()).getByRole('tooltip').textContent
    expect(atrTip).toMatch(/current reading of the 5-minute ATR\(14\) on your ES or MES chart, in points/)
    expect(atrTip).toMatch(/Wilder smoothing/)
    expect(atrTip).toMatch(/greater than zero/)
    expect(atrTip).toMatch(/same instrument, chart session and ATR settings as your baseline/)
    fireEvent.click(within(step2()).getByRole('button', { name: `Info: ${ATR}` }))
    fireEvent.click(within(step2()).getByRole('button', { name: `Info: ${BASE}` }))
    const baseTip = within(step2()).getByRole('tooltip').textContent
    expect(baseTip).toMatch(/average of the last 20 completed sessions' session-mean 5-minute ATR\(14\)/)
    expect(baseTip).toMatch(/today is not included/)
    expect(baseTip).toMatch(/Not ATR\(20\) and not a daily ATR/)
    expect(baseTip).toMatch(/fewer than 20 completed sessions the DSC marks it provisional/)
    expect(baseTip).toMatch(/shows how many sessions the baseline holds, not its value/)
    expect(baseTip).toMatch(/does not calculate or verify the number you enter/)
    // never suggests the number can be read off the DSC panel, never asserts the owner's chart is RTH
    expect(baseTip).not.toMatch(/read (it|the baseline) (off|from) the DSC/i)
    expect(atrTip + baseTip).not.toMatch(/your chart is (set to )?(RTH|09:30)/i)
  })

  it('the Step 3 sizing explanation from V2.2.2 is unchanged', async () => {
    await open()
    openStep4()
    fireEvent.click(within(document.getElementById('sc-size')).getByRole('button', { name: /ATR and the volatility reference/ }))
    expect(screen.getByRole('tooltip').textContent).toMatch(/The volatility reference the size suggestion assumes is NOT the ATR itself: it is 1\.25 × ATR, rounded to the nearest 0\.25-point tick\. It is not your planned stop/)
  })
})
