# Roadmap and project governance

ScalpersCorner Community Edition is free software maintained by volunteers. There is **no company, no paid tier, no
hosted service and no commercial commitment** behind it, and none is planned. This page describes how the project
intends to work so that contributors can rely on it.

## Principles

- **Advisory only, forever.** The project won't add order execution or automated trading, and won't accept
  contributions that do. See [CONTRIBUTING.md](CONTRIBUTING.md).
- **Your data stays yours.** Self-hosted on your own Firebase project or entirely in your browser. No telemetry, no
  analytics and no third-party trackers. A change that adds any of them won't be merged.
- **Small, sustainable scope.** Fewer features that are correct beat many that are half-done. "No" is a normal answer to a
  feature request.
- **Honest numbers.** Small samples are shown as small samples. The app never presents an observation as a proven
  rule or claims a trading edge.

## Near-term (community bootstrapping)

Priorities that make the project easier to run and contribute to. No dates are promised.

1. **Contributor experience:** issue and pull-request templates, a "good first issue" label, faster unit tests.
2. **Self-hosting polish:** a guided first-run check for the owner UID placeholder and `.firebaserc`, and clearer
   errors when Functions are not deployed.
3. **Dependency advisories:** track the Firebase SDK's `@grpc/grpc-js` pin and remove the open advisories as soon as
   upstream allows (see [SECURITY.md](SECURITY.md)).
4. **More CSV adapters**, contributed with synthetic sample files and tests: other futures platforms' trade or
   execution exports.
5. **Documentation:** a user guide for the Session Check, Review Lab and Journal.

## Later (ideas, not commitments)

- A fully offline, Firebase-free mode for the whole app, not just the Review Lab.
- Optional other backends, behind the same rules-style access model.
- Internationalisation of the UI text.

## Out of scope

- Order entry, routing, copy-trading, signals services or any automated execution.
- Buy/sell recommendations, "edge" claims or performance marketing.
- Collecting or centralising users' trading data.
- Paid features or licence keys.

## Governance

- **Maintainers** review and merge pull requests, triage issues and enforce the [Code of Conduct](CODE_OF_CONDUCT.md).
  The current maintainers are listed in [MAINTAINERS.md](MAINTAINERS.md).
- **Decisions** are made in public issues or pull requests by maintainer consensus. Where consensus fails, the
  longest-serving active maintainer decides and records the reason.
- **Becoming a maintainer:** sustained, high-quality contributions and reviews. Existing maintainers invite new ones.
- **Changes to the non-negotiable rules** in CONTRIBUTING.md need a public issue open for at least 14 days and the
  agreement of all active maintainers.
- **Releases:** the default branch is the release. Tags are made when there is something worth tagging. There is no
  fixed release cadence.
- **Stepping down / project continuity:** a maintainer who can no longer participate should say so in an issue. If
  the project becomes unmaintained, the README will say so plainly, and anyone may fork it under the MIT license.
