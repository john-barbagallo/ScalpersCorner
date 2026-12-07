// S4 — Trading history in the Lab UI: save → (reload) → restore without the CSVs → import the next day → save again;
// refused files change nothing; replace-or-cancel over existing work; duplicate restore; review marks; and the Lab
// stays browser-local (no network, no browser storage).

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, within, waitFor, cleanup } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { hasUnsavedReview } from './labBridge.js'
import { BODY, toCsv, SYNTHETIC_CSV } from '../../test/fixtures/review/fixtures.js'

let fetchSpy, setItemSpy, saved
beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden in the Lab')))
  vi.stubGlobal('fetch', fetchSpy)
  setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
  Element.prototype.scrollIntoView = vi.fn()
  saved = null
  vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: (blob) => { saved = blob; return 'blob:x' }, revokeObjectURL: () => {} }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled()
  expect(setItemSpy).not.toHaveBeenCalled()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const live = () => document.querySelector('.lab-live')
// jsdom has no IndexedDB: these tests run the Lab with NO device copy, where the backup file is the only save and its
// state is the second chip (the first reads "Local storage unavailable"). Device-copy behaviour: TradeReviewLab.persist.test.jsx
const chip = () => document.querySelector('.lab-save--file').textContent
const blobText = (b) => new Promise((resolve) => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result)); fr.readAsText(b) })
const view = (name) => fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }))
const historyPanel = () => document.getElementById('lab-history')

// the live region renders each message in a NEW element (keyed by sequence), so a repeated text still counts
const liveNode = () => live().firstElementChild
async function importCsv(text, name = 'Performance.csv') {
  const first = !screen.queryByRole('tablist', { name: 'Trade Review Lab views' })
  const before = liveNode()
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([text], name, { type: 'text/csv' })] } })
  await waitFor(() => expect(liveNode()).not.toBe(before))
  // the first import moves focus to the Overview tab in an effect — let it settle before switching tabs
  if (first && screen.queryByRole('tablist', { name: 'Trade Review Lab views' })) await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview'))
}
async function saveHistory() {
  saved = null
  fireEvent.click(within(historyPanel()).getByRole('button', { name: 'Save trading history' }))
  await waitFor(() => expect(saved).toBeTruthy())
  return blobText(saved)
}
async function restore(text, name = 'trading-history.json') {
  const before = liveNode()
  fireEvent.change(within(historyPanel()).getByLabelText('Trading history file'), { target: { files: [new File([text], name, { type: 'application/json' })] } })
  await waitFor(() => expect(liveNode() !== before || document.querySelector('.hist-replace')).toBeTruthy())
}
const tradeCount = () => (historyPanel().querySelector('.hist-accts')?.textContent || '')

