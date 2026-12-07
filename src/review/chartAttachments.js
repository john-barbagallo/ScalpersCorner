// Trade Review Lab — CHART ATTACHMENTS: the trader's own chart screenshots attached to one trade. PURE (no DOM, no
// storage, no network, no console). The device store is chartAttachmentStore.js; the UI is ui/review/ChartAttachments.jsx.
// Design + limits: docs/cockpit2/TRADE_CHART_ATTACHMENTS.md.
//
// Why: historical candles exist for ES / MES quarterly contracts only (candlePack.js chartSupported). For every other
// contract the app never draws, estimates or fetches a chart — the trader may attach a screenshot of their OWN chart.
// A screenshot is provenance, not market data: nothing here reads prices, MAE / MFE or a market path out of an image.
//
// Image rules (the bytes decide, never the file name or the type the browser reports):
//   PNG, JPEG or WebP only, recognised by their magic bytes AND a readable header giving the image size; SVG, GIF, HTML,
//   PDF, executables and everything else are refused. At most MAX_BYTES each, MAX_DIMENSION px a side, MAX_PIXELS in all.
//   Each one carries its SHA-256 over the exact stored bytes, the original file name (provenance only, cleaned), an
//   optional caption, and when it was attached.
// Linkage: like trade plans (execution/tradePlan.js): { tripKey, firstFill } of the ONE trade, resolved with
//   execution/insights.js resolveLink — 'linked', 'reimported' (a later import extended the same trade: same account,
//   contract and FIRST fill; shown as re-identified, never silently re-pointed) or 'missing' (shown on no trade).
// Backup: a SEPARATE "chart attachments" file per account history (kind CA_KIND, version 1) — the Trading History
//   Archive (archive.js) is not touched, so every existing archive stays byte-identical. Restore is additive only.

import { sha256BytesHex } from './sha256Bytes.js'
import { canonical } from './archive.js'
import { isScope, isHistoryId } from './storageScope.js'
import { resolveLink } from '../execution/insights.js'
import { chartSupported } from './candlePack.js'
import { rootOfContract } from '../instruments/registry.js'

export const CA_VERSION = 1
export const CA_KIND = 'trading-cockpit/chart-attachments'
export const MIME_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp'])
export const ACCEPT = MIME_TYPES.join(',')
export const MAX_BYTES = 2 * 1024 * 1024 // per image (after the optional downscale)
export const MAX_PER_TRADE = 6
export const MAX_PER_HISTORY = 300
export const MAX_HISTORY_BYTES = 60 * 1024 * 1024 // all images of one account history together
export const MAX_DIMENSION = 12000
export const MAX_PIXELS = 50_000_000
export const MAX_CAPTION = 300
export const MAX_FILENAME = 120
export const DOWNSCALE_EDGE = 2400 // longest side of a downscaled copy (only when the original is over MAX_BYTES)
// the backup file: base64 is 4/3 of the bytes; JSON + provenance on top
export const MAX_BACKUP_CHARS = Math.ceil(MAX_HISTORY_BYTES * 4 / 3) + 4_000_000
// Refused BEFORE reading (security review sec-L2): a chosen file larger than this is never loaded into memory. An image
// may be up to 8x MAX_BYTES before reading (the downscale path can shrink it); a backup up to MAX_BACKUP_CHARS bytes.
export const MAX_IMAGE_FILE_BYTES = MAX_BYTES * 8
// kind 'image' | 'backup', size = File.size in bytes -> null | problem text
export function fileSizeError(kind, size) {
  const n = Number(size)
  if (!Number.isFinite(n) || n < 0) return null // no size known: the readers' own limits still apply after reading
  if (kind === 'image' && n > MAX_IMAGE_FILE_BYTES) return `the file is ${mb(n)}; a screenshot file over ${mb(MAX_IMAGE_FILE_BYTES)} is not read`
  if (kind === 'backup' && n > MAX_BACKUP_CHARS) return 'the file is larger than a chart-attachments backup can be'
  return null
}

const ID_RE = /^ca-[0-9a-f]{16}$/
const EVAL_RE = /^e-[0-9a-f]{16}$/
const HEX64 = /^[0-9a-f]{64}$/
const mb = (n) => `${(n / 1024 / 1024).toFixed(n < 1024 * 1024 ? 2 : 1)} MB`

