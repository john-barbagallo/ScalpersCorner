// ACCOUNT-SCOPED FILL IDENTITY (review ruling C, 2026-10-23). PURE — no firebase-admin, no network.
//
// A broker fill is identified by (broker account, fill id). Tradovate's /fill/list carries no account; every fill
// carries its orderId, and /order/list (fetched by the SAME already-credentialed poll) carries each order's accountId.
// The account is therefore the account of the fill's own order — never guessed (the same join fix/fill-pairing uses;
// re-implemented minimally here, that branch is not merged). An order id seen with two different accounts is ambiguous:
// its fills stay unattributed.
//
// Persisted doc id: `${accountId}_${fillId}` when the account is known; the bare `${fillId}` otherwise — which is ALSO
// the id of every LEGACY document written before this change (production fills carry no account today). Legacy and
// unattributed docs are matched to a live fill by (fill id, timestamp): the same fact is never stored twice, and a stored
// document is never rewritten. Two accounts reporting the same fill id are two documents (and two tombstones).

// a broker id: a safe-integer number or a string of digits — never a boolean, array, object or fraction (fin F-LOW:
// Number(true) === 1 and Number([7]) === 7 must not attribute a fill)
const numId = (v) => {
  if (typeof v === 'number') return Number.isSafeInteger(v) ? v : null
  if (typeof v === 'string' && /^\s*-?\d+\s*$/.test(v)) { const n = Number(v); return Number.isSafeInteger(n) ? n : null }
  return null
}

// fills [{ id, orderId?, accountId?, ... }], orders [{ id, accountId }] -> fills with accountId (number|null)
function attributeAccounts(fills, orders) {
  const accountOfOrder = new Map()
  const ambiguous = new Set()
  for (const o of orders || []) {
    const oid = numId(o && o.id), acc = numId(o && o.accountId)
    if (oid == null || acc == null) continue
    if (accountOfOrder.has(oid) && accountOfOrder.get(oid) !== acc) ambiguous.add(oid)
    else accountOfOrder.set(oid, acc)
  }
  return (fills || []).map((f) => {
    const oid = numId(f && f.orderId)
    const joined = oid != null && !ambiguous.has(oid) && accountOfOrder.has(oid) ? accountOfOrder.get(oid) : null
    const own = numId(f && f.accountId)
    // the fill's own account (if the broker ever gives one) must agree with its order's; a disagreement is unattributed
    const accountId = joined != null && own != null ? (joined === own ? joined : null) : joined != null ? joined : own
    return { ...f, accountId }
  })
}

const tsKey = (ts) => { const n = Date.parse(String(ts)); return Number.isFinite(n) ? String(n) : 'ts?' + String(ts) }
// the Firestore document id of a fill
function fillDocId(f) {
  const acc = numId(f && f.accountId)
  return acc != null ? `${acc}_${String(f.id)}` : String(f.id)
}
// identity keys a fill answers to: its own account-scoped key, and the legacy / unattributed key (id + time) — an
// account-less stored record is the same fact as an attributed live one with the same id and time
function scopedKey(f) { const acc = numId(f && f.accountId); return acc != null ? `a${acc}|${String(f.id)}` : null }
function bareKey(f) { return `b|${String(f && f.id)}|${tsKey(f && f.timestamp)}` }
function identityKeys(f) { const k = scopedKey(f); return k ? [k, bareKey(f)] : [bareKey(f)] }

// Union of persisted + live, one entry per fact (persisted first: a stored record is never replaced, but a legacy
// record gets the live copy's account in memory so derivation can separate accounts).
function unionByIdentity(persisted, live) {
  const out = []
  const index = new Map() // identity key -> position in out
  const add = (f, fromLive) => {
    if (!f || f.id == null) return
    const sk = scopedKey(f), bk = bareKey(f)
    // an attributed fill matches its own account-scoped key, or an UNATTRIBUTED record with the same id+time (legacy);
    // an unattributed fill matches any record with the same id+time. Same id+time on two ACCOUNTS: two facts.
    let at = null
    if (sk && index.has(sk)) at = index.get(sk)
    else if (index.has(bk)) { const j = index.get(bk); if (sk == null || numId(out[j].accountId) == null) at = j }
    if (at != null) {
      const cur = out[at]
      // a legacy / unattributed stored record matched by id+time: carry the live account in memory only
      if (fromLive && numId(cur.accountId) == null && sk) { out[at] = { ...cur, accountId: f.accountId }; index.set(sk, at) }
      return
    }
    out.push(f)
    const i = out.length - 1
    if (sk) index.set(sk, i)
    // an attributed record answers to its bare key only while no OTHER account claimed it (same id+time on two
    // accounts stays two facts)
    if (!index.has(bk)) index.set(bk, i)
  }
  for (const f of persisted || []) add(f, false)
  for (const f of live || []) add(f, true)
  return out
}

// Which facts a set of records already holds, with the same matching rules as unionByIdentity.
function identitySet(records) {
  const scoped = new Set(), bareAny = new Set(), bareUnattr = new Set()
  const add = (f) => { const sk = scopedKey(f), bk = bareKey(f); if (sk) scoped.add(sk); else bareUnattr.add(bk); bareAny.add(bk) }
  for (const r of records || []) add(r)
  return { add, has(f) { const sk = scopedKey(f), bk = bareKey(f); return sk ? scoped.has(sk) || bareUnattr.has(bk) : bareAny.has(bk) } }
}

// The broker's exchange TRADE DATE of a fill / position (Tradovate documents `tradeDate` as a required
// { year, month, day } object on Fill and on Position) -> 'YYYY-MM-DD', or null when absent / malformed (never guessed).
// A stored fill keeps it as the 'YYYY-MM-DD' string, which is accepted here too (re-classification of stored fills).
const TRADE_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
function normTradeDate(v) {
  let y, m, d
  if (typeof v === 'string') {
    const r = TRADE_DATE_RE.exec(v)
    if (!r) return null
    y = Number(r[1]); m = Number(r[2]); d = Number(r[3])
  } else if (v && typeof v === 'object' && !Array.isArray(v)) {
    y = v.year; m = v.month; d = v.day
  } else return null
  if (![y, m, d].every((x) => Number.isSafeInteger(x)) || y < 2000 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  return `${String(y)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

// the stored shape of a NEW fill: the raw facts + its account (when attributed), order id (the attribution source) and
// the broker's trade date (when readable — the proven-new reconciliation of a reset needs it, doc §22)
function storedFill(f) {
  const d = { id: f.id, contractId: f.contractId, action: f.action, qty: f.qty, price: f.price, timestamp: f.timestamp }
  if (numId(f.accountId) != null) d.accountId = numId(f.accountId)
  if (numId(f.orderId) != null) d.orderId = numId(f.orderId)
  const td = normTradeDate(f.tradeDate)
  if (td) d.tradeDate = td
  return d
}

module.exports = { attributeAccounts, fillDocId, scopedKey, bareKey, identityKeys, unionByIdentity, identitySet, storedFill, numId, normTradeDate }
