// V2.2 EVALUATION WORKSPACES — identity, attribution, legacy migration (evidence only), read-only archives, device
// notes. SYNTHETIC records only, over real (fake-)IndexedDB transactions where the device is involved.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import {
  newEvalId, isEvalId, validateCloudRegistry, registryDoc, planSetup, planFirst, planStartFresh, planRename, evalOf, recordsFor,
  sessionsFor, sessionDocId, assignmentMap, assignmentId, attributionSummary, summaryBalances, UNASSIGNED,
} from './evaluations.js'
import { proposeCloud, proposeLocalDays, migrationTotals, totalsBalance } from './evidence.js'
import { setWriteEval, withEval, getWriteEval, writeEvalReadOnly } from './writeEval.js'
import { evalScope, copyLegacyLocal, readLegacyLocal, readLedger, ledgerKey, unassignedLocal } from './localScope.js'
import { labStorageScope, historyDbName } from '../review/storageScope.js'
import { createHistoryManager, PRIMARY_HISTORY_ID, validateLinks } from '../review/histories.js'
import { emptyState } from '../review/store.js'
import { createAutosave } from '../review/autosave.js'
import { importText, toCsv, row } from '../test/fixtures/review/fixtures.js'
import { dayNoteKey, dayNotesRecord, readDayNotes } from '../journal/dayNoteStore.js'
import { disciplineKey, disciplineRecord, readDiscipline } from '../discipline/disciplineStore.js'

vi.setConfig({ testTimeout: 30000 })

let n = 0
const rand = () => String(++n).padStart(16, 'a').replace(/[^0-9a-f]/g, 'b').slice(-16)
const NOW = new Date('2026-11-07T12:00:00.000Z')
const local = (over = {}) => ({ revision: 2, activeId: 'h-0000000000000002', histories: [
  { id: PRIMARY_HISTORY_ID, label: 'TPT 50K Eval #2', type: 'tpt-eval', status: 'archived', createdAt: null, archivedAt: '2026-11-01T00:00:00.000Z', broker: null },
  { id: 'h-0000000000000002', label: 'TPT 50K Eval #3', type: 'tpt-eval', status: 'active', createdAt: '2026-11-01T00:00:00.000Z', archivedAt: null, broker: null },
], ...over })

