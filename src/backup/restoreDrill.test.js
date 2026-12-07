// SC-R1.1 — the owner's backup files restored onto an EMPTY device, on synthetic records (docs/cockpit2/RECOVERY.md). It uses the
// product's own writers and readers; the owner's history is never read.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { prepareArchive, parseArchive, reconstructionDigest, syncBaseline } from '../review/archive.js'
import { prepareHistoryBundle, verifyHistoryBundle, readZip, MANIFEST_NAME } from '../review/historyBundle.js'
import { addImport, emptyState, setDecisions } from '../review/store.js'
import { deriveLab } from '../review/index.js'
import { confirmIdea, annotateTrip } from '../review/ideas.js'
import { sha256Hex } from '../review/sha256.js'
import { planImport } from '../import/pipeline.js'
import { ninjatraderExecutions } from '../import/adapters/ninjatraderExecutions.js'
import { rich, ARCHIVE_ID } from '../test/fixtures/cloudHistory.js'
import { prepareDeviceNotes, parseDeviceNotes, planNotesRestore, applyNotesRestore } from './deviceNotes.js'

const META = { revision: 1, savedAt: '2026-12-02T15:00:00.000Z', commit: 'drill' }
const NT = fs.readFileSync(path.resolve('src/import/fixtures/ninjatrader-executions.synthetic.csv'), 'utf8').replace(/\r\n?/g, '\n')
function ntHistory() {
  const m = { importId: sha256Hex(NT), fileName: 'nt.csv', accountLabel: 'Synthetic 50K', timeZone: 'America/New_York' }
  let s = addImport(emptyState(), planImport(emptyState(), ninjatraderExecutions, NT, m).parsed, m).state
  const lab = deriveLab(s)
  s = setDecisions(s, confirmIdea(s.decisions, [lab.trips[0].tripKey], lab.tripsByKey).decisions)
  return setDecisions(s, annotateTrip(s.decisions, lab.trips[1].tripKey, { setup: 'synthetic', plannedStop: 5990 }).decisions)
}
const save = (state, id) => {
  const r = prepareArchive(state, { ...META, archiveId: id }, syncBaseline({}, state.decisions, deriveLab(state).tripsByKey))
  expect(r.error).toBeUndefined()
  return r.text
}
const REG = {
  revision: 2, activeId: 'h-primary',
  histories: [
    { id: 'h-primary', label: 'Synthetic A', type: 'tpt-eval', status: 'active', createdAt: null, archivedAt: null, broker: null },
    { id: 'h-00000000000000bb', label: 'Synthetic NT', type: 'other', status: 'archived', createdAt: '2026-10-17T10:00:00.000Z', archivedAt: '2026-10-18T10:00:00.000Z', broker: null },
  ],
}
const bundle = () => {
  const a = rich(), b = ntHistory()
  const texts = { 'h-primary': save(a, ARCHIVE_ID), 'h-00000000000000bb': save(b, 'th-' + 'd'.repeat(32)) }
  const out = prepareHistoryBundle(REG, { 'h-primary': { kind: 'ok', text: texts['h-primary'] }, 'h-00000000000000bb': { kind: 'ok', text: texts['h-00000000000000bb'] } }, { createdAt: META.savedAt, commit: 'drill' })
  expect(out.error).toBeUndefined()
  return { out, texts, bytes: out.bytes }
}

describe('restore drill (synthetic)', () => {
  it('histories bundle → every history, byte for byte; trades, identities, ideas and notes unchanged', () => {
    const { texts, bytes } = bundle()
    expect(verifyHistoryBundle(bytes).error).toBeUndefined()
    const z = readZip(bytes)
    const got = z.entries.filter((e) => e.name !== MANIFEST_NAME && e.name.endsWith('.json')).map((e) => new TextDecoder().decode(e.bytes))
    expect(got.sort()).toEqual(Object.values(texts).sort())
    for (const t of Object.values(texts)) {
      const back = parseArchive(t)
      expect(back.error).toBeUndefined()
      const s = back.restored.state
      // saved again from the restored state, with the same identity, it is the same file
      const again = prepareArchive(s, { archiveId: JSON.parse(t).archiveId, ...META }, back.restored.reviewBaseline)
      expect(again.error).toBeUndefined()
      expect(again.text).toBe(t)
    }
  })
  it('restored trades equal the original trades, not only the file', () => {
    const b = ntHistory()
    const back = parseArchive(save(b, 'th-' + 'd'.repeat(32))).restored.state
    expect(reconstructionDigest(deriveLab(back).trips)).toBe(reconstructionDigest(deriveLab(b).trips))
    expect(back.decisions).toEqual(b.decisions)
    expect(Object.keys(back.decisions.ideas)).toHaveLength(1)
  })
  it('one changed byte is refused, never half-restored', () => {
    const { texts, bytes } = bundle()
    const t = texts['h-primary']
    expect(parseArchive(t.replace('Eval A', 'Eval X')).error).toBeTruthy()
    expect(parseArchive(t.slice(0, -2)).error).toBeTruthy()
    const bad = Uint8Array.from(bytes); bad[Math.floor(bad.length / 2)] ^= 1
    expect(verifyHistoryBundle(bad).error).toBeTruthy()
  })
  it('daily notes file → the same notes and flat answers on an empty device; nothing already there is replaced', () => {
    const notes = { 'Sim Eval 1|2026-06-08': { plan: 'yes', text: 'Synthetic: waited.', atMs: Date.parse('2026-06-08T21:00:00Z') } }
    const flat = { 'flat-v1|Sim Eval 1|ESM6|2026-06-01|2026-06-09|abc': { coverage: true, coverageAtMs: Date.parse('2026-06-10T21:00:00Z'), start: true, startAtMs: Date.parse('2026-06-10T21:00:00Z') } }
    const f = prepareDeviceNotes({ dayNotes: notes, flatChecks: flat }, { createdAt: '2026-12-02T15:00:00.000Z', commit: 'drill' })
    expect(f.error).toBeUndefined()
    const inc = parseDeviceNotes(f.text)
    const empty = { dayNotes: {}, flatChecks: {} }
    const done = applyNotesRestore(empty, planNotesRestore(empty, inc))
    expect(done.dayNotes).toEqual(notes)
    expect(done.flatChecks).toEqual(flat)
    const mine = { dayNotes: { 'Sim Eval 1|2026-06-08': { plan: 'no', text: 'mine', atMs: 1780000000000 } }, flatChecks: {} }
    expect(applyNotesRestore(mine, planNotesRestore(mine, inc)).dayNotes).toEqual(mine.dayNotes)
    expect(parseDeviceNotes(f.text.replace('waited', 'wanted')).error).toBeTruthy()
  })
})
