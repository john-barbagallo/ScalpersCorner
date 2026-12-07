// V2.3 MULTI-PLATFORM IMPORT — the canonical import record. PURE.
//
// Every platform adapter turns ONE source report into records of this one shape. Nothing downstream (store,
// reconstruction, analytics) gets a second financial engine per platform: adapters only TRANSLATE and LABEL.
//
// A canonical record never forgets where it came from: the platform and report, the file and import identity,
// the original row (line + verbatim text) and a stable fingerprint, the native ids the source gave, the account
// and evaluation it was filed under, and what the source's money figures MEAN (gross, net or unknown). What the
// source cannot prove is written down as an ambiguity, never guessed into a fact.

import { sha256Hex } from '../review/sha256.js'

// How strongly the source proves the trade's executions.
//   execution-paired        the source names both executions (ids) of every matched lot: fills can be rebuilt and a
//                           position path proven (Tradovate Performance: buyFillId / sellFillId)
//   source-reported-trade   the source gives a completed trade (entry/exit, qty, P&L) but NOT the executions behind
//                           it: P&L is the source's; sequencing, flat checks and giveback are NOT supported
//   execution-reconstructed fills from an executions report paired by THIS app (never by guess: only when the
//                           pairing is unique); everything derived carries that label
export const EVIDENCE = Object.freeze({
  EXECUTION_PAIRED: 'execution-paired',
  SOURCE_TRADE: 'source-reported-trade',
  EXECUTION_RECONSTRUCTED: 'execution-reconstructed',
})

// What a money figure in the source means. 'unknown' is a real answer: it is shown, never netted or grossed up.
export const PNL_MEANING = Object.freeze({ GROSS: 'gross', NET: 'net', UNKNOWN: 'unknown' })

// How far an adapter has been checked against REAL exports.
//   validated        parsed and reconciled against an authentic export (named in the adapter)
//   sample-required  built from documentation only: preview allowed, SAVING REFUSED until an authentic,
//                    de-identified export validates it
//   research-only    known report, no parser yet (directory entry only)
//   supported-with-provenance  saveable WITHOUT assuming the source's ids are stable between exports: every saved
//                    fill carries an identity confidence (native-id / fingerprint / manual, import/executionIdentity.js)
//                    and anything the ids and the fingerprint do not both agree on is HELD, never merged or replaced
export const ADAPTER_STATUS = Object.freeze({ VALIDATED: 'validated', SUPPORTED_WITH_PROVENANCE: 'supported-with-provenance', SAMPLE_REQUIRED: 'sample-required', RESEARCH_ONLY: 'research-only' })

// What each evidence level lets the app compute (consumed by the preview and, later, analytics gating).
export const SUPPORTED_METRICS = Object.freeze({
  [EVIDENCE.EXECUTION_PAIRED]: Object.freeze({ pnl: true, sequencing: true, flatChecks: true, giveback: true }),
  [EVIDENCE.EXECUTION_RECONSTRUCTED]: Object.freeze({ pnl: true, sequencing: true, flatChecks: true, giveback: true }),
  [EVIDENCE.SOURCE_TRADE]: Object.freeze({ pnl: true, sequencing: false, flatChecks: false, giveback: false }),
})
export const WITHHELD_REASON = Object.freeze({
  [EVIDENCE.SOURCE_TRADE]: 'This report lists completed trades, not the executions behind them, so the order of fills, flat-to-flat checks and giveback cannot be proven. Those figures are withheld; the P&L the report states is kept.',
})

// A stable fingerprint of one source row: platform + report + the row's own fields (trimmed), never the line
// number or file name (the same row in two overlapping exports must fingerprint the same).
export function rowFingerprint(platform, reportType, fields) {
  return sha256Hex(JSON.stringify([String(platform), String(reportType), (fields || []).map((f) => String(f ?? '').trim())]))
}

