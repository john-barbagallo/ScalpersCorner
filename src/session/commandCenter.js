// SESSION RISK COMMAND CENTER — the figures of the Session Check's overview card (Session Management & Risk
// Intelligence V1). PURE. Display only: every figure here is read from what the Session Check already holds (the
// discipline state, the frozen limits, the sizing balance) or from the Journal, and labelled with its source. It never
// decides, passes or fails a check, and it never feeds a count back into the check.
//
//   counts   — the loss-limit check's own inputs (session/discipline.js): self-reported or broker, never the Journal
//   slice    — the 1% risk slice (config.sizing.riskPct) of a balance: the Session Check's sizing balance (broker or
//              typed), else the balance stated in today's session plan. Illustrative: an evaluation account's nominal
//              balance is not money available to risk, and no firm drawdown limit is known here
//   budget   — DERIVED: maxLosses × slice — what the loss limit would cost if every losing trade lost exactly 1R
//   journal  — today's RECORDED trades (may be incomplete): count, net, and the share of the derived budget lost

import { toCents } from '../journal/manualTrade.js'

export const PHASE_TEXT = {
  unknown: 'Counts not entered',
  'not-started': 'Not started trading',
  trading: 'Trading',
  limit: 'Limit reached — done for this trade date',
  conflict: 'Counts conflict',
}
export const SOURCE_TEXT = {
  self: 'self-reported by you', broker: 'broker-verified', mixed: 'partly self-reported, partly broker', stale: 'stale broker count', none: 'not entered',
}

const usableBalance = (sizing) => (sizing && (sizing.status === 'ok' || sizing.status === 'stale') && Number.isFinite(Number(sizing.balance)) && Number(sizing.balance) > 0 ? Number(sizing.balance) : null)

export function commandCenter({ d, limits, riskPct, sizing = null, plan = null, journal = null }) {
  const known = (v) => v != null && Number.isFinite(Number(v))
  const count = (v, max) => ({ used: known(v) ? Number(v) : null, max, left: known(v) ? Math.max(0, max - Number(v)) : null, share: known(v) ? Math.min(1, Number(v) / max) : null })
  const fromCheck = usableBalance(sizing)
  const fromPlan = plan && Number.isSafeInteger(plan.balanceCents) && plan.balanceCents > 0 ? plan.balanceCents : null
  const balanceCents = fromCheck != null ? toCents(fromCheck) : fromPlan
  const sliceCents = balanceCents == null ? null : Math.round(balanceCents * riskPct)
  const budgetCents = sliceCents == null ? null : sliceCents * limits.maxLosses
  const j = journal || null
  const net = j && j.netCents != null ? j.netCents : null
  return {
    phase: d ? d.phase : 'unknown',
    phaseText: PHASE_TEXT[d ? d.phase : 'unknown'],
    source: d ? d.source : 'none',
    sourceText: SOURCE_TEXT[d ? d.source : 'none'] || SOURCE_TEXT.none,
    attention: d ? d.attention : 'need-counts',
    trades: count(d ? d.trades : null, limits.maxTrades),
    losses: count(d ? d.losses : null, limits.maxLosses),
    balance: {
      cents: balanceCents,
      from: fromCheck != null ? (sizing.source === 'override' ? 'typed' : 'broker') : fromPlan != null ? 'plan' : null,
      stale: fromCheck != null && sizing.status === 'stale',
    },
    sliceCents, budgetCents, riskPct,
    journal: j ? {
      records: j.records, pending: j.pending, losses: j.losses, netCents: net, netComplete: Boolean(j.netComplete),
      // only a loss uses the budget; null when the budget or the net is unknown
      budgetShare: budgetCents && net != null ? (net < 0 ? -net / budgetCents : 0) : null,
      byProvenance: j.byProvenance,
    } : null,
  }
}
