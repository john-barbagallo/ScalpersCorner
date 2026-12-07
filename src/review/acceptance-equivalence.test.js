// S4 FINAL ACCEPTANCE — end-to-end equivalence of the optimised Lab pipeline with the ACCEPTED v0.1 pipeline, and
// export/restore parity, on randomised synthetic histories written as real Performance CSV text.
//
// OLD = frozen base-78c3abf copies (src/test/fixtures/review/reference/*-v0.1.js): parser, store, reconstruction and
//       deriveLab. NEW = the branch. reconcile / analytics / fifo / csv / time are byte-identical to base (checked
//       below), so both pipelines share them. ideas.js gained operations in S7 (move / merge ideas / remove, and a
//       merge whose joined text would not save is refused): deriveLab-v0.1 still imports the live ideas.js, so its
//       suggestions / orphans / inconsistent ideas and every pre-S7 operation are compared separately against the
//       frozen ideas-v0.1.js below. NEW's analytics.study (S7) is the only key OLD does not have.
// Compared IN FULL (deep equality), not only totals: lots with source provenance, import records, duplicates,
// conflicts, round trips (keys, boundaries, legs, ordering, flags, notes, source lines), issues, reconciliation
// checks, suggestions, orphans, inconsistent ideas and every analytics figure.
// Histories cover: long + short, partial fills / exits, scale-ins, reversals, overlapping exports, truncated
// (incomplete) exports, exact duplicate rows, conflicting lot identities, two accounts sharing fill ids, three
// contract months / roots, same-second (provisional) fills, the 18:00 ET roll and the 2026-11-01 DST fall-back.

import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parsePerformanceCsv } from './performance.js'
import { emptyState, addImport, setDecisions, setDayFee, setExternal } from './store.js'
import { deriveLab } from './index.js'
import { confirmIdea, annotateIdea, annotateTrip } from './ideas.js'
import { prepareArchive, parseArchive } from './archive.js'
import { sha256Hex } from './sha256.js'
import { parsePerformanceCsv as parseV01 } from '../test/fixtures/review/reference/performance-v0.1.js'
import { emptyState as emptyV01, addImport as addImportV01 } from '../test/fixtures/review/reference/store-v0.1.js'
import { deriveLab as deriveV01 } from '../test/fixtures/review/reference/index-v0.1.js'
import { HEADER } from '../test/fixtures/review/fixtures.js'
import * as IDEAS_V01 from '../test/fixtures/review/reference/ideas-v0.1.js'
import * as IDEAS from './ideas.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const REF = path.join(here, '..', 'test', 'fixtures', 'review', 'reference')

