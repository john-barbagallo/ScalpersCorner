// V1.8 — DAILY NOTES BACKUP: one private file holding what the cockpit keeps ONLY in this browser outside the Trade
// Review Lab's histories — the owner's daily notes (journal/dayNoteStore.js) and the Journal sync flat-check answers
// (journal/flatStore.js). Neither is in a trading history file, a history bundle or the cloud export, so clearing this
// site's data or moving to another device would lose them without this file. PURE: no DOM, no network, no storage.
// V1.9 — the same file (still version 1) also carries the owner's DISCIPLINE RECORD (discipline/disciplineStore.js):
// reflections, commitments and self-assessments, in an OPTIONAL section with its own checksum.
//
// Format trading-cockpit/device-notes, version 1 (docs/ux/V1_8_DATA_RESILIENCE.md, docs/ux/V1_9_DISCIPLINE_LOOP.md §4):
//   { kind, version: 1, createdAt (ISO), app: { commit }, note,
//     dayNotes: { v: 1, notes: { "<label>|<YYYY-MM-DD>": { plan, text, atMs } } }   — the stored day-note record as is
//     flatChecks: { v: 1, checks: { "flat-v1|…": { coverage?, coverageAtMs?, … } } } — the stored flat-check record as is
//     discipline?: { v: 1, commitments: { "c-<16 hex>": … }, reflections: { "<label>|<day>": … }, assessments: { "<cid>|<day>": … } }
//                                                                                   — the stored discipline record as is (OPTIONAL)
//     counts: { dayNotes, flatChecks, commitments?, reflections?, assessments? },
//     contentSha256: SHA-256 of canonical({ dayNotes, flatChecks })                — UNCHANGED by the optional section
//     disciplineSha256?: SHA-256 of canonical(discipline) }                        — present with the section
// The records are the SAME shapes the device stores, read back with the device's own validators, so a file holds
// exactly what a device can hold. The checksums detect truncation, damage and casual edits (not a signature).
// Because contentSha256 and the two original records are untouched, a V1.8 build reads a V1.9 file and restores its
// notes and flat answers (it ignores the section — proven with the frozen V1.8 parser in deviceNotes.compat.test.js);
// a V1.9 build reads a V1.8 file (no section) as "no discipline records". A damaged, over-cap or malformed section
// refuses the WHOLE file (the notes are not restored either).
//
// TRADING INTELLIGENCE V1.1 — the same file (still version 1) may also carry the READINESS & MARKET OBSERVATION LOG
// (intel/observationLog.js) in a second OPTIONAL section with its own checksum, exactly like discipline:
//     observations?: { v: 1, owner: <scope>, obs: [ … ] }  observationsSha256?: SHA-256 of canonical(observations)
//     counts.observations?
// Written only when the device has observations (a file without them is byte for byte what it was). An older build
// ignores the section and restores the rest; a damaged or malformed section refuses the WHOLE file. Its restore rules
// (additive, owner-checked, today held, conflicts keep this device's) are intel/observationBackup.js.
//
// EXECUTION INTELLIGENCE V1 — a third OPTIONAL section, the TRADE PLANS (execution/planStore.js), same rules:
//     tradePlans?: { v: 1, owner, plans: [ … ] }  tradePlansSha256?  counts.tradePlans?
// written only when there are plans; restore additive by plan id (planStore.planPlansRestore).
//
// DISCIPLINE GUARD V1 — a fourth OPTIONAL section, the guard's RULE VERSIONS and VOLUNTARY PAUSES (guard/guardStore.js):
//     disciplineGuard?: { v: 1, owner, versions: [ … ], pauses: [ … ] }  disciplineGuardSha256?  counts.disciplineGuard?
// written only when there is a record; restore additive by id (guardStore.planGuardRestore), never overwriting this
// device's. An older build ignores the section; a damaged one refuses the whole file, like the others.
//
// TRADING INTELLIGENCE V1 — a fifth OPTIONAL section, the findings the trader ADOPTED as a rule, with their evidence as it
// was then (intel/findingStore.js):
//     findingAdoptions?: { v: 1, owner, items: [ … ] }  findingAdoptionsSha256?  counts.findingAdoptions?
//     limitHistory?: { v: 1, owner, events: [ … ] }  limitHistorySha256?  counts.limitHistory?   (Weekly Review V1: the
//       Session Check limit history — reached / undone / corrected with notes / CSV-adopted; additive restore, today held)
// same rules: written only when there are some; restore additive by id; an older build ignores the section.
//
// Restore never overwrites silently: notes not on the device are added, identical ones are left, and a note that
// differs from this device's copy is KEPT as it is unless the owner then chooses to replace exactly those notes. Flat
// answers are only ever added (an answer already on this device is left as it is). Commitments and assessments are
// added by id when missing and kept when present (identical or differing: the device's wins; counted). Reflections
// behave exactly like notes (add / same / differ-kept, the same separate "replace exactly these" step, listed with
// kind 'reflection'). Nothing on the device is removed.

