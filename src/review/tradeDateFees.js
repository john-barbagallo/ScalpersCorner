// ONE TRADE DATE's fees across every account label of the open history — for the Session Declaration (all accounts, one ES
// trade date) and any per-date display. PURE: no React, storage or network. It adds NO fee rule: every figure comes from the
// fee selector (review/feeView.js, contract FEE-1), cut to that single trading day per account label (cutFeeView), so it
// agrees with the Lab, Today, the Dashboard and Execution by construction.
//
// Per account label (an account that closed a round trip on the date):
//   supplied   the owner's own figure for that whole date: a broker summary dated exactly that day (matched to the rows), or a
//              fee typed for that date that belongs to these trades alone. User-supplied — never "broker-verified".
//   estimated  contracts x the approved rate for that account and instrument (FEE-1 rate rules). Never a statement.
//   unknown    neither: the reason is kept (a summary covering several days is never split; a typed fee shared with another
//              account is not split; a rate whose evidence changed is not used; nothing saved).
//   conflict   a one-day broker summary and a fee typed for the same date disagree: neither is offered — the owner decides.
//
// The date as a whole (precedence, documented and tested):
//   any conflict -> 'conflict' (nothing offered) · every label supplied -> 'supplied' (prefill allowed) · every label known,
//   some estimated -> 'estimated' / 'mixed' (shown as an estimate, never prefilled) · any label unknown -> 'unknown'.
// Money in whole cents; a missing figure is null, never 0.

import { cutFeeView } from './feeView.js'

const sum = (xs) => xs.reduce((a, b) => a + b, 0)

// ledger: feeLedger(lab, state, account) (or the snapshot's carried ledger); day: 'YYYY-MM-DD' -> per-account answer | null
export function accountDateFee(ledger, day) {
  if (!ledger || ledger.status !== 'ready') return null
  const row = (ledger.days || []).find((d) => d.day === day)
  if (!row) return null // this account closed nothing on that date
  const v = cutFeeView(ledger, { from: day, to: day })
  const base = { account: ledger.account, grossCents: row.grossCents, contracts: row.contracts }
  // a one-day summary beside a typed fee for the same date: if they differ, neither is trusted for a statement
  const oneDay = (v.blocks || []).find((b) => b.from === day && b.to === day)
  if (oneDay && row.typedFeesCents != null && row.typedFeesCents !== oneDay.feesCents) {
    return { ...base, state: 'conflict', source: null, feesCents: null, summaryFeesCents: oneDay.feesCents, typedFeesCents: row.typedFeesCents, reason: 'summary-vs-typed' }
  }
  if (v.state === 'actual') {
    return { ...base, state: 'supplied', source: v.blocks && v.blocks.length ? 'broker-summary' : 'typed', feesCents: v.feesCents, reason: null }
  }
  if (v.state === 'estimated') {
    const rates = (v.rates || []).map((r) => ({ id: r.id, root: r.root, text: r.text, source: r.source, reused: Boolean(r.reused) }))
    return { ...base, state: 'estimated', source: 'rate', feesCents: v.feesCents, rates, reason: null }
  }
  // unknown: say why, in the order the owner can act on
  const wide = (ledger.blocks || []).find((b) => b.days.includes(day) && !(b.from === day && b.to === day))
  const lim = (code) => (v.limitations || []).some((l) => l.code === code)
  const reason = wide ? 'in-period-summary' : lim('rate-evidence-changed') ? 'rate-evidence-changed' : lim('typed-not-split') ? 'typed-not-split' : lim('crosses-range-edge') ? 'crosses-range-edge' : 'no-source'
  return { ...base, state: 'unknown', source: null, feesCents: null, reason, period: wide ? { from: wide.from, to: wide.to } : null }
}

// ledgers: { [account]: ledger }; day -> the date's answer | null (no account closed a trade that date)
export function tradeDateFees(ledgers, day) {
  const accounts = Object.keys(ledgers || {}).sort().map((a) => accountDateFee(ledgers[a], day)).filter(Boolean)
  if (!accounts.length) return null
  const has = (s) => accounts.some((a) => a.state === s)
  const all = (s) => accounts.every((a) => a.state === s)
  const state = has('conflict') ? 'conflict' : all('supplied') ? 'supplied' : has('unknown') ? 'unknown' : all('estimated') ? 'estimated' : 'mixed'
  const known = accounts.filter((a) => a.state === 'supplied' || a.state === 'estimated')
  return {
    day,
    state,
    // a figure the owner supplied for the whole date, every label: the only one a declaration may prefill
    suppliedFeesCents: state === 'supplied' ? sum(accounts.map((a) => a.feesCents)) : null,
    // supplied + estimated, when every label is covered and some is estimated: shown as an estimate only
    estimatedFeesCents: state === 'estimated' || state === 'mixed' ? sum(known.map((a) => a.feesCents)) : null,
    grossCents: sum(accounts.map((a) => a.grossCents)),
    accounts,
  }
}
