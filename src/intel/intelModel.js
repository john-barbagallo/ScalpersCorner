// V2.4 TRADING INTELLIGENCE LAB — the model the panel shows. PURE, deterministic (no React, storage, network or clock
// except `nowMs` passed in). Every number and every sentence the Lab shows comes from here.
//
// Information hierarchy (brief Phase 4): what the evidence says -> what is worth investigating -> why it matters -> how
// much data supports it -> what cannot be concluded -> which sessions / trades support it.
//
// Scope: ONE account history (the one open in the cockpit — an archived evaluation's is shown only when it is open) and
// ONE account label within it. Nothing is combined across histories, evaluations, users or labels.

import { sessionsOf } from './sessions.js'
import { linkSession, snapshotObservations, READINESS_FIELDS } from './link.js'
import { compareSessions, compareTrades, direction, mainRoot } from './compare.js'
import { INTEL_RULES, READINESS_SPLITS, ATR_ORDER, VIX_ORDER, SESSION_WINDOW, TRADE_LIMIT, ATR_EDGES, VIX_EDGES } from './intelConfig.js'
import { isCounted } from '../review/executionSnapshot.js'
import { symbolRoot } from '../review/performance.js'
import { recordKind } from '../journal/journalView.js'
import { isCountableCsv } from '../journal/csvConfirmState.js'

export const INTEL_VERSION = 'INTEL-1'

const money = (c) => (c == null ? '—' : `${c < 0 ? '−' : c > 0 ? '+' : ''}$${(Math.abs(c) / 100).toFixed(2)}`)
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const fmtMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

// ---- discipline evidence per session ---------------------------------------------------------------------------------
function rulesFor(session, csvBySync) {
  let yes = 0, no = 0
  for (const id of session.syncIds) {
    const r = csvBySync.get(id)
    if (!r) continue
    if (r.outcome.ruleAdherence === true) yes++
    else if (r.outcome.ruleAdherence === false) no++
  }
  return { yes, no, answered: yes + no, of: session.n }
}
function commitmentsFor(session, disc) {
  let followed = 0, notFollowed = 0
  const cs = (disc && disc.commitments) || {}
  for (const a of Object.values((disc && disc.assessments) || {})) {
    if (a.day !== session.day) continue
    const c = cs[a.commitmentId]
    if (!c || (c.account != null && c.account !== session.account)) continue
    if (a.answer === 'followed') followed++
    else if (a.answer === 'not_followed') notFollowed++
  }
  return { followed, notFollowed }
}

const byIdSig = (c) => c.cmp.groups.map((g) => [...g.sessions].sort().join(',')).join('|')

// ---- statements (deterministic templates; never causal) ----------------------------------------------------------------
function statement(c) {
  const dir = c.dir
  if (c.cmp.status === 'empty') return { kind: 'empty', text: `No complete session has this evidence yet.` }
  if (c.cmp.status === 'insufficient') {
    const counts = c.cmp.groups.map((g) => `${g.label}: ${g.n}`).join(' · ')
    return { kind: 'insufficient', text: `Not enough evidence yet. A comparison needs at least ${INTEL_RULES.MIN_GROUP_SESSIONS} complete, linked sessions in each of two groups and ${INTEL_RULES.MIN_LINKED_SESSIONS} in all (${counts}).` }
  }
  if (!c.a || !c.b) return { kind: 'groups', text: `Across ${plural(c.cmp.n, 'complete, linked session')}, the groups marked with figures meet the minimum sample (the others show their count only). Compare their gross results; this describes what happened, not why.` }
  const A = c.cmp.groups.find((g) => g.key === c.a), B = c.cmp.groups.find((g) => g.key === c.b)
  const nn = A.n + B.n
  const base = `Across ${plural(nn, c.linked ? 'linked session' : 'complete session')} (${A.n} + ${B.n}),`
  if (dir === 'none') return { kind: 'none', text: `${base} the two groups' average and median gross results were the same.` }
  if (dir === 'mixed') return { kind: 'mixed', text: `${base} the average and the median do not move the same way (average ${money(B.meanCents)} vs ${money(A.meanCents)}, median ${money(B.medianCents)} vs ${money(A.medianCents)}). No consistent difference.` }
  return { kind: 'association', text: `${base} the ${B.label.toLowerCase()} group had a ${dir} average gross result (${money(B.meanCents)} vs ${money(A.meanCents)}; median ${money(B.medianCents)} vs ${money(A.medianCents)}). This is an observed association, not proof that ${c.cause} caused the difference.` }
}

