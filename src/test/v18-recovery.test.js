// V1.8 Local data resilience & recovery (2026-11-03), SYNTHETIC histories only. End to end on the pure core:
//   * importing overlapping Tradovate Performance CSVs stays idempotent (same file twice, a renamed copy, partial overlap,
//     an expanded date range), separate accounts are never merged, a damaged file imports nothing;
//   * backup -> clean restore -> compare: a history saved as a Trading History Archive v1 and restored rebuilds the same
//     trades, totals per account, imports, duplicates, conflicts, trade setups, trade notes, fees and broker summaries;
//   * "Download all histories" (history-bundle v1) carries every history file verbatim and each restores on its own;
//   * an older valid archive (no broker summaries — before V1.2) still restores; damaged or altered files are refused
//     whole, never partly restored.
import { describe, it, expect } from 'vitest'
import { parsePerformanceCsv } from '../review/performance.js'
import { emptyState, addImport } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { sha256Hex } from '../review/sha256.js'
import { prepareArchive, parseArchive, canonical, reconstructionDigest, ARCHIVE_KIND } from '../review/archive.js'
import { prepareHistoryBundle, readZip, verifyHistoryBundle, buildZip, BUNDLE_KIND } from '../review/historyBundle.js'
import { confirmIdea, annotateTrip } from '../review/ideas.js'
import { buildCsv } from './fixtures/v12Synthetic.js'
import { V17_FILE_1, V17_FILE_2, V17_OTHER_FILE, V17_DAYS } from './fixtures/v17Synthetic.js'

const TZ = 'America/New_York'
function imp(state, text, fileName, accountLabel) {
  const meta = { importId: sha256Hex(text), fileName, accountLabel, timeZone: TZ }
  return addImport(state, parsePerformanceCsv(text, meta), meta)
}
const rowsOf = (t) => t.split('\n').slice(1).filter(Boolean)
const header = (t) => t.split('\n')[0]
// an expanded export: the same rows as both files together (D1–D5), as one file
const EXPANDED = header(V17_FILE_1) + '\n' + [...new Set([...rowsOf(V17_FILE_1), ...rowsOf(V17_FILE_2)])].join('\n') + '\n'
// per account label: trade count and gross (the figures every view is built from)
const totals = (state) => {
  const lab = deriveLab(state)
  const out = {}
  for (const t of lab.trips) {
    const a = (out[t.accountLabel] = out[t.accountLabel] || { trips: 0, grossCents: 0, days: new Set() })
    a.trips++; a.grossCents += t.grossCents; a.days.add(t.tradingDay)
  }
  for (const a of Object.values(out)) a.days = [...a.days].sort()
  return { byAccount: out, digest: reconstructionDigest(lab.trips), reconciled: lab.recon.ok }
}

