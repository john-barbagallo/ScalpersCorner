// SESSION DECLARATION — the owner's explicit end-of-session statement for ONE ES trade date (Session Management & Risk
// Intelligence V1; the reviewer / owner decision 2026-10-27). PURE: no React, no network, no storage.
//
// What it is: "these are ALL my trades for trade date D, across every account" — the trade count, the losing-trade count
// and (optionally) the money, confirmed by the owner. It is the only thing that may call a session COMPLETE.
//
// Rules (review decision 2026-10-27):
//   1. A session is never complete because a CSV exists — only an explicit confirmation (`confirmAll`) completes it.
//   2. A Performance CSV may PREFILL the trade count and the gross P&L, each labelled 'csv' until the owner changes it.
//   3. The CSV evidence is kept SEPARATELY from the declared figures (csvEvidenceOf) and stored beside them.
//   4. Discrepancies (session/sessionReconcile.js) are shown and stored with the confirmation.
//   5. A provisional CSV day prefills NOTHING (attribution uncertain): the owner types every number. A day whose trades
//      the files alone cannot prove complete ('unproven': its first / last trades — every trade of a one-day
//      end-of-session export) IS prefilled, with that caution shown beside it.
//      V1.8 (owner / the reviewer 2026-11-03, CSV-first): a day with SEVERAL account labels is prefilled too — the figures are the
//      sum of each label's own reconstructed round trips (never merged or reassigned; the same fills under two labels are
//      a conflict that withholds every figure) — and the labels included are listed. The CSV still cannot prove that no
//      OTHER account traded: only the owner's "all my trades, every account" confirmation says that.
//   6. Gross is never net. The CSV's losing-trade count is a count BEFORE fees: a MINIMUM of the losing trades after
//      commission (a fee can turn a gross winner or a break-even into a loss). V1.8: it IS prefilled — labelled 'csv-min'
//      ("from CSV · before fees") and not accepted as the after-commission count until the owner confirms or corrects it
//      (validateDeclaration), never stored as if it were exact. It is labelled exact ('csv') only when it provably is:
//      every settled round trip lost before fees (fees only add to a loss), or the day's fees are known to be $0.
//      Per-trade fees are not in a Performance CSV (only a day total the owner types), so they are never allocated.
//   7. Nothing here touches the live Session Check counts or any gate: a declaration is review evidence only.
//
// Money is held in whole cents (integers). A missing amount is null — never $0.

import { ROOTS, INSTRUMENTS } from '../instruments/registry.js'

