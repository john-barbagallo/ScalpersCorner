// Review V2 flat-boundary fix (2026-11-15): which imports keep an owner's export-boundary answer and which ask again.
// SYNTHETIC Performance CSVs only (invented fill ids, exact Tradovate format). The rule: an answer belongs to the exact
// statements it was given to — account label, contract, the period's first and last close, the files that hold those
// boundary closes, the first entry, the trades it covers, and the Lab history (evaluation).
import { describe, it, expect } from 'vitest'
import { deriveLab } from './index.js'
import { emptyState } from './store.js'
import { journalCandidates } from './journalCandidates.js'
import { boundaryGroups, answerTrail } from './importReview.js'
import { withFlatChecks, writable } from '../journal/csvSync.js'
import { moveLegacyAnswers, readFlat, flatRecord } from '../journal/flatStore.js'
import { importText, toCsv, row } from '../test/fixtures/review/fixtures.js'

const d = (dd, tt) => `03/${dd}/2026 ${tt}`
// one 5-minute long round trip on March dd at hh:00 (fill ids <id>1 / <id>2)
const trip = (id, dd, hh, { bp = '5000.00', sp = '5001.00', pnl = '$50.00' } = {}) => row({ buy: id + '1', sell: id + '2', bp, sp, pnl, bt: d(dd, hh + ':00:00'), st: d(dd, hh + ':05:00') })
const MON = trip('90000000810', '02', '10'), WED = trip('90000000820', '04', '10'), FRI = trip('90000000830', '06', '10')
const WEEK = toCsv([MON, WED, FRI]) // Mon 2 – Fri 6 March: Mon needs the start check, Fri the end check
const run = (files, historyId = 'h1') => {
  let s = emptyState()
  for (const [t, o] of files) s = importText(s, t, o).state
  const lab = deriveLab(s)
  return { lab, s, out: journalCandidates(lab, { historyId, lotImports: s.lotImports, imports: s.imports }) }
}
const YES = (at = 1_700_000_000_000) => ({ coverage: true, coverageAtMs: at, start: true, startAtMs: at, end: true, endAtMs: at })
const es = (out) => out.checks.filter((g) => g.symbol === 'ESH6')
const owner = (out, flat) => withFlatChecks(out, flat).filter((c) => c.completeness && c.completeness.basis === 'owner-flat-check').map((c) => c.openFillId).sort()

describe('kept: a file that only adds rows inside the period changes nothing that was confirmed', () => {
  const a = run([[WEEK, { fileName: 'week.csv' }]]).out
  const b = run([[WEEK, { fileName: 'week.csv' }], [toCsv([WED]), { fileName: 'wed-older.csv' }]]).out

  it('the reported case: an older Wednesday-only export keeps the key; the answer still confirms Mon and Fri', () => {
    expect(es(a)).toHaveLength(1)
    expect(es(b)).toHaveLength(1)
    expect(es(b)[0].key).toBe(es(a)[0].key)
    expect(es(b)[0].legacyKey).not.toBe(es(a)[0].legacyKey) // the pre-fix key changed: this is what asked again before
    expect(es(b)[0]).toMatchObject({ boundaryOnly: true, middleFiles: ['wed-older.csv'], startFiles: ['week.csv'], endFiles: ['week.csv'] })
    const flat = { [es(a)[0].key]: YES() }
    expect(owner(b, flat)).toEqual(owner(a, flat))
    expect(owner(b, flat)).toEqual(['900000008101', '900000008301'])
    expect(withFlatChecks(b, flat).filter(writable).length).toBe(withFlatChecks(a, flat).filter(writable).length)
  })

  it('the import order does not matter (older file first)', () => {
    const c = run([[toCsv([WED]), { fileName: 'wed-older.csv' }], [WEEK, { fileName: 'week.csv' }]]).out
    expect(es(c)[0].key).toBe(es(a)[0].key)
  })

  it('Review says why the answer still applies, naming the file', () => {
    const flat = { [es(b)[0].key]: YES() }
    const g = boundaryGroups(b, flat, {}).find((x) => x.symbol === 'ESH6')
    expect(g.state).toBe('answered')
    expect(g.trail).toEqual({ kind: 'kept', middle: ['wed-older.csv'], boundary: ['week.csv'] })
  })

  it('with only the week file there is nothing to explain', () => {
    const flat = { [es(a)[0].key]: YES() }
    expect(boundaryGroups(a, flat, {})[0].trail).toBeNull()
  })
})