// ---- the reference copies really are the accepted base code --------------------------------------------------
describe('reference copies = accepted base 78c3abf', () => {
  let git = true
  try { execSync('git cat-file -e 78c3abf', { cwd: here, stdio: 'ignore' }) } catch { git = false }
  // without git the identity checks are SKIPPED visibly (reported as skipped), never passed silently
  const itGit = git ? it : it.skip
  const unpoint = (s) => s.split(/\r?\n/).slice(2).join('\n')
    .replace(/'\.\.\/\.\.\/\.\.\/\.\.\/review\//g, "'./").replace(/-v0\.1\.js'/g, ".js'")
  itGit.each(['reconstruct', 'store', 'performance', 'index', 'ideas'])('%s-v0.1.js equals base except its two header lines and re-pointed imports', (name) => {
    const base = execSync(`git show 78c3abf:src/review/${name}.js`, { cwd: here }).toString().replace(/\r\n/g, '\n')
    const ref = unpoint(fs.readFileSync(path.join(REF, `${name}-v0.1.js`), 'utf8'))
    expect(ref.trimEnd()).toBe(base.trimEnd())
  })
  itGit.each(['reconcile', 'analytics', 'fifo', 'csv', 'time', 'config', 'sha256'])('%s.js is unchanged since base (shared by both pipelines)', (name) => {
    expect(() => execSync(`git diff --quiet 78c3abf -- src/review/${name}.js`, { cwd: path.join(here, '..', '..') })).not.toThrow()
  })
  // SC-R1.2 (audit SC-003): package.js takes the ONE trade-key rule from import/identity.js, so a NinjaTrader decision it
  // wrote reads back. Exactly these lines differ from base; any other change fails here.
  itGit('package.js equals base except the SC-R1.2 trade-key rule', () => {
    const base = execSync('git show 78c3abf:src/review/package.js', { cwd: here }).toString().replace(/\r\n/g, '\n')
    const now = fs.readFileSync(path.join(here, 'package.js'), 'utf8').replace(/\r\n/g, '\n')
    const OLD_RULE = /\/\/ account \| contract \| first fill id[^\n]*\nconst isTripKey = [^\n]*\n/
    const ANCHOR = 'import { IDEA_TEXT_FIELDS'
    expect(base.match(OLD_RULE)).toHaveLength(1)
    expect(base.split(ANCHOR)).toHaveLength(2)
    expect(now).toBe(base.replace(OLD_RULE, '').replace(ANCHOR, "import { isTripKey } from '../import/identity.js'\n" + ANCHOR))
  })
})

// ---- synthetic Performance CSV generator ------------------------------------------------------------------------
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 } }
const pad = (n) => String(n).padStart(2, '0')
// wall-clock minutes since 2026-01-01 00:00 (naive calendar) -> "MM/DD/YYYY HH:MM:SS"
const wall = (sec) => { const d = new Date(Date.UTC(2026, 0, 1) + sec * 1000); return `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` }
const secOf = (y, m, d, h, mi) => (Date.UTC(y, m - 1, d, h, mi) - Date.UTC(2026, 0, 1)) / 1000
const money = (c) => (c < 0 ? `$(${(-c / 100).toFixed(2)})` : `$${(c / 100).toFixed(2)}`)
const SPEC = { ES: { tick: 0.25, pv: 50 }, MES: { tick: 0.25, pv: 5 } }

// One account/contract: simulated fills -> FIFO-matched Performance rows (row text + exit time for slicing).
function stream(rand, { symbol, startSec, nFills, idBase }) {
  const root = symbol.replace(/[A-Z]\d+$/, '')
  const { tick, pv } = SPEC[root]
  const fills = []
  let pos = 0, t = startSec, id = idBase, px = 20000 + Math.floor(rand() * 400)
  for (let i = 0; i < nFills; i++) {
    t += rand() < 0.15 ? 0 : 20 + Math.floor(rand() * 900) // ~15% same-second fills
    px += Math.floor(rand() * 13) - 6
    let side, qty
    if (pos === 0) { side = rand() < 0.5 ? 'buy' : 'sell'; qty = 1 + Math.floor(rand() * 3) }
    else {
      const closing = rand() < 0.6
      side = closing ? (pos > 0 ? 'sell' : 'buy') : (pos > 0 ? 'buy' : 'sell') // else scale in
      qty = closing && rand() < 0.25 ? Math.abs(pos) + 1 + Math.floor(rand() * 2) : 1 + Math.floor(rand() * 2) // reversals
    }
    fills.push({ id: id++, side, qty, ticks: px, t })
    pos += side === 'buy' ? qty : -qty
  }
  if (pos !== 0) { t += 120; fills.push({ id: id++, side: pos > 0 ? 'sell' : 'buy', qty: Math.abs(pos), ticks: px, t }) }
  const open = [], rows = []
  for (const f of fills) {
    let q = f.qty
    while (q > 0 && open.length && open[0].side !== f.side) {
      const o = open[0], m = Math.min(q, o.qty)
      const buy = o.side === 'buy' ? o : f, sell = o.side === 'buy' ? f : o
      const pnl = (sell.ticks - buy.ticks) * Math.round(pv * tick * 100) * m
      const dur = Math.abs(sell.t - buy.t)
      rows.push({
        exit: Math.max(buy.t, sell.t),
        text: [symbol, '-2', '0', tick.toFixed(2), buy.id, sell.id, m, (buy.ticks * tick).toFixed(2), (sell.ticks * tick).toFixed(2), money(pnl), wall(buy.t), wall(sell.t), `${Math.floor(dur / 60)}min ${dur % 60}sec`].join(','),
      })
      o.qty -= m; q -= m
      if (o.qty === 0) open.shift()
    }
    if (q > 0) open.push({ ...f, qty: q })
  }
  return rows
}

