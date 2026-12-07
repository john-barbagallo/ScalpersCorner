// S6: the per-trade-date counts the Lab hands the Session Check's completed-session review (labBridge) — counts only,
// computed from the SYNTHETIC fixture CSV and checked against the Lab's own trips.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { getLabDayCounts } from './labBridge.js'
import { SYNTHETIC_CSV, importText } from '../../test/fixtures/review/fixtures.js'
import { emptyState } from '../../review/store.js'
import { deriveLab } from '../../review/index.js'
import { journalCandidates } from '../../review/journalCandidates.js'
import { builder, csvOf, labOf } from '../../test/fixtures/review/perfFixtures.js'
import { rootOfContract } from '../../instruments/registry.js'

afterEach(() => cleanup())

const state = importText(emptyState(), SYNTHETIC_CSV).state
const lab = deriveLab(state)

async function importFixture() {
  render(<TradeReviewLab defaultOpen />)
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([SYNTHETIC_CSV], 'Performance.csv', { type: 'text/csv' })] } })
  await waitFor(() => expect(getLabDayCounts()).not.toBeNull())
}

describe('Lab -> Session Check day counts (S6)', () => {
  it('per exit trade date: settled trips, gross losers, break-even, provisional, trips not proven complete; no fees entered yet', async () => {
    await importFixture()
    const got = getLabDayCounts()
    const proven = new Set(journalCandidates(lab, { lotImports: state.lotImports, imports: state.imports }).candidates.map((c) => c.tripKey))
    const want = {}
    for (const t of lab.trips) {
      const d = want[t.tradingDay] || (want[t.tradingDay] = { trades: 0, losersGross: 0, provisional: 0, accounts: 1, breakEvenGross: 0, unproven: 0, feesEntered: 0, winnersGross: 0, grossCents: 0, rows: 0, byAccount: {}, byRoot: {}, ownerConfirmed: 0 })
      if (t.provisional) { d.provisional++; continue }
      d.trades++
      d.rows += t.lotUids.length // V1.8: the export rows behind the round trips
      d.byAccount[t.accountLabel] = (d.byAccount[t.accountLabel] || 0) + 1
      d.byRoot[rootOfContract(t.symbol) || '?'] = (d.byRoot[rootOfContract(t.symbol) || '?'] || 0) + 1 // V3.2
      if (t.grossCents < 0) d.losersGross++
      if (t.grossCents === 0) d.breakEvenGross++
      if (t.grossCents > 0) d.winnersGross++
      d.grossCents += t.grossCents
      if (!proven.has(t.tripKey)) d.unproven++
    }
    // 2026-11-12: each row also carries the date's fee resolution (tradeDateFees.js) — no fee, no rate here: unknown, never $0
    expect(Object.fromEntries(Object.entries(got).map(([d, { fee: _f, ...r }]) => [d, r]))).toEqual(want)
    expect(Object.values(got).every((r) => r.fee && r.fee.state === 'unknown' && r.fee.suppliedFeesCents === null && r.fee.estimatedFeesCents === null)).toBe(true)
    // the first and last trading days of a single export are its edges: not proven by the file alone
    const days = Object.keys(want).sort()
    expect(got[days[0]].unproven + got[days[days.length - 1]].unproven).toBeGreaterThan(0)
    // counts, the one per-day gross figure and (V1.8) the export row count and the owner's labels with their round-trip
    // counts only: nothing else crosses the bridge (no prices, fills, per-trade money)
    for (const row of Object.values(got)) expect(Object.keys(row).sort()).toEqual(['accounts', 'breakEvenGross', 'byAccount', 'byRoot', 'fee', 'feesEntered', 'grossCents', 'losersGross', 'ownerConfirmed', 'provisional', 'rows', 'trades', 'unproven', 'winnersGross'])
    // 2026-11-12 fee: per-date / per-label DAY totals and a rate's text only — never a price, fill or per-trade figure
    for (const row of Object.values(got)) {
      expect(Object.keys(row.fee).sort()).toEqual(['accounts', 'day', 'estimatedFeesCents', 'grossCents', 'state', 'suppliedFeesCents'])
      for (const a of row.fee.accounts) expect(Object.keys(a).filter((k) => !['period', 'rates'].includes(k)).sort()).toEqual(['account', 'feesCents', 'grossCents', 'reason', 'source', 'state', 'summaryFeesCents', 'typedFeesCents'])
    }
    for (const row of Object.values(got)) expect(row.rows).toBeGreaterThanOrEqual(row.trades)
  })

  it('entering a day’s fees in the Lab marks that day feesEntered: 1', async () => {
    await importFixture()
    fireEvent.click(screen.getByRole('tab', { name: /^Daily review/ }))
    const box = screen.getAllByLabelText(/^Fees for /)[0]
    const day = box.getAttribute('aria-label').replace(/^Fees for /, '')
    fireEvent.change(box, { target: { value: '4.50' } })
    fireEvent.blur(box)
    await waitFor(() => expect(getLabDayCounts()[day].feesEntered).toBe(1))
  })
})

