// Fix round pcfix1 — NinjaTrader Executions: time-zone hold (financial M1), "different execution" across account labels
// (L3), identity fields only in version 4 (L2 / sec-L3), replacedBy must name an import (sec-L4). SYNTHETIC data only.
import { describe, it, expect } from 'vitest'
import { addImport, emptyState } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { sha256Hex } from '../review/sha256.js'
import { prepareArchive, parseArchive, canonical, identityDigest } from '../review/archive.js'
import { previewExecutionImport } from '../review/executionPreview.js'
import { ninjatraderExecutions } from './adapters/ninjatraderExecutions.js'
import { tradovatePerformance } from './adapters/tradovatePerformance.js'
import { planImport } from './pipeline.js'
import { heldExecutions } from './executionIdentity.js'
import { resolveHeld, replaceImport, removeImport } from '../review/identityOps.js'
import { SYNTHETIC_CSV } from '../test/fixtures/review/fixtures.js'

const HEAD = 'Instrument,Action,Quantity,Price,Time,ID,E/X,Position,Order ID,Name,Commission,Rate,Account,Connection,'
const R = (action, qty, price, time, id, pos) =>
  `MES 12-26,${action},${qty},${price},${time},${id},${pos === '-' ? 'Exit' : 'Entry'},${pos},o${id},Entry,$0.62,1,SimSynthetic1,My NinjaTrader,`
const csv = (...rows) => [HEAD, ...rows].join('\n') + '\n'
const AL = 'Synthetic 50K'
const NY = 'America/New_York', CHI = 'America/Chicago'
const meta = (text, over = {}) => ({ importId: sha256Hex(text), fileName: 'nt.csv', accountLabel: AL, timeZone: NY, ...over })
const parse = (text, m) => { const p = planImport(emptyState(), ninjatraderExecutions, text, m); expect(p.kind).toBe('ready'); return p.parsed }
const AMETA = { archiveId: 'th-' + 'f'.repeat(32), revision: 1, savedAt: '2026-11-20T00:00:00.000Z', commit: 'test' }
const resign = (o) => {
  o.manifest.payloadSha256 = sha256Hex(canonical(o.payload))
  o.manifest.identitySha256 = identityDigest(o.archiveId, o.revision, o.savedAt, o.manifest.payloadSha256)
  return JSON.stringify(o)
}

const FILE1 = csv(R('Buy', 1, 6000, '11/2/2026 10:00:00 AM', 'a1', '1 L'), R('Sell', 1, 6004, '11/2/2026 10:05:00 AM', 'a2', '-'))
const FILE2 = csv(R('Buy', 1, 6000, '11/2/2026 10:00:00 AM', 'b1', '1 L'), R('Sell', 1, 6004, '11/2/2026 10:05:00 AM', 'b2', '-'))
const m1 = meta(FILE1), m2 = meta(FILE2, { fileName: 'nt-again.csv', timeZone: CHI })
const s1 = addImport(emptyState(), parse(FILE1, m1), m1).state

