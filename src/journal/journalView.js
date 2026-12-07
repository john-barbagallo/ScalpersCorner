// How the Journal view presents records. PURE (no React/network), DISPLAY ONLY — records are never changed.
//
// Three kinds of record exist, written by different paths over the app's history:
//   'roundtrip' — a broker round trip the trader confirmed in Broker & backup: fills imported from Tradovate and
//                 reconstructed into one trade (source 'tradovate-roundtrip'). Carries real P&L and, if confirmed,
//                 an R.
//   'csv'       — a round trip from a Tradovate Performance CSV in the Trade Review Lab, added by the trader's confirm
//                 (source 'tradovate-csv'): gross from the CSV; no fees, stop or R until the trader records them.
//   'manual'    — a completed trade the trader typed in the Journal (source 'manual-entry', journal/manualTrade.js):
//                 prices, size and times as typed; P&L computed from them (gross unless fees were entered); R only
//                 when a stop was entered (or an R typed).
//   'snapshot'  — a "Log trade" snapshot of the Session Check (provenance-aware, Cockpit 2.0).
//   'legacy'    — a "Log trade" record from before provenance tracking: its strategy, grade and GO/NO-GO are
//                 historical and kept exactly as stored.
// A title is built only from fields that exist; nothing is invented (no P&L, R or description is ever filled in).

import { hasProvenance, journalVerdict, journalSize } from './provenance.js'
import { etSessionDayKey } from '../account/tradeCount.js'
import { optionalNumber } from './outcome.js'
import { pnlBasisOf } from './manualTrade.js'
import { isCsvSourceValue } from './csvSources.js'

export const KIND_LABEL = { manual: 'Manual trade', roundtrip: 'Broker round trip', csv: 'CSV round trip', snapshot: 'Log trade snapshot', legacy: 'Legacy snapshot' }
export const KIND_HELP = {
  manual: 'A trade you entered by hand: prices, size and times as you typed them (ET). P&L is computed from them — gross unless you entered fees; R only when you entered a stop or an R.',
  roundtrip: 'Imported from your Tradovate fills and reconstructed into one round trip, then confirmed by you.',
  csv: 'Added from a platform CSV (a Tradovate Performance or NinjaTrader Executions export) in the Trade Review Lab. Prices, size and gross come from the CSV and are never retyped; confirm it (stop, fees, your rules answer) and it counts in Insights. The account is a label you typed, not broker-verified.',
  snapshot: 'A snapshot of the Session Check, saved when you pressed Log trade.',
  legacy: 'A Log trade record from before Cockpit 2.0. Its setup, grade and GO/NO-GO are historical and shown as stored.',
}

export function recordKind(entry) {
  if (entry && entry.source === 'tradovate-roundtrip') return 'roundtrip'
  if (entry && isCsvSourceValue(entry.source)) return 'csv'
  if (entry && entry.source === 'manual-entry') return 'manual'
  return hasProvenance(entry) ? 'snapshot' : 'legacy'
}

// The ES trade date a record belongs to: the stored trade date when the snapshot has one, else the trade date of
// its timestamp (18:00 ET roll). null when neither is readable. Cached per record object: the ET conversion builds a
// time-zone formatter each call, and the Journal stays mounted, so it must not redo this on every app render.
const tradeDateCache = new WeakMap()
export function tradeDateOf(entry) {
  if (entry && typeof entry === 'object' && tradeDateCache.has(entry)) return tradeDateCache.get(entry)
  // a manual trade stores its trade date at the top level (the ENTRY's ES trade date); a snapshot inside inputsSnapshot
  const td = entry && (entry.source === 'manual-entry' ? entry.tradeDate : entry.inputsSnapshot && entry.inputsSnapshot.tradeDate)
  let out = null
  if (typeof td === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(td)) out = td
  else {
    const t = entry && entry.ts ? Date.parse(entry.ts) : NaN
    out = Number.isFinite(t) ? etSessionDayKey(new Date(t)) : null
  }
  if (entry && typeof entry === 'object') tradeDateCache.set(entry, out)
  return out
}

