// Shadow Ledger V2 — proof that the frozen paper EXAM is unchanged, and that an OLDER client (today's exam reader and
// view, which are byte-identical in this build) degrades safely on the new paper-trade records: it ignores them —
// never shows them as exam calls, never grades them with the MES cost model, never crashes.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { render, screen, within } from '@testing-library/react'
import golden from './fixtures/law-golden.json'
import { gradeCall, roundTripCostPoints, costInR } from './grade.js'
import { assembleCalls, ledgerStats } from './stats.js'
import { makeCallEvent } from './schema.js'
import { makePaperCall, makePaperExit, PAPER_CALL, PAPER_EXIT } from './paper.js'
import ShadowLedger from '../ui/ShadowLedger.jsx'
import { buildExport } from '../export/serialize.js'

const ROOT = process.cwd()
const h = (rel) => createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n')).digest('hex')
const NOW = Date.parse('2026-11-19T12:00:00Z')
// SC-016 (owner ruling D3 = A2, 2026-12-03): the golden file stays the record of 5632af6; on this exam the ruling changes
// exactly these statistics, and nothing else (every grade, n, expR, totals, kill state and verdict are as before):
//   equity     — the same points in the same order, each at the time its result became known (first exit), not the call;
//   runningMin — the kill replay counts the open call c5 at its stop while it is open: -1.8796R, not -0.4369R;
//   verdictBasis — new (before the verdict point: the logged exits only, no open call at its stop).
const SC016 = {
  equity: golden.stats.equity.map((p, i) => ({ ...p, ts: [1500, 2500, 3200][i] })),
  runningMin: -1.8795607843137256,
  verdictBasis: { n: 3, openAtStop: 0, totalNet: golden.stats.totalNet, expR: golden.stats.expR, top3: golden.stats.top3, netMinusTop3: golden.stats.netMinusTop3 },
}

// the exact synthetic exam stream the golden file was generated from (main 5632af6)
const EXAM = [
  { id: 'c1', kind: 'call', instrument: 'MES', direction: 'long', entry: 5000, stop: 4990, target: 5020, setupTag: 'VAL reject', reason: 'r', createdAt: 1000 },
  { id: 'c2', kind: 'call', instrument: 'ES', direction: 'short', entry: 5010.25, stop: 5014.5, target: null, setupTag: '', reason: 'r', createdAt: 2000 },
  { id: 'c3', kind: 'call', instrument: 'MES', direction: 'long', entry: 4800, stop: 4797.75, target: null, setupTag: 'P1-exhaustion-reversion', reason: 'r', createdAt: 3000 },
  { id: 'c4', kind: 'call', instrument: 'ES', direction: 'long', entry: 4900, stop: 4905, target: null, setupTag: 'bad', reason: 'invalid side', createdAt: 3500 },
  { id: 'c5', kind: 'call', instrument: 'MES', direction: 'short', entry: 5100, stop: 5108, target: 5080, setupTag: 'VAL reject', reason: 'open', createdAt: 4000 },
  { id: 'x1', kind: 'exit', callId: 'c1', exitPrice: 5012.5, note: '', createdAt: 1500 },
  { id: 'x2', kind: 'exit', callId: 'c2', exitPrice: 5016, note: '', createdAt: 2500 },
  { id: 'x2b', kind: 'exit', callId: 'c2', exitPrice: 5000, note: 'correction', createdAt: 2600 },
  { id: 'x3', kind: 'exit', callId: 'c3', exitPrice: 4810.25, note: '', createdAt: 3200 },
]

// new-shaped V2 records, as Firestore would hold them: gold, crude, Nasdaq (winners) + an ES paper trade, interleaved
const PAPER = [
  { id: 'p-gc', ...makePaperCall({ instrument: 'GC', direction: 'long', entry: '2400', stop: '2395', target: '', size: '1', setupTag: 'VAL reject', reason: 'gold' }), createdAt: 1100 },
  { id: 'q-gc', ...makePaperExit('p-gc', { exitPrice: '2450' }), createdAt: 1200 },
  { id: 'p-cl', ...makePaperCall({ instrument: 'CL', direction: 'short', entry: '75', stop: '75.2', target: '', size: '2', reason: 'crude' }), createdAt: 2100 },
  { id: 'q-cl', ...makePaperExit('p-cl', { exitPrice: '74' }), createdAt: 2200 },
  { id: 'p-nq', ...makePaperCall({ instrument: 'NQ', direction: 'long', entry: '18000', stop: '17990', target: '', size: '1', reason: 'nasdaq open' }), createdAt: 3600 },
  { id: 'p-es', ...makePaperCall({ instrument: 'ES', direction: 'long', entry: '5000', stop: '4995', target: '', size: '1', reason: 'es paper' }), createdAt: 3700 },
  { id: 'q-es', ...makePaperExit('p-es', { exitPrice: '4990' }), createdAt: 3800 },
  // a malformed / hostile shape: a paper exit pointing at an EXAM call id must not become an exam exit
  { id: 'q-bad', kind: PAPER_EXIT, schema: 2, paperId: 'c5', exitPrice: 1, createdAt: 4100 },
]
const MIXED = [...EXAM.slice(0, 2), ...PAPER.slice(0, 3), ...EXAM.slice(2), ...PAPER.slice(3)]

