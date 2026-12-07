// Journal snapshot PROVENANCE for "Log trade". PURE (no React/network).
//
// Before Cockpit 2.0 a logged trade copied whatever sat in the inputs, including untouched placeholder chart
// readings (close 5005, VWAP 5000, VAH 5012 …), default readiness ratings and a stale ATR state — stored as if
// they were real reads. From provenanceVersion 1 on, every snapshot value says where it came from:
//   'user-entered' — typed by the trader (for the session, where session-scoped),
//   'feed'         — the VIX feed,
//   'broker-live' / 'broker-stale' — the read-only account API,
//   'self-reported' — a count / balance the trader typed while the broker could not supply it,
//   'default'      — an instrument constant (tick size), not a chart reading,
//   'not-entered' / 'not-available' — nothing was known; the value is null, never a placeholder.
//   'invalid'      — (ATR only) a value was typed but is not a usable measurement (0, negative): kept as typed, no state.
//                    From 2026-11-11 within v3 (no version bump — nothing reads atr.state / atr.provenance): a v3 record
//                    written BEFORE then may hold atr.value 0 with state 'LOW' and provenance 'user-entered'.
// A computed read (VWAP zone, profile, CVD, ATR state) is stored only when ALL its inputs were entered.
//
// Historical records are NEVER rewritten. A record without `provenanceVersion` is legacy: its values have
// UNKNOWN provenance (they may be the old placeholders). Readers must treat them that way.

import { atrPairReady, atrInputStatus } from '../session/atrInput.js'
import { sizingSupported } from '../instruments/registry.js'

// 1 = provenance-aware snapshot (Cockpit 2.0, never deployed); 2 = also the record-level verdict and size fields below;
// 3 = also the sizing account (balanceAccount*): the balance is ONE named account's. A v1/v2 record's broker balance
// may be the SUM of several accounts (account unknown) — readers must not treat it as one account's balance.
export const PROVENANCE_VERSION = 3

export const READ_FIELDS = ['close', 'vwap', 'sigma', 'poc', 'vah', 'val', 'tickSize', 'cvdPriceChange', 'cvdChange', 'cvdSwing']
// the raw inputs each computed read needs (computeCockpitReads)
export const READ_INPUTS = {
  vwapZone: ['close', 'vwap', 'sigma'],
  profile: ['close', 'poc', 'vah', 'val'],
  cvd: ['cvdPriceChange', 'cvdChange', 'cvdSwing'],
}
export const DEFAULT_TICK_SIZE = 0.25

export const isEntered = (v) => v !== '' && v != null && Number.isFinite(Number(v))

// Which computed reads have every input entered.
export function readsAvailability(raw) {
  const has = (k) => isEntered(raw && raw[k])
  return {
    vwapZone: READ_INPUTS.vwapZone.every(has) && Number(raw.sigma) > 0,
    profile: READ_INPUTS.profile.every(has),
    cvd: READ_INPUTS.cvd.every(has),
  }
}

const brokerProvenance = (r) => {
  if (!r) return 'not-available'
  if (r.source === 'override') return 'self-reported'
  if (r.source === 'live') return r.status === 'stale' ? 'broker-stale' : 'broker-live'
  return 'not-available'
}

