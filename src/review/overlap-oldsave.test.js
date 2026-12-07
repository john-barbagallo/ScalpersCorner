// A history saved by a build WITHOUT the overlap check must still open, as refused, with everything in it. The old save is really built by
// the pipeline with the check switched off, not faked by editing a new file's summary. SYNTHETIC only.
import { describe, it, expect, vi } from 'vitest'
import { feeRow, feeCsv } from '../test/fixtures/feeSynthetic.js'

const D = '2026-05-04'
const row = (buy, sell, bp, sp, at, out) => feeRow({ sym: 'ESM6', buy, sell, qty: 1, bp, sp, day: D, at, out })
const FILE_A = [row('101', '201', 5000, 5002, '10:00:00', '10:02:00'), row('102', '202', 5001, 5001.5, '10:01:00', '10:03:00')]
const FILE_B = [row('101', '202', 5000, 5001.5, '10:00:00', '10:03:00'), row('102', '201', 5001, 5002, '10:01:00', '10:02:00')]
const META = { archiveId: 'th-' + 'c'.repeat(32), revision: 1, savedAt: '2026-05-07T12:00:00.000Z', commit: 'older-build' }

async function build() {
  const { parsePerformanceCsv } = await import('./performance.js')
  const { emptyState, addImport, setDecisions } = await import('./store.js')
  const { sha256Hex } = await import('./sha256.js')
  const { annotateTrip } = await import('./ideas.js')
  const { deriveLab } = await import('./index.js')
  const imp = (s, rows, fileName) => {
    const text = feeCsv(rows)
    const meta = { importId: sha256Hex(text), fileName, accountLabel: 'Sim A', timeZone: 'America/New_York' }
    return addImport(s, parsePerformanceCsv(text, meta), meta).state
  }
  const one = imp(emptyState(), FILE_A, 'a.csv')
  const key = deriveLab(one).trips[0].tripKey
  const noted = setDecisions(one, annotateTrip(one.decisions, key, { stopMoved: 'no' }).decisions)
  return imp(noted, FILE_B, 'b.csv')
}

describe('a save from before the overlap check', () => {
  it('opens as refused, nothing lost; forged judgments stay refused', async () => {
    // the older build: no check at all
    vi.resetModules()
    vi.doMock('./fillPairing.js', () => ({ pairingCheck: () => null, pairingWarning: () => null, contradictedStreams: () => new Set(), pairingNoteFor: () => null }))
    const old = await import('./archive.js')
    const oldState = await build()
    const saved = old.prepareArchive(oldState, META, {})
    expect(saved.error).toBeFalsy()
    const oldFile = JSON.parse(saved.text)
    expect(oldFile.manifest.reconciled).toBe(true) // the older build called it reconciled, at $250

    // this build
    vi.doUnmock('./fillPairing.js')
    vi.resetModules()
    const { parseArchive } = await import('./archive.js')
    const { deriveLab } = await import('./index.js')
    const r = parseArchive(saved.text)
    expect(r.error).toBeFalsy()
    expect(r.restored.manifest.reconciled).toBe(false)
    expect(Object.keys(r.restored.state.lots)).toHaveLength(4)
    expect(r.restored.state.decisions).toEqual(oldState.decisions)
    const lab = deriveLab(r.restored.state)
    expect(lab.analytics).toBeNull()
    expect(lab.recon.checks.find((c) => c.id === 'fill-pairing').status).toBe('fail')
  })
})
