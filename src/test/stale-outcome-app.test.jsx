// The cockpit hands the outcome form's base to the journal store, so the write can refuse a stale form. SYNTHETIC data.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, waitFor, cleanup } from '@testing-library/react'
import { goJournal } from './nav.js'

const calls = []
const entry = {
  id: 'r1', ts: '2026-10-14T14:41:00.000Z', schemaVersion: 2, source: 'tradovate-roundtrip', importedTripKey: 'k', instrument: 'MESZ6', direction: 'long',
  strategy: 'round-trip: MESZ6', grade: 'none', roundTrip: { grossPnl: 45, commission: 2.48 },
  outcome: { resultR: 0.85, pnl: 42.52, ruleAdherence: true, notes: '', tags: [], rSource: 'inferred' }, outcomeRecorded: true,
}
vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([entry]); return () => {} },
  logTrade: async () => {}, deleteEntry: async () => {}, importRoundTrip: async () => {},
  recordOutcome: async (...args) => { calls.push(args) },
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({ fetchAccountSnapshot: async () => ({ connected: false }), fetchAccountFills: async () => ({ connected: false }) }))
const { default: App } = await import('../App.jsx')

beforeEach(() => { calls.length = 0; Element.prototype.scrollIntoView = vi.fn() })
afterEach(cleanup)

describe('App -> recordOutcome', () => {
  it('passes the stored outcome the form opened on as the expected base (5th argument)', async () => {
    render(<App auth={{ user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }} />)
    goJournal('entries')
    fireEvent.click(document.querySelector('#journal-panel-entries .jr__head'))
    fireEvent.change(within(document.querySelector('.jr-outcome')).getByLabelText('Notes'), { target: { value: 'reviewed' } })
    fireEvent.click(within(document.querySelector('.jr-outcome')).getByRole('button', { name: 'Update outcome' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    const [uid, id, outcome, prev, opts] = calls[0]
    expect([uid, id]).toEqual(['u1', 'r1'])
    expect(prev).toBe(entry.outcome)
    expect(opts).toEqual({ expected: { outcomeRecorded: true, outcome: entry.outcome } })
    expect(outcome.notes).toBe('reviewed')
  })
})