export const SESSION_SOURCE = 'session-declaration'
export const SESSION_VERSION = 1
export const DECLARATION_LIMITS = Object.freeze({ maxTrades: 200, maxAbsCents: 100_000_000_00, note: 500 })
// The saved plan's instrument: a LABEL only (no arithmetic reads it) — any root of the instrument registry, in the
// registry's display order (derived, never hand-copied). firestore.rules validPlan lists the same 16 roots: the two lists
// change together (docs/cockpit2/SESSION_PLAN_INSTRUMENTS.md; a unit test pins the rules enum to ROOTS).
// LEGACY_PLAN_INSTRUMENTS: the two roots the rules accepted before that change (ruleset 9a7263a6) — used only to explain
// a refused save of a newer root while older rules are still live.
export const PLAN_INSTRUMENTS = ROOTS
export const LEGACY_PLAN_INSTRUMENTS = Object.freeze(['MES', 'ES'])
// 'MNQ' -> 'MNQ — Micro E-mini Nasdaq-100'; an unknown stored value is shown as stored (never guessed, never a crash)
export function planInstrumentLabel(root) {
  if (root == null || root === '') return ''
  const spec = typeof root === 'string' && Object.prototype.hasOwnProperty.call(INSTRUMENTS, root) ? INSTRUMENTS[root] : null
  return spec ? `${root} — ${spec.name}` : String(root)
}
export const isPlanInstrument = (v) => typeof v === 'string' && PLAN_INSTRUMENTS.includes(v)
// the selector's options, grouped by market (registry family) in registry order: [{ family, label, roots: [{ value, label }] }]
export function planInstrumentGroups() {
  const groups = []
  for (const r of PLAN_INSTRUMENTS) {
    const spec = INSTRUMENTS[r]
    let g = groups.find((x) => x.family === spec.family)
    if (!g) groups.push((g = { family: spec.family, label: spec.familyName, roots: [] }))
    g.roots.push({ value: r, label: planInstrumentLabel(r) })
  }
  return groups
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
export const isTradeDate = (d) => typeof d === 'string' && DAY.test(d) && Number.isFinite(Date.parse(d + 'T00:00:00Z'))
const isCount = (v) => Number.isSafeInteger(v) && v >= 0
const isCents = (v) => Number.isSafeInteger(v) && Math.abs(v) <= DECLARATION_LIMITS.maxAbsCents

// '$1,234.50' / '-12' / '0.5' -> cents (integer) | null (blank) | NaN (unreadable, more than 2 decimals, too large)
export function parseUsd(text) {
  if (text == null) return null
  const raw = String(text).trim().replace(/\s/g, '').replace(/^([-+]?)\$/, '$1').replace(/^\$([-+])/, '$1')
  if (raw === '') return null
  // thousands separators only in their real places (1,234,567.89); '1,2,3' is unreadable, not 123
  if (raw.includes(',') && !/^[-+]?\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(raw)) return NaN
  const s = raw.replace(/,/g, '')
  const m = /^([-+]?)(\d{1,10})(?:\.(\d{1,2}))?$/.exec(s) || /^([-+]?)()\.(\d{1,2})$/.exec(s)
  if (!m) return NaN
  const cents = Number(m[2] || '0') * 100 + Number((m[3] || '').padEnd(2, '0') || '0')
  const v = m[1] === '-' ? -cents : cents
  return isCents(v) ? v || 0 : NaN // never -0
}
// cents -> '1234.50' for a form field (no sign for 0, '-' for negatives)
export const centsToField = (c) => (c == null ? '' : (c < 0 ? '-' : '') + (Math.abs(c) / 100).toFixed(2))
export const parseCount = (text) => {
  const s = text == null ? '' : String(text).trim()
  if (s === '') return null
  return /^\d{1,4}$/.test(s) ? Number(s) : NaN
}

// The CSV's per-trade-date figures (labBridge day counts) as stored EVIDENCE — never as the declaration.
// row: { trades, losersGross, provisional, accounts, breakEvenGross?, unproven?, feesEntered?, winnersGross?, grossCents? }
export function csvEvidenceOf(row) {
  if (!row || !isCount(row.trades)) return null
  const opt = (v) => (isCount(v) ? v : null)
  return {
    trades: row.trades,
    losersMin: opt(row.losersGross), // before fees: a minimum of the net losing trades
    winnersGross: opt(row.winnersGross),
    breakEvenGross: opt(row.breakEvenGross),
    grossCents: isCents(row.grossCents) ? row.grossCents : null, // before fees — never net
    provisional: opt(row.provisional) || 0,
    accounts: opt(row.accounts) || 0,
    unproven: opt(row.unproven) || 0,
    feesEntered: row.feesEntered === 1 ? true : row.feesEntered === 0 ? false : null,
  }
}

// Why a CSV day cannot be used to prefill or compare (attribution uncertain, review rule 5) — or null when it can.
export function csvUncertainty(ev) {
  if (!ev) return null
  if (ev.provisional > 0) return 'provisional'
  return null // V1.8: several account labels no longer block (rule 5) — they are listed instead
}

// The losing-trade count the CSV proves for the declaration's "after commission" field (rule 6), or null.
// -> { count, exact, why: 'all-lost' | 'no-fees' | 'before-fees' }
export function csvLosses(ev, { feesCents = null } = {}) {
  if (!ev || ev.losersMin == null || csvUncertainty(ev)) return null
  if (ev.trades > 0 && ev.losersMin === ev.trades) return { count: ev.losersMin, exact: true, why: 'all-lost' }
  if (feesCents === 0) return { count: ev.losersMin, exact: true, why: 'no-fees' }
  return { count: ev.losersMin, exact: false, why: 'before-fees' }
}
// A caution that does NOT block the prefill: trips the imported files alone do not prove complete (a position open
// before the export range, or a runner still open at download, cannot be seen in a Performance CSV).
export const csvCaution = (ev) => (ev && ev.unproven > 0 ? 'unproven' : null)
export const UNCERTAINTY_TEXT = {
  provisional: 'the CSV still holds provisional round trips (not settled)',
  accounts: 'the CSV covers more than one account',
  unproven: 'the CSV alone cannot prove its first and last trades complete (a position open before the export, or a runner still open when it was downloaded, does not show in a Performance CSV)',
}

export const FORM_FIELDS = ['trades', 'losses', 'gross', 'fees', 'net']

// An empty declaration form. sources: where each field's current text came from: 'csv' (prefilled) | 'you' | 'saved'.
export function emptyDeclarationForm() {
  return { trades: '', losses: '', gross: '', fees: '', net: '', confirmAll: false, sources: {} }
}

// 2026-11-12 FEES FOR THE DECLARATION (one trade date, every account). row: the Lab's day row — feesEntered / feesCents (a fee
// the owner TYPED for the date: the whole date, every account) and fee (review/tradeDateFees.js: the fee selector per account
// label, cut to that date). Precedence, in order:
//   1. the owner's own figures disagree (a one-day broker summary vs a typed fee, for one label or for the date) -> 'conflict':
//      nothing is filled in; both figures are shown and the owner types the right one;
//   2. a typed fee for the date -> 'typed' (prefilled, 'lab' — the declaration's own scope: the whole date);
//   3. every account label of the date covered by the owner's supplied figures (a broker summary dated exactly that day, or a
//      typed fee that belongs to that label alone) -> 'broker-summary' / 'supplied' (prefilled, 'lab');
//   4. every label covered, some only by an approved rate -> 'estimated': SHOWN, never filled in or stored — a declaration is
//      the owner's statement, and a stored declaration cannot carry "estimated" (its fields are the owner's);
//   5. otherwise 'unknown', with each label's reason.
// Supplied figures are the owner's own, not broker-verified. A single label's figure is never offered as the whole date's.
// -> { kind, prefillCents|null, estimateCents|null, typedCents|null, summaryCents|null, accounts } | null (no row)
export function declarationFeeOffer(row) {
  if (!row) return null
  const typed = row.feesEntered === 1 && Number.isSafeInteger(row.feesCents) && row.feesCents >= 0 ? row.feesCents : null
  const f = row.fee || null
  const accounts = f && Array.isArray(f.accounts) ? f.accounts.map((a) => ({ account: a.account, state: a.state, source: a.source || null, feesCents: a.feesCents ?? null, reason: a.reason || null, period: a.period || null, rates: a.rates || [], summaryFeesCents: a.summaryFeesCents ?? null, typedFeesCents: a.typedFeesCents ?? null })) : []
  const out = (kind, o = {}) => ({ kind, prefillCents: null, estimateCents: null, typedCents: typed, summaryCents: null, accounts, ...o })
  if (f && f.state === 'conflict') return out('conflict')
  const allSummaries = f && f.state === 'supplied' && f.accounts.length && f.accounts.every((a) => a.source === 'broker-summary')
  // the owner's broker summaries for this date (any labels): a typed fee for the whole date must equal them when they cover every
  // label, and can never be below them otherwise (review M1)
  const summarySum = f ? f.accounts.filter((a) => a.state === 'supplied' && a.source === 'broker-summary').reduce((x, a) => x + a.feesCents, 0) : 0
  const anySummary = f && f.accounts.some((a) => a.state === 'supplied' && a.source === 'broker-summary')
  if (typed != null && anySummary && (allSummaries ? summarySum !== typed : typed < summarySum)) return out('conflict', { summaryCents: summarySum })
  if (typed != null) return out('typed', { prefillCents: typed })
  if (f && f.state === 'supplied') return out(allSummaries ? 'broker-summary' : 'supplied', { prefillCents: f.suppliedFeesCents, summaryCents: allSummaries ? f.suppliedFeesCents : null })
  if (f && (f.state === 'estimated' || f.state === 'mixed')) return out('estimated', { estimateCents: f.estimatedFeesCents })
  return out('unknown')
}

// A form prefilled from the CSV evidence (rules 2, 5, 6).
// Returns { form, prefilled: [fields], blocked: reason|null, caution: 'unproven'|null }.
// V1.3 (D1): labFeesCents — the fee the owner TYPED for this trade date in the Lab — prefills the fees ('lab', shown
// "from Lab"), under the same rule 5 as the CSV (an uncertain day prefills nothing). It is the owner's own figure, so it
// is stored like a typed one (fromCsv stays trades/gross only).
// 2026-11-12: feeOffer (declarationFeeOffer) replaces labFeesCents when given: only its prefillCents (the owner's own supplied
// figure for the whole date) is ever filled in.
export function prefillFromCsv(ev, base = emptyDeclarationForm(), { labFeesCents: typedOnly = null, feeOffer = null } = {}) {
  const labFeesCents = feeOffer ? feeOffer.prefillCents : typedOnly
  const form = { ...base, sources: { ...(base.sources || {}) } }
  if (!ev) return { form, prefilled: [], blocked: null, caution: null }
  const why = csvUncertainty(ev)
  if (why) return { form, prefilled: [], blocked: why, caution: null }
  const prefilled = []
  // never over the owner's own typing
  if (form.trades === '') { form.trades = String(ev.trades); form.sources.trades = 'csv'; prefilled.push('trades') }
  if (form.gross === '' && ev.grossCents != null) { form.gross = centsToField(ev.grossCents); form.sources.gross = 'csv'; prefilled.push('gross') }
  if (form.fees === '' && Number.isSafeInteger(labFeesCents) && labFeesCents >= 0) { form.fees = centsToField(labFeesCents); form.sources.fees = 'lab'; prefilled.push('fees') }
  // V1.8 (rule 6): the CSV's losing trades — exact only when provably so, otherwise "before fees" until the owner confirms
  const lo = csvLosses(ev, { feesCents: Number.isSafeInteger(labFeesCents) ? labFeesCents : null })
  if (form.losses === '' && lo) { form.losses = String(lo.count); form.sources.losses = lo.exact ? 'csv' : 'csv-min'; prefilled.push('losses') }
  return { form, prefilled, blocked: null, caution: csvCaution(ev), losses: lo }
}

// V3.2 FEE PROVENANCE (owner / PM gate 2026-11-17): an ESTIMATE is never saved in a declaration. The stored declaration
// (firestore.rules validDeclaration: status, trades, losses, grossCents, feesCents, netCents, netDerived, basis, fromCsv
// ['trades','gross'], revision, confirmedAt) has no field that could say a fee was estimated — a feesCents written from an
// estimate would read, after saving, exactly like fees the owner supplied. Until a rules change adds that provenance, the
// estimate and the net it implies are SHOWN (evidenceMoney, the declaration's fee note) and never written; the owner types
// the fees from a statement, or leaves them blank. ESTIMATE_SOURCE guards the save path (validateDeclaration).
export const ESTIMATE_SOURCE = 'estimate'

// V3.2: the date's money as the EVIDENCE supports it — never the declaration. Each part keeps its kind:
//   gross   'csv' (before fees, this device's imported round trips) | 'unknown'
//   fees    'supplied' (the owner's broker summary / typed fee for the whole date) | 'estimated' (approved rates) |
//           'conflict' | 'unknown'
//   net     'supplied' (gross from the CSV − the owner's supplied fees) | 'estimated' (any part estimated) | 'unknown'
// A fee figure for only some account labels is never used for the date (declarationFeeOffer).
export function evidenceMoney(ev, offer) {
  const grossCents = ev && Number.isSafeInteger(ev.grossCents) && !csvUncertainty(ev) ? ev.grossCents : null
  let fees = { kind: 'unknown', cents: null }
  if (offer && offer.kind === 'conflict') fees = { kind: 'conflict', cents: null }
  else if (offer && offer.prefillCents != null) fees = { kind: 'supplied', cents: offer.prefillCents, source: offer.kind }
  else if (offer && offer.kind === 'estimated' && offer.estimateCents != null) fees = { kind: 'estimated', cents: offer.estimateCents }
  const netKind = grossCents == null || fees.cents == null ? 'unknown' : fees.kind
  return { grossCents, fees, net: { kind: netKind, cents: netKind === 'unknown' ? null : grossCents - fees.cents } }
}

// The form for an existing (stored) declaration — to review, edit or reopen.
export function formFromDeclaration(decl) {
  if (!decl) return emptyDeclarationForm()
  const s = {}
  for (const k of FORM_FIELDS) s[k] = 'saved'
  return {
    trades: decl.trades == null ? '' : String(decl.trades), losses: decl.losses == null ? '' : String(decl.losses),
    gross: centsToField(decl.grossCents), fees: centsToField(decl.feesCents), net: decl.netDerived ? '' : centsToField(decl.netCents),
    confirmAll: false, sources: s,
  }
}

// typing in a field makes it the owner's value
export function editField(form, key, value) {
  const sources = { ...(form.sources || {}), [key]: 'you' }
  // V1.8 (review): a losing count prefilled as EXACT rested on the trade count and the day's fees as the CSV / Lab gave
  // them — once either is changed it is only the before-fees minimum again, and must be confirmed (rule 6)
  if ((key === 'trades' || key === 'fees') && sources.losses === 'csv') sources.losses = 'csv-min'
  return { ...form, [key]: value, sources }
}
// V1.8: the owner confirms the CSV's before-fees losing count as their count after commission — it becomes theirs
export const confirmCsvLosses = (form) => ({ ...form, sources: { ...(form.sources || {}), losses: 'you' } })

// -> { ok: true, value } | { ok: false, errors: { field: message } }
// value: { trades, losses, grossCents, feesCents, netCents, netDerived, fromCsv: [fields] }
export function validateDeclaration(form) {
  const errors = {}
  const trades = parseCount(form.trades)
  const losses = parseCount(form.losses)
  if (trades == null) errors.trades = 'Enter how many trades you took (0 if none).'
  else if (Number.isNaN(trades) || trades > DECLARATION_LIMITS.maxTrades) errors.trades = `A whole number from 0 to ${DECLARATION_LIMITS.maxTrades}.`
  if (losses == null) errors.losses = 'Enter how many of them lost money after commission (0 if none).'
  else if (Number.isNaN(losses)) errors.losses = 'A whole number, 0 or more.'
  else if (Number.isInteger(trades) && losses > trades) errors.losses = 'Losing trades cannot be more than the trades you took.'
  // V1.8 (rule 6): a before-fees count is a minimum, not the after-commission count — never confirmed as it stands
  else if ((form.sources || {}).losses === 'csv-min') errors.losses = `The CSV proves at least ${losses} before fees. Confirm ${losses} is your count after commission, or enter the right number.`
  const gross = parseUsd(form.gross), fees = parseUsd(form.fees)
  let net = parseUsd(form.net)
  const badMoney = 'An amount in dollars and cents, e.g. -125.50.'
  if (Number.isNaN(gross)) errors.gross = badMoney
  if (Number.isNaN(fees)) errors.fees = badMoney
  else if (fees != null && fees < 0) errors.fees = 'Fees are 0 or more.'
  if (Number.isNaN(net)) errors.net = badMoney
  let netDerived = false
  const typedNet = net != null && !Number.isNaN(net)
  if (!errors.gross && !errors.net && !errors.fees && gross != null && fees == null && typedNet && net > gross) errors.net = 'Net cannot be above gross (fees are 0 or more). Check both, or enter the fees.'
  if (!errors.gross && !errors.fees && !errors.net && gross != null && fees != null) {
    if (net == null) { net = gross - fees; netDerived = true } else if (net !== gross - fees) errors.net = `Net should be gross − fees = ${fmtCents(gross - fees)}. Correct one of the three, or leave net blank.`
  }
  if (trades === 0 && !errors.trades) {
    if (losses != null && losses > 0) errors.losses = 'No trades means no losing trades.'
    if (fees != null && !Number.isNaN(fees) && fees !== 0 && !errors.fees) errors.fees = 'No trades means no fees — leave it blank or enter 0.'
    for (const [k, v] of [['gross', gross], ['net', typedNet ? net : null]]) if (v != null && !Number.isNaN(v) && v !== 0 && !errors[k]) errors[k] = 'No trades means no P&L — leave it blank or enter 0.'
  }
  // never save an estimate as declared fees (ESTIMATE_SOURCE above): no form path sets it; this refuses it if one ever does
  if ((form.sources || {}).fees === ESTIMATE_SOURCE && !errors.fees) errors.fees = 'An estimated fee cannot be saved as your declared fees. Type the fees from your statement, or leave them blank.'
  if (!form.confirmAll) errors.confirmAll = 'Confirm that these are all your trades for this trade date, across every account.'
  if (Object.keys(errors).length) return { ok: false, errors }
  const src = form.sources || {}
  return {
    ok: true,
    value: {
      trades, losses, grossCents: gross, feesCents: fees, netCents: net, netDerived,
      // provenance of the declared figures: the fields still holding the CSV's prefill when the owner confirmed
      fromCsv: ['trades', 'gross'].filter((k) => src[k] === 'csv'),
    },
  }
}

export const fmtCents = (c) => (c == null ? '—' : (c < 0 ? '−$' : '$') + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
export const fmtSignedCents = (c) => (c == null ? '—' : c === 0 ? '$0.00' : (c < 0 ? '−' : '+') + fmtCents(Math.abs(c)))

// The declaration as stored (session doc field `declaration`). confirmedAt is set by the store (server time).
export function declarationRecord(value, revision) {
  return {
    status: 'complete',
    trades: value.trades, losses: value.losses,
    grossCents: value.grossCents, feesCents: value.feesCents, netCents: value.netCents, netDerived: value.netDerived === true,
    basis: value.fromCsv.length ? 'csv-prefill' : 'manual',
    fromCsv: value.fromCsv.slice(),
    revision,
  }
}

// The session plan (Prepare the session): a short note and the instrument — user-entered, never a limit or a gate.
// balance: the account balance the owner states for this session's risk slice (optional, illustrative).
export function validatePlan({ note = '', instrument = '', balance = '' } = {}) {
  const errors = {}
  const n = String(note || '').trim()
  if (n.length > DECLARATION_LIMITS.note) errors.note = `At most ${DECLARATION_LIMITS.note} characters.`
  const inst = instrument === '' || instrument == null ? null : instrument
  if (inst != null && !isPlanInstrument(inst)) errors.instrument = 'Choose a contract from the list, or leave it not set.'
  const b = parseUsd(balance)
  if (Number.isNaN(b) || (b != null && b <= 0)) errors.balance = 'A balance above $0, in dollars, e.g. 50000.'
  if (Object.keys(errors).length) return { ok: false, errors }
  return { ok: true, value: { note: n, instrument: inst, balanceCents: b } }
}

// Session status of one trade date for the UI chips: 'not-declared' | 'reopened' | 'complete'
export function declarationStatus(session) {
  const d = session && session.declaration
  if (!d) return 'not-declared'
  return d.status === 'complete' ? 'complete' : 'reopened'
}
