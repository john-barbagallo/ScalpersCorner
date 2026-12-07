// TRADING INTELLIGENCE V1 — evidence-backed findings in the trader's OWN imported trades. PURE, deterministic,
// retrospective. It describes associations it can count; it never says why something happened, never infers an emotion,
// never estimates money "saved" and never advises a trade.
//
// No new reconstruction and no new statistics engine. Every figure comes from what the cockpit already computes:
//   * entries + their features (previous new position, the trade that had CLOSED before, losing run, rolling 1 / 5 min
//     counts) — guard/detect.js entryEvents / features, i.e. the Lab's reconstructed round trips (one round trip = one
//     trade; fills, scale-ins, exits and CSV rows are never counted as trades);
//   * evidence status per trade — execution/evidence.js statusIndex (proven by the files, or the owner's flat check);
//   * win / loss / average — review/analytics.js resultStats (gross cents; a scratch is neither);
//   * named session windows — engine/gates.js SESSION_WINDOWS (read only), as Performance › Time of day;
//   * planned vs peak size — execution/insights.js rows (plan baseline qty vs management peak qty);
//   * setups — the trader's own confirmed ideas and their setup tag (review/ideas.js).
//
// Evidence rule: a finding counts ONLY entries with complete evidence (guard: proven or owner-confirmed, not provisional);
// the others are counted and named apart, never dropped silently and never added in. A finding is SUPPORTED only when both
// sides of its comparison reach FINDINGS.groupMin complete entries and together FINDINGS.totalMin; otherwise it is
// reported as "not enough evidence yet" with the counts it has. It is NOTABLE when its group's average gross result per
// trade sits below the rest's. Supported findings that are not notable are listed as checked, so silence is never read as
// "nothing was looked at".
//
// Scope: ONE account history (the Lab is per history, so evaluations are never mixed) and ONE account label inside it
// (accounts are never combined: the caller must choose). Features are computed on the account's whole stream BEFORE the
// filters, so a filter (dates, contract, setup) never changes what "the previous trade" or "the last loss" was.
// Imported files only: a cloud Journal copy of a trade is the same trade and is never added (`source` says so).

import { entryEvents, features } from '../guard/detect.js'
import { resultStats } from '../review/analytics.js'
import { SESSION_WINDOWS } from '../engine/gates.js'
import { etMinutesOfMs } from '../review/time.js'
import { FINDINGS } from './findingsConfig.js'
import { setupFoldKey } from '../journal/setupKey.js'

export const FINDINGS_VERSION = 'FINDINGS-1'
const sum = (xs) => xs.reduce((a, b) => a + b, 0)

// stats of one side, from entries (only complete ones are ever passed)
const side = (es) => {
  const s = resultStats(es.map((e) => e.grossCents))
  return { n: s.n, wins: s.wins, losses: s.losses, scratches: s.scratches, winRate: s.winRate, avgCents: s.avgCents, totalCents: s.totalCents }
}

// the filter options a history offers (account labels, trading days, contract roots, setup tags of confirmed ideas)
export function findingOptions(trips, decisions = null) {
  const ev = entryEvents(trips, null)
  const accounts = [...new Set(ev.map((e) => e.account))].sort()
  const days = [...new Set(ev.map((e) => e.day))].sort()
  const roots = [...new Set(ev.map((e) => e.root))].sort()
  const setups = setupIndex(decisions)
  return { accounts, days, roots, setups: [...new Set(setups.values())].sort((a, b) => a.localeCompare(b)) }
}

// tripKey -> setup tag (confirmed ideas with a non-empty tag; the trader's own words, trimmed). SC-035: compared by ONE
// fold (journal/setupKey.js: case and inner spaces ignored) — every spelling of a setup maps to the first one seen.
export function setupIndex(decisions) {
  const m = new Map()
  if (!decisions || !decisions.ideas) return m
  const first = new Map()
  for (const idea of Object.values(decisions.ideas)) {
    const tag = typeof idea.setupTag === 'string' ? idea.setupTag.trim() : ''
    if (!tag) continue
    const f = setupFoldKey(tag)
    if (!first.has(f)) first.set(f, tag)
    for (const k of idea.tripKeys || []) m.set(k, first.get(f))
  }
  return m
}