import { sha256Hex } from '../review/sha256.js'
import { canonical } from '../review/archive.js'
import { readDayNotes, dayNotesRecord, NOTES_MAX, DAY_NOTE_VERSION } from '../journal/dayNoteStore.js'
import { readFlat, flatRecord, FLAT_MAX, FLAT_STORE_VERSION } from '../journal/flatStore.js'
import {
  readDiscipline, disciplineRecord, emptyDiscipline, DISCIPLINE_VERSION, COMMITMENTS_MAX, REFLECTIONS_MAX, ASSESSMENTS_MAX,
} from '../discipline/disciplineStore.js'
import { observationsSection, observationsDigest, readObservationsSection, planObservations, applyObservations } from '../intel/observationBackup.js'
import { plansSection, plansDigest, readPlansSection, planPlansRestore, applyPlansRestore } from '../execution/planStore.js'
import { guardSection, guardDigest, readGuardSection, planGuardRestore, applyGuardRestore } from '../guard/guardStore.js'
import { adoptSection, adoptDigest, readAdoptSection, planAdoptRestore, applyAdoptRestore } from '../intel/findingStore.js'
import { auditSection, auditDigest, readAuditSection, planAuditRestore, applyAuditRestore } from '../session/limitAudit.js'

export const DEVICE_NOTES_KIND = 'trading-cockpit/device-notes'
export const DEVICE_NOTES_VERSION = 1
export const MAX_DEVICE_NOTES_CHARS = 8_000_000
const ARCHIVE_KIND = 'trading-cockpit/trading-history-archive'
const PACKAGE_KIND = 'trading-cockpit/trade-review-lab-package'
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype'])
const DISC_KINDS = ['commitments', 'reflections', 'assessments']
const DISC_CAPS = { commitments: COMMITMENTS_MAX, reflections: REFLECTIONS_MAX, assessments: ASSESSMENTS_MAX }
const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v)
const count = (o) => Object.keys(o || {}).length

export const contentDigest = (dayNotes, flatChecks) => sha256Hex(canonical({ dayNotes, flatChecks }))
// over the stored discipline record as is ({ v, commitments, reflections, assessments })
export const disciplineDigest = (rec) => sha256Hex(canonical(rec))
const discCounts = (d) => ({ commitments: count(d.commitments), reflections: count(d.reflections), assessments: count(d.assessments) })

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

