// TRADING INTELLIGENCE V1 — Review › Findings, end to end inside the Lab, over a generated Tradovate Performance CSV
// (synthetic ids 77…). Proves: a supported finding opens EXACTLY its trades in the Review Desk and comes back to the same
// place; too little evidence says so; a rule is saved only after an explicit confirmation (a new guard version + the
// finding's evidence kept as it was); cancel saves nothing; a past (non-current) history adopts nothing; progress shows
// the stored evidence beside what came after, and waits for enough trades.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { HEADER } from '../../test/fixtures/review/fixtures.js'
import { readAdopt, adoptRecord } from '../../intel/findingStore.js'
import { readGuard, guardRecord } from '../../guard/guardStore.js'

let fetchSpy
beforeEach(() => { fetchSpy = vi.fn(() => Promise.reject(new Error('no network'))); vi.stubGlobal('fetch', fetchSpy); Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

let fid = 770000000000
const pad = (n) => String(n).padStart(2, '0')
const ts = (d, hh, mm) => `11/${pad(d)}/2026 ${pad(hh)}:${pad(mm)}:00`
const money = (c) => (c < 0 ? `$(${(-c / 100).toFixed(2)})` : `$${(c / 100).toFixed(2)}`)
// a long ES trade: points -> $50 per point
function rowOf(d, [h1, m1], [h2, m2], pts) {
  const bp = 5000, sp = bp + pts
  return ['ESZ6', '-2', '0', '0.25', ++fid, ++fid, 1, bp.toFixed(2), sp.toFixed(2), money(pts * 5000), ts(d, h1, m1), ts(d, h2, m2), '2min 0sec'].join(',')
}
// trading days Nov 2–6, 9–13, 16–20 (15 days); first and last days are only brackets so every pattern day is INSIDE the export
const DAYS = [2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 16, 17, 18, 19, 20]
function patternCsv({ days = DAYS } = {}) {
  const rows = []
  days.forEach((d, i) => {
    if (i === 0 || i === days.length - 1) { rows.push(rowOf(d, [9, 40], [9, 45], 1)); return }
    rows.push(rowOf(d, [9, 40], [9, 42], 1)) // +$50
    rows.push(rowOf(d, [10, 0], [10, 2], -0.75)) // -$37.50 (a losing close)
    rows.push(rowOf(d, [10, 3], [10, 5], -0.5)) // quick re-entry 1 min after the loss: -$25
    rows.push(rowOf(d, [11, 0], [11, 2], 0.5)) // calm: +$25
  })
  return [HEADER, ...rows].join('\n') + '\n'
}

function makeExecution({ versions = [], items = [], current = true } = {}) {
  const store = { guard: guardRecord({ versions, pauses: [] }), adopt: adoptRecord({ items }) }
  const ex = {
    plans: [], invalid: false, update: () => ({ ok: true }), historyId: null, evalId: null, mode: 'legacy', obs: [], current, readinessFields: [],
    guard: { state: readGuard(store.guard), update: vi.fn((fn) => { const g = readGuard(store.guard); const out = fn({ versions: g.versions, pauses: g.pauses }); if (!out) return { ok: true }; if (out.error) return { ok: false, message: out.error }; store.guard = guardRecord(out); ex.guard.state = readGuard(store.guard); return { ok: true } }) },
    adopt: { state: readAdopt(store.adopt), update: vi.fn((fn) => { const a = readAdopt(store.adopt); const out = fn({ items: a.items }); store.adopt = adoptRecord(out); ex.adopt.state = readAdopt(store.adopt); return { ok: true } }) },
  }
  ex.store = store
  return ex
}
// like App.jsx updateGuard: null = nothing to write, { error } = refused
// like App.jsx: a save changes React state, so the Lab receives a NEW execution object (a mutated one would not re-render)
function Host({ ex }) {
  const [, setN] = useState(0)
  const wrap = (u) => (fn) => { const r = u(fn); setN((n) => n + 1); return r }
  const view = { ...ex, guard: { state: ex.guard.state, update: wrap(ex.guard.update) }, adopt: { state: ex.adopt.state, update: wrap(ex.adopt.update) } }
  return <TradeReviewLab defaultOpen execution={view} />
}

const live = () => document.querySelector('.lab-live')
async function openLab(csv, execution) {
  const utils = render(<Host ex={execution} />)
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([csv], 'Performance.csv', { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before), { timeout: 10000 })
  // under load the announcement can come before the history has reconciled: wait for the Review Desk (figures ready)
  await screen.findByTestId('trade-focus', {}, { timeout: 10000 })
  return utils
}
const toFindings = async () => { fireEvent.click(screen.getByRole('tab', { name: /Findings/ })); return screen.findByTestId('findings-desk', {}, { timeout: 10000 }) }

describe('Trading Intelligence V1 — Findings', () => {
  it('a supported finding is ranked, says its sample, and opens exactly its trades in the Review Desk, then comes back', async () => {
    await openLab(patternCsv(), makeExecution())
    const fd = await toFindings()
    expect(within(fd).getByTestId('fd-source').textContent).toMatch(/never counted again/)
    expect(within(fd).getByTestId('fd-evidence').textContent).toMatch(/^54 trades in this filter 52 counted 2 not counted gross before fees$/)
    expect(within(fd).getByTestId('fd-how').textContent).toMatch(/2 are not counted here \(2 export boundary not yet confirmed\)/)
    const card = within(fd).getByTestId('fd-card-post-loss-quick')
    expect(within(card).getByTestId('fd-said').textContent).toMatch(/^13 of 52 counted trades · averaged −\$25\.00 per trade \(0 up, 13 down\) against \+\$12\.50 for the other 39\.$/)
    expect(within(card).getByTestId('fd-def').textContent).toMatch(/^In it: entries made less than 5 minutes after a trade closed with a gross loss/)
    expect(within(card).getByTestId('fd-strength').textContent).toMatch(/^Repeated · 13 trading days/)
    expect(card.textContent).toMatch(/An association in your records, not a cause/)
    expect(fd.textContent).not.toMatch(/sav(ed|ings)|would have|tilt|revenge|emotion/i)
    expect(within(fd).getByTestId('fd-viz')).toBeTruthy()
    // inspect: the Review Desk walks exactly those 13 trades, each one a 10:03 re-entry
    fireEvent.click(within(card).getByTestId('fd-inspect'))
    const set = await screen.findByTestId('rv-set', {}, { timeout: 10000 })
    expect(within(set).getByTestId('rv-set-pos').textContent).toBe('trade 1 of 13')
    const tf = screen.getByTestId('trade-focus')
    for (let i = 0; i < 13; i++) {
      expect(within(tf).getByTestId('tf-selected').textContent).toMatch(/10:03/)
      if (i < 12) fireEvent.click(within(set).getByTestId('rv-set-next'))
    }
    expect(within(set).getByTestId('rv-set-pos').textContent).toBe('trade 13 of 13')
    expect(within(set).getByTestId('rv-set-next').disabled).toBe(true)
    // back: the same tab, filters and the button that opened it
    fireEvent.click(within(set).getByTestId('rv-set-back'))
    const again = await screen.findByTestId('findings-desk', {}, { timeout: 10000 })
    await waitFor(() => expect(document.activeElement && document.activeElement.id).toBe('fd-insp-post-loss-quick'))
    expect(again).toBeTruthy()
  })

  it('too little evidence: an honest empty state, the counts it has, no card and no rule offer', async () => {
    await openLab(patternCsv({ days: [2, 3, 4, 5] }), makeExecution())
    const fd = await toFindings()
    expect(within(fd).queryByTestId('fd-cards')).toBeNull()
    expect(within(fd).getByTestId('fd-empty').textContent).toMatch(/^Not enough evidence for a finding yet: 8 counted trades in this filter, and a finding needs at least 20\. 2 more would count once their evidence is complete/)
    expect(within(fd).queryByTestId('fd-make-rule')).toBeNull()
    expect(within(fd).getByTestId('fd-insufficient-post-loss-quick').textContent).toMatch(/2 counted in the pattern and 6 in the rest \(needs 10 each, 20 together\)/)
  })

  it('a rule is saved only after an explicit confirmation; cancel saves nothing; progress keeps the original evidence', async () => {
    const ex = makeExecution()
    await openLab(patternCsv(), ex)
    let fd = await toFindings()
    const card = () => within(screen.getByTestId('findings-desk')).getByTestId('fd-card-post-loss-quick')
    fireEvent.click(within(card()).getByTestId('fd-make-rule'))
    const ask = within(card()).getByTestId('fd-ask')
    expect(within(ask).getByTestId('fd-ask-rule').textContent).toBe('5 min pause after a losing trade (new)')
    expect(ask.textContent).toMatch(/Advisory only: it never blocks an order/)
    expect(ex.guard.update).not.toHaveBeenCalled()
    fireEvent.click(within(ask).getByTestId('fd-ask-no'))
    expect(ex.guard.update).not.toHaveBeenCalled()
    expect(ex.adopt.update).not.toHaveBeenCalled()
    // now confirm
    fireEvent.click(within(card()).getByTestId('fd-make-rule'))
    fireEvent.click(within(card()).getByTestId('fd-ask-yes'))
    expect(ex.guard.update).toHaveBeenCalledTimes(1)
    expect(ex.adopt.update).toHaveBeenCalledTimes(1)
    const v = ex.guard.state.versions[0]
    expect(v.rules.loss).toEqual({ on: true, min: 5 })
    expect(v.rules.gap.on).toBe(false) // nothing else turned on
    expect(v.weakened).toEqual([])
    const item = ex.adopt.state.items[0]
    expect(item).toMatchObject({ finding: 'post-loss-quick', ruleKey: 'loss', versionId: v.id, change: 'add', account: 'Eval A' })
    expect(item.evidence.group.n).toBe(13)
    expect(item.evidence.tripKeys.length).toBe(13)
    fd = screen.getByTestId('findings-desk')
    expect(within(fd).getByTestId('fd-msg').textContent).toMatch(/^Saved “5 min pause after a losing trade” — from .* ET for this account history/)
    // progress: before = the stored evidence; after = nothing yet (every trade is older than the adoption)
    const prog = within(fd).getByTestId('fd-prog-post-loss-quick')
    expect(within(prog).getByTestId('fd-prog-before').textContent).toMatch(/13 of 52 counted trades were in this pattern \(25%\)/)
    expect(within(prog).getByTestId('fd-prog-wait').textContent).toMatch(/^Not enough yet to compare: 0 of 20 counted trades and 0 of 5 trading days since you adopted it\. It needs 20 more counted trades and 5 more trading days\. No comparison is shown before then\./)
    expect(within(prog).getByTestId('fd-prog-note').textContent).toMatch(/does not show that adopting the rule caused any change/)
    expect(within(card()).getByTestId('fd-tracking')).toBeTruthy()
    expect(within(card()).queryByTestId('fd-make-rule')).toBeNull()
  })

  it('progress after the rule: the same pattern measured on later trades only, beside the stored evidence', async () => {
    // adopted on Nov 12 at 23:00 ET with stored evidence; the history now has the trades before AND after it
    const at = Date.UTC(2026, 10, 13, 4, 0)
    const item = { id: 'fa-test0001', at, h: null, e: null, account: 'Eval A', finding: 'post-loss-quick', title: 'New positions within 5 min of a losing close', ruleKey: 'loss', versionId: 'gv-test0001', change: 'add', filters: { from: null, to: null, root: null, setup: null }, evidence: { engine: 'FINDINGS-1', group: { n: 9, wins: 0, losses: 9, scratches: 0, winRate: 0, avgCents: -2500, totalCents: -22500 }, rest: { n: 27, wins: 18, losses: 9, scratches: 0, winRate: 0.6667, avgCents: 1250, totalCents: 33750 }, uncertain: 0, tripKeys: ['a', 'b'], days: 9, strength: 'repeated' } }
    const version = { id: 'gv-test0001', at, h: null, e: null, rules: { v: 1, scope: 'account', gap: { on: false, sec: 60 }, window: { on: false, min: 5, max: 3 }, loss: { on: true, min: 5 }, streak: { on: false, n: 2, min: 15 } }, weakened: [] }
    await openLab(patternCsv(), makeExecution({ versions: [version], items: [item] }))
    const fd = await toFindings()
    const prog = within(fd).getByTestId('fd-prog-post-loss-quick')
    expect(within(prog).getByTestId('fd-prog-before').textContent).toMatch(/9 of 36 counted trades were in this pattern \(25%\)/) // as stored, not recomputed
    // after: Nov 13 – Nov 20 = 5 pattern days (13, 16, 17, 18, 19) x 4 + the Nov 20 bracket (an export-boundary trade, not counted) = 20 counted, 5 inside
    expect(within(prog).getByTestId('fd-prog-after').textContent).toMatch(/5 of 20 counted trades, over 5 trading days, were in this pattern \(25%\)/)
    // the caution comes first and says what the comparison cannot show
    expect(within(prog).getByTestId('fd-prog-note').textContent).toMatch(/^Descriptive only: .*does not show that adopting the rule caused any change.*Gross before fees/)
    expect(prog.querySelector('[data-testid="fd-prog-note"]').compareDocumentPosition(within(prog).getByTestId('fd-prog-after')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(within(prog).getByRole('button', { name: /Inspect 5 trades since/ }))
    expect(within(await screen.findByTestId('rv-set', {}, { timeout: 10000 })).getByTestId('rv-set-pos').textContent).toBe('trade 1 of 5')
  })

  it('a past account history (not the current one) shows findings but adopts nothing', async () => {
    await openLab(patternCsv(), makeExecution({ current: false }))
    const fd = await toFindings()
    expect(within(fd).getByTestId('fd-card-post-loss-quick')).toBeTruthy()
    expect(within(fd).queryByTestId('fd-make-rule')).toBeNull()
    expect(fd.textContent).toMatch(/Rules are kept for your current account history/)
  })

  it('filters keep context and say what is on; a date filter narrows the sample honestly', async () => {
    await openLab(patternCsv(), makeExecution())
    const fd = await toFindings()
    fireEvent.change(within(fd).getByTestId('fd-f-from'), { target: { value: '2026-11-16' } })
    const chips = within(fd).getByTestId('fd-chips')
    expect(chips.textContent).toMatch(/Nov 16 – last day/)
    expect(within(fd).getByTestId('fd-evidence').textContent).toMatch(/^17 trades in this filter/)
    expect(within(fd).getByTestId('fd-empty').textContent).toMatch(/^Not enough evidence for a finding yet: 16 counted trades/)
    // leave and come back: the filter is still on
    fireEvent.click(screen.getByRole('tab', { name: /Overview/ }))
    const back = await toFindings()
    expect(within(back).getByTestId('fd-f-from').value).toBe('2026-11-16')
    fireEvent.click(within(within(back).getByTestId('fd-chips')).getByRole('button', { name: /Clear filters/ }))
    expect(within(screen.getByTestId('findings-desk')).queryByTestId('fd-chips')).toBeNull()
  })
})

describe('Trading Intelligence V1 — Findings, financial review fixes', () => {
  it('M4: a rule changed in another tab meanwhile is never replaced by this tab’s older copy; it asks again', async () => {
    const ex = makeExecution()
    await openLab(patternCsv(), ex)
    await toFindings()
    const card = () => within(screen.getByTestId('findings-desk')).getByTestId('fd-card-post-loss-quick')
    fireEvent.click(within(card()).getByTestId('fd-make-rule'))
    // another tab saves a 10-minute loss pause (this tab has not re-rendered)
    const other = { id: 'gv-othertab01', at: Date.now() - 1000, h: null, e: null, rules: { v: 1, scope: 'account', gap: { on: false, sec: 60 }, window: { on: false, min: 5, max: 3 }, loss: { on: true, min: 10 }, streak: { on: false, n: 2, min: 15 } }, weakened: [] }
    ex.store.guard = guardRecord({ versions: [other], pauses: [] })
    fireEvent.click(within(card()).getByTestId('fd-ask-yes'))
    const g = readGuard(ex.store.guard)
    expect(g.versions).toEqual([other]) // nothing appended over the other tab's stricter rule
    expect(ex.adopt.update).not.toHaveBeenCalled() // and nothing adopted: the rule shown is no longer the rule that would be saved
    expect(within(screen.getByTestId('findings-desk')).getByTestId('fd-msg').textContent).toMatch(/^Not saved: your saved rules changed in another tab since this was shown/)
    expect(within(card()).getByTestId('fd-ask')).toBeTruthy() // the question stays open to check again
  })

  it('L5: the rest of a comparison opens too; L1: averages need a real sample', async () => {
    const at = Date.UTC(2026, 10, 18, 4, 0) // only Nov 18–20 after it: few trades
    const item = { id: 'fa-test0002', at, h: null, e: null, account: 'Eval A', finding: 'post-loss-quick', title: 'New positions within 5 min of a losing close', ruleKey: 'loss', versionId: 'gv-test0002', change: 'add', filters: { from: null, to: null, root: 'ES', setup: null }, evidence: { engine: 'FINDINGS-1', group: { n: 11, wins: 0, losses: 11, scratches: 0, winRate: 0, avgCents: -2500, totalCents: -27500 }, rest: { n: 33, wins: 22, losses: 11, scratches: 0, winRate: 0.6667, avgCents: 1250, totalCents: 41250 }, uncertain: 0, tripKeys: ['a'], days: 11, strength: 'repeated' } }
    await openLab(patternCsv(), makeExecution({ items: [item] }))
    const fd = await toFindings()
    const prog = within(fd).getByTestId('fd-prog-post-loss-quick')
    expect(within(prog).getByTestId('fd-prog-filter').textContent).toMatch(/both sides measured on contract ES/)
    expect(within(prog).getByTestId('fd-prog-wait').textContent).toMatch(/^Not enough yet to compare: 8 of 20 counted trades and 2 of 5 trading days since you adopted it \(1 more not counted\)\. It needs 12 more counted trades and 3 more trading days\./)
    expect(prog.textContent).toMatch(/The first 1 of the original 11 trades were kept to open/)
    const card = within(fd).getByTestId('fd-card-post-loss-quick')
    fireEvent.click(within(card).getByTestId('fd-inspect-rest'))
    expect(within(await screen.findByTestId('rv-set', {}, { timeout: 10000 })).getByTestId('rv-set-pos').textContent).toBe('trade 1 of 39')
  })
})

describe('Trading Intelligence V1 — Findings, accessibility fixes', () => {
  it('removing a filter chip or clearing them keeps keyboard focus on a control; a filter change is announced once', async () => {
    await openLab(patternCsv(), makeExecution())
    const fd = await toFindings()
    fireEvent.change(within(fd).getByTestId('fd-f-from'), { target: { value: '2026-11-16' } })
    fireEvent.change(within(fd).getByTestId('fd-f-root'), { target: { value: 'ES' } })
    await waitFor(() => expect(within(fd).getByTestId('fd-live').textContent).toMatch(/^Filter applied: 17 trades, 16 counted, no finding\. ?$/)) // the same words twice: re-announced with a trailing no-break space
    // the second change (same counts) is re-announced with the marker — wait for it, it renders after the first
    await waitFor(() => expect(within(fd).getByTestId('fd-live').textContent.endsWith(' ')).toBe(true))
    const chips = () => [...screen.getByTestId('fd-chips').querySelectorAll('.fd-chip')]
    chips()[0].focus()
    fireEvent.click(chips()[0]) // the dates chip: focus moves to the next chip (contract)
    await waitFor(() => expect(document.activeElement.getAttribute('data-chip')).toBe('root'))
    fireEvent.click(chips()[0]) // the last chip: focus goes to the Contract select
    await waitFor(() => expect(document.activeElement.getAttribute('data-testid')).toBe('fd-f-root'))
  })

  it('"Stop comparing" moves focus into its question; "Keep it" returns it to the button', async () => {
    const at = Date.UTC(2026, 10, 13, 4, 0)
    const item = { id: 'fa-test0003', at, h: null, e: null, account: 'Eval A', finding: 'post-loss-quick', title: 'New positions within 5 min of a losing close', ruleKey: 'loss', versionId: 'gv-test0003', change: 'add', filters: { from: null, to: null, root: null, setup: null }, evidence: { engine: 'FINDINGS-1', group: { n: 9, wins: 0, losses: 9, scratches: 0, winRate: 0, avgCents: -2500, totalCents: -22500 }, rest: { n: 27, wins: 18, losses: 9, scratches: 0, winRate: 0.6667, avgCents: 1250, totalCents: 33750 }, uncertain: 0, tripKeys: ['a'], days: 9, strength: 'repeated' } }
    await openLab(patternCsv(), makeExecution({ items: [item] }))
    const fd = await toFindings()
    fireEvent.click(within(fd).getByTestId('fd-stop'))
    await waitFor(() => expect(document.activeElement.getAttribute('data-testid')).toBe('fd-stop-yes'))
    fireEvent.click(within(fd).getByRole('button', { name: 'Keep it' }))
    await waitFor(() => expect(document.activeElement.getAttribute('data-testid')).toBe('fd-stop'))
  })
})