// filters: { account (required), from, to (trading days, inclusive), root, setup }
export function normalizeFilters(f, opts) {
  const account = f && opts.accounts.includes(f.account) ? f.account : opts.accounts[0] || null
  const day = (d) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null)
  let from = day(f && f.from), to = day(f && f.to)
  if (from && to && from > to) [from, to] = [to, from]
  return {
    account, from, to,
    root: f && opts.roots.includes(f.root) ? f.root : null,
    setup: f && opts.setups.includes(f.setup) ? f.setup : null,
  }
}

const windowOf = (ms) => {
  const m = etMinutesOfMs(ms)
  const w = SESSION_WINDOWS.find((x) => m >= x.open && m <= x.close)
  return w ? w.key : 'outside'
}
const windowLabel = (k) => { const w = SESSION_WINDOWS.find((x) => x.key === k); return w ? `window ${w.key} (${w.label})` : 'outside the named windows' }

// The candidate findings. Each: which entries are IN the group (pred over { e, f }), what it is compared with (the rest of
// the filtered entries unless `restPred`), and the voluntary rule it maps onto (Discipline Guard rule key + values) or
// null when no existing rule type fits (then it stays an observation; nothing is invented to fill the gap).
function definitions(cfg) {
  return [
    {
      key: 'post-loss-quick', kind: 'timing',
      title: `New positions within ${cfg.postLossMin} min of a losing close`,
      group: `entries made less than ${cfg.postLossMin} minutes after a trade closed with a gross loss (the latest losing close — a win in between does not end it, exactly as the pause rule counts)`,
      rest: 'every other entry in the same filter',
      // = judge(f, loss rule): the latest LOSING close, not merely the latest close (financial review H1)
      pred: ({ f }) => Boolean(f.lastLoss && f.minAfterLoss != null && f.minAfterLoss < cfg.postLossMin),
      lean: ({ f }) => (f.lastLoss ? [f.lastLoss] : []),
      tie: ({ f }) => f.closeTie,
      rule: { key: 'loss', values: { min: cfg.postLossMin } },
    },
    {
      key: 'losing-run', kind: 'timing',
      title: `New positions within ${cfg.runPauseMin} min after ${cfg.runN}+ losses in a row`,
      group: `entries made less than ${cfg.runPauseMin} minutes after the last of ${cfg.runN} or more gross losses in a row (same trading day)`,
      rest: 'every other entry in the same filter',
      // = judge(f, streak rule): the run AND the pause window (financial review H1)
      pred: ({ f }) => f.run >= cfg.runN && f.minAfterClose != null && f.minAfterClose < cfg.runPauseMin,
      lean: ({ f }) => f.runTrips,
      tie: ({ f }) => f.closeTie,
      rule: { key: 'streak', values: { n: cfg.runN, min: cfg.runPauseMin } },
    },
    {
      key: 'rapid-reentry', kind: 'timing',
      title: `New positions within ${cfg.rapidSec} s of the previous one`,
      group: `entries made less than ${cfg.rapidSec} seconds after the previous new position`,
      rest: 'every other entry in the same filter',
      pred: ({ f }) => f.prev != null && f.gapSec != null && f.gapSec < cfg.rapidSec,
      lean: ({ f }) => (f.prev ? [f.prev] : []),
      tie: ({ f }) => f.tieWithPrev,
      rule: { key: 'gap', values: { sec: cfg.rapidSec } },
    },
    {
      key: 'burst', kind: 'frequency',
      title: `Busy stretches: the ${ordinal(cfg.burstIn5)} or later new position within 5 minutes`,
      group: `entries that were at least the ${ordinal(cfg.burstIn5)} new position in the rolling 5 minutes ending at them`,
      rest: 'every other entry in the same filter',
      pred: ({ f }) => f.in5 >= cfg.burstIn5,
      lean: ({ f }) => f.win5.filter((x) => x !== f.e),
      tie: ({ f }) => f.sameSecondInWindow,
      rule: { key: 'window', values: { min: 5, max: cfg.burstIn5 - 1 } },
    },
    {
      key: 'late-in-day', kind: 'frequency',
      title: `Trades after the first ${cfg.dayCountAfter} of the day`,
      group: `the ${ordinal(cfg.dayCountAfter + 1)} and later new positions of a trading day (18:00 ET roll)`,
      rest: `the first ${cfg.dayCountAfter} new positions of each day`,
      pred: ({ seqInDay }) => seqInDay > cfg.dayCountAfter,
      lean: ({ dayBefore }) => dayBefore, // its place in the day is only as certain as the entries before it
      tie: () => false,
      rule: null,
      ruleNote: 'No voluntary rule type counts trades per day yet; your Session Check trade limit is where a daily count lives.',
    },
  ]
}
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`

// The finding for one group / rest split over the filtered entries.
function evaluate(def, items, cfg) {
  const inG = items.filter((x) => def.pred(x))
  const restAll = def.restPred ? items.filter((x) => def.restPred(x)) : items.filter((x) => !def.pred(x))
  // certainty: the entry AND every trade its membership leans on must have complete evidence, without an order tie
  const certain = (x) => x.e.complete && !def.tie(x) && def.lean(x).every((t) => t.complete)
  // financial review M5: the SAME certainty on both sides — a rest entry whose own evidence, or the trade that decided it
  // is not in the pattern, is unproven is not counted either (said as "not counted", like the group's)
  const g = inG.filter(certain), r = restAll.filter(certain)
  const uncertain = inG.length - g.length, uncertainRest = restAll.length - r.length
  const G = side(g.map((x) => x.e)), R = side(r.map((x) => x.e))
  const enough = G.n >= cfg.groupMin && R.n >= cfg.groupMin && G.n + R.n >= cfg.totalMin
  const notable = enough && G.avgCents != null && R.avgCents != null && G.avgCents < R.avgCents
  // strength (competitive study: show how far a pattern holds, never a confidence score): "repeated" only when the group
  // spans cfg.repeatDays trading days AND sits below the rest in both the older and the newer half of the counted entries
  let strength = null
  if (notable) {
    const days = new Set(g.map((x) => x.e.day)).size
    const allC = [...g, ...r].sort((a, b) => a.e.entryMs - b.e.entryMs)
    const mid = allC.length ? allC[Math.floor(allC.length / 2)].e.entryMs : 0
    const half = (older) => {
      const inH = (x) => (older ? x.e.entryMs < mid : x.e.entryMs >= mid)
      const a = side(g.filter(inH).map((x) => x.e)), b = side(r.filter(inH).map((x) => x.e))
      return a.n >= cfg.halfMin && b.n >= cfg.halfMin && a.avgCents < b.avgCents
    }
    strength = { days, olderHalf: half(true), newerHalf: half(false) }
    strength.level = days >= cfg.repeatDays && strength.olderHalf && strength.newerHalf ? 'repeated' : 'observed'
  }
  return {
    strength,
    key: def.key, kind: def.kind, title: def.title, groupText: def.group, restText: def.rest,
    group: G, rest: R, uncertain, uncertainRest,
    status: !inG.length ? 'absent' : !enough ? 'insufficient' : notable ? 'notable' : 'checked',
    need: { group: cfg.groupMin, rest: cfg.groupMin, total: cfg.totalMin },
    // the exact trades the finding is about: the counted ones first (entry order), then the uncertain ones (said as such)
    tripKeys: g.map((x) => x.e.tripKey),
    uncertainKeys: inG.filter((x) => !certain(x)).map((x) => x.e.tripKey),
    uncertainRestKeys: restAll.filter((x) => !certain(x)).map((x) => x.e.tripKey),
    restKeys: r.map((x) => x.e.tripKey),
    rule: def.rule, ruleNote: def.ruleNote || null,
    // ranking weight (never shown as money): how many counted trades, times how far their average sits below the rest
    weight: notable ? (R.avgCents - G.avgCents) * G.n : 0,
  }
}

// financial review H2: the weakest of N groups always sits below the pooled rest, so a "lowest of N" pattern is notable only
// when it held in both the older and the newer trades over cfg.repeatDays days; otherwise it is listed as checked. Either way
// the card says it was picked as the lowest.
function lowestOf(x, n, word, extra) {
  const out = { ...x, ...extra, pickedLowestOf: n, pickedWord: word }
  if (out.status === 'notable' && !(out.strength && out.strength.level === 'repeated')) return { ...out, status: 'checked', weight: 0, notRepeated: true }
  return out
}

// Weakest named session window against every other window (each window needs its own sample, like any group)
function windowFinding(items, cfg) {
  const by = new Map()
  for (const x of items) { const k = windowOf(x.e.entryMs); if (!by.has(k)) by.set(k, []); by.get(k).push(x) }
  const counted = [...by.entries()].map(([k, xs]) => ({ k, xs, c: xs.filter((x) => x.e.complete) })).filter((w) => w.c.length >= cfg.groupMin)
  if (counted.length < 2) {
    return { key: 'time-window', kind: 'time', title: 'Weakest trading window', groupText: 'entries in one named session window (ET entry time)', restText: 'entries in every other window', group: side([]), rest: side(items.filter((x) => x.e.complete).map((x) => x.e)), uncertain: 0, status: items.length ? 'insufficient' : 'absent', need: { group: cfg.groupMin, rest: cfg.groupMin, total: cfg.totalMin, windows: 2 }, tripKeys: [], uncertainKeys: [], restKeys: [], rule: null, ruleNote: null, weight: 0, windowsWithSample: counted.length }
  }
  const scored = counted.map((w) => ({ ...w, s: side(w.c.map((x) => x.e)) })).sort((a, b) => a.s.avgCents - b.s.avgCents || (a.k < b.k ? -1 : 1))
  const worst = scored[0]
  const def = {
    key: 'time-window', kind: 'time', title: `Entries in ${windowLabel(worst.k)}`, // e.g. "Entries in window A (Morning)"
    group: `entries made in ${windowLabel(worst.k)} (ET entry time; windows from the cockpit's session windows)`,
    rest: 'entries in every other window', pred: (x) => windowOf(x.e.entryMs) === worst.k, lean: () => [], tie: () => false,
    rule: null, ruleNote: 'No voluntary rule type covers a time of day; your Session Check window and the guide stay the place for it.',
  }
  return lowestOf(evaluate(def, items, cfg), counted.length, 'window', { window: worst.k, windowsWithSample: counted.length })
}

