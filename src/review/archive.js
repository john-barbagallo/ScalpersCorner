// Trade Review Lab — TRADING HISTORY ARCHIVE v1 (docs/cockpit2/HISTORY_ARCHIVE_SPEC.md). PURE (no DOM, no network,
// no storage, no console).
//
// A portable, private file that carries the whole imported history: every unique matched-lot row VERBATIM (once,
// however many overlapping exports contained it), the import records, duplicates and conflicts as evidence, the
// trader's ideas / notes / typed fees, and the review baseline. Restore re-parses the rows with the accepted parser
// and re-derives the accepted reconstruction, then checks it against the manifest — so a restored history is the
// rebuilt consistently from its own rows, or the file is refused whole. The financial core (parser, store, FIFO, reconstruction,
// reconciliation, analytics) is reused, never re-implemented.

import { sha256Hex } from './sha256.js'
import { parsePerformanceCsv } from './performance.js'
import { emptyState } from './store.js'
import { summariesError, cleanSummary } from './brokerSummary.js'
import { feeRatesError, cleanFeeRate } from './feeRates.js'
import { lotUid } from './reconstruct.js'
import { deriveLab } from './index.js'
import { parsePackage, PACKAGE_KIND, PACKAGE_VERSION } from './package.js'
import { adapterById, canSave } from '../import/registry.js'
import { platformSummariesError, cleanPlatformSummary } from './platformSummary.js'
import { reportedTradesError, cleanReportedTrades } from './reportedTrades.js'
import { identitySummary, isExecutionImport } from '../import/executionIdentity.js'
import { NATIVE_ID_RE, MAX_TRIP_KEY } from '../import/identity.js'

export const ARCHIVE_KIND = 'trading-cockpit/trading-history-archive'
export const ARCHIVE_VERSION = 1
// V2.3: a history holding another platform's import (its file kept verbatim, re-read by that platform's adapter) is
// written as version 2, so a build before V2.3 says "saved by a newer version" instead of mis-reading it as Tradovate
// rows. A Tradovate-only history is still written as version 1, byte for byte as before.
export const ARCHIVE_VERSION_SOURCES = 2
// A history holding saved platform PERFORMANCE SUMMARIES (platformSummary.js — aggregate reports, never trades) is
// written as version 3, so every earlier build says "saved by a newer version" and keeps the copy untouched instead of
// restoring it without the summaries (and dropping them on its next save). Version 3 admits everything version 2 does.
// A history without summaries is written exactly as before (version 1 or 2, byte for byte).
export const ARCHIVE_VERSION_SUMMARIES = 3
// Version 4 (2026-11-20, two additions that share one version so no build ever meets a half-understood file):
//  - saved NinjaTrader TRADES reports (reportedTrades.js — source-reported matched trades, never lots or round trips);
//  - a SAVED NinjaTrader Executions import (identity provenance), a kept replaced report or an identity link.
// Every earlier build (v1-v3 readers) then says "saved by a newer version" and keeps the copy untouched instead of
// restoring it without them (and dropping them on its next save). Version 4 admits everything version 3 does, with
// performance summaries optional. A history with none of these is written exactly as before (v1, v2 or v3, byte for byte).
export const ARCHIVE_VERSION_V4 = 4
export const ARCHIVE_VERSION_REPORTED_TRADES = ARCHIVE_VERSION_V4
export const ARCHIVE_VERSION_EXECUTIONS = ARCHIVE_VERSION_V4
const hasExecutionIdentity = (state) => state.imports.some(isExecutionImport) || Boolean((state.replacedReports && state.replacedReports.length) || (state.identityLinks && state.identityLinks.length))
const hasReportedTrades = (state) => Boolean(state.reportedTrades && state.reportedTrades.length)
export const MAX_SOURCE_TEXT = 5_000_000
const TRADOVATE_VARIANT = 'tradovate-performance-v1'
// a kept (replaced) NinjaTrader report is a source file too: such a history is never written as version 1
const hasSourceImports = (imports, state = {}) => imports.some((i) => i.sourceText != null) || Boolean(state.replacedReports && state.replacedReports.length)
export const MAX_ARCHIVE_CHARS = 50_000_000
export const MAX_LOTS = 250_000
export const MAX_IMPORTS = 5_000
export const MAX_ROW_TEXT = 2_000
const MAX_LIST = 250_000

// ---- canonical JSON + fingerprints -------------------------------------------------------------------------
// Object keys sorted, arrays in order, no whitespace, undefined members dropped. Deterministic for equal content.
export function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null)
  if (Array.isArray(v)) return '[' + v.map((x) => canonical(x === undefined ? null : x)).join(',') + ']'
  const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}'
}

// The reconstruction-relevant content of one round trip (annotation text deliberately excluded).
export const tripCore = (t) => ({
  k: t.tripKey, g: t.grossCents, q: t.qty, e: t.entryMs, x: t.exitMs, d: t.tradingDay, p: !!t.provisional && !t.contradicted, f: [...t.fillIds], // `contradicted` is this build's judgment, not the trip
})
export const tripFingerprint = (t) => sha256Hex(canonical(tripCore(t)))
export const reconstructionDigest = (trips) => sha256Hex(canonical(trips.map(tripCore)))

