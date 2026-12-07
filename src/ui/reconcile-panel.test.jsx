// Broker reconcile line in the Account panel: a missing journal P&L withholds the comparison (never a silent $0).
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import AccountPanel from './AccountPanel.jsx'

afterEach(cleanup)
const now = new Date().toISOString()
const snapshot = { connected: true, asOf: now, accounts: [{ id: 11, name: 'SIM', archived: false }], balances: [{ accountId: 11, amount: 50000, realizedPnL: 160 }], positions: [] }
const fills = { connected: true, asOf: now, fills: [], openPosition: null, roundTrips: [] }
const entry = (pnl) => ({ id: String(Math.random()), ts: now, outcomeRecorded: true, outcome: { pnl, resultR: null } })
const panel = (journal) => render(<AccountPanel snapshot={snapshot} fills={fills} journal={journal} status={snapshot} onRefresh={async () => {}} onConfirmRoundTrip={async () => {}} tagSuggestions={[]} />)

describe('Account panel — reconcile with a missing P&L', () => {
  it('withholds the comparison and says how many trades have no P&L', () => {
    panel([entry(100), entry(null)])
    const r = document.querySelector('.acct-recon')
    expect(r.className).toMatch(/acct-recon--incomplete/)
    expect(r.textContent.replace(/\s+/g, ' ')).toMatch(/Reconcile \(today\): withheld\. One of today’s recorded trades has no P&L, so the journal total is incomplete/)
    expect(r.textContent).not.toMatch(/likely unconfirmed trips|matches the account|Δ/)
  })
  it('when no trade has a P&L yet it says so (never "journal $0")', () => {
    panel([entry(null)])
    const r = document.querySelector('.acct-recon')
    expect(r.textContent).toMatch(/no trade in the journal has a P&L yet today/)
    expect(r.textContent).not.toMatch(/journal \+?\$0/)
  })
  it('with every P&L present (including a genuine $0) the comparison is shown as before', () => {
    panel([entry(100), entry(0)])
    const r = document.querySelector('.acct-recon')
    expect(r.className).toMatch(/acct-recon--diverged/)
    expect(r.textContent).toMatch(/likely unconfirmed trips/)
  })
})
