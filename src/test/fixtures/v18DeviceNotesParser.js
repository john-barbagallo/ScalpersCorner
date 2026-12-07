// FROZEN copy of the V1.8 production parser (2d484ba) — used only to prove a V1.9 file still restores on a V1.8 build;
// never edit. Changes from `git show 2d484ba:src/backup/deviceNotes.js`: this header, the import paths (one directory
// deeper), the per-declaration `export` keywords removed, and the single export list at the end. The V1.8 build does
// not know the optional `discipline` section a V1.9 file carries; it must ignore it and restore the notes and flat
// answers exactly. SYNTHETIC test data only.
// V1.8 — DAILY NOTES BACKUP: one private file holding what the cockpit keeps ONLY in this browser outside the Trade
// Review Lab's histories — the owner's daily notes (journal/dayNoteStore.js) and the Journal sync flat-check answers
// (journal/flatStore.js). Neither is in a trading history file, a history bundle or the cloud export, so clearing this
// site's data or moving to another device would lose them without this file. PURE: no DOM, no network, no storage.
//
// Format trading-cockpit/device-notes, version 1 (docs/ux/V1_8_DATA_RESILIENCE.md):
//   { kind, version: 1, createdAt (ISO), app: { commit }, note,
//     dayNotes: { v: 1, notes: { "<label>|<YYYY-MM-DD>": { plan, text, atMs } } }   — the stored day-note record as is
//     flatChecks: { v: 1, checks: { "flat-v1|…": { coverage?, coverageAtMs?, … } } } — the stored flat-check record as is
//     counts: { dayNotes, flatChecks }, contentSha256: SHA-256 of canonical({ dayNotes, flatChecks }) }
// The two records are the SAME shapes the device stores, read back with the device's own validators, so a file holds
// exactly what a device can hold. The checksum detects truncation, damage and casual edits (not a signature).
//
// Restore never overwrites silently: notes not on the device are added, identical ones are left, and a note that
// differs from this device's copy is KEPT as it is unless the owner then chooses to replace exactly those notes. Flat
// answers are only ever added (an answer already on this device is left as it is). Nothing on the device is removed.

import { sha256Hex } from '../../review/sha256.js'
import { canonical } from '../../review/archive.js'
import { readDayNotes, dayNotesRecord, NOTES_MAX, DAY_NOTE_VERSION } from '../../journal/dayNoteStore.js'
import { readFlat, flatRecord, FLAT_MAX, FLAT_STORE_VERSION } from '../../journal/flatStore.js'

const DEVICE_NOTES_KIND = 'trading-cockpit/device-notes'
const DEVICE_NOTES_VERSION = 1
const MAX_DEVICE_NOTES_CHARS = 8_000_000
const ARCHIVE_KIND = 'trading-cockpit/trading-history-archive'
const PACKAGE_KIND = 'trading-cockpit/trade-review-lab-package'
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype'])
const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v)

const contentDigest = (dayNotes, flatChecks) => sha256Hex(canonical({ dayNotes, flatChecks }))

// per account label: how many notes and the days they span -> [{ account, notes, firstDay, lastDay }] (label order)
function accountsOf(notes) {
  const by = new Map()
  for (const k of Object.keys(notes)) {
    const bar = k.lastIndexOf('|'), account = k.slice(0, bar), day = k.slice(bar + 1)
    const a = by.get(account) || { account, notes: 0, firstDay: day, lastDay: day }
    a.notes++
    if (day < a.firstDay) a.firstDay = day
    if (day > a.lastDay) a.lastDay = day
    by.set(account, a)
  }
  return [...by.values()].sort((x, y) => x.account.localeCompare(y.account))
}

