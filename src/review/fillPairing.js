// Trade Review Lab — do the imported files agree on how their fills were paired? PURE.
//
// A Performance row names a PAIR of fills. The pair (lotKey) is what overlapping files are united by, and a fill's quantity is rebuilt
// by adding up the rows it appears on (reconstruct.js). So the authority is the fill, and the pair is only as stable as the broker's
// report: if two files pair the same fills differently, their rows are all "new", the union holds the same fills twice, and gross and
// contract volume double. Every other check adds up the same rows and passes.
//
// The test, which guesses nothing: a lot one file holds, whose two fills BOTH appear in another file of the same account and contract,
// but which that other file does not hold. That file saw both executions and paired them otherwise, so the files contradict each other.
// A scale-out split across two files is not caught: there the other file never saw one of the two fills.
//
// The same execution (one fill id, same side, price, and minute and second of the half hour) under two account labels or two contract spellings is the same fills
// imported twice under two names, also refused.
//
// When either fires the history is not reconciled: every aggregate is withheld, as for any failed check, and nothing is removed, chosen or
// repaired, because the CSV cannot say which pairing or which fill quantities are true. A contradiction that leaves one side unseen
// (one file pairs B with S1, another B with S2, neither sees the other sell) looks exactly like a legitimate scale-out and cannot be
// told apart from these columns: it does not block, and every money screen says so (docs/ux/V2_0_DASHBOARD.md §14).

import { lotUid } from './reconstruct.js'

const fillKey = (lot, id) => `${lot.accountLabel}\u0000${lot.symbol}\u0000${id}`

// One execution under two scopes -> [{ id, scopes: ['label symbol', ...] }]
export function sameExecutionTwice(state) {
  const seen = new Map()
  for (const lot of Object.values(state.lots || {})) {
    for (const [id, side, px, ms] of [[lot.buyFillId, 'b', lot.buyPrice, lot.buyMs], [lot.sellFillId, 's', lot.sellPrice, lot.sellMs]]) {
      const k = `${id}\u0000${side}\u0000${px}\u0000${ms % 1800000}` // minutes and seconds only: the same file read in another zone shifts by whole or half hours
      if (!seen.has(k)) seen.set(k, { id, scopes: new Set() })
      seen.get(k).scopes.add(`${lot.accountLabel} ${lot.symbol}`)
    }
  }
  return [...seen.values()].filter((x) => x.scopes.size > 1).map((x) => ({ id: x.id, scopes: [...x.scopes].sort() })).sort((a, b) => (a.id < b.id ? -1 : 1))
}

// state: { lots, lotImports, imports } -> [{ lotUid, account, symbol, buyFillId, sellFillId, inFile, notInFile, otherFile }] (stable order)
export function pairingContradictions(state) {
  const lots = Object.values(state.lots || {})
  const lotImports = state.lotImports || {}
  // only an overlap can contradict: one file per account and contract has nothing to compare
  const fileOf = new Map((state.imports || []).map((i) => [i.importId, i.fileName]))
  if (fileOf.size < 2) return []
  const seenBy = new Map() // fill -> the imports whose rows name it
  for (const lot of lots) {
    const imports = lotImports[lotUid(lot)] || []
    for (const id of [lot.buyFillId, lot.sellFillId]) {
      const k = fillKey(lot, id)
      let s = seenBy.get(k)
      if (!s) { s = new Set(); seenBy.set(k, s) }
      for (const i of imports) s.add(i)
    }
  }
  const out = []
  for (const lot of lots) {
    const own = lotImports[lotUid(lot)] || []
    const a = seenBy.get(fillKey(lot, lot.buyFillId)), b = seenBy.get(fillKey(lot, lot.sellFillId))
    if (a.size < 2 || b.size < 2) continue
    for (const i of a) {
      if (b.has(i) && !own.includes(i)) {
        out.push({ lotUid: lotUid(lot), account: lot.accountLabel, symbol: lot.symbol, buyFillId: lot.buyFillId, sellFillId: lot.sellFillId, inFile: fileOf.get(own[0]) || own[0] || '', line: lot.source.line, notInFile: fileOf.get(i) || i })
        break
      }
    }
  }
  return out.sort((x, y) => (x.lotUid < y.lotUid ? -1 : x.lotUid > y.lotUid ? 1 : 0))
}

