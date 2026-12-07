// Trade Review Lab — "DOWNLOAD ALL HISTORIES": one .zip file holding every account history on this device (current and
// archived), each as its own Trading History Archive v1 file EXACTLY as stored (restorable one by one with the existing
// "Restore a backup as an archived history" / "Restore trading history"), plus manifest.json (the account list: names,
// types, status, dates, broker link; and per file its archive identity, revision and checksums) and README.txt.
// PURE: no DOM, no network, no storage, no console. Download only — nothing is stored and no record format changes.
//
// The zip is written uncompressed ("stored") with CRC-32 per entry, so any unzip tool reads it and any damage is
// detected. prepareHistoryBundle() builds the file and then READS IT BACK (every entry, CRC, checksum, and every history
// re-verified by parseArchive) before it is offered for download: an incomplete bundle is never offered.

import { sha256Hex } from './sha256.js'
import { parseArchive, archiveFilename, canonical } from './archive.js'
import { parseBackup as parseChartBackup } from './chartAttachments.js'
import { isScope } from './storageScope.js'

export const BUNDLE_KIND = 'trading-cockpit/history-bundle'
export const BUNDLE_VERSION = 1
// Version 2 (owner decision 2026-11-20: the pre-erase backup must hold the trade screenshots): the same bundle plus one
// chart-attachments backup file per history that has screenshots (screenshots/…, chartAttachments.js buildBackup format,
// also restorable on its own from a trade's detail) and a `chartAttachments` manifest section saying, per history,
// whether every screenshot on the device is in the file. Written ONLY when screenshots exist or could not be read — a
// device without screenshots still gets a version-1 bundle exactly as before, which older builds keep reading.
export const BUNDLE_VERSION_CHARTS = 2
export const MANIFEST_NAME = 'manifest.json'
export const README_NAME = 'README.txt'
const MAX_ZIP_BYTES = 0xffffffff - 1 // no ZIP64: one bundle stays under 4 GB (a history archive is at most 50 MB)

// ---- CRC-32 (IEEE) -----------------------------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 }
  return t
})()
export function crc32(bytes) {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const utf8 = (s) => new TextEncoder().encode(String(s))
const fromUtf8 = (b) => new TextDecoder('utf-8', { fatal: true }).decode(b)

// ---- ZIP (stored, no compression, UTF-8 names) ---------------------------------------------------------------------
function dosTime(d) {
  const y = Math.min(Math.max(d.getUTCFullYear(), 1980), 2107)
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2),
    date: ((y - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  }
}

// entries: [{ name, bytes }] -> Uint8Array. Throws when the bundle would exceed the plain-ZIP limits.
export function buildZip(entries, when = new Date(0)) {
  const { time, date } = dosTime(when)
  const parts = []
  const central = []
  let offset = 0
  for (const e of entries) {
    const name = utf8(e.name)
    const crc = crc32(e.bytes)
    const size = e.bytes.length
    const lh = new DataView(new ArrayBuffer(30))
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true)
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true)
    lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true)
    const ch = new DataView(new ArrayBuffer(46))
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true)
    ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true)
    ch.setUint32(20, size, true); ch.setUint32(24, size, true); ch.setUint16(28, name.length, true)
    ch.setUint32(42, offset, true)
    parts.push(new Uint8Array(lh.buffer), name, e.bytes)
    central.push(new Uint8Array(ch.buffer), name)
    offset += 30 + name.length + size
    if (offset > MAX_ZIP_BYTES) throw new Error('the histories together are too large for one file — download each history separately')
  }
  const cdSize = central.reduce((a, p) => a + p.length, 0)
  if (entries.length > 0xfffe || offset + cdSize + 22 > MAX_ZIP_BYTES) throw new Error('the histories together are too large for one file — download each history separately')
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true)
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true)
  const all = [...parts, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0))
  let at = 0
  for (const p of all) { out.set(p, at); at += p.length }
  return out
}

