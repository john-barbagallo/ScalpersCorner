import { describe, it, expect } from 'vitest'
import { buildPackage, parsePackage, applyPackage, packageFilename, PACKAGE_KIND } from './package.js'
import { confirmIdea, annotateTrip, annotateIdea } from './ideas.js'
import { setExternal, setDecisions, emptyState } from './store.js'
import { deriveLab } from './index.js'
import { syntheticState, importText, SYNTHETIC_CSV } from '../test/fixtures/review/fixtures.js'

const s0 = syntheticState()
const lab = deriveLab(s0)
const key = (f) => lab.trips.find((t) => t.legs[0].id === f).tripKey

function reviewed() {
  let d = confirmIdea(s0.decisions, [key('900000000104'), key('900000000106'), key('900000000108')], lab.tripsByKey).decisions
  d = annotateIdea(d, 'I1', { thesis: 'long toward prior RTH high', setupTag: 'PDH' }).decisions
  d = annotateTrip(d, key('900000000104'), { plannedStop: 5008, followedRules: 'no', screenshotRef: 'C:/shots/1.png' }).decisions
  return setExternal(setDecisions(s0, d), { reportFeesCents: 2480, reportNote: 'from the Tradovate summary' })
}

describe('review package export / import', () => {
  it('round-trips decisions, annotations and supplied figures exactly', () => {
    const s = reviewed()
    const json = JSON.stringify(buildPackage(s, '2026-10-13T20:00:00.000Z'))
    const { pkg, error } = parsePackage(json)
    expect(error).toBeUndefined()
    const restored = applyPackage(importText(emptyState(), SYNTHETIC_CSV).state, pkg)
    expect(restored.state.decisions).toEqual(s.decisions)
    expect(restored.state.external).toEqual(s.external)
    expect(restored.notice.level).toBe('ok')
    expect(deriveLab(restored.state).analytics.ideas[0].grossCents).toBe(57500)
  })

  it('contains source identity but no CSV rows or prices', () => {
    const p = buildPackage(reviewed(), '2026-10-13T20:00:00.000Z')
    const json = JSON.stringify(p)
    expect(p.kind).toBe(PACKAGE_KIND)
    expect(p.sources[0]).toEqual({ importId: s0.imports[0].importId, fileName: 'perf.csv', accountLabel: 'Eval A', timeZone: 'America/New_York', variantId: 'tradovate-performance-v1', rowCount: 14 })
    expect(json).not.toMatch(/5015\.00|\$\(100\.00\)|boughtTimestamp/)
    expect(p).not.toHaveProperty('lots')
  })

  it('loaded before its CSV: ideas kept as orphans and the notice says which file to import', () => {
    const { pkg } = parsePackage(JSON.stringify(buildPackage(reviewed(), 'x')))
    const r = applyPackage(emptyState(), pkg)
    expect(r.notice.level).toBe('warn')
    expect(r.notice.message).toMatch(/Import perf\.csv \(Eval A, America\/New_York\)/)
    expect(deriveLab(r.state).orphans.map((i) => i.id)).toEqual(['I1'])
  })

  it.each([
    ['not JSON', 'nope', /not a JSON/],
    ['wrong kind', JSON.stringify({ kind: 'x' }), /not a Trade Review Lab/],
    ['future version', JSON.stringify({ kind: PACKAGE_KIND, version: 99 }), /unsupported package version 99/],
  ])('rejects %s', (_, text, re) => expect(parsePackage(text).error).toMatch(re))

  it('rejects tampered content (a trade in two ideas, bad stop, negative fee)', () => {
    const base = buildPackage(reviewed(), 'x')
    const k = base.decisions.ideas.I1.tripKeys[0]
    const twice = structuredClone(base)
    twice.decisions.ideas.I2 = { ...twice.decisions.ideas.I1, id: 'I2' }
    twice.decisions.nextIdeaNo = 3
    expect(parsePackage(JSON.stringify(twice)).error).toMatch(/two ideas/)
    const stop = structuredClone(base)
    stop.decisions.tripNotes[k].plannedStop = -3
    expect(parsePackage(JSON.stringify(stop)).error).toMatch(/planned stop/)
    const fee = structuredClone(base)
    fee.external.reportFeesCents = -1
    expect(parsePackage(JSON.stringify(fee)).error).toMatch(/fees/)
  })

  it('rejects trade keys that are not trip keys (e.g. a built-in property name) and drops unknown fields', () => {
    const base = buildPackage(reviewed(), 'x')
    const proto = structuredClone(base)
    proto.decisions.ideas.I1.tripKeys = ['constructor']
    expect(parsePackage(JSON.stringify(proto)).error).toMatch(/no valid trades/)
    const extra = structuredClone(base)
    extra.decisions.ideas.I1.extra = 'x'
    extra.decisions.tripNotes[base.decisions.ideas.I1.tripKeys[0]].evil = 1
    const { pkg } = parsePackage(JSON.stringify(extra))
    expect(pkg.decisions.ideas.I1).not.toHaveProperty('extra')
    expect(Object.values(pkg.decisions.tripNotes)[0]).not.toHaveProperty('evil')
    expect(parsePackage('x'.repeat(5_000_001)).error).toMatch(/too large/)
    const mixed = structuredClone(base)
    mixed.decisions.ideas.I1.tripKeys = ['A|ESH6|400|401', 'B|MESH6|9|8']
    expect(parsePackage(JSON.stringify(mixed)).error).toMatch(/mixes accounts or contracts/)
  })

  it('a built-in property name never resolves to a phantom trade', () => {
    const d = deriveLab(s0)
    expect(d.tripsByKey.constructor).toBeUndefined()
    expect(d.tripsByKey.toString).toBeUndefined()
  })

  it('filename is timestamped', () => {
    expect(packageFilename('2026-10-13T20:01:02.000Z')).toBe('trade-review-2026-10-13T200102.json')
  })
})