// Fills that two files each pair with a partner the other file never saw. Usually a scale-out split across files, which is correct;
// a contradiction with one side unseen looks identical. It cannot be told apart, so it does not block: it is named, to check the gross.
export function pairingUnproven(state) {
  const lots = Object.values(state.lots || {})
  const lotImports = state.lotImports || {}
  if ((state.imports || []).length < 2) return []
  const byFill = new Map() // fill -> [{ imports }] of its lots
  for (const lot of lots) {
    for (const id of [lot.buyFillId, lot.sellFillId]) {
      const k = fillKey(lot, id)
      if (!byFill.has(k)) byFill.set(k, { lot, id, rows: [] })
      byFill.get(k).rows.push(lotImports[lotUid(lot)] || [])
    }
  }
  const out = []
  for (const { lot, id, rows } of byFill.values()) {
    if (rows.length < 2) continue
    const apart = rows.some((a, i) => rows.some((b, j) => j > i && !a.some((x) => b.includes(x))))
    if (apart) out.push({ account: lot.accountLabel, symbol: lot.symbol, fillId: id })
  }
  return out
}

// Worked out once per set of rows: deriveLab runs on every state change.
const memo = new WeakMap()
function findings(state) {
  const key = state.lots || {}
  let m = memo.get(key)
  if (!m || m.lotImports !== state.lotImports || m.imports !== state.imports) {
    m = { lotImports: state.lotImports, imports: state.imports, contradictions: pairingContradictions(state), twice: sameExecutionTwice(state), unproven: pairingUnproven(state) }
    memo.set(key, m)
  }
  return m
}

// The accounts and contracts a refusal is about -> Set of 'label symbol'
export function contradictedStreams(state) {
  const { contradictions, twice } = findings(state)
  return new Set([...contradictions.map((c) => `${c.account} ${c.symbol}`), ...twice.flatMap((x) => x.scopes)])
}

// One label's note for its money screens, or null. Only when the history is otherwise reconciled: a refusal shows no money at all.
export function pairingNoteFor(state, account) {
  const { contradictions, twice, unproven } = findings(state)
  if (contradictions.length || twice.length) return null
  const n = unproven.filter((c) => c.account === account).length
  return n ? { fills: n, text: `${n} fill${n === 1 ? ' is' : 's are'} split across your files: usually a position closed across two exports, which is correct. The files cannot rule out the same fill counted two ways, so if a total looks high, compare its gross with your broker.` } : null
}

export function pairingWarning(state) {
  const { contradictions, twice, unproven: found } = findings(state)
  if (contradictions.length || twice.length || !found.length) return null
  return {
    id: 'fill-pairing-unproven', label: 'Fills split across files', status: 'warn',
    detail: `${found.length} fill${found.length === 1 ? ' is' : 's are'} split across files (${[...new Set(found.map((c) => `${c.account} ${c.symbol}`))].sort().join(', ')}; fill ${found.slice(0, 3).map((c) => c.fillId).join(', ')}). Usually a position closed across two exports, which is correct. These columns cannot rule out the same fill being paired two ways: if a total looks high, compare its gross with your broker.`,
  }
}

// The reconciliation check, or null when the files agree (a clean history's checks are unchanged).
export function pairingCheck(state) {
  const { contradictions: found, twice } = findings(state)
  if (!found.length && !twice.length) return null
  const shown = found.slice(0, 5).map((c) => `${c.symbol} fills ${c.buyFillId} and ${c.sellFillId} are paired in ${c.inFile} line ${c.line}, but ${c.notInFile} holds both fills paired otherwise`)
  const named = twice.slice(0, 5).map((x) => `fill ${x.id} is under ${x.scopes.join(' and ')}`)
  const streams = [...new Set(found.map((c) => `${c.account} ${c.symbol}`))].sort()
  const parts = []
  if (found.length) parts.push(`${found.length} row${found.length === 1 ? '' : 's'} contradict another file (${streams.join(', ')}): ${shown.join(' · ')}${found.length > shown.length ? ` · and ${found.length - shown.length} more` : ''}.`)
  if (twice.length) parts.push(`${twice.length} execution${twice.length === 1 ? ' appears' : 's appear'} under two names: ${named.join(' · ')}${twice.length > named.length ? ` · and ${twice.length - named.length} more` : ''}.`)
  return {
    id: 'fill-pairing', label: 'Overlapping files agree on their fills', status: 'fail',
    detail: `${parts.join(' ')} Adding them would count the same executions twice, so no totals are shown.`,
  }
}
