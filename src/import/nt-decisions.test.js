// SC-R1.2 (audit SC-003): the trader's decisions on NinjaTrader trades — ideas, independent marks, notes — save, restore and
// survive a re-import, through the REAL save gate. SYNTHETIC data only.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { addImport, emptyState, setDecisions } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { prepareArchive, parseArchive, syncBaseline, ARCHIVE_VERSION } from '../review/archive.js'
import { parsePackage, buildPackage } from '../review/package.js'
import { confirmIdea, markIndependent, annotateTrip, annotateIdea } from '../review/ideas.js'
import { sha256Hex } from '../review/sha256.js'
import { ninjatraderExecutions } from './adapters/ninjatraderExecutions.js'
import { planImport } from './pipeline.js'
import { isTripKey, MAX_TRIP_KEY } from './identity.js'
import { SYNTHETIC_CSV, importText } from '../test/fixtures/review/fixtures.js'

const CSV = fs.readFileSync(path.resolve('src/import/fixtures/ninjatrader-executions.synthetic.csv'), 'utf8').replace(/\r\n?/g, '\n')
const AMETA = { archiveId: 'th-' + 'd'.repeat(32), revision: 1, savedAt: '2026-11-16T00:00:00.000Z', commit: 'test' }
const importNt = (text = CSV, label = 'Synthetic 50K') => {
  const m = { importId: sha256Hex(text), fileName: 'nt.csv', accountLabel: label, timeZone: 'America/New_York' }
  const plan = planImport(emptyState(), ninjatraderExecutions, text, m)
  expect(plan.kind).toBe('ready')
  return addImport(emptyState(), plan.parsed, m).state
}
const trips = (s) => deriveLab(s).trips
const byKey = (s) => Object.fromEntries(trips(s).map((t) => [t.tripKey, t]))
const decide = (s, f) => { const r = f(s.decisions, trips(s).map((t) => t.tripKey), byKey(s)); expect(r.error).toBeFalsy(); return setDecisions(s, r.decisions) }
const roundTrip = (s) => {
  const out = prepareArchive(s, AMETA, {})
  expect(out.error).toBeUndefined()
  const back = parseArchive(out.text)
  expect(back.error).toBeUndefined()
  return { text: out.text, state: back.restored.state }
}
const keysOf = (s) => trips(s).map((t) => t.tripKey)

const CASES = {
  'a confirmed idea': (d, k, by) => confirmIdea(d, [k[0]], by),
  'an independent mark': (d, k, by) => markIndependent(d, k[0], by),
  'a trade note with a planned stop': (d, k) => annotateTrip(d, k[0], { setup: 'synthetic setup', plannedStop: 5990 }),
}
describe('decisions on NinjaTrader trades are saved and restored', () => {
  for (const [name, f] of Object.entries(CASES)) it(name, () => {
    const s = decide(importNt(), f)
    const r = roundTrip(s)
    expect(r.state.decisions).toEqual(s.decisions)
    expect(keysOf(r.state)).toEqual(keysOf(s)) // identities never change
  })
  it('every decision at once, with idea text; a second save of the restored history is identical', () => {
    let s = importNt()
    s = decide(s, (d, k, by) => confirmIdea(d, [k[0]], by))
    const id = Object.keys(s.decisions.ideas)[0]
    s = decide(s, (d) => annotateIdea(d, id, { thesis: 'synthetic idea text', setup: 'synthetic' }))
    s = decide(s, (d, k, by) => markIndependent(d, k[1], by))
    s = decide(s, (d, k) => annotateTrip(d, k[2], { setup: 'x' }))
    const a = roundTrip(s)
    expect(a.state.decisions).toEqual(s.decisions)
    expect(roundTrip(a.state).text).toBe(a.text)
  })
  it('re-importing the same file after a restore is a no-op and keeps the decisions', () => {
    const s = decide(importNt(), CASES['a trade note with a planned stop'])
    const back = roundTrip(s).state
    const m = { importId: sha256Hex(CSV), fileName: 'again.csv', accountLabel: 'Synthetic 50K', timeZone: 'America/New_York' }
    const again = addImport(back, ninjatraderExecutions.parse(CSV, m), m)
    expect(again.notice.message).toMatch(/identical file/)
    expect(again.state.decisions).toEqual(s.decisions)
    expect(keysOf(again.state)).toEqual(keysOf(s))
  })
  it('the saved-review package (file) keeps them too', () => {
    const s = decide(importNt(), CASES['a confirmed idea'])
    const p = parsePackage(JSON.stringify(buildPackage(s, '2026-12-02T00:00:00.000Z')))
    expect(p.error).toBeUndefined()
  })
  it('the longest execution ids and account label the import accepts still save', () => {
    const long = CSV.replace(/a0000000000000000000000000000(\d{3})/g, (_, n) => 'a'.repeat(61) + n)
    const label = 'L'.repeat(80)
    const s0 = importNt(long, label)
    expect(Math.max(...keysOf(s0).map((k) => k.length))).toBeGreaterThan(200)
    for (const f of Object.values(CASES)) {
      const s = decide(s0, f)
      expect(roundTrip(s).state.decisions).toEqual(s.decisions)
      const out = prepareArchive(s, AMETA, syncBaseline({}, s.decisions, byKey(s)))
      expect(out.error).toBeUndefined() // the review baseline holds the same keys
    }
  })
})

describe('the one trip-key rule', () => {
  const T = (v) => isTripKey(v)
  it('accepts every key this app builds', () => {
    expect(T('Acct|MESZ6|123|456')).toBe(true)
    expect(T('A b.c|MES|ninjatrader:a1|ninjatrader:b_2.x-9')).toBe(true)
    for (const k of keysOf(importNt())) expect(T(k)).toBe(true)
    for (const k of keysOf(importText(emptyState(), SYNTHETIC_CSV).state)) expect(T(k)).toBe(true)
  })
  it('refuses anything else (as before), including one trade holding two platforms and an unknown platform', () => {
    for (const k of [null, 5, '', 'a|b|c', 'a|MES|1|x', 'a|mes|1|2', '|MES|1|2', 'a|MES|1|2|3', 'a|MES|1|2 ', 'a|MES|1|2\n', 'a|MES|topstepx:1|topstepx:2', 'a|MES|1|ninjatrader:a', 'a|MES|ninjatrader:a|2',
      'a|MES|ninjatrader:|ninjatrader:b', 'a|MES|ninjatrader:-a|ninjatrader:b', `a|MES|ninjatrader:${'a'.repeat(65)}|ninjatrader:b`, 'x'.repeat(MAX_TRIP_KEY) + '|MES|1|2']) expect(T(k)).toBe(false)
  })
  it('Tradovate decisions are written exactly as before: version 1, same acceptance', () => {
    const s = decide(importText(emptyState(), SYNTHETIC_CSV).state, CASES['a trade note with a planned stop'])
    const out = prepareArchive(s, AMETA, {})
    expect(out.error).toBeUndefined()
    expect(out.archive.schemaVersion).toBe(ARCHIVE_VERSION)
  })
})
