// V2.1 ACCOUNT LIFECYCLE — which per-day CSV counts the SHELL uses (Today, Session Check, Journal sessions, Risk). PURE.
// The Lab publishes the counts of the history it has open, tagged { scope, historyId } (ui/review/labBridge.js). The shell
// must describe the CURRENT account history, never an archived one opened in the Lab to look back at:
//   - no account list (one history, or the Lab in this tab only): the published counts, as before;
//   - counts published by the CURRENT history of this sign-in: used, and kept;
//   - anything else (an archived history is open, or nothing published yet): the kept counts of the CURRENT history if
//     they are for this sign-in and this current history, else none (null = no CSV for the day yet, as before an import).
// kept: the previous answer's `kept` ({ scope, id, counts } | null). -> { counts, kept }
// V2.1 financial review M1: Session Check's "Not started trading" one-tap is withheld whenever a CSV shows trades for the
// day (session/discipline.js csvActivity). That guard must FAIL CLOSED across evaluations: today's trades in the history
// open in the Lab (an evaluation archived today, viewed again) still withhold it, even though the current history has none.
// -> the day's counts to give that guard: the current history's when they show activity, else the open history's.
const active = (c) => Boolean(c) && (Number(c.trades) || 0) + (Number(c.provisional) || 0) > 0
export function activityGuardDay(currentDay, publishedDay) {
  if (active(currentDay)) return currentDay
  if (active(publishedDay)) return publishedDay
  return currentDay || null
}

export function shellDayCounts({ registry, scope, owner, counts, kept = null }) {
  if (!registry) return { counts, kept }
  const activeId = registry.activeId
  if (owner && owner.scope === scope && owner.historyId === activeId) {
    const k = { scope, id: activeId, counts }
    return { counts, kept: k }
  }
  const ok = kept && kept.scope === scope && kept.id === activeId
  return { counts: ok ? kept.counts : null, kept: ok ? kept : null }
}
