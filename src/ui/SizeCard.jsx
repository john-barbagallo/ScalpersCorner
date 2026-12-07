// Position-size SUGGESTION. Always labeled "confirm before entry" (§5, non-neg #4).
// Never auto-applied, never order-routed.

export default function SizeCard({ size }) {
  const { contracts, stopPts, riskPerContract, instrument } = size
  return (
    <div className="size-card">
      <div className="size-card__grid">
        <div className="size-card__item">
          <div className="size-card__num">{contracts}</div>
          <div className="size-card__cap">contracts ({instrument})</div>
        </div>
        <div className="size-card__item">
          <div className="size-card__num">{stopPts}</div>
          <div className="size-card__cap">stop (pts)</div>
        </div>
        <div className="size-card__item">
          <div className="size-card__num">${riskPerContract}</div>
          <div className="size-card__cap">risk / contract</div>
        </div>
      </div>
      <div className="size-card__label">suggestion — confirm before entry</div>
    </div>
  )
}
