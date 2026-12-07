# Contributing to ScalpersCorner

Thank you for helping. This is a volunteer-run community project. Reviews happen when maintainers have time, and
nobody is paid to respond. Please be patient and kind (see the [Code of Conduct](CODE_OF_CONDUCT.md)).

## The rules that are not negotiable

These define the project. A change that breaks one of them will not be merged, however useful it is.

1. **Advisory only.** No order entry, routing, modification, cancellation or liquidation, and no automated trading of
   any kind. A broker connection may only ever be **read-only**.
2. **`goNoGo` is the AND of the hard gates.** A grade or score never changes it.
3. **Readiness is worst-of**, never a weighted average.
4. **Size is always a labelled suggestion** ("confirm before entry").
5. **`src/engine/` stays pure**: no React, no DOM, no network, no storage. All tunables live in `src/engine/config.js`.
   No UI control may change scoring.
6. **No silent weakening of safeguards.** The test guard, Firestore rules, release holds, `check:dist`, the advisory
   gate and the "unreadable records are held, never overwritten" rule exist on purpose. If you think one is wrong,
   open an issue and argue the case in the open. Don't remove it inside an unrelated pull request.
7. **No real personal data** in the repository: no real trades, account numbers, broker exports, screenshots of real
   accounts, API keys or Firebase configurations. Test data must be synthetic and say so.
8. **No financial advice.** Don't add text that tells users what to trade or claims an edge.

## Before you start

- **Bugs:** open an issue with steps to reproduce, what you expected and what happened. Use synthetic data only.
- **Features:** open an issue first and describe the problem rather than the solution. Check [ROADMAP.md](ROADMAP.md)
  and the out-of-scope list there.
- **Security issues:** don't open a public issue. See [SECURITY.md](SECURITY.md).

## Development setup

```sh
npm ci && npm ci --prefix functions
npm run dev        # http://localhost:5173/ and /lab-preview.html
npm test           # must stay green
```

Don't keep a Firebase configuration in `.env` while developing. The test guard will refuse to run tests (by design).
See [docs/INSTALL.md](docs/INSTALL.md).

## Making a change

- Keep a pull request to **one concern**. Refactors, formatting sweeps and features go in separate PRs.
- **Every test file must belong to exactly one suite** in `tools/release/suites.mjs`. New `*.test.js(x)` and `*.test.mjs`
  files go to `unit` automatically. If you add or remove a test file, run
  `node tools/release/verify-release.mjs --write-inventory` and commit the updated `tools/release/test-inventory.json`.
- Add or update tests for behaviour you change. Engine changes need unit tests in `src/engine/`.
- Touching `firestore.rules`? Run the emulator suites
  (`node tools/release/verify-release.mjs --run emulator-auth,emulator-members-rules,...`; needs Firebase CLI and
  Java 21).
- New dependencies: prefer none. If one is needed, it must have an MIT-compatible license. Explain why in the PR. The
  lockfile must be committed.
- UI text: plain, specific language. Show small samples as small samples. Never present an observation as a proven
  rule.

## Pull request checklist

- [ ] `npm test` passes locally
- [ ] `npm run build && npm run check:dist` passes (on a clean, committed tree, with `.env.production.local` naming
      `demo-scalperscorner`; see [docs/INSTALL.md](docs/INSTALL.md#verifying))
- [ ] Test inventory updated if test files were added or removed
- [ ] No real personal or account data, no secrets
- [ ] The non-negotiable rules above still hold
- [ ] Docs updated if behaviour or configuration changed

## Continuous integration

The `verify` workflow runs on pull requests (and on demand). It never deploys and has a read-only token. **Its
`check-advisories` step fails, as expected, until the two disclosed `@grpc/grpc-js` advisories are fixed upstream** (see
[SECURITY.md](SECURITY.md#known-open-dependency-advisories)). Reviewers judge a pull request on the other steps: unit
and production-config accounting, the production build check and the emulator suites. Don't add an advisory acceptance
to make that step pass.

## Licensing of contributions

By submitting a contribution you agree that it is licensed under the project license ([LICENSE](LICENSE)), and you
confirm that you have the right to submit it. Don't submit code copied from sources with incompatible licenses, and
that includes third-party trading indicators.
