// Session Check entries ON THIS DEVICE (V1.3, owner decisions D2 + D3, 2026-10-31). PURE — the storage is injected.
//
// D2 — today's entries survive a reload. Everything the trader types for the Session Check (session/entries.js) is kept
// in ONE record per signed-in user (the hashed storage scope, never a uid or email) for ONE ES trade date (18:00 ET roll).
// Account-specific entries (the balance, the sizing account) keep the account key they were typed for, exactly as in
// memory, so a restored balance is still used only for that account. A record is restored only when it is intact: a
// record that does not parse, fails its checksum or holds an entry for another trade date is NOT restored and the
// result says so — the shell then fails closed (no one-tap "Start session — no trades yet", see discipline.js).
// A record for an earlier trade date is expired (the roll) and removed. Nothing here is ever sent anywhere.
//
// The LIMIT LATCH: the first time a loss / trade limit is reached on a trade date, the counts at that moment are kept
// with the record. They are a floor for the rest of that trade date — a reload, a cleared field or a lower typed count
// never makes the limit look clear again. Only the trader's own one-minute Undo of the very change that reached the
// limit lifts it (SessionFlow), and the 18:00 ET roll ends it.
//
// D3 — remembered suggestions. The last balance and ATR baseline the trader confirmed are remembered (with the trade
// date they were entered for) and OFFERED on a later trade date as "last entered <date> — use for today". They are never
// used until the trader taps; a balance is offered only for the same manual-only account key it was typed for.

import { flatKey } from '../journal/flatStore.js'
import { eraseSetAside } from '../storage/recordGuard.js'
import { flatOtherKey } from '../journal/flatOther.js'
import { auditKey } from './limitAudit.js'
import { dayNoteKey, dayNoteMoreKey } from '../journal/dayNoteStore.js'
import { disciplineKey } from '../discipline/disciplineStore.js'
import { obsLogKey } from '../intel/observationLog.js'
import { plansKey } from '../execution/planStore.js'
import { guardKey } from '../guard/guardStore.js'
import { adoptKey } from '../intel/findingStore.js'
import { sha256Hex } from '../review/sha256.js'
import { isScope } from '../review/storageScope.js'

export const ENTRY_STORE_VERSION = 1
// every entry key the Session Check keeps (App.jsx); anything else in a stored record makes it invalid
export const ENTRY_KEYS = Object.freeze(['focus', 'stress', 'sleep', 'vix', 'vixSource', 'vixFeedClose', 'atr', 'atrBaseline', 'trades', 'losses', 'balance', 'balanceFor', 'sizingAccount', 'limitLatch'])
// D3: a remembered value older than this many calendar days is not offered (shown as too old to suggest)
export const REMEMBER_MAX_DAYS = 7

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
export const entriesKey = (scope) => (isScope(scope) ? `tc-session-entries-${scope}` : null)
export const rememberedKey = (scope) => (isScope(scope) ? `tc-session-remembered-${scope}` : null)

const sealed = (body) => ({ ...body, check: sha256Hex(JSON.stringify(body)) })
const intact = (rec) => {
  if (!rec || typeof rec !== 'object' || typeof rec.check !== 'string') return false
  const { check, ...body } = rec
  return sha256Hex(JSON.stringify(body)) === check
}
const okValue = (v) => v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean'
  || (v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'number' && Number.isFinite(x)))
const okEntry = (e, day) => e && typeof e === 'object' && e.sessionKey === day && Number.isFinite(e.enteredAtMs) && okValue(e.value)
// each key's value must be one the Session Check's own inputs can produce (a record never restores anything typing could not)
const num = (v, min = 0) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v)) && Number(v) >= min
const DOMAIN = {
  focus: (v) => Number.isInteger(v) && v >= 1 && v <= 10, stress: (v) => Number.isInteger(v) && v >= 1 && v <= 10, sleep: (v) => Number.isInteger(v) && v >= 1 && v <= 10,
  vix: (v) => v === 'LOW' || v === 'NORMAL' || v === 'HIGH', vixSource: (v) => v === 'feed' || v === 'user', vixFeedClose: (v) => typeof v === 'string' && v.length <= 64,
  // ATR / baseline: any finite number typing can produce (a negative is kept as typed and is INVALID for the check —
  // session/atrInput.js); rejecting it here would discard every other entry of the trade date on reload
  atr: (v) => num(v, -Infinity), atrBaseline: (v) => num(v, -Infinity), trades: (v) => num(v), losses: (v) => num(v), balance: (v) => num(v),
  balanceFor: (v) => typeof v === 'string' && v.length <= 64, sizingAccount: (v) => (typeof v === 'string' || typeof v === 'number') && String(v).length <= 64,
  limitLatch: (v) => v && typeof v === 'object' && Number.isInteger(v.trades) && Number.isInteger(v.losses) && v.trades >= 0 && v.losses >= 0,
}

