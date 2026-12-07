// FROZEN REFERENCE COPY of src/review/ideas.js at base 78c3abf (accepted Trade Review Lab v0.1), imports re-pointed.
// Used ONLY by equivalence tests. Never edit.
// Trade Review Lab — directional trade IDEAS. PURE.
//
// A trade idea is the owner's own grouping of round trips taken on one directional thesis. The Lab may SUGGEST a
// grouping (same account, contract, direction and trading day, consecutive, close in time) but never treats a
// suggestion as a fact: only CONFIRMED ideas feed idea / attempt analytics. Decisions are stored apart from
// the immutable source records and reference round trips by their stable tripKey.
//
// decisions = { ideas: { [id]: Idea }, nextIdeaNo, tripNotes: { [tripKey]: TripNote } }
// Idea      = { id, tripKeys: [chronological], note, setupTag, thesis, intendedTarget, referenceLevel }
// TripNote  = { entryReason, waitedForConfirmation, plannedStop, stopMoved, reentryPlanned, followedRules,
//               screenshotRef, note }  — every value user-entered; tri-states are 'yes' | 'no' | null.

import { SUGGEST_MAX_GAP_MIN } from '../../../../review/config.js'

export const IDEA_TEXT_FIELDS = ['note', 'setupTag', 'thesis', 'intendedTarget', 'referenceLevel']
export const TRIP_TEXT_FIELDS = ['entryReason', 'screenshotRef', 'note']
export const TRIP_TRISTATE_FIELDS = ['waitedForConfirmation', 'stopMoved', 'reentryPlanned', 'followedRules']
export const MAX_TEXT = 500

const err = (decisions, error) => ({ decisions, error })
const ok = (decisions) => ({ decisions, error: null })

export function ideaOfTrip(decisions, tripKey) {
  return Object.values(decisions.ideas).find((i) => i.tripKeys.includes(tripKey)) || null
}

const byEntry = (tripsByKey) => (a, b) => tripsByKey[a].entryMs - tripsByKey[b].entryMs || (a < b ? -1 : 1)

// Every trip of an idea must share account, contract and direction (an idea is ONE directional thesis on one
// instrument in one account).
function validateGroup(keys, tripsByKey) {
  if (!keys.length) return 'select at least one trade'
  const missing = keys.filter((k) => !tripsByKey[k])
  if (missing.length) return 'a selected trade is not in the imported data'
  const t0 = tripsByKey[keys[0]]
  for (const k of keys) {
    const t = tripsByKey[k]
    if (t.accountLabel !== t0.accountLabel) return 'an idea cannot combine trades from different accounts'
    if (t.symbol !== t0.symbol) return 'an idea cannot combine different contracts'
    if (t.direction !== t0.direction) return 'an idea is one direction — these trades are long and short'
  }
  return null
}

function blankIdea(id, tripKeys) {
  return { id, tripKeys, note: '', setupTag: '', thesis: '', intendedTarget: '', referenceLevel: '' }
}

function withIdea(decisions, tripKeys, carry = {}) {
  const id = `I${decisions.nextIdeaNo}`
  const idea = { ...blankIdea(id, tripKeys), ...carry, id, tripKeys }
  return { ...decisions, ideas: { ...decisions.ideas, [id]: idea }, nextIdeaNo: decisions.nextIdeaNo + 1 }
}

// Confirm a group of trades (e.g. a suggestion) as ONE idea. None of them may already be in an idea.
export function confirmIdea(decisions, tripKeys, tripsByKey) {
  const keys = [...new Set(tripKeys)]
  const v = validateGroup(keys, tripsByKey)
  if (v) return err(decisions, v)
  if (keys.some((k) => ideaOfTrip(decisions, k))) return err(decisions, 'a selected trade already belongs to a confirmed idea — merge instead')
  return ok(withIdea(decisions, keys.sort(byEntry(tripsByKey))))
}

// Merge the selected trades — and every trade of any idea they already belong to — into one idea. Text
// fields of the merged ideas are kept (joined) so nothing the owner wrote is lost.
export function mergeIntoIdea(decisions, tripKeys, tripsByKey) {
  const touched = Object.values(decisions.ideas).filter((i) => i.tripKeys.some((k) => tripKeys.includes(k)))
  const keys = [...new Set([...tripKeys, ...touched.flatMap((i) => i.tripKeys)])]
  if (keys.length < 2) return err(decisions, 'select at least two trades to merge')
  const v = validateGroup(keys, tripsByKey)
  if (v) return err(decisions, v)
  const carry = {}
  for (const f of IDEA_TEXT_FIELDS) carry[f] = [...new Set(touched.map((i) => i[f]).filter(Boolean))].join(' / ')
  const ideas = { ...decisions.ideas }
  for (const i of touched) delete ideas[i.id]
  return ok(withIdea({ ...decisions, ideas }, keys.sort(byEntry(tripsByKey)), carry))
}

// Split an idea before attempt `index` (1..n-1): attempts [0, index) stay, [index, n) become a new idea.
export function splitIdea(decisions, ideaId, index) {
  const idea = decisions.ideas[ideaId]
  if (!idea) return err(decisions, 'unknown idea')
  if (!(index >= 1 && index < idea.tripKeys.length)) return err(decisions, 'split point must be between two attempts')
  const kept = { ...idea, tripKeys: idea.tripKeys.slice(0, index) }
  return ok(withIdea({ ...decisions, ideas: { ...decisions.ideas, [ideaId]: kept } }, idea.tripKeys.slice(index)))
}

