// V1.8 Daily notes backup (trading-cockpit/device-notes v1), SYNTHETIC notes only: the owner's daily notes and Journal
// sync flat-check answers, which live only in this browser, saved to one verified file and restored without silent
// overwrites. A damaged, altered or foreign file is refused whole.
import { describe, it, expect } from 'vitest'
import {
  DEVICE_NOTES_KIND, DEVICE_NOTES_VERSION, prepareDeviceNotes, parseDeviceNotes, planNotesRestore, applyNotesRestore, deviceNotesFilename, notesSummary, contentDigest,
} from './deviceNotes.js'
import { readDayNotes, dayNotesRecord, NOTES_MAX } from '../journal/dayNoteStore.js'
import { ARCHIVE_KIND } from '../review/archive.js'

const at = (d, h = 21) => Date.parse(`${d}T${String(h).padStart(2, '0')}:00:00Z`)
const NOTES = {
  'Sim Eval 1|2026-06-08': { plan: 'yes', text: 'Synthetic: waited for the open, two clean trades.', atMs: at('2026-06-08') },
  'Sim Eval 1|2026-06-09': { plan: 'no', text: 'Synthetic: gave back the morning after the peak.', atMs: at('2026-06-09') },
  'Sim Eval 2|2026-06-09': { plan: 'partly', text: '', atMs: at('2026-06-09', 22) },
}
const FLAT = { 'flat-v1|Sim Eval 1|ESM6|2026-06-01|2026-06-09|abc': { coverage: true, coverageAtMs: at('2026-06-10'), start: true, startAtMs: at('2026-06-10') } }
const META = { createdAt: '2026-06-10T02:00:00.000Z', commit: 'test' }
const file = () => prepareDeviceNotes({ dayNotes: NOTES, flatChecks: FLAT }, META)

describe('daily notes file: build, verify, read back', () => {
  it('round trip: every note and flat answer comes back exactly, with a per-label summary', () => {
    const f = file()
    expect(f.error).toBeUndefined()
    const o = JSON.parse(f.text)
    expect(o.kind).toBe(DEVICE_NOTES_KIND)
    expect(o.version).toBe(DEVICE_NOTES_VERSION)
    const r = parseDeviceNotes(f.text)
    expect(r.error).toBeUndefined()
    expect(r.dayNotes).toEqual(NOTES)
    expect(r.flatChecks).toEqual(FLAT)
    expect(r.accounts).toEqual([
      { account: 'Sim Eval 1', notes: 2, firstDay: '2026-06-08', lastDay: '2026-06-09' },
      { account: 'Sim Eval 2', notes: 1, firstDay: '2026-06-09', lastDay: '2026-06-09' },
    ])
    expect(r.createdAt).toBe(META.createdAt)
  })
  it('an empty device makes a valid empty file', () => {
    const f = prepareDeviceNotes({ dayNotes: {}, flatChecks: {} }, META)
    expect(parseDeviceNotes(f.text)).toMatchObject({ dayNotes: {}, flatChecks: {}, accounts: [] })
  })
  it('ASCII file name with the time it was made', () => {
    expect(deviceNotesFilename('2026-06-10T02:05:00.000Z')).toBe('daily-notes-2026-06-10-0205.json')
  })
  it('damaged, altered, unsafe or foreign files are refused whole', () => {
    const { text } = file()
    const edit = (f) => { const o = JSON.parse(text); f(o); return JSON.stringify(o) }
    const cases = {
      empty: ['', /empty/],
      truncated: [text.slice(0, -25), /not complete/],
      zip: ['PK\u0003\u0004rest', /\.zip/],
      'a history file': [JSON.stringify({ kind: ARCHIVE_KIND }), /trading history file/],
      'another kind': [edit((o) => { o.kind = 'x' }), /not a daily notes file/],
      'a newer version': [edit((o) => { o.version = 2 }), /version/],
      'a note edited': [edit((o) => { o.dayNotes.notes['Sim Eval 1|2026-06-09'].text = 'changed' }), /checksum/],
      'a note added': [edit((o) => { o.dayNotes.notes['Sim Eval 3|2026-06-09'] = { plan: 'yes', text: 'x', atMs: 5 } }), /checksum/],
      'a malformed note with a matching checksum': [edit((o) => {
        o.dayNotes.notes['Sim Eval 1|not-a-day'] = { plan: 'yes', text: 'x', atMs: 5 }
        o.contentSha256 = contentDigest(o.dayNotes, o.flatChecks)
      }), /malformed/],
      'an unsafe key': [text.replace('"notes":{', '"notes":{"__proto__":{"plan":"yes","text":"x","atMs":5},'), /unsafe/],
      oversized: ['{"kind":"' + 'x'.repeat(8_000_001) + '"}', /too large/],
      'the created time removed': [edit((o) => { delete o.createdAt }), /malformed/],
    }
    for (const [what, [t, why]] of Object.entries(cases)) {
      const r = parseDeviceNotes(t)
      expect(r.error, what).toMatch(why)
      expect(r.dayNotes, what).toBeUndefined()
    }
  })
})

