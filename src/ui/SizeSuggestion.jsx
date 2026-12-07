// Position-size SUGGESTION with trust state. Wraps SizeCard so a contract count is NEVER shown on a balance
// the app cannot vouch for: suspended → no numbers at all; stale → numbers shown but flagged with age;
// override → numbers shown but flagged as computed off a manual balance, not the live account.

import SizeCard from './SizeCard.jsx'
import { sizeAvailability } from '../session/sizeAvailability.js'
import { unsupportedSizeText } from '../session/contractRisk.js'

export const fmtAge = (ms) => {
  if (ms == null) return ''
  const m = Math.round(ms / 60000)
  if (m < 1) return '<1m'
  if (m < 60) return m + 'm'
  return Math.round(m / 60) + 'h'
}

// A LEGITIMATE zero — the formula ran on a real balance but rounded down to 0 contracts — must explain
// itself so it never reads like the suspended/0-0-0 state: 1% is too small for one contract at this stop width.
// (No stop width — a missing or unusable ATR — never reaches the card: it reads "Sizing unavailable" instead.
// The second branch below remains for callers that do not pass the ATR.)
export function zeroReason(size) {
  if (!size || Number(size.contracts) !== 0) return null
  if (Number(size.riskPerContract) > 0) {
    return "1% of balance is below the risk of one contract at this stop width. Don't tighten the stop to fit — that lets the account set your stop instead of the chart. Either size below 1% deliberately, or this instrument is too large for the account right now."
  }
  return 'Enter an ATR (stop width) above to compute a size.'
}

const money = (x) => (x == null || !Number.isFinite(Number(x)) ? '—' : (x < 0 ? '-$' : '$') + Math.abs(Number(x)).toLocaleString(undefined, { maximumFractionDigits: 2 }))

// Why an INVALID balance (account/balance.js) gives no size, in the trader's terms.
export function invalidBalanceText(sizing) {
  const whose = sizing.source === 'override' ? 'The balance you entered' : 'The broker balance'
  if (sizing.invalid === 'negative') return `${whose} is negative (${money(sizing.rejected)}).`
  if (sizing.invalid === 'zero') return `${whose} is $0.`
  return `${whose} could not be read as a number.`
}

// Why a suspended balance gives no size, in the trader's terms (account/balance.js accountProblem).
export function suspendedBalanceText(sizing) {
  switch (sizing && sizing.accountProblem) {
    case 'needs-selection': return `You have ${sizing.accountCount} active broker accounts — choose the account to size for. Balances are never added together across accounts.`
    case 'not-found': return 'The account you chose is no longer an active broker account — choose again.'
    case 'no-account': return 'The broker lists no active (non-archived) account. Enter a balance to see a size; it will be labelled as entered by you.'
    case 'no-balance': return `The broker reported no balance for ${sizing.account ? sizing.account.name : 'this account'}. Enter a balance to see a size; it will be labelled as entered by you.`
    default: return 'No account balance is known (broker not connected). Enter a balance to see a size; it will be labelled as entered by you. No size is suggested on an unknown balance.'
  }
}

// atr: the session ATR entry (null = not entered). A missing or unusable ATR gives NO size card — the same rule
// the journal records (session/sizeAvailability.js), so "0 contracts" is only ever a real result.
// instrument (V3.2): the contract chosen in Risk & size — a contract the size suggestion does not cover gets no size at all
export default function SizeSuggestion({ size, sizing, atr, instrument }) {
  if (size && size.unsupported) { // any caller: a contract the size suggestion does not cover never shows a count
    return (
      <div className="size-suspended size-unsupported" role="status" data-testid="size-unsupported">
        <b>No size suggestion</b> — {unsupportedSizeText(instrument || size.instrument).replace(/^No size suggestion for [A-Z0-9]+\. /, '')}
      </div>
    )
  }
  const avail = atr === undefined ? null : sizeAvailability({ atr, stopPts: size ? size.stopPts : null, sizing }) // undefined = ATR not supplied by the caller
  if (avail && (avail.reason === 'atr-not-entered' || avail.reason === 'no-stop-width')) {
    const balanceNote = !sizing || sizing.status === 'suspended' ? suspendedBalanceText(sizing) : sizing.status === 'invalid' ? invalidBalanceText(sizing) : null
    return (
      <div className="size-suspended size-no-atr" role="status">
        <b>Sizing unavailable</b> — {avail.reason === 'atr-not-entered' ? 'no ATR entered. Enter the ATR in Step 2; it sets the stop width.' : 'the ATR you entered gives no stop width (it must be a number above 0). Check the ATR in Step 2.'}
        {balanceNote ? <> Also: {balanceNote}</> : null}
      </div>
    )
  }

  // Suspended (or no resolution at all) → blank beats wrong. No contract count is rendered.
  if (!sizing || sizing.status === 'suspended') {
    return (
      <div className="size-suspended" role="status">
        <b>Sizing unavailable</b> — {suspendedBalanceText(sizing)}
      </div>
    )
  }

  // Invalid (negative, $0 or unreadable) → no contract count either, and the reason is said.
  if (sizing.status === 'invalid') {
    return (
      <div className="size-suspended size-invalid" role="status">
        <b>Sizing unavailable</b> — {invalidBalanceText(sizing)} No size is suggested unless the balance is above $0.
        {sizing.accountContext === 'manual-only' ? <div className="size-manual-note">Manual-only balance — not linked to any broker account.</div> : null}
      </div>
    )
  }

  const override = sizing.source === 'override'
  const stale = sizing.status === 'stale'
  const zero = zeroReason(size)
  return (
    <div className={`size-wrap${override ? ' size-wrap--override' : ''}${stale ? ' size-wrap--stale' : ''}`}>
      {sizing.accountContext === 'manual-only' ? (
        <div className="size-mark size-mark--account size-mark--manual">Manual-only balance — not linked to any broker account{sizing.manualOnlyReason === 'no-active-account' ? ' (the broker lists no active account; archived accounts are never used)' : ' (broker not connected)'}</div>
      ) : null}
      {sizing.account ? (
        <div className="size-mark size-mark--account">Account: <b>{sizing.account.name}</b>{sizing.account.selection === 'auto' ? ' (your only active account)' : ' (chosen for this session)'}</div>
      ) : null}
      {override ? (
        <div className="size-mark size-mark--override">⚑ Balance entered by you — not a broker value</div>
      ) : null}
      {stale ? (
        <div className="size-mark size-mark--stale">⚠ Stale broker value ({fmtAge(sizing.ageMs)} old) — verify the balance before trusting this size</div>
      ) : null}
      {size && size.capped ? (
        <div className="size-mark size-mark--capped">⚑ CAPPED at {size.maxContracts} — sanity ceiling hit (very tight stop); the raw 1% size was larger</div>
      ) : null}
      <SizeCard size={size} />
      {zero ? (
        <div className="size-zero-note" role="note">
          <b>0 contracts is a real result, not an error.</b> {zero}
        </div>
      ) : null}
    </div>
  )
}