// Read a stored zip back, checking every structure and CRC. -> { entries: [{ name, bytes }] } | { error }
export function readZip(bytes) {
  try {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
    if (b.length < 22) return { error: 'the file is too short to be a zip' }
    const eocd = b.length - 22 // written without a comment
    if (v.getUint32(eocd, true) !== 0x06054b50) return { error: 'the zip directory is missing (the file may be truncated)' }
    const n = v.getUint16(eocd + 10, true)
    const cdSize = v.getUint32(eocd + 12, true), cdOff = v.getUint32(eocd + 16, true)
    if (cdOff + cdSize !== eocd) return { error: 'the zip directory is damaged' }
    const entries = []
    const names = new Set()
    let p = cdOff
    for (let i = 0; i < n; i++) {
      if (p + 46 > eocd || v.getUint32(p, true) !== 0x02014b50) return { error: 'a zip directory entry is damaged' }
      const method = v.getUint16(p + 10, true), crc = v.getUint32(p + 16, true)
      const csize = v.getUint32(p + 20, true), size = v.getUint32(p + 24, true)
      const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true)
      const lo = v.getUint32(p + 42, true)
      const name = fromUtf8(b.subarray(p + 46, p + 46 + nl))
      p += 46 + nl + xl + cl
      if (method !== 0 || csize !== size) return { error: `${name}: unexpected compression` }
      if (names.has(name)) return { error: `${name} appears twice` }
      names.add(name)
      if (lo + 30 > cdOff || v.getUint32(lo, true) !== 0x04034b50) return { error: `${name}: the entry is damaged` }
      const lnl = v.getUint16(lo + 26, true), lxl = v.getUint16(lo + 28, true)
      if (fromUtf8(b.subarray(lo + 30, lo + 30 + lnl)) !== name) return { error: `${name}: the entry names do not match` }
      const start = lo + 30 + lnl + lxl
      if (start + size > cdOff) return { error: `${name}: the entry is truncated` }
      const data = b.subarray(start, start + size)
      if (crc32(data) !== crc) return { error: `${name}: CRC mismatch (the file is damaged)` }
      entries.push({ name, bytes: data })
    }
    if (p !== eocd) return { error: 'the zip directory is damaged' }
    return { entries }
  } catch { return { error: 'the file is not a readable zip' } }
}

// ---- bundle ------------------------------------------------------------------------------------------------------
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
const two = (i) => String(i).padStart(2, '0')

// trading-histories-YYYY-MM-DD-HHmm.zip (UTC), ASCII only
export function bundleFilename(createdAtIso) {
  const iso = String(createdAtIso)
  const stamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso) ? `${iso.slice(0, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}` : 'undated'
  return `trading-histories-${stamp}.zip`
}

// The account list in the order the Accounts view shows it: current first, then archived (newest archive first).
export function orderedHistories(registry) {
  const hs = registry.histories
  const cur = hs.filter((h) => h.id === registry.activeId)
  const rest = hs.filter((h) => h.id !== registry.activeId).sort((a, b) => String(b.archivedAt).localeCompare(String(a.archivedAt)))
  return [...cur, ...rest]
}

const README = (m) => [
  'Scalpers Corner - all account histories',
  '',
  `Made ${m.createdAt} (UTC) from ${m.counts.histories} account histor${m.counts.histories === 1 ? 'y' : 'ies'} on one browser.`,
  'PRIVATE: these files hold your real fills, prices, P&L, notes and account names. Keep them like the CSV files.',
  '',
  'histories/  one file per history that holds trades, exactly as it was saved on the device.',
  '            Each is a normal trading-history file. Unzip this file first, then restore one of them:',
  '            - as its own archived history: More > Accounts & backup > "Restore a backup as an archived history"',
  '            - into the history open in the Trade Review Lab: Backup & restore > "Restore trading history"',
  'manifest.json  the account list (names, types, current/archived, dates, broker link) and, for every',
  '            history file, its identity, revision and SHA-256 checksum.',
  '',
  'Histories with nothing saved yet have no file; they are listed in manifest.json as empty.',
  ...(m.chartAttachments ? [
    '',
    'screenshots/  the chart screenshots attached to trades, one file per account history (the images, their',
    '            checksums and the trade each belongs to). Restoring this whole zip under More > Accounts & backup',
    '            brings them back with their histories; one file can also be restored from a trade detail.',
    m.chartAttachments.complete
      ? `            Complete: ${m.chartAttachments.counts.attachments} screenshot(s), every one on the device when this was made.`
      : '            INCOMPLETE: some screenshots on the device could not be read and are NOT in this file (see manifest.json).',
  ] : []),
  '',
].join('\r\n')