// ---- review baseline: which referenced trips changed since the trader last reviewed them -------------------
// baseline: { [tripKey]: fingerprint } for trips referenced by an idea or a trade note.
export function referencedTripKeys(decisions) {
  const keys = new Set(Object.keys(decisions.tripNotes || {}))
  for (const i of Object.values(decisions.ideas || {})) for (const k of i.tripKeys) keys.add(k)
  return [...keys].sort()
}
// Add a baseline entry for every referenced trip that is present and has none yet (newly confirmed / annotated).
// Existing entries are NEVER overwritten here — only markReviewed() moves them. -> same object when unchanged.
// Entries for trips nothing references any more are dropped, so a trade confirmed again later starts fresh.
export function syncBaseline(baseline, decisions, tripsByKey) {
  let next = null
  const refs = new Set(referencedTripKeys(decisions))
  for (const k of Object.keys(baseline)) if (!refs.has(k)) { next = next || { ...baseline }; delete next[k] }
  for (const k of refs) {
    if ((next || baseline)[k] == null && tripsByKey[k]) { next = next || { ...baseline }; next[k] = tripFingerprint(tripsByKey[k]) }
  }
  return next || baseline
}
// Ideas whose referenced trips changed (or vanished) since their baseline. -> [{ ideaId|null, tripKey, change }]
export function reviewFlags(baseline, decisions, tripsByKey) {
  const out = []
  const owner = new Map()
  for (const i of Object.values(decisions.ideas || {})) for (const k of i.tripKeys) owner.set(k, i.id)
  for (const k of referencedTripKeys(decisions)) {
    const fp = baseline[k]
    if (fp == null) continue
    const t = tripsByKey[k]
    if (!t) out.push({ ideaId: owner.get(k) || null, tripKey: k, change: 'missing' })
    else if (tripFingerprint(t) !== fp) out.push({ ideaId: owner.get(k) || null, tripKey: k, change: 'changed' })
  }
  return out
}
// Reviewed: a changed trip's new reconstruction becomes the baseline; a missing trip's entry is acknowledged
// (removed — the idea stays listed as waiting for its trades by the orphan check, never deleted).
export function markReviewed(baseline, tripKeys, tripsByKey) {
  const next = { ...baseline }
  for (const k of tripKeys) {
    if (tripsByKey[k]) next[k] = tripFingerprint(tripsByKey[k])
    else delete next[k]
  }
  return next
}

