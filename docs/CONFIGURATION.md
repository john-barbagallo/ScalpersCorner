# Configuration reference

Everything that differs between one self-hosted deployment and another, and where it lives.

## Client (`.env.production.local`, gitignored)

| Variable | Required | Meaning |
|---|---|---|
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` | yes, for sign-in | Your Firebase web app configuration. Public by design. Without the first three the app shows a setup notice. |
| `VITE_FEED_BASE_URL` | no | Base URL of the `vix` function for automatic VIX entry. Blank = manual entry only. On Hosting, the `/api/vix` rewrite already serves it same-origin. |

The test guard refuses to run tests while any of these is visible to the test mode. See [INSTALL.md](INSTALL.md).

**Development only** (the dev server, tests or a non-production build mode; a production build ignores them):

| Variable | Meaning |
|---|---|
| `VITE_FIREBASE_EMULATOR_HOST` | Connect Auth and Firestore to local emulators. Accepted only for a `demo-` project on `127.0.0.1`/`localhost`. |
| `VITE_FIREBASE_EMULATOR_AUTH_PORT`, `VITE_FIREBASE_EMULATOR_FIRESTORE_PORT` | Emulator ports (defaults 9099 and 8085). |
| `VITE_CLOUD_HISTORY=1`, `VITE_CLOUD_SYNC=1`, `VITE_ENABLE_ERASE=1`, `VITE_BUNDLE_PLAYBOOK=1`, `VITE_SIGNUP_ENABLED=true` | Turn the matching feature on outside a production build. |

## Production feature switches (`release.config.js`, committed)

A production build reads its features **only** from `release.config.js`, so a different release is a different commit.
See [ARCHITECTURE.md](ARCHITECTURE.md#feature-switches) for the table. `npm run check:dist` verifies the build against
it.

## Firebase project (`.firebaserc`)

The committed `.firebaserc` names `demo-scalperscorner`. The `demo-` prefix is the Firebase convention for a project
that exists only in the emulators, so nothing can be deployed to it by accident. Run `firebase use --add` to point the
CLI at your real project. `check:dist` checks that the built bundle carries the project id named in `.firebaserc`.

## Owner identity (`firestore.rules`, `functions/members-policy.js`)

Both hold the **same** owner UID literal, and `functions/members-policy.test.js` checks that they match. The shipped
value is `REPLACE_WITH_OWNER_UID`, which matches no account. Until you replace it, there is no owner and nobody can be
invited (fail-closed). To rotate the owner, change both and redeploy rules and functions.

## Registration

Self-service sign-up is **off** in two independent places:

- `firestore.rules` `openSignup()` returns `false`. Only invited members (`members/{uid}.status == 'active'`) and the
  owner are admitted.
- `release.config.js` `signup: false`. The production bundle contains no sign-up call.

Turning on public registration means changing both, redeploying, and accepting that anyone on the internet can create
an account and store data in your project (and on your bill). The project ships with it off and does not recommend
turning it on without rate limits and abuse monitoring of your own.

## Cloud Functions

| Function | Exposure | Configuration |
|---|---|---|
| `vix` | public, read-only | none. Fetches the public CBOE VIX history CSV. |
| `members` | signed-in; administrative actions owner-only | Params `WEB_API_KEY` (your Web API key, so Firebase sends invitation/reset emails; empty = the owner copies the link) and `APP_URL` (continue URL after the email). Set them in `functions/.env.<project-id>` (gitignored) or answer at deploy. |
| `accountSnapshot`, `accountFills` | owner-only | **Broker import is off** (`functions/import-policy.js`, a frozen constant). While off, no broker secret is bound and every request is answered `import-off`. |
| `resetTradingData` | not exported | Held by `functions/release-holds.js`. |

**Cross-origin allow-lists.** `MEMBER_ORIGINS` in `functions/members.js` and `RESET_ORIGINS` in `functions/index.js`
contain `your-project-id` placeholders. The app itself calls same-origin through Hosting rewrites, so these matter only
for direct cross-origin calls. A request always also needs a verified Firebase ID token.

## Instruments, sessions and fees

Contract specifications are in `src/instruments/` (sources: [cockpit2/FUTURES_INSTRUMENTS.md](cockpit2/FUTURES_INSTRUMENTS.md)).
The market calendar is in `src/session/`, and `node tools/release/check-calendar.mjs` fails when it covers fewer than
60 more days. Fee rates are entered by the user in the app.

## Engine tunables (`src/engine/config.js`)

All scoring, gate and sizing numbers live in one file. They are **example defaults**, not recommendations. No UI
control changes them. Edit the file if you want different numbers, and keep the tests green.
