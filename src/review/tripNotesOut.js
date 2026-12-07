// Trade Review Lab -> Journal: the owner's own trip annotations offered to the Journal's CSV confirmation (V1.3, D1).
// PURE (no imports). Only what the owner typed is carried — the planned stop, an explicit rules answer, the confirmed
// idea's setup — plus the day's typed fee when the day holds exactly one round trip (a fee is never split). The Journal
// side (journal/labHandoff.js) checks account and trade date again and prefills only an unconfirmed trip.

// The Lab side: build the notes map from the Lab's trips, decisions and typed day fees (TradeReviewLab publishes it).
// trips: lab.trips · decisions: { ideas, tripNotes } · dayFeesCents: { day: cents }
export function labTripNotes(trips, decisions, dayFeesCents) {
  // a day fee covers EVERY round trip of that trading day (all accounts, provisional ones too): it can belong to one
  // trip only when the day holds exactly one
  const perDay = {}, entries = {}
  for (const t of trips || []) {
    perDay[t.tradingDay] = (perDay[t.tradingDay] || 0) + 1
    const ed = t.entryTradingDay || t.tradingDay
    entries[ed] = (entries[ed] || 0) + 1
  }
  // ...and the day's commission can include an overnight trip's opening side: the trip must also have entered that day,
  // and no other trip may have entered that day (fin review L5)
  const onlyTrip = (t) => perDay[t.tradingDay] === 1 && (t.entryTradingDay || t.tradingDay) === t.tradingDay && entries[t.tradingDay] === 1
  const settled = (trips || []).filter((t) => !t.provisional)
  const ideaOf = {}
  for (const idea of Object.values((decisions && decisions.ideas) || {})) for (const k of idea.tripKeys || []) ideaOf[k] = idea
  const out = {}
  for (const t of settled) {
    const note = (decisions && decisions.tripNotes && decisions.tripNotes[t.tripKey]) || {}
    const idea = ideaOf[t.tripKey]
    const fee = dayFeesCents && onlyTrip(t) && Number.isSafeInteger(dayFeesCents[t.tradingDay]) ? dayFeesCents[t.tradingDay] : null
    const row = {
      account: t.accountLabel, day: t.tradingDay,
      stop: Number.isFinite(note.plannedStop) ? note.plannedStop : null,
      rules: note.followedRules === 'yes' ? true : note.followedRules === 'no' ? false : null,
      setup: idea && typeof idea.setupTag === 'string' && idea.setupTag.trim() ? idea.setupTag.trim() : null,
      feesCents: fee,
    }
    if (row.stop != null || row.rules != null || row.setup != null || row.feesCents != null) out[t.tripKey] = row
  }
  return out
}
