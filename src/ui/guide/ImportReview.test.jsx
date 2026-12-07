// Guided review components (2026-11-13): states a trader can be in, SYNTHETIC data only.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, within, cleanup, fireEvent } from '@testing-library/react'
import { ImportReview, BoundaryPanel } from './ImportReview.jsx'
import ExecutionPanel from '../ExecutionPanel.jsx'
import { importReview } from '../../review/importReview.js'
import { snapshotOf } from '../../test/fixtures/execSnap.js'
import { buildCsv } from '../../test/fixtures/v12Synthetic.js'

afterEach(cleanup)
const OPEN = 9 * 60 + 30
const day = (d, n) => Array.from({ length: n }, (_, i) => ({ day: d, atMin: OPEN + 6 * i, dir: 'long', qty: 1, entry: 5000, exits: [[1, i % 2 ? -1 : 2]] }))
const TWO_DAY = buildCsv([...day('2026-06-15', 14), ...day('2026-06-16', 13)], { firstId: 910000000000 })
const A = 'Sim Eval 3'
const reviewOf = (files, opts = {}) => { const r = snapshotOf(files, opts); return { ...r, review: importReview({ snap: r.snap, candidates: r.jcand }) } }
const handlers = () => ({ onBoundaries: vi.fn(), onFees: vi.fn(), onDashboard: vi.fn(), onExecution: vi.fn(), onPatterns: vi.fn(), onReflect: vi.fn() })

describe('Import review states', () => {
  it('first run (nothing imported): renders nothing — the existing empty states speak', () => {
    const { container } = render(<ImportReview review={importReview({ snap: null })} {...handlers()} />)
    expect(container.textContent).toBe('')
  })
  it('a history that does not reconcile: withheld, never figures', () => {
    render(<ImportReview review={importReview({ snap: { status: 'withheld', failedChecks: 1 } })} {...handlers()} />)
    expect(screen.getByTestId('import-review').textContent).toMatch(/did not reconcile \(1 check failed\): every figure is withheld/)
  })
  it('no flat check required: the boundary step says so and the next suggestion is the next relevant action', () => {
    const { review } = reviewOf([[TWO_DAY, 'perf.csv', A]], { flat: true })
    const h = handlers()
    render(<ImportReview review={importReview({ snap: snapshotOf([[TWO_DAY, 'perf.csv', A]], { flat: true }).snap, candidates: { reconciled: true, checks: [], pending: [] } })} {...h} />)
    expect(screen.getByTestId('ir-step-boundaries').textContent).toMatch(/None needed — every round trip lies inside a period your files cover/)
    expect(screen.queryByTestId('ir-boundaries')).toBeNull()
    expect(screen.getByTestId('ir-step-fees').className).toMatch(/ir-step--now/)
    expect(review.accounts[0].counted).toBe(27)
  })
  it('signed out / sync paused / sync off: the action says why, the questions are not shown, the recovery is named', () => {
    const { review, jcand } = reviewOf([[TWO_DAY, 'perf.csv', A]])
    for (const [reason, re] of [['signed-out', /^Sign in to answer/], ['sync-paused', /Reload the page to try again/], ['sync-off', /an export whose date range also covers the trading days around them proves them/]]) {
      render(<ImportReview review={review} reason={reason} {...handlers()} />)
      expect(screen.getByTestId('ir-boundaries-unavailable').textContent).toMatch(re)
      cleanup()
      render(<BoundaryPanel review={review} candidates={jcand} flat={{}} other={{}} onAnswer={() => {}} reason={reason} />)
      expect(screen.getByTestId('bc-unavailable').textContent).toMatch(re)
      expect(screen.queryAllByRole('radio')).toHaveLength(0)
      cleanup()
    }
  })
  it('two account labels: fees named per label; a one-day broker summary says it covers that label only', () => {
    const summary = { id: 'bs-0000000000f9', account: A, from: '2026-06-16', to: '2026-06-16', rows: null, grossCents: 40000, feesCents: 5850, netCents: null, winners: null, losers: null, note: '', enteredAt: '2026-06-20T12:00:00.000Z' }
    const { review } = reviewOf([[TWO_DAY, 'perf.csv', A], [buildCsv(day('2026-06-16', 2), { firstId: 990000000000 }), 'b.csv', 'Sim B']], { summaries: [summary] })
    render(<ImportReview review={review} {...handlers()} />)
    expect(screen.getAllByTestId('ir-account')).toHaveLength(2)
    const fees = screen.getByTestId('ir-step-fees').textContent
    expect(fees).toMatch(/Tue, Jun 16 · Sim B: no fee source yet/)
    expect(fees).toMatch(/Tue, Jun 16 · Sim Eval 3: broker summary for this day, \$58\.50 user-supplied — covers Sim Eval 3 only, not the whole session/)
  })
  it('every action leads where it says, with the account', () => {
    const { review } = reviewOf([[TWO_DAY, 'perf.csv', A]])
    const h = handlers()
    render(<ImportReview review={review} {...h} />)
    fireEvent.click(screen.getByTestId('ir-boundaries')); expect(h.onBoundaries).toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('ir-fees')); expect(h.onFees).toHaveBeenCalledWith(A)
    fireEvent.click(screen.getByRole('button', { name: 'Dashboard' })); expect(h.onDashboard).toHaveBeenCalledWith(A)
    fireEvent.click(screen.getByRole('button', { name: 'Patterns' })); expect(h.onPatterns).toHaveBeenCalledWith(A)
    fireEvent.click(screen.getByRole('button', { name: /^Write a note for/ })); expect(h.onReflect).toHaveBeenCalledWith('2026-06-16', A)
  })
})

