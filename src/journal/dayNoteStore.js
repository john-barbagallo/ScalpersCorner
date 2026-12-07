// V1.6 — the owner's optional DAY NOTES (Journal › CSV trades, one trading day of one account label), kept on this device
// per signed-in user. PURE (storage injected by the caller). A note is the owner's own words about a day — never a figure:
// nothing in the Session Check, the gates or sizing reads it, and it is not sent anywhere (not the cloud Journal,
// not the Trade Review Lab's history files or backups).
//   * V2.4: Insights › Trading intelligence reads ONLY the plan answer, as the owner's own report for that account and day
//     (a day without one is left out of the comparison, never read as "yes"); the text is never read;
//   * one note per account label + ES trading day; fields: plan ('yes' | 'partly' | 'no' | null — "did I follow my plan?",
//     the owner's own answer), text (up to NOTE_MAX characters), atMs (when it was saved);
//   * anything unreadable or out of shape is dropped (fail closed: the note simply is not there);
//   * at most NOTES_MAX notes, the newest kept. V1.8: 3,000 (was 400 — a trader writing a note per label per day reached
//     it within about a year, and the oldest were then dropped without a word); the Daily notes panel shows the limit.
//   * V1.8 rollback safety: the original key keeps EXACTLY what a V1.6/V1.7 build reads and writes back (the newest
//     LEGACY_NOTES_MAX notes, same record format), and the older notes beyond those live under dayNoteMoreKey, which an
//     older build never reads — so an old tab still open, or a rollback, cannot trim the record and delete them.

export const DAY_NOTE_VERSION = 1
export const NOTE_MAX = 1000
export const NOTES_MAX = 3000
export const LEGACY_NOTES_MAX = 400
export const PLAN_ANSWERS = Object.freeze(['yes', 'partly', 'no'])
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

export const dayNoteKey = (scope) => (scope ? `tc-day-notes-${scope}` : null)
export const dayNoteMoreKey = (scope) => (scope ? `tc-day-notes-more-${scope}` : null)
export const noteId = (account, day) => (typeof account === 'string' && account && DAY_RE.test(String(day)) ? `${account}|${day}` : null)

// one note -> its valid shape, or null (an empty note — no text, no answer — is no note)
export function cleanNote(n) {
  if (!n || typeof n !== 'object') return null
  const text = typeof n.text === 'string' ? n.text.slice(0, NOTE_MAX) : ''
  const plan = PLAN_ANSWERS.includes(n.plan) ? n.plan : null
  if (!text.trim() && !plan) return null
  if (!Number.isSafeInteger(n.atMs) || n.atMs <= 0) return null
  return { plan, text, atMs: n.atMs }
}

// raw stored string -> { [noteId]: note } (empty on anything unreadable)
export function readDayNotes(raw) {
  if (raw == null) return {}
  let rec
  try { rec = JSON.parse(raw) } catch { return {} }
  if (!rec || rec.v !== DAY_NOTE_VERSION || !rec.notes || typeof rec.notes !== 'object' || Array.isArray(rec.notes)) return {}
  const out = {}
  for (const [k, n] of Object.entries(rec.notes).slice(0, NOTES_MAX)) {
    const bar = k.lastIndexOf('|')
    if (bar < 1 || k.length > 300 || noteId(k.slice(0, bar), k.slice(bar + 1)) !== k) continue
    const c = cleanNote(n)
    if (c) out[k] = c
  }
  return out
}

// { [noteId]: note } -> the string to store (the newest NOTES_MAX kept)
export function dayNotesRecord(notes) {
  const rows = Object.entries(notes || {}).map(([k, n]) => [k, cleanNote(n)]).filter(([k, n]) => n && k.lastIndexOf('|') > 0)
  rows.sort((x, y) => y[1].atMs - x[1].atMs)
  return JSON.stringify({ v: DAY_NOTE_VERSION, notes: Object.fromEntries(rows.slice(0, NOTES_MAX)) })
}

// set (or, with an empty note, remove) one day's note -> the next notes object
export function withDayNote(notes, account, day, note) {
  const id = noteId(account, day)
  if (!id) return notes || {}
  const next = { ...(notes || {}) }
  const c = cleanNote(note)
  if (c) next[id] = c
  else delete next[id]
  return next
}

// the newest note before `day` (any account), for "your last note" -> { account, day, ...note } | null
export function lastNoteBefore(notes, day) {
  let best = null
  for (const [k, n] of Object.entries(notes || {})) {
    const bar = k.lastIndexOf('|')
    const d = k.slice(bar + 1)
    if (day && d >= day) continue
    if (!best || d > best.day || (d === best.day && n.atMs > best.atMs)) best = { account: k.slice(0, bar), day: d, ...n }
  }
  return best
}

// V1.8: { [noteId]: note } -> { main, more } — main: the newest LEGACY_NOTES_MAX in the original record format (what an
// older build reads); more: the older ones (null when there are none). Together at most NOTES_MAX.
export function dayNotesRecords(notes) {
  const all = JSON.parse(dayNotesRecord(notes)).notes // cleaned, newest first, capped at NOTES_MAX
  const rows = Object.entries(all)
  const rec = (r) => JSON.stringify({ v: DAY_NOTE_VERSION, notes: Object.fromEntries(r) })
  return { main: rec(rows.slice(0, LEGACY_NOTES_MAX)), more: rows.length > LEGACY_NOTES_MAX ? rec(rows.slice(LEGACY_NOTES_MAX)) : null }
}
// both stored records -> one notes object (a note in both: the original key's copy wins — it is the one an older build
// may have edited)
export const readAllDayNotes = (mainRaw, moreRaw) => ({ ...readDayNotes(moreRaw), ...readDayNotes(mainRaw) })