describe('LAW lock: the exam files are byte-for-byte unchanged (same pins as owner-ux-repairs.test.jsx)', () => {
  it('law text, grading, stats, schema, persistence and the exam view', () => {
    expect(h('docs/SHADOW_LEDGER_LAW.md')).toBe('56d77e15f3ea97e906f24972bbff1a5e4e8cf488dc3ce36e7df8a7c62c50fcc3')
    expect(h('src/shadow/grade.js')).toBe('c6d4b6ba3927b3da7de01e644cc0ed0be1080efdca3ca9ceb8475809972de5d1')
    // SC-016: stats.js changed under the owner's ruling D3 = A2 (2026-12-03), the one permitted edit of a frozen exam file
    expect(h('src/shadow/stats.js')).toBe('cb724238b92423c0fc2f4cd9214db3d880d3025f0132af888e9b5cfeaae3ff19')
    expect(h('src/shadow/schema.js')).toBe('236eba36444c76be4d130208a23090d9fffa77c03df2d8890dd10640f1631dc4')
    expect(h('src/shadow/firestore.js')).toBe('a1f22041c143e4f6e5dca0471148c3377a2d77c0fb60df0fc44996f8c654fddc')
    expect(h('src/ui/ShadowLedger.jsx')).toBe('dec4204c5a1a339125f6a02358aa195124af5db8763a619afb5e4590708a1429')
  })
})

describe('golden ES/MES exam outputs (generated at main 5632af6, before V2)', () => {
  it('MES cost model constants', () => {
    expect(roundTripCostPoints()).toBe(golden.roundTripCostPoints)
    expect(costInR(5000, 4990)).toBe(golden.costInR_5000_4990)
  })
  it('every grade and every ledger statistic is identical', () => {
    const calls = assembleCalls(EXAM)
    expect(calls.map((c) => [c.id, c.grade, c.exit, c.corrected, c.open])).toEqual(golden.grades)
    expect(ledgerStats(calls, { now: NOW })).toEqual({ ...golden.stats, ...SC016 })
  })
  it('the exam call builder still coerces any non-ES/MES instrument to MES (unchanged legacy behaviour)', () => {
    expect(makeCallEvent({ instrument: 'NQ', direction: 'x', entry: '1', stop: '0', target: '', reason: 'a' })).toEqual(golden.makeCallEventNQ)
  })
})

describe('backward compatibility: today\'s exam reader on a stream that also holds V2 paper records', () => {
  it('assembleCalls / ledgerStats give EXACTLY the golden results — paper records are ignored, never MES-graded', () => {
    const calls = assembleCalls(MIXED)
    expect(calls.map((c) => [c.id, c.grade, c.exit, c.corrected, c.open])).toEqual(golden.grades)
    expect(ledgerStats(calls, { now: NOW })).toEqual({ ...golden.stats, ...SC016 })
    expect(calls.some((c) => c.kind === PAPER_CALL || ['GC', 'CL', 'NQ'].includes(c.instrument))).toBe(false)
    // the stray paper exit on exam call c5 did not close it
    expect(calls.find((c) => c.id === 'c5').open).toBe(true)
  })
  it('the calibration roll-up App derives from the exam stream is unchanged', () => {
    const roll = (ev) => assembleCalls(ev).filter((c) => !c.open && c.grade && c.grade.valid).map((c) => ({ setupTag: c.setupTag, netR: c.grade.netR }))
    expect(roll(MIXED)).toEqual(roll(EXAM))
  })
  it('the frozen exam view renders the mixed stream without error and shows no paper trade', () => {
    const { container } = render(<ShadowLedger events={MIXED} error="" onSubmitCall={() => {}} onLogExit={() => {}} tagSuggestions={[]} />)
    expect(screen.getByText(/Open calls · 1/)).toBeTruthy()
    expect(screen.getByText(/Graded calls · 3/)).toBeTruthy()
    const text = container.textContent
    for (const s of ['GC', 'CL 75', 'NQ 18000', 'gold', 'crude', 'nasdaq open', 'es paper']) expect(text).not.toContain(s)
    expect(within(container.querySelector('.sl-dash')).getByText('3')).toBeTruthy()
  })
  it('a full export carries the paper records verbatim (kept with the ledger)', () => {
    const exp = buildExport({ shadow: MIXED.map(({ id, ...data }) => ({ id, data })) }, { exportedAt: '2026-11-19T12:00:00Z', appCommit: 'test' })
    const docs = JSON.stringify(exp)
    expect(docs).toContain('"paper-call"')
    expect(docs).toContain('"GC"')
  })
  it('a malformed exam record the old reader might meet stays as before (no new behaviour introduced)', () => {
    // documented limitation: a hand-crafted kind:'call' with a non-ES root would still be MES-graded by the frozen reader;
    // V2 never writes kind 'call', so this shape is not produced by any client.
    const c = assembleCalls([{ id: 'z', kind: 'call', instrument: 'GC', direction: 'long', entry: 10, stop: 9, createdAt: 1 }])[0]
    expect(c.grade).toEqual(gradeCall({ ...c }))
  })
})