// ---- the model -------------------------------------------------------------------------------------------------------------
// input: { snap (executionSnapshot), account, historyId, evalId, mode: 'workspace'|'legacy', obs, obsInvalid, journal,
//          declarations ({ [tradeDate]: session doc } for the open evaluation), dayNotes, discipline, audit (events) }
export function intelligenceModel(input) {
  const { snap, historyId = null, evalId = null, mode = 'legacy', obs = [], obsInvalid = false, journal = [], declarations = {}, dayNotes = {}, discipline = null, audit = [], notesShared = false } = input || {}
  if (!snap) return { v: INTEL_VERSION, status: 'no-history' }
  if (snap.status !== 'ready') return { v: INTEL_VERSION, status: 'withheld', failedChecks: snap.failedChecks || 0 }
  const labels = snap.accounts.map((a) => a.account)
  const block = snap.accounts.find((a) => a.account === input.account) || snap.accounts[0]
  if (!block) return { v: INTEL_VERSION, status: 'no-history' }

  const snaps = snapshotObservations(journal)
  const csvBySync = new Map(journal.filter((r) => recordKind(r) === 'csv' && r.csvSource && r.csvSource.syncId && isCountableCsv(r, journal)).map((r) => [r.csvSource.syncId, r]))
  const reachedDays = new Set((audit || []).filter((e) => e.kind === 'reached').map((e) => e.tradeDate))

  // final review M-A: the Session Check is per trader and trade date, not per label — a rating is pre-trade only when it
  // was made before the FIRST trade of that day in this history, whichever account label traded first
  const dayFirst = new Map()
  for (const a of snap.accounts) for (const t of a.list) if (!dayFirst.has(t.day) || t.entryMs < dayFirst.get(t.day)) dayFirst.set(t.day, t.entryMs)
  const sessions = sessionsOf(block).map((s) => {
    const dayFirstEntryMs = dayFirst.get(s.day) ?? s.firstEntryMs
    const link = linkSession({ ...s, firstEntryMs: dayFirstEntryMs }, { obs, snaps, historyId, evalId, mode })
    const note = dayNotes[`${s.account}|${s.day}`] || null
    const decl = declarations[s.day] && declarations[s.day].declaration ? declarations[s.day].declaration : null
    return {
      ...s, link, dayFirstEntryMs, otherLabelFirst: dayFirstEntryMs < s.firstEntryMs,
      plan: note && note.plan ? note.plan : null,
      // review M1: without evaluations, day notes are kept per label + day for the whole device; with several account
      // histories on it, a note cannot be tied to THIS history's session: shown, never compared
      planShared: Boolean(notesShared && note && note.plan),
      rules: rulesFor(s, csvBySync),
      commitments: commitmentsFor(s, discipline),
      declaration: decl ? { status: decl.status, accountsOnDate: labels.length } : null,
      limitReached: reachedDays.has(s.day), // this DEVICE's limit log for the trade date (not tied to an account)
    }
  })
  const root = mainRoot(sessions)
  const trips = block.list.map((t) => ({ ...t, root: symbolRoot(t.symbol), counted: isCounted(t.status) }))

  // ---- comparisons ---------------------------------------------------------------------------------------------------
  const linkReason = (x) => (x.status === 'after-start' ? 'recorded only after the first trade of the session'
    : x.status === 'conflict' ? 'two sources disagree about the value'
      : x.status === 'none' ? 'not recorded for this session'
        : x.basis === 'date-only' ? 'only the date matches (no evaluation or history on the record)' : 'not linked')
  const strongField = (s, f) => { const x = s.link.fields[f]; return x.status === 'pre-trade' && (x.basis === 'history' || x.basis === 'evaluation') ? x : null }
  const comparisons = []
  const add = (c) => { c.linked = c.section === 'readiness' || c.section === 'market'; c.dir = c.a && c.b ? direction(c.cmp, c.a, c.b) : null; c.statement = statement(c); comparisons.push(c) }

  for (const sp of READINESS_SPLITS) {
    const cmp = compareSessions(sessions, (s) => { const x = strongField(s, sp.field); return x ? { group: sp.groupOf(x.value) } : { exclude: `${sp.title.toLowerCase()} ${linkReason(s.link.fields[sp.field])}` } }, [sp.lo, sp.hi], { root })
    add({ id: `readiness-${sp.key}`, section: 'readiness', title: `${sp.title} before the first trade`, rule: `Groups follow ${sp.rule}. Only a rating made before the first trade of that day (any account) counts.`, cause: `${sp.title.toLowerCase()}`, cmp, a: sp.ok, b: sp.flag })
  }
  add({ id: 'readiness-gate', section: 'readiness', title: 'Readiness check before the first trade', rule: 'Passed or failed by the Session Check\'s own worst-of rule, only when focus, stress and sleep were all rated before the first entry.', cause: 'the readiness result',
    cmp: compareSessions(sessions, (s) => (s.link.gate == null ? { exclude: s.link.readinessStatus === 'after-start' ? 'readiness recorded only after the first trade' : 'focus, stress and sleep were not all rated before the first trade' } : { group: s.link.gate ? 'pass' : 'fail' }), [{ key: 'pass', label: 'Readiness passed' }, { key: 'fail', label: 'Readiness failed' }], { root }), a: 'pass', b: 'fail' })

  add({ id: 'market-atr', section: 'market', title: 'ATR state before the first trade', rule: `The engine's own ATR buckets (ATR ÷ your baseline: LOW < ${ATR_EDGES.lowBelow}×, NORMAL ≤ ${ATR_EDGES.normalUpTo}×, HIGH ≤ ${ATR_EDGES.highUpTo}×, EXTREME above). Both values must have been entered before the first trade of the day.`, cause: 'volatility',
    cmp: compareSessions(sessions, (s) => (s.link.atr ? { group: s.link.atr.state } : { exclude: 'ATR and baseline were not both entered before the first trade' }), ATR_ORDER.map((k) => ({ key: k, label: `ATR ${k}` })), { root }), a: null, b: null })
  add({ id: 'market-vix', section: 'market', title: 'VIX bucket before the first trade', rule: `The Session Check's VIX buckets (< ${VIX_EDGES.lowBelow} LOW, ${VIX_EDGES.lowBelow}–${VIX_EDGES.normalUpTo} NORMAL, > ${VIX_EDGES.normalUpTo} HIGH): a confirmed previous-close feed value or your own entry, made before the first trade of the day. No VIX history is fetched or invented.`, cause: 'the VIX level',
    cmp: compareSessions(sessions, (s) => (s.link.vix ? { group: s.link.vix.bucket } : { exclude: 'no VIX bucket entered before the first trade' }), VIX_ORDER.map((k) => ({ key: k, label: `VIX ${k}` })), { root }), a: null, b: null })
  add({ id: 'timing-window', section: 'execution', title: 'First entry inside or outside your session window', rule: `Your Session Check trading window, ${fmtMin(SESSION_WINDOW.open)}–${fmtMin(SESSION_WINDOW.close)} ET (${fmtMin(SESSION_WINDOW.close)} itself is outside), by the first entry's time in the CSV.`, cause: 'the entry time',
    cmp: compareSessions(sessions, (s) => ({ group: s.firstEntryEtMin >= SESSION_WINDOW.open && s.firstEntryEtMin < SESSION_WINDOW.close ? 'inside' : 'outside' }), [{ key: 'inside', label: 'Started inside the window' }, { key: 'outside', label: 'Started outside the window' }], { root }), a: 'inside', b: 'outside' })
  add({ id: 'frequency', section: 'execution', title: `Round trips per session: ${TRADE_LIMIT} or fewer vs more than ${TRADE_LIMIT}`, rule: `Your daily trade limit is ${TRADE_LIMIT}. Round trips reconstructed from the CSV are counted (a scaled position is one round trip), which can differ from the broker's trade count.`, cause: 'the number of trades',
    cmp: compareSessions(sessions, (s) => ({ group: s.n <= TRADE_LIMIT ? 'within' : 'above' }), [{ key: 'within', label: `${TRADE_LIMIT} or fewer round trips` }, { key: 'above', label: `More than ${TRADE_LIMIT} round trips` }], { root }), a: 'within', b: 'above' })
  add({ id: 'discipline-plan', section: 'discipline', title: '"Did I follow my plan?" (your day note)', rule: 'Your own answer in the day note of that account and day. A day without an answer is left out — never read as "yes".', cause: 'following the plan',
    cmp: compareSessions(sessions, (s) => (!s.plan ? { exclude: 'no plan answer in the day note' } : s.planShared ? { exclude: 'the day note is not tied to one account history (several histories on this device, no evaluations)' } : { group: s.plan === 'yes' ? 'yes' : 'not' }), [{ key: 'yes', label: 'Plan followed' }, { key: 'not', label: 'Plan partly or not followed' }], { root }), a: 'yes', b: 'not' })
  add({ id: 'discipline-rules', section: 'discipline', title: 'Rule answers on your confirmed Journal trades', rule: 'Every round trip of the session confirmed in the Journal with a rule answer. Sessions with any unanswered round trip are left out.', cause: 'rule adherence',
    cmp: compareSessions(sessions, (s) => (s.rules.answered < s.n ? { exclude: s.rules.answered ? 'not every round trip has a rule answer' : 'no rule answers (round trips not confirmed in the Journal)' } : { group: s.rules.no ? 'broke' : 'kept' }), [{ key: 'kept', label: 'Rules followed on every trade' }, { key: 'broke', label: 'A rule broken on at least one trade' }], { root }), a: 'kept', b: 'broke' })

  // trade level: long vs short (counted round trips)
  const sides = compareTrades(trips, (t) => (t.direction === 'long' || t.direction === 'short' ? t.direction : null), [{ key: 'long', label: 'Long' }, { key: 'short', label: 'Short' }], { root })
  const hold = compareTrades(trips, (t) => (t.grossCents > 0 ? 'win' : t.grossCents < 0 ? 'loss' : null), [{ key: 'win', label: 'Winning round trips' }, { key: 'loss', label: 'Losing round trips' }], { root })

  // ---- observations that are counts, not comparisons --------------------------------------------------------------------
  const pathKnown = sessions.filter((s) => s.complete && s.path && s.path.highCents > 0)
  const gave = pathKnown.filter((s) => s.path.gaveBackMost)
  const giveback = { n: pathKnown.length, gave: gave.length, sessions: gave.map((s) => s.key), enough: pathKnown.length >= INTEL_RULES.MIN_LINKED_SESSIONS }

  // ---- coverage ----------------------------------------------------------------------------------------------------------
  const count = (p) => sessions.filter(p).length
  const coverage = {
    sessions: sessions.length,
    complete: count((s) => s.complete),
    root, otherRoot: count((s) => s.roots.length !== 1 || s.roots[0] !== root),
    readiness: {
      linked: count((s) => s.link.readinessStatus === 'linked'),
      partial: count((s) => s.link.readinessStatus === 'partial'),
      after: count((s) => s.link.readinessStatus === 'after-start'),
      dateOnly: count((s) => s.link.readinessStatus === 'date-only'),
      conflict: count((s) => s.link.readinessStatus === 'conflict'),
      none: count((s) => s.link.readinessStatus === 'none'),
      fromLog: count((s) => READINESS_FIELDS.some((f) => s.link.fields[f].kind === 'log' && s.link.fields[f].status === 'pre-trade')),
      fromSnapshot: count((s) => READINESS_FIELDS.some((f) => s.link.fields[f].kind === 'snapshot' && s.link.fields[f].status === 'pre-trade')),
      changedBeforeFirst: count((s) => READINESS_FIELDS.some((f) => s.link.fields[f].changes > 1)),
    },
    market: { atr: count((s) => s.link.atr), vix: count((s) => s.link.vix), vixFeed: count((s) => s.link.vix && s.link.vix.src === 'feed' && s.link.vix.close) },
    discipline: { plan: count((s) => s.plan), rulesAll: count((s) => s.rules.answered === s.n), rulesSome: count((s) => s.rules.answered > 0 && s.rules.answered < s.n), commitments: count((s) => s.commitments.followed + s.commitments.notFollowed > 0), declared: count((s) => s.declaration) },
    net: { supplied: count((s) => s.net.kind === 'net' || s.net.kind === 'summary-day'), estimated: count((s) => s.net.kind === 'estimated'), period: count((s) => s.net.kind === 'period'), unknown: count((s) => s.net.kind === 'unknown') },
    logInvalid: Boolean(obsInvalid),
    logSince: obs.length ? obs.reduce((m, o) => (o.d < m ? o.d : m), obs[0].d) : null,
  }

  // ---- findings: what is worth investigating (eligible, consistent direction), largest median gap first -------------------
  const ranked = comparisons.filter((c) => c.statement.kind === 'association')
    .map((c) => { const A = c.cmp.groups.find((g) => g.key === c.a), B = c.cmp.groups.find((g) => g.key === c.b); return { id: c.id, gap: Math.abs(B.medianCents - A.medianCents) } })
    .sort((x, y) => y.gap - x.gap || (x.id < y.id ? -1 : 1)).map((x) => x.id)
  // two comparisons that split exactly the same sessions the same way say one thing: listed once, the other NAMED with it
  const sigOf = (k) => byIdSig(comparisons.find((c) => c.id === k))
  const worth = ranked.filter((id, i) => ranked.slice(0, i).every((k) => sigOf(k) !== sigOf(id)))
  const sameAs = Object.fromEntries(worth.map((id) => [id, ranked.filter((k) => k !== id && sigOf(k) === sigOf(id))]))

  return {
    v: INTEL_VERSION, status: 'ready',
    history: snap.history, labels, account: block.account, evalId, mode,
    firstDay: sessions.length ? sessions[0].day : null, lastDay: sessions.length ? sessions[sessions.length - 1].day : null,
    sessions, coverage, comparisons, trades: { sides, hold }, giveback, worth, sameAs,
    selfAttributed: true,
  }
}

