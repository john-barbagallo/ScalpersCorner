// V1.9 Daily notes & discipline backup (App, SYNTHETIC records only): the one file now carries the discipline records
// (reflections, commitments, self-assessments); a fresh browser gets them back; an existing browser keeps its own
// (differing reflections are a separate, named choice); a V1.8 file (notes only) restores exactly as before and says
// nothing about discipline; a V1.9 file read by the FROZEN V1.8 parser still restores the notes. Nothing goes to the
// cloud; nothing is logged.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act, waitFor } from '@testing-library/react'

vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: vi.fn(async () => {}), recordOutcome: vi.fn(async () => {}), deleteEntry: vi.fn(async () => {}), importRoundTrip: vi.fn(async () => {}),
  addCsvTrips: vi.fn(async () => []),
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: vi.fn(async () => {}), logExit: vi.fn(async () => {}) }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: { docs: [], count: 0 }, shadow: { docs: [], count: 0 }, fills: { docs: [], count: 0 } }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
  fetchAccountFills: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
}))

const { default: App } = await import('../App.jsx')
const fsMod = await import('../journal/firestore.js')
const shadowMod = await import('../shadow/firestore.js')
const { labStorageScope } = await import('../review/storageScope.js')
const { readDayNotes, dayNotesRecord } = await import('../journal/dayNoteStore.js')
const { disciplineKey, readDiscipline, disciplineRecord, emptyDiscipline, addCommitment, withReflection, withAssessment } = await import('../discipline/disciplineStore.js')
const { prepareV18, parseV18, planV18, applyV18 } = await import('./fixtures/v18DeviceNotesParser.js')
const { goTool } = await import('./nav.js')
await import('../../docs/registry/PLAYBOOK.md?raw') // the bundled playbook's dynamic import, resolved once here so its first load never lands between two awaits of the first test

const UID = 'u-synthetic'
const noteKey = () => `tc-day-notes-${labStorageScope(UID)}`
const discKey = () => disciplineKey(labStorageScope(UID))
const at = (d, h = 21) => Date.parse(`${d}T${String(h).padStart(2, '0')}:00:00Z`)
const C = (n) => `c-${String(n).repeat(16)}`
const NOTES = {
  'Sim Eval 1|2026-06-08': { plan: 'yes', text: 'Synthetic: waited for the open.', atMs: at('2026-06-08') },
  'Sim Eval 1|2026-06-09': { plan: 'no', text: 'Synthetic: gave back the morning.', atMs: at('2026-06-09') },
}
function discipline() {
  let s = addCommitment(emptyDiscipline(), { text: 'Stop when my stopping condition is reached.', account: 'Sim Eval 1', target: 'ongoing', fromDay: '2026-06-08', from: { day: '2026-06-05', account: 'Sim Eval 1', finding: 'giveback' } }, at('2026-06-05'), C(1))
  s = withReflection(s, 'Sim Eval 1', '2026-06-09', { happened: 'Kept going after the peak.', intended: 'Stop at +$300.', differently: 'Close the platform.', finding: 'giveback', findingTitle: 'Up +$875.00, finished at −$500.00', atMs: at('2026-06-09', 22) })
  s = withAssessment(s, { commitmentId: C(1), day: '2026-06-08', answer: 'followed', note: '' }, at('2026-06-08', 22))
  s = withAssessment(s, { commitmentId: C(1), day: '2026-06-09', answer: 'not_followed', note: 'One more after the peak.' }, at('2026-06-09', 23))
  return s
}
const WRITERS = [...['logTrade', 'recordOutcome', 'deleteEntry', 'importRoundTrip', 'addCsvTrips'].map((k) => fsMod[k]), shadowMod.submitCall, shadowMod.logExit]

let blobs, logs
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-06-10T02:00:00Z'))
  Element.prototype.scrollIntoView = vi.fn()
  window.localStorage.clear(); window.sessionStorage.clear()
  blobs = []
  vi.stubGlobal('URL', class extends URL { static createObjectURL(b) { blobs.push(b); return 'blob:x' } static revokeObjectURL() {} }) // a constructor: vitest 5 builds new URL for dynamic imports (SC-024)
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no network in tests'))))
  logs = ['log', 'info', 'warn', 'error'].map((k) => vi.spyOn(console, k))
  for (const w of WRITERS) w.mockClear()
})
afterEach(() => {
  cleanup()
  try {
    for (const w of WRITERS) expect(w).not.toHaveBeenCalled() // nothing goes to the cloud
    for (const l of logs) expect(l).not.toHaveBeenCalled() // nothing in the console
  } finally { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() }
})