describe('Trading history — the daily workflow', () => {
  it('save, clear (as after a reload), restore WITHOUT the CSV, import the next overlapping day, save revision 2', async () => {
    render(<TradeReviewLab defaultOpen />)
    // the start screen offers the history first
    expect(within(historyPanel()).getByLabelText('Trading history file')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    const day1 = toCsv(BODY.slice(0, 6))
    await importCsv(day1, 'day1.csv')
    view('Trade setups')
    const confirm = screen.queryAllByRole('button', { name: 'Same setup' })
    if (confirm.length) fireEvent.click(confirm[0])
    view('Backup & restore')
    const before = tradeCount()
    const ideasBefore = document.querySelectorAll('[id^="lab-idea-I"]').length
    const r1 = await saveHistory()
    const a1 = JSON.parse(r1)
    expect(a1.kind).toBe('trading-cockpit/trading-history-archive')
    expect(a1.revision).toBe(1)
    expect(live().textContent).toMatch(/trading-history-\d{4}-\d{2}-\d{2}-\d{4}-r1\.json \(trading history, revision 1\)/)
    expect(chip()).toMatch(/^Download started /) // never claims the file is on disk

    // a reload empties the tab — simulate with Clear session
    fireEvent.click(screen.getByRole('button', { name: 'Clear session' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, clear everything' }))
    await waitFor(() => expect(screen.queryByRole('tablist', { name: 'Trade Review Lab views' })).toBeNull())

    await restore(r1, 'trading-history-r1.json')
    await waitFor(() => expect(live().textContent).toMatch(/Trading history restored: revision 1/))
    view('Backup & restore')
    expect(tradeCount()).toBe(before) // same trades, no CSV imported
    expect(document.querySelectorAll('[id^="lab-idea-I"]').length).toBe(ideasBefore)
    expect(chip()).toBe('Restored r1')
    await waitFor(() => expect(hasUnsavedReview()).toBe(false))

    // next day: the export overlaps day 1
    await importCsv(SYNTHETIC_CSV, 'day2.csv')
    expect(live().textContent).toMatch(/already imported/)
    expect(chip()).toBe('History not saved')
    const r2 = JSON.parse(await saveHistory())
    expect(r2.revision).toBe(2)
    expect(r2.archiveId).toBe(a1.archiveId) // the same history, one revision later
    expect(r2.payload.lots.length).toBe(new Set(r2.payload.lots.map((l) => l.uid)).size) // each lot once
  }, 60_000) // a long multi-step journey: give it the same allowance as the other journey test in this file
})

describe('Trading history — refusals and decisions', () => {
  it('a damaged file is refused with a reason and nothing changes', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV)
    view('Backup & restore')
    const good = await saveHistory()
    const counted = tradeCount()
    await restore(good.slice(0, good.length - 40), 'cut.json')
    expect(live().textContent).toMatch(/History file not restored — the file is not complete JSON.*Nothing was changed/)
    expect(tradeCount()).toBe(counted)
    const tampered = good.replace(/"text":"([^"]*?)5015\.00/, '"text":"$15016.00')
    await restore(tampered, 'edited.json')
    expect(live().textContent).toMatch(/History file not restored — checksum mismatch/)
    await restore('{"kind":"trading-cockpit/trading-history-archive","schemaVersion":9}', 'future.json')
    expect(live().textContent).toMatch(/unsupported archive version 9/)
  })

  it('restoring over existing work asks to replace or cancel, and offers to save first', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(toCsv(BODY.slice(0, 4)), 'small.csv')
    view('Backup & restore')
    const small = await saveHistory()
    await importCsv(SYNTHETIC_CSV, 'full.csv') // more work, not saved
    const counted = tradeCount()
    await restore(small, 'small-history.json')
    const ask = document.querySelector('.hist-replace')
    expect(ask.textContent).toMatch(/Replace this session with the history file\?/)
    expect(ask.textContent).toMatch(/not in the file and will be removed/)
    expect(ask.textContent).toMatch(/Your latest changes are not in a history file yet/)
    expect(within(ask).getByRole('button', { name: 'Save current history first' })).toBeTruthy()
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }))
    expect(document.querySelector('.hist-replace')).toBeNull()
    expect(tradeCount()).toBe(counted) // cancel changed nothing
    await restore(small, 'small-history.json')
    fireEvent.click(within(document.querySelector('.hist-replace')).getByRole('button', { name: 'Replace' }))
    await waitFor(() => expect(live().textContent).toMatch(/Trading history restored/))
    view('Backup & restore')
    expect(tradeCount()).not.toBe(counted)
  })

  it('restoring the history that is already loaded and saved says so and changes nothing', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV)
    view('Backup & restore')
    const text = await saveHistory()
    await restore(text)
    expect(live().textContent).toMatch(/already loaded — nothing changed/)
    expect(document.querySelector('.hist-replace')).toBeNull()
  })

  it('a saved review file offered as a history file is refused with a pointer to "Load saved review"', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV)
    view('Backup & restore')
    fireEvent.click(screen.getByRole('button', { name: 'Export / Save review' }))
    const pkg = await blobText(saved)
    await restore(pkg, 'review.json')
    expect(live().textContent).toMatch(/saved review, not a trading history archive/)
  })
})

