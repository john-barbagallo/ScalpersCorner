// UNIVERSAL PLANNED-STOP SIZING (2026-11-20). PURE — no React, no network, no storage, no engine import.
//
// How many WHOLE contracts of any registry root fit inside the risk budget the trader TYPED, at the trader's own PLANNED
// STOP — for every supported contract (all 16 roots), with no ATR:
//     gross risk per contract = stop ticks × tick value              (riskForStop, unchanged, integer cents)
//     contracts within budget = floor(budget cents / risk per contract cents)   (integer arithmetic, never rounded up)
//
// Rules (owner / PM direction):
//   * NEVER exceeds the budget: contracts × risk per contract <= budget, always.
//   * one contract already above the budget -> 0 contracts, with the reason in plain words — never a silent 1;
//   * GROSS: commissions, fees and slippage are EXCLUDED (and the screen says so). A stop order is not guaranteed to fill
//     at its price; gaps can make the real loss larger;
//   * the budget is ONLY the dollar figure the trader typed (readBudget). It is never inferred from an account size, a
//     balance, a drawdown or margin — an evaluation's nominal balance is not money available to risk;
//   * a suggestion — confirm before entry. It never fills the contracts field on its own, never reaches the engine, the
//     session checks or GO / NO-GO;
//   * separate from the OPTIONAL ATR-based size suggestion (engine/sizing.js, ES / MES only, frozen) — that one assumes a
//     volatility-reference stop and 1% of a balance; this one assumes nothing but the trader's stop and budget.

import { riskForStop, readBudget, fmtUsdCents, RISK_LIMITS } from './contractRisk.js'

export const BUDGET_SIZE_LABEL = 'suggestion — confirm before entry'
export const BUDGET_SIZE_EXCLUSIONS = 'Gross, before commissions and slippage'

// root, stopText (as typed, in unit), budgetText (dollars, as typed), unit 'points' | 'ticks'
// -> { status: 'empty', need: 'stop' | 'budget' | 'both' }
//  | { status: 'invalid', field: 'root' | 'stop' | 'budget', error }
//  | { status: 'ok', contracts, riskPerContractCents, budgetCents, totalCents, spareCents, stopTicks, stopPts,
//      oneAboveBudget, aboveQtyLimit, label }
export function contractsWithinBudget(root, stopText, budgetText, unit = 'points') {
  const r = riskForStop(root, stopText, '', unit) // the quantity is what we are working out: never read here
  if (r.status === 'invalid' && r.field === 'root') return { status: 'invalid', field: 'root', error: r.error }
  const b = readBudget(budgetText)
  const stopEmpty = r.status === 'empty' || r.status === 'typing'
  if (r.status === 'invalid') return { status: 'invalid', field: 'stop', error: r.error }
  if (b.status === 'invalid') return { status: 'invalid', field: 'budget', error: b.error }
  if (stopEmpty || b.status === 'empty') return { status: 'empty', need: stopEmpty && b.status === 'empty' ? 'both' : stopEmpty ? 'stop' : 'budget' }

  const rpc = r.riskPerContractCents
  const budgetCents = b.budgetCents
  // both are positive safe integers (stop >= 1 tick, tick value >= 1 cent; budget <= RISK_LIMITS.maxBudgetCents)
  if (!(Number.isSafeInteger(rpc) && rpc > 0 && Number.isSafeInteger(budgetCents) && budgetCents > 0)) {
    return { status: 'invalid', field: 'stop', error: 'The planned risk could not be worked out in whole cents.' }
  }
  const contracts = Math.floor(budgetCents / rpc)
  const totalCents = contracts * rpc
  return {
    status: 'ok', contracts, riskPerContractCents: rpc, budgetCents, totalCents, spareCents: budgetCents - totalCents,
    stopTicks: r.stopTicks, stopPts: r.stopPts,
    oneAboveBudget: contracts === 0,
    aboveQtyLimit: contracts > RISK_LIMITS.maxContracts,
    label: BUDGET_SIZE_LABEL,
  }
}

// The short line for the live region (one sentence, said once per change) and the plain explanation beside it.
// -> { headline, detail } | null
export function budgetSizeText(res, root) {
  if (!res) return null
  if (res.status === 'empty') {
    const what = res.need === 'both' ? 'a planned stop and a risk budget' : res.need === 'stop' ? 'a planned stop' : 'a risk budget'
    return { headline: `Enter ${what} to see how many contracts fit.`, detail: null }
  }
  if (res.status === 'invalid') {
    return { headline: `No figure until the ${res.field === 'budget' ? 'risk budget' : res.field === 'root' ? 'contract' : 'planned stop'} is corrected.`, detail: null }
  }
  const per = fmtUsdCents(res.riskPerContractCents)
  const bud = fmtUsdCents(res.budgetCents)
  if (res.oneAboveBudget) {
    return {
      headline: `0 contracts — one ${root} contract risks ${per}, above your ${bud} budget.`,
      detail: `At this planned stop not even one contract fits. A smaller contract (a micro) or a closer stop is your decision — nothing is changed for you.`,
    }
  }
  const n = res.contracts
  return {
    headline: `${n.toLocaleString('en-US')} ${root} contract${n === 1 ? '' : 's'} within your ${bud} budget.`,
    detail: `${bud} ÷ ${per} per contract = ${n.toLocaleString('en-US')} whole contract${n === 1 ? '' : 's'} (rounded down) · ${n.toLocaleString('en-US')} × ${per} = ${fmtUsdCents(res.totalCents)} gross risk, ${fmtUsdCents(res.spareCents)} of the budget unused.` +
      (res.aboveQtyLimit ? ` That is more than the ${RISK_LIMITS.maxContracts} contracts this calculator accepts in the contracts field.` : ''),
  }
}

export default contractsWithinBudget
