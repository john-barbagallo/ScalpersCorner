# Trading History Archive — contract v1 (frozen before implementation; amended after the independent review, before any file was issued)

Authorised: owner approval to store actual historical executions, fills, prices and annotations in a portable file
on the owner's own computer (S4 authorisation, 2026-10-14). Not authorised: any upload (GitHub, Firebase, servers, third
parties). Browser-local only; explicit user-selected import; explicit user-triggered export. **Amended 2026-10-15
(owner authorisation, "Automatic Local Trading History Persistence"):** the same archive is also kept automatically
in browser IndexedDB on the trader's device — see §12. The file format below is unchanged.

## 1. Purpose and relation to the saved review

| | Saved review (package v1, unchanged) | Trading history archive (this contract) |
|---|---|---|
| `kind` | `trading-cockpit/trade-review-lab-package` | `trading-cockpit/trading-history-archive` |
| Holds trades | **No** — file identities only | **Yes** — every unique matched-lot row, verbatim |
| Restores without the CSVs | No (0 trades) | Yes — the full history |
| Ideas, notes, typed fees | Yes | Yes (same schema and validation) |
| Privacy class | Low (no prices / P&L) | **Private financial record** — treat like the CSV itself |

The saved review keeps its meaning and format. Loading a saved review never loads trades; restoring an archive never
reads a saved review. The archive is a strict superset of what the saved review carries.

## 2. File format

UTF-8 JSON, one object, written compactly. Top level (all required):

```jsonc
{
  "kind": "trading-cockpit/trading-history-archive",
  "schemaVersion": 1,
  "archiveId": "th-<32 lowercase hex>",      // identity of THIS history; created at the first save, kept forever
  "revision": 7,                             // +1 on every save of this archive (integer >= 1)
  "savedAt": "2026-10-14T21:05:00.000Z",
  "app": { "commit": "<build commit>" },
  "note": "Private trading record …",        // human-readable; ignored on restore
  "payload": { … },                          // §3 — the ONLY data restored
  "manifest": { … }                          // §5 — integrity + summary; verified, never trusted as data
}
```

## 3. Payload

```jsonc
"payload": {
  "imports": [ {                     // every accepted CSV import, in import order
      "importId": "<sha256 of the original CSV text>",   // 64 hex — the file's identity (re-import = no-op)
      "fileName": "Performance.csv", "accountLabel": "Eval A", "timeZone": "America/New_York",
      "variantId": "…" | null, "header": "<the CSV header line, verbatim>",
      "rowCount": 41, "firstMs": 0, "lastMs": 0,
      "reportedGrossCents": 0, "computedGrossCents": 0, "added": 3, "alreadyKnown": 38,
      "warnings": [ { "line": 7, "message": "…" } ]
  } ],
  "lots": [ {                        // each UNIQUE matched lot exactly once, sorted by uid
      "uid": "Eval A::900000000101|900000000102",       // account :: buyFillId|sellFillId  (lotUid)
      "importId": "<owner import — the import that first added it>",
      "line": 3,                                         // physical line in that file
      "text": "ESH6,-2,0,0.25,900000000101,…",           // the CSV row, verbatim
      "seenIn": ["<importId>", …]                        // every import that contained it (owner first)
  } ],
  "duplicates": [ { "lotUid", "importId", "fileName", "line", "firstLine" } ],   // exact repeats inside one file
  "conflicts":  [ { "lotUid", "reason", "kept": { "importId", "fileName", "line", "text" }, "other": { … } } ],
  "decisions": { "ideas": {…}, "nextIdeaNo": n, "tripNotes": {…} },              // = saved review v1 decisions
  "external":  { "reportRows", "reportGrossCents", "reportFeesCents", "reportNote", "dayFeesCents": {…} },
  "reviewBaseline": { "<tripKey>": "<trip fingerprint>" }                        // §7
}
```

