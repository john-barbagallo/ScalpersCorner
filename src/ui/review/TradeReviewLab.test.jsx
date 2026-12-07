import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, within, waitFor, act } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { openReviewLab, hasUnsavedReview } from './labBridge.js'
import { SYNTHETIC_CSV, BODY, toCsv, HEADER, importText } from '../../test/fixtures/review/fixtures.js'
import { buildPackage } from '../../review/package.js'
import { emptyState } from '../../review/store.js'

// ---- network spies: the Lab must never touch the network ----
let fetchSpy, xhrSpy, beaconSpy, setItemSpy, getItemSpy
beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden in the Lab')))
  vi.stubGlobal('fetch', fetchSpy)
  xhrSpy = vi.spyOn(XMLHttpRequest.prototype, 'open')
  beaconSpy = vi.fn()
  Object.defineProperty(navigator, 'sendBeacon', { value: beaconSpy, configurable: true })
  setItemSpy = vi.spyOn(Storage.prototype, 'setItem') // v0.1 is in-memory: no browser storage either
  getItemSpy = vi.spyOn(Storage.prototype, 'getItem')
  Element.prototype.scrollIntoView = vi.fn() // jsdom has no layout
})
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled()
  expect(xhrSpy).not.toHaveBeenCalled()
  expect(beaconSpy).not.toHaveBeenCalled()
  expect(setItemSpy).not.toHaveBeenCalled()
  expect(getItemSpy).not.toHaveBeenCalled()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const csvFile = (text, name = 'Performance.csv') => new File([text], name, { type: 'text/csv' })
const live = () => document.querySelector('.lab-live') // the Lab's polite live region (save bar)
const view = (name) => fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }))
const dayButton = (day) => { view('Daily review'); return screen.getByRole('button', { name: `Details for ${day}` }) }
// jsdom has no IndexedDB: these tests run the Lab with NO device copy, where the backup file is the only save and its
// state is the second chip (the first reads "Local storage unavailable"). Device-copy behaviour: TradeReviewLab.persist.test.jsx
const chip = () => document.querySelector('.lab-save--file').textContent

// waits until the live region reports the outcome of this import
async function importCsv(text = SYNTHETIC_CSV, name) {
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [csvFile(text, name)] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
}

async function openWithImport(text) {
  render(<TradeReviewLab defaultOpen />)
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
  await importCsv(text)
  // a first successful import moves focus to the Overview tab (async: the file is read off the event)
  if (screen.queryByRole('tablist')) await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview'))
}

const tile = (label) => [...document.querySelectorAll('.sl-tile')].find((t) => t.querySelector('.sl-tile__name')?.textContent === label)
const confirmButtons = () => { view('Trade setups'); return screen.getAllByRole('button', { name: 'Same setup' }) }
const card = (id) => document.getElementById(`lab-idea-${id}`)
const openFields = (id) => fireEvent.click(within(card(id)).getByRole('button', { name: /thesis & notes/ }))
function typeAndLeave(label, value) {
  const el = screen.getByLabelText(label)
  fireEvent.change(el, { target: { value } })
  fireEvent.blur(el)
}