describe('M1: a re-numbered NinjaTrader export read in another zone is held whole', () => {
  it('reproduction: file 2 (ids b1/b2, read as Chicago) adds no second round trip', () => {
    const r = addImport(s1, parse(FILE2, m2), m2)
    expect(r.state).toBe(s1)
    expect(deriveLab(r.state).trips).toHaveLength(1)
    expect(r.notice.level).toBe('error')
    expect(r.notice.message).toMatch(/this account's earlier NinjaTrader exports were read as America\/New_York; read this one the same way, or confirm/)
    expect(r.zoneHold.earlier).toEqual([{ importId: m1.importId, fileName: 'nt.csv', timeZone: NY }])
  })
  it('the same file read the same way is not held (the identity check then holds the re-numbered fills)', () => {
    const m = { ...m2, timeZone: NY }
    const r = addImport(s1, parse(FILE2, m), m)
    expect(r.zoneHold).toBeUndefined()
    expect(deriveLab(r.state).trips).toHaveLength(1)
    expect(heldExecutions(r.state)).toHaveLength(1)
  })
  it('the preview shows the hold and computes nothing else', () => {
    const v = previewExecutionImport(s1, parse(FILE2, m2), m2)
    expect(v.identical).toBe(false)
    expect(v.zoneHold.zones).toEqual([NY])
    expect(v.roundTrips).toBeUndefined()
  })
  it('an explicit confirmation for THIS zone lifts the hold and is recorded with the import (and survives backup)', () => {
    const stale = { ...m2, confirmTimeZone: NY } // a confirmation given for another zone does not count
    expect(addImport(s1, parse(FILE2, stale), stale).state).toBe(s1)
    const ok = { ...m2, confirmTimeZone: CHI, confirmedAt: '2026-11-20T09:00:00.000Z' }
    const r = addImport(s1, parse(FILE2, ok), ok)
    expect(r.state).not.toBe(s1)
    expect(r.state.imports.at(-1).timeZoneConfirmed).toEqual({ earlierZones: [NY], at: '2026-11-20T09:00:00.000Z' })
    expect(previewExecutionImport(s1, parse(FILE2, ok), ok).zoneConfirmed).toBe(true)
    const out = prepareArchive(r.state, AMETA, {})
    expect(out.error).toBeUndefined()
    expect(parseArchive(out.text).restored.state.imports.at(-1).timeZoneConfirmed).toEqual({ earlierZones: [NY], at: '2026-11-20T09:00:00.000Z' })
    const o = JSON.parse(out.text)
    o.payload.imports[1].timeZoneConfirmed.earlierZones = [CHI]
    expect(parseArchive(resign(o)).error).toMatch(/time-zone confirmation is malformed/)
  })
  it('the first NinjaTrader import of an account is never held, and the first zone stays the reference', () => {
    expect(s1.imports[0].timeZoneConfirmed).toBeUndefined()
    const other = { ...m2, accountLabel: 'Another' }
    expect(addImport(s1, parse(FILE2, other), other).state).not.toBe(s1)
  })
  it('replacing a report with a different-zone file is held too while another export of the account remains', () => {
    const FILE3 = csv(R('Buy', 1, 6001, '11/3/2026 10:00:00 AM', 'c1', '1 L'), R('Sell', 1, 6002, '11/3/2026 10:05:00 AM', 'c2', '-'))
    const m3 = meta(FILE3, { fileName: 'day2.csv' })
    const s2 = addImport(s1, parse(FILE3, m3), m3).state
    const FIX = csv(R('Buy', 1, 6001, '11/3/2026 10:00:00 AM', 'c1', '1 L'), R('Sell', 1, 6003, '11/3/2026 10:05:00 AM', 'c2', '-'))
    const mf = meta(FIX, { fileName: 'day2-fixed.csv', timeZone: CHI })
    expect(replaceImport(s2, m3.importId, parse(FIX, mf), mf, 't').error).toMatch(/earlier NinjaTrader exports were read as America\/New_York/)
  })
  it('Tradovate is unchanged: a different zone is still only a warning', () => {
    const a = { importId: sha256Hex(SYNTHETIC_CSV), fileName: 't.csv', accountLabel: 'T', timeZone: NY }
    const t1 = addImport(emptyState(), tradovatePerformance.parse(SYNTHETIC_CSV, a), a).state
    const text2 = SYNTHETIC_CSV + '\n'
    const b = { importId: sha256Hex(text2), fileName: 't2.csv', accountLabel: 'T', timeZone: CHI }
    const r = addImport(t1, tradovatePerformance.parse(text2, b), b)
    expect(r.zoneHold).toBeUndefined()
    expect(r.state.imports).toHaveLength(2)
    expect(r.notice.level).toBe('warn')
  })
})

describe('L3: "different execution" refuses fills already filed under another account label', () => {
  it('the other-label lotKey check of addImport runs before adding', () => {
    const X = csv(R('Sell', 1, 6010, '11/2/2026 11:00:00 AM', 'x5', '1 S'), R('Buy', 1, 6008, '11/2/2026 11:02:00 AM', 'x6', '-'))
    const Y = csv(R('Sell', 1, 6010, '11/2/2026 11:00:00 AM', 'y5', '1 S'), R('Buy', 1, 6008, '11/2/2026 11:02:00 AM', 'y6', '-'))
    const mx = meta(X), my = meta(Y, { accountLabel: 'Other' })
    let s = addImport(emptyState(), parse(X, mx), mx).state
    s = addImport(s, parse(Y, my), my).state // y5/y6 under "Other"
    const Y2 = Y + '\n' // the same re-numbered fills for AL (other bytes): held as id-changed
    const my2 = meta(Y2, { fileName: 'y-again.csv' })
    s = addImport(s, parse(Y2, my2), my2).state
    const h = heldExecutions(s).find((x) => x.importId === my2.importId)
    expect(h.segment.choices).toContain('different')
    const r = resolveHeld(s, h.importId, h.segment.key, 'different', 't')
    expect(r.error).toMatch(/already imported under account "Other"/)
  })
})

describe('L2 / sec-L3 + sec-L4: identity fields in the archive', () => {
  const FIX = csv(R('Buy', 1, 6000, '11/2/2026 10:00:00 AM', 'a1', '1 L'), R('Sell', 1, 6005, '11/2/2026 10:05:00 AM', 'a2', '-'))
  const mf = meta(FIX, { fileName: 'fixed.csv' })
  const rep = replaceImport(s1, m1.importId, parse(FIX, mf), mf, '2026-11-20T11:00:00Z').state
  it('identity links / replaced reports in a version-2 archive are refused', () => {
    const o = JSON.parse(prepareArchive(rep, AMETA, {}).text)
    expect(o.payload.replacedReports).toHaveLength(1)
    o.schemaVersion = 2
    expect(parseArchive(JSON.stringify(o)).error).toMatch(/identity links or replaced reports appear in a history saved before they existed/)
  })
  it('replacedBy must name an import of the history (or be null)', () => {
    const o = JSON.parse(prepareArchive(rep, AMETA, {}).text)
    o.payload.replacedReports[0].replacedBy = 'ab'.repeat(32)
    expect(parseArchive(resign(o)).error).toMatch(/replaced report nt\.csv is malformed/)
    o.payload.replacedReports[0].replacedBy = null
    expect(parseArchive(resign(o)).error).toBeUndefined()
  })
  it('removing the replacing import leaves the kept report pointing at nothing (null), and the history still saves', () => {
    const out = removeImport(rep, mf.importId)
    expect(out.replacedReports[0].replacedBy).toBeNull()
    expect(prepareArchive(out, AMETA, {}).error).toBeUndefined()
  })
})