// A randomised history: several streams, then a set of overlapping / truncated daily exports with defects.
function history(seed) {
  const rand = rng(seed)
  const base = [
    // ordinary weekdays, the 18:00 ET roll, and the DST fall-back night (01:00–01:59 occurs twice)
    secOf(2026, 10, 12, 9, 35), secOf(2026, 10, 13, 17, 40), secOf(2026, 10, 31, 23, 50), secOf(2026, 11, 2, 10, 0),
  ][seed % 4]
  const A = [
    ...stream(rand, { symbol: 'ESZ6', startSec: base, nFills: 25 + Math.floor(rand() * 25), idBase: 1_000_000 + seed * 10_000 }),
    ...stream(rand, { symbol: 'ESH7', startSec: base + 3600, nFills: 15, idBase: 2_000_000 + seed * 10_000 }),
    ...stream(rand, { symbol: 'MESZ6', startSec: base + 600, nFills: 15, idBase: 3_000_000 + seed * 10_000 }),
  ].sort((a, b) => a.exit - b.exit)
  const B = stream(rand, { symbol: 'ESZ6', startSec: base + 1800, nFills: 20, idBase: 4_000_000 + seed * 10_000 }).sort((a, b) => a.exit - b.exit)
  const files = []
  // overlapping cumulative exports for account A, the first two TRUNCATED mid-history (incomplete exports)
  const cut1 = Math.floor(A.length * 0.35), cut2 = Math.floor(A.length * 0.7)
  files.push({ account: 'Eval A', name: 'a-day1.csv', rows: A.slice(0, cut1) })
  files.push({ account: 'Eval A', name: 'a-day2.csv', rows: A.slice(Math.floor(cut1 / 2), cut2) })
  // an exact duplicate row inside one file
  const day3 = A.slice(0, A.length)
  if (day3.length > 3 && rand() < 0.7) day3.splice(2, 0, day3[1])
  files.push({ account: 'Eval A', name: 'a-day3.csv', rows: day3 })
  // a conflicting copy of an already-imported row (same fill pair, different price/P&L)
  if (rand() < 0.5 && A.length > 4) {
    const r = A[3].text.split(',')
    r[8] = (Number(r[8]) + 0.25).toFixed(2)
    files.push({ account: 'Eval A', name: 'a-edited.csv', rows: [{ exit: A[3].exit, text: r.join(',') }] })
  }
  // account B, and (sometimes) account B re-importing A's fills under its own name
  files.push({ account: 'Eval B', name: 'b.csv', rows: B })
  if (rand() < 0.3) files.push({ account: 'Eval B', name: 'b-wrong.csv', rows: A.slice(0, 3) })
  return files.map((f) => ({ ...f, text: [HEADER, ...f.rows.map((r) => r.text)].join('\n') + '\n' }))
}

