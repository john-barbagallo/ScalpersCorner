// Insights › Execution and the fee selector: estimates are labelled, a broker period is not denied, and the snapshot's own
// figures stay actual-only. SYNTHETIC data only.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import ExecutionPanel from './ExecutionPanel.jsx'
import { emptyState, addImport, setFeeRates, setBrokerSummaries } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { parsePerformanceCsv } from '../review/performance.js'
import { sha256Hex } from '../review/sha256.js'
import { journalCandidates } from '../review/journalCandidates.js'
import { executionSnapshot } from '../review/executionSnapshot.js'
import { buildManualRate } from '../review/feeRates.js'
import { feeCsv, longTrip } from '../test/fixtures/feeSynthetic.js'

afterEach(cleanup)
const D1 = '2026-05-04', D2 = '2026-05-05'
const AT = '2026-05-07T12:00:00.000Z'
const base = () => {
  const text = feeCsv([longTrip({ qty: 4, pts: 2, day: D1 }), longTrip({ qty: 2, pts: 1, day: D2 })]) // +400, +100
  const meta = { importId: sha256Hex(text), fileName: 'a.csv', accountLabel: 'Sim A', timeZone: 'America/New_York' }
  return addImport(emptyState(), parsePerformanceCsv(text, meta), meta).state
}
const snap = (s) => { const lab = deriveLab(s); return executionSnapshot(lab, s, journalCandidates(lab, { lotImports: s.lotImports, imports: s.imports }), { summaries: s.brokerSummaries || [] }) }
const rate = () => buildManualRate({ account: 'Sim A', root: 'ES', rate: { num: 500, den: 1 }, id: 'fr-000000000001', approvedAt: AT })
const body = () => document.body.textContent.replace(/\s+/g, ' ')

describe('Insights › Execution', () => {
  it('no source: Net P&L is not known, as before', () => {
    render(<ExecutionPanel snap={snap(base())} />)
    expect(body()).toMatch(/Net P&LNot known/)
    expect(body()).not.toMatch(/Estimated/)
  })
  it('a rate: Estimated net P&L, with the rate and who set it; day rows say estimated', () => {
    render(<ExecutionPanel snap={snap(setFeeRates(base(), [rate()]))} />)
    expect(screen.getByText('Estimated net P&L')).toBeTruthy()
    expect(body()).toMatch(/\$30\.00 estimated fees \(ES \$5\.0000, set by you per contract round trip\)/)
    expect(body()).toMatch(/Estimated net \+\$380\.00 after \$20\.00 estimated fees/)
    expect(body()).not.toMatch(/Fees not entered/)
  })
  // 2026-11-13 acceptance: a ONE-day broker summary is that day's fee (review/dayNet.js — the same rule as Today and the Journal)
  it('a one-day broker summary gives the day net, labelled user-supplied, never "not entered"', () => {
    const s = setBrokerSummaries(base(), [{ id: 'bs-000000000001', account: 'Sim A', from: D1, to: D1, rows: null, grossCents: 40000, feesCents: 2000, netCents: null, winners: null, losers: null, note: '', enteredAt: AT }])
    render(<ExecutionPanel snap={snap(setFeeRates(s, [rate()]))} />)
    expect(body()).toMatch(/after \$20\.00 fees from your broker summary for this day \(user-supplied\)/)
    expect(body()).not.toMatch(/Fees not entered/)
    expect(screen.getByText('Net P&L, part estimated')).toBeTruthy()
  })
  it('renders from a snapshot that went through the bridge JSON', () => {
    render(<ExecutionPanel snap={JSON.parse(JSON.stringify(snap(setFeeRates(base(), [rate()]))))} />)
    expect(screen.getByText('Estimated net P&L')).toBeTruthy()
  })
  it('an older snapshot without a ledger still renders', () => {
    const x = snap(base())
    delete x.accounts[0].feeLedger
    render(<ExecutionPanel snap={x} />)
    expect(body()).toMatch(/Net P&LNot known/)
  })
})
