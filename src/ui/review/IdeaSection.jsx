// Trade Review Lab — Trade Idea Review. Suggestions are proposals; nothing counts as one idea until the owner
// confirms it. Confirm (all or only the ticked trades of a suggestion) / merge trades or ideas / split / move a trade
// to another idea / take one out / mark independent / dissolve, with an undo for the last grouping changes; the
// attempt-by-attempt breakdown, the idea summary (S7, ideaMetrics.js) and the user-entered annotations.
// Grouping never changes a trade: every attempt keeps its own result, and stays one trade for the Session Check.
//
// Every grouping action reports what it did in the Lab's live region (with a "Show I#" jump) and keeps
// keyboard focus on something that still exists. Typed annotations are drafts until you leave the field.

import { useEffect, useRef, useState } from 'react'
import {
  confirmIdea, mergeIntoIdea, splitIdea, markIndependent, dissolveIdea, annotateIdea, annotateTrip, ideaOfTrip, MAX_TEXT,
  mergeIdeas, moveAttempt, removeFromIdea, compatibleIdeas,
} from '../../review/ideas.js'
import { ideaStats } from '../../review/analytics.js'
import { ideaDetail } from '../../review/ideaMetrics.js'
import { fmtEtTime, fmtEtDateTime } from '../../review/time.js'
import { usd, mins, tone, num } from './format.js'
import { MISSING, plural, UNDO_NOTE } from './copy.js'
import { DraftInput, Help, NoteChips } from './fields.jsx'
import { ProvTag } from './DailySection.jsx'
import { IdeaDataNotices } from './ImportSection.jsx'
import { fmtAvgPrice } from '../priceFormat.js'

const TRI = [['', '—'], ['yes', 'yes'], ['no', 'no']]
const UNDO_DEPTH = 20

// "I3 · long from 13:10 · 2 trades" — enough to recognise an idea in a picker without opening it
const describeIdea = (decisions, tripsByKey) => (id) => {
  const i = decisions.ideas[id]
  const t = i && tripsByKey[i.tripKeys[0]]
  return t ? `${id} · ${t.direction.toLowerCase()} from ${fmtEtTime(t.entryMs).slice(0, 5)} · ${plural(i.tripKeys.length, 'trade')}` : id
}

// "Move to [I3 · long from 13:10 · 2 trades] [Move]": a select of the compatible ideas (same account, contract,
// direction) + a button. Renders nothing when there is no compatible idea, so an impossible choice is never offered.
const SUGG_SHOWN = 4 // suggestions shown before "Show all" (Concept C progressive disclosure)

function IdeaPicker({ lead, label, button, buttonLabel, ids, describe, onPick }) {
  const [v, setV] = useState('')
  if (!ids.length) return null
  const pick = ids.includes(v) ? v : ids[0]
  return (
    <span className="lab-pick">
      <span className="lab-pick__lead" aria-hidden="true">{lead}</span>
      <select aria-label={label} value={pick} onChange={(e) => setV(e.target.value)}>
        {ids.map((id) => <option key={id} value={id}>{describe(id)}</option>)}
      </select>
      <button type="button" className="lab-btn" aria-label={buttonLabel} onClick={() => onPick(pick)}>{button}</button>
    </span>
  )
}

// One line of idea-level figures (ideaMetrics.ideaDetail). Net is shown as withheld, with why.
function IdeaSummary({ x, reconciled, contract }) {
  if (!reconciled) return null
  return (
    <ul className="lab-idea__sum" aria-label={`Summary of ${x.id}`}>
      {x.sequenced ? <li>{plural(x.winningAttempts, 'winning attempt')}, {plural(x.losingAttempts, 'losing attempt')}{x.scratchAttempts ? `, ${x.scratchAttempts} flat` : ''}</li> : null}
      {x.sequenced && x.attempts > 1 ? <li>All losing attempts together <b className={tone(x.unsuccessfulCostCents)}>{usd(x.unsuccessfulCostCents)}</b> gross</li> : null}
      {x.elapsedMin != null ? <li>First entry to last exit {mins(x.elapsedMin)}</li> : null}
      <li>Net {MISSING.withheld}: fees are entered per day, not per trade</li>
      <li>Session Check: {plural(x.sessionCheckTrades, 'trade')}{x.sessionCheckTrades > 1 ? ' (each attempt counts)' : ''}</li>
      <li>Chart: open an attempt's Details and load a candle file of {contract || 'the exact contract'} there</li>
    </ul>
  )
}
const IDEA_FIELDS = ['thesis', 'setupTag', 'intendedTarget', 'referenceLevel', 'note']

const focusById = (id, opts) => {
  const el = document.getElementById(id)
  if (!el) return false
  if (opts?.scroll) el.scrollIntoView({ block: 'center' })
  el.focus({ preventScroll: !opts?.scroll })
  return true
}