// Build the inputsSnapshot stored with a Log-trade journal entry.
//   readsRaw: market-reads entries ('' = not entered); tickSizeEdited: whether the trader changed the tick size
//   readiness: { focus, stress, sleep } (null = not entered); vix: { bucket, source: 'user'|'feed'|null }
//   atr / atrBaseline: numbers or null; atrState: the engine's ATR state (only kept when both ATR inputs exist)
//   sizing / tradeCount / dayLosses: the resolver results actually used; check: sessionCheck() output
export function buildInputsSnapshot({ ctx, readsRaw, tickSizeEdited = false, reads, readiness, vix, atr, atrBaseline, atrState, sizing, tradeCount, dayLosses, check, timeET, tradeDate }) {
  const raw = {}
  const readsProvenance = {}
  for (const k of READ_FIELDS) {
    const v = readsRaw ? readsRaw[k] : undefined
    raw[k] = isEntered(v) ? Number(v) : null
    readsProvenance[k] = raw[k] == null ? 'not-entered' : k === 'tickSize' && !tickSizeEdited ? 'default' : 'user-entered'
  }
  const avail = readsAvailability(readsRaw || {})
  // the ATR state is stored only when BOTH inputs are usable measurements (finite, above 0 — session/atrInput.js). A
  // typed 0 / negative value is kept as typed in `value` / `baseline`, labelled 'invalid', with no state.
  const atrReady = atrPairReady(atr, atrBaseline)
  const atrTyped = isEntered(atr) || isEntered(atrBaseline)
  const atrBad = [atr, atrBaseline].some((v) => atrInputStatus(v) === 'invalid')
  const fullReadiness = readiness && ['focus', 'stress', 'sleep'].every((k) => isEntered(readiness[k]))

  return {
    provenanceVersion: PROVENANCE_VERSION,
    tradeDate: tradeDate ?? null,
    timeET,
    instrument: ctx.instrument,
    atrPoints: ctx.atrPoints,
    eveningWindowEnabled: !!ctx.eveningWindowEnabled, // SW-2 field; always false under SW-3 (no Evening window)
    windowPolicy: ctx.windowPolicy ?? null, // the session-window policy this verdict was made under (SW-3 from 2026-10-21)
    // a full readiness object only when all three were rated for this session (calibration buckets null as n/a)
    readiness: fullReadiness ? { focus: Number(readiness.focus), stress: Number(readiness.stress), sleep: Number(readiness.sleep) } : null,
    readinessEntered: {
      focus: isEntered(readiness?.focus) ? Number(readiness.focus) : null,
      stress: isEntered(readiness?.stress) ? Number(readiness.stress) : null,
      sleep: isEntered(readiness?.sleep) ? Number(readiness.sleep) : null,
    },
    regimeSignals: { vixBucket: vix && vix.bucket ? vix.bucket : null },
    vixSource: vix && vix.bucket ? (vix.source === 'user' ? 'user-entered' : 'feed') : 'not-entered',
    atr: {
      value: isEntered(atr) ? Number(atr) : null,
      baseline: isEntered(atrBaseline) ? Number(atrBaseline) : null,
      state: atrReady ? atrState : null,
      provenance: atrReady ? 'user-entered' : atrTyped && atrBad ? 'invalid' : 'not-entered',
    },
    readsRaw: raw,
    readsProvenance,
    computedReads: {
      vwapZone: avail.vwapZone ? reads.vwapZone : null,
      profileLoc: avail.profile ? reads.profileLoc : null,
      atLevel: avail.profile ? reads.atLevel : null,
      cvd: avail.cvd ? reads.cvd : null,
      atrState: atrReady ? atrState : null,
    },
    balance: sizing ? sizing.balance : null, balanceSource: sizing ? sizing.source : null, balanceStatus: sizing ? sizing.status : null,
    balanceProvenance: sizing && sizing.status !== 'suspended' ? brokerProvenance(sizing) : 'not-available',
    // a balance the resolver refused for sizing (negative / $0 / unreadable): why, and the refused figure
    balanceInvalid: sizing && sizing.status === 'invalid' ? sizing.invalid ?? 'non-finite' : null,
    balanceRejected: sizing && sizing.status === 'invalid' ? sizing.rejected ?? null : null,
    // ACCOUNT ISOLATION: which ONE broker account the balance belongs to ('auto' = the only active account,
    // 'chosen' = picked for this session), or why none was identified. Never a sum across accounts.
    balanceAccountId: sizing && sizing.account ? sizing.account.id ?? null : null,
    balanceAccountName: sizing && sizing.account ? sizing.account.name ?? null : null,
    balanceAccountSelection: sizing && sizing.account ? sizing.account.selection ?? null : null,
    balanceAccountProblem: sizing ? sizing.accountProblem ?? null : null,
    balanceAccountCount: sizing && Number.isInteger(sizing.accountCount) ? sizing.accountCount : null,
    // 'broker-account' (the named account above) | 'manual-only' (a typed balance tied to NO account: none active,
    // or the broker not connected — never an archived account; recorded even when that typed figure was refused as
    // invalid, with balanceStatus 'invalid') | null (no account identified and nothing typed)
    balanceAccountContext: sizing ? sizing.accountContext ?? null : null,
    balanceManualOnlyReason: sizing ? sizing.manualOnlyReason ?? null : null,
    tradeCount: tradeCount ? tradeCount.count : null, tradeCountSource: tradeCount ? tradeCount.source : null, tradeCountStatus: tradeCount ? tradeCount.status : null,
    tradeCountProvenance: brokerProvenance(tradeCount),
    dayLosses: dayLosses ? dayLosses.count : null, dayLossesSource: dayLosses ? dayLosses.source : null, dayLossesStatus: dayLosses ? dayLosses.status : null,
    dayLossesProvenance: brokerProvenance(dayLosses),
    sessionCheck: check ? { state: check.state, gates: Object.fromEntries(Object.entries(check.gates).map(([k, g]) => [k, g.state])) } : null,
    // The engine's gates ignore inputs that were not entered (an unrated readiness factor or unset VIX does not fail a
    // gate), so the record's verdict is the Session Check (top-level sessionCheckState); the engine's raw output is
    // kept only under engineDiagnostic (journalRecordFields below).
    checkBasis: 'sessionCheckState is the verdict; engineDiagnostic holds the raw engine gates, which ignore missing inputs (diagnostic only)',
  }
}

