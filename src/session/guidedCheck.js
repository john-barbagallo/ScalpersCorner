// SESSION CHECK V3 — the guided, one-step-at-a-time presentation of the Session Check. PURE (no React/network).
//
// DISPLAY ONLY. Every state here is read from what already decides the check — the engine's gates
// (engine/gates.js), the completion layer (session/check.js), the window status (session/windowStatus.js), the
// discipline state (session/discipline.js) and the limit restriction (session/limitAudit.js). Nothing is
// recomputed: no threshold, count or rule lives in this file, and nothing here can pass, fail or lift a check.
//
//   steps        — the four categories, in order, plus the end-of-check summary. V3.1 (2026-11-17, owner decision): Risk &
//                  size (optional) comes BEFORE Discipline, so risk is considered with readiness and conditions; the
//                  session declaration stays an after-trading activity (Discipline, after the counts)
//   stepStates   — the word and tone each step shows in the step list
//   initialStep  — where a check opens: the first step still waiting for input, else the summary
//   readinessBlockers — which factor(s) failed the worst-of readiness gate, read from the gate's own reason
//   windowTone   — "not open yet" is a wait, not a failure the trader caused (the gate still fails: NO-GO)

export const STEPS = Object.freeze([
  { key: 'mindset', id: 'sc-readiness', n: 1, title: 'Mindset', short: 'Mindset' },
  { key: 'conditions', id: 'sc-conditions', n: 2, title: 'Market conditions', short: 'Market' },
  { key: 'size', id: 'sc-size', n: 3, title: 'Risk & size', short: 'Size', optional: true },
  { key: 'discipline', id: 'sc-discipline', n: 4, title: 'Discipline', short: 'Limits' },
  { key: 'summary', id: 'sc-final', n: null, title: 'Summary', short: 'Summary' },
])
export const STEP_KEYS = STEPS.map((s) => s.key)
export const stepByKey = (k) => STEPS.find((s) => s.key === k) || null
export const stepById = (id) => STEPS.find((s) => s.id === id) || null
export const nextStepKey = (k) => STEP_KEYS[Math.min(STEP_KEYS.length - 1, STEP_KEYS.indexOf(k) + 1)]
export const prevStepKey = (k) => STEP_KEYS[Math.max(0, STEP_KEYS.indexOf(k) - 1)]

// the check (session/check.js gate key) each step completes
export const GATE_STEP = { readiness: 'mindset', volatility: 'conditions', lossLimit: 'discipline', window: 'discipline' }

// the window gate's status (engine) -> how it reads. 'before' is a wait: the check still FAILS (NO-GO) until it opens,
// but nothing the trader entered caused it.
export function windowTone(status) {
  if (status === 'open') return 'pass'
  if (status === 'before') return 'wait'
  return 'fail'
}

const TONE_WORD = { pass: 'Passed', fail: 'Failed', incomplete: 'Not complete', wait: 'Window not open yet', info: 'Optional' }

// check: sessionCheck() · windowStatus: result.gates.window.status
// -> { mindset, conditions, discipline, size, summary: { tone, word } }
export function stepStates(check, windowStatus = null) {
  const g = (check && check.gates) || {}
  const st = (k) => (g[k] && g[k].state) || 'incomplete'
  const one = (tone) => ({ tone, word: TONE_WORD[tone] })
  // Discipline holds two checks: the loss limit and the window. A failed or incomplete loss limit leads; a window that
  // has not opened yet is shown as a wait, never as a failure of the counts
  const ll = st('lossLimit')
  const win = g.window ? (g.window.state === 'pass' ? 'pass' : windowTone(windowStatus)) : 'incomplete' // a missing gate is never a pass
  const discipline = ll === 'fail' ? 'fail' : ll === 'incomplete' ? 'incomplete' : win === 'pass' ? 'pass' : win
  const overall = check && check.state
  return {
    mindset: one(st('readiness')),
    conditions: one(st('volatility')),
    discipline: one(discipline),
    size: { tone: 'info', word: (check && check.steps && check.steps.size && check.steps.size.text) || 'optional' },
    summary: { tone: overall === 'complete' ? 'pass' : overall === 'failed' ? 'fail' : 'incomplete', word: '' },
  }
}

// The step a check opens on: the first step whose check still waits for input (session/check.js order: readiness,
// conditions, counts), else the summary. Never Risk & size: it is optional.
export function initialStep(check) {
  const g = (check && check.gates) || {}
  for (const [gate, step] of [['readiness', 'mindset'], ['volatility', 'conditions'], ['lossLimit', 'discipline']]) {
    if (g[gate] && g[gate].state === 'incomplete') return step
  }
  return 'summary'
}

