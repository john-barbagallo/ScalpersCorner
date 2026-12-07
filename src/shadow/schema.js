// R5 Shadow Ledger — document shapes + setup tags. PURE (no React/Firestore).
// Event-sourced: a CALL is one immutable event; an EXIT is a separate immutable event linked by callId.
// (Immutability is enforced at the DB — firestore.rules allow create only. See SHADOW_LEDGER_LAW.md.)

// Tags are now FREE TEXT (the owner types his own setup vocabulary; the P1–P6 research base-rates are retired —
// tagging live discretionary trades with them would be false labeling). SETUP_TAGS remains ONLY as a
// display-label map so pre-existing records still render their friendly legacy names; it is no longer an
// allow-list and no longer constrains what may be entered.
export const SETUP_TAGS = [
  { value: 'P1-exhaustion-reversion', label: 'P1 · Exhaustion down-gap reversion' },
  { value: 'P2-upgap-continuation', label: 'P2 · Up-gap continuation (intraday)' },
  { value: 'P3-day-after-regime', label: 'P3 · Day-after-down-gap regime' },
  { value: 'P4-delta-confirm', label: 'P4 · Delta-confirmed read' },
  { value: 'discretionary', label: 'Discretionary / other' },
]
export const SETUP_TAG_VALUES = SETUP_TAGS.map((t) => t.value)
// A known legacy value → its pretty label; any free-text tag renders as typed (falls through to `v`).
export const setupTagLabel = (v) => (SETUP_TAGS.find((t) => t.value === v) || {}).label || v

// Free-text tags: trim + cap length so a tag stays a tag (the notes field holds prose). Empty stays '' —
// calibration buckets empty as "uncategorized" rather than dropping it.
export const MAX_TAG_LEN = 40
export const normalizeTag = (v) => (v == null ? '' : String(v)).trim().slice(0, MAX_TAG_LEN)

export const INSTRUMENTS = ['MES', 'ES']

// Build the immutable pre-trade CALL event (server timestamp + createdAt added by the persistence layer).
export function makeCallEvent(input) {
  return {
    kind: 'call',
    instrument: INSTRUMENTS.includes(input.instrument) ? input.instrument : 'MES',
    direction: input.direction === 'short' ? 'short' : 'long',
    entry: Number(input.entry),
    stop: Number(input.stop),
    target: input.target === '' || input.target == null ? null : Number(input.target),
    timeExit: (input.timeExit || '').toString().slice(0, 80), // free-text time-based plan, optional
    setupTag: normalizeTag(input.setupTag), // free text; '' allowed (→ uncategorized in calibration)
    reason: (input.reason || '').toString().slice(0, 280),
  }
}

// Build the immutable EXIT event linked to a call.
export function makeExitEvent(callId, input) {
  return {
    kind: 'exit',
    callId,
    exitPrice: Number(input.exitPrice),
    note: (input.note || '').toString().slice(0, 280),
  }
}

// Validate a NEW CALL form before submit. Returns { ok, errors:{field:msg} }.
export function validateCallForm(input) {
  const errors = {}
  const entry = Number(input.entry)
  const stop = Number(input.stop)
  if (!isFinite(entry)) errors.entry = 'Entry price required'
  if (!isFinite(stop)) errors.stop = 'Stop price required'
  if (isFinite(entry) && isFinite(stop)) {
    if (entry === stop) errors.stop = 'Stop must differ from entry (it defines 1R)'
    else if (input.direction === 'short' && stop <= entry) errors.stop = 'Short: stop must be ABOVE entry'
    else if (input.direction !== 'short' && stop >= entry) errors.stop = 'Long: stop must be BELOW entry'
  }
  if (input.target !== '' && input.target != null && !isFinite(Number(input.target))) errors.target = 'Target must be a number'
  if (!input.reason || !input.reason.trim()) errors.reason = 'One-line reason required'
  return { ok: Object.keys(errors).length === 0, errors }
}