// The deliberately unavailable insights — always shown, so their absence is never mistaken for "no problem".
export const UNAVAILABLE = Object.freeze([
  { id: 'cause', title: 'Why a result happened', why: 'Every comparison here is an observed association between your own records. None of them can show that one thing caused another.' },
  { id: 'readiness-past', title: 'Readiness before this device started its log', why: 'The Session Check used to keep focus, stress and sleep only until the 18:00 ET roll. Earlier days have no record (except values saved with Log trade), and none is invented.' },
  { id: 'market-past', title: 'Historical VIX or ATR', why: 'The app only knows the VIX close or ATR you confirmed or typed in the Session Check. It does not fetch or rebuild past market conditions.' },
  { id: 'mae', title: 'How far a trade went for or against you (MAE / MFE)', why: 'That needs price data during each trade. The Performance CSV has only entry and exit fills.' },
  { id: 'trade-net', title: 'After-fee result of a single trade', why: 'Fees are known per day (typed, or a broker summary) or estimated from a rate. A day\'s fees are never split across its trades.' },
  { id: 'limit-account', title: 'Which account reached a limit', why: 'The limit record is kept per device and trade date, not per account or evaluation. It is shown on the session, never compared.' },
  { id: 'other-device', title: 'Readiness entered on another device', why: 'The observation log stays on the device where you entered the values. To carry it to another browser, download Daily notes & discipline (Accounts & backup) there and restore the file here.' },
])
