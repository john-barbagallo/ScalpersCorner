// CLOUD HISTORY P3 — the device side of the three-way sync for EXTRA records (extras.js). PURE.
//
// The cloud side is P2's: sync.commit sends what this device changed since its base and lists, never overwrites, an item
// changed on both sides (a conflict). This module decides what the DEVICE does with the cloud's values afterwards, per
// record, with the sync base B (what both last agreed), this device's value L and the cloud's value C:
//   L = C                       nothing to do
//   conflict (open)             nothing: this device keeps its value; B stays as it was (no round can overwrite either side)
//   owner chose "the other's"   take C here
//   L = B (unchanged here)      take C here (an edit, an addition or a removal made on another device)
//   otherwise                   nothing now (changed here as well: the next commit sends it or lists the conflict)
// A take is applied to the device store with compare-and-swap (the item must still be L), so an edit typed meanwhile is
// never replaced. The base of a record moves to C only once THIS device holds C — for a store that applies later (the
// app's React state) when it has SAVED it — until then the take is remembered ("taken").
//
// THE EXTRAS BASE IS P3's OWN (linkStore xbaseKey, review BLOCKER 1): an older build (P2) records every cloud x.* record
// in the link's base without ever applying it to the stores, which would make records this device never received look
// removed here, and stale values look edited here. P3 never uses the link's x.* entries: it keeps what it really agreed
// under a key the older build never touches, so a rollback and a roll forward change nothing.
//
// Comparisons are by VALUE (the hash of the canonical value, extras.valueHash): a record written by an older build in
// another key order is the same value (review LOW 6). The base keeps the hash of the record AS STORED (what sync.commit
// compares against); the first commit after that rewrites it canonically, with no conflict.
import { recordId } from './codec.js'
import { decodeExtra, valueHash, KINDS, P3_KINDS } from './extras.js'

export const MAX_EXTRA_WRITES = 250 // extra records sent per round (a Firestore transaction holds 500 writes, history records included)
export const MAX_EXTRA_BYTES = 3_000_000 // and their values' size per round (a Firestore request holds 10 MiB)
export const MASS_REMOVAL_MIN = 10 // a round never removes more than half of a kind's records when that is more than this,
// nor EVERY record of a kind that has two or more (an emptied or unreadable store must never empty the cloud copy)

const idOf = (kind, key) => recordId({ kind, key })
const kindOf = (id) => id.slice(0, id.indexOf('~'))
const keyOf = (id) => decodeURIComponent(id.slice(id.indexOf('~') + 1))
const baseH = (b) => (b ? (b.h !== undefined ? b.h : null) : null)
export const isExtraId = (id) => typeof id === 'string' && id.startsWith('x.')

// the two bases as one (the history records from link.base, the extras from P3's own xbase only) and back
export function effectiveBase(link, xbase) {
  const records = Object.fromEntries(Object.entries(link.base.records).filter(([id]) => !isExtraId(id)))
  return { ...link.base, records: { ...records, ...(xbase || {}) } }
}
export function splitBase(base) {
  const hist = {}, x = {}
  for (const [id, b] of Object.entries(base.records)) (isExtraId(id) ? x : hist)[id] = b
  return { base: { ...base, records: hist }, xbase: x }
}

// collected (extras.collectExtras) -> Map id -> { kind, key, hash, value }
export const localMap = (collected) => new Map(collected.extras.map((x) => [idOf(x.kind, x.key), x]))
// the cloud's extras by id with the hash of their VALUE (pull().extras: deleted ones are not listed)
export const cloudMap = (cloud) => new Map((cloud || []).map((x) => [idOf(x.kind, x.key), { ...x, hash: valueHash(x.value) }]))

// A take that has now landed (this device holds its value) moves the base to the cloud record; one still pending (the device
// still holds the value it had) stays remembered; one overtaken by a NEW edit here is forgotten (the edit is then a change
// against the old base — a conflict if the cloud moved too, never a silent revert). -> { base, taken, changed }
export function settleTaken(base, taken, local, kinds) {
  const records = { ...base.records }
  const next = {}
  let changed = false
  for (const [id, t] of Object.entries(taken || {})) {
    if (!kinds.has(kindOf(id))) { next[id] = t; continue } // store unknown now: decide later
    const L = local.has(id) ? local.get(id).hash : null
    if (L === t.to) {
      if (t.toB == null) delete records[id]; else records[id] = { rev: records[id] ? records[id].rev : 0, h: t.toB }
      changed = true
    } else if (L === t.from) next[id] = t
    else changed = true
  }
  if (Object.keys(next).length !== Object.keys(taken || {}).length) changed = true
  return { base: changed ? { ...base, records } : base, taken: next, changed }
}