// ---- bytes -> image facts ----------------------------------------------------------------------------------------
const u16be = (b, i) => (b[i] << 8) | b[i + 1]
const u32be = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]
const u16le = (b, i) => b[i] | (b[i + 1] << 8)
const u24le = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)
const u32le = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)) + ((b[i + 3] << 24) >>> 0)
const ascii = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n))

function pngInfo(b) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (b.length < 33 || !sig.every((x, i) => b[i] === x)) return null
  if (u32be(b, 8) !== 13 || ascii(b, 12, 4) !== 'IHDR') return { error: 'the PNG header is damaged' }
  return { mime: 'image/png', width: u32be(b, 16), height: u32be(b, 20) }
}
function jpegInfo(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null
  let i = 2
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return { error: 'the JPEG header is damaged' }
    let m = b[i + 1]
    if (m === 0xff) { i++; continue } // fill byte
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue } // markers without a length
    if (m === 0xd9 || m === 0xda) break // end of image / start of scan before any frame header
    const len = u16be(b, i + 2)
    if (len < 2 || i + 2 + len > b.length) return { error: 'the JPEG header is damaged' }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (len < 7) return { error: 'the JPEG header is damaged' }
      return { mime: 'image/jpeg', width: u16be(b, i + 7), height: u16be(b, i + 5) }
    }
    i += 2 + len
  }
  return { error: 'the JPEG has no readable image size' }
}
function webpInfo(b) {
  if (b.length < 30 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return null
  if (u32le(b, 4) + 8 > b.length) return { error: 'the WebP file is cut short' }
  const kind = ascii(b, 12, 4)
  if (kind === 'VP8 ') {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return { error: 'the WebP header is damaged' }
    return { mime: 'image/webp', width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff }
  }
  if (kind === 'VP8L') {
    if (b[20] !== 0x2f) return { error: 'the WebP header is damaged' }
    const b0 = b[21], b1 = b[22], b2 = b[23], b3 = b[24]
    return { mime: 'image/webp', width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) }
  }
  if (kind === 'VP8X') return { mime: 'image/webp', width: 1 + u24le(b, 24), height: 1 + u24le(b, 27) }
  return { error: 'the WebP format is not recognised' }
}

// What the BYTES are. -> { mime, width, height } | { error }
export function sniffImage(bytes) {
  bytes = asBytes(bytes)
  if (!bytes || !bytes.length) return { error: 'the file is empty' }
  const head = ascii(bytes, 0, Math.min(bytes.length, 256)).replace(/^﻿/, '').trimStart().toLowerCase()
  if (/^(<\?xml|<svg|<!doctype|<html|<script)/.test(head) || head.includes('<svg')) return { error: 'SVG / HTML files are not accepted (they can carry scripts) — attach a PNG, JPEG or WebP screenshot' }
  const r = pngInfo(bytes) || jpegInfo(bytes) || webpInfo(bytes)
  if (!r) return { error: 'this is not a PNG, JPEG or WebP image (checked by its content, not its name)' }
  if (r.error) return r
  if (!(r.width >= 1 && r.height >= 1)) return { error: 'the image has no size' }
  if (r.width > MAX_DIMENSION || r.height > MAX_DIMENSION || r.width * r.height > MAX_PIXELS) return { error: `the image is too large (${r.width} × ${r.height} px; the limit is ${MAX_DIMENSION} px a side)` }
  return r
}

// A whole candidate image. -> { mime, width, height, size, sha256 } | { error, tooBig? }
export function checkImage(bytes) {
  bytes = asBytes(bytes) || new Uint8Array()
  const s = sniffImage(bytes)
  if (s.error) return s
  if (bytes.length > MAX_BYTES) return { error: `the image is ${mb(bytes.length)}; the limit is ${mb(MAX_BYTES)} per screenshot`, tooBig: true, ...s }
  return { ...s, size: bytes.length, sha256: sha256BytesHex(bytes) }
}

// ---- text fields ---------------------------------------------------------------------------------------------------
// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g
export const cleanCaption = (s) => String(s ?? '').replace(CTRL, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_CAPTION)
export function cleanFileName(s) {
  const base = String(s ?? '').split(/[\\/]/).pop()
  return base.replace(CTRL, '').replace(/\s+/g, ' ').trim().slice(0, MAX_FILENAME) || 'pasted image'
}