describe('evaluation identity', () => {
  it('ids are random, immutable-shaped and never derived from a name, date or label', () => {
    const a = newEvalId(), b = newEvalId()
    expect(isEvalId(a) && isEvalId(b)).toBe(true)
    expect(a).not.toBe(b)
    expect(isEvalId('e-TPT50K')).toBe(false)
    expect(isEvalId('h-0000000000000002')).toBe(false)
  })
  it('setup gives one evaluation per device history, keeps status, and names the current one current', () => {
    const p = planSetup(local(), { now: NOW, rand })
    expect(p.error).toBeUndefined()
    expect(p.registry.evaluations).toHaveLength(2)
    const cur = p.registry.evaluations.find((e) => e.id === p.registry.activeId)
    expect(cur.label).toBe('TPT 50K Eval #3')
    expect(p.registry.evaluations.find((e) => e.label === 'TPT 50K Eval #2').status).toBe('archived')
    expect(Object.keys(p.links).sort()).toEqual(['h-0000000000000002', PRIMARY_HISTORY_ID])
    expect(validateCloudRegistry(registryDoc(p.registry)).registry).toBeTruthy()
  })
  it('an unnamed history needs a name and type before setup (no silent default)', () => {
    const one = { revision: 0, activeId: PRIMARY_HISTORY_ID, implicit: true, histories: [{ id: PRIMARY_HISTORY_ID, label: null, type: null, status: 'active', createdAt: null, archivedAt: null, broker: null }] }
    expect(planSetup(one).error).toMatch(/name/)
    expect(planSetup(one, { names: { [PRIMARY_HISTORY_ID]: 'Eval 1' } }).error).toMatch(/type/)
    expect(planSetup(one, { names: { [PRIMARY_HISTORY_ID]: 'Eval 1' }, types: { [PRIMARY_HISTORY_ID]: 'tpt-eval' } }).registry.evaluations[0].label).toBe('Eval 1')
  })
  it('start fresh archives the current evaluation and adds one: nothing removed, renamed or reactivated', () => {
    const p = planSetup(local(), { now: NOW, rand }).registry
    const f = planStartFresh(p, { label: 'TPT 50K Eval #3', type: 'tpt-eval', now: NOW, rand }) // a reused NAME is fine: ids differ
    expect(f.registry.revision).toBe(p.revision + 1)
    expect(f.registry.evaluations).toHaveLength(3)
    for (const e of p.evaluations) {
      const after = f.registry.evaluations.find((x) => x.id === e.id)
      expect(after.label).toBe(e.label)
      expect(after.status).toBe('archived')
    }
    expect(f.registry.activeId).toBe(f.id)
    expect(f.registry.evaluations.filter((e) => e.label === 'TPT 50K Eval #3').map((e) => e.id)).toHaveLength(2)
  })
  it('the validator refuses two current evaluations, a newer schema, malformed ids', () => {
    const p = planFirst({ now: NOW, rand }).registry
    const d = registryDoc(p)
    expect(validateCloudRegistry({ ...d, schema: 2 }).newer).toBe(true)
    const two = registryDoc(planStartFresh(p, { label: 'B', type: 'other', now: NOW, rand }).registry)
    for (const e of Object.values(two.evaluations)) { e.status = 'active'; e.archivedAt = null }
    expect(validateCloudRegistry(two).error).toMatch(/exactly one/)
    expect(validateCloudRegistry({ ...d, evaluations: { 'e-x': d.evaluations[p.activeId] } }).error).toBeTruthy()
    expect(planRename(p, p.activeId, 'Renamed').registry.evaluations[0].label).toBe('Renamed')
  })
})

describe('attribution: a record belongs to its own evalId, else an explicit assignment, else unassigned', () => {
  const E1 = 'e-1111111111111111', E2 = 'e-2222222222222222'
  const J = [
    { id: 'a', evalId: E1, outcome: { pnl: 100 } },
    { id: 'b', evalId: E2, outcome: { pnl: -40 } },
    { id: 'c', outcome: { pnl: 25 } }, // legacy, assigned below
    { id: 'd', outcome: { pnl: 7 } }, // legacy, unassigned
  ]
  const am = assignmentMap([{ id: 'journal~c', collection: 'journal', docId: 'c', evalId: E1 }, { id: 'journal~a', collection: 'journal', docId: 'a', evalId: E2 }, { id: 'bogus', collection: 'journal', docId: 'd', evalId: E2 }])
  it('own evalId wins over any assignment; malformed assignments are ignored', () => {
    expect(evalOf('journal', J[0], am)).toBe(E1)
    expect(evalOf('journal', J[2], am)).toBe(E1)
    expect(evalOf('journal', J[3], am)).toBe(UNASSIGNED)
  })
  it('each workspace shows only its records; legacy mode shows every record (V2.1)', () => {
    expect(recordsFor('journal', J, { mode: 'workspace', evalId: E1, assignments: am }).map((r) => r.id)).toEqual(['a', 'c'])
    expect(recordsFor('journal', J, { mode: 'workspace', evalId: E2, assignments: am }).map((r) => r.id)).toEqual(['b'])
    expect(recordsFor('journal', J, { mode: 'workspace', evalId: UNASSIGNED, assignments: am }).map((r) => r.id)).toEqual(['d'])
    expect(recordsFor('journal', J, { mode: 'legacy' })).toBe(J)
    expect(recordsFor('journal', J, { mode: 'workspace', evalId: '(none)', assignments: am })).toEqual([])
  })
  it('the summary counts every record once and the workspaces add up to the total', () => {
    const reg = { evaluations: [{ id: E1 }, { id: E2 }] }
    const s = attributionSummary(J, reg, am)
    expect(s.total).toBe(4)
    expect(s.totalCents).toBe(9200)
    expect(summaryBalances(s)).toBe(true)
    expect(s.rows.find((r) => r.evalId === E1).netCents).toBe(12500)
  })
  it('session documents: a same-day restart gives each evaluation its own document', () => {
    expect(sessionDocId(E1, '2026-11-07')).toBe(`${E1}_2026-11-07`)
    expect(sessionDocId(null, '2026-11-07')).toBe('2026-11-07')
    const all = {
      '2026-11-06': { id: '2026-11-06', tradeDate: '2026-11-06' },
      [`${E1}_2026-11-07`]: { id: `${E1}_2026-11-07`, tradeDate: '2026-11-07', evalId: E1, plan: { note: 'old' } },
      [`${E2}_2026-11-07`]: { id: `${E2}_2026-11-07`, tradeDate: '2026-11-07', evalId: E2, plan: { note: 'new' } },
    }
    expect(sessionsFor(all, { mode: 'workspace', evalId: E2, assignments: new Map() })['2026-11-07'].plan.note).toBe('new')
    expect(sessionsFor(all, { mode: 'workspace', evalId: E1, assignments: new Map() })['2026-11-06']).toBeUndefined()
    expect(Object.keys(sessionsFor(all, { mode: 'workspace', evalId: UNASSIGNED, assignments: new Map() }))).toEqual(['2026-11-06'])
    // a legacy build never saw workspace documents
    expect(Object.keys(sessionsFor(all, { mode: 'legacy' }))).toEqual(['2026-11-06'])
  })
  it('assignment ids are collection~docId for journal and sessions only (never the Shadow Ledger)', () => {
    expect(assignmentId('journal', 'x')).toBe('journal~x')
    expect(assignmentId('shadow', 'x')).toBeNull()
    expect(assignmentId('journal', 'a/b')).toBeNull()
  })
})

