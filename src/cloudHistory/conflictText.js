// SC-R2 — what a sync conflict shows the trader: WHAT changed on both devices, and both values in the trader's units (a day fee in
// dollars, a note as its text, an export-boundary answer as Yes / No / Not sure). PURE. Never throws: an unreadable value is shown
// as it is stored.
// P3: the rest of the trading record (plans, Discipline Guard, findings, observations, limit history, notes, the discipline
// record) is named and shown in plain words by extras.js (describeExtra, showExtra) — one conflict wording for every record.
import { describeExtra, showExtra } from './extras.js'
const MAX = 200
const cut = (s) => (s.length > MAX ? `${s.slice(0, MAX - 1)}…` : s)
const parse = (json) => { if (json == null) return { removed: true }; try { return { v: JSON.parse(json) } } catch { return { raw: String(json) } } }
const money = (c) => (Number.isFinite(c) ? `${c < 0 ? '-' : ''}$${(Math.abs(c) / 100).toFixed(2)}` : null)
const ANSWER = { no: 'No', unsure: 'Not sure' }
const NAMES = { 'decisions.ideas': 'Idea', 'decisions.tripNotes': 'Note on a trade', 'external.dayFeesCents': 'Fees', 'x.boundary': 'Was flat at the export boundary' }

function valueOf(kind, json) {
  const p = parse(json)
  if (p.removed || p.v === null) return '(removed)'
  if (p.raw !== undefined) return cut(p.raw)
  const v = p.v
  if (kind === 'external.dayFeesCents' && money(v)) return money(v)
  if (kind === 'x.boundary' && v && typeof v === 'object') {
    if (v.yes) return 'Yes'
    if (v.other && ANSWER[v.other.coverage]) return ANSWER[v.other.coverage]
    return '(no answer)'
  }
  if (v && typeof v === 'object') return cut(v.note != null ? String(v.note) : JSON.stringify(v))
  return cut(String(v))
}

// c: { kind, key, mine, theirs } (record JSON or null) -> { what, mine, theirs }
export function conflictText(c) {
  const kind = String((c && c.kind) || ''), key = String((c && c.key) || '')
  if (kind.startsWith('x.') && kind !== 'x.boundary') {
    const safe = (f) => { try { return cut(String(f())) } catch { return '(not readable)' } }
    return { what: safe(() => describeExtra(kind, key, c.mine != null ? c.mine : c.theirs)), mine: safe(() => showExtra(kind, c.mine, 'here')), theirs: safe(() => showExtra(kind, c.theirs, 'there')) }
  }
  let what = NAMES[kind] || kind
  if (kind === 'external.dayFeesCents') what = `Fees for ${key}`
  if (kind === 'x.boundary') {
    for (const j of [c.mine, c.theirs]) {
      const p = parse(j), k = p.v && typeof p.v.checkKey === 'string' ? p.v.checkKey.split('|') : null
      if (k && k.length >= 4) { what = `${NAMES[kind]} (${k[1]}, ${k[3]})`; break }
    }
  }
  return { what, mine: valueOf(kind, c && c.mine), theirs: valueOf(kind, c && c.theirs) }
}