// ---- records -------------------------------------------------------------------------------------------------------
const RECORD_KEYS = ['v', 'id', 'h', 'e', 'link', 'mime', 'bytes', 'size', 'width', 'height', 'sha256', 'fileName', 'caption', 'addedAt', 'source', 'downscaled']
const onlyKeys = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => keys.includes(k))
const safeText = (s, n) => typeof s === 'string' && s.length <= n && !/[\u0000-\u0008]/.test(s) // eslint-disable-line no-control-regex

export function newAttachmentId(rand) {
  const a = new Uint8Array(8)
  if (rand) rand(a)
  else if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') globalThis.crypto.getRandomValues(a)
  else for (let i = 0; i < 8; i++) a[i] = Math.floor(Math.random() * 256)
  return 'ca-' + [...a].map((x) => x.toString(16).padStart(2, '0')).join('')
}

export const linkOf = (trip) => ({ tripKey: trip.tripKey, firstFill: String(trip.fillIds[0]) })

// -> record | { error }. bytes: Uint8Array already checked by checkImage (re-checked here).
export function buildAttachment({ bytes, trip, historyId, evalId = null, fileName, caption, source = 'file', downscaled = null, now = Date.now(), id = newAttachmentId() }) {
  if (!trip || typeof trip.tripKey !== 'string' || !Array.isArray(trip.fillIds) || !trip.fillIds.length) return { error: 'this trade cannot take an attachment' }
  if (!isHistoryId(historyId)) return { error: 'no account history is open' }
  const c = checkImage(bytes)
  if (c.error) return c
  bytes = asBytes(bytes)
  const rec = {
    v: CA_VERSION, id, h: historyId, e: evalId && EVAL_RE.test(evalId) ? evalId : null, link: linkOf(trip),
    mime: c.mime, bytes: new Uint8Array(bytes).buffer, size: c.size, width: c.width, height: c.height, sha256: c.sha256,
    fileName: cleanFileName(fileName), caption: cleanCaption(caption), addedAt: now, source: source === 'paste' ? 'paste' : 'file',
    downscaled: downscaled && Number.isSafeInteger(downscaled.fromSize) && HEX64.test(downscaled.fromSha256) ? { fromSize: downscaled.fromSize, fromSha256: downscaled.fromSha256 } : null,
  }
  const e = recordError(rec)
  return e ? { error: e } : rec
}

// bytes from any realm (IndexedDB structured clones and test environments may hand back another realm's ArrayBuffer)
export function asBytes(x) {
  const tag = Object.prototype.toString.call(x)
  if (tag === '[object ArrayBuffer]') return new Uint8Array(x)
  if (tag === '[object Uint8Array]') return x
  return null
}
const bytesOf = (r) => asBytes(r && r.bytes)
export { bytesOf }

// A stored or restored record, checked whole (content included). -> null | message
export function recordError(r, { content = true } = {}) {
  if (!onlyKeys(r, RECORD_KEYS) || r.v !== CA_VERSION || !ID_RE.test(String(r.id))) return 'a chart attachment is malformed'
  if (!isHistoryId(r.h) || !(r.e === null || EVAL_RE.test(String(r.e)))) return 'a chart attachment has no valid account history'
  if (!onlyKeys(r.link, ['tripKey', 'firstFill']) || !safeText(r.link.tripKey, 400) || r.link.tripKey.split('|').length < 4 || !safeText(r.link.firstFill, 80)) return 'a chart attachment link is malformed'
  if (!MIME_TYPES.includes(r.mime) || !Number.isSafeInteger(r.size) || r.size < 1 || r.size > MAX_BYTES || !HEX64.test(String(r.sha256))) return 'a chart attachment image is malformed'
  if (!safeText(r.fileName, MAX_FILENAME) || !safeText(r.caption, MAX_CAPTION) || !Number.isSafeInteger(r.addedAt) || r.addedAt < 0 || !['file', 'paste'].includes(r.source)) return 'a chart attachment label is malformed'
  if (!(r.downscaled === null || (onlyKeys(r.downscaled, ['fromSize', 'fromSha256']) && Number.isSafeInteger(r.downscaled.fromSize) && HEX64.test(String(r.downscaled.fromSha256))))) return 'a chart attachment label is malformed'
  if (!content) return null
  const b = bytesOf(r)
  if (!b || b.length !== r.size) return 'a chart attachment image is incomplete'
  const s = sniffImage(b)
  if (s.error || s.mime !== r.mime || s.width !== r.width || s.height !== r.height) return 'a chart attachment image does not match its record'
  if (sha256BytesHex(b) !== r.sha256) return 'a chart attachment image fails its checksum'
  return null
}

