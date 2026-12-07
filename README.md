# ScalpersCorner — Community Edition

A free, self-hostable decision-support web app for futures day traders. It gives you a pre-session check with a **hard
go/no-go**, a **position-size suggestion**, CSV import from several trading platforms, a journal, and a retrospective
**Trade Review Lab** with performance, execution and discipline insights.

> **Advisory only.** ScalpersCorner helps you *see* your trading. It never decides, never sizes you in and never
> places, routes or modifies an order. It has no order-entry code. The only broker connection is an optional,
> **read-only** account import (Cloud Functions), which is switched off by default.
> `goNoGo` is computed from the **hard gates alone**; a setup grade never overrides a failed gate.
> **Nothing in this project is financial advice.** Futures trading carries substantial risk of loss.

This is a community project with no commercial backing, no paid tier and no service-level commitment. See
[ROADMAP.md](ROADMAP.md) for how the project is run.

## Project status: public source preview

This first public release is a **source-only preview**. There is no hosted service and no production release. See
[RELEASE_NOTES.md](RELEASE_NOTES.md) for exactly what was verified.

- **Functional verification passed:** the unit suite, the production-config suite, all ten Firebase-emulator suites
  and the production-artifact, calendar, toolchain and dependency-reproducibility checks.
- **Production readiness is BLOCKED**, and the release harness (`npm run verify`) says so, because:
  - **two dependency advisories are open** in `@grpc/grpc-js` (pulled in by the Firebase SDK; see
    [SECURITY.md](SECURITY.md#known-open-dependency-advisories)); and
  - **the manual browser-journey and mobile suites have not been performed.** They are deferred to a later community
    milestone.

---

## What's in it

| Area | What it does |
|---|---|
| **Today / Session Check** | A structured pre-session checklist. Hard gates (AND of all gates) give GO / NO-GO; a separate grade describes setup quality; size is always labelled *"suggestion — confirm before entry"*. |
| **Trade Review Lab** | Import a platform CSV and review it locally: round-trip reconstruction, fees, performance, execution metrics, patterns, discipline. Everything runs in the browser. |
| **Journal** | Your own entries, plus CSV trades you choose to add. Stored per user in Firestore (when configured). |
| **Insights** | Dashboard, execution, patterns, discipline and "trading intelligence" views over your own data. Small samples are labelled as such. |
| **Accounts & backup** | Evaluation workspaces, account histories, a verified JSON export of all your data, optional cloud copy. |

CSV import adapters: **Tradovate** (Performance report), **NinjaTrader** (Executions and Trades exports),
**TopstepX** (Trades export). Formats are documented in [docs/DATA_EXPORT_SCHEMA.md](docs/DATA_EXPORT_SCHEMA.md) and the
adapter sources under `src/import/adapters/`.

## Quick start (no account, no cloud)

Requirements: **Node.js 24** (see `.nvmrc`) and npm.

```sh
git clone https://github.com/john-barbagallo/ScalpersCorner.git scalperscorner
cd scalperscorner
npm ci
npm ci --prefix functions
npm run dev
```

- Open `http://localhost:5173/lab-preview.html` for the **Trade Review Lab without sign-in or Firebase**, then import one
  of the synthetic CSV files in [`examples/demo-data/`](examples/demo-data/). The data stays in your browser (IndexedDB).
- `http://localhost:5173/` is the full app. Without Firebase configuration it shows a setup notice instead of a sign-in
  screen; that is expected.

## Full self-hosting

The full app (sign-in, journal, members, cloud copy) runs on **your own Firebase project** (Auth + Firestore + Hosting,
optionally Cloud Functions). Step-by-step: **[docs/INSTALL.md](docs/INSTALL.md)**, settings:
**[docs/CONFIGURATION.md](docs/CONFIGURATION.md)**. You can also run the whole stack locally against the Firebase
emulators with no cloud project at all (INSTALL.md, "Local emulator stack").

## Tests and verification

```sh
npm test                 # unit, component, App and functions tests (vitest); green on an unmodified checkout
npm run verify -- --list # the verification suites (tools/release/suites.mjs)
```

A production build check (`npm run build && npm run check:dist`) needs a Firebase project id, even a demo one. Emulator
suites need the Firebase CLI and Java 21. `npm run verify` reports **BLOCKED** on this repository by design (see above).
How to verify an unmodified checkout and your own configured deployment:
[docs/INSTALL.md, "Verifying"](docs/INSTALL.md#verifying).

## Documentation

- [Architecture overview](docs/ARCHITECTURE.md)
- [Installation](docs/INSTALL.md) and [configuration](docs/CONFIGURATION.md)
- [Known limitations](docs/KNOWN_LIMITATIONS.md), including **open dependency advisories**
- [Contributing](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Security policy](SECURITY.md)
- [Roadmap and governance](ROADMAP.md) · [Maintainers](MAINTAINERS.md) · [Release notes](RELEASE_NOTES.md)

## License

[MIT](LICENSE), Copyright (c) 2026 The ScalpersCorner contributors. Third-party components keep their own licenses; see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The bundled IBM Plex Sans font files are IBM's own, unmodified, under
the SIL Open Font License 1.1 ([provenance](src/ui/theme/fonts/README.md)).

*Trading involves risk. This software is provided "as is", without warranty of any kind.*
