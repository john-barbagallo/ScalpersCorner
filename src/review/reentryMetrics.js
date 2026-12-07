// V1.6 release ruling (2026-11-02): two re-entry figures exist and they are DIFFERENT metrics, so each keeps its own
// calculation and carries its own name and definition. Nothing here computes; it only names.
//
//   next-trade  (V1.2, sessionIntel.nextTradePairs = analytics.afterResult's pairs, unchanged): consecutive round trips
//               in ENTRY order in one session. "Before" is the trade entered just before, even if it was still open
//               (its gap from that exit is then below 0). Pairs touching a not-counted trade are skipped; the other
//               pairs of that session still count.
//   after-close (V1.6, patterns.js): the round trip that CLOSED last before this entry, in sessions where every round
//               trip is proven only. A trade entered while another was still open is left out (no result was known).

export const REENTRY_METRICS = {
  'next-trade': {
    name: 'Next trade (entry order)',
    group: (result, when) => `Next trade after a ${result}, ${when}`,
    definition: 'The next round trip entered in the same session, by the minutes from the previous exit to its entry. It counts a trade entered before the previous one closed, and skips only a pair with a not-counted trade.',
  },
  'after-close': {
    name: 'Re-entry after a closed trade',
    group: (result, when) => `Re-entry after a ${result}, ${when}`,
    definition: 'The trade that closed last before this entry, same session. Only sessions where every round trip is proven; a trade entered while another was still open is left out.',
  },
}

export const reentryWhen = (rapid, rapidMin) => (rapid ? `within ${rapidMin} min` : `${rapidMin} min or later`)