// Setups: the weakest tagged setup against the other tagged trades (untagged trades are not a setup and are left out)
function setupFinding(items, setups, cfg) {
  const tagged = items.filter((x) => setups.has(x.e.tripKey))
  const by = new Map()
  for (const x of tagged) { const k = setups.get(x.e.tripKey); if (!by.has(k)) by.set(k, []); by.get(k).push(x) }
  const counted = [...by.entries()].map(([k, xs]) => ({ k, c: xs.filter((x) => x.e.complete) })).filter((w) => w.c.length >= cfg.groupMin)
  const base = { key: 'setup', kind: 'setup', title: 'Weakest tagged setup', groupText: 'trades in one confirmed idea with this setup tag', restText: 'trades in your other tagged setups', rule: null, ruleNote: null }
  if (!tagged.length) return { ...base, group: side([]), rest: side([]), uncertain: 0, status: 'absent', need: { group: cfg.groupMin, rest: cfg.groupMin, total: cfg.totalMin, setups: 2 }, tripKeys: [], uncertainKeys: [], restKeys: [], weight: 0, setupsWithSample: 0 }
  if (counted.length < 2) return { ...base, group: side([]), rest: side(tagged.filter((x) => x.e.complete).map((x) => x.e)), uncertain: 0, status: 'insufficient', need: { group: cfg.groupMin, rest: cfg.groupMin, total: cfg.totalMin, setups: 2 }, tripKeys: [], uncertainKeys: [], restKeys: [], weight: 0, setupsWithSample: counted.length }
  const worst = counted.map((w) => ({ ...w, s: side(w.c.map((x) => x.e)) })).sort((a, b) => a.s.avgCents - b.s.avgCents || a.k.localeCompare(b.k))[0]
  const def = {
    ...base, title: `Trades tagged “${worst.k}”`, group: `trades in confirmed ideas you tagged “${worst.k}”`,
    pred: (x) => setups.get(x.e.tripKey) === worst.k, restPred: (x) => setups.has(x.e.tripKey) && setups.get(x.e.tripKey) !== worst.k,
    lean: () => [], tie: () => false, rest: base.restText,
    ruleNote: 'A setup is your own tag; no voluntary rule type covers it. Your playbook is the place to write what this setup needs.',
  }
  return lowestOf(evaluate(def, tagged, cfg), counted.length, 'setup', { setup: worst.k, setupsWithSample: counted.length })
}