**Why verbatim rows:** exact money, prices, timestamps, quantities, symbols and fill ids are preserved as written; no
float or time-zone re-encoding. Restore re-parses each import's rows with the accepted parser
(`parsePerformanceCsv`, the import's own header / account / time zone), so a restored lot is identical by construction
to the lot first imported. Each lot is stored once, however many overlapping exports contained it.

## 4. Identity

- **Account:** the account label typed at import (no `|`, ≤ 80 chars). Accounts are never merged: the same fill pair
  under two labels is a conflict (existing rule).
- **Lot:** `uid = account :: buyFillId|sellFillId`. Contract, prices, quantity and times are CONTENT, compared on
  every import (existing `sameLot`): same uid + different content = conflict.
- **Round trip:** `tripKey = account|contract|firstFillId|lastFillId` (existing reconstruction). Reconstruction is a
  pure function of the lot set, so it is not stored — it is recomputed and checked (§5).
- **Idea:** `I<n>` with `nextIdeaNo` (existing). Ideas reference trips by tripKey only.

## 5. Manifest and integrity

```jsonc
"manifest": {
  "algorithm": "SHA-256", "canonicalization": "JSON, object keys sorted, arrays in order, no whitespace",
  "payloadSha256": "<sha256(canonical(payload))>",
  "identitySha256": "<sha256(canonical({archiveId, revision, savedAt, payloadSha256}))>",   // binds identity to content
  "reconstructionSha256": "<sha256(canonical(trip fingerprints, in reconstruction order))>",
  "counts": { "imports", "lots", "trips", "ideas", "tripNotes", "conflicts", "duplicates" },
  "grossCents": <sum of lot gross>,
  "accounts": [ { "account", "firstTradeDate", "lastTradeDate", "trips", "lots" } ],
  "reconciled": true | false
}
```

Restore verifies, in order, and **rejects the whole file** on any failure (nothing is applied):

1. size ≤ 50 MB; valid JSON; nesting ≤ 32 levels; no `__proto__` / `constructor` / `prototype` key anywhere; the
   check never throws (any unexpected failure is a refusal);
2. `kind`, `schemaVersion === 1` (other versions: "unsupported version N — this app reads 1"), `archiveId`, `revision`;
3. every field's type and bound (≤ 250,000 lots, ≤ 5,000 imports, row text ≤ 2,000 chars, uid/importId formats);
4. `identitySha256` and `payloadSha256` match → detects truncation, accidental corruption and casual hand edits
   (including an edited archive id, revision or save time). See "What the checksums do NOT do" below;
5. decisions / external pass the saved-review validators (same rules as package v1);
6. every import's rows re-parse with **zero errors**, and every re-parsed lot's uid equals its stored uid;
7. the rebuilt state re-derives and the WHOLE manifest is recomputed from it: every count, `grossCents`, `accounts`
   (names, trade counts, first/last trade date), `reconciled` and `reconstructionSha256` must equal the file's →
   **export/restore reconstruction parity is checked on every restore**, not assumed. What the trader is shown
   (replace dialog, restore notice) comes from the recomputed summary, never from the file's own claims.

Export runs the same validation on the file it is about to download (build → serialise → parse → verify) and refuses
to download a file that would not restore.

### What the checksums do NOT do

The checksums are plain (unkeyed) SHA-256. They detect **corruption** — a damaged, truncated or partly edited file —
but they provide **no cryptographic authenticity**: anyone who edits the file deliberately and recomputes the
checksums can produce a file that passes steps 1–4. Steps 5–7 still bind such a file to internally consistent content
(rows that parse, lots that rebuild, a summary that matches its own data), but they cannot tell a genuine history from
a consistently forged one. The archive is a private file on the owner's own computer; protecting it from deliberate
tampering is the job of where it is kept, not of the format. A keyed signature would need a secret the browser app
cannot keep and is out of scope.

### Fields bound only by the checksum

Recomputed and compared on restore: the lots (from their rows), the trips, every manifest count, gross, accounts and
date ranges, and reconciliation. NOT recomputed (they describe each import as it happened and cannot be re-derived from
the de-duplicated rows): each import record's `rowCount`, `reportedGrossCents`, `computedGrossCents`, `added`,
`alreadyKnown`, `firstMs` / `lastMs` and `warnings`, and the `duplicates` list. These are protected against corruption
by `payloadSha256` only; a deliberately edited and re-checksummed file could change them (they feed the per-file
figures shown under "Imported files" and the report-row reconciliation check, never trade or P&L figures).

## 6. Restore semantics

- Restore REPLACES the Lab session (lots, imports, conflicts, ideas, notes, fees) atomically with the archive's
  content. There is no partial apply and no silent merge.
- Empty session → restored directly. Non-empty session → a replace-or-cancel decision showing both summaries; when
  the session has unsaved work the decision says so and offers "Save current history first".
- Same `archiveId` + same `payloadSha256` as the history already loaded → "already loaded — nothing changed".
- After a restore the history is "saved" (it equals a file on disk).
- Save: the unsaved guards (leave-page prompt, sign-out warning) clear when the download STARTS — the Lab cannot see
  the file arrive, so every message says "Download started" and asks the trader to check the downloads folder; nothing
  says "saved". Work that changed while the file was being built is not cleared.

## 7. Daily import, de-duplication and review marks

- New CSVs go through the unchanged `addImport`: identical file = no-op; overlapping rows = counted once
  (`seenIn` grows); same uid + different content = **conflict** (quarantined with both rows as evidence, the
  first-seen record kept); a conflict fails reconciliation, which withholds every aggregate (existing rule).
- **Review marks:** `reviewBaseline` records a fingerprint for every trip that an idea or a trade note references
  (tripKey, gross, qty, entry/exit times, trading day, fill ids, provisional flag). If a later import changes such a
  trip's reconstruction — or the trip disappears — the idea is listed **"needs review"** until the trader opens it and
  marks it reviewed (a changed trade's new fingerprint becomes the baseline; a vanished trade's entry is
  acknowledged and removed). Baseline entries no longer referenced by any idea or note are dropped. Orphaned
  references are listed, never deleted, never re-assigned.

## 8. Fees

The Performance CSV has no commission column. The archive keeps exactly the figures typed by the trader (report
totals, per-trading-day fees, note) with their existing labels; no per-trade fee is ever derived or allocated; net
P&L stays unavailable where fees are unknown. Daily fees are keyed by ES trade date (their coverage period).

## 9. Privacy and safety

Browser-local only: the archive is built and read in the tab; no network, no Firebase, no Tradovate API, no console
output of archive content. Browser storage: only the device copy of §12 (IndexedDB), nothing in localStorage. Filename: `trading-history-<YYYY-MM-DD>-<HHmm UTC>-r<revision>.json` (ASCII only; the time keeps
two files of the same revision — e.g. saved after restoring an older one — from overwriting each other).
The file is untrusted input on restore (§5). Archives and real CSVs are never committed to git.

## 10. Migration

v1 is the first version. A future v2 must ship a v1 reader (or refuse v1 with a clear message); a v1 reader refuses
any other version. The saved-review package v1 is untouched and remains importable.

## 11. Open questions (none HIGH)

- The trip fingerprint deliberately ignores annotation text; editing notes never triggers "needs review".
- `reportFeesCents` / `reportRows` / `reportGrossCents` describe "the report" — with several imports they apply to
  the trader's own reference total, unchanged from v0.1 semantics.

## 12. Device copy (IndexedDB) — added 2026-10-15

The Lab saves the history automatically in this browser profile so it reopens where the trader left it
(`src/review/localHistory.js`, `src/review/autosave.js`). **The stored value is a v1 archive (§2–§5) built with
`prepareArchive`** — the same build → serialise → parse → verify path as a download — so there is no second data
model; restoring it runs the full §5 verification and reconstruction parity.

- **One database per signed-in user** (review Phase B, 2026-10-15; `src/review/storageScope.js`): the scope is
  `u-` + the first 32 hex of SHA-256(`trading-cockpit/review-lab/storage-scope/v1|` + Firebase uid); the database
  and the BroadcastChannel are both named `tcrl-<scope>`. No uid, email or other readable identifier appears in a
  database name, key, stored record or channel name/message. The signed-out dev preview uses `tcrl-preview`.
  Anything that is not a valid scope gets no storage ("Local storage unavailable") — never a shared database.
  App keys the Lab by the scope, so a change of user unmounts the previous user's Lab (its in-memory trades go with
  it); its controller finishes its own queued write into its own database, then drops every reference and accepts
  nothing more. A queued write therefore can never reach another user's database.