// { dayNotes, flatChecks, discipline? } (the device's in-memory objects; discipline omitted = none) -> { text, counts }
// | { error }. Built, then READ BACK with the same parser a restore uses: a file that would not restore is never offered.
// observations: { obs, owner } — this device's observation log and the signed-in user's scope (omitted / empty = none)
export function prepareDeviceNotes({ dayNotes, flatChecks, discipline, observations = null, tradePlans = null, guard = null, adoptions = null, limitHistory = null }, { createdAt, commit }) {
  const dn = JSON.parse(dayNotesRecord(dayNotes || {}))
  const fc = JSON.parse(flatRecord(flatChecks || {}))
  const dc = JSON.parse(disciplineRecord(discipline || emptyDiscipline()))
  const os = observations && observations.obs && observations.obs.length ? observationsSection(observations.obs, observations.owner) : null
  const ps = tradePlans && tradePlans.plans && tradePlans.plans.length ? plansSection(tradePlans.plans, tradePlans.owner) : null
  const gs = guard && (guard.versions.length || guard.pauses.length) ? guardSection(guard, guard.owner) : null
  const as = adoptions && adoptions.items && adoptions.items.length ? adoptSection(adoptions, adoptions.owner) : null
  const ls = limitHistory && limitHistory.events && limitHistory.events.length ? auditSection(limitHistory, limitHistory.owner) : null
  const o = {
    kind: DEVICE_NOTES_KIND, version: DEVICE_NOTES_VERSION, createdAt, app: { commit: String(commit ?? 'unknown') },
    note: 'Private: your daily notes, discipline records (reflections, commitments, self-assessments) and Journal sync flat-check answers from one browser. Restore it under More > Accounts & backup > Daily notes & discipline.',
    dayNotes: dn, flatChecks: fc, discipline: dc,
    counts: { dayNotes: count(dn.notes), flatChecks: count(fc.checks), ...discCounts(dc) },
    contentSha256: contentDigest(dn, fc),
    disciplineSha256: disciplineDigest(dc),
  }
  if (os) { o.observations = os; o.observationsSha256 = observationsDigest(os); o.counts.observations = os.obs.length }
  if (ps) { o.tradePlans = ps; o.tradePlansSha256 = plansDigest(ps); o.counts.tradePlans = ps.plans.length }
  if (gs) { o.disciplineGuard = gs; o.disciplineGuardSha256 = guardDigest(gs); o.counts.disciplineGuard = gs.versions.length + gs.pauses.length }
  if (as) { o.findingAdoptions = as; o.findingAdoptionsSha256 = adoptDigest(as); o.counts.findingAdoptions = as.items.length }
  if (ls) { o.limitHistory = ls; o.limitHistorySha256 = auditDigest(ls); o.counts.limitHistory = ls.events.length }
  const text = JSON.stringify(o)
  const back = parseDeviceNotes(text)
  if (back.error) return { error: `the file did not verify, so it was not offered: ${back.error}` }
  if (back.counts.dayNotes !== count(dayNotes)) return { error: 'some notes could not be written to the file' }
  const want = discCounts(discipline || emptyDiscipline())
  if (DISC_KINDS.some((k) => back.counts[k] !== want[k])) return { error: 'some discipline records could not be written to the file' }
  if ((back.counts.observations || 0) !== (os ? os.obs.length : 0)) return { error: 'some readiness observations could not be written to the file' }
  if ((back.counts.tradePlans || 0) !== (ps ? ps.plans.length : 0)) return { error: 'some trade plans could not be written to the file' }
  if ((back.counts.disciplineGuard || 0) !== (gs ? gs.versions.length + gs.pauses.length : 0)) return { error: 'some discipline guard records could not be written to the file' }
  if ((back.counts.findingAdoptions || 0) !== (as ? as.items.length : 0)) return { error: 'some adopted findings could not be written to the file' }
  if ((back.counts.limitHistory || 0) !== (ls ? ls.events.length : 0)) return { error: 'some limit history could not be written to the file' }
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

// text -> { dayNotes, flatChecks, discipline, accounts, counts, createdAt } | { error }. Never throws.
// discipline is emptyDiscipline() (counts 0) for a file without the section (a V1.8 file).
export function parseDeviceNotes(text) {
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
    // the OPTIONAL discipline section (V1.9): absent = no records; present = verified like the notes, refused whole
    let discipline = emptyDiscipline()
    if (o.discipline !== undefined) {
      const dc = o.discipline
      if (!isObj(dc) || dc.v !== DISCIPLINE_VERSION || DISC_KINDS.some((k) => !isObj(dc[k]))) return { error: 'the discipline records in the file are malformed' }
      const raw = discCounts(dc)
      if (DISC_KINDS.some((k) => raw[k] > DISC_CAPS[k])) return { error: 'the file holds more discipline records than this device can keep' } // cheap, before the digest
      if (typeof o.disciplineSha256 !== 'string' || disciplineDigest(dc) !== o.disciplineSha256) return { error: 'checksum mismatch — the discipline records in the file were changed or damaged after it was saved' }
      discipline = readDiscipline(JSON.stringify(dc))
      if (canonical(discipline) !== canonical({ commitments: dc.commitments, reflections: dc.reflections, assessments: dc.assessments })) return { error: 'a discipline record in the file is malformed' }
    }
    const dcounts = discCounts(discipline)
    // counts for the section may be absent (a V1.8 file never writes them); present, they must match
    if (DISC_KINDS.some((k) => o.counts[k] !== undefined && o.counts[k] !== dcounts[k])) return { error: 'the file’s counts do not match its content' }
    // the OPTIONAL observations section (Trading Intelligence V1.1): absent = none; present = verified, refused whole
    let observations = null
    if (o.observations !== undefined) {
      if (typeof o.observationsSha256 !== 'string' || observationsDigest(o.observations) !== o.observationsSha256) return { error: 'checksum mismatch — the readiness observations in the file were changed or damaged after it was saved' }
      const r = readObservationsSection(o.observations)
      if (r.error) return { error: r.error }
      if (o.counts.observations !== r.obs.length) return { error: 'the file’s counts do not match its content' }
      observations = r
    } else if (o.observationsSha256 !== undefined || o.counts.observations !== undefined) return { error: 'the file names readiness observations it does not hold' }
    // the OPTIONAL trade plans section (Execution Intelligence V1): same rules
    let tradePlans = null
    if (o.tradePlans !== undefined) {
      if (typeof o.tradePlansSha256 !== 'string' || plansDigest(o.tradePlans) !== o.tradePlansSha256) return { error: 'checksum mismatch — the trade plans in the file were changed or damaged after it was saved' }
      const r = readPlansSection(o.tradePlans)
      if (r.error) return { error: r.error }
      if (o.counts.tradePlans !== r.plans.length) return { error: 'the file’s counts do not match its content' }
      tradePlans = r
    } else if (o.tradePlansSha256 !== undefined || o.counts.tradePlans !== undefined) return { error: 'the file names trade plans it does not hold' }
    // the OPTIONAL discipline guard section (Discipline Guard V1): same rules
    let guard = null
    if (o.disciplineGuard !== undefined) {
      if (typeof o.disciplineGuardSha256 !== 'string' || guardDigest(o.disciplineGuard) !== o.disciplineGuardSha256) return { error: 'checksum mismatch — the discipline guard records in the file were changed or damaged after it was saved' }
      const r = readGuardSection(o.disciplineGuard)
      if (r.error) return { error: r.error }
      if (o.counts.disciplineGuard !== r.versions.length + r.pauses.length) return { error: 'the file’s counts do not match its content' }
      guard = r
    } else if (o.disciplineGuardSha256 !== undefined || o.counts.disciplineGuard !== undefined) return { error: 'the file names discipline guard records it does not hold' }
    // the OPTIONAL adopted-findings section (Trading Intelligence V1): same rules
    let adoptions = null
    if (o.findingAdoptions !== undefined) {
      if (typeof o.findingAdoptionsSha256 !== 'string' || adoptDigest(o.findingAdoptions) !== o.findingAdoptionsSha256) return { error: 'checksum mismatch — the adopted findings in the file were changed or damaged after it was saved' }
      const r = readAdoptSection(o.findingAdoptions)
      if (r.error) return { error: r.error }
      if (o.counts.findingAdoptions !== r.items.length) return { error: 'the file’s counts do not match its content' }
      adoptions = r
    } else if (o.findingAdoptionsSha256 !== undefined || o.counts.findingAdoptions !== undefined) return { error: 'the file names adopted findings it does not hold' }
    // the OPTIONAL Session Check limit history (Weekly Review V1): same rules
    let limitHistory = null
    if (o.limitHistory !== undefined) {
      if (typeof o.limitHistorySha256 !== 'string' || auditDigest(o.limitHistory) !== o.limitHistorySha256) return { error: 'checksum mismatch — the limit history in the file was changed or damaged after it was saved' }
      const r = readAuditSection(o.limitHistory)
      if (r.error) return { error: r.error }
      if (o.counts.limitHistory !== r.events.length) return { error: 'the file’s counts do not match its content' }
      limitHistory = r
    } else if (o.limitHistorySha256 !== undefined || o.counts.limitHistory !== undefined) return { error: 'the file names a limit history it does not hold' }
    return { dayNotes, flatChecks, discipline, observations, tradePlans, guard, adoptions, limitHistory, accounts: accountsOf(dayNotes), counts: { dayNotes: rawNotes, flatChecks: rawChecks, ...dcounts, ...(observations ? { observations: observations.obs.length } : {}), ...(tradePlans ? { tradePlans: tradePlans.plans.length } : {}), ...(guard ? { disciplineGuard: guard.versions.length + guard.pauses.length } : {}), ...(adoptions ? { findingAdoptions: adoptions.items.length } : {}), ...(limitHistory ? { limitHistory: limitHistory.events.length } : {}) }, createdAt: o.createdAt }
  } catch { return { error: 'the file could not be checked safely — it is damaged or not a daily notes file' } }
}

