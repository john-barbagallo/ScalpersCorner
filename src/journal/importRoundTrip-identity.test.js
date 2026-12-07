// importRoundTrip stores the trip's broker account identity on the journal entry (fill-pairing repair). No network.
import { describe, it, expect, vi } from 'vitest'

const added = []
vi.mock('../firebase.js', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  collection: (...p) => ({ path: p.slice(1).join('/') }), doc: vi.fn(), updateDoc: vi.fn(), deleteDoc: vi.fn(), onSnapshot: vi.fn(), query: vi.fn(), orderBy: vi.fn(), runTransaction: vi.fn(),
  serverTimestamp: () => 'TS', addDoc: async (col, data) => { added.push(data) },
}))
const { importRoundTrip } = await import('./firestore.js')

const draft = (o) => ({ tripKey: '42:1:3', fillIds: [1, 3], instrument: 'MESZ6', direction: 'long', qty: 1, exitTs: '2026-10-16T14:05:00Z', entryAvg: 5000, exitAvg: 5010, grossPnl: 50, commission: 2.48, realizedPnl: 47.52, stop: { hasStop: false }, proposedR: null, ...o })

describe('importRoundTrip — account identity', () => {
  it('a verified trip keeps its account id and attribution', async () => {
    await importRoundTrip('u1', draft({ accountId: 11, attribution: 'order-join' }), { setupTag: '', resultR: null })
    expect(added.at(-1)).toMatchObject({ accountId: 11, attribution: 'order-join', importedFillIds: [1, 3] })
  })
  it('a trip the server could not attribute keeps the server’s label, never a guessed account', async () => {
    await importRoundTrip('u1', draft({ attribution: 'unattributed' }), { setupTag: '', resultR: null })
    expect(added.at(-1)).toMatchObject({ accountId: null, attribution: 'unattributed' })
  })
  it('a trip from the OLDER server (no attribution at all) is stored as legacy-unchecked', async () => {
    await importRoundTrip('u1', draft({}), { setupTag: '', resultR: null })
    expect(added.at(-1)).toMatchObject({ accountId: null, attribution: 'legacy-unchecked' })
  })
})
