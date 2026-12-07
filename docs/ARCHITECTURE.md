# Architecture overview

ScalpersCorner is a client-side **React 19 + Vite 6** single-page app. **Firebase 12** provides sign-in (Auth),
per-user storage (Firestore) and static hosting. Optional **Cloud Functions** (Node 22) serve a public VIX feed and
member management. Development uses **Node 24** (`.nvmrc`).

## Governing principle

The app is **advisory only**, and that is enforced in code and tests, not just stated:

- `goNoGo` is the logical AND of the hard gates. The grade and score never feed into it, so an A+ grade with a failed
  gate is still NO-GO.
- Readiness is **worst-of**: any factor below its floor fails. It is never a weighted average.
- Size output is always a labelled suggestion ("confirm before entry").
- There is no order entry, routing, modification or liquidation code. The optional broker account read is read-only,
  denies write-like endpoints by pattern (`functions/tradovate-core.js`) and is **off** by a frozen constant
  (`functions/import-policy.js`).

## Boot path

`index.html → src/main.jsx → AppBoundary → AuthGate → App.jsx`

`AuthGate` shows a setup notice when no Firebase configuration is present. The app is keyed by the signed-in uid, so
switching user remounts everything.

## Source layout

| Path | Role |
|---|---|
| `src/engine/` | **Pure, framework-free** gate, scoring and sizing logic. All tunables live in `src/engine/config.js`. No React imports. |
| `src/session/`, `src/feed/`, `src/risk/` | Session check, market calendar, VIX feed client, session plan and risk limits. |
| `src/import/` | Platform CSV adapters (`adapters/`), fill identity, import pipeline. |
| `src/review/` | Trade Review Lab: round-trip reconstruction (FIFO), fees, analytics, execution metrics, patterns, archives. |
| `src/journal/` | Journal entries, CSV-to-journal sync, calibration by playbook tag. |
| `src/intel/`, `src/discipline/`, `src/execution/`, `src/dashboard/` | Insights views over the user's own data. |
| `src/shadow/` | Shadow Ledger: paper calls graded against their own logged prices (append-only). |
| `src/cloudHistory/` | Optional cloud copy of review histories: codec, two-way sync, leadership between tabs. |
| `src/workspace/`, `src/account/` | Evaluation workspaces and account histories. |
| `src/auth/`, `src/onboarding/` | Email/password sign-in, verification, invite admission. |
| `src/storage/`, `src/backup/`, `src/export/`, `src/erase/` | Record guard (unreadable records are held, never overwritten), backups, "Export all data", erase (held by default). |
| `src/diag/` | Redacted in-app error list. |
| `src/ui/` | React components, theme and screens. |
| `functions/` | Cloud Functions: `vix`, `members`, `accountSnapshot`/`accountFills` (read-only, import off), `resetTradingData` (not exported while held). |
| `tools/release/` | Verification registry and gates (`npm run verify`). |
| `tools/*-emulator/` | Harnesses that run test suites against the Firebase emulators on `demo-*` projects. |

## Data stores

| Store | What lives there |
|---|---|
| **IndexedDB** (browser) | Trade histories, trade ideas, notes, chart screenshots, Review Lab state. |
| **localStorage** (browser) | Daily notes, session plans, commitments, guard state. |
| **Firestore**, per user `users/{uid}/…` | `journal`, `shadow` (append-only), `fills` (server-written only), `meta`, `sessions`, `workspace`, `evalAssignments`, optional `histories/{hid}/imports` and `records` (cloud copy, **not a backup**). |
| **Firestore**, global | `members`, `invites`, `adminAudit`, `rateLimits`, `ownerProof`. A final catch-all rule denies everything else. |

Firestore uses a memory cache only, so no Firestore data is persisted on the device by the SDK.

## Access model

- Email and password sign-in with email verification. No popup or redirect providers.
- **Invite-only admission.** A user is admitted when `members/{uid}.status == 'active'`, a record that only the
  `members` Function writes. The single **owner** (the uid in `firestore.rules` `owner()` and
  `functions/members-policy.js`) is always admitted and is the only account that can invite or manage members.
- **Open sign-up is off.** `openSignup()` in `firestore.rules` returns `false`, and `release.config.js` sets
  `signup: false`. Enabling public registration is a deliberate decision. See [CONFIGURATION.md](CONFIGURATION.md).
- Every per-user path is restricted to `request.auth.uid == userId` by the rules.

## Feature switches

A **production build** (`vite build`, mode `production`) takes every switch from `release.config.js` and ignores the
shell. The `VITE_*` switches work only in the dev server, in tests and in other build modes.

| Switch | Default | Meaning |
|---|---|---|
| `cloudHistory` | `true` | "Cloud copy" panel |
| `cloudSync` | `true` | Automatic two-way sync of the cloud copy |
| `signup` | `false` | Self-service sign-up screen |
| `eraseUi` | `false` | Erase entry points (held) |
| `bundlePlaybook` | `false` | Bundle `docs/registry/PLAYBOOK.md` into the build |
| `simulatedBroker` | `false` | Never true in a real build |

`npm run check:dist` verifies the built bundle against these switches, the release holds, the absence of secrets and
loopback endpoints, and that the build was made from a clean, committed tree.

## Backup and recovery

"Export all data" writes a verified JSON envelope (schema in [DATA_EXPORT_SCHEMA.md](DATA_EXPORT_SCHEMA.md)).
History archives follow [cockpit2/HISTORY_ARCHIVE_SPEC.md](cockpit2/HISTORY_ARCHIVE_SPEC.md). Restore is deliberately
manual. Git holds no user data.

## Verification

`tools/release/suites.mjs` is the single registry of test suites. Every test file in the repository must belong to
exactly one suite, so no test can be written and then never run.

| Suite | Command / needs |
|---|---|
| `unit` | `npx vitest run --maxWorkers=2` |
| `production-config` | `npx vitest run --config vitest.production.config.js` |
| `emulator-*` (10 suites) | Firebase CLI + Java 21; only `demo-*` projects on loopback |
| `artifact` | `npm run build && npm run check:dist` |
| `calendar`, `toolchain`, `dependency-reproducibility`, `dependency-advisories` | `node tools/release/check-*.mjs` |
| `browser-journeys`, `mobile` | Manual, with a receipt file |

`npm run verify` runs them against one exact, clean commit and prints **READY** or **BLOCKED** with reasons. A suite that
was not run is never counted as a pass. A **test guard** (`tools/test-guard.global.js`, `src/test/prodGuard.js`) aborts
the whole test run if any real Firebase configuration is visible to tests.