// Only the entries made for `tradeDate` are kept (an expired entry is never stored).
// blockStart: this trade date already had a record that could not be restored — kept with the new record so a reload
// stays fail-closed (no one-tap "Start session") for the rest of the trade date.
export function entriesRecord(entries, tradeDate, savedAtMs, blockStart = false) {
  const keep = {}
  for (const k of ENTRY_KEYS) {
    const e = entries && entries[k]
    if (e && e.sessionKey === tradeDate) keep[k] = { value: e.value, sessionKey: e.sessionKey, enteredAtMs: e.enteredAtMs }
  }
  return sealed({ v: ENTRY_STORE_VERSION, tradeDate, savedAtMs, entries: keep, ...(blockStart ? { blockStart: true } : {}) })
}

// raw: the stored string (or null). -> { status, entries }
//   'none'      nothing stored (a first visit, or storage was cleared)
//   'restored'  an intact record for this trade date — `entries` are today's entries
//   'expired'   an intact record for an earlier trade date (the roll) — nothing restored; the caller removes it
//   'invalid'   unreadable, tampered or inconsistent — nothing restored (FAIL CLOSED: the caller says so)
export function readEntries(raw, tradeDate) {
  if (raw == null) return { status: 'none', entries: {} }
  let rec
  try { rec = JSON.parse(raw) } catch { return { status: 'invalid', entries: {}, why: 'unreadable' } }
  if (!intact(rec)) return { status: 'invalid', entries: {}, why: 'checksum' }
  if (rec.v !== ENTRY_STORE_VERSION || !DAY_RE.test(String(rec.tradeDate)) || !rec.entries || typeof rec.entries !== 'object') return { status: 'invalid', entries: {}, why: 'shape' }
  if (rec.tradeDate < tradeDate) return { status: 'expired', entries: {} }
  if (rec.tradeDate !== tradeDate) return { status: 'invalid', entries: {}, why: 'future trade date' }
  const out = {}
  for (const [k, e] of Object.entries(rec.entries)) {
    if (!ENTRY_KEYS.includes(k) || !okEntry(e, tradeDate) || !DOMAIN[k](e.value)) return { status: 'invalid', entries: {}, why: 'entry' }
    out[k] = { value: e.value, sessionKey: e.sessionKey, enteredAtMs: e.enteredAtMs, restored: true }
  }
  // a stored latch must be a real limit reading: whole counts, at least one at its limit is checked by the caller
  const l = out.limitLatch && out.limitLatch.value
  if (l && !(Number.isInteger(l.trades) && Number.isInteger(l.losses) && l.trades >= 0 && l.losses >= 0)) return { status: 'invalid', entries: {}, why: 'latch' }
  return { status: 'restored', entries: out, blockStart: rec.blockStart === true, check: rec.check }
}

// Two tabs (release-gate fix): `other` is a record on this device that this tab has not seen yet. Each count keeps the
// newer entry, so a stale tab never writes its older count over a newer one and is never lowered by one. The latch
// keeps the higher reading, unless both counts on the side without it were entered after it (that tab's own Undo).
// Every other field is `base`'s. -> the merged entries
export function mergeTabs(base, other, tradeDate) {
  const today = (m, k) => (m && m[k] && m[k].sessionKey === tradeDate ? m[k] : null)
  const out = { ...base }
  for (const k of ['trades', 'losses']) {
    const a = today(base, k), b = today(other, k)
    if (b && (!a || b.enteredAtMs > a.enteredAtMs)) out[k] = b
  }
  const bl = today(base, 'limitLatch'), ol = today(other, 'limitLatch')
  const after = (m, l) => ['trades', 'losses'].every((k) => today(m, k) && today(m, k).enteredAtMs > l.enteredAtMs)
  if (bl && ol) out.limitLatch = { ...(ol.enteredAtMs > bl.enteredAtMs ? ol : bl), value: { trades: Math.max(bl.value.trades, ol.value.trades), losses: Math.max(bl.value.losses, ol.value.losses) } }
  else if (bl && after(other, bl)) delete out.limitLatch
  else if (ol && !after(base, ol)) out.limitLatch = ol
  else if (!bl) delete out.limitLatch
  return out
}

// Same entries (values and stamps) — used to skip a write that would change nothing (and to avoid tab ping-pong).
export function sameEntries(a, b, tradeDate) {
  const pick = (m) => Object.fromEntries(ENTRY_KEYS.filter((k) => m && m[k] && m[k].sessionKey === tradeDate).map((k) => [k, [m[k].value, m[k].enteredAtMs]]))
  return JSON.stringify(pick(a)) === JSON.stringify(pick(b))
}

