// Stale Lab checksum -> false "already loaded" (investigation 2026-10-18, repaired). SYNTHETIC histories only.
// The Lab keeps the identity of the history file in use (archiveId, revision, payloadSha256). Restoring a file whose
// archive id and checksum match that identity, with nothing unsaved, says "already loaded — nothing changed".
// Found: loading a saved review into a history with NO imports changed its content but left it "saved", so the same
// file was then refused as "already loaded" (a legitimate restore blocked; nothing lost). Repaired in the reducer.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, within, waitFor, cleanup } from '@testing-library/react'
import TradeReviewLab from '../ui/review/TradeReviewLab.jsx'
import { emptyState, setDayFee } from '../review/store.js'
import { prepareArchive } from '../review/archive.js'
import { buildPackage } from '../review/package.js'
import { importText, SYNTHETIC_CSV } from './fixtures/review/fixtures.js'

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no network'))))
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const live = () => document.querySelector('.lab-live')
const liveNode = () => live().firstElementChild
const history = () => document.getElementById('lab-history')
const ask = () => document.querySelector('.hist-replace')
const file = (text, name) => new File([text], name, { type: 'application/json' })
async function restore(text) {
  const before = liveNode()
  fireEvent.change(within(history()).getByLabelText('Trading history file'), { target: { files: [file(text, 'f.json')] } })
  await waitFor(() => expect(liveNode() !== before || ask()).toBeTruthy())
}
async function loadReview(text) {
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Saved review file'), { target: { files: [file(text, 'review.json')] } })
  // existing figures: the Lab asks first — the trader chooses Replace (an explicit, ordinary choice)
  const q = await waitFor(() => { const n = [...document.querySelectorAll('.lab-notice[role=alert]')].find((x) => /Loading this saved review replaces/.test(x.textContent)); if (!n && live().textContent === before) throw new Error('waiting'); return n })
  if (q) fireEvent.click(within(q).getByRole('button', { name: 'Replace' }))
  await waitFor(() => expect(live().textContent).not.toBe(before))
}
const meta = { archiveId: 'th-' + 'c'.repeat(32), revision: 2, savedAt: '2026-10-14T20:00:00.000Z', commit: 't' }

describe('stale checksum: "already loaded" only when the content really is the file', () => {
  it('REPAIRED: a history with NO imported trades, then a saved review loaded over it -> restoring the same file asks (not "already loaded")', async () => {
    const st = setDayFee(emptyState(), '2026-03-03', 500) // fees typed, no CSV imported yet
    const { text: F, error } = prepareArchive(st, meta, {})
    expect(error).toBeUndefined()
    const review = buildPackage(setDayFee(emptyState(), '2026-03-03', 900), '2026-10-18T12:00:00.000Z') // a different fee
    render(<TradeReviewLab defaultOpen />)
    await restore(F)
    await waitFor(() => expect(live().textContent).toMatch(/Trading history restored: revision 2/))
    await loadReview(typeof review === 'string' ? review : JSON.stringify(review))
    // the session now holds the review's fee (9.00), not the file's (5.00) — yet nothing counts as unsaved
    await restore(F)
    expect(live().textContent).not.toMatch(/already loaded — nothing changed/) // was: refused although the content differs
    expect(ask()).toBeTruthy()
    // the identity check names it: the version last saved, with the changes since then to be replaced
    expect(ask().textContent).toMatch(/This file is the version this history was last saved as\. Your changes since then would be replaced\./)
  })

  it('CONTROL: with imported trades the same steps ask (the review load marks the history unsaved)', async () => {
    const st = importText(emptyState(), SYNTHETIC_CSV, { accountLabel: 'Eval A' }).state
    const { text: F } = prepareArchive(st, meta, {})
    const review = buildPackage(setDayFee(st, '2026-03-03', 900), '2026-10-18T12:00:00.000Z')
    render(<TradeReviewLab defaultOpen />)
    await restore(F)
    await waitFor(() => expect(live().textContent).toMatch(/Trading history restored: revision 2/))
    await loadReview(typeof review === 'string' ? review : JSON.stringify(review))
    await restore(F)
    expect(ask()).toBeTruthy()
  })

  it('CONTROL: an edit (fee typed) after a restore always asks', async () => {
    const st = importText(emptyState(), SYNTHETIC_CSV, { accountLabel: 'Eval A' }).state
    const { text: F } = prepareArchive(st, meta, {})
    render(<TradeReviewLab defaultOpen />)
    await restore(F)
    await waitFor(() => expect(live().textContent).toMatch(/Trading history restored/))
    fireEvent.click(screen.getByRole('tab', { name: /^Daily review/ }))
    const box = screen.getAllByLabelText(/^Fees for /)[0]
    fireEvent.change(box, { target: { value: '7.25' } }); fireEvent.blur(box)
    fireEvent.click(screen.getByRole('tab', { name: /^Backup & restore/ }))
    await restore(F)
    expect(ask()).toBeTruthy()
  })
})

describe('the same file, unchanged, is still "already loaded" (no false alarm)', () => {
  it('restore, then restore the same file again with nothing changed', async () => {
    const st = importText(emptyState(), SYNTHETIC_CSV, { accountLabel: 'Eval A' }).state
    const { text: F } = prepareArchive(st, meta, {})
    render(<TradeReviewLab defaultOpen />)
    await restore(F)
    await waitFor(() => expect(live().textContent).toMatch(/Trading history restored: revision 2/))
    await restore(F)
    await waitFor(() => expect(live().textContent).toMatch(/already loaded — nothing changed/))
    expect(ask()).toBeNull()
  })
})
