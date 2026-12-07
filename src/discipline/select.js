// V1.9 — reading the discipline record (disciplineStore.js). PURE. Which commitment applies to a session, which ONE
// session is waiting for the owner's answer (never a backlog), the assessment rows and their counts.
// Counts are of the owner's own answers: a "share" is offered only from 10 assessed sessions (followed + not followed;
// "could not assess" is never in a denominator), always with its denominator — a description, never a score, and
// never set beside P&L as a cause.
// The trading calendar (session/marketCalendar.js) decides which days are sessions; beyond its coverage, weekdays.

import { marketDay, nextTradingDay } from '../session/marketCalendar.js'

export const SHARE_MIN_ASSESSED = 10
const DAY = 86400000
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
const isWeekday = (iso) => { const w = new Date(iso + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6 }
const valid = (iso) => typeof iso === 'string' && DAY_RE.test(iso) && !Number.isNaN(Date.parse(iso + 'T00:00:00Z'))
// a session day: the calendar's "open"; beyond its coverage, any weekday
const isSession = (iso) => { const m = marketDay(iso); return m.status === 'open' || (m.status === 'unavailable' && m.kind === 'uncovered' && isWeekday(iso)) }

// the first session a commitment made now applies to: the next trading day when this trade date's window is over (or
// there is none today), else this trade date
export function fromDayFor({ tradeDate, sessionOver }) {
  if (!valid(tradeDate)) return null
  if (!sessionOver && isSession(tradeDate)) return tradeDate // a trade date that is no session (a holiday after the roll): the next one
  const n = nextTradingDay(tradeDate)
  if (n) return n
  let d = tradeDate
  for (let i = 0; i < 15; i++) { d = addDays(d, 1); if (isSession(d)) return d }
  return null
}

// the trading day before iso (weekends and holidays skipped; weekdays only beyond the calendar) | null
export function previousTradingDay(iso) {
  if (!valid(iso)) return null
  let d = iso
  for (let i = 0; i < 15; i++) { d = addDays(d, -1); if (isSession(d)) return d }
  return null
}
// the most recent session that is over: today once its window is over (and it is a session), else the one before
const lastSessionDay = ({ tradeDate, sessionOver }) => (sessionOver && valid(tradeDate) && isSession(tradeDate) ? tradeDate : previousTradingDay(tradeDate))

const appliesTo = (c, account) => c.account == null || account == null || c.account === account
const specificFirst = (x, y) => (x.account == null) - (y.account == null) || y.createdAtMs - x.createdAtMs
const coversDay = (c, day) => (c.target === 'next' ? c.fromDay === day : c.fromDay <= day)
// answered for that day under THIS wording or any earlier wording it replaced (the supersedes chain) — an edit never
// re-asks a session already answered, and never yields two answers for one session (financial review)
function answered(state, c, day) {
  for (let x = c, i = 0; x && i < 100; x = x.supersedes ? state.commitments[x.supersedes] : null, i++) if (state.assessments[`${x.id}|${day}`]) return true
  return false
}

// the active commitments for an account label (null: every label), the most specific and newest first
export function activeCommitments(state, account = null) {
  return Object.values(state.commitments).filter((c) => c.status === 'active' && appliesTo(c, account)).sort(specificFirst)
}
// the one commitment that applies to a session of an account label | null
export function activeCommitmentFor(state, { account = null, day }) {
  return activeCommitments(state, account).find((c) => coversDay(c, day)) || null
}

// the ONE session waiting for the owner's answer: the most recent session that is over, of an active commitment that
// applied to it, with no answer yet — never a list of overdue sessions. -> { commitment, day, isToday } | null
export function dueAssessment(state, { tradeDate, sessionOver, account = null }) {
  const last = lastSessionDay({ tradeDate, sessionOver })
  if (!last) return null
  let best = null
  for (const c of activeCommitments(state, account)) {
    const day = c.target === 'next' ? c.fromDay : last
    if (day > last || day < c.fromDay) continue
    if (answered(state, c, day)) continue
    if (!best || day > best.day || (day === best.day && specificFirst(c, best.commitment) < 0)) best = { commitment: c, day }
  }
  return best ? { ...best, isToday: best.day === tradeDate } : null
}

// the sessions of a commitment the owner may answer for (newest first, answered ones marked): an ongoing one from its
// first day to the most recent session that is over; a next-session one its day only. -> [{ day, assessed }]
export function assessableDays(state, c, { tradeDate, sessionOver, limit = 30 }) {
  const last = lastSessionDay({ tradeDate, sessionOver })
  if (!c || !last || c.fromDay > last) return []
  const out = []
  if (c.target === 'next') return [{ day: c.fromDay, assessed: answered(state, c, c.fromDay) }]
  let d = last
  while (d && d >= c.fromDay && out.length < limit) { out.push({ day: d, assessed: answered(state, c, d) }); d = previousTradingDay(d) }
  return out
}

// every assessment, newest day first -> [{ id, day, answer, note, text (the wording as it was), commitmentId,
// commitment | null, account, status, atMs }]
export function assessmentRows(state) {
  return Object.entries(state.assessments).map(([id, a]) => {
    const c = state.commitments[a.commitmentId] || null
    return { id, day: a.day, answer: a.answer, note: a.note, text: a.textSnapshot, commitmentId: a.commitmentId, commitment: c, account: c ? c.account : null, status: c ? c.status : null, atMs: a.atMs }
  }).sort((x, y) => (x.day < y.day ? 1 : x.day > y.day ? -1 : y.atMs - x.atMs))
}

// counts of the owner's answers -> { n, followed, notFollowed, na, assessed, share: { followed, assessed } | null,
// byMonth: [{ month, followed, notFollowed, na }] (newest first) }
export function adherence(rows) {
  const out = { n: rows.length, followed: 0, notFollowed: 0, na: 0, assessed: 0, share: null, byMonth: [] }
  const months = new Map()
  for (const r of rows) {
    const k = r.answer === 'followed' ? 'followed' : r.answer === 'not_followed' ? 'notFollowed' : 'na'
    out[k]++
    const m = r.day.slice(0, 7)
    if (!months.has(m)) months.set(m, { month: m, followed: 0, notFollowed: 0, na: 0 })
    months.get(m)[k]++
  }
  out.assessed = out.followed + out.notFollowed
  if (out.assessed >= SHARE_MIN_ASSESSED) out.share = { followed: out.followed, assessed: out.assessed }
  out.byMonth = [...months.values()].sort((x, y) => (x.month < y.month ? 1 : -1))
  return out
}

// the active commitments that apply to one session (any account label; the most specific and newest first) — for the
// Session Check's display, never its verdict
export function commitmentsForSession(state, day) {
  return activeCommitments(state, null).filter((c) => coversDay(c, day))
}
