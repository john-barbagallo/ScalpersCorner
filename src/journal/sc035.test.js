// SC-035 (SC-R3): ONE fold for a setup name everywhere figures are grouped by it — trimmed, inner spaces collapsed, letter
// case ignored (ORB, orb and " Orb " are one setup; the first spelling seen is shown) — and a setup is refused at the
// length it is stored at (40 characters, shadow/schema.js MAX_TAG_LEN) instead of being cut silently. Stored records are
// never rewritten. The audit example: ORB / orb / Orb gave three setups; a 50-character tag was stored as 40. SYNTHETIC.
import { describe, it, expect } from 'vitest'
import { setupFoldKey } from './setupKey.js'
import { byPlaybookTag } from './calibration.js'
import { validateManualTrade, emptyManualForm } from './manualTrade.js'
import { setupIndex } from '../intel/findings.js'
import { MAX_TAG_LEN } from '../shadow/schema.js'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const form = (over = {}) => emptyManualForm({ ruleAdherence: true, instrument: 'MES', direction: 'long', qty: '1', entryDate: '2026-11-03', entryTime: '10:00', exitDate: '2026-11-03', exitTime: '10:05', entryAvg: '6000', exitAvg: '6010', ...over })
const rec = (tag, r = 1) => ({ id: tag + r, setupTag: tag, outcomeRecorded: true, outcome: { resultR: r, pnl: 50 * r, ruleAdherence: true } })

describe('SC-035: one fold for a setup name', () => {
  it('the fold: trimmed, spaces collapsed, case ignored; blank stays blank', () => {
    expect(['ORB', 'orb', ' Orb ', 'oRb'].map(setupFoldKey)).toEqual(['orb', 'orb', 'orb', 'orb'])
    expect(setupFoldKey('VAL   reject')).toBe(setupFoldKey('val reject'))
    expect(setupFoldKey('  ')).toBe('')
    expect(setupFoldKey(null)).toBe('')
  })
  it('Calibration: ORB, orb and Orb are one bucket, shown as the first spelling', () => {
    const rows = byPlaybookTag([rec('ORB', 1), rec('orb', -1), rec(' Orb ', 2)], [{ setupTag: 'orb', netR: 0.5 }])
    const orb = rows.filter((r) => setupFoldKey(r.tag) === 'orb')
    expect(orb).toHaveLength(1)
    expect(orb[0]).toMatchObject({ tag: 'ORB', bucket: 'ORB', jN: 3, sN: 1, n: 4 })
  })
  it('Findings: the confirmed ideas ORB and orb are one setup', () => {
    const ix = setupIndex({ ideas: { a: { setupTag: 'ORB', tripKeys: ['t1'] }, b: { setupTag: 'orb', tripKeys: ['t2'] }, c: { setupTag: 'Fade', tripKeys: ['t3'] } } })
    expect(ix.get('t1')).toBe(ix.get('t2'))
    expect(new Set(ix.values()).size).toBe(2)
  })
})

describe('SC-035: a setup is refused at the length it is stored at', () => {
  it(`a ${MAX_TAG_LEN + 10}-character setup is refused with the limit; ${MAX_TAG_LEN} is kept whole`, () => {
    expect(validateManualTrade(form({ setupTag: 'a'.repeat(MAX_TAG_LEN + 10) }), { now: NOW }).errors.setupTag).toBe(`Keep the setup to ${MAX_TAG_LEN} characters or fewer.`)
    const r = validateManualTrade(form({ setupTag: 'b'.repeat(MAX_TAG_LEN) }), { now: NOW })
    expect(r.errors).toEqual({})
    expect(r.value.setupTag).toBe('b'.repeat(MAX_TAG_LEN))
  })
})
