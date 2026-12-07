// Chart screenshots in the Trade detail: focus never falls to <body> when the pressed control unmounts; the live
// region is always mounted; the paste field explains touch paste. SYNTHETIC bytes and trades; fake-indexeddb; no network.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import TradeDetail from './TradeDetail.jsx'
import { builder, labOf } from '../../test/fixtures/review/perfFixtures.js'
import { tradeDetail } from '../../review/tradeDetail.js'
import { labStorageScope, PRIMARY_HISTORY_ID } from '../../review/storageScope.js'
import { createChartStore } from '../../review/chartAttachmentStore.js'
import { buildAttachment } from '../../review/chartAttachments.js'
import { png } from '../../test/fixtures/chartImages.js'

vi.mock('../../export/download.js', () => ({ downloadText: vi.fn(), downloadJson: vi.fn() }))

const A = labStorageScope('synthetic-owner-a')
let fetchSpy
beforeEach(() => { fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden'))); vi.stubGlobal('fetch', fetchSpy) })
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

function nqLab() {
  return labOf([builder().trade({ day: '10/16/2026', entry: '09:41:12', exit: '09:47:40', qty: 1, px: 21000, out: 21010, sym: 'NQZ6' }), builder(920000000000).trade({ day: '10/16/2026', entry: '10:41:12', exit: '10:47:40', qty: 1, px: 21000, out: 21005, sym: 'NQZ6' })])
}
function mount(idb = new IDBFactory()) {
  const { state, lab } = nqLab()
  const key = lab.trips[0].tripKey
  render(<TradeDetail detail={tradeDetail(lab, state, key)} trip={lab.trips[0]} onClose={() => {}}
    attachments={{ scope: A, historyId: PRIMARY_HISTORY_ID, evalId: null, readOnly: false, trips: lab.trips, tripsByKey: lab.tripsByKey, idb }} />)
  return { idb, lab }
}
async function seed(idb, trip, caps) {
  const store = createChartStore({ scope: A, idb })
  let i = 1
  for (const caption of caps) await store.add(buildAttachment({ bytes: png(2 + i, 3), trip, historyId: PRIMARY_HISTORY_ID, fileName: `${caption}.png`, caption, id: `ca-000000000000000${i}`, now: i++ }))
}
const shots = () => within(document.querySelector('.ca'))
const file = (bytes, name) => new File([bytes], name, { type: 'image/png' })
const active = () => document.activeElement

describe('chart screenshots: focus targets', () => {
  it('Remove… -> Keep; Keep -> Remove…; Remove -> the next thumbnail, then the heading when none remain', async () => {
    const idb = new IDBFactory()
    const { lab } = nqLab()
    await seed(idb, lab.trips[0], ['one', 'two'])
    mount(idb)
    await waitFor(() => shots().getByRole('button', { name: 'View full size: two' }))
    // newest first: two, one
    const askTwo = shots().getByRole('button', { name: 'Remove screenshot: two' })
    askTwo.focus(); fireEvent.click(askTwo)
    const group = shots().getByRole('group', { name: 'Confirm removal' })
    await waitFor(() => expect(active()).toBe(within(group).getByRole('button', { name: 'Keep' })))
    fireEvent.click(within(group).getByRole('button', { name: 'Keep' }))
    await waitFor(() => expect(active()).toBe(shots().getByRole('button', { name: 'Remove screenshot: two' })))
    fireEvent.click(shots().getByRole('button', { name: 'Remove screenshot: two' }))
    const rm = within(shots().getByRole('group', { name: 'Confirm removal' })).getByRole('button', { name: 'Remove' })
    expect(rm.className).toMatch(/lab-btn--danger/)
    rm.focus(); fireEvent.click(rm)
    await waitFor(() => expect(shots().queryByRole('button', { name: 'View full size: two' })).toBeNull())
    await waitFor(() => expect(active()).toBe(shots().getByRole('button', { name: 'View full size: one' })))
    expect(shots().getByRole('status').textContent).toBe('Screenshot removed from this device.')
    fireEvent.click(shots().getByRole('button', { name: 'Remove screenshot: one' }))
    fireEvent.click(within(shots().getByRole('group', { name: 'Confirm removal' })).getByRole('button', { name: 'Remove' }))
    await waitFor(() => shots().getByText('No screenshots on this trade.'))
    await waitFor(() => expect(active()).toBe(document.getElementById('td-h-shots')))
    expect(active().getAttribute('tabindex')).toBe('-1')
    expect(active()).not.toBe(document.body)
  })

  it('choosing a file focuses the caption; Cancel -> the Attach screenshot input; Attach -> the new thumbnail', async () => {
    mount()
    await waitFor(() => shots().getByLabelText('Attach screenshot'))
    fireEvent.change(shots().getByLabelText('Attach screenshot'), { target: { files: [file(png(4, 3), 'a.png')] } })
    await waitFor(() => expect(active()).toBe(shots().getByLabelText(/^Caption/)))
    fireEvent.click(shots().getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(active()).toBe(shots().getByLabelText('Attach screenshot')))
    fireEvent.change(shots().getByLabelText('Attach screenshot'), { target: { files: [file(png(4, 3), 'a.png')] } })
    const cap = await waitFor(() => shots().getByLabelText(/^Caption/))
    fireEvent.change(cap, { target: { value: 'Entry' } })
    fireEvent.click(shots().getByRole('button', { name: 'Attach to this trade' }))
    await waitFor(() => expect(active()).toBe(shots().getByRole('button', { name: 'View full size: Entry' })))
  })

  it('Confirm same trade (re-identified) -> that screenshot’s thumbnail', async () => {
    const idb = new IDBFactory()
    const { lab } = nqLab()
    const t = lab.trips[0]
    await seed(idb, { ...t, tripKey: `${t.tripKey}-before-reimport` }, ['old'])
    mount(idb)
    const confirm = await waitFor(() => shots().getByRole('button', { name: 'Confirm same trade' }))
    confirm.focus(); fireEvent.click(confirm)
    await waitFor(() => expect(shots().queryByRole('button', { name: 'Confirm same trade' })).toBeNull())
    await waitFor(() => expect(active()).toBe(shots().getByRole('button', { name: 'View full size: old' })))
  })

  it('the status live region is always mounted (empty), and the paste field explains touch paste without a keyboard', async () => {
    mount()
    await waitFor(() => shots().getByLabelText('Attach screenshot'))
    const status = shots().getByRole('status')
    expect(status.textContent).toBe('')
    const paste = shots().getByLabelText(/^Paste a chart screenshot here/)
    expect(paste.getAttribute('inputmode')).toBe('none')
    expect(document.getElementById(paste.getAttribute('aria-describedby')).textContent).toMatch(/long-press this field and choose Paste/)
    expect(screen.getByRole('dialog')).toBeTruthy()
  })
})

describe('Trade detail opener on WebKit touch (a tapped button is not focused)', () => {
  it('closing the dialog returns focus to the TAPPED control even when focus stayed on <body>', () => {
    const btn = document.createElement('button'); btn.textContent = 'Open trade'; document.body.appendChild(btn)
    btn.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(document.activeElement).toBe(document.body)
    const { state, lab } = nqLab()
    const { unmount } = render(<TradeDetail detail={tradeDetail(lab, state, lab.trips[0].tripKey)} trip={lab.trips[0]} onClose={() => {}} />)
    unmount()
    expect(document.activeElement).toBe(btn)
    btn.remove()
  })
})