describe('restore plan: nothing on this device is overwritten unless asked, narrowly', () => {
  const incoming = () => parseDeviceNotes(file().text)
  it('fresh device: everything is added', () => {
    const p = planNotesRestore({ dayNotes: {}, flatChecks: {} }, incoming())
    expect(p.add).toEqual(Object.keys(NOTES).sort())
    expect(p.same).toEqual([]); expect(p.differ).toEqual([])
    expect(p.flatAdd).toBe(1)
    expect(applyNotesRestore({ dayNotes: {}, flatChecks: {} }, p)).toEqual({ dayNotes: NOTES, flatChecks: FLAT, discipline: { commitments: {}, reflections: {}, assessments: {} } }) // V1.9: the (empty) discipline record rides along
  })
  it('existing device: identical notes are left, different ones are KEPT as they are, new ones added', () => {
    const mine = {
      'Sim Eval 1|2026-06-08': NOTES['Sim Eval 1|2026-06-08'], // identical
      'Sim Eval 1|2026-06-09': { plan: 'partly', text: 'Synthetic: my newer wording.', atMs: at('2026-06-11') }, // differs
      'Sim Eval 1|2026-06-12': { plan: 'yes', text: 'Synthetic: only on this device.', atMs: at('2026-06-12') }, // not in the file
    }
    const myFlat = { [Object.keys(FLAT)[0]]: { coverage: true, coverageAtMs: 7 } }
    const p = planNotesRestore({ dayNotes: mine, flatChecks: myFlat }, incoming())
    expect(p.add).toEqual(['Sim Eval 2|2026-06-09'])
    expect(p.same).toEqual(['Sim Eval 1|2026-06-08'])
    expect(p.differ.map((d) => [d.id, d.account, d.day])).toEqual([['Sim Eval 1|2026-06-09', 'Sim Eval 1', '2026-06-09']])
    expect(p.flatAdd).toBe(0); expect(p.flatKept).toBe(1)
    const merged = applyNotesRestore({ dayNotes: mine, flatChecks: myFlat }, p)
    expect(merged.dayNotes['Sim Eval 1|2026-06-09']).toEqual(mine['Sim Eval 1|2026-06-09']) // kept
    expect(merged.dayNotes['Sim Eval 1|2026-06-12']).toEqual(mine['Sim Eval 1|2026-06-12']) // never removed
    expect(merged.dayNotes['Sim Eval 2|2026-06-09']).toEqual(NOTES['Sim Eval 2|2026-06-09'])
    expect(merged.flatChecks).toEqual(myFlat)
    // replacing is a separate, explicit choice naming exactly the differing notes
    const replaced = applyNotesRestore({ dayNotes: mine, flatChecks: myFlat }, p, { replace: ['Sim Eval 1|2026-06-09'] })
    expect(replaced.dayNotes['Sim Eval 1|2026-06-09']).toEqual(NOTES['Sim Eval 1|2026-06-09'])
    expect(replaced.dayNotes['Sim Eval 1|2026-06-12']).toEqual(mine['Sim Eval 1|2026-06-12'])
    // an id that is not a differing note is ignored (no other note can be replaced this way)
    const sneaky = applyNotesRestore({ dayNotes: mine, flatChecks: myFlat }, p, { replace: ['Sim Eval 1|2026-06-12'] })
    expect(sneaky.dayNotes['Sim Eval 1|2026-06-12']).toEqual(mine['Sim Eval 1|2026-06-12'])
  })
  it('a restore that would go over what this device keeps is refused (never drops notes to fit)', () => {
    const many = {}
    for (let i = 0; i < NOTES_MAX; i++) many[`Local ${i}|2026-01-01`] = { plan: 'yes', text: '', atMs: i + 1 }
    const p = planNotesRestore({ dayNotes: many, flatChecks: {} }, incoming())
    expect(p.overCap).toBe(true)
  })
  it('notesSummary: counts per label and the newest save', () => {
    expect(notesSummary(NOTES)).toEqual({ count: 3, accounts: 2, lastAtMs: at('2026-06-09', 22) })
    expect(notesSummary({})).toEqual({ count: 0, accounts: 0, lastAtMs: null })
  })
})

