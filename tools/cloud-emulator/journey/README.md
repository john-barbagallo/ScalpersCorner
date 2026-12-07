# Cloud history P1 — browser journeys (LOCAL emulators, synthetic data only)

PC (1280x900) imports a synthetic Performance CSV, copies the history to the cloud (consent, progress, verified), imports a
second file and sends the change (verified revision 2). Two PHONE contexts (390x844 and 320x844, touch, their own browser
storage = another device) sign in, find the copy, open it read-only and reach Overview / Week / Performance / Findings.

```
# 1 emulators (demo-ch; ports 8287 / 9398)
firebase emulators:start --config tools/cloud-emulator/firebase.json --only firestore,auth --project demo-ch
# 2 synthetic owner + the branch rules with the owner literal swapped in memory -> user.json (gitignored location: copy
#   both scripts to a scratch folder first; user.json and screenshots are written next to the script)
node setup.cjs <path to firestore.rules> > user.json
# 3 the app against the emulators, with the Cloud copy panel built in
VITE_FIREBASE_API_KEY=demo-key VITE_FIREBASE_AUTH_DOMAIN=localhost VITE_FIREBASE_PROJECT_ID=demo-ch VITE_FIREBASE_APP_ID=demo-app \
VITE_FIREBASE_EMULATOR_HOST=127.0.0.1 VITE_FIREBASE_EMULATOR_AUTH_PORT=9398 VITE_FIREBASE_EMULATOR_FIRESTORE_PORT=8287 \
VITE_CLOUD_HISTORY=1 npx vite --port 5390 --strictPort
# 4 the journey (needs playwright-core in the scratch folder: npm i playwright-core@1.57.0; Chromium from ms-playwright)
#   mon.csv = src/test/fixtures/review/synthetic-performance.csv; tue.csv = one synthetic row on 2026-03-16
node journey.cjs
```
Never point any of this at a real project: src/firebase.js refuses emulators unless the project is demo-.

## The release receipts (browser-journeys and mobile)

`r1journey.cjs`, `p2journey.cjs`, `r2journey.cjs` (SC-R2: two tabs, conflicts, offline and evaluation during a round) and `p3journey.cjs`
(P3: plans, rules and notes between a PC and a phone, a named choice at 390 and 320) run against the **journey artifact**, not the dev server. Copy them, `setup.cjs` and the CSVs to a
scratch folder (unchanged: the receipt carries their hash). Every check id is on a list in `tools/release/manual.mjs`.

```
node tools/release/journey-artifact.mjs build <dir>                 # clean candidate -> build for the local emulators
npx vite preview --outDir <dir> --port 5390 --strictPort            # serve exactly those files
APP_URL=http://localhost:5390/ node r1journey.cjs                   # r1-run.json; then a fresh emulator and account:
APP_URL=http://localhost:5390/ FS_HOST=127.0.0.1:8287 node p2journey.cjs   # p2-run.json (user-p2.json = the new user.json)
APP_URL=http://localhost:5390/ FS_HOST=127.0.0.1:8287 node r2journey.cjs   # r2-run.json (a fresh emulator and account again: user-r2.json)
APP_URL=http://localhost:5390/ FS_HOST=127.0.0.1:8287 REPO=<worktree> node p3journey.cjs   # p3-run.json (fresh again: user-p3.json; REPO = the candidate's worktree)
node tools/release/journey-artifact.mjs receipts <dir> <out> r1-run.json p2-run.json r2-run.json p3-run.json
node tools/release/verify-release.mjs --journey-artifact <dir> --receipt-for browser-journeys=<out>/browser-journeys.json --receipt-for mobile=<out>/mobile.json --out <verify dir>
```
