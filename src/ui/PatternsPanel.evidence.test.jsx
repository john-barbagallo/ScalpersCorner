// Insights › Patterns when imported round trips are not (yet) counted (2026-11-12 owner acceptance): the panel says how
// many were imported, why they wait, what resolves each reason, and offers the flat check — never a wall of zeros.
// SYNTHETIC data only, through the Lab's own snapshot path.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react'
import PatternsPanel from './PatternsPanel.jsx'
import { buildCsv } from '../test/fixtures/v12Synthetic.js'
import { snapshotOf } from '../test/fixtures/execSnap.js'
import { executionSnapshot, ownerFlatId } from '../review/executionSnapshot.js'
import { brokerSummariesOf } from '../review/store.js'

afterEach(cleanup)
const OPEN = 9 * 60 + 30
const day = (d, n) => Array.from({ length: n }, (_, i) => ({ day: d, atMin: OPEN + 6 * i, dir: 'long', qty: 1, entry: 5000, exits: [[1, i % 2 ? -1 : 2]] }))
const TWO_DAY = buildCsv([...day('2026-06-15', 14), ...day('2026-06-16', 13)], { firstId: 910000000000 })
const A = 'Sim Eval 3'
const flatFor = (r, pick) => executionSnapshot(r.lab, r.state, r.jcand, { summaries: brokerSummariesOf(r.state), ownerFlat: new Set(r.jcand.pending.filter(pick).map((c) => ownerFlatId(c.tripKey, c.check.key))) })
const topic = (name) => fireEvent.click(screen.getByRole('button', { name }))