describe('import reliability: overlapping exports stay idempotent, accounts never merge', () => {
  const base = () => imp(imp(emptyState(), V17_FILE_1, 'jun-a.csv', 'Sim Eval 1').state, V17_FILE_2, 'jun-b.csv', 'Sim Eval 1').state
  it('partial overlap: the shared day is counted once', () => {
    const s = base()
    const t = totals(s).byAccount['Sim Eval 1']
    expect(t.days).toEqual(V17_DAYS)
    expect(t.trips).toBe(4 + 6 + 3 + 4 + 5)
    expect(s.imports[1].alreadyKnown).toBe(rowsOf(V17_FILE_1).length - rowsOf(V17_FILE_1).filter((r) => !rowsOf(V17_FILE_2).includes(r)).length)
  })
  it('the same file twice, or a renamed copy of it: nothing changes', () => {
    const s = base()
    for (const name of ['jun-b.csv', 'Performance (1).csv']) {
      const r = imp(s, V17_FILE_2, name, 'Sim Eval 1')
      expect(r.state).toBe(s) // the same object: not one record touched
      expect(r.notice.level).toBe('info')
    }
  })
  it('an expanded date-range export after the first file adds only the new rows; totals equal the two files', () => {
    const a = base()
    const b = imp(imp(emptyState(), V17_FILE_1, 'jun-a.csv', 'Sim Eval 1').state, EXPANDED, 'jun-all.csv', 'Sim Eval 1').state
    expect(totals(b)).toEqual(totals(a))
    expect(Object.keys(b.lots).sort()).toEqual(Object.keys(a.lots).sort())
    // and the other way round: the expanded file first, then each narrower file adds nothing
    let c = imp(emptyState(), EXPANDED, 'jun-all.csv', 'Sim Eval 1').state
    c = imp(imp(c, V17_FILE_1, 'jun-a.csv', 'Sim Eval 1').state, V17_FILE_2, 'jun-b.csv', 'Sim Eval 1').state
    expect(totals(c)).toEqual(totals(a))
    expect(c.imports.map((i) => i.added)).toEqual([rowsOf(EXPANDED).length, 0, 0])
  })
  it('the same fills under another account label: never merged or added (the identical file is a no-op; another file with them is a conflict)', () => {
    const b = base()
    const same = imp(b, V17_FILE_2, 'jun-b.csv', 'Sim Eval 2')
    expect(same.state).toBe(b)
    expect(same.notice.level).toBe('info')
    const s = imp(b, EXPANDED, 'jun-all.csv', 'Sim Eval 2').state
    expect(totals(s).byAccount['Sim Eval 2']).toBeUndefined()
    expect(totals(s).byAccount['Sim Eval 1']).toEqual(totals(b).byAccount['Sim Eval 1'])
    expect(s.conflicts.length).toBe(rowsOf(EXPANDED).length)
    expect(s.conflicts[0].reason).toMatch(/already imported under account "Sim Eval 1"/)
    expect(totals(s).reconciled).toBe(false) // a conflict withholds totals until resolved
  })
  it('identical-looking trades (same contract, times, prices and P&L) of two accounts: kept apart', () => {
    const LOOKALIKE = buildCsv([{ day: '2026-06-09', atMin: 9 * 60 + 40, dir: 'long', qty: 1, entry: 5000, exits: [[1, 1]] }], { firstId: 900001900000 })
    const OTHER_IDS = LOOKALIKE.replace(/900001900000/g, '900002900000').replace(/900001900001/g, '900002900001')
    let s = imp(emptyState(), LOOKALIKE, 'a.csv', 'Sim Eval 1').state
    s = imp(s, OTHER_IDS, 'b.csv', 'Sim Eval 2').state
    const t = totals(s)
    expect(t.byAccount['Sim Eval 1']).toMatchObject({ trips: 1, grossCents: 5000 })
    expect(t.byAccount['Sim Eval 2']).toMatchObject({ trips: 1, grossCents: 5000 })
    expect(s.conflicts).toEqual([])
  })
  it('a damaged file (cut mid-row) or malformed rows import nothing', () => {
    const s = base()
    const cut = V17_FILE_2.slice(0, Math.floor(V17_FILE_2.length / 2))
    const bad = V17_FILE_2.replace(/\n([^\n]*)\n/, (m, r) => `\n${r.replace(/,5000\.00,/, ',50x0.00,')}\n`)
    expect(bad).not.toBe(V17_FILE_2)
    for (const text of [cut, bad, '']) {
      const r = imp(s, text, 'damaged.csv', 'Sim Eval 1')
      expect(r.state).toBe(s) // refused whole: not one record added
      expect(r.notice.level).toBe('error')
    }
    // a header-only export is a valid file with no rows: it is recorded, and adds nothing
    const h = imp(s, header(V17_FILE_2) + '\n', 'empty-range.csv', 'Sim Eval 1').state
    expect(h.lots).toEqual(s.lots)
    expect(totals(h)).toEqual(totals(s))
  })
})