describe('Execution: no dead flat-check link', () => {
  it('available: the button; unavailable: the reason instead of a button', () => {
    const { snap } = snapshotOf([[TWO_DAY, 'perf.csv', A]])
    render(<ExecutionPanel snap={snap} onFlatCheck={() => {}} />)
    expect(screen.getByTestId('ex-flat-check').textContent).toBe('Answer export-boundary questions (27)')
    cleanup()
    render(<ExecutionPanel snap={snap} onFlatCheck={() => {}} flatReason="sync-off" />)
    expect(screen.queryByTestId('ex-flat-check')).toBeNull()
    expect(screen.getByTestId('ex-flat-unavailable').textContent).toMatch(/^27 not counted until the export-boundary questions are answered\. Not asked after a reset/)
  })
})

describe('the questions', () => {
  it('Yes / No / Not sure call back with the fact; the group heading is not a focus trap', () => {
    const { review, jcand } = reviewOf([[TWO_DAY, 'perf.csv', A]])
    const onAnswer = vi.fn()
    render(<BoundaryPanel review={review} candidates={jcand} flat={{}} other={{}} onAnswer={onAnswer} />)
    const qs = screen.getAllByRole('group').filter((g) => g.tagName === 'FIELDSET')
    fireEvent.click(within(qs[0]).getByRole('radio', { name: 'No' }))
    fireEvent.click(within(qs[1]).getByRole('radio', { name: 'Not sure' }))
    fireEvent.click(within(qs[2]).getByRole('radio', { name: 'Yes, this is true' }))
    const key = jcand.checks[0].key
    expect(onAnswer.mock.calls).toEqual([[key, 'coverage', 'no'], [key, 'start', 'unsure'], [key, 'end', 'yes']])
  })
})

