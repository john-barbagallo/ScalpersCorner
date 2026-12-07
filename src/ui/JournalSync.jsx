// Journal sync — review and confirm CSV round trips from the Trade Review Lab into the Journal (owner-requested,
// 2026-10-19). Lives in the shell, OUTSIDE the Lab's import graph: the Lab only publishes candidates in memory
// (labBridge). Nothing is written until the trader presses "Add … to Journal"; then each selected trade is created by
// its own create-if-absent transaction (journal/firestore.js addCsvTrips). Existing records are never changed.
// Automatic sync is OFF (not built).
// Same-day trades (owner override 2026-10-20): a Performance CSV cannot show a position that was already open when its
// range starts or still open when it was downloaded, so a trade on the first or last trading day the files cover is
// listed under "Flat check" and offered only after the trader confirms those facts for that account label, contract and
// those files. The answer is kept on this device per signed-in user (V1.4, journal/flatStore.js; another file is another check), and is
// stated on each record it lets through.
// V1.5 (workspace): the status line and the primary action come first (New trades, with Add above its list); the flat
// check follows with its "why" on request. Every attestation checkbox and its wording is unchanged.

import { useEffect, useMemo, useRef, useState } from 'react'
import { planCsvSync, csvJournalDoc, withFlatChecks, writable, watchConflicts } from '../journal/csvSync.js'
import { FlatCheckGroup, when } from './guide/FlatCheckGroup.jsx'
import { fmtAvgPair } from './priceFormat.js'

const money = (cents) => (cents < 0 ? '-$' : '+$') + (Math.abs(cents) / 100).toFixed(2)
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s)
const tradeText = (c) => `${cap(c.direction)} ${c.qty} × ${c.symbol}`

const CONFLICT_TEXT = {
  changed: 'This trade is already in the Journal, but the imported files now read it differently (a corrected or longer export, or a position the next day’s file shows was still open). The stored record is kept as it is — check the trade in Tradovate and correct it in the Journal.',
  overlap: 'Some of these fills already belong to another Journal record (for example a broker round trip, or the same position from a shorter export). Nothing is added, so nothing is counted twice.',
  mismatch: 'A Journal record holds exactly these fills but names another contract, direction or account label.',
  'duplicate-in-journal': 'Two or more Journal records already hold these fills.',
  'duplicate-id': 'Another trade in this import has the same opening fill, so neither can be identified safely.',
  'possible-broker-duplicate': 'A broker round trip of the same contract closed during this trade. Its fill ids could not be matched, so it may be the same trade — nothing is added. Check it in the Journal.',
  'cross-source-duplicate': 'The Journal already holds this trade from another platform’s export (same contract, direction, size and prices at the same times, or exactly whole hours apart). Nothing is added, so it is never counted twice.',
  'cross-source-in-plan': 'This trade is in your imports twice — once from Tradovate and once from NinjaTrader (same contract, direction, size and prices at the same times, or exactly whole hours apart). Neither is added, so it is never counted twice. Keep the trade under one platform in the Lab.',
  'possible-renumbered-duplicate': 'The Journal already holds a NinjaTrader trade with the same contract, direction, size, prices and times (or exactly whole hours apart) under other execution IDs. NinjaTrader may have re-numbered the executions in this export, so nothing is added — check the trade in NinjaTrader; if it really is a second trade, it is still in your Review.',
  'identity-disputed': 'This NinjaTrader trade is in the Journal, but a newer export now contradicts one of its executions (the same execution ID with different values, or the fills paired differently). The stored record is kept as it is — resolve the newer export under Held executions in the Trade Review Lab.',
}
const INELIGIBLE_TEXT = {
  'reconciliation-failed': 'the history does not reconcile',
  provisional: 'provisional — the order of same-second fills is not certain',
  'fill-ids': 'fill ids are not readable',
  'other-platform': 'imported from a report the Journal does not take as individual trades — it stays in your Review and analytics',
  'not-position-proven': 'NinjaTrader: it is not inside one flat-to-flat span of a saved export (or part of that span is missing), so the export’s Position column does not prove it complete',
  'identity-conflict': 'NinjaTrader: a newer export contradicts one of its executions (same execution ID, different values, or paired differently) — resolve it under Held executions in the Trade Review Lab',
  'identity-unknown': 'NinjaTrader: an execution’s identity could not be traced to a saved export',
  'shared-fill': 'a fill also appears under another account label or contract - check the imports',
  'export-edge': 'a position held across the edge of an imported file (carried in from the day before or split between files) — import an export whose date range covers both days',
}
const LEVEL_TEXT = { 'native-id': 'native ID, seen in 2+ exports', fingerprint: 'source fingerprint, one export so far', manual: 'reconciled by you' }
// a NinjaTrader trade's provenance in words: which claims come from the file, which from the trader
const ntProvenance = (c) => {
  if (c.platform !== 'ninjatrader') return null
  const f = (c.identity && c.identity.fills) || {}
  const ids = ['native-id', 'fingerprint', 'manual'].filter((k) => f[k]).map((k) => `${f[k]} ${LEVEL_TEXT[k]}`).join(', ')
  return [
    'NinjaTrader Executions (execution-reconstructed)',
    ids ? `identity: ${ids}` : null,
    c.provenBy ? `complete: flat before and after in the Position column of ${c.provenBy.fileName || 'the export'} (source-stated, not broker-verified)` : null,
    c.sourceAccount ? `file account ${c.sourceAccount.tail} (not sent to the Journal)` : null,
  ].filter(Boolean).join(' · ')
}
const RESULT_TEXT = { created: 'added', present: 'already in the Journal', 'present-different': 'already in the Journal (reads differently — see conflicts)', failed: 'not confirmed' }

