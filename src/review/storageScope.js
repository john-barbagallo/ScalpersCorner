// Trade Review Lab — WHOSE device copy. PURE (no DOM, no network, no storage).
//
// The device copy (localHistory.js) is partitioned by the signed-in user, so two people who share one browser profile
// never see each other's trading history. The partition is named by a NON-REVERSIBLE digest: SHA-256 over a fixed app
// salt and the sign-in uid, truncated to 128 bits. No email, uid or other readable identifier appears in a database
// name, a key, a stored record or a BroadcastChannel name or message. The signed-out dev preview (labPreview.jsx) has
// its own fixed partition. Anything that is not a valid scope gets NO storage (the Lab then says local storage is
// unavailable) — it never falls back to a shared or unscoped database.

import { sha256Hex } from './sha256.js'

export const SCOPE_SALT = 'trading-cockpit/review-lab/storage-scope/v1'
export const PREVIEW_SCOPE = 'preview'
const SCOPE_RE = /^u-[0-9a-f]{32}$/

// -> 'u-<32 hex>' for a signed-in uid, or null (no uid = no storage)
export function labStorageScope(uid) {
  if (typeof uid !== 'string' || !uid) return null
  return 'u-' + sha256Hex(SCOPE_SALT + '|' + uid).slice(0, 32)
}
export const isScope = (scope) => scope === PREVIEW_SCOPE || SCOPE_RE.test(String(scope))
// V2.2: one evaluation's device notes (workspace/localScope.js) — a user scope plus an evaluation id. Never a database name.
export const isWorkspaceScope = (scope) => typeof scope === 'string' && /^u-[0-9a-f]{32}~e-[0-9a-f]{16}$/.test(scope)
// the database and the cross-tab channel of one scope (same name; different namespaces in the browser)
export const scopeDbName = (scope) => (isScope(scope) ? `tcrl-${scope}` : null)
export const scopeChannelName = (scope) => (isScope(scope) ? `tcrl-${scope}` : null)

// Account histories (histories.js): the original history keeps the scope's own database; every history started with
// "Start fresh account" has its own, named by a random id — never by its name. Same rule: no scope = no storage.
export const PRIMARY_HISTORY_ID = 'h-primary'
const HID_RE = /^h-[0-9a-f]{16}$/
export const isHistoryId = (id) => id === PRIMARY_HISTORY_ID || HID_RE.test(String(id))
export function historyDbName(scope, id) {
  const base = scopeDbName(scope)
  if (!base || !isHistoryId(id)) return null
  return id === PRIMARY_HISTORY_ID ? base : `${base}-${id}`
}
export const historyChannelName = historyDbName
export const registryChannelName = (scope) => { const b = scopeDbName(scope); return b ? `${b}-accounts` : null }
// Chart attachments (chartAttachmentStore.js): one database per scope beside its Lab histories — never a name either.
export const chartsDbName = (scope) => (isScope(scope) ? `${scopeDbName(scope)}-charts` : null)
