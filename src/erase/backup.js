// SERVER RESET — the REQUIRED verified backup before the destructive step (§25; owner/review direction 2026-10-24: no
// decline bypass). No React, no console, no network of its own (the Firestore read is injected).
//
//   1 prepareResetBackup: read every cloud store (the same read-only path as "Export all data"), build the lossless
//     export, verify its document counts against the read (hard fail), serialize it ONCE to the exact bytes that will
//     be saved, parse those bytes back and verify again, and take the SHA-256 of those bytes.
//   2 the dialog saves exactly those bytes (downloadText) and the owner picks the SAVED file.
//   3 verifySavedBackup: the picked file must hash to the same SHA-256 and parse to the same document counts.
//   4 the counts must equal the reset preview's counts (backupMatchesPreview); the server checks them again against its
//     own live counts before anything is claimed (functions/reset.js) and records the hash in the audit entry.
// Only then is the reset button enabled. A backup that fails any step is not a backup.
import { buildExport, verifyExport } from '../export/serialize.js'

export const BACKUP_STORES = Object.freeze(['fills', 'journal', 'shadow'])

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
export async function sha256Hex(bytes, subtle = globalThis.crypto && globalThis.crypto.subtle) {
  if (!subtle || typeof subtle.digest !== 'function') throw new Error('hashing unavailable')
  return hex(await subtle.digest('SHA-256', bytes))
}

// the picked file's exact bytes (File.arrayBuffer where available, else the standard FileReader)
function readFileBytes(file) {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer().then((b) => new Uint8Array(b))
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(new Uint8Array(r.result))
    r.onerror = () => reject(r.error || new Error('unreadable'))
    r.readAsArrayBuffer(file)
  })
}

const countsOf = (exp) => Object.fromEntries(BACKUP_STORES.map((k) => [k, exp && exp.collections && exp.collections[k] && Array.isArray(exp.collections[k].docs) ? exp.collections[k].docs.length : null]))

// readAll: async () => { journal: {docs, count}, shadow: {docs, count}, fills: {docs, count} } (export/firestore.js)
// -> { ok: true, text, bytes, sha256, counts, exportedAt } | { ok: false, reason }
export async function prepareResetBackup({ readAll, now = () => new Date(), commit = 'unknown', subtle } = {}) {
  let data
  try { data = await readAll() } catch { return { ok: false, reason: 'read-failed' } }
  if (!data || BACKUP_STORES.some((k) => !data[k] || !Array.isArray(data[k].docs) || !Number.isSafeInteger(data[k].count))) return { ok: false, reason: 'read-failed' }
  const exportedAt = now().toISOString()
  const source = Object.fromEntries(BACKUP_STORES.map((k) => [k, data[k].count]))
  let exp, text
  // fin LOW-3: a value the export cannot encode is a failed backup with a reason, never a stuck step
  try { exp = buildExport({ journal: data.journal.docs, shadow: data.shadow.docs, fills: data.fills.docs }, { exportedAt, appCommit: commit }) } catch { return { ok: false, reason: 'serialize-failed' } }
  if (!verifyExport(exp, source).ok) return { ok: false, reason: 'count-mismatch' }
  try { text = JSON.stringify(exp, null, 2) } catch { return { ok: false, reason: 'serialize-failed' } }
  const bytes = new TextEncoder().encode(text)
  // the exact bytes parse back to the same counts (nothing lost in serialization)
  let back
  try { back = JSON.parse(new TextDecoder().decode(bytes)) } catch { return { ok: false, reason: 'serialize-failed' } }
  if (!verifyExport(back, source).ok) return { ok: false, reason: 'serialize-failed' }
  let sha256
  try { sha256 = await sha256Hex(bytes, subtle) } catch { return { ok: false, reason: 'hash-unavailable' } }
  return { ok: true, text, bytes, sha256, counts: source, exportedAt }
}

// file: the File the owner picked (the saved backup). expected: prepareResetBackup's { sha256, counts }.
// -> { ok: true } | { ok: false, reason: 'no-file' | 'unreadable' | 'hash-mismatch' | 'not-a-backup' | 'count-mismatch' }
export async function verifySavedBackup(file, expected, { subtle } = {}) {
  if (!file || (typeof file.arrayBuffer !== 'function' && typeof FileReader === 'undefined')) return { ok: false, reason: 'no-file' }
  if (!expected || typeof expected.sha256 !== 'string' || !expected.counts) return { ok: false, reason: 'not-a-backup' }
  let bytes
  try { bytes = await readFileBytes(file) } catch { return { ok: false, reason: 'unreadable' } }
  let h
  try { h = await sha256Hex(bytes, subtle) } catch { return { ok: false, reason: 'unreadable' } }
  if (h !== expected.sha256) return { ok: false, reason: 'hash-mismatch' }
  let parsed
  try { parsed = JSON.parse(new TextDecoder().decode(bytes)) } catch { return { ok: false, reason: 'not-a-backup' } }
  const c = countsOf(parsed)
  if (BACKUP_STORES.some((k) => c[k] !== expected.counts[k])) return { ok: false, reason: 'count-mismatch' }
  if (!verifyExport(parsed, expected.counts).ok) return { ok: false, reason: 'count-mismatch' }
  return { ok: true }
}

// The backup holds exactly what the reset preview showed (every cloud store). previewCounts: { fills, journal, shadow }
export function backupMatchesPreview(backupCounts, previewCounts) {
  return Boolean(backupCounts && previewCounts && BACKUP_STORES.every((k) => Number.isSafeInteger(previewCounts[k]) && backupCounts[k] === previewCounts[k]))
}

export const BACKUP_REASON_TEXT = Object.freeze({
  'read-failed': 'Your cloud records could not be read for the backup. Nothing was erased — try again.',
  'count-mismatch': 'The backup did not hold every record. Nothing was erased — try again.',
  'serialize-failed': 'The backup file could not be checked. Nothing was erased — try again.',
  'hash-unavailable': 'This browser cannot check the backup file. Nothing was erased — use a current browser.',
  'no-file': 'Choose the backup file you just saved.',
  unreadable: 'That file could not be read. Choose the backup file you just saved.',
  'hash-mismatch': 'That file is not the backup you just saved (its contents differ). Choose the file you just saved.',
  'not-a-backup': 'That file is not a cockpit backup. Choose the file you just saved.',
  'preview-mismatch': 'Your records changed since the summary above was counted. Nothing was erased — close this dialog and open it again, then make the backup.',
  'summary-changed': 'Your records changed since this backup was made. Nothing was erased — download the backup again and choose the new file.',
})
