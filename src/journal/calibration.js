// Calibration analytics over the journal (+ shadow-ledger graded calls). Post-program realignment: the
// legacy "by grade" (strategy-scanner) dimension is retired; analytics are now bucketed BY FREE-TEXT SETUP
// TAG (the owner's own vocabulary; empty → uncategorized), fed by the journal (real, recorded outcomes) and —
// when graded — the Shadow Ledger (paper exam). Readiness and rule-adherence dimensions stay (discipline).
//
// READ-ONLY. This layer INFORMS; it never tunes anything. Sample-size honesty is the whole point: below
// MIN_SAMPLE a bucket is flagged "building" and its numbers are never presented as a real edge. Reps before
// judgment. PURE. No React. Reuses the frozen `readinessGate` so the readiness split matches the engine.

import { readinessGate } from '../engine/gates.js'
import { setupTagLabel, normalizeTag } from '../shadow/schema.js'
import { isCountableCsv } from './csvConfirmState.js'
import { isCsvSourceValue } from './csvSources.js'
import { outcomeSign } from './outcomeSign.js'
import { setupFoldKey } from './setupKey.js'

// Empty/blank tags are not dropped — they group here so an untagged-but-graded trade is still visible.
export const UNCATEGORIZED = 'uncategorized'
const tagKey = (t) => normalizeTag(t) || UNCATEGORIZED

// Below this N a bucket is NOT trustworthy — show the count, flag it "building", never present it as edge.
export const MIN_SAMPLE = 20

// A journal trade counts only once its outcome is recorded (a logged setup with no outcome is not a result).
export function gradedTrades(entries = []) {
  return (entries || []).filter((e) => e && e.outcomeRecorded && e.outcome)
}

// BROKER PROVENANCE. A record imported from the account API (a paired round trip, or an early single fill) is
// trusted for calibration only when the server attributed it to ONE account: accountId set and attribution
// 'order-join' or 'fill' (functions/tradovate-core.js). Everything else is UNVERIFIED and stays out of the trusted
// numbers: 'legacy-unchecked' (the older server, which pairs across accounts and contracts), 'unverified' (may be
// mis-paired), 'unattributed', and records with NO attribution at all (written before the field existed). An
// allowlist, so an unknown value fails closed. The records themselves are never changed or deleted — they stay in
// the Journal, labelled. Trades the trader logged by hand ("Log trade") are not broker records and are unaffected.
const BROKER_SOURCES = new Set(['tradovate-roundtrip', 'tradovate-fill'])
const VERIFIED_ATTRIBUTIONS = new Set(['order-join', 'fill'])
// a real broker account id: a finite number, or a string of digits ('' / booleans / objects are not an account)
const isAccountId = (id) => (typeof id === 'number' ? Number.isFinite(id) : typeof id === 'string' && /^\d+$/.test(id))
export const isBrokerRecord = (e) => !!e && BROKER_SOURCES.has(e.source)
export const isUnverifiedBroker = (e) =>
  isBrokerRecord(e) && !(isAccountId(e.accountId) && VERIFIED_ATTRIBUTIONS.has(e.attribution))

// Why an unverified broker record is not trusted, in plain words (Journal label and details).
export function unverifiedReason(e) {
  if (!isUnverifiedBroker(e)) return null
  const a = e.attribution
  if (!a || a === 'legacy-unchecked') return 'older broker server: it pairs fills across accounts and contracts'
  if (a === 'unverified') return 'the broker server flagged this trip as possibly mis-paired'
  return 'the broker server could not tie this trade to one account'
}

// CSV round trips (source 'tradovate-csv', added from the Trade Review Lab on the trader's confirm) carry an account
// LABEL the trader typed, never a broker-verified account. V1.1 (owner/review direction 2026-10-30): a CSV round trip the
// owner CONFIRMED in the Journal (stop, fees, rules answer — journal/csvConfirm.js) counts, like a manual trade, with
// its provenance shown ("CSV · confirmed by you"). Every other CSV state FAILS CLOSED (journal/csvConfirmState.js): kept
// out of calibration and the charts, listed separately (csvExcluded), never changed.
export const isCsvRecord = (e) => !!e && isCsvSourceValue(e.source)

// The records calibration and the charts may use, and the records left out (for the coverage notes).
export function trustedEntries(entries = []) {
  const trusted = [], unverified = [], csvExcluded = []
  for (const e of entries || []) {
    if (!e) continue
    if (isUnverifiedBroker(e)) unverified.push(e)
    else if (isCsvRecord(e) && !isCountableCsv(e, entries)) csvExcluded.push(e) // confirmed, and not a possible double count
    else trusted.push(e)
  }
  return { trusted, unverified, csvExcluded }
}