// ---- build -----------------------------------------------------------------------------------------------------
export function newArchiveId(rand = defaultRandomHex) { return 'th-' + rand(16) }
function defaultRandomHex(bytes) {
  const a = new Uint8Array(bytes)
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(a)
  else for (let i = 0; i < bytes; i++) a[i] = Math.floor(Math.random() * 256)
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function payloadOf(state, reviewBaseline) {
  const lots = Object.keys(state.lots).sort().map((uid) => {
    const l = state.lots[uid]
    return { uid, importId: l.source.importId, line: l.source.line, text: l.source.text, seenIn: [...(state.lotImports[uid] || [l.source.importId])] }
  })
  return {
    imports: state.imports.map((i) => ({
      importId: i.importId, fileName: i.fileName, accountLabel: i.accountLabel, timeZone: i.timeZone, variantId: i.variantId ?? null,
      header: i.header ?? null, rowCount: i.rowCount, firstMs: i.firstMs, lastMs: i.lastMs,
      reportedGrossCents: i.reportedGrossCents, computedGrossCents: i.computedGrossCents, added: i.added, alreadyKnown: i.alreadyKnown,
      warnings: (i.warnings || []).map((w) => ({ line: w.line ?? null, message: String(w.message) })),
      // V2.3 (present only on another platform's import): the file verbatim, its platform, the commissions it states
      ...(i.sourceText != null ? { platform: i.platform, sourceText: i.sourceText } : {}),
      ...(i.suppliedCommissionCents ? { suppliedCommissionCents: { total: i.suppliedCommissionCents.total, byDay: { ...i.suppliedCommissionCents.byDay } } } : {}),
      // NinjaTrader Executions read in a zone the trader confirmed against earlier exports (store.addImport): only then
      ...(i.timeZoneConfirmed ? { timeZoneConfirmed: { earlierZones: [...i.timeZoneConfirmed.earlierZones], at: String(i.timeZoneConfirmed.at ?? '') } } : {}),
    })),
    lots,
    duplicates: state.duplicates.map((d) => ({ lotUid: d.lotUid, importId: d.importId, fileName: d.fileName, line: d.line, firstLine: d.firstLine })),
    conflicts: state.conflicts.map((c) => ({ lotUid: c.lotUid, reason: c.reason, kept: { ...c.kept }, other: { ...c.other } })),
    decisions: state.decisions,
    external: state.external,
    reviewBaseline: { ...(reviewBaseline || {}) },
    // V1.2 broker summaries: only when there are any (a history without them keeps its pre-V1.2 payload and checksum;
    // an older build ignores the key and restores everything else)
    ...(state.brokerSummaries && state.brokerSummaries.length ? { brokerSummaries: state.brokerSummaries.map(cleanSummary) } : {}),
    // commission calibration: the same rule (absent when there are none; an older build ignores the key)
    ...(state.feeRates && state.feeRates.length ? { feeRates: state.feeRates.map(cleanFeeRate) } : {}),
    // saved performance summaries: only when there are any (and then the archive is version 3)
    ...(state.platformSummaries && state.platformSummaries.length ? { platformSummaries: state.platformSummaries.map(cleanPlatformSummary) } : {}),
    // saved Trades reports: only when there are any (and then the archive is version 4)
    ...(state.reportedTrades && state.reportedTrades.length ? { reportedTrades: state.reportedTrades.map(cleanReportedTrades) } : {}),
    // NinjaTrader Executions identity (import/executionIdentity.js): the trader's reconciliations and the kept copies of
    // replaced reports — only when there are any (every other history keeps its payload and checksum byte for byte)
    ...(state.identityLinks && state.identityLinks.length ? { identityLinks: state.identityLinks.map(cleanLink) } : {}),
    ...(state.replacedReports && state.replacedReports.length ? { replacedReports: state.replacedReports.map(cleanKept) } : {}),
  }
}
const cleanLink = (l) => ({ kind: l.kind, accountLabel: l.accountLabel, fillId: l.fillId, savedFillId: l.savedFillId ?? null, fingerprint: l.fingerprint, importId: l.importId, at: String(l.at ?? '') })
const cleanKept = (k) => ({ importId: k.importId, fileName: k.fileName, accountLabel: k.accountLabel, timeZone: k.timeZone, variantId: k.variantId, platform: k.platform, sourceText: k.sourceText, replacedBy: k.replacedBy ?? null, replacedAt: String(k.replacedAt ?? '') })

function manifestOf(state, payload, lab) {
  const accountOfImport = new Map(state.imports.map((i) => [i.importId, i.accountLabel]))
  const accounts = [...new Set(state.imports.map((i) => i.accountLabel))].sort().map((account) => {
    const trips = lab.trips.filter((t) => t.accountLabel === account)
    const days = trips.map((t) => t.tradingDay).sort()
    return { account, firstTradeDate: days[0] ?? null, lastTradeDate: days[days.length - 1] ?? null, trips: trips.length, lots: payload.lots.filter((l) => accountOfImport.get(l.importId) === account).length }
  })
  return {
    algorithm: 'SHA-256',
    canonicalization: 'JSON, object keys sorted, arrays in order, no whitespace',
    payloadSha256: sha256Hex(canonical(payload)),
    reconstructionSha256: reconstructionDigest(lab.trips),
    counts: {
      imports: payload.imports.length, lots: payload.lots.length, trips: lab.trips.length,
      ideas: Object.keys(state.decisions.ideas).length, tripNotes: Object.keys(state.decisions.tripNotes).length,
      conflicts: payload.conflicts.length, duplicates: payload.duplicates.length,
    },
    grossCents: Object.values(state.lots).reduce((a, l) => a + l.grossCents, 0),
    accounts,
    reconciled: lab.recon.ok,
    // identity confidence of the saved NinjaTrader Executions fills and lots (native-id / fingerprint / manual); present only
    // when there are such fills, re-derived on restore from the kept files + links and compared like every other figure
    ...(() => { const idn = identitySummary(state); return idn ? { fillIdentity: idn } : {} })(),
  }
}

// -> the archive object. meta: { archiveId, revision, savedAt, commit }
export function buildArchive(state, meta, reviewBaseline = {}) {
  for (const i of state.imports) {
    const owns = Object.values(state.lots).some((l) => l.source.importId === i.importId)
    if (owns && !i.header) throw new Error(`import ${i.fileName} has no header line recorded — re-import it before saving the history`)
  }
  const payload = payloadOf(state, reviewBaseline)
  const lab = deriveLab(state)
  const manifest = manifestOf(state, payload, lab)
  manifest.identitySha256 = identityDigest(meta.archiveId, meta.revision, meta.savedAt, manifest.payloadSha256)
  return {
    kind: ARCHIVE_KIND,
    schemaVersion: hasReportedTrades(state) || hasExecutionIdentity(state) ? ARCHIVE_VERSION_V4 : state.platformSummaries && state.platformSummaries.length ? ARCHIVE_VERSION_SUMMARIES : hasSourceImports(state.imports, state) ? ARCHIVE_VERSION_SOURCES : ARCHIVE_VERSION,
    archiveId: meta.archiveId,
    revision: meta.revision,
    savedAt: meta.savedAt,
    app: { commit: String(meta.commit ?? 'unknown') },
    note: 'Private trading record: Trade Review Lab history archive (real fills, prices and P&L). Keep it like the CSV files themselves. Restore it in the Trade Review Lab.',
    payload,
    manifest,
  }
}

// Binds the file's identity (id, revision, save time) to its payload, so neither can be edited alone.
export const identityDigest = (archiveId, revision, savedAt, payloadSha256) => sha256Hex(canonical({ archiveId, revision, savedAt, payloadSha256 }))

export const serializeArchive = (archive) => JSON.stringify(archive)

// ASCII-only, no path characters. trading-history-YYYY-MM-DD-HHmm-r<rev>.json (UTC time) — the time keeps two files
// of the same revision (e.g. saved after restoring an older one) from overwriting each other.
export function archiveFilename(savedAtIso, revision) {
  const iso = String(savedAtIso)
  const stamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso) ? `${iso.slice(0, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}` : 'undated'
  const rev = Number.isSafeInteger(revision) && revision > 0 ? revision : 1
  return `trading-history-${stamp}-r${rev}.json`
}

