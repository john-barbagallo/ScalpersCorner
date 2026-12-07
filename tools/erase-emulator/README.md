# Server-reset emulator harnesses (synthetic data, demo- projects ONLY)

Every script refuses any project id not starting with `demo-` and refuses to run without a local
`FIRESTORE_EMULATOR_HOST` (`guard.cjs`, tested by `guard.test.js` — review ruling F).

```
# Firestore + Auth emulators: the reset handler in-process with real emulator ID tokens
cd tools/erase-emulator
node mkrules.cjs ../../firestore.rules .out        # .out/current.rules, owner literal -> synthetic uid (never printed)
firebase emulators:exec --only firestore,auth --project demo-reset "node run-tests.cjs demo-reset"

# Functions + Hosting + Firestore + Auth emulators: real HTTP (Hosting rewrite + direct URL), CORS, secrets
cd ../..
npm run build                                       # dist/ for the Hosting emulator (no .env needed)
node tools/reset-functions-emulator/run.cjs demo-reset
```
`tools/reset-functions-emulator/run.cjs` builds a TEMPORARY functions tree in `tools/reset-functions-emulator/.out/functions`
(gitignored; real copies of `functions/*.js`, `package.json` and `node_modules` — never a junction or symlink — plus the
test-only entry `test-entry.cjs`, the only code that reads the `x-reset-test-fault` header; review ruling 6), creates the
SYNTHETIC `.secret.local` / `.env.local` inside that tree (after verifying both are gitignored), runs the suite on its own
config and ports, deletes the whole tree afterwards and checks that the sentinel secret never appears in a response or the
emulator output. Production `functions/` holds no fault hook (`functions/no-fault-hooks.test.js`). `rehearse.cjs` is the retired
Track A rehearsal (historical, emulator-only). Never point any of this at a real project.