function TriSelect({ label, value, onChange }) {
  return (
    <label className="sl-f">
      <span>{label}</span>
      <select aria-label={label} value={value || ''} onChange={(e) => onChange(e.target.value || null)}>
        {TRI.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </label>
  )
}

function TripNoteForm({ tripKey, note, apply, onDraft }) {
  const n = note || {}
  const [stop, setStop] = useState(n.plannedStop ?? '')
  const set = (patch) => apply((d) => annotateTrip(d, tripKey, patch))
  return (
    <div className="sl-form lab-note">
      <div className="sl-form__row">
        <label className="sl-f sl-f--wide"><span>Entry reason</span><DraftInput aria-label="Entry reason" maxLength={MAX_TEXT} value={n.entryReason || ''} onDraft={onDraft} onCommit={(v) => set({ entryReason: v })} /></label>
        <label className="sl-f">
          <span>Original planned stop (price)</span>
          <input aria-label="Planned stop" inputMode="decimal" value={stop} onChange={(e) => { setStop(e.target.value); onDraft() }} onBlur={() => { if (String(stop) !== String(n.plannedStop ?? '')) set({ plannedStop: stop }) }} placeholder={MISSING.notSupplied} />
        </label>
      </div>
      <div className="sl-form__row">
        <TriSelect label="Waited for confirmation" value={n.waitedForConfirmation} onChange={(v) => set({ waitedForConfirmation: v })} />
        <TriSelect label="Stop moved" value={n.stopMoved} onChange={(v) => set({ stopMoved: v })} />
        <TriSelect label="Re-entry planned" value={n.reentryPlanned} onChange={(v) => set({ reentryPlanned: v })} />
        <TriSelect label="Followed my rules" value={n.followedRules} onChange={(v) => set({ followedRules: v })} />
      </div>
      <div className="sl-form__row">
        <label className="sl-f sl-f--wide"><span>Screenshot reference (file name or link, not uploaded)</span><DraftInput aria-label="Screenshot reference" maxLength={MAX_TEXT} value={n.screenshotRef || ''} onDraft={onDraft} onCommit={(v) => set({ screenshotRef: v })} /></label>
        <label className="sl-f sl-f--wide"><span>Note</span><DraftInput aria-label="Attempt note" maxLength={MAX_TEXT} value={n.note || ''} onDraft={onDraft} onCommit={(v) => set({ note: v })} /></label>
      </div>
    </div>
  )
}

function IdeaCard({ stats, decisions, tripsByKey, act, apply, reconciled, onDraft, current, onShowTrade }) {
  const detail = ideaDetail(stats, tripsByKey)
  const mergeIds = compatibleIdeas(decisions, stats.idea.tripKeys, tripsByKey)
  const describe = describeIdea(decisions, tripsByKey)
  const [askDissolve, setAskDissolve] = useState(false)
  useEffect(() => { if (askDissolve) focusById(`lab-dissolve-keep-${stats.id}`) }, [askDissolve, stats.id]) // the safe choice first
  const [openNote, setOpenNote] = useState(null)
  const [showFields, setShowFields] = useState(false)
  const idea = stats.idea
  const setIdea = (patch) => apply((d) => annotateIdea(d, idea.id, patch))
  const filled = IDEA_FIELDS.filter((k) => idea[k]).length
  const fieldsId = `lab-idea-fields-${idea.id}`
  return (
    <div className={`sl-call lab-idea ${current ? 'lab-idea--current' : ''}`} id={`lab-idea-${idea.id}`} tabIndex={-1} aria-label={`Idea ${idea.id}`}>
      <div className="sl-call__head">
        <b>{idea.id}</b>
        <span className={`sl-dir sl-dir--${stats.direction}`}>{stats.direction}</span>
        <span>{stats.symbol} · {stats.tradingDay}</span>
        {stats.sequenceUnavailable
          ? <span>{stats.attemptCount} trade{stats.attemptCount === 1 ? '' : 's'} · attempt order unproven</span>
          : <span>{stats.attemptCount} attempt{stats.attemptCount === 1 ? '' : 's'}</span>}
        <Help k="attempts" label="Attempts" />
        {reconciled ? (
          <>
            <span className={tone(stats.grossCents)}>gross {usd(stats.grossCents)}</span>
            {stats.sequenceUnavailable ? <span className="lab-tag-prov" title={stats.sequenceUnavailable}>attempt figures unavailable</span> : null}
            {!stats.sequenceUnavailable && stats.attemptCount > 1 ? <span>losses before first win {stats.noWinner ? `${usd(stats.lossesBeforeFirstWinCents)} (no winner)` : usd(stats.lossesBeforeFirstWinCents)}</span> : null}
            {stats.finalRecovered != null ? <span>{stats.finalRecovered ? 'final attempt recovered earlier losses' : 'earlier losses not recovered'}</span> : null}
          </>
        ) : <span className="cal-n">idea figures withheld — not reconciled</span>}
        <span className="lab-actions sl-call__ts">
          <IdeaPicker lead="Merge with" label={`Merge ${idea.id} with idea`} button="Merge" buttonLabel={`Merge ${idea.id} with the chosen idea`} ids={mergeIds} describe={describe} onPick={(to) => act('mergeIdeas', idea.id, to)} />
          <button type="button" className="lab-btn" aria-label={`Dissolve ${idea.id}`} onClick={() => (filled ? setAskDissolve(true) : act('dissolve', idea.id))}>Dissolve</button>
        </span>
      </div>
      {askDissolve ? (
        // dissolving deletes the idea's own thesis and notes (trade notes stay) — asked here, never a browser dialog
        <div className="lab-notice lab-notice--warn lab-ask" role="group" aria-label={`Dissolve ${idea.id}?`}>
          <span>Dissolve {idea.id}? Its thesis and notes ({filled} filled) are deleted; each trade&apos;s own notes stay.</span>
          <button type="button" className="lab-btn" id={`lab-dissolve-yes-${idea.id}`} onClick={() => { setAskDissolve(false); act('dissolve', idea.id) }}>Dissolve and delete</button>
          <button type="button" className="lab-btn" id={`lab-dissolve-keep-${idea.id}`} onClick={() => { setAskDissolve(false); focusById(`lab-idea-${idea.id}`) }}>Keep {idea.id}</button>
        </div>
      ) : null}
      <IdeaSummary x={detail} reconciled={reconciled} contract={tripsByKey[stats.idea.tripKeys[0]]?.symbol} />
      {idea.thesis && !showFields ? <div className="lab-idea__thesis">“{idea.thesis}”</div> : null}
      <button type="button" className="lab-btn lab-idea__toggle" aria-expanded={showFields} aria-controls={fieldsId} onClick={() => setShowFields((v) => !v)}>
        {showFields ? 'Hide thesis & notes' : filled ? `Edit thesis & notes (${filled} filled)` : 'Add thesis & notes'}
      </button>
      {showFields ? (
        <div className="sl-form__row lab-idea__fields" id={fieldsId}>
          <label className="sl-f sl-f--wide"><span>Directional thesis</span><DraftInput aria-label={`Thesis ${idea.id}`} maxLength={MAX_TEXT} value={idea.thesis} onDraft={onDraft} onCommit={(v) => setIdea({ thesis: v })} placeholder="e.g. ES long toward previous RTH high" /></label>
          <label className="sl-f"><span>Setup tag</span><DraftInput aria-label={`Setup tag ${idea.id}`} maxLength={MAX_TEXT} value={idea.setupTag} onDraft={onDraft} onCommit={(v) => setIdea({ setupTag: v })} /></label>
          <label className="sl-f"><span>Intended target</span><DraftInput aria-label={`Target ${idea.id}`} maxLength={MAX_TEXT} value={idea.intendedTarget} onDraft={onDraft} onCommit={(v) => setIdea({ intendedTarget: v })} /></label>
          <label className="sl-f"><span>Reference level</span><DraftInput aria-label={`Reference level ${idea.id}`} maxLength={MAX_TEXT} value={idea.referenceLevel} onDraft={onDraft} onCommit={(v) => setIdea({ referenceLevel: v })} /></label>
          <label className="sl-f sl-f--wide"><span>Explanation</span><DraftInput aria-label={`Explanation ${idea.id}`} maxLength={MAX_TEXT} value={idea.note} onDraft={onDraft} onCommit={(v) => setIdea({ note: v })} /></label>
        </div>
      ) : null}
      {stats.attemptCount > 1 ? <div className="cal-sub">Independent: the trade becomes its own idea (a separate setup). Take out: it goes back to Unreviewed, undecided.</div> : null}
      <div className="cal-table-wrap">
        <table className="cal-table lab-table lab-cards" role="table">
          <thead role="rowgroup"><tr role="row"><th role="columnheader">Attempt</th><th role="columnheader">Entry (ET)</th><th role="columnheader">Exit</th><th role="columnheader">Qty</th><th role="columnheader">Avg entry</th><th role="columnheader">Gross</th><th role="columnheader">Idea running total</th><th role="columnheader">Since prev. exit</th><th role="columnheader">Planned risk</th><th role="columnheader">R <Help k="r" label="R" /></th><th role="columnheader"><span className="lab-vh">Actions</span></th></tr></thead>
          <tbody role="rowgroup">
            {stats.attempts.map((a, i) => {
              const t = tripsByKey[a.tripKey]
              const cum = stats.attempts.slice(0, i + 1).reduce((s, x) => s + x.grossCents, 0)
              return [
                <tr key={a.tripKey} role="row" className={t.provisional ? 'lab-row--prov' : ''}>
                  <td role="cell" className="cal-bucket lab-cell--title">{a.n != null ? `#${a.n}` : MISSING.none}{a.prevWasLoss ? <span className="cal-n"> after loss</span> : null}{t.provisional ? <> <ProvTag /></> : null}</td>
                  <td role="cell" data-label="Entry (ET)">{fmtEtDateTime(a.entryMs)}</td>
                  <td role="cell" data-label="Exit">{fmtEtTime(a.exitMs)}</td>
                  <td role="cell" data-label="Qty">{a.qty}</td>
                  <td role="cell" data-label="Avg entry">{fmtAvgPrice(t.symbol, t.entryAvg)}</td>
                  <td role="cell" data-label="Gross" className={tone(a.grossCents)}>{usd(a.grossCents)}</td>
                  <td role="cell" data-label="Idea running total" className={reconciled && !stats.sequenceUnavailable ? tone(cum) : ''}>{reconciled && !stats.sequenceUnavailable ? usd(cum) : MISSING.withheld}</td>
                  <td role="cell" data-label="Since prev. exit">{mins(a.gapMinFromPrev)}</td>
                  <td role="cell" data-label="Planned risk" title={a.stopIssue || ''}>{a.riskCents != null ? usd(a.riskCents, { sign: false }) : a.stopIssue ? '⚠ check stop' : MISSING.notSupplied}</td>
                  <td role="cell" data-label="R">{reconciled && a.r != null ? `${num(a.r)}R` : MISSING.none}</td>
                  <td role="cell" className="lab-actions lab-cell--wide">
                    {onShowTrade && t ? <button type="button" className="lab-btn" aria-haspopup="dialog" onClick={() => onShowTrade(a.tripKey)} aria-label={`Details: ${a.n != null ? `attempt ${a.n}` : `trade ${i + 1}`} of ${idea.id}`}>Details</button> : null}
                    <button type="button" className="lab-btn" aria-expanded={openNote === a.tripKey} onClick={() => setOpenNote(openNote === a.tripKey ? null : a.tripKey)}>{openNote === a.tripKey ? 'Close notes' : 'Notes'}</button>
                    {i > 0 ? <button type="button" className="lab-btn" onClick={() => act('split', idea.id, i, a)} aria-label={`Split ${idea.id} before ${a.n != null ? `attempt ${a.n}` : `trade ${i + 1}`}`}>Split here</button> : null}
                    {stats.attemptCount > 1 ? <button type="button" className="lab-btn" aria-label={`Independent: make ${a.n != null ? `attempt ${a.n}` : `trade ${i + 1}`} of ${idea.id} its own idea`} onClick={() => act('independent', idea.id, a.tripKey)}>Independent</button> : null}
                    {stats.attemptCount > 1 ? <button type="button" className="lab-btn" onClick={() => act('takeOut', idea.id, a.tripKey)} aria-label={`Take out ${a.n != null ? `attempt ${a.n}` : `trade ${i + 1}`} of ${idea.id}`}>Take out</button> : null}
                    <IdeaPicker lead="Move to" label={`Move ${a.n != null ? `attempt ${a.n}` : `trade ${i + 1}`} of ${idea.id} to idea`} button="Move" buttonLabel={`Move ${a.n != null ? `attempt ${a.n}` : `trade ${i + 1}`} of ${idea.id} to the chosen idea`} ids={compatibleIdeas(decisions, [a.tripKey], tripsByKey)} describe={describe} onPick={(to) => act('move', idea.id, a.tripKey, { to, what: a.n != null ? `attempt #${a.n}` : 'a trade' })} />
                  </td>
                </tr>,
                openNote === a.tripKey ? (
                  <tr key={a.tripKey + ':note'} role="row" className="lab-row--note"><td role="cell" colSpan={11} className="lab-cell--wide"><TripNoteForm tripKey={a.tripKey} note={decisions.tripNotes[a.tripKey]} apply={apply} onDraft={onDraft} /></td></tr>
                ) : null,
              ]
            })}
          </tbody>
        </table>
      </div>
      {stats.sequenceUnavailable ? (
        <div className="cal-sub">This idea {stats.sequenceUnavailable}. Its trades are listed in entry order for inspection only; it is left out of every attempt figure in Review findings. Risk and R are not computed for it.</div>
      ) : null}
      {!stats.sequenceUnavailable ? (
        <div className="cal-sub">
          {stats.attemptsWithPlannedStop < stats.attemptCount ? 'Planned risk and R appear only for attempts where you typed the original planned stop (under Notes). They are never inferred from the loss. ' : ''}
          What R means <Help k="r" label="R" />
        </div>
      ) : null}
    </div>
  )
}

export default function IdeaSection({ lab, state, dispatch, onDraft, currentIdea, onCurrentIdea, onShowTrade = null }) {
  const [allSugg, setAllSugg] = useState(false)
  const [selected, setSelected] = useState([])
  const [err, setErr] = useState('')
  const [unticked, setUnticked] = useState({}) // suggestion -> trades left out of it (not confirmed, stay unreviewed)
  const [undo, setUndo] = useState([]) // [{ before, after, text }] — grouping changes only, newest last
  const focusAfter = useRef(null)
  const { decisions } = state
  const { tripsByKey } = lab

  // after the render that follows an action, move focus to something that still exists
  useEffect(() => {
    const f = focusAfter.current
    focusAfter.current = null
    if (f) f()
  })

  // A grouping change can be undone while nothing else has changed the decisions since: the stack is usable only while
  // its newest entry is exactly what is on screen (a note typed since, a package or another change make it stale — it
  // is then dropped, never applied over newer work). IdeaSection remounts on a restore, which also clears it.
  const pushUndo = (after, text) => setUndo((u) => [...(u.length && u[u.length - 1].after === decisions ? u : []), { before: decisions, after, text }].slice(-UNDO_DEPTH))
  const lastUndo = undo.length && undo[undo.length - 1].after === decisions ? undo[undo.length - 1] : null
  // Undo restores the grouping, never an idea NUMBER: nextIdeaNo keeps the highest value reached, so an id once shown
  // (or saved) is never given to a different idea. The entry below then points at the object actually restored.
  const doUndo = () => {
    if (!lastUndo) return
    const restored = { ...lastUndo.before, nextIdeaNo: Math.max(lastUndo.before.nextIdeaNo, decisions.nextIdeaNo) }
    setUndo((u) => {
      const rest = u.slice(0, -1)
      if (rest.length) rest[rest.length - 1] = { ...rest[rest.length - 1], after: restored }
      return rest
    })
    setErr('')
    dispatch({ type: 'decisions', decisions: restored, feedback: { text: `Undone: ${lastUndo.text}.` } })
    focusAfter.current = () => focusById('lab-ideas-h')
  }

  // run a pure decisions op; show its error instead of applying. -> the new decisions, or null. undoText = a grouping
  // change (offered to Undo); annotations are not.
  const apply = (op, feedback, undoText) => {
    const r = op(decisions)
    if (r.error) { setErr(r.error); return null }
    setErr('')
    const fb = feedback ? feedback(r.decisions) : null
    if (undoText) pushUndo(r.decisions, typeof undoText === 'function' ? undoText(r.decisions) : undoText)
    dispatch({ type: 'decisions', decisions: r.decisions, feedback: fb })
    return r.decisions
  }
  const newIds = (after) => Object.keys(after.ideas).filter((k) => !decisions.ideas[k])
  const toggle = (k) => { setErr(''); setSelected((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k])) }

  // grouping actions inside an idea card
  const act = (kind, ideaId, arg, attempt) => {
    if (kind === 'split') {
      apply((d) => splitIdea(d, ideaId, arg), (after) => {
        const [id] = newIds(after)
        onCurrentIdea(ideaId)
        return { text: `Split ${ideaId}: the trades from ${attempt.n != null ? `attempt #${attempt.n}` : fmtEtTime(attempt.entryMs)} on are now idea ${id}.`, ideaId: id }
      }, `split ${ideaId}`)
      focusAfter.current = () => focusById(`lab-idea-${ideaId}`)
    } else if (kind === 'independent') {
      apply((d) => markIndependent(d, arg, tripsByKey), (after) => {
        const [id] = newIds(after)
        onCurrentIdea(ideaId)
        return { text: `That trade is now its own idea, ${id}. ${ideaId} keeps the rest.`, ideaId: id }
      }, `marked a trade of ${ideaId} independent`)
      focusAfter.current = () => focusById(`lab-idea-${ideaId}`) || focusById('lab-ideas-h')
    } else if (kind === 'takeOut') {
      apply((d) => removeFromIdea(d, arg), () => {
        onCurrentIdea(ideaId)
        return { text: `Took a trade out of ${ideaId}. It is back under Trades not grouped.`, ideaId }
      }, `took a trade out of ${ideaId}`)
      focusAfter.current = () => focusById(`lab-idea-${ideaId}`) || focusById('lab-ideas-h')
    } else if (kind === 'move') {
      const { to, what } = attempt
      const done = apply((d) => moveAttempt(d, arg, to, tripsByKey), (after) => {
        onCurrentIdea(to)
        return { text: `Moved ${what} of ${ideaId} to ${to}.${after.ideas[ideaId] ? '' : ` ${ideaId} had no other trade and was removed.`}`, ideaId: to }
      }, `moved ${what} of ${ideaId} to ${to}`)
      if (done) focusAfter.current = () => focusById(`lab-idea-${to}`) || focusById('lab-ideas-h')
    } else if (kind === 'mergeIdeas') {
      const done = apply((d) => mergeIdeas(d, [ideaId, arg], tripsByKey), (after) => {
        const kept = after.ideas[ideaId] ? ideaId : arg
        onCurrentIdea(kept)
        return { text: `Merged ${kept === ideaId ? arg : ideaId} into ${kept} (the idea that started first keeps its id).`, ideaId: kept }
      }, `merged ${ideaId} and ${arg}`)
      if (done) focusAfter.current = () => focusById(`lab-idea-${done.ideas[ideaId] ? ideaId : arg}`) || focusById('lab-ideas-h')
    } else if (kind === 'dissolve') {
      const n = decisions.ideas[ideaId]?.tripKeys.length ?? 0
      apply((d) => dissolveIdea(d, ideaId), () => ({ text: `Dissolved ${ideaId}. Its ${plural(n, 'trade')} ${n === 1 ? 'is' : 'are'} back under Trades not grouped.` }), `dissolved ${ideaId}`)
      focusAfter.current = () => focusById('lab-ideas-h')
    }
  }

  const unreviewed = lab.trips.filter((t) => !ideaOfTrip(decisions, t.tripKey))
  // V1.7 audit: with several account labels each row names its label (the rows are never combined, only listed)
  const multiAccount = new Set(lab.trips.map((t) => t.accountLabel)).size > 1
  const ideas = Object.values(decisions.ideas)
    .map((i) => ideaStats(i, tripsByKey, decisions.tripNotes))
    .filter((s) => s.attemptCount > 0)
    .sort((a, b) => a.attempts[0].entryMs - b.attempts[0].entryMs)

  // on a phone one confirmed idea shows at a time (CSS hides the others; all stay mounted, so drafts survive)
  const curIdx = Math.max(0, ideas.findIndex((x) => x.id === currentIdea))

  const suggKey = (s) => s.tripKeys.join(',')
  const tickedOf = (s) => s.tripKeys.filter((k) => !(unticked[suggKey(s)] || []).includes(k))
  const toggleTick = (s, k) => setErr('') || setUnticked((u) => {
    const cur = u[suggKey(s)] || []
    return { ...u, [suggKey(s)]: cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k] }
  })
  const confirmSuggestion = (s, ts, idx) => {
    const keys = tickedOf(s)
    const left = s.tripKeys.length - keys.length
    apply((d) => confirmIdea(d, keys, tripsByKey), (after) => {
      const [id] = newIds(after)
      onCurrentIdea(id)
      return { text: `Confirmed idea ${id}: ${plural(keys.length, 'trade')}, ${ts[0].direction.toLowerCase()} ${ts[0].symbol}, ${ts[0].entryTradingDay}.${left ? ` ${plural(left, 'unticked trade')} ${left === 1 ? 'stays' : 'stay'} unreviewed.` : ''}`, ideaId: id }
    }, (after) => `confirmed ${newIds(after)[0]}`)
    // stay in the suggestion list: focus the next suggestion (the list shrinks by one), else the section heading
    focusAfter.current = () => {
      const next = document.querySelectorAll('.lab-sugg .lab-sugg__confirm')[idx] || document.querySelectorAll('.lab-sugg .lab-sugg__confirm')[idx - 1]
      if (next) next.focus()
      else focusById('lab-ideas-h')
    }
  }

  const mergeSelected = () => {
    const done = apply((d) => mergeIntoIdea(d, selected, tripsByKey), (after) => {
      const [id] = newIds(after)
      onCurrentIdea(id)
      return { text: `Merged ${plural(selected.length, 'trade')} into idea ${id}.`, ideaId: id }
    }, (after) => `merged ${plural(selected.length, 'trade')} into ${newIds(after)[0]}`)
    if (done) { setSelected([]); focusAfter.current = () => focusById('lab-unrev-h') || focusById('lab-ideas-h') }
  }
  const independentSelected = () => {
    let d = decisions
    for (const k of selected) {
      const r = markIndependent(d, k, tripsByKey)
      if (r.error) return setErr(r.error)
      d = r.decisions
    }
    const ids = Object.keys(d.ideas).filter((k) => !decisions.ideas[k])
    if (ids.length) onCurrentIdea(ids[0])
    setErr('')
    setSelected([])
    pushUndo(d, `marked ${plural(ids.length, 'trade')} independent`)
    dispatch({ type: 'decisions', decisions: d, feedback: { text: `${plural(ids.length, 'trade')} ${ids.length === 1 ? 'is' : 'are'} now ${ids.length === 1 ? 'its own idea' : 'separate ideas'}: ${ids.join(', ')}.`, ideaId: ids[0] } })
    focusAfter.current = () => focusById('lab-unrev-h') || focusById('lab-ideas-h')
  }

  const addSelectedTo = (to) => {
    let d = decisions
    for (const k of selected) {
      const r = moveAttempt(d, k, to, tripsByKey)
      if (r.error) return setErr(r.error)
      d = r.decisions
    }
    const n = selected.length
    setErr('')
    setSelected([])
    onCurrentIdea(to)
    pushUndo(d, `added ${plural(n, 'trade')} to ${to}`)
    dispatch({ type: 'decisions', decisions: d, feedback: { text: `Added ${plural(n, 'trade')} to ${to}.`, ideaId: to } })
    focusAfter.current = () => focusById('lab-unrev-h') || focusById(`lab-idea-${to}`)
  }
  const addTargets = selected.length ? compatibleIdeas(decisions, selected, tripsByKey) : []

  // V1.3 — the two review steps the owner repeats most, as ONE explicit action each (one Undo each). Every suggestion is
  // confirmed with exactly the trades still ticked in it (an unticked trade stays unreviewed, as with its own button);
  // "the rest are their own ideas" applies only to the unreviewed trades shown, never to a provisional one.
  const confirmAllSuggestions = () => {
    let d = decisions
    let n = 0, trades = 0
    for (const sg of lab.suggestions) {
      const keys = tickedOf(sg)
      if (!keys.length) continue
      const r = confirmIdea(d, keys, tripsByKey)
      if (r.error) return setErr(r.error)
      d = r.decisions; n++; trades += keys.length
    }
    if (!n) return
    const ids = Object.keys(d.ideas).filter((k) => !decisions.ideas[k])
    setErr('')
    pushUndo(d, `confirmed ${plural(n, 'suggested idea')}`)
    dispatch({ type: 'decisions', decisions: d, feedback: { text: `Confirmed ${plural(n, 'suggested idea')} (${plural(trades, 'trade')}): ${ids.join(', ')}.`, ideaId: ids[0] } })
    if (ids.length) onCurrentIdea(ids[0])
    focusAfter.current = () => focusById('lab-unrev-h') || focusById('lab-ideas-h')
  }
  const restOwn = unreviewed.filter((t) => !t.provisional)
  const allOwnIdeas = () => {
    let d = decisions
    for (const t of restOwn) {
      const r = markIndependent(d, t.tripKey, tripsByKey)
      if (r.error) return setErr(r.error)
      d = r.decisions
    }
    const ids = Object.keys(d.ideas).filter((k) => !decisions.ideas[k])
    if (!ids.length) return
    setErr('')
    setSelected([])
    pushUndo(d, `made ${plural(ids.length, 'trade')} their own ideas`)
    dispatch({ type: 'decisions', decisions: d, feedback: { text: `${plural(ids.length, 'trade')} ${ids.length === 1 ? 'is' : 'are'} now ${ids.length === 1 ? 'its own idea' : 'their own ideas'}.`, ideaId: ids[0] } })
    focusAfter.current = () => focusById('lab-ideas-h')
  }

  return (
    <div className="lab-section" id="lab-ideas">
      <IdeaDataNotices lab={lab} />
      <h3 className="sl-h3" id="lab-ideas-h" tabIndex={-1}>Trade setups <span className="cal-n">optional · {plural(ideas.length, 'confirmed setup')}</span> <Help k="idea" label="Trade setup" /></h3>
      {/* V1.7: optional context, never a backlog — results, patterns, notes and imports never need it */}
      <div className="reads-hint lab-setup-def">
        <p className="lab-setup-def__lead">Optional. Group entries only if you want to see how one setup did across several attempts — your results, patterns, notes and imports never need it.</p>
        <dl className="lab-setup-def__terms">
          <div><dt>Round trip</dt><dd>one trade from flat to flat, rebuilt from your CSV.</dd></div>
          <div><dt>Attempt</dt><dd>each round trip you took at the same setup.</dd></div>
          <div><dt>Setup</dt><dd>the one idea behind those attempts — only you know it; the CSV does not.</dd></div>
          <div><dt>Confirmed group</dt><dd>attempts you said belong to one setup (kept as a “trade idea” in figures and backups).</dd></div>
        </dl>
        <p className="lab-setup-def__rules">The Lab only <b>suggests</b> groups (same account, contract, direction and trading day, each re-entry within 30 min of the previous exit); <b>nothing is grouped until you confirm it</b>. Your imported records are never changed, and every attempt still counts as one trade in the Session Check.</p>
      </div>
      {err ? <div className="lab-notice lab-notice--error" role="alert">{err[0].toUpperCase() + err.slice(1)}.</div> : null}
      {lastUndo ? (
        <div className="lab-actions lab-actions--bar">
          <button type="button" className="lab-btn" onClick={doUndo} aria-describedby="lab-undo-note">Undo: {lastUndo.text}</button>
          <span className="cal-sub" id="lab-undo-note">{UNDO_NOTE}</span>
        </div>
      ) : null}

      {lab.suggestions.length ? (
        <>
          <h3 className="sl-h3" id="lab-sugg-h">Suggested groups <span className="cal-n">not confirmed</span></h3>
          <div className="cal-sub">Untick any trade you are unsure about or that was a separate setup. Unticked trades stay unreviewed.</div>
          {lab.suggestions.length > 1 ? (
            <div className="lab-actions lab-actions--bar">
              {lab.suggestions.length > SUGG_SHOWN && !allSugg ? (
                // never confirm groups the trader has not seen: show them first (financial review M1)
                <button key="reveal-sugg" type="button" className="lab-btn" data-testid="lab-confirm-all-sugg" aria-expanded={false} onClick={() => setAllSugg(true)}>
                  Show all {lab.suggestions.length} suggestions to confirm them together
                </button>
              ) : <button key="confirm-all-sugg" type="button" className="lab-btn" data-testid="lab-confirm-all-sugg" onClick={confirmAllSuggestions} disabled={!lab.suggestions.some((sg) => tickedOf(sg).length)}>
                {(() => { const k = lab.suggestions.filter((sg) => tickedOf(sg).length).length; return k === lab.suggestions.length ? `Confirm all ${k} suggestions as shown` : `Confirm ${k} of ${lab.suggestions.length} suggestions as shown (${lab.suggestions.length - k} with no ticked trade)` })()}
              </button>}
              <span className="cal-sub">Each with the trades still ticked in it — one Undo reverses them all.</span>
            </div>
          ) : null}
          <div className="sl-list">
            {lab.suggestions.map((s, idx) => {
              // Concept C progressive disclosure: the first SUGG_SHOWN suggestions, the rest on request (confirm-all covers every one)
              if (idx >= SUGG_SHOWN && !allSugg) return null
              const ts = s.tripKeys.map((k) => tripsByKey[k])
              return (
                <div key={s.tripKeys.join(',')} className="sl-call sl-call--open lab-sugg">
                  <div className="sl-call__head">
                    <span className={`sl-dir sl-dir--${ts[0].direction}`}>{ts[0].direction}</span>
                    <span>{ts[0].symbol} · {ts[0].entryTradingDay} · {ts.length} trades</span>
                    <span className="cal-n">{s.reason}</span>
                  </div>
                  <div className="lab-sugg__trips" role="group" aria-label="Trades in this suggestion — unticked trades stay unreviewed">
                    {ts.map((t, i) => (
                      <label key={t.tripKey} className="sl-tagchip lab-select lab-sugg__trip">
                        <input type="checkbox" checked={tickedOf(s).includes(t.tripKey)} onChange={() => toggleTick(s, t.tripKey)} aria-label={`Include ${fmtEtTime(t.entryMs)} ${usd(t.grossCents)}`} />
                        <span aria-hidden="true">{fmtEtTime(t.entryMs)} <b className={tone(t.grossCents)}>{usd(t.grossCents)}</b>{i && !t.provisional && !ts[i - 1].provisional ? <span className="cal-n"> · +{mins(s.gapsMin[i - 1])}</span> : null}</span>
                        {t.provisional ? <> <ProvTag /></> : null}
                      </label>
                    ))}
                  </div>
                  <button type="button" className="lab-btn lab-sugg__confirm" disabled={!tickedOf(s).length} onClick={() => confirmSuggestion(s, ts, idx)}>
                    {tickedOf(s).length === ts.length ? 'Same setup' : `Same setup: ${tickedOf(s).length} of ${ts.length}`}
                  </button>
                </div>
              )
            })}
          </div>
          {lab.suggestions.length > SUGG_SHOWN ? (
            <button type="button" className="lab-btn lab-sugg__more" aria-expanded={allSugg} onClick={() => setAllSugg((v) => !v)}>
              {allSugg ? 'Show fewer suggestions' : `Show all ${lab.suggestions.length} suggestions`}
            </button>
          ) : null}
        </>
      ) : null}

      {unreviewed.length ? (
        <>
          <h3 className="sl-h3" id="lab-unrev-h" tabIndex={-1}>Trades not grouped <span className="cal-n">nothing to do unless you want to</span></h3>
          <div className="lab-actions lab-actions--bar">
            <button type="button" className="lab-btn" disabled={selected.length < 2} onClick={mergeSelected}>Group selected as one setup</button>
            <button type="button" className="lab-btn" disabled={!selected.length} onClick={independentSelected}>Mark selected as separate setups</button>
            <IdeaPicker lead="Add to" label="Add the selected trades to idea" button="Add to idea" buttonLabel="Add to idea: the selected trades" ids={addTargets} describe={describeIdea(decisions, tripsByKey)} onPick={addSelectedTo} />
            <span className="cal-n" aria-live="polite">{selected.length} selected</span>
          </div>
          {restOwn.length && !lab.suggestions.length ? (
            <div className="lab-actions lab-actions--bar">
              <button type="button" className="lab-btn" data-testid="lab-all-own" onClick={allOwnIdeas}>Each remaining trade is its own setup ({restOwn.length})</button>
              <span className="cal-sub">For the trades below that were not re-entries — one Undo reverses it. Provisional trades stay unreviewed.</span>
            </div>
          ) : null}
          <div className="cal-table-wrap">
            <table className="cal-table lab-table lab-cards" role="table">
              <thead role="rowgroup"><tr role="row"><th role="columnheader">Trade (entry, ET)</th><th role="columnheader">Trading day</th><th role="columnheader">Contract</th><th role="columnheader">Side</th><th role="columnheader">Qty</th><th role="columnheader">Gross</th><th role="columnheader">Notes</th></tr></thead>
              <tbody role="rowgroup">
                {unreviewed.map((t) => (
                  <tr key={t.tripKey} role="row" className={`${t.provisional ? 'lab-row--prov' : ''} ${selected.includes(t.tripKey) ? 'lab-row--sel' : ''}`}>
                    <td role="cell" className="cal-bucket lab-cell--title">
                      <label className="lab-select">
                        <input type="checkbox" aria-label={`Select trade ${fmtEtDateTime(t.entryMs)}${multiAccount ? `, ${t.accountLabel}` : ''}`} checked={selected.includes(t.tripKey)} onChange={() => toggle(t.tripKey)} />
                        <span aria-hidden="true">{fmtEtDateTime(t.entryMs)}</span>
                        {multiAccount ? <span className="cal-n lab-row-acct">{t.accountLabel}</span> : null}
                      </label>
                    </td>
                    <td role="cell" data-label="Trading day">{t.tradingDay}</td>
                    <td role="cell" data-label="Contract">{t.symbol}</td>
                    <td role="cell" data-label="Side"><span className={`sl-dir sl-dir--${t.direction}`}>{t.direction}</span></td>
                    <td role="cell" data-label="Qty">{t.qty}</td>
                    <td role="cell" data-label="Gross" className={tone(t.grossCents)}>{usd(t.grossCents)}</td>
                    <td role="cell" data-label="Notes" className="lab-notes lab-cell--wide">{t.provisional ? <ProvTag /> : null} <NoteChips notes={[...t.flags.filter((f) => !(t.provisional && /^same-second fills on opposite sides/.test(f))), ...t.notes]} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {ideas.length ? (
        <>
          <h3 className="sl-h3" id="lab-confirmed-h">Confirmed setups <span className="cal-n">{ideas.length}</span></h3>
          {ideas.length > 1 ? (
            <div className="lab-pager" role="group" aria-label="Show one confirmed idea">
              <button type="button" className="lab-btn" disabled={curIdx <= 0} onClick={() => onCurrentIdea(ideas[curIdx - 1].id)}>Previous idea</button>
              <span className="lab-pager__pos" aria-live="polite">Idea {curIdx + 1} of {ideas.length} · {ideas[curIdx].id}</span>
              <button type="button" className="lab-btn" disabled={curIdx >= ideas.length - 1} onClick={() => onCurrentIdea(ideas[curIdx + 1].id)}>Next idea</button>
            </div>
          ) : null}
          <div className="sl-list">
            {ideas.map((s, i) => <IdeaCard key={s.id} stats={s} decisions={decisions} tripsByKey={tripsByKey} act={act} apply={apply} onDraft={onDraft} current={i === curIdx} onShowTrade={onShowTrade} reconciled={lab.recon.ok && !lab.inconsistent.some((x) => x.id === s.id)} />)}
          </div>
        </>
      ) : null}
    </div>
  )
}
