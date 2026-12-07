// Guided review (2026-11-13): what an imported CSV history still needs, read from what already exists. PURE: no React,
// storage, network or clock. It changes no rule — it only reads:
//   snap        the execution snapshot (review/executionSnapshot.js, via labBridge): per account label its round trips with
//               their boundary status ('proven' | 'owner' | 'check' | 'edge' | 'provisional' | 'ineligible') and its fee
//               ledger per trading date (review/feeView.js provenance);
//   candidates  journalCandidates (review/journalCandidates.js, via labBridge): the flat-check groups (`checks`) and the
//               trips waiting for them (`pending`, each with check: { key, needsStart, needsEnd });
//   flat        the owner's saved flat-check answers on this device ({ [checkKey]: { coverage, start, end, …AtMs } });
//   other       the owner's NON-confirming answers on this device ({ [checkKey]: { coverage|start|end: 'no' | 'unsure' } },
//               journal/flatOther.js). They are never evidence: a 'no' or 'not sure' keeps the trades exactly as unproven
//               as an unanswered question — they only let the review stop asking and say what would resolve it instead.
// A group counts as ANSWERED exactly when journal/csvSync.js withFlatChecks would let ALL its trips through: coverage, and
// start / end where the group needs them, each ticked AND timed. Nothing here ever answers a check.

const COUNTED = new Set(['proven', 'owner'])
const ok = (on, ms) => Boolean(on) && Number.isFinite(ms)

export const groupFacts = (g) => ['coverage', ...(g.needsStart ? ['start'] : []), ...(g.needsEnd ? ['end'] : [])]
// what one group still needs from the owner ->
//   'answered' (every fact it needs confirmed: its trades are owner-confirmed) | 'declined' (a fact answered No) |
//   'unsure' (a fact answered Not sure, none No) | 'partial' (some Yes, the rest unanswered) | 'open' (nothing answered)
export function groupState(g, flat = {}, other = {}) {
  const f = (flat && flat[g.key]) || {}
  const o = (other && other[g.key]) || {}
  const facts = groupFacts(g)
  const yes = (k) => ok(f[k], f[k + 'AtMs'])
  if (facts.every(yes)) return 'answered'
  // a question still unanswered keeps the group open (re-review N1): one No never closes the questions not answered yet
  const unanswered = facts.filter((k) => !yes(k))
  if (unanswered.every((k) => o[k] === 'no' || o[k] === 'unsure')) return unanswered.some((k) => o[k] === 'no') ? 'declined' : 'unsure'
  return facts.some((k) => yes(k) || o[k] === 'no' || o[k] === 'unsure') ? 'partial' : 'open'
}

// Review V2 flat-boundary fix (2026-11-15): why a group's answer was KEPT or is ASKED AGAIN — display only, never
// evidence (an answer counts only under the group's own key, journal/csvSync.js). A Yes stored for an earlier version of
// the same check (same account label, contract and history, an overlapping period, another key) is found by reading
// the stored keys; what differs is named:
//   { kind: 'kept', middle: [file], boundary: [file] }  answered, and the period's other files only repeat rows the
//                                                       boundary files hold (the key does not name them)
// A key with no history part (saved by the previous build) is named only for a group with no history: it cannot say
// which evaluation it was given in (financial review L2).
//   { kind: 'again', start: 'earlier'|'later'|null, end: 'later'|'earlier'|null, added: [file], removed: [file] }
// -> null when there is nothing to say
const OLD_KEY = /^(\d+)\|(\d+)\|([^|]+)(\|h:.*)?$/
const hasYes = (a) => Boolean(a) && ['coverage', 'start', 'end'].some((k) => ok(a[k], a[k + 'AtMs']))
export function answerTrail(g, flat = {}, fileNames = {}, state = groupState(g, flat)) {
  if (!g || !g.key) return null
  if (state === 'answered') return g.boundaryOnly && (g.middleFiles || []).length ? { kind: 'kept', middle: g.middleFiles, boundary: [...new Set([...(g.startFiles || []), ...(g.endFiles || [])])] } : null
  if (!Number.isFinite(g.firstCloseMs) || !Number.isFinite(g.lastCloseMs)) return null
  const prefix = ['flat-v1', g.accountLabel, g.symbol].join('|') + '|'
  const mine = g.key.slice(prefix.length).match(OLD_KEY)
  if (!g.key.startsWith(prefix) || !mine) return null
  const hist = mine[4] || ''
  const curFiles = mine[3].split('+')
  let best = null
  for (const [k, a] of Object.entries(flat || {})) {
    if (k === g.key || !k.startsWith(prefix) || !hasYes(a)) continue
    const m = k.slice(prefix.length).match(OLD_KEY)
    if (!m || (m[4] || '') !== hist) continue // another history's (or an unknown history's) answer is never named here
    const oa = Number(m[1]), ob = Number(m[2])
    if (oa > g.lastCloseMs || ob < g.firstCloseMs) continue // not an earlier version of this period
    const at = Math.max(...['coverage', 'start', 'end'].map((x) => (ok(a[x], a[x + 'AtMs']) ? a[x + 'AtMs'] : 0)))
    if (!best || at > best.at) best = { at, oa, ob, files: m[3].split('+') }
  }
  if (!best) return null
  const name = (id) => fileNames[id] || 'a file no longer in this history'
  return {
    kind: 'again',
    start: best.oa === g.firstCloseMs ? null : g.firstCloseMs < best.oa ? 'earlier' : 'later',
    end: best.ob === g.lastCloseMs ? null : g.lastCloseMs > best.ob ? 'later' : 'earlier',
    added: [...new Set(curFiles.filter((id) => !best.files.includes(id)).map(name))],
    removed: [...new Set(best.files.filter((id) => !curFiles.includes(id)).map(name))],
  }
}

