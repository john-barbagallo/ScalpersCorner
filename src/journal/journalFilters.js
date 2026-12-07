// Journal list FILTERS and the totals of what is shown (Journal & Performance release). PURE, display only: records are
// never changed. Totals follow the journal's rules — a missing P&L or R is left out (never counted as 0), a GROSS-only
// P&L (a manual trade without fees) is counted and said so, and unrecorded outcomes are not results.

import { rootOfInstrument } from '../instruments/registry.js'
import { recordKind, tradeDateOf, describe } from './journalView.js'
import { optionalNumber } from './outcome.js'
import { pnlBasisOf, toCents } from './manualTrade.js'
import { isUnverifiedBroker, isCsvRecord } from './calibration.js'
import { isCountableCsv, csvConfirmState } from './csvConfirmState.js'

export const EMPTY_FILTERS = Object.freeze({ type: 'all', day: 'all', instrument: 'all', direction: 'all', setup: 'all', status: 'all', q: '' })
export const NO_SETUP = '__none__'
// status 'toconfirm': CSV round trips waiting for the owner's confirmation (journal/csvConfirmState.js). A confirmed trip
// that may double count a manual trade, or a "same trade" mark whose manual trade is gone, is listed by the Journal's
// to-do banner (it needs the whole Journal to tell)
const TO_CONFIRM = new Set(['unconfirmed', 'edited', 'mismatch'])

// the instrument ROOT of a record (a supported registry root), or null when it cannot be read (never guessed)
export function instrumentRootOf(e) {
  if (!e) return null
  if (e.instrumentRoot) return e.instrumentRoot
  const raw = e.instrument || (typeof e.strategy === 'string' ? e.strategy.replace(/^(round-trip|manual):\s*/i, '') : '') || (e.inputsSnapshot && e.inputsSnapshot.instrument) || ''
  return rootOfInstrument(raw)
}
const dirOf = (e) => (e && (e.direction === 'long' || e.direction === 'short') ? e.direction : null)
const setupOf = (e) => (e && typeof e.setupTag === 'string' && e.setupTag.trim() ? e.setupTag.trim() : null)

// The choices each filter offers, from the records present.
export function journalFacets(entries = []) {
  const days = new Set(), instruments = new Set(), setups = new Set()
  let noSetup = false
  for (const e of entries || []) {
    const d = tradeDateOf(e); if (d) days.add(d)
    const i = instrumentRootOf(e); if (i) instruments.add(i)
    const s = setupOf(e); if (s) setups.add(s); else noSetup = true
  }
  return { days: [...days].sort().reverse(), instruments: [...instruments].sort(), setups: [...setups].sort((a, b) => a.localeCompare(b)), noSetup }
}

const searchText = (e) => {
  const o = (e && e.outcome) || {}
  const d = describe(e)
  return [d.title, setupOf(e), e && e.instrument, o.notes, Array.isArray(o.tags) ? o.tags.join(' ') : '', e && e.reason].filter(Boolean).join(' ').toLowerCase()
}

export function matches(e, f = EMPTY_FILTERS) {
  if (f.type !== 'all' && recordKind(e) !== f.type) return false
  if (f.day !== 'all' && tradeDateOf(e) !== f.day) return false
  if (f.instrument !== 'all' && instrumentRootOf(e) !== f.instrument) return false
  if (f.direction !== 'all' && dirOf(e) !== f.direction) return false
  if (f.setup !== 'all' && (f.setup === NO_SETUP ? setupOf(e) !== null : setupOf(e) !== f.setup)) return false
  if (f.status === 'recorded' && !e.outcomeRecorded) return false
  if (f.status === 'open' && e.outcomeRecorded) return false
  if (f.status === 'toconfirm' && !TO_CONFIRM.has(csvConfirmState(e))) return false
  const q = String(f.q || '').trim().toLowerCase()
  if (q && !q.split(/\s+/).every((w) => searchText(e).includes(w))) return false
  return true
}

export const filterJournal = (entries = [], f = EMPTY_FILTERS) => (entries || []).filter((e) => e && matches(e, f))
export const isFiltered = (f) => Object.keys(EMPTY_FILTERS).some((k) => String(f[k]) !== String(EMPTY_FILTERS[k]))

// Totals of the shown records' RECORDED outcomes (cents-exact sums). all: the whole Journal (a CSV trip's look-alike
// manual trade may be filtered out of what is shown)
export function filteredTotals(entries = [], all = entries) {
  let pnlC = 0, nPnl = 0, nGross = 0, rSum = 0, nR = 0, recorded = 0, notInInsights = 0
  for (const e of entries || []) {
    if (!e || !e.outcomeRecorded) continue
    recorded++
    if (isUnverifiedBroker(e) || (isCsvRecord(e) && !isCountableCsv(e, all))) notInInsights++ // counted here, left out of Insights (calibration's rule)
    const o = e.outcome || {}
    const p = optionalNumber(o.pnl)
    if (p != null) { pnlC += toCents(p); nPnl++; if (pnlBasisOf(e) === 'gross') nGross++ }
    const r = optionalNumber(o.resultR)
    if (r != null) { rSum += r; nR++ }
  }
  return { shown: (entries || []).length, recorded, pnl: nPnl ? pnlC / 100 : null, nPnl, nGross, rSum: nR ? Math.round(rSum * 100) / 100 : null, nR, notInInsights }
}