// Read-side helper for journal views / analytics: is this record's snapshot provenance-aware?
export const hasProvenance = (entry) => Boolean(entry && entry.inputsSnapshot && entry.inputsSnapshot.provenanceVersion >= 1)

// ---- Record-level verdict and size (provenanceVersion 2, journal-consistency repair) ----------------------------
// A logged trade's verdict is the Session Check state. The engine's raw GO/NO-GO, gate states and size are kept ONLY
// under `engineDiagnostic`, labelled as diagnostic: top-level `goNoGo` / `gatesState` are null on these records, so
// no reader can mistake the engine's "GO" on missing inputs for a completed check. A size the cockpit could not
// suggest (no ATR, or no balance) is stored as not available with its reason, never as 0 contracts.
// Legacy records (no provenanceVersion) and v1 records are never rewritten; the read helpers handle both.

export const ENGINE_DIAGNOSTIC_BASIS = 'diagnostic only: the engine gates ignore inputs that were not entered; sessionCheckState is the verdict'
const SIZE_LABEL = 'suggestion — confirm before entry'

// The size as recorded: available only when an ATR (stop width) and a balance were known for this session.
export function sizeRecord(snapshot, engineSize) {
  const z = engineSize || {}
  // V3.2: a contract the size suggestion does not cover (anything but ES / MES) — no size, whatever the ATR (contractRisk.js)
  if (snapshot && snapshot.instrument != null && !sizingSupported(snapshot.instrument)) return { available: false, reason: 'instrument-not-sized', stopPts: null, contracts: null }
  if (!snapshot || !snapshot.atr || snapshot.atr.value == null) {
    return { available: false, reason: 'atr-not-entered', stopPts: null, contracts: null }
  }
  // an ATR of 0 (or below one tick) rounds to no stop width: the live card asks for an ATR, so no size was suggested
  if (!(Number(z.stopPts) > 0)) return { available: false, reason: 'no-stop-width', stopPts: null, contracts: null }
  // a balance refused for sizing (negative, $0 or unreadable — account/balance.js), or any stored balance that is
  // not above 0: no contract count, never a negative or zero "suggestion"
  if (snapshot.balanceStatus === 'invalid' || (isEntered(snapshot.balance) && !(Number(snapshot.balance) > 0))) {
    return { available: false, reason: 'balance-invalid', stopPts: z.stopPts, contracts: null }
  }
  // several active broker accounts and none (or a vanished one) chosen: no size until ONE account is identified
  if (snapshot.balanceAccountProblem === 'needs-selection') return { available: false, reason: 'account-not-selected', stopPts: z.stopPts, contracts: null }
  if (snapshot.balanceAccountProblem === 'not-found') return { available: false, reason: 'account-not-found', stopPts: z.stopPts, contracts: null }
  // no balance known: the stop width is real (it comes from the ATR); the contract count is not
  if (snapshot.balanceProvenance === 'not-available' || !isEntered(snapshot.balance)) {
    return { available: false, reason: 'balance-not-available', stopPts: z.stopPts, contracts: null }
  }
  return { available: true, reason: null, stopPts: z.stopPts ?? null, contracts: z.contracts ?? null, label: z.label || SIZE_LABEL }
}

