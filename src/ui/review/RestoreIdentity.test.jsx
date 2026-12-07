// Phase 2B — restore identity warning: before a history file replaces the history in the Lab, the trader sees WHICH
// history the file is against the destination; a different, older or separately changed history, or one already kept
// as another history, needs an explicit confirmation; Cancel changes nothing; the history keeps its name. SYNTHETIC data.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, within, waitFor, cleanup } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { BODY, toCsv, SYNTHETIC_CSV } from '../../test/fixtures/review/fixtures.js'
import { shortId } from '../../review/restoreIdentity.js'

let saved, fetchSpy
beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden in the Lab')))
  vi.stubGlobal('fetch', fetchSpy)
  Element.prototype.scrollIntoView = vi.fn()
  saved = null
  vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: (blob) => { saved = blob; return 'blob:x' }, revokeObjectURL: () => {} }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const live = () => document.querySelector('.lab-live')
const liveNode = () => live().firstElementChild
const blobText = (b) => new Promise((resolve) => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result)); fr.readAsText(b) })
const view = (name) => fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }))
const historyPanel = () => document.getElementById('lab-history')
const tradeCount = () => (historyPanel().querySelector('.hist-accts')?.textContent || '')
const ask = () => document.querySelector('.hist-replace')
async function importCsv(text, name) {
  const first = !screen.queryByRole('tablist', { name: 'Trade Review Lab views' })
  const before = liveNode()
  const box = screen.queryByRole('checkbox', { name: /This CSV is from/ })
  if (box && !box.checked) fireEvent.click(box)
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([text], name, { type: 'text/csv' })] } })
  await waitFor(() => expect(liveNode()).not.toBe(before))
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
  await waitFor(() => expect(liveNode() !== before || ask()).toBeTruthy())
}
const clear = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Clear session' }))
  fireEvent.click(screen.getByRole('button', { name: 'Yes, clear everything' }))
  await waitFor(() => expect(screen.queryByRole('tablist', { name: 'Trade Review Lab views' })).toBeNull())
}

const HISTORY = { id: 'h-primary', label: 'Eval 2', typeLabel: 'TPT Evaluation', status: 'active', brokerLinked: false, activeLabel: 'Eval 2' }
const accountsWith = (others) => ({ findElsewhere: async () => [], isCurrent: async () => true, onManage: () => {}, onOpenActive: async () => ({ ok: true }), otherIdentities: async () => others })

