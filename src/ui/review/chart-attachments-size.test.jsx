// sec-L2: an oversized screenshot or backup file is refused BEFORE it is read into memory. SYNTHETIC; no network.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import TradeDetail from './TradeDetail.jsx'
import { builder, labOf } from '../../test/fixtures/review/perfFixtures.js'
import { tradeDetail } from '../../review/tradeDetail.js'
import { labStorageScope, PRIMARY_HISTORY_ID } from '../../review/storageScope.js'
import { MAX_BYTES, MAX_BACKUP_CHARS, MAX_IMAGE_FILE_BYTES, fileSizeError } from '../../review/chartAttachments.js'
import { png } from '../../test/fixtures/chartImages.js'

vi.mock('../../export/download.js', () => ({ downloadText: vi.fn(), downloadJson: vi.fn() }))
let fetchSpy
beforeEach(() => { fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden'))); vi.stubGlobal('fetch', fetchSpy) })
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

function mount() {
  const { state, lab } = labOf([builder().trade({ day: '10/16/2026', entry: '09:41:12', exit: '09:47:40', qty: 1, px: 21000, out: 21010, sym: 'NQZ6' })])
  render(<TradeDetail detail={tradeDetail(lab, state, lab.trips[0].tripKey)} trip={lab.trips[0]} onClose={vi.fn()}
    attachments={{ scope: labStorageScope('synthetic-owner-a'), historyId: PRIMARY_HISTORY_ID, evalId: null, readOnly: false, trips: lab.trips, tripsByKey: lab.tripsByKey, idb: new IDBFactory() }} />)
}
const shots = () => within(document.querySelector('.ca'))
// a small File that CLAIMS a huge size; reading it would be a bug
function claimed(bytes, name, size, type) {
  const f = new File([bytes], name, { type })
  Object.defineProperty(f, 'size', { value: size })
  f.arrayBuffer = vi.fn(() => Promise.reject(new Error('must not be read')))
  f.text = vi.fn(() => Promise.reject(new Error('must not be read')))
  return f
}

describe('oversized files are refused before reading (sec-L2)', () => {
  it('limits', () => {
    expect(MAX_IMAGE_FILE_BYTES).toBe(MAX_BYTES * 8)
    expect(fileSizeError('image', MAX_IMAGE_FILE_BYTES)).toBeNull()
    expect(fileSizeError('image', MAX_IMAGE_FILE_BYTES + 1)).toMatch(/is not read/)
    expect(fileSizeError('backup', MAX_BACKUP_CHARS)).toBeNull()
    expect(fileSizeError('backup', MAX_BACKUP_CHARS + 1)).toMatch(/larger than a chart-attachments backup/)
  })
  it('a screenshot file over 8x the per-image limit is never read', async () => {
    mount()
    await waitFor(() => shots().getByLabelText('Attach screenshot'))
    const f = claimed(png(), 'huge.png', MAX_IMAGE_FILE_BYTES + 1, 'image/png')
    fireEvent.change(shots().getByLabelText('Attach screenshot'), { target: { files: [f] } })
    await waitFor(() => expect(shots().getByRole('alert').textContent).toMatch(/Not attached: the file is .* is not read/))
    expect(f.arrayBuffer).not.toHaveBeenCalled()
  })
  it('a backup file over the backup limit is never read', async () => {
    mount()
    await waitFor(() => shots().getByLabelText('Restore chart attachments'))
    const f = claimed('{}', 'backup.json', MAX_BACKUP_CHARS + 1, 'application/json')
    fireEvent.change(shots().getByLabelText('Restore chart attachments'), { target: { files: [f] } })
    await waitFor(() => expect(shots().getByRole('alert').textContent).toMatch(/Backup refused: the file is larger than a chart-attachments backup can be/))
    expect(f.text).not.toHaveBeenCalled()
  })
})
