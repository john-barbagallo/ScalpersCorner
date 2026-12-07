// Why the stop used for sizing differs from the ATR: the sizing policy (engine/config.js sizing.k, signal_definitions §5)
// sets stop = k × ATR rounded to the nearest tick — with k = 1.25 a 12-point ATR gives a 15-point stop. Risk & size showed the
// ATR beside a size card computed on the 15-point stop, and the relationship lived only inside an info tip.
// This explains the ENGINE's own result (result.sizeSuggestion): it never computes a size or a stop the engine did not.
// If the engine's stop does not match k × ATR on the tick grid (a caller passing mismatched values), it returns null
// rather than state a reason that could be wrong. Display only. PURE (no React).
import config from '../engine/config.js'

const fmt = (n) => String(Math.round(Number(n) * 10000) / 10000)
const usd = (n) => '$' + Number(n).toLocaleString('en-US', Number(n) % 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })

// atr: the session ATR entry; size: the engine's sizeSuggestion { stopPts, riskPerContract, instrument }
// -> null | { atr, stopPts, k, tick, raw, rounded, pointValue, instrument, riskPerContract, reason, riskText }
export function stopBasis(atr, size, sizing = config.sizing) {
  const a = Number(atr)
  if (atr == null || atr === '' || !Number.isFinite(a) || a <= 0 || !size) return null
  const stop = Number(size.stopPts)
  if (!Number.isFinite(stop) || stop <= 0) return null
  const { k, tickSize: tick, pointValue } = sizing
  const raw = k * a
  if (Math.abs(Math.round(raw / tick) * tick - stop) > 1e-9) return null // not the engine's stop for this ATR: say nothing
  const rounded = Math.abs(raw - stop) > 1e-9
  const ppt = pointValue[size.instrument]
  const riskOk = Number.isFinite(ppt) && Math.abs(stop * ppt - Number(size.riskPerContract)) < 1e-9
  return {
    atr: a, stopPts: stop, k, tick, raw, rounded, pointValue: ppt, instrument: size.instrument, riskPerContract: Number(size.riskPerContract),
    reason: rounded
      ? `${fmt(k)} × your ${fmt(a)}-pt ATR = ${fmt(raw)} pts, rounded to the nearest ${fmt(tick)}-pt tick`
      : `${fmt(k)} × your ${fmt(a)}-pt ATR`,
    riskText: riskOk ? `${fmt(stop)} pts × ${usd(ppt)} per point = ${usd(stop * ppt)} risk per ${size.instrument} contract` : null,
  }
}

export default stopBasis
