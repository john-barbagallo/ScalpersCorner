# Release notes

## 0.1.0: public source preview (2026-12)

The first public release of ScalpersCorner Community Edition. It is **source only**: there is no hosted service, no
production deployment and no package on npm (`package.json` stays `private: true`).

### Verification record

These two groups are kept apart deliberately. Passing functional tests say nothing about the open advisories, and
the advisories are not hidden by the passing tests.

**Functional verification: PASSED.** These suites ran from a fresh clone of the preview's source snapshot, with only
the configuration that [docs/INSTALL.md](docs/INSTALL.md#verifying) describes (`npm run verify`, 2026-12-06):

| Suite | Result |
|---|---|
| unit | pass: 5,185 tests passed, 14 declared skips (history-dependent or opt-in), 0 failed |
| production-config | pass: 10/10 |
| emulator suites (10: cloud, cloud-new-files, workspace, journal, plan, auth, members-rules, members-http, erase, reset-functions) | pass |
| artifact (`build` + `check:dist`) | pass |
| calendar, toolchain, dependency-reproducibility | pass |

The final preparation for publication changed only documentation, the bundled font files (now IBM's unmodified
originals), and three lines of user-facing or comment text. The changed areas were re-verified with the affected tests,
the production build check and a configured-deployment check. The full harness was not rerun for those changes.

**Production readiness: BLOCKED.** `npm run verify` reports BLOCKED, for these reasons:

| Reason | Status |
|---|---|
| `dependency-advisories` | **Two open advisories** in `@grpc/grpc-js` 1.9.16 (pinned by the Firebase JS SDK): [GHSA-m9gg-hp2v-232j](https://github.com/advisories/GHSA-m9gg-hp2v-232j) (high) and [GHSA-f596-whhp-79r4](https://github.com/advisories/GHSA-f596-whhp-79r4) (low). The repository ships no accepted advisories. Assessment: [SECURITY.md](SECURITY.md#known-open-dependency-advisories). |
| `browser-journeys` | **Not performed.** A manual suite, deferred to a later community milestone. |
| `mobile` | **Not performed.** A manual suite, deferred to a later community milestone. |

Also not performed for this release: the local emulator walkthrough in a browser
([docs/INSTALL.md](docs/INSTALL.md), option 2) and a deployment to a real Firebase project.

### What's in it

See the [README](README.md). Known gaps: [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md).
