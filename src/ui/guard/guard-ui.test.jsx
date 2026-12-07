// DISCIPLINE GUARD V1 — UI: Today's voluntary pause, the Session Check rules, the Review section, backup and erase.
// Synthetic data only; no network.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, act } from '@testing-library/react'
import GuardToday from './GuardToday.jsx'
import GuardRules from './GuardRules.jsx'
import GuardReview from './GuardReview.jsx'
import { PRESET_RULES } from '../../guard/rules.js'
import { readGuard, guardRecord, guardKey } from '../../guard/guardStore.js'
import { prepareDeviceNotes, parseDeviceNotes, planNotesRestore, applyNotesRestore, restoreIsNoop } from '../../backup/deviceNotes.js'
import { eraseDeviceEntries } from '../../session/entryStore.js'
import { emptyState } from '../../review/store.js'
import { deriveLab } from '../../review/index.js'
import { toCsv, row, importText } from '../../test/fixtures/review/fixtures.js'

let fetchSpy
beforeEach(() => { fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden'))); vi.stubGlobal('fetch', fetchSpy); Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

const SCOPE = { historyId: 'h-primary', evalId: null, mode: 'legacy' }
const T0 = Date.parse('2026-03-06T15:00:00Z') // 10:00 ET
// an in-memory device store, written through the same read-check-write rule the app uses
function device(initial = { versions: [], pauses: [] }) {
  let raw = guardRecord(initial)
  const store = {
    get: () => readGuard(raw),
    raw: () => raw,
    setRaw: (r) => { raw = r },
    update: (fn) => {
      const disk = readGuard(raw)
      if (disk.invalid) return { ok: false, message: 'the discipline guard records on this device cannot be read, so nothing was saved over them' }
      const out = fn({ versions: disk.versions, pauses: disk.pauses })
      if (out && out.error) return { ok: false, message: out.error }
      raw = guardRecord(out)
      return { ok: true }
    },
  }
  return store
}
const FORBIDDEN = /broker trading blocked|orders disabled|account locked|safe to trade|revenge/i

describe('Today · voluntary pause', () => {
  it('starts a pause with a saved end instant; a reload (new render from storage) keeps the time left; it never claims enforcement', () => {
    const d = device()
    let now = T0
    const clock = () => now
    const { unmount } = render(<GuardToday guard={d.get()} scope={SCOPE} onUpdate={d.update} clock={clock} />)
    expect(screen.getByTestId('guard-rules-line').textContent).toMatch(/No personal rules saved — the guard is off/)
    fireEvent.change(screen.getByTestId('guard-minutes'), { target: { value: '15' } })
    fireEvent.click(screen.getByTestId('guard-start'))
    expect(screen.getByTestId('guard-msg').textContent).toMatch(/Voluntary pause started — until 10:15 ET/)
    expect(d.get().pauses).toHaveLength(1)
    unmount()
    now = T0 + 5 * 60000 // five minutes later, a fresh page
    render(<GuardToday guard={d.get()} scope={SCOPE} onUpdate={d.update} clock={clock} />)
    expect(screen.getByTestId('guard-left').textContent).toMatch(/10:00/)
    expect(screen.getByTestId('guard-advisory').textContent).toMatch(/does not block orders, lock your account or reach your broker/)
    expect(screen.getByTestId('guard-advisory').textContent).toMatch(/not a GO/)
    expect(document.body.textContent).not.toMatch(FORBIDDEN)
  })
  it('"I just closed a losing trade" is USER-REPORTED and uses the saved loss-pause minutes', () => {
    const d = device({ versions: [{ id: 'gv-preset01', at: T0 - 3600000, h: 'h-primary', e: null, rules: { ...PRESET_RULES, loss: { on: true, min: 7 } }, weakened: [] }], pauses: [] })
    const props = { scope: SCOPE, onUpdate: d.update, clock: () => T0 }
    const { rerender } = render(<GuardToday guard={d.get()} {...props} />)
    expect(screen.getByTestId('guard-loss').textContent).toMatch(/pause 7 min/)
    fireEvent.click(screen.getByTestId('guard-loss'))
    rerender(<GuardToday guard={d.get()} {...props} />)
    expect(d.get().pauses[0]).toMatchObject({ kind: 'loss', source: 'user-reported', minutes: 7 })
    expect(screen.getByTestId('guard-user-reported').textContent).toMatch(/does not change your imported P&L, the Journal, your declaration or today’s loss count/)
  })
  it('ending early asks first, keeps the record, and the end is said not to be a GO; Resume reviewing leaves the pause running', () => {
    const d = device()
    const onReview = vi.fn()
    const props = { scope: SCOPE, onUpdate: d.update, clock: () => T0, onReview }
    const { rerender } = render(<GuardToday guard={d.get()} {...props} />)
    fireEvent.click(screen.getByTestId('guard-start'))
    rerender(<GuardToday guard={d.get()} {...props} />)
    fireEvent.click(screen.getByTestId('guard-resume-review'))
    expect(onReview).toHaveBeenCalledTimes(1)
    expect(d.get().pauses[0].endedAt).toBeUndefined()
    fireEvent.click(screen.getByTestId('guard-end'))
    expect(document.activeElement.id).toBe('guard-confirm-q')
    fireEvent.click(screen.getByTestId('guard-confirm-yes'))
    rerender(<GuardToday guard={d.get()} {...props} />)
    expect(d.get().pauses[0].endedAt).toBe(T0)
    expect(screen.getByTestId('guard-msg').textContent).toMatch(/ended early.*not a GO/)
    expect(screen.queryByTestId('guard-active')).toBeNull()
  })
  it('an expired pause ends by the clock (no reset by navigation); a clock moved back keeps it and says so', () => {
    const d = device()
    let now = T0
    const props = { scope: SCOPE, onUpdate: d.update, clock: () => now }
    const { rerender } = render(<GuardToday guard={d.get()} {...props} />)
    fireEvent.click(screen.getByTestId('guard-start')) // 10 min
    now = T0 - 3600000
    rerender(<GuardToday guard={d.get()} {...props} key="behind" />)
    expect(screen.getByTestId('guard-clock')).toBeTruthy()
    now = T0 + 11 * 60000
    rerender(<GuardToday guard={d.get()} {...props} key="later" />)
    expect(screen.queryByTestId('guard-active')).toBeNull()
    expect(screen.getByTestId('guard-ended').textContent).toMatch(/ended at 10:10 ET.*not a GO/)
  })
  it('the countdown follows the wall clock while shown', () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    const d = device()
    const { rerender } = render(<GuardToday guard={d.get()} scope={SCOPE} onUpdate={d.update} />)
    fireEvent.click(screen.getByTestId('guard-start'))
    rerender(<GuardToday guard={d.get()} scope={SCOPE} onUpdate={d.update} />)
    act(() => { vi.advanceTimersByTime(61000) })
    expect(screen.getByTestId('guard-left').textContent).toMatch(/8:59/)
  })
  it('review a11y M1 / M5: focus follows the pause; "stop for today" asks first; a natural end is announced once', () => {
    const d = device()
    let now = T0
    const props = { scope: SCOPE, onUpdate: d.update, clock: () => now }
    const { rerender } = render(<GuardToday guard={d.get()} {...props} />)
    fireEvent.click(screen.getByTestId('guard-start'))
    rerender(<GuardToday guard={d.get()} {...props} />)
    expect(document.activeElement.id).toBe('guard-state')
    expect(screen.getByTestId('guard-left').textContent).toMatch(/10 minutes 0 seconds/)
    now = T0 + 10 * 60000 + 1000
    rerender(<GuardToday guard={d.get()} {...props} />)
    expect(screen.getByTestId('guard-msg').textContent).toMatch(/Your pause ended at 10:10 ET\. That is not a GO/)
    fireEvent.click(screen.getByTestId('guard-stopday'))
    expect(document.activeElement.id).toBe('guard-confirm-q')
    expect(d.get().pauses).toHaveLength(1)
    fireEvent.click(screen.getByTestId('guard-confirm-no'))
    expect(document.activeElement.id).toBe('guard-stopday')
    fireEvent.click(screen.getByTestId('guard-stopday'))
    fireEvent.click(screen.getByTestId('guard-confirm-yes'))
    expect(d.get().pauses[1]).toMatchObject({ kind: 'stop-day', minutes: null })
  })
  it('an unreadable record is said; nothing is saved over it', () => {
    const d = device()
    d.setRaw(d.raw().replace('"v":1', '"v":2'))
    render(<GuardToday guard={d.get()} scope={SCOPE} onUpdate={d.update} clock={() => T0} />)
    expect(screen.getByTestId('guard-unreadable')).toBeTruthy()
    expect(screen.queryByTestId('guard-start')).toBeNull()
  })
  it('another history’s pause is never shown', () => {
    const d = device()
    render(<GuardToday guard={d.get()} scope={SCOPE} onUpdate={d.update} clock={() => T0} />)
    fireEvent.click(screen.getByTestId('guard-start'))
    cleanup()
    render(<GuardToday guard={d.get()} scope={{ ...SCOPE, historyId: 'h-other' }} onUpdate={d.update} clock={() => T0} />)
    expect(screen.queryByTestId('guard-active')).toBeNull()
  })
})

describe('Session Check · personal rules', () => {
  it('opt-in: presets fill the form but nothing is in force until saved; a save is a new version from now', () => {
    const d = device()
    const props = { scope: SCOPE, onUpdate: d.update, clock: () => T0 }
    const { rerender } = render(<GuardRules guard={d.get()} {...props} />)
    expect(screen.getByTestId('gd-current').textContent).toMatch(/No rules in force/)
    expect(screen.getByTestId('gd-advisory').textContent).toMatch(/never block an order, lock your account or change the session checks/)
    expect(screen.getByTestId('gd-advisory').textContent).toMatch(/not recommended or optimal thresholds/)
    fireEvent.click(screen.getByTestId('gd-preset'))
    expect(d.get().versions).toHaveLength(0)
    fireEvent.click(screen.getByTestId('gd-save'))
    rerender(<GuardRules guard={d.get()} {...props} />)
    expect(d.get().versions).toHaveLength(1)
    expect(d.get().versions[0]).toMatchObject({ at: T0, h: 'h-primary', rules: PRESET_RULES, weakened: [] })
    expect(screen.getByTestId('gd-msg').textContent).toMatch(/Trades made before then are never judged by these rules/)
  })
  it('loosening a rule in force needs a deliberate confirmation; keeping cancels it; earlier versions are kept', () => {
    const d = device({ versions: [{ id: 'gv-first001', at: T0 - 60000, h: 'h-primary', e: null, rules: PRESET_RULES, weakened: [] }], pauses: [] })
    const props = { scope: SCOPE, onUpdate: d.update, clock: () => T0 }
    const { rerender } = render(<GuardRules guard={d.get()} {...props} />)
    fireEvent.change(screen.getByTestId('gd-loss-min'), { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('gd-save'))
    expect(screen.getByTestId('gd-confirm').textContent).toMatch(/loosens a rule you committed to: pause after a loss shortened to 2 min/)
    expect(document.activeElement.id).toBe('gd-confirm-q')
    fireEvent.click(screen.getByTestId('gd-confirm-no'))
    expect(d.get().versions).toHaveLength(1)
    fireEvent.change(screen.getByTestId('gd-loss-min'), { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('gd-save'))
    fireEvent.click(screen.getByTestId('gd-confirm-yes'))
    rerender(<GuardRules guard={d.get()} {...props} />)
    expect(d.get().versions).toHaveLength(2)
    expect(d.get().versions[1].weakened).toEqual(['pause after a loss shortened to 2 min'])
    expect(d.get().versions[0].rules.loss.min).toBe(5)
    fireEvent.click(within(screen.getByTestId('gd-history')).getByText(/Rule history/))
    expect(screen.getByTestId('gd-history').textContent).toMatch(/loosened: pause after a loss shortened to 2 min/)
  })
  it('a stricter change saves without a question; an invalid value is refused', () => {
    const d = device({ versions: [{ id: 'gv-first002', at: T0 - 60000, h: 'h-primary', e: null, rules: PRESET_RULES, weakened: [] }], pauses: [] })
    render(<GuardRules guard={d.get()} scope={SCOPE} onUpdate={d.update} clock={() => T0} />)
    fireEvent.change(screen.getByTestId('gd-loss-min'), { target: { value: '9' } })
    fireEvent.click(screen.getByTestId('gd-save'))
    expect(screen.queryByTestId('gd-confirm')).toBeNull()
    expect(d.get().versions).toHaveLength(2)
    fireEvent.change(screen.getByTestId('gd-gap-sec'), { target: { value: '5' } })
    expect(screen.getByTestId('gd-error').textContent).toMatch(/10 seconds/)
    expect(screen.getByTestId('gd-save').disabled).toBe(true)
  })
  it('review a11y M1: after a save the outcome takes focus; "Keep my current rules" says nothing was saved', () => {
    const d = device({ versions: [{ id: 'gv-first003', at: T0 - 60000, h: 'h-primary', e: null, rules: PRESET_RULES, weakened: [] }], pauses: [] })
    render(<GuardRules guard={d.get()} scope={SCOPE} onUpdate={d.update} clock={() => T0} />)
    fireEvent.change(screen.getByTestId('gd-gap-sec'), { target: { value: '30' } })
    fireEvent.click(screen.getByTestId('gd-save'))
    fireEvent.click(screen.getByTestId('gd-confirm-no'))
    expect(document.activeElement.id).toBe('gd-msg')
    expect(screen.getByTestId('gd-msg').textContent).toMatch(/Kept your current rules; nothing was saved/)
    fireEvent.change(screen.getByTestId('gd-gap-sec'), { target: { value: '90' } })
    fireEvent.click(screen.getByTestId('gd-save'))
    expect(document.activeElement.id).toBe('gd-msg')
  })
  it('review L7: a stray keystroke keeps what was typed and is refused, never blanked', () => {
    const d = device()
    render(<GuardRules guard={d.get()} scope={SCOPE} onUpdate={d.update} clock={() => T0} />)
    fireEvent.click(screen.getByTestId('gd-preset'))
    fireEvent.change(screen.getByTestId('gd-gap-sec'), { target: { value: '6x' } })
    expect(screen.getByTestId('gd-gap-sec').value).toBe('6x')
    expect(screen.getByTestId('gd-gap-sec').getAttribute('aria-invalid')).toBe('true')
  })
  it('each rule says what it counts and when it resets', () => {
    const d = device()
    render(<GuardRules guard={d.get()} scope={SCOPE} onUpdate={d.update} clock={() => T0} />)
    for (const k of ['gap', 'window', 'loss', 'streak']) expect(screen.getByTestId(`gd-rule-${k}`).textContent).toMatch(/Counts:.*Resets:/)
  })
})

// the Review section, on reconstructed synthetic trades
function trip(n, { at, out, xp = 5001, sym = 'ESH6' }) {
  const pnl = (xp - 5000) * (sym === 'ESH6' ? 50 : 5)
  return row({ sym, buy: `91000000${String(n).padStart(3, '0')}1`, sell: `91000000${String(n).padStart(3, '0')}2`, qty: 1, bp: '5000.00', sp: xp.toFixed(2), pnl: pnl < 0 ? `$(${Math.abs(pnl).toFixed(2)})` : `$${pnl.toFixed(2)}`, bt: `03/06/2026 ${at}`, st: `03/06/2026 ${out}` })
}
describe('Review › Execution · discipline guard section', () => {
  const lab = deriveLab(importText(emptyState(), toCsv([
    trip(1, { at: '10:00:00', out: '10:00:30', xp: 4999 }), trip(2, { at: '10:01:30', out: '10:02:00' }),
    trip(3, { at: '11:00:00', out: '11:01:00' }),
  ])).state)
  const index = new Map(lab.trips.map((t) => [t.tripKey, { status: 'proven' }]))
  it('what-if with the illustrative presets when no rules are saved; adherence judges nothing; trades open directly', () => {
    const onOpen = vi.fn()
    render(<GuardReview trips={lab.trips} index={index} guard={{ versions: [], pauses: [], invalid: false }} scope={SCOPE} onOpen={onOpen} />)
    expect(screen.getByTestId('gd-evidence').textContent).toMatch(/3 new positions.*3 with complete evidence/)
    expect(screen.getByTestId('gd-sample').textContent).toMatch(/descriptive only — too few to compare anything/)
    expect(screen.getByTestId('gd-wi-loss').textContent).toMatch(/1 entry inside it/)
    expect(screen.getByTestId('gd-adherence').textContent).toMatch(/not saved rules for this account history, so no trade is judged/)
    expect(screen.getByTestId('gd-afterloss').textContent).toMatch(/1 entry came after a trade that had already closed with a gross loss/)
    fireEvent.click(within(screen.getByTestId('gd-wi-loss')).getByRole('button', { name: /open the trade/ }))
    expect(onOpen).toHaveBeenCalledWith(lab.trips[1].tripKey, 'gd-wi-loss-0')
    expect(document.body.textContent).not.toMatch(FORBIDDEN)
    expect(document.body.textContent).not.toMatch(/violat/i)
  })
  it('review M3: trades made while the saved rules were turned off are said so', () => {
    const g = { versions: [
      { id: 'gv-on000002', at: Date.parse('2026-03-06T14:00:00Z'), h: 'h-primary', e: null, rules: PRESET_RULES, weakened: [] },
      { id: 'gv-off00002', at: Date.parse('2026-03-06T14:30:00Z'), h: 'h-primary', e: null, rules: { ...PRESET_RULES, gap: { on: false, sec: 60 }, loss: { on: false, min: 5 }, streak: { on: false, n: 2, min: 15 } }, weakened: ['x'] },
    ], pauses: [], invalid: false }
    render(<GuardReview trips={lab.trips} index={index} guard={g} scope={SCOPE} onOpen={() => {}} />)
    expect(screen.getByTestId('gd-adherence').textContent).toMatch(/3 entries were made while your saved rules were turned off, so none is judged/)
  })
  it('rules saved after the trades: none of them is judged against those rules', () => {
    const g = { versions: [{ id: 'gv-later001', at: Date.parse('2026-03-06T21:00:00Z'), h: 'h-primary', e: null, rules: PRESET_RULES, weakened: [] }], pauses: [], invalid: false }
    render(<GuardReview trips={lab.trips} index={index} guard={g} scope={SCOPE} onOpen={() => {}} />)
    expect(screen.getByTestId('gd-adherence').textContent).toMatch(/None of these 3 entries was made after you saved rules/)
  })
})

describe('backup, restore and erase', () => {
  const owner = 'u-' + 'c'.repeat(32)
  const v = { id: 'gv-bkp0001', at: T0, h: 'h-primary', e: null, rules: PRESET_RULES, weakened: [] }
  it('the Daily notes file carries the guard records (checked) and restores them additively; a file without them is unchanged', () => {
    const base = { dayNotes: {}, flatChecks: {}, discipline: null }
    const plain = prepareDeviceNotes(base, { createdAt: '2026-03-06T15:00:00.000Z', commit: 'x' })
    expect(JSON.parse(plain.text).disciplineGuard).toBeUndefined()
    const out = prepareDeviceNotes({ ...base, guard: { versions: [v], pauses: [], owner } }, { createdAt: '2026-03-06T15:00:00.000Z', commit: 'x' })
    expect(out.counts.disciplineGuard).toBe(1)
    const parsed = parseDeviceNotes(out.text)
    expect(parsed.guard.versions).toEqual([v])
    const local = { dayNotes: {}, flatChecks: {}, discipline: null, scope: owner, guard: { versions: [], pauses: [], invalid: false } }
    const plan = planNotesRestore(local, parsed)
    expect(restoreIsNoop(plan)).toBe(false)
    expect(applyNotesRestore(local, plan).guard).toEqual({ versions: [v], pauses: [] })
    const again = planNotesRestore({ ...local, guard: { versions: [v], pauses: [], invalid: false } }, parsed)
    expect(restoreIsNoop(again)).toBe(true)
    // altered after saving -> the whole file is refused
    const bad = JSON.parse(out.text); bad.disciplineGuard.versions[0].rules.loss.min = 1
    expect(parseDeviceNotes(JSON.stringify(bad)).error).toMatch(/discipline guard records in the file were changed/)
    // another sign-in's records are never added
    expect(planNotesRestore({ ...local, scope: 'u-' + 'd'.repeat(32) }, parsed).guard.status).toBe('other-user')
  })
  it('erase removes this sign-in’s guard record', () => {
    const m = new Map([[guardKey(owner), guardRecord({ versions: [v], pauses: [] })], ['tc-guard-u-' + 'e'.repeat(32), 'other']])
    const storage = { getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => m.delete(k), setItem: (k, x) => m.set(k, x), key: (i) => [...m.keys()][i], get length() { return m.size } }
    eraseDeviceEntries(storage, owner)
    expect(m.has(guardKey(owner))).toBe(false)
    expect(m.has('tc-guard-u-' + 'e'.repeat(32))).toBe(true)
  })
})
