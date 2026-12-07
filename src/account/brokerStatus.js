// Broker connection status for the header chip and the Today view. PURE (no React/network).
//
// One honest answer to "are the broker values on screen current?":
//   checking     — no answer from the server yet (first load),
//   disconnected — the read-only account API is not available (the paid Tradovate API is paused, not
//                  configured, or failed). No broker value may be presented as current.
//   stale        — connected, but the last snapshot is older than the staleness threshold.
//   connected    — connected and fresh.
// Uses the same staleness threshold as the balance read (BALANCE_STALE_MS), so the chip and the sizing marker
// can never disagree.
//
// simulated (owner preview only): the account reads are SIMULATED stubs, not Tradovate. Every label then says so in
// capitals — "SIMULATED BROKER — CONNECTED (DEMO)" — so a preview can never be read as a live account connection.
// The state (and with it every rule that reads it) is unchanged. Real builds never pass it (vite.config.js:
// __SIMULATED_BROKER__ is false unless the separate owner-preview server sets it).

import { BALANCE_STALE_MS } from './balance.js'

export function brokerStatus(snapshot, nowMs, staleMs = BALANCE_STALE_MS, { simulated = false } = {}) {
  const r = realStatus(snapshot, nowMs, staleMs)
  if (!simulated) return r
  const word = { checking: 'CHECKING…', disconnected: 'OFFLINE', stale: 'STALE', connected: 'CONNECTED' }[r.state]
  return {
    ...r, simulated: true,
    label: `SIMULATED BROKER — ${word} (DEMO)`,
    detail: 'Simulated preview data — not your Tradovate account; there is no live connection.', // never the real-connection wording
  }
}

function realStatus(snapshot, nowMs, staleMs) {
  if (snapshot == null) return { state: 'checking', label: 'Broker: checking…', detail: 'Waiting for the first account read.' }
  // §25: the server's broker-import policy is OFF — the same 'disconnected' state (every rule unchanged), its own words
  if (!snapshot.connected && snapshot.importOff) {
    return {
      state: 'disconnected',
      importOff: true,
      label: 'Broker import off',
      detail: 'The cockpit does not read your Tradovate account. Enter your trade and loss counts and your balance yourself.',
    }
  }
  if (!snapshot.connected) {
    return {
      state: 'disconnected',
      label: 'Broker: not connected',
      detail: 'No live broker data. Counts and balance are not available unless you enter them yourself.',
    }
  }
  const asOfMs = snapshot.asOf ? Date.parse(snapshot.asOf) : NaN
  const ageMs = Number.isFinite(asOfMs) && nowMs != null ? Math.max(0, nowMs - asOfMs) : null
  if (ageMs == null || ageMs > staleMs) {
    return {
      state: 'stale',
      label: 'Broker: stale',
      detail: ageMs == null ? 'The last account read has no timestamp — treat its values as stale.' : `The last account read is ${Math.round(ageMs / 60000)} minutes old — treat its values as stale.`,
      ageMs,
    }
  }
  return { state: 'connected', label: 'Broker: connected', detail: 'Live, read-only account data (no order routing).', ageMs }
}

export default brokerStatus