describe('Trade Review Lab — import workflow', () => {
  it('is collapsed by default inside the cockpit and opens on demand', () => {
    render(<TradeReviewLab />)
    expect(document.getElementById('lab-body').hidden).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Open review lab' }))
    expect(document.getElementById('lab-body').hidden).toBe(false)
    // no IndexedDB in jsdom: the headline never claims an automatic save that is not happening
    expect(screen.getByText(/This browser is not keeping your history right now — use Save trading history to keep a copy/)).toBeTruthy()
    expect(screen.queryByText(/Saved automatically in this browser/)).toBeNull()
    expect(document.querySelector('.lab-save').textContent).toBe('Local storage unavailable')
  })

  it('requires an account name before a file can be chosen; the zone defaults to a labelled Eastern assumption', () => {
    render(<TradeReviewLab defaultOpen />)
    expect(screen.getByLabelText('Performance CSV file').disabled).toBe(true)
    expect(screen.getByText('Enter an account name first.')).toBeTruthy()
    expect(screen.getByLabelText('Report time zone').value).toBe('America/New_York')
    expect(screen.getByText(/Assumption: Eastern/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    expect(screen.getByLabelText('Performance CSV file').disabled).toBe(false)
  })

  it('imports, reconciles and shows gross, with fees and net unknown, never $0 (no fees in the CSV)', async () => {
    await openWithImport()
    expect(await screen.findByText('reconciled')).toBeTruthy()
    expect(live().textContent).toMatch(/14 rows read, 14 new/)
    expect(within(tile('Gross P&L')).getByText('+$2,430.00')).toBeTruthy()
    expect(within(tile('Net P&L')).getByText('unknown')).toBeTruthy()
    expect(within(tile('Fees')).getByText('unknown')).toBeTruthy()
    expect(dayButton('2026-03-03')).toBeTruthy()
    // core detail text keeps its figures, formatted with thousands separators
    expect(screen.getByText(/rows \$2,430\.00 · round trips \$2,430\.00/)).toBeTruthy()
  })

  it('re-importing the same file changes nothing', async () => {
    await openWithImport()
    await importCsv()
    expect(live().textContent).toMatch(/already imported \(identical file\)/)
  })

  it('a malformed file is rejected whole with its line number; nothing is imported', async () => {
    const rows = [...BODY]
    rows[2] = rows[2].replace('$200.00', 'two hundred')
    await openWithImport(toCsv(rows))
    expect(live().textContent).toMatch(/has 1 row that does not fit the Performance format/)
    expect(live().textContent).toMatch(/rather than editing the file/)
    expect(screen.getByText('line 4:')).toBeTruthy()
    expect(tile('Gross P&L')).toBeUndefined()
  })

  it('a header-only export is not a success: warned, nothing imported, nothing green', async () => {
    await openWithImport(`${HEADER}\n`)
    expect(live().textContent).toMatch(/has the report's column headings but no trades/)
    expect(live().className).toMatch(/lab-live--warn/)
    expect(screen.queryByText('File read')).toBeNull() // no reconciliation, no imports table
    expect(document.querySelector('.lab-notice--ok')).toBeNull()
  })

  it('a different kind of CSV is named as the wrong report, with the column detail folded away', async () => {
    await openWithImport('Date,Description,Amount\n03/03/2026,Deposit,500\n')
    expect(live().textContent).toMatch(/is not a Tradovate Performance report/)
    const details = document.querySelector('.lab-problems details')
    expect(details).toBeTruthy()
    expect(details.open).toBe(false)
  })

  it('a P&L mismatch inside the export explains what to do and never suggests editing the file', async () => {
    await openWithImport(SYNTHETIC_CSV.replace('$350.00', '$360.00'))
    expect(screen.getByText('not reconciled')).toBeTruthy()
    const failed = document.querySelector('.lab-check--fail')
    expect(failed.textContent).toMatch(/Each row's P&L matches its prices/)
    expect(failed.textContent).toMatch(/file says \$360\.00, prices give \$350\.00/)
    expect(within(failed).getByText(/Do not edit the CSV/)).toBeTruthy()
    // the read notice is no longer green while reconciliation fails, and the live region says so
    expect(document.querySelector('.lab-notice--warn').textContent).toMatch(/Reconciliation failed: see Overview/)
    await waitFor(() => expect(live().textContent).toMatch(/was read, but one reconciliation check failed\. Totals are withheld/))
    expect(live().className).toMatch(/lab-live--warn/)
    fireEvent.click(screen.getByRole('button', { name: 'Not reconciled' }))
    await waitFor(() => expect(document.activeElement.id).toBe('lab-recon'))
  })

  it('V1.3 (D5): whole-history figures typed earlier never block — shown beside the history, re-entered as a broker summary or removed', async () => {
    const st = importText(emptyState(), SYNTHETIC_CSV, { fileName: 'Performance.csv', accountLabel: 'Eval A' }).state
    // an older history whose whole-history figures no longer match (it has grown since they were typed)
    const pkg = buildPackage({ ...st, external: { ...st.external, reportRows: 3, reportGrossCents: 240000, reportFeesCents: 3000, reportNote: 'Oct summary' } }, '2026-10-14T20:00:00.000Z')
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Saved review file'), { target: { files: [new File([JSON.stringify(pkg)], 'pkg.json')] } })
    await waitFor(() => expect(screen.getByLabelText('Account label').value).toBe('Eval A'))
    await importCsv()
    // not withheld: the totals stand, the reconciliation passes, the typed figures are only compared
    expect(await screen.findByText('reconciled')).toBeTruthy()
    expect(tile('Gross P&L')).toBeTruthy()
    expect(screen.queryByText(/totals, rates and findings are withheld/)).toBeNull()
    const panel = screen.getByTestId('lab-whole-history-figures')
    expect(panel.textContent).toMatch(/no longer used for totals, and they never block your review/)
    expect(panel.textContent).toMatch(/Rows: you typed 3 · the saved history now has \d+ — differs/)
    expect(panel.textContent).toMatch(/Gross P&L: you typed \+\$2,400\.00/)
    expect(panel.textContent).toMatch(/Your note: Oct summary/)
    // a report fee typed there no longer makes a net: day fees and broker summaries do
    expect(within(tile('Net P&L')).queryByText(/\$2,370/)).toBeNull()
    // re-enter as a broker summary: the add form opens prefilled, the owner checks the dates and saves
    fireEvent.click(within(panel).getByRole('button', { name: 'Re-enter as a broker summary…' }))
    await waitFor(() => expect(document.getElementById('lab-bs-f-gross').value).toBe('2400.00'))
    expect(document.getElementById('lab-bs-f-rows').value).toBe('3')
    expect(document.getElementById('lab-bs-f-fees').value).toBe('30.00')
    // remove them: asked first; the history's rows and day fees are untouched
    fireEvent.click(within(panel).getByRole('button', { name: 'Remove them…' }))
    fireEvent.click(within(screen.getByTestId('lab-whole-history-figures')).getByRole('button', { name: 'Remove them' }))
    await waitFor(() => expect(screen.queryByTestId('lab-whole-history-figures')).toBeNull())
    expect(tile('Gross P&L')).toBeTruthy()
  })

  it('while unreconciled, confirmed ideas keep working but their figures are withheld', async () => {
    // a row whose pnl disagrees with its prices fails the reconciliation (V1.3: whole-history figures no longer can)
    const lines = SYNTHETIC_CSV.split('\n')
    const cells = lines[1].split(',')
    cells[9] = '$1.00'
    lines[1] = cells.join(',')
    await openWithImport(lines.join('\n'))
    fireEvent.click(confirmButtons()[0])
    view('Overview')
    await screen.findByText('not reconciled')
    expect(within(card('I1')).getByText(/idea figures withheld/)).toBeTruthy()
    expect(within(card('I1')).queryByText(/losses before first win/)).toBeNull()
    expect(within(card('I1')).queryByText(/gross \+\$575/)).toBeNull()
  })

  it('a daily fee typed by the user produces that day\'s net only', async () => {
    await openWithImport()
    typeAndLeave('Fees for 2026-03-03', '24.80')
    const row = screen.getByLabelText('Fees for 2026-03-03').closest('tr')
    expect(within(row).getByText('+$1,100.20')).toBeTruthy()
    expect(within(screen.getByLabelText('Fees for 2026-03-09').closest('tr')).getByText('unknown')).toBeTruthy()
  })

  it('daily drilldown shows the realized path and the trades with time between entries', async () => {
    await openWithImport()
    fireEvent.click(dayButton('2026-03-09'))
    expect(screen.getByRole('img', { name: /Realized P&L path/ })).toBeTruthy()
    expect(screen.getByText(/Low point -\$300.00/)).toBeTruthy()
    // a gap over an hour reads in hours / days, not thousands of minutes
    fireEvent.click(dayButton('2026-03-03'))
    expect(screen.getByText('15 h 15 min')).toBeTruthy()
  })

  it('every Lab table carries a column name on each value cell (phone card layout)', async () => {
    await openWithImport()
    for (const t of document.querySelectorAll('.lab-cards')) {
      for (const td of t.querySelectorAll('tbody td')) {
        const special = /lab-cell--(title|wide)/.test(td.className)
        if (!special) expect(td.getAttribute('data-label')).toBeTruthy()
      }
    }
  })
})

describe('Trade Review Lab — trade ideas', () => {
  it('confirming a suggestion creates one idea, announces it, and keeps focus in the suggestion list', async () => {
    await openWithImport()
    view('Trade setups')
    expect(screen.getByRole('heading', { name: /Suggested groups/ })).toBeTruthy()
    const before = confirmButtons().length
    fireEvent.click(confirmButtons()[0])
    expect(within(card('I1')).getByText('3 attempts')).toBeTruthy()
    expect(within(card('I1')).getByText(/losses before first win -\$175.00/)).toBeTruthy()
    expect(within(card('I1')).getByText('final attempt recovered earlier losses')).toBeTruthy()
    expect(screen.getByText(/Losses taken before each idea/)).toBeTruthy()
    expect(live().textContent).toMatch(/Confirmed idea I1: 3 trades, long ESH6, 2026-03-03\./)
    expect(confirmButtons()).toHaveLength(before - 1)
    await waitFor(() => expect(document.activeElement).toBe(confirmButtons()[0]))
    // "Show I1" moves focus to the new card
    view('Overview')
    fireEvent.click(screen.getByRole('button', { name: 'Show I1' }))
    expect(screen.getByRole('tab', { name: /^Trade setups/ }).getAttribute('aria-selected')).toBe('true')
    await waitFor(() => expect(document.activeElement).toBe(card('I1')))
  })

  it('split, independent and dissolve each report what happened', async () => {
    await openWithImport()
    fireEvent.click(confirmButtons()[0])
    fireEvent.click(screen.getByRole('button', { name: 'Split I1 before attempt 3' }))
    expect(within(card('I1')).getByText('2 attempts')).toBeTruthy()
    expect(within(card('I2')).getByText('1 attempt')).toBeTruthy()
    expect(live().textContent).toMatch(/Split I1: the trades from attempt #3 on are now idea I2\./)
    await waitFor(() => expect(document.activeElement).toBe(card('I1')))
    fireEvent.click(within(card('I1')).getByRole('button', { name: 'Independent: make attempt 2 of I1 its own idea' }))
    expect(card('I3')).toBeTruthy()
    expect(live().textContent).toMatch(/now its own idea, I3/)
    fireEvent.click(within(card('I3')).getByRole('button', { name: 'Dissolve I3' }))
    expect(card('I3')).toBeNull()
    expect(live().textContent).toMatch(/Dissolved I3\. Its 1 trade is back under Trades not grouped\./)
    await waitFor(() => expect(document.activeElement.id).toBe('lab-ideas-h'))
  })

  it('merging selected trades refuses mixed directions and accepts same-direction trades', async () => {
    await openWithImport()
    view('Trade setups')
    const box = (label) => screen.getByLabelText(`Select trade ${label}`)
    fireEvent.click(box('2026-03-03 14:05:00')) // short
    fireEvent.click(box('2026-03-03 14:10:00')) // long (reversal)
    fireEvent.click(screen.getByRole('button', { name: 'Group selected as one setup' }))
    expect(await screen.findByText(/^An idea is one direction — these trades are long and short.$/)).toBeTruthy()
    fireEvent.click(box('2026-03-03 14:05:00'))
    fireEvent.click(box('2026-03-02 18:30:00'))
    fireEvent.click(screen.getByRole('button', { name: 'Group selected as one setup' }))
    expect(within(card('I1')).getByText('2 attempts')).toBeTruthy()
    expect(live().textContent).toMatch(/Merged 2 trades into idea I1\./)
  })

  it('an idea holding a provisional trade: listed, flagged, not numbered, no attempt figures; counted in limitations', async () => {
    await openWithImport()
    // the third suggestion is the same-second 11:00 / 11:05 pair on 2026-03-10 (both trades provisional)
    fireEvent.click(confirmButtons()[2])
    const c = card('I1')
    expect(within(c).getByText('2 trades · attempt order unproven')).toBeTruthy()
    expect(within(c).getByText('attempt figures unavailable')).toBeTruthy()
    expect(within(c).queryByText(/losses before first win/)).toBeNull()
    expect(within(c).queryByText('#1')).toBeNull()
    expect(within(c).getAllByText('provisional')).toHaveLength(2)
    expect(within(c).getByText(/left out of every attempt figure/)).toBeTruthy()
    expect(screen.getByText(/2 round trips are provisional/)).toBeTruthy()
    expect(screen.getByText(/1 confirmed idea \(I1\) contains a provisional trade/)).toBeTruthy()
    expect(screen.getByText('No confirmed idea has a complete attempt sequence.')).toBeTruthy()
    // daily: the day keeps its gross, shows the provisional count, and has no realized path
    const day = dayButton('2026-03-10').closest('tr')
    expect(within(day).getByText('(+2 provisional)')).toBeTruthy()
    expect(within(day).getByText('+$105.00')).toBeTruthy()
    fireEvent.click(dayButton('2026-03-10'))
    expect(screen.getByText(/No realized path for this day/)).toBeTruthy()
    expect(screen.queryByRole('img', { name: /Realized P&L path/ })).toBeNull()
    expect(within(day).getAllByText('withheld').length).toBeGreaterThanOrEqual(4) // best, low, drop, recovered
    expect(within(tile('Largest losing idea (gross)')).getByText(/1 with a provisional trade left out/)).toBeTruthy()
  })

  it('no time gap is shown across a provisional boundary (daily drilldown and suggestion chips)', async () => {
    await openWithImport()
    // suggestion 3 = the provisional 11:00 / 11:05 pair: both chips tagged, no "+gap" between them
    const sugg = confirmButtons()[2].closest('.lab-sugg')
    expect(within(sugg).getAllByText('provisional')).toHaveLength(2)
    expect(within(sugg).queryByText(/· \+/)).toBeNull()
    // the clean idea suggestion keeps its gaps
    const first = confirmButtons()[0].closest('.lab-sugg')
    expect(within(first).getAllByText(/· \+/).length).toBe(2)
    fireEvent.click(dayButton('2026-03-10'))
    const drill = screen.getByText(/No realized path for this day/).closest('.lab-drill')
    const rows = within(drill).getAllByRole('row').slice(1) // ES 11:00 (prov), MES 11:02, ES 11:05 (prov)
    expect(rows).toHaveLength(3)
    expect(within(drill).getAllByRole('columnheader')[8].textContent).toBe('Since prev. exit')
    for (const r of rows) expect(r.cells[8].textContent).toBe('—')
  })

  it('idea fields stay folded until asked for; thesis and an explicitly typed planned stop give risk and R', async () => {
    await openWithImport()
    fireEvent.click(confirmButtons()[0])
    expect(screen.queryByLabelText('Thesis I1')).toBeNull()
    openFields('I1')
    typeAndLeave('Thesis I1', 'ES long toward previous RTH high')
    expect(screen.getByLabelText('Thesis I1').value).toBe('ES long toward previous RTH high')
    fireEvent.click(within(card('I1')).getByRole('button', { name: 'Hide thesis & notes' }))
    expect(within(card('I1')).getByText('“ES long toward previous RTH high”')).toBeTruthy()
    expect(within(card('I1')).getByRole('button', { name: 'Edit thesis & notes (1 filled)' })).toBeTruthy()
    fireEvent.click(within(card('I1')).getAllByRole('button', { name: 'Notes' })[0])
    typeAndLeave('Planned stop', '5008')
    fireEvent.change(screen.getByLabelText('Followed my rules'), { target: { value: 'no' } })
    expect(within(card('I1')).getByText('-1.00R')).toBeTruthy()
    expect(within(card('I1')).getByText('$100.00')).toBeTruthy()
  })

  it('typing is a draft until you leave the field: nothing is committed per keystroke, the review is marked unsaved', async () => {
    await openWithImport()
    fireEvent.click(confirmButtons()[0])
    openFields('I1')
    const input = screen.getByLabelText('Thesis I1')
    input.focus()
    fireEvent.change(input, { target: { value: 'half typed' } })
    expect(chip()).toBe('Unsaved changes')
    // not committed yet: folding the fields would show the committed thesis — there is none
    expect(document.querySelector('.lab-idea__thesis')).toBeNull()
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.click(within(card('I1')).getByRole('button', { name: 'Hide thesis & notes' }))
    expect(within(card('I1')).getByText('“half typed”')).toBeTruthy()
  })
})

describe('Trade Review Lab — saving and unsaved work', () => {
  let saved
  beforeEach(() => {
    saved = null
    vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: (blob) => { saved = blob; return 'blob:x' }, revokeObjectURL: () => {} }))
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })
  const beforeUnloadBlocked = () => {
    const e = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(e)
    return e.defaultPrevented
  }

  it('an import is unsaved history; a saved review clears review changes only; saving the history clears both', async () => {
    await openWithImport()
    // S4: imported trades are history that is not saved yet (shell flag + leave-page warning)
    expect(chip()).toBe('History not saved')
    expect(hasUnsavedReview()).toBe(true)
    expect(beforeUnloadBlocked()).toBe(true)
    fireEvent.click(confirmButtons()[0])
    expect(chip()).toBe('Unsaved changes')
    view('Backup & restore')
    fireEvent.click(screen.getByRole('button', { name: 'Export / Save review' }))
    expect(saved).toBeTruthy()
    expect(live().textContent).toMatch(/Download started: trade-review-.*\.json\. Check that it arrived in your downloads folder/)
    expect(chip()).toBe('History not saved') // the smaller review does not hold the trades
    expect(hasUnsavedReview()).toBe(true)
    saved = null
    fireEvent.click(within(document.getElementById('lab-history')).getByRole('button', { name: 'Save trading history' }))
    await waitFor(() => expect(saved).toBeTruthy())
    expect(live().textContent).toMatch(/Download started: trading-history-\d{4}-\d{2}-\d{2}-\d{4}-r1\.json \(trading history, revision 1\)/)
    expect(chip()).toMatch(/^Download started /) // the Lab cannot see the file arrive, so it never says "saved"
    expect(document.getElementById('lab-history').textContent).toMatch(/download started · revision 1/)
    expect(document.getElementById('lab-history').textContent).not.toMatch(/\bsaved revision\b/)
    await waitFor(() => expect(hasUnsavedReview()).toBe(false)) // the shell flag follows in an effect
    expect(beforeUnloadBlocked()).toBe(false)
  })

  it('a typed daily fee counts as unsaved work', async () => {
    await openWithImport()
    typeAndLeave('Fees for 2026-03-03', '24.80')
    expect(hasUnsavedReview()).toBe(true)
  })

  it('exports decisions without CSV rows and restores them after a clear + re-import', async () => {
    await openWithImport()
    fireEvent.click(confirmButtons()[0])
    openFields('I1')
    typeAndLeave('Thesis I1', 'long to PDH')
    view('Backup & restore')
    fireEvent.click(screen.getByRole('button', { name: 'Export / Save review' }))
    const json = await new Promise((resolve) => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result)); fr.readAsText(saved) })
    expect(JSON.parse(json).decisions.ideas.I1.thesis).toBe('long to PDH')
    expect(json).not.toMatch(/5015\.00|boughtTimestamp/)

    view('Backup & restore')
    fireEvent.click(screen.getByRole('button', { name: 'Clear session' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, clear everything' }))
    await waitFor(() => expect(card('I1')).toBeNull())

    fireEvent.change(screen.getByLabelText('Saved review file'), { target: { files: [new File([json], 'pkg.json')] } })
    await waitFor(() => expect(live().textContent).toMatch(/Import Performance.csv \(Eval A, America\/New_York\) to reattach/))
    expect(hasUnsavedReview()).toBe(false) // a loaded review is the saved state
    // the start screen names the file to import and fills in its account and time zone
    expect(screen.getByText(/Import Performance\.csv \(Eval A, America\/New_York\) to reattach your ideas/)).toBeTruthy()
    expect(screen.getByLabelText('Account label').value).toBe('Eval A')
    await importCsv()
    expect(within(card('I1')).getByText('“long to PDH”')).toBeTruthy()
  })

  it('a malformed package is rejected with a reason', async () => {
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Saved review file'), { target: { files: [new File(['{"kind":"x"}'], 'p.json')] } })
    await waitFor(() => expect(live().textContent).toMatch(/Saved review rejected: not a Trade Review Lab package/))
  })
})

describe('Trade Review Lab — reaching it from the cockpit', () => {
  it('the header entry opens a collapsed Lab and moves focus to it', () => {
    render(<TradeReviewLab />)
    expect(document.getElementById('lab-body').hidden).toBe(true)
    let took
    act(() => { took = openReviewLab() })
    expect(took).toBe(true)
    expect(document.getElementById('lab-body').hidden).toBe(false)
    expect(document.activeElement.id).toBe('lab-title')
  })

  it('a #trade-review-lab link opens it too', () => {
    window.location.hash = '#trade-review-lab'
    render(<TradeReviewLab />)
    expect(document.getElementById('lab-body').hidden).toBe(false)
    window.location.hash = ''
  })

  it('no Lab mounted: the header entry falls back to the plain anchor', () => {
    expect(openReviewLab()).toBe(false)
  })
})

describe('Trade Review Lab — navigation, journey and help', () => {
  it('starts with a single import step; the first import lands on Overview with its tab focused', async () => {
    render(<TradeReviewLab defaultOpen />)
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Start: import a Performance CSV' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Or continue a saved review' })).toBeTruthy()
    // Review V2: no Import → Review results → Saved step list (the save bar and the Import review say it); one next action
    expect(screen.queryByRole('list', { name: 'Review steps' })).toBeNull()
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv()
    const overview = screen.getByRole('tab', { name: /^Overview/ })
    expect(overview.getAttribute('aria-selected')).toBe('true')
    await waitFor(() => expect(document.activeElement).toBe(overview))
    expect(screen.getAllByRole('tab').map((t) => t.textContent.replace(/,.*$/, '').replace(/[0-9•]/g, ''))).toEqual(['Overview', 'Week', 'Performance', 'Daily review', 'Trade setups · optional', 'Backup & restore'])
    // journey: import + review done; grouping setups is optional and never the current step (V1.7)
    expect(document.querySelector('.lab-journey').dataset.step).toBe('Saved')
    // without a device copy nothing is kept until the file is saved: that next step comes before confirming ideas
    expect(screen.getByText(/Your trading history is not saved on this device/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Look at 3 possible setup groups/ }))
    expect(screen.getByRole('tab', { name: /^Trade setups/ }).getAttribute('aria-selected')).toBe('true')
  })

  it('tabs follow the WAI-ARIA pattern: arrow keys, Home and End move and select; one tab stop', async () => {
    await openWithImport()
    await waitFor(() => expect(document.activeElement.id).toBe('lab-tab-overview')) // the first import lands here
    const tabs = screen.getAllByRole('tab')
    expect(tabs.filter((t) => t.tabIndex === 0)).toHaveLength(1)
    tabs[0].focus()
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' })
    expect(document.activeElement).toBe(tabs[1])
    expect(tabs[1].getAttribute('aria-selected')).toBe('true')
    expect(document.getElementById('lab-panel-week').hidden).toBe(false) // Weekly Trading Review V1: Week follows Overview
    expect(document.getElementById('lab-panel-overview').hidden).toBe(true)
    fireEvent.keyDown(tabs[1], { key: 'End' })
    expect(document.activeElement).toBe(tabs[5])
    fireEvent.keyDown(tabs[5], { key: 'ArrowRight' }) // wraps
    expect(document.activeElement).toBe(tabs[0])
    fireEvent.keyDown(tabs[0], { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(tabs[5])
  })

  it('switching tabs keeps context: a half-typed note, an open day and a selection survive', async () => {
    await openWithImport()
    fireEvent.click(confirmButtons()[0])
    openFields('I1')
    const input = screen.getByLabelText('Thesis I1')
    fireEvent.change(input, { target: { value: 'half typed, not committed' } }) // no blur
    fireEvent.click(screen.getByLabelText('Select trade 2026-03-08 18:15:00'))
    fireEvent.click(dayButton('2026-03-09'))
    view('Overview')
    view('Backup & restore')
    view('Trade setups')
    expect(screen.getByLabelText('Thesis I1').value).toBe('half typed, not committed')
    expect(screen.getByLabelText('Select trade 2026-03-08 18:15:00').checked).toBe(true)
    expect(screen.getByText('1 selected')).toBeTruthy()
    view('Daily review')
    expect(screen.getByRole('img', { name: /Realized P&L path/ })).toBeTruthy()
  })

  it('help tips open on click and keyboard, are announced, close on Escape, and never need hover', async () => {
    await openWithImport()
    const btn = screen.getByRole('button', { name: 'What is Gross P&L?' })
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    const pop = document.getElementById(btn.getAttribute('aria-controls'))
    expect(pop.getAttribute('role')).toBe('status')
    expect(pop.textContent).toBe('')
    btn.focus() // a real click / Enter focuses the button first
    fireEvent.click(btn) // mouse click, tap and Enter/Space on a button all arrive as click
    expect(btn.getAttribute('aria-expanded')).toBe('true')
    expect(pop.textContent).toMatch(/before commissions and exchange fees/)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    expect(pop.textContent).toBe('')
    expect(document.activeElement).toBe(btn)
    // a touch pointer entering does not open it (no hover-only behaviour, no stuck tips on phones)
    fireEvent.pointerEnter(btn, { pointerType: 'touch' })
    expect(pop.textContent).toBe('')
    // the required topics all have help
    for (const name of ['Net P&L', 'Fees', 'Empty values']) expect(screen.getByRole('button', { name: `What is ${name}?` })).toBeTruthy()
    view('Trade setups')
    expect(screen.getByRole('button', { name: 'What is Trade setup?' })).toBeTruthy()
  })

  it('confirmed ideas: one at a time on a phone (pager), every card still mounted', async () => {
    await openWithImport()
    fireEvent.click(confirmButtons()[0])
    fireEvent.click(confirmButtons()[0])
    expect(card('I1')).toBeTruthy()
    expect(card('I2')).toBeTruthy()
    // the newest confirmed idea is the current one
    expect(card('I2').className).toMatch(/lab-idea--current/)
    expect(card('I1').className).not.toMatch(/lab-idea--current/)
    const pager = screen.getByRole('group', { name: 'Show one confirmed idea' })
    expect(within(pager).getByText('Idea 2 of 2 · I2')).toBeTruthy()
    fireEvent.click(within(pager).getByRole('button', { name: 'Previous idea' }))
    expect(card('I1').className).toMatch(/lab-idea--current/)
    expect(within(pager).getByRole('button', { name: 'Previous idea' }).disabled).toBe(true)
  })

  it('advanced metrics, findings tables and source details sit behind disclosures; limitations stay visible', async () => {
    await openWithImport()
    const more = [...document.querySelectorAll('#lab-panel-overview details > summary')].map((x) => x.textContent)
    expect(more.some((t) => /^More metrics/.test(t))).toBe(true)
    expect(more.some((t) => /^All reconciliation checks/.test(t))).toBe(true)
    // Review V2: the findings tables follow the performance views; the fee/evidence tools are one group, closed, its state said
    const perf = [...document.querySelectorAll('#lab-panel-performance details > summary')].map((x) => x.textContent)
    expect(perf.some((t) => /^Attempt, timing and streak tables/.test(t))).toBe(true)
    const ev = screen.getByTestId('lab-evidence')
    expect(ev.open).toBe(false)
    expect(ev.closest('#lab-panel-overview')).toBeTruthy()
    expect(screen.getByTestId('lab-evidence-status').textContent).toBe('no fee rate saved · 0 broker summaries · 1 CSV file')
    expect(ev.querySelector('#lab-fees-h') && ev.querySelector('#lab-bsum-h')).toBeTruthy()
    // V1.3 (D5): no form for whole-history figures any more (broker summaries replace it)
    expect(more.some((t) => /^Add figures from Tradovate/.test(t))).toBe(false)
    const lim = screen.getByText('Limitations of this data')
    expect(lim.closest('details')).toBeNull()
    expect(lim.closest('#lab-panel-performance')).toBeTruthy()
    view('Backup & restore')
    expect(screen.getByText('Imported files (1)').tagName).toBe('SUMMARY')
  })
})

