// Provenance disclosure of the Insights figures (review ruling 2026-10-26). SYNTHETIC records.
import { describe, it, expect } from 'vitest'
import { sourceMix, sourceMixText } from './sourceMix.js'

describe('sourceMix', () => {
  const recs = [
    { source: 'manual-entry' }, { source: 'manual-entry' },
    { inputsSnapshot: { provenanceVersion: 3 } }, { strategy: 'ORB' },
    { source: 'tradovate-roundtrip', accountId: 1, attribution: 'fill' }, { source: 'tradovate-fill' },
    { source: 'tradovate-csv' }, null,
  ]
  it('counts each kind of record', () => {
    expect(sourceMix(recs)).toEqual({ manual: 2, logged: 2, broker: 2, csv: 1, total: 7 })
  })
  it('says manual trades are typed by the trader and not broker-verified', () => {
    const t = sourceMixText(sourceMix(recs.slice(0, 3)))
    expect(t).toBe('Counted here: 2 manual trades you entered (prices, size and outcome as you typed them — not broker-verified) · 1 Log trade outcome you recorded.')
    expect(sourceMixText(sourceMix([]))).toBeNull()
  })
})
