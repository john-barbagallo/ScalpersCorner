// Trade Review Lab — Commission calibration. A compact, closed-by-default section: type a matching broker total once, see
// whether it fits the saved rows, read what saving will do, approve the rate. The figures come from review/feeRates.js and
// review/feeView.js; nothing here computes money, and nothing applies until "Approve". Estimates never touch a row or a typed fee.

import { useEffect, useMemo, useRef, useState } from 'react'
import { usd, tone } from './format.js'
import { plural } from './copy.js'
import { parseMoneyCents } from '../../review/performance.js'
import { newSummaryId, MAX_SUMMARIES } from '../../review/brokerSummary.js'
import { setBrokerSummaries, setFeeRates } from '../../review/store.js'
import {
  summaryMatch, summariesReplacedBy, assessCalibration, buildCalibratedRate, buildManualRate, saveRate, deactivateRate, reactivateRate, newFeeRateId, parseRateInput, rateText, rateEvidenceStatus,
  buildReusedRate, reuseCandidates,
} from '../../review/feeRates.js'
import { symbolRoot } from '../../review/performance.js'
import { feeLedger } from '../../review/feeView.js'
import { FEE_ROOTS, MAX_FEE_RATES } from '../../review/feeConfig.js'

const SETTLE_MS = 500 // how long typing must pause before "not usable" appears or a result is announced
const blankForm = (account, from, to) => ({ account: account || '', from: from || '', to: to || '', gross: '', fees: '', net: '', rows: '', knownRoot: '', knownRate: '', appliesFrom: '', summaryId: '' })
const blankManual = (account) => ({ account: account || '', root: 'ES', rate: '', appliesFrom: '' })
const moneyOrNull = (raw) => {
  const s = String(raw).trim().replace(/\.$/, '') // "56." is on its way to "56.40"
  if (s === '') return { value: null }
  const m = parseMoneyCents(s)
  return m.error ? { bad: true } : { value: m.value }
}
const FIELD_NAME = { gross: 'Broker gross', fees: 'Broker fees', net: 'Broker net', rows: 'Broker rows' }

function StateLine({ view, inUse, scopeLabel = null }) {
  const forWhat = scopeLabel ? <span className="ex-sub">In the scope above ({scopeLabel}): </span> : null
  if (view.state !== 'unknown') {
    return (
      <p className="lab-fees__state" data-state={view.state}>
        {forWhat}<b>{view.labels.fees}</b> {usd(view.feesCents, { sign: false })} · <b>{view.labels.net}</b> {usd(view.state === 'actual' ? view.actualNetCents : view.estimatedNetCents)}
        {view.state === 'mixed' ? ` (${usd(view.coverage.actualFeesCents, { sign: false })} supplied · ${usd(view.coverage.estimatedFeesCents, { sign: false })} estimated)` : ''}
      </p>
    )
  }
  const named = view.limitations.filter((l) => ['partial', 'rate-evidence-changed', 'typed-not-split'].includes(l.code))
  const missing = [...new Set(view.days.flatMap((d) => (d.provenance === 'unknown' ? d.missingRoots : [])))]
  return (
    <div className="lab-fees__state" data-state="unknown">
      <p><b>Fees unknown</b> · <b>Net P&amp;L unknown</b>{inUse ? '.' : '. The Performance CSV has no fees: a matching broker total, once, is enough to estimate them.'}</p>
      {inUse && missing.length ? <p>No rate applies here for {missing.join(' or ')}{view.days.some((d) => d.provenance === 'unknown') ? `: ${view.days.filter((d) => d.provenance === 'unknown').slice(0, 4).map((d) => d.day).join(', ')}${view.days.filter((d) => d.provenance === 'unknown').length > 4 ? ', …' : ''}` : ''}.</p> : null}
      {named.map((l) => <p key={l.code}>{l.text}</p>)}
    </div>
  )
}