// Mark a trade as its own independent idea (removing it from any idea it was in).
export function markIndependent(decisions, tripKey, tripsByKey) {
  if (!tripsByKey[tripKey]) return err(decisions, 'unknown trade')
  const ideas = { ...decisions.ideas }
  const cur = ideaOfTrip(decisions, tripKey)
  if (cur) {
    if (cur.tripKeys.length === 1) return ok(decisions) // already independent
    ideas[cur.id] = { ...cur, tripKeys: cur.tripKeys.filter((k) => k !== tripKey) }
  }
  return ok(withIdea({ ...decisions, ideas }, [tripKey]))
}

// Dissolve an idea: its trades go back to unreviewed (trip notes are kept — they belong to the trade).
export function dissolveIdea(decisions, ideaId) {
  if (!decisions.ideas[ideaId]) return err(decisions, 'unknown idea')
  const ideas = { ...decisions.ideas }
  delete ideas[ideaId]
  return ok({ ...decisions, ideas })
}

const cleanText = (v) => String(v ?? '').slice(0, MAX_TEXT)
const cleanTri = (v) => (v === 'yes' || v === 'no' ? v : null)

export function annotateIdea(decisions, ideaId, patch) {
  const idea = decisions.ideas[ideaId]
  if (!idea) return err(decisions, 'unknown idea')
  const next = { ...idea }
  for (const f of IDEA_TEXT_FIELDS) if (f in patch) next[f] = cleanText(patch[f])
  return ok({ ...decisions, ideas: { ...decisions.ideas, [ideaId]: next } })
}

// plannedStop: a price the owner typed (> 0) or null. Never inferred from the realized loss.
export function annotateTrip(decisions, tripKey, patch) {
  const cur = decisions.tripNotes[tripKey] || {}
  const next = { ...cur }
  for (const f of TRIP_TEXT_FIELDS) if (f in patch) next[f] = cleanText(patch[f])
  for (const f of TRIP_TRISTATE_FIELDS) if (f in patch) next[f] = cleanTri(patch[f])
  if ('plannedStop' in patch) {
    const raw = patch.plannedStop
    if (raw === '' || raw == null) next.plannedStop = null
    else {
      const n = Number(raw)
      if (!(Number.isFinite(n) && n > 0)) return err(decisions, 'planned stop must be a positive price')
      next.plannedStop = n
    }
  }
  return ok({ ...decisions, tripNotes: { ...decisions.tripNotes, [tripKey]: next } })
}

// SUGGESTIONS over trades not yet in a confirmed idea. Consecutive trips (by entry) on the same account and
// contract chain when they share direction and entry trading day and the next entry comes within
// `maxGapMin` of the previous exit. No other trip of that contract can sit between them (consecutive).
// Only groups of 2+ are suggested. -> [{ tripKeys, gapsMin, reason }]
export function suggestIdeas(trips, decisions, maxGapMin = SUGGEST_MAX_GAP_MIN) {
  const streams = new Map()
  for (const t of trips) {
    const k = `${t.accountLabel}::${t.symbol}`
    if (!streams.has(k)) streams.set(k, [])
    streams.get(k).push(t)
  }
  const out = []
  for (const list of streams.values()) {
    list.sort((a, b) => a.entryMs - b.entryMs)
    let run = []
    const flush = () => {
      if (run.length >= 2) {
        const gaps = run.slice(1).map((t, i) => (t.entryMs - run[i].exitMs) / 60000)
        out.push({
          firstEntryMs: run[0].entryMs,
          tripKeys: run.map((t) => t.tripKey),
          gapsMin: gaps,
          reason: `${run.length} consecutive ${run[0].direction} trades in ${run[0].symbol}, same trading day, each re-entry within ${maxGapMin} min`,
        })
      }
      run = []
    }
    for (const t of list) {
      const free = !ideaOfTrip(decisions, t.tripKey)
      const prev = run[run.length - 1]
      const chains = prev && free && prev.direction === t.direction && prev.entryTradingDay === t.entryTradingDay &&
        (t.entryMs - prev.exitMs) / 60000 <= maxGapMin && t.entryMs >= prev.exitMs
      if (chains) run.push(t)
      else { flush(); if (free) run = [t] }
    }
    flush()
  }
  return out.sort((a, b) => a.firstEntryMs - b.firstEntryMs || (a.tripKeys[0] < b.tripKeys[0] ? -1 : 1))
}

// Ideas whose PRESENT trades no longer form one account / contract / direction (possible only via a loaded
// package — the in-app operations refuse it). Excluded from analytics and reported.
export function inconsistentIdeas(decisions, tripsByKey) {
  return Object.values(decisions.ideas).filter((i) => {
    const ts = i.tripKeys.map((k) => tripsByKey[k]).filter(Boolean)
    return new Set(ts.map((t) => `${t.accountLabel}|${t.symbol}|${t.direction}`)).size > 1
  })
}

// Ideas that reference trades no longer present (e.g. a package loaded before its CSV). Reported, never deleted.
export function orphanedIdeas(decisions, tripsByKey) {
  return Object.values(decisions.ideas).filter((i) => i.tripKeys.some((k) => !tripsByKey[k]))
}