// A full synthetic history: two account labels, overlapping files, a repeated file, a conflict, a trade setup, trade
// notes, fees and a broker summary.
function fullState() {
  let s = imp(emptyState(), V17_FILE_1, 'jun-a.csv', 'Sim Eval 1').state
  s = imp(s, V17_FILE_2, 'jun-b.csv', 'Sim Eval 1').state
  s = imp(s, V17_FILE_2, 'copy of jun-b.csv', 'Sim Eval 1').state // identical file: no-op
  s = imp(s, V17_OTHER_FILE, 'other.csv', 'Sim Eval 2').state
  const lab = deriveLab(s)
  const byKey = Object.fromEntries(lab.trips.map((t) => [t.tripKey, t]))
  const d2 = lab.trips.filter((t) => t.tradingDay === '2026-06-02' && t.accountLabel === 'Sim Eval 1').slice(0, 2).map((t) => t.tripKey)
  let decisions = confirmIdea(s.decisions, d2, byKey).decisions
  decisions = annotateTrip(decisions, d2[0], { note: 'Synthetic note: waited for the retest', followedRules: 'yes' }).decisions
  s = { ...s, decisions, external: { ...s.external, dayFeesCents: { '2026-06-01': 1250, '2026-06-09': 990 } } }
  s = { ...s, brokerSummaries: [{ id: 'bs-0a0b0c0d0e0f', account: 'Sim Eval 1', from: '2026-06-01', to: '2026-06-09', rows: 22, grossCents: null, feesCents: 2240, netCents: null, winners: null, losers: null, note: 'synthetic', enteredAt: '2026-06-10T01:00:00.000Z' }] }
  return s
}
const META = { archiveId: 'th-' + '1'.repeat(32), revision: 4, savedAt: '2026-06-10T01:30:00.000Z', commit: 'test' }
// everything a restore must bring back (the lot objects compared through their source identity and figures)
const essence = (s) => ({
  imports: s.imports, lotImports: s.lotImports, duplicates: s.duplicates, conflicts: s.conflicts, decisions: s.decisions, external: s.external,
  brokerSummaries: s.brokerSummaries || [],
  lots: Object.fromEntries(Object.entries(s.lots).map(([k, l]) => [k, { a: l.accountLabel, q: l.qty, g: l.grossCents, f: [l.buyFillId, l.sellFillId], src: [l.source.importId, l.source.line, l.source.text] }])),
})

describe('backup -> clean restore -> compare (Trading History Archive v1)', () => {
  it('a history restores exactly: trades, totals per account, imports, setups, notes, fees and broker summaries', () => {
    const s = fullState()
    const { text } = prepareArchive(s, META, {})
    const r = parseArchive(text)
    expect(r.error).toBeUndefined()
    expect(canonical(essence(r.restored.state))).toBe(canonical(essence(s)))
    expect(totals(r.restored.state)).toEqual(totals(s))
    expect(Object.keys(totals(s).byAccount).sort()).toEqual(['Sim Eval 1', 'Sim Eval 2'])
    expect(r.restored.manifest.accounts.map((a) => [a.account, a.trips])).toEqual([['Sim Eval 1', 22], ['Sim Eval 2', 2]])
    // and again: a restored history saved and restored a second time is unchanged
    const again = parseArchive(prepareArchive(r.restored.state, { ...META, revision: 5, savedAt: '2026-06-11T01:30:00.000Z' }, {}).text)
    expect(canonical(essence(again.restored.state))).toBe(canonical(essence(s)))
  })
  it('an older valid archive (no broker summaries, from before V1.2) restores with everything it holds', () => {
    const { brokerSummaries: _drop, ...older } = fullState()
    const { text, archive } = prepareArchive(older, META, {})
    expect(archive.payload.brokerSummaries).toBeUndefined()
    const r = parseArchive(text)
    expect(r.error).toBeUndefined()
    expect(r.restored.state.brokerSummaries).toBeUndefined()
    expect(totals(r.restored.state)).toEqual(totals(older))
  })
  it('damaged, altered or foreign files are refused whole', () => {
    const { text, archive } = prepareArchive(fullState(), META, {})
    const edit = (f) => { const o = JSON.parse(text); f(o); return JSON.stringify(o) }
    const cases = {
      truncated: text.slice(0, text.length - 40),
      empty: '',
      'not JSON': 'trade,history\n1,2',
      'another kind': edit((o) => { o.kind = 'trading-cockpit/something-else' }),
      'a newer version': edit((o) => { o.schemaVersion = 2 }),
      'a row edited': edit((o) => { o.payload.lots[3].text = o.payload.lots[3].text.replace(/,\$?\(?[\d.]+\)?,/, ',$999.00,') }),
      'a row removed': edit((o) => { o.payload.lots.pop() }),
      'the manifest counts changed': edit((o) => { o.manifest.counts.trips += 1 }),
      'the manifest gross changed': edit((o) => { o.manifest.grossCents += 100 }),
      'the revision changed': edit((o) => { o.revision += 1 }),
      'an account renamed in one place': edit((o) => { o.payload.imports[0].accountLabel = 'Sim Eval 9' }),
      'an unsafe key': text.replace('"payload":{', '"payload":{"__proto__":{"x":1},'),
      'a fee edited': edit((o) => { o.payload.external.dayFeesCents['2026-06-01'] = 1 }),
    }
    for (const [what, t] of Object.entries(cases)) {
      const r = parseArchive(t)
      expect(r.error, what).toBeTruthy()
      expect(r.restored, what).toBeUndefined()
    }
    expect(archive.kind).toBe(ARCHIVE_KIND)
  })
})

