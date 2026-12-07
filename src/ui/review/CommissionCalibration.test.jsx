// Commission calibration through the real Lab: import once, calibrate once, estimates follow, labelled. SYNTHETIC data only.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import TradeReviewLab from './TradeReviewLab.jsx'
import { feeCsv, longTrip } from '../../test/fixtures/feeSynthetic.js'

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const D1 = '2026-05-04', D2 = '2026-05-05'
const live = () => document.querySelector('.lab-live')
async function importCsv(text, name) {
  const before = live().textContent
  fireEvent.change(screen.getByLabelText('Performance CSV file'), { target: { files: [new File([text], name, { type: 'text/csv' })] } })
  await waitFor(() => expect(live().textContent).not.toBe(before))
}
const FIRST = feeCsv([longTrip({ qty: 4, pts: 2, day: D1 }), longTrip({ qty: 6, pts: 1, day: D1, at: '11:00:00', out: '11:01:00' })]) // +$700, 10 contracts
const SECOND = feeCsv([longTrip({ qty: 2, pts: 1, day: D2 })]) // +$100, 2 contracts
const MIXED = feeCsv([longTrip({ qty: 4, pts: 2, day: D1 }), longTrip({ sym: 'MESM6', qty: 10, pts: 2, day: D1, at: '11:00:00', out: '11:01:00' })]) // +$500

async function start(text = FIRST) {
  render(<TradeReviewLab defaultOpen />)
  fireEvent.change(screen.getByLabelText('Account label'), { target: { value: 'Sim Eval 1' } })
  await importCsv(text, 'first.csv')
  await waitFor(() => expect(screen.getByTestId('lab-fees')).toBeTruthy())
}
const tileAt = (i) => document.querySelectorAll('#lab-overview .sl-dash .sl-tile')[i]
const feeTile = () => tileAt(1)
const netTile = () => tileAt(2)
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const settled = async (re) => waitFor(() => expect(screen.getByTestId('lab-fee-assess').textContent).toMatch(re), { timeout: 2000 })
const openCalibrate = () => fireEvent.click(screen.getByRole('button', { name: 'Calibrate from broker figures' }))

describe('the three truth states', () => {
  it('with nothing supplied: fees unknown and net unknown, never $0', async () => {
    await start()
    expect(feeTile().querySelector('.sl-tile__v').textContent).toBe('unknown')
    expect(netTile().querySelector('.sl-tile__v').textContent).toBe('unknown')
    expect(screen.getByTestId('lab-fees').textContent).toMatch(/Fees unknown/)
  })
})

