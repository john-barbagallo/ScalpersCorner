// V1.9 — the CSV context shown BESIDE a self-assessment: the day row of the account's execution snapshot (the same
// figures Today and the day's review show) and the day's giveback (review/dayFindings.js). PURE. Context only, never
// proof: the owner's answer is never inferred from it, and nothing here is pre-selected by it. Absence of a CSV day is
// said as "not verified", never read as "followed".

import { dayFindings } from '../review/dayFindings.js'
import { GIVEBACK_SHARE } from '../review/sessionConfig.js'

// execSnap: the shell's execution snapshot (status, accounts[{ account, list, days }], history) | null
// -> { day, account, state: 'none' | 'withheld' | 'ready', trips, grossCents, wins, losses, notCounted, unproven,
//      giveback: { peakCents, givebackCents, tradesAfterPeak } | null, archived }
export function dayEvidence(execSnap, account, day) {
  const base = { day, account, state: 'none', trips: 0, grossCents: null, wins: null, losses: null, notCounted: 0, unproven: 0, giveback: null, archived: false }
  if (!execSnap || !day) return base
  if (execSnap.status !== 'ready') return { ...base, state: 'withheld' }
  const accounts = (execSnap.accounts || []).filter((a) => account == null || a.account === account)
  const rows = accounts.map((a) => ({ a, d: (a.days || []).find((x) => x.day === day) })).filter((x) => x.d)
  if (!rows.length) return base
  if (rows.length > 1) return { ...base, state: 'ready', trips: rows.reduce((n, x) => n + (x.d.trips || 0), 0), several: rows.length, archived: Boolean(execSnap.history && execSnap.history.archived) }
  const { a, d } = rows[0]
  const f = dayFindings(a.account, a.list, day)
  // named only when the day's review itself would name it (the Lab's GIVEBACK_SHARE line), so the context never says
  // more than the review does
  const gb = f.giveback
  const g = gb && !gb.pathUnavailable && gb.givebackCents > 0 && gb.peakCents > 0 && gb.tradesAfterPeak > 0 && gb.givebackShare >= GIVEBACK_SHARE ? { peakCents: gb.peakCents, givebackCents: gb.givebackCents, tradesAfterPeak: gb.tradesAfterPeak } : null
  const unproven = (a.list || []).filter((t) => t.day === day && !['proven', 'owner', 'provisional'].includes(t.status)).length
  return {
    day, account: a.account, unscoped: account == null, state: 'ready', trips: d.trips || 0, grossCents: d.grossCents ?? null, wins: d.wins ?? null, losses: d.losses ?? null,
    notCounted: d.notCounted || 0, unproven, giveback: g, archived: Boolean(execSnap.history && execSnap.history.archived),
  }
}

// -> one line of words for the evidence (fmt: signed cents, fmtAbs: absolute cents)
export function evidenceLine(e, { fmt, fmtAbs }) {
  if (!e || e.state === 'none') return 'No CSV for this day on this device — nothing here is verified.'
  if (e.state === 'withheld') return 'The CSV history did not reconcile — no figures for this day.'
  if (e.several) return `${e.several} account labels traded this day (${e.trips} round trips together) — figures stay per label, never added.`
  const parts = [e.grossCents == null ? 'gross not known' : `${fmt(e.grossCents)} gross`, `${e.trips} round trip${e.trips === 1 ? '' : 's'}`]
  if (e.wins != null && !e.notCounted) parts.push(`${e.wins} won · ${e.losses} lost`)
  if (e.giveback) parts.push(`${fmtAbs(e.giveback.givebackCents)} given back after the best closed-trade point`)
  if (e.unproven) parts.push(`${e.unproven} not proven yet`)
  if (e.archived) parts.push('archived history')
  return (e.unscoped && e.account ? `${e.account}: ` : '') + parts.join(' · ')
}