const sameNote = (a, b) => canonical(a) === canonical(b)
const splitId = (id) => { const bar = id.lastIndexOf('|'); return { account: id.slice(0, bar), day: id.slice(bar + 1) } }
const copyDiscipline = (d) => ({ commitments: { ...((d && d.commitments) || {}) }, reflections: { ...((d && d.reflections) || {}) }, assessments: { ...((d && d.assessments) || {}) } })

// What a restore of `incoming` (parseDeviceNotes result) into this device's `local` would do. PURE.
// -> { add: [id], same: [id], differ: [{ kind: 'note' | 'reflection', id, account, day, local, incoming }],
//      flatAdd, flatKept, overCap, flatOverCap,
//      disc: { addCommitments: [id], keptCommitments, addAssessments: [id], keptAssessments, addReflections: [id],
//              sameReflections: [id], overCap }, incoming }
// disc.kept*: present on this device, identical or differing — the device's copy wins. disc.overCap: adding the listed
// ids would take one of the three past what this device keeps — the lists still name them; apply then adds none of them.
export function planNotesRestore(local, incoming) {
  const mine = local.dayNotes || {}, myFlat = local.flatChecks || {}, myDisc = copyDiscipline(local.discipline)
  const inDisc = incoming.discipline || emptyDiscipline()
  const add = [], same = [], differ = []
  for (const id of Object.keys(incoming.dayNotes).sort()) {
    const cur = mine[id]
    if (!cur) add.push(id)
    else if (sameNote(cur, incoming.dayNotes[id])) same.push(id)
    else differ.push({ kind: 'note', id, ...splitId(id), local: cur, incoming: incoming.dayNotes[id] })
  }
  const flatKeys = Object.keys(incoming.flatChecks)
  const flatNew = flatKeys.filter((k) => !myFlat[k]).length
  const flatOverCap = Object.keys(myFlat).length + flatNew > FLAT_MAX
  const flatAdd = flatOverCap ? 0 : flatNew // what will actually be added
  const addCommitments = [], addAssessments = [], addReflections = [], sameReflections = []
  let keptCommitments = 0, keptAssessments = 0, differCommitments = 0, differAssessments = 0 // kept = present here (the device wins); differ = of those, not identical — said, never applied
  for (const id of Object.keys(inDisc.commitments || {}).sort()) { if (myDisc.commitments[id]) { keptCommitments++; if (!sameNote(myDisc.commitments[id], inDisc.commitments[id])) differCommitments++ } else addCommitments.push(id) }
  for (const id of Object.keys(inDisc.assessments || {}).sort()) { if (myDisc.assessments[id]) { keptAssessments++; if (!sameNote(myDisc.assessments[id], inDisc.assessments[id])) differAssessments++ } else addAssessments.push(id) }
  for (const id of Object.keys(inDisc.reflections || {}).sort()) {
    const cur = myDisc.reflections[id]
    if (!cur) addReflections.push(id)
    else if (sameNote(cur, inDisc.reflections[id])) sameReflections.push(id)
    else differ.push({ kind: 'reflection', id, ...splitId(id), local: cur, incoming: inDisc.reflections[id] })
  }
  const discOverCap = count(myDisc.commitments) + addCommitments.length > COMMITMENTS_MAX
    || count(myDisc.reflections) + addReflections.length > REFLECTIONS_MAX
    || count(myDisc.assessments) + addAssessments.length > ASSESSMENTS_MAX
  return {
    add, same, differ, flatAdd, flatKept: flatKeys.length - flatNew,
    overCap: Object.keys(mine).length + add.length > NOTES_MAX,
    flatOverCap, // the flat answers are then not added (Journal sync asks them again)
    disc: { addCommitments, keptCommitments, differCommitments, addAssessments, keptAssessments, differAssessments, addReflections, sameReflections, overCap: discOverCap },
    // readiness observations (intel/observationBackup.js): local.observations = { obs, invalid }, local.scope, local.today,
    // local.knownHistories — what the restore would do with the file's section
    obs: planObservations(local.observations || { obs: [], invalid: false }, incoming.observations || null, { scope: local.scope, today: local.today, knownHistories: local.knownHistories || null }),
    plans: planPlansRestore(local.tradePlans || { plans: [], invalid: false }, incoming.tradePlans || null, { scope: local.scope, now: local.now }),
    guard: planGuardRestore(local.guard || { versions: [], pauses: [], invalid: false }, incoming.guard || null, { scope: local.scope }),
    adoptions: planAdoptRestore(local.adoptions || { items: [], invalid: false }, incoming.adoptions || null, { scope: local.scope }),
    limitHistory: planAuditRestore(local.limitHistory || { events: [], invalid: false }, incoming.limitHistory || null, { scope: local.scope, today: local.today }),
    incoming,
  }
}

