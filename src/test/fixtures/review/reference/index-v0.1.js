// FROZEN REFERENCE COPY of src/review/index.js at base 78c3abf (accepted Trade Review Lab v0.1), imports re-pointed.
// Used ONLY by equivalence tests. Never edit.
// Trade Review Lab — pure core. One entry point the UI calls on every state change: everything shown is
// DERIVED from (immutable source lots + user decisions + user-entered figures), so nothing can drift.
//
// The Lab is retrospective and local: no module under src/review/ imports firebase, the account API, the
// journal store, the engine's evaluate/sizing, or touches the network (src/test/review-privacy.test.js).

import { allLots } from './store-v0.1.js'
import { buildTrades, indexTrips } from './reconstruct-v0.1.js'
import { reconcileState } from '../../../../review/reconcile.js'
import { suggestIdeas, orphanedIdeas, inconsistentIdeas } from '../../../../review/ideas.js'
import {
  overview, dailyStats, confirmedIdeaStats, ideaSummary, attemptBuckets, reentryAfterLoss, timeOfDay, lossStreaks, afterResult,
} from '../../../../review/analytics.js'

export function deriveLab(state) {
  const lots = allLots(state)
  const built = buildTrades(lots)
  const recon = reconcileState(state, built)
  const tripsByKey = indexTrips(built.trips)
  const suggestions = suggestIdeas(built.trips, state.decisions)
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
      // what the sequence-sensitive figures above leave out (their gross stays in the money totals)
      provisional: {
        trips: built.trips.filter((t) => t.provisional).length,
        ideasAffected: ideas.filter((i) => i.sequenceUnavailable).map((i) => i.id),
      },
    }
  }
  const timeZones = [...new Set(state.imports.map((i) => i.timeZone))]
  return { lots, trips: built.trips, issues: built.issues, tripsByKey, recon, suggestions, orphans, inconsistent, timeZones, analytics }
}
