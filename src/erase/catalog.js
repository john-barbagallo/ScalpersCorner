// ERASE ALL TRADING DATA — the store catalog, the confirmation contract and the content-free receipt. PURE: no DOM, no
// network, no storage, no console. docs/cockpit2/ERASE_ALL_TRADING_DATA_DESIGN.md is the contract this file encodes.
//
// What is targeted (owner requirement 2026-10-22: erase, never archive):
//   this device   lab-histories   every Trade Review Lab history of the signed-in user on THIS browser profile — the
//                                 current and every archived history, each one's imported CSV rows, ideas, groupings,
//                                 trade notes, typed fees, the previous copy, set-aside unreadable copies and the
//                                 account list (IndexedDB tcrl-<scope> and tcrl-<scope>-h-<16 hex>)
//                 lab-legacy      the UNSCOPED first-candidate copy (trading-cockpit-review-lab). One per browser
//                                 profile, NOT tied to any sign-in — so it is targeted only when the owner ticks it
//   cloud         journal         users/{uid}/journal — every Journal record, outcome and note
//                 shadow          users/{uid}/shadow — Shadow Ledger (rules: create-only for EVERY client)
//                 fills           users/{uid}/fills — persisted raw broker fills (rules: no client delete)
//                 The three cloud stores are erased ONLY by the server reset (functions/reset.js, Admin SDK, owner-only,
//                 recent sign-in + phrase + the generation/counts shown) — never by the browser. After it the account
//                 poll drops every pre-reset fill (cutoff + tombstones), so they are not saved again
//                 (docs/cockpit2/SERVER_RESET_ARCHITECTURE.md).
// What is never touched: the sign-in (Firebase Auth and its own browser storage), configuration and trading rules
// (src/engine/config.js, bundled), indicators, Tradovate / TakeProfitTrader accounts, other users' data (other scopes,
// other uids), the erase receipts themselves, and anything outside this app.
// What the app cannot reach: other browsers' and devices' copies, files the trader downloaded (history backups,
// "Export all data" JSON), F: drive / git bundles, the broker's own records. They are disclosed, never claimed.

export const RECEIPT_KIND = 'trading-cockpit/erase-receipt'
export const RECEIPT_VERSION = 1
export const CONFIRM_PHRASE = 'ERASE ALL MY TRADING DATA'
export const CONFIRM_PHRASE_LOCAL = 'ERASE THIS DEVICE'

// The Shadow Ledger is append-only by LAW: it is KEPT until the amendment proposal (SERVER_RESET_ARCHITECTURE.md §9) is
// adopted by the reviewer AND the owner. Mirrors functions/reset-core.js SHADOW_LEDGER_RESET_ADOPTED — flip both in one reviewed
// commit, never one alone.
export const SHADOW_LEDGER_RESET_ADOPTED = false
// Which cloud stores the SERVER reset erases. The browser deletes none of them in bulk (rules: shadow / fills have no
// client delete at all); this table only says what the reset targets and therefore reports.
export const CLOUD_RULES = Object.freeze({ journal: true, shadow: SHADOW_LEDGER_RESET_ADOPTED, fills: true })

export const STORES = Object.freeze([
  { key: 'lab-histories', where: 'device', label: 'Trade Review Lab histories on this device (current + archived, imported CSV trades, ideas, groupings, notes, fees, chart screenshots attached to trades, and the Lab’s account list and labels)' },
  { key: 'lab-legacy', where: 'device', label: 'Older unlinked Lab copy on this browser (from before histories were kept per sign-in — not linked to any account)', optIn: true },
  { key: 'journal', where: 'cloud', label: 'Journal records, outcomes and notes (cloud)' },
  { key: 'shadow', where: 'cloud', label: 'Shadow Ledger calls, exits and paper trades (cloud)' },
  { key: 'fills', where: 'cloud', label: 'Saved broker fills (cloud)' },
])
export const storeLabel = (key) => (STORES.find((s) => s.key === key) || { label: key }).label

