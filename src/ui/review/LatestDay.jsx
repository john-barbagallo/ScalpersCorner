// Trade Review Lab — "Latest trading day": a quick summary of the newest ES trading day in the history, so the
// daily journey (import → glance → review the day) needs no table. It shows figures the Lab ALREADY computes for
// the Daily review (analytics.daily) — nothing is calculated here. The same rules apply: no totals while the
// history is not reconciled; fees are only what you typed ("needs fees" until then); a day holding a provisional
// trade keeps its gross but leaves its path figures withheld (they are not shown here at all). The ⓘ help for these
// terms sits with the full figures (Overview, Daily review), so each help topic appears once per view.
// V1.7: account labels are never added together. With several labels, `byAccount` carries each label's own days
// (the same engine scoped to that label) and the card shows one row per label that traded the newest day.
// Grouping trades into setups is optional: it is offered as a secondary action, never as the next required step.

import { usd, tone } from './format.js'
import { MISSING, plural } from './copy.js'

function Figures({ d, shared = false, fee = null }) {
  const estimated = fee && fee.provenance === 'estimated' && (shared || d.feesCents == null)
  const inSummary = fee && fee.provenance === 'actual-period'
  const oneDay = inSummary && fee.summaryDayFeesCents != null // a broker summary dated exactly this day: its fee and net are this day's
  return (
    <dl className="lab-latest__figs">
      <div><dt>Gross</dt><dd className={tone(d.grossCents)}>{usd(d.grossCents)}</dd></div>
      <div><dt>Round trips</dt><dd>{d.roundTrips}</dd></div>
      <div>
        <dt>Wins / losses</dt>
        <dd>{d.wins} / {d.losses}{d.provisionalTrips ? <span className="cal-n"> (+{d.provisionalTrips} provisional)</span> : null}</dd>
      </div>
      {/* V1.7 review: a fee typed for a date another label also traded is kept, but not split to one label */}
      {estimated ? <div><dt>Estimated fees</dt><dd>{usd(fee.feesCents, { sign: false })}</dd></div> : <div><dt>Fees</dt><dd>{oneDay ? <>{usd(fee.summaryDayFeesCents, { sign: false })} <span className="cal-n">your broker summary</span></> : inSummary ? <span className="cal-n">in your broker summary total</span> : shared ? <span className="cal-n">typed for the date — also covers another account</span> : d.feesCents == null ? <span className="cal-n">{MISSING.unknown}</span> : usd(d.feesCents, { sign: false })}</dd></div>}
      {estimated ? <div><dt>Estimated net</dt><dd className={tone(fee.estimatedNetCents)}>{usd(fee.estimatedNetCents)}</dd></div> : <div><dt>Net</dt><dd className={tone(oneDay ? fee.summaryDayNetCents : d.netCents)}>{oneDay ? usd(fee.summaryDayNetCents) : inSummary ? <span className="cal-n">whole period only</span> : shared ? <span className="cal-n">not split per account</span> : d.netCents == null ? <span className="cal-n">{MISSING.unknown}</span> : usd(d.netCents)}</dd></div>}
    </dl>
  )
}

// subsetNote (Review V2.1, blind returning test): the label of the scope shown above when it leaves rows out — this card
// always describes the whole latest day, so it says so beside a subset (Daily review shows the subset's part of the day)
export default function LatestDay({ lab, byAccount = null, ledgers = {}, onOpenDaily, onOpenIdeas, subsetNote = null }) {
  if (!lab.trips.length) return null
  if (!lab.analytics) {
    return (
      <section className="lab-latest lab-latest--withheld" aria-labelledby="lab-latest-h">
        <h3 className="sl-h3" id="lab-latest-h">Latest trading day</h3>
        <p className="cal-sub">Totals are {MISSING.withheld}: the imported rows are not reconciled yet (what to do is under Reconciliation in Overview).</p>
      </section>
    )
  }
  const days = lab.analytics.daily
  if (!days.length) return null
  const d = days.reduce((a, b) => (b.day > a.day ? b : a))
  // several labels: one row per label that traded the newest day, each from its own scoped figures
  const rows = byAccount ? byAccount.map((x) => ({ account: x.account, d: x.daily.find((y) => y.day === d.day), shared: (x.withheldFeeDays || []).includes(d.day) })).filter((x) => x.d) : null
  const accounts = rows ? rows.map((x) => x.account) : [...new Set(d.trips.map((t) => t.accountLabel))]
  const ideasOpen = lab.suggestions.length
  return (
    <section className="lab-latest" aria-labelledby="lab-latest-h">
      <div className="lab-latest__head">
        <h3 className="sl-h3" id="lab-latest-h">
          Latest trading day <span className="lab-latest__day">{d.day}</span>
        </h3>
        <span className="cal-n">{rows && rows.length > 1 ? 'each account label on its own' : accounts.join(', ')}</span>
      </div>
      {subsetNote ? <p className="cal-sub lab-latest__whole" data-testid="lab-latest-whole">The whole day from all saved history — the figures above show {subsetNote.charAt(0).toLowerCase() + subsetNote.slice(1)} only, and Daily review shows that part of the day.</p> : null}
      {rows && rows.length ? rows.map((x) => (
        <div key={x.account} className="lab-latest__acct" data-testid="lab-latest-acct">
          <div className="lab-latest__label"><b>{x.account}</b></div>
          <Figures d={x.d} shared={x.shared} fee={ledgers[x.account] ? ledgers[x.account].days.find((y) => y.day === d.day) : null} />
          {x.d.provisionalTrips ? <p className="cal-sub">{plural(x.d.provisionalTrips, 'provisional trade')}: its gross counts; its best point, low point and biggest drop are {MISSING.withheld}.</p> : null}
        </div>
      )) : (
        <>
          <Figures d={d} fee={ledgers[accounts[0]] ? ledgers[accounts[0]].days.find((y) => y.day === d.day) : null} />
          {d.provisionalTrips ? <p className="cal-sub">This day holds {plural(d.provisionalTrips, 'provisional trade')}: its gross counts; its best point, low point and biggest drop are {MISSING.withheld}.</p> : null}
        </>
      )}
      <div className="lab-latest__actions">
        <button type="button" className="lab-btn" onClick={onOpenDaily}>Go to Daily review</button>
        {ideasOpen ? <button type="button" className="lab-btn" onClick={onOpenIdeas}>Look at {plural(ideasOpen, 'possible setup group')} <span className="cal-n">(optional)</span></button> : null}
      </div>
    </section>
  )
}