// a stored amount as money; a missing value (null, '', whitespace, non-numeric) is NOT shown as $0 — the journal's own
// rule (journal/outcome.js optionalNumber); a genuine 0 is $0
const num = (x) => optionalNumber(x)
const money = (x) => { const n = num(x); return n == null ? null : (n < 0 ? '-$' : '+$') + Math.abs(n).toFixed(2) }
const cap = (s) => (typeof s === 'string' && s ? s[0].toUpperCase() + s.slice(1) : null)
// a round trip's P&L is the imported realized net (gross − commission) until the trader edits it in the outcome form:
// true = still the imported net, false = differs (edited), null = cannot tell (gross or commission not stored)
export function pnlIsImportedNet(entry) {
  const rt = (entry && entry.roundTrip) || {}
  const p = num(entry && entry.outcome && entry.outcome.pnl), g = num(rt.grossPnl), c = num(rt.commission)
  if (p == null || g == null || c == null) return null
  return Math.abs(p - (g - c)) < 0.005
}
const PNL_SUFFIX = { true: ' net', false: ' (edited)', null: '' }
// an instrument name Tradovate resolved (e.g. MESZ6), or null for an unresolved "contract#123" placeholder
export const readableInstrument = (s) => (typeof s === 'string' && s && !/^contract#/i.test(s) ? s : null)

// formatters are built once (toLocale*String with options builds a new one on every call)
const TIME_FMT = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' })
const DAY_FMT = new Intl.DateTimeFormat([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
export const STAMP_FMT = new Intl.DateTimeFormat([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const fmtWith = (f, d) => { try { return Number.isNaN(d.getTime()) ? '' : f.format(d) } catch { return '' } }

export function fmtTime(iso) {
  if (!iso) return ''
  return fmtWith(TIME_FMT, new Date(iso))
}

export function fmtTradeDate(day) {
  if (!day) return 'Date not recorded'
  const d = new Date(day + 'T12:00:00Z')
  return Number.isNaN(d.getTime()) ? day : fmtWith(DAY_FMT, d)
}

// { kind, title, meta: string[], result: string|null, tag: string|null }
export function describe(entry) {
  const kind = recordKind(entry)
  const z = (entry && entry.sizeSuggestion) || {}
  const time = fmtTime(entry && entry.ts)
  if (kind === 'roundtrip') {
    const qty = Number(z.contracts)
    // the stored instrument, else the name inside the stored title ('round-trip: MESZ6') — never invented
    const inst = readableInstrument(entry.instrument) || readableInstrument(String(entry.strategy || '').replace(/^round-trip:\s*/i, '').trim())
    const dir = entry.direction ? cap(entry.direction) : null
    const title = [dir, qty > 0 ? `${qty} ×` : null, inst || 'unresolved contract'].filter(Boolean).join(' ')
    const o = entry.outcome || {}
    const pnl = money(o.pnl)
    const res = [pnl ? `${pnl}${PNL_SUFFIX[String(pnlIsImportedNet(entry))]}` : null, num(o.resultR) != null ? `${num(o.resultR)}R` : null].filter(Boolean)
    return {
      kind, title,
      meta: [typeof entry.direction === 'string' && entry.direction ? entry.direction : null, qty > 0 ? `${qty}c` : null, time].filter(Boolean),
      result: res.length ? res.join(' · ') : null,
      tag: entry.setupTag || null,
    }
  }
  if (kind === 'manual') {
    const m = entry.manual || {}
    const qty = Number(m.qty)
    const dir = entry.direction ? cap(entry.direction) : null
    const title = [dir, qty > 0 ? `${qty} ×` : null, readableInstrument(entry.instrument) || entry.instrumentRoot || 'instrument not recorded'].filter(Boolean).join(' ')
    const o = entry.outcome || {}
    const pnl = money(o.pnl)
    const basis = pnlBasisOf(entry)
    const res = [pnl ? `${pnl}${basis === 'gross' ? ' gross' : basis === 'net' ? ' net' : ''}` : null, num(o.resultR) != null ? `${num(o.resultR)}R` : 'no R'].filter(Boolean)
    const entryT = fmtTime(m.entryTs)
    return {
      kind, title,
      meta: [typeof entry.direction === 'string' && entry.direction ? entry.direction : null, qty > 0 ? `${qty}c` : null, entryT && time ? `${entryT}–${time}` : time].filter(Boolean),
      result: res.join(' · '),
      tag: entry.setupTag || null,
    }
  }
  if (kind === 'csv') {
    const qty = Number(z.contracts)
    const inst = readableInstrument(entry.instrument)
    const dir = entry.direction ? cap(entry.direction) : null
    const title = [dir, qty > 0 ? `${qty} ×` : null, inst || 'unresolved contract'].filter(Boolean).join(' ')
    const o = entry.outcome || {}
    const g = money(entry.roundTrip && entry.roundTrip.grossPnl)
    // the CSV's gross is shown as gross (never as net P&L); P&L / R appear only once the trader records them, with the
    // basis the confirmation stored (a P&L without a basis — an older build's outcome form — carries no label)
    const basis = o.pnlBasis === 'net' || o.pnlBasis === 'gross' ? ` ${o.pnlBasis}` : ''
    const res = entry.outcomeRecorded ? [money(o.pnl) ? `${money(o.pnl)}${basis}` : null, num(o.resultR) != null ? `${num(o.resultR)}R` : null].filter(Boolean) : []
    return {
      kind, title,
      meta: [typeof entry.direction === 'string' && entry.direction ? entry.direction : null, qty > 0 ? `${qty}c` : null, entry.accountLabel ? `account ${entry.accountLabel} (CSV label)` : null, time].filter(Boolean),
      result: res.length ? res.join(' · ') : (g ? `${g} gross (CSV)` : null),
      tag: entry.setupTag || null,
    }
  }
  if (kind === 'snapshot') {
    const acct = entry.inputsSnapshot && entry.inputsSnapshot.balanceAccountName
    return {
      kind, title: 'Session Check snapshot',
      meta: [entry.direction || null, journalSize(entry).label, acct ? `account ${acct}` : null, time].filter(Boolean),
      result: outcomeText(entry),
      tag: null,
    }
  }
  return {
    kind, title: entry.strategy || 'Legacy snapshot',
    meta: [entry.direction || null, journalSize(entry).label, time].filter(Boolean),
    result: outcomeText(entry),
    tag: null,
  }
}

// A recorded outcome, as the trader entered it (never shown for an unrecorded one, whose stored zeros are defaults).
function outcomeText(entry) {
  if (!entry || !entry.outcomeRecorded) return null
  const o = entry.outcome || {}
  const parts = [num(o.resultR) != null ? `${num(o.resultR)}R` : null, money(o.pnl)]
  return parts.filter(Boolean).join(' · ') || null
}

export { journalVerdict }

// Group entries by trade date, newest date first; within a date, newest first. Undated records go last.
export function groupByTradeDate(entries) {
  const groups = new Map()
  for (const e of entries || []) {
    const d = tradeDateOf(e) || ''
    if (!groups.has(d)) groups.set(d, [])
    groups.get(d).push(e)
  }
  const ts = (e) => { const t = e && e.ts ? Date.parse(e.ts) : NaN; return Number.isFinite(t) ? t : -Infinity }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a < b ? 1 : a > b ? -1 : 0))
    .map(([date, list]) => ({ date: date || null, entries: list.slice().sort((x, y) => ts(y) - ts(x)) }))
}
