// §1.1 VWAP location — classify where price sits vs VWAP ±1σ / ±2σ bands.
// signal_definitions_v0.4 §1.1. PURE — no React, no framework.
//
// Mirrored verbatim (logic) in tradovate/ccRawReadsT2A.js — keep in sync.
//
// `sigma` = the volume-weighted standard deviation of typical price about VWAP
// (the band unit). ASSUMPTION (T2_OPEN_ITEMS): "bands" = volume-weighted σ at
// ±1/±2 — a standard VWAP-band definition the v0.4 spec did not pin down.

export const VWAP_ZONES = ['below-2', '-2..-1', '-1..VWAP', 'VWAP..+1', '+1..+2', 'above+2']

// Compact on-chart / parseable token per zone (shared with the readout + Phase C parser).
export const VWAP_ZONE_TOKEN = {
  'above+2': '>+2',
  '+1..+2': '+2',
  'VWAP..+1': '+1',
  '-1..VWAP': '-1',
  '-2..-1': '-2',
  'below-2': '<-2',
}

// close, vwap in price; sigma in price. Returns one of VWAP_ZONES.
export function vwapZone(close, vwap, sigma) {
  if (!(sigma > 0)) return 'VWAP..+1' // degenerate (no dispersion yet) — flagged
  const n = (close - vwap) / sigma
  if (n > 2) return 'above+2'
  if (n > 1) return '+1..+2'
  if (n >= 0) return 'VWAP..+1'
  if (n >= -1) return '-1..VWAP'
  if (n >= -2) return '-2..-1'
  return 'below-2'
}

export default vwapZone