describe('asked again: the boundary, its files or the trades it covers changed', () => {
  const base = run([[WEEK, { fileName: 'week.csv' }]]).out
  const flat = { [es(base)[0].key]: YES() }
  const again = (out) => boundaryGroups(out, flat, {}).find((g) => g.symbol === 'ESH6')

  it('an older export that starts earlier (Thu 26 Feb – Mon 2 Mar) moves the start: new key, asked again, says why', () => {
    const older = toCsv([row({ buy: '900000008001', sell: '900000008002', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '02/26/2026 10:00:00', st: '02/26/2026 10:05:00' }), MON])
    const out = run([[WEEK, { fileName: 'week.csv' }], [older, { fileName: 'feb-older.csv' }]]).out
    expect(es(out)).toHaveLength(1)
    expect(es(out)[0].key).not.toBe(es(base)[0].key)
    expect(owner(out, flat)).toEqual([])
    const g = again(out)
    expect(g.state).toBe('open')
    expect(g.trail).toMatchObject({ kind: 'again', start: 'earlier', end: null })
  })

  it('a later export that extends the range (Fri 6 – Tue 10) moves the end: new key, asked again', () => {
    const later = toCsv([FRI, trip('90000000840', '10', '10')])
    const out = run([[WEEK, { fileName: 'week.csv' }], [later, { fileName: 'next.csv' }]]).out
    expect(es(out)[0].key).not.toBe(es(base)[0].key)
    expect(owner(out, flat)).toEqual([])
    expect(again(out).trail).toMatchObject({ kind: 'again', start: null, end: 'later' })
  })

  it('a re-export of the same whole range (other bytes, same rows) holds the boundary closes: the statement names it, asked again', () => {
    const reexport = toCsv([MON, WED, FRI], '\r\n')
    expect(reexport).not.toBe(WEEK)
    const out = run([[WEEK, { fileName: 'week.csv' }], [reexport, { fileName: 'week-again.csv' }]]).out
    expect(es(out)[0].startFiles.sort()).toEqual(['week-again.csv', 'week.csv'])
    expect(es(out)[0].key).not.toBe(es(base)[0].key)
    expect(owner(out, flat)).toEqual([])
    expect(again(out).trail).toEqual({ kind: 'again', start: null, end: null, added: ['week-again.csv'], removed: [] })
  })

  it('a middle file that adds a trade on the FIRST day (one the week file never showed): falls back to every file, asked again', () => {
    const mid = toCsv([trip('90000000815', '02', '14'), WED])
    const out = run([[WEEK, { fileName: 'week.csv' }], [mid, { fileName: 'mid.csv' }]]).out
    expect(es(out)[0]).toMatchObject({ boundaryOnly: false })
    expect(es(out)[0].key).not.toBe(es(base)[0].key)
    expect(owner(out, flat)).toEqual([])
    expect(again(out).trail).toMatchObject({ kind: 'again', added: ['mid.csv'] })
  })

  it('financial review M1: a middle file with a NEW interior trade the week file lacks (a partial export?) asks again', () => {
    const mid = toCsv([trip('90000000815', '03', '10'), WED]) // Tue: not in week.csv
    const { lab, out } = run([[WEEK, { fileName: 'week.csv' }], [mid, { fileName: 'mid.csv' }]])
    expect(lab.recon.ok).toBe(true)
    expect(es(out)[0]).toMatchObject({ boundaryOnly: false })
    expect(es(out)[0].key).not.toBe(es(base)[0].key)
    expect(owner(out, flat)).toEqual([])
    expect(again(out).trail).toMatchObject({ kind: 'again', start: null, end: null, added: ['mid.csv'] })
  })

  it('financial review L1: a middle file repeating a first-day trade AND adding nothing else keeps the key; one adding a row does not', () => {
    const twoMon = toCsv([MON, trip('90000000811', '02', '11'), WED, FRI])
    const b0 = run([[twoMon, { fileName: 'week2.csv' }]]).out
    const repeat = run([[twoMon, { fileName: 'week2.csv' }], [toCsv([trip('90000000811', '02', '11'), WED]), { fileName: 'mid.csv' }]]).out
    expect(es(repeat)[0].key).toBe(es(b0)[0].key)
  })

  it('a middle file whose lot ENTERS on the first day before the first entry the week file shows: asked again', () => {
    // entered Mon 09:00, closed Wed 09:00 — inside the period by its close, but it moves the first entry the start names
    const carry = toCsv([row({ buy: '900000008161', sell: '900000008162', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: d('02', '09:00:00'), st: d('04', '09:00:00') })])
    const { lab, out } = run([[WEEK, { fileName: 'week.csv' }], [carry, { fileName: 'carry.csv' }]])
    expect(lab.recon.ok).toBe(true)
    expect(es(out)).toHaveLength(1)
    expect(es(out)[0]).toMatchObject({ boundaryOnly: false, firstEntryMs: Date.UTC(2026, 2, 2, 14, 0) }) // Mon 09:00 ET
    expect(es(out)[0].key).not.toBe(es(base)[0].key)
    expect(owner(out, flat)).toEqual([])
  })

  it('a conflicting fill (same fill pair, another price) never confirms anything', () => {
    const conflict = toCsv([trip('90000000820', '04', '10', { sp: '5002.00', pnl: '$100.00' })])
    const { lab, out } = run([[WEEK, { fileName: 'week.csv' }], [conflict, { fileName: 'conflict.csv' }]])
    expect(lab.recon.ok).toBe(false)
    expect(out.pending).toEqual([])
    expect(withFlatChecks(out, flat)).toEqual([])
  })

  it('removing the boundary file (history without it) is another key: nothing confirmed by the old answer', () => {
    const out = run([[toCsv([WED]), { fileName: 'wed-older.csv' }]]).out
    expect(es(out).map((g) => g.key)).not.toContain(es(base)[0].key)
    expect(owner(out, flat)).toEqual([])
  })
})