// ---- parse + verify + restore ------------------------------------------------------------------------------
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v)
const isInt = (v) => Number.isSafeInteger(v)
const isMs = (v) => v === null || (isInt(v) && v >= 0)
const isStr = (v, max) => typeof v === 'string' && v.length <= max
const HEX64 = /^[0-9a-f]{64}$/
const UID_RE = /^[^|]{1,80}::\d{1,30}\|\d{1,30}$/
// version 2 also admits namespaced execution ids (import/identity.js): "<account>::ninjatrader:<id>|ninjatrader:<id>"
const SRC_ID = '(?:\\d{1,30}|ninjatrader:[A-Za-z0-9][A-Za-z0-9_.-]{0,63})'
const UID_RE_V2 = new RegExp(`^[^|]{1,80}::${SRC_ID}\\|${SRC_ID}$`)
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d)

export const MAX_DEPTH = 32 // the contract never nests deeper than ~6; anything deeper is hostile or broken
function scanKeys(root) {
  const stack = [[root, 1]]
  let nodes = 0
  while (stack.length) {
    const [v, depth] = stack.pop()
    if (++nodes > 20_000_000) return 'archive is too large'
    if (depth > MAX_DEPTH) return 'archive is nested too deeply'
    if (Array.isArray(v)) { for (const x of v) if (x && typeof x === 'object') stack.push([x, depth + 1]); continue }
    if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        if (FORBIDDEN_KEYS.has(k)) return `forbidden key "${k}"`
        const x = v[k]
        if (x && typeof x === 'object') stack.push([x, depth + 1])
      }
    }
  }
  return null
}

const where = (w) => isObj(w) && isStr(w.importId ?? '', 64) && isStr(w.fileName, 300) && (w.line === null || isInt(w.line)) && isStr(w.text, MAX_ROW_TEXT)

