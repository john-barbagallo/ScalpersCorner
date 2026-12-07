// A typed R against the trade's own prices — ONE rule for the CSV-confirm form and the manual form (SC-034, owner ruling
// D4 = A, 2026-12-03; the rule is the CSV form's, fin reviews L4 / L5): the sign must match the points the prices made,
// and a trade that made 0 points is 0R. -> the reason it is refused, or null. PURE.
export function typedRAgainstPrices(typedR, entryAvg, exitAvg, direction) {
  if (typedR == null || !Number.isFinite(entryAvg) || !Number.isFinite(exitAvg)) return null
  const points = (exitAvg - entryAvg) * (direction === 'long' ? 1 : -1)
  // a losing trade is never a positive R; 0 stays a scratch (fin review L4)
  if (typedR * points < 0) return `This trade ${points < 0 ? 'lost' : 'made'} points — its R cannot be ${typedR > 0 ? 'positive' : 'negative'}.`
  // a scratch (exit = entry) is 0R (release review fin L5)
  if (exitAvg === entryAvg && typedR !== 0) return 'This trade made 0 points — its R is 0.'
  return null
}
