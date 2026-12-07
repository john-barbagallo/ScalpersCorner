# Installation guide

Three ways to run ScalpersCorner, from least to most setup:

1. **Review Lab only.** Local, no account, no cloud.
2. **Local emulator stack.** The full app on your machine against the Firebase emulators, with no cloud project.
3. **Self-hosted on your own Firebase project.**

## Prerequisites

| Tool | Version | Needed for |
|---|---|---|
| Node.js | 24.x (`.nvmrc` pins the tested release) | everything |
| npm | bundled with Node | everything |
| Firebase CLI (`firebase-tools`) | 15.x (tested with 15.22.4) | options 2 and 3, emulator test suites |
| Java | 21 | Firestore/Auth emulators (option 2, emulator suites) |

```sh
git clone https://github.com/john-barbagallo/ScalpersCorner.git scalperscorner
cd scalperscorner
npm ci
npm ci --prefix functions
```

`npm ci` installs exactly what `package-lock.json` records. `tools/release/check-dependencies.mjs` checks that later.

## 1. Review Lab only

```sh
npm run dev
```

Open `http://localhost:5173/lab-preview.html`. This is a development entry point that renders the Trade Review Lab
with no sign-in and no Firebase. Import a CSV from [`examples/demo-data/`](../examples/demo-data/) to explore it with
synthetic trades. Data is kept in your browser's IndexedDB under a separate "preview" partition.

## 2. Local emulator stack

The full app, including sign-in, journal and Firestore rules, running against local emulators. The app connects to
emulators only for a `demo-` project on a loopback host (`src/firebase.js`). It refuses anything else.

1. Copy the example environment file:

   ```sh
   cp examples/local-demo/env.local-demo .env.development.local
   ```

2. Start the emulators with the example configuration. It uses the repository's own `firestore.rules`.

   ```sh
   firebase emulators:start --config examples/local-demo/firebase.json --project demo-scalperscorner
   ```

3. In the Emulator UI (`http://127.0.0.1:4000`, Authentication tab) add a user with an email and password, then copy
   its **UID**.