describe('the device keeps every note a trader realistically writes (no silent loss at 400)', () => {
  it('500 notes are all kept on this device', () => {
    const many = {}
    for (let i = 0; i < 500; i++) many[`Sim Eval ${i % 3}|${new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10)}`] = { plan: 'yes', text: 'n', atMs: i + 1 }
    expect(Object.keys(readDayNotes(dayNotesRecord(many)))).toHaveLength(500)
  })
})

// ---- independent review follow-ups (2026-11-03) ----
import { dayNotesRecords, readAllDayNotes, LEGACY_NOTES_MAX, cleanNote } from '../journal/dayNoteStore.js'
import { replaceDifferingNotes } from './deviceNotes.js'
import { FLAT_MAX as FLAT_MAX_FOR_TEST } from '../journal/flatStore.js'

// the V1.7 reader + writer, verbatim in behaviour: newest 400 read, written back as one record
const v17Read = (raw) => { const rec = JSON.parse(raw); return Object.fromEntries(Object.entries(rec.notes).slice(0, 400).filter(([, n]) => cleanNote(n))) }
const v17Write = (notes) => JSON.stringify({ v: 1, notes: Object.fromEntries(Object.entries(notes).sort((x, y) => y[1].atMs - x[1].atMs).slice(0, 400)) })

describe('rollback / stale-tab safety: an older build cannot delete notes beyond 400', () => {
  const many = {}
  for (let i = 0; i < 600; i++) many[`Sim Eval ${i % 2}|${new Date(Date.UTC(2024, 0, 1) + i * 86400000).toISOString().slice(0, 10)}`] = { plan: 'yes', text: `n${i}`, atMs: 1000 + i }
  it('the original key holds exactly the newest 400 in the original format; the rest beside it', () => {
    const { main, more } = dayNotesRecords(many)
    expect(Object.keys(JSON.parse(main).notes)).toHaveLength(LEGACY_NOTES_MAX)
    expect(Object.keys(JSON.parse(more).notes)).toHaveLength(200)
    expect(readAllDayNotes(main, more)).toEqual(many)
    // an older build opening the device: it reads the original key and writes it back unchanged (no trimming)
    expect(v17Write(v17Read(main))).toBe(main)
  })
  it('an older build that saves a note still leaves every older note readable by this build', () => {
    const { main, more } = dayNotesRecords(many)
    const old = v17Read(main)
    old['Sim Eval 0|2026-01-01'] = { plan: 'no', text: 'saved in an old tab', atMs: 99999 }
    const main2 = v17Write(old) // drops its own oldest one from the original key, as V1.7 always did
    const back = readAllDayNotes(main2, more)
    expect(back['Sim Eval 0|2026-01-01'].text).toBe('saved in an old tab')
    expect(Object.keys(back).length).toBeGreaterThanOrEqual(600) // the 200 beside it are untouched
  })
  it('few notes: nothing beside the original key', () => {
    expect(dayNotesRecords(NOTES).more).toBe(null)
  })
})

