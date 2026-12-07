// SC-R1.3 (audit SC-009): opening the app never writes over a stored record it cannot read. SYNTHETIC data.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react'

vi.mock('../journal/firestore.js', () => ({
  subscribeJournal: (uid, onData) => { onData([]); return () => {} },
  logTrade: vi.fn(async () => {}), recordOutcome: vi.fn(async () => {}), deleteEntry: vi.fn(async () => {}), importRoundTrip: vi.fn(async () => {}), addCsvTrips: vi.fn(async () => []),
}))
vi.mock('../shadow/firestore.js', () => ({ subscribeShadow: (uid, onData) => { onData([]); return () => {} }, submitCall: async () => {}, logExit: async () => {} }))
vi.mock('../export/firestore.js', () => ({ readAllForExport: async () => ({ journal: [], shadow: [] }) }))
vi.mock('../account/api.js', () => ({
  fetchAccountSnapshot: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
  fetchAccountFills: async () => ({ connected: false, importOff: true, reason: 'import-off' }),
}))
const { default: App } = await import('../App.jsx')
const { labStorageScope } = await import('../review/storageScope.js')
const { dayNoteKey, dayNoteMoreKey, dayNotesRecord } = await import('../journal/dayNoteStore.js')
const { disciplineKey } = await import('../discipline/disciplineStore.js')
const { flatKey, flatRecord } = await import('../journal/flatStore.js')
const { flatOtherKey } = await import('../journal/flatOther.js')

const S = labStorageScope('u1')
const KEYS = { notes: dayNoteKey(S), notesMore: dayNoteMoreKey(S), discipline: disciplineKey(S), flat: flatKey(S), flatOther: flatOtherKey(S) }
const get = (k) => window.localStorage.getItem(k)
const setAsideTexts = () => Object.keys(window.localStorage).filter((k) => k.startsWith('tc-set-aside-')).map(get)
const boot = async () => {
  render(<App auth={{ user: { uid: 'u1', email: 'u1@test' }, projectId: 'test', signOut: () => {} }} />)
  await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
}
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); window.localStorage.clear(); window.sessionStorage.clear() })
afterEach(() => cleanup())

const NEWER = '{"v":2,"notes":{},"checks":{},"answers":{},"commitments":{},"reflections":{},"assessments":{}}'
const BAD = { 'cut short': '{"v":1,"notes":{"Acct|2026-11-', 'a newer version': NEWER }
for (const [what, raw] of Object.entries(BAD)) describe(`records that are ${what}`, () => {
  for (const [kind, key] of Object.entries(KEYS)) it(`${kind}: opening the app leaves the stored text exactly as it was and says so`, async () => {
    window.localStorage.setItem(key, raw)
    await boot()
    expect(get(key)).toBe(raw)
    const n = screen.getByTestId('record-recovery')
    expect(n.textContent).toMatch(what === 'a newer version' ? /newer version/ : /could not be read/)
    expect(n.textContent).toMatch(/Nothing was deleted/)
  })
})
it('missing and readable records: no notice, and nothing is rewritten', async () => {
  const good = dayNotesRecord({ 'Acct|2026-11-02': { plan: 'yes', text: 'synthetic', atMs: 5 } })
  window.localStorage.setItem(KEYS.notes, good)
  window.localStorage.setItem(KEYS.flat, flatRecord({ 'flat-v1|a': { start: true, startAtMs: 5 } }))
  await boot()
  expect(screen.queryByTestId('record-recovery')).toBe(null)
  expect(get(KEYS.notes)).toBe(good)
})
it('a record with one unusable entry: a copy is set aside before anything is written', async () => {
  const raw = JSON.stringify({ v: 1, notes: { 'Acct|2026-11-02': { plan: 'yes', text: 'kept', atMs: 5 }, 'Acct|2026-11-03': { text: 'no time' } } })
  window.localStorage.setItem(KEYS.notes, raw)
  await boot()
  expect(setAsideTexts()).toContain(raw)
  expect(get(KEYS.notes)).toMatch(/kept/)
})
it.each([['flat', { checks: { 'flat-v1|a': { start: true, startAtMs: 5 }, 'other|x': { start: true, startAtMs: 5 } } }], ['flatOther', { answers: { 'flat-v1|a': { end: 'no' }, 'flat-v1|b': { end: 'maybe' } } }]])('%s: one unusable answer: the stored text is kept as a copy, the usable ones stay', async (kind, maps) => {
  const raw = JSON.stringify({ v: 1, ...maps })
  window.localStorage.setItem(KEYS[kind], raw)
  await boot()
  expect(setAsideTexts()).toContain(raw)
  expect(get(KEYS[kind])).toMatch(/flat-v1[|]a/)
})
it('Set aside: the text is kept as a copy, the notice goes, and the key is free again', async () => {
  window.localStorage.setItem(KEYS.discipline, BAD['cut short'])
  await boot()
  fireEvent.click(within(screen.getByTestId('record-recovery')).getByRole('button', { name: /Set aside/ }))
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByTestId('record-recovery')).toBe(null)
  expect(setAsideTexts()).toEqual([BAD['cut short']])
  expect(get(KEYS.discipline)).not.toBe(BAD['cut short'])
})
it('another tab writing a newer-version record is not written over by this one', async () => {
  window.localStorage.setItem(KEYS.flat, flatRecord({ 'flat-v1|a': { start: true, startAtMs: 5 } }))
  await boot()
  window.localStorage.setItem(KEYS.flat, NEWER)
  await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: KEYS.flat, newValue: NEWER, storageArea: window.localStorage })); await Promise.resolve() })
  expect(get(KEYS.flat)).toBe(NEWER)
  expect(screen.getByTestId('record-recovery')).toBeTruthy()
})
