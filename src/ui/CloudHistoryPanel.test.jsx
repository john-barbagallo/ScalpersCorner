// CLOUD HISTORY P1 — the "Cloud copy" panel, PC and second device, over the in-memory store (SYNTHETIC histories).
// The panel never writes before consent, shows progress, reports a verified (identical) copy, asks before re-importing
// pre-reset trades, shows conflicts with both values, and opens a cloud copy read-only through the restore path.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'
import CloudHistoryPanel, { NOT_IN_CLOUD_YET, REVIEW_ONLY } from './CloudHistoryPanel.jsx'
import { memoryStore } from '../cloudHistory/memoryStore.js'
import { prepareArchive } from '../review/archive.js'
import { rich, clean, ARCHIVE_ID } from '../test/fixtures/cloudHistory.js'
import { deriveLab } from '../review/index.js'
import { journalCandidates } from '../review/journalCandidates.js'

afterEach(cleanup)
const UID = 'u-synthetic-owner'
// the export-boundary questions the synthetic clean history really asks (only their answers travel with it)
const [K1, K2] = (() => { const s = clean(); return journalCandidates(deriveLab(s), { lotImports: s.lotImports, imports: s.imports }).checks.map((g) => g.key) })()
const textOf = (state) => prepareArchive(state, { archiveId: ARCHIVE_ID, revision: 4, savedAt: '2026-11-24T12:00:00.000Z', commit: 'test' }, {}).archive && JSON.stringify(prepareArchive(state, { archiveId: ARCHIVE_ID, revision: 4, savedAt: '2026-11-24T12:00:00.000Z', commit: 'test' }, {}).archive)
function fakeManager(state) {
  const restored = []
  return {
    restored,
    exportBackup: async () => (state ? { ok: true, text: textOf(state), name: 'x.json' } : { ok: false, message: 'this history has nothing saved yet' }),
    restoreAsArchived: async (text, opts) => { restored.push({ text, opts }); return { ok: true, id: 'h-restored-' + restored.length } },
  }
}
const mem = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => { m.set(k, v); return true }, m } }
function setup({ store = memoryStore(), state = rich(), meta = { none: true, generation: 0 }, boundary = { flat: {}, other: {} }, storage = mem() } = {}) {
  const manager = fakeManager(state)
  const opened = [], merged = []
  render(<CloudHistoryPanel uid={UID} scope="s1" manager={manager} activeId="h-primary" boundary={boundary} onBoundaries={(b) => merged.push(b)} onOpen={(id) => opened.push(id)}
    get={storage.get} set={storage.set} device="computer" createStore={() => store} readMeta={async () => meta} />)
  return { store, manager, opened, merged, storage }
}
const copyNow = async () => {
  fireEvent.click(screen.getByTestId('ch-prepare'))
  await screen.findByTestId('ch-plan')
  expect(screen.getByTestId('ch-run')).toBeDisabled() // never before consent
  fireEvent.click(screen.getByTestId('ch-consent'))
  fireEvent.click(screen.getByTestId('ch-run'))
  return screen.findByTestId('ch-out')
}

