// DAILY TRADING WORKFLOW V1 — what the day's trade plans are waiting for. PURE.
//
// Read from the device's saved plans only (execution/planStore.js), in the same scope the Review shows them
// (plansInScope). It says what was SAVED and what was ATTACHED by the trader — never that a trade happened, that a plan
// was followed, or which trade a plan belongs to.
//
// -> { savedToday, waitingToday, attachedToday, waitingEarlier }
//    savedToday     pre-trade plans saved for this trade date (18:00 ET roll, the cockpit's trade date)
//    waitingToday   of those, not attached to a trade yet
//    attachedToday  of those, attached to a trade by the trader
//    waitingEarlier unattached pre-trade plans saved for an EARLIER trade date (still listed in Review › Execution)

import { plansInScope } from './insights.js'
import { tradingDayOf } from '../review/time.js'

export function planDayStatus(plans, scope, tradeDate) {
  const pre = plansInScope(plans || [], scope || {}).filter((p) => p.method === 'pre-trade')
  const today = pre.filter((p) => tradingDayOf(p.capturedAt) === tradeDate)
  return {
    savedToday: today.length,
    waitingToday: today.filter((p) => !p.link).length,
    attachedToday: today.filter((p) => p.link).length,
    waitingEarlier: pre.filter((p) => !p.link && tradingDayOf(p.capturedAt) < tradeDate).length,
  }
}

// the pre-trade plans saved for this trade date, newest first (Risk & size lists them before any import)
export function plansForDay(plans, scope, tradeDate) {
  return plansInScope(plans || [], scope || {}).filter((p) => p.method === 'pre-trade' && tradingDayOf(p.capturedAt) === tradeDate).sort((a, b) => b.capturedAt - a.capturedAt)
}

// Today shows the day's plans only while the history it shows IS the current one: an archived / other history or a
// non-current evaluation being viewed never carries the current account's plans (financial review H1)
export function viewsCurrentHistory({ viewId = null, activeId = null, viewEval = null, unassignedOpen = false } = {}) {
  if (unassignedOpen) return false
  if (viewEval && viewEval.status !== 'active') return false
  return !(viewId && activeId && viewId !== activeId)
}