describe('Trade ideas — V1.3 batch review (one explicit action, one Undo)', () => {
  it('"Confirm all suggestions as shown" confirms each suggestion with its ticked trades; one Undo reverses all', async () => {
    await openWithImport()
    view('Trade setups')
    const n = screen.getAllByRole('button', { name: 'Same setup' }).length
    expect(n).toBeGreaterThan(1)
    fireEvent.click(screen.getByTestId('lab-confirm-all-sugg'))
    await waitFor(() => expect(screen.queryAllByRole('button', { name: 'Same setup' })).toHaveLength(0))
    for (let i = 1; i <= n; i++) expect(card('I' + i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Undo: confirmed/ }))
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Same setup' })).toHaveLength(n))
    expect(card('I1')).toBeNull()
  })
  it('more than 4 suggestions: the rest show on request, and "Confirm all" first shows every group (never confirms unseen ones)', async () => {
    const { KNOWN_CASE_CSV } = await import('../../test/fixtures/v14Synthetic.js')
    await openWithImport(KNOWN_CASE_CSV)
    view('Trade setups')
    const total = document.querySelectorAll('.lab-sugg').length
    expect(total).toBe(4)
    const all = screen.getByTestId('lab-confirm-all-sugg')
    const n = Number(/Show all (\d+) suggestions to confirm them together/.exec(all.textContent)[1])
    expect(n).toBeGreaterThan(4)
    fireEvent.click(all)
    expect(document.querySelectorAll('.lab-sugg')).toHaveLength(n) // shown, nothing confirmed yet
    expect(screen.queryByRole('button', { name: /^Undo: confirmed/ })).toBeNull()
    expect(screen.getByTestId('lab-confirm-all-sugg').textContent).toMatch(new RegExp(`Confirm all ${n} suggestions as shown`))
  })
  it('"Each remaining trade is its own idea" applies to the unreviewed trades only, after the suggestions', async () => {
    await openWithImport()
    view('Trade setups')
    expect(screen.queryByTestId('lab-all-own')).toBeNull() // not while suggestions wait (they may be re-entries)
    fireEvent.click(screen.getByTestId('lab-confirm-all-sugg'))
    const btn = await screen.findByTestId('lab-all-own')
    const left = Number(/\((\d+)\)/.exec(btn.textContent)[1])
    fireEvent.click(btn)
    await waitFor(() => expect(screen.queryByTestId('lab-all-own')).toBeNull())
    expect(screen.queryByRole('heading', { name: /^Trades not grouped/ })).toBeNull() // every trade now belongs to a setup
    expect(left).toBeGreaterThan(0)
  })
})