// What this round sends: every extra, except that at most MAX_EXTRA_WRITES CHANGED ones (additions, edits, removals) and
// MAX_EXTRA_BYTES of values go in one round, and a kind that would lose more than half of its records (when that is more
// than MASS_REMOVAL_MIN) or ALL of them (two or more) removes none. -> { extras, scope: Set<id>, partial, guarded: [kind] }
export function roundExtras(collected, base, { max = MAX_EXTRA_WRITES, maxBytes = MAX_EXTRA_BYTES } = {}) {
  const local = localMap(collected)
  const changed = new Map()
  for (const [id, x] of local) if (baseH(base.records[id]) !== x.hash) changed.set(id, x)
  const removals = new Map()
  for (const [id, b] of Object.entries(base.records)) {
    if (!isExtraId(id) || baseH(b) == null || local.has(id)) continue
    const kind = kindOf(id)
    if (!collected.removable(kind, keyOf(id))) continue
    if (!removals.has(kind)) removals.set(kind, [])
    removals.get(kind).push(id)
  }
  const guarded = []
  for (const [kind, ids] of removals) {
    const total = Object.entries(base.records).filter(([id, b]) => kindOf(id) === kind && baseH(b) != null).length
    const left = [...local.values()].filter((x) => x.kind === kind).length
    if ((ids.length > MASS_REMOVAL_MIN && ids.length * 2 > total) || (total >= 2 && left === 0)) { guarded.push(kind); removals.delete(kind) }
  }
  const all = [...changed.keys(), ...[...removals.values()].flat()].sort()
  const now = new Set()
  let bytes = 0
  for (const id of all) {
    if (now.size >= max) break
    const size = changed.has(id) ? JSON.stringify(changed.get(id).value).length + id.length : id.length
    if (now.size && bytes + size > maxBytes) break
    now.add(id); bytes += size
  }
  const extras = collected.extras.filter((x) => { const id = idOf(x.kind, x.key); return !changed.has(id) || now.has(id) })
  const scope = new Set([...removals.values()].flat().filter((id) => now.has(id)))
  // an extra still on the device but held back this round is not a removal either: commit only removes ids in scope
  return { extras, scope, partial: all.length > now.size, guarded }
}

// After the cloud copy was read back: what this device takes from it.
// cloud: pull().extras; cloudBase: the cloud's records (stored hash per id); conflicts / theirs: Set<id>
// -> { takes: [{ id, kind, key, raw, expect, to, toB }], held, old, ignored }
export function planTakes({ local, kinds, cloud, cloudBase, base, conflicts, theirs, ctx }) {
  const cloudBy = cloudMap(cloud)
  const ids = new Set()
  for (const id of local.keys()) ids.add(id)
  for (const id of cloudBy.keys()) ids.add(id)
  for (const id of Object.keys(base.records)) if (isExtraId(id)) ids.add(id)
  const takes = []
  let held = 0, old = 0, ignored = 0
  const commitments = new Set([...local.values()].filter((x) => x.kind === 'x.commit').map((x) => x.key))
  for (const id of [...ids].sort()) {
    const kind = kindOf(id)
    if (!kinds.has(kind) || !KINDS[kind]) continue
    if (conflicts.has(id)) continue
    const L = local.has(id) ? local.get(id).hash : null
    const C = cloudBy.has(id) ? cloudBy.get(id).hash : null
    const B = baseH(base.records[id])
    if (L === C) continue
    const chosen = theirs.has(id)
    if (!(chosen || L === B)) continue
    let raw = null
    if (C != null) {
      raw = decodeExtra(kind, keyOf(id), cloudBy.get(id).value, ctx)
      if (raw == null) { ignored++; continue } // out of shape or another history's: never stored
      const h = KINDS[kind].hold(raw, ctx)
      if (h === 'held') { held++; continue }
      if (h === 'old') { old++; continue }
    } else if (!chosen && !KINDS[kind].removable(keyOf(id), ctx, { commitments })) continue // the owner's explicit choice applies even to a kind never removed automatically
    takes.push({ id, kind, key: keyOf(id), raw, expect: L, to: C, toB: baseH(cloudBase[id]) })
  }
  return { takes, held, old, ignored }
}

// The extras base this device keeps after the round: the cloud's records, EXCEPT every one this device does not hold with
// the cloud's VALUE (open conflicts, held / refused / not-yet-landed takes, stores unknown this round) keeps its OLD entry.
// -> { base, taken } (taken: the takes that have not landed yet)
export function baseAfter({ cloudBase, oldBase, local, kinds, takes, conflicts, cloud }) {
  const cloudBy = cloudMap(cloud)
  const records = { ...cloudBase.records }
  const ids = new Set([...Object.keys(records), ...Object.keys(oldBase.records)].filter(isExtraId))
  for (const id of ids) {
    const C = cloudBy.has(id) ? cloudBy.get(id).hash : null
    const L = kinds.has(kindOf(id)) && local.has(id) ? local.get(id).hash : null
    const same = kinds.has(kindOf(id)) && L === C && !conflicts.has(id)
    if (same) continue
    if (oldBase.records[id]) records[id] = oldBase.records[id]; else delete records[id]
  }
  const taken = {}
  for (const t of takes) {
    const L = local.has(t.id) ? local.get(t.id).hash : null
    if (L !== t.to) taken[t.id] = { from: t.expect ?? null, to: t.to ?? null, toB: t.toB ?? null }
  }
  return { base: { ...cloudBase, records }, taken }
}

// group takes per device store, for one update call each
export function takesByStore(takes) {
  const by = new Map()
  for (const t of takes) { const s = KINDS[t.kind].store; if (!by.has(s)) by.set(s, []); by.get(s).push({ kind: t.kind, key: t.key, raw: t.raw, expect: t.expect }) }
  return by
}
export { P3_KINDS }
