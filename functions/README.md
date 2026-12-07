# Trading Cockpit — backend (F0)

The cockpit's server side (Firebase Cloud Functions, 2nd gen): `vix`, `accountSnapshot`, `accountFills` (import OFF) and `members`.
The account reset is held (`release-holds.js`). Deploy by name only. Current identities: `docs/CURRENT_STATE.md`. First endpoint:
**`vix`** — fetches CBOE's public VIX history CSV, parses the latest close, and returns clean
JSON (handling the CORS the browser can't). Advisory only: it proxies an input, never trades.

## Run locally (no paid deploy needed)

```powershell
# one-time
npm install --prefix functions
npm install -g firebase-tools   # if you don't have the CLI

# from the repo root — start the functions emulator
firebase emulators:start --only functions
```

The emulator prints the function URL, e.g.:
```
http://127.0.0.1:5001/your-project-id/us-central1/vix
```

Point the cockpit at it — in the repo-root `.env`:
```
VITE_FEED_BASE_URL=http://127.0.0.1:5001/your-project-id/us-central1
```
(the cockpit calls `${VITE_FEED_BASE_URL}/vix`), then restart `npm run dev`.

Test the endpoint directly:
```powershell
Invoke-RestMethod http://127.0.0.1:5001/your-project-id/us-central1/vix
# -> { value: 16.45, date: "06/30/2026", source: "cboe", asOf: "...", cached: false }
```

## ⚠️ Deploying needs the Blaze plan (billing) — your call

Cloud Functions **deploy** requires the Firebase **Blaze** (pay-as-you-go) plan. This
endpoint is tiny (one cached daily fetch), so real cost is ~nil, but Blaze needs a card.

- **You don't have to deploy to verify F0** — the local emulator above proves everything.
- If/when you want it always-on, upgrade to Blaze and set a **$1 budget alert** as a
  tripwire first (GCP console → Billing → Budgets & alerts), then:
  ```powershell
  firebase deploy --only functions:vix
  ```
  and set `VITE_FEED_BASE_URL` to the deployed base URL.

Deploy is entirely your decision — nothing here attaches billing on its own.

## Quick parse sanity check (no emulator)

```powershell
node -e "const {_parseLatestVix}=require('./functions'); console.log(_parseLatestVix('DATE,OPEN,HIGH,LOW,CLOSE\n06/30/2026,17.5,17.7,16.2,16.45'))"
```