// the flat-check groups with their trips and state, oldest first. Every group of the history is listed (not only those
// Journal sync still offers for writing): an answer here is the same device answer Journal sync reads.
export function boundaryGroups(candidates, flat = {}, other = {}) {
  if (!candidates || !candidates.reconciled) return []
  const trips = new Map()
  for (const c of candidates.pending || []) {
    if (!c.check) continue
    if (!trips.has(c.check.key)) trips.set(c.check.key, [])
    trips.get(c.check.key).push(c)
  }
  return (candidates.checks || []).map((g) => {
    const mine = trips.get(g.key) || []
    const days = [...new Set(mine.map((c) => c.tradingDay || null).filter(Boolean))].sort()
    return {
      key: g.key, symbol: g.symbol, account: g.accountLabel, firstDay: g.firstDay, lastDay: g.lastDay,
      firstEntryMs: g.firstEntryMs, lastCloseMs: g.lastCloseMs, needsStart: Boolean(g.needsStart), needsEnd: Boolean(g.needsEnd),
      files: [...new Set([...(g.startFiles || []), ...(g.endFiles || [])])],
      trips: mine.length, days, grossCents: mine.reduce((s, c) => s + (Number.isFinite(c.grossCents) ? c.grossCents : 0), 0),
      state: groupState(g, flat, other),
      trail: answerTrail(g, flat, candidates.fileNames || {}, groupState(g, flat, other)),
    }
  })
}