async function boot() {
  render(<App auth={{ user: { uid: UID, email: 'u@test' }, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) }) // let the async panels (playbook) settle
  await waitFor(() => expect(document.querySelector('.pb-hash')).not.toBe(null)) // the bundled playbook settles inside act (SC-024)
  goTool('Accounts & backup')
}
const reboot = async () => { cleanup(); await boot() }
const notesPanel = () => screen.getByRole('region', { name: 'Daily notes & discipline' })
const choose = async (text, name = 'daily-notes.json') => {
  const input = within(notesPanel()).getByLabelText('Daily notes & discipline file to restore')
  await act(async () => { fireEvent.change(input, { target: { files: [new File([text], name, { type: 'application/json' })] } }) })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
}
const storedNotes = () => readDayNotes(window.localStorage.getItem(noteKey()))
const storedDisc = () => readDiscipline(window.localStorage.getItem(discKey()))
async function downloadFile() {
  fireEvent.click(within(notesPanel()).getByRole('button', { name: 'Download daily notes & discipline' }))
  expect(blobs).toHaveLength(1)
  return new Promise((done) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsText(blobs[0]) })
}

describe('11 · backup, then a clean browser', () => {
  it('the file names the discipline records; a fresh browser gets every note, reflection, commitment and answer back exactly', async () => {
    window.localStorage.setItem(noteKey(), dayNotesRecord(NOTES)); window.localStorage.setItem(discKey(), disciplineRecord(discipline()))
    await boot()
    const where = screen.getByRole('region', { name: 'What is saved where' })
    expect(where.textContent).toMatch(/Daily notes & discipline\s*This browser on this device.*\(2 notes now\).*reflections, commitments and self-assessments \(4 records now\)/)
    expect(within(notesPanel()).getByTestId('bk-disc-facts').textContent).toBe('1 commitment, 1 reflection, 2 self-assessments (1 active)')
    const text = await downloadFile()
    expect(within(notesPanel()).getByRole('status').textContent).toMatch(/Download started: daily-notes-2026-06-10-0200\.json — 2 daily notes, 1 commitment, 1 reflection, 2 self-assessments\./)
    const file = JSON.parse(text)
    expect(file.version).toBe(1)
    expect(file.counts).toEqual({ dayNotes: 2, flatChecks: 0, commitments: 1, reflections: 1, assessments: 2 })
    expect(typeof file.disciplineSha256).toBe('string')
    // a clean browser
    window.localStorage.clear(); window.sessionStorage.clear()
    await reboot()
    expect(within(notesPanel()).queryByTestId('bk-disc-facts')).toBeNull()
    fireEvent.click(within(notesPanel()).getByText('Restore daily notes & discipline from a file'))
    await choose(text)
    const ask = within(notesPanel()).getByRole('group', { name: /^Restore from daily-notes\.json\?/ })
    expect(ask.textContent).toMatch(/2 daily notes, 1 commitment, 1 reflection, 2 self-assessments\./)
    expect(within(ask).getByTestId('bk-plan-disc').textContent).toBe('1 commitment, 1 reflection, 2 self-assessments will be added')
    fireEvent.click(within(ask).getByRole('button', { name: 'Add 2 notes and 4 discipline records' }))
    await waitFor(() => expect(within(notesPanel()).getByRole('status').textContent).toMatch(/Added 2 daily notes, 1 commitment, 1 reflection, 2 self-assessments from daily-notes\.json\. Nothing already on this device was changed or removed\./))
    expect(storedNotes()).toEqual(NOTES)
    expect(storedDisc()).toEqual(discipline())
  })
})

describe('12 · merge into an existing browser', () => {
  it('missing records are added; the device\'s own commitment and answer are kept (device wins); a differing reflection is kept unless replaced by name', async () => {
    window.localStorage.setItem(noteKey(), dayNotesRecord(NOTES)); window.localStorage.setItem(discKey(), disciplineRecord(discipline()))
    await boot()
    const text = await downloadFile()
    // this device: the same commitment reworded locally (kept), the reflection edited locally (differs), one answer missing
    let mine = discipline()
    mine = { ...mine, commitments: { ...mine.commitments, [C(1)]: { ...mine.commitments[C(1)], text: 'Reworded here.' } } }
    mine = withReflection(mine, 'Sim Eval 1', '2026-06-09', { happened: 'My later wording.', atMs: at('2026-06-10') })
    delete mine.assessments[`${C(1)}|2026-06-09`]
    window.localStorage.clear(); window.sessionStorage.clear()
    window.localStorage.setItem(discKey(), disciplineRecord(mine))
    await reboot()
    fireEvent.click(within(notesPanel()).getByText('Restore daily notes & discipline from a file'))
    await choose(text)
    const ask = within(notesPanel()).getByRole('group', { name: /^Restore from daily-notes\.json\?/ })
    expect(within(ask).getByTestId('bk-plan-disc').textContent).toBe('1 self-assessment will be added; 1 commitment, 1 self-assessment already here, kept (1 commitment in the file differs from this device’s — yours kept)')
    expect(ask.textContent).toMatch(/1 record \(1 reflection\) differs from this device’s — yours is kept/)
    fireEvent.click(within(ask).getByRole('button', { name: 'Add 2 notes and 1 discipline record' }))
    await waitFor(() => expect(within(notesPanel()).getByRole('status').textContent).toMatch(/Added 2 daily notes, 1 self-assessment from daily-notes\.json\./))
    expect(storedDisc().commitments[C(1)].text).toBe('Reworded here.')
    expect(storedDisc().assessments[`${C(1)}|2026-06-09`]).toMatchObject({ answer: 'not_followed' })
    expect(storedDisc().reflections['Sim Eval 1|2026-06-09'].happened).toBe('My later wording.')
    // the separate step: replace exactly that reflection
    const diff = within(notesPanel()).getByRole('group', { name: /1 record in daily-notes\.json differs/ })
    expect(diff.textContent).toMatch(/Sim Eval 1 · Jun 9, 2026 · reflection — yours saved/)
    fireEvent.click(within(diff).getByRole('button', { name: 'Use the file’s version…' }))
    fireEvent.click(within(diff).getByRole('button', { name: 'Replace 1 record' }))
    await waitFor(() => expect(within(notesPanel()).getByRole('status').textContent).toMatch(/Replaced 1 record \(1 reflection\) with the version from daily-notes\.json\./))
    expect(storedDisc().reflections['Sim Eval 1|2026-06-09'].happened).toBe('Kept going after the peak.')
    expect(storedDisc().commitments[C(1)].text).toBe('Reworded here.') // untouched by the replace
  })
})

