// Calibration views — analytics over the journal (+ shadow-ledger graded calls), bucketed BY FREE-TEXT
// SETUP TAG (empty → uncategorized) and by discipline (readiness, rule-adherence). INFORMS only. Sample-size honesty
// is the whole point: every bucket shows its N, low-N buckets are flagged "building" and muted, and their
// numbers are never presented as a real edge. Reps before judgment.

import { calibrationSummary, MIN_SAMPLE, suspectFabricatedZeroR, trustedEntries, gradedTrades } from '../journal/calibration.js'
import { sourceMix, sourceMixText } from '../journal/sourceMix.js'

const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`)
const r2 = (v) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`)
const usd = (v) => (v == null ? '—' : `${v >= 0 ? '+' : '-'}$${Math.abs(v).toFixed(0)}`)

function StatRow({ row, showUsd, showSrc }) {
  // R cells use the trades WITH an R (n); the $ cell uses the trades WITH a P&L (nUsd) — each says when it differs
  const noR = row.n === 0
  const noUsd = !showUsd || !row.nUsd
  const empty = noR && noUsd
  const building = !empty && !row.enough
  const cls = ['cal-row', empty ? 'cal-row--empty' : '', building ? 'cal-row--building' : ''].filter(Boolean).join(' ')
  return (
    <tr className={cls}>
      <td className="cal-bucket">{row.bucket}</td>
      <td className="cal-n">{row.n}{showSrc && row.n > 0 ? <span className="cal-src"> ({row.jN}j·{row.sN}s)</span> : null}</td>
      <td>{noR ? '—' : pct(row.winRate)}</td>
      <td>{noR ? '—' : r2(row.avgR)}</td>
      {showUsd ? <td>{noUsd ? '—' : usd(row.expectancyUsd)}{!noUsd && row.nUsd !== row.n ? <span className="cal-src"> (n={row.nUsd})</span> : null}</td> : null}
      <td className="cal-flag">
        {empty ? (
          <span className="cal-tag cal-tag--none">no data</span>
        ) : noR ? (
          <span className="cal-tag cal-tag--none">no R recorded</span>
        ) : building ? (
          <span className="cal-tag cal-tag--building">building · N&lt;{MIN_SAMPLE}</span>
        ) : (
          <span className="cal-tag cal-tag--ok">N≥{MIN_SAMPLE}</span>
        )}
      </td>
    </tr>
  )
}

function StatTable({ title, sub, rows, showUsd, showSrc }) {
  return (
    <div className="cal-block">
      <h3>{title}</h3>
      {sub ? <div className="cal-sub">{sub}</div> : null}
      {/* horizontal-scroll container so the table never forces horizontal PAGE scroll on a phone */}
      <div className="cal-table-wrap">
        <table className="cal-table">
          <thead>
            <tr>
              <th>Bucket</th>
              <th>N</th>
              <th>Win</th>
              <th>Avg R</th>
              {showUsd ? <th>Exp $/trade</th> : null}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <StatRow key={row.bucket} row={row} showUsd={showUsd} showSrc={showSrc} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default function CalibrationPanel({ entries, shadowGraded }) {
  const summary = calibrationSummary(entries, shadowGraded)
  const { totalLogged, totalGraded, pending, unverified, csvExcluded = { logged: 0 } } = summary
  const tagReps = summary.byPlaybookTag.reduce((a, r) => a + r.n, 0)
  const suspect = suspectFabricatedZeroR(entries)
  const mixText = sourceMixText(sourceMix(gradedTrades(trustedEntries(entries).trusted)))

  return (
    <div className="panel calibration-panel">
      <h2>
        Calibration — {totalGraded} graded of {totalLogged} logged
        {pending > 0 ? <small> · {pending} awaiting an outcome</small> : null}
      </h2>

      <div className="cal-honesty">
        Analytics <b>inform</b> — they never tune anything. Outcomes are bucketed by your <b>free-text setup
        tag</b> (untagged reps group as <i>uncategorized</i>), fed by the journal (real, recorded outcomes)
        and the Shadow Ledger (paper, once graded) — all in <b>R</b>. A journal trade wins or loses by its P&amp;L (by its R only when it
        has no P&amp;L); a paper call by its net R. A bucket under{' '}
        <b>{MIN_SAMPLE}</b> reps is marked <i>building</i> and shown muted: not enough data to trust yet.
      </div>
      {mixText ? <div className="cal-honesty" role="note" data-testid="cal-mix">{mixText}</div> : null}

      {unverified.logged > 0 ? (
        <div className="cal-honesty cal-audit" role="note" data-testid="cal-unverified">
          <b>{unverified.logged} broker-imported journal record{unverified.logged === 1 ? ' is' : 's are'} not in these numbers</b>
          {unverified.graded !== unverified.logged ? <> ({unverified.graded} with an outcome)</> : null}: the account
          was not verified, so the R and P&amp;L of such a record may not be one real trade (the older broker server
          pairs fills across accounts and contracts). They stay in your Journal unchanged, marked <i>account not
          verified</i>, with the reason in their details. Trades you logged yourself and the Shadow Ledger are included.
        </div>
      ) : null}

      {csvExcluded.logged > 0 ? (
        <div className="cal-honesty cal-audit" role="note" data-testid="cal-csv">
          <b>{csvExcluded.logged} CSV round trip{csvExcluded.logged === 1 ? ' is' : 's are'} not in these numbers</b>: not
          confirmed yet, or marked as the same trade as a manual trade. Confirm a CSV round trip in the Journal (stop, fees,
          your rules answer) and it counts here. They stay in your Journal unchanged.
        </div>
      ) : null}

      {suspect.length ? (
        <div className="cal-honesty cal-audit" role="note">
          <b>Check {suspect.length} imported round trip{suspect.length === 1 ? '' : 's'} with a 0R:</b> no stop was
          inferred at import, yet a hand-entered 0R is stored. An earlier version saved a blank R as 0R when you
          saved a note, so some of these may not be real scratch trades. Nothing has been changed. Open each in the
          Journal and clear the R if it was never entered (or keep 0 if it was a scratch):{' '}
          {suspect.map((e) => (e.ts ? new Date(e.ts).toLocaleDateString() : 'undated')).join(', ')}.
        </div>
      ) : null}

      {tagReps === 0 && totalGraded === 0 ? (
        <div className="reads-hint">
          {unverified.graded > 0 ? 'No verified graded outcomes yet.' : 'No graded outcomes yet.'} Tag your journal trades to a playbook setup and record their outcome, and/or
          grade calls in the Shadow Ledger — win-rate and avg-R per playbook tag build here as reps accumulate.
        </div>
      ) : (
        <div className="cal-grid">
          <StatTable
            title="By playbook tag"
            sub="Which playbook reads actually pay? N = journal (j) + shadow (s) reps, all in R."
            rows={summary.byPlaybookTag}
            showSrc
          />
          <StatTable
            title="Readiness vs outcome"
            sub="Split by the readiness gate (worst-of) on each logged journal snapshot. Win and Avg R count only trades with an R recorded; Exp $ counts trades with a P&L (its n shown when different)."
            rows={summary.byReadiness}
            showUsd
          />
          <StatTable
            title="Rule-adherence vs outcome"
            sub="Did following your own rules pay? Win and Avg R count only trades with an R recorded; Exp $ counts trades with a P&L."
            rows={summary.byAdherence}
            showUsd
          />
        </div>
      )}
    </div>
  )
}
