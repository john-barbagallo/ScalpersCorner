# Third-party notices

ScalpersCorner's own source is under the [MIT License](LICENSE), Copyright (c) 2026 The ScalpersCorner contributors.
Third-party material keeps its own license.

## Third-party material in this repository

The repository contains only two pieces of third-party material, and no third-party source code:

| Component | Where | License and attribution |
|---|---|---|
| IBM Plex Sans Variable, upright (Roman), IBM's Latin1 and Pi split files, **unmodified**. Copyright © 2017 IBM Corp. with Reserved Font Name "Plex". | `src/ui/theme/fonts/IBMPlexSansVar-Roman-Latin1.woff2`, `src/ui/theme/fonts/IBMPlexSansVar-Roman-Pi.woff2` | SIL Open Font License 1.1. Full text in `src/ui/theme/fonts/IBM-Plex-OFL.txt`, identical to IBM's own `LICENSE.txt`, and also served with the app as `/fonts/IBM-Plex-OFL.txt`. Source package, version, integrity and signature check: [`src/ui/theme/fonts/README.md`](src/ui/theme/fonts/README.md). |
| Contributor Covenant 2.1 | `CODE_OF_CONDUCT.md` | CC BY 4.0, attribution in the file. |

## npm dependencies (not in the repository)

Dependencies are installed from `package-lock.json` and `functions/package-lock.json` and are **not committed**. Their
licenses were checked on 2026-12-07 against the **license files actually installed** (`LICENSE`, `LICENCE`, `COPYING`,
`NOTICE` in each package), not only against the lockfile metadata.

| Scope | Packages | Licenses (from the installed license files; package metadata where a package ships none) |
|---|---|---|
| App, runtime (`firebase`, `react`, `react-dom` and their dependencies) | 89 | Apache-2.0 (52), MIT (21), BSD-3-Clause (10), ISC (5), 0BSD (1) |
| App, development only (Vite, Vitest, Testing Library, jsdom …) | 204 | MIT (186), ISC (7), Apache-2.0 (5), BSD-2-Clause (2), BSD-3-Clause (2), MIT-0 (1), CC-BY-4.0 (1: `caniuse-lite`, browser-support data). 49 are platform-specific optional binaries that are not installed on every system. |
| Cloud Functions (`firebase-admin`, `firebase-functions` and their dependencies) | 206 | MIT (150), Apache-2.0 (33), BSD-3-Clause (12), ISC (9), BlueOak-1.0.0 (1), 0BSD (1) |

Findings:

- **All licenses are permissive and compatible with distributing this project under MIT.** No copyleft license was
  found.
- **No installed package ships a `NOTICE` file**, so there are no Apache-2.0 NOTICE texts to pass on.
- **Every installed license file agrees with the package's declared license.** One package, `limiter` 1.1.5
  (Functions), declares no SPDX `license` field, but its `LICENSE.txt` is MIT.
- **55 runtime packages ship no license file at all,** only a `license` field in their `package.json`. They are the
  Firebase JS SDK (`firebase` and the `@firebase/*` packages, Apache-2.0) and ten Functions dependencies. Seven more
  development or optional packages ship none either. The Firebase source files carry `@license` headers instead.

## If you redistribute a build

This repository is source only. If you build and serve the app (`npm run build`), the JavaScript bundle contains
code from the app's runtime dependencies, mainly the Firebase JS SDK (Apache-2.0) and React (MIT).

The production build **keeps the upstream `@license` header comments** (the main bundle contains about 250, the
Firebase SDK's among them). Those headers name each component's license and copyright holder. If you also distribute
the build in another form, include the license texts (Apache-2.0: <https://www.apache.org/licenses/LICENSE-2.0>) as
those licenses require. The font's OFL text is already served with the build.

Re-check these licenses whenever dependencies change.

## Names and trademarks

Tradovate, NinjaTrader, TopstepX, TakeProfitTrader, CME, CBOE, Firebase and IBM Plex are trademarks of their respective
owners. They are named only to describe file formats, services and the font this software uses. This project is not
affiliated with or endorsed by any of them.