// Records of ONE history (and evaluation): another history's or evaluation's are never shown.
export const inHistory = (records, historyId, evalId = null) => (records || []).filter((r) => r && r.h === historyId && (r.e == null || evalId == null || r.e === evalId))

// The attachments that belong to `trip`: by its own key, or re-identified after a re-import (state 'reimported').
// -> [{ rec, state }] newest first
export function attachmentsForTrip(records, trip, tripsByKey, trips) {
  if (!trip) return []
  const out = []
  for (const rec of records || []) {
    const res = resolveLink({ link: rec.link }, tripsByKey || {}, trips || [])
    if (res && res.trip && res.trip.tripKey === trip.tripKey) out.push({ rec, state: res.state })
  }
  return out.sort((a, b) => b.rec.addedAt - a.rec.addedAt || (a.rec.id < b.rec.id ? -1 : 1))
}
// attachments whose trade is not in this history (kept, shown on no trade)
export const unattachedCount = (records, tripsByKey, trips) => (records || []).filter((r) => { const x = resolveLink({ link: r.link }, tripsByKey || {}, trips || []); return !x || x.state === 'missing' }).length

// Would adding `rec` to `existing` (this history's records) break a limit? -> null | message
export function capError(existing, rec) {
  const mine = existing.filter((r) => r.h === rec.h)
  if (mine.some((r) => r.link.tripKey === rec.link.tripKey && r.sha256 === rec.sha256)) return 'this screenshot is already attached to this trade'
  if (mine.filter((r) => r.link.tripKey === rec.link.tripKey).length >= MAX_PER_TRADE) return `a trade holds at most ${MAX_PER_TRADE} screenshots — remove one first`
  if (mine.length >= MAX_PER_HISTORY) return `an account history holds at most ${MAX_PER_HISTORY} screenshots`
  const total = mine.reduce((a, r) => a + r.size, 0)
  if (total + rec.size > MAX_HISTORY_BYTES) return `this account history's screenshots would pass ${mb(MAX_HISTORY_BYTES)} on this device — remove some first`
  return null
}

// ---- candle coverage (what the Historical chart can honestly show) -------------------------------------------------
// -> { candles: true } | { candles: false, root, text }
export function candleCoverage(symbol) {
  if (chartSupported(symbol)) return { candles: true }
  const root = rootOfContract(symbol) || String(symbol || 'this contract')
  return { candles: false, root, text: `historical candles are unavailable for ${root}${root !== symbol && symbol ? ` (${symbol})` : ''} — this app has candle data only for ES and MES quarterly contracts and never estimates one. Attach a screenshot of your own chart below` }
}

