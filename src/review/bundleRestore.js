// V2.1 ACCOUNT LIFECYCLE — restore the ACCOUNT LIST from a "Download all histories" bundle (historyBundle.js). PURE: no DOM,
// no storage. The bundle is verified whole first (verifyHistoryBundle: every file, size, checksum and archive re-parsed);
// a bundle that does not verify is refused whole. The plan lists every history with the name and type it had, and which
// one was current when the backup was made. Restoring it (AccountHistories.jsx) brings each one back as an ARCHIVED,
// read-only history through the existing histories.restoreAsArchived (its own duplicate / different-version checks) — the
// current account on this device is never replaced, merged or changed.
import { readZip, verifyHistoryBundle } from './historyBundle.js'
import { parseBackup as parseChartBackup } from './chartAttachments.js'

export const MAX_BUNDLE_BYTES = 0xffffffff - 1
const UNNAMED = 'Original history'

// -> { ok: true, createdAt, items: [{ id, label, type, wasCurrent, state: 'saved' | 'empty', text?, trips?, accounts? }] }
//  | { error }
export function planBundleRestore(bytes) {
  if (!(bytes instanceof Uint8Array)) return { error: 'the file could not be read' }
  const v = verifyHistoryBundle(bytes)
  if (v.error) return { error: v.error }
  const z = readZip(bytes)
  if (z.error) return { error: z.error }
  const byName = new Map(z.entries.map((e) => [e.name, e.bytes]))
  const m = v.manifest
  const items = []
  for (const h of m.accountList.histories) {
    const f = m.histories.find((x) => x.id === h.id)
    const base = { id: h.id, label: (typeof h.label === 'string' && h.label.trim()) || UNNAMED, type: h.type || 'other', wasCurrent: h.id === m.accountList.activeId }
    if (!f || f.state === 'empty') { items.push({ ...base, state: 'empty', ...chartsOf(m, byName, h.id) }); continue }
    let text
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(byName.get(f.file)) } catch { return { error: `${f.file} is not readable text` } }
    items.push({ ...base, state: 'saved', text, trips: f.trips, accounts: Array.isArray(f.accounts) ? f.accounts : [], ...chartsOf(m, byName, h.id) })
  }
  return { ok: true, createdAt: m.createdAt, items, charts: m.chartAttachments ? { owner: m.chartAttachments.owner, complete: m.chartAttachments.complete, attachments: m.chartAttachments.counts.attachments } : null }
}

// A version-2 bundle's screenshots of one history (verified above). -> { charts: parseBackup result | null,
// chartsState: 'none' | 'saved' | 'incomplete' | 'unreadable', chartsMissing: number | null }
function chartsOf(m, byName, id) {
  const r = m.chartAttachments && m.chartAttachments.histories.find((x) => x.id === id)
  if (!r) return { charts: null, chartsState: 'none', chartsMissing: 0 }
  if (r.state === 'unreadable') return { charts: null, chartsState: 'unreadable', chartsMissing: null }
  const p = parseChartBackup(new TextDecoder('utf-8', { fatal: true }).decode(byName.get(r.file)))
  return { charts: p.error ? null : p, chartsState: r.state, chartsMissing: r.missing }
}

// Restore a history's screenshots INTO the history the bundle restore landed on (a new archived copy, or the identical
// history already on this device). Additive: an image already here (same id, or the same image on the same trade) is not
// added twice; a same-id record with other content keeps this device's copy. Another sign-in's screenshots are never
// added. Trade links are kept exactly (the history's archive is the same, so each tripKey names the same trade).
// -> { status: 'ok' | 'none' | 'other-user', add, same, kept }
export function planBundleCharts(local, incoming, { scope, targetId }) {
  if (!incoming || !incoming.records.length) return { status: 'none', add: [], same: 0, kept: 0 }
  if (incoming.owner !== scope) return { status: 'other-user', add: [], same: 0, kept: 0 }
  const byId = new Map(local.map((r) => [r.id, r]))
  const add = []
  let same = 0, kept = 0
  for (const r of incoming.records) {
    const cur = byId.get(r.id)
    if (cur) { if (cur.sha256 === r.sha256 && cur.link.tripKey === r.link.tripKey) same++; else kept++; continue }
    if ([...local, ...add].some((x) => x.link.tripKey === r.link.tripKey && x.sha256 === r.sha256)) { same++; continue }
    add.push({ ...r, h: targetId })
  }
  return { status: 'ok', add, same, kept }
}

// One line on what happened to a history's screenshots in a bundle restore. -> string | null (nothing to say)
export function describeChartsRestore(item, res) {
  const miss = item.chartsState === 'unreadable' ? ' (the backup says its screenshots could not be read when it was made — they are not in it)'
    : item.chartsState === 'incomplete' ? ` (the backup says ${item.chartsMissing} screenshot${item.chartsMissing === 1 ? '' : 's'} could not be read when it was made — not in it)` : ''
  if (!res) return miss ? `screenshots: none restored${miss}` : null
  if (res.status === 'other-user') return 'screenshots: not restored — they belong to another sign-in'
  if (res.status === 'skipped') return `screenshots: not restored — the history was not restored${miss}`
  if (res.status === 'error') return `screenshots: not restored — ${res.message}${miss}`
  if (res.status === 'none') return miss ? `screenshots: none restored${miss}` : null
  const n = res.add.length
  return `screenshots: ${n} restored${res.same ? `, ${res.same} already here` : ''}${res.kept ? `, ${res.kept} kept as on this device` : ''}${miss}`
}

// The outcome of one item's restoreAsArchived answer, for the result list. -> { kind, text }
export function describeRestore(item, r) {
  if (item.state === 'empty') return { kind: 'skipped', text: 'nothing saved in it — skipped' }
  if (r && r.ok) return { kind: 'restored', text: 'restored as an archived history' }
  if (r && r.duplicate) return { kind: 'here', text: `already here as “${r.duplicate.label}” — skipped` }
  if (r && r.conflict) return { kind: 'conflict', text: r.conflict.unchecked ? `“${r.conflict.label}” could not be checked, so this may already be here — skipped (restore its file on its own to decide)` : `a different version of “${r.conflict.label}” is here — skipped (restore its file on its own to keep both)` }
  return { kind: 'error', text: `not restored: ${(r && r.message) || 'unknown error'}` }
}
