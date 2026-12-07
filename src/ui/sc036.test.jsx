// SC-036 (SC-R3): wording that stated more than the data. Each sentence now follows the state it describes. SYNTHETIC.
//   * Findings, nothing to show: "every pattern did as well or better" was said even when a checked pattern sat lower
//     here (it only failed to repeat) — the audit's -$1,000 vs +$1,000 case;
//   * a trade with no earlier closed trade was called "the first trade of the day", also for later trades and for
//     trades entered in the same second as another (order unproven);
//   * the Performance footer named Tradovate for every platform.
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { emptyFindingsText } from './review/FindingsDesk.jsx'
import { tapeModel, placeInDayText } from './terminal/SessionTape.jsx'
import { PERF_SOURCE_TEXT } from './review/PerformanceSection.jsx'

afterEach(cleanup)

const T = (hh, mm, ss = 0) => Date.UTC(2026, 2, 9, hh + 4, mm, ss)
const row = (k, eh, em, xh, xm, g, extra = {}) => ({ tripKey: k, status: 'proven', day: '2026-03-09', entryMs: T(eh, em), exitMs: T(xh, xm), symbol: 'ESM6', direction: 'long', qty: 1, entryAvg: 5800, exitAvg: 5800 + g / 5000, grossCents: g, ...extra })
const block = (list) => ({ account: 'Sim A', list, days: [] })
const text = (node) => { const { container } = render(<p>{node}</p>); return container.textContent }

describe('SC-036: Findings says what it checked when nothing stands out', () => {
  const base = { complete: 40, uncertain: 0, insufficient: [] }
  it('a checked pattern that sat lower but did not repeat is said — never "every pattern did as well or better"', () => {
    const t = text(emptyFindingsText({ ...base, checked: [{ key: 'a', notRepeated: true, group: { avgCents: -100000 }, rest: { avgCents: 100000 } }, { key: 'b' }] }, 30))
    expect(t).not.toMatch(/did as well as, or better than/)
    expect(t).toMatch(/1 pattern sat lower here but did not hold in both your older and newer trades/)
    expect(t).toMatch(/Also checked/)
  })
  it('when every checked pattern really did as well or better, it says so', () => {
    expect(text(emptyFindingsText({ ...base, checked: [{ key: 'b' }] }, 30))).toMatch(/every pattern with enough evidence did as well as, or better than, the rest/)
  })
  it('too few trades: unchanged', () => {
    expect(text(emptyFindingsText({ ...base, complete: 8, checked: [] }, 30))).toMatch(/^Not enough evidence for a finding yet: 8 counted trades/)
  })
})

describe('SC-036: a trade’s place in the day is said only when it is known', () => {
  it('the first entry of the day is the first trade; a later trade with no earlier close is not', () => {
    const m = tapeModel(block([row('a', 10, 0, 10, 30, -5000), row('b', 10, 5, 10, 10, 2500)]), '2026-03-09')
    expect(placeInDayText(m.trips[0])).toBe('The first trade of the day on this account.')
    expect(placeInDayText(m.trips[1])).toBe('No earlier trade of the day had closed when this one was entered.')
  })
  it('two entries in the same second: which came first is not known', () => {
    const m = tapeModel(block([row('a', 10, 0, 10, 30, -5000), row('b', 10, 0, 10, 10, 2500)]), '2026-03-09')
    for (const t of m.trips) expect(placeInDayText(t)).toBe('Entered in the same second as another trade: which came first is not known.')
  })
  it('a trade after a not-counted (provisional) trade is not called first either', () => {
    const m = tapeModel(block([row('p', 10, 0, 10, 2, 100, { status: 'provisional' }), row('c', 10, 5, 10, 8, 500)]), '2026-03-09')
    expect(placeInDayText(m.trips[1])).toBe('No earlier trade of the day had closed when this one was entered, or a not-counted trade comes before it.')
  })
})

describe('SC-036: the Performance footer names no single platform', () => {
  it('the trade files you imported, of any supported platform', () => {
    expect(PERF_SOURCE_TEXT).not.toMatch(/Tradovate/)
    expect(PERF_SOURCE_TEXT).toMatch(/^Source: the trade files you imported/)
  })
})