describe('Trade Review Lab — independent-review follow-ups', () => {
  let saved
  beforeEach(() => {
    saved = null
    vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: (blob) => { saved = blob; return 'blob:x' }, revokeObjectURL: () => {} }))
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  it('loading a saved review over unexported typed fees asks first and offers to export', async () => {
    await openWithImport()
    fireEvent.click(confirmButtons()[0])
    view('Backup & restore')
    fireEvent.click(screen.getAllByRole('button', { name: 'Export / Save review' })[0])
    const json = await new Promise((resolve) => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result)); fr.readAsText(saved) })
    // after the export: no ideas changed, only a typed fee (no ideas / notes added since)
    typeAndLeave('Fees for 2026-03-03', '12.50')
    expect(hasUnsavedReview()).toBe(true)
    fireEvent.change(screen.getByLabelText('Saved review file'), { target: { files: [new File([json], 'pkg.json')] } })
    const warn = await screen.findByText(/replaces your current ideas, notes and typed figures, including work you have not exported/)
    expect(within(warn).getByRole('button', { name: 'Save history first' })).toBeTruthy()
    expect(screen.getByLabelText('Fees for 2026-03-03').value).toBe('12.50') // nothing replaced yet
    fireEvent.click(within(warn).getByRole('button', { name: 'Cancel' }))
    expect(hasUnsavedReview()).toBe(true)
  })

  it('parse warnings of the first import stay visible after the start screen gives way to the tabs', async () => {
    const withBlank = SYNTHETIC_CSV.replace('\n', '\n\n') // a blank line after the header -> "blank line ignored"
    await openWithImport(withBlank)
    const w = screen.getByText(/Import warnings in Performance\.csv/).closest('.lab-problems')
    expect(w.closest('#lab-panel-overview')).toBeTruthy()
    expect(within(w).getByText(/blank line ignored/)).toBeTruthy()
    expect(w.querySelector('details')).toBeNull() // never folded away
  })

  it('a typed day fee counts as unsaved work (V1.3: whole-history figures are no longer typed)', async () => {
    await openWithImport()
    expect(screen.queryByLabelText('Report fees')).toBeNull()
    typeAndLeave('Fees for 2026-03-03', '5.00')
    expect(hasUnsavedReview()).toBe(true)
  })

  it('clearing with unexported work says what will be lost and offers to export first', async () => {
    await openWithImport()
    fireEvent.click(confirmButtons()[0])
    view('Backup & restore')
    fireEvent.click(screen.getByRole('button', { name: 'Clear session' }))
    expect(screen.getByText(/since the last save will be lost/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save history first' }))
    await waitFor(() => expect(saved).toBeTruthy())
    await waitFor(() => expect(hasUnsavedReview()).toBe(false))
  })

  it('phone day cards fold their secondary figures behind "More figures"; tab badges are text for screen readers', async () => {
    await openWithImport()
    view('Daily review')
    const row = screen.getByRole('button', { name: 'Details for 2026-03-03' }).closest('tr')
    expect(row.querySelectorAll('td.lab-cell--minor')).toHaveLength(6)
    expect(row.className).not.toMatch(/lab-row--more/)
    fireEvent.click(within(row).getByRole('button', { name: 'More figures for 2026-03-03' }))
    expect(row.className).toMatch(/lab-row--more/)
    const ideasTab = screen.getByRole('tab', { name: /^Trade setups/ })
    expect(ideasTab.textContent).toMatch(/optional/) // V1.7: setups are optional — no backlog count on the tab
    expect(ideasTab.querySelector('.lab-tab__badge')).toBeNull()
    expect(ideasTab.querySelector('[aria-label]')).toBeNull()
  })
})