describe('replace is exactly the listed notes, and only while they are as shown', () => {
  const inc = () => parseDeviceNotes(file().text)
  const shownLocal = { plan: 'partly', text: 'mine', atMs: at('2026-06-11') }
  const shown = [{ id: 'Sim Eval 1|2026-06-09', local: shownLocal }]
  it('replaces only that note; nothing is re-added', () => {
    const local = { dayNotes: { 'Sim Eval 1|2026-06-09': shownLocal }, flatChecks: {} } // the others were deleted meanwhile
    const r = replaceDifferingNotes(local, inc(), shown)
    expect(r.dayNotes).toEqual({ 'Sim Eval 1|2026-06-09': NOTES['Sim Eval 1|2026-06-09'] })
    expect(r.flatChecks).toEqual({})
  })
  it('a note edited or removed since it was shown: refused (asked again)', () => {
    expect(replaceDifferingNotes({ dayNotes: { 'Sim Eval 1|2026-06-09': { ...shownLocal, text: 'edited later', atMs: shownLocal.atMs + 1 } } }, inc(), shown)).toEqual({ stale: true })
    expect(replaceDifferingNotes({ dayNotes: {} }, inc(), shown)).toEqual({ stale: true })
  })
})

describe('parser: a note the device would alter is refused, never stored altered', () => {
  it('an over-long text or an unknown plan answer with a matching checksum', () => {
    for (const n of [{ plan: 'yes', text: 'x'.repeat(1001), atMs: 5 }, { plan: 'maybe', text: 'x', atMs: 5 }, { plan: 'yes', text: 'x', atMs: 5, extra: 1 }]) {
      const o = JSON.parse(file().text)
      o.dayNotes.notes['Sim Eval 1|2026-06-10'] = n
      o.counts.dayNotes += 1
      o.contentSha256 = contentDigest(o.dayNotes, o.flatChecks)
      expect(parseDeviceNotes(JSON.stringify(o)).error).toMatch(/malformed/)
    }
  })
  it('flat answers over the device limit are not added; the notes still are', () => {
    const myFlat = {}
    for (let i = 0; i < FLAT_MAX_FOR_TEST; i++) myFlat[`flat-v1|L|ESM6|2026-01-01|2026-01-02|${i}`] = { coverage: true, coverageAtMs: i + 1 }
    const p = planNotesRestore({ dayNotes: {}, flatChecks: myFlat }, parseDeviceNotes(file().text))
    expect(p.flatOverCap).toBe(true); expect(p.flatAdd).toBe(0); expect(p.overCap).toBe(false)
    const m = applyNotesRestore({ dayNotes: {}, flatChecks: myFlat }, p)
    expect(Object.keys(m.dayNotes)).toHaveLength(3)
    expect(m.flatChecks).toEqual(myFlat)
  })
})

// ---- V1.9: the OPTIONAL discipline section (reflections, commitments, self-assessments), file version 1 kept ----
import { emptyDiscipline, addCommitment, withReflection, withAssessment, COMMITMENTS_MAX, ASSESSMENTS_MAX } from '../discipline/disciplineStore.js'
import { disciplineDigest, restoreIsNoop, disciplineSummary } from './deviceNotes.js'
import { prepareV18 } from '../test/fixtures/v18DeviceNotesParser.js'

const C1 = 'c-' + '1'.repeat(16), C2 = 'c-' + '2'.repeat(16), C3 = 'c-' + '3'.repeat(16)
const cid = (i) => 'c-' + ('0000000000000000' + i.toString(16)).slice(-16)
const REFL_ID = 'Sim Eval 1|2026-06-09' // the same id as a day note on purpose: notes and reflections share the label|day shape
const ASSESS_ID = `${C1}|2026-06-10`
// a synthetic discipline record built with the store's own builders
const disc = () => {
  let s = emptyDiscipline()
  s = withReflection(s, 'Sim Eval 1', '2026-06-09', { happened: 'Synthetic: kept trading after the peak.', intended: 'Stop at +$300.', differently: 'Close the platform.', finding: 'giveback', findingTitle: 'Up $400, finished at $120', atMs: at('2026-06-09', 22) })
  s = addCommitment(s, { text: 'Synthetic: stop when my stopping condition is reached.', account: 'Sim Eval 1', target: 'next', fromDay: '2026-06-10', from: { day: '2026-06-09', account: 'Sim Eval 1', finding: 'giveback' } }, at('2026-06-09', 23), C1)
  s = addCommitment(s, { text: 'Synthetic: no trades before 10:00 ET.', account: null, target: 'ongoing', fromDay: '2026-06-10' }, at('2026-06-09', 23) + 1, C2)
  s = withAssessment(s, { commitmentId: C1, day: '2026-06-10', answer: 'followed', note: 'Closed at 11:40.' }, at('2026-06-10', 21))
  return s
}
const fileD = () => prepareDeviceNotes({ dayNotes: NOTES, flatChecks: FLAT, discipline: disc() }, META)
const DISC_COUNTS = { commitments: 2, reflections: 1, assessments: 1 }
const ZERO = { commitments: 0, reflections: 0, assessments: 0 }
const EMPTY_LOCAL = () => ({ dayNotes: {}, flatChecks: {}, discipline: emptyDiscipline() })