// The factor(s) that failed the worst-of readiness gate, read from the engine's own reason
// ("readiness floor breached (worst-of): Focus 3 <= 4, Stress 8 >= 7"). Never re-evaluated here.
const FACTOR = { Focus: 'focus', Sleep: 'sleep', Stress: 'stress' }
export function readinessBlockers(gate) {
  if (!gate || gate.pass || !gate.reason) return []
  const out = []
  const re = /(Focus|Sleep|Stress) (\d+(?:\.\d+)?) (<=|>=) (\d+(?:\.\d+)?)/g
  let m
  while ((m = re.exec(gate.reason))) {
    out.push({ key: FACTOR[m[1]], label: m[1], value: Number(m[2]), text: `${m[1]} ${m[2]} — ${m[3] === '<=' ? `${m[4]} or lower` : `${m[4]} or higher`} fails readiness` })
  }
  return out
}

// The outstanding actions for the summary, in step order: each names the step that holds the input. From the
// completion layer's own states and texts only.
const MISSING = { focus: 'Focus', stress: 'Stress', sleep: 'Sleep', vix: 'VIX', atr: 'current ATR', atrBaseline: 'ATR baseline' }
const andList = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
export function outstandingActions({ check, result, windowStatus = null, restrictionActive = false }) {
  const g = (check && check.gates) || {}
  const acts = []
  const r = g.readiness
  if (r && r.state === 'incomplete') acts.push({ step: 'mindset', kind: 'enter', text: `Rate ${andList(r.missing.map((m) => MISSING[m] || m))}` })
  if (r && r.state === 'fail') {
    const b = readinessBlockers(result && result.gates && result.gates.readiness)
    acts.push({ step: 'mindset', kind: 'blocked', text: `Readiness failed: ${b.length ? b.map((x) => `${x.label} ${x.value}`).join(', ') : 'a factor is past its limit'}` })
  }
  const v = g.volatility
  if (v && v.state === 'incomplete') acts.push({ step: 'conditions', kind: 'enter', text: v.text ? v.text.charAt(0).toUpperCase() + v.text.slice(1) : 'Enter the market conditions' })
  if (v && v.state === 'fail') acts.push({ step: 'conditions', kind: 'blocked', text: `Conditions failed: ${String((result && result.gates && result.gates.volatility && result.gates.volatility.reason) || 'volatility out of bounds').replace(/^volatility out of bounds: /, '')}` })
  const l = g.lossLimit
  if (restrictionActive) acts.push({ step: 'discipline', kind: 'blocked', text: 'Daily limit reached — no more trades until the 18:00 ET roll' })
  else if (l && l.state === 'fail') acts.push({ step: 'discipline', kind: 'blocked', text: 'Daily limit reached — no more trades until the 18:00 ET roll' })
  if (l && l.state === 'incomplete') acts.push({ step: 'discipline', kind: 'enter', text: l.text ? l.text.charAt(0).toUpperCase() + l.text.slice(1) : 'Enter your trade counts' })
  const w = g.window
  if (w && w.state !== 'pass') acts.push({ step: 'discipline', kind: windowTone(windowStatus) === 'wait' ? 'wait' : 'blocked', text: windowTone(windowStatus) === 'wait' ? 'Wait for the session window to open' : 'Outside the session window — no trade under it today' })
  return acts
}

// Which step was last open in this tab, for this trade date (a navigation preference only — never an input, never a
// check, never uploaded). sessionStorage, under the signed-in user's scope (App: `tc-sc-step-<scope>`, like the last
// view): survives a reload of this tab, not a new tab, a sign-out or the 18:00 ET roll. No key -> not remembered.
const sess = () => (typeof sessionStorage !== 'undefined' ? sessionStorage : null)
export function readSavedStep(tradeDate, key, storage = sess()) {
  if (!key) return null
  try {
    const x = JSON.parse((storage && storage.getItem(key)) || 'null')
    return x && x.tradeDate === tradeDate && STEP_KEYS.includes(x.step) ? x.step : null
  } catch { return null }
}
export function saveStep(tradeDate, step, key, storage = sess()) {
  if (!key) return
  try { if (storage && STEP_KEYS.includes(step)) storage.setItem(key, JSON.stringify({ tradeDate, step })) } catch { /* storage blocked: the step is simply not remembered */ }
}