describe('legacy migration: evidence only, never by date or label alone', () => {
  const E1 = 'e-1111111111111111', E2 = 'e-2222222222222222'
  const linked = [
    { evalId: E1, fills: new Set(['eval 2|100', 'eval 2|101', 'eval 2|200', 'eval 2|201']), labelDays: new Set(['eval 2|2026-10-05']) },
    { evalId: E2, fills: new Set(['eval 3|300', 'eval 3|301', 'eval 2|900', 'eval 2|901']), labelDays: new Set(['eval 3|2026-10-12']) },
  ]
  const csv = (id, label, fills, pnl = null) => ({ id, source: 'tradovate-csv', accountLabel: label, importedFillIds: fills, outcome: { pnl }, roundTrip: { grossPnl: 10 } })
  it('a CSV entry whose every fill is in one evaluation\'s history is proposed for it', () => {
    const r = proposeCloud({ journal: [csv('j1', 'Eval 2', ['100', '101']), csv('j2', 'EVAL  3', ['300', '301'])], sessions: [] }, linked)
    expect(r.proposals.map((p) => [p.docId, p.evalId])).toEqual([['j1', E1], ['j2', E2]])
  })
  it('partial fills, unknown fills, the same label on another evaluation, manual entries and sessions stay unassigned', () => {
    const r = proposeCloud({
      journal: [
        csv('p', 'Eval 2', ['100', '999']), // one fill not in any history
        csv('l', 'Eval 3', ['100', '101']), // the fills exist, but under another label
        { id: 'm', source: 'manual-entry', accountLabel: 'Eval 2', ts: '2026-10-05T15:00:00Z' }, // label + date only
        { id: 'own', evalId: E2 },
      ],
      sessions: [{ id: '2026-10-05', tradeDate: '2026-10-05' }], // date only
    }, linked)
    expect(r.proposals).toEqual([])
    expect(r.unassigned.map((u) => u.docId).sort()).toEqual(['2026-10-05', 'l', 'm', 'p'])
    expect(r.owned).toBe(1)
  })
  it('fills found in histories of TWO evaluations are ambiguous -> unassigned', () => {
    const both = [...linked, { evalId: 'e-3333333333333333', fills: new Set(['eval 2|100', 'eval 2|101']), labelDays: new Set() }]
    const r = proposeCloud({ journal: [csv('j1', 'Eval 2', ['100', '101'])], sessions: [] }, both)
    expect(r.unassigned).toEqual([{ collection: 'journal', docId: 'j1', reason: 'ambiguous' }])
  })
  it('records already assigned are not proposed again (a resumed migration adds nothing)', () => {
    const am = assignmentMap([{ id: 'journal~j1', collection: 'journal', docId: 'j1', evalId: E1 }])
    const r = proposeCloud({ journal: [csv('j1', 'Eval 2', ['100', '101'])], sessions: [] }, linked, am)
    expect(r.proposals).toEqual([])
    expect(r.assigned).toBe(1)
  })
  it('before/after totals: counts and money are conserved exactly', () => {
    const journal = [csv('j1', 'Eval 2', ['100', '101'], 100.25), csv('j2', 'Eval 3', ['300', '301'], -40.1), { id: 'm', source: 'manual-entry', outcome: { pnl: 3.33 } }]
    const { proposals } = proposeCloud({ journal, sessions: [] }, linked)
    const t = migrationTotals(journal, new Map(), proposals)
    expect(totalsBalance(t.before, t.total) && totalsBalance(t.after, t.total)).toBe(true)
    expect(t.total).toEqual({ records: 3, netCents: 6348, grossCents: 2000 })
    expect(t.before.get(UNASSIGNED).records).toBe(3)
    expect(t.after.get(E1).netCents).toBe(10025)
    expect(t.after.get(UNASSIGNED).records).toBe(1)
  })
  it('device notes: label+day with trades in exactly one history', () => {
    const r = proposeLocalDays(['Eval 2|2026-10-05', 'Eval 3|2026-10-12', 'Eval 2|2026-10-12', 'nonsense'], linked)
    expect(r.proposals).toEqual([{ id: 'Eval 2|2026-10-05', evalId: E1 }, { id: 'Eval 3|2026-10-12', evalId: E2 }])
    expect(r.unassigned).toEqual(['Eval 2|2026-10-12', 'nonsense'])
  })
})