// -> { restored: { state, reviewBaseline, meta, manifest } } | { error }. Never throws: any unexpected failure on
// hostile input is a refusal, not a crash.
export function parseArchive(text) {
  try { return parseArchiveUnsafe(text) } catch { return { error: 'the file could not be checked safely — it is damaged or not a history file' } }
}
function parseArchiveUnsafe(text) {
  const s = String(text ?? '')
  if (!s.length) return { error: 'the file is empty' }
  if (s.length > MAX_ARCHIVE_CHARS) return { error: 'the file is larger than a history archive can be (50 MB)' }
  let o
  try { o = JSON.parse(s) } catch { return { error: 'the file is not complete JSON — it may be truncated or damaged' } }
  if (!isObj(o)) return { error: 'not a trading history archive' }
  const bad = scanKeys(o)
  if (bad) return { error: `unsafe content (${bad})` }
  if (o.kind === PACKAGE_KIND) return { error: 'this is a saved review, not a trading history archive — load it with “Load saved review”' }
  if (o.kind !== ARCHIVE_KIND) return { error: 'not a trading history archive' }
  if (![ARCHIVE_VERSION, ARCHIVE_VERSION_SOURCES, ARCHIVE_VERSION_SUMMARIES, ARCHIVE_VERSION_V4].includes(o.schemaVersion)) return { error: `unsupported archive version ${String(o.schemaVersion).slice(0, 20)} — this app reads versions ${ARCHIVE_VERSION}, ${ARCHIVE_VERSION_SOURCES}, ${ARCHIVE_VERSION_SUMMARIES} and ${ARCHIVE_VERSION_V4}` }
  const v4 = o.schemaVersion === ARCHIVE_VERSION_V4
  // version 4 admits everything version 3 does (summaries optional); version 3 everything version 2 does
  const v3 = o.schemaVersion === ARCHIVE_VERSION_SUMMARIES || v4
  const v2 = o.schemaVersion === ARCHIVE_VERSION_SOURCES || v3
  const uidRe = v2 ? UID_RE_V2 : UID_RE
  if (!/^th-[0-9a-f]{32}$/.test(String(o.archiveId))) return { error: 'archive identity is malformed' }
  if (!isInt(o.revision) || o.revision < 1) return { error: 'archive revision is malformed' }
  if (!isStr(o.savedAt, 40) || Number.isNaN(Date.parse(o.savedAt))) return { error: 'archive save time is malformed' }
  const p = o.payload, m = o.manifest
  if (!isObj(p) || !isObj(m) || !isObj(m.counts)) return { error: 'archive payload or manifest is missing' }
  if (!HEX64.test(String(m.payloadSha256)) || !HEX64.test(String(m.reconstructionSha256)) || !HEX64.test(String(m.identitySha256))) return { error: 'archive checksums are missing or malformed' }
  if (identityDigest(o.archiveId, o.revision, o.savedAt, m.payloadSha256) !== m.identitySha256) return { error: 'checksum mismatch — the file identity (id, revision or save time) was changed after it was saved' }

  // structure + bounds
  if (!Array.isArray(p.imports) || p.imports.length > MAX_IMPORTS) return { error: 'imports are missing or too many' }
  if (!Array.isArray(p.lots) || p.lots.length > MAX_LOTS) return { error: 'lots are missing or too many' }
  if (!Array.isArray(p.duplicates) || p.duplicates.length > MAX_LIST || !Array.isArray(p.conflicts) || p.conflicts.length > MAX_LIST) return { error: 'duplicate / conflict lists are malformed' }
  if (!isObj(p.reviewBaseline)) return { error: 'review baseline is malformed' }
  const bsError = summariesError(p.brokerSummaries)
  if (bsError) return { error: bsError }
  const frError = feeRatesError(p.feeRates)
  if (frError) return { error: frError }
  // saved performance summaries exist in version 3 only, and a version-3 history holds at least one
  if (!v3 && p.platformSummaries !== undefined) return { error: 'performance summaries appear in a history saved before they existed' }
  if (v3 && !v4 && !(Array.isArray(p.platformSummaries) && p.platformSummaries.length)) return { error: 'a version-3 history must hold at least one saved performance summary' }
  const psError = platformSummariesError(p.platformSummaries)
  if (psError) return { error: psError }
  // saved Trades reports exist in version 4 only, and a version-4 history holds at least one
  if (!v4 && p.reportedTrades !== undefined) return { error: 'saved Trades reports appear in a history saved before they existed' }
  const rtError = reportedTradesError(p.reportedTrades)
  if (rtError) return { error: rtError }
  const importIds = new Set()
  const accountOf = new Map()
  for (const i of p.imports) {
    if (!isObj(i) || !HEX64.test(String(i.importId)) || importIds.has(i.importId)) return { error: 'an import record is malformed or repeated' }
    if (!isStr(i.fileName, 300) || !isStr(i.accountLabel, 80) || !i.accountLabel || i.accountLabel.includes('|') || !isStr(i.timeZone, 100)) return { error: `import ${i.fileName} has a malformed identity` }
    if (!(i.header === null || isStr(i.header, 10_000)) || !(i.variantId === null || isStr(i.variantId, 100))) return { error: `import ${i.fileName} has a malformed header` }
    // V2.3: another platform's import (version 2 only) — its file, platform and stated commissions are checked here
    const src = i.sourceText !== undefined
    if (src) {
      if (!v2) return { error: `import ${i.fileName} carries a source file, which a version-1 history never does` }
      if (!isStr(i.sourceText, MAX_SOURCE_TEXT) || !i.sourceText || sha256Hex(i.sourceText) !== i.importId) return { error: `import ${i.fileName}: its source file does not match its import id` }
      if (i.variantId == null || i.variantId === TRADOVATE_VARIANT || !isStr(i.platform, 40)) return { error: `import ${i.fileName}: platform or report type malformed` }
      const sc = i.suppliedCommissionCents
      if (sc !== undefined && (!isObj(sc) || !isInt(sc.total) || sc.total < 0 || !isObj(sc.byDay) || Object.entries(sc.byDay).some(([d, c]) => !isDay(d) || !isInt(c) || c < 0))) return { error: `import ${i.fileName}: stated commissions malformed` }
      const tz = i.timeZoneConfirmed
      if (tz !== undefined && (!v4 || i.variantId !== 'ninjatrader-executions-v1' || !isObj(tz) || Object.keys(tz).some((k) => k !== 'earlierZones' && k !== 'at')
        || !Array.isArray(tz.earlierZones) || !tz.earlierZones.length || tz.earlierZones.length > 20 || !tz.earlierZones.every((z) => isStr(z, 100) && z && z !== i.timeZone) || !isStr(tz.at, 40))) return { error: `import ${i.fileName}: its time-zone confirmation is malformed` }
    } else {
      if (i.platform !== undefined || i.suppliedCommissionCents !== undefined || i.timeZoneConfirmed !== undefined) return { error: `import ${i.fileName}: platform fields without a source file` }
      if (i.variantId != null && i.variantId !== TRADOVATE_VARIANT) return { error: `import ${i.fileName} is a "${String(i.variantId).slice(0, 60)}" report without its source file — it cannot be restored` }
    }
    for (const k of ['rowCount', 'computedGrossCents', 'added', 'alreadyKnown']) if (!isInt(i[k])) return { error: `import ${i.fileName}: ${k} malformed` }
    if (!(isInt(i.reportedGrossCents) || (src && i.reportedGrossCents === null))) return { error: `import ${i.fileName}: reportedGrossCents malformed` }
    if (!isMs(i.firstMs) || !isMs(i.lastMs) || !Array.isArray(i.warnings) || i.warnings.length > 100_000) return { error: `import ${i.fileName}: times or warnings malformed` }
    for (const w of i.warnings) if (!isObj(w) || !(w.line === null || isInt(w.line)) || !isStr(w.message, 1000)) return { error: `import ${i.fileName}: a warning is malformed` }
    importIds.add(i.importId)
    accountOf.set(i.importId, i.accountLabel)
  }
  if (v2 && !v3 && !p.imports.some((i) => i.sourceText !== undefined) && !(Array.isArray(p.replacedReports) && p.replacedReports.length)) return { error: 'a version-2 history must hold at least one import with its source file' }
  if (v4 && !(Array.isArray(p.reportedTrades) && p.reportedTrades.length) && !p.imports.some((i) => i.variantId === 'ninjatrader-executions-v1' && i.sourceText !== undefined) && !(Array.isArray(p.replacedReports) && p.replacedReports.length) && !(Array.isArray(p.identityLinks) && p.identityLinks.length)) return { error: 'a version-4 history must hold a saved Trades report, a NinjaTrader Executions import, a replaced report or an identity link' }
  const idError = identityError(p, v4, importIds)
  if (idError) return { error: idError }
  const uids = new Set()
  for (const l of p.lots) {
    if (!isObj(l) || !uidRe.test(String(l.uid)) || uids.has(l.uid)) return { error: 'a lot record is malformed or repeated' }
    if (!importIds.has(l.importId) || !l.uid.startsWith(accountOf.get(l.importId) + '::') || !isInt(l.line) || l.line < 2 || !isStr(l.text, MAX_ROW_TEXT) || !l.text) return { error: `lot ${l.uid} is malformed` }
    if (!Array.isArray(l.seenIn) || !l.seenIn.length || l.seenIn[0] !== l.importId || !l.seenIn.every((x) => importIds.has(x))) return { error: `lot ${l.uid}: import references malformed` }
    uids.add(l.uid)
  }
  for (const d of p.duplicates) if (!isObj(d) || !uidRe.test(String(d.lotUid)) || !importIds.has(d.importId) || !isStr(d.fileName, 300) || !isInt(d.line) || !isInt(d.firstLine)) return { error: 'a duplicate record is malformed' }
  for (const c of p.conflicts) if (!isObj(c) || !uidRe.test(String(c.lotUid)) || !isStr(c.reason, 500) || !where(c.kept) || !where(c.other)) return { error: 'a conflict record is malformed' }
  for (const [k, v] of Object.entries(p.reviewBaseline)) if (k.length > MAX_TRIP_KEY || !HEX64.test(String(v))) return { error: 'review baseline is malformed' }

  // integrity: the payload must be exactly what was saved. Plain SHA-256 detects truncation, corruption and casual
  // edits — it is NOT authenticity: a deliberate editor can recompute it (docs/cockpit2/HISTORY_ARCHIVE_SPEC.md §5).
  if (sha256Hex(canonical(p)) !== m.payloadSha256) return { error: 'checksum mismatch — the file was changed or damaged after it was saved' }

  // decisions + external: the saved-review validators (same rules, same limits)
  const pkgCheck = parsePackage(JSON.stringify({
    kind: PACKAGE_KIND, version: PACKAGE_VERSION,
    sources: p.imports.map((i) => ({ importId: i.importId, fileName: i.fileName, accountLabel: i.accountLabel, timeZone: i.timeZone })),
    decisions: p.decisions, external: p.external,
  }))
  if (pkgCheck.error) return { error: `ideas / notes / fees: ${pkgCheck.error}` }

  // rebuild lots by re-parsing each import's own rows with the accepted parser
  const state = emptyState()
  const lots = {}
  const lotsByImport = new Map() // grouped once: linear in lots, whatever the number of imports
  for (const l of p.lots) { if (!lotsByImport.has(l.importId)) lotsByImport.set(l.importId, []); lotsByImport.get(l.importId).push(l) }
  for (const imp of p.imports) {
    const owned = (lotsByImport.get(imp.importId) || []).sort((a, b) => a.line - b.line)
    if (!owned.length) continue
    if (!imp.header) return { error: `import ${imp.fileName} has no header line — the archive cannot rebuild its rows` }
    if (imp.sourceText != null) {
      // V2.3: re-read the WHOLE file with the adapter that read it and keep exactly the lots this import first brought in.
      // The save gate holds here too (financial review M2): a format this build only PREVIEWS is never restored into a
      // history, whoever wrote the file — refused whole, nothing replaced.
      const adapter = adapterById(imp.variantId)
      if (!adapter || adapter.platform !== imp.platform) return { error: `import ${imp.fileName} is a "${String(imp.variantId).slice(0, 60)}" report, which this version cannot read — use the version that saved it` }
      if (!canSave(adapter)) return { error: `import ${imp.fileName} is a ${adapter.platformLabel} ${adapter.reportLabel}, which this version can only preview — it cannot be restored into a history` }
      const re = adapter.parse(imp.sourceText, { importId: imp.importId, fileName: imp.fileName, accountLabel: imp.accountLabel, timeZone: imp.timeZone })
      if (!re.ok) return { error: `rows from ${imp.fileName} no longer parse (${re.errors[0] ? re.errors[0].message : 'unknown error'})` }
      // the commissions the export states are re-derived from the file, never taken from the archive as stored (review L1)
      const sc = imp.suppliedCommissionCents
      if (sc && (sc.total !== re.pairedCommissionCents || canonical(sc.byDay) !== canonical(re.commissionByDayCents || {}))) return { error: `the commissions recorded for ${imp.fileName} differ from what its file states` }
      const byUid = new Map(re.lots.map((lot) => [lotUid(lot), lot]))
      for (const stored of owned) {
        const lot = byUid.get(stored.uid)
        if (!lot) return { error: `a row from ${imp.fileName} rebuilds a different lot than recorded` }
        if (lot.source.line !== stored.line || lot.source.text !== stored.text) return { error: `a lot from ${imp.fileName} no longer points at the row recorded for it` }
        lots[stored.uid] = lot
      }
      continue
    }
    const csv = imp.header + '\n' + owned.map((l) => l.text).join('\n') + '\n'
    const parsed = parsePerformanceCsv(csv, { importId: imp.importId, fileName: imp.fileName, accountLabel: imp.accountLabel, timeZone: imp.timeZone })
    if (!parsed.ok) return { error: `rows from ${imp.fileName} no longer parse (${parsed.errors[0] ? parsed.errors[0].message : 'unknown error'})` }
    if (parsed.lots.length !== owned.length) return { error: `rows from ${imp.fileName} do not rebuild one lot each` }
    parsed.lots.forEach((lot, n) => {
      const stored = owned[n]
      lots[stored.uid] = { ...lot, source: { ...lot.source, line: stored.line, text: stored.text } }
    })
    for (const [n, lot] of parsed.lots.entries()) if (lotUid(lot) !== owned[n].uid) return { error: `a row from ${imp.fileName} rebuilds a different lot than recorded` }
  }
  const lotImports = {}
  for (const l of p.lots) lotImports[l.uid] = [...l.seenIn]
  const restoredState = {
    ...state,
    imports: p.imports.map((i) => ({ ...i, warnings: i.warnings.map((w) => ({ ...w })) })),
    lots,
    lotImports,
    duplicates: p.duplicates.map((d) => ({ ...d })),
    conflicts: p.conflicts.map((c) => ({ ...c, kept: { ...c.kept }, other: { ...c.other } })),
    decisions: pkgCheck.pkg.decisions,
    external: pkgCheck.pkg.external,
    ...(p.brokerSummaries && p.brokerSummaries.length ? { brokerSummaries: p.brokerSummaries.map(cleanSummary) } : {}),
    ...(p.feeRates && p.feeRates.length ? { feeRates: p.feeRates.map(cleanFeeRate) } : {}),
    ...(p.platformSummaries && p.platformSummaries.length ? { platformSummaries: p.platformSummaries.map(cleanPlatformSummary) } : {}),
    ...(p.reportedTrades && p.reportedTrades.length ? { reportedTrades: p.reportedTrades.map(cleanReportedTrades) } : {}),
    ...(p.identityLinks && p.identityLinks.length ? { identityLinks: p.identityLinks.map(cleanLink) } : {}),
    ...(p.replacedReports && p.replacedReports.length ? { replacedReports: p.replacedReports.map(cleanKept) } : {}),
  }

  // reconstruction parity: the rebuilt history must reproduce the saved summary EXACTLY — every count, the gross,
  // the accounts and date ranges, the reconciliation result and the trip digest. The manifest is verified, never
  // trusted: what the trader is shown below comes from the rebuilt history.
  const lab = deriveLab(restoredState)
  const recomputed = manifestOf(restoredState, p, lab)
  if (lab.trips.length !== m.counts.trips || Object.keys(lots).length !== m.counts.lots || recomputed.grossCents !== m.grossCents) return { error: 'the rebuilt history does not match the archive summary (trades, lots or gross P&L)' }
  if (recomputed.reconstructionSha256 !== m.reconstructionSha256) return { error: 'the rebuilt trades differ from the trades saved in the archive' }
  // One judgment may differ: a file saved before V2.0's overlap check said "reconciled" about rows that check now refuses. That must not
  // make the history unreadable: it opens as refused, because what the trader is shown is the rebuilt result. Everything else, including
  // any other change to `reconciled`, is still compared exactly.
  const failed = lab.recon.checks.filter((c) => c.status === 'fail')
  const judgedBefore = m.reconciled === true && recomputed.reconciled === false && failed.length === 1 && failed[0].id === 'fill-pairing'
  const { identitySha256: _ignored, ...savedSummary } = m
  const nowSummary = judgedBefore ? { ...recomputed, reconciled: true } : recomputed
  if (canonical(savedSummary) !== canonical(nowSummary)) return { error: 'the archive summary (counts, accounts, dates or reconciliation) does not match its own content' }

  const reviewBaseline = {}
  for (const [k, v] of Object.entries(p.reviewBaseline)) reviewBaseline[k] = v
  return {
    restored: {
      state: restoredState,
      reviewBaseline,
      meta: { archiveId: o.archiveId, revision: o.revision, savedAt: o.savedAt, payloadSha256: m.payloadSha256 },
      manifest: recomputed, // rebuilt from the verified content, never the file's own claims
    },
  }
}