describe('never carried across evaluations, account labels or contracts', () => {
  it('the same files in another Lab history (evaluation) are another check', () => {
    const h1 = run([[WEEK, { fileName: 'week.csv' }]], 'h1').out
    const h2 = run([[WEEK, { fileName: 'week.csv' }]], 'h2').out
    expect(es(h2)[0].key).not.toBe(es(h1)[0].key)
    expect(es(h1)[0].key.endsWith('|h:h1')).toBe(true)
    expect(es(h2)[0].legacyKey).toBe(es(h1)[0].legacyKey)
    expect(owner(h2, { [es(h1)[0].key]: YES() })).toEqual([])
    // and Review names no "earlier version" from the other evaluation
    expect(answerTrail(es(h2)[0], { [es(h1)[0].key]: YES() }, {}, 'open')).toBeNull()
  })

  it('another account label or contract is another check', () => {
    const a = run([[WEEK, { fileName: 'week.csv', accountLabel: 'Eval A' }]]).out
    const b = run([[WEEK, { fileName: 'week.csv', accountLabel: 'Eval B' }]]).out
    const mesRow = (id, dd) => row({ sym: 'MESH6', buy: id + '1', sell: id + '2', bp: '5000.00', sp: '5001.00', pnl: '$5.00', bt: d(dd, '10:00:00'), st: d(dd, '10:05:00') })
    const mes = run([[toCsv([mesRow('90000000810', '02'), mesRow('90000000820', '04'), mesRow('90000000830', '06')]), { fileName: 'week.csv' }]]).out
    expect(mes.checks).toHaveLength(1)
    expect(b.checks[0].key).not.toBe(a.checks[0].key)
    expect(mes.checks[0].key).not.toBe(a.checks[0].key)
    expect(owner(b, { [a.checks[0].key]: YES() })).toEqual([])
    expect(owner(mes, { [a.checks[0].key]: YES() })).toEqual([])
  })

  it('a history-less build (no evaluation open) keeps the pre-fix key shape for single-file periods', () => {
    const none = run([[WEEK, { fileName: 'week.csv' }]], null).out
    expect(es(none)[0].key).toBe(es(none)[0].legacyKey)
  })
})

describe('answers saved by the previous build (pre-fix key) move to the new key once', () => {
  const two = run([[WEEK, { fileName: 'week.csv' }], [toCsv([WED]), { fileName: 'wed-older.csv' }]]).out
  const g = es(two)[0]

  it('moved, never copied; the original answer and its times are unchanged', () => {
    const legacy = { [g.legacyKey]: YES(1_700_000_000_123) }
    const next = moveLegacyAnswers(legacy, two.checks)
    expect(next).toEqual({ [g.key]: YES(1_700_000_000_123) })
    expect(readFlat(flatRecord(next))).toEqual(next)
    expect(owner(two, next)).toEqual(['900000008101', '900000008301'])
  })

  it('a second history with the same files gets nothing (the legacy answer is already gone)', () => {
    const moved = moveLegacyAnswers({ [g.legacyKey]: YES() }, two.checks)
    const other = run([[WEEK, { fileName: 'week.csv' }], [toCsv([WED]), { fileName: 'wed-older.csv' }]], 'h2').out
    expect(moveLegacyAnswers(moved, other.checks)).toBe(moved)
    expect(owner(other, moved)).toEqual([])
  })

  it('an answer already under the new key is never overwritten; nothing to move returns the same object', () => {
    const both = { [g.key]: YES(5), [g.legacyKey]: YES(9) }
    expect(moveLegacyAnswers(both, two.checks)).toBe(both)
    const none = {}
    expect(moveLegacyAnswers(none, two.checks)).toBe(none)
  })

  it('a legacy key for OTHER evidence is never moved', () => {
    const stale = { [g.legacyKey.replace(/\|[^|]+$/, '|deadbeef')]: YES() }
    expect(moveLegacyAnswers(stale, two.checks)).toBe(stale)
  })
})
