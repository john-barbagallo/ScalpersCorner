// Session Check · limit AUDIT on this device (2026-11-13, CSV-assisted counts + safe corrections). PURE — storage injected.
//
// The limit latch (entryStore.js limitLatch) is a floor for ONE trade date and ends at the 18:00 ET roll. Until now the
// roll also erased every trace that a limit was ever reached. This log keeps that history, separately from the entries
// record (whose shape older releases validate strictly — a new key there would make a rolled-back release discard the
// whole day's entries), so:
//   * a limit-reached event is never silently erased: it stays on record after the roll ("historically reached");
//   * a correction of a mistaken entry is kept WITH the original latched counts, the corrected counts and the trader's own
//     explanation — the correction never lifts the live restriction (state AWAITING CORRECTION, see restrictionState);
//   * counts adopted from an imported CSV say so (provenance), with the file's counts at that moment.
// Nothing here is ever sent anywhere, and nothing here is a gate input: the engine reads the counts exactly as before.
//
// event: { tradeDate, kind, atMs, trades, losses, ... }
//   kind 'reached'    — a limit read as reached (trades / losses = the latched counts)
//   kind 'undone'     — the trader's own one-minute Undo of the change that reached it (the one existing way to lift it)
//   kind 'correction' — the trader reports the latched counts as a data-entry mistake: corrected { trades, losses } + note
//   kind 'csv-adopted'— a count taken from the imported CSV after the trader's tap: field 'trades' | 'losses', value, csv
import { sha256Hex } from '../review/sha256.js'
import { isScope } from '../review/storageScope.js'
import { canonical } from '../review/archive.js'

export const AUDIT_VERSION = 1
export const AUDIT_MAX_EVENTS = 200
export const AUDIT_KEEP_DAYS = 90
export const NOTE_MIN = 10
export const NOTE_MAX = 500
export const auditKey = (scope) => (isScope(scope) ? `tc-session-limit-audit-${scope}` : null)

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const KINDS = ['reached', 'undone', 'correction', 'csv-adopted']
// any whole count the Session Check can hold (entryStore.js accepts any finite count >= 0): a huge typed count is still
// recorded, never refused (a refused event would lose the limit-reached record)
const count = (n) => Number.isSafeInteger(n) && n >= 0
const sealed = (body) => ({ ...body, check: sha256Hex(JSON.stringify(body)) })

export function okEvent(e) {
  if (!e || typeof e !== 'object' || !DAY_RE.test(String(e.tradeDate)) || !KINDS.includes(e.kind) || !Number.isFinite(e.atMs)) return false
  if (e.kind === 'csv-adopted') return (e.field === 'trades' || e.field === 'losses') && count(e.value)
  if (!count(e.trades) || !count(e.losses)) return false
  if (e.kind === 'correction') {
    return e.corrected && count(e.corrected.trades) && count(e.corrected.losses) && e.corrected.losses <= e.corrected.trades
      && typeof e.note === 'string' && e.note.trim().length >= NOTE_MIN && e.note.length <= NOTE_MAX
  }
  return true
}

// raw stored string -> { events, invalid }. An unreadable or tampered log is reported (never silently replaced): the
// caller keeps it on disk and shows that the history could not be read.
export function readAudit(raw) {
  if (raw == null) return { events: [], invalid: false }
  try {
    const r = JSON.parse(raw)
    const { check, ...body } = r || {}
    if (typeof check !== 'string' || sha256Hex(JSON.stringify(body)) !== check || r.v !== AUDIT_VERSION || !Array.isArray(r.events)) return { events: [], invalid: true }
    if (!r.events.every(okEvent)) return { events: [], invalid: true }
    return { events: r.events, invalid: false }
  } catch { return { events: [], invalid: true } }
}

