// LEGACY CALIBRATION SAFETY (review ruling, 2026-10-16): a broker-imported trade whose account was not verified (the
// older server pairs fills across accounts and contracts) is left out of the trusted calibration numbers and the
// charts. The journal record is never changed or deleted; the panels say how many were left out; the Journal labels
// each one. Trades logged by hand and the Shadow Ledger are unaffected. The Trade Review Lab (CSV) is independent.

import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { isUnverifiedBroker, isBrokerRecord, trustedEntries, calibrationSummary, byPlaybookTag, byReadiness, byAdherence, unverifiedReason } from './calibration.js'
import CalibrationPanel from '../ui/CalibrationPanel.jsx'
import TradeChartsPanel from '../ui/TradeChartsPanel.jsx'
import JournalPanel from '../ui/JournalPanel.jsx'

afterEach(cleanup)

const graded = (resultR, pnl, extra = {}) => ({ outcomeRecorded: true, outcome: { resultR, pnl, ruleAdherence: true }, setupTag: 'orb', ...extra })
const manual = (r, pnl, extra) => graded(r, pnl, { id: `m${r}`, ts: '2026-10-14T14:00:00Z', inputsSnapshot: { readiness: { focus: 8, stress: 2, sleep: 8 } }, ...extra })
const trip = (r, pnl, attr, accountId, extra) => graded(r, pnl, {
  id: `t${r}${attr}`, ts: '2026-10-14T15:00:00Z', source: 'tradovate-roundtrip', importedTripKey: 'c:1:2', importedFillIds: [1, 2],
  strategy: 'round-trip: MESZ6', direction: 'long', grade: 'none', roundTrip: { proposedR: r }, sizeSuggestion: { contracts: 1 },
  ...(attr === undefined ? {} : { attribution: attr }), ...(accountId === undefined ? {} : { accountId }), ...extra,
})

describe('which broker records are trusted', () => {
  it('trusted only with an account id AND attribution order-join / fill (allowlist, unknown fails closed)', () => {
    expect(isUnverifiedBroker(trip(1, 10, 'order-join', 11))).toBe(false)
    expect(isUnverifiedBroker(trip(1, 10, 'fill', 11))).toBe(false)
    for (const [attr, acct] of [[undefined, undefined], ['legacy-unchecked', null], ['unverified', null], ['unverified', 11], ['unattributed', null], ['order-join', null], ['order-join', undefined], ['something-new', 11], ['', 11], ['order-join', ''], ['fill', true], ['order-join', {}], ['order-join', NaN]]) {
      expect(isUnverifiedBroker(trip(1, 10, attr, acct)), `${attr}/${acct}`).toBe(true)
    }
  })
  it('a numeric or digit-string account id with a verified attribution is trusted (0 included)', () => {
    expect(isUnverifiedBroker(trip(1, 10, 'order-join', 0))).toBe(false)
    expect(isUnverifiedBroker(trip(1, 10, 'fill', '12345'))).toBe(false)
  })
  it('names the reason per attribution', () => {
    expect(unverifiedReason(trip(1, 10, undefined, undefined))).toMatch(/older broker server/)
    expect(unverifiedReason(trip(1, 10, 'legacy-unchecked', null))).toMatch(/older broker server/)
    expect(unverifiedReason(trip(1, 10, 'unverified', 11))).toMatch(/possibly mis-paired/)
    expect(unverifiedReason(trip(1, 10, 'unattributed', null))).toMatch(/could not tie this trade to one account/)
    expect(unverifiedReason(trip(1, 10, 'order-join', 11))).toBeNull()
  })
  it('an early single-fill import is a broker record without an account: unverified', () => {
    expect(isUnverifiedBroker({ source: 'tradovate-fill', importedFillId: 7, outcomeRecorded: true, outcome: { resultR: 1 } })).toBe(true)
  })
  it('a trade the trader logged by hand is not a broker record and is always kept', () => {
    expect(isBrokerRecord(manual(1, 10))).toBe(false)
    expect(isUnverifiedBroker(manual(1, 10))).toBe(false)
    expect(isUnverifiedBroker(null)).toBe(false)
  })
})

