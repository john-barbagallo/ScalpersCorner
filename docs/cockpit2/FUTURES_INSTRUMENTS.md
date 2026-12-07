# Universal Futures Import — Slice 1: curated major futures (2026-11-17)

Status: LOCAL CANDIDATE on `feat/universal-futures-import-2026-11-17-r2` (base production `a96b488`). Synthetic fixtures only in the repo.
Code: `src/instruments/registry.js` (the one instrument registry), tests `src/instruments/futures.test.js`,
fixture `src/test/fixtures/futuresSynthetic.js`.

## 1. Official contract evidence (CME Group "Contract Specs" pages, retrieved 2026-11-16)

| Root | Exchange (rulebook ch.) | Unit | Outright tick = USD | USD per 1.00 pt | Listed months |
|---|---|---|---|---|---|
| ES | CME (358) | $50 × S&P 500 | 0.25 = $12.50 | $50 | H M U Z |
| MES | CME (353) | $5 × S&P 500 | 0.25 = $1.25 | $5 | H M U Z |
| NQ | CME (359) | $20 × Nasdaq-100 | 0.25 = $5.00 | $20 | H M U Z |
| MNQ | CME (361) | $2 × Nasdaq-100 | 0.25 = $0.50 | $2 | H M U Z |
| YM | CBOT (27) | $5 × DJIA | 1.00 = $5.00 | $5 | H M U Z |
| MYM | CBOT (28) | $0.50 × DJIA | 1.00 = $0.50 | $0.50 | H M U Z |
| RTY | CME (393) | $50 × Russell 2000 | 0.10 = $5.00 | $50 | H M U Z |
| M2K | CME (363) | $5 × Russell 2000 | 0.10 = $0.50 | $5 | H M U Z |
| GC | COMEX (113) | 100 troy oz | 0.10 = $10.00 | $100 | monthly |
| MGC | COMEX (120) | 10 troy oz | 0.10 = $1.00 | $10 | monthly (3 consecutive + G J M Q V Z) |
| SI | COMEX (112) | 5,000 troy oz | 0.005 = $25.00 | $5,000 | monthly |
| SIL | COMEX (121) | 1,000 troy oz | 0.005 = $5.00 | $1,000 | monthly (3 consecutive + F H K N U Z) |
| CL | NYMEX (200) | 1,000 barrels | 0.01 = $10.00 | $1,000 | monthly |
| MCL | NYMEX (309) | 100 barrels | 0.01 = $1.00 | $100 | monthly |
| NG | NYMEX (220) | 10,000 MMBtu | 0.001 = $10.00 | $10,000 | monthly |
| MNG | NYMEX (440) | 1,000 MMBtu | 0.001 = $1.00 | $1,000 | monthly |

Sources (one contract-specs page per product; month codes: https://www.cmegroup.com/month-codes.html):
ES `markets/equities/sp/e-mini-sandp500`, MES `…/sp/micro-e-mini-sandp-500`, NQ `…/nasdaq/e-mini-nasdaq-100`,
MNQ `…/nasdaq/micro-e-mini-nasdaq-100`, YM `…/dow-jones/e-mini-dow`, MYM `…/dow-jones/micro-e-mini-dow`,
RTY `…/russell/e-mini-russell-2000`, M2K `…/russell/micro-e-mini-russell-2000`, GC `markets/metals/precious/gold`,
MGC `…/precious/e-micro-gold`, SI `…/precious/silver`, SIL `…/precious/1000-oz-silver`, CL `markets/energy/crude-oil/light-sweet-crude`,
MCL `…/crude-oil/micro-wti-crude-oil`, NG `markets/energy/natural-gas/natural-gas`, MNG `…/natural-gas/micro-henry-hub-natural-gas`
(each `https://www.cmegroup.com/<path>.contractSpecs.html`).

Notes from the evidence:
- Only the OUTRIGHT tick is used (calendar spreads trade in finer ticks; a Performance CSV row is an outright fill pair).
- SIC (100-oz silver, cash-settled, 0.01 tick) is a different product and is NOT the micro silver; it is not curated.
- Every product's Globex week opens at 18:00 ET (17:00 CT), so the app's 18:00 ET trading-day roll is correct for all 16.
- Tradovate symbol form (`MNQZ6`: root + month code + one-digit year) is CONFIRMED for MNQ by the owner-supplied private file
  (below); for other roots it is indirect (Tradovate community + API docs). Roots with digits (M2K) are parsed correctly either
  way; a file using another form is refused, never guessed.

## 2. What changed

- **Registry** (`src/instruments/registry.js`): root → name, market family, exchange, point value, tick, tick value, listed months;
  helpers for contract parsing (longest root first: MES never ES, SIL never SI), Journal root reading, contract-month naming,
  tick grid and market families. ES/MES equal the frozen engine config (test). `review/config.js` (a frozen shared module of
  the reference pipeline) is untouched; consumers import the registry directly.
- **Tradovate Performance parser**: any curated root; the file's `_tickSize` must equal the root's exchange tick (refused, never
  re-scaled). Gross is still recomputed from prices in integer ticks and reconciled against the file's `pnl` per row.
- **NinjaTrader / TopstepX previews**: same registry (ticks, point values) — still preview-only (Slice 2).
- **Journal**: CSV confirmation uses the root's own point value and tick (stop grid, risk $, price/gross check); look-alike
  detection and the instrument filter read every curated root.
- **Analytics**: dollars add up across contracts as before. POINTS are compared only within one market family (ES + MES, NQ +
  MNQ …): across markets every points figure, the points ranking card and the points histogram are withheld with the reason.
  Dollar rankings stay withheld whenever more than one contract is in view (as for ES + MES before).
- **Commissions**: rates stay per account and root and are never reused across roots (unchanged). Fixed a latent defect: with
  three or more roots under one fee total, the "known rate" branch assigned every remaining fee to ONE other root — now refused
  (`blended-many`). The gross-match rounding allowance is kept below one tick of every root in the dates (49 cents with
  MNQ/MYM/M2K; 50 cents for ES/MES as before).
- **Charts**: candle files exist for ES/MES quarterly contracts only. Other roots are never put in a candle request; their trade
  detail says "historical candles are unavailable for <root> ... attach a screenshot of your own chart" (2026-11-20; see
  TRADE_CHART_ATTACHMENTS.md — the trader may attach their own chart screenshots to any trade, device-local only).
- **Sizing**: the size suggestion (engine, frozen) covers ES and MES only. Session Check, its plan instrument (and the Firestore
  rule on it), the shadow ledger and manual trade entry stay ES/MES. No other root ever receives a size suggestion.

## 3. Private verification (owner-supplied MNQ Tradovate Performance CSV — never committed)

A third party's MNQ export, checked privately; none of its figures are recorded here. Production `a96b488` refuses the whole
file (`unsupported instrument "MNQZ6" (supported roots: ES, MES)`). The candidate parses every row, each row's gross from prices
at $2 a point equals the file's own `pnl`, and every reconciliation check passes (US Eastern and US Central).
No value from that file (ids, prices, times, sizes or results) is in the repository: the committed MNQ test day is invented and only shares the kind of structure (a shared fill, a scaled-in short, 1- and 2-lots).

## 4. Unchanged / out of scope

- Historical ES/MES behaviour: every existing test passes unchanged except six that named a now-supported root (NQ, MNQ) as the
  example of an unsupported one — they now use ZB (not curated).
- No Firestore rules, Functions, indexes or Auth change. Journal records already store the contract symbol unconstrained.