function runNew(files) {
  let s = emptyState()
  for (const f of files) {
    const meta = { importId: sha256Hex(f.text), fileName: f.name, accountLabel: f.account, timeZone: 'America/New_York' }
    s = addImport(s, parsePerformanceCsv(f.text, meta), meta).state
  }
  return s
}
function runOld(files) {
  let s = emptyV01()
  for (const f of files) {
    const meta = { importId: sha256Hex(f.text), fileName: f.name, accountLabel: f.account, timeZone: 'America/New_York' }
    s = addImportV01(s, parseV01(f.text, meta), meta).state
  }
  return s
}
// the new import record carries one extra field (the verbatim header line); everything else must be identical
// NEW minus the S7 study — asserted present exactly when the aggregates are (reconciled data), then removed
function withoutStudy(lab) {
  if (lab.analytics === null) return lab
  expect(lab.analytics.study.version).toBe('IDEA-METRICS-1')
  const { study, ...analytics } = lab.analytics
  return { ...lab, analytics }
}
// every operation v0.1 had gives the same result in S7 (same inputs, same decisions out, same errors)
function sameIdeaOps(lab, decisions) {
  const T = lab.tripsByKey
  for (const [x, y] of [[IDEAS.suggestIdeas(lab.trips, decisions), IDEAS_V01.suggestIdeas(lab.trips, decisions)],
    [IDEAS.orphanedIdeas(decisions, T), IDEAS_V01.orphanedIdeas(decisions, T)], [IDEAS.inconsistentIdeas(decisions, T), IDEAS_V01.inconsistentIdeas(decisions, T)]]) expect(x).toStrictEqual(y)
  for (const sg of lab.suggestions) expect(IDEAS.confirmIdea(decisions, sg.tripKeys, T)).toStrictEqual(IDEAS_V01.confirmIdea(decisions, sg.tripKeys, T))
  const keys = lab.trips.slice(0, 4).map((t) => t.tripKey)
  expect(IDEAS.mergeIntoIdea(decisions, keys, T)).toStrictEqual(IDEAS_V01.mergeIntoIdea(decisions, keys, T))
  for (const id of Object.keys(decisions.ideas)) {
    expect(IDEAS.splitIdea(decisions, id, 1)).toStrictEqual(IDEAS_V01.splitIdea(decisions, id, 1))
    expect(IDEAS.dissolveIdea(decisions, id)).toStrictEqual(IDEAS_V01.dissolveIdea(decisions, id))
    expect(IDEAS.annotateIdea(decisions, id, { thesis: 't' })).toStrictEqual(IDEAS_V01.annotateIdea(decisions, id, { thesis: 't' }))
  }
  for (const k of keys) {
    expect(IDEAS.markIndependent(decisions, k, T)).toStrictEqual(IDEAS_V01.markIndependent(decisions, k, T))
    expect(IDEAS.annotateTrip(decisions, k, { stopMoved: 'no' })).toStrictEqual(IDEAS_V01.annotateTrip(decisions, k, { stopMoved: 'no' }))
  }
}

const withoutHeader = (state) => ({ ...state, imports: state.imports.map(({ header, ...rest }) => rest) })
function annotate(state, lab) {
  let d = state.decisions
  for (const sg of lab.suggestions) {
    const r = confirmIdea(d, sg.tripKeys, lab.tripsByKey)
    if (!r.error) d = r.decisions
  }
  const ids = Object.keys(d.ideas)
  if (ids.length) d = annotateIdea(d, ids[0], { thesis: 'drive to PDH', setupTag: 'ORB', note: 'scaled out early' }).decisions
  if (lab.trips[0]) d = annotateTrip(d, lab.trips[0].tripKey, { plannedStop: 5000, entryReason: 'break of IB', stopMoved: 'yes' }).decisions
  return d
}

const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1)
const totals = { lots: 0, trips: 0, provisional: 0, conflicts: 0, duplicates: 0, edgeOrIssue: 0, warnings: 0, reversals: 0, ideas: 0, dst: 0 }

describe('optimised pipeline == accepted v0.1 pipeline (complete output)', () => {
  it.each(SEEDS)('history %i', (seed) => {
    const files = history(seed)
    const sNew = runNew(files), sOld = runOld(files)
    expect(sNew.lots).toStrictEqual(sOld.lots) // every lot incl. source provenance (importId, file, line, verbatim text)
    expect(sNew.lotImports).toStrictEqual(sOld.lotImports)
    expect(withoutHeader(sNew)).toStrictEqual(sOld) // imports (minus header), duplicates, conflicts, decisions, external
    const a = deriveLab(sNew), b = deriveV01(sOld)
    sameIdeaOps(a, sNew.decisions)
    expect(withoutStudy(a)).toStrictEqual(b) // trips, issues, tripsByKey, recon, suggestions, orphans, inconsistent, timeZones, analytics

    // with confirmed ideas, annotations and fees (analytics inputs), on both pipelines
    const d = annotate(sNew, a)
    let n2 = setDecisions(sNew, d), o2 = setDecisions(sOld, d)
    const day = a.trips[0]?.tradingDay
    if (day) { n2 = setDayFee(n2, day, 437); o2 = setDayFee(o2, day, 437) }
    n2 = setExternal(n2, { reportNote: 'typed from Tradovate summary' }); o2 = setExternal(o2, { reportNote: 'typed from Tradovate summary' })
    sameIdeaOps(deriveLab(n2), d)
    expect(withoutStudy(deriveLab(n2))).toStrictEqual(deriveV01(o2)) // cached reconstruction (same lots object) + new decisions
    expect(deriveLab(n2)).toEqual(deriveLab(n2)) // repeat call from the cache is stable

    totals.lots += Object.keys(sNew.lots).length
    totals.trips += a.trips.length
    totals.provisional += a.trips.filter((t) => t.provisional).length
    totals.conflicts += sNew.conflicts.length
    totals.duplicates += sNew.duplicates.length
    totals.edgeOrIssue += a.issues.length + a.trips.filter((t) => t.atExportEdge).length
    totals.warnings += sNew.imports.reduce((x, i) => x + i.warnings.length, 0)
    totals.reversals += a.trips.filter((t) => t.reversalIn).length
    totals.ideas += Object.keys(d.ideas).length
    totals.dst += a.trips.filter((t) => t.entryTradingDay === '2026-11-01' || t.tradingDay === '2026-11-02').length
  })

  it('the 40 histories really exercised every case', () => {
    if (process.env.ACCEPTANCE_REPORT) process.stdout.write(`ACCEPTANCE ${JSON.stringify(totals)}\n`) // evidence only
    expect(totals.lots).toBeGreaterThan(1500)
    for (const k of Object.keys(totals)) expect(totals[k], k).toBeGreaterThan(0)
  })
})