// A stored value counts as a number only under the SAME rule the journal save uses (journal/outcome.js optionalNumber):
// a finite number, or a plain decimal string. Blank / whitespace-only strings, booleans, arrays, hex and the like are
// MISSING — never 0 — while a genuine 0 is 0. (Kept local: this module is in the Trade Review Lab's import graph,
// which is pinned by src/test/review-privacy.test.js; the rule is the same — see the parity test.)
const DECIMAL = /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i
export const strictNumber = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v !== 'string' || !DECIMAL.test(v)) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const num = (v) => strictNumber(v) ?? 0 // used only on values already checked with present()
const rOf = (e) => num(e?.outcome?.resultR)
const pnlOf = (e) => num(e?.outcome?.pnl)
// a real number, incl. 0; excludes null / '' / whitespace / booleans / undefined / NaN
const present = (v) => strictNumber(v) != null

// Stats over a raw array of R values (R is the honest cross-source unit — real and paper both in R).
export function statsFromR(rs = []) {
  const n = rs.length
  if (n === 0) return { n: 0, wins: 0, losses: 0, winRate: null, avgR: null, expectancyUsd: null, enough: false }
  const wins = rs.filter((r) => r > 0).length
  const losses = rs.filter((r) => r < 0).length
  const avgR = rs.reduce((a, r) => a + r, 0) / n
  return { n, wins, losses, winRate: wins / n, avgR, expectancyUsd: null, enough: n >= MIN_SAMPLE }
}

// Core stat block for recorded journal trades (adds the $ expectancy on top of the R stats). A trade with NO R
// (missing — e.g. a round trip without an inferable stop) is left out of the R stats, never counted as 0R; a trade
// with no P&L is left out of the $ expectancy. A genuine 0R / $0 counts. With every value present this is exactly
// the previous computation.
export function stats(trades = []) {
  const withR = trades.filter((e) => present(e?.outcome?.resultR))
  // SC-014 (D1 = A): a win or loss is the recorded P&L's sign, else R's (outcomeSign.js); avgR stays the mean of the Rs
  const signs = withR.map((e) => outcomeSign({ pnl: strictNumber(e?.outcome?.pnl), r: rOf(e) }))
  const wins = signs.filter((x) => x.sign > 0).length, losses = signs.filter((x) => x.sign < 0).length
  const base = { ...statsFromR(withR.map(rOf)), ...(withR.length ? { wins, losses, winRate: wins / withR.length } : {}), signFromR: signs.filter((x) => x.from === 'r').length }
  const withPnl = trades.filter((e) => present(e?.outcome?.pnl))
  const expectancyUsd = withPnl.length ? withPnl.map(pnlOf).reduce((a, p) => a + p, 0) / withPnl.length : null
  return { ...base, expectancyUsd, nUsd: withPnl.length } // n counts trades with an R; nUsd those with a P&L
}

// READ-ONLY audit: imported round trips whose stored 0R looks like the old save defect (a blank R saved as a
// "manual" 0R) rather than a real scratch trade — no stop was inferred at import, yet a manual 0R is stored. Some
// may be genuine; they are listed for the trader to check and NEVER changed automatically.
export function suspectFabricatedZeroR(entries = []) {
  return (entries || []).filter((e) => e && e.source === 'tradovate-roundtrip' && e.outcomeRecorded && e.outcome
    && present(e.outcome.resultR) && Number(e.outcome.resultR) === 0 // `present` = the save rule: a blank / whitespace / boolean R is missing, not a 0R
    && e.outcome.rSource === 'manual' && !(e.roundTrip && e.roundTrip.proposedR != null))
}

