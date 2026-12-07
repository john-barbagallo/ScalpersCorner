# OPTIONAL rules hardening — Shadow Ledger V2 paper records (security review sec-L1)

Status: **PREPARED, NOT APPLIED.** `firestore.rules` is NOT changed by this note, and nothing here is deployed.
The shadow-ledger match block is part of the Shadow Ledger LAW surface (docs/SHADOW_LEDGER_LAW.md rule 2: append-only,
immutable). Any change to it needs an explicit owner decision (and, if the LAW text is affected, a LAW amendment); the
client-side read validation in `src/shadow/paper.js` (`paperRecordError`, duplicate-id handling in
`assemblePaperTrades`) already makes forged or colliding paper records show as invalid and never scored.

## Why

`src/shadow/firestore.js` (LAW-hashed, not edited) reads events as `{ id: d.id, ...d.data() }`. A document whose DATA
carries an `id` field therefore replaces its own document id on the client. Today the rules admit any create under
`users/{uid}/shadow/{eventId}` for the member, so the member's own client (or a hand-written request with the member's
token) can store arbitrary keys and sizes under the paper kinds. Only the member can write their own ledger, so this is
self-harm / integrity hardening, not a cross-user exposure.

## Proposed rule text (exam kinds untouched)

Replace the single `allow read, create` line with a read line plus a create line that leaves the exam's own events
(`kind` other than the paper kinds) exactly as admitted today:

```
match /users/{userId}/shadow/{eventId} {
  allow read: if isMember(userId);
  allow create: if isMember(userId)
    && (!(request.resource.data.get('kind', '') in ['paper-call', 'paper-exit']) || validPaper(request.resource.data));
  allow update, delete: if false;
}
```

with, beside the other helper functions:

```
// Shadow Ledger V2 paper records: exactly what src/shadow/paperStore.js writes (schema 2), server time only
function validPaper(d) {
  return d.schema == 2 && d.createdAt == request.time && !('id' in d)
    && (d.kind == 'paper-call'
      ? d.keys().hasOnly(['kind', 'schema', 'instrument', 'direction', 'entry', 'stop', 'target', 'size', 'setupTag', 'reason', 'economics', 'createdAt'])
        && d.keys().hasAll(['kind', 'schema', 'instrument', 'direction', 'entry', 'stop', 'size', 'createdAt'])
        && d.instrument is string && d.instrument.size() <= 16
        && d.direction in ['long', 'short']
        && d.entry is number && d.stop is number
        && (!('target' in d) || d.target == null || d.target is number)
        && d.size is int && d.size >= 1 && d.size <= 100
        && (!('setupTag' in d) || (d.setupTag is string && d.setupTag.size() <= 40))
        && (!('reason' in d) || (d.reason is string && d.reason.size() <= 280))
        && (!('economics' in d) || (d.economics is map && d.economics.keys().hasOnly(['tick', 'pointValue', 'tickValueCents'])))
      : d.keys().hasOnly(['kind', 'schema', 'paperId', 'exitPrice', 'note', 'createdAt'])
        && d.paperId is string && d.paperId.size() > 0 && d.paperId.size() <= 200
        && d.exitPrice is number
        && (!('note' in d) || (d.note is string && d.note.size() <= 280)));
}
```

Notes:
- `createdAt == request.time` holds because `paperStore.js` writes `serverTimestamp()`.
- `makePaperCall` writes `target: null` when there is no target; `clean()` (JSON round trip) keeps `null`, so `target`
  may be present as null.
- `entry` / `stop` / `exitPrice` are written as JSON numbers; Firestore may store whole prices as integers, so the rules
  use `is number` (int or float), never `is float`.

## Before adopting (owner decision)

1. Run the existing shadow / LAW emulator tests plus new allow/deny cases for both paper kinds against a demo-* project
   (tools/pcplan-emulator/run.cjs with `RULES_FILE`), including: exam `call` / `exit` creates unchanged; a paper-call
   with an `id` field, an extra key, schema 1 or 3, a client `createdAt`, a 281-char reason, or size 0 / 101 REFUSED.
2. Check that no paper record already stored would have been refused (reads are unaffected either way: rules only gate
   new creates).
3. Deploy order: rules first (no client change is required — the current client already writes this exact shape).