describe('Cloud copy panel — this device to the cloud', () => {
  it('shows what will be sent, needs consent, then reports a verified identical copy and keeps a compact base', async () => {
    const { store, storage } = setup({ boundary: { flat: {}, other: { [K1]: { coverage: 'unsure' } } } })
    const out = await copyNow()
    await waitFor(() => expect(out.textContent).toMatch(/Cloud copy verified: read back and identical/))
    expect((await store.getHead(UID, ARCHIVE_ID)).status).toBe('ready')
    const base = JSON.parse(storage.get(`tc-cloud-base-s1-${ARCHIVE_ID}`))
    expect(base.revision).toBe(1)
    expect(JSON.stringify(base)).not.toMatch(/Eval A/)
    // a second check now offers "Send changes" and finds nothing to send
    fireEvent.click(screen.getByTestId('ch-prepare'))
    await waitFor(() => expect(screen.getByTestId('ch-run').textContent).toBe('Send changes'))
    fireEvent.click(screen.getByTestId('ch-consent')); fireEvent.click(screen.getByTestId('ch-run'))
    await waitFor(() => expect(screen.getByTestId('ch-out').textContent).toMatch(/already matches this device/))
  })
  it('after a server reset, pre-reset trades are copied only after the explicit re-import button', async () => {
    const { store } = setup({ meta: { generation: 1, state: 'done', cutoffAt: '2026-11-20T00:00:00.000Z' } })
    const out = await copyNow()
    await waitFor(() => expect(out.textContent).toMatch(/before your server reset/))
    expect(await store.getHead(UID, ARCHIVE_ID)).toBeNull()
    fireEvent.click(screen.getByTestId('ch-reimport'))
    await waitFor(() => expect(screen.getByTestId('ch-out').textContent).toMatch(/verified/))
    expect((await store.getHead(UID, ARCHIVE_ID)).resetAck).toBe(1)
  })
  it('a reset in progress or unreadable reset state: nothing is copied', async () => {
    const { store } = setup({ meta: { unavailable: true } })
    const out = await copyNow()
    await waitFor(() => expect(out.textContent).toMatch(/could not be read/))
    expect(await store.getHead(UID, ARCHIVE_ID)).toBeNull()
  })
  it('nothing saved yet: says so, offers nothing to copy', async () => {
    setup({ state: null })
    fireEvent.click(screen.getByTestId('ch-prepare'))
    await waitFor(() => expect(screen.getByTestId('ch-out').textContent).toMatch(/Nothing to copy/))
    expect(screen.queryByTestId('ch-run')).toBeNull()
  })
})

