// The structured readout string — the handoff format the indicator renders and
// the cockpit (Phase C) will parse. PURE.
//
//   "VWAP:+1 | PROF:atPOC | CVD:confirm | ATR:NORMAL"
//
// Mirrored (logic) in tradovate/ccRawReadsT2A.js — keep in sync. The Phase C
// quick-entry parser will be the inverse of formatReadout (not built yet).

import { VWAP_ZONE_TOKEN } from './vwapZone.js'
import { PROFILE_TOKEN } from './profile.js'
import { CVD_TOKEN } from './cvd.js'

export function formatReadout({ vwapZone, profileLoc, cvdState, atrState }) {
  const v = VWAP_ZONE_TOKEN[vwapZone] ?? '?'
  const p = PROFILE_TOKEN[profileLoc] ?? '?'
  const c = CVD_TOKEN[cvdState] ?? '?'
  const a = atrState ?? '?'
  return `VWAP:${v} | PROF:${p} | CVD:${c} | ATR:${a}`
}

export default formatReadout
