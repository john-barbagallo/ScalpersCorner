// One flat-check group (account label + contract + covered period): its facts, the trades it covers and the owner's
// three attestations. Shared by Journal sync and Review › Export boundaries (2026-11-13) — ONE wording, ONE answer store
// (the App's flat answers, journal/flatStore.js). Every attestation's text is unchanged from Journal sync V1.4.
// WebKit touch (2026-11-13): no element AROUND these checkboxes may take focus (tabIndex). A checkbox is not focused by a
// tap in WebKit, so focus went to the nearest focusable ancestor; that scrolled the page between touch start and end and
// the first tap was lost. Focus targets are headings beside the boxes, never their containers.

const ET = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
export const when = (ms) => ET.format(new Date(ms)) + ' ET'
const DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
export const tradeDay = (d) => DAY.format(new Date(d + 'T12:00:00Z'))
const money = (cents) => (cents < 0 ? '-$' : '+$') + (Math.abs(cents) / 100).toFixed(2)
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s)
const tradeText = (c) => `${cap(c.direction)} ${c.qty} × ${c.symbol}`

// Review › Export boundaries asks each statement as a question with three deliberate answers and NO default: Yes (the
// same timed fact Journal sync's tick stores), No, Not sure. Only Yes is a confirmation; No and Not sure keep the trades
// unproven exactly like an unanswered box. Yes is listed LAST (a.11y review L2): arrowing through the options from the
// start never lands on the sworn statement first.
const CHOICES = [['unsure', 'Not sure'], ['no', 'No'], ['yes', 'Yes, this is true']]
function Choice({ fact, gid, f, other, onChoice, disabled, children }) {
  const name = `${gid}-${fact}`
  // Yes only for a ticked AND timed fact (withFlatChecks' rule): a tick without its time is not an answer (review L10)
  const value = f[fact] && Number.isFinite(f[fact + 'AtMs']) ? 'yes' : other[fact] === 'no' || other[fact] === 'unsure' ? other[fact] : null
  return (
    <fieldset className="bc-q">
      <legend className="bc-q__text">{children}</legend>
      <div className="bc-q__opts">
        {CHOICES.map(([v, label]) => (
          <label key={v} className={`bc-q__opt${value === v ? ' bc-q__opt--on' : ''}`}>
            <input type="radio" name={name} value={v} checked={value === v} disabled={disabled || undefined} onChange={() => onChoice(fact, v)} />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

// g: the group (journalCandidates check); mine: its trades to list; f: the saved answer ({ coverage, start, end, …AtMs });
// needsStart / needsEnd: which facts to ask; coverageSides: { start, end } the coverage statement names — always the
// GROUP's sides, so its one stored Yes means the same words wherever it is given (financial review M2); onFact(fact, on);
// idSuffix: '' (Journal sync) | 'bc' (Review); children: shown after the facts
// the readable part of the key plus a hash of the WHOLE key: two keys differing only in punctuation never share an id
const fnv = (str) => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 } return h.toString(36) }
export const groupHeadingId = (key, idSuffix = '') => 'jsync-chk-' + key.replace(/[^A-Za-z0-9]+/g, '-') + '-' + fnv(key) + (idSuffix ? '-' + idSuffix : '')
export function FlatCheckGroup({ g, mine, f = {}, needsStart, needsEnd, coverageSides = null, onFact = null, mode = 'tick', other = {}, onChoice = null, headingLevel = 'h3', idSuffix = '', describedBy = null, disabled = false, children = null }) {
  const n = mine.length
  const hid = groupHeadingId(g.key, idSuffix)
  const covStart = coverageSides ? coverageSides.start : needsStart
  const covEnd = coverageSides ? coverageSides.end : needsEnd
  const files = [...new Set([...(g.startFiles || []), ...(g.endFiles || [])])].join(', ')
  const H = headingLevel
  // the existing attestation statements, word for word (Journal sync V1.4)
  const coverageText = <><b>Export coverage (from my Tradovate records):</b> the date range I chose for {files} {covStart ? <>starts before {when(g.firstEntryMs)}</> : null}{covStart && covEnd ? ' and ' : null}{covEnd ? <>ends after {when(g.lastCloseMs)}</> : null}. I checked the range I exported — the file does not say.</>
  const startText = <><b>No carried-in position:</b> before {when(g.firstEntryMs)} I had no open {g.symbol} position on {g.accountLabel} — nothing carried in from an earlier session.</>
  const endText = <><b>No remaining position:</b> after {when(g.lastCloseMs)} I had no open {g.symbol} position on {g.accountLabel} at any time up to the end of that date range — no runner left open, even one I closed later.</>
  return (
    <div className="jsync__check" role="group" aria-labelledby={hid}>
      <H id={hid} className="jsync__check-h" tabIndex={-1} aria-describedby={describedBy || undefined}>{g.symbol} · account {g.accountLabel} (CSV label)</H>
      <dl className="jsync__facts">
        <dt>Contract</dt><dd>{g.symbol} (exactly as in the CSV)</dd>
        <dt>Account</dt><dd>{g.accountLabel} — the label you gave the import, not broker-verified</dd>
        <dt>Trading {g.firstDay === g.lastDay ? 'day' : 'days'}</dt><dd>{g.firstDay === g.lastDay ? tradeDay(g.firstDay) : `${tradeDay(g.firstDay)} – ${tradeDay(g.lastDay)}`}</dd>
        <dt>Source file(s)</dt><dd>{files}</dd>
        <dt>First entry</dt><dd>{when(g.firstEntryMs)}</dd>
        <dt>Last exit</dt><dd>{when(g.lastCloseMs)}</dd>
      </dl>
      {/* Concept C progressive disclosure: the trades this check covers, on request */}
      <details className="jsync__check-more" open={n <= 8 || undefined}>
        <summary>Show the {plural(n, 'trade')} this check covers</summary>
        <ul className="jsync__check-trades" aria-label={`${plural(n, 'trade')} waiting`}>
          {mine.map((c) => <li key={c.syncId}>{tradeText(c)} · {when(c.entryMs)} → {when(c.exitMs)} · {money(c.grossCents)} gross</li>)}
        </ul>
      </details>
      {children}
      {mode === 'choice' ? (
        <>
          <Choice fact="coverage" gid={hid} f={f} other={other} onChoice={onChoice} disabled={disabled}>{coverageText}</Choice>
          {needsStart ? <Choice fact="start" gid={hid} f={f} other={other} onChoice={onChoice} disabled={disabled}>{startText}</Choice> : null}
          {needsEnd ? <Choice fact="end" gid={hid} f={f} other={other} onChoice={onChoice} disabled={disabled}>{endText}</Choice> : null}
        </>
      ) : (
        <>
          <label className="jsync__pick">
            <input type="checkbox" checked={Boolean(f.coverage)} disabled={disabled || undefined} onChange={(e) => onFact('coverage', e.target.checked)} />
            <span>{coverageText}</span>
          </label>
          {needsStart ? (
            <label className="jsync__pick">
              <input type="checkbox" checked={Boolean(f.start)} disabled={disabled || undefined} onChange={(e) => onFact('start', e.target.checked)} />
              <span>{startText}</span>
            </label>
          ) : null}
          {needsEnd ? (
            <label className="jsync__pick">
              <input type="checkbox" checked={Boolean(f.end)} disabled={disabled || undefined} onChange={(e) => onFact('end', e.target.checked)} />
              <span>{endText}</span>
            </label>
          ) : null}
        </>
      )}
      <p className="jsync__basis">These are your confirmations (owner-confirmed), not broker-verified evidence. Each record says so.</p>
    </div>
  )
}
