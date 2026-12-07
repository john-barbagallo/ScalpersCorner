// Account panel with per-account round trips (fill-pairing repair): account labels, unverified marks, the older-server
// warning and the held-trips note that names the overlapping journal entry. SYNTHETIC data.
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import AccountPanel from './AccountPanel.jsx'

afterEach(cleanup)
const now = new Date().toISOString()
const snapshot = { connected: true, asOf: now, accounts: [{ id: 11, name: 'TPT-EVAL', archived: false }], balances: [{ accountId: 11, amount: 50000 }], positions: [] }
const trip = (o) => ({ tripKey: o.tripKey, fillIds: o.fillIds, instrument: 'MESZ6', direction: 'long', qty: 1, entryTs: now, exitTs: now, entryAvg: 5000, exitAvg: 5010, grossPnl: 50, commission: 2.48, realizedPnl: 47.52, stop: { hasStop: false }, proposedR: null, ...o })
const panel = (fills, journal = []) => render(<AccountPanel snapshot={snapshot} fills={fills} journal={journal} status={snapshot} onRefresh={async () => {}} onConfirmRoundTrip={async () => {}} tagSuggestions={[]} />).container

describe('Account panel — per-account round trips', () => {
  it('labels each trip with its account, or as not verified / may be mis-paired', () => {
    const c = panel({ version: 2, connected: true, asOf: now, openPositions: [], unattributedFills: [], roundTrips: [
      trip({ tripKey: 'a', fillIds: [1, 2], accountId: 11, attribution: 'order-join' }),
      trip({ tripKey: 'b', fillIds: [3, 4], accountId: null, attribution: 'unattributed' }),
      trip({ tripKey: 'c', fillIds: [5, 6], accountId: 11, attribution: 'unverified' }),
    ] })
    const text = c.textContent
    expect(text).toMatch(/account TPT-EVAL/)
    expect(text).toMatch(/account not verified/)
    expect(text).toMatch(/may be mis-paired/)
  })
  it('an older-server response is marked not verified', () => {
    expect(panel({ connected: true, asOf: now, openPosition: null, roundTrips: [trip({ tripKey: 'a', fillIds: [1, 2] })] }).textContent).toMatch(/Not verified: these round trips come from an older server/)
  })
  it('trips held back because their fills are in a journal entry name that entry and the 30-day window', () => {
    const c = panel({ version: 2, connected: true, asOf: now, openPositions: [], unattributedFills: [], roundTrips: [trip({ tripKey: '42:1:3', fillIds: [1, 3], accountId: 11, attribution: 'order-join' })] },
      [{ importedTripKey: '42:1:4', importedFillIds: [1, 2, 3, 4] }])
    expect(c.textContent).toMatch(/One derived trip is not offered: some of its fills are already in a confirmed journal entry \(42:1:4\)/)
    expect(c.textContent).toMatch(/within the last 30 days/)
  })
})

describe('Account panel — every draft withheld after a reset (UX L-c, 3b710a8 review)', () => {
  const sealedReset = { generation: 1, state: 'done', cutoffAt: now, heldUntil: now, filtered: 0, boundaryBasis: 'broker-read', boundaryVerified: true, sealSession: null, positionMismatch: 1, withheld: 2, withheldAll: true, positionsCheck: 'checked', unresolvedCount: 0, unresolved: [], quarantinedCount: 0, quarantined: [] }
  it('the empty queue says round trips are not offered while the broker position does not match', () => {
    const c = panel({ connected: true, asOf: now, openPosition: null, roundTrips: [], reset: sealedReset })
    expect(c.textContent).toMatch(/No round trips are offered while the broker position does not match \(see above\) — enter your trades by hand\./)
    expect(c.textContent).not.toMatch(/No new completed round trips to confirm/)
  })
  it('without a mismatch the empty queue line is unchanged', () => {
    const c = panel({ connected: true, asOf: now, openPosition: null, roundTrips: [], reset: { ...sealedReset, positionMismatch: 0, withheld: 0, withheldAll: false } })
    expect(c.textContent).toMatch(/No new completed round trips to confirm\./)
  })
})