describe('calibrate once', () => {
  it('shows the match and the rate, saves only on approval, and later imports are estimated with the rate named', async () => {
    await start()
    openCalibrate()
    type('Broker gross P&L', '700.00')
    type('Broker fees', '47.00')
    const panel = within(screen.getByTestId('lab-fee-assess'))
    expect(panel.getByTestId('lab-fee-rate').textContent).toMatch(/ES: \$4\.7000 per contract round trip/)
    expect(panel.getAllByText(/10 contract round trips/).length).toBeGreaterThan(0)
    expect(feeTile().querySelector('.sl-tile__v').textContent).toBe('unknown') // nothing applied before approval
    fireEvent.click(screen.getByRole('button', { name: 'Approve and save this rate' }))
    await waitFor(() => expect(screen.getByTestId('lab-fee-rates').textContent).toMatch(/\$4\.7000/))

    // the calibration period itself: the matched figures are actual, not estimated
    expect(feeTile().querySelector('.sl-tile__name').textContent).toBe('User-supplied broker fees')
    expect(feeTile().querySelector('.sl-tile__v').textContent).toBe('$47.00')
    expect(netTile().querySelector('.sl-tile__name').textContent).toBe('Net P&L')
    expect(netTile().querySelector('.sl-tile__v').textContent).toBe('+$653.00')

    // the next CSV needs nothing typed. Review V2.1: the figures stay on all saved history (never switched silently);
    // the new file's own figures are one tap away
    await importCsv(SECOND, 'second.csv')
    await waitFor(() => expect(feeTile().querySelector('.sl-tile__name').textContent).toBe('Mixed supplied and estimated fees'))
    fireEvent.click(screen.getByTestId('lab-showing-latest-btn'))
    await waitFor(() => expect(feeTile().querySelector('.sl-tile__name').textContent).toBe('Estimated fees'))
    expect(feeTile().querySelector('.sl-tile__v').textContent).toBe('$9.40')
    expect(netTile().querySelector('.sl-tile__name').textContent).toBe('Estimated net P&L')
    expect(netTile().querySelector('.sl-tile__v').textContent).toBe('+$90.60')
    expect(feeTile().textContent).toMatch(/ES \$4\.7000 per contract/)

    // both together: mixed, and it says how much of each
    fireEvent.click(screen.getByRole('radio', { name: 'All saved history' }))
    await waitFor(() => expect(feeTile().querySelector('.sl-tile__name').textContent).toBe('Mixed supplied and estimated fees'))
    expect(feeTile().querySelector('.sl-tile__v').textContent).toBe('$56.40')
    expect(feeTile().textContent).toMatch(/\$47\.00 from your broker summary .* \$9\.40 estimated/)
    expect(netTile().querySelector('.sl-tile__v').textContent).toBe('+$743.60')
  })

  it('a gross that does not match is refused with its reason and offers no approval', async () => {
    await start()
    openCalibrate()
    type('Broker gross P&L', '701.25')
    type('Broker fees', '47.00')
    await settled(/differ/)
    expect(screen.getByTestId('lab-fee-assess').textContent).toMatch(/The CSV is \$1\.25 below the broker/)
    await waitFor(() => expect(screen.getByTestId('lab-fee-announce').textContent).toMatch(/^Not usable/))
    expect(screen.queryByRole('button', { name: 'Approve and save this rate' })).toBeNull()
  })

  it('gross and net alone are enough: fees are their difference', async () => {
    await start()
    openCalibrate()
    type('Broker gross P&L', '700')
    type('Broker net P&L', '653')
    expect(screen.getByTestId('lab-fee-assess').textContent).toMatch(/\$47\.00/)
    expect(screen.getByTestId('lab-fee-rate').textContent).toMatch(/\$4\.7000/)
  })

  it('one fee total over ES and MES is refused until the owner gives one rate; then only the other is set', async () => {
    await start(MIXED)
    openCalibrate()
    type('Broker gross P&L', '500')
    type('Broker fees', '30')
    await settled(/cannot be worked out/)
    expect(screen.queryByRole('button', { name: 'Approve and save this rate' })).toBeNull()
    fireEvent.change(screen.getByLabelText('Instrument you know the rate of'), { target: { value: 'MES' } })
    type('Known rate per contract round trip', '1.20')
    expect(screen.getByTestId('lab-fee-rate').textContent).toMatch(/ES: \$4\.5000 per contract round trip/)
    fireEvent.click(screen.getByRole('button', { name: 'Approve and save this rate' }))
    await waitFor(() => expect(screen.getByTestId('lab-fee-rates').textContent).toMatch(/\$4\.5000/))
    expect(screen.getByTestId('lab-fee-rates').textContent).not.toMatch(/MES \$/)
  })
})