// { dayNotes, flatChecks } (the device's in-memory objects) -> { text } | { error }. Built, then READ BACK with the
// same parser a restore uses: a file that would not restore is never offered.
function prepareDeviceNotes({ dayNotes, flatChecks }, { createdAt, commit }) {
  const dn = JSON.parse(dayNotesRecord(dayNotes || {}))
  const fc = JSON.parse(flatRecord(flatChecks || {}))
  const o = {
    kind: DEVICE_NOTES_KIND, version: DEVICE_NOTES_VERSION, createdAt, app: { commit: String(commit ?? 'unknown') },
    note: 'Private: your daily notes and Journal sync flat-check answers from one browser. Restore it under More > Accounts & backup > Daily notes.',
    dayNotes: dn, flatChecks: fc,
    counts: { dayNotes: Object.keys(dn.notes).length, flatChecks: Object.keys(fc.checks).length },
    contentSha256: contentDigest(dn, fc),
  }
  const text = JSON.stringify(o)
  const back = parseDeviceNotes(text)
  if (back.error) return { error: `the file did not verify, so it was not offered: ${back.error}` }
  if (back.counts.dayNotes !== Object.keys(dayNotes || {}).length) return { error: 'some notes could not be written to the file' }
  return { text, counts: back.counts }
}

function unsafeKey(root) {
  const stack = [[root, 0]]
  while (stack.length) {
    const [v, d] = stack.pop()
    if (d > 8) return true
    if (v && typeof v === 'object') for (const k of Object.keys(v)) { if (FORBIDDEN.has(k)) return true; stack.push([v[k], d + 1]) }
  }
  return false
}

// text -> { dayNotes, flatChecks, accounts, counts, createdAt } | { error }. Never throws.
function parseDeviceNotes(text) {
  try {
    const s = String(text ?? '')
    if (!s.length) return { error: 'the file is empty' }
    if (s.length > MAX_DEVICE_NOTES_CHARS) return { error: 'the file is too large to be a daily notes file' }
    if (s.startsWith('PK')) return { error: 'this is a .zip file (Download all histories) — it holds trading histories, not daily notes' }
    let o
    try { o = JSON.parse(s) } catch { return { error: 'the file is not complete JSON — it may be truncated or damaged' } }
    if (!isObj(o)) return { error: 'not a daily notes file' }
    if (unsafeKey(o)) return { error: 'the file has unsafe content' }
    if (o.kind === ARCHIVE_KIND || o.kind === PACKAGE_KIND) return { error: 'this is a trading history file — restore it under Account histories or in the Trade Review Lab' }
    if (o.kind !== DEVICE_NOTES_KIND) return { error: 'not a daily notes file' }
    if (o.version !== DEVICE_NOTES_VERSION) return { error: `unsupported daily notes version ${String(o.version).slice(0, 20)} — this app reads version ${DEVICE_NOTES_VERSION}` }
    if (typeof o.createdAt !== 'string' || o.createdAt.length > 40 || Number.isNaN(Date.parse(o.createdAt))) return { error: 'the file’s creation time is malformed' }
    const dn = o.dayNotes, fc = o.flatChecks
    if (!isObj(dn) || dn.v !== DAY_NOTE_VERSION || !isObj(dn.notes) || !isObj(fc) || fc.v !== FLAT_STORE_VERSION || !isObj(fc.checks) || !isObj(o.counts)) return { error: 'the notes in the file are malformed' }
    const rawNotes = Object.keys(dn.notes).length, rawChecks = Object.keys(fc.checks).length
    if (rawNotes > NOTES_MAX || rawChecks > FLAT_MAX) return { error: 'the file holds more notes than this device can keep' } // cheap, before the digest
    if (contentDigest(dn, fc) !== o.contentSha256) return { error: 'checksum mismatch — the file was changed or damaged after it was saved' }
    // the device's own validators: anything they would drop OR CHANGE (a text cut short, an answer blanked) means the file
    // is not what a device writes — refused whole, never stored altered
    const dayNotes = readDayNotes(JSON.stringify(dn))
    const flatChecks = readFlat(JSON.stringify(fc))
    if (canonical(dayNotes) !== canonical(dn.notes) || canonical(flatChecks) !== canonical(fc.checks)) return { error: 'a note or flat answer in the file is malformed' }
    if (o.counts.dayNotes !== rawNotes || o.counts.flatChecks !== rawChecks) return { error: 'the file’s counts do not match its content' }
    return { dayNotes, flatChecks, accounts: accountsOf(dayNotes), counts: { dayNotes: rawNotes, flatChecks: rawChecks }, createdAt: o.createdAt }
  } catch { return { error: 'the file could not be checked safely — it is damaged or not a daily notes file' } }
}

