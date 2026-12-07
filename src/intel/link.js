// V2.4 TRADING INTELLIGENCE — LINKING readiness and market observations to a session. PURE.
//
// Join rules (docs/cockpit2/V2_4_INTELLIGENCE_LAB.md §2):
//   * SAME ES TRADE DATE (18:00 ET roll) — and the same ACCOUNT HISTORY (device log: the history that was current when
//     the value was entered) or the same EVALUATION (a Log-trade Journal snapshot, filtered to the open evaluation by
//     workspace/evaluations.js recordsFor). Legacy mode (no evaluations) cannot tie a snapshot to a history: such a link
//     is 'date-only' and never enters a comparison. A date alone never proves two records describe the same session.
//   * PRE-TRADE only when the observation was made STRICTLY BEFORE the session's first entry. The log's time is the
//     instant the value was entered; a snapshot's is when Log trade was pressed (its values were entered no later).
//     A value entered after trading began is shown, and labelled 'after the first trade', never as pre-trade.
//   * the LATEST pre-trade value counts (the trader's last statement before trading); a cleared value counts as none.
//   * CONFLICT: a snapshot whose value differs from what this device's log held at that instant — two sources disagree;
//     the field is excluded, never resolved by guessing.
//   * nothing is filled in: a field not observed is 'none'.

import { readinessGate } from '../engine/gates.js'
import { atrState } from '../engine/reads/atrState.js'
import { recordKind, tradeDateOf } from '../journal/journalView.js'

export const READINESS_FIELDS = Object.freeze(['focus', 'stress', 'sleep'])
export const MARKET_FIELDS = Object.freeze(['atr', 'atrBaseline', 'vix'])

// Log-trade Journal snapshots -> observations in the log's shape (src 'snapshot'; at = when Log trade was pressed)
export function snapshotObservations(journal) {
  const out = []
  for (const r of journal || []) {
    if (recordKind(r) !== 'snapshot') continue
    const s = r.inputsSnapshot || {}
    const at = Date.parse(r.ts)
    const d = tradeDateOf(r)
    if (!Number.isFinite(at) || !d) continue
    const base = { at, d, kind: 'snapshot', id: r.id || null }
    const re = s.readinessEntered || {}
    for (const f of READINESS_FIELDS) if (Number.isInteger(re[f]) && re[f] >= 1 && re[f] <= 10) out.push({ ...base, f, v: re[f] })
    const atr = s.atr || {}
    if (atr.provenance === 'user-entered') {
      if (atr.value > 0) out.push({ ...base, f: 'atr', v: atr.value })
      if (atr.baseline > 0) out.push({ ...base, f: 'atrBaseline', v: atr.baseline })
    }
    const vb = s.regimeSignals && s.regimeSignals.vixBucket
    if (['LOW', 'NORMAL', 'HIGH'].includes(vb)) out.push({ ...base, f: 'vix', v: vb, src: s.vixSource === 'feed' ? 'feed' : 'user' })
  }
  return out
}

// The device log's observations that may describe this session: same trade date, and the same history — or, when the
// log has no history (it was entered before the history list was read), the same evaluation in workspace mode.
function logCandidates(obs, session, ctx) {
  return obs.filter((o) => o.d === session.day && (
    (o.h != null && o.h === ctx.historyId) ||
    (o.h == null && ctx.mode === 'workspace' && o.e != null && o.e === ctx.evalId) ||
    // no account list on this device (a single history, never named): the log and the Lab both have none
    (o.h == null && ctx.historyId == null && ctx.mode === 'legacy' && o.e == null)
  )).map((o) => ({ ...o, kind: 'log' }))
}

// one field -> { status: 'pre-trade' | 'after-start' | 'none' | 'conflict', value, at, kind, basis, changes, after }
function fieldLink(f, log, snaps, session, ctx) {
  const logF = log.filter((o) => o.f === f).sort((a, b) => a.at - b.at)
  const snapF = snaps.filter((o) => o.f === f && o.d === session.day).sort((a, b) => a.at - b.at)
  const first = session.firstEntryMs
  const before = (o) => o.at < first
  // conflict: a snapshot (of THIS evaluation: workspace mode) that disagrees with the value this device's log held at that
  // instant. A legacy-mode snapshot is matched by date only, so it can neither conflict with nor override the log (L5).
  for (const s of ctx.mode === 'workspace' ? snapF : []) {
    const held = [...logF].reverse().find((o) => o.at <= s.at)
    if (held && held.v !== null && held.v !== s.v) return { status: 'conflict', value: null, at: s.at, kind: 'snapshot', basis: 'conflict', changes: 0, after: false, conflictWith: { log: held.v, snapshot: s.v } }
  }
  const snapB = snapF.map((s) => ({ ...s, basis: ctx.mode === 'workspace' ? 'evaluation' : 'date-only' }))
  const all = (ctx.mode === 'workspace' || !logF.length ? [...logF, ...snapB] : logF).sort((a, b) => a.at - b.at)
  const pre = all.filter(before)
  const after = all.some((o) => !before(o))
  const last = pre[pre.length - 1]
  const changes = new Set(pre.filter((o) => o.v !== null).map((o) => String(o.v))).size
  if (!last || last.v === null) {
    return { status: after ? 'after-start' : 'none', value: null, at: null, kind: null, basis: null, changes, after, afterAt: after ? all.find((o) => !before(o)).at : null }
  }
  const basis = last.kind === 'log' ? (last.h != null || ctx.historyId == null ? 'history' : 'evaluation') : last.basis
  return { status: 'pre-trade', value: last.v, at: last.at, kind: last.kind, src: last.src || null, close: last.close || null, basis, changes, after }
}

// session + { obs (device log), snaps (snapshotObservations), historyId, evalId, mode } -> the session's links
export function linkSession(session, { obs = [], snaps = [], historyId = null, evalId = null, mode = 'legacy' } = {}) {
  const ctx = { historyId, evalId, mode }
  const log = logCandidates(obs, session, ctx)
  const fields = {}
  for (const f of [...READINESS_FIELDS, ...MARKET_FIELDS]) fields[f] = fieldLink(f, log, snaps, session, ctx)
  const strong = (x) => x.status === 'pre-trade' && (x.basis === 'history' || x.basis === 'evaluation')
  const r = READINESS_FIELDS.map((f) => fields[f])
  // readiness gate: only when ALL THREE were observed pre-trade (worst-of over a missing factor is unknown, never "passed")
  const gate = r.every(strong) ? readinessGate({ focus: fields.focus.value, stress: fields.stress.value, sleep: fields.sleep.value }).pass : null
  const atr = strong(fields.atr) && strong(fields.atrBaseline)
    ? { ratio: fields.atr.value / fields.atrBaseline.value, state: atrState(fields.atr.value, fields.atrBaseline.value) }
    : null
  const readinessStatus = r.every(strong) ? 'linked' : r.some(strong) ? 'partial'
    : r.some((x) => x.status === 'conflict') ? 'conflict'
      : r.some((x) => x.status === 'after-start') ? 'after-start'
        : r.some((x) => x.status === 'pre-trade') ? 'date-only' : 'none'
  return { fields, gate, atr, vix: strong(fields.vix) ? { bucket: fields.vix.value, src: fields.vix.src, close: fields.vix.close } : null, readinessStatus }
}