const dayMs = (d) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)))
// events + one more, oldest dropped beyond AUDIT_KEEP_DAYS (from tradeDate) or AUDIT_MAX_EVENTS -> the sealed record
export function auditRecord(events, ev, tradeDate) {
  if (!okEvent(ev)) throw new Error('limitAudit: invalid event')
  // fin L5: a latch raised keystroke by keystroke is one reading — the day's first and latest 'reached' events are kept, the
  // ones in between are replaced, so a busy day never pushes older history out
  const prior = [...(events || [])]
  const last = prior[prior.length - 1], before = prior[prior.length - 2]
  if (ev.kind === 'reached' && last && last.kind === 'reached' && last.tradeDate === ev.tradeDate && before && before.kind === 'reached' && before.tradeDate === ev.tradeDate) prior.pop()
  const keep = [...prior, ev].filter((e) => (dayMs(tradeDate) - dayMs(e.tradeDate)) / 86400000 <= AUDIT_KEEP_DAYS).slice(-AUDIT_MAX_EVENTS)
  return sealed({ v: AUDIT_VERSION, events: keep })
}

// P3 (cloud sync): the sealed record for a whole event list, as it is stored (oldest first)
export const auditRecordOf = (events) => JSON.stringify(sealed({ v: AUDIT_VERSION, events }))

// ---- the correction a trader submits ----
// form: { trades, losses, note, acknowledged } (strings from inputs, or numbers). latch: the latched { trades, losses }.
// -> { ok: true, corrected } | { ok: false, why }
export function validateCorrection(form, latch) {
  const n = (v) => (v == null || String(v).trim() === '' || !/^\d+$/.test(String(v).trim()) ? null : Number(String(v).trim()))
  const trades = n(form.trades), losses = n(form.losses)
  if (!latch) return { ok: false, why: 'no-latch' }
  if (trades == null || losses == null) return { ok: false, why: 'counts' }
  if (losses > trades) return { ok: false, why: 'losses-exceed-trades' }
  if (trades === latch.trades && losses === latch.losses) return { ok: false, why: 'unchanged' }
  const note = String(form.note || '').trim()
  if (note.length < NOTE_MIN) return { ok: false, why: 'note' }
  if (note.length > NOTE_MAX) return { ok: false, why: 'note-long' }
  if (form.acknowledged !== true) return { ok: false, why: 'acknowledge' }
  return { ok: true, corrected: { trades, losses }, note }
}

// ---- what the Session Check shows ----
// latch: today's latched counts or null. events: the log. invalid: the latched counts in force are impossible (losing >
// trades) and not corrected yet. -> {
//   state: 'active' | 'awaiting-correction' (impossible counts, not yet corrected) | 'corrected' (a correction on
//          record — the restriction is still in force) | null (no limit reached today)
//   correction: the latest correction for today (only while the latch it corrects is the one in force), or null
//   reachedToday: today's 'reached' events · history: earlier trade dates with a limit reached (newest first) }
// A correction is tied to the latched counts it was made against: a later, higher latch (another limit reached after the
// correction) is a new reading and is ACTIVE again until corrected too.
export function restrictionState({ latch, events = [], tradeDate, invalid = false }) {
  const today = events.filter((e) => e.tradeDate === tradeDate)
  const corrections = today.filter((e) => e.kind === 'correction')
  const last = corrections.length ? corrections[corrections.length - 1] : null
  // the correction stands for the latch it was made against — or the one its own corrected entries raised it to (fin M1:
  // a corrected count above the old reading raises the floor, which is a stricter reading, not a new limit)
  const covers = (l, c) => l && c && ['trades', 'losses'].every((k) => l[k] === c[k] || l[k] === Math.max(c[k], c.corrected[k]))
  const correction = covers(latch, last) ? last : null
  const byDay = {}
  for (const e of events) {
    if (e.tradeDate >= tradeDate) continue
    if (e.kind === 'reached') (byDay[e.tradeDate] ||= { tradeDate: e.tradeDate, trades: 0, losses: 0, correction: null, undone: false })
    const d = byDay[e.tradeDate]
    if (!d) continue
    if (e.kind === 'reached') { d.trades = Math.max(d.trades, e.trades); d.losses = Math.max(d.losses, e.losses); d.undone = false }
    if (e.kind === 'undone') d.undone = true
    if (e.kind === 'correction') d.correction = { trades: e.corrected.trades, losses: e.corrected.losses, note: e.note, atMs: e.atMs }
  }
  return {
    state: !latch ? null : correction ? 'corrected' : invalid ? 'awaiting-correction' : 'active',
    correction,
    reachedToday: today.filter((e) => e.kind === 'reached'),
    history: Object.values(byDay).filter((d) => !d.undone).sort((a, b) => (a.tradeDate < b.tradeDate ? 1 : -1)),
  }
}