describe('V1.9 file: the discipline section rides in the same version-1 file', () => {
  it('round trip: the record comes back exactly, counted; contentSha256 is untouched by the section', () => {
    const f = fileD()
    expect(f.error).toBeUndefined()
    expect(f.counts).toEqual({ dayNotes: 3, flatChecks: 1, ...DISC_COUNTS })
    const o = JSON.parse(f.text)
    expect(o.version).toBe(1)
    expect(o.discipline.v).toBe(1)
    expect(o.disciplineSha256).toBe(disciplineDigest(o.discipline))
    expect(o.contentSha256).toBe(JSON.parse(file().text).contentSha256) // the same notes without the section: same digest
    expect(o.note).toMatch(/daily notes, discipline records \(reflections, commitments, self-assessments\) and Journal sync flat-check answers/)
    const r = parseDeviceNotes(f.text)
    expect(r.error).toBeUndefined()
    expect(r.discipline).toEqual(disc())
    expect(r.dayNotes).toEqual(NOTES)
    expect(r.flatChecks).toEqual(FLAT)
    expect(r.counts).toEqual({ dayNotes: 3, flatChecks: 1, ...DISC_COUNTS })
  })
  it('discipline omitted when building: an empty section, zero counts', () => {
    const r = parseDeviceNotes(file().text)
    expect(r.discipline).toEqual(emptyDiscipline())
    expect(r.counts).toEqual({ dayNotes: 3, flatChecks: 1, ...ZERO })
  })
  it('a V1.8-shaped file (no section, written by the frozen V1.8 build) reads as "no discipline records", no error', () => {
    const v18 = prepareV18({ dayNotes: NOTES, flatChecks: FLAT }, META)
    expect(v18.error).toBeUndefined()
    const o = JSON.parse(v18.text)
    expect(o.discipline).toBeUndefined(); expect(o.disciplineSha256).toBeUndefined(); expect(o.counts.commitments).toBeUndefined()
    const r = parseDeviceNotes(v18.text)
    expect(r.error).toBeUndefined()
    expect(r.dayNotes).toEqual(NOTES); expect(r.flatChecks).toEqual(FLAT)
    expect(r.discipline).toEqual(emptyDiscipline())
    expect(r.counts).toEqual({ dayNotes: 3, flatChecks: 1, ...ZERO })
  })
  it('a damaged, malformed, over-cap or miscounted section refuses the WHOLE file (the notes are not restored either)', () => {
    const { text } = fileD()
    const edit = (f) => { const o = JSON.parse(text); f(o); return JSON.stringify(o) }
    const reseal = (o) => { o.disciplineSha256 = disciplineDigest(o.discipline); o.counts = { ...o.counts, commitments: Object.keys(o.discipline.commitments).length, reflections: Object.keys(o.discipline.reflections).length, assessments: Object.keys(o.discipline.assessments).length } }
    const cases = {
      'a reflection edited': [edit((o) => { o.discipline.reflections[REFL_ID].happened = 'changed' }), /checksum mismatch — the discipline records/],
      'a commitment added': [edit((o) => { o.discipline.commitments[C3] = { ...o.discipline.commitments[C2], id: C3 } }), /checksum mismatch — the discipline records/],
      'the section checksum removed': [edit((o) => { delete o.disciplineSha256 }), /checksum mismatch — the discipline records/],
      'a malformed assessment with a matching checksum': [edit((o) => { o.discipline.assessments[ASSESS_ID].answer = 'maybe'; reseal(o) }), /a discipline record in the file is malformed/],
      'an assessment under the wrong id with a matching checksum': [edit((o) => { o.discipline.assessments['x|2026-06-10'] = o.discipline.assessments[ASSESS_ID]; reseal(o) }), /a discipline record in the file is malformed/],
      'an over-long commitment with a matching checksum': [edit((o) => { o.discipline.commitments[C2].text = 'x'.repeat(281); reseal(o) }), /a discipline record in the file is malformed/],
      'the section is not a record': [edit((o) => { o.discipline = null }), /discipline records in the file are malformed/],
      'the section has another version': [edit((o) => { o.discipline.v = 2; reseal(o) }), /discipline records in the file are malformed/],
      'more commitments than the device keeps (checked before the checksum)': [edit((o) => { for (let i = 0; i <= COMMITMENTS_MAX; i++) o.discipline.commitments[cid(i)] = { ...o.discipline.commitments[C2], id: cid(i) } }), /more discipline records than this device can keep/],
      'more assessments than the device keeps': [edit((o) => { for (let i = 0; i <= ASSESSMENTS_MAX; i++) o.discipline.assessments[`${cid(i)}|2026-06-10`] = { ...o.discipline.assessments[ASSESS_ID], commitmentId: cid(i) }; reseal(o) }), /more discipline records than this device can keep/],
      'a section count that does not match': [edit((o) => { o.counts.commitments = 5 }), /counts do not match/],
      'a section count without a section': [edit((o) => { delete o.discipline; delete o.disciplineSha256; o.counts.reflections = 1 }), /counts do not match/],
    }
    for (const [what, [t, why]] of Object.entries(cases)) {
      const r = parseDeviceNotes(t)
      expect(r.error, what).toMatch(why)
      expect(r.dayNotes, what).toBeUndefined()
      expect(r.discipline, what).toBeUndefined()
    }
    // the notes' own checks still come first, with their own words
    expect(parseDeviceNotes(edit((o) => { o.dayNotes.notes[REFL_ID].text = 'changed' })).error).toMatch(/^checksum mismatch — the file was changed/)
  })
  it('a record the device would drop is never written to a file', () => {
    const bad = { ...disc(), commitments: { ...disc().commitments, [C3]: { id: C3, text: '', account: null, target: 'ongoing', fromDay: '2026-06-10', status: 'active', createdAtMs: 1, updatedAtMs: 1, supersedes: null, from: null } } }
    expect(prepareDeviceNotes({ dayNotes: NOTES, flatChecks: FLAT, discipline: bad }, META).error).toMatch(/discipline records could not be written/)
  })
})