describe('review fixes (financial + accessibility reviews, 2026-11-13)', () => {
  it('availability: signed out, reset unknown, reset not READ yet (cloud build), after a reset — and open only once read', async () => {
    const { boundaryAvailability } = await import('../../review/importReview.js')
    expect(boundaryAvailability({ signedIn: false, cloudDb: true, ew: { resetState: 'none' }, csvSyncOff: false })).toBe('signed-out')
    expect(boundaryAvailability({ signedIn: true, cloudDb: true, ew: null, csvSyncOff: false })).toBe('sync-paused')
    expect(boundaryAvailability({ signedIn: true, cloudDb: true, ew: { phase: 'starting', resetState: null }, csvSyncOff: false })).toBe('sync-paused')
    expect(boundaryAvailability({ signedIn: true, cloudDb: true, ew: { resetState: 'none' }, csvSyncOff: 'unknown' })).toBe('sync-paused')
    expect(boundaryAvailability({ signedIn: true, cloudDb: true, ew: { resetState: 'done' }, csvSyncOff: 'off' })).toBe('sync-off')
    expect(boundaryAvailability({ signedIn: true, cloudDb: true, ew: { resetState: 'none' }, csvSyncOff: false })).toBe(null)
    expect(boundaryAvailability({ signedIn: true, cloudDb: false, ew: null, csvSyncOff: false })).toBe(null) // no cloud: nothing to read
  })

  it('erase removes the No / Not sure answers with the flat answers', async () => {
    const { eraseDeviceEntries } = await import('../../session/entryStore.js')
    const { flatOtherKey } = await import('../../journal/flatOther.js')
    const { flatKey } = await import('../../journal/flatStore.js')
    const m = new Map([[flatKey('s1'), '{}'], [flatOtherKey('s1'), '{}'], [flatOtherKey('s2'), '{}']])
    const storage = { getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => m.delete(k) }
    eraseDeviceEntries(storage, 's1')
    expect(m.has(flatKey('s1'))).toBe(false)
    expect(m.has(flatOtherKey('s1'))).toBe(false)
    expect(m.has(flatOtherKey('s2'))).toBe(true) // another sign-in's answers are untouched
  })

  it('Journal sync states coverage for the GROUP even when only last-day trades are new — the same words Review shows', async () => {
    const { default: JournalSync } = await import('../JournalSync.jsx')
    const { csvJournalDoc } = await import('../../journal/csvSync.js')
    const { jcand } = reviewOf([[TWO_DAY, 'perf.csv', A]])
    // the first day's trades are already in the Journal: only the last day's are new (they need coverage + end)
    const firstDay = jcand.pending.filter((c) => !c.check.needsEnd)
    expect(firstDay.length).toBe(14)
    const entries = firstDay.map((c) => ({ id: c.syncId, ...csvJournalDoc({ ...c, completeness: { basis: 'covered-days' } }, { historyId: 'h1' }) }))
    render(<JournalSync uid="u1" entries={entries} loaded data={{ ...jcand, historyId: 'h1' }} write={async () => []} onOpenJournal={() => {}} />)
    const flat = document.getElementById('jsync-flat')
    const labels = [...flat.querySelectorAll('label.jsync__pick')].map((l) => l.textContent)
    expect(labels).toHaveLength(2) // coverage + no remaining position (the start box is not asked: no new first-day trade)
    expect(labels[0]).toMatch(/the date range I chose for perf\.csv starts before .* and ends after /)
    expect(labels[1]).toMatch(/^No remaining position:/)
  })

  it('a ticked fact without its time is not shown as Yes', async () => {
    const { FlatCheckGroup } = await import('./FlatCheckGroup.jsx')
    const { jcand } = reviewOf([[TWO_DAY, 'perf.csv', A]])
    const g = jcand.checks[0]
    render(<FlatCheckGroup g={g} mine={[]} f={{ coverage: true }} other={{}} needsStart needsEnd mode="choice" idSuffix="bc" onChoice={() => {}} />)
    expect(document.querySelectorAll('input:checked')).toHaveLength(0)
  })

  it('Review collapses to one line when nothing waits; the fee list shows the days that need attention and the latest day', async () => {
    const { buildManualRate } = await import('../../review/feeRates.js')
    const rate = buildManualRate({ account: A, root: 'ES', rate: { num: 450, den: 1 }, id: 'fr-0000000000e2', approvedAt: '2026-06-20T12:00:00.000Z' })
    const settled = importReview({ snap: snapshotOf([[TWO_DAY, 'perf.csv', A]], { flat: true, rates: [rate] }).snap, candidates: { reconciled: true, checks: [], pending: [] } })
    render(<ImportReview review={settled} {...handlers()} />)
    expect(screen.getByTestId('ir-settled-line').textContent).toBe('27 round trips imported · 27 counted · nothing waits for you')
    // Review V2.1: where to go next stays in view; CSV counts still to check never read as "Nothing needs you"
    expect(screen.getByTestId('ir-settled-next').textContent).toBe('Where next: DashboardExecution statistics (Insights)Patterns')
    cleanup()
    render(<ImportReview review={settled} {...handlers()} sessionCounts={{ tradeDate: '2026-06-16', today: { trades: 13, provisional: 0 }, open: true, onOpen: vi.fn() }} />)
    expect(screen.queryByTestId('ir-settled-line')).toBe(null)
    expect(document.getElementById('ir-h').textContent).toBe('Import review, 1 thing to do')
    expect(screen.getByTestId('ir-step-counts').textContent).toMatch(/Recommended/)
    cleanup()
    const long = buildCsv([...day('2026-06-15', 2), ...day('2026-06-16', 2), ...day('2026-06-17', 2), ...day('2026-06-18', 2), ...day('2026-06-19', 2)], { firstId: 980000000000 })
    render(<ImportReview review={reviewOf([[long, 'week.csv', A]]).review} {...handlers()} />)
    expect(screen.getByTestId('ir-fee-counts').textContent).toBe('5 with no fee source')
    // Review V2: more than two days fold behind "Every trading day" — the count line says how many have no fee source
    expect(screen.getByTestId('ir-step-fees').querySelectorAll(':scope > ul.ir-fees > li')).toHaveLength(0)
    expect(screen.getByTestId('ir-step-fees').querySelectorAll('details.ir-more ul.ir-fees > li')).toHaveLength(5)
    cleanup()
    render(<ImportReview review={reviewOf([[long, 'week.csv', A]], { rates: [rate] }).review} {...handlers()} />)
    const fees = screen.getByTestId('ir-step-fees')
    expect(screen.getByTestId('ir-fee-counts').textContent).toBe('5 estimated')
    expect(fees.querySelectorAll(':scope > ul.ir-fees > li')).toHaveLength(1) // only the latest day up front
    expect(fees.querySelector(':scope > ul.ir-fees > li').textContent).toMatch(/^Fri, Jun 19: estimated/)
    expect(fees.querySelector('details.ir-more summary').textContent).toBe('Every trading day (5)')
  })
})

