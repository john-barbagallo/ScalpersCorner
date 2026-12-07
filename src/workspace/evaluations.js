// V2.2 EVALUATION WORKSPACES — the cloud evaluation list and record attribution. PURE (no React, no network, no storage).
//
// An EVALUATION is one prop-firm evaluation (or any account period) the trader wants analysed on its own. Its identity is
// an immutable random id 'e-<16 hex>' — never its name, a date or a broker account label (names may repeat; the id tells
// them apart). The list lives in ONE cloud document per user, users/{uid}/workspace/evaluations:
//   { schema: 1, revision, activeId, updatedAt, evaluations: { [id]: { label, type, status, createdAt, archivedAt, origin } } }
//   status   'active' (exactly one: activeId) | 'archived' (read-only for ever: the rules refuse any write to its records)
//   origin   'setup' (created from a device history when workspaces were set up) | 'fresh' (Start fresh) | 'first' (a new
//            member's first evaluation)
// Every cloud record created in workspace mode carries evalId = the active evaluation (firestore.rules require it). A record
// created before workspaces existed has no evalId: it belongs to an evaluation only through an explicit ASSIGNMENT
// (users/{uid}/evalAssignments/{collection~docId}) made on evidence or by the owner — never by date or label alone.
// Until the list exists (LEGACY mode) the cockpit behaves exactly as V2.1: one workspace, every record in it.

export const WS_SCHEMA = 1
export const MAX_EVALUATIONS = 200
export const MAX_EVAL_LABEL = 60
export const UNASSIGNED = 'unassigned'
export const EVAL_ID_RE = /^e-[0-9a-f]{16}$/
export const isEvalId = (v) => typeof v === 'string' && EVAL_ID_RE.test(v)
export const EVAL_TYPES = ['tpt-eval', 'tpt-pro', 'other']
export const ORIGINS = ['setup', 'fresh', 'first']
// collections whose records carry (or are assigned) an evaluation. NOT the Shadow Ledger: it is the paper exam of the
// trader's calls (docs/SHADOW_LEDGER_LAW.md), not an account's results, and its code is frozen by that law — one ledger
// per user, shown in every workspace.
export const SCOPED_COLLECTIONS = ['journal', 'sessions']
const isIso = (v) => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v))

function randomHex(bytes) {
  const a = new Uint8Array(bytes)
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined
  if (!c || typeof c.getRandomValues !== 'function') throw new Error('no secure random source')
  c.getRandomValues(a)
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('')
}
export const newEvalId = (rand = randomHex) => 'e-' + rand(8)

export function cleanEvalLabel(raw) {
  const label = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (!label) return { error: 'Enter a name for the evaluation.' }
  if (label.length > MAX_EVAL_LABEL) return { error: `Use at most ${MAX_EVAL_LABEL} characters.` }
  if (/[|\u0000-\u001f\u007f]/.test(label)) return { error: 'The name cannot contain "|" or control characters.' }
  return { label }
}

// Check a stored evaluation list. -> { registry } | { error, newer? }. Never throws.
export function validateCloudRegistry(d) {
  try {
    if (!d || typeof d !== 'object') return { error: 'the evaluation list is not readable' }
    if (d.schema !== WS_SCHEMA) {
      const newer = Number.isSafeInteger(d.schema) && d.schema > WS_SCHEMA
      return { error: newer ? 'the evaluation list was saved by a newer version of Scalpers Corner' : 'the evaluation list has an unknown format', newer }
    }
    if (!Number.isSafeInteger(d.revision) || d.revision < 1) return { error: 'the evaluation list has no valid revision' }
    const ev = d.evaluations
    if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return { error: 'the evaluation list is malformed' }
    const ids = Object.keys(ev)
    if (!ids.length || ids.length > MAX_EVALUATIONS) return { error: 'the evaluation list is empty or too long' }
    const list = []
    let active = 0
    for (const id of ids) {
      const e = ev[id]
      if (!isEvalId(id) || !e || typeof e !== 'object') return { error: 'an evaluation in the list is malformed' }
      const c = cleanEvalLabel(e.label)
      if (c.error || c.label !== e.label) return { error: 'an evaluation name is malformed' }
      if (!EVAL_TYPES.includes(e.type)) return { error: 'an evaluation type is malformed' }
      if (e.status !== 'active' && e.status !== 'archived') return { error: 'an evaluation status is malformed' }
      if (!isIso(e.createdAt)) return { error: 'an evaluation creation time is malformed' }
      if (e.status === 'archived' ? !isIso(e.archivedAt) : e.archivedAt != null) return { error: 'an evaluation archive time is malformed' }
      if (!ORIGINS.includes(e.origin)) return { error: 'an evaluation origin is malformed' }
      if (e.status === 'active') active++
      list.push({ id, label: e.label, type: e.type, status: e.status, createdAt: e.createdAt, archivedAt: e.archivedAt ?? null, origin: e.origin })
    }
    if (active !== 1 || !ev[d.activeId] || ev[d.activeId].status !== 'active') return { error: 'the evaluation list does not name exactly one current evaluation' }
    list.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1))
    return { registry: { revision: d.revision, activeId: d.activeId, evaluations: list } }
  } catch { return { error: 'the evaluation list could not be checked safely' } }
}

