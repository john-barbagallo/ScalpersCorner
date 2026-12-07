// Download all histories — storage review: a history SAVED while the bundle was being read refuses the file (it would
// be out of date). The manager is a test double; history texts are SYNTHETIC archives.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'
import AccountHistories from './AccountHistories.jsx'
import { emptyState } from '../review/store.js'
import { prepareArchive } from '../review/archive.js'
import { importText, SYNTHETIC_CSV } from '../test/fixtures/review/fixtures.js'
import { labStorageScope } from '../review/storageScope.js'

const ID = 'th-' + 'a'.repeat(32)
const s = importText(emptyState(), SYNTHETIC_CSV, { accountLabel: 'Eval 2' }).state
const { text, archive } = prepareArchive(s, { archiveId: ID, revision: 3, savedAt: '2026-10-16T21:30:00.000Z', commit: 't' }, {})
const registry = { revision: 2, activeId: 'h-primary', histories: [{ id: 'h-primary', label: 'Eval 2', type: 'tpt-eval', status: 'active', createdAt: null, archivedAt: null, broker: null }] }

let blobs
beforeEach(() => {
  blobs = []
  vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: (b) => { blobs.push(b); return 'blob:x' }, revokeObjectURL: () => {} }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const manager = (identity) => ({
  state: { phase: 'ready', registry },
  describe: async () => ({ kind: 'ok', trips: 1, firstDay: null, lastDay: null, reconciled: true, grossCents: 0, tradeDays: 0, feeDays: 0 }),
  exportBackup: async () => ({ ok: true, text, name: 'x.json' }),
  reload: async () => true,
  identityOf: async () => identity,
})
const hs = { phase: 'ready', registry, busy: false }
const go = async (m, flushLab = async () => ({ ok: true })) => {
  render(<AccountHistories manager={m} hs={hs} viewId="h-primary" onView={async () => ({ ok: true })} onStarted={() => {}} flushLab={flushLab} />)
  fireEvent.click(screen.getByRole('button', { name: 'Download all histories' }))
}

describe('Download all histories: nothing out of date is offered', () => {
  it('unchanged while read: the file is offered', async () => {
    await go(manager({ archiveId: ID, payloadSha256: archive.manifest.payloadSha256, revision: 3 }))
    await waitFor(() => expect(blobs.length).toBe(1))
  })
  it('saved again while being read (new revision): refused, nothing downloaded', async () => {
    await go(manager({ archiveId: ID, payloadSha256: 'f'.repeat(64), revision: 4 }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/No file downloaded: a history changed while it was being read — try again/))
    expect(blobs.length).toBe(0)
  })
  it('the Lab cannot finish saving: refused, and the message says the whole file waits', async () => {
    await go(manager({ archiveId: ID, payloadSha256: archive.manifest.payloadSha256, revision: 3 }), async () => ({ ok: false, message: 'a CSV import is waiting for your decision' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/a CSV import is waiting for your decision \(the whole file waits for it, archived histories included\)/))
    expect(blobs.length).toBe(0)
    expect(within(document.querySelector('.ah-bundle')).getByRole('button', { name: 'Download all histories' }).disabled).toBe(false)
  })
})

// Owner decision 2026-11-20: the bundle holds the trade screenshots; one that cannot be read is named, never hidden.
describe('Download all histories: trade screenshots', () => {
  const ok = { archiveId: ID, payloadSha256: archive.manifest.payloadSha256, revision: 3 }
  const SCOPE = labStorageScope('synthetic-owner-a')
  const goWith = (chartStore) => {
    render(<AccountHistories manager={manager(ok)} hs={hs} viewId="h-primary" onView={async () => ({ ok: true })} onStarted={() => {}} flushLab={async () => ({ ok: true })} chartStore={chartStore} scope={SCOPE} />)
    fireEvent.click(screen.getByRole('button', { name: 'Download all histories' }))
  }
  it('screenshots that could not be read: the file is offered, and an alert names what is NOT in it', async () => {
    goWith({ snapshot: async () => ({ kind: 'failed' }) })
    await waitFor(() => expect(blobs.length).toBe(1))
    expect(screen.getByRole('status').textContent).toMatch(/It includes 0 trade screenshots — but not all of them/)
    expect(screen.getByRole('alert').textContent).toMatch(/Incomplete: “Eval 2” — its screenshots could not be read\. They are NOT in this file\./)
  })
  it('a screenshot added while the file was made: refused, nothing downloaded', async () => {
    let calls = 0
    goWith({ snapshot: async () => ({ kind: 'none', fp: calls++ ? 'changed' : '' }) })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/No file downloaded: a screenshot was added or removed while the histories were being read — try again/))
    expect(blobs.length).toBe(0)
  })
})