// true when the file holds nothing this device lacks and nothing differs (notes, flat answers, discipline records):
// a restore would change nothing. (A cap that would stop an add is NOT a no-op: the file does hold something new.)
export function restoreIsNoop(plan) {
  const d = plan.disc || { addCommitments: [], addAssessments: [], addReflections: [] }
  // observations: anything to add, or anything the trader should hear about (held today, too old, conflicts, another
  // user's, an unreadable log here) is shown, never answered with "everything is already here"
  const o = plan.obs || { status: 'none', add: [], conflicts: [], today: 0, tooOld: 0 }
  const obsQuiet = o.status === 'none' || (o.status === 'ok' && !o.add.length && !o.conflicts.length && !o.today && !o.tooOld)
  const pl = plan.plans || { status: 'none', add: [], kept: [] }
  const plansQuiet = pl.status === 'none' || (pl.status === 'ok' && !pl.add.length && !pl.kept.length)
  const gd = plan.guard || { status: 'none', addV: [], addP: [], kept: [] }
  const guardQuiet = gd.status === 'none' || (gd.status === 'ok' && !gd.addV.length && !gd.addP.length && !gd.kept.length)
  const ad = plan.adoptions || { status: 'none', add: [], kept: [] }
  const adoptQuiet = ad.status === 'none' || (ad.status === 'ok' && !ad.add.length && !ad.kept.length)
  const lh = plan.limitHistory || { status: 'none', add: [], today: 0 }
  const limitQuiet = lh.status === 'none' || (lh.status === 'ok' && !lh.add.length && !lh.today && !lh.tooOld)
  return limitQuiet && adoptQuiet && guardQuiet && plansQuiet && !plan.add.length && !plan.flatAdd && !plan.differ.length && !d.addCommitments.length && !d.addAssessments.length && !d.addReflections.length && obsQuiet
}

