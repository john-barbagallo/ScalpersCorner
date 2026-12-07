// The session-check summary. It reports the state of the four session checks — complete, incomplete or
// failed — and nothing more: it is advisory, it does not authorise a trade, predict direction or vouch for
// account safety. WHAT to look for is the playbook's job; whether to trade stays the trader's decision.

export const CHECK_STATE_TEXT = {
  complete: { value: 'Checks complete', sub: 'Session checks complete — every check passed.' },
  incomplete: { value: 'Checks incomplete', sub: 'Session checks incomplete — some inputs are missing or not confirmed for this session.' },
  failed: { value: 'Check failed', sub: 'One or more session checks failed.' },
}

export const ADVISORY_LINE = 'Advisory only — your trading decisions remain your responsibility. A completed checklist does not mean a trade is suitable.'

// The precise lines under the headline (display only — the state itself comes from session/check.js):
// "1 failed · 2 incomplete · 1 passed", which checks failed, and the next check still waiting for input.
export function SummaryLines({ summary, compact = false }) {
  if (!summary) return null
  return (
    <>
      <div className="verdict__counts">{summary.line}</div>
      {summary.failedNames.length ? <div className="verdict__detail verdict__detail--fail">Failed: {summary.failedNames.join(', ')}</div> : null}
      {summary.next && !compact ? <div className="verdict__detail">Next: {summary.next.label}{summary.next.text ? ` — ${summary.next.text}` : ''}</div> : null}
    </>
  )
}

// summary (optional): checkSummary(check) — when given, the counts replace the generic sub-line.
// compact (optional): a smaller, left-aligned box without the "Next:" line — for a screen that shows the next action as
// its own button (Session Check). The state, counts, failed names and advisory line are always shown.
// headline (optional, Session Check V3): a more precise headline for the SAME state — e.g. the only failed check is a
// session window that has not opened yet. The state, the counts and the failed names below are unchanged; tone sets the
// box colour only.
export default function Verdict({ state, summary = null, compact = false, headline = null, tone = null }) {
  const t = headline ? { value: headline } : (CHECK_STATE_TEXT[state] || CHECK_STATE_TEXT.incomplete)
  const cls = tone || (state in CHECK_STATE_TEXT ? state : 'incomplete')
  return (
    <div className={`verdict verdict--${cls}${compact ? ' verdict--compact' : ''}`}>
      {/* the ONLY live region: a short announcement of the headline and counts (the rest of the box is static text) */}
      <span className="lab-vh" role="status" aria-live="polite">{t.value}{summary ? `. ${summary.line}` : ''}</span>
      <div className="verdict__label">SESSION CHECK</div>
      <div className="verdict__value">{t.value}</div>
      {summary ? <SummaryLines summary={summary} compact={compact} /> : <div className="verdict__sub">{t.sub}</div>}
      <div className="verdict__advisory">{ADVISORY_LINE}</div>
    </div>
  )
}
