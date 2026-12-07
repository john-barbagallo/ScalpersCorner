// Trade Review Lab — performance overview (only rendered when the import reconciles). The four figures
// most people need first are always shown; the rest sit behind "More metrics".

import { usd, pct, num, tone } from './format.js'
import { MIN_SAMPLE } from '../../review/analytics.js'
import { MISSING, plural } from './copy.js'
import { Help } from './fields.jsx'

const FEE_LABEL = {
  none: 'not in the CSV · set a fee rate under Fees & evidence below, or type them per day',
  partial: 'typed for some days only',
  days: 'typed per day by you',
  report: 'report total typed by you',
}

function Tile({ label, help, value, sub, cls = '', tag = null, action = null }) {
  return (
    <div className={`sl-tile ${cls}`}>
      {tag ? <span className="sl-tile__tag">{tag}</span> : null}
      <div className="sl-tile__v">{value}</div>
      <div className="sl-tile__l"><span className="sl-tile__name">{label}</span>{help ? <> <Help k={help} label={label} /></> : null}</div>
      {sub ? <div className="sl-tile__s">{sub}</div> : null}
      {action}
    </div>
  )
}

// The fee tiles read the fee selector (review/feeView.js), the same figure the calibration section and Daily review use, in
// its own words: an estimate is never shown as a supplied figure. The existing figure stands only if the selector has none.
const rateWords = (fv) => fv.rates.map((r) => `${r.root} ${r.text} per contract round trip${r.source === 'manual' ? ' (set by you)' : ''}`).join(' · ')
export function feeTiles(o, feeSourceText, fv, feeSourceId = null) {
  const f = o.fees
  // the source line names a summary only when that summary is the whole figure
  const feeSource = fv && fv.state !== 'unknown' && feeSourceText && fv.blocks.length === 1 && fv.blocks[0].summaryId === feeSourceId && !fv.coverage.typedFeesCents && !fv.days.some((d) => d.provenance === 'actual') ? feeSourceText : !fv ? feeSourceText : null
  if (fv && fv.state !== 'unknown') {
    const net = fv.state === 'actual' ? fv.actualNetCents : fv.estimatedNetCents
    const c = fv.coverage
    const money = (v) => usd(v, { sign: false })
    const parts = [fv.blocks.length ? `${money(c.summaryFeesCents)} from your broker summary` : null, fv.days.some((d) => d.provenance === 'actual') ? `${money(c.typedFeesCents)} you typed` : null].filter(Boolean)
    const sub = fv.state === 'estimated' ? `${rateWords(fv)} · ${fv.contracts} contracts`
      : fv.state === 'mixed' ? `${parts.join(' · ')} · ${money(c.estimatedFeesCents)} estimated · supplied on ${c.actualDays} of ${c.days} days`
        : fv.typedOnly ? 'typed per day by you' : feeSource || (fv.days.some((d) => d.provenance === 'actual') ? parts.join(' · ') : 'as you typed them, compared with your CSV · not confirmed by the broker')
    const tag = fv.state === 'estimated' ? 'est.' : fv.state === 'mixed' ? 'part est.' : null
    const edge = fv.state === 'estimated' ? ' sl-tile--est' : fv.state === 'mixed' ? ' sl-tile--mix' : ''
    return {
      fees: { label: fv.labels.fees, value: money(fv.feesCents), sub, cls: `sl-tile--neutral${edge}`, tag },
      net: { label: fv.labels.net, value: usd(net), sub: fv.state === 'estimated' ? 'gross − estimated fees' : fv.state === 'mixed' ? 'gross − fees, part of them estimated' : fv.typedOnly ? 'gross − the fees you typed' : feeSource ? 'gross − fees from your broker summary' : 'gross − these fees', cls: `${net >= 0 ? 'sl-tile--good' : 'sl-tile--bad'}${edge}`, tag },
    }
  }
  // no selector at all (an embedder that passes none): the engine's own figure. With a selector, unknown is unknown.
  if (!fv && o.netCents != null) {
    return {
      fees: { label: 'Fees', value: usd(f.feesCents, { sign: false }), sub: feeSource && f.mode === 'report' ? feeSource : FEE_LABEL[f.mode], cls: 'sl-tile--neutral' },
      net: { label: 'Net P&L', value: usd(o.netCents), sub: feeSource && f.mode === 'report' ? 'gross − fees from your broker summary' : 'gross − the fees you typed', cls: o.netCents >= 0 ? 'sl-tile--good' : 'sl-tile--bad' },
    }
  }
  const partial = fv && fv.coverage.days && fv.coverage.unknownDays < fv.coverage.days
  const suspended = fv && fv.limitations.find((l) => l.code === 'rate-evidence-changed')
  return {
    fees: { label: 'Fees', value: MISSING.unknown, sub: suspended ? suspended.text : partial ? `known for ${fv.coverage.days - fv.coverage.unknownDays} of ${fv.coverage.days} days` : FEE_LABEL[f.mode], cls: 'sl-tile--warn' },
    net: { label: 'Net P&L', value: MISSING.unknown, sub: partial ? 'no net until every day has a fee source' : 'set a fee rate under Fees & evidence below, or type fees, to see net', cls: 'sl-tile--warn' },
  }
}