// The device's notes after the restore. replace: entries the owner chose to take from the file — only entries in
// plan.differ count, of either kind: a string id matches a differing NOTE only (a note and a reflection can share
// "<label>|<day>"); a { kind, id } matches one entry exactly. Nothing on the device is ever removed.
// -> { dayNotes, flatChecks, discipline }
export function applyNotesRestore(local, plan, { replace = [] } = {}) {
  const dayNotes = { ...(local.dayNotes || {}) }
  for (const id of plan.add) dayNotes[id] = plan.incoming.dayNotes[id]
  const flatChecks = { ...(local.flatChecks || {}) }
  if (!plan.flatOverCap) for (const [k, a] of Object.entries(plan.incoming.flatChecks)) if (!flatChecks[k]) flatChecks[k] = a
  const discipline = copyDiscipline(local.discipline)
  const inDisc = plan.incoming.discipline || emptyDiscipline()
  const disc = plan.disc || { addCommitments: [], addAssessments: [], addReflections: [], overCap: false }
  if (!disc.overCap) {
    for (const id of disc.addCommitments) if (!discipline.commitments[id]) discipline.commitments[id] = inDisc.commitments[id]
    for (const id of disc.addAssessments) if (!discipline.assessments[id]) discipline.assessments[id] = inDisc.assessments[id]
    for (const id of disc.addReflections) if (!discipline.reflections[id]) discipline.reflections[id] = inDisc.reflections[id]
  }
  const wanted = (d) => replace.some((r) => (typeof r === 'string' ? r === d.id && d.kind !== 'reflection' : isObj(r) && r.id === d.id && r.kind === d.kind))
  for (const d of plan.differ) {
    if (!wanted(d)) continue
    if (d.kind === 'reflection') discipline.reflections[d.id] = inDisc.reflections[d.id]
    else dayNotes[d.id] = plan.incoming.dayNotes[d.id]
  }
  // observations: the device log with the file's new ones appended (null = unchanged)
  const observations = applyObservations((local.observations && local.observations.obs) || [], plan.obs)
  const tradePlans = applyPlansRestore((local.tradePlans && local.tradePlans.plans) || [], plan.plans)
  const guard = applyGuardRestore(local.guard || { versions: [], pauses: [] }, plan.guard)
  const adoptions = applyAdoptRestore(local.adoptions || { items: [] }, plan.adoptions)
  const limitHistory = applyAuditRestore(local.limitHistory || { events: [] }, plan.limitHistory)
  return { dayNotes, flatChecks, discipline, ...(observations ? { observations } : {}), ...(tradePlans ? { tradePlans } : {}), ...(guard ? { guard } : {}), ...(adoptions ? { adoptions } : {}), ...(limitHistory ? { limitHistory } : {}) }
}