// The top-level fields of a provenance-aware record (spread over the §7 shape by makeTradeDoc).
export function journalRecordFields(snapshot, result) {
  const r = result || {}
  return {
    sessionCheckState: snapshot && snapshot.sessionCheck ? snapshot.sessionCheck.state : 'not-recorded',
    goNoGo: null,
    gatesState: null,
    sizeSuggestion: sizeRecord(snapshot, r.sizeSuggestion),
    engineDiagnostic: {
      basis: ENGINE_DIAGNOSTIC_BASIS,
      goNoGo: r.goNoGo ?? null,
      gatesState: r.gates ?? null,
      sizeSuggestion: { stopPts: r.sizeSuggestion?.stopPts ?? null, contracts: r.sizeSuggestion?.contracts ?? null },
    },
  }
}

const NO_SIZE_LABEL = {
  'instrument-not-sized': 'no size · contract not covered by the size suggestion (ES / MES only)',
  'atr-not-entered': 'no size · ATR not entered',
  'no-stop-width': 'no size · ATR gives no stop width',
  'balance-not-available': 'no size · balance not available',
  'balance-invalid': 'no size · balance not usable (negative, $0 or unreadable)',
  'account-not-selected': 'no size · account not chosen',
  'account-not-found': 'no size · chosen account not found',
}
const CHECK_LABEL = { complete: 'checks complete', incomplete: 'checks incomplete', failed: 'checks failed', 'not-recorded': 'checks not recorded' }

// What a journal view shows as a record's verdict. Provenance-aware records: the Session Check state (v2 top level,
// v1 snapshot). Legacy records: their historical engine verdict, unchanged.
export function journalVerdict(entry) {
  if (hasProvenance(entry)) {
    const state = entry.sessionCheckState || (entry.inputsSnapshot.sessionCheck && entry.inputsSnapshot.sessionCheck.state) || 'not-recorded'
    return { kind: 'check', state, label: CHECK_LABEL[state] || 'checks not recorded' }
  }
  const g = (entry && entry.goNoGo) || ''
  return { kind: 'legacy', state: g, label: g }
}

// What a journal view shows as a record's size. Provenance-aware records with no ATR or no balance read "no size";
// legacy records keep their stored count exactly as before.
export function journalSize(entry) {
  const z = (entry && entry.sizeSuggestion) || {}
  if (hasProvenance(entry)) {
    // a stored "not available" is shown as stored; anything else (v1 records, or a record stored as available) is
    // re-derived from its snapshot, so a stored count on a balance of 0 or below can never read as a size
    const r = z.available === false ? z : sizeRecord(entry.inputsSnapshot, z)
    if (!r.available) return { available: false, label: NO_SIZE_LABEL[r.reason] || 'no size' }
    return { available: true, label: `${r.contracts ?? 0}c` }
  }
  return { available: true, label: `${z.contracts ?? 0}c` }
}