describe('Cloud copy panel — the cloud to this device (read-only)', () => {
  it('lists complete copies, opens one through the restore path (archived, read-only), adds missing answers only', async () => {
    const store = memoryStore()
    // the PC side: a copy with two answers
    const pc = setup({ store, state: clean(), boundary: { flat: { [K1]: { coverage: true, coverageAtMs: 1_700_000_000_000 } }, other: { [K2]: { coverage: 'no' } } } })
    await copyNow()
    await waitFor(() => expect(screen.getByTestId('ch-out').textContent).toMatch(/verified/))
    cleanup()
    // the phone: no history of its own, one answer of its own that differs
    const phone = setup({ store, state: null, boundary: { flat: {}, other: { [K1]: { coverage: 'unsure' } } } })
    fireEvent.click(screen.getByTestId('ch-list'))
    const list = await screen.findByTestId('ch-copies')
    fireEvent.click(within(list).getByTestId('ch-open'))
    await waitFor(() => expect(screen.getByTestId('ch-open-msg').textContent).toMatch(/Opened read-only/))
    expect(screen.getByTestId('ch-open-msg').textContent).toMatch(/1 export-boundary answer added; 1 question answered differently here kept this device’s answer/)
    expect(phone.manager.restored).toHaveLength(1)
    expect(phone.manager.restored[0].opts.label).toMatch(/^Cloud copy · \d{4}-\d{2}-\d{2} · rev 1$/)
    expect(phone.opened).toEqual(['h-restored-1'])
    expect(phone.merged[0].other[K2]).toEqual({ coverage: 'no' })
    expect(phone.merged[0].other[K1]).toEqual({ coverage: 'unsure' }) // this device's own answer kept
    expect(document.querySelector('.ch-gaps').textContent).toContain(NOT_IN_CLOUD_YET); expect(document.querySelector('.ch-gaps').textContent).toContain(REVIEW_ONLY)
    void pc
  })
  it('no complete copy: says so (an unfinished one is never offered)', async () => {
    const store = memoryStore()
    await store.createHead(UID, ARCHIVE_ID, { schema: 1, archiveId: ARCHIVE_ID, status: 'uploading', revision: 0, device: 'phone' })
    setup({ store, state: null })
    fireEvent.click(screen.getByTestId('ch-list'))
    await waitFor(() => expect(screen.getByText(/No complete cloud copy yet \(1 copy is unfinished/)).toBeTruthy())
  })
  it('a damaged cloud copy is refused; nothing is added to this device', async () => {
    const store = memoryStore()
    setup({ store, state: rich() })
    await copyNow()
    await waitFor(() => expect(screen.getByTestId('ch-out').textContent).toMatch(/verified/))
    cleanup()
    const x = [...store._db.values()][0]; const [k, c] = [...x.chunks.entries()][0]; x.chunks.set(k, { ...c, data: c.data.slice(1) })
    const phone = setup({ store, state: null })
    fireEvent.click(screen.getByTestId('ch-list'))
    fireEvent.click(within(await screen.findByTestId('ch-copies')).getByTestId('ch-open'))
    await waitFor(() => expect(screen.getByTestId('ch-open-msg').textContent).toMatch(/could not be opened.*Nothing was added/))
    expect(phone.manager.restored).toHaveLength(0)
  })
})

describe('Cloud copy panel — the phone stays read-only (P1 first-migration gate)', () => {
  it('a history this device opened from the cloud is never sent back from it (even if it became the current one)', async () => {
    const store = memoryStore()
    setup({ store, state: rich() })
    await copyNow()
    await waitFor(() => expect(screen.getByTestId('ch-out').textContent).toMatch(/verified/))
    cleanup()
    const storage = mem()
    storage.set('tc-cloud-opened-s1', JSON.stringify({ [ARCHIVE_ID]: { localId: 'h-primary', payloadSha256: 'x', revision: 1 } }))
    const before = JSON.stringify([...store._db.values()][0].head)
    setup({ store, state: rich(), storage })
    fireEvent.click(screen.getByTestId('ch-prepare'))
    await waitFor(() => expect(screen.getByTestId('ch-out').textContent).toMatch(/review-only on this device/))
    expect(screen.queryByTestId('ch-run')).toBeNull()
    expect(JSON.stringify([...store._db.values()][0].head)).toBe(before)
  })
  it('the PC opening its own copy for a look does not block the PC', async () => {
    const storage = mem()
    storage.set('tc-cloud-opened-s1', JSON.stringify({ [ARCHIVE_ID]: { localId: 'h-restored-1', payloadSha256: 'x', revision: 1 } }))
    setup({ state: rich(), storage })
    fireEvent.click(screen.getByTestId('ch-prepare'))
    await screen.findByTestId('ch-plan')
  })
})

describe('P3 — turning sync on names the whole trading record before consent', () => {
  it('the plan lists plans, rules, findings, notes, readiness and limit history with counts; the consent says so; a read-only copy says what it lacks', async () => {
    const store = memoryStore(), storage = mem()
    const sync = { link: null, status: null, linked: () => {}, previewExtras: () => ({ plans: 2, versions: 2, pauses: 1, adopted: 1, notes: 4, observations: 5, limits: 1, tooLarge: 0 }) }
    render(<CloudHistoryPanel uid={UID} scope="s1" manager={fakeManager(rich())} activeId="h-primary" boundary={{ flat: {}, other: {} }} onBoundaries={() => {}} onOpen={() => {}}
      get={storage.get} set={storage.set} device="computer" createStore={() => store} readMeta={async () => ({ none: true, generation: 0 })} sync={sync} deps={null} />)
    fireEvent.click(screen.getByTestId('ch-prepare'))
    const line = await screen.findByTestId('ch-plan-extras')
    expect(line.textContent).toMatch(/2 trade plans · 2 Discipline Guard rule versions · 1 Discipline Guard pause · 1 adopted finding · 4 daily notes and discipline records · 5 readiness observations · 1 limit history event/)
    expect(screen.getByTestId('ch-run')).toBeDisabled()
    expect(document.querySelector('.ch-consent').textContent).toMatch(/trade plans, Discipline Guard rules, adopted findings, daily notes and discipline records, readiness observations and limit history/)
    expect(document.querySelector('.ch-gaps').textContent).toMatch(/opened read-only shows the history file/)
    expect(document.querySelector('.ch-gaps').textContent).toMatch(/Screenshots stay on each device/)
  })
})
