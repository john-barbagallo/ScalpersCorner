// REVIEW DESK V3 — plan versus actual and the evidence line, from the existing models' outputs (synthetic rows shaped as
// execution/insights.js and review/executionSnapshot.js produce them). Nothing is estimated: no plan -> no R; a
// retrospective plan says so; after-fee R only with an approved fee estimate; a stop is "a distance only" unless the plan
// states a stop price.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { PlanPanel, evidenceOf } from './TradeFocus.jsx'

afterEach(cleanup)
const trip = { tripKey: 'k', symbol: 'MESZ26', direction: 'long', entryMs: Date.UTC(2026, 10, 2, 15), exitMs: Date.UTC(2026, 10, 2, 15, 6), entryAvg: (6000 + 2 * 6001) / 3, exitAvg: 6004.6666666667, maxPosition: 3 }
const plan = (over = {}) => ({ id: 'p1', method: 'pre-trade', capturedAt: trip.entryMs - 30 * 60000, root: 'MES', direction: 'long', baseline: { qty: 3, stop: { mode: 'points', value: 4 }, entry: null, riskCents: 6000 }, setup: 'Opening drive pullback', audit: [], ...over })
const r = (over = {}) => ({ status: 'ok', grossR: 1, grossCents: 6000, riskCents: 6000, stopPts: 4, retrospective: false, afterFee: { state: 'unavailable', why: 'no approved per-contract fee rate for this account and contract' }, ...over })
const m = { initialQty: 1, peakQty: 3 }

describe('Plan vs actual', () => {
  it('a pre-trade plan: gross R, planned risk as 1R, contracts planned vs peak, the stop as a distance only', () => {
    render(<PlanPanel row={{ plan: plan(), r: r(), m }} trip={trip} narrow={false} />)
    const p = screen.getByTestId('tf-plan')
    expect(screen.getByTestId('rv-plan-kind').textContent).toMatch(/^Pre-trade plan · saved .* ET, 30m before the entry$/)
    expect(screen.getByTestId('rv-r').textContent).toMatch(/\+1\.00R gross R/)
    expect(p.textContent).toMatch(/planned risk \$60\.00 \(1R\)/)
    expect(p.textContent).toMatch(/After-fee R: not available — no approved per-contract fee rate/)
    expect(p.textContent).toMatch(/4 point stop · a distance only: no stop price or stop order is recorded/)
    expect(p.textContent).toMatch(/first entry 1, added to 3/)
    expect(p.textContent).toMatch(/planned 3, largest position 3\./) // said in words; the squares are aria-hidden
    expect(p.querySelector('.rv-qty').getAttribute('aria-hidden')).toBe('true')
  })
  it('after-fee R only from an approved fee estimate; a retrospective plan is labelled as one', () => {
    render(<PlanPanel row={{ plan: plan({ method: 'retrospective' }), r: r({ retrospective: true, afterFee: { state: 'estimated', r: 0.91, feeCents: 540 } }), m }} trip={trip} narrow={false} />)
    expect(screen.getByTestId('rv-plan-kind').textContent).toMatch(/^Retrospective plan — recorded after the trade; its R is an estimate$/)
    expect(screen.getByTestId('tf-plan').textContent).toMatch(/\+0\.91R after estimated fees \(\$5\.40, your approved per-contract rate\)/)
  })
  it('a stated entry and stop price are compared with the actual average entry (bounded precision)', () => {
    render(<PlanPanel row={{ plan: plan({ baseline: { qty: 2, stop: { mode: 'price', value: 5996 }, entry: { price: 6000.25 }, riskCents: 4000 } }), r: r(), m }} trip={trip} narrow={false} />)
    const t = screen.getByTestId('tf-plan').textContent
    expect(t).toMatch(/planned 6,000\.25 · actual average 6,000\.6667 \(\+0\.4167 pt\)/)
    // the 1R distance is the R model's own (its basis named), never re-derived from the average entry
    expect(t).toMatch(/stop at 5,996\.00 · 4\.00 pt to the 1R stop, measured from the planned entry/)
    expect(screen.getByTestId('tf-plan').querySelector('.rv-qty__sq.over')).toBeTruthy() // peak 3 > planned 2
  })
  it('a plan whose R cannot be measured says why; no plan: no R, nothing estimated, the existing attach workflow offered', () => {
    render(<PlanPanel row={{ plan: plan(), r: { status: 'incomplete' }, m }} trip={trip} narrow={false} />)
    expect(screen.getByTestId('rv-r').textContent).toMatch(/^Incomplete position — no R/)
    cleanup()
    let asked = 0
    render(<PlanPanel row={{ plan: null }} trip={trip} narrow={false} candidates={1} onAttach={() => { asked++ }} />)
    expect(screen.getByTestId('rv-noplan').textContent).toMatch(/never estimated from your account size/)
    expect(screen.getByTestId('tf-plan').textContent).toMatch(/1 saved pre-trade plan could fit it/)
    screen.getByTestId('rv-attach-plan').click()
    expect(asked).toBe(1)
  })
  it('on a phone the panel is a disclosure whose summary still says the result', () => {
    render(<PlanPanel row={{ plan: plan(), r: r(), m }} trip={trip} narrow />)
    const d = screen.getByTestId('tf-plan')
    expect(d.tagName).toBe('DETAILS')
    expect(d.querySelector('summary').textContent).toMatch(/Plan vs actual· \+1\.00R gross/)
  })
})

