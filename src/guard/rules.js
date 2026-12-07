// DISCIPLINE GUARD V1 — the trader's own advisory rules. PURE, display and comparison only.
//
// Four opt-in rules, all ADVISORY: nothing here blocks an order, locks an account or says "safe to trade". Scalpers
// Corner has no live broker feed (broker import is off), so a rule is checked only against imported trades afterwards
// (Review) and shown as a reminder before a session (Session Check). The numbers are the trader's own choice; the
// presets are illustrative starting points, never "optimal" thresholds.
//
//   gap     — at least `sec` seconds between two NEW positions (flat -> position) in the rule's scope
//   window  — at most `max` new positions in any rolling `min` (1 or 5) minutes
//   loss    — a `min`-minute pause after a trade that closed below zero BEFORE fees (gross: the CSV has no per-trade fee)
//   streak  — a longer `min`-minute pause after `n` gross losing trades in a row
// scope: 'account' (every contract on one account label together) | 'contract' (each contract root on its own).
// Accounts are never combined; every rule is measured within one futures trading day (18:00 ET roll).

export const GUARD_RULES_VERSION = 1
export const SCOPES = ['account', 'contract']
export const WINDOW_MINUTES = [1, 5]

// illustrative presets (brief: 1 min between entries, 5 min after a loss, 15 min after two losses in a row) — every rule
// stays OFF until the trader saves rules deliberately
export const PRESET_RULES = Object.freeze({
  v: GUARD_RULES_VERSION,
  scope: 'account',
  gap: { on: true, sec: 60 },
  window: { on: false, min: 5, max: 3 },
  loss: { on: true, min: 5 },
  streak: { on: true, n: 2, min: 15 },
})
export const OFF_RULES = Object.freeze({
  v: GUARD_RULES_VERSION, scope: 'account',
  gap: { on: false, sec: 60 }, window: { on: false, min: 5, max: 3 }, loss: { on: false, min: 5 }, streak: { on: false, n: 2, min: 15 },
})

const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi
const obj = (v) => v != null && typeof v === 'object' && !Array.isArray(v)
const bool = (v) => v === true || v === false

// -> error text | null
export function rulesError(r) {
  if (!obj(r) || r.v !== GUARD_RULES_VERSION) return 'the rules are not in a known format'
  if (!SCOPES.includes(r.scope)) return 'the rule scope must be the whole account or each contract'
  if (!obj(r.gap) || !bool(r.gap.on) || !int(r.gap.sec, 10, 3600)) return 'time between new positions must be 10 seconds to 60 minutes'
  if (!obj(r.window) || !bool(r.window.on) || !WINDOW_MINUTES.includes(r.window.min) || !int(r.window.max, 1, 50)) return 'the rolling window must be 1 or 5 minutes, with 1 to 50 new positions'
  if (!obj(r.loss) || !bool(r.loss.on) || !int(r.loss.min, 1, 240)) return 'the pause after a losing trade must be 1 to 240 minutes'
  if (!obj(r.streak) || !bool(r.streak.on) || !int(r.streak.n, 2, 10) || !int(r.streak.min, 1, 480)) return 'the losing-run pause needs 2 to 10 losses and 1 to 480 minutes'
  const extra = Object.keys(r).filter((k) => !['v', 'scope', 'gap', 'window', 'loss', 'streak'].includes(k))
  if (extra.length) return 'the rules hold unknown fields'
  // security review L1: no unknown fields inside a rule either
  const only = (o, keys) => Object.keys(o).every((k) => keys.includes(k))
  if (!only(r.gap, ['on', 'sec']) || !only(r.window, ['on', 'min', 'max']) || !only(r.loss, ['on', 'min']) || !only(r.streak, ['on', 'n', 'min'])) return 'the rules hold unknown fields'
  return null
}

export const anyOn = (r) => Boolean(r && (r.gap.on || r.window.on || r.loss.on || r.streak.on))

// Is `next` looser than `prev` anywhere? (a weaker rule needs a deliberate confirmation; a stricter one does not)
// -> [text] (empty = not weaker)
export function weakenings(prev, next) {
  if (!prev || !anyOn(prev)) return []
  const w = []
  if (prev.scope === 'account' && next.scope === 'contract' && anyOn(next)) w.push('measured per contract instead of across the whole account')
  if (prev.gap.on && (!next.gap.on || next.gap.sec < prev.gap.sec)) w.push(next.gap.on ? `time between new positions shortened to ${dur(next.gap.sec)}` : 'time between new positions turned off')
  if (prev.window.on && (!next.window.on || next.window.max > prev.window.max || next.window.min < prev.window.min)) w.push(next.window.on ? `rolling limit loosened to ${next.window.max} in ${next.window.min} min` : 'rolling limit turned off')
  if (prev.loss.on && (!next.loss.on || next.loss.min < prev.loss.min)) w.push(next.loss.on ? `pause after a loss shortened to ${next.loss.min} min` : 'pause after a loss turned off')
  if (prev.streak.on && (!next.streak.on || next.streak.n > prev.streak.n || next.streak.min < prev.streak.min)) w.push(next.streak.on ? `losing-run pause loosened to ${next.streak.min} min after ${next.streak.n}` : 'losing-run pause turned off')
  return w
}

export function dur(sec) {
  if (sec < 60) return `${sec} s`
  const m = Math.floor(sec / 60), s = sec % 60
  return s ? `${m} min ${s} s` : `${m} min`
}

const scopeWord = (r) => (r.scope === 'contract' ? 'each contract on its own' : 'all contracts on one account together')

// What each rule counts and when it resets — said in full wherever a rule is set or shown.
export function describeRules(r) {
  const entryDef = 'A new position = a trade that starts from flat (or the new side of a reversal). Adding contracts, partial exits, stop or bracket changes and closing are not new positions.'
  return [
    { key: 'gap', on: r.gap.on, title: `At least ${dur(r.gap.sec)} between new positions`, counts: `${entryDef} Measured ${scopeWord(r)}.`, resets: 'From the previous new position’s entry time, within one trading day (18:00 ET).' },
    { key: 'window', on: r.window.on, title: `At most ${r.window.max} new position${r.window.max === 1 ? '' : 's'} in any ${r.window.min} minute${r.window.min === 1 ? '' : 's'}`, counts: `${entryDef} Measured ${scopeWord(r)}.`, resets: `Rolling: an entry stops counting ${r.window.min} minute${r.window.min === 1 ? '' : 's'} after it was made.` },
    { key: 'loss', on: r.loss.on, title: `${r.loss.min} min pause after a losing trade`, counts: `A trade that closed below zero before fees (gross — your CSV has no per-trade fees, so a small gross win can still be a net loss and is not counted). Measured ${scopeWord(r)}.`, resets: 'From that losing trade’s exit time; a later win does not end it. A win or a scratch (exactly 0) does not start it.' },
    { key: 'streak', on: r.streak.on, title: `${r.streak.min} min pause after ${r.streak.n} losing trades in a row`, counts: `Trades that closed below zero before fees, one after another by exit time. Measured ${scopeWord(r)}.`, resets: 'A win or a scratch ends the run; so does a new trading day (18:00 ET). The pause runs from the last loss’s exit.' },
  ]
}