describe('creates carry the current evaluation; a read-only workspace creates nothing', () => {
  beforeEach(() => setWriteEval(null))
  it('legacy: nothing stamped; workspace: evalId = current; read-only: refused', () => {
    expect(withEval({ a: 1 })).toEqual({ a: 1 })
    setWriteEval('e-1111111111111111')
    expect(withEval({ a: 1 })).toEqual({ a: 1, evalId: 'e-1111111111111111' })
    setWriteEval('e-1111111111111111', { readOnly: true })
    expect(writeEvalReadOnly()).toBe(true)
    expect(() => withEval({ a: 1 })).toThrow(/read-only/)
    setWriteEval('not-an-id')
    expect(getWriteEval()).toBeNull()
  })
})

describe('device notes per evaluation (copy, never move or overwrite)', () => {
  const S = labStorageScope('synthetic-user-a')
  const E1 = 'e-1111111111111111', E2 = 'e-2222222222222222'
  const mem = () => { const m = new Map(); return { m, get: (k) => (k && m.has(k) ? m.get(k) : null), set: (k, v) => { if (!k) return false; if (v == null) m.delete(k); else m.set(k, v); return true } } }
  it('evaluation scopes are the user scope plus the id, accepted by the stores, never a database name', () => {
    const s = evalScope(S, E1)
    expect(s).toBe(`${S}~${E1}`)
    expect(disciplineKey(s)).toBe(`tc-discipline-${s}`)
    expect(dayNoteKey(s)).toBe(`tc-day-notes-${s}`)
    expect(historyDbName(s, PRIMARY_HISTORY_ID)).toBeNull()
    expect(evalScope('preview', E1)).toBeNull()
    expect(evalScope(S, 'bad')).toBeNull()
  })
  it('copies legacy notes, reflections and commitments (with assessments); originals unchanged; idempotent; no overwrite', () => {
    const st = mem()
    const notes = { 'Eval 2|2026-10-05': { plan: 'yes', text: 'old day', atMs: 1 }, 'Eval 2|2026-10-06': { plan: null, text: 'second', atMs: 2 } }
    st.set(dayNoteKey(S), dayNotesRecord(notes))
    const disc = { commitments: { 'c-0000000000000001': { id: 'c-0000000000000001', text: 'Wait for the open', account: null, target: 'ongoing', fromDay: '2026-10-05', status: 'active', createdAtMs: 5, updatedAtMs: 5 } }, reflections: {}, assessments: {} }
    st.set(disciplineKey(S), disciplineRecord(disc))
    const discRead = readDiscipline(st.get(disciplineKey(S)))
    const cid = Object.keys(discRead.commitments)[0]
    const legacyBefore = [st.get(dayNoteKey(S)), st.get(disciplineKey(S))]
    // the evaluation already has its own note for the first day: it is kept
    st.set(dayNoteKey(evalScope(S, E1)), dayNotesRecord({ 'Eval 2|2026-10-05': { plan: 'no', text: 'mine', atMs: 9 } }))
    const r = copyLegacyLocal(st.get, st.set, S, { notes: [{ id: 'Eval 2|2026-10-05', evalId: E1 }, { id: 'Eval 2|2026-10-06', evalId: E1 }], commitments: cid ? [{ id: cid, evalId: E2 }] : [] })
    expect(r.error).toBeUndefined()
    expect(r.kept).toBe(1)
    const e1 = readDayNotes(st.get(dayNoteKey(evalScope(S, E1))))
    expect(e1['Eval 2|2026-10-05'].text).toBe('mine')
    expect(e1['Eval 2|2026-10-06'].text).toBe('second')
    expect([st.get(dayNoteKey(S)), st.get(disciplineKey(S))]).toEqual(legacyBefore)
    const again = copyLegacyLocal(st.get, st.set, S, { notes: [{ id: 'Eval 2|2026-10-06', evalId: E1 }] })
    expect(again.copied).toBe(0)
    const left = unassignedLocal(readLegacyLocal(st.get, S), readLedger(st.get(ledgerKey(S))))
    expect(left.notes).toEqual([])
    if (cid) expect(readDiscipline(st.get(disciplineKey(evalScope(S, E2)))).commitments[cid]).toBeTruthy()
  })
})

