// Trade Review Lab — pure core. One entry point the UI calls on every state change: everything shown is
// DERIVED from (immutable source lots + user decisions + user-entered figures), so nothing can drift.
//
// The Lab is retrospective and local: no module under src/review/ imports firebase, the account API, the
// journal store, the engine's evaluate/sizing, or touches the network (src/test/review-privacy.test.js).

import { pairingCheck, pairingWarning, contradictedStreams } from './fillPairing.js'
import { allLots } from './store.js'
import { buildTrades, indexTrips } from './reconstruct.js'
import { reconcileState } from './reconcile.js'
import { suggestIdeas, orphanedIdeas, inconsistentIdeas } from './ideas.js'
import {
  overview, dailyStats, confirmedIdeaStats, ideaSummary, attemptBuckets, reentryAfterLoss, timeOfDay, lossStreaks, afterResult,
} from './analytics.js'
import { reentryStudy } from './ideaMetrics.js'

// Reconstruction depends ONLY on the lot set. Cache it by the lots object's identity (the store never mutates a
// lots object — every change makes a new one), so editing ideas, notes or fees does not rebuild a long history.
const builtCache = new WeakMap()
function lotsAndTrades(state) {
  const hit = builtCache.get(state.lots)
  if (hit) return hit
  const lots = allLots(state)
  const out = { lots, built: buildTrades(lots) }
  builtCache.set(state.lots, out)
  return out
}

// V2.3: rows from a report that states NO P&L (NinjaTrader Executions: reportedPnlCents null) have nothing to compare in
// reconcile.js's "Row P&L matches prices" check (frozen; it would read them as mismatches). The check is re-run here on
// the rows that DO state a P&L, exactly as reconcile.js words it, and the others are named in an info line — never a
// pass, never a fail. A history without such rows is returned untouched.
const usdC = (c) => (c < 0 ? '-$' : '$') + (Math.abs(c) / 100).toFixed(2)
function withUnstatedPnl(recon, lots) {
  const unstated = lots.filter((l) => l.reportedPnlCents == null).length
  if (!unstated) return recon
  const stated = lots.filter((l) => l.reportedPnlCents != null)
  const bad = stated.filter((l) => l.reportedPnlCents !== l.grossCents)
  const checks = []
  for (const c of recon.checks) {
    if (c.id !== 'row-pnl') { checks.push(c); continue }
    if (stated.length) {
      checks.push({ ...c, status: bad.length ? 'fail' : 'pass', detail: bad.length ? bad.map((l) => `line ${l.source.line}: file says ${usdC(l.reportedPnlCents)}, prices give ${usdC(l.grossCents)}`).join(' · ') : 'Every row\'s pnl equals (sell − buy) × qty × point value.' })
    }
    checks.push({ id: 'row-pnl-unstated', label: 'P&L stated by the report', status: 'info', detail: `${unstated} matched lot${unstated === 1 ? '' : 's'} come from an executions report that states no P&L: gross is computed from the fill prices only.` })
  }
  return { ok: !checks.some((c) => c.status === 'fail'), checks }
}

export function deriveLab(state) {
  const { lots, built } = lotsAndTrades(state)
  // reconcile.js is frozen; a contradiction between overlapping files joins its checks only when found (a clean history is unchanged)
  const baseRecon = withUnstatedPnl(reconcileState(state, built), lots)
  const pairing = pairingCheck(state)
  const unproven = pairing ? null : pairingWarning(state)
  const recon = pairing
    ? { ok: false, checks: [...baseRecon.checks.map((c) => (c.id === 'gross-total' ? { ...c, status: 'info', detail: 'Not shown: these rows hold executions counted twice, so a total would mean nothing (see below).' } : c)), pairing] }
    : unproven ? { ...baseRecon, checks: [...baseRecon.checks, unproven] } : baseRecon
  // a refused contract's round trips stay listed for investigation, marked: their figures rest on executions counted twice
  const refused = pairing ? contradictedStreams(state) : null
  const tradeList = refused ? built.trips.map((t) => (refused.has(`${t.accountLabel} ${t.symbol}`) ? { ...t, provisional: true, contradicted: true, flags: [...t.flags, 'your files contradict each other on these fills'] } : t)) : built.trips
  const tripsByKey = indexTrips(tradeList)
  const suggestions = suggestIdeas(tradeList, state.decisions)
  const orphans = orphanedIdeas(state.decisions, tripsByKey)
  const inconsistent = inconsistentIdeas(state.decisions, tripsByKey)

  // Aggregates exist ONLY when the data reconciles. A failed reconciliation blocks every conclusion.
  let analytics = null
  if (recon.ok) {
    const ideas = confirmedIdeaStats(state.decisions, built.trips)
    analytics = {
      overview: overview(built.trips, state.decisions, state.external),
      daily: dailyStats(built.trips, state.decisions, state.external),
      ideas,
      ideaSummary: ideaSummary(ideas),
      attempts: attemptBuckets(ideas),
      reentry: reentryAfterLoss(ideas),
      timeOfDay: timeOfDay(built.trips),
      streaks: lossStreaks(built.trips),
      afterResult: afterResult(built.trips),
      study: reentryStudy(ideas, tripsByKey), // S7 repeated-attempt study (confirmed ideas only)
      // what the sequence-sensitive figures above leave out (their gross stays in the money totals)
      provisional: {
        trips: built.trips.filter((t) => t.provisional).length,
        ideasAffected: ideas.filter((i) => i.sequenceUnavailable).map((i) => i.id),
      },
    }
  }
  const timeZones = [...new Set(state.imports.map((i) => i.timeZone))]
  return { lots, trips: tradeList, issues: built.issues, tripsByKey, recon, suggestions, orphans, inconsistent, timeZones, analytics }
}
