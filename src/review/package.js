// Trade Review Lab — local REVIEW PACKAGE export / import. PURE (the download / file read happen in the UI).
//
// v0.1 keeps everything in memory, so a reload loses the session. The review package is how the owner keeps his
// work: a JSON file he saves himself, holding ONLY
//   - source identity (file name, SHA-256, account label, time zone, row count) — no CSV rows, no prices,
//   - his decisions (confirmed ideas, annotations) — these reference round trips by tripKey,
//   - figures he typed (report totals, fees).
// To restore: re-import the same CSV(s) and load the package. Ideas whose trades are not imported yet are kept
// and shown as waiting for their source, never dropped. Loading REPLACES the session's decisions.

import { isTripKey } from '../import/identity.js'
import { IDEA_TEXT_FIELDS, TRIP_TEXT_FIELDS, TRIP_TRISTATE_FIELDS, MAX_TEXT } from './ideas.js'

export const PACKAGE_KIND = 'trading-cockpit/trade-review-lab-package'
export const PACKAGE_VERSION = 1

export function packageFilename(nowIso) {
  return 'trade-review-' + String(nowIso).slice(0, 19).replace(/:/g, '') + '.json'
}

export function buildPackage(state, nowIso) {
  return {
    kind: PACKAGE_KIND,
    version: PACKAGE_VERSION,
    exportedAt: nowIso,
    note: 'Trade Review Lab review package: source identity, user decisions and user-entered figures only. Contains no CSV rows. Restore by importing the same CSV file(s), then loading this package.',
    sources: state.imports.map((i) => ({
      importId: i.importId, fileName: i.fileName, accountLabel: i.accountLabel, timeZone: i.timeZone, variantId: i.variantId, rowCount: i.rowCount,
    })),
    decisions: state.decisions,
    external: state.external,
  }
}

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v, max = MAX_TEXT) => typeof v === 'string' && v.length <= max
const isCents = (v) => v === null || (Number.isSafeInteger(v))
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_PACKAGE_CHARS = 5_000_000