describe('the approve step and Replace (review HIGH)', () => {
  const calibrate = async (gross, fees) => {
    openCalibrate()
    type('Calibration first trading day', D1); type('Calibration last trading day', D1)
    type('Broker gross P&L', gross); type('Broker fees', fees)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve and save this rate' })).toBeTruthy())
  }
  it('says what saving will do, from the figures it will give, and announces the result once typing pauses', async () => {
    await start()
    await calibrate('700', '47')
    const will = screen.getByTestId('lab-fee-will').textContent
    expect(will).toMatch(/Save these figures as a broker summary/)
    expect(will).toMatch(/Show 2026-05-04 to 2026-05-04 with the fees you typed: \$47\.00, not confirmed by the broker/)
    await waitFor(() => expect(screen.getByTestId('lab-fee-announce').textContent).toMatch(/Effective rate ES \$4\.7000 per contract round trip\. Approve is available\./), { timeout: 2000 })
  })
  it('a decimal point on its way to cents is not an error', async () => {
    await start()
    openCalibrate()
    type('Broker gross P&L', '700')
    type('Broker fees', '47.')
    expect(screen.queryByText(/type an amount/)).toBeNull()
    expect(screen.getByTestId('lab-fee-rate').textContent).toMatch(/\$4\.7000/)
    type('Broker fees', 'abc')
    expect(screen.getByText(/Broker fees: type an amount/)).toBeTruthy()
    expect(screen.getByLabelText('Broker fees').getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByLabelText('Broker fees').getAttribute('aria-describedby')).toBe('lab-fee-field-err')
  })
  it('correcting a calibration replaces its summary, says so first, keeps actual figures, and retires the old rate', async () => {
    await start()
    await calibrate('700', '47')
    fireEvent.click(screen.getByRole('button', { name: 'Approve and save this rate' }))
    await waitFor(() => expect(feeTile().querySelector('.sl-tile__v').textContent).toBe('$47.00'))
    fireEvent.click(screen.getByRole('button', { name: /Replace the ES rate/ }))
    expect(screen.getByText('Replacing ES $4.7000 (Sim Eval 1)')).toBeTruthy()
    expect(screen.getByLabelText('Calibration first trading day').value).toBe(D1)
    type('Broker gross P&L', '700'); type('Broker fees', '60')
    await waitFor(() => expect(screen.getByTestId('lab-fee-will').textContent).toMatch(/Replace your saved broker summary for 2026-05-04 to 2026-05-04/))
    expect(screen.getByTestId('lab-fee-will').textContent).toMatch(/Stop using ES \$4\.7000/)
    fireEvent.click(screen.getByRole('button', { name: 'Approve and save this rate' }))
    await waitFor(() => expect(feeTile().querySelector('.sl-tile__v').textContent).toBe('$60.00'))
    expect(feeTile().querySelector('.sl-tile__name').textContent).toBe('User-supplied broker fees')
    expect(screen.getByTestId('lab-fee-rates').textContent).toMatch(/\$6\.0000/)
    expect(screen.getByTestId('lab-fee-rates').textContent).not.toMatch(/\$4\.7000/)
  })
  it('a Replace with a later start still retires exactly that rate', async () => {
    await start()
    fireEvent.click(screen.getByRole('button', { name: 'Set a rate yourself' }))
    type('Rate per contract round trip', '4.00')
    fireEvent.click(screen.getByRole('button', { name: 'Save this rate' }))
    await waitFor(() => expect(screen.getByTestId('lab-fee-rates').textContent).toMatch(/\$4\.0000/))
    fireEvent.click(screen.getByRole('button', { name: /Replace the ES rate/ }))
    type('Rate per contract round trip', '5.00')
    type('Rate applies from', D1)
    fireEvent.click(screen.getByRole('button', { name: 'Save this rate' }))
    await waitFor(() => expect(screen.getByTestId('lab-fee-rates').textContent).toMatch(/\$5\.0000/))
    expect(screen.getByTestId('lab-fee-rates').textContent).not.toMatch(/\$4\.0000/)
  })
  it('a typed fee inside a broker period says it is not in the total', async () => {
    await start()
    await calibrate('700', '47')
    fireEvent.click(screen.getByRole('button', { name: 'Approve and save this rate' }))
    await waitFor(() => expect(feeTile().querySelector('.sl-tile__v').textContent).toBe('$47.00'))
    fireEvent.click(screen.getByRole('tab', { name: 'Daily review' }))
    const box = screen.getAllByLabelText(/^Fees for /)[0]
    fireEvent.change(box, { target: { value: '40.00' } }); fireEvent.blur(box)
    await waitFor(() => expect(document.querySelector('#lab-daily tbody tr').textContent).toMatch(/broker summary for this day: \$47\.00 — your typed fee is not used: the summary covers this day/))
    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }))
    expect(feeTile().querySelector('.sl-tile__v').textContent).toBe('$47.00')
  })
})