// BY PLAYBOOK TAG (free text). Buckets are the DISTINCT tag strings actually present in the data — journal
// entries carrying that setupTag (real) + Shadow-Ledger graded calls with it (paper) — rather than a fixed
// list, so the owner's own vocabulary drives the rows. Empty tags group under `uncategorized` (never dropped).
// Both sources count toward the tag's N, in R. $ expectancy is omitted (mixing real $ and paper R is
// meaningless — R is the honest cross-source unit).
export function byPlaybookTag(journalEntries, shadowGraded = []) {
  const jt = gradedTrades(journalEntries)
  const sg = (shadowGraded || []).filter(Boolean)
  // require a finite resultR — a round-trip logged without an inferable stop (R left blank/null) records its
  // $ P&L but is excluded from the R stats (never counted as 0).
  const hasR = present // real number, incl. 0; a blank / whitespace / boolean R is missing

  // every tag key that appears among GRADED reps — a tag with only blank-R reps still gets a (zero-N) row so
  // it stays visible rather than silently vanishing.
  // SC-035: grouped by ONE fold (setupKey.js: case and inner spaces ignored); the first spelling seen names the bucket
  const foldOf = (t) => { const k = tagKey(t); return k === UNCATEGORIZED ? UNCATEGORIZED : setupFoldKey(k) }
  const keys = new Map()
  for (const t of [...jt.map((e) => e.setupTag), ...sg.map((c) => c.setupTag)]) if (!keys.has(foldOf(t))) keys.set(foldOf(t), tagKey(t))

  const rows = [...keys].map(([fold, key]) => {
    const jE = jt.filter((e) => foldOf(e.setupTag) === fold && hasR(e?.outcome?.resultR)), jR = jE.map(rOf)
    const sR = sg.filter((c) => foldOf(c.setupTag) === fold && hasR(c.netR)).map((c) => num(c.netR))
    // SC-014 (D1 = A): a journal trade wins or loses by its recorded P&L, else its R; a paper call has only its R (net of
    // the frozen costs). avgR stays the mean of every R.
    const signs = [...jE.map((e) => outcomeSign({ pnl: strictNumber(e?.outcome?.pnl), r: rOf(e) }).sign), ...sR.map((r) => Math.sign(r))]
    const all = statsFromR([...jR, ...sR]), wins = signs.filter((x) => x > 0).length, losses = signs.filter((x) => x < 0).length
    return { bucket: setupTagLabel(key), tag: key, jN: jR.length, sN: sR.length, ...all, ...(all.n ? { wins, losses, winRate: wins / all.n } : {}) }
  })
  // most-used first; uncategorized sinks to the bottom; ties broken by name for a stable render order.
  return rows.sort(
    (a, b) =>
      (a.tag === UNCATEGORIZED) - (b.tag === UNCATEGORIZED) || b.n - a.n || a.tag.localeCompare(b.tag),
  )
}

// Readiness vs outcome — split by the FROZEN readiness gate (worst-of floor) on each journal snapshot.
export function byReadiness(entries) {
  const trades = gradedTrades(entries)
  const ok = [], low = [], unknown = []
  for (const e of trades) {
    const readiness = e?.inputsSnapshot?.readiness
    if (!readiness) { unknown.push(e); continue }
    let pass
    try { pass = readinessGate(readiness).pass } catch { pass = null }
    if (pass === true) ok.push(e)
    else if (pass === false) low.push(e)
    else unknown.push(e)
  }
  const rows = [
    { bucket: 'Readiness OK', ...stats(ok) },
    { bucket: 'Readiness low', ...stats(low) },
  ]
  if (unknown.length) rows.push({ bucket: 'Readiness n/a', ...stats(unknown) })
  return rows
}

// Rule-adherence vs outcome — did following the rules actually pay?
export function byAdherence(entries) {
  const trades = gradedTrades(entries)
  const yes = trades.filter((e) => e?.outcome?.ruleAdherence === true)
  const no = trades.filter((e) => e?.outcome?.ruleAdherence === false)
  return [
    { bucket: 'Followed rules', ...stats(yes) },
    { bucket: 'Broke rules', ...stats(no) },
  ]
}

// One call for the UI: every view + the honest totals. `shadowGraded` = [{ setupTag, netR }] from the ledger.
// Every figure is computed from the TRUSTED records only (trustedEntries); the unverified broker records are counted
// separately (`unverified`) so the panel can say what was left out. The Shadow Ledger is not broker data.
export function calibrationSummary(entries, shadowGraded = []) {
  const { trusted, unverified, csvExcluded } = trustedEntries(entries)
  const graded = gradedTrades(trusted)
  return {
    totalLogged: trusted.length,
    totalGraded: graded.length,
    pending: trusted.length - graded.length,
    unverified: { logged: unverified.length, graded: gradedTrades(unverified).length },
    csvExcluded: { logged: csvExcluded.length, graded: gradedTrades(csvExcluded).length },
    minSample: MIN_SAMPLE,
    byPlaybookTag: byPlaybookTag(trusted, shadowGraded),
    byReadiness: byReadiness(trusted),
    byAdherence: byAdherence(trusted),
  }
}

export default calibrationSummary