describe('V1.1 — Today Performance line and opening the Performance tab (labBridge)', () => {
  it('publishes counts and dates only once reconciled, clears on unmount, and opens on Performance', async () => {
    const { getLabSummary } = await import('./labBridge.js')
    expect(getLabSummary()).toBeNull()
    await openWithImport()
    const sum = getLabSummary()
    expect(Object.keys(sum).sort()).toEqual(['firstDay', 'lastDay', 'trades']) // no money, no rates, nothing per trade
    expect(sum.trades).toBeGreaterThan(0)
    expect(sum.firstDay <= sum.lastDay).toBe(true)
    act(() => { openReviewLab('performance') })
    expect(screen.getByRole('tab', { name: /^Performance/ }).getAttribute('aria-selected')).toBe('true')
    cleanup()
    expect(getLabSummary()).toBeNull()
  })
  it('with two account labels, the summary counts the label Performance opens on (the most recently traded)', async () => {
    const { getLabSummary } = await import('./labBridge.js')
    await openWithImport()
    const one = getLabSummary().trades
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval B' } })
    await importCsv(SYNTHETIC_CSV, 'second-account.csv') // the same synthetic trades under a second label
    expect(getLabSummary().trades).toBe(one) // one label only, not Eval A + Eval B (which would be 2x)
  })
  it('Today shows the one line with an Open Review › Performance button, and nothing when there is no summary', async () => {
    const { default: TodayView } = await import('../shell/TodayView.jsx')
    const base = { clock: '10:00', tradeDate: '2026-03-03', windowText: '', windowOpen: false, broker: { state: 'off', label: 'Broker', detail: '' }, check: { state: 'incomplete', items: [], gates: {} }, onOpenCheck: () => {}, onOpenLab: () => {}, onLogTrade: () => {}, logStatus: null, journalCount: 0, onOpenJournal: () => {}, pending: null, onOpenBroker: () => {}, reviewUnsaved: false }
    const opened = []
    const r = render(<TodayView {...base} labSummary={{ trades: 42, firstDay: '2026-03-02', lastDay: '2026-03-13' }} onOpenPerformance={() => opened.push(1)} />)
    expect(document.querySelector('.today-perf').textContent).toMatch(/^Performance · 42 trades · 2026-03-02 – 2026-03-13/)
    expect(document.querySelector('.today-perf').textContent).not.toMatch(/\$|%/)
    fireEvent.click(screen.getByRole('button', { name: 'Open Review › Performance' }))
    expect(opened).toEqual([1])
    r.unmount()
    render(<TodayView {...base} />)
    expect(document.querySelector('.today-perf')).toBeNull()
  })
})