describe('Restore identity warning', () => {
  it('a DIFFERENT history: both identities shown, Replace waits for an explicit confirmation, Cancel changes nothing', async () => {
    render(<TradeReviewLab defaultOpen history={HISTORY} accounts={accountsWith([])} />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval 2' } })
    await importCsv(SYNTHETIC_CSV, 'full.csv')
    view('Backup & restore')
    const x = JSON.parse(await saveHistory())
    await clear()
    await importCsv(toCsv(BODY.slice(0, 4)), 'small.csv')
    view('Backup & restore')
    const y = JSON.parse(await saveHistory())
    expect(y.archiveId).not.toBe(x.archiveId)
    const counted = tradeCount()

    await restore(JSON.stringify(x), 'other-history.json')
    const t = ask().textContent
    expect(t).toMatch(new RegExp(`From the file.*other-history\\.json · history ${shortId(x.archiveId)} · revision 1`))
    expect(t).toMatch(new RegExp(`Into.*“Eval 2” · history ${shortId(y.archiveId)} · revision 1`))
    expect(t).toMatch(/This file is a DIFFERENT history/)
    expect(t).toMatch(/keeps its name and its place in your account list/)
    expect(t).not.toContain(x.archiveId) // never the whole identity
    const replace = within(ask()).getByRole('button', { name: 'Replace' })
    expect(replace.disabled).toBe(true)
    fireEvent.click(replace)
    expect(ask()).toBeTruthy()
    expect(within(ask()).getByRole('button', { name: 'Save current history first' })).toBeTruthy()
    expect(replace.getAttribute('aria-describedby')).toBe('hist-ack-hint')
    expect(document.getElementById('hist-ack-hint').textContent).toBe('Tick the box above to enable Replace.')
    fireEvent.click(within(ask()).getByRole('button', { name: 'Cancel' }))
    expect(ask()).toBeNull()
    await waitFor(() => expect(document.activeElement.getAttribute('aria-label')).toBe('Trading history file')) // UX review: focus not lost
    expect(tradeCount()).toBe(counted) // cancel: the current history exactly as it was

    await restore(JSON.stringify(x), 'other-history.json')
    fireEvent.click(within(ask()).getByRole('checkbox', { name: /I have checked which history this file is/ }))
    fireEvent.click(within(ask()).getByRole('button', { name: 'Replace' }))
    await waitFor(() => expect(live().textContent).toMatch(new RegExp(`This history is now history ${shortId(x.archiveId)} \\(it was ${shortId(y.archiveId)}\\)\\. “Eval 2” keeps its name\\.`)))
    view('Backup & restore')
    expect(tradeCount()).not.toBe(counted)
  }, 60_000)

  it('an OLDER version of the same history says so and needs confirmation; a newer one says newer', async () => {
    render(<TradeReviewLab defaultOpen history={HISTORY} accounts={accountsWith([])} />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval 2' } })
    await importCsv(toCsv(BODY.slice(0, 4)), 'mon.csv')
    view('Backup & restore')
    const r1 = await saveHistory()
    await importCsv(SYNTHETIC_CSV, 'week.csv')
    view('Backup & restore')
    const r2 = await saveHistory()
    expect(JSON.parse(r2).revision).toBe(2)
    await restore(r1, 'r1.json')
    expect(ask().textContent).toMatch(/This file is an OLDER version of this history \(revision 1; this history is at revision 2\)\. Restoring goes back to it\./)
    expect(within(ask()).getByRole('button', { name: 'Replace' }).disabled).toBe(true)
    fireEvent.click(within(ask()).getByRole('button', { name: 'Cancel' }))
    // go back to r1, then offer r2: newer, no extra confirmation
    await restore(r1, 'r1.json')
    fireEvent.click(within(ask()).getByRole('checkbox', { name: /I have checked/ }))
    fireEvent.click(within(ask()).getByRole('button', { name: 'Replace' }))
    await waitFor(() => expect(live().textContent).toMatch(/Trading history restored: revision 1/))
    view('Backup & restore')
    await restore(r2, 'r2.json')
    expect(ask().textContent).toMatch(/This file is a newer version of this history \(revision 2; this history is at revision 1\)/)
    expect(within(ask()).getByRole('button', { name: 'Replace' }).disabled).toBe(false)
    expect(within(ask()).queryByRole('checkbox')).toBeNull()
  }, 60_000)

  it('a file already kept as ANOTHER history is never restored quietly, even into an empty history', async () => {
    // build a file, then start empty
    const r = render(<TradeReviewLab defaultOpen history={HISTORY} accounts={accountsWith([])} />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval 2' } })
    await importCsv(SYNTHETIC_CSV, 'full.csv')
    view('Backup & restore')
    const text = await saveHistory()
    const a = JSON.parse(text)
    r.unmount()
    const others = [
      { id: 'h-0000000000000001', label: 'Eval 1', status: 'archived', archiveId: a.archiveId, payloadSha256: a.manifest.payloadSha256, revision: 1 },
      { id: 'h-0000000000000002', label: 'Eval 0', status: 'archived', unchecked: true },
    ]
    render(<TradeReviewLab defaultOpen history={HISTORY} accounts={accountsWith(others)} />)
    await restore(text, 'eval1.json')
    const t = ask().textContent
    expect(t).toMatch(/Restore this file into Eval 2\?/)
    expect(t).toMatch(/This file’s history is also kept as archived history “Eval 1” \(the same content\)\. Restoring it here makes a second copy/)
    expect(t).toMatch(/“Eval 0” could not be checked/)
    expect(within(ask()).getByRole('button', { name: 'Restore here' }).disabled).toBe(true)
    fireEvent.click(within(ask()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('tablist', { name: 'Trade Review Lab views' })).toBeNull() // still empty
  }, 60_000)

  it('an identity check that fails is treated as unchecked (asks), never as "not here"', async () => {
    const accounts = { ...accountsWith([]), otherIdentities: async () => { throw new Error('storage closed') } }
    const r = render(<TradeReviewLab defaultOpen history={HISTORY} accounts={accountsWith([])} />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval 2' } })
    await importCsv(SYNTHETIC_CSV, 'full.csv')
    view('Backup & restore')
    const text = await saveHistory()
    r.unmount()
    render(<TradeReviewLab defaultOpen history={HISTORY} accounts={accounts} />)
    await restore(text, 'x.json')
    expect(ask().textContent).toMatch(/your other histories” could not be checked/)
  }, 60_000)
})

describe('storage review fixes', () => {
  it('Replace re-reads the other histories: a copy kept elsewhere meanwhile asks again instead of replacing', async () => {
    let calls = 0
    let file = null
    const accounts = { ...accountsWith([]), otherIdentities: async () => (++calls === 1 || !file ? [] : [{ id: 'h-0000000000000001', label: 'Eval 1', status: 'archived', archiveId: file.archiveId, payloadSha256: file.manifest.payloadSha256, revision: file.revision }]) }
    render(<TradeReviewLab defaultOpen history={HISTORY} accounts={accounts} />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval 2' } })
    await importCsv(toCsv(BODY.slice(0, 4)), 'mon.csv')
    view('Backup & restore')
    const r1 = await saveHistory()
    await importCsv(SYNTHETIC_CSV, 'week.csv')
    view('Backup & restore')
    await saveHistory()
    file = JSON.parse(r1)
    await restore(r1, 'r1.json') // older version: confirmation needed, nothing elsewhere yet
    expect(ask().textContent).not.toMatch(/also kept/)
    fireEvent.click(within(ask()).getByRole('checkbox', { name: /I have checked/ }))
    const counted = tradeCount()
    fireEvent.click(within(ask()).getByRole('button', { name: 'Replace' }))
    await waitFor(() => expect(ask().textContent).toMatch(/also kept as archived history “Eval 1”/))
    expect(within(ask()).getByRole('checkbox', { name: /I have checked/ }).checked).toBe(false) // asks again
    expect(within(ask()).getByRole('button', { name: 'Replace' }).disabled).toBe(true)
    expect(tradeCount()).toBe(counted)
  }, 60_000)

  it('a search for the file’s trades in other histories that FAILS asks (unchecked), even into an empty history', async () => {
    const r = render(<TradeReviewLab defaultOpen history={HISTORY} accounts={accountsWith([])} />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval 2' } })
    await importCsv(SYNTHETIC_CSV, 'full.csv')
    view('Backup & restore')
    const text = await saveHistory()
    r.unmount()
    render(<TradeReviewLab defaultOpen history={HISTORY} accounts={{ ...accountsWith([]), findElsewhere: async () => { throw new Error('closed') } }} />)
    await restore(text, 'x.json')
    expect(ask().textContent).toMatch(/your other histories” could not be checked/)
  }, 60_000)
})

describe('combined review LOW: keyboard focus after "Restore here" from the start screen', () => {
  it('a confirmed restore into an EMPTY history leaves focus on a visible control, never on <body> or inside a hidden panel', async () => {
    const r = render(<TradeReviewLab defaultOpen history={HISTORY} accounts={accountsWith([])} />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval 2' } })
    await importCsv(SYNTHETIC_CSV, 'full.csv')
    view('Backup & restore')
    const text = await saveHistory()
    const a = JSON.parse(text)
    r.unmount()
    const others = [{ id: 'h-0000000000000001', label: 'Eval 1', status: 'archived', archiveId: a.archiveId, payloadSha256: a.manifest.payloadSha256, revision: 1 }]
    render(<TradeReviewLab defaultOpen history={HISTORY} accounts={accountsWith(others)} />)
    await restore(text, 'eval1.json')
    fireEvent.click(within(ask()).getByRole('checkbox', { name: /I have checked/ }))
    const btn = within(ask()).getByRole('button', { name: 'Restore here' })
    btn.focus()
    fireEvent.click(btn)
    await waitFor(() => expect(screen.queryByRole('tablist', { name: 'Trade Review Lab views' })).toBeTruthy())
    await new Promise((res) => setTimeout(res, 20))
    // focus is moved by the Lab AFTER the restored state renders (a timer in the restore panel ran too early in real
    // Chrome and landed on the start screen's heading, which then disappeared)
    await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview'))
    expect(document.activeElement.closest('[hidden]')).toBeNull()
  }, 60_000)
})