// one account label of the snapshot -> what the review shows for it
function accountReview(a, groups) {
  const list = a.list || []
  const n = (s) => list.filter((t) => t.status === s).length
  const counted = list.filter((t) => COUNTED.has(t.status)).length
  const days = [...new Set(list.map((t) => t.day))].sort()
  // per group: the sessions (exit trading days) whose every round trip would be counted if THIS group were confirmed
  // (the same COUNTED rule; an upper bound, nothing assumed): what the answer can make eligible for order-based figures
  const byDay = new Map()
  for (const t of list) { if (!byDay.has(t.day)) byDay.set(t.day, []); byDay.get(t.day).push(t) }
  const mine = groups.filter((g) => g.account === a.account).map((g) => {
    const inGroup = list.filter((t) => t.checkKey === g.key)
    const gDays = [...new Set(inGroup.map((t) => t.day))].sort()
    return {
      ...g,
      tripDays: gDays,
      countedNow: inGroup.filter((t) => COUNTED.has(t.status)).length,
      // a trip needs only ITS boundary facts (a first-day trip: coverage + start), so part of a group can be counted
      waitingNow: inGroup.filter((t) => t.status === 'check').length,
      sessionsIfConfirmed: gDays.filter((d) => byDay.get(d).every((t) => COUNTED.has(t.status) || t.checkKey === g.key)),
    }
  })
  const openGroups = mine.filter((g) => g.state === 'open' || g.state === 'partial')
  // per trading date: where its fees come from (the fee selector's own provenance; nothing recomputed here)
  const fees = ((a.feeLedger && a.feeLedger.days) || []).map((d) => ({
    day: d.day,
    kind: d.provenance === 'actual' ? 'typed' : d.provenance === 'actual-period' ? (d.summaryDayFeesCents != null ? 'summary-day' : 'summary-period') : d.provenance === 'estimated' ? 'estimated' : 'unknown',
    feesCents: d.provenance === 'actual' || d.provenance === 'estimated' ? d.feesCents : d.summaryDayFeesCents ?? null,
  }))
  return {
    account: a.account,
    trips: list.length,
    firstDay: days[0] || null,
    lastDay: days[days.length - 1] || null,
    days: days.length,
    files: (a.coverage && a.coverage.files) || 0,
    symbols: (a.coverage && a.coverage.symbols) || [],
    grossCents: a.money && Number.isFinite(a.money.grossCents) ? a.money.grossCents : null,
    counted,
    waiting: { check: n('check'), edge: n('edge'), provisional: n('provisional'), ineligible: n('ineligible') },
    groups: mine,
    openGroups: openGroups.length,
    openTrips: openGroups.reduce((s, g) => s + g.waitingNow, 0),
    declinedGroups: mine.filter((g) => g.state === 'declined').length,
    unsureGroups: mine.filter((g) => g.state === 'unsure').length,
    fees,
    feesNeedAttention: fees.some((f) => f.kind === 'unknown'),
  }
}

// -> { state: 'none' | 'withheld' | 'ready', archived, label, trips, accounts: [...], openGroups, openTrips, next }
// next: the ONE suggested action ('boundaries' | 'fees' | 'performance'), never a requirement — every action stays open.
export function importReview({ snap, candidates = null, flat = {}, other = {} } = {}) {
  if (!snap) return { state: 'none', accounts: [], trips: 0, openGroups: 0, openTrips: 0, next: 'import' }
  const archived = Boolean(snap.history && snap.history.archived)
  const label = (snap.history && snap.history.label) || null
  if (snap.status !== 'ready') return { state: 'withheld', archived, label, accounts: [], trips: 0, openGroups: 0, openTrips: 0, failedChecks: snap.failedChecks || 0, next: 'reconcile' }
  const groups = boundaryGroups(candidates, flat, other)
  const accounts = (snap.accounts || []).map((a) => accountReview(a, groups))
  const openGroups = accounts.reduce((s, a) => s + a.openGroups, 0)
  const openTrips = accounts.reduce((s, a) => s + a.openTrips, 0)
  const trips = accounts.reduce((s, a) => s + a.trips, 0)
  const next = openGroups ? 'boundaries' : accounts.some((a) => a.feesNeedAttention) ? 'fees' : 'performance'
  // checksKnown: the flat-check groups have been read (journalCandidates reconciled) — never "none needed" before that
  const checksKnown = Boolean(candidates && candidates.reconciled)
  return { state: trips ? 'ready' : 'none', archived, label, accounts, trips, openGroups, openTrips, groups, checksKnown, next }
}

// Whether the export-boundary questions can be answered from this state -> null (yes) | the reason:
//   'signed-out'  answers are kept per signed-in user on this device;
//   'sync-paused' the account's reset state is unknown OR NOT READ YET (a cloud build whose reset record has not been
//                 read): never treated as "no reset" (financial review M1);
//   'sync-off'    after a reset of the trading data (csvSyncOff truthy).
// cloudDb: the build has a cloud database; ew: the erase watch state (erase/guard.js) or null; csvSyncOff: App's value.
export function boundaryAvailability({ signedIn, cloudDb, ew, csvSyncOff }) {
  if (!signedIn) return 'signed-out'
  if (csvSyncOff === 'unknown' || (cloudDb && (!ew || ew.resetState == null))) return 'sync-paused'
  if (csvSyncOff) return 'sync-off'
  return null
}

// a stable signature of the imported history (account labels, trip counts, date span): a NEW import changes it
export function reviewSignature(r) {
  if (!r || r.state !== 'ready') return null
  return r.accounts.map((a) => `${a.account}:${a.trips}:${a.firstDay}:${a.lastDay}`).join('|')
}