// Planned versus actual size: trades with an attached plan whose peak position went above the planned contracts
// planRows: execution/insights.js rows ({ tripKey, plan, linkState, m: { peakQty } }) or null (no plans on this device)
function sizeFinding(items, planRows, cfg) {
  const base = { key: 'size-over-plan', kind: 'size', title: 'Positions larger than planned', groupText: 'trades with an attached plan whose peak position was above the planned contracts', restText: 'trades with an attached plan sized as planned or smaller', rule: null, ruleNote: 'No voluntary rule type caps size against a plan; Risk & size shows your planned contracts before the trade.' }
  const byKey = new Map((planRows || []).filter((x) => x.plan && x.linkState !== 'reimported').map((x) => [x.tripKey, x]))
  const withPlan = items.filter((x) => byKey.has(x.e.tripKey))
  if (!withPlan.length) return { ...base, group: side([]), rest: side([]), uncertain: 0, status: 'absent', need: { group: cfg.groupMin, rest: cfg.groupMin, total: cfg.totalMin }, tripKeys: [], uncertainKeys: [], restKeys: [], weight: 0, plansMissing: true }
  const over = (x) => { const p = byKey.get(x.e.tripKey); return p.m.peakQty > p.plan.baseline.qty }
  const def = { ...base, pred: over, restPred: (x) => !over(x), lean: () => [], tie: () => false, group: base.groupText, rest: base.restText }
  return evaluate(def, withPlan, cfg)
}