describe('Evidence line', () => {
  const nt = (o = {}) => ({ spanOf: () => o.span ?? { key: 's' }, identityOf: () => o.ident ?? { level: 'fingerprint' }, disputeOf: () => o.dispute ?? null })
  it('keeps every status and provenance distinct', () => {
    expect(evidenceOf({ status: 'proven' }, { platform: undefined }, null)).toMatchObject({ level: 'ok', text: expect.stringMatching(/your imported files cover it \(not broker-verified\)/), source: expect.stringMatching(/^Tradovate Performance CSV/) })
    expect(evidenceOf({ status: 'owner' }, {}, null).text).toMatch(/owner-confirmed, not broker-verified/)
    expect(evidenceOf({ status: 'check' }, {}, null)).toMatchObject({ level: 'warn', text: expect.stringMatching(/waits for your export-boundary answer/) })
    expect(evidenceOf({ status: 'provisional' }, {}, null).level).toBe('bad')
    expect(evidenceOf({ status: 'edge' }, {}, null).level).toBe('warn')
    const n = evidenceOf({ status: 'proven' }, { platform: 'ninjatrader' }, nt())
    expect(n.text).toMatch(/NinjaTrader’s Position column \(source-stated, not broker-verified\)/)
    expect(n.identText).toBe('one export so far (source fingerprint)')
    expect(evidenceOf({ status: 'proven' }, { platform: 'ninjatrader' }, nt({ ident: { level: 'native-id' } })).identText).toBe('execution IDs seen in 2+ exports')
    expect(evidenceOf({ status: 'proven' }, { platform: 'ninjatrader' }, nt({ ident: { level: 'manual' } })).identText).toBe('identity reconciled by you')
    const disp = evidenceOf({ status: 'proven' }, { platform: 'ninjatrader' }, nt({ dispute: { fileName: 'nt-rev.csv' } }))
    expect(disp).toMatchObject({ level: 'bad', text: expect.stringMatching(/Disputed: a newer export \(nt-rev\.csv\)/) })
  })
})

describe('Plan vs actual — link and edit caveats (financial review H2)', () => {
  it('a plan re-identified after a later import shows no R until the trader confirms it', () => {
    render(<PlanPanel row={{ plan: plan(), r: r({ grossR: 2 }), m, linkState: 'reimported' }} trip={trip} narrow={false} />)
    expect(screen.getByTestId('rv-plan-relinked').textContent).toMatch(/R is not counted until you confirm it is the same trade/)
    expect(screen.getByTestId('rv-r').textContent).toMatch(/^R not counted: waiting for your confirmation/)
    expect(screen.getByTestId('tf-plan').textContent).not.toMatch(/\+2\.00R/)
  })
  it('a plan edited after the trade began, or corrected with a reason, says so', () => {
    render(<PlanPanel row={{ plan: plan(), r: r(), m, editedAfter: true }} trip={trip} narrow={false} />)
    expect(screen.getByTestId('rv-plan-edited').textContent).toMatch(/Edited after the trade began — R uses the plan as first saved/)
    cleanup()
    render(<PlanPanel row={{ plan: plan({ audit: [{ kind: 'captured' }, { kind: 'corrected', reason: 'typo' }] }), r: r(), m }} trip={trip} narrow={false} />)
    expect(screen.getByTestId('rv-plan-edited').textContent).toMatch(/Corrected with a reason/)
  })
  it('points keep the contract precision (NG ticks never print 0.00)', async () => {
    const { fmtPts } = await import('./TradeFocus.jsx')
    expect(fmtPts('NGZ6', 3.125 - 3.12)).toBe('0.005')
    expect(fmtPts('ES', -1e-12, { sign: true })).toBe('0.00')
    expect(fmtPts('ES', 0.41666, { sign: true, extra: 2 })).toBe('+0.4167')
    expect(fmtPts('ES', 4, { sign: true, extra: 2, trim: true })).toBe('+4.00')
    expect(fmtPts('ES', 7 / 3, { sign: true, extra: 2, trim: true })).toBe('+2.3333')
  })
})
