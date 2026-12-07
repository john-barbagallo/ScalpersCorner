// Chart screenshots in the Trade detail: attach (file + paste), view (accessible dialog), remove (confirmation), backup,
// scope isolation, the unavailable-candle state for non-ES roots. SYNTHETIC bytes and trades; fake-indexeddb; no network.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import TradeDetail from './TradeDetail.jsx'
import ChartAttachments from './ChartAttachments.jsx'
import { builder, labOf } from '../../test/fixtures/review/perfFixtures.js'
import { tradeDetail } from '../../review/tradeDetail.js'
import { labStorageScope, PRIMARY_HISTORY_ID } from '../../review/storageScope.js'
import { createChartStore } from '../../review/chartAttachmentStore.js'
import { buildAttachment } from '../../review/chartAttachments.js'
import { png, svg } from '../../test/fixtures/chartImages.js'
import { downloadText } from '../../export/download.js'

vi.mock('../../export/download.js', () => ({ downloadText: vi.fn(), downloadJson: vi.fn() }))

const A = labStorageScope('synthetic-owner-a'), B = labStorageScope('synthetic-other-b')
let fetchSpy
beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden')))
  vi.stubGlobal('fetch', fetchSpy)
})
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function nqLab(sym = 'NQZ6') {
  const { state, lab } = labOf([builder().trade({ day: '10/16/2026', entry: '09:41:12', exit: '09:47:40', qty: 1, px: 21000, out: 21010, sym }), builder(920000000000).trade({ day: '10/16/2026', entry: '10:41:12', exit: '10:47:40', qty: 1, px: 21000, out: 21005, sym })])
  return { state, lab }
}
function mount({ idb = new IDBFactory(), scope = A, historyId = PRIMARY_HISTORY_ID, readOnly = false, sym = 'NQZ6', which = 0 } = {}) {
  const { state, lab } = nqLab(sym)
  const key = lab.trips[which].tripKey
  const onClose = vi.fn()
  const r = render(<TradeDetail detail={tradeDetail(lab, state, key)} trip={lab.trips[which]} onClose={onClose}
    attachments={{ scope, historyId, evalId: null, readOnly, trips: lab.trips, tripsByKey: lab.tripsByKey, idb }} />)
  return { ...r, idb, lab, onClose }
}
const file = (bytes, name, type = 'image/png') => new File([bytes], name, { type })
const shots = () => within(document.querySelector('.ca'))