describe('evaluation links on this device (separate record; never re-pointed)', () => {
  const A = labStorageScope('synthetic-user-links')
  it('links are added in one transaction; a history cannot be moved to another evaluation; V2.1 records untouched', async () => {
    const idb = new IDBFactory()
    const m = createHistoryManager({ scope: A, idb, channelName: null })
    await m.start()
    expect(m.state.links).toEqual({})
    expect((await m.linkEvaluations({ [PRIMARY_HISTORY_ID]: 'e-1111111111111111' })).ok).toBe(true)
    expect(m.state.links[PRIMARY_HISTORY_ID]).toBe('e-1111111111111111')
    const again = await m.linkEvaluations({ [PRIMARY_HISTORY_ID]: 'e-2222222222222222' })
    expect(again.ok).toBe(false)
    expect(again.reason).toBe('conflict')
    expect((await m.linkEvaluations({ 'h-zz': 'e-1111111111111111' })).reason).toBe('invalid')
    // a second manager (another tab) reads the same links; the account list itself was never written
    const m2 = createHistoryManager({ scope: A, idb, channelName: null })
    await m2.start()
    expect(m2.state.links).toEqual({ [PRIMARY_HISTORY_ID]: 'e-1111111111111111' })
    expect(m2.state.registry.implicit).toBe(true)
    expect(validateLinks({ id: 'eval-links', linksSchema: 1, revision: 1, links: { [PRIMARY_HISTORY_ID]: 'bad' } }).error).toBeTruthy()
    m.close(); m2.close()
  })
  it('migration evidence of a saved history: its fills and label days, read-only', async () => {
    const idb = new IDBFactory()
    const r = (o) => row({ sym: 'ESZ6', dur: '', ...o })
    const rows = [r({ buy: '100', sell: '101', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: '10/05/2026 10:00:00', st: '10/05/2026 10:05:00' })]
    const state = importText(emptyState(), toCsv(rows), { fileName: 'old.csv', accountLabel: 'Eval 2' }).state
    const a = createAutosave({ idb, scope: A, dbName: historyDbName(A, PRIMARY_HISTORY_ID), channel: null, commit: 'test' })
    await a.start()
    await a.request({ lab: state, baseline: {} })
    await new Promise((res) => setTimeout(res, 150))
    await a.close()
    const m = createHistoryManager({ scope: A, idb, channelName: null })
    await m.start()
    const e = await m.evidenceOf(PRIMARY_HISTORY_ID)
    expect([...e.fills].sort()).toEqual(['eval 2|100', 'eval 2|101'])
    expect([...e.labelDays]).toEqual(['eval 2|2026-10-05'])
    m.close()
  })
})