// -> { pkg } | { error }
export function parsePackage(text) {
  if (String(text).length > MAX_PACKAGE_CHARS) return { error: 'file too large for a review package' }
  let o
  try { o = JSON.parse(String(text)) } catch { return { error: 'not a JSON file' } }
  if (!isObj(o) || o.kind !== PACKAGE_KIND) return { error: 'not a Trade Review Lab package' }
  if (o.version !== PACKAGE_VERSION) return { error: `unsupported package version ${o.version} (this app reads version ${PACKAGE_VERSION})` }

  if (!Array.isArray(o.sources)) return { error: 'sources missing' }
  for (const s of o.sources) {
    if (!isObj(s) || !/^[0-9a-f]{64}$/.test(s.importId) || !isStr(s.fileName, 300) || !isStr(s.accountLabel, 200) || !isStr(s.timeZone, 100)) {
      return { error: 'a source entry is malformed' }
    }
  }

  const d = o.decisions
  if (!isObj(d) || !isObj(d.ideas) || !isObj(d.tripNotes) || !Number.isSafeInteger(d.nextIdeaNo) || d.nextIdeaNo < 1) return { error: 'decisions malformed' }
  const seenTrips = new Set()
  for (const [id, idea] of Object.entries(d.ideas)) {
    if (!isObj(idea) || idea.id !== id || !/^I\d+$/.test(id)) return { error: `idea ${id} malformed` }
    if (!Array.isArray(idea.tripKeys) || !idea.tripKeys.length || !idea.tripKeys.every(isTripKey)) return { error: `idea ${id} has no valid trades` }
    for (const k of idea.tripKeys) { if (seenTrips.has(k)) return { error: `a trade is in two ideas (${id})` }; seenTrips.add(k) }
    const prefix = (k) => k.split('|').slice(0, 2).join('|') // account|contract
    if (new Set(idea.tripKeys.map(prefix)).size > 1) return { error: `idea ${id} mixes accounts or contracts` }
    for (const f of IDEA_TEXT_FIELDS) if (!isStr(idea[f])) return { error: `idea ${id}: field ${f} malformed` }
    if (Number(id.slice(1)) >= d.nextIdeaNo) return { error: `idea ${id} is numbered past nextIdeaNo` }
  }
  for (const [k, n] of Object.entries(d.tripNotes)) {
    if (!isTripKey(k) || !isObj(n)) return { error: 'a trade note is malformed' }
    for (const f of TRIP_TEXT_FIELDS) if (f in n && !isStr(n[f])) return { error: `trade note field ${f} malformed` }
    for (const f of TRIP_TRISTATE_FIELDS) if (f in n && ![null, 'yes', 'no'].includes(n[f])) return { error: `trade note field ${f} malformed` }
    if ('plannedStop' in n && !(n.plannedStop === null || (typeof n.plannedStop === 'number' && n.plannedStop > 0))) return { error: 'planned stop malformed' }
  }

  const e = o.external
  if (!isObj(e) || !isObj(e.dayFeesCents)) return { error: 'external figures malformed' }
  if (!(e.reportRows === null || (Number.isSafeInteger(e.reportRows) && e.reportRows >= 0))) return { error: 'report rows malformed' }
  if (!isCents(e.reportGrossCents) || !isCents(e.reportFeesCents) || !isStr(e.reportNote ?? '')) return { error: 'report figures malformed' }
  if (e.reportFeesCents !== null && e.reportFeesCents < 0) return { error: 'report fees malformed' }
  for (const [day, c] of Object.entries(e.dayFeesCents)) if (!DAY_RE.test(day) || !Number.isSafeInteger(c) || c < 0) return { error: 'a daily fee is malformed' }

  // Rebuild every object from the KNOWN fields only — unknown keys in a hand-edited file are dropped, never
  // carried into the session or re-exported.
  const pick = (src, fields) => Object.fromEntries(fields.filter((f) => f in src).map((f) => [f, src[f]]))
  const ideas = {}
  for (const [id, i] of Object.entries(d.ideas)) ideas[id] = { id, tripKeys: [...i.tripKeys], ...pick(i, IDEA_TEXT_FIELDS) }
  const tripNotes = {}
  for (const [k, n] of Object.entries(d.tripNotes)) tripNotes[k] = pick(n, [...TRIP_TEXT_FIELDS, ...TRIP_TRISTATE_FIELDS, 'plannedStop'])
  const dayFeesCents = {}
  for (const [day, c] of Object.entries(e.dayFeesCents)) dayFeesCents[day] = c
  return {
    pkg: {
      sources: o.sources.map((s) => ({ importId: s.importId, fileName: s.fileName, accountLabel: s.accountLabel, timeZone: s.timeZone, variantId: s.variantId ?? null, rowCount: s.rowCount ?? null })),
      decisions: { ideas, nextIdeaNo: d.nextIdeaNo, tripNotes },
      external: { reportRows: e.reportRows, reportGrossCents: e.reportGrossCents, reportFeesCents: e.reportFeesCents, reportNote: e.reportNote ?? '', dayFeesCents },
    },
  }
}

// Apply a parsed package: replaces decisions + external figures. -> { state, notice }
export function applyPackage(state, pkg) {
  const have = new Set(state.imports.map((i) => i.importId))
  const missing = pkg.sources.filter((s) => !have.has(s.importId))
  const n = Object.keys(pkg.decisions.ideas).length
  const msg = [`Review package loaded: ${n} idea${n === 1 ? '' : 's'}, ${Object.keys(pkg.decisions.tripNotes).length} trade notes.`]
  if (missing.length) msg.push(`Import ${missing.map((s) => `${s.fileName} (${s.accountLabel}, ${s.timeZone})`).join(', ')} to reattach its trades.`)
  return {
    state: { ...state, decisions: pkg.decisions, external: pkg.external },
    notice: { level: missing.length ? 'warn' : 'ok', message: msg.join(' ') },
  }
}