describe('calibrationSummary uses trusted records only', () => {
  const entries = [manual(1, 50), manual(-1, -50), trip(2, 100, 'order-join', 11), trip(5, 250, 'legacy-unchecked', null), trip(4, 200, undefined, undefined), { ...trip(3, 9, 'unverified', 11), outcomeRecorded: false, outcome: null }]
  it('every table excludes the unverified trips; the excluded counts are reported', () => {
    const s = calibrationSummary(entries, [])
    const orb = s.byPlaybookTag.find((r) => r.tag === 'orb')
    expect(orb.n).toBe(3)
    expect(orb.avgR).toBeCloseTo(2 / 3)
    expect(s.totalLogged).toBe(3)
    expect(s.totalGraded).toBe(3)
    expect(s.unverified).toEqual({ logged: 3, graded: 2 })
    const all = (rows) => rows.reduce((a, r) => a + r.n, 0)
    expect(all(s.byReadiness)).toBe(3)
    expect(all(s.byAdherence)).toBe(3)
    const usd = s.byAdherence.find((r) => r.bucket === 'Followed rules')
    expect(usd.expectancyUsd).toBeCloseTo(100 / 3)
  })
  it('the Shadow Ledger still counts (it is not broker data)', () => {
    const s = calibrationSummary(entries, [{ setupTag: 'orb', netR: 1 }])
    expect(s.byPlaybookTag.find((r) => r.tag === 'orb')).toMatchObject({ n: 4, jN: 3, sN: 1 })
  })
  it('with every record verified (or hand-logged) the numbers are exactly as before', () => {
    const ok = [manual(1, 50), manual(-1, -50), trip(2, 100, 'order-join', 11), trip(-0.5, -25, 'fill', 12)]
    const shadow = [{ setupTag: 'orb', netR: 0.5 }]
    const s = calibrationSummary(ok, shadow)
    expect(s.unverified).toEqual({ logged: 0, graded: 0 })
    expect(s).toEqual({ totalLogged: 4, totalGraded: 4, pending: 0, unverified: { logged: 0, graded: 0 }, csvExcluded: { logged: 0, graded: 0 }, minSample: 20,
      byPlaybookTag: byPlaybookTag(ok, shadow), byReadiness: byReadiness(ok), byAdherence: byAdherence(ok) })
    expect(s.byPlaybookTag[0].avgR).toBeCloseTo(2 / 5)
  })
  it('CSV round trips fail closed: left out of every figure (even with an outcome), counted separately', () => {
    const ok = [manual(1, 50), trip(2, 100, 'order-join', 11)]
    const csv = { ...manual(3, 150), source: 'tradovate-csv', accountId: null, attribution: 'csv-label', accountLabel: 'Eval A' }
    const s = calibrationSummary([...ok, csv])
    const base = calibrationSummary(ok)
    expect(s.csvExcluded).toEqual({ logged: 1, graded: 1 })
    expect({ ...s, csvExcluded: null }).toEqual({ ...base, csvExcluded: null })
  })
  it('never changes the records (deep-frozen input, identical afterwards)', () => {
    const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o) } return o }
    const frozen = deepFreeze(JSON.parse(JSON.stringify(entries)))
    const before = JSON.stringify(frozen)
    calibrationSummary(frozen, [])
    trustedEntries(frozen)
    expect(JSON.stringify(frozen)).toBe(before)
  })
})

describe('the panels say what was left out', () => {
  const entries = [manual(1, 50), trip(2, 100, 'order-join', 11), trip(5, 250, 'legacy-unchecked', null), trip(4, 200, undefined, undefined)]
  it('Calibration: counts only trusted trades and names the excluded ones', () => {
    const { container } = render(<CalibrationPanel entries={entries} shadowGraded={[]} />)
    expect(container.querySelector('h2').textContent).toMatch(/2 graded of 2 logged/)
    const note = screen.getByTestId('cal-unverified')
    expect(note.textContent).toMatch(/2 broker-imported journal records are not in these numbers/)
    expect(note.textContent).toMatch(/stay in your Journal unchanged/)
  })
  it('Calibration: no note when nothing is excluded', () => {
    render(<CalibrationPanel entries={[manual(1, 50)]} shadowGraded={[]} />)
    expect(screen.queryByTestId('cal-unverified')).toBeNull()
  })
  it('Charts: plots only trusted trades and says how many were not charted', () => {
    const { container } = render(<TradeChartsPanel entries={entries} />)
    expect(screen.getByTestId('charts-unverified').textContent).toMatch(/2 broker-imported trades are not charted/)
    expect(container.textContent).toMatch(/n\s*=\s*2/)
  })
  it('Charts: only unverified trades → the empty state plus the note (nothing fabricated)', () => {
    const { container } = render(<TradeChartsPanel entries={[trip(5, 250, 'legacy-unchecked', null)]} />)
    expect(screen.getByTestId('charts-unverified').textContent).toMatch(/1 broker-imported trade is not charted/)
    expect(container.textContent).toMatch(/No graded trades yet/)
  })
  it('Charts: counts only points that would have been charted (a null-R or orphan-fill record is not one)', () => {
    const orphan = { source: 'tradovate-fill', importedFillId: 1, outcomeRecorded: true, outcome: { resultR: 0, pnl: 0 } }
    render(<TradeChartsPanel entries={[trip(5, 250, 'legacy-unchecked', null), orphan, trip(null, -20, undefined, undefined), manual(1, 50)]} />)
    expect(screen.getByTestId('charts-unverified').textContent).toMatch(/^1 broker-imported trade is not charted/)
  })
  it('Calibration: only unverified outcomes → "No verified graded outcomes yet" under the note', () => {
    const { container } = render(<CalibrationPanel entries={[trip(5, 250, 'legacy-unchecked', null)]} shadowGraded={[]} />)
    expect(screen.getByTestId('cal-unverified')).toBeTruthy()
    expect(container.textContent).toMatch(/No verified graded outcomes yet/)
  })
  it('Journal: an unverified trip is shown as recorded, labelled, with its provenance in the details', () => {
    const legacy = trip(5, 250, undefined, undefined)
    render(<JournalPanel entries={[legacy, trip(2, 100, 'order-join', 11)]} error="" onRecordOutcome={async () => {}} onDelete={async () => {}} />)
    const labels = document.querySelectorAll('.jr__unverified')
    expect(labels).toHaveLength(1)
    expect(labels[0].textContent).toBe('account not verified · not in calibration')
    const row = labels[0].closest('.jr')
    expect(row.textContent).toMatch(/\+5|5\.00R|5R/)
    fireEvent.click(row.querySelector('.jr__head'))
    expect(row.textContent).toMatch(/Account attribution.*none stored \(older server\)/)
    expect(row.textContent).toMatch(/In calibration.*no — account not verified \(older broker server/)
    expect(labels[0].getAttribute('title')).toMatch(/older broker server/)
  })
})

describe('the Trade Review Lab stays independent', () => {
  it('Lab analytics take nothing from the journal provenance filter (they read the CSV only)', () => {
    const src = readFileSync('src/review/analytics.js', 'utf8')
    expect(src).toMatch(/import \{ MIN_SAMPLE \} from '\.\.\/journal\/calibration\.js'/)
    expect(src).not.toMatch(/trustedEntries|isUnverifiedBroker|calibrationSummary/)
  })
})