function HowSet({ r }) {
  const e = r.evidence
  return (
    <details className="lab-fees__how">
      <summary>How this rate was set</summary>
      {e ? (
        <ul>
          <li>{e.known ? `${usd(e.feesCents, { sign: false })} fees, less ${e.known.root} at ${rateText(e.known)}, over ${plural(e.rootContracts, 'contract round trip')}` : `${usd(e.feesCents, { sign: false })} fees ÷ ${plural(e.rootContracts, 'contract round trip')}`}, trading days {e.from} to {e.to}.</li>
          <li>CSV gross {usd(e.csvGrossCents)} · broker gross you typed {usd(e.brokerGrossCents)}{e.feesBasis === 'gross-minus-net' ? ` · fees are the broker gross minus the net you typed (${usd(e.brokerNetCents)})` : ''}.</li>
          <li>Approved {r.approvedAt.slice(0, 10)}. An effective rate from figures you typed, not confirmed by the broker.</li>
        </ul>
      ) : r.origin ? <ul>
        <li>Reused on {r.origin.reusedAt.slice(0, 10)} from your history “{r.origin.fromLabel || 'unnamed'}” (account {r.origin.fromAccount}), where it was {r.origin.fromSource === 'calibrated' ? 'calibrated' : 'set by you'} on {r.origin.fromApprovedAt.slice(0, 10)}{r.origin.fromEvidence ? ` from ${usd(r.origin.fromEvidence.feesCents, { sign: false })} fees ÷ ${plural(r.origin.fromEvidence.contracts, 'contract round trip')}, trading days ${r.origin.fromEvidence.from} to ${r.origin.fromEvidence.to}` : ''}.</li>
        <li>You confirmed this account has the same fee arrangement. {r.origin.fromSource === 'calibrated' ? 'An effective rate from figures you typed' : 'A rate you set yourself'} — not a published broker rate, not confirmed by the broker.</li>
      </ul> : <ul><li>Typed by you on {r.approvedAt.slice(0, 10)}. Not checked against any broker figure.</li></ul>}
    </details>
  )
}

function RateRow({ r, status, readOnly, onStop, onReplace }) {
  return (
    <li className="lab-fees__rate">
      <div className="lab-fees__rate-top">
        <span><b>{r.root} {rateText(r)}</b> per contract round trip · {r.account}{r.appliesFrom ? ` · from ${r.appliesFrom}` : ''} · {r.origin ? 'reused from an earlier history' : r.source === 'manual' ? 'set by you' : 'calibrated'}{status.ok ? '' : ' · not in use'}</span>
        {readOnly ? null : (
          <span className="lab-bs__actions">
            <button type="button" className="lab-btn" onClick={onReplace} aria-label={`Replace the ${r.root} rate of ${r.account}`}>Replace</button>
            <button type="button" className="lab-btn" onClick={onStop} aria-label={`Stop using the ${r.root} rate of ${r.account}`}>Stop using</button>
          </span>
        )}
      </div>
      {!status.ok ? <p className="sl-err" role="note">{status.text}</p> : null}
      <HowSet r={r} />
    </li>
  )
}