describe('Trade detail: chart screenshots', () => {
  it('NQ: the candle chart says it is unavailable for NQ and points to a screenshot; no candle-file tools', async () => {
    mount()
    const dlg = screen.getByRole('dialog')
    expect(dlg.textContent).toMatch(/Unavailable: historical candles are unavailable for NQ \(NQZ6\) — this app has candle data only for ES and MES quarterly contracts and never estimates one\. Attach a screenshot of your own chart below\. No candles are drawn, estimated or fetched/)
    expect(within(dlg).queryByText('Load candle file')).toBeNull()
    await waitFor(() => expect(shots().getByText('No screenshots on this trade.')).toBeTruthy())
  })

  it('attach a PNG with a caption, view it full size (focus, Escape closes only the viewer), remove with confirmation', async () => {
    const { onClose } = mount()
    await waitFor(() => shots().getByLabelText('Attach screenshot'))
    fireEvent.change(shots().getByLabelText('Attach screenshot'), { target: { files: [file(png(4, 3), 'nq-entry.png')] } })
    const cap = await waitFor(() => shots().getByLabelText(/^Caption/))
    expect(shots().getByRole('group', { name: 'New screenshot' }).textContent).toMatch(/nq-entry\.png — PNG, 4 × 3 px/)
    fireEvent.change(cap, { target: { value: 'Rejection at prior high' } })
    fireEvent.click(shots().getByRole('button', { name: 'Attach to this trade' }))
    await waitFor(() => expect(shots().getByRole('status').textContent).toMatch(/attached to this trade — kept on this device only/))
    const thumb = await waitFor(() => shots().getByRole('button', { name: 'View full size: Rejection at prior high' }))
    expect(shots().getByText(/1 of 6/)).toBeTruthy()
    thumb.focus()
    fireEvent.click(thumb)
    const viewer = screen.getByRole('dialog', { name: 'Chart screenshot: Rejection at prior high' })
    expect(viewer.getAttribute('aria-modal')).toBe('true')
    const img = within(viewer).getByRole('img')
    expect(img.getAttribute('alt')).toBe('Rejection at prior high')
    expect(img.getAttribute('src')).toMatch(/^(blob:|data:image\/png;base64,)/)
    expect(document.activeElement).toBe(within(viewer).getByRole('button', { name: 'Close' }))
    fireEvent.keyDown(document.activeElement, { key: 'Tab' })
    expect(viewer.contains(document.activeElement)).toBe(true) // focus stays inside
    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: /^Chart screenshot/ })).toBeNull()
    expect(onClose).not.toHaveBeenCalled() // the Trade detail stays open
    expect(document.activeElement).toBe(thumb)
    // remove: asks first
    fireEvent.click(shots().getByRole('button', { name: 'Remove screenshot: Rejection at prior high' }))
    const confirm = shots().getByRole('group', { name: 'Confirm removal' })
    fireEvent.click(within(confirm).getByRole('button', { name: 'Keep' }))
    expect(shots().getByRole('button', { name: /^View full size/ })).toBeTruthy()
    fireEvent.click(shots().getByRole('button', { name: 'Remove screenshot: Rejection at prior high' }))
    fireEvent.click(within(shots().getByRole('group', { name: 'Confirm removal' })).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(shots().getByText('No screenshots on this trade.')).toBeTruthy())
  })

  it('an SVG renamed .png is refused by its content; nothing is stored', async () => {
    const { idb } = mount()
    await waitFor(() => shots().getByLabelText('Attach screenshot'))
    fireEvent.change(shots().getByLabelText('Attach screenshot'), { target: { files: [file(svg(), 'chart.png')] } })
    await waitFor(() => expect(shots().getByRole('alert').textContent).toMatch(/Not attached: SVG \/ HTML files are not accepted/))
    expect(shots().queryByLabelText(/^Caption/)).toBeNull()
    expect((await createChartStore({ scope: A, idb }).list(PRIMARY_HISTORY_ID)).records).toEqual([])
  })

  it('paste: an image from the clipboard is attached the same way', async () => {
    mount()
    const paste = await waitFor(() => shots().getByLabelText(/^Paste a chart screenshot here/))
    fireEvent.paste(paste, { clipboardData: { files: [file(png(2, 2), 'image.png')] } })
    await waitFor(() => expect(shots().getByRole('group', { name: 'New screenshot' }).textContent).toMatch(/pasted image — PNG, 2 × 2 px/))
    fireEvent.click(shots().getByRole('button', { name: 'Attach to this trade' }))
    await waitFor(() => shots().getByRole('button', { name: /View full size: Chart screenshot attached to this NQZ6 trade \(no caption\)/ }))
  })

  it('isolation: another trade, another history and another sign-in never show it', async () => {
    const idb = new IDBFactory()
    const { lab } = nqLab()
    const rec = buildAttachment({ bytes: png(), trip: lab.trips[0], historyId: PRIMARY_HISTORY_ID, fileName: 'a.png', caption: 'mine', id: 'ca-0000000000000001', now: 1 })
    expect((await createChartStore({ scope: A, idb }).add(rec)).ok).toBe(true)
    let m = mount({ idb })
    await waitFor(() => shots().getByRole('button', { name: 'View full size: mine' }))
    m.unmount()
    m = mount({ idb, which: 1 })
    await waitFor(() => shots().getByText('No screenshots on this trade.'))
    m.unmount()
    m = mount({ idb, historyId: 'h-0123456789abcdef' })
    await waitFor(() => shots().getByText('No screenshots on this trade.'))
    m.unmount()
    mount({ idb, scope: B })
    await waitFor(() => shots().getByText('No screenshots on this trade.'))
  })

  it('archived (read-only) history: viewable, not editable; no storage: explained, no inputs', async () => {
    const idb = new IDBFactory()
    const { lab } = nqLab()
    await createChartStore({ scope: A, idb }).add(buildAttachment({ bytes: png(), trip: lab.trips[0], historyId: PRIMARY_HISTORY_ID, fileName: 'a.png', caption: 'old', id: 'ca-0000000000000002', now: 1 }))
    const m = mount({ idb, readOnly: true })
    await waitFor(() => shots().getByRole('button', { name: 'View full size: old' }))
    expect(shots().queryByLabelText('Attach screenshot')).toBeNull()
    expect(shots().queryByRole('button', { name: /^Remove/ })).toBeNull()
    expect(shots().getByText(/archived: screenshots can be viewed, not added or removed/)).toBeTruthy()
    m.unmount()
    render(<ChartAttachments scope={null} historyId={null} trip={lab.trips[0]} symbol="NQZ6" />)
    expect(document.querySelector('.ca').textContent).toMatch(/Unavailable: screenshots are kept per signed-in account history on this device/)
    expect(document.querySelectorAll('.ca input')).toHaveLength(0)
  })

  it('backup download and restore into a clean browser through the panel', async () => {
    const idb = new IDBFactory()
    const { lab } = nqLab()
    await createChartStore({ scope: A, idb }).add(buildAttachment({ bytes: png(), trip: lab.trips[0], historyId: PRIMARY_HISTORY_ID, fileName: 'a.png', caption: 'kept', id: 'ca-0000000000000003', now: 1 }))
    const m = mount({ idb })
    await waitFor(() => shots().getByRole('button', { name: 'View full size: kept' }))
    fireEvent.click(shots().getByRole('button', { name: 'Download chart attachments backup' }))
    expect(shots().getByRole('status').textContent).toMatch(/backup saved: 1 screenshot/)
    expect(downloadText).toHaveBeenCalledTimes(1)
    const [text, name] = downloadText.mock.calls[0]
    expect(name).toMatch(/^chart-attachments-h-primary-\d{4}-\d{2}-\d{2}T\d{6}\.json$/)
    m.unmount()
    const clean = new IDBFactory()
    mount({ idb: clean })
    await waitFor(() => shots().getByText('No screenshots on this trade.'))
    fireEvent.change(shots().getByLabelText('Restore chart attachments'), { target: { files: [new File([text], 'backup.json', { type: 'application/json' })] } })
    await waitFor(() => expect(shots().getByRole('status').textContent).toMatch(/Restore: 1 added, 0 already here\. Nothing was overwritten/))
    await waitFor(() => shots().getByRole('button', { name: 'View full size: kept' }))
    // a tampered copy is refused
    fireEvent.change(shots().getByLabelText('Restore chart attachments'), { target: { files: [new File([text.replace('"kept"', '"edited"')], 'backup.json')] } })
    await waitFor(() => expect(shots().getByRole('alert').textContent).toMatch(/Backup refused: the backup fails its checksum/))
  })
})