// Review V2 (2026-11-15): the reading order, and the fee/evidence tools one tap away but never out of reach
describe('Review V2 — what needs attention, what happened, then the tools', () => {
  // Review V2.1 (2026-11-15): which history (with Import CSV) and its save state, the tabs, then on Overview what the
  // figures cover, the figures, the status the cockpit passes in (the Import review), the latest trading day
  it('reading order: history and Import CSV, save bar, tabs; on Overview the scope, the figures, the status, the latest day', async () => {
    render(<TradeReviewLab defaultOpen status={<section data-testid="status-slot"><h3>Import review</h3></section>} />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv()
    const slot = screen.getByTestId('status-slot')
    const after = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    const ctx = document.querySelector('.lab-ctx'), imp = document.querySelector('.lab-importbar'), bar = document.querySelector('.lab-bar'), tabs = document.querySelector('.lab-tabs')
    const showing = screen.getByTestId('lab-showing'), figures = document.getElementById('lab-overview'), latest = document.querySelector('.lab-latest')
    expect(ctx.contains(imp)).toBe(true)
    const seq = [ctx, bar, tabs, showing, figures, slot, latest]
    for (let i = 1; i < seq.length; i++) expect(after(seq[i - 1], seq[i])).toBe(true)
    expect(document.getElementById('lab-panel-overview').contains(slot)).toBe(true)
  })
  it('a jump to the fee tools (Dashboard fee line, Import review "Set up fees") opens Fees & evidence and focuses them', async () => {
    await openWithImport()
    const ev = screen.getByTestId('lab-evidence')
    expect(ev.open).toBe(false)
    act(() => { openReviewLab('calibration', { account: null, onBack: () => {} }) })
    await waitFor(() => expect(document.activeElement.id).toBe('lab-fees-h'))
    expect(ev.open).toBe(true)
    // the trader can close it again; nothing was changed by opening it
    fireEvent.click(document.getElementById('lab-evidence-sum'))
    act(() => { ev.open = false; ev.dispatchEvent(new Event('toggle')) })
    expect(ev.open).toBe(false)
  })
})

// Review V2 (financial-integrity review): a WARNING inside Fees & evidence is never hidden behind the fold
describe('Review V2 — warnings inside Fees & evidence stay visible', () => {
  it('a trading date no export covers: named on the group line, and the group opens by itself', async () => {
    const { buildCsv } = await import('../../test/fixtures/v12Synthetic.js')
    const t = (day) => ({ day, atMin: 610, dir: 'long', qty: 1, entry: 5000, exits: [[1, 2]] })
    render(<TradeReviewLab defaultOpen />)
    fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Eval A' } })
    await importCsv(buildCsv([t('2026-06-15')], { firstId: 970000000000 }), 'mon.csv')
    await waitFor(() => expect(screen.getByTestId('lab-evidence')).toBeTruthy())
    expect(screen.getByTestId('lab-evidence').open).toBe(false)
    expect(screen.queryByTestId('lab-evidence-alert')).toBeNull()
    act(() => { openReviewLab('import') })
    await importCsv(buildCsv([t('2026-06-17')], { firstId: 970000000100 }), 'wed.csv')
    await waitFor(() => expect(screen.getByTestId('lab-evidence-alert').textContent).toMatch(/1 date not covered by any export/))
    expect(screen.getByTestId('lab-evidence').open).toBe(true)
    expect(screen.getByTestId('lab-evidence').textContent).toMatch(/Not covered: 2026-06-16/)
  })
})
