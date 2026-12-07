# Known limitations

An honest list of what the Community Edition does not do, or does not do well yet. Corrections and fixes welcome (see
[CONTRIBUTING.md](../CONTRIBUTING.md)).

## Security and dependencies

- **Two open dependency advisories** in `@grpc/grpc-js` 1.9.16, pulled in by the Firebase JS SDK: GHSA-m9gg-hp2v-232j
  (high) and GHSA-f596-whhp-79r4 (low). No Firebase SDK release clears them yet. Details and assessment are in
  [SECURITY.md](../SECURITY.md#known-open-dependency-advisories). Because the project ships with no accepted
  advisories, the `dependency-advisories` verification suite reports **BLOCKED** until upstream fixes the pin.
- **One owner per deployment.** The owner UID is a literal in `firestore.rules` and `functions/members-policy.js`.
  There is no multi-admin model.
- **The owner UID ships as a placeholder** (`REPLACE_WITH_OWNER_UID`). This is fail-closed, but `npm run check:rules`
  reports that `owner()` is not a 28-character UID until you set yours. That is intended.

## Platform and hosting

- **The full app needs Firebase** (Auth and Firestore; Functions for VIX and members). Only the Trade Review Lab
  (`/lab-preview.html`) runs without it. There is no other backend.
- **Cloud Functions need the Firebase Blaze plan.** Without Functions, remove the `/api/*` rewrites from
  `firebase.json` (see [INSTALL.md](INSTALL.md)).
- **Node.js 24 only** (`package.json` `engines`). Functions run on Node 22.
- **English only, US futures only.** Instruments, sessions and the market calendar are CME-centred and in New York
  time.
- **The market calendar has a horizon.** It currently covers through **2027-12-31**.
  `node tools/release/check-calendar.mjs` (and the `calendar` suite) fails once fewer than 60 days remain. Someone has
  to add each new year.

## Features held or off

- **Broker account import is off** (`functions/import-policy.js`, a frozen constant). Turning it on is a code change.
  Tradovate's standard API access also excludes many prop-firm and evaluation accounts. CSV import is the supported
  path.
- **Erase and server reset are held.** The erase UI is not built into production bundles, and `resetTradingData` is
  not exported.
- **Self-service sign-up is off** (see [CONFIGURATION.md](CONFIGURATION.md#registration)).
- **The Tradovate custom indicators** that the original private project used are **not included**. Neither are the
  tests that exercised them.

## Defaults that are examples, not recommendations

- **Engine numbers** in `src/engine/config.js` are the original author's values. Three of them are still tagged
  `CONFIRM vs v3 manual` (readiness floors and VIX buckets). Treat them as placeholders.
- **The Shadow Ledger "exam"** uses frozen example values in `src/shadow/`: an MES cost model of $1.24 per side plus
  1 tick of slippage, a −15R kill switch and a fixed deadline of **2027-04-30** (`DEADLINE_ISO` in
  `src/shadow/stats.js`). After that date, change the deadline if you use the ledger. Integrity tests pin these files
  by hash on purpose, so update the pins when you change them.
- **The Playbook view** ships a synthetic example (`docs/registry/PLAYBOOK.md`). Replace it with your own.

## Code and history

- **No project history.** The repository starts from a single source snapshot of the original private project. Some
  provenance tests compare files against commits of that history. Without it they **skip visibly**
  (`src/review/acceptance-equivalence.test.js`, `src/review/feeReuse.test.jsx`). They don't pass silently.
- **Comments cite documents that are not included.** Many source comments reference internal design records, rulings
  or tickets of the original project (for example `docs/cockpit2/…`, `SC-0xx`, "review ruling"). Those documents were
  internal and are not published. The code and its tests are the reference.
- **File-format identifiers** keep their original names (`trading-cockpit/…` archive kinds, the
  `trading-cockpit-review-lab` IndexedDB database) so that existing exports stay readable.
- **The unit suite is slow** (about 15 minutes with two workers on a desktop PC). Run a subset with
  `npx vitest run <path>` while developing.
- **Two verification suites are manual** (`browser-journeys`, `mobile`), and **neither has been performed for the
  public source preview**. Neither has the local emulator walkthrough (INSTALL.md option 2). They are deferred to a
  later community milestone ([RELEASE_NOTES.md](../RELEASE_NOTES.md)). `npm run verify` reports BLOCKED until someone
  supplies receipts for them.
- **A configured copy fails two placeholder pins on purpose.** Once you set your own owner UID, the unit test that
  proves the published repository ships no owner, and the emulator test that pins the SHA-256 of the shipped
  `firestore.rules`, fail. See [INSTALL.md, "Verifying"](INSTALL.md#verifying).
- **The bundled font covers Latin text and common symbols only** (IBM's Latin1 and Pi subsets, upright style). Other
  scripts and italics use the system font.
- **Some tests are sensitive to machine load.** A few App and chart tests can time out on a busy machine. Rerun them
  alone (`npx vitest run <file>`). The Functions emulator suites (`emulator-members-http`,
  `emulator-reset-functions`) can fail every test with `User code failed to load … Timeout after 10000`: the Firebase
  CLI gives the Functions code 10 seconds to load. If that happens, check for a leftover `firebase-functions` process
  from the interrupted run, end it, and rerun the suite. A leftover process also blocks the next run's cleanup
  (`EPERM … .out\functions`).
- **Line endings matter to the integrity tests.** Several tests pin files by SHA-256. `.gitattributes` makes every
  checkout use LF. If you copy files in by another route, keep them LF.