// One canonical record. `lot` = the matched-lot shape the Trade Review Lab store already consumes (performance.js),
// so a validated adapter's records feed the existing store unchanged.
//   adapter: { id, platform, reportType, status, evidence, pnlMeaning }
//   meta:    { importId, fileName, accountLabel, timeZone, timeZoneSource ('user-declared' | 'file'), evaluationId? }
export function canonicalFromLot(lot, adapter, meta, extra = {}) {
  const ambiguities = [...(extra.ambiguities || [])]
  if (lot.directionFromIdOrder) ambiguities.push('direction taken from execution-id order (bought and sold in the same second)')
  return Object.freeze({
    schema: 1,
    source: Object.freeze({
      platform: adapter.platform,
      reportType: adapter.reportType,
      adapterId: adapter.id,
      adapterStatus: adapter.status,
      importId: meta.importId ?? null,
      fileName: meta.fileName ?? '',
      line: lot.source ? lot.source.line : null,
      rowText: lot.source ? lot.source.text : '',
      rowFingerprint: extra.rowFingerprint ?? null,
    }),
    nativeIds: Object.freeze({ ...(extra.nativeIds || {}) }),
    account: Object.freeze({ label: lot.accountLabel, evaluationId: meta.evaluationId ?? null }),
    instrument: Object.freeze({ symbol: lot.symbol, root: lot.root }),
    direction: lot.direction,
    qty: lot.qty,
    entryMs: lot.entryMs,
    exitMs: lot.exitMs,
    entryPrice: lot.direction === 'long' ? lot.buyPrice : lot.sellPrice,
    exitPrice: lot.direction === 'long' ? lot.sellPrice : lot.buyPrice,
    computedGrossCents: lot.grossCents,
    reported: Object.freeze({
      pnlCents: lot.reportedPnlCents ?? null,
      pnlMeaning: adapter.pnlMeaning,
      feeCents: extra.reportedFeeCents ?? null,
    }),
    timeZone: Object.freeze({ zone: meta.timeZone ?? null, source: meta.timeZoneSource || 'user-declared' }),
    evidence: adapter.evidence,
    ambiguities: Object.freeze(ambiguities),
  })
}

// Shared validation of a canonical record (every adapter's output passes the same gate).
// -> [] | [problem strings]
export function validateCanonical(r) {
  const p = []
  if (!r || r.schema !== 1) return ['not a canonical import record']
  if (!r.source || !r.source.platform || !r.source.reportType || !r.source.adapterId) p.push('missing source platform / report')
  if (!r.account || !String(r.account.label || '').trim()) p.push('missing account')
  if (!r.instrument || !r.instrument.symbol || !r.instrument.root) p.push('missing instrument')
  if (r.direction !== 'long' && r.direction !== 'short') p.push('direction must be long or short')
  if (!(Number.isSafeInteger(r.qty) && r.qty > 0)) p.push('quantity must be a positive whole number')
  if (!Number.isFinite(r.entryMs) || !Number.isFinite(r.exitMs)) p.push('entry and exit times are required')
  else if (r.exitMs < r.entryMs) p.push('exit is before entry')
  if (!(r.entryPrice > 0) || !(r.exitPrice > 0)) p.push('prices must be positive')
  if (!Number.isSafeInteger(r.computedGrossCents)) p.push('gross must be whole cents')
  if (!Object.values(PNL_MEANING).includes(r.reported && r.reported.pnlMeaning)) p.push('the meaning of the reported P&L must be stated (gross, net or unknown)')
  if (!Object.values(EVIDENCE).includes(r.evidence)) p.push('evidence level missing')
  if (!r.timeZone || !r.timeZone.zone) p.push('time-zone interpretation missing')
  return p
}

// Reported vs computed money, per record, WITHOUT mixing meanings:
//   gross reported  -> must equal the computed gross exactly
//   net reported    -> gross - net = the fees the source implies (shown, never subtracted again)
//   unknown         -> shown side by side, no arithmetic
export function reconcileRecord(r) {
  const rep = r.reported.pnlCents
  if (rep == null) return { kind: 'no-reported-pnl' }
  if (r.reported.pnlMeaning === PNL_MEANING.GROSS) return rep === r.computedGrossCents ? { kind: 'gross-match' } : { kind: 'gross-mismatch', reportedCents: rep, computedCents: r.computedGrossCents }
  if (r.reported.pnlMeaning === PNL_MEANING.NET) {
    const impliedFees = r.computedGrossCents - rep
    const fee = r.reported.feeCents
    if (fee != null && fee !== impliedFees) return { kind: 'net-fee-mismatch', impliedFeeCents: impliedFees, reportedFeeCents: fee }
    return { kind: 'net', impliedFeeCents: impliedFees }
  }
  return { kind: 'unknown-meaning', reportedCents: rep, computedCents: r.computedGrossCents }
}
