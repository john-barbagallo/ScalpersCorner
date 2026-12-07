// WORKFLOW POLISH V1.1 — which evidence the Execution patterns rest on. PURE, display only.
//
// Review › Execution describes EVERY imported round trip whose fill order the file proves (insights.js: lab.trips minus
// provisional ones) — confirmed at the export boundary or not. Insights, the Dashboard and the Import review count only
// round trips whose boundary is proven (executionSnapshot.js isCounted: by the imported files, 'proven', or by the owner's
// flat check, 'owner' — owner-confirmed, never broker-verified). This module says how many of the trades Execution shows
// are confirmed, from the SAME per-trip statuses the Import review uses. It never changes which trades Execution counts.
//
// statusIndex(snap) -> Map tripKey -> { status, checkKey } | null (no ready snapshot: the status is not known here)
// patternEvidence(rows, index, liveKeys = null, answeredKeys = null) ->
//   { n, notCountedHere, known: false }
//   { n, notCountedHere, known: true, confirmed, byFiles, byOwner, unconfirmed, waiting, answered, notConfirmable }
//   n               trades Execution's overview and patterns describe (fill order proven)
//   notCountedHere  imported trades this screen leaves out (fill order not provable from the file)
//   unconfirmed     of n, 'check' trips: their export-boundary question is not answered Yes
//   waiting         of those, whose question is still OPEN (liveKeys: the Import review's open / partial groups) —
//                   null when the open questions are not known here
//   answered        of those, in a group the owner answered No / Not sure (answeredKeys: a POSITIVE match, never a
//                   remainder — a trip between states is left unlabelled; they stay unconfirmed, never asked again here)
//   notConfirmable  of n, not confirmable from the files ('edge', 'ineligible', or no status)

import { isCounted } from '../review/executionSnapshot.js'

export function statusIndex(snap) {
  if (!snap || snap.status !== 'ready' || !Array.isArray(snap.accounts)) return null
  const m = new Map()
  for (const a of snap.accounts) for (const t of a.list || []) m.set(t.tripKey, { status: t.status, checkKey: t.checkKey || null })
  return m
}

export function patternEvidence(rows, index, liveKeys = null, answeredKeys = null) {
  const eligible = (rows || []).filter((r) => !r.trip.provisional)
  const base = { n: eligible.length, notCountedHere: (rows || []).length - eligible.length }
  if (!index) return { ...base, known: false }
  let byFiles = 0, byOwner = 0, unconfirmed = 0, live = 0, said = 0, notConfirmable = 0
  for (const r of eligible) {
    const e = index.get(r.tripKey) || {}
    if (e.status === 'proven') byFiles++
    else if (e.status === 'owner') byOwner++
    else if (e.status === 'check') {
      unconfirmed++
      if (liveKeys && e.checkKey && liveKeys.has(e.checkKey)) live++
      else if (answeredKeys && e.checkKey && answeredKeys.has(e.checkKey)) said++
    }
    else notConfirmable++
  }
  const confirmed = eligible.filter((r) => isCounted((index.get(r.tripKey) || {}).status)).length
  const waiting = liveKeys ? live : null
  return { ...base, known: true, confirmed, byFiles, byOwner, unconfirmed, waiting, answered: liveKeys && answeredKeys ? said : null, notConfirmable }
}