describe('Session counts step (2026-11-13: import -> boundaries -> fees -> session counts -> analytics)', () => {
  it('the CURRENT trade date in the files: one tap to the Session Check counts (you confirm each one)', () => {
    const { review } = reviewOf([[TWO_DAY, 'perf.csv', A]])
    const onOpen = vi.fn()
    render(<ImportReview review={review} {...handlers()} sessionCounts={{ tradeDate: '2026-06-16', today: { trades: 13, provisional: 0 }, onOpen }} />)
    const s = screen.getByTestId('ir-step-counts')
    expect(s.textContent).toMatch(/3 · Session counts/)
    expect(s.textContent).toMatch(/current trade date 2026-06-16: 13 round trips\. The Session Check can use them for your counts — you confirm each one/)
    expect(screen.getByTestId('ir-step-analytics').textContent).toMatch(/^4 · Analytics/)
    fireEvent.click(screen.getByTestId('ir-counts'))
    expect(onOpen).toHaveBeenCalledWith('counts')
  })
  it('only earlier dates: never offered as today\'s counts — the declaration records them', () => {
    const { review } = reviewOf([[TWO_DAY, 'perf.csv', A]])
    const onOpen = vi.fn()
    render(<ImportReview review={review} {...handlers()} sessionCounts={{ tradeDate: '2026-11-13', today: null, onOpen }} />)
    expect(screen.getByTestId('ir-step-counts').textContent).toMatch(/Nothing for the current trade date 2026-11-13\. Earlier dates are recorded by your session declaration/)
    fireEvent.click(screen.getByTestId('ir-counts'))
    expect(onOpen).toHaveBeenCalledWith('declare')
  })
  it('an archived evaluation never feeds the current Session Check', () => {
    const { review } = reviewOf([[TWO_DAY, 'perf.csv', A]])
    render(<ImportReview review={{ ...review, archived: true }} {...handlers()} sessionCounts={{ tradeDate: '2026-06-16', today: { trades: 13 }, onOpen: vi.fn() }} />)
    expect(screen.getByTestId('ir-step-counts').textContent).toMatch(/archived evaluation: its trades never feed the current Session Check/)
    expect(screen.queryByTestId('ir-counts')).toBeNull()
  })
})