const entryOf = (h) => ({ label: h.label, type: h.type, status: h.status, createdAt: h.createdAt, archivedAt: h.archivedAt ?? null, origin: h.origin })
// the stored document for a registry (the store adds updatedAt = server time)
export const registryDoc = (registry) => ({
  schema: WS_SCHEMA, revision: registry.revision, activeId: registry.activeId,
  evaluations: Object.fromEntries(registry.evaluations.map((e) => [e.id, entryOf(e)])),
})

// SETUP: one evaluation per history on this device (same name, type and status; an unnamed history needs a name given
// in names), the device's current history -> the current evaluation.
// -> { registry (revision 1), links: { [historyId]: evalId } } | { error, historyId? }
export function planSetup(localRegistry, { names = {}, types = {}, now = new Date(), rand } = {}) {
  if (!localRegistry || !Array.isArray(localRegistry.histories) || !localRegistry.histories.length) return { error: 'no history on this device to start from' }
  const links = {}
  const evaluations = []
  let activeId = null
  for (const h of localRegistry.histories) {
    const c = cleanEvalLabel(h.label != null ? h.label : names[h.id])
    if (c.error) return { error: c.error, historyId: h.id }
    const type = EVAL_TYPES.includes(h.type) ? h.type : EVAL_TYPES.includes(types[h.id]) ? types[h.id] : null
    if (!type) return { error: 'Choose the evaluation type.', historyId: h.id }
    const id = newEvalId(rand)
    links[h.id] = id
    const archived = h.status === 'archived'
    evaluations.push({ id, label: c.label, type, status: archived ? 'archived' : 'active', createdAt: h.createdAt || now.toISOString(), archivedAt: archived ? (h.archivedAt || now.toISOString()) : null, origin: 'setup' })
    if (h.id === localRegistry.activeId) activeId = id
  }
  if (!activeId) return { error: 'the device has no current history' }
  const registry = { revision: 1, activeId, evaluations }
  const v = validateCloudRegistry(registryDoc(registry))
  return v.error ? { error: v.error } : { registry: v.registry, links }
}

// A new member's (or an empty account's) first evaluation.
export function planFirst({ label = 'My evaluation', type = 'tpt-eval', now = new Date(), rand } = {}) {
  const c = cleanEvalLabel(label)
  if (c.error) return { error: c.error }
  if (!EVAL_TYPES.includes(type)) return { error: 'Choose the evaluation type.' }
  const id = newEvalId(rand)
  return { registry: { revision: 1, activeId: id, evaluations: [{ id, label: c.label, type, status: 'active', createdAt: now.toISOString(), archivedAt: null, origin: 'first' }] }, id }
}

// START FRESH in the cloud: the current evaluation is archived (read-only for ever), a new one becomes current. Nothing is
// deleted, renamed or moved. -> { registry (revision + 1), id } | { error }
export function planStartFresh(registry, { label, type, now = new Date(), rand } = {}) {
  if (!registry) return { error: 'the evaluation list is not loaded' }
  const c = cleanEvalLabel(label)
  if (c.error) return { error: c.error }
  if (!EVAL_TYPES.includes(type)) return { error: 'Choose the evaluation type.' }
  if (registry.evaluations.length >= MAX_EVALUATIONS) return { error: `At most ${MAX_EVALUATIONS} evaluations.` }
  const id = newEvalId(rand)
  const at = now.toISOString()
  const evaluations = registry.evaluations.map((e) => (e.id === registry.activeId ? { ...e, status: 'archived', archivedAt: at } : e))
  evaluations.push({ id, label: c.label, type, status: 'active', createdAt: at, archivedAt: null, origin: 'fresh' })
  return { registry: { revision: registry.revision + 1, activeId: id, evaluations }, id }
}