// Disclosed on every inventory and every receipt: nothing here is touched, and nothing here is claimed as erased.
export const PRESERVED = Object.freeze([
  'your sign-in (account, email and password)',
  'cockpit configuration and trading rules',
  'indicators',
  'your Tradovate / TakeProfitTrader accounts and the broker’s own records',
  ...(SHADOW_LEDGER_RESET_ADOPTED ? [] : ['the Shadow Ledger (calls, exits and paper trades) — kept until its reset rule is decided']),
  'other users’ data and other sign-ins’ copies on this browser',
  'the content-free erase receipts and the reset record (time, counts and reset number only — no trades)',
])
export const OUT_OF_REACH = Object.freeze([
  'Lab copies on other browsers or devices — they are NOT erased by this; each one locks the next time it opens the cockpit and must be cleared there',
  'files you downloaded: history backups, “Export all data” files, receipts',
  'offline backups (e.g. the F: drive) and anything outside this app',
  'the broker’s own records (Tradovate keeps its fills; the cockpit does not import them)',
  'a Performance CSV you import again into the Lab stays on this device — after a reset it can no longer be synced to the Journal (enter trades yourself)',
  'session check entries in other open tabs until they are reloaded',
])

// mode: 'all' (device + cloud) | 'device' (this device's Lab histories only). -> the store keys the run targets
export function targetedStores(mode, { includeLegacy = false } = {}) {
  const keys = ['lab-histories']
  if (includeLegacy) keys.push('lab-legacy')
  if (mode === 'all') { keys.push('journal'); if (CLOUD_RULES.shadow) keys.push('shadow'); keys.push('fills') }
  return keys
}

// Typed confirmation: exact phrase, case and inner spacing as shown (leading / trailing spaces are forgiven).
export const confirmPhrase = (mode) => (mode === 'all' ? CONFIRM_PHRASE : CONFIRM_PHRASE_LOCAL)
export const confirmMatches = (mode, typed) => String(typed ?? '').trim() === confirmPhrase(mode)

// What the run will do with one store, before anything happens. inv: the inventory entry { count|null, error? }.
// -> 'delete' | 'nothing' (verified empty already) | 'blocked' (rules deny the delete) | 'unknown' (could not count)
export function planFor(key, inv) {
  if ((key === 'shadow' || key === 'fills') && !CLOUD_RULES[key]) return inv && inv.count === 0 ? 'nothing' : 'blocked'
  if (key === 'journal' && !CLOUD_RULES.journal) return 'blocked'
  if (!inv || inv.count == null) return 'unknown'
  return inv.count === 0 ? 'nothing' : 'delete'
}

// ---- receipt ----------------------------------------------------------------------------------------------------
// A store outcome: { key, where, targeted, before: number|null, deleted: number, after: number|null, status, reason? }
//   status  'verified-empty'  read back after the run and holds nothing
//           'not-empty'       read back and still holds records (partial: retry)
//           'blocked'         the rules deny deleting it — it was not attempted, and it is NOT erased
//           'unverified'      could not be read back — never counted as erased
//           'not-targeted'    outside this run (e.g. cloud stores in a device-only erase, or the unticked legacy copy)
// reason is a fixed short code, never an error message (messages can echo stored text).
const STATUSES = new Set(['verified-empty', 'not-empty', 'blocked', 'unverified', 'not-targeted'])
const REASONS = new Set(['rules-deny-delete', 'server-recreates-recent-fills', 'blocked-by-open-tab', 'read-failed', 'delete-failed', 'storage-unavailable', 'records-added-during-erase', 'interrupted', 'server-incomplete', 'server-unreachable', 'awaiting-seal'])
const nn = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null)