- **Database version 1.** Store `history` (keyPath `id`): `current`, `previous` (the copy `current` replaced) and
  `legacy-decision`. Store `quarantine` (autoIncrement): unreadable copies set aside, at most 3.
- **Legacy unscoped database** `trading-cockpit-review-lab` (the first candidate; never deployed, may exist in dev
  browsers): never written, never claimed automatically. It is probed read-only (opening it never creates it). A
  valid copy is offered to the signed-in user — with its accounts and trade counts — for an explicit, confirmed
  import: full `parseArchive` validation, then the normal autosave (compare-and-swap) into that user's database. A
  corrupt copy is reported and never imported. The user's decision (imported / declined) is stored in THEIR
  database against that copy's fingerprint, so it is not offered again; the legacy copy is left untouched. Never
  offered in the preview. Note: on a shared browser profile any signed-in user is offered it — the trader decides.
- **Persistent storage:** after the first saved copy the Lab asks `navigator.storage.persist()` once; granted,
  denied or unsupported is shown in the privacy note. Denial or absence never blocks saving.
- **Record** `{ id, storeSchema: 1, localRevision, archiveText, archiveId, archiveRevision, payloadSha256, savedAt, tabId }`.
  `localRevision` counts commits of the device copy (compare-and-swap); `archiveRevision` is the archive's own
  `revision` (one more than any earlier copy of the same history, downloaded or stored).
