// Sizing-balance resolution with SAFE DEGRADATION. PURE (no React/network).
//
// Sizing must never quietly compute on a number it cannot vouch for. This resolver decides which balance —
// if any — the size suggestion may use, and in what trust state. The rule mirrors the stop-inference law:
// BLANK BEATS WRONG. A balance the app cannot verify SUSPENDS the suggestion rather than defaulting to a
// stale or hand-typed number (the exact self-report drift this closes: a placeholder ~40x the live balance
// silently suggesting 20 contracts).
//
// Precedence: explicit manual OVERRIDE (always marked by the caller via source==='override') > a fresh live
// snapshot > suspended. There is deliberately NO plain manual-balance path — the only way a hand-typed number
// reaches sizing is the override, which is always visibly flagged.
//
// SIZING SAFETY: a balance sizing may use is a finite number above 0. A negative, zero or unreadable balance —
// typed or from the broker — is INVALID: the resolver returns status 'invalid' with balance null and the reason,
// so no contract count is rendered (a negative cash balance used to produce a NEGATIVE contract count). An
// invalid typed balance never falls back to the live one.
//
// ACCOUNT ISOLATION: sizing reads ONE named broker account, never a sum. A login can hold several accounts
// (e.g. separate evaluation / funded accounts); summing their cash sized a trade off money no single account
// holds. Only non-archived accounts listed in the snapshot are eligible:
//   - exactly one eligible account  -> it is used automatically and named;
//   - two or more                   -> the trader must choose one (a session entry, expiring at the 18:00 ET
//                                      roll); until then there is NO size, typed balance included;
//   - a choice that is no longer an eligible account (removed, archived, or a stale id) -> no size, never a
//                                      silent switch to another account;
//   - none eligible                 -> no broker size. A typed balance is used only in an explicitly labelled
//                                      MANUAL-ONLY context (accountContext 'manual-only'): it is linked to NO account —
//                                      never to an archived one — and carries no archived identity, balance or age.
// When the broker is not connected no accounts are known: a typed balance is used the same way (manual-only).
// accountContext: 'broker-account' (one named, active account) | 'manual-only' (a typed balance, no account) | null.
// (App binds a typed balance to the account it was typed for, so switching accounts never carries it over.)

// Beyond this age a snapshot is STALE: the suggestion still renders but is visibly flagged with its age (the
// account auto-polls every 5 min, so >10 min means ~2 missed cycles — degraded, not fresh). Never hidden.
export const BALANCE_STALE_MS = 10 * 60 * 1000

const sameId = (a, b) => a != null && b != null && String(a) === String(b)

// The accounts sizing may use: non-archived accounts the snapshot lists, each with its own cashBalance row(s).
// [{ id, name, rows }] in snapshot order. Not connected -> [].
export function eligibleAccounts(snapshot) {
  if (!snapshot || !snapshot.connected) return []
  const accounts = Array.isArray(snapshot.accounts) ? snapshot.accounts : []
  const rows = Array.isArray(snapshot.balances) ? snapshot.balances : []
  const seen = new Set()
  return accounts
    .filter((a) => a && a.id != null && a.archived !== true)
    .filter((a) => (seen.has(String(a.id)) ? false : seen.add(String(a.id)))) // a duplicated id is offered once
    .map((a) => ({ id: a.id, name: a.name != null && a.name !== '' ? String(a.name) : `account ${a.id}`, rows: rows.filter((b) => b && sameId(b.accountId, a.id)) }))
}

// One account's live cash balance: 'none' (no row) | 'unreadable' (no finite amount, or more than one row —
// never summed) | 'ok' with the value. Cash balance (not net liquidation) is the conservative base: it excludes
// floating P&L, and when flat (the pre-entry state in which sizing is read) it equals account equity.
function readAccount(acct) {
  if (!acct || !acct.rows.length) return { state: 'none' }
  if (acct.rows.length > 1) return { state: 'unreadable' }
  const a = acct.rows[0].amount
  const n = a == null || a === '' || typeof a === 'boolean' ? NaN : Number(a)
  return Number.isFinite(n) ? { state: 'ok', value: n } : { state: 'unreadable' }
}

// The live balance of one account (by id, or the only eligible one when no id is given), or null if it cannot
// be vouched for. Never a sum across accounts.
export function liveBalanceFromSnapshot(snapshot, accountId = null) {
  const sel = selectAccount(snapshot, accountId)
  if (!sel.account) return null
  const r = readAccount(sel.account)
  return r.state === 'ok' ? r.value : null
}

// Which account sizing reads. { account, selection: 'auto'|'chosen'|null, problem, eligible }
//   problem: null | 'no-account' (connected, nothing eligible) | 'needs-selection' | 'not-found'
function selectAccount(snapshot, accountId) {
  const eligible = eligibleAccounts(snapshot)
  const chosen = accountId != null && accountId !== '' ? accountId : null
  if (chosen != null) {
    const hit = eligible.find((a) => sameId(a.id, chosen))
    return hit ? { account: hit, selection: 'chosen', problem: null, eligible } : { account: null, selection: null, problem: 'not-found', eligible }
  }
  if (eligible.length === 1) return { account: eligible[0], selection: 'auto', problem: null, eligible }
  return { account: null, selection: null, problem: eligible.length ? 'needs-selection' : 'no-account', eligible }
}