describe('13 · older format both ways', () => {
  it('a V1.8 file (notes only) restores the notes and says nothing of discipline; the device\'s discipline records are untouched', async () => {
    const v18 = prepareV18({ dayNotes: NOTES, flatChecks: {} }, { createdAt: '2026-06-01T00:00:00.000Z', commit: 'v18' })
    expect(v18.error).toBeUndefined()
    window.localStorage.setItem(discKey(), disciplineRecord(discipline()))
    await boot()
    fireEvent.click(within(notesPanel()).getByText('Restore daily notes & discipline from a file'))
    await choose(v18.text, 'daily-notes-v18.json')
    const ask = within(notesPanel()).getByRole('group', { name: /^Restore from daily-notes-v18\.json\?/ })
    expect(ask.textContent).toMatch(/2 daily notes\./)
    expect(within(ask).queryByTestId('bk-plan-disc')).toBeNull()
    fireEvent.click(within(ask).getByRole('button', { name: 'Add 2 notes' }))
    await waitFor(() => expect(within(notesPanel()).getByRole('status').textContent).toMatch(/Added 2 daily notes from daily-notes-v18\.json\. Nothing already on this device was changed or removed\./))
    expect(storedNotes()).toEqual(NOTES)
    expect(storedDisc()).toEqual(discipline())
  })
  it('a V1.9 file read by the frozen V1.8 parser restores the notes exactly (a rollback keeps them); the V1.8 build never sees the discipline records', async () => {
    window.localStorage.setItem(noteKey(), dayNotesRecord(NOTES)); window.localStorage.setItem(discKey(), disciplineRecord(discipline()))
    await boot()
    const text = await downloadFile()
    const parsed = parseV18(text)
    expect(parsed.error).toBeUndefined()
    expect(parsed.dayNotes).toEqual(NOTES)
    expect(parsed.counts).toEqual({ dayNotes: 2, flatChecks: 0 })
    expect(parsed.discipline).toBeUndefined()
    const plan = planV18({ dayNotes: {}, flatChecks: {} }, parsed)
    expect(applyV18({ dayNotes: {}, flatChecks: {} }, plan).dayNotes).toEqual(NOTES)
  })
  it('a damaged discipline section refuses the whole file; nothing on the device changes', async () => {
    window.localStorage.setItem(noteKey(), dayNotesRecord(NOTES)); window.localStorage.setItem(discKey(), disciplineRecord(discipline()))
    await boot()
    const text = await downloadFile()
    const o = JSON.parse(text); o.discipline.assessments[`${C(1)}|2026-06-09`].answer = 'followed'
    window.localStorage.clear(); window.sessionStorage.clear()
    await reboot()
    fireEvent.click(within(notesPanel()).getByText('Restore daily notes & discipline from a file'))
    await choose(JSON.stringify(o), 'edited.json')
    expect(within(notesPanel()).getByRole('alert').textContent).toMatch(/Not restored: checksum mismatch — the discipline records in the file were changed or damaged after it was saved\. Nothing was changed\./)
    expect(window.localStorage.getItem(noteKey())).toBe(null)
    expect(window.localStorage.getItem(discKey())).toBe(null)
  })
  it('the device refusing the discipline write restores nothing and says so', async () => {
    window.localStorage.setItem(noteKey(), dayNotesRecord(NOTES)); window.localStorage.setItem(discKey(), disciplineRecord(discipline()))
    await boot()
    const text = await downloadFile()
    window.localStorage.clear(); window.sessionStorage.clear()
    await reboot()
    fireEvent.click(within(notesPanel()).getByText('Restore daily notes & discipline from a file'))
    await choose(text)
    const real = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (k, v) { if (k === discKey()) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v) })
    fireEvent.click(within(notesPanel()).getByRole('button', { name: 'Add 2 notes and 4 discipline records' }))
    await waitFor(() => expect(within(notesPanel()).getByRole('alert').textContent).toMatch(/Not restored: this device refused to save them \(storage full or blocked\)\. Nothing was changed\./))
    expect(window.localStorage.getItem(noteKey())).toBe(null)
    expect(window.localStorage.getItem(discKey())).toBe(null)
  })
})
