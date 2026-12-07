// Shared Layer-1 read modules (§1) — the "write once" logic for BOTH consumers:
// the Tradovate indicator (which inlines mirror-copies, since it can't import repo
// modules) and the cockpit auto-feed. PURE — no React, no framework.

import { vwapZone, VWAP_ZONES, VWAP_ZONE_TOKEN } from './vwapZone.js'
import { valueArea, profileLocation, PROFILE_LOCATIONS, PROFILE_TOKEN } from './profile.js'
import { cvdState, cvdStateFromDeltas, CVD_TOKEN, swingDivergence, pivots } from './cvd.js'
import { atrState, ATR_STATES, ATR_BUCKETS } from './atrState.js'
import { resumptionCandle, failedAuctionTrigger, retestHeld } from './candles.js'
import { stretchRead } from './stretch.js'
import { tradePlan, nextLevelBeyond, planOutcome } from './plan.js'
import { formatReadout } from './readout.js'
import { makeEma, emaSeries, regimeOf, regimeAlign, regimeSym } from './regime.js'
import { stackOrder, s5Init, s5Reduce, s5CrossGrade } from './crossover.js'

export {
  vwapZone, VWAP_ZONES, VWAP_ZONE_TOKEN,
  valueArea, profileLocation, PROFILE_LOCATIONS, PROFILE_TOKEN,
  cvdState, cvdStateFromDeltas, CVD_TOKEN, swingDivergence, pivots,
  atrState, ATR_STATES, ATR_BUCKETS,
  resumptionCandle, failedAuctionTrigger, retestHeld, stretchRead, tradePlan, nextLevelBeyond, planOutcome,
  formatReadout,
  makeEma, emaSeries, regimeOf, regimeAlign, regimeSym,
  stackOrder, s5Init, s5Reduce, s5CrossGrade,
}

// Compute all four §1 states + the readout string from already-derived scalars/series.
// (The indicator derives these from raw bars; the cockpit can call this directly.)
//   close, vwap, sigma : numbers
//   profileMap         : { price: volume }
//   closes, cvds       : arrays oldest->newest
//   atr, atrBaseline   : numbers
//   tickSize           : number (at-POC tolerance = 1 tick)
//   cvdLookback, cvdSwingPct, atrBuckets, valueAreaPct : optional overrides
export function computeStates(input) {
  const {
    close, vwap, sigma,
    profileMap = {},
    closes = [], cvds = [],
    atr, atrBaseline,
    tickSize = 0,
    cvdLookback = 15, cvdSwingPct = 0.25,
    atrBuckets = ATR_BUCKETS, valueAreaPct = 0.7,
  } = input

  const va = valueArea(profileMap, valueAreaPct)
  const states = {
    vwapZone: vwapZone(close, vwap, sigma),
    profileLoc: profileLocation(close, va, tickSize),
    cvd: cvdState(closes, cvds, cvdLookback, cvdSwingPct),
    atrState: atrState(atr, atrBaseline, atrBuckets),
    valueArea: va,
  }
  states.readout = formatReadout({
    vwapZone: states.vwapZone,
    profileLoc: states.profileLoc,
    cvdState: states.cvd.state,
    atrState: states.atrState,
  })
  return states
}

// Phase C — compute the four §1 reads from the cockpit's MANUAL RAW inputs (numbers
// the trader reads off the chart), producing exactly the ctx fields the T1 scorer's
// four read-slots need. Pure; the cockpit imports this, it does not fork the reads.
//   close, vwap, sigma                      -> vwapZone
//   poc, vah, val, tickSize (+ close)        -> profileLocation (+ atLevel)
//   cvdPriceChange, cvdChange, cvdSwing      -> cvd state
//   atr, atrBaseline                         -> atr state
export function computeCockpitReads(raw) {
  const {
    close, vwap, sigma,
    poc, vah, val, tickSize = 0,
    cvdPriceChange, cvdChange, cvdSwing,
    atr, atrBaseline,
    cvdSwingPct = 0.25, atrBuckets = ATR_BUCKETS, valueAreaPct = 0.7,
  } = raw

  // value area straight from the trader's POC/VAH/VAL (no full profile needed)
  const va =
    Number.isFinite(poc) && Number.isFinite(vah) && Number.isFinite(val)
      ? { poc, vah, val, valueAreaPct }
      : null

  const profileLoc = profileLocation(close, va, tickSize)
  const cvd = cvdStateFromDeltas(cvdPriceChange, cvdChange, cvdSwing, cvdSwingPct)
  const states = {
    vwapZone: vwapZone(close, vwap, sigma),
    profileLoc,
    atLevel: profileLoc !== 'inside-value', // detectors' ctx.profile.atLevel
    cvd,
    atrState: atrState(atr, atrBaseline, atrBuckets),
    valueArea: va,
  }
  states.readout = formatReadout({
    vwapZone: states.vwapZone,
    profileLoc,
    cvdState: cvd.state,
    atrState: states.atrState,
  })
  return states
}

export default computeStates
