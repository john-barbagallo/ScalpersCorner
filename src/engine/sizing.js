// Position-size module — signal_definitions_v0.3.md §5 [LOCKED].
//
//   stopPts        = round(1.25 * ATRpoints), snapped to nearest tick
//   riskPerContract= stopPts * pointValue        // MES $5/pt, ES $50/pt
//   fixedRiskSlice = 0.01 * manualBalance         // 1% of the balance you enter
//   contracts      = floor(fixedRiskSlice / riskPerContract)
//
// Output is a SUGGESTION. Never auto-applied, never order-routed.
//
// PURE. No React.
//
// NOTE (T1_OPEN_ITEMS): spec snaps the stop "to nearest structure". Structure data
// does not exist in T1 (manual), so we round to the nearest tick only; structure
// snapping is left to the trader. ATRpoints is a manual numeric input in T1.

import config from './config.js'

const roundToTick = (pts, tick) => Math.round(pts / tick) * tick

export function suggestSize({ atrPoints, balance, instrument } = {}) {
  const { k, riskPct, tickSize, pointValue, defaultInstrument, maxContracts } = config.sizing
  const instr = instrument || defaultInstrument
  const ppt = pointValue[instr] ?? pointValue[defaultInstrument]

  const atr = Number(atrPoints) || 0
  const bal = Number(balance) || 0

  const stopPts = roundToTick(k * atr, tickSize)
  const riskPerContract = stopPts * ppt
  const fixedRiskSlice = riskPct * bal
  const rawContracts = riskPerContract > 0 ? Math.floor(fixedRiskSlice / riskPerContract) : 0

  // A.5 sanity ceiling: clamp the unbounded low-ATR edge. PER-INSTRUMENT — a flat cap would permit ~10x the
  // dollar risk the instant MES -> ES. Normal sizes (below the cap) are untouched.
  const cap = maxContracts ? (maxContracts[instr] ?? maxContracts[defaultInstrument] ?? null) : null
  const contracts = cap != null ? Math.min(rawContracts, cap) : rawContracts
  const capped = cap != null && rawContracts > cap

  return {
    instrument: instr,
    stopPts,
    riskPerContract,
    fixedRiskSlice,
    contracts,
    capped,
    maxContracts: cap, // the resolved cap for THIS instrument (null if none configured)
    label: 'suggestion — confirm before entry',
  }
}

export default suggestSize