// trips: lab.trips (one history); index: statusIndex(execSnap) or null; filters: normalizeFilters output
// -> { version, filters, source, entries, complete, uncertain, findings: [ranked], checked, insufficient }
export function tradingFindings(trips, index, filters, { decisions = null, planRows = null, cfg = FINDINGS } = {}) {
  // a duplicate trade key (it never happens after the Lab's import dedupe) is still counted once
  const seen = new Set()
  const uniq = (trips || []).filter((t) => (seen.has(t.tripKey) ? false : (seen.add(t.tripKey), true)))
  const acct = filters.account
  const ev = entryEvents(uniq, index).filter((e) => e.account === acct)
  const F = features(ev, 'account')
  const setups = setupIndex(decisions)
  // the position of each entry in its trading day (entry order, the whole account), before any filter
  const seqOf = new Map()
  const perDay = new Map()
  for (const e of ev) { const n = (perDay.get(e.day) || 0) + 1; perDay.set(e.day, n); seqOf.set(e.tripKey, n) }
  const keep = (e) => (!filters.from || e.day >= filters.from) && (!filters.to || e.day <= filters.to) && (!filters.root || e.root === filters.root) && (!filters.setup || setups.get(e.tripKey) === filters.setup)
  const dayList = new Map()
  for (const e of ev) { if (!dayList.has(e.day)) dayList.set(e.day, []); dayList.get(e.day).push(e) }
  const items = ev.filter(keep).map((e) => ({ e, f: F.get(e.tripKey), seqInDay: seqOf.get(e.tripKey), dayBefore: dayList.get(e.day).slice(0, seqOf.get(e.tripKey) - 1) }))

  const all = [
    ...definitions(cfg).map((d) => evaluate(d, items, cfg)),
    windowFinding(items, cfg),
    sizeFinding(items, planRows, cfg),
    setupFinding(items, setups, cfg),
  ]
  // the same trades named twice (e.g. a burst that is also every rapid re-entry): the later one is kept only when it is
  // about different trades
  const ranked = all.filter((x) => x.status === 'notable').sort((a, b) => b.weight - a.weight || (a.key < b.key ? -1 : 1))
  const shown = []
  for (const x of ranked) {
    const sig = x.tripKeys.join(',')
    if (shown.some((y) => y.tripKeys.join(',') === sig)) continue
    shown.push(x)
  }
  const complete = items.filter((x) => x.e.complete).length
  return {
    version: FINDINGS_VERSION, filters, cfg,
    source: { trips: items.length, platforms: [...new Set(uniq.filter((t) => t.accountLabel === acct).map((t) => t.platform || 'tradovate'))].sort() },
    entries: items.length, complete, uncertain: items.length - complete,
    why: countBy(items.filter((x) => !x.e.complete).flatMap((x) => x.e.why)),
    findings: shown.slice(0, cfg.maxShown),
    checked: all.filter((x) => x.status === 'checked'),
    insufficient: all.filter((x) => x.status === 'insufficient'),
    absent: all.filter((x) => x.status === 'absent').map((x) => x.key),
    byKey: new Map(items.map((x) => [x.e.tripKey, x])),
    all,
  }
}

function countBy(xs) { const m = {}; for (const x of xs) m[x] = (m[x] || 0) + 1; return m }

