# Bundled font: IBM Plex Sans (variable)

| File | Upstream file (unmodified, renamed only to remove spaces) | SHA-256 |
|---|---|---|
| `IBMPlexSansVar-Roman-Latin1.woff2` | `fonts/split/woff2/IBM Plex Sans Var-Roman-Latin1.woff2` | `c9b893129ff599a5ac0e396344631ba5814bec464b5616b985bdc294c82b44e9` |
| `IBMPlexSansVar-Roman-Pi.woff2` | `fonts/split/woff2/IBM Plex Sans Var-Roman-Pi.woff2` | `5bc90f1c80455a7b988a11ce50236e9f7982b334597d79dc9539ba08e781f8c9` |

- **Source:** IBM's official npm package [`@ibm/plex-sans-variable`](https://www.npmjs.com/package/@ibm/plex-sans-variable)
  version **1.0.0**, published from [github.com/IBM/plex](https://github.com/IBM/plex) (upstream commit
  `2e90fe366fdc27c12682db13e5aa20ded3d90908`).
- **Authentication (2026-12-07):**
  - The tarball's SHA-512 equals the registry's published integrity value
    `sha512-+BiIcXBdHsJ7cO/sBw9xba70239q7nSdfIXjrs3yuRm67CZG4wIbbeVd4Gvtf41KivXXGBI8Fdw61cDRWwB67g==`.
  - `npm audit signatures` reports a verified registry signature for the package.
- **Unmodified.** These are IBM's own subset files, byte for byte. This project has not subset, renamed internally
  or otherwise changed the font data, so the OFL's Reserved Font Name clause (for *Modified Versions*) does not apply.
- **License:** SIL Open Font License 1.1, Copyright © 2017 IBM Corp. with Reserved Font Name "Plex".
  - The full text is in `IBM-Plex-OFL.txt` in this folder. It is identical to the package's `LICENSE.txt`
    (SHA-256 `7e6b2818edbd8f6a01ae80641cc8f16a51080d08fb4e532be3a0b6f74adb07da` with LF line endings).
  - The production build serves the same text as `/fonts/IBM-Plex-OFL.txt`.
- **Unicode ranges** in `../tokens.css` are copied from the package's `IBM Plex Sans Var-Roman.css`. Only the upright
  (Roman) style is bundled. Other scripts fall back to the system font.

To update the font, replace both files with unmodified files from a newer IBM release, and update this table and the
ranges in `tokens.css`.