// registry: the account list read now ({ revision, activeId, implicit?, histories: [...] }).
// items: { [historyId]: { kind: 'ok', text } | { kind: 'empty' } | { kind: 'unreadable', message } } — every listed
// history exactly once. meta: { createdAt (ISO), commit, owner?, charts? }.
// meta.charts (optional; omitted = a version-1 bundle exactly as before): { [historyId]: { kind: 'none' } |
//   { kind: 'ok', text (chartAttachments buildBackup), unreadable (records on the device that failed their checks) } |
//   { kind: 'failed' } (the screenshots could not be read at all) } — every listed history exactly once.
// -> { manifest, entries: [{ name, bytes }], charts: summary | null } | { error, unreadable?: [{ id, label, message }] }
export function buildHistoryBundle(registry, items, meta) {
  const order = orderedHistories(registry)
  const unreadable = []
  const files = []
  const listed = []
  let i = 0
  for (const h of order) {
    const it = items[h.id]
    const label = h.label || 'Your trading history (unnamed)'
    if (!it) { unreadable.push({ id: h.id, label, message: 'it was not read' }); continue }
    if (it.kind === 'empty') { listed.push({ id: h.id, state: 'empty', file: null }); continue }
    if (it.kind !== 'ok') { unreadable.push({ id: h.id, label, message: it.message || 'it could not be read' }); continue }
    const p = parseArchive(it.text)
    if (p.error) { unreadable.push({ id: h.id, label, message: p.error }); continue }
    const m = p.restored.meta, man = p.restored.manifest
    i++
    const status = h.id === registry.activeId ? 'current' : 'archived'
    const name = `histories/${two(i)}-${status}${slug(h.label) ? '-' + slug(h.label) : ''}-${archiveFilename(m.savedAt, m.revision).replace(/^trading-history-/, '')}`
    const bytes = utf8(it.text)
    files.push({ name, bytes })
    listed.push({
      id: h.id, state: 'saved', file: name, bytes: bytes.length, textSha256: sha256Hex(it.text),
      archiveId: m.archiveId, revision: m.revision, savedAt: m.savedAt, payloadSha256: m.payloadSha256,
      trips: man.counts.trips, lots: man.counts.lots, ideas: man.counts.ideas,
      accounts: man.accounts.map((a) => ({ account: a.account, trips: a.trips, firstTradeDate: a.firstTradeDate, lastTradeDate: a.lastTradeDate })),
    })
  }
  for (const id of Object.keys(items)) if (!order.some((h) => h.id === id)) return { error: 'a history was read that is not in the account list' }
  if (unreadable.length) return { error: `${unreadable.length === 1 ? 'one history' : `${unreadable.length} histories`} could not be read`, unreadable }
  const ch = meta.charts ? chartSection(order, registry, meta.charts, meta.owner) : null
  if (ch && ch.error) return { error: ch.error }
  const withCharts = Boolean(ch && ch.section)
  const manifest = {
    kind: BUNDLE_KIND, bundleVersion: withCharts ? BUNDLE_VERSION_CHARTS : BUNDLE_VERSION, createdAt: meta.createdAt, app: { commit: String(meta.commit ?? 'unknown') },
    note: 'Private trading record: every account history on one browser. Each file under histories/ is a Trading History Archive v1, restorable on its own.',
    accountList: {
      revision: registry.revision, implicit: Boolean(registry.implicit), activeId: registry.activeId,
      histories: order.map((h) => ({ id: h.id, label: h.label ?? null, type: h.type ?? null, status: h.status, createdAt: h.createdAt ?? null, archivedAt: h.archivedAt ?? null, broker: h.broker ? { accountId: h.broker.accountId, name: h.broker.name, linkedAt: h.broker.linkedAt } : null })),
    },
    histories: listed,
    counts: { histories: order.length, files: files.length, empty: listed.filter((x) => x.state === 'empty').length },
    ...(withCharts ? { chartAttachments: ch.section } : {}),
  }
  manifest.manifestSha256 = sha256Hex(canonical({ ...manifest, manifestSha256: undefined }))
  return {
    manifest,
    entries: [{ name: MANIFEST_NAME, bytes: utf8(JSON.stringify(manifest, null, 2)) }, ...files, ...(withCharts ? ch.files : []), { name: README_NAME, bytes: utf8(README(manifest)) }],
    charts: ch ? ch.summary : null,
  }
}

// What the bundle holds of the trade screenshots. charts: prepareHistoryBundle's summary, or null (not read: no store).
export const chartsLine = (charts) => (!charts ? 'Trade screenshots are not in it (this browser’s screenshot storage was not available).'
  : charts.complete ? (charts.included ? `It includes all ${charts.included} trade screenshot${charts.included === 1 ? '' : 's'} on this device.` : 'There are no trade screenshots on this device.')
    : `It includes ${charts.included} trade screenshot${charts.included === 1 ? '' : 's'} — but not all of them (see below).`)