// 2026-11-12 REUSE (owner direction): an account and instrument of THIS history with no rate of its own, while another of the
// owner's histories on this device has one -> offer it, with where it came from. Nothing applies until the owner confirms
// (two steps); "Not for this account" is remembered (reuse.dismissed). Same instrument only; never another user's.
// reuse: { load: () => Promise<[{ historyId, label, status, rates }]>, dismissed: () => Set, dismiss: (key) => void }
function ReuseOffer({ lab, rates, accounts, reuse, onSave, onDone }) {
  const [elsewhere, setElsewhere] = useState(null)
  const [dismissed, setDismissed] = useState(() => { try { return reuse.dismissed() } catch { return new Set() } })
  const [asking, setAsking] = useState(null) // key of the candidate whose confirmation is open
  const needs = useMemo(() => {
    const out = []
    for (const account of accounts || []) {
      const roots = [...new Set(lab.trips.filter((t) => t.accountLabel === account).map((t) => symbolRoot(t.symbol)))].sort()
      for (const root of roots) if (!rates.some((r) => r.status === 'active' && r.account === account && r.root === root)) out.push({ account, root })
    }
    return out
  }, [accounts, lab, rates])
  useEffect(() => {
    let live = true
    if (!needs.length) { setElsewhere([]); return undefined }
    reuse.load().then((x) => { if (live) setElsewhere(Array.isArray(x) ? x : []) }, () => { if (live) setElsewhere([]) })
    return () => { live = false }
  }, [needs.length, reuse]) // eslint-disable-line react-hooks/exhaustive-deps
  const offers = elsewhere ? reuseCandidates(needs, elsewhere, dismissed) : []
  if (!offers.length) return null
  return (
    <div className="lab-fees__reuse" data-testid="lab-fee-reuse">
      {offers.map((o) => o.candidates.map((c) => {
        const key = `${o.account}|${o.root}|${c.rate.id}`
        const r = c.rate, ev = r.origin && r.origin.fromEvidence ? r.origin.fromEvidence : r.evidence ? { from: r.evidence.from, to: r.evidence.to, feesCents: r.evidence.feesCents, contracts: r.evidence.rootContracts } : null
        const use = () => {
          const rate = buildReusedRate({ account: o.account, root: o.root, candidate: c, id: newFeeRateId(), approvedAt: new Date().toISOString() })
          onSave(saveRate(rates, rate), null, `The ${o.root} rate ${rateText(r)} per contract round trip is now used for ${o.account} (reused from “${c.label || 'unnamed'}”). Its fees are estimates; nothing you typed changed.`)
          setAsking(null); onDone()
        }
        const no = () => { try { reuse.dismiss(key) } catch { /* remembered for this view only */ } setDismissed((d) => new Set([...d, key])); setAsking(null) }
        return (
          <div key={key} className="lab-fees__state" data-state="reuse" role="group" aria-labelledby={`reuse-${r.id}-${o.account.replace(/\W+/g, '-')}`}>
            <p id={`reuse-${r.id}-${o.account.replace(/\W+/g, '-')}`}><b>Reuse your previous {o.root} fee rate — {rateText(r)} per contract round trip?</b></p>
            <p>From your history “{r.origin ? r.origin.fromLabel || 'unnamed' : c.label || 'unnamed'}”{!r.origin && c.status === 'archived' ? ' (archived)' : ''}, account {r.origin ? r.origin.fromAccount : r.account}: {(r.origin ? r.origin.fromSource : r.source) === 'calibrated' ? 'calibrated' : 'set by you'} on {(r.origin ? r.origin.fromApprovedAt : r.approvedAt).slice(0, 10)}{ev ? ` from ${usd(ev.feesCents, { sign: false })} fees ÷ ${plural(ev.contracts, 'contract round trip')} (${ev.from}${ev.to !== ev.from ? ` to ${ev.to}` : ''})` : ''}. It is your effective rate from your own figures — not a published broker rate.</p>
            {r.origin ? <p>Offered from your history “{c.label || 'unnamed'}”, where you reused it on {r.origin.reusedAt.slice(0, 10)}.</p> : null}
            <p>No {o.root} rate is set for <b>{o.account}</b>. Use it only if this account has the same fee arrangement.</p>
            {asking === key ? (
              <div className="lab-fees__will" data-testid="lab-fee-reuse-confirm">
                <p><b>Reusing will:</b></p>
                <ul>
                  <li>Estimate fees for {o.account}’s {o.root} trades at {rateText(r)} per contract round trip, labelled estimated.</li>
                  <li>Leave every broker summary and every fee you typed as it is — they still come first.</li>
                  <li>Change nothing in “{c.label || 'unnamed'}”. You can replace or stop this rate at any time.</li>
                </ul>
                <span className="lab-bs__actions">
                  <button type="button" className="lab-btn lab-btn--primary" onClick={use}>Confirm: use {rateText(r)} for {o.account}</button>
                  <button type="button" className="lab-btn" onClick={() => setAsking(null)}>Cancel</button>
                </span>
              </div>
            ) : (
              <span className="lab-bs__actions">
                <button type="button" className="lab-btn" onClick={() => setAsking(key)} aria-label={`Reuse the ${o.root} rate ${rateText(r)} for ${o.account}`}>Reuse this rate…</button>
                <button type="button" className="lab-btn" onClick={no} aria-label={`Do not reuse the ${o.root} rate ${rateText(r)} for ${o.account}`}>Not for this account</button>
              </span>
            )}
          </div>
        )
      }))}
    </div>
  )
}

// what approving will change, read from the selector run on the state approving would make: nothing here is a new sum
function SavingWill({ plan }) {
  return (
    <div className="lab-fees__will" data-testid="lab-fee-will">
      <p><b>Saving will:</b></p>
      <ul>{plan.map((t) => <li key={t}>{t}</li>)}</ul>
    </div>
  )
}