// The owner's second, separate choice: replace exactly the listed differing entries (notes, reflections) with the
// file's — and only while each is still the version that was shown (shown: [{ kind?, id, local }]; kind defaults to
// 'note'). Nothing else is added, changed or removed.
// -> { dayNotes, flatChecks, discipline } | { stale: true } (a listed entry changed or was removed since it was shown)
export function replaceDifferingNotes(local, incoming, shown) {
  const dayNotes = { ...(local.dayNotes || {}) }
  const discipline = copyDiscipline(local.discipline)
  const inDisc = incoming.discipline || emptyDiscipline()
  for (const d of shown) {
    const mine = d.kind === 'reflection' ? discipline.reflections : dayNotes
    const theirs = d.kind === 'reflection' ? (inDisc.reflections || {}) : incoming.dayNotes
    if (!mine[d.id] || !sameNote(mine[d.id], d.local) || !theirs[d.id]) return { stale: true }
    mine[d.id] = theirs[d.id]
  }
  return { dayNotes, flatChecks: { ...(local.flatChecks || {}) }, discipline }
}

// daily-notes-YYYY-MM-DD-HHmm.json (UTC), ASCII only
export function deviceNotesFilename(createdAtIso) {
  const iso = String(createdAtIso)
  const stamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso) ? `${iso.slice(0, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}` : 'undated'
  return `daily-notes-${stamp}.json`
}

// { count, accounts, lastAtMs } of the notes on this device (for "what is saved where")
export function notesSummary(notes) {
  const vals = Object.values(notes || {})
  return {
    count: vals.length,
    accounts: new Set(Object.keys(notes || {}).map((k) => k.slice(0, k.lastIndexOf('|')))).size,
    lastAtMs: vals.length ? Math.max(...vals.map((n) => n.atMs)) : null,
  }
}

// { commitments, active, reflections, assessments } of the discipline record on this device (for "what is saved where")
export function disciplineSummary(discipline) {
  const d = discipline || emptyDiscipline()
  const cs = Object.values(d.commitments || {})
  return { commitments: cs.length, active: cs.filter((c) => c && c.status === 'active').length, reflections: count(d.reflections), assessments: count(d.assessments) }
}
