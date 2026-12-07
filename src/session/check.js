// Session Check COMPLETION layer. PURE (no React/network).
//
// The engine's gates are unchanged and still compute goNoGo exactly as before. This layer sits BESIDE them and
// answers a second question the gates cannot: were the inputs each check depends on actually entered (or
// confirmed) for THIS session? A check whose inputs are missing is INCOMPLETE — never shown as a pass, even
// when the engine's gate passes on an empty value (an unset readiness factor or VIX bucket does not fail a gate,
// and an ATR state without a baseline reads NORMAL).
//
// Per check:  fail  — the engine's gate failed on inputs that WERE entered (or on the clock, for the window)
//             incomplete — required inputs are missing for this session
//             pass  — inputs present and the gate passed
// Overall:    failed if any check failed; else incomplete if any is incomplete; else complete.
// Special case: the loss-limit gate fails CLOSED when trade/loss counts are unavailable (engine, unchanged). That
// is a missing input, not a breached limit, so it is shown as INCOMPLETE. The engine's goNoGo stays NO-GO.
//
// Sizing is optional context and never part of the overall state.

import { atrInputStatus } from './atrInput.js'
import config from '../engine/config.js'

export const present = (v) => v != null && v !== '' && Number.isFinite(Number(v))

// inputs: {
//   readiness: { focus, stress, sleep }  — numbers for this session, or null when not entered
//   vixBucket: 'LOW'|'NORMAL'|'HIGH'|null — from the feed or entered for this session
//   atr, atrBaseline: number|null           — entered for this session (count only when finite and above 0)
//   countsUnavailable: boolean              — no broker counts and no self-report for this session
//   countsUnverified: boolean               — the broker IS connected but its counts are not verified per account and
//                                             contract (fill-pairing repair): wording only, the check is the same
//   countsConflict: boolean                 — a self-report differs from the broker's own (live or stale) count
//   countsStale: boolean                    — the counts in use come from a STALE broker read (no self-report)
//   countsSelfReported: boolean             — the counts in use are the trader's self-report
//   countsInvalid: boolean                  — the counts in use are impossible (losing > trades): INCOMPLETE until
//                                             reconciled (a count that already breaches a cap still FAILS)
//   sizingAvailable: boolean
// }
// A conflicting self-report or a stale broker count is never evidence enough for a pass: the loss-limit check is
// INCOMPLETE until the trader resolves it (an entered value that already breaches the cap still FAILS).
export function sessionCheck(result, inputs) {
  const g = result.gates
  const r = inputs.readiness || {}
  const missing = { readiness: [], volatility: [], lossLimit: [] }
  for (const k of ['focus', 'stress', 'sleep']) if (!present(r[k])) missing.readiness.push(k)
  if (!inputs.vixBucket) missing.volatility.push('vix')
  // ATR and baseline count only as finite numbers ABOVE 0 (session/atrInput.js). A typed 0 / negative / unreadable value
  // is 'invalid': it keeps the check incomplete exactly like a blank one, and is named as invalid, never as observed.
  const invalid = []
  for (const k of ['atr', 'atrBaseline']) {
    const s = atrInputStatus(inputs[k])
    if (s !== 'valid') missing.volatility.push(k)
    if (s === 'invalid') invalid.push(k)
  }
  const atrUnusable = missing.volatility.includes('atr') || missing.volatility.includes('atrBaseline')
  if (inputs.countsUnavailable) missing.lossLimit.push('counts')

  const state = (key) => {
    if (key === 'window') return g.window.pass ? 'pass' : 'fail'
    if (key === 'lossLimit' && inputs.countsUnavailable) return 'incomplete'
    // an engine ATR state built from an unusable ATR / baseline is not an observation: when the volatility gate failed
    // and the VIX did not breach, the failure can only come from that ATR state -> incomplete, never a classification
    if (key === 'volatility' && !g[key].pass && atrUnusable && inputs.vixBucket !== config.gates.volatility.vixFailBucket) return 'incomplete'
    if (!g[key].pass) return 'fail'
    if (key === 'lossLimit' && (inputs.countsConflict || inputs.countsStale || inputs.countsInvalid)) return 'incomplete'
    return missing[key].length ? 'incomplete' : 'pass'
  }
  const TEXT = {
    readiness: (s) => (s === 'incomplete' ? `not entered for this session: ${missing.readiness.join(', ')}` : null),
    volatility: (s) => {
      if (s !== 'incomplete') return null
      const name = { vix: 'VIX', atr: 'ATR', atrBaseline: 'ATR baseline' }
      const blank = missing.volatility.filter((m) => !invalid.includes(m))
      const parts = []
      if (blank.length) parts.push(`not entered for this session: ${blank.map((m) => name[m]).join(', ')}`)
      if (invalid.length) parts.push(`${invalid.map((m) => name[m]).join(' and ')} must be greater than zero`)
      return parts.join(' · ')
    },
    lossLimit: (s) => {
      if (s === 'incomplete') {
        if (inputs.countsUnavailable) return inputs.countsUnverified
          ? 'trades and losses not known for this session — the broker’s counts are not verified (account / contract) and no self-report entered'
          : 'trades and losses not known for this session — no broker counts (broker import off or not connected) and no self-report entered'
        if (inputs.countsConflict) return 'your self-reported count differs from the broker — refresh the broker or correct your entry; while they differ this check stays incomplete'
        if (inputs.countsInvalid) return 'your counts need correcting — more losing trades than trades taken; a losing trade is one of the trades taken'
        if (inputs.countsStale) return 'broker counts are stale — refresh the broker or self-report this session'
      }
      if (inputs.countsSelfReported && s !== 'incomplete') return `${g.lossLimit.detail} (self-reported — not broker verified)`
      return null
    },
    window: () => null,
  }
  const gates = {}
  for (const key of Object.keys(g)) {
    const s = state(key)
    gates[key] = { state: s, text: TEXT[key] ? TEXT[key](s) : null, missing: missing[key] || [] }
  }

  const worst = (...xs) => (xs.includes('fail') ? 'fail' : xs.includes('incomplete') ? 'incomplete' : 'pass')
  const all = Object.values(gates).map((x) => x.state)
  const overall = all.includes('fail') ? 'failed' : all.includes('incomplete') ? 'incomplete' : 'complete'

  return {
    state: overall,
    gates,
    steps: {
      readiness: { state: gates.readiness.state },
      conditions: { state: gates.volatility.state },
      discipline: { state: worst(gates.lossLimit.state, gates.window.state) },
      // Workflow Polish V1.1: the OPTIONAL ATR-based size suggestion only — never the manual planned-stop calculator,
      // which works whatever this says (session/sizeStatus.js names both for Step 3)
      size: inputs.sizingAvailable
        ? { state: 'info', available: true, text: 'optional ATR-based size suggestion shown' }
        : { state: 'info', available: false, text: 'optional ATR-based size suggestion unavailable' },
    },
  }
}

export default sessionCheck