export default function CommissionCalibration({ lab, state, view, rates, summaries, accounts, defaultAccount, defaultFrom, defaultTo, readOnly, onSave, onDraft, scopeLabel = null, onBack = null, backLabel = 'Back to Dashboard', reuse = null }) {
  const [mode, setMode] = useState(null) // null | 'calibrate' | 'manual'
  const [replacing, setReplacing] = useState(null) // the rate this form replaces, or null
  const [f, setF] = useState(() => blankForm(defaultAccount, defaultFrom, defaultTo))
  const [settled, setSettled] = useState(f)
  const [m, setM] = useState(() => blankManual(defaultAccount))
  const [err, setErr] = useState(null)
  const head = useRef(null)
  const formTitle = useRef(null)
  const [focusNext, setFocusNext] = useState(null)
  useEffect(() => {
    if (focusNext === 'head' && head.current) head.current.focus()
    if (focusNext === 'form' && formTitle.current) formTitle.current.focus()
    if (focusNext) setFocusNext(null)
  }, [focusNext])
  useEffect(() => { const t = setTimeout(() => setSettled(f), SETTLE_MS); return () => clearTimeout(t) }, [f])

  const statuses = useMemo(() => new Map(rates.filter((r) => r.status === 'active').map((r) => [r.id, rateEvidenceStatus(r, lab, state)])), [rates, lab, state])
  const active = rates.filter((r) => r.status === 'active')
  const earlier = rates.filter((r) => r.status === 'inactive')
  const usableHere = active.filter((r) => r.account === defaultAccount && (statuses.get(r.id) || {}).ok)
  const otherAccounts = active.filter((r) => r.account !== defaultAccount).length
  const usableSummaries = useMemo(() => (mode === 'calibrate' ? summaries.filter((s) => s.account === (f.account || defaultAccount) && summaryMatch(s, lab).ok) : []), [mode, summaries, f.account, defaultAccount, lab])

  const put = (k) => (e) => { setF((x) => ({ ...x, [k]: e.target.value, ...(['from', 'to', 'gross', 'fees', 'net', 'rows', 'account'].includes(k) ? { summaryId: '' } : {}) })); setErr(null); onDraft && onDraft() }
  const putM = (k) => (e) => { setM((x) => ({ ...x, [k]: e.target.value })); setErr(null); onDraft && onDraft() }

  const useSummary = (e) => {
    const s = summaries.find((x) => x.id === e.target.value)
    if (!s) return setF((x) => ({ ...x, summaryId: '' }))
    const txt = (c) => (c == null ? '' : (c / 100).toFixed(2))
    setF((x) => ({ ...x, account: s.account, from: s.from, to: s.to, gross: txt(s.grossCents), fees: txt(s.feesCents), net: txt(s.netCents), rows: s.rows == null ? '' : String(s.rows), summaryId: s.id }))
    return undefined
  }

  // the assessment, recomputed as the owner types. Nothing is stored until Approve.
  const badField = mode === 'calibrate' ? ['gross', 'fees', 'net'].find((k) => moneyOrNull(f[k]).bad) || (f.rows.trim() !== '' && !/^\d+$/.test(f.rows.trim()) ? 'rows' : null) : null
  const datesBad = Boolean(f.from && f.to && f.from > f.to)
  // a chosen summary removed while the form is open is no longer chosen: the typed figures stand on their own
  const chosenId = f.summaryId && summaries.some((s) => s.id === f.summaryId) ? f.summaryId : ''
  const assessed = useMemo(() => {
    if (mode !== 'calibrate' || !f.account || !f.from || !f.to || datesBad || badField) return null
    const gross = moneyOrNull(f.gross), fees = moneyOrNull(f.fees), net = moneyOrNull(f.net)
    if (gross.value == null && fees.value == null && net.value == null) return null
    const saved = chosenId ? summaries.find((s) => s.id === chosenId) : null
    const input = { account: f.account, from: f.from, to: f.to, grossCents: gross.value, feesCents: fees.value, netCents: net.value, rows: f.rows.trim() === '' ? null : Number(f.rows.trim()), winners: saved ? saved.winners : null, losers: saved ? saved.losers : null }
    const k = f.knownRoot && f.knownRate ? parseRateInput(f.knownRate) : null
    const plain = assessCalibration(input, lab, state)
    if (k && k.error) return { input, knownError: k.error, ...plain }
    // a known rate only means something for dates holding two instruments; left over from earlier dates, it is ignored
    return { input, ...(k && plain.figures.roots.length > 1 ? assessCalibration(input, lab, state, { known: { root: f.knownRoot, ...k } }) : plain) }
  }, [mode, f, chosenId, lab, state, summaries, badField, datesBad])

  // everything approving would change, in one place: the summaries and rate list it writes, and the fee view they give
  const draft = useMemo(() => {
    if (!assessed || !assessed.ok) return null
    const now = '2000-01-01T00:00:00.000Z' // a placeholder until Approve stamps the real time
    const replaced = summariesReplacedBy(assessed.input, assessed.figures.feesCents, summaries, lab).filter((s) => s.id !== chosenId)
    const kept = summaries.filter((s) => !replaced.includes(s))
    const nextSummaries = chosenId ? (replaced.length ? kept : null) : [...kept, { id: 'bs-000000000000', account: assessed.input.account, from: assessed.input.from, to: assessed.input.to, rows: assessed.input.rows, grossCents: assessed.input.grossCents, feesCents: assessed.input.feesCents, netCents: assessed.input.netCents, winners: null, losers: null, note: 'Typed for commission calibration', enteredAt: now }]
    let list = replacing ? deactivateRate(rates, replacing.id, now) : rates
    assessed.rates.forEach((r) => { list = saveRate(list, buildCalibratedRate(assessed, { root: r.root, id: 'fr-000000000000', approvedAt: now, summaryId: chosenId || 'bs-000000000000', appliesFrom: f.appliesFrom || null })) })
    const next = setFeeRates(nextSummaries ? setBrokerSummaries(state, nextSummaries) : state, list)
    const after = feeLedger(lab, next, assessed.input.account)
    const inPeriod = (d) => d >= assessed.input.from && d <= assessed.input.to
    const others = after.days.filter((d) => !inPeriod(d.day))
    const est = others.filter((d) => d.provenance === 'estimated'), unk = others.filter((d) => d.provenance === 'unknown')
    const plan = []
    if (replaced.length) plan.push(`Replace your saved broker ${replaced.length === 1 ? 'summary' : 'summaries'} for ${replaced.map((s) => `${s.from} to ${s.to}`).join(', ')}: two different totals over one day cannot both stand.`)
    if (!chosenId) plan.push(`Save these figures as a broker summary for ${assessed.input.from} to ${assessed.input.to}.`)
    if (after.blocks.some((b) => b.from === assessed.input.from && b.to === assessed.input.to)) plan.push(`Show ${assessed.input.from} to ${assessed.input.to} with the fees you typed: ${usd(assessed.figures.feesCents, { sign: false })}, not confirmed by the broker.`)
    // every rate in use now that would not be afterwards, whatever the reason: its slot is taken, or its summary is replaced
    for (const r of rates) {
      if (r.status !== 'active' || !rateEvidenceStatus(r, lab, state).ok) continue
      const nowRec = list.find((x) => x.id === r.id)
      if (nowRec.status !== 'active') plan.push(`Stop using ${r.root} ${rateText(r)}. It stays listed under earlier rates.`)
      else if (!rateEvidenceStatus(r, lab, next).ok) plan.push(`Stop using ${r.root} ${rateText(r)}: its broker summary is replaced. Days that relied on it lose their estimate.`)
    }
    if (est.length) plan.push(`Estimate ${plural(est.length, 'other day')}: ${usd(est.reduce((a, d) => a + d.feesCents, 0), { sign: false })}.`)
    if (unk.length) plan.push(`Show ${plural(unk.length, 'other day')} as unknown: ${unk.slice(0, 3).map((d) => d.day).join(', ')}${unk.length > 3 ? ', …' : ''}.`)
    if (!others.length) plan.push('Estimate later imports of this account and instrument, labelled as estimates.')
    const inside = after.days.filter((d) => inPeriod(d.day) && d.provenance !== 'actual-period')
    if (inside.length && !after.blocks.some((b) => b.from === assessed.input.from && b.to === assessed.input.to)) plan.push(`${plural(inside.length, 'day')} of these dates will not show the fees you typed: another saved summary overlaps them.`)
    return { replaced, plan }
  }, [assessed, chosenId, f.appliesFrom, summaries, rates, replacing, state, lab])

  const close = () => { setMode(null); setErr(null); setReplacing(null); setFocusNext('head') }
  const open = (next, values, rate = null) => {
    setErr(null)
    setReplacing(rate)
    if (next === 'calibrate') { const v = { ...blankForm(defaultAccount, defaultFrom, defaultTo), ...values }; setF(v); setSettled(v) } else setM({ ...blankManual(defaultAccount), ...values })
    setMode(next)
    setFocusNext('form')
  }

  const approve = () => {
    if (!assessed || !assessed.ok || !draft) return
    if (rates.length >= MAX_FEE_RATES) return setErr(`At most ${MAX_FEE_RATES} rates can be kept.`)
    const now = new Date().toISOString()
    let list = replacing ? deactivateRate(rates, replacing.id, now) : rates
    let nextSummaries = null
    let summaryId = chosenId || null
    // typed figures are kept as a broker summary too: its own period then shows them, and it can be checked later
    const kept = summaries.filter((s) => !draft.replaced.includes(s))
    if (draft.replaced.length) nextSummaries = kept
    if (!summaryId) {
      if (kept.length >= MAX_SUMMARIES) return setErr(`At most ${MAX_SUMMARIES} broker summaries can be kept.`)
      summaryId = newSummaryId()
      const i = assessed.input
      nextSummaries = [...kept, { id: summaryId, account: i.account, from: i.from, to: i.to, rows: i.rows, grossCents: i.grossCents, feesCents: i.feesCents, netCents: i.netCents, winners: null, losers: null, note: 'Typed for commission calibration', enteredAt: now }]
    }
    const appliesFrom = f.appliesFrom || null
    for (const r of assessed.rates) list = saveRate(list, buildCalibratedRate(assessed, { root: r.root, id: newFeeRateId(), approvedAt: now, summaryId, appliesFrom }))
    onSave(list, nextSummaries, `Fee rate saved for ${assessed.input.account}: ${assessed.rates.map((r) => `${r.root} ${rateText(r)}`).join(', ')} per contract round trip. Estimates are labelled as estimates.`)
    setMode(null); setReplacing(null); setFocusNext('head')
    return undefined
  }

  const saveManual = () => {
    const rate = parseRateInput(m.rate)
    if (rate.error) return setErr(rate.error)
    if (rates.length >= MAX_FEE_RATES) return setErr(`At most ${MAX_FEE_RATES} rates can be kept.`)
    if (!m.account || !accounts.includes(m.account)) return setErr('Choose an account of this history.')
    const now = new Date().toISOString()
    const base = replacing ? deactivateRate(rates, replacing.id, now) : rates
    onSave(saveRate(base, buildManualRate({ account: m.account, root: m.root, rate, id: newFeeRateId(), approvedAt: now, appliesFrom: m.appliesFrom || null })), null, `Fee rate saved for ${m.account}: ${m.root} ${rateText(rate)} per contract round trip, set by you.`)
    setMode(null); setReplacing(null); setFocusNext('head')
    return undefined
  }

  const A = assessed
  const showRefusals = A && settled === f
  const knownOpen = A && A.figures.roots.length > 1
  // one sentence for assistive technology, after typing pauses: the panel itself changes on every keystroke
  const announce = mode !== 'calibrate' || settled !== f ? '' : datesBad ? 'The first trading day is after the last.' : !A ? '' : A.ok ? `Effective rate ${A.rates.map((r) => `${r.root} ${rateText(r)}`).join(', ')} per contract round trip. Approve is available.` : A.refusals.length ? `Not usable: ${A.refusals[0].text}` : ''
  const title = replacing ? `Replacing ${replacing.root} ${rateText(replacing)} (${replacing.account})` : mode === 'manual' ? 'Set a rate yourself' : 'Calibrate from broker figures'
  const invalid = (k) => (badField === k ? { 'aria-invalid': true, 'aria-describedby': 'lab-fee-field-err' } : {})

  return (
    <section className="lab-section lab-fees" id="lab-fees" data-testid="lab-fees" aria-labelledby="lab-fees-h">
      <h3 className="sl-h3" id="lab-fees-h" tabIndex={-1} ref={head}>Commission calibration <span className="cal-n">{usableHere.length ? `${plural(usableHere.length, 'rate')} in use` : 'no rate in use'}{otherAccounts ? ` · ${otherAccounts} for other accounts` : ''}</span></h3>
      {onBack ? <p className="dn__row"><button type="button" className="ex-link" onClick={onBack}>{backLabel}</button></p> : null}
      <StateLine view={view} inUse={active.length > 0} scopeLabel={scopeLabel} />
      {readOnly || !reuse ? null : <ReuseOffer lab={lab} rates={rates} accounts={accounts} reuse={reuse} onSave={onSave} onDone={() => setFocusNext('head')} />}
      <div className="lab-vh" role="status" aria-atomic="true" data-testid="lab-fee-announce">{announce}</div>
      {active.length ? (
        <ul className="lab-fees__rates" data-testid="lab-fee-rates">
          {active.map((r) => (
            <RateRow key={r.id} r={r} status={statuses.get(r.id) || { ok: true }} readOnly={readOnly}
              onStop={() => { onSave(deactivateRate(rates, r.id, new Date().toISOString()), null, `The ${r.root} rate of ${r.account} is no longer used. Estimates that relied on it are gone; nothing else changed.`); setFocusNext('head') }}
              onReplace={() => (r.source === 'manual' ? open('manual', { account: r.account, root: r.root, appliesFrom: r.appliesFrom || '' }, r) : open('calibrate', { account: r.account, from: r.evidence.from, to: r.evidence.to, appliesFrom: r.appliesFrom || '' }, r))} />
          ))}
        </ul>
      ) : <div data-testid="lab-fee-rates" />}
      {earlier.length ? (
        <details className="lab-fees__how">
          <summary>Earlier rates ({earlier.length})</summary>
          <ul className="lab-fees__rates">
            {earlier.map((r) => (
              <li key={r.id} className="lab-fees__rate">
                <div className="lab-fees__rate-top">
                  <span>{r.root} {rateText(r)} · {r.account}{r.appliesFrom ? ` · from ${r.appliesFrom}` : ''} · {r.source === 'manual' ? 'set by you' : 'calibrated'} · used until {r.endedAt ? r.endedAt.slice(0, 10) : 'unknown'}</span>
                  {readOnly ? null : <button type="button" className="lab-btn" aria-label={`Use the ${r.root} rate ${rateText(r)} of ${r.account} again`} onClick={() => { onSave(reactivateRate(rates, r.id, new Date().toISOString()), null, `The ${r.root} rate ${rateText(r)} of ${r.account} is in use again.`); setFocusNext('head') }}>Use again</button>}
                </div>
                <HowSet r={r} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {readOnly ? null : mode === null ? (
        <div className="lab-bs__actions lab-fees__actions">
          <button type="button" className="lab-btn" onClick={() => open('calibrate')}>Calibrate from broker figures</button>
          <button type="button" className="lab-btn" onClick={() => open('manual')}>Set a rate yourself</button>
        </div>
      ) : mode === 'manual' ? (
        <div className="sl-form lab-ref" data-testid="lab-fee-manual" role="group" aria-labelledby="lab-fee-title">
          <h4 className="lab-fees__title" id="lab-fee-title" tabIndex={-1} ref={formTitle}>{title}</h4>
          <div className="sl-form__row">
            {accounts.length > 1 ? <label className="sl-f"><span>Account</span><select aria-label="Rate account" value={m.account} onChange={putM('account')}>{accounts.map((a) => <option key={a} value={a}>{a}</option>)}</select></label> : null}
            <label className="sl-f"><span>Instrument</span><select aria-label="Rate instrument" value={m.root} onChange={putM('root')}>{FEE_ROOTS.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
            <label className="sl-f"><span>$ per contract round trip</span><input aria-label="Rate per contract round trip" inputMode="decimal" value={m.rate} onChange={putM('rate')} aria-invalid={err ? true : undefined} aria-describedby={err ? 'lab-fee-err' : undefined} /></label>
            <label className="sl-f"><span>Applies from (empty = every day)</span><input type="date" aria-label="Rate applies from" value={m.appliesFrom} onChange={putM('appliesFrom')} /></label>
          </div>
          <div className="cal-sub">Estimates using this rate say it was set by you. It applies to this account and instrument only.</div>
          {err ? <p className="sl-err" role="alert" id="lab-fee-err">{err}</p> : null}
          <div className="mt-actions lab-bs__actions">
            <button type="button" className="primary" onClick={saveManual}>Save this rate</button>
            <button type="button" className="lab-btn" onClick={close}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="sl-form lab-ref" data-testid="lab-fee-form" role="group" aria-labelledby="lab-fee-title">
          <h4 className="lab-fees__title" id="lab-fee-title" tabIndex={-1} ref={formTitle}>{title}</h4>
          {usableSummaries.length ? (
            <label className="sl-f sl-f--wide"><span>Saved broker summary</span>
              <select aria-label="Saved broker summary" value={chosenId} onChange={useSummary}>
                <option value="">Type the figures instead</option>
                {usableSummaries.map((s) => <option key={s.id} value={s.id}>{s.account}, {s.from} to {s.to}</option>)}
              </select>
            </label>
          ) : null}
          <div className="sl-form__row">
            {accounts.length > 1 ? <label className="sl-f"><span>Account</span><select aria-label="Calibration account" value={f.account} onChange={put('account')}>{accounts.map((a) => <option key={a} value={a}>{a}</option>)}</select></label> : null}
            <label className="sl-f"><span>First trading day</span><input type="date" aria-label="Calibration first trading day" value={f.from} onChange={put('from')} aria-invalid={datesBad || undefined} aria-describedby={datesBad ? 'lab-fee-date-err' : undefined} /></label>
            <label className="sl-f"><span>Last trading day</span><input type="date" aria-label="Calibration last trading day" value={f.to} onChange={put('to')} aria-invalid={datesBad || undefined} aria-describedby={datesBad ? 'lab-fee-date-err' : undefined} /></label>
          </div>
          {datesBad ? <p className="sl-err" id="lab-fee-date-err">The first trading day is after the last.</p> : null}
          <div className="sl-form__row">
            <label className="sl-f"><span>Broker gross ($)</span><input aria-label="Broker gross P&L" inputMode="decimal" value={f.gross} onChange={put('gross')} {...invalid('gross')} /></label>
            <label className="sl-f"><span>Broker fees ($)</span><input aria-label="Broker fees" inputMode="decimal" value={f.fees} onChange={put('fees')} {...invalid('fees')} /></label>
            <label className="sl-f"><span>or broker net ($)</span><input aria-label="Broker net P&L" inputMode="decimal" value={f.net} onChange={put('net')} {...invalid('net')} /></label>
            <label className="sl-f"><span>Broker rows (optional)</span><input aria-label="Broker rows" inputMode="numeric" value={f.rows} onChange={put('rows')} {...invalid('rows')} /></label>
          </div>
          <div className="cal-sub">Same account and same trading days as the broker&apos;s figures. Trading days roll at 18:00 ET.{!A && !badField && !datesBad ? ' Type the broker gross and the fees (or net) to check the match.' : ''}</div>
          {badField ? <p className="sl-err" id="lab-fee-field-err">{FIELD_NAME[badField]}: type {badField === 'rows' ? 'a whole number' : 'an amount like 1200.00'}.</p> : null}
          {A ? (
            <div className="lab-fees__assess" data-testid="lab-fee-assess">
              <p className="lab-fees__match">
                CSV gross <b className={tone(A.figures.csvGrossCents)}>{usd(A.figures.csvGrossCents)}</b>
                {A.figures.brokerGrossCents != null ? <> · broker gross <b>{usd(A.figures.brokerGrossCents)}</b></> : null}
                {' · '}{plural(A.figures.rows, 'CSV row')} · <b>{plural(A.figures.contracts, 'contract round trip')}</b>
                {A.figures.roots.length > 1 ? ` (${A.figures.roots.map((r) => `${r} ${A.figures.byRoot[r].contracts}`).join(', ')})` : ''}
                {A.figures.feesCents != null ? <> · fees <b>{usd(A.figures.feesCents, { sign: false })}</b></> : null}
              </p>
              {showRefusals && A.refusals.length ? <ul className="lab-fees__refused">{A.refusals.map((r) => <li key={r.code}><b>Not usable:</b> {r.text}{r.code === 'gross-mismatch' ? ` The CSV is ${usd(Math.abs(A.figures.grossDiffCents), { sign: false })} ${A.figures.grossDiffCents < 0 ? 'below' : 'above'} the broker.` : ''}</li>)}</ul> : null}
              {knownOpen ? (
                <div className="sl-form__row">
                  <label className="sl-f"><span>Instrument you know the rate of</span><select aria-label="Instrument you know the rate of" value={f.knownRoot} onChange={put('knownRoot')}><option value="">Choose</option>{A.figures.roots.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
                  <label className="sl-f"><span>Its $ per contract round trip</span><input aria-label="Known rate per contract round trip" inputMode="decimal" value={f.knownRate} onChange={put('knownRate')} /></label>
                </div>
              ) : null}
              {A.knownError ? <p className="sl-err">{A.knownError}</p> : null}
              {A.ok ? (
                <>
                  <p className="lab-fees__result" data-testid="lab-fee-rate">Effective rate {A.rates.map((r) => <b key={r.root}>{r.root}: {rateText(r)} per contract round trip</b>)}</p>
                  <p className="cal-sub">Worked out as {usd(A.figures.feesCents, { sign: false })}{A.known ? `, less ${A.known.root} at ${rateText(A.known)},` : ''} ÷ {plural(A.figures.byRoot[A.rates[0].root].contracts, 'contract round trip')}.</p>
                  <ul className="lab-fees__cautions">{A.cautions.map((c) => <li key={c.code} className={c.code === 'small-volume' || c.code === 'rows-not-checked' ? 'lab-fees__caution--strong' : undefined}>{c.text}</li>)}</ul>
                  <label className="sl-f"><span>Applies from (empty = every day)</span><input type="date" aria-label="Calibrated rate applies from" value={f.appliesFrom} onChange={put('appliesFrom')} /></label>
                  {draft ? <SavingWill plan={draft.plan} /> : null}
                </>
              ) : null}
            </div>
          ) : null}
          {err ? <p className="sl-err" role="alert">{err}</p> : null}
          <div className="mt-actions lab-bs__actions">
            {A && A.ok ? <button type="button" className="primary" onClick={approve}>Approve and save this rate</button> : null}
            <button type="button" className="lab-btn" onClick={close}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  )
}
