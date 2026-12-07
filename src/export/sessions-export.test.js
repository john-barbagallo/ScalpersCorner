// "Export all data" carries the session documents (v3); the reset's backup envelope stays v2 (journal / shadow / fills).
import { describe, it, expect } from 'vitest'
import { buildExport, verifyExport, deserializeExport, EXPORT_SCHEMA_VERSION, EXPORT_SCHEMA_VERSION_SESSIONS } from './serialize.js'

const ts = { seconds: 1761600000, nanoseconds: 5 }
const session = { id: '2026-10-20', data: { tradeDate: '2026-10-20', source: 'session-declaration', sessionVersion: 1, createdAt: ts, updatedAt: ts, plan: null, declaration: { status: 'complete', trades: 2, losses: 1, grossCents: null, feesCents: null, netCents: -500, netDerived: false, basis: 'manual', fromCsv: [], revision: 1, confirmedAt: ts }, csvEvidence: null, journalAtConfirm: null, discrepancies: [] } }

describe('sessions in the export', () => {
  it('v3 with sessions, verified against the source counts, lossless round trip', () => {
    const exp = buildExport({ journal: [], shadow: [], fills: [], sessions: [session] }, { exportedAt: '2026-10-27T00:00:00Z', appCommit: 'test' })
    expect(exp.exportSchemaVersion).toBe(EXPORT_SCHEMA_VERSION_SESSIONS)
    expect(exp.collections.sessions).toMatchObject({ path: 'users/{uid}/sessions', count: 1 })
    expect(verifyExport(exp, { journal: 0, shadow: 0, fills: 0, sessions: 1 }).ok).toBe(true)
    expect(verifyExport(exp, { journal: 0, shadow: 0, fills: 0, sessions: 2 }).ok).toBe(false)
    const back = deserializeExport(JSON.parse(JSON.stringify(exp)), (s, n) => ({ seconds: s, nanoseconds: n }))
    expect(back.sessions[0]).toEqual({ id: '2026-10-20', data: session.data })
  })
  it('without sessions (the reset backup) the envelope is unchanged: v2, three stores', () => {
    const exp = buildExport({ journal: [], shadow: [], fills: [] }, { exportedAt: '2026-10-27T00:00:00Z' })
    expect(exp.exportSchemaVersion).toBe(EXPORT_SCHEMA_VERSION)
    expect(Object.keys(exp.collections)).toEqual(['journal', 'shadow', 'fills'])
  })
})