describe('export → restore reproduces the complete history without the CSVs', () => {
  it.each(SEEDS.slice(0, 20))('history %i', (seed) => {
    const files = history(seed)
    let s = runNew(files)
    const lab = deriveLab(s)
    let d = annotate(s, lab)
    s = setDecisions(s, d)
    if (lab.trips[0]) s = setDayFee(s, lab.trips[0].tradingDay, 1234)
    s = setExternal(s, { reportFeesCents: 5555, reportNote: 'from statement' })
    const meta = { archiveId: 'th-' + 'c'.repeat(32), revision: 3, savedAt: '2026-11-03T22:00:00.000Z', commit: 'acceptance' }
    const { text, error } = prepareArchive(s, meta, {})
    expect(error).toBeUndefined()
    const r = parseArchive(text)
    expect(r.error).toBeUndefined()
    expect(r.restored.state).toStrictEqual(s) // lots, imports, duplicates, conflicts, ideas, notes, fees — everything
    expect(deriveLab(r.restored.state)).toStrictEqual(deriveLab(s))
    // and it still equals the ACCEPTED pipeline run directly on the original CSVs
    expect(deriveLab(r.restored.state)).toEqual(deriveV01(setExternal(setDecisions(lab.trips[0] ? setDayFee(runOld(files), lab.trips[0].tradingDay, 1234) : runOld(files), d), { reportFeesCents: 5555, reportNote: 'from statement' })))
  })
})

describe('an import conflict never silently changes accepted figures', () => {
  it.each(SEEDS.slice(0, 10))('history %i', (seed) => {
    const files = history(seed).filter((f) => f.name !== 'a-edited.csv' && f.name !== 'b-wrong.csv')
    const before = runNew(files)
    const labBefore = deriveLab(before)
    const first = Object.values(before.lots)[0]
    const edited = first.source.text.split(',')
    edited[7] = (Number(edited[7]) - 0.25).toFixed(2) // a different buy price for the same fill pair
    const text = [HEADER, edited.join(',')].join('\n') + '\n'
    const meta = { importId: sha256Hex(text), fileName: 'conflict.csv', accountLabel: first.accountLabel, timeZone: 'America/New_York' }
    const after = addImport(before, parsePerformanceCsv(text, meta), meta).state
    const labAfter = deriveLab(after)
    expect(after.lots).toStrictEqual(before.lots) // the accepted record is kept, byte for byte
    expect(labAfter.trips).toStrictEqual(labBefore.trips) // round trips unchanged
    expect(after.conflicts.at(-1).other.text).toBe(edited.join(',')) // evidence kept
    expect(labAfter.recon.ok).toBe(false)
    expect(labAfter.analytics).toBeNull() // every aggregate is WITHHELD, never recomputed on disputed data
  })
})
