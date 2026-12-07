// V2.4 TRADING INTELLIGENCE — COMPARISONS. PURE, deterministic: the ONLY source of the Lab's factual statements.
//
//   * descriptive statistics only: count, total, mean, median, range, sessions up / down / flat — no p-values, no
//     confidence percentages, no prediction;
//   * one account label and one contract root per comparison (gross dollars of ES and MES, or of different accounts, are
//     never pooled); sessions of another root are excluded and named;
//   * a session enters only when COMPLETE (every round trip counted) and its group value is known with a strong link;
//     every excluded session is counted under its reason;
//   * below INTEL_RULES minimums the answer is 'insufficient' — the groups' counts are shown, their money is not.

import { INTEL_RULES } from './intelConfig.js'

const sum = (xs) => xs.reduce((a, b) => a + b, 0)
export function median(xs) {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2)
}

export function stats(values) {
  const n = values.length
  if (!n) return { n: 0, totalCents: 0, meanCents: null, medianCents: null, minCents: null, maxCents: null, up: 0, down: 0, flat: 0 }
  return {
    n, totalCents: sum(values), meanCents: Math.round(sum(values) / n), medianCents: median(values),
    minCents: Math.min(...values), maxCents: Math.max(...values),
    up: values.filter((v) => v > 0).length, down: values.filter((v) => v < 0).length, flat: values.filter((v) => v === 0).length,
  }
}

// The contract root most sessions traded (ties: alphabetical) — the root a comparison is made in.
export function mainRoot(sessions) {
  const c = new Map()
  for (const s of sessions) if (s.roots.length === 1) c.set(s.roots[0], (c.get(s.roots[0]) || 0) + 1)
  return [...c.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null
}

// sessions + classify(session) -> { group } | { exclude: reason } ; groups: [{ key, label }] in display order.
// -> { status: 'ok' | 'insufficient' | 'empty', groups: [{ key, label, sessions: [keys], ...stats, net }], excluded, root, n }
export function compareSessions(sessions, classify, groups, { root = mainRoot(sessions) } = {}) {
  const excluded = new Map()
  const exclude = (reason, s) => { if (!excluded.has(reason)) excluded.set(reason, []); excluded.get(reason).push(s.key) }
  const members = new Map(groups.map((g) => [g.key, []]))
  for (const s of sessions) {
    if (s.roots.length !== 1) { exclude('more than one contract root in the session', s); continue }
    if (s.roots[0] !== root) { exclude(`another contract (${s.roots[0]}; this comparison is ${root})`, s); continue }
    if (!s.complete) { exclude('not every round trip in the session is proven (flat check or export edge)', s); continue }
    const c = classify(s)
    if (!c || c.exclude) { exclude(c ? c.exclude : 'no value', s); continue }
    if (!members.has(c.group)) { exclude('outside the compared groups', s); continue }
    members.get(c.group).push(s)
  }
  const out = groups.map((g) => {
    const list = members.get(g.key)
    const st = stats(list.map((s) => s.grossCents))
    const netKnown = list.filter((s) => s.net.kind === 'net' || s.net.kind === 'summary-day')
    const est = list.filter((s) => s.net.kind === 'estimated')
    return {
      key: g.key, label: g.label, sessions: list.map((s) => s.key), ...st,
      net: {
        // supplied net only when EVERY session in the group has one; otherwise how many do (never a partial "net")
        supplied: netKnown.length, estimated: est.length, of: list.length,
        meanCents: list.length && netKnown.length === list.length ? Math.round(sum(netKnown.map((s) => s.net.cents)) / list.length) : null,
        estimatedMeanCents: list.length && est.length === list.length ? Math.round(sum(est.map((s) => s.net.cents)) / list.length) : null,
      },
    }
  })
  const n = sum(out.map((g) => g.n))
  // a group below MIN_GROUP_SESSIONS is 'too few': its count stays, its money is withheld and it is not compared
  const eligible = out.filter((g) => g.n >= INTEL_RULES.MIN_GROUP_SESSIONS)
  const enough = eligible.length >= 2 && sum(eligible.map((g) => g.n)) >= INTEL_RULES.MIN_LINKED_SESSIONS
  const status = n === 0 ? 'empty' : enough ? 'ok' : 'insufficient'
  // insufficient: the counts stay (what exists), the money is withheld (it would invite a conclusion)
  const hide = (g) => ({ ...g, tooFew: true, totalCents: null, meanCents: null, medianCents: null, minCents: null, maxCents: null, net: { ...g.net, meanCents: null, estimatedMeanCents: null } })
  const shown = out.map((g) => (status === 'ok' && g.n >= INTEL_RULES.MIN_GROUP_SESSIONS ? { ...g, tooFew: false } : hide(g)))
  return { status, groups: shown, excluded: [...excluded.entries()].map(([reason, keys]) => ({ reason, n: keys.length, sessions: keys })), root, n }
}

// Trade-level: counted round trips (one account, one root) split by a trip property -> same shape, per trip.
export function compareTrades(trips, classify, groups, { root }) {
  const excluded = new Map()
  const exclude = (reason, t) => { if (!excluded.has(reason)) excluded.set(reason, []); excluded.get(reason).push(t.tripKey) }
  const members = new Map(groups.map((g) => [g.key, []]))
  for (const t of trips) {
    if (t.root !== root) { exclude(`another contract (${t.root})`, t); continue }
    if (!t.counted) { exclude('round trip not proven complete', t); continue }
    const g = classify(t)
    if (!members.has(g)) { exclude('no value', t); continue }
    members.get(g).push(t)
  }
  const out = groups.map((g) => {
    const list = members.get(g.key)
    return { key: g.key, label: g.label, trips: list.map((t) => t.tripKey), days: new Set(list.map((t) => t.day)).size, ...stats(list.map((t) => t.grossCents)), holdMedianSec: median(list.map((t) => Math.round((t.exitMs - t.entryMs) / 1000))) }
  })
  const enough = out.every((g) => g.n >= INTEL_RULES.MIN_GROUP_TRADES && g.days >= INTEL_RULES.MIN_TRADE_DAYS)
  const n = sum(out.map((g) => g.n))
  const status = n === 0 ? 'empty' : enough ? 'ok' : 'insufficient'
  const shown = status === 'ok' ? out.map((g) => ({ ...g, tooFew: false })) : out.map((g) => ({ ...g, tooFew: true, totalCents: null, meanCents: null, medianCents: null, minCents: null, maxCents: null, holdMedianSec: null }))
  return { status, groups: shown, excluded: [...excluded.entries()].map(([reason, keys]) => ({ reason, n: keys.length })), root, n }
}

// The direction a 2-group comparison shows, from deterministic figures only.
//   'higher' | 'lower' (b vs a: mean AND median both move that way) | 'mixed' (they disagree, or one is tied) | 'none' (both
//   equal) | null (not 'ok')
export function direction(cmp, aKey, bKey) {
  if (!cmp || cmp.status !== 'ok') return null
  const a = cmp.groups.find((g) => g.key === aKey), b = cmp.groups.find((g) => g.key === bKey)
  if (!a || !b || a.tooFew || b.tooFew || a.meanCents == null || b.meanCents == null) return null
  const dm = Math.sign(b.meanCents - a.meanCents), dd = Math.sign(b.medianCents - a.medianCents)
  if (dm === 0 && dd === 0) return 'none'
  // review M2: one statistic tied, or the two disagreeing, is not a consistent difference
  if (dm === 0 || dd === 0 || dm !== dd) return 'mixed'
  return dm > 0 ? 'higher' : 'lower'
}
