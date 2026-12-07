// Trade Review Lab — PERFORMANCE (V1.1). Retrospective only: what the imported trades did, by entry time, weekday,
// direction, holding time, points, trade idea and over time. Every figure comes from review/performanceAnalytics.js
// (registered definitions, docs/cockpit2/V1_1_METRIC_REGISTRY.md); this file only lays them out. The registered
// sample rules are applied in the module: a group under 10 trades arrives here WITHOUT values, so nothing can be shown.
// Filters are view state only — never stored with the history. Nothing here writes, uploads or reaches the gates.

import { useMemo, useRef, useState } from 'react'
import { InfoTip } from '../InfoTip.jsx'
import { performanceView, ALL, CHOOSE, defaultFilters, dominantRoot, WEEKDAYS, WITHHELD_DOLLARS } from '../../review/performanceAnalytics.js'
import { dateCoverage } from '../../review/coverage.js'
import { cutFeeView } from '../../review/feeView.js'
import { PERF_RULES } from '../../review/perfConfig.js'
import { fmtEtTime, fmtEtDateTime } from '../../review/time.js'
import { usd, pct, num, mins, tone, avgCount } from './format.js'
import { plural, WINDOW_POLICY_NOTE, HISTORICAL_BUCKETS_NOTE } from './copy.js'
import { symbolRoot } from '../../review/performance.js'
import { sameFamily, pointDigits, priceDigits, priceDigitsOfSymbol, pointValueText } from '../../instruments/registry.js'