// The rules a finding would leave in force: the current saved rules (or all off) with that one rule turned on at the
// finding's values — never looser than what is in force (a stricter or equal current rule is kept as it is).
// -> { rules, change: 'add' | 'tighten' | 'same' } | null (no rule type fits)
export function ruleFromFinding(finding, current) {
  if (!finding || !finding.rule) return null
  const k = finding.rule.key, v = finding.rule.values
  const base = JSON.parse(JSON.stringify(current))
  const cur = base[k]
  const next = { ...cur, ...v, on: true }
  if (cur.on) {
    // keep whichever is stricter, value by value
    if (k === 'loss') next.min = Math.max(cur.min, v.min)
    if (k === 'gap') next.sec = Math.max(cur.sec, v.sec)
    if (k === 'streak') { next.n = Math.min(cur.n, v.n); next.min = Math.max(cur.min, v.min) }
    if (k === 'window') { next.min = Math.max(cur.min, v.min); next.max = Math.min(cur.max, v.max) }
  }
  base[k] = next
  const change = !cur.on ? 'add' : JSON.stringify(cur) === JSON.stringify(next) ? 'same' : 'tighten'
  return { rules: base, change }
}

// Progress after an adopted rule. adoption: the stored record (findingStore.js) with the finding's own evidence as it was
// when adopted. Now: the same rule (the values adopted, not today's), measured on the entries made AT OR AFTER the
// adoption instant in the same history and account. The original evidence is never recomputed or replaced.
// -> { before (stored), after: { entries, complete, inside, insideShare, insideStats, outsideStats, days }, enough,
//      need: { trades, days }, remaining: { trades, days }, beforeShare }
export function progressSince(adoption, trips, index, { cfg = FINDINGS, decisions = null } = {}) {
  const ev = entryEvents(trips || [], index).filter((e) => e.account === adoption.account)
  // financial review M2: the contract / setup filter the finding was adopted under is applied afterwards too (like for like);
  // its dates are not (the comparison is about what came AFTER)
  const af = adoption.filters || {}
  const setups = af.setup ? setupIndex(decisions) : null
  const keepF = (e) => (!af.root || e.root === af.root) && (!af.setup || setups.get(e.tripKey) === af.setup)
  const F = features(ev, 'account')
  // a comparison the trader stopped tracking ends at that instant (the rule itself is untouched)
  const after = ev.filter((e) => e.entryMs >= adoption.at && (adoption.endedAt == null || e.entryMs < adoption.endedAt))
  const def = definitions(cfg).find((d) => d.key === adoption.finding)
  const pred = def ? def.pred : () => false
  const seqOf = new Map(); const perDay = new Map()
  for (const e of ev) { const n = (perDay.get(e.day) || 0) + 1; perDay.set(e.day, n); seqOf.set(e.tripKey, n) }
  const dayList = new Map()
  for (const e of ev) { if (!dayList.has(e.day)) dayList.set(e.day, []); dayList.get(e.day).push(e) }
  const items = after.filter(keepF).map((e) => ({ e, f: F.get(e.tripKey), seqInDay: seqOf.get(e.tripKey), dayBefore: dayList.get(e.day).slice(0, seqOf.get(e.tripKey) - 1) }))
  const counted = items.filter((x) => x.e.complete && (!def || (!def.tie(x) && def.lean(x).every((t) => t.complete))))
  const inside = counted.filter(pred), outside = counted.filter((x) => !pred(x))
  const countedDays = new Set(counted.map((x) => x.e.day)).size
  const b = adoption.evidence
  const beforeTotal = b.group.n + b.rest.n
  return {
    before: b, beforeShare: beforeTotal ? b.group.n / beforeTotal : null,
    after: {
      entries: items.length, complete: counted.length, uncertain: items.length - counted.length,
      inside: inside.length, insideShare: counted.length ? inside.length / counted.length : null,
      insideStats: side(inside.map((x) => x.e)), outsideStats: side(outside.map((x) => x.e)),
      tripKeys: inside.map((x) => x.e.tripKey),
      days: countedDays, // distinct trading days among the COUNTED entries (uncounted trades never make a day)
    },
    // both floors, inclusive: the comparison is shown only from progressMin counted entries over progressDays trading days
    enough: counted.length >= cfg.progressMin && countedDays >= cfg.progressDays,
    need: { trades: cfg.progressMin, days: cfg.progressDays },
    remaining: { trades: Math.max(0, cfg.progressMin - counted.length), days: Math.max(0, cfg.progressDays - countedDays) },
  }
}

export const __test = { definitions, windowOf, sum }