export default function OverviewSection({ analytics, scopeLabel = null, feeSource = null, feeSourceId = null, feeView = null, onCalibrate = null }) {
  const o = analytics.overview
  const f = o.fees
  const ft = feeTiles(o, feeSource, feeView, feeSourceId)
  const provDays = o.drawdownDaysUnavailable
  return (
    <div className="lab-section" id="lab-overview">
      <h3 className="sl-h3">Performance overview <span className="cal-n">{scopeLabel ? `${scopeLabel} · ` : ''}{plural(o.roundTrips, 'round trip')} · {plural(o.tradingDays, 'trading day')}</span></h3>
      {o.building ? (
        <div className="cal-sub">
          <span className="cal-tag cal-tag--building">small sample</span> Fewer than {MIN_SAMPLE} round trips: rates below describe these trades only. <Help k="smallSample" label="Small sample" />
        </div>
      ) : null}
      <div className="sl-dash">
        <Tile label="Gross P&L" help="gross" value={usd(o.totalCents)} sub={scopeLabel ? `${scopeLabel} · before fees` : "before fees · from your fill prices"} cls={o.totalCents >= 0 ? 'sl-tile--good' : 'sl-tile--bad'} />
        <Tile label={ft.fees.label} help="fees" value={ft.fees.value} sub={ft.fees.sub} cls={ft.fees.cls} tag={ft.fees.tag} action={onCalibrate ? <button type="button" className="lab-link lab-fees__jump" onClick={onCalibrate}>{feeView && feeView.rates.length ? 'How this rate was set' : 'Commission calibration'}</button> : null} />
        <Tile label={ft.net.label} help="net" value={ft.net.value} sub={ft.net.sub} cls={ft.net.cls} tag={ft.net.tag} />
        <Tile label="Win rate" value={pct(o.winRate)} sub={`${plural(o.wins, 'win')} · ${plural(o.losses, 'loss', 'losses')} · ${o.scratches} flat${o.provisionalTrips ? ` · ${o.provisionalTrips} provisional not counted` : ''} · every imported round trip, proven or not`} />
      </div>
      <details className="lab-more">
        <summary>More metrics (profit factor, averages, largest losing idea, worst day, fees share, winners needed)</summary>
        <div className="sl-dash">
          <Tile label="Profit factor" value={o.profitFactor == null ? (o.wins ? 'no losses' : MISSING.none) : num(o.profitFactor)} sub="gross wins ÷ gross losses" />
          <Tile label="Average winner / loser" value={`${usd(o.avgWinCents)} / ${usd(o.avgLossCents)}`} sub={o.winLossRatio != null ? `average winner is ${num(o.winLossRatio)}× the average loser` : null} />
          <Tile label="Largest losing idea (gross)" value={o.largestLosingIdea ? usd(o.largestLosingIdea.grossCents) : MISSING.none} sub={`${o.largestLosingIdea ? `${o.largestLosingIdea.id} · ${plural(o.largestLosingIdea.attempts, 'attempt')}` : plural(o.confirmedIdeas, 'confirmed idea')}${o.ideasWithProvisional ? ` · ${o.ideasWithProvisional} with a provisional trade left out` : ''}`} />
          <Tile label="Worst day's drop" help="drawdown" value={provDays === o.tradingDays ? MISSING.withheld : usd(-o.worstDayDrawdownCents)} sub={`closed trades only, not account or open-trade drawdown${provDays ? ` · ${plural(provDays, 'day')} with a provisional trade withheld` : ''}`} />
          <Tile label="Fees as % of gross" value={pct(o.feesPctOfGross, 1)} sub={o.feesPctOfGross == null ? 'needs fees and a positive gross' : 'from the fees you typed'} />
          <Tile
            label="Winners needed to cover losses"
            help="recovery"
            value={o.winnersToCoverLosses == null ? 'not covered' : o.winnersToCoverLosses === 0 ? 'no losses' : plural(o.winnersToCoverLosses, 'winner')}
            sub={`your largest winners, counted until they cover every loss · top winner = ${pct(o.topWinnerShareOfWins)} of gross wins`}
          />
        </div>
      </details>
      {f.mode === 'report' && f.knownDays ? (
        <div className="cal-sub">Net here uses your report fee total; daily nets use your per-day fees. Check both cover the same dates (the CSV cannot confirm the report&apos;s date range).</div>
      ) : null}
      {o.provisionalTrips ? (
        <div className="cal-sub">
          {plural(o.provisionalTrips, 'provisional round trip')} (same-second fills, order unproven) <Help k="provisional" label="Provisional trades" />: included
          in gross and net P&amp;L; left out of win/loss counts, rates, winners-to-cover and the worst day&apos;s drop.
        </div>
      ) : null}
      {o.unreviewedTrips ? <div className="cal-sub">{plural(o.unreviewedTrips, 'round trip')} {o.unreviewedTrips === 1 ? 'is' : 'are'} not in a confirmed idea yet. Idea figures cover confirmed ideas only.</div> : null}
      {/* V1.5: the standing explanation is one tap away; the state lines above (provisional, unreviewed, fee sources) stay visible */}
      <details className="lab-fine">
        <summary>How gross, fees and net are counted</summary>
        <p className={tone(0)}>
          All P&amp;L is from closed trades. Win/loss is judged on gross, so a gross winner can still lose money after fees.
          Empty values: “—”, “unknown”, “not supplied”, “needs fees”, “withheld” <Help k="missing" label="Empty values" />
        </p>
      </details>
    </div>
  )
}