const sameNote = (a, b) => canonical(a) === canonical(b)

// What a restore of `incoming` (parseDeviceNotes result) into this device's `local` would do. PURE.
// -> { add: [id], same: [id], differ: [{ id, account, day, local, incoming }], flatAdd, flatKept, overCap, flatOverCap }
function planNotesRestore(local, incoming) {
  const mine = local.dayNotes || {}, myFlat = local.flatChecks || {}
  const add = [], same = [], differ = []
  for (const id of Object.keys(incoming.dayNotes).sort()) {
    const cur = mine[id]
    if (!cur) add.push(id)
    else if (sameNote(cur, incoming.dayNotes[id])) same.push(id)
    else { const bar = id.lastIndexOf('|'); differ.push({ id, account: id.slice(0, bar), day: id.slice(bar + 1), local: cur, incoming: incoming.dayNotes[id] }) }
  }
  const flatKeys = Object.keys(incoming.flatChecks)
  const flatNew = flatKeys.filter((k) => !myFlat[k]).length
  const flatOverCap = Object.keys(myFlat).length + flatNew > FLAT_MAX
  const flatAdd = flatOverCap ? 0 : flatNew // what will actually be added
  return {
    add, same, differ, flatAdd, flatKept: flatKeys.length - flatNew,
    overCap: Object.keys(mine).length + add.length > NOTES_MAX,
    flatOverCap, // the flat answers are then not added (Journal sync asks them again)
    incoming,
  }
}

// The device's notes after the restore. replace: ids the owner chose to take from the file — only ids in plan.differ
// count; nothing on the device is ever removed. -> { dayNotes, flatChecks }
function applyNotesRestore(local, plan, { replace = [] } = {}) {
  const dayNotes = { ...(local.dayNotes || {}) }
  for (const id of plan.add) dayNotes[id] = plan.incoming.dayNotes[id]
  const allowed = new Set(plan.differ.map((d) => d.id))
  for (const id of replace) if (allowed.has(id)) dayNotes[id] = plan.incoming.dayNotes[id]
  const flatChecks = { ...(local.flatChecks || {}) }
  if (!plan.flatOverCap) for (const [k, a] of Object.entries(plan.incoming.flatChecks)) if (!flatChecks[k]) flatChecks[k] = a
  return { dayNotes, flatChecks }
}

// The owner's second, separate choice: replace exactly the listed differing notes with the file's — and only while
// each is still the version that was shown (shown: [{ id, local }]). Nothing else is added, changed or removed.
// -> { dayNotes, flatChecks } | { stale: true } (a listed note changed or was removed since it was shown)
function replaceDifferingNotes(local, incoming, shown) {
  const dayNotes = { ...(local.dayNotes || {}) }
  for (const d of shown) {
    if (!dayNotes[d.id] || !sameNote(dayNotes[d.id], d.local) || !incoming.dayNotes[d.id]) return { stale: true }
    dayNotes[d.id] = incoming.dayNotes[d.id]
  }
  return { dayNotes, flatChecks: { ...(local.flatChecks || {}) } }
}

// daily-notes-YYYY-MM-DD-HHmm.json (UTC), ASCII only
function deviceNotesFilename(createdAtIso) {
  const iso = String(createdAtIso)
  const stamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso) ? `${iso.slice(0, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}` : 'undated'
  return `daily-notes-${stamp}.json`
}

// { count, accounts, lastAtMs } of the notes on this device (for "what is saved where")
function notesSummary(notes) {
  const vals = Object.values(notes || {})
  return {
    count: vals.length,
    accounts: new Set(Object.keys(notes || {}).map((k) => k.slice(0, k.lastIndexOf('|')))).size,
    lastAtMs: vals.length ? Math.max(...vals.map((n) => n.atMs)) : null,
  }
}

export {
  prepareDeviceNotes as prepareV18,
  parseDeviceNotes as parseV18,
  planNotesRestore as planV18,
  applyNotesRestore as applyV18,
}