// Why a balance cannot be used for sizing, or null when it can (a finite number above 0).
export function sizingBalanceProblem(v) {
  if (v == null || v === '') return 'missing'
  if (typeof v === 'boolean' || !Number.isFinite(Number(v))) return 'non-finite'
  if (Number(v) < 0) return 'negative'
  if (Number(v) === 0) return 'zero'
  return null
}

const INVALID_REASON = {
  negative: 'balance is negative — sizing unavailable',
  zero: 'balance is $0 — sizing unavailable',
  'non-finite': 'balance is not a readable number — sizing unavailable',
}
const ACCOUNT_REASON = {
  'no-account': 'no active broker account — sizing suspended',
  'needs-selection': 'choose the account to size for — sizing suspended',
  'not-found': 'the chosen account is no longer an active broker account — sizing suspended',
  'no-balance': 'the broker reported no balance for this account — sizing suspended',
}

// Snapshot age in ms (or null if unknown / no clock supplied).
function ageOf(snapshot, nowMs) {
  const asOfMs = snapshot && snapshot.asOf ? Date.parse(snapshot.asOf) : NaN
  return Number.isFinite(asOfMs) && nowMs != null ? Math.max(0, nowMs - asOfMs) : null
}

// Resolve the balance sizing may use.
//   { balance, live, source: 'override'|'live'|null, status: 'ok'|'stale'|'suspended'|'invalid', ageMs, reason,
//     invalid?: 'negative'|'zero'|'non-finite', rejected?: number|null,
//     account: { id, name, selection: 'auto'|'chosen' } | null, accountProblem: null|'no-account'|'needs-selection'|'not-found'|'no-balance',
//     accountCount: number of eligible accounts,
//     accountContext: 'broker-account'|'manual-only'|null, manualOnlyReason: 'no-active-account'|'broker-not-connected'|null }
// - balance === null  <=> status 'suspended' or 'invalid'  (caller MUST NOT render a contract count)
// - balance !== null  =>  a finite number above 0, read from ONE account (or typed by the trader)
// - source 'override' <=> a manual number is in play (caller MUST render the override marker)
// - `live` is the selected account's own balance (even when it is not usable for sizing), for display beside a
//   self-report; null when no single account is selected
export function resolveSizingBalance(args = {}) {
  const r = resolveRaw(args)
  // Which account context the result belongs to. A typed balance with no identified account is MANUAL-ONLY: it is
  // tied to no broker account (archived accounts are never eligible), so it carries no account, no broker figure
  // and no snapshot age that could be mistaken for an account's.
  if (r.account) return { ...r, accountContext: 'broker-account', manualOnlyReason: null }
  if (r.source === 'override') {
    const reason = args.snapshot && args.snapshot.connected ? 'no-active-account' : 'broker-not-connected'
    return { ...r, live: null, ageMs: null, accountContext: 'manual-only', manualOnlyReason: reason }
  }
  return { ...r, accountContext: null, manualOnlyReason: null }
}

function resolveRaw({ snapshot, override = null, accountId = null, nowMs = null, staleMs = BALANCE_STALE_MS } = {}) {
  const connected = Boolean(snapshot && snapshot.connected)
  const sel = connected ? selectAccount(snapshot, accountId) : { account: null, selection: null, problem: null, eligible: [] }
  const account = sel.account ? { id: sel.account.id, name: sel.account.name, selection: sel.selection } : null
  const lr = sel.account ? readAccount(sel.account) : { state: 'none' }
  const live = lr.state === 'ok' ? lr.value : null
  const ageMs = connected ? ageOf(snapshot, nowMs) : null
  const base = { account, accountProblem: sel.problem, accountCount: sel.eligible.length }
  const suspended = (problem) => ({ ...base, accountProblem: problem, balance: null, live, source: null, status: 'suspended', ageMs, reason: ACCOUNT_REASON[problem] })
  const invalid = (source, problem, rejected) => ({
    ...base, balance: null, live, source, status: 'invalid', ageMs, reason: INVALID_REASON[problem], invalid: problem,
    rejected: rejected != null && Number.isFinite(Number(rejected)) ? Number(rejected) : null,
  })

  // With accounts known, no size (typed or live) until ONE account is identified: a typed balance is for a
  // specific account, and a choice that no longer matches never falls through to another account.
  if (sel.problem === 'needs-selection' || sel.problem === 'not-found') return suspended(sel.problem)

  // Manual override wins and is always marked (source==='override'). An invalid override is reported, never
  // silently replaced by the live balance.
  if (override != null && override !== '') {
    const problem = sizingBalanceProblem(override)
    if (problem) return invalid('override', problem, override)
    return { ...base, balance: Number(override), live, source: 'override', status: 'ok', ageMs, reason: '' }
  }

  // No live balance at all → suspend. Do NOT fall back to a manual or last-known value.
  if (!connected) {
    return { ...base, balance: null, live: null, source: null, status: 'suspended', ageMs: null, reason: 'balance unavailable — sizing suspended' }
  }
  if (sel.problem === 'no-account') return suspended('no-account')
  if (lr.state === 'none') return suspended('no-balance')
  if (lr.state === 'unreadable') return invalid('live', 'non-finite', null)
  const problem = sizingBalanceProblem(live)
  if (problem) return invalid('live', problem, live)

  const stale = ageMs != null && ageMs > staleMs
  return { ...base, balance: live, live, source: 'live', status: stale ? 'stale' : 'ok', ageMs, reason: '' }
}

export default resolveSizingBalance
