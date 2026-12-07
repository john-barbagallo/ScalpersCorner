# Data export schema + manual restore

The **Backup → Export all data** action (owner-only, in the cockpit) downloads a single verified JSON of the
two Firestore collections that hold irreplaceable data: your **journal** and your **Shadow Ledger**. The repo
is on GitHub; the data is not — this is the only backup path, and `SHADOW_LEDGER_LAW` permits no re-takes.

**Restore is a deliberately MANUAL procedure (below) — there is no in-app restore button.** An automated write
path into the append-only Shadow Ledger would be a hole in the exact integrity wall the ledger depends on.
Restore is a human act, once, with intent.

---

## Envelope

```json
{
  "exportSchemaVersion": 2,
  "exportedAt": "2026-07-29T14:30:45.123Z",   // ISO, when the export was generated
  "appCommit": "8afad86",                       // the app's git commit at build time
  "collections": {
    "journal": { "path": "users/{uid}/journal", "count": <n>, "docs": [ <doc>, ... ] },
    "shadow":  { "path": "users/{uid}/shadow",  "count": <n>, "docs": [ <doc>, ... ] },
    "fills":   { "path": "users/{uid}/fills",   "count": <n>, "docs": [ <doc>, ... ] }
  }
}
```

- **Collections covered (v2):** `users/{uid}/journal`, `users/{uid}/shadow`, and `users/{uid}/fills` — the
  **only** three subcollections under the owner uid (confirmed against `firestore.rules`). There is **no**
  user-settings or config collection in Firestore (app settings live in `.env` / build config), so nothing
  else needs backing up here.
- **Schema version:** `2` adds `fills`. **A `v1` export legitimately has NO `fills` key** — it predates
  raw-fill persistence (E.5). That is *not* a missing-data error; a v1 backup was complete for its time.
- **`fills` = persisted RAW Tradovate fills** (`users/{uid}/fills/{fillId}`), keyed by the Tradovate fill id.
  Each doc holds the immutable raw fill — `{ id, contractId, action, qty, price, timestamp }` — the source
  facts round-trips are *derived* from. They are persisted so a derived round-trip cannot vanish when
  Tradovate's `/fill/list` window rolls off, and so any future derivation fix re-derives correctly. The
  collection is append-only (create + read; no update/delete), like the shadow ledger.
- **Schema version `3`** (Session Management & Risk Intelligence V1, 2026-10-27) adds
  `"sessions": { "path": "users/{uid}/sessions", ... }` — one document per ES trade date holding the session plan and
  the owner-confirmed end-of-session declaration (with the CSV evidence and Journal comparison kept beside it). Only
  "Export all data" includes it; the server reset's required backup is still a v2 envelope of journal / shadow / fills
  (the HOLD reset release must add sessions to its targets and backup before it ships). Restore: `setDoc` at the trade
  date id with the document's own fields; the rules allow create (owner, current reset generation, shape-checked) and
  no delete.
- `count` is the Firestore snapshot `.size` at read time; the export is **verified** by comparing it against
  the number of serialized docs (a mismatch is a hard failure — see below).

## Per-doc shape

```json
{ "id": "<original Firestore document ID>", "data": { ...encoded fields... } }
```

- **Document IDs are preserved verbatim.** Restore recreates each doc at its original path/id — this is what
  keeps trip-key dedupe (journal `importedTripKey`) and the Shadow Ledger's append-only lineage intact.
- **No field is dropped, normalized, or migrated.** Legacy/unknown fields (pre-`schemaVersion`-2 records, any
  leftover `newsFlag`, etc.) are carried through exactly as stored.
- **Nulls, nested objects, and arrays** survive intact.

## Timestamp serialization (lossless)

Firestore `Timestamp` values (e.g. `createdAt`, `outcomeAt`, `exitTs` server timestamps — integrity-critical
evidence on Shadow Ledger calls) are encoded as:

```json
"createdAt": { "$ts": { "seconds": 1751111111, "nanoseconds": 42 } }
```

This is **lossless** — seconds + nanoseconds, never a JS `Date`/millisecond coercion (which would drop
nanosecond precision or apply a timezone). To reconstruct on restore:

```js
import { Timestamp } from 'firebase/firestore'
// for any value shaped { $ts: { seconds, nanoseconds } }:
const t = new Timestamp(node.$ts.seconds, node.$ts.nanoseconds)
```

`decodeValue(node, (s, n) => new Timestamp(s, n))` from `src/export/serialize.js` does this walk for you.

## Verification (why an unverified export is not a backup)

On export, the app recounts the serialized docs per collection and compares to the Firestore snapshot size.
**Any mismatch is a hard failure with a visible error — the file is not treated as a valid backup.** The count
comparison is shown to you after every export; keep only exports that report all-✓.

---

## Manual restore procedure

> **After a trading-data reset (SERVER_RESET_ARCHITECTURE.md §25):** an export made before the reset — including the
> verified backup the reset requires — holds the erased records. Restoring it, even partly, **brings erased trades back by
> intent**. The database rules do not stop an Admin-SDK restore. Do this only as a deliberate decision, and record it.

Restore targets an **empty** target store (a fresh Firebase project, or after data loss). You do **not**
merge-restore into a live append-only ledger — the Shadow Ledger's rules allow `create` only, so re-creating a
doc at an id that already exists would collide, and `update` is denied. Restore is create-into-empty.

**Order of operations:**

1. **Provision the target project** and publish the SAME `firestore.rules` (owner-only journal;
   `create`-only, no `update`/`delete` shadow). **Do not relax the rules for restore** — `setDoc` at a new id
   is a `create`, which the append-only rule already permits.
2. **Authenticate as the owner** (the uid the rules gate to), or run a one-off script with a Firebase Admin
   service account. There is intentionally no in-app restore UI.
3. **Recreate each doc at its ORIGINAL id.** For each collection, for each `{ id, data }`:
   ```js
   import { doc, setDoc, Timestamp } from 'firebase/firestore'
   const decoded = decodeValue(data, (s, n) => new Timestamp(s, n)) // reconstruct timestamps
   await setDoc(doc(db, 'users', uid, collectionName, id), decoded)  // ORIGINAL id — preserves lineage/dedupe
   ```
   Restore **journal**, **shadow**, and **fills** independently; within each, order doesn't matter (ids are
   explicit). `fills` recreates at the Tradovate fill id — its rules allow `create` only, same as `shadow`, so
   `setDoc` at a fresh id is a permitted create. (A v1 backup has no `fills` block — nothing to restore there.)
4. **Verify** by re-running the export against the restored store and confirming the counts match the backup's
   envelope counts.

**Why manual:** the append-only ledger's integrity depends on there being no automated write path that can
rewrite its history. A restore is a rare, deliberate, human-supervised recovery — not a feature, not a button.

---

*The repo is backed up on GitHub; the data is backed up by this export. Run it weekly, keep it off-machine,
and it is only a backup once the counts verify.*