4. Make that user the owner **for this local run only**. In `firestore.rules`, replace `REPLACE_WITH_OWNER_UID` in
   `function owner()` with the UID. The emulator reloads the rules. Do not commit this change, and undo it when you
   are done (`git checkout firestore.rules`). While it is in place, one unit test fails on purpose (see
   [Verifying](#verifying)).
5. In another terminal, run `npm run dev`, open `http://localhost:5173/` and sign in.

This example starts only the Auth and Firestore emulators. **Member invitations and the VIX auto-fill need Cloud
Functions, which it does not start**, so those two features show an error here. The configuration uses the same rules
and ports as the automated emulator suites, but **this walkthrough has not yet been performed end to end in a browser
for this release** (see [RELEASE_NOTES.md](../RELEASE_NOTES.md)). Reports are welcome. Emulator data is discarded when
the emulators stop, unless you use `--export-on-exit`.

## 3. Self-hosting on your own Firebase project

> Use a **dedicated** Firebase project. Trading data (P&L, notes) is sensitive, so don't share the project with
> other apps.

1. **Create the project** in the Firebase console. Enable **Authentication → Email/Password** and create a
   **Firestore** database in production mode. Register a **Web app** and note its configuration.
2. **Point the CLI at it:**

   ```sh
   firebase login
   firebase use --add            # select your project; this rewrites .firebaserc
   ```

3. **Client configuration:** `cp .env.example .env.production.local` and fill in the `VITE_FIREBASE_*` values from
   step 1. These values are public by design. Security comes from Auth and the Firestore rules. All `.env*` files
   except `.env.example` are gitignored.

   Use `.env.production.local` rather than `.env`. Vite reads it only for production builds, and the **test guard
   refuses to run any test while a Firebase configuration is visible to the tests** (`src/test/prodGuard.js`). A plain
   `.env` is visible to tests, so `npm test` would abort, by design.
4. **Owner account.** Create your own user (Authentication → Users → Add user), copy its UID and put it in **both**:
   - `firestore.rules`: `function owner() { return '<your uid>'; }`
   - `functions/members-policy.js`: `const OWNER_UID = '<your uid>'`

   A test (`functions/members-policy.test.js`) fails if the two differ. Until you do this, the placeholder
   `REPLACE_WITH_OWNER_UID` matches no account, so nobody is the owner. Nobody can invite members and only invited
   members can use the app. This is fail-closed by design.
5. **Allowed origins for direct calls** (optional). The app calls Functions same-origin through the Hosting rewrites,
   which need no CORS. If you also want direct cross-origin calls, replace `your-project-id` in `MEMBER_ORIGINS`
   (`functions/members.js`) and `RESET_ORIGINS` (`functions/index.js`) with your project id, and add your custom domain
   if you have one.
6. **Deploy.** Cloud Functions require the Blaze (pay-as-you-go) plan. The Hosting rewrites in `firebase.json` point
   at the functions, so deploy them before Hosting:

   Run the configured-deployment checks in [Verifying](#verifying) first, then:

   ```sh
   firebase deploy --only firestore:rules,firestore:indexes
   firebase deploy --only functions
   npm run build && npm run check:dist
   firebase deploy --only hosting
   ```

   `check:dist` refuses a build made from uncommitted changes. Commit your configuration (`.firebaserc`, the owner
   UID, any allow-list changes; never an `.env*` file) first.
   If you don't want Functions, remove the four `/api/*` rewrites from `firebase.json`. The VIX auto-fill and member
   management will then be unavailable.
7. **Members.** Sign in as the owner and use *Tools & accounts → Accounts & backup → Members* to invite people.
   Optional Functions parameters `WEB_API_KEY` and `APP_URL` let Firebase send the invitation email. See
   [CONFIGURATION.md](CONFIGURATION.md).

## Verifying

Two different things can be verified, and they give different results on purpose.

### A. An unmodified checkout (what contributors and CI check)

```sh
npm test
```

Everything passes, apart from the declared skips (tests that need the original project's history; see
`tools/release/test-exclusions.json`).

The production build check needs a project id even when nothing is deployed. Use the emulator-only demo id that
`.firebaserc` already names:

```sh
echo "VITE_FIREBASE_PROJECT_ID=demo-scalperscorner" > .env.production.local
npm run build && npm run check:dist
```

On an unmodified checkout, `npm run check:rules` reports that `owner()` is not a real UID. That is expected: the
shipped placeholder is fail-closed.

The full release harness, `npm run verify`, prints **BLOCKED** on this repository for two reasons: the two open
dependency advisories ([SECURITY.md](../SECURITY.md#known-open-dependency-advisories)), and the manual
`browser-journeys` and `mobile` suites, which have no receipts. Every automated functional suite can pass. Emulator
suites need the Firebase CLI and Java 21.

### B. Your configured deployment (after step 4 of option 3)

Once your own UID is in `firestore.rules` and `functions/members-policy.js` and your project is in `.firebaserc`,
check what your configuration can break:

```sh
npx vitest run functions/members-policy.test.js   # the two owner UIDs match
npm run check:rules                               # now PASS: owner() is a real UID, sign-up closed
npm run build && npm run check:dist               # bundle carries your project id, holds in place, built from a commit
```

**Two tests pin the shipped placeholder on purpose. They fail in a configured copy, and that is correct:**

| Test | Why it fails once you set your UID |
|---|---|
| `src/auth/inviteRules.test.js`, "ships REPLACE_WITH_OWNER_UID, which matches no account …" (unit) | It proves the *published* repository ships no owner. |
| `src/journal/ntJournal.emulator.js`, "rules under test are the community-edition … rules" (emulator suite `emulator-journal`) | It pins the SHA-256 of the shipped `firestore.rules`. |

Every other unit and emulator test replaces the owner with its own synthetic UIDs, so it doesn't depend on yours. If
you keep a long-lived fork with your UID committed, either expect these two failures, or keep the UID out of your
branch and set it only in your deploy step. Don't weaken any other test to make a configured copy pass.

## Updating

Pull, then `npm ci && npm ci --prefix functions`. Run the checks in [Verifying](#verifying) (A on a clean copy, B on
your configured one), rebuild and redeploy. Firestore rule changes take effect only when you deploy them.
