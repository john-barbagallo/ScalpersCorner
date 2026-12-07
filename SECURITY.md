# Security policy

## Supported versions

Only the latest commit on the default branch is supported. There are no maintained release branches.

## Reporting a vulnerability

**Please don't report security issues in public issues.**

Report privately in one of two ways:

1. **Preferred:** GitHub private vulnerability reporting. Open the
   [Security tab](https://github.com/john-barbagallo/ScalpersCorner/security) and choose **"Report a vulnerability"**.
2. Email **operator@barbagallodigital.com** with "SECURITY" in the subject.

Include what is affected, steps to reproduce (synthetic data only), and the impact you expect. This is a volunteer
project: we aim to acknowledge reports within 14 days but can't promise a fix timeline. We'll credit reporters who
want credit.

## Scope

In scope: this repository's code, the Firestore rules and Cloud Functions as shipped, and the build and verification
tooling.

Out of scope: your own Firebase project's configuration, deployments that changed the shipped rules or holds,
third-party services (Firebase, brokers, data vendors) and social engineering.

## Security model in brief

- The web configuration (`VITE_FIREBASE_*`) is public by design. Access control is **Firebase Auth plus
  `firestore.rules`**. Every per-user path is limited to its own uid, admission is invite-only, and a final rule denies
  everything else.
- Self-service sign-up is off in two independent places (see [docs/CONFIGURATION.md](docs/CONFIGURATION.md#registration)).
- The shipped owner UID is a placeholder that matches no account (fail-closed).
- Broker import is off by a frozen constant. Broker code is read-only and denies write-like endpoints by pattern.
- Tests refuse to run while a real Firebase configuration is visible (`src/test/prodGuard.js`).
- `npm run check:dist` refuses a production bundle that contains secrets, loopback or emulator endpoints, held
  features, or that was built from uncommitted code.

## Known open dependency advisories

We list open advisories here rather than hide them. At the time of the initial community release (assessed
2026-12-06 with `npm audit`):

| Advisory | Package | Severity | Path | Status |
|---|---|---|---|---|
| [GHSA-m9gg-hp2v-232j](https://github.com/advisories/GHSA-m9gg-hp2v-232j) | `@grpc/grpc-js` 1.9.16 | high | `firebase` → `@firebase/firestore` (pins `~1.9.0`) | **Open.** No Firebase JS SDK release moves the pin; the fix is `>= 1.13.6`. |
| [GHSA-f596-whhp-79r4](https://github.com/advisories/GHSA-f596-whhp-79r4) | `@grpc/grpc-js` 1.9.16 | low | same | **Open**, same reason. |

`npm audit` reports these as 4 high-severity entries because it also counts the packages that depend on
`@grpc/grpc-js`. Its suggested `npm audit fix --force` would **downgrade** Firebase to 9.x. Don't run it.

Assessment: both advisories concern gRPC **server/TLS** behaviour in the Node.js transport. The browser build of
Firestore uses WebChannel, not `@grpc/grpc-js`. You should still verify this for your own build. Cloud Functions
(`functions/`) report 0 advisories.

`node tools/release/check-advisories.mjs` keeps reporting them. The repository ships with **no accepted advisories**
(`docs/cockpit2/ADVISORY_ACCEPTANCES.json` is empty), so the `dependency-advisories` verification suite stays
**BLOCKED** until upstream fixes the pin or a deployment's operator records their own time-limited acceptance.