export const chartsMissingLine = (charts) => `Incomplete: ${charts.missing.map((x) => `“${x.label}” — ${x.count == null ? 'its screenshots could not be read' : `${x.count} screenshot${x.count === 1 ? '' : 's'} could not be read`}`).join('; ')}. ${charts.missing.length === 1 ? 'They are' : 'Those are'} NOT in this file.`

// The screenshots part of a bundle. -> { section: null | {...}, files, summary } | { error }
// summary: { included, imageBytes, complete, missing: [{ id, label, count | null }] } — what the caller tells the trader.
// complete is true only when every history's screenshots were read in full (count null = could not be read at all).
function chartSection(order, registry, charts, owner) {
  if (!isScope(owner)) return { error: 'the screenshots cannot be packed without knowing whose they are' }
  const rows = []
  const files = []
  const missing = []
  let i = 0, attachments = 0, imageBytes = 0
  for (const h of order) {
    const c = charts[h.id]
    const label = h.label || 'Your trading history (unnamed)'
    if (!c) return { error: `the screenshots of “${label}” were not read` }
    if (c.kind === 'none') continue
    if (c.kind === 'failed') { rows.push({ id: h.id, state: 'unreadable', file: null }); missing.push({ id: h.id, label, count: null }); continue }
    if (c.kind !== 'ok') return { error: 'unexpected screenshot state' }
    const p = parseChartBackup(c.text)
    // (Gate 1 review L) one history's screenshots that do not pack are named as unreadable — they never block the others
    if (p.error) { rows.push({ id: h.id, state: 'unreadable', file: null }); missing.push({ id: h.id, label, count: null }); continue }
    if (p.owner !== owner || p.historyId !== h.id) return { error: `the screenshots of “${label}” belong to another history` }
    const lost = Number.isSafeInteger(c.unreadable) && c.unreadable > 0 ? c.unreadable : 0
    if (!p.records.length && !lost) continue
    i++
    const status = h.id === registry.activeId ? 'current' : 'archived'
    const name = `screenshots/${two(i)}-${status}${slug(h.label) ? '-' + slug(h.label) : ''}-${h.id}.json`
    const bytes = utf8(c.text)
    const img = p.records.reduce((a, r) => a + r.size, 0)
    files.push({ name, bytes })
    rows.push({ id: h.id, state: lost ? 'incomplete' : 'saved', file: name, bytes: bytes.length, textSha256: sha256Hex(c.text), attachments: p.records.length, imageBytes: img, missing: lost })
    attachments += p.records.length; imageBytes += img
    if (lost) missing.push({ id: h.id, label, count: lost })
  }
  const summary = { included: attachments, imageBytes, complete: missing.length === 0, missing }
  if (!rows.length) return { section: null, files: [], summary }
  return { section: { owner, complete: summary.complete, histories: rows, counts: { files: files.length, attachments, imageBytes } }, files, summary }
}

// Every screenshots file listed, present, intact and matching its manifest row (version 2); none in version 1.
// -> null | message
function verifyChartSection(m, byName, want) {
  const c = m.chartAttachments
  if (m.bundleVersion === BUNDLE_VERSION) return c === undefined ? null : 'a version-1 manifest lists screenshots'
  if (!c || typeof c !== 'object' || !isScope(c.owner) || !Array.isArray(c.histories) || !c.histories.length || !c.counts) return 'the screenshots section is malformed'
  let files = 0, attachments = 0, imageBytes = 0, complete = true
  const seen = new Set()
  for (const r of c.histories) {
    if (!r || seen.has(r.id) || !m.accountList.histories.some((a) => a.id === r.id)) return 'the screenshots section lists an unknown history'
    seen.add(r.id)
    if (r.state === 'unreadable') { if (r.file !== null) return 'an unreadable screenshots entry has a file'; complete = false; continue }
    if (r.state === 'saved') { if (r.missing !== 0) return 'the screenshots section is malformed' } else if (r.state === 'incomplete') { if (!Number.isSafeInteger(r.missing) || r.missing < 1) return 'the screenshots section is malformed'; complete = false } else return 'the screenshots section is malformed'
    const bytes = typeof r.file === 'string' && r.file.startsWith('screenshots/') ? byName.get(r.file) : null
    if (!bytes) return `${r.file} is missing`
    want.add(r.file)
    if (bytes.length !== r.bytes) return `${r.file}: size does not match the manifest`
    let text
    try { text = fromUtf8(bytes) } catch { return `${r.file} is not readable text` }
    if (sha256Hex(text) !== r.textSha256) return `${r.file}: checksum mismatch`
    const p = parseChartBackup(text)
    if (p.error) return `${r.file}: ${p.error}`
    if (p.owner !== c.owner || p.historyId !== r.id || p.records.length !== r.attachments || p.records.reduce((a, x) => a + x.size, 0) !== r.imageBytes) return `${r.file}: its content does not match the manifest`
    files++; attachments += r.attachments; imageBytes += r.imageBytes
  }
  if (c.counts.files !== files || c.counts.attachments !== attachments || c.counts.imageBytes !== imageBytes || c.complete !== complete) return 'the screenshot counts do not match the manifest'
  return null
}