// ---- base64 --------------------------------------------------------------------------------------------------------
export function toBase64(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
export function fromBase64(text) {
  if (typeof text !== 'string' || text.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null
  try {
    const s = atob(text)
    const out = new Uint8Array(s.length)
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
    return out
  } catch { return null }
}
export const dataUrlOf = (rec) => `data:${MIME_TYPES.includes(rec.mime) ? rec.mime : 'application/octet-stream'};base64,${toBase64(bytesOf(rec))}`

// ---- backup file ---------------------------------------------------------------------------------------------------
const metaOf = (r) => { const { bytes, ...m } = r; return m } // eslint-disable-line no-unused-vars
export function backupFilename(nowIso, historyId) {
  return `chart-attachments-${historyId}-${String(nowIso).slice(0, 19).replace(/:/g, '')}.json`
}
// -> { text, counts } — one account history's attachments, every image with its own checksum, the whole with another
export function buildBackup(records, { owner, historyId, evalId = null, createdAt = new Date().toISOString() }) {
  const list = inHistory(records, historyId).slice().sort((a, b) => a.addedAt - b.addedAt || (a.id < b.id ? -1 : 1))
  const body = {
    kind: CA_KIND, version: CA_VERSION, createdAt, owner, historyId, evalId: evalId || null,
    counts: { attachments: list.length, bytes: list.reduce((a, r) => a + r.size, 0) },
    attachments: list.map((r) => ({ ...metaOf(r), data: toBase64(bytesOf(r)) })),
  }
  return { text: JSON.stringify({ ...body, payloadSha256: sha256BytesHex(new TextEncoder().encode(canonical(body))) }), counts: body.counts }
}

// -> { owner, historyId, evalId, records } | { error }
export function parseBackup(text) {
  if (typeof text !== 'string') return { error: 'the file could not be read' }
  if (text.length > MAX_BACKUP_CHARS) return { error: 'the file is larger than a chart-attachments backup can be' }
  let o
  try { o = JSON.parse(text) } catch { return { error: 'the file is not a chart-attachments backup (not JSON)' } }
  if (!o || typeof o !== 'object' || o.kind !== CA_KIND) return { error: 'the file is not a chart-attachments backup' }
  if (o.version !== CA_VERSION) return { error: `unsupported chart-attachments backup version ${String(o.version).slice(0, 12)} (this version reads ${CA_VERSION})` }
  if (!onlyKeys(o, ['kind', 'version', 'createdAt', 'owner', 'historyId', 'evalId', 'counts', 'attachments', 'payloadSha256'])) return { error: 'the backup holds unexpected fields' }
  const { payloadSha256, ...body } = o
  if (typeof payloadSha256 !== 'string' || sha256BytesHex(new TextEncoder().encode(canonical(body))) !== payloadSha256) return { error: 'the backup fails its checksum (it was changed or damaged) — nothing was restored' }
  if (!isScope(o.owner)) return { error: 'the backup does not say whose it is' }
  if (!isHistoryId(o.historyId) || !(o.evalId === null || EVAL_RE.test(String(o.evalId)))) return { error: 'the backup does not say which account history it is from' }
  if (!Array.isArray(o.attachments) || o.attachments.length > MAX_PER_HISTORY) return { error: 'the backup holds more screenshots than a history can keep' }
  const records = []
  const ids = new Set()
  for (const a of o.attachments) {
    if (!a || typeof a !== 'object') return { error: 'a screenshot in the backup is malformed' }
    const { data, ...meta } = a
    const bytes = fromBase64(data)
    if (!bytes) return { error: 'a screenshot in the backup is damaged' }
    const rec = { ...meta, bytes: bytes.buffer }
    const e = recordError(rec)
    if (e) return { error: `${e} (in the backup) — nothing was restored` }
    if (rec.h !== o.historyId || ids.has(rec.id)) return { error: 'the backup mixes account histories — nothing was restored' }
    ids.add(rec.id)
    records.push(rec)
  }
  const bytesTotal = records.reduce((x, r) => x + r.size, 0)
  if (!o.counts || o.counts.attachments !== records.length || o.counts.bytes !== bytesTotal) return { error: 'the backup counts do not match its contents' }
  return { owner: o.owner, historyId: o.historyId, evalId: o.evalId, records }
}

// Additive restore plan. local: this history's records (already readable); incoming: parseBackup result.
// ctx: { scope, historyId, evalId, trips, tripsByKey, acrossHistories }
// -> { status: 'ok'|'none'|'other-user'|'other-evaluation'|'other-history'|'over-cap', add, same, kept, skipped }
export function planRestore(local, incoming, { scope, historyId, evalId = null, trips = [], tripsByKey = {}, acrossHistories = false }) {
  const empty = { add: [], same: 0, kept: [], skipped: 0 }
  if (!incoming || !incoming.records.length) return { status: 'none', ...empty }
  if (incoming.owner !== scope) return { status: 'other-user', ...empty }
  if (incoming.evalId && evalId && incoming.evalId !== evalId) return { status: 'other-evaluation', ...empty }
  const cross = incoming.historyId !== historyId
  if (cross && !acrossHistories) return { status: 'other-history', ...empty }
  const byId = new Map(local.map((r) => [r.id, r]))
  const add = [], kept = []
  let same = 0, skipped = 0
  const work = [...local]
  for (const r of incoming.records) {
    const cur = byId.get(r.id)
    if (cur) { if (cur.sha256 === r.sha256 && canonical(metaOf(cur)) === canonical({ ...metaOf(r), h: cur.h, e: cur.e })) same++; else kept.push(r.id); continue }
    let rec = r
    if (cross) {
      // into ANOTHER history only when the trade itself is found there (same key, or re-identified); never another trade
      const res = resolveLink({ link: r.link }, tripsByKey, trips)
      if (!res || res.state === 'missing') { skipped++; continue }
      rec = { ...r, h: historyId, e: evalId || null }
    }
    if (work.some((x) => x.link.tripKey === rec.link.tripKey && x.sha256 === rec.sha256)) { same++; continue }
    const cap = capError(work, rec)
    if (cap) return { status: 'over-cap', ...empty, message: cap }
    work.push(rec); add.push(rec)
  }
  return { status: 'ok', add, same, kept, skipped }
}
