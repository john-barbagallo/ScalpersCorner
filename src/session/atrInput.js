// Session Check ATR INPUT VALIDITY (completion layer + display + journal snapshot). PURE (no React/network).
//
// One rule for the two manual volatility inputs (current ATR, ATR baseline): a value counts as a measurement only when
// it is a finite number ABOVE 0. Blank is 'missing'; anything typed that is 0, negative or unreadable is 'invalid'.
// Neither 'missing' nor 'invalid' may complete the volatility check, show an ATR state, or be stored as an observed
// state. The engine is NOT changed by this: it still receives the same ATR state and ATR points as before
// (session/engineInputs.js already refuses a stop width from an ATR that is not above 0).

// -> 'missing' | 'invalid' | 'valid'
export function atrInputStatus(v) {
  if (v == null || v === '') return 'missing'
  if (typeof v === 'boolean') return 'invalid'
  if (typeof v === 'string' && v.trim() === '') return 'missing'
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? 'valid' : 'invalid'
}

export const validAtrInput = (v) => atrInputStatus(v) === 'valid'

// Both inputs usable -> the ATR state may be shown / recorded as an observation.
export const atrPairReady = (atr, atrBaseline) => validAtrInput(atr) && validAtrInput(atrBaseline)

// The field-level explanation for a typed value that is not usable (null when blank or valid).
export const ATR_INVALID_TEXT = {
  atr: 'Enter an ATR greater than zero.',
  atrBaseline: 'Enter a baseline greater than zero.',
}
export const atrFieldError = (key, v) => (atrInputStatus(v) === 'invalid' ? ATR_INVALID_TEXT[key] : null)