// NinjaTrader identity links + kept replaced reports (version 4 only: buildArchive writes any history that holds them as
// version 4, so a version 2 or 3 file carrying them was not written by this app). -> null | problem
const NT_FILL = (x) => typeof x === 'string' && x.startsWith('ninjatrader:') && NATIVE_ID_RE.test(x.slice(12))
function identityError(p, v4, importIds) {
  const links = p.identityLinks, kept = p.replacedReports
  if ((links !== undefined || kept !== undefined) && !v4) return 'identity links or replaced reports appear in a history saved before they existed'
  if (links !== undefined) {
    if (!Array.isArray(links) || !links.length || links.length > MAX_LIST) return 'identity links are malformed'
    for (const l of links) {
      if (!isObj(l) || !['same', 'distinct'].includes(l.kind) || !isStr(l.accountLabel, 80) || !l.accountLabel || !NT_FILL(l.fillId)) return 'an identity link is malformed'
      if (l.kind === 'same' ? !NT_FILL(l.savedFillId) || l.savedFillId === l.fillId : l.savedFillId !== null) return 'an identity link is malformed'
      if (!HEX64.test(String(l.fingerprint)) || !importIds.has(l.importId) || !isStr(l.at, 40)) return 'an identity link is malformed'
    }
  }
  if (kept !== undefined) {
    if (!Array.isArray(kept) || !kept.length || kept.length > MAX_IMPORTS) return 'replaced reports are malformed'
    const ids = new Set()
    for (const k of kept) {
      if (!isObj(k) || !HEX64.test(String(k.importId)) || ids.has(k.importId) || importIds.has(k.importId)) return 'a replaced report is malformed or repeated'
      if (!isStr(k.fileName, 300) || !isStr(k.accountLabel, 80) || !k.accountLabel || !isStr(k.timeZone, 100) || k.variantId !== 'ninjatrader-executions-v1' || k.platform !== 'ninjatrader') return `replaced report ${String(k.fileName).slice(0, 60)} is malformed`
      if (!isStr(k.sourceText, MAX_SOURCE_TEXT) || !k.sourceText || sha256Hex(k.sourceText) !== k.importId) return `replaced report ${String(k.fileName).slice(0, 60)}: its kept file does not match its id`
      // replacedBy names the import that replaced it — one in this history — or null (that import was removed since)
      if (!(k.replacedBy === null || (HEX64.test(String(k.replacedBy)) && importIds.has(k.replacedBy))) || !isStr(k.replacedAt, 40)) return `replaced report ${String(k.fileName).slice(0, 60)} is malformed`
      ids.add(k.importId)
    }
  }
  return null
}