describe('refused files leave existing work untouched (acceptance item 4)', () => {
  it('oversized, malformed, truncated, corrupted, unsupported and deeply nested files: every one refused, nothing changes', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(SYNTHETIC_CSV)
    view('Trade setups')
    const confirm = screen.queryAllByRole('button', { name: 'Same setup' })
    if (confirm.length) fireEvent.click(confirm[0])
    view('Overview')
    view('Daily review') // V1.3 (D5): work typed before the save — a day fee (whole-history figures are no longer typed)
    { const b = screen.getAllByLabelText(/^Fees for /)[0]; fireEvent.change(b, { target: { value: '3.00' } }); fireEvent.blur(b) }
    view('Backup & restore')
    const good = await saveHistory()
    // more work after the save, so the session holds unsaved work worth protecting
    view('Daily review')
    const feeBox = screen.getAllByLabelText(/^Fees for /)[0]
    fireEvent.change(feeBox, { target: { value: '7.25' } }); fireEvent.blur(feeBox)
    view('Backup & restore')
    const snapshot = () => ({
      trades: tradeCount(),
      ideas: document.querySelectorAll('[id^="lab-idea-I"]').length,
      chip: chip(),
      fee: screen.getAllByLabelText(/^Fees for /)[0].value,
      unsaved: hasUnsavedReview(),
    })
    const before = snapshot()
    expect(before.unsaved).toBe(true)

    let deep = '0'; for (let i = 0; i < 5000; i++) deep = '[' + deep + ']'
    const bad = [
      ['garbage.json', 'this is not json at all', /not complete JSON/],
      ['cut.json', good.slice(0, Math.floor(good.length / 2)), /not complete JSON/],
      ['flipped.json', good.replace(/"text":"([^"]*?)5015\.00/, '"text":"$15015.25'), /checksum mismatch/],
      ['future.json', good.replace('"schemaVersion":1', '"schemaVersion":5'), /unsupported archive version 5/],
      ['wrongkind.json', JSON.stringify({ kind: 'something-else' }), /not a trading history archive/],
      ['nested.json', good.replace('"reviewBaseline":', '"x":' + deep + ',"reviewBaseline":'), /nested too deeply/],
      ['empty.json', '', /empty/],
    ]
    for (const [name, text, re] of bad) {
      await restore(text, name)
      expect(live().textContent).toMatch(re)
      expect(live().textContent).toMatch(/Nothing was changed/)
      expect(snapshot()).toEqual(before)
      expect(document.querySelector('.hist-replace')).toBeNull()
      expect(within(historyPanel()).getByLabelText('Trading history file').disabled).toBe(false)
    }
    // oversized: refused from its size alone, before it is read
    const huge = new File(['{}'], 'huge.json', { type: 'application/json' })
    Object.defineProperty(huge, 'size', { value: 60_000_000 })
    const prev = liveNode()
    fireEvent.change(within(historyPanel()).getByLabelText('Trading history file'), { target: { files: [huge] } })
    await waitFor(() => expect(liveNode()).not.toBe(prev))
    expect(live().textContent).toMatch(/too large to be a trading history file/)
    expect(snapshot()).toEqual(before)
  }, 60_000)
})

describe('save race: work that changed while the file was built stays unsaved (acceptance review B2)', () => {
  it('historySaved clears the guards only when the session is still the one that was written', async () => {
    const { labReducer, labInitial } = await import('./TradeReviewLab.jsx')
    const { emptyState } = await import('../../review/store.js')
    const written = emptyState()
    const changed = { ...written, imports: [{ importId: 'x' }] } // e.g. a CSV import landed meanwhile
    const meta = { archiveId: 'th-' + 'd'.repeat(32), revision: 2, savedAt: '2026-10-15T00:00:00.000Z' }
    const base = { ...labInitial(), dirty: true, history: { ...labInitial().history, unsaved: true } }

    const same = labReducer({ ...base, lab: written }, { type: 'historySaved', meta, name: 'f.json', payloadSha256: 'p', lab: written })
    expect(same.history.unsaved).toBe(false)
    expect(same.dirty).toBe(false)
    expect(same.feedback.text).not.toMatch(/save again/)

    const raced = labReducer({ ...base, lab: changed }, { type: 'historySaved', meta, name: 'f.json', payloadSha256: 'p', lab: written })
    expect(raced.history.unsaved).toBe(true)
    expect(raced.dirty).toBe(true)
    expect(raced.feedback.text).toMatch(/Changes made while it was being prepared are not in it — save again/)
    expect(raced.lab).toBe(changed) // the newer work itself is untouched
  })
})