// EOD CSV review (2026-10-22): the day's winners / losers before fees and gross P&L, from a SYNTHETIC export with
// partial fills, a reversal and a position left open — all through the real parser + FIFO reconstruction.
describe('Lab -> Session Check day counts (EOD review)', () => {
  async function importRows(rows) {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([csvOf(rows)], 'Performance.csv', { type: 'text/csv' })] } })
    await waitFor(() => expect(getLabDayCounts()).not.toBeNull())
    return getLabDayCounts()
  }

  it('eight round trips with two gross losers: 6 won, 2 lost, gross P&L before fees', async () => {
    const b = builder()
    const rows = []
    // 6 winners of +2 points and 2 losers of -1 point (ES, $50/point): +600 - 100 = +$500
    for (let i = 0; i < 8; i++) rows.push(b.trade({ day: '03/04/2026', entry: `10:${String(10 + 3 * i).padStart(2, '0')}:00`, exit: `10:${String(11 + 3 * i).padStart(2, '0')}:00`, px: 5000, out: i === 2 || i === 5 ? 4999 : 5002 }))
    // a later, separate day keeps 03/04 away from the export's last-day edge
    rows.push(b.trade({ day: '03/05/2026', entry: '10:00:00', exit: '10:01:00', px: 5000, out: 5001 }))
    const got = await importRows(rows)
    expect(got['2026-03-04']).toMatchObject({ trades: 8, winnersGross: 6, losersGross: 2, breakEvenGross: 0, provisional: 0, grossCents: 50000 })
  })

  it('partial fills and a reversal: counted as round trips, sums agree with the Lab', async () => {
    const b = builder(920000000000)
    const rows = [
      // one round trip: buy 2 (one fill), sold in two partial fills
      b.lot({ buyId: '920000000901', sellId: '920000000902', qty: 1, buyPx: 5000, sellPx: 5003, buyTs: '03/04/2026 10:00:00', sellTs: '03/04/2026 10:02:00' }),
      b.lot({ buyId: '920000000901', sellId: '920000000903', qty: 1, buyPx: 5000, sellPx: 4998, buyTs: '03/04/2026 10:00:00', sellTs: '03/04/2026 10:04:00' }),
      // reversal: long 1, then one sell of 2 closes it and opens a short, bought back later
      b.lot({ buyId: '920000000904', sellId: '920000000905', qty: 1, buyPx: 5000, sellPx: 5001, buyTs: '03/04/2026 10:10:00', sellTs: '03/04/2026 10:12:00' }),
      b.lot({ buyId: '920000000906', sellId: '920000000905', qty: 1, buyPx: 5004, sellPx: 5001, buyTs: '03/04/2026 10:15:00', sellTs: '03/04/2026 10:12:00' }),
      b.trade({ day: '03/05/2026', entry: '10:00:00', exit: '10:01:00', px: 5000, out: 5001 }),
    ]
    const got = await importRows(rows)
    const { lab } = labOf(rows, { accountLabel: 'Eval A', timeZone: 'America/New_York' })
    const day = lab.trips.filter((t) => t.tradingDay === '2026-03-04')
    const settled = day.filter((t) => !t.provisional)
    const r = got['2026-03-04']
    expect(r.trades).toBe(settled.length)
    expect(r.provisional).toBe(day.length - settled.length)
    expect(r.winnersGross + r.losersGross + r.breakEvenGross).toBe(r.trades)
    expect(r.grossCents).toBe(settled.reduce((n, t) => n + t.grossCents, 0))
    // the partial exits are ONE round trip (2 contracts: +3 and -2 points = +$50) and the reversal is TWO (long +1 point
    // = +$50, then short -3 points = -$150) — never one per CSV row: 3 round trips, 2 won, 1 lost, -$50 gross
    expect(r).toMatchObject({ trades: 3, winnersGross: 2, losersGross: 1, breakEvenGross: 0, provisional: 0, grossCents: -5000 })
  })
})
