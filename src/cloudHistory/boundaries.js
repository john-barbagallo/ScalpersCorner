// CLOUD HISTORY P1 — the owner's export-boundary answers travel with the cloud copy. PURE.
//
// On a device the answers live in two local stores keyed by the check key (account + contract + covered period + the
// imported files: journal/flatStore.js "Yes" facts with their times, journal/flatOther.js "No" / "Not sure"). In the cloud
// each check key is ONE extra record (kind 'x.boundary', sync.js extras — never part of the history file or its
// checkpoint) holding both kinds of answer plus their provenance:
//   { checkKey, yes: { coverage?, coverageAtMs?, start?, … } | null, other: { coverage?: 'no'|'unsure', … } | null,
//     verifiedBy: 'owner' }
// PROVENANCE: the value holds only the answer (so re-sending the same answer is never a change or a conflict); WHERE it
// came from is the record's own metadata — the device that wrote it and its revision (sync.js pull extras) — and a "Yes"
// keeps the time it was ticked (…AtMs).
// Never evidence of anything by themselves: a "Yes" stays an owner-confirmed fact (verifiedBy 'owner'), a "No" / "Not
// sure" leaves the trades exactly as unproven as before — the same meaning they have on the device that answered them.
import { readFlat, flatRecord } from '../journal/flatStore.js'
import { readFlatOther, flatOtherRecord } from '../journal/flatOther.js'
import { sha256Hex } from '../review/sha256.js'

export const BOUNDARY_KIND = 'x.boundary'
const KEY_RE = /^flat-v1\|/
// the record key: a hash of the check key (a check key names files and can be long; the record keeps the full key)
export const boundaryRecordKey = (checkKey) => sha256Hex(checkKey).slice(0, 40)
// the same cleaning the local stores apply (an out-of-shape answer is dropped, never carried)
const cleanYes = (a) => (a ? readFlat(flatRecord({ 'flat-v1|k': a }))['flat-v1|k'] || null : null)
const cleanOther = (a) => (a ? readFlatOther(flatOtherRecord({ 'flat-v1|k': a }))['flat-v1|k'] || null : null)

// local answers -> extras for this history. keys: the check keys this history asks (journalCandidates(...).checks) —
// answers to other histories' questions stay on the device.
export function boundaryExtras({ flat = {}, other = {}, keys = null }) {
  const want = keys ? new Set(keys) : null
  const all = [...new Set([...Object.keys(flat), ...Object.keys(other)])].filter((k) => KEY_RE.test(k) && (!want || want.has(k))).sort()
  const out = []
  for (const checkKey of all) {
    const yes = cleanYes(flat[checkKey]), no = cleanOther(other[checkKey])
    if (!yes && !no) continue
    out.push({ kind: BOUNDARY_KIND, key: boundaryRecordKey(checkKey), value: { checkKey, yes, other: no, verifiedBy: 'owner' } })
  }
  return out
}

// a value as stored on this device: provenance is ignored for comparison (it says where an answer came from, not what it is)
export const sameAnswer = (a, b) => JSON.stringify([a.yes || null, a.other || null]) === JSON.stringify([b.yes || null, b.other || null])

// pulled extras -> { flat, other, provenance: { [checkKey]: {…} } } (anything out of shape is dropped, fail closed)
export function boundariesFromExtras(extras) {
  const flat = {}, other = {}, provenance = {}
  for (const x of extras || []) {
    if (x.kind !== BOUNDARY_KIND || !x.value || typeof x.value.checkKey !== 'string' || !KEY_RE.test(x.value.checkKey)) continue
    if (x.key !== boundaryRecordKey(x.value.checkKey)) continue
    const yes = cleanYes(x.value.yes), no = cleanOther(x.value.other)
    if (yes) flat[x.value.checkKey] = yes
    if (no) other[x.value.checkKey] = no
    if (yes || no) provenance[x.value.checkKey] = { verifiedBy: 'owner', device: typeof x.device === 'string' ? x.device : null, revision: Number.isSafeInteger(x.rev) ? x.rev : null, answeredAtMs: yes ? Math.max(0, ...Object.entries(yes).filter(([f]) => f.endsWith('AtMs')).map(([, v]) => v)) || null : null }
  }
  return { flat, other, provenance }
}

// cloud answers into this device's stores: ADDED only where this device has no answer of its own for that question;
// a question answered differently here keeps this device's answer and is reported (never silently replaced) — except one in
// `take`: the sync proved it unchanged here since the last sync, or the owner chose the other device's (syncer.js).
export function mergeBoundaries({ flat = {}, other = {} }, cloud, { take = null } = {}) {
  const nextFlat = { ...flat }, nextOther = { ...other }, added = [], differing = [], taken = []
  for (const k of take || []) {
    if (sameAnswer({ yes: flat[k], other: other[k] }, { yes: cloud.flat[k], other: cloud.other[k] })) continue
    delete nextFlat[k]; delete nextOther[k]
    if (cloud.flat[k]) nextFlat[k] = cloud.flat[k]
    if (cloud.other[k]) nextOther[k] = cloud.other[k]
    taken.push(k)
  }
  const keys = new Set([...Object.keys(cloud.flat), ...Object.keys(cloud.other)])
  for (const k of keys) {
    if (take && take.has(k)) continue
    const mine = { yes: flat[k] || null, other: other[k] || null }
    const theirs = { yes: cloud.flat[k] || null, other: cloud.other[k] || null }
    if (!mine.yes && !mine.other) {
      if (theirs.yes) nextFlat[k] = theirs.yes
      if (theirs.other) nextOther[k] = theirs.other
      added.push(k)
    } else if (!sameAnswer(mine, theirs)) differing.push(k)
  }
  return { flat: nextFlat, other: nextOther, added, differing, taken }
}