describe('V1.9 restore plan: commitments and assessments added by id, kept when present; reflections like notes', () => {
  const incoming = () => parseDeviceNotes(fileD().text)
  it('fresh device: everything is added; afterwards the same file is a no-op', () => {
    const p = planNotesRestore(EMPTY_LOCAL(), incoming())
    expect(p.disc).toEqual({ addCommitments: [C1, C2], keptCommitments: 0, differCommitments: 0, addAssessments: [ASSESS_ID], keptAssessments: 0, differAssessments: 0, addReflections: [REFL_ID], sameReflections: [], overCap: false })
    expect(p.differ).toEqual([])
    expect(restoreIsNoop(p)).toBe(false)
    const m = applyNotesRestore(EMPTY_LOCAL(), p)
    expect(m).toEqual({ dayNotes: NOTES, flatChecks: FLAT, discipline: disc() })
    const again = planNotesRestore(m, incoming())
    expect(again.disc).toEqual({ addCommitments: [], keptCommitments: 2, differCommitments: 0, addAssessments: [], keptAssessments: 1, differAssessments: 0, addReflections: [], sameReflections: [REFL_ID], overCap: false })
    expect(restoreIsNoop(again)).toBe(true)
  })
  it('a device without a discipline record at all (local.discipline undefined) restores the section too', () => {
    const p = planNotesRestore({ dayNotes: {}, flatChecks: {} }, incoming())
    expect(p.disc.addCommitments).toEqual([C1, C2])
    expect(applyNotesRestore({ dayNotes: {}, flatChecks: {} }, p).discipline).toEqual(disc())
  })
  it('existing device: a differing commitment is KEPT (device wins, counted); missing ids added; a differing reflection is listed; nothing removed', () => {
    const theirs = disc()
    const mine = {
      commitments: {
        [C1]: { ...theirs.commitments[C1], text: 'Synthetic: my later wording.', status: 'retired', updatedAtMs: at('2026-06-12') }, // differs: kept
        [C3]: { ...theirs.commitments[C2], id: C3, text: 'Synthetic: only on this device.' }, // not in the file: never removed
      },
      reflections: { [REFL_ID]: { ...theirs.reflections[REFL_ID], happened: 'Synthetic: my newer reading.', atMs: at('2026-06-11') } }, // differs
      assessments: {},
    }
    const local = { dayNotes: { ...NOTES }, flatChecks: FLAT, discipline: mine }
    const p = planNotesRestore(local, incoming())
    expect(p.disc).toEqual({ addCommitments: [C2], keptCommitments: 1, differCommitments: 1, addAssessments: [ASSESS_ID], keptAssessments: 0, differAssessments: 0, addReflections: [], sameReflections: [], overCap: false }) // the differing commitment is counted, never applied
    expect(p.add).toEqual([]); expect(p.same).toEqual(Object.keys(NOTES).sort())
    expect(p.differ).toEqual([{ kind: 'reflection', id: REFL_ID, account: 'Sim Eval 1', day: '2026-06-09', local: mine.reflections[REFL_ID], incoming: theirs.reflections[REFL_ID] }])
    expect(restoreIsNoop(p)).toBe(false)
    const m = applyNotesRestore(local, p)
    expect(m.discipline.commitments[C1]).toEqual(mine.commitments[C1]) // kept as it is
    expect(m.discipline.commitments[C3]).toEqual(mine.commitments[C3]) // never removed
    expect(m.discipline.commitments[C2]).toEqual(theirs.commitments[C2]) // added
    expect(m.discipline.assessments[ASSESS_ID]).toEqual(theirs.assessments[ASSESS_ID]) // added
    expect(m.discipline.reflections[REFL_ID]).toEqual(mine.reflections[REFL_ID]) // kept unless asked
    expect(m.dayNotes).toEqual(NOTES); expect(m.flatChecks).toEqual(FLAT)
    // the separate, explicit choice: replace exactly the listed differing reflection
    const replaced = applyNotesRestore(local, p, { replace: [{ kind: 'reflection', id: REFL_ID }] })
    expect(replaced.discipline.reflections[REFL_ID]).toEqual(theirs.reflections[REFL_ID])
    expect(replaced.discipline.commitments[C1]).toEqual(mine.commitments[C1]) // a commitment is never replaced this way
    // an id that is not a differing entry is ignored
    expect(applyNotesRestore(local, p, { replace: [C1, C3, 'Sim Eval 1|2026-06-08'] }).discipline).toEqual(m.discipline)
  })
  it('a note and a reflection with the same label|day both differ: a bare id replaces the NOTE only, { kind, id } exactly one', () => {
    const theirs = disc()
    const local = {
      dayNotes: { ...NOTES, [REFL_ID]: { plan: 'partly', text: 'Synthetic: my note wording.', atMs: at('2026-06-11') } },
      flatChecks: FLAT,
      discipline: { ...theirs, reflections: { [REFL_ID]: { ...theirs.reflections[REFL_ID], differently: 'Synthetic: my reflection wording.' } } },
    }
    const p = planNotesRestore(local, incoming())
    expect(p.differ.map((d) => [d.kind, d.id])).toEqual([['note', REFL_ID], ['reflection', REFL_ID]])
    const bare = applyNotesRestore(local, p, { replace: [REFL_ID] })
    expect(bare.dayNotes[REFL_ID]).toEqual(NOTES[REFL_ID]); expect(bare.discipline.reflections[REFL_ID]).toEqual(local.discipline.reflections[REFL_ID])
    const refl = applyNotesRestore(local, p, { replace: [{ kind: 'reflection', id: REFL_ID }] })
    expect(refl.dayNotes[REFL_ID]).toEqual(local.dayNotes[REFL_ID]); expect(refl.discipline.reflections[REFL_ID]).toEqual(theirs.reflections[REFL_ID])
    const one = applyNotesRestore(local, p, { replace: [{ kind: 'note', id: REFL_ID }] })
    expect(one.dayNotes[REFL_ID]).toEqual(NOTES[REFL_ID]); expect(one.discipline.reflections[REFL_ID]).toEqual(local.discipline.reflections[REFL_ID])
  })
  it('a forbidden key inside the discipline section refuses the file whole (before any digest)', () => {
    const text = prepareDeviceNotes({ dayNotes: NOTES, flatChecks: FLAT, discipline: disc() }, META).text.replace('"commitments":{', '"commitments":{"__proto__":{"polluted":true},')
    expect(parseDeviceNotes(text).error).toBe('the file has unsafe content')
    expect(({}).polluted).toBeUndefined()
  })
  it('over the device cap for one of the three: no discipline record is added; the notes still are', () => {
    const commitments = {}
    for (let i = 0; i < COMMITMENTS_MAX; i++) commitments[cid(i)] = { ...disc().commitments[C2], id: cid(i) }
    const local = { dayNotes: {}, flatChecks: {}, discipline: { commitments, reflections: {}, assessments: {} } }
    const p = planNotesRestore(local, incoming())
    expect(p.disc.overCap).toBe(true); expect(p.overCap).toBe(false); expect(p.disc.addCommitments).toEqual([C1, C2])
    expect(restoreIsNoop(p)).toBe(false)
    const m = applyNotesRestore(local, p)
    expect(m.dayNotes).toEqual(NOTES)
    expect(m.discipline).toEqual(local.discipline) // nothing added, nothing dropped to fit
  })
  it('replaceDifferingNotes: a reflection is replaced only while it is as shown; a note beside it is untouched', () => {
    const theirs = disc()
    const shownLocal = { ...theirs.reflections[REFL_ID], intended: 'Synthetic: mine.', atMs: at('2026-06-11') }
    const shown = [{ kind: 'reflection', id: REFL_ID, local: shownLocal }]
    const local = { dayNotes: { [REFL_ID]: { plan: 'yes', text: 'Synthetic: note stays.', atMs: 5 } }, flatChecks: {}, discipline: { commitments: {}, reflections: { [REFL_ID]: shownLocal }, assessments: {} } }
    const r = replaceDifferingNotes(local, incoming(), shown)
    expect(r.discipline.reflections[REFL_ID]).toEqual(theirs.reflections[REFL_ID])
    expect(r.discipline.commitments).toEqual({}) // nothing re-added
    expect(r.dayNotes).toEqual(local.dayNotes) // the note with the same id is not touched
    // edited or removed since it was shown: refused (asked again)
    expect(replaceDifferingNotes({ ...local, discipline: { ...local.discipline, reflections: { [REFL_ID]: { ...shownLocal, atMs: shownLocal.atMs + 1 } } } }, incoming(), shown)).toEqual({ stale: true })
    expect(replaceDifferingNotes({ ...local, discipline: emptyDiscipline() }, incoming(), shown)).toEqual({ stale: true })
    expect(replaceDifferingNotes({ dayNotes: {}, flatChecks: {} }, incoming(), shown)).toEqual({ stale: true })
    // a note entry (kind omitted = note) still works as before, and the discipline record rides along unchanged
    const n = replaceDifferingNotes({ dayNotes: { 'Sim Eval 1|2026-06-08': { plan: 'no', text: 'mine', atMs: 9 } }, flatChecks: {}, discipline: theirs }, incoming(), [{ id: 'Sim Eval 1|2026-06-08', local: { plan: 'no', text: 'mine', atMs: 9 } }])
    expect(n.dayNotes['Sim Eval 1|2026-06-08']).toEqual(NOTES['Sim Eval 1|2026-06-08']); expect(n.discipline).toEqual(theirs)
  })
  it('disciplineSummary: counts and how many commitments are active', () => {
    expect(disciplineSummary(disc())).toEqual({ commitments: 2, active: 1, reflections: 1, assessments: 1 }) // C1 was completed by its assessment
    expect(disciplineSummary(emptyDiscipline())).toEqual({ commitments: 0, active: 0, reflections: 0, assessments: 0 })
    expect(disciplineSummary(undefined)).toEqual({ commitments: 0, active: 0, reflections: 0, assessments: 0 })
  })
})