// Export guard: build -> serialise -> parse -> verify. -> { archive, text } | { error }
export function prepareArchive(state, meta, reviewBaseline) {
  let archive
  try { archive = buildArchive(state, meta, reviewBaseline) } catch (e) { return { error: e.message } }
  const text = serializeArchive(archive)
  const check = parseArchive(text)
  if (check.error) return { error: `the archive did not verify, so it was not saved: ${check.error}` }
  return { archive, text }
}

// What replacing the current session with a restored archive would change (for the replace-or-cancel decision).
export function compareWithSession(current, restored) {
  const cur = current.lots, arc = restored.state.lots
  const onlyInSession = Object.keys(cur).filter((k) => !arc[k]).length
  const onlyInArchive = Object.keys(arc).filter((k) => !cur[k]).length
  const SAME = ['symbol', 'buyFillId', 'sellFillId', 'qty', 'buyPrice', 'sellPrice', 'buyMs', 'sellMs', 'reportedPnlCents']
  const differing = Object.keys(cur).filter((k) => arc[k] && SAME.some((f) => cur[k][f] !== arc[k][f])).length
  return {
    sessionLots: Object.keys(cur).length, archiveLots: Object.keys(arc).length, onlyInSession, onlyInArchive, differing,
    sessionIdeas: Object.keys(current.decisions.ideas).length, archiveIdeas: Object.keys(restored.state.decisions.ideas).length,
  }
}

// Summary of the history currently in the session (for the status panel). PURE.
export function historySummary(state, trips) {
  const accounts = [...new Set(state.imports.map((i) => i.accountLabel))].sort().map((account) => {
    const ts = trips.filter((t) => t.accountLabel === account)
    const days = ts.map((t) => t.tradingDay).sort()
    return { account, trips: ts.length, firstTradeDate: days[0] ?? null, lastTradeDate: days[days.length - 1] ?? null }
  })
  return { accounts, lots: Object.keys(state.lots).length, imports: state.imports.length, trips: trips.length }
}