describe('Download all histories (history-bundle v1): every history file, verbatim, each restorable', () => {
  const registry = { revision: 3, activeId: 'h-2', histories: [
    { id: 'h-1', label: 'Sim Eval 1', type: 'tpt-eval', status: 'archived', createdAt: null, archivedAt: '2026-06-05T00:00:00.000Z', broker: null },
    { id: 'h-2', label: 'Sim Eval 2', type: 'tpt-eval', status: 'active', createdAt: '2026-06-05T00:00:00.000Z', archivedAt: null, broker: null },
    { id: 'h-3', label: 'Empty', type: 'other', status: 'archived', createdAt: null, archivedAt: '2026-06-01T00:00:00.000Z', broker: null },
  ] }
  const one = prepareArchive(imp(imp(emptyState(), V17_FILE_1, 'jun-a.csv', 'Sim Eval 1').state, V17_FILE_2, 'jun-b.csv', 'Sim Eval 1').state, { ...META, archiveId: 'th-' + 'a'.repeat(32) }, {})
  const two = prepareArchive(imp(emptyState(), V17_OTHER_FILE, 'other.csv', 'Sim Eval 2').state, { ...META, archiveId: 'th-' + 'b'.repeat(32) }, {})
  const items = { 'h-1': { kind: 'ok', text: one.text }, 'h-2': { kind: 'ok', text: two.text }, 'h-3': { kind: 'empty' } }
  it('round trip: unzip -> each history file restores to the same trades and totals; accounts stay apart', () => {
    const b = prepareHistoryBundle(registry, items, { createdAt: '2026-06-10T02:00:00.000Z', commit: 'test' })
    expect(b.error).toBeUndefined()
    expect(b.manifest.kind).toBe(BUNDLE_KIND)
    const z = readZip(b.bytes)
    const files = z.entries.filter((e) => e.name.startsWith('histories/'))
    expect(files.map((f) => f.name)).toEqual([expect.stringMatching(/^histories\/01-current-sim-eval-2-/), expect.stringMatching(/^histories\/02-archived-sim-eval-1-/)])
    const back = files.map((f) => parseArchive(new TextDecoder().decode(f.bytes)))
    expect(Object.keys(totals(back[0].restored.state).byAccount)).toEqual(['Sim Eval 2'])
    expect(Object.keys(totals(back[1].restored.state).byAccount)).toEqual(['Sim Eval 1'])
    expect(new TextDecoder().decode(files[1].bytes)).toBe(one.text) // verbatim
    expect(b.manifest.histories.find((h) => h.id === 'h-3')).toMatchObject({ state: 'empty', file: null })
  })
  it('an unreadable history refuses the whole bundle (nothing partial is offered)', () => {
    const b = prepareHistoryBundle(registry, { ...items, 'h-1': { kind: 'ok', text: one.text.slice(0, -10) } }, { createdAt: '2026-06-10T02:00:00.000Z', commit: 't' })
    expect(b.error).toMatch(/could not be read/)
    expect(b.bytes).toBeUndefined()
  })
  it('a damaged or altered bundle does not verify', () => {
    const b = prepareHistoryBundle(registry, items, { createdAt: '2026-06-10T02:00:00.000Z', commit: 't' })
    const flip = new Uint8Array(b.bytes); flip[200] ^= 0xff
    expect(verifyHistoryBundle(flip).error).toBeTruthy()
    expect(verifyHistoryBundle(b.bytes.slice(0, b.bytes.length - 30)).error).toBeTruthy()
    const z = readZip(b.bytes).entries
    const extra = buildZip([...z, { name: '../outside.json', bytes: new TextEncoder().encode('{}') }])
    expect(verifyHistoryBundle(extra).error).toMatch(/not listed in the manifest/)
    expect(verifyHistoryBundle(b.bytes).ok).toBe(true)
  })
})