- **Writes** are one readwrite transaction each, serialised per tab (changes made meanwhile collapse into one write of
  the latest state). A write is refused unless `current.localRevision` equals the revision the tab last committed or
  loaded; "Saved" is shown only after the transaction's `complete` event. An aborted / interrupted / over-quota
  transaction leaves the previous copy intact. Commits are announced on BroadcastChannel `trading-cockpit-review-lab`:
  a tab with nothing unsaved loads the newer copy; a tab with unsaved changes stops saving (conflict) until the
  trader loads the latest (after confirming the discard) or downloads that tab's history.
- **Startup:** the Lab refuses imports and edits until the device copy has been read (an open that does not answer
  within 8 s — e.g. blocked by another tab — ends as "Local storage unavailable" with an explanation). Valid →
  restored automatically; missing → empty Lab; corrupt or incompatible (newer `storeSchema`, archive version or
  database version) → explained, never overwritten or reset. Autosave stays off until the trader restores a file,
  opens the readable `previous` version (offered when it verifies; it opens in the tab only) and/or explicitly keeps
  the tab's history on the device. Keeping first moves the unreadable copy to `quarantine` — and only if `current`
  is still exactly the copy the trader was shown (fingerprint) and still unreadable; otherwise it is a conflict, so
  a second tab can never set aside a valid history another tab kept.
- **Set-aside copies:** at most 3. When full, "Keep" is refused with the reason; the trader can download the
  unreadable copies (the only way they leave the device) and then, on an explicit, confirmed request, remove the
  set-aside copies (refused if they changed since the download). Nothing is removed automatically.
- **Never stored as valid when it is not:** a state that cannot be archived (e.g. an import without its header line)
  is not written ("Save failed"); conflicts, duplicates and `reconciled: false` are stored exactly as §3/§5 define.
- **Bounds:** 50 MB per copy (as §5); quarantine 3. `previous` holds only the copy the LATEST write replaced: it is a
  one-step fallback for a damaged `current`, not a history of versions (after Clear and one more save it holds the
  empty history). Clear (confirmed) empties the device copy and says the Lab cannot bring it back; it always offers
  the backup download first while a device copy exists. Otherwise data leaves only when the browser's site data is
  cleared.
- **Write failures:** a failed request inside the write transaction aborts the whole transaction (no error handler
  suppresses it), so a partial write is never committed or reported as saved.
- **Migration:** a later version must read `storeSchema` 1 or refuse it with a message, and may replace a v1 record
  only after its successor is committed. A v1 reader refuses newer formats and never writes over them.
- **Privacy:** the copy stays in the browser profile and origin where it was saved; it is not a cloud backup and is
  not synced. It is kept separately per sign-in, but it is not encrypted: anyone with access to the browser
  profile's files could read it (the Lab says so).
  Text typed but not yet committed (blur / Enter) counts as unsaved work for the sign-out and leave-page warnings. "Save trading history" (download) remains the portable backup; the saved-review package is unchanged.