// Review V2 (2026-11-15): every task row says its state in words; one solid action; the heading counts what is to do
describe('Review V2 — task states', () => {
  const tags = () => screen.getAllByTestId('ir-status').map((t) => `${t.closest('.ir-step').dataset.testid}:${t.textContent}`)
  it('open boundaries + no fee source: Required + Recommended, one solid action (the first), the heading says 2 things to do', () => {
    const { review } = reviewOf([[TWO_DAY, 'perf.csv', A]])
    render(<ImportReview review={review} {...handlers()} sessionCounts={{ tradeDate: '2026-11-13', today: null, onOpen: vi.fn() }} />)
    expect(tags()).toEqual(['ir-step-boundaries:Required', 'ir-step-fees:Recommended', 'ir-step-counts:Not applicable']) // Review V2.1: what each task is FOR
    // one lead action (2026-11-20 action audit: an unresolved task of the trader's is the ATTENTION variant, not primary)
    expect(document.querySelectorAll('.lab-btn--go, .btn-attn')).toHaveLength(1)
    expect(screen.getByTestId('ir-boundaries').className).toMatch(/btn-attn/)
    expect(screen.getByTestId('ir-boundaries').className).not.toMatch(/lab-btn--go/)
    expect(document.getElementById('ir-h').textContent).toBe('Import review, 2 things to do')
  })
  it('answering paused: the boundary row says "Not ready yet" and is not the solid action; fees lead', () => {
    const { review } = reviewOf([[TWO_DAY, 'perf.csv', A]])
    render(<ImportReview review={review} reason="sync-paused" {...handlers()} />)
    expect(tags()[0]).toBe('ir-step-boundaries:Not ready yet')
    expect(screen.getByTestId('ir-boundaries').className).not.toMatch(/lab-btn--go|btn-attn/)
    expect(screen.getByTestId('ir-fees').className).toMatch(/btn-attn/) // the lead task: ATTENTION, like the boundaries
    expect(document.getElementById('ir-h').textContent).toBe('Import review, 1 thing to do')
  })
  it("today's CSV counts still to check (the Session Check's own offer says so): Session counts is a to-do", () => {
    const { review } = reviewOf([[TWO_DAY, 'perf.csv', A]])
    render(<ImportReview review={review} {...handlers()} sessionCounts={{ tradeDate: '2026-06-16', today: { trades: 13, provisional: 0 }, open: true, onOpen: vi.fn() }} />)
    expect(tags()).toContain('ir-step-counts:Recommended')
    expect(document.getElementById('ir-h').textContent).toBe('Import review, 3 things to do')
    cleanup()
    render(<ImportReview review={review} {...handlers()} sessionCounts={{ tradeDate: '2026-06-16', today: { trades: 13, provisional: 0 }, open: false, onOpen: vi.fn() }} />)
    expect(tags()).toContain('ir-step-counts:Completed')
  })
})