// Read a bundle back and check it is COMPLETE against the manifest it was built with (expected), or on its own
// (expected omitted). -> { ok: true, manifest, files: [{ name, archiveId, revision }] } | { error }
export function verifyHistoryBundle(zipBytes, expected = null) {
  const z = readZip(zipBytes)
  if (z.error) return { error: z.error }
  const byName = new Map(z.entries.map((e) => [e.name, e.bytes]))
  const mb = byName.get(MANIFEST_NAME)
  if (!mb) return { error: 'manifest.json is missing' }
  let m
  try { m = JSON.parse(fromUtf8(mb)) } catch { return { error: 'manifest.json is not readable' } }
  if (!m || m.kind !== BUNDLE_KIND || (m.bundleVersion !== BUNDLE_VERSION && m.bundleVersion !== BUNDLE_VERSION_CHARTS)) return { error: 'manifest.json is not a history-bundle manifest' }
  if (sha256Hex(canonical({ ...m, manifestSha256: undefined })) !== m.manifestSha256) return { error: 'manifest.json checksum mismatch' }
  if (expected && canonical(expected) !== canonical(m)) return { error: 'the manifest read back differs from the one written' }
  if (!Array.isArray(m.histories) || !m.accountList || !Array.isArray(m.accountList.histories) || m.histories.length !== m.accountList.histories.length) return { error: 'the manifest does not list every history' }
  const want = new Set([MANIFEST_NAME, README_NAME])
  const files = []
  for (const h of m.histories) {
    if (!m.accountList.histories.some((a) => a.id === h.id)) return { error: 'the manifest lists a history that is not in its account list' }
    if (h.state === 'empty') { if (h.file !== null) return { error: 'an empty history has a file' }; continue }
    const bytes = byName.get(h.file)
    if (!bytes) return { error: `${h.file} is missing` }
    want.add(h.file)
    if (bytes.length !== h.bytes) return { error: `${h.file}: size does not match the manifest` }
    let text
    try { text = fromUtf8(bytes) } catch { return { error: `${h.file} is not readable text` } }
    if (sha256Hex(text) !== h.textSha256) return { error: `${h.file}: checksum mismatch` }
    const p = parseArchive(text)
    if (p.error) return { error: `${h.file}: ${p.error}` }
    const pm = p.restored.meta
    if (pm.archiveId !== h.archiveId || pm.revision !== h.revision || pm.payloadSha256 !== h.payloadSha256 || p.restored.manifest.counts.trips !== h.trips) return { error: `${h.file}: its content does not match the manifest` }
    files.push({ name: h.file, archiveId: pm.archiveId, revision: pm.revision })
  }
  const ce = verifyChartSection(m, byName, want)
  if (ce) return { error: ce }
  for (const n of byName.keys()) if (!want.has(n)) return { error: `${n} is not listed in the manifest` }
  if (!byName.has(README_NAME)) return { error: 'README.txt is missing' }
  if (files.length !== m.counts.files) return { error: 'the number of history files does not match the manifest' }
  return { ok: true, manifest: m, files }
}

// Export guard: build -> zip -> read back -> verify. -> { bytes, name, manifest } | { error, unreadable? }
export function prepareHistoryBundle(registry, items, meta) {
  const b = buildHistoryBundle(registry, items, meta)
  if (b.error) return b
  let bytes
  try { bytes = buildZip(b.entries, new Date(meta.createdAt)) } catch (e) { return { error: e.message } }
  const v = verifyHistoryBundle(bytes, b.manifest)
  if (v.error) return { error: `the file did not verify, so it was not offered: ${v.error}` }
  return { bytes, name: bundleFilename(meta.createdAt), manifest: b.manifest, charts: b.charts }
}