describe('Patterns — imported trips awaiting evidence', () => {
  it('27 imported, none counted: says so, names the reason, offers the flat check, shows no zero groups', () => {
    const onFlatCheck = vi.fn()
    render(<PatternsPanel snap={snapshotOf([[TWO_DAY, 'perf.csv', A]]).snap} onFlatCheck={onFlatCheck} />)
    expect(screen.getByTestId('pt-scope').textContent).toMatch(/27 imported round trips — analysis awaiting evidence/)
    const ev = screen.getByTestId('pt-evidence')
    expect(within(ev).getByRole('heading').textContent).toBe('27 imported round trips — pattern figures are waiting for evidence')
    expect(within(ev).getByTestId('pt-why-check').textContent).toMatch(/27 round trips on the first or last traded day of an export/)
    expect(within(ev).getByTestId('pt-why-check').textContent).toMatch(/answer the export-boundary questions — the flat check \(were you flat.*up to 27 round trips are counted, and up to 2 of 2 sessions/)
    expect(within(ev).queryByTestId('pt-why-provisional')).toBeNull()
    expect(ev.textContent).toMatch(/covers more trading days proves the days between its first and last traded day/)
    expect(ev.textContent).toMatch(/their gross, \+\$750\.00 before fees \(exact from your CSV rows\), is already included in the gross total/)
    // sequence topic (default): no groups, no "0 trips", an explicit not-zero statement
    expect(screen.queryByTestId('pt-sized-up')).toBeNull()
    expect(document.querySelectorAll('.pt-group')).toHaveLength(0)
    expect(screen.getByTestId('pt-waiting').textContent).toMatch(/not a count of zero trades/)
    for (const t of ['Sessions', 'Time']) {
      topic(t)
      expect(document.querySelectorAll('.pt-group, [data-testid="pt-compare"]')).toHaveLength(0)
      expect(screen.getByTestId('pt-evidence')).toBeTruthy()
    }
    // the action is a real button (keyboard: focusable, Enter/Space activate it natively)
    const btn = screen.getByTestId('pt-flat-check')
    expect(btn.tagName).toBe('BUTTON')
    expect(btn.textContent).toBe('Answer export-boundary questions (27)')
    btn.focus(); expect(document.activeElement).toBe(btn)
    fireEvent.click(btn)
    expect(onFlatCheck).toHaveBeenCalledTimes(1)
  })

  it('fees and "what’s reliable" still show without counted trips (they never needed them)', () => {
    render(<PatternsPanel snap={snapshotOf([[TWO_DAY, 'perf.csv', A]]).snap} onFlatCheck={() => {}} />)
    topic('Fees'); expect(screen.getByTestId('pt-fees')).toBeTruthy(); expect(screen.queryByTestId('pt-evidence')).toBeNull()
    topic('What’s reliable'); expect(screen.getByTestId('pt-reliability')).toBeTruthy()
  })

  it('partial flat check: counted figures show, the rest is explained; minimum sample sizes unchanged', () => {
    const r = snapshotOf([[TWO_DAY, 'perf.csv', A]])
    render(<PatternsPanel snap={flatFor(r, (c) => !c.check.needsEnd)} onFlatCheck={() => {}} />)
    expect(screen.getByTestId('pt-scope').textContent).toMatch(/14 counted round trips \(13 not counted/)
    expect(screen.getByTestId('pt-evidence').querySelector('h3').textContent).toBe('13 of 27 imported round trips are not in these figures yet')
    expect(screen.getByTestId('pt-flat-check').textContent).toBe('Answer export-boundary questions (13)')
    // one proven session -> sequence groups render (counts only below the minimum: no money figures invented)
    const groups = document.querySelectorAll('.pt-group')
    expect(groups.length).toBeGreaterThan(0)
    expect(screen.getByTestId('pt-n1to3').textContent).toMatch(/3 trips/)
    expect(screen.getByTestId('pt-n1to3').textContent).toMatch(/too few to show figures/)
    expect(screen.getByTestId('pt-n1to3').textContent).not.toMatch(/won/)
  })

  it('every boundary proven: no evidence card, figures as before', () => {
    render(<PatternsPanel snap={snapshotOf([[TWO_DAY, 'perf.csv', A]], { flat: true }).snap} onFlatCheck={() => {}} />)
    expect(screen.queryByTestId('pt-evidence')).toBeNull()
    expect(screen.queryByTestId('pt-waiting')).toBeNull()
    expect(screen.getByTestId('pt-scope').textContent).toMatch(/27 counted round trips · 2 of 2 sessions with every trade proven/)
  })

  it('same-second fills: explained as unresolvable, no flat-check button when nothing is left to check', () => {
    const tied = buildCsv([...day('2026-06-15', 4), { day: '2026-06-16', atMin: OPEN, dir: 'long', qty: 1, entry: 5000, exits: [[1, 1]] }, { day: '2026-06-16', atMin: OPEN + 1, dir: 'long', qty: 1, entry: 5000, exits: [[1, -1]] }], { firstId: 930000000000 })
    render(<PatternsPanel snap={snapshotOf([[tied, 'tied.csv', A]], { flat: true }).snap} onFlatCheck={() => {}} />)
    expect(screen.getByTestId('pt-why-provisional').textContent).toMatch(/cannot rebuild with certainty.*nothing in the app can resolve it/)
    expect(screen.queryByTestId('pt-flat-check')).toBeNull()
    expect(screen.queryByTestId('pt-why-check')).toBeNull()
  })

  it('archived read-only history: still says it is archived, and explains the same way', () => {
    render(<PatternsPanel snap={snapshotOf([[TWO_DAY, 'perf.csv', A]], { history: { label: 'Eval 2', archived: true } }).snap} onFlatCheck={() => {}} />)
    expect(screen.getByRole('note', { name: /waiting for evidence/ })).toBeTruthy()
    expect(document.querySelector('.ex-warn').textContent).toMatch(/archived/)
  })

  it('without an onFlatCheck handler the reason is still explained (no dead button)', () => {
    render(<PatternsPanel snap={snapshotOf([[TWO_DAY, 'perf.csv', A]]).snap} />)
    expect(screen.getByTestId('pt-why-check')).toBeTruthy()
    expect(screen.queryByTestId('pt-flat-check')).toBeNull()
  })
  it('flat check unavailable: no dead button; the reason is said (signed out, sync off after a reset, loading, not asked here)', () => {
    const snap = snapshotOf([[TWO_DAY, 'perf.csv', A]]).snap
    // 2026-11-13: the check is answered in Review › Export boundaries (device answers), so a Journal still loading no longer blocks it
    for (const [reason, re] of [['signed-out', /^Sign in to answer/], ['sync-off', /Not asked after a reset of your trading data/], ['sync-paused', /could not confirm whether your trading data was reset\. Reload/]]) {
      render(<PatternsPanel snap={snap} onFlatCheck={() => {}} flatCheck={{ reason, liveKeys: new Set() }} />)
      expect(screen.queryByTestId('pt-flat-check')).toBeNull()
      expect(screen.getByTestId('pt-flat-unavailable').textContent).toMatch(re)
      cleanup()
    }
    render(<PatternsPanel snap={snap} onFlatCheck={() => {}} flatCheck={{ reason: null, liveKeys: new Set(), known: false }} />)
    expect(screen.queryByTestId('pt-flat-check')).toBeNull()
    expect(screen.getByTestId('pt-flat-unavailable').textContent).toMatch(/appear in Review once it has finished reading this history/)
    cleanup()
    // every question answered No / Not sure: said once, with the way to change it — never a button asking again
    render(<PatternsPanel snap={snap} onFlatCheck={() => {}} flatCheck={{ reason: null, liveKeys: new Set(), known: true }} />)
    expect(screen.queryByTestId('pt-flat-check')).toBeNull()
    expect(screen.getByTestId('pt-flat-unavailable').textContent).toMatch(/^You answered No or Not sure for these, so they stay unproven\. Review your answers$/)
    cleanup()
    const live = new Set(snap.accounts[0].list.map((t) => t.checkKey))
    render(<PatternsPanel snap={snap} onFlatCheck={() => {}} flatCheck={{ reason: null, liveKeys: live }} />)
    expect(screen.getByTestId('pt-flat-check').textContent).toBe('Answer export-boundary questions (27)')
    expect(screen.queryByTestId('pt-flat-unavailable')).toBeNull()
  })

  it('file edge: explained with its remedy (a wider export), never offered as a flat check', () => {
    const carried = buildCsv([{ day: '2026-06-15', atMin: 17 * 60 + 59, dir: 'long', qty: 1, entry: 5000, exits: [[1, 1]] }, ...day('2026-06-16', 3), ...day('2026-06-17', 2)], { firstId: 940000000000 })
    render(<PatternsPanel snap={snapshotOf([[carried, 'carried.csv', A]]).snap} onFlatCheck={() => {}} />)
    expect(screen.getByTestId('pt-why-edge').textContent).toMatch(/^4 round trips at a file edge the flat check cannot prove.*import an export that also covers the days around them/)
    expect(screen.getByTestId('pt-why-check').textContent).toMatch(/^2 round trips/)
    expect(screen.getByTestId('pt-flat-check').textContent).toBe('Answer export-boundary questions (2)')
  })

  it('two contracts: the button counts every round trip the export-boundary questions can prove', () => {
    const es = buildCsv([...day('2026-06-15', 2), ...day('2026-06-16', 2)], { firstId: 960000000000 })
    const z6 = buildCsv([...day('2026-06-15', 2), ...day('2026-06-16', 1)], { firstId: 961000000000, symbol: 'ESZ6' })
    const snap = snapshotOf([[es, 'es.csv', A], [z6, 'z6.csv', A]]).snap
    const live = new Set(snap.accounts[0].list.map((t) => t.checkKey))
    render(<PatternsPanel snap={snap} onFlatCheck={() => {}} flatCheck={{ reason: null, liveKeys: live }} />)
    expect(screen.getByTestId('pt-flat-check').textContent).toBe('Answer export-boundary questions (7)')
    expect(screen.queryByTestId('pt-flat-partial')).toBeNull()
  })

  it('shared fill ids (ineligible) only: "none can be counted", no flat check, no "awaiting"', () => {
    // statuses set on a real snapshot: a reconciled history with shared / unreadable ids cannot be built from synthetic rows
    const snap = snapshotOf([[buildCsv([...day('2026-06-15', 2), ...day('2026-06-16', 1)], { firstId: 950000000000 }), 'a.csv', A]]).snap
    const a = snap.accounts[0]
    const fake = { ...snap, accounts: [{ ...a, list: a.list.map((t) => ({ ...t, status: 'ineligible', checkKey: null })), coverage: { ...a.coverage, boundary: { ...a.coverage.boundary, check: 0, ineligible: 3 } } }] }
    render(<PatternsPanel snap={fake} onFlatCheck={() => {}} />)
    expect(screen.getByTestId('pt-why-ineligible').textContent).toMatch(/^3 round trips with fill ids that are unreadable or shared/)
    expect(screen.getByTestId('pt-evidence').querySelector('h3').textContent).toBe('3 imported round trips — none can be counted for patterns')
    expect(screen.getByTestId('pt-scope').textContent).toMatch(/none countable for patterns/)
    expect(screen.queryByTestId('pt-flat-check')).toBeNull()
  })

  it('two contracts under one label: two flat checks are named', () => {
    const es = buildCsv([...day('2026-06-15', 2), ...day('2026-06-16', 2)], { firstId: 960000000000 })
    const mes = buildCsv([...day('2026-06-15', 2), ...day('2026-06-16', 2)], { firstId: 961000000000, symbol: 'ESZ6' })
    render(<PatternsPanel snap={snapshotOf([[es, 'es.csv', A], [mes, 'mes.csv', A]]).snap} onFlatCheck={() => {}} />)
    expect(screen.getByTestId('pt-why-check').textContent).toMatch(/answer the export-boundary questions — the 2 flat checks \(one per contract and export period\)/)
  })
})
