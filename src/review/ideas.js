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

import { SUGGEST_MAX_GAP_MIN } from './config.js'

export const IDEA_TEXT_FIELDS = ['note', 'setupTag', 'thesis', 'intendedTarget', 'referenceLevel']
export const TRIP_TEXT_FIELDS = ['entryReason', 'screenshotRef', 'note']
export const TRIP_TRISTATE_FIELDS = ['waitedForConfirmation', 'stopMoved', 'reentryPlanned', 'followedRules']
export const MAX_TEXT = 500

const err = (decisions, error) => ({ decisions, error })
const ok = (decisions) => ({ decisions, error: null })

export function ideaOfTrip(decisions, tripKey) {
  return Object.values(decisions.ideas).find((i) => i.tripKeys.includes(tripKey)) || null
}

// A trade that is not imported (an idea waiting for its source) sorts last, in key order — it is never dropped.
const entryOf = (tripsByKey, k) => (tripsByKey[k] ? tripsByKey[k].entryMs : Infinity)
const byEntry = (tripsByKey) => (a, b) => entryOf(tripsByKey, a) - entryOf(tripsByKey, b) || (a < b ? -1 : 1)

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
  const carry = joinedText(touched)
  if (carry.error) return err(decisions, carry.error)
  const ideas = { ...decisions.ideas }
  for (const i of touched) delete ideas[i.id]
  return ok(withIdea({ ...decisions, ideas }, keys.sort(byEntry(tripsByKey)), carry.fields))
}

// The text fields of several ideas joined (distinct, non-empty, in the order given). A joined field longer than
// MAX_TEXT is REFUSED, never cut: the saved-history validator rejects it, so every later save would fail.
function joinedText(ideas) {
  const fields = {}
  for (const f of IDEA_TEXT_FIELDS) {
    const seen = new Map() // the first spelling of each text, ignoring capitals and extra spaces (ORB = orb)
    for (const v of ideas.map((i) => i[f]).filter((v) => v && v.trim())) {
      const k = v.trim().replace(/\s+/g, ' ').toLowerCase()
      if (!seen.has(k)) seen.set(k, v)
    }
    fields[f] = [...seen.values()].join(' / ')
    if (fields[f].length > MAX_TEXT) return { error: `the combined ${FIELD_NAMES[f]} would be longer than ${MAX_TEXT} characters — shorten one of them first` }
  }
  return { fields }
}
const FIELD_NAMES = { note: 'explanation', setupTag: 'setup tag', thesis: 'thesis', intendedTarget: 'intended target', referenceLevel: 'reference level' }
const hasText = (idea) => IDEA_TEXT_FIELDS.some((f) => idea[f])
const present = (idea, tripsByKey) => idea.tripKeys.every((k) => tripsByKey[k])

// Merge two or more CONFIRMED ideas into one. The idea that started first keeps its id (stable identity — a
// "Show I3" link or a note that names I3 still finds it); the others are removed and their trades and text join it.
export function mergeIdeas(decisions, ideaIds, tripsByKey) {
  const ids = [...new Set(ideaIds)]
  if (ids.length < 2) return err(decisions, 'choose at least two ideas to merge')
  const list = ids.map((id) => decisions.ideas[id])
  if (list.some((i) => !i)) return err(decisions, 'unknown idea')
  if (list.some((i) => !present(i, tripsByKey))) return err(decisions, 'an idea is waiting for trades that are not imported — import them first')
  const keys = list.flatMap((i) => i.tripKeys)
  const v = validateGroup(keys, tripsByKey)
  if (v) return err(decisions, v)
  const first = (i) => Math.min(...i.tripKeys.map((k) => tripsByKey[k].entryMs))
  list.sort((a, b) => first(a) - first(b) || Number(a.id.slice(1)) - Number(b.id.slice(1)))
  const carry = joinedText(list)
  if (carry.error) return err(decisions, carry.error)
  const keep = list[0]
  const ideas = { ...decisions.ideas }
  for (const i of list.slice(1)) delete ideas[i.id]
  ideas[keep.id] = { ...keep, ...carry.fields, id: keep.id, tripKeys: keys.sort(byEntry(tripsByKey)) }
  return ok({ ...decisions, ideas })
}

// Move ONE trade into another confirmed idea — from the idea it is in, or from Unreviewed. Both ideas keep their
// ids and text. Taking the last trade out of an idea removes that idea, which is refused when it holds text you
// wrote (merge the two ideas instead, which keeps it).
export function moveAttempt(decisions, tripKey, toIdeaId, tripsByKey) {
  const to = decisions.ideas[toIdeaId]
  if (!to) return err(decisions, 'unknown idea')
  if (!tripsByKey[tripKey]) return err(decisions, 'unknown trade')
  if (to.tripKeys.includes(tripKey)) return err(decisions, `that trade is already in ${toIdeaId}`)
  if (!present(to, tripsByKey)) return err(decisions, `${toIdeaId} is waiting for trades that are not imported — import them first`)
  const v = validateGroup([...to.tripKeys, tripKey], tripsByKey)
  if (v) return err(decisions, v)
  const from = ideaOfTrip(decisions, tripKey)
  const ideas = { ...decisions.ideas }
  if (from) {
    const rest = from.tripKeys.filter((k) => k !== tripKey)
    if (!rest.length && hasText(from)) return err(decisions, `${from.id} has a thesis or notes and only this trade — merge ${from.id} into ${toIdeaId} instead, which keeps them`)
    if (rest.length) ideas[from.id] = { ...from, tripKeys: rest }
    else delete ideas[from.id]
  }
  ideas[toIdeaId] = { ...to, tripKeys: [...to.tripKeys, tripKey].sort(byEntry(tripsByKey)) }
  return ok({ ...decisions, ideas })
}

// Take one trade out of its idea, back to Unreviewed (its trade notes stay — they belong to the trade). Taking out
// the last trade of an idea is refused: dissolve the idea explicitly, so its text is never removed as a side effect.
export function removeFromIdea(decisions, tripKey) {
  const from = ideaOfTrip(decisions, tripKey)
  if (!from) return err(decisions, 'that trade is not in an idea')
  const rest = from.tripKeys.filter((k) => k !== tripKey)
  if (!rest.length) return err(decisions, `it is the only trade in ${from.id} — use Dissolve to remove the idea`)
  return ok({ ...decisions, ideas: { ...decisions.ideas, [from.id]: { ...from, tripKeys: rest } } })
}

// Ideas a trade could be moved / assigned to, or an idea merged with: same account, contract and direction, every
// trade imported. Never across accounts, contracts or directions. -> [ideaId] in the order of their first entry.
export function compatibleIdeas(decisions, tripKeys, tripsByKey, { exclude = [] } = {}) {
  const ts = tripKeys.map((k) => tripsByKey[k])
  if (!ts.length || ts.some((t) => !t)) return []
  const t0 = ts[0]
  return Object.values(decisions.ideas)
    .filter((i) => !exclude.includes(i.id) && present(i, tripsByKey) && !i.tripKeys.some((k) => tripKeys.includes(k)))
    .filter((i) => i.tripKeys.every((k) => { const t = tripsByKey[k]; return t.accountLabel === t0.accountLabel && t.symbol === t0.symbol && t.direction === t0.direction }))
    .sort((a, b) => entryOf(tripsByKey, a.tripKeys[0]) - entryOf(tripsByKey, b.tripKeys[0]) || (a.id < b.id ? -1 : 1))
    .map((i) => i.id)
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