// Rename (names are not identity). -> { registry } | { error }
export function planRename(registry, id, label) {
  const c = cleanEvalLabel(label)
  if (c.error) return { error: c.error }
  if (!evalById(registry, id)) return { error: 'that evaluation is not in the list' }
  return { registry: { ...registry, revision: registry.revision + 1, evaluations: registry.evaluations.map((e) => (e.id === id ? { ...e, label: c.label } : e)) } }
}

export const evalById = (registry, id) => (registry && registry.evaluations.find((e) => e.id === id)) || null
export const evalName = (e) => (e ? e.label : 'Unassigned historical records')

// ---- attribution ----------------------------------------------------------------------------------------------------
export const assignmentId = (collection, docId) => (SCOPED_COLLECTIONS.includes(collection) && typeof docId === 'string' && docId && docId.length <= 400 && !docId.includes('/') && !docId.includes('~') ? `${collection}~${docId}` : null)

// Stored assignment docs ({ id, collection, docId, evalId, ... }) -> Map('collection~docId' -> evalId | null). A malformed
// one is ignored (fail closed: the record stays unassigned).
export function assignmentMap(docs) {
  const m = new Map()
  for (const a of docs || []) {
    if (!a || assignmentId(a.collection, a.docId) !== a.id) continue
    if (a.evalId === null || isEvalId(a.evalId)) m.set(a.id, a.evalId)
  }
  return m
}

// Which evaluation a record belongs to: its own evalId (authoritative, immutable), else its assignment, else UNASSIGNED.
export function evalOf(collection, rec, assignments) {
  if (rec && isEvalId(rec.evalId)) return rec.evalId
  const aid = rec && assignmentId(collection, rec.id)
  const a = aid && assignments ? assignments.get(aid) : null
  return isEvalId(a) ? a : UNASSIGNED
}

// The records one workspace shows. scope: { mode: 'legacy' | 'workspace', evalId (may be UNASSIGNED), assignments }.
// Legacy mode: every record, exactly as V2.1.
export function recordsFor(collection, records, scope) {
  if (!scope || scope.mode !== 'workspace') return records || []
  return (records || []).filter((r) => evalOf(collection, r, scope.assignments) === scope.evalId)
}

// Session documents: legacy id = the trade date; workspace id = '<evalId>_<trade date>' (so a same-day restart gives each
// evaluation its own document). -> { [tradeDate]: doc } for one workspace.
export const sessionDocId = (evalId, tradeDate) => (isEvalId(evalId) ? `${evalId}_${tradeDate}` : tradeDate)
export function sessionsFor(all, scope) {
  const out = {}
  const ws = scope && scope.mode === 'workspace'
  for (const d of Object.values(all || {})) {
    if (!d || typeof d.tradeDate !== 'string') continue
    if (ws ? evalOf('sessions', d, scope.assignments) !== scope.evalId : isEvalId(d.evalId)) continue
    // the evaluation's own document wins over an assigned pre-workspace one of the same day (deterministic, not id order)
    if (out[d.tradeDate] && isEvalId(out[d.tradeDate].evalId) && !isEvalId(d.evalId)) continue
    out[d.tradeDate] = d
  }
  return out
}

const centsOf = (r) => (r && r.outcome && typeof r.outcome.pnl === 'number' && Number.isFinite(r.outcome.pnl) ? Math.round(r.outcome.pnl * 100) : null)
// Records + recorded net P&L per workspace (the migration's before/after check). -> { rows, total, totalCents }
export function attributionSummary(journal, registry, assignments) {
  const rows = new Map()
  const row = (k) => { if (!rows.has(k)) rows.set(k, { evalId: k, records: 0, netCents: 0, withPnl: 0 }); return rows.get(k) }
  for (const e of registry ? registry.evaluations : []) row(e.id)
  row(UNASSIGNED)
  let total = 0, totalCents = 0
  for (const r of journal || []) {
    const x = row(registry ? evalOf('journal', r, assignments) : UNASSIGNED)
    x.records++
    total++
    const p = centsOf(r)
    if (p != null) { x.netCents += p; x.withPnl++; totalCents += p }
  }
  return { rows: [...rows.values()], total, totalCents }
}
// the before/after invariant: every record counted exactly once and the sum of the workspaces' net equals the total
export function summaryBalances(s) {
  const n = s.rows.reduce((a, r) => a + r.records, 0)
  const c = s.rows.reduce((a, r) => a + r.netCents, 0)
  return n === s.total && c === s.totalCents
}