// newSinceReset: records the client re-read finds after the SERVER verified the store empty (e.g. a legitimate fill of
// a trade placed after the reset) — a count only, shown as "new since the reset", never as "not erased"
export function storeOutcome({ key, targeted, before = null, deleted = 0, after = null, readOk = true, reason = null, newSinceReset = 0 }) {
  const s = STORES.find((x) => x.key === key)
  if (!s) throw new Error('unknown store')
  let status
  if (!targeted) status = 'not-targeted'
  else if (planFor(key, { count: before }) === 'blocked') status = 'blocked'
  else if (!readOk || nn(after) == null) status = 'unverified'
  else if (after > 0) status = 'not-empty'
  // a delete that failed or was blocked is never "verified", even when the read-back finds nothing (the read-back may
  // no longer be able to see what is left — security review M4)
  else status = reason === 'delete-failed' || reason === 'blocked-by-open-tab' ? 'unverified' : 'verified-empty'
  const r = REASONS.has(reason) && status !== 'verified-empty' ? reason : null
  return {
    key, where: s.where, targeted: Boolean(targeted), before: nn(before), deleted: nn(deleted) ?? 0, after: nn(after), status, newSinceReset: nn(newSinceReset) ?? 0,
    reason: status === 'blocked' ? (key === 'fills' ? 'rules-deny-delete+server-recreates-recent-fills' : 'rules-deny-delete') : r,
  }
}

// COMPLETE only when every targeted store was read back empty. Anything blocked, unverified or still holding records
// makes the run partial — the receipt never says "erased" for it.
export function isComplete(stores) {
  const t = stores.filter((s) => s.targeted)
  return t.length > 0 && t.every((s) => s.status === 'verified-empty')
}

// The content-free completion receipt: store keys, counts, statuses and times only. No uid, email, scope digest,
// database name, history name, account name, trade, price, P&L, note or error text — ever.
// generation: the server reset generation this erase produced (null for a device-only erase / an unknown outcome).
// positionBasis: 'broker-flat' | 'owner-attested-broker-unavailable' (ruling H); sealMode: 'broker-listed' |
// 'owner-attested-broker-unavailable' (item 7) — fixed codes only
const BASES = new Set(['broker-flat', 'owner-attested-broker-unavailable', 'import-off'])
// 'import-off' (§25): broker import is off — the reset ended in one run with no broker step, NOT broker-verified
const SEALS = new Set(['broker-listed', 'owner-attested-broker-unavailable', 'owner-attested-fills-unavailable', 'import-off'])
// the Lab scope, stated on every receipt (ruling D): the account list and account labels go with the Lab histories
export const LAB_SCOPE = Object.freeze(['Lab histories (current + archived)', 'imported CSV trades, ideas, groupings, notes, fees', 'the Lab’s account list and the account labels you typed (their names are not in this receipt)'])
// boundaryBasis: 'broker-read' | 'fresh-brokerState' | 'owner-statement'; boundaryVerified: true only for a broker read
// (ruling 3 — an owner-statement boundary is never presented as complete / verified); sealTradeDate: the seal session's
// trade date (its fills are not imported automatically — doc §22)
const BOUNDARIES = new Set(['broker-read', 'fresh-brokerState', 'owner-statement', 'import-off'])
const SHA256_HEX = /^[0-9a-f]{64}$/
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/
const TRADE_DATE = /^\d{4}-\d{2}-\d{2}$/
export function buildReceipt({ eraseId, mode, startedAt, finishedAt, stores, crossDevice = 'unavailable', commit = 'unknown', generation = null, positionBasis = null, sealMode = null, boundaryBasis = null, boundaryVerified = null, sealTradeDate = null, backup = null, importFromAt = null, firstBackup = null }) {
  const out = stores.map((s) => {
    if (!STATUSES.has(s.status)) throw new Error('bad store status')
    return { key: s.key, where: s.where, targeted: s.targeted, before: s.before, deleted: s.deleted, after: s.after, status: s.status, reason: s.reason ?? null, newSinceReset: nn(s.newSinceReset) ?? 0 }
  })
  return {
    kind: RECEIPT_KIND, version: RECEIPT_VERSION, eraseId: String(eraseId), mode: mode === 'all' ? 'all' : 'device',
    startedAt, finishedAt, commit: String(commit).slice(0, 40),
    complete: isComplete(out),
    // whether other browsers / devices can learn about this erase: 'recorded' = the server reset advanced the
    // generation in users/{uid}/meta/reset (they lock on their next load); 'unavailable' otherwise
    crossDevice: crossDevice === 'recorded' ? 'recorded' : 'unavailable',
    generation: Number.isSafeInteger(generation) && generation >= 0 ? generation : null,
    positionBasis: BASES.has(positionBasis) ? positionBasis : null,
    sealMode: SEALS.has(sealMode) ? sealMode : null,
    boundaryBasis: BOUNDARIES.has(boundaryBasis) ? boundaryBasis : null,
    // only a sealed 'all' reset has a boundary; it is verified only when the server said so for a broker read
    boundaryVerified: mode === 'all' && SEALS.has(sealMode) ? boundaryVerified === true && boundaryBasis !== 'owner-statement' && boundaryBasis !== 'import-off' : null,
    // §25: the verified backup taken before the reset (hash + document counts only — content-free) and the future
    // import boundary (no broker or CSV activity before it may ever be imported)
    backup: mode === 'all' && backup && SHA256_HEX.test(String(backup.sha256)) && backup.counts && typeof backup.counts === 'object'
      ? { sha256: backup.sha256, counts: Object.fromEntries(['fills', 'journal', 'shadow'].map((k) => [k, nn(backup.counts[k]) ?? null])) } : null,
    importFromAt: typeof importFromAt === 'string' && ISO.test(importFromAt) ? importFromAt : null,
    // a RESUMED reset: the first (full) backup, as the server recorded it — the owner keeps that file (fin LOW-2)
    firstBackup: mode === 'all' && firstBackup && SHA256_HEX.test(String(firstBackup.sha256)) && firstBackup.counts && typeof firstBackup.counts === 'object'
      ? { sha256: firstBackup.sha256, counts: Object.fromEntries(['fills', 'journal', 'shadow'].map((k) => [k, nn(firstBackup.counts[k]) ?? null])) } : null,
    sealTradeDate: typeof sealTradeDate === 'string' && TRADE_DATE.test(sealTradeDate) ? sealTradeDate : null,
    labScope: [...LAB_SCOPE],
    stores: out,
    notReached: [...OUT_OF_REACH],
    preserved: [...PRESERVED],
  }
}