// the latest CSV adoption for a field today, if the entry in force is still exactly that adoption (provenance line)
export function adoptedFrom(events, tradeDate, field, entry) {
  if (!entry) return null
  const xs = (events || []).filter((e) => e.kind === 'csv-adopted' && e.tradeDate === tradeDate && e.field === field)
  const last = xs.length ? xs[xs.length - 1] : null
  return last && last.value === entry.value && Math.abs(last.atMs - entry.enteredAtMs) < 5000 ? last : null
}

// ---- backup section (optional, in the Daily notes & discipline file; Weekly Review V1 evidence protection) ----
// The limit history (reached / undone / corrected / CSV-adopted, with the trader's own correction notes) was erased by
// "Erase" and held in no backup. It now rides in the daily-notes file as an optional section, like the adopted findings:
// older files without it still restore; an older build ignores the section. Restore is ADDITIVE only (an event identical to
// one on this device is "already here"; nothing on this device is changed or removed) and never adds an event for the
// current trade date or later — today's live limit state is decided only on this device, never by a file.
export const AUDIT_SECTION_VERSION = 1
const objA = (v) => v != null && typeof v === 'object' && !Array.isArray(v)
export const auditSection = (a, owner) => ({ v: AUDIT_SECTION_VERSION, owner, events: a.events })
export const auditDigest = (sec) => sha256Hex(canonical(sec))
export function readAuditSection(sec) {
  if (!objA(sec) || sec.v !== AUDIT_SECTION_VERSION || !Array.isArray(sec.events)) return { error: 'the limit history in the file is malformed' }
  if (!isScope(sec.owner)) return { error: 'the limit history in the file does not say whose it is' }
  if (sec.events.length > AUDIT_MAX_EVENTS * 5 || !sec.events.every(okEvent)) return { error: 'the limit history in the file holds an entry this version cannot read' }
  return { owner: sec.owner, events: sec.events }
}
// -> { status: 'none' | 'other-user' | 'local-unreadable' | 'ok', add, same, today, overCap }
export function planAuditRestore(local, incoming, { scope, today }) {
  const empty = { add: [], same: 0, today: 0, tooOld: 0, overCap: false }
  if (!incoming || !incoming.events.length) return { status: 'none', ...empty }
  if (incoming.owner !== scope) return { status: 'other-user', ...empty }
  if (!local || local.invalid) return { status: 'local-unreadable', ...empty }
  const mine = new Set(local.events.map((e) => canonical(e)))
  const add = []
  let same = 0, held = 0, tooOld = 0
  for (const e of incoming.events) {
    // identical events count once — already on this device, or repeated inside the file itself (Gate 1 pre-check)
    const id = canonical(e)
    if (mine.has(id)) { same++; continue }
    mine.add(id)
    if (today && e.tradeDate >= today) { held++; continue }
    // review L9: the live log keeps AUDIT_KEEP_DAYS — an older event would be dropped at the next limit event, so it is
    // not added (and said), rather than added and silently pruned later
    if (today && (dayMs(today) - dayMs(e.tradeDate)) / 86400000 > AUDIT_KEEP_DAYS) { tooOld++; continue }
    add.push(e)
  }
  return { status: 'ok', add, same, today: held, tooOld, overCap: local.events.length + add.length > AUDIT_MAX_EVENTS }
}
// -> the sealed record to store (oldest first), or null (nothing to add / over the cap)
export function applyAuditRestore(local, plan) {
  if (!plan || plan.status !== 'ok' || plan.overCap || !plan.add.length) return null
  const events = [...local.events, ...plan.add].sort((a, b) => (a.atMs - b.atMs) || (a.tradeDate < b.tradeDate ? -1 : a.tradeDate > b.tradeDate ? 1 : 0))
  return sealed({ v: AUDIT_VERSION, events })
}