const R = PERF_RULES
const CHANCE = 'With many groups, the top one looks good partly by chance.'
const PAST = 'Describes past trades, not a forecast.'
// points are shown with the decimals of the market in view (ES / MES 2, SI / NG 3): set by PerformanceSection each render
// from the roots in view — points only ever show within one market, and a market's contracts share one tick
let PT_DIGITS = 2
const pts = (v, sign = true, digits = PT_DIGITS) => (v == null || !Number.isFinite(v) ? '—' : `${sign && v > 0 ? '+' : ''}${v.toFixed(digits)} pt`)
const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const tiedLeaders = (counts) => { const top = Math.max(...Object.values(counts)); return Object.keys(counts).filter((r) => counts[r] === top).sort() }
const ptsTone = (v) => (v == null ? '' : v > 0 ? 'lab-pos' : v < 0 ? 'lab-neg' : '')
const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const toMin = (s) => { const m = /^(\d{2}):(\d{2})$/.exec(s || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null }
const pf = (g) => (g.profitFactor == null ? (g.wins ? 'no losses' : '—') : num(g.profitFactor))
// the ± range: a rough 95% range for the AVERAGE, with each trading day (or idea) counted as one unit
const ci = (v) => (v == null ? null : `± ${usd(Math.round(v), { sign: false })}`)
const CI_HELP = 'A rough 95% range for the average: if the same kind of trading were repeated, the average would usually land within this distance. Trades on the same day count together (they share one market), so few trading days give a wide range. Shown only for groups with 20+ trades over 5+ days.'
const TIPS = {
  pf: 'Profit factor: gross wins divided by gross losses. Above 1 means the winners added up to more than the losers. "no losses" when there were none.',
  r: 'R: the result divided by the risk you planned (from the stop you typed). Shown only when 20+ trades in the group have a typed stop.',
  closed: 'Closed round trips from your CSV. Provisional trades (two fills in the same second, order unproven) are left out of counts and rates.',
}
const tip = (k, label) => <InfoTip label={label} text={TIPS[k]} />

const VIEWS = [
  ['time', 'Time of day'],
  ['weekday', 'Weekday'],
  ['direction', 'Long vs short'],
  ['holding', 'Holding & points'],
  ['ideas', 'Trade setups'],
  ['habits', 'Habits & progress'],
  ['weekly', 'Weekly review'],
]

// ---- status chip: the four "not shown" states never merge, never read as 0 ----
// ranked = this view has best/worst cards. In views that are never ranked, a full sample gets a neutral tag.
function SampleTag({ g, ranked = true }) {
  if (g.status === 'empty') return <span className="cal-tag cal-tag--none">no trades</span>
  if (g.status === 'hidden') return <span className="cal-tag cal-tag--none" title={`Values are hidden under ${R.SHOW_MIN_N} trades`}>too few to show</span>
  if (g.status === 'building') return <span className="cal-tag cal-tag--building" title={`Ranked only with ${R.RANK_MIN_N}+ trades over ${R.RANK_MIN_DAYS}+ trading days`}>{ranked ? 'building · not ranked' : 'building'}</span>
  return ranked ? <span className="cal-tag cal-tag--ok">{R.RANK_MIN_N}+ trades · {R.RANK_MIN_DAYS}+ days</span> : <span className="cal-tag cal-tag--none">{R.RANK_MIN_N}+ trades</span>
}

const rStateText = (g) => (g.avgR != null ? num(g.avgR) : g.n ? `R: ${g.withStop} of ${g.n} have a valid stop` : '—')

// One table of groups. Columns are fixed so every group set reads the same way.
const isShown = (g) => g.status === 'building' || g.status === 'eligible'

// Groups with no values to show are not given table rows (a phone is not filled with empty rows): groups under
// SHOW_MIN_N trades are listed on one line with their trade COUNT only, groups with no trades on another.
function HiddenGroups({ rows, unit = 'trade', all = false }) {
  const few = rows.filter((g) => g.status === 'hidden')
  const none = rows.filter((g) => g.status === 'empty')
  if (!few.length && !none.length) return null
  return (
    <div className="cal-sub perf-hidden-list">
      {few.length ? <div>{all ? `Every group here has fewer than ${R.SHOW_MIN_N} ${unit}s, so no values are shown` : `Under ${R.SHOW_MIN_N} ${unit}s, values hidden`}: {few.map((g) => `${g.label} (${plural(g.n, unit)})`).join(' · ')}.</div> : null}
      {none.length ? <div>No {unit}s: {none.map((g) => g.label).join(' · ')}.</div> : null}
    </div>
  )
}

function GroupTable({ caption, rows: allRows, first = 'Group', showR: allowR = true, compact = false, ranked = false }) {
  const rows = allRows.filter(isShown)
  const showR = allowR && rows.some((g) => g.withStop > 0)
  if (!rows.length) return <HiddenGroups rows={allRows} all />
  return (
    <div className="cal-table-wrap">
      {allowR && !showR ? <div className="cal-sub">Average R needs planned stops you type under Trade ideas — none in this view yet, so R is not shown.</div> : null}
      <table className="cal-table lab-table lab-cards perf-table">
        <caption className="lab-vh">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{first}</th><th scope="col">Trades</th><th scope="col">Days</th><th scope="col">Win rate</th>
            <th scope="col">Average</th><th scope="col">Total</th><th scope="col">Avg points</th>
            {compact ? null : <><th scope="col">Avg winner / loser</th><th scope="col">Profit factor {tip('pf', 'Profit factor')}</th></>}
            {showR ? <th scope="col">Avg R {tip('r', 'R')}</th> : null}
            <th scope="col"><span className="lab-vh">Sample</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((g) => {
            const shown = isShown(g)
            return (
              <tr key={g.key} className={g.status === 'eligible' ? '' : shown ? 'cal-row--building' : 'cal-row--empty'}>
                <th scope="row" className="cal-bucket lab-cell--title">{g.label}</th>
                <td data-label="Trades" className="cal-n">{g.n}{shown ? <span className="perf-ls"> ({g.long} long · {g.short} short)</span> : null}</td>
                <td data-label="Days">{shown ? g.days : '—'}</td>
                {shown ? (
                  <>
                    <td data-label="Win rate">{pct(g.winRate)}</td>
                    <td data-label="Average" className={tone(g.avgCents)}>{usd(Math.round(g.avgCents))}{g.avgCi != null ? <span className="perf-ci" title={CI_HELP}> {ci(g.avgCi)}<span className="lab-vh"> (rough 95% range over {g.ciClusters} trading days)</span></span> : null}</td>
                    <td data-label="Total" className={tone(g.totalCents)}>{usd(g.totalCents)}</td>
                    <td data-label="Avg points" className={ptsTone(g.avgPoints)}>{pts(g.avgPoints)}</td>
                    {compact ? null : <><td data-label="Avg winner / loser">{usd(g.avgWinCents == null ? null : Math.round(g.avgWinCents))} / {usd(g.avgLossCents == null ? null : Math.round(g.avgLossCents))}</td><td data-label="Profit factor">{pf(g)}</td></>}
                    {showR ? <td data-label="Avg R">{rStateText(g)}</td> : null}
                  </>
                ) : (
                  <td className="lab-cell--wide perf-hidden" colSpan={(compact ? 4 : 6) + (showR ? 1 : 0)}>{g.n ? `${plural(g.n, 'trade')} · too few to show (values appear at ${R.SHOW_MIN_N})` : 'no trades'}</td>
                )}
                <td className="cal-flag lab-cell--wide"><SampleTag g={g} ranked={ranked} /></td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <HiddenGroups rows={allRows} />
    </div>
  )
}

function Cards({ set, title, filtered, onPickRoot, roots = [], closest = null }) {
  if (!set.shown) {
    return (
      <div className="cal-sub perf-cards-off">
        Best / worst cards: {set.reason}.
        {closest ? ` The busiest hour in this view, ${closest.label}, has ${plural(closest.n, 'trade')} over ${plural(closest.days, 'trading day')}.` : ''}
      </div>
    )
  }
  const fmt = (c) => (c.key === 'winRate' || c.key === 'consistent' ? pct(c.value) : c.key === 'points' ? pts(c.value) : c.key === 'traded' ? plural(c.value, 'trade') : usd(Math.round(c.value)))
  // withheld cards collapse into one line per reason, so a phone is not filled with empty cards
  const off = new Map()
  for (const c of set.cards.filter((x) => x.withheld)) off.set(c.withheld, [...(off.get(c.withheld) || []), c.label])
  return (
    <div className="perf-cards" role="group" aria-label={title}>
      {set.cards.filter((c) => !c.withheld).map((c) => (
        <div key={c.key} className="perf-card">
          <div className="perf-card__l">{c.label} so far</div>
          <div className="perf-card__v">{c.winners.join(' · ')}</div>
          <div className="perf-card__s">{fmt(c)}{c.tie ? ' · tie' : ''}{c.key === 'traded' ? '' : ` · ${c.n.map((x) => plural(x, 'trade')).join(' / ')}`}{c.key === 'avg' || c.key === 'lowAvg' ? c.avgCi.filter((x) => x != null).map((x) => ` · ${ci(x)}`).join('') : ''}</div>
        </div>
      ))}
      {[...off.entries()].map(([why, labels]) => (
        <div key={why} className="perf-cards__off">
          {why === WITHHELD_DOLLARS && onPickRoot && roots.length > 1
            ? <>Dollar rankings need one instrument: {roots.map((r) => <button key={r} type="button" className="lab-btn perf-chip" onClick={() => onPickRoot(r)}>Show {r} only</button>)}</>
            : <>Not shown — {labels.join(', ').toLowerCase()}: {why}.</>}
        </div>
      ))}
      <div className="perf-cards__note">{set.eligible} of {set.of} groups are rankable. {CHANCE}{filtered ? ' Filters multiply the comparisons too: a group that leads under one filter may not under another.' : ''} {PAST}</div>
    </div>
  )
}

// ---- filters ----
function Filters({ f, setF, options, defaultF, trips }) {
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const [tFrom, setTFrom] = useState(f.timeFrom != null ? hhmm(f.timeFrom) : '')
  const [tTo, setTTo] = useState(f.timeTo != null ? hhmm(f.timeTo) : '')
  const applyTime = (a, b) => { const x = toMin(a), y = toMin(b); setF({ ...f, timeFrom: x != null && y != null ? x : null, timeTo: x != null && y != null ? y : null }) }
  const changed = JSON.stringify(f) !== JSON.stringify(defaultF)
  return (
    <fieldset className="perf-filters">
      <legend className="perf-filters__legend">Narrow within the view chosen above</legend>
      {options.accounts.length > 1 ? (
        <label className="field"><span className="field__label">Account</span>
          {/* D1: a new account starts on ITS most traded instrument (or asks, when tied) */}
          <select value={f.account} onChange={(e) => { const account = e.target.value; setF({ ...f, account, root: dominantRoot(trips, account).root || CHOOSE, symbol: ALL }) }}>
            {options.accounts.map((a) => <option key={a} value={a}>{a}</option>)}
            <option value={ALL}>All {options.accounts.length} accounts (combined)</option>
          </select>
        </label>
      ) : null}
      <label className="field"><span className="field__label">From (trading day)</span><input type="date" value={f.from} min={options.firstDay || undefined} max={options.lastDay || undefined} onChange={set('from')} /></label>
      <label className="field"><span className="field__label">To</span><input type="date" value={f.to} min={options.firstDay || undefined} max={options.lastDay || undefined} onChange={set('to')} /></label>
      {options.roots.length > 1 ? (
        <label className="field"><span className="field__label">Instrument</span>
          <select value={f.root} onChange={(e) => setF({ ...f, root: e.target.value, symbol: ALL })}>
            {f.root === CHOOSE ? <option value={CHOOSE} disabled>Choose…</option> : null}
            {options.roots.map((r) => <option key={r} value={r}>{r}</option>)}
            <option value={ALL}>{options.roots.length === 2 ? `Both ${options.roots.join(' and ')}` : 'All instruments'} ({sameFamily(options.roots) ? 'dollar rankings withheld' : 'dollar and points figures withheld'})</option>
          </select>
        </label>
      ) : null}
      {options.symbols.length > 1 ? (
        <label className="field"><span className="field__label">Contract</span>
          <select value={f.symbol} onChange={set('symbol')}>
            <option value={ALL}>All contracts</option>{options.symbols.filter((s) => f.root === ALL || symbolRoot(s) === f.root).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      ) : null}
      <label className="field"><span className="field__label">Direction</span>
        <select value={f.direction} onChange={set('direction')}><option value={ALL}>Long and short</option><option value="long">Long</option><option value="short">Short</option></select>
      </label>
      <div className="field perf-time"><span className="field__label" id="perf-time-l">Entry time (ET)</span>
        <span className="perf-time__row" role="group" aria-labelledby="perf-time-l">
          <input type="time" aria-label="Entry time from (ET)" value={tFrom} onChange={(e) => { setTFrom(e.target.value); applyTime(e.target.value, tTo) }} />
          <span aria-hidden="true">–</span>
          <input type="time" aria-label="Entry time to (ET), not included" value={tTo} onChange={(e) => { setTTo(e.target.value); applyTime(tFrom, e.target.value) }} />
        </span>
      </div>
      <label className="field"><span className="field__label">Trade ideas</span>
        <select value={f.idea} onChange={set('idea')}><option value="all">All trades</option><option value="confirmed">In a confirmed idea</option><option value="unreviewed">Not in an idea</option></select>
      </label>
      <button type="button" className="lab-btn perf-reset" disabled={!changed} onClick={() => { setTFrom(''); setTTo(''); setF(defaultF) }}>Reset filters</button>
    </fieldset>
  )
}

function Header({ v, feeView = null }) {
  const h = v.header
  const net = h.net
  // the view holds whole trading days (netForView decided): the fee selector's answer for those days, in its own words. Never for a
  // filtered view (fees exist per day and instrument, not per direction or time) or one crossing a range edge
  const cut = feeView && ['none', 'partial', 'days', 'report'].includes(net.state) && h.exitDays.length ? cutFeeView(feeView, { from: h.exitDays[0], to: h.exitDays[h.exitDays.length - 1] }) : null
  const cutNet = cut ? (cut.state === 'actual' ? cut.actualNetCents : cut.estimatedNetCents) : null
  const over = cut && cut.state !== 'unknown' && cutNet !== net.netCents ? cut : null
  const refused = cut && cut.state === 'unknown' && net.netCents != null ? cut : null
  const overNet = over ? (over.state === 'actual' ? over.actualNetCents : over.estimatedNetCents) : null
  return (
    <div className="perf-head">
      <div className="lab-vh" role="status" aria-live="polite">Showing {plural(h.trades, 'closed trade')}{h.days ? ` over ${plural(h.days, 'trading day')}` : ''}.</div>
      <div className="sl-dash perf-dash">
        <div className="sl-tile"><div className="sl-tile__v">{h.trades}</div><div className="sl-tile__l">closed trades {tip('closed', 'Closed trades')}</div><div className="sl-tile__s">{h.days ? `${plural(h.days, 'trading day')} · ${h.firstDay} – ${h.lastDay}` : 'none in this view'}</div></div>
        <div className={`sl-tile ${h.overall.totalCents == null ? '' : h.grossInView >= 0 ? 'sl-tile--good' : 'sl-tile--bad'}`}><div className="sl-tile__v">{h.overall.totalCents == null ? '—' : usd(h.grossInView)}</div><div className="sl-tile__l">gross P&amp;L</div><div className="sl-tile__s">{h.overall.totalCents == null ? `values appear at ${R.SHOW_MIN_N} trades` : h.provisionalExcluded ? `before fees · includes ${plural(h.provisionalExcluded, 'provisional trade')} (exact P&L) · settled only: ${usd(h.overall.totalCents)}` : 'before fees · every trade in view'}</div></div>
        <div className={`sl-tile ${refused ? 'sl-tile--warn' : over ? `${overNet >= 0 ? 'sl-tile--good' : 'sl-tile--bad'}${over.state === 'estimated' ? ' sl-tile--est' : over.state === 'mixed' ? ' sl-tile--mix' : ''}` : net.netCents == null ? 'sl-tile--warn' : net.netCents >= 0 ? 'sl-tile--good' : 'sl-tile--bad'}`}><div className="sl-tile__v">{refused ? 'unavailable' : over ? usd(overNet) : net.netCents == null ? 'unavailable' : usd(net.netCents)}</div><div className="sl-tile__l">{over ? over.labels.net : 'net P&L'}</div><div className="sl-tile__s">{refused ? (refused.limitations[0] ? refused.limitations[0].text : 'no net for this view') : over ? `${over.labels.fees}: ${usd(over.feesCents, { sign: false })} over ${plural(over.coverage.days, 'trading day')}` : net.detail}</div></div>
        <div className="sl-tile"><div className="sl-tile__v">{pct(h.overall.winRate)}</div><div className="sl-tile__l">win rate</div><div className="sl-tile__s">{h.overall.status === 'hidden' || h.overall.status === 'empty' ? 'too few to show' : `avg ${pts(h.overall.avgPoints)} per contract`}</div></div>
      </div>
      <ul className="perf-notes">
        {h.accounts.length > 1 ? <li><b>Accounts combined:</b> {h.accounts.join(', ')} — you chose this. Each account&apos;s own results are under Habits &amp; progress.</li> : h.accounts.length ? <li>Account: <b>{h.accounts[0]}</b></li> : null}
        {h.mixedInstruments ? <li><b>{h.roots.join(', ')} together:</b> dollar figures add up contracts worth {h.roots.map(pointValueText).join(', ')} a point. {h.mixedMarkets ? 'These are different markets, so points do not compare either: choose one instrument.' : 'Compare by points, or choose one instrument.'} Dollar-based best/worst cards are withheld.</li> : null}
        {h.provisionalExcluded ? <li>{plural(h.provisionalExcluded, 'provisional trade')} (same-second fills, order unproven): counted in gross and net above, left out of every count, rate, group and sequence below.</li> : null}
        <li>Times are ET <b>entry</b> times; days are trading days of entry (18:00 ET roll — a Sunday-evening trade is Monday). {PAST}</li>
      </ul>
    </div>
  )
}

// Early sample: one tile with the counts. Gross, net and win rate for the view wait for SHOW_MIN_N trades (the
// registered rule), so their empty tiles are not drawn; each trade's own gross is in the list below.
function EarlyHeader({ v }) {
  const h = v.header
  return (
    <div className="perf-head">
      <div className="lab-vh" role="status" aria-live="polite">Showing {plural(h.trades, 'closed trade')}{h.days ? ` over ${plural(h.days, 'trading day')}` : ''}.</div>
      <div className="sl-dash perf-dash perf-dash--early">
        <div className="sl-tile"><div className="sl-tile__v">{h.trades}</div><div className="sl-tile__l">closed trades {tip('closed', 'Closed trades')}</div><div className="sl-tile__s">{plural(h.days, 'trading day')} · {h.firstDay}{h.lastDay !== h.firstDay ? ` – ${h.lastDay}` : ''}</div></div>
      </div>
      <ul className="perf-notes">
        {h.accounts.length > 1 ? <li><b>Accounts combined:</b> {h.accounts.join(', ')} — you chose this.</li> : h.accounts.length ? <li>Account: <b>{h.accounts[0]}</b></li> : null}
        <li>Times are ET; days are trading days (18:00 ET roll).</li>
      </ul>
    </div>
  )
}

// ---- views ----
function TimeView({ v, filtered, onPickRoot }) {
  const [set, setSet] = useState('hour')
  const sets = { hour: ['By hour', v.time.hourly, v.time.hourlyCards], session: ['A/B/C windows (earlier)', v.time.sessions, v.time.sessionCards], half: ['By 30 minutes', v.time.halfHour, null] }
  const [title, rows, cards] = sets[set]
  return (
    <div className="lab-section">
      <h3 className="sl-h3">Time of day <span className="cal-n">by ET entry time</span></h3>
      <div className="cal-sub perf-window-note">{WINDOW_POLICY_NOTE}{set === 'session' ? ` ${HISTORICAL_BUCKETS_NOTE}` : ''}</div>
      <div className="perf-seg" role="group" aria-label="Time buckets">
        {Object.entries(sets).map(([k, [label]]) => <button key={k} type="button" aria-pressed={set === k} className={`lab-btn ${set === k ? 'perf-seg--on' : ''}`} onClick={() => setSet(k)}>{label}</button>)}
      </div>
      {cards ? <Cards set={cards} title={`${title}: best and worst`} filtered={filtered} onPickRoot={onPickRoot} roots={v.header.roots} /> : <div className="cal-sub">30-minute buckets are a detail view and are never ranked (too many small groups).</div>}
      <GroupTable caption={`Performance ${title.toLowerCase()}`} rows={rows} first="Entry time" ranked={Boolean(cards)} />
      <h3 className="sl-h3 perf-sub">Long and short by entry hour</h3>
      <TimeByDirection rows={v.timeByDirection} />
    </div>
  )
}

function Cell({ g }) {
  if (g.status === 'empty') return <span className="perf-muted">—</span>
  if (g.status === 'hidden') return <span className="perf-muted">{plural(g.n, 'trade')} · too few</span>
  return (
    <span className={g.status === 'building' ? 'perf-muted' : ''}>
      <b className={tone(g.avgCents)}>{usd(Math.round(g.avgCents))}</b> avg · {pct(g.winRate)} win · <span className={ptsTone(g.avgPoints)}>{pts(g.avgPoints)}</span>
      <span className="perf-cellsub"> {plural(g.n, 'trade')}{g.status === 'building' ? ' · building' : ''}</span>
    </span>
  )
}

function TimeByDirection({ rows: allRows }) {
  if (!allRows.length) return <div className="reads-hint">No trades in this view.</div>
  const rows = allRows.filter((r) => isShown(r.long) || isShown(r.short))
  const few = allRows.filter((r) => !rows.includes(r))
  const fewLine = few.length ? <div className="cal-sub perf-hidden-list">{rows.length ? `Under ${R.SHOW_MIN_N} trades on each side, values hidden` : `Every hour here has fewer than ${R.SHOW_MIN_N} trades on each side, so no values are shown`}: {few.map((r) => `${r.label} (${r.long.n} long · ${r.short.n} short)`).join(' · ')}.</div> : null
  if (!rows.length) return fewLine
  return (
    <div className="cal-table-wrap">
      <table className="cal-table lab-table lab-cards perf-table perf-tbd">
        <caption className="lab-vh">Long and short performance by entry hour</caption>
        <thead><tr><th scope="col">Entry hour</th><th scope="col">Long</th><th scope="col">Short</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row" className="cal-bucket lab-cell--title">{r.label}</th>
              <td data-label="Long" className="lab-cell--wide"><Cell g={r.long} /></td>
              <td data-label="Short" className="lab-cell--wide"><Cell g={r.short} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {fewLine}
      <div className="cal-sub">Each cell is its own group with its own sample size; none is declared a winning combination. {CHANCE}</div>
    </div>
  )
}

function WeekdayView({ v }) {
  const w = v.weekday
  return (
    <div className="lab-section">
      <h3 className="sl-h3">Weekday <span className="cal-n">by trading day of entry</span></h3>
      <GroupTable caption="Performance by weekday" rows={w.rows} first="Weekday" />
      <div className="cal-sub">
        {w.rows.some((r) => r.noTradeDays != null) ? `Days with no trades inside the imported range: ${w.rows.map((r) => `${r.label.slice(0, 3)} ${r.noTradeDays}`).join(' · ')}. ` : 'No-trade days are listed when one account is selected. '}
        {w.crossDay ? `${plural(w.crossDay, 'trade')} entered on one trading day and exited on the next (counted on the entry day here, on the exit day in Daily review). ` : ''}
        {w.weekendEntries ? `${plural(w.weekendEntries, 'trade')} with a weekend trading date not shown in the table.` : ''}
      </div>
    </div>
  )
}

function DirectionView({ v }) {
  const [l, s] = v.direction
  const both = [l, s].every((g) => g.status === 'building' || g.status === 'eligible')
  const row = (label, f) => <tr key={typeof label === 'string' ? label : 'pf'}><th scope="row">{label}</th><td data-label="Long">{f(l)}</td><td data-label="Short">{f(s)}</td></tr>
  const val = (g, fn) => (g.status === 'building' || g.status === 'eligible' ? fn(g) : g.n ? `${plural(g.n, 'trade')} · too few` : '—')
  const neither = ![l, s].some(isShown)
  return (
    <div className="lab-section">
      <h3 className="sl-h3">Long vs short</h3>
      {neither ? <div className="reads-hint perf-hidden-list">Long: {plural(l.n, 'trade')} · Short: {plural(s.n, 'trade')}. Values appear at {R.SHOW_MIN_N} trades on a side; comparisons wait for both sides.</div> : <div className="cal-table-wrap">
        <table className="cal-table lab-table perf-table perf-compare">
          <caption className="lab-vh">Long compared with short</caption>
          <thead><tr><th scope="col">Measure</th><th scope="col">Long</th><th scope="col">Short</th></tr></thead>
          <tbody>
            {row('Trades (days)', (g) => (g.days != null ? `${g.n} (${g.days})` : `${g.n}`))}
            {row('Sample', (g) => <SampleTag g={g} ranked={false} />)}
            {row('Win rate', (g) => val(g, (x) => pct(x.winRate)))}
            {row('Total (gross)', (g) => val(g, (x) => <span className={tone(x.totalCents)}>{usd(x.totalCents)}</span>))}
            {row('Average per trade', (g) => val(g, (x) => <span className={tone(x.avgCents)}>{usd(Math.round(x.avgCents))}{x.avgCi != null ? <span className="perf-ci"> {ci(x.avgCi)}</span> : null}</span>))}
            {row('Average winner / loser', (g) => val(g, (x) => `${usd(x.avgWinCents == null ? null : Math.round(x.avgWinCents))} / ${usd(x.avgLossCents == null ? null : Math.round(x.avgLossCents))}`))}
            {row(<>Profit factor {tip('pf', 'Profit factor')}</>, (g) => val(g, pf))}
            {row('Average points per contract', (g) => val(g, (x) => <span className={ptsTone(x.avgPoints)}>{pts(x.avgPoints)}</span>))}
            {row('Total points (sum per contract)', (g) => val(g, (x) => pts(x.totalPoints)))}
            {row('Average holding time', (g) => val(g, (x) => mins(x.avgDurationMin)))}
            {row('Average R', (g) => val(g, rStateText))}
          </tbody>
        </table>
      </div>}
      {!both && !neither ? <div className="cal-sub">A side under {R.SHOW_MIN_N} trades shows no values; comparisons wait for both sides.</div> : null}
      {v.header.mixedInstruments ? <div className="cal-sub">{v.header.roots.join(', ')} are all in this view: {v.header.mixedMarkets ? 'they are different markets, so points are withheld too — filter one instrument.' : 'compare by points, or filter one instrument for dollars.'}</div> : null}
      <h3 className="sl-h3 perf-sub">By entry hour</h3>
      <TimeByDirection rows={v.timeByDirection} />
    </div>
  )
}

function HoldingView({ v }) {
  const max = Math.max(1, ...v.points.bins.map((b) => b.n))
  return (
    <div className="lab-section">
      <h3 className="sl-h3">Holding time <span className="cal-n">first entry to last exit</span></h3>
      <GroupTable caption="Performance by holding time" rows={v.duration} first="Held" showR={false} compact />
      <h3 className="sl-h3 perf-sub">Realized points per contract <span className="cal-n">how often trades closed this far for or against you</span></h3>
      {v.points.withheld ? <div className="reads-hint">{v.points.withheld === 'mixed-markets' ? 'Points of different markets do not compare: choose one instrument to see this.' : 'These point ranges are set for S&P 500 points; this market moves on another scale, so its distribution is not shown yet.'}</div> : v.points.n < R.SHOW_MIN_N ? <div className="reads-hint">{plural(v.points.n, 'trade')} · too few to show.</div> : (
        <div className="perf-hist" role="table" aria-label="Distribution of realized points per contract">
          <div role="rowgroup">
            {v.points.bins.map((b) => (
              <div key={b.key} role="row" className="perf-hist__row">
                <span role="rowheader" className="perf-hist__l">{b.label}</span>
                <span className="perf-hist__bar" aria-hidden="true"><span className={`perf-hist__fill ${b.key.startsWith('l') ? 'perf-hist__fill--neg' : b.key === 'z' ? '' : 'perf-hist__fill--pos'}`} style={{ width: `${(b.n / max) * 100}%` }} /></span>
                <span role="cell" className="perf-hist__n">{b.n} <span className="perf-muted">({pct(b.share)} · {b.long}L {b.short}S)</span></span>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="cal-sub">These are the exits you took. They do not show what a different target or stop would have made, and the most profitable bin is not a recommended target. Points = gross ÷ (contracts × point value), the same within one market (ES and MES, NQ and MNQ…).</div>
    </div>
  )
}

function IdeasView({ v, onShowIdea }) {
  const i = v.ideas
  const att = i.attemptRanges
  if (!i.rows.length) return <div className="lab-section"><h3 className="sl-h3">Trade ideas</h3><div className="reads-hint">{i.excluded ? 'Every confirmed idea in this view holds a provisional trade (order unproven).' : 'No confirmed ideas in this view. Confirm ideas under Trade ideas; only confirmed groupings count here.'}</div></div>
  const g = (x, label) => {
    const shown = x.status === 'building' || x.status === 'eligible'
    return (
      <tr className={shown ? (x.status === 'building' ? 'cal-row--building' : '') : 'cal-row--empty'}>
        <th scope="row" className="cal-bucket lab-cell--title">{label}</th>
        <td data-label="Ideas">{x.ideas}</td>
        {shown ? (
          <>
            <td data-label="Win rate">{pct(x.winRate)}</td>
            <td data-label="Average per idea" className={tone(x.avgCents)}>{usd(Math.round(x.avgCents))}</td>
            <td data-label="Total" className={tone(x.totalCents)}>{usd(x.totalCents)}</td>
            <td data-label="Avg attempts">{avgCount(x.avgAttempts)}</td>
            <td data-label="Avg time committed">{mins(x.avgCommittedMin)}</td>
          </>
        ) : <td className="lab-cell--wide perf-hidden" colSpan={5}>{x.ideas ? `${plural(x.ideas, 'idea')} · too few to show (values appear at ${R.SHOW_MIN_N})` : 'no ideas'}</td>}
        <td className="cal-flag lab-cell--wide">{!shown ? <span className="cal-tag cal-tag--none">too few</span> : x.status === 'building' ? <span className="cal-tag cal-tag--building">building</span> : <span className="cal-tag cal-tag--none">{R.RANK_MIN_N}+ ideas</span>}</td>
      </tr>
    )
  }
  return (
    <div className="lab-section">
      <h3 className="sl-h3">Trade ideas <span className="cal-n">{plural(i.rows.length, 'confirmed idea')} · ideas are the units, attempts inside one are not independent</span></h3>
      <ul className="lab-findings">
        <li><b>{i.lostFirst}</b> of {i.rows.length} ideas lost on the first attempt; <b>{i.recovered}</b> of those ended at break-even or better, and in <b>{i.repeatsAddedLoss}</b> the later attempts added to the loss.</li>
        {i.excluded ? <li>{plural(i.excluded, 'idea')} with a provisional trade left out (attempt order unproven).</li> : null}
      </ul>
      <div className="cal-table-wrap">
        <table className="cal-table lab-table lab-cards perf-table">
          <caption className="lab-vh">Single-attempt compared with multi-attempt ideas</caption>
          <thead><tr><th scope="col">Idea type</th><th scope="col">Ideas</th><th scope="col">Win rate</th><th scope="col">Average per idea</th><th scope="col">Total</th><th scope="col">Avg attempts</th><th scope="col">Avg time committed</th><th scope="col"><span className="lab-vh">Sample</span></th></tr></thead>
          <tbody>{g(i.single, 'One attempt')}{g(i.multi, 'Two or more attempts')}</tbody>
        </table>
      </div>
      <div className="cal-sub">Attempt averages ± range (clustered by idea): {att.map((a) => `${a.key === '3+' ? 'third or later' : a.key === '1' ? 'first' : 'second'} — ${a.n} attempts in ${a.ideas} ideas${a.avgCi != null ? ` · ${ci(a.avgCi)}` : ''}`).join('; ')}. The first-vs-later table is in Overview → Review findings.</div>
      <details className="lab-more">
        <summary>Every confirmed idea ({i.rows.length})</summary>
        <div className="cal-table-wrap">
          <table className="cal-table lab-table lab-cards perf-table">
            <caption className="lab-vh">Confirmed ideas</caption>
            <thead><tr><th scope="col">Idea</th><th scope="col">Day · direction</th><th scope="col">Attempts</th><th scope="col">First attempt</th><th scope="col">After the first loss</th><th scope="col">Idea gross</th><th scope="col">Points (sum)</th><th scope="col">Committed</th><th scope="col">Planned risk</th></tr></thead>
            <tbody>
              {i.rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row" className="lab-cell--title"><button type="button" className="lab-btn" onClick={() => onShowIdea && onShowIdea(r.id)} aria-label={`Show idea ${r.id}`}>{r.id}</button></th>
                  <td data-label="Day · direction">{r.day} · {r.direction} {r.symbol}</td>
                  <td data-label="Attempts">{r.attempts}</td>
                  <td data-label="First attempt" className={tone(r.firstResultCents)}>{usd(r.firstResultCents)}</td>
                  <td data-label="After the first loss" className={tone(r.afterFirstLossCents)}>{r.afterFirstLossCents == null ? '—' : usd(r.afterFirstLossCents)}</td>
                  <td data-label="Idea gross" className={tone(r.grossCents)}>{usd(r.grossCents)}</td>
                  <td data-label="Points (sum)" className={ptsTone(r.totalPoints)}>{pts(r.totalPoints, true, priceDigitsOfSymbol(r.symbol))}</td>
                  <td data-label="Committed">{mins(r.committedMin)}</td>
                  <td data-label="Planned risk">{r.plannedRiskCents != null ? usd(r.plannedRiskCents, { sign: false }) : <span className="perf-muted">{r.riskState}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

function Spark({ points }) {
  if (points.length < 2) return null
  const xs = points.map((p) => p.cumCents)
  const lo = Math.min(0, ...xs), hi = Math.max(0, ...xs)
  const W = 240, H = 48
  const y = (c) => (hi === lo ? H / 2 : H - 4 - ((c - lo) / (hi - lo)) * (H - 8))
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${((i / (points.length - 1)) * (W - 4) + 2).toFixed(1)},${y(p.cumCents).toFixed(1)}`).join(' ')
  return (
    <svg className="perf-spark" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Cumulative closed-trade P&L over ${points.length} trading days, ending at ${usd(xs[xs.length - 1])}`}>
      <line x1="0" x2={W} y1={y(0)} y2={y(0)} className="perf-spark__zero" />
      <path d={d} className="perf-spark__line" />
    </svg>
  )
}

// SC-036: no single platform is named — the round trips come from whichever supported trade files were imported
export const PERF_SOURCE_TEXT = 'Source: the trade files you imported (round trips rebuilt from their fills), reconciled; confirmed ideas and stops you typed. Gross from fill prices; net only where you typed fees for every day.'

const progressTitle = (p) => (p.kind === 'trades' ? `Last ${p.size} trades vs the ${p.size} before` : `Last ${p.size} trading days vs the ${p.size} before`)

function HabitsView({ v }) {
  const a = v.afterResult
  const after = [['After a losing trade', a.loss], ['After a winning trade', a.win]]
  // rate differences are percentage points ("pp"), never "%" (a 50% -> 45% change is −5 pp)
  const cmp = (x, y, fmt, kind) => {
    if (x == null || y == null) return '—'
    const d = x - y
    const dt = kind === 'money' ? usd(Math.round(d)) : kind === 'rate' ? `${d > 0 ? '+' : ''}${(d * 100).toFixed(0)} percentage points` : fmt(d)
    return <span>{fmt(x)} <span className="perf-muted">vs {fmt(y)} · difference {dt}</span></span>
  }
  return (
    <div className="lab-section">
      <h3 className="sl-h3">The next trade after a win or a loss <span className="cal-n">same account and trading day</span></h3>
      {!a.loss.n && !a.win.n ? <div className="reads-hint">No next-trade pairs yet. A pair is a winning or losing trade and the next trade entered at or after it closed, same account and trading day (break-even and provisional trades are skipped).</div> : <div className="cal-table-wrap">
        <table className="cal-table lab-table lab-cards perf-table">
          <caption className="lab-vh">What the next trade looked like</caption>
          <thead><tr><th scope="col">After</th><th scope="col">Pairs</th><th scope="col">Same direction</th><th scope="col">Within 2 min</th><th scope="col">Within 5 min</th><th scope="col">Larger size</th><th scope="col">Smaller size</th></tr></thead>
          <tbody>
            {after.map(([label, x]) => (
              <tr key={label}>
                <th scope="row" className="lab-cell--title">{label}</th>
                <td data-label="Pairs">{x.n}</td>
                <td data-label="Same direction">{x.n ? `${x.sameDirection} (${pct(x.sameDirection / x.n)})` : '—'}</td>
                <td data-label="Within 2 min">{x.n ? `${x.within2Min} (${pct(x.within2Min / x.n)})` : '—'}</td>
                <td data-label="Within 5 min">{x.n ? `${x.within5Min} (${pct(x.within5Min / x.n)})` : '—'}</td>
                <td data-label="Larger size">{x.n ? x.largerSize : '—'}</td>
                <td data-label="Smaller size">{x.n ? x.smallerSize : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
      <div className="cal-sub" data-testid="perf-habits-rule">The next trade is one entered at or after the earlier trade closed — a trade opened while it was still open is not counted.{(a.loss.overlapping || a.win.overlapping) ? ` Entered while another position was open: ${a.loss.overlapping || 0} after a loss, ${a.win.overlapping || 0} after a win.` : ''} Descriptive associations, not a diagnosis. Results of those next trades are in Overview → Review findings → After a loss vs after a win.</div>

      <h3 className="sl-h3 perf-sub">Recent compared with earlier</h3>
      {v.progress.some((p) => !p.available) ? (
        <div className="cal-sub perf-hidden-list">Not compared yet:<ul className="perf-ready__list">{v.progress.filter((p) => !p.available).map((p) => <li key={`${p.kind}${p.size}`}>{progressTitle(p)} — {p.reason}</li>)}</ul></div>
      ) : null}
      {v.progress.filter((p) => p.available).map((p) => (
        <div key={`${p.kind}${p.size}`} className="cal-block">
          <h4 className="perf-h4">{progressTitle(p)}</h4>
          {(
            <>
              <div className="cal-sub">{p.recent.from} – {p.recent.to} ({p.recent.n} trades) compared with {p.previous.from} – {p.previous.to} ({p.previous.n} trades). Differences are recent minus earlier; they are not labelled better or worse. With samples this size, win-rate differences of 10–20 percentage points happen often by chance, and a recent run tends to drift back toward the longer average.</div>
              <ul className="lab-findings perf-progress">
                <li>Win rate: {cmp(p.recent.winRate, p.previous.winRate, (x) => pct(x), 'rate')}</li>
                <li>Average per trade: {cmp(p.recent.avgCents, p.previous.avgCents, (x) => usd(Math.round(x)), 'money')}</li>
                <li>Average winner: {cmp(p.recent.avgWinCents, p.previous.avgWinCents, (x) => usd(Math.round(x)), 'money')}</li>
                <li>Average loser: {cmp(p.recent.avgLossCents, p.previous.avgLossCents, (x) => usd(Math.round(x)), 'money')}</li>
                <li>Average points per contract: {cmp(p.recent.avgPoints, p.previous.avgPoints, (x) => pts(x))}</li>
                <li>Trades per trading day: {cmp(p.recent.tradesPerDay, p.previous.tradesPerDay, (x) => num(x, 1))}</li>
                <li>Share that were a 2nd+ attempt of a confirmed idea: {cmp(p.recent.repeatShare, p.previous.repeatShare, (x) => pct(x), 'rate')}</li>
                <li>Gross: {usd(p.recent.totalCents)} <span className="perf-muted">vs {usd(p.previous.totalCents)}</span></li>
              </ul>
            </>
          )}
        </div>
      ))}

      <h3 className="sl-h3 perf-sub">Account progression <span className="cal-n">closed-trade gross, per account in this history</span></h3>
      {v.progression.map((p) => (
        <div key={p.account} className="cal-block perf-prog">
          <div><b>{p.account}</b> · {plural(p.days, 'trading day')} · running total <span className={tone(p.closeCents)}>{usd(p.closeCents)}</span> · largest drop from a high {usd(-p.largestDropCents)}</div>
          <Spark points={p.points} />
          {p.points.length ? <div className="perf-cellsub">from $0.00 · high {usd(Math.max(0, ...p.points.map((x) => x.cumCents)))} · low {usd(Math.min(0, ...p.points.map((x) => x.cumCents)))} · latest {usd(p.closeCents)} ({p.points[p.points.length - 1].day})</div> : null}
        </div>
      ))}
      <div className="cal-sub">Each account history starts at $0; an earlier evaluation&apos;s results are never carried in. The CSV has no account balance, so TPT drawdown limits and remaining room are not shown.</div>
    </div>
  )
}

function WeeklyView({ v, tripsByKey, onShowIdea, onShowTrade, onOpenWeek = null }) {
  // Weekly Trading Review V1: inside the Review the week has its own tab (one weekly review, not two)
  if (onOpenWeek) return <div className="lab-section" data-testid="perf-weekly-moved"><h3 className="sl-h3">Weekly review</h3><p className="cal-sub">The weekly review has its own tab now: the week’s results, fees, evidence, plans, behaviour and rules in one place, with every line opening its trades.</p><button type="button" className="lab-btn" onClick={onOpenWeek}>Open the Week tab</button></div>
  const [picked, setWeek] = useState(null)
  const week = picked && v.weeks.includes(picked) ? picked : v.weeks[v.weeks.length - 1] || ''
  const w = useMemo(() => (week ? v.weekly(week) : null), [v, week])
  if (!w) return <div className="lab-section"><h3 className="sl-h3">Weekly review</h3><div className="reads-hint">No settled trades in this view.</div></div>
  const tripLine = (k) => {
    const t = tripsByKey[k]
    if (!t) return k
    const d = new Date(t.entryMs)
    return `${t.tradingDay} ${d.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false })} ET · ${t.direction} ${t.qty} ${t.symbol} · ${usd(t.grossCents)}`
  }
  // a named trade opens the read-only Trade detail when the Lab provides it
  const TL = (k) => (onShowTrade && tripsByKey[k] ? <button type="button" className="lab-link perf-trip-link" aria-haspopup="dialog" onClick={() => onShowTrade(k)}>{tripLine(k)}<span className="lab-vh"> — details</span></button> : tripLine(k))
  const T = (x) => <li key={x.tripKey}>{TL(x.tripKey)}</li>
  return (
    <div className="lab-section">
      <h3 className="sl-h3">Weekly review <span className="cal-n">facts from the imported trades</span></h3>
      <label className="field perf-week"><span className="field__label">Week (Monday)</span>
        <select value={week} onChange={(e) => setWeek(e.target.value)}>{[...v.weeks].reverse().map((x) => <option key={x} value={x}>{x}</option>)}</select>
      </label>
      <ul className="lab-findings">
        <li><b>{plural(w.trades, 'closed trade')}</b> over {plural(w.days, 'trading day')}{w.provisional ? ` (+ ${w.provisional} provisional)` : ''}. Gross <b className={tone(w.grossCents)}>{usd(w.grossCents)}</b>{w.provisional ? ' (provisional trades included)' : ''}. Net is shown only for whole trading days, never per week.</li>
        <li>{w.trades >= R.SHOW_MIN_N ? <>Win rate {pct(w.winRate)} · </> : null}long {w.long.n} ({usd(w.long.totalCents)}) · short {w.short.n} ({usd(w.short.totalCents)}).</li>
        {!w.baseline ? <li>No earlier week to compare with.</li>
          : w.baseline.tooFew ? <li>Comparison with the earlier {plural(w.baseline.weeks, 'week')} not shown: each side needs {R.SHOW_MIN_N} trades (this week {w.trades}, earlier {w.baseline.n}).</li>
            : <li>Earlier {plural(w.baseline.weeks, 'week')} ({w.baseline.n} trades): win rate {pct(w.baseline.winRate)}, average {usd(Math.round(w.baseline.avgCents))} per trade, {num(w.baseline.tradesPerDay, 1)} trades per day — this week {pct(w.winRate)}, {usd(w.avgCents == null ? null : Math.round(w.avgCents))}, {w.days ? num(w.trades / w.days, 1) : '—'}.</li>}
        <li>Entry hours: {w.hours.map((h) => `${h.label} ${h.n}`).join(' · ') || '—'}.</li>
        {w.multiAttemptIdeas.length ? <li>Ideas with several attempts: {w.multiAttemptIdeas.map((r) => <button key={r.id} type="button" className="lab-btn perf-chip" onClick={() => onShowIdea && onShowIdea(r.id)}>{r.id} · {r.attempts} attempts · {usd(r.grossCents)}</button>)}</li> : null}
        {w.coverage ? <li>Coverage: {w.coverage.traded} days traded, {w.coverage.noTrades} without trades{w.coverage.notCovered ? `, ${w.coverage.notCovered} not covered by any import` : ''}.</li> : null}
      </ul>
      <div className="perf-two">
        <div className="cal-block"><h4 className="perf-h4">Largest winners</h4>{w.winners.length ? <ol className="perf-trips">{w.winners.map(T)}</ol> : <div className="cal-sub">None.</div>}</div>
        <div className="cal-block"><h4 className="perf-h4">Largest losers</h4>{w.losers.length ? <ol className="perf-trips">{w.losers.map(T)}</ol> : <div className="cal-sub">None.</div>}</div>
      </div>
      <div className="cal-block">
        <h4 className="perf-h4">Questions for your review</h4>
        <ol className="perf-questions">
          {w.questions.map((q) => (
            <li key={q.text}>
              {q.text}
              {q.ideaId ? <> <button type="button" className="lab-btn perf-chip" onClick={() => onShowIdea && onShowIdea(q.ideaId)}>Show {q.ideaId}</button></> : null}
              {q.tripKeys.length ? <details className="perf-evidence"><summary>The {plural(q.tripKeys.length, 'trade')} behind this</summary><ul>{q.tripKeys.map((k) => <li key={k}>{TL(k)}</li>)}</ul></details> : null}
            </li>
          ))}
        </ol>
        <div className="cal-sub">Built from fixed templates over this week&apos;s facts. They are prompts for your own review, not advice.</div>
      </div>
    </div>
  )
}

// ---- small samples ----
// What each registered rule still needs, as counts. Rules already met are not listed.
function Readiness({ s }) {
  const items = []
  if (!s.values.met) items.push(['Totals, averages and win rates', `${s.values.need} closed trades`, `${s.values.have} in this view`])
  if (!s.ranking.met) {
    const c = s.ranking.closest
    items.push(['Best / worst cards', `${s.ranking.needGroups} entry hours, each with ${s.ranking.needTrades}+ trades over ${s.ranking.needDays}+ trading days`, `${plural(s.ranking.rankableHours, 'such hour')} in this view${c ? `; the busiest, ${c.label}, has ${plural(c.n, 'trade')} over ${plural(c.days, 'day')}` : ''}`])
  }
  if (s.range.have < s.range.needDays) items.push(['The ± range on an average', `${s.range.needDays} trading days in a ranked group`, `${plural(s.range.have, 'trading day')} in this view`])
  if (s.consistency.have < s.consistency.needDays) items.push(['"Most consistent"', `${s.consistency.needDays} trading days in a group`, `${plural(s.consistency.have, 'trading day')} in this view`])
  if (s.stops.have < s.stops.need) items.push(['Average R', `${s.stops.need} trades with a planned stop you typed`, `${s.stops.have} in this view`])
  if (s.progress.haveTrades < s.progress.needTrades || s.progress.haveDays < s.progress.needDays) items.push(['Recent vs earlier', `${s.progress.needTrades} trades, or ${s.progress.needDays} trading days`, `${plural(s.progress.haveTrades, 'trade')}, ${plural(s.progress.haveDays, 'day')} in this view`])
  if (!items.length) return null
  return (
    // V1.7: one line says what is held back; the list of minimums (unchanged) is one tap away
    <details className="cal-block perf-ready" data-testid="perf-held">
      <summary className="perf-ready__sum"><b>{plural(items.length, 'group figure')} held back</b> <span className="perf-muted">until the sample is larger — the trades themselves are all shown</span></summary>
      <ul className="perf-ready__list">
        {items.map(([what, need, have]) => <li key={what}><b>{what}</b> <span className="perf-muted">shown from {need} · {have}</span></li>)}
      </ul>
      <div className="cal-sub">These minimums keep a handful of trades from looking like a pattern. They are not a target to trade toward. Filters reduce the counts here; the minimums stay the same.</div>
    </details>
  )
}

// Under SHOW_MIN_N settled trades in the account: the trades themselves, each with its own recorded facts. No sum,
// rate or average of them is shown here (those wait for the registered minimum).
function EarlyTrades({ v, onShowIdea }) {
  const list = v.earlyTrades
  const prov = v.header.provisionalExcluded
  return (
    <div className="lab-section perf-early">
      <h3 className="sl-h3">Your trades so far <span className="cal-n">{plural(list.length, 'closed trade')}{v.header.days ? ` · ${plural(v.header.days, 'trading day')}` : ''}</span></h3>
      <div className="cal-sub">Group figures (totals, averages, win rates, rankings) start at {R.SHOW_MIN_N} closed trades. Until then, each trade is listed as it was recorded. {PAST}</div>
      <ol className="perf-early__list">
        {list.map((m) => (
          <li key={m.tripKey} className="perf-trade">
            <div className="perf-trade__top">
              <span className={`sl-dir sl-dir--${m.direction}`}>{m.direction}</span> <b>{m.qty} {m.symbol}</b>
              <span className="perf-muted"> · entered {fmtEtDateTime(m.entryMs)} ET{m.entryDay !== fmtEtDateTime(m.entryMs).slice(0, 10) ? ` (trading day ${m.entryDay})` : ''}</span>
            </div>
            <dl className="perf-trade__facts">
              <div><dt>Gross</dt><dd className={tone(m.grossCents)}>{usd(m.grossCents)}</dd></div>
              <div><dt>Points per contract</dt><dd className={ptsTone(m.pointsPerContract)}>{pts(m.pointsPerContract, true, priceDigits(m.root))}</dd></div>
              <div><dt>Held</dt><dd>{mins(m.durationMin)}</dd></div>
              <div><dt>Exit</dt><dd>{fmtEtTime(m.exitMs)} ET{m.exitDay !== m.entryDay ? ` · trading day ${m.exitDay}` : ''}</dd></div>
              <div><dt>Trade idea</dt><dd>{m.ideaId ? <button type="button" className="lab-btn perf-chip" onClick={() => onShowIdea && onShowIdea(m.ideaId)}>{m.ideaId}</button> : <span className="perf-muted">none confirmed</span>}</dd></div>
            </dl>
          </li>
        ))}
      </ol>
      {prov ? <div className="cal-sub">{plural(prov, 'provisional trade')} (same-second fills, order unproven) not listed here; see Daily review.</div> : null}
      <div className="cal-sub">Gross is from your fill prices, before fees. Net is shown only for a whole trading day (fees are typed per day in Daily review); Trade detail shows it for a trade only when that trade is the whole day. The full trade table, with CSV lines, is in Daily review.</div>
    </div>
  )
}

function NoTrades({ v, filtered, onReset }) {
  const prov = v.header.provisionalExcluded
  return (
    <div className="lab-notice lab-notice--info perf-none">
      {v.sample.scopeTrades === 0
        ? <p role="status">No settled closed trades in this account yet{prov ? `: its ${plural(prov, 'trade')} ${prov === 1 ? 'is' : 'are'} provisional (same-second fills, order unproven) and listed in Daily review` : ''}.</p>
        : <p role="status">No closed trades match these filters{prov ? ` (${plural(prov, 'provisional trade')} not counted)` : ''}.</p>}
      {filtered ? <button type="button" className="lab-btn" onClick={onReset}>Reset filters</button> : null}
    </div>
  )
}

// ---- section ----
export default function PerformanceSection({ lab, state, onShowIdea, onShowTrade, feeView = null, onOpenWeek = null }) {
  const defaultF = useMemo(() => defaultFilters(lab.trips), [lab.trips])
  const [f, setF] = useState(defaultF)
  // the account list changed under the view (a new label imported): keep a label that still exists, never switch silently
  const accounts = useMemo(() => new Set(lab.trips.map((t) => t.accountLabel)), [lab.trips])
  const filters = f.account !== ALL && !accounts.has(f.account) ? { ...f, account: defaultF.account, root: defaultF.root, symbol: ALL } : f
  const coverage = useMemo(() => dateCoverage(state, lab.trips), [state, lab.trips])
  const v = useMemo(() => performanceView(lab, state, filters, coverage), [lab, state, filters, coverage])
  PT_DIGITS = pointDigits(v && v.header ? v.header.roots : v && v.options ? v.options.roots : [])
  const [view, setView] = useState('time')
  const [filterKey, setFilterKey] = useState(0) // remounts Filters on an outside reset (its typed times are local)
  const resetFilters = () => { setF(defaultF); setFilterKey((k) => k + 1) }
  const refs = useRef({})
  if (v.withheld) {
    return <div className="lab-section" id="lab-performance"><h3 className="sl-h3">Performance</h3><div className="lab-notice lab-notice--warn" role="status">{v.reason}</div></div>
  }
  if (v.needsInstrument) {
    const pick = (r) => setF({ ...filters, root: r, symbol: ALL })
    // D1 asks for an instrument when there is no settled trade to count: then there is nothing to choose between
    if (!Object.values(v.counts).some((n) => n > 0)) {
      return (
        <div className="lab-section perf" id="lab-performance">
          <h3 className="sl-h3">Performance <span className="cal-n">{PAST}</span></h3>
          <NoTrades v={{ header: { provisionalExcluded: lab.trips.filter((t) => t.provisional && (filters.account === ALL || t.accountLabel === filters.account)).length }, sample: { scopeTrades: 0 } }} filtered={false} />
        </div>
      )
    }
    return (
      <div className="lab-section perf" id="lab-performance">
        <h3 className="sl-h3">Performance <span className="cal-n">{PAST}</span></h3>
        <Filters f={filters} setF={setF} options={v.options} defaultF={defaultF} trips={lab.trips} />
        <div className="lab-notice lab-notice--info perf-choose" role="status">
          <p>{filters.account === ALL ? 'These accounts' : filters.account} traded {andList(tiedLeaders(v.counts))} equally often ({Object.entries(v.counts).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`).join(' · ')} closed trades). A dollar means something different on each, so choose what to look at:</p>
          <div className="perf-choose__btns">
            {v.options.roots.map((r) => <button key={r} type="button" className="lab-btn" onClick={() => pick(r)}>{r} only</button>)}
            <button type="button" className="lab-btn" onClick={() => pick(ALL)}>{sameFamily(Object.keys(v.counts)) ? 'Both (compare by points; dollar rankings withheld)' : 'All (dollar and points rankings withheld)'}</button>
          </div>
        </div>
      </div>
    )
  }
  const onKey = (e) => {
    const i = VIEWS.findIndex(([k]) => `perf-tab-${k}` === e.currentTarget.id)
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: VIEWS.length - 1 }[e.key]
    if (to == null) return
    e.preventDefault()
    const k = VIEWS[(to + VIEWS.length) % VIEWS.length][0]
    setView(k)
    refs.current[k]?.focus()
  }
  const body = {
    time: <TimeView v={v} filtered={JSON.stringify(filters) !== JSON.stringify(defaultF)} onPickRoot={(r) => setF({ ...filters, root: r, symbol: ALL })} />,
    weekday: <WeekdayView v={v} />,
    direction: <DirectionView v={v} />,
    holding: <HoldingView v={v} />,
    ideas: <IdeasView v={v} onShowIdea={onShowIdea} />,
    habits: <HabitsView v={v} />,
    weekly: <WeeklyView v={v} tripsByKey={lab.tripsByKey} onShowIdea={onShowIdea} onShowTrade={onShowTrade} onOpenWeek={onOpenWeek} />,
  }[view]
  const filtered = JSON.stringify(filters) !== JSON.stringify(defaultF)
  const views = (
    <>
      <div className="perf-views" role="tablist" aria-label="Performance views">
        {VIEWS.map(([k, label]) => (
          <button key={k} type="button" role="tab" id={`perf-tab-${k}`} aria-selected={view === k} aria-controls="perf-panel" tabIndex={view === k ? 0 : -1}
            ref={(el) => { refs.current[k] = el }} className={`perf-view ${view === k ? 'perf-view--on' : ''}`} onClick={() => setView(k)} onKeyDown={onKey}>{label}</button>
        ))}
      </div>
      <div role="tabpanel" id="perf-panel" aria-labelledby={`perf-tab-${view}`} className="perf-panel">{body}</div>
    </>
  )
  return (
    <div className="lab-section perf" id="lab-performance">
      <h3 className="sl-h3" id="perf-h" tabIndex={-1}>Performance <span className="cal-n">{PAST}</span></h3>
      <Filters key={filterKey} f={filters} setF={setF} options={v.options} defaultF={defaultF} trips={lab.trips} />
      {v.header.trades === 0 ? <NoTrades v={v} filtered={filtered} onReset={() => { resetFilters(); setTimeout(() => document.getElementById('perf-h')?.focus(), 0) }} />
        : v.early ? (
          <>
            <EarlyHeader v={v} />
            <EarlyTrades v={v} onShowIdea={onShowIdea} />
            <Readiness s={v.sample} />
            <details className="lab-more perf-early__more">
              <summary>Detail views (group figures held back until {R.SHOW_MIN_N} trades; weekly and account totals shown)</summary>
              {views}
            </details>
          </>
        ) : (
          <>
            <Header v={v} feeView={feeView} />
            {v.sample.ranking.met ? null : <Readiness s={v.sample} />}
            {views}
          </>
        )}
      <div className="cal-sub perf-foot">
        {PERF_SOURCE_TEXT}
        {' '}{v.early ? '' : `Groups under ${R.SHOW_MIN_N} trades show no values; groups are ranked only with ${R.RANK_MIN_N}+ trades over ${R.RANK_MIN_DAYS}+ trading days. `}Weekdays: {WEEKDAYS.slice(1, 6).join(', ')}.
      </div>
    </div>
  )
}
