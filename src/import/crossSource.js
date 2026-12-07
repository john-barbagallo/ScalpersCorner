// V2.3 MULTI-PLATFORM IMPORT — the same activity described by TWO sources. PURE.
//
// Within one report type, overlap is settled by the source's own ids (store.js: same fill pair = counted once).
// ACROSS sources (two platforms, or one platform's Trades and Executions reports) there is no shared id, so
// "the same trade" can only be suspected from its content. A suspected duplicate is never merged and never
// counted twice: the import is HELD with an actionable message. Historical results are never changed by a
// second source describing the same trades.

const HOUR = 3_600_000

// activity: { adapterId, platform, accountLabel, root, direction, qty, entryMs, exitMs, entryPrice, exitPrice, line? }
const samePrices = (a, b) => Math.abs(a.entryPrice - b.entryPrice) < 1e-9 && Math.abs(a.exitPrice - b.exitPrice) < 1e-9
const sameShape = (a, b) => a.root === b.root && a.direction === b.direction && a.qty === b.qty && samePrices(a, b)

// whole-hour shift (1..14 h) with the same minutes/seconds: the same trades read in another time zone
function hourShift(a, b, tol) {
  const d = b.entryMs - a.entryMs
  const h = Math.round(d / HOUR)
  if (h === 0 || Math.abs(h) > 14) return 0
  return Math.abs(d - h * HOUR) <= tol && Math.abs((b.exitMs - a.exitMs) - h * HOUR) <= tol ? h : 0
}

// -> { matches: [{ existing, incoming, kind: 'same-time' | 'zone-shift', hours? }],
//      windows: [{ accountLabel, root, existingAdapterIds, from, to }] }
//   matches  — a trade in the new file that has an identical twin from ANOTHER source
//   windows  — the new file covers the same account + instrument + time span as another source (no twin found,
//              but nothing proves the trades differ: e.g. a Trades report vs an Executions report of the same day)
export function crossSourceOverlaps(existing, incoming, { toleranceMs = 1000 } = {}) {
  const matches = []
  const others = (inc) => existing.filter((e) => e.adapterId !== inc.adapterId)
  for (const inc of incoming) {
    for (const ex of others(inc)) {
      if (!sameShape(ex, inc)) continue
      if (Math.abs(ex.entryMs - inc.entryMs) <= toleranceMs && Math.abs(ex.exitMs - inc.exitMs) <= toleranceMs) { matches.push({ existing: ex, incoming: inc, kind: 'same-time' }); break }
      const h = hourShift(ex, inc, toleranceMs)
      if (h) { matches.push({ existing: ex, incoming: inc, kind: 'zone-shift', hours: h }); break }
    }
  }
  const windows = []
  const group = (list) => {
    const m = new Map()
    for (const r of list) {
      const k = `${r.accountLabel}\u0000${r.root}`
      const g = m.get(k) || { accountLabel: r.accountLabel, root: r.root, from: Infinity, to: -Infinity, adapterIds: new Set() }
      g.from = Math.min(g.from, r.entryMs); g.to = Math.max(g.to, r.exitMs); g.adapterIds.add(r.adapterId)
      m.set(k, g)
    }
    return m
  }
  const ex = group(existing)
  for (const [k, g] of group(incoming)) {
    const e = ex.get(k)
    if (!e) continue
    const otherIds = [...e.adapterIds].filter((id) => !g.adapterIds.has(id))
    if (!otherIds.length) continue
    // only the other sources' own span counts
    const span = existing.filter((r) => r.accountLabel === g.accountLabel && r.root === g.root && otherIds.includes(r.adapterId))
    const from = Math.min(...span.map((r) => r.entryMs)), to = Math.max(...span.map((r) => r.exitMs))
    if (g.from <= to && from <= g.to) windows.push({ accountLabel: g.accountLabel, root: g.root, existingAdapterIds: otherIds, from: Math.max(from, g.from), to: Math.min(to, g.to) })
  }
  return { matches, windows }
}

// One plain decision for the import workflow.
// -> { hold: boolean, message: string | null }
export function crossSourceDecision(result, labelOf = (id) => id) {
  if (result.matches.length) {
    const zone = result.matches.find((m) => m.kind === 'zone-shift')
    const srcs = [...new Set(result.matches.map((m) => labelOf(m.existing.adapterId)))].join(', ')
    return {
      hold: true,
      message: `${result.matches.length} trade${result.matches.length === 1 ? '' : 's'} in this file match trades already imported from ${srcs}` +
        (zone ? ` (shifted by ${Math.abs(zone.hours)} h — the same trades read in a different time zone?)` : '') +
        '. They would be counted twice, so nothing was imported. Keep one source per account and period: import this file into a different account only if these really are different trades.',
    }
  }
  if (result.windows.length) {
    const w = result.windows[0]
    return {
      hold: true,
      message: `This file covers ${w.root} on account "${w.accountLabel}" over the same period as an earlier import from ${w.existingAdapterIds.map(labelOf).join(', ')}. Two different reports of the same activity cannot be matched trade by trade, so nothing was imported (no double counting). Use one report type per account and period.`,
    }
  }
  return { hold: false, message: null }
}
