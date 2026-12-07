// Whether the cockpit has a size to suggest right now, and if not, why. PURE (no React/network).
//
// ONE rule for the live size card and the journal record (journal/provenance.js sizeRecord applies the same
// order to the stored snapshot), so the screen and the journal can never disagree:
//   1. no ATR entered                     -> 'atr-not-entered'
//   2. the ATR gives no stop width         -> 'no-stop-width'   (0, negative, unreadable or below one tick)
//   3. the balance is refused for sizing   -> 'balance-invalid' (negative, $0 or unreadable — account/balance.js)
//   4. several accounts, none chosen       -> 'account-not-selected'
//   5. the chosen account is gone          -> 'account-not-found'
//   6. no balance known                    -> 'balance-not-available'
// V3.2: 0. a contract the engine does not size (anything but ES / MES) -> 'instrument-not-sized' (first: its ATR is not
//    the reason — the size suggestion's ATR stop policy is defined for ES and MES only; session/contractRisk.js)
// Otherwise a size is available. A "0 contracts" result is then a REAL result (1% of the balance is below the
// risk of one contract at this stop width) — it is never shown for a missing input.

import { sizingSupported } from '../instruments/registry.js'

export const SIZE_UNAVAILABLE_REASONS = ['instrument-not-sized', 'atr-not-entered', 'no-stop-width', 'balance-invalid', 'account-not-selected', 'account-not-found', 'balance-not-available']

// the journal's rule (provenance.isEntered): a finite number; anything else is "not entered"
const entered = (v) => v !== '' && v != null && Number.isFinite(Number(v))

// atr: the session ATR entry (null = not entered); stopPts: the engine's stop width for it; sizing: resolveSizingBalance()
// instrument: the contract chosen in Risk & size (undefined = not supplied by the caller: ES / MES as before)
export function sizeAvailability({ atr, stopPts, sizing, instrument }) {
  if (instrument !== undefined && !sizingSupported(instrument)) return { available: false, reason: 'instrument-not-sized' }
  if (!entered(atr)) return { available: false, reason: 'atr-not-entered' }
  if (!(Number(stopPts) > 0)) return { available: false, reason: 'no-stop-width' }
  if (sizing && sizing.status === 'invalid') return { available: false, reason: 'balance-invalid' }
  if (sizing && sizing.accountProblem === 'needs-selection') return { available: false, reason: 'account-not-selected' }
  if (sizing && sizing.accountProblem === 'not-found') return { available: false, reason: 'account-not-found' }
  if (!sizing || sizing.balance == null) return { available: false, reason: 'balance-not-available' }
  return { available: true, reason: null }
}

export default sizeAvailability