// The limit latch's floor applied to a self-reported count. -> the count the gate and the card read
export function flooredCount(value, latch, key) {
  const n = value == null || value === '' || !Number.isFinite(Number(value)) ? null : Math.max(0, Math.trunc(Number(value)))
  const f = latch && Number.isInteger(latch[key]) ? latch[key] : null
  if (f == null) return n
  return n == null ? f : Math.max(n, f)
}

// Erase (src/erase/run.js): this device's Session Check record, remembered values, (V1.4) flat-check answers, (V1.6)
// day notes (V1.8: both day-note keys), (V1.9) the discipline record (reflections, commitments, self-assessments) and
// (Discipline Guard V1) the guard's rule versions and pauses, (2026-11-13) the export-boundary No / Not sure answers (journal/flatOther.js) and the limit audit (session/limitAudit.js) for the scope. -> keys removed
export function eraseDeviceEntries(storage, scope) {
  let n = 0
  for (const k of [entriesKey(scope), rememberedKey(scope), flatKey(scope), flatOtherKey(scope), auditKey(scope), dayNoteKey(scope), dayNoteMoreKey(scope), disciplineKey(scope), obsLogKey(scope), plansKey(scope), guardKey(scope), adoptKey(scope)]) {
    if (!k || !storage) continue
    try { if (storage.getItem(k) != null) { storage.removeItem(k); n++ } } catch { /* storage blocked */ }
  }
  n += eraseSetAside(storage, scope) // SC-R1.3: the set-aside copies of unreadable records, every evaluation's
  // V3.2: Risk & size's contract / stop / quantity (session/contractRisk.js) — the sign-in's and every evaluation's (scope~eval)
  if (storage && typeof scope === 'string' && scope) {
    try {
      const pre = `tc-sc-risk-${scope}`
      const keys = []
      for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k === pre || (k && k.startsWith(pre + '~'))) keys.push(k) }
      for (const k of keys) { storage.removeItem(k); n++ }
    } catch { /* storage blocked */ }
  }
  return n
}

// ---- D3 remembered suggestions ----

// remembered: { balance: { value, accountKey, tradeDate, atMs }, atrBaseline: { value, tradeDate, atMs }, seenDay }
// seenDay: the last trade date this device held Session Check entries for — a missing entries record on that same trade
// date means the record was lost (cleared, removed by another tab): the load then fails closed (fin review M3).
// key 'seen' only updates seenDay.
export function rememberedRecord(prev, key, value, { tradeDate, atMs, accountKey = null }) {
  const base = prev && typeof prev === 'object' ? { balance: prev.balance || null, atrBaseline: prev.atrBaseline || null, seenDay: prev.seenDay || null } : { balance: null, atrBaseline: null, seenDay: null }
  if (key === 'balance') base.balance = { value, accountKey, tradeDate, atMs }
  else if (key === 'atrBaseline') base.atrBaseline = { value, tradeDate, atMs }
  if (!base.seenDay || base.seenDay < tradeDate) base.seenDay = tradeDate
  return sealed({ v: ENTRY_STORE_VERSION, ...base })
}
export function readRemembered(raw) {
  if (raw == null) return { balance: null, atrBaseline: null }
  try {
    const r = JSON.parse(raw)
    if (!intact(r) || r.v !== ENTRY_STORE_VERSION) return { balance: null, atrBaseline: null, invalid: true }
    const ok = (x, acct) => x && Number.isFinite(x.value) && x.value > 0 && DAY_RE.test(String(x.tradeDate)) && Number.isFinite(x.atMs) && (!acct || typeof x.accountKey === 'string')
    return { balance: ok(r.balance, true) ? r.balance : null, atrBaseline: ok(r.atrBaseline, false) ? r.atrBaseline : null, seenDay: DAY_RE.test(String(r.seenDay)) ? r.seenDay : null }
  } catch { return { balance: null, atrBaseline: null, invalid: true } }
}
const dayMs = (d) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)))
// -> { value, tradeDate, ageDays, tooOld } to OFFER, or null. Never for today's own trade date (it is then an entry),
// never for another account key, never while the balance is broker-backed (accountKey not manual-only).
export function suggestionFor(remembered, key, { tradeDate, accountKey = null }) {
  const r = remembered && remembered[key]
  if (!r || r.tradeDate >= tradeDate) return null
  if (key === 'balance' && (r.accountKey !== accountKey || !['offline', 'no-account'].includes(accountKey))) return null
  const ageDays = Math.round((dayMs(tradeDate) - dayMs(r.tradeDate)) / 86400000)
  return { value: r.value, tradeDate: r.tradeDate, ageDays, tooOld: ageDays > REMEMBER_MAX_DAYS }
}