// The words the result screen and the receipt use. Never "erased" unless verified; never "complete" for a reset whose
// flat boundary rests on the owner's statement (ruling 3); never a claim that ALL data was erased (the Shadow Ledger and
// everything out of reach are kept).
export const BOUNDARY_STATED = 'the reset boundary rests on your statement and is not verified by the broker'
// §25: the words for an import-off reset — never "complete" without them
export const NOT_BROKER_VERIFIED = 'NOT BROKER VERIFIED — broker import is off, so nothing was checked against your broker and nothing will be imported from it'
export function boundaryUnverified(receipt) {
  return Boolean(receipt && receipt.mode === 'all' && receipt.complete && receipt.boundaryVerified !== true)
}
// UX-H1: a reset that deleted and verified everything but is not sealed yet is NOT "could not be verified empty"
export const SEAL_PENDING_HEADLINE = 'Not finished: your cloud records were erased and read back empty, but the reset is not sealed yet. Do not trade until the reset is sealed.'
export function awaitingSeal(receipt) {
  return Boolean(receipt && Array.isArray(receipt.stores) && receipt.stores.some((s) => s && s.targeted && s.reason === 'awaiting-seal'))
}
export function headline(receipt) {
  if (awaitingSeal(receipt)) return SEAL_PENDING_HEADLINE
  if (boundaryUnverified(receipt) && receipt.boundaryBasis === 'import-off') return `Erased · ${NOT_BROKER_VERIFIED}. Every targeted store was read back empty.`
  if (boundaryUnverified(receipt)) return `Erased · ${BOUNDARY_STATED}. Every targeted store was read back empty.`
  if (receipt.complete) return receipt.mode === 'all' ? 'Every targeted store was read back empty.' : 'This device’s Lab histories were read back empty.'
  const left = receipt.stores.filter((s) => s.targeted && s.status !== 'verified-empty')
  return `Not complete: ${left.length} targeted store${left.length === 1 ? '' : 's'} could not be verified empty.`
}

export function newEraseId(rand = () => Math.random()) {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined
  const a = new Uint8Array(8)
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(a)
  else for (let i = 0; i < 8; i++) a[i] = Math.floor(rand() * 256)
  return 'erase-' + [...a].map((b) => b.toString(16).padStart(2, '0')).join('')
}