function TradeRow({ c, children }) {
  return (
    <span className="jsync__trade">
      <span className="jsync__trade-main"><b>{tradeText(c)}</b> · {when(c.entryMs)} → {when(c.exitMs)}</span>
      <span className="jsync__trade-meta">
        avg {fmtAvgPair(c.symbol, c.entryAvg, c.exitAvg)} · {money(c.grossCents)} gross (no fees in the record) · destination {c.accountLabel} (your label) · {plural(c.fillIds.length, 'fill')}
        {c.reversalIn || c.reversalOut ? ' · reversal' : ''}
        {c.completeness && c.completeness.basis === 'owner-flat-check' ? ' · same day: owner-confirmed, not broker-verified' : ''}
      </span>
      {ntProvenance(c) ? <span className="jsync__trade-meta" data-testid="jsync-nt-prov">{ntProvenance(c)}</span> : null}
      {children}
    </span>
  )
}

// uid: signed-in user or null; entries: the Journal (live); loaded: the Journal snapshot has arrived;
// data: labBridge candidates ({ reconciled, historyId, readOnly, candidates, ineligible }) or null;
// write: addCsvTrips(uid, docs); onOpenJournal(); appCommit
// resetDone (§25): a reset of the trading data exists — CSV trades can no longer be added to the Journal (the database
// rules deny every 'csv-…' create once a reset exists; this panel says so instead of offering a write that would fail)
export default function JournalSync({ uid, entries, loaded, data, write, onOpenJournal, appCommit = 'unknown', flat: flatProp, setFlat: setFlatProp, resetDone = false }) {
  // the trader's flat checks for this panel session: { [checkKey]: { start, end, startAtMs, endAtMs } } (never stored, never assumed)
  const [ownFlat, setOwnFlat] = useState(() => ({}))
  // held by the App when it passes them (so the Lab's line can count checked trades); otherwise kept here
  const flat = flatProp || ownFlat
  const setFlat = setFlatProp || setOwnFlat
  const plan = useMemo(() => {
    const p = planCsvSync(withFlatChecks(data, flat), entries)
    return { ...p, conflicts: [...p.conflicts, ...watchConflicts(data, entries)] }
  }, [data, entries, flat])
  const offer = plan.new.filter(writable) // proven by the files, or confirmed by the flat check
  const waiting = plan.new.filter((c) => !writable(c)) // same-day trades still waiting for the flat check
  // what the trader UNticked: a newly offered trade starts selected, an unticked one stays unticked
  const [excluded, setExcluded] = useState(() => new Set())
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(null) // the batch awaiting the trader's explicit confirmation: [syncId]
  const confirmRef = useRef(null)
  const goRef = useRef(null)
  const flatRef = useRef(null)
  useEffect(() => { if (asking) confirmRef.current?.focus() }, [asking])
  // the Lab's data or the Journal changed under an open confirmation: withdraw it — the trader confirms what is written
  // (combined financial review L2)
  useEffect(() => { setAsking(null) }, [data])
  const [results, setResults] = useState(null)
  const inFlight = useRef(false)
  const resultRef = useRef(null)
  const [focusResult, setFocusResult] = useState(0)
  // after a sync the button may be gone or renamed: keyboard focus goes to the result line, never to the page
  useEffect(() => { if (focusResult) resultRef.current?.focus() }, [focusResult])
  // screen readers: what a flat-check tick (or a withdrawn confirmation) changed — the list appears/disappears silently
  const [announce, setAnnounce] = useState('')
  const sameDayOffered = offer.filter((c) => c.completeness && c.completeness.basis === 'owner-flat-check').length
  const prevSameDay = useRef(sameDayOffered)
  useEffect(() => {
    if (sameDayOffered === prevSameDay.current) return
    setAnnounce(sameDayOffered > prevSameDay.current ? `${plural(sameDayOffered, 'same-day trade')} now offered under New trades.`
      : sameDayOffered ? `Flat check changed: ${plural(sameDayOffered, 'same-day trade')} still offered.` : 'Flat check changed: no same-day trade is offered now.')
    prevSameDay.current = sameDayOffered
  }, [sameDayOffered])

  if (!data) return null
  const picked = { has: (id) => !excluded.has(id) }
  const selected = offer.filter((c) => picked.has(c.syncId))
  // a changed flat check changes what may be written: any open confirmation is withdrawn and must be asked again
  const withdraw = () => { if (asking) { setAsking(null); setAnnounce('Confirmation withdrawn: the selection or the flat check changed. Press Add again to confirm the new batch.') } }
  const setFact = (key, fact, on) => { withdraw(); setFlat((p) => ({ ...p, [key]: { ...(p[key] || {}), [fact]: on, [fact + 'AtMs']: on ? Date.now() : null } })) } // fact: coverage | start | end
  // the checks that still matter: a group with a new trade (waiting, or let through by a tick that can be taken back)
  const liveKeys = new Set(plan.new.filter((c) => c.check).map((c) => c.check.key))
  const checks = (data.checks || []).filter((g) => liveKeys.has(g.key))
  const ntIn = (ids) => offer.filter((c) => ids.includes(c.syncId) && c.platform === 'ninjatrader').length
  const sameDayIn = (ids) => offer.filter((c) => ids.includes(c.syncId) && c.completeness && c.completeness.basis === 'owner-flat-check').length
  const toggle = (id) => withdraw() || setExcluded((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  // step 1: the trader asks to add the selected trades -> step 2: an explicit confirmation of THIS batch, then the write
  const ask = () => { if (!busy && selected.length) { setResults(null); setAsking(selected.map((c) => c.syncId)) } }
  const cancel = () => { setAsking(null); setTimeout(() => goRef.current?.focus(), 0) }
  const add = async () => {
    const batch = asking || []
    setAsking(null)
    // the batch confirmed is exactly the batch written: still new and still selected now
    const toWrite = selected.filter((c) => batch.includes(c.syncId))
    if (inFlight.current || !uid) return // one sync at a time in this tab (other tabs: the transaction)
    if (!toWrite.length) { setResults([]); setFocusResult((n) => n + 1); return } // backstop: says "Nothing written", focus kept
    inFlight.current = true
    setBusy(true)
    setResults(null)
    try {
      const docs = toWrite.map((c) => ({ id: c.syncId, data: csvJournalDoc(c, { historyId: data.historyId, appCommit }) }))
      const r = await write(uid, docs)
      const byId = new Map(toWrite.map((c) => [c.syncId, c]))
      setResults(r.map((x) => ({ ...x, c: byId.get(x.id) })))
    } catch (e) {
      setResults([{ status: 'failed', error: String((e && e.message) || e), c: null }])
    } finally {
      inFlight.current = false
      setBusy(false)
      setFocusResult((n) => n + 1)
    }
  }
  const tally = (s) => (results || []).filter((x) => x.status === s).length
  const failed = (results || []).filter((x) => x.status === 'failed')

  return (
    <section className="panel jsync" id="jsync" aria-labelledby="jsync-h">
      <h2 id="jsync-h" tabIndex={-1}>Journal sync · from the Trade Review Lab</h2>
      <p className="jsync__vh" role="status" aria-live="polite">{announce}</p>
      {!uid ? <p className="jsync__note">Sign in to add CSV trades to your Journal.</p>
        : resetDone === 'unknown' ? <p className="jsync__note" role="note"><b>CSV sync is paused</b> — the cockpit could not confirm whether your trading data was reset. Reload to try again; nothing is added to the Journal meanwhile.</p>
        : resetDone ? <p className="jsync__note" role="note"><b>CSV sync to the Journal is off after a reset.</b> A Performance CSV can still be reviewed in the Lab on this device, but its trades are not added to your Journal — enter your trades in the Journal yourself with <b>Add a trade</b>.</p>
        : !data.reconciled ? <p className="jsync__note">The Lab&apos;s history does not reconcile, so no trade is offered. Fix the reconciliation in the Lab first.</p>
          : !loaded ? <p className="jsync__note" role="status">Checking your Journal…</p>
            : (
              <>
                <p className="jsync__summary"><b>{offer.length ? `${plural(offer.length, 'trade')} ready to add to Journal.` : waiting.length ? 'Same-day trades are waiting for your flat check.' : 'No new trades to add to the Journal.'}</b>
                  {' '}{[waiting.length && !checks.length ? `${plural(waiting.length, 'trade')} waiting for a flat check` : null, plan.recorded.length ? `${plan.recorded.length} already recorded` : null, plan.conflicts.length ? `${plural(plan.conflicts.length, 'conflict')} to review` : null, data.ineligible.length ? `${data.ineligible.length} not eligible` : null].filter(Boolean).join(' · ')}
                </p>
                {checks.length ? (
                  <p className="jsync__flatline" data-testid="jsync-flat-status">
                    <b>Flat check:</b> {waiting.length ? `${plural(waiting.length, 'same-day trade')} still waiting` : 'answered — the same-day trades it covers are offered'}{' '}
                    <button type="button" className="jsync__link" onClick={() => flatRef.current?.focus()}>Go to the flat check</button>
                  </p>
                ) : null}
                {data.readOnly ? <p className="jsync__note">From an archived history: it stays read-only — nothing in it is changed.</p> : null}
                <details className="jsync__more">
                  <summary>What each import becomes in the Journal</summary>
                  <ul className="jsync__how" data-testid="jsync-kinds">
                    <li><b>Tradovate Performance CSV</b> — execution-derived round trips, one Journal record each.</li>
                    <li><b>NinjaTrader Executions</b> — round trips this app rebuilds from your executions, one Journal record each, with how each execution’s identity is known (native ID seen in 2+ exports, a source fingerprint from one export, or reconciled by you) and the export whose Position column proves the trade flat to flat.</li>
                    <li><b>NinjaTrader Trades</b> — trades NinjaTrader reports itself: they stay in your Review, never synced as rebuilt round trips.</li>
                    <li><b>NinjaTrader Performance summary</b> — one total for a whole period: kept as an account summary, never split into Journal trades.</li>
                  </ul>
                  <p className="jsync__note">Saving a report on this device does not add anything to the cloud Journal — only the trades you write here are added.</p>
                </details>
                <details className="jsync__more">
                  <summary>What is added, and what is not</summary>
                  <p className="jsync__note">Each trade is added with what the CSV states: contract, direction, quantity, fill ids, average prices, times and gross. Fees, stop, R, notes and your setup tag are not in the CSV: you add them when you confirm each trade in the Journal (a stop, rules answer and setup you already typed in the Lab are filled in there, labelled, for you to check). Account is the label you gave the import (your destination, not broker-verified) — use a name, not your account number. For NinjaTrader the file’s own Account is kept apart as its last four characters and a short reference. Gross is from the prices; NinjaTrader’s per-fill commission stays in the Lab and is never applied to the record’s net. It counts in Insights › Discipline only after you confirm it in the Journal; Insights › Execution already includes it.</p>
                </details>

                {offer.length ? (
                  <fieldset className="jsync__group">
                    <legend>New trades ({selected.length} of {offer.length} selected)</legend>
                    <div className="jsync__selall">
                      <button type="button" className="jsync__link" onClick={() => { withdraw(); setExcluded(new Set()) }}>Select all</button>
                      <button type="button" className="jsync__link" onClick={() => { withdraw(); setExcluded(new Set(offer.map((c) => c.syncId))) }}>Select none</button>
                    </div>
                    {asking ? (
                      <div className="jsync__confirm" role="group" aria-label="Confirm the write" aria-describedby="jsync-confirm-q">
                        <p id="jsync-confirm-q"><b>Write {plural(asking.length, 'trade')} to your cloud Journal?</b> Each is created once and never changed by this sync.{ntIn(asking) ? ` ${ntIn(asking)} ${ntIn(asking) === 1 ? 'is a NinjaTrader trade' : 'are NinjaTrader trades'}: gross from the prices, no fees, with how each execution’s identity is known.` : ''}{sameDayIn(asking) ? ` ${sameDayIn(asking)} of them ${sameDayIn(asking) === 1 ? 'relies' : 'rely'} on your flat check (owner-confirmed, not broker-verified), and the record says so.` : ''} Your Lab history on this device is not changed either way.</p>
                        <div className="jsync__selall">
                          <button type="button" ref={confirmRef} className="primary jsync__go" onClick={add}>Write {plural(asking.length, 'trade')}</button>
                          <button type="button" className="jsync__link" onClick={cancel}>Cancel</button>
                        </div>
                      </div>
                    ) : (
                      <button type="button" ref={goRef} className="primary jsync__go" onClick={ask} disabled={!selected.length} aria-disabled={busy || undefined} aria-describedby="jsync-result">
                        {busy ? 'Adding…' : selected.length ? `Add ${plural(selected.length, 'trade')} to Journal` : 'Select trades to add'}
                      </button>
                    )}
                    <ul className="jsync__list">
                      {offer.map((c) => (
                        <li key={c.syncId}>
                          <label className="jsync__pick">
                            <input type="checkbox" checked={picked.has(c.syncId)} onChange={() => toggle(c.syncId)} aria-describedby={plan.lookAlikes[c.syncId] ? `jsync-la-${c.syncId}` : undefined} />
                            <TradeRow c={c} />
                          </label>
                          {plan.otherLabel[c.syncId] ? (
                            <p className="jsync__why" data-testid="jsync-otherlabel">
                              The Journal already holds a trade like this under {[...new Set(plan.otherLabel[c.syncId].map((e) => `“${e.accountLabel}”`))].join(', ')} (same contract, direction, size, prices and times). If that is the same account under another label, untick this trade; copy-traded accounts can legitimately share fills.
                            </p>
                          ) : null}
                          {plan.lookAlikes[c.syncId] ? (
                            <p className="jsync__why" id={`jsync-la-${c.syncId}`} data-testid="jsync-lookalike">
                              Looks like your manual trade{plan.lookAlikes[c.syncId].length === 1 ? '' : 's'} {plan.lookAlikes[c.syncId].map((m) => `${m.direction || ''} ${m.instrument || ''} entered ${m.manual && Number.isFinite(Date.parse(m.manual.entryTs)) ? when(Date.parse(m.manual.entryTs)) : '(time unknown)'}`.trim()).join(', ')}. It is added unconfirmed and not counted; in the Journal you say whether it is the same trade (your manual trade stays the record) or a different one.
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </fieldset>
                ) : null}

                <div id="jsync-result" ref={resultRef} tabIndex={-1} className="jsync__result" role="status" aria-live="polite">
                  {results ? <>
                    {[tally('created') ? `${tally('created')} added` : null, tally('present') ? `${tally('present')} already in the Journal` : null, tally('present-different') ? `${tally('present-different')} already in the Journal but reading differently` : null, failed.length ? `${failed.length} not confirmed` : null].filter(Boolean).join(' · ') || (results.length ? 'Nothing written.' : 'Nothing written — no trade is selected.')}
                    {failed.length ? ' — the connection may have dropped; a trade that is not confirmed may or may not have been written. Press Add again: a trade already written is found and not added twice.' : ''}
                  </> : null}
                </div>
                {results && results.length ? (
                  <ul className="jsync__results">
                    {results.map((x, i) => <li key={x.id || i}>{x.c ? tradeText(x.c) + ' · ' + when(x.c.exitMs) : 'sync'}: {RESULT_TEXT[x.status] || x.status}{x.error ? ` (${x.error})` : ''}</li>)}
                  </ul>
                ) : null}

                {checks.length ? (
                  <fieldset className="jsync__group jsync__flat" id="jsync-flat">
                    {/* the focus target is the legend's text, never the fieldset: a focusable container lost WebKit's first tap (2026-11-13) */}
                    <legend><span ref={flatRef} tabIndex={-1} className="jsync__flat-h">Flat check · same-day trades</span></legend>
                    <p className="jsync__note"><b>Tick only what is true.</b> Not sure? Leave it: these trades stay out of the Journal.</p>
                    <details className="jsync__more">
                      <summary>Why this check, and how to check</summary>
                      <p className="jsync__note"><b>Why:</b> a Performance CSV lists closed trades only and <b>does not record the date range it was exported for</b>. It cannot show a position already open when that range starts, or one still open when it ends — either would make these trades look complete when they are not.</p>
                      <ul className="jsync__how">
                        <li>Check the date range you chose for the Performance report in Tradovate.</li>
                        <li>Check Tradovate&apos;s Fills or Orders history around the times shown (the Positions screen shows only what is open now).</li>
                        <li>Tick only what is true. Not sure? Leave it: these trades stay out of the Journal, and are offered without this check once a later export also covers the trading days before and after them.</li>
                      </ul>
                    </details>
                    {checks.map((g) => {
                      // ask only what the trades still new in this group need (a recorded one needs nothing)
                      const mine = plan.new.filter((c) => c.check && c.check.key === g.key)
                      return (
                        // coverage is ONE stored fact per check: it is always stated for the group's whole period (both
                        // sides the group needs), so a Yes here means exactly what Review › Export boundaries shows
                        // (financial review M2); the start / end boxes stay those the new trades need
                        <FlatCheckGroup key={g.key} g={g} mine={mine} f={flat[g.key] || {}} needsStart={mine.some((c) => c.check.needsStart)} needsEnd={mine.some((c) => c.check.needsEnd)} coverageSides={{ start: Boolean(g.needsStart), end: Boolean(g.needsEnd) }}
                          onFact={(fact, on) => setFact(g.key, fact, on)} />
                      )
                    })}
                  </fieldset>
                ) : null}

{plan.conflicts.length ? (
                  <details className="jsync__group" open>
                    <summary>Conflicts to review ({plan.conflicts.length}) — nothing is written for these</summary>
                    <ul className="jsync__list">
                      {plan.conflicts.map(({ c, reason, entries: rel, watched }) => (
                        <li key={c.syncId + (watched ? ':w' : '')}><TradeRow c={c}><span className="jsync__why">{CONFLICT_TEXT[reason]} Records: {rel.map((e) => e.source === 'tradovate-csv' ? 'CSV round trip' : e.source === 'ninjatrader-csv' ? 'NinjaTrader CSV round trip' : e.source === 'tradovate-roundtrip' ? 'broker round trip' : e.source === 'manual-entry' ? 'manual trade' : 'journal record').join(', ')}.</span></TradeRow></li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                {plan.recorded.length ? (
                  <details className="jsync__group">
                    <summary>Already recorded ({plan.recorded.length})</summary>
                    <ul className="jsync__list">{plan.recorded.map(({ c, entry }) => <li key={c.syncId}><TradeRow c={c}><div className="jsync__why">In the Journal as a {entry.source === 'tradovate-roundtrip' ? 'broker round trip' : entry.source === 'ninjatrader-csv' ? 'NinjaTrader CSV round trip' : 'CSV round trip'}.</div></TradeRow></li>)}</ul>
                  </details>
                ) : null}
                {data.ineligible.length ? (
                  <details className="jsync__group">
                    <summary>Not eligible ({data.ineligible.length})</summary>
                    <ul className="jsync__list">{data.ineligible.map((x) => <li key={x.tripKey}>{tradeText(x)} · {when(x.exitMs)} — {INELIGIBLE_TEXT[x.reason] || x.reason}{x.disputedBy ? ` (${x.disputedBy})` : ''}</li>)}</ul>
                  </details>
                ) : null}
              </>
            )}
      <div className="jsync__actions">
        <button type="button" className="jsync__link" onClick={onOpenJournal}>Open Journal</button>
      </div>
    </section>
  )
}