describe('review follow-ups', () => {
  const E1 = 'e-1111111111111111', E2 = 'e-2222222222222222'
  it('fin LOW: ANY fill of an entry in another evaluation\'s history makes it ambiguous', () => {
    const linked = [
      { evalId: E1, fills: new Set(['eval 2|100', 'eval 2|101']), labelDays: new Set() },
      { evalId: E2, fills: new Set(['eval 2|101']), labelDays: new Set() },
    ]
    const r = proposeCloud({ journal: [{ id: 'j', source: 'tradovate-csv', accountLabel: 'Eval 2', importedFillIds: ['100', '101'] }], sessions: [] }, linked)
    expect(r.proposals).toEqual([])
    expect(r.unassigned[0].reason).toBe('ambiguous')
  })
  it('fin MEDIUM-3: the evaluation\'s own session document wins over an assigned pre-workspace one of the same day', () => {
    const am = assignmentMap([{ id: 'sessions~2026-11-07', collection: 'sessions', docId: '2026-11-07', evalId: E2 }])
    const own = { id: `${E2}_2026-11-07`, tradeDate: '2026-11-07', evalId: E2, plan: { note: 'own' } }
    const legacy = { id: '2026-11-07', tradeDate: '2026-11-07', plan: { note: 'legacy' } }
    for (const all of [{ a: legacy, b: own }, { b: own, a: legacy }]) {
      expect(sessionsFor(all, { mode: 'workspace', evalId: E2, assignments: am })['2026-11-07'].plan.note).toBe('own')
    }
  })
  it('fin HIGH-1/2/3 (static): the shell follows the CURRENT evaluation, the one-tap guard counts every evaluation\'s trades today, read-only workspaces refuse device-note writes', async () => {
    const fs = await import('node:fs')
    const app = fs.readFileSync('src/App.jsx', 'utf8')
    expect(app).toMatch(/journalToday: Math\.max\(journalToday\.records, journalTodayAny\.records\)/)
    expect(app).toMatch(/const journalTodayAny = useMemo\(\(\) => journalDayOf\(journalAll, tradeDate\)/)
    expect(app).toMatch(/session: sessionsCurrent\[tradeDate\] \|\| null/)
    expect(app.match(/journalCount=\{journalCurrent\.length\}/g)).toHaveLength(2)
    for (const fn of ['saveReflection', 'addDisciplineCommitment', 'editDisciplineCommitment', 'retireDisciplineCommitment', 'assessCommitment']) {
      expect(app).toMatch(new RegExp(String.raw`const ${fn} = \([^)]*\) => \{ if \(notesReadOnly\) return false;`))
    }
    expect(app).toMatch(/const saveDayNote = \(account, day, note\) => \{ if \(notesReadOnly\) return false;/)
  })
})