describe('the plan names what stops (re-review)', () => {
  it('a plain calibration that takes the slot of a hand-set rate says so', async () => {
    await start()
    fireEvent.click(screen.getByRole('button', { name: 'Set a rate yourself' }))
    type('Rate per contract round trip', '1.11')
    fireEvent.click(screen.getByRole('button', { name: 'Save this rate' }))
    await waitFor(() => expect(screen.getByTestId('lab-fee-rates').textContent).toMatch(/\$1\.1100/))
    openCalibrate()
    type('Broker gross P&L', '700'); type('Broker fees', '47')
    await waitFor(() => expect(screen.getByTestId('lab-fee-will').textContent).toMatch(/Stop using ES \$1\.1100/))
  })
})

describe('Performance follows the same answer', () => {
  it('an estimated net is labelled, and agrees with the Overview', async () => {
    const hhmm = (i) => `${String(9 + Math.floor(i / 6)).padStart(2, '0')}:${String((i % 6) * 10).padStart(2, '0')}:00`
    const out = (i) => `${String(9 + Math.floor(i / 6)).padStart(2, '0')}:${String((i % 6) * 10 + 5).padStart(2, '0')}:00`
    await start(feeCsv(Array.from({ length: 12 }, (_, i) => longTrip({ qty: 1, pts: 1, day: D1, at: hhmm(i), out: out(i) }))))
    fireEvent.click(screen.getByRole('button', { name: 'Set a rate yourself' }))
    type('Rate per contract round trip', '5.00')
    fireEvent.click(screen.getByRole('button', { name: 'Save this rate' }))
    await waitFor(() => expect(netTile().querySelector('.sl-tile__v').textContent).toBe('+$540.00'))
    fireEvent.click(screen.getByRole('tab', { name: 'Performance' }))
    const head = await waitFor(() => { const h = document.querySelector('.perf-head'); expect(h).toBeTruthy(); return h })
    expect(head.textContent).toMatch(/\+\$540\.00/)
    expect(head.textContent).toMatch(/Estimated net P&L/)
    expect(head.textContent).toMatch(/Estimated fees: \$60\.00 over 1 trading day/)
  })
})

describe('managing rates', () => {
  async function manual() {
    fireEvent.click(screen.getByRole('button', { name: 'Set a rate yourself' }))
    type('Rate per contract round trip', '4.00')
    fireEvent.click(screen.getByRole('button', { name: 'Save this rate' }))
    await waitFor(() => expect(screen.getByTestId('lab-fee-rates').textContent).toMatch(/\$4\.0000/))
  }
  it('a rate set by hand estimates and says it is yours; deactivating it returns to unknown; it can be used again', async () => {
    await start()
    await manual()
    expect(feeTile().querySelector('.sl-tile__name').textContent).toBe('Estimated fees')
    expect(feeTile().querySelector('.sl-tile__v').textContent).toBe('$40.00')
    expect(screen.getByTestId('lab-fee-rates').textContent).toMatch(/set by you/)
    fireEvent.click(screen.getByRole('button', { name: /Stop using the ES rate/ }))
    await waitFor(() => expect(feeTile().querySelector('.sl-tile__v').textContent).toBe('unknown'))
    fireEvent.click(screen.getByRole('button', { name: /Use the ES rate .* again/ }))
    await waitFor(() => expect(feeTile().querySelector('.sl-tile__v').textContent).toBe('$40.00'))
  })
  it('a typed day fee takes over from the estimate on that day', async () => {
    await start()
    await manual()
    fireEvent.click(screen.getByRole('tab', { name: 'Daily review' }))
    const box = screen.getAllByLabelText(/^Fees for /)[0]
    fireEvent.change(box, { target: { value: '12.00' } }); fireEvent.blur(box)
    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }))
    await waitFor(() => expect(feeTile().querySelector('.sl-tile__v').textContent).toBe('$12.00'))
    expect(netTile().querySelector('.sl-tile__name').textContent).toBe('Net P&L')
  })
  it('the daily row shows the estimate as an estimate, and the fee box stays empty for a real figure', async () => {
    await start()
    await manual()
    fireEvent.click(screen.getByRole('tab', { name: 'Daily review' }))
    const row = document.querySelector('#lab-daily tbody tr')
    expect(row.textContent).toMatch(/\+\$660\.00/)
    expect(row.textContent).toMatch(/estimated/)
    expect(screen.getAllByLabelText(/^Fees for /)[0].value).toBe('')
  })
})
