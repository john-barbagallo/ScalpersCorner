// R5 Shadow Ledger — event assembly + dashboard aggregates. PURE (no React/Firestore).
// Event stream (call + exit events, append-only) -> calls with grades -> ledger stats.

import { gradeCall } from './grade.js'

export const KILL_R = -15
export const N_INTERIM = 50
export const N_FINAL = 100
export const DEADLINE_ISO = '2027-04-30'

// Firestore Timestamp | {seconds} | epoch ms | ISO string | null(pending) -> epoch ms (pending sorts LAST).
export function tsMillis(ts) {
  if (ts == null) return Infinity
  if (typeof ts === 'number') return ts
  if (typeof ts === 'string') {
    const t = Date.parse(ts)
    return isNaN(t) ? Infinity : t
  }
  if (typeof ts.toMillis === 'function') return ts.toMillis()
  if (typeof ts.seconds === 'number') return ts.seconds * 1000 + (ts.nanoseconds || 0) / 1e6
  return Infinity
}

// Fold the append-only event list into calls. FIRST logged exit grades; later exits on the same call are
// preserved as corrections (shown, flagged) but do NOT change the grade (SHADOW_LEDGER_LAW.md rule 2).
export function assembleCalls(events) {
  const calls = []
  const byId = new Map()
  for (const e of events) {
    if (e.kind === 'call') {
      const c = { ...e, exits: [] }
      calls.push(c)
      byId.set(e.id, c)
    }
  }
  for (const e of events) {
    if (e.kind === 'exit') {
      const c = byId.get(e.callId)
      if (c) c.exits.push(e)
    }
  }
  for (const c of calls) {
    c.exits.sort((a, b) => tsMillis(a.createdAt) - tsMillis(b.createdAt))
    const first = c.exits[0] || null
    c.exit = first ? first.exitPrice : null // null => open/abandoned
    c.exitTs = first ? first.createdAt : null
    c.corrected = c.exits.length > 1
    c.grade = gradeCall(c) // exit=null => worst-case-at-stop grade (used only for open worst-case view)
    c.open = c.exit == null
  }
  // newest call first for display
  calls.sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt))
  return calls
}

// days from `nowMs` until end of the deadline day (inclusive).
export function daysUntilDeadline(nowMs, deadlineIso = DEADLINE_ISO) {
  const end = Date.parse(deadlineIso + 'T23:59:59Z')
  return Math.ceil((end - nowMs) / 86400000)
}

// Full dashboard stats over assembled calls.
export function ledgerStats(calls, { now = Date.now() } = {}) {
  const valid = calls.filter((c) => c.grade.valid)
  const graded = valid.filter((c) => !c.open) // has a logged exit
  const open = valid.filter((c) => c.open)

  // SC-016 (owner ruling D3 = A2, 2026-12-03; LAW rule 3 and the kill-switch, as written): results count in the order
  // they became KNOWN — the equity curve runs in first-exit order (call time breaks a tie), not call order.
  const gradedChrono = graded.slice().sort((a, b) => tsMillis(a.exitTs) - tsMillis(b.exitTs) || tsMillis(a.createdAt) - tsMillis(b.createdAt))
  let cum = 0
  const equity = gradedChrono.map((c) => {
    cum += c.grade.netR
    return { ts: c.exitTs, cum, netR: c.grade.netR, setupTag: c.setupTag }
  })

  // kill-switch replay: a call counts AT ITS STOP from the moment it is placed until its first exit replaces that with
  // the real result; every event of one instant is applied before the line is checked. runningMin = the lowest this
  // worst-case running total ever was (0 if never below 0). Reaching -15R at any moment ends it (follow-up ruling).
  const stopNet = (c) => (c.open ? c.grade.netR : gradeCall({ ...c, exit: null }).netR)
  const steps = []
  for (const c of valid) {
    steps.push({ t: tsMillis(c.createdAt), d: stopNet(c) })
    if (!c.open) steps.push({ t: tsMillis(c.exitTs), d: c.grade.netR - stopNet(c) })
  }
  steps.sort((a, b) => a.t - b.t)
  let wc = 0
  let runningMin = 0
  for (let i = 0; i < steps.length; i++) {
    wc += steps[i].d
    if ((i + 1 === steps.length || steps[i + 1].t !== steps[i].t) && wc < runningMin) runningMin = wc
  }

  const netRs = graded.map((c) => c.grade.netR)
  const n = graded.length
  const deadlinePassed = now > Date.parse(DEADLINE_ISO + 'T23:59:59Z')
  const verdictReady = n >= N_FINAL || deadlinePassed
  // the verdict basis: logged exits; AT the verdict point every still-open call too, graded at its stop (LAW rule 3).
  // From the verdict point on, the headline figures (expR, total, net-of-top3) are this basis, so they agree with it.
  const basisRs = verdictReady ? netRs.concat(open.map((c) => c.grade.netR)) : netRs
  const sumOf = (xs) => xs.reduce((a, b) => a + b, 0)
  const bTotal = sumOf(basisRs)
  const bTop3 = sumOf(basisRs.slice().sort((a, b) => b - a).slice(0, 3))
  const verdictBasis = { n: basisRs.length, openAtStop: verdictReady ? open.length : 0, totalNet: bTotal, expR: basisRs.length ? bTotal / basisRs.length : 0, top3: bTop3, netMinusTop3: bTotal - bTop3 }
  const realizedTotal = sumOf(netRs)
  const totalNet = verdictReady ? verdictBasis.totalNet : realizedTotal
  const expR = verdictReady ? verdictBasis.expR : n ? realizedTotal / n : 0
  const top3 = verdictReady ? verdictBasis.top3 : sumOf(netRs.slice().sort((a, b) => b - a).slice(0, 3))
  const netMinusTop3 = totalNet - top3

  // per-setup-tag breakdown
  const perTag = {}
  for (const c of graded) {
    const t = c.setupTag || 'discretionary'
    if (!perTag[t]) perTag[t] = { n: 0, netR: 0 }
    perTag[t].n += 1
    perTag[t].netR += c.grade.netR
  }

  // worst-case view: mark every OPEN call to its stop (-1R gross net of cost) — you cannot dodge the kill
  const openWorst = open.reduce((s, c) => s + c.grade.netR, 0)
  const worstCaseCum = realizedTotal + openWorst

  // kill-switch: the worst-case running total (open calls at their stop) <= -15R at ANY moment
  const killed = runningMin <= KILL_R
  const distToKill = realizedTotal - KILL_R // realized headroom above the kill line (>0 = safe)
  const worstCaseDistToKill = worstCaseCum - KILL_R // headroom if every open call stops out

  // verdict (only meaningful at/after n=100 or deadline; computed always for display)
  const passCriteriaMet = (verdictReady ? verdictBasis.n : n) > 0 && expR > 0 && netMinusTop3 > 0
  const verdict = killed
    ? 'FAIL — kill-switch (-15R)'
    : verdictReady
      ? (passCriteriaMet ? 'PASS' : 'FAIL')
      : n >= N_INTERIM
        ? (passCriteriaMet ? 'on track (interim)' : 'below bar (interim)')
        : 'accumulating'

  return {
    n, nOpen: open.length, expR, totalNet, netMinusTop3, top3,
    equity, runningMin, perTag,
    openWorst, worstCaseCum, killed, distToKill, worstCaseDistToKill,
    toInterim: Math.max(0, N_INTERIM - n), toFinal: Math.max(0, N_FINAL - n),
    daysToDeadline: daysUntilDeadline(now),
    passCriteriaMet, verdictReady, verdict, verdictBasis,
    invalidCount: calls.length - valid.length,
  }
}
