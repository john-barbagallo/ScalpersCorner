// V1.8 Local data resilience — More › Accounts & backup:
//   * BackupOverview: what is saved where (this browser vs the cloud), what each download holds, and what to do before
//     clearing this site's data or changing device. Words only: it reads no record of its own.
//   * DailyNotesBackup: the daily notes + Journal sync flat-check answers kept only in this browser
//     (backup/deviceNotes.js) — download them as one verified file, and restore one with a preview first. A restore
//     adds what is missing and never changes or removes a note already on this device; replacing a differing note is a
//     separate, explicit choice that names exactly those notes. Nothing is uploaded.

import { useEffect, useRef, useState } from 'react'
import { prepareDeviceNotes, parseDeviceNotes, planNotesRestore, applyNotesRestore, replaceDifferingNotes, deviceNotesFilename, notesSummary, disciplineSummary, restoreIsNoop } from '../backup/deviceNotes.js'
import { NOTES_MAX } from '../journal/dayNoteStore.js'
import { INTEL_RULES } from '../intel/intelConfig.js'
import { readFileText } from './review/ImportSection.jsx'
import { downloadText } from '../export/download.js'
import { AUDIT_KEEP_DAYS } from '../session/limitAudit.js'
import { useSyncedHistory } from './review/syncedHistory.js'

/* global __APP_COMMIT__ */
const APP_COMMIT = typeof __APP_COMMIT__ !== 'undefined' ? __APP_COMMIT__ : 'unknown'

const plural = (n, w, many = `${w}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? w : many}`
const fmtWhen = (ms) => { try { return new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) } catch { return '' } }
const fmtDay = (d) => { try { return new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) } catch { return d } }
const span = (a) => (a.firstDay === a.lastDay ? fmtDay(a.firstDay) : `${fmtDay(a.firstDay)} → ${fmtDay(a.lastDay)}`)

export function BackupOverview({ notesCount = 0, disciplineCount = 0, cloud = true }) {
  const synced = useSyncedHistory() // the current history's
  return (
    <section className="panel bk-panel bk-where" aria-labelledby="bk-where-h">
      <h2 id="bk-where-h" tabIndex={-1}>What is saved where</h2>
      <ul className="bk-where__list">
        <li className="bk-where__item">
          <b className="bk-where__t">Trade history</b>
          <span className="bk-where__loc">{synced ? 'This browser on this device — cloud sync is set up for your current history, which is also sent to your cloud copy while it runs' : 'This browser on this device'}</span>
          <span>Your imported CSV trades, import records, trade setups, trade notes, daily fees and broker summaries — one history per account.</span>
          <span className="ah-muted">Back up: <b>Download backup</b> on an account, or <b>Download all histories</b>.</span>
        </li>
        <li className="bk-where__item">
          <b className="bk-where__t">Daily notes &amp; discipline</b>
          <span className="bk-where__loc">This browser on this device</span>
          <span>Your note and plan answer for each trading day{notesCount ? ` (${plural(notesCount, 'note')} now)` : ''}, your discipline records — reflections, commitments and self-assessments{disciplineCount ? ` (${plural(disciplineCount, 'record')} now)` : ''} — your Journal sync flat-check answers and your Trading Intelligence readiness &amp; market observations. {synced ? 'None of them are in the history files; only the flat-check answers of your current history sync to its cloud copy.' : 'None of them are in the history files or the cloud.'}</span>
          <span className="ah-muted">Back up: <b>Download daily notes &amp; discipline</b>.</span>
        </li>
        {cloud ? (
          <li className="bk-where__item">
            <b className="bk-where__t">Cloud Journal</b>
            <span className="bk-where__loc">The cloud, with your sign-in — on any device</span>
            <span>Trades you added to the Journal and what you filled in for them, Shadow Ledger calls, saved broker fills and session declarations.</span>
            <span className="ah-muted">Your own copy: <b>Export cloud records</b>.</span>
          </li>
        ) : null}
      </ul>
      <p className="ah-muted bk-where__before">Today’s Session Check entries and the remembered balance and ATR are also kept only on this device. They are not in any download — they last one trading day and are entered again.</p>
      <p className="bk-where__before"><b>Before clearing this site’s data, or moving to another browser or device:</b> use Download all histories and Download daily notes &amp; discipline, and keep both files somewhere other than this computer. {synced ? 'Cloud sync sends your current history only: your daily notes and discipline records are not sent anywhere.' : 'This browser’s copies are not sent anywhere.'}</p>
    </section>
  )
}

// dayNotes / flatChecks: this device's notes as the app holds them. onRestore({ dayNotes, flatChecks }) saves the result
// on this device -> { ok, flatSaved?, message? }. saveFailed: the device refused the last note write.
// readNow(): the notes as stored right now (another tab may have saved since the last render) — restores plan on these
// observations: this device's readiness & market observation log ({ obs, invalid }, intel/observationLog.js); scope: the
// signed-in user's (the file records whose they are; another user's are never restored)
// What the file's readiness observations would do (intel/observationBackup.js planObservations): one line, in words
// (accessibility review 2026-11-18: plain words, "Not added:" said in text, never colour alone)
export const TODAY_HELD = (n) => `${plural(n, 'reading')} from today ${n === 1 ? 'was' : 'were'} not added — today's readings belong to the Session Check on the device where you entered them. Restore this file again after 6 pm ET (when the trading day ends) to add them.`
function ObsPlan({ plan: o, words }) {
  if (!o || o.status === 'none') return null
  if (o.status === 'other-user') return <li data-testid="bk-plan-obs" className="ah-bad">Not added: the readiness &amp; market observations in this file belong to <b>another sign-in</b>.</li>
  if (o.status === 'local-unreadable') return <li data-testid="bk-plan-obs" className="ah-bad">Not added: the readiness &amp; market observations on this device cannot be read, so nothing is written over them.</li>
  const extra = [
    o.same ? `${plural(o.same, 'observation')} already here, the same` : '',
    o.conflicts.length ? `${plural(o.conflicts.length, 'observation')} in the file ${o.conflicts.length === 1 ? 'is' : 'are'} for a reading and day this device already has its own readings for — ${o.conflicts.length === 1 ? 'it is' : 'they are'} not mixed in, and yours are kept` : '',
    o.today ? TODAY_HELD(o.today) : '',
    o.tooOld ? `${plural(o.tooOld, 'observation')} older than this device keeps (about 13 months) ${o.tooOld === 1 ? 'was' : 'were'} not added` : '',
  ].filter(Boolean)
  return (
    <li data-testid="bk-plan-obs">
      {o.overCap ? <span className="ah-bad">Not added: this device keeps at most {INTEL_RULES.LOG_MAX.toLocaleString('en-US')} readiness &amp; market observations, and adding these would go over.</span>
        : <><b>{words(o.add.length)}</b> will be added{o.days ? ` (trade dates ${o.days.first} to ${o.days.last}${o.evaluations ? `, ${plural(o.evaluations, 'evaluation')}` : ''})` : ''}. Each keeps the time, account and evaluation it was entered with.</>}
      {extra.length ? ` ${extra.map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join('. ')}.` : ''}
      {o.unlinked && !o.overCap ? <span className="ah-muted"> {o.unlinked} of these came from an account whose trade history is not loaded in this browser. They are still added, but Trading Intelligence shows them only once that account&apos;s history is restored here.</span> : null}
    </li>
  )
}
// "a, b and c" (two items: "a and b", as before)
const listJoin = (xs) => (xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

// Execution Intelligence V1: what the file's trade plans would do (execution/planStore.js planPlansRestore)
function PlansPlan({ plan: o }) {
  if (!o || o.status === 'none') return null
  if (o.status === 'other-user') return <li data-testid="bk-plan-plans" className="ah-bad">Not added: the trade plans in this file belong to <b>another sign-in</b>.</li>
  if (o.status === 'local-unreadable') return <li data-testid="bk-plan-plans" className="ah-bad">Not added: the trade plans on this device cannot be read, so nothing is written over them.</li>
  if (o.overCap) return <li data-testid="bk-plan-plans" className="ah-bad">Not added: this device would then hold more trade plans than it keeps.</li>
  const extra = [
    o.same ? `${plural(o.same, 'plan')} already here, the same` : '',
    o.kept.length ? `${plural(o.kept.length, 'plan')} in the file ${o.kept.length === 1 ? 'differs' : 'differ'} from this device's — yours ${o.kept.length === 1 ? 'is' : 'are'} kept` : '',
    o.unattached.length ? `${plural(o.unattached.length, 'plan')} attached in the file to a trade that already has a plan here ${o.unattached.length === 1 ? 'comes' : 'come'} in unattached` : '',
  ].filter(Boolean)
  return <li data-testid="bk-plan-plans"><b>{plural(o.add.length, 'trade plan')}</b> will be added, each with its original time and history{extra.length ? `. ${extra.map((x) => x[0].toUpperCase() + x.slice(1)).join('. ')}` : ''}.</li>
}

// Discipline Guard V1: what the file's rule versions and pauses would do (guard/guardStore.js planGuardRestore)
function GuardPlan({ plan: o }) {
  if (!o || o.status === 'none') return null
  if (o.status === 'other-user') return <li data-testid="bk-plan-guard" className="ah-bad">Not added: the discipline guard records in this file belong to <b>another sign-in</b>.</li>
  if (o.status === 'local-unreadable') return <li data-testid="bk-plan-guard" className="ah-bad">Not added: the discipline guard records on this device cannot be read, so nothing is written over them.</li>
  if (o.overCap) return <li data-testid="bk-plan-guard" className="ah-bad">Not added: this device would then hold more discipline guard records than it keeps.</li>
  const n = o.addV.length + o.addP.length
  const extra = [o.same ? `${plural(o.same, 'record')} already here, the same` : '', o.kept.length ? `${plural(o.kept.length, 'record')} in the file ${o.kept.length === 1 ? 'differs' : 'differ'} from this device's — yours ${o.kept.length === 1 ? 'is' : 'are'} kept` : ''].filter(Boolean)
  return <li data-testid="bk-plan-guard"><b>{plural(n, 'discipline guard record')}</b> ({plural(o.addV.length, 'rule version')}, {plural(o.addP.length, 'pause')}) will be added with their original times; nothing on this device is changed{extra.length ? `. ${extra.map((x) => x[0].toUpperCase() + x.slice(1)).join('. ')}` : ''}.</li>
}

// Weekly Review V1: what the file's Session Check limit history would do (session/limitAudit.js planAuditRestore)
function LimitPlan({ plan: o }) {
  if (!o || o.status === 'none') return null
  if (o.status === 'other-user') return <li data-testid="bk-plan-limit" className="ah-bad">Not added: the limit history in this file belongs to <b>another sign-in</b>.</li>
  if (o.status === 'local-unreadable') return <li data-testid="bk-plan-limit" className="ah-bad">Not added: the limit history on this device cannot be read, so nothing is written over it.</li>
  if (o.overCap) return <li data-testid="bk-plan-limit" className="ah-bad">Not added: this device would then hold more limit history than it keeps.</li>
  const extra = [o.same ? `${plural(o.same, 'record')} already here` : '', o.today ? `${plural(o.today, 'record')} for today or later ${o.today === 1 ? 'is' : 'are'} not added — today’s limits are decided on this device only` : '', o.tooOld ? `${plural(o.tooOld, 'record')} older than the ${AUDIT_KEEP_DAYS} days this device keeps ${o.tooOld === 1 ? 'is' : 'are'} not added` : ''].filter(Boolean)
  return <li data-testid="bk-plan-limit"><b>{plural(o.add.length, 'limit history record')}</b> (limits reached, undone or corrected, with your notes) will be added with their original times; nothing on this device is changed{extra.length ? `. ${extra.map((x) => x[0].toUpperCase() + x.slice(1)).join('. ')}` : ''}.</li>
}

// Trading Intelligence V1: what the file's adopted findings would do (intel/findingStore.js planAdoptRestore)
function AdoptPlan({ plan: o }) {
  if (!o || o.status === 'none') return null
  if (o.status === 'other-user') return <li data-testid="bk-plan-adopt" className="ah-bad">Not added: the adopted findings in this file belong to <b>another sign-in</b>.</li>
  if (o.status === 'local-unreadable') return <li data-testid="bk-plan-adopt" className="ah-bad">Not added: the adopted findings on this device cannot be read, so nothing is written over them.</li>
  if (o.overCap) return <li data-testid="bk-plan-adopt" className="ah-bad">Not added: this device would then hold more adopted findings than it keeps.</li>
  const extra = [o.same ? `${plural(o.same, 'adopted finding')} already here, the same` : '', o.kept.length ? `${plural(o.kept.length, 'adopted finding')} in the file ${o.kept.length === 1 ? 'differs' : 'differ'} from this device's — yours ${o.kept.length === 1 ? 'is' : 'are'} kept` : ''].filter(Boolean)
  return <li data-testid="bk-plan-adopt"><b>{plural(o.add.length, 'adopted finding')}</b> will be added with their original evidence and times; nothing on this device is changed{extra.length ? `. ${extra.map((x) => x[0].toUpperCase() + x.slice(1)).join('. ')}` : ''}.</li>
}

// readTarget(): the records a RESTORE writes to, as stored right now (Weekly Review V1 evidence fix: in workspace mode the
// download holds the open evaluation's notes but a restore is written to the unassigned keys — the merge must be planned on
// the unassigned records, or it would overwrite them with the evaluation's). Defaults to readNow (they are the same keys
// outside workspace mode).
// The Daily notes & discipline file from this device's records (as read from storage) — one builder for the backup panel and
// the erase dialog's "download first" (Weekly Review V1), so both offer exactly the same verified file.
// fresh: { dayNotes, flatChecks, discipline, observations?, tradePlans?, guard?, adoptions?, limitHistory? } (each section
// { …, invalid } as read; an unreadable one is left out and reported by the caller) -> prepareDeviceNotes result
export function notesFileOf(fresh, scope, createdAt) {
  const ok = (x) => x && !x.invalid && scope
  return prepareDeviceNotes({
    dayNotes: fresh.dayNotes, flatChecks: fresh.flatChecks, discipline: fresh.discipline,
    observations: ok(fresh.observations) ? { obs: fresh.observations.obs, owner: scope } : null,
    tradePlans: ok(fresh.tradePlans) ? { plans: fresh.tradePlans.plans, owner: scope } : null,
    guard: ok(fresh.guard) ? { versions: fresh.guard.versions, pauses: fresh.guard.pauses, owner: scope } : null,
    adoptions: ok(fresh.adoptions) ? { items: fresh.adoptions.items, owner: scope } : null,
    limitHistory: ok(fresh.limitHistory) ? { events: fresh.limitHistory.events, owner: scope } : null,
  }, { createdAt, commit: APP_COMMIT })
}
export { deviceNotesFilename }

export function DailyNotesBackup({ dayNotes, flatChecks, discipline = null, observations = null, tradePlans = null, guard = null, adoptions = null, limitHistory = null, scope = null, onRestore, readNow = null, readTarget = null, saveFailed = false }) {
  const [msg, setMsg] = useState(null) // { level, text }
  const [pending, setPending] = useState(null) // { fileName, parsed, plan }
  const [after, setAfter] = useState(null) // { differ: [...], parsed, confirm: bool }
  const latest = useRef({ dayNotes, flatChecks, discipline })
  latest.current = { dayNotes, flatChecks, discipline }
  const obsN = observations && !observations.invalid ? observations.obs.length : 0
  const plansN = tradePlans && !tradePlans.invalid ? tradePlans.plans.length : 0
  const guardN = guard && !guard.invalid ? guard.versions.length + guard.pauses.length : 0
  const adoptN = adoptions && !adoptions.invalid ? adoptions.items.length : 0
  const limitN = limitHistory && !limitHistory.invalid ? limitHistory.events.length : 0
  const obsWords = (n) => plural(n, 'readiness & market observation')
  const now = () => (readNow ? readNow() : latest.current)
  const target = () => (readTarget ? readTarget() : now())
  const msgRef = useRef(null)
  const askRef = useRef(null)
  const fileRef = useRef(null)
  const sum = notesSummary(dayNotes)
  const flatN = Object.keys(flatChecks || {}).length
  const ds = disciplineSummary(discipline)
  const discN = ds.commitments + ds.reflections + ds.assessments
  const discWords = (c) => [c.commitments ? plural(c.commitments, 'commitment') : '', c.reflections ? plural(c.reflections, 'reflection') : '', c.assessments ? plural(c.assessments, 'self-assessment') : ''].filter(Boolean).join(', ')
  // one focus target at a time: an open question (it holds the next step) wins over the message above it
  useEffect(() => { if (pending || after) { if (askRef.current) askRef.current.focus() } else if (msg && msgRef.current) msgRef.current.focus() }, [msg, pending, after])

  const download = () => {
    setPending(null); setAfter(null)
    const now = new Date().toISOString()
    const fresh = readNow ? readNow() : null
    const obsNow = fresh ? fresh.observations : observations
    const plansNow = fresh && fresh.tradePlans ? fresh.tradePlans : tradePlans
    const guardNow = fresh && fresh.guard ? fresh.guard : guard
    const adoptNow = fresh && fresh.adoptions ? fresh.adoptions : adoptions
    const limitNow = fresh && fresh.limitHistory ? fresh.limitHistory : limitHistory
    const r = notesFileOf({ ...latest.current, observations: obsNow, tradePlans: plansNow, guard: guardNow, adoptions: adoptNow, limitHistory: limitNow }, scope, now)
    if (r.error) return setMsg({ level: 'error', text: `No file downloaded: ${r.error}.` })
    const name = deviceNotesFilename(now)
    downloadText(r.text, name)
    const dw = discWords(r.counts)
    const ow = [r.counts.observations ? obsWords(r.counts.observations) : '', r.counts.tradePlans ? plural(r.counts.tradePlans, 'trade plan') : '', r.counts.disciplineGuard ? plural(r.counts.disciplineGuard, 'discipline guard record') : '', r.counts.findingAdoptions ? plural(r.counts.findingAdoptions, 'adopted finding') : '', r.counts.limitHistory ? plural(r.counts.limitHistory, 'limit history record') : ''].filter(Boolean).join(', ')
    const unread = (obsNow && obsNow.invalid ? 'The readiness & market observations on this device could not be read and are NOT in this file. ' : '') + (guardNow && guardNow.invalid ? 'The discipline guard records on this device could not be read and are NOT in this file. ' : '') + (adoptNow && adoptNow.invalid ? 'The adopted findings on this device could not be read and are NOT in this file. ' : '') + (limitNow && limitNow.invalid ? 'The Session Check limit history on this device could not be read and is NOT in this file. ' : '')
    setMsg({ level: unread ? 'error' : 'ok', text: `${unread}Download started: ${name} — ${[r.counts.dayNotes ? plural(r.counts.dayNotes, 'daily note') : '', dw, ow].filter(Boolean).join(', ') || 'no daily notes'}${r.counts.flatChecks ? ` and ${plural(r.counts.flatChecks, 'flat-check answer')}` : ''}. Check that it arrived in your downloads folder.` })
  }
  const onFile = async (e) => {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    if (!file) return
    setMsg(null); setPending(null); setAfter(null)
    if (file.size > 8_000_000) return setMsg({ level: 'error', text: `Not restored: ${file.name} is too large to be a daily notes file. Nothing was changed.` })
    let text
    try { text = await readFileText(file) } catch { return setMsg({ level: 'error', text: `Not restored: ${file.name} could not be read. Nothing was changed.` }) }
    const parsed = parseDeviceNotes(text)
    if (parsed.error) return setMsg({ level: 'error', text: `Not restored: ${parsed.error}. Nothing was changed.` })
    const plan = planNotesRestore(target(), parsed)
    if (restoreIsNoop(plan)) return setMsg({ level: 'ok', text: `Everything in ${file.name} is already on this device. Nothing was changed.` })
    setPending({ fileName: file.name, parsed, plan })
  }
  const cancel = () => { setPending(null); setAfter(null); setTimeout(() => fileRef.current && fileRef.current.focus(), 0) }
  const save = (next) => {
    const r = onRestore(next)
    if (!r || !r.ok) { setMsg({ level: 'error', text: `Not restored: ${(r && r.message) || 'this device could not save the notes'}. Nothing was changed.` }); return false }
    return r
  }
  const apply = () => {
    // decided against the notes as they are NOW (another tab, or a note saved meanwhile): a changed plan is shown again
    const cur = target()
    const plan = planNotesRestore(cur, pending.parsed)
    const key = (p) => JSON.stringify([p.add, p.same, p.differ.map((d) => [d.kind, d.id, d.local]), p.flatAdd, p.disc, p.obs, p.plans, p.guard, p.adoptions, p.limitHistory])
    if (key(plan) !== key(pending.plan)) return setPending({ ...pending, plan, changed: true })
    if (plan.overCap) return
    const r = save(applyNotesRestore(cur, plan))
    if (!r) return setPending(null)
    setPending(null)
    const dAdd = { commitments: plan.disc.overCap ? 0 : plan.disc.addCommitments.length, reflections: plan.disc.overCap ? 0 : plan.disc.addReflections.length, assessments: plan.disc.overCap ? 0 : plan.disc.addAssessments.length }
    const dw = discWords(dAdd)
    const added = `${plan.add.length ? `Added ${plural(plan.add.length, 'daily note')}` : 'No new daily notes'}${dw ? `, ${dw}` : ''}${plan.flatAdd ? ` and ${plural(plan.flatAdd, 'flat-check answer')}` : ''} from ${pending.fileName}.`
    const kept = ' Nothing already on this device was changed or removed.'
    const discWarn = plan.disc.overCap ? ' The discipline records were not added: this device already keeps as many as it can.' : ''
    const ob = plan.obs
    // what was NOT added is said again after the restore (accessibility review H2), never only in the preview
    const obsMsg = (ob.status === 'ok' && ob.add.length && !ob.overCap ? ` Added ${obsWords(ob.add.length)} with their original times.` : '')
      + (ob.status === 'ok' && ob.today ? ` ${TODAY_HELD(ob.today)}` : '')
      + (ob.status === 'ok' && ob.conflicts.length ? ` ${plural(ob.conflicts.length, 'observation')} in the file ${ob.conflicts.length === 1 ? 'was' : 'were'} not mixed into readings this device already has; yours were kept.` : '')
      + (ob.status === 'ok' && ob.overCap ? ` The readiness & market observations were not added: this device keeps at most ${INTEL_RULES.LOG_MAX.toLocaleString('en-US')}.` : '')
      + (ob.status === 'other-user' ? ' The readiness & market observations were not added: they belong to another sign-in.' : '')
      + (r.plansSaved != null ? (r.plansSaved ? ` Added ${plural(r.plansSaved, 'trade plan')}.` : '') : plan.plans && plan.plans.status === 'ok' && plan.plans.add.length && !plan.plans.overCap ? ` Added ${plural(plan.plans.add.length, 'trade plan')}.` : '')
      + (plan.plans && plan.plans.status === 'other-user' ? ' The trade plans were not added: they belong to another sign-in.' : '')
      + (plan.guard && plan.guard.status === 'ok' && !plan.guard.overCap && (plan.guard.addV.length || plan.guard.addP.length) ? ` Added ${plural(plan.guard.addV.length + plan.guard.addP.length, 'discipline guard record')}.` : '')
      + (plan.guard && plan.guard.status === 'other-user' ? ' The discipline guard records were not added: they belong to another sign-in.' : '')
      + (plan.adoptions && plan.adoptions.status === 'ok' && !plan.adoptions.overCap && plan.adoptions.add.length ? ` Added ${plural(plan.adoptions.add.length, 'adopted finding')}.` : '')
      + (plan.adoptions && plan.adoptions.status === 'other-user' ? ' The adopted findings were not added: they belong to another sign-in.' : '')
      + (plan.limitHistory && plan.limitHistory.status === 'ok' && !plan.limitHistory.overCap && plan.limitHistory.add.length ? ` Added ${plural(plan.limitHistory.add.length, 'limit history record')}.` : '')
      + (plan.limitHistory && plan.limitHistory.status === 'ok' && plan.limitHistory.today ? ` ${plural(plan.limitHistory.today, 'limit history record')} for today or later ${plan.limitHistory.today === 1 ? 'was' : 'were'} not added.` : '')
      + (plan.limitHistory && plan.limitHistory.status === 'other-user' ? ' The limit history was not added: it belongs to another sign-in.' : '')
    const flatWarn = plan.flatOverCap ? ' The flat-check answers were not added: this device already keeps as many as it can (Journal sync asks them again).' : r.flatSaved === false ? ' The flat-check answers could not be saved on this device (storage full or blocked); Journal sync will ask them again.' : ''
    setMsg({ level: 'ok', text: added + obsMsg + kept + discWarn + flatWarn })
    if (plan.differ.length) setAfter({ differ: plan.differ, parsed: pending.parsed, fileName: pending.fileName, confirm: false })
  }
  // only the notes listed, and only while each is still the version shown: a note edited or removed since asks again
  const replace = () => {
    const next = replaceDifferingNotes(target(), after.parsed, after.differ)
    if (next.stale) {
      const plan = planNotesRestore(target(), after.parsed)
      setAfter(plan.differ.length ? { ...after, differ: plan.differ, confirm: false, changed: true } : null)
      if (!plan.differ.length) setMsg({ level: 'ok', text: 'The differing notes changed on this device meanwhile; nothing was replaced.' })
      return
    }
    const r = save(next)
    setAfter(null)
    if (r) setMsg({ level: 'ok', text: `Replaced ${plural(after.differ.length, 'record')} (${[after.differ.filter((d) => d.kind !== 'reflection').length ? plural(after.differ.filter((d) => d.kind !== 'reflection').length, 'daily note') : '', after.differ.filter((d) => d.kind === 'reflection').length ? plural(after.differ.filter((d) => d.kind === 'reflection').length, 'reflection') : ''].filter(Boolean).join(', ')}) with the version from ${after.fileName}. Your other notes were not changed.` })
  }

  const p = pending && pending.plan
  return (
    <section className="panel bk-panel" aria-labelledby="bk-notes-h">
      <h2 id="bk-notes-h">Daily notes &amp; discipline</h2>
      <p className="ah-intro">Your daily notes, your discipline records (reflections, commitments and self-assessments), your Journal sync flat-check answers, your Trading Intelligence readiness &amp; market observations, your trade plans, your discipline guard rules and pauses and the findings you adopted as rules are kept only in this browser on this device, for this sign-in. They are not in your cloud Journal or in the history files, so download them as well — one file holds all of them.</p>
      <p className="ah-muted">Readiness &amp; market observations are the focus, stress, sleep, ATR, ATR baseline and VIX readings you enter in the Session Check, each with the time you entered it.</p>
      <div className="ah-card__facts" data-testid="bk-notes-facts">
        <span>{sum.count ? `${plural(sum.count, 'daily note')} across ${plural(sum.accounts, 'account label')}` : 'No daily notes on this device yet'}</span>
        {discN ? <span data-testid="bk-disc-facts">{discWords(ds)}{ds.active ? ` (${ds.active} active)` : ''}</span> : null}
        {flatN ? <span>{plural(flatN, 'flat-check answer')}</span> : null}
        {obsN ? <span data-testid="bk-obs-facts">{obsWords(obsN)} (Trading Intelligence)</span> : null}
        {plansN ? <span data-testid="bk-plans-facts">{plural(plansN, 'trade plan')} (Execution)</span> : null}
        {guardN ? <span data-testid="bk-guard-facts">{plural(guardN, 'discipline guard record')}</span> : null}
        {adoptN ? <span data-testid="bk-adopt-facts">{plural(adoptN, 'adopted finding')} (Findings)</span> : null}
        {limitN ? <span data-testid="bk-limit-facts">{plural(limitN, 'limit history record')} (Session Check)</span> : null}
        {observations && observations.invalid ? <span className="ah-bad" data-testid="bk-obs-unreadable">Warning: the readiness &amp; market observations on this device cannot be read, so they cannot be backed up or added to.</span> : null}
        {sum.lastAtMs ? <span className="ah-muted">Last note saved {fmtWhen(sum.lastAtMs)}</span> : null}
      </div>
      {saveFailed ? <div className="lab-notice lab-notice--error" role="alert">The last note or discipline record could not be saved on this device (storage full or blocked). Download daily notes &amp; discipline now to keep a copy.</div> : null}
      {sum.count > NOTES_MAX * 0.9 ? <div className="lab-notice lab-notice--warn">This device keeps up to {NOTES_MAX.toLocaleString('en-US')} daily notes; beyond that the oldest are not kept. Download them to keep every one.</div> : null}
      {msg ? <div ref={msgRef} tabIndex={-1} className={`lab-notice lab-notice--${msg.level === 'ok' ? 'ok' : 'error'} ah-msg`} role={msg.level === 'ok' ? 'status' : 'alert'}>{msg.text}</div> : null}
      <div className="ah-actions">
        <button type="button" className="lab-btn" onClick={download} disabled={!sum.count && !flatN && !discN && !obsN && !plansN}>Download daily notes &amp; discipline</button>
      </div>
      <details className="lab-more ah-restore">
        <summary>Restore daily notes &amp; discipline from a file</summary>
        <div className="cal-sub">Adds the notes, discipline records and readiness &amp; market observations in a file saved with Download daily notes &amp; discipline (a file from V1.8 holds notes only and restores the same way). Records already on this device are never changed or removed; you see what will happen first. Restoring a file after erasing your trading data brings its records back.</div>
        <label className="lab-file lab-file--small">
          <span>Choose daily notes &amp; discipline file</span>
          <input type="file" accept=".json,application/json" aria-label="Daily notes & discipline file to restore" onChange={onFile} ref={fileRef} />
        </label>
        {pending ? (
          <div className="lab-notice lab-notice--warn bk-ask" role="group" aria-labelledby="bk-ask-h" ref={askRef} tabIndex={-1}>
            <p id="bk-ask-h"><b>{pending.changed ? 'Your notes changed meanwhile — check again: ' : ''}Restore from {pending.fileName}?</b></p>
            <p>Made {fmtWhen(Date.parse(pending.parsed.createdAt))}: {[pending.parsed.counts.dayNotes ? plural(pending.parsed.counts.dayNotes, 'daily note') : '', discWords(pending.parsed.counts), pending.parsed.counts.observations ? obsWords(pending.parsed.counts.observations) : '', pending.parsed.counts.tradePlans ? plural(pending.parsed.counts.tradePlans, 'trade plan') : '', pending.parsed.counts.disciplineGuard ? plural(pending.parsed.counts.disciplineGuard, 'discipline guard record') : '', pending.parsed.counts.findingAdoptions ? plural(pending.parsed.counts.findingAdoptions, 'adopted finding') : '', pending.parsed.counts.limitHistory ? plural(pending.parsed.counts.limitHistory, 'limit history record') : ''].filter(Boolean).join(', ') || 'no daily notes'}{pending.parsed.counts.flatChecks ? ` and ${plural(pending.parsed.counts.flatChecks, 'flat-check answer')}` : ''}.</p>
            {pending.parsed.accounts.length ? <ul className="bk-ask__accts">{pending.parsed.accounts.map((a) => <li key={a.account}><b>{a.account}</b>: {plural(a.notes, 'note')} · {span(a)}</li>)}</ul> : null}
            <ul className="bk-ask__plan">
              {pending.parsed.counts.dayNotes || p.add.length ? <li><b>{plural(p.add.length, 'note')}</b> will be added</li> : null}
              {p.same.length ? <li>{plural(p.same.length, 'note')} {p.same.length === 1 ? 'is' : 'are'} already here, the same</li> : null}
              {p.differ.length ? <li>{plural(p.differ.length, 'record')} ({[p.differ.filter((d) => d.kind !== 'reflection').length ? plural(p.differ.filter((d) => d.kind !== 'reflection').length, 'note') : '', p.differ.filter((d) => d.kind === 'reflection').length ? plural(p.differ.filter((d) => d.kind === 'reflection').length, 'reflection') : ''].filter(Boolean).join(', ')}) {p.differ.length === 1 ? 'differs' : 'differ'} from this device’s — <b>yours {p.differ.length === 1 ? 'is' : 'are'} kept</b> (you can choose to replace {p.differ.length === 1 ? 'it' : 'them'} afterwards)</li> : null}
              {p.disc.addCommitments.length || p.disc.addReflections.length || p.disc.addAssessments.length ? <li data-testid="bk-plan-disc"><b>{discWords({ commitments: p.disc.addCommitments.length, reflections: p.disc.addReflections.length, assessments: p.disc.addAssessments.length })}</b> will be added{p.disc.keptCommitments || p.disc.keptAssessments || p.disc.sameReflections.length ? `; ${[p.disc.keptCommitments ? plural(p.disc.keptCommitments, 'commitment') : '', p.disc.sameReflections.length ? plural(p.disc.sameReflections.length, 'reflection') : '', p.disc.keptAssessments ? plural(p.disc.keptAssessments, 'self-assessment') : ''].filter(Boolean).join(', ')} already here, kept` : ''}{p.disc.differCommitments || p.disc.differAssessments ? ` (${[p.disc.differCommitments ? plural(p.disc.differCommitments, 'commitment') : '', p.disc.differAssessments ? plural(p.disc.differAssessments, 'answer') : ''].filter(Boolean).join(' and ')} in the file ${p.disc.differCommitments + p.disc.differAssessments === 1 ? 'differs' : 'differ'} from this device’s — yours kept)` : ''}</li> : null}
              {pending.parsed.counts.flatChecks ? <li>{plural(p.flatAdd, 'flat-check answer')} will be added{p.flatKept ? `; ${p.flatKept} already answered here, kept` : ''}</li> : null}
              <ObsPlan plan={p.obs} words={obsWords} />
              <PlansPlan plan={p.plans} />
              <GuardPlan plan={p.guard} />
              <AdoptPlan plan={p.adoptions} />
              <LimitPlan plan={p.limitHistory} />
            </ul>
            {p.overCap ? <p className="ah-bad" role="alert">This device keeps at most {NOTES_MAX.toLocaleString('en-US')} daily notes; adding these would go over. Nothing was restored.</p> : null}
            {!p.overCap && p.flatOverCap ? <p className="ah-muted">The flat-check answers will not be added: this device already keeps as many as it can (Journal sync asks them again).</p> : null}
            {!p.overCap && p.disc.overCap ? <p className="ah-muted">The discipline records will not be added: this device already keeps as many as it can.</p> : null}
            <span className="ah-actions">
              {!p.overCap ? <button type="button" className="primary" onClick={apply}>{(() => { const dn = p.disc.overCap ? 0 : p.disc.addCommitments.length + p.disc.addReflections.length + p.disc.addAssessments.length; const on = p.obs.status === 'ok' && !p.obs.overCap ? p.obs.add.length : 0; const pn = p.plans && p.plans.status === 'ok' && !p.plans.overCap ? p.plans.add.length : 0; const gn = p.guard && p.guard.status === 'ok' && !p.guard.overCap ? p.guard.addV.length + p.guard.addP.length : 0; const an = p.adoptions && p.adoptions.status === 'ok' && !p.adoptions.overCap ? p.adoptions.add.length : 0; const ln = p.limitHistory && p.limitHistory.status === 'ok' && !p.limitHistory.overCap ? p.limitHistory.add.length : 0; return p.add.length || p.flatAdd || dn || on || pn || gn || an || ln ? `Add ${listJoin([p.add.length ? plural(p.add.length, 'note') : '', dn ? plural(dn, 'discipline record') : '', on ? plural(on, 'observation') : '', pn ? plural(pn, 'trade plan') : '', gn ? plural(gn, 'discipline guard record') : '', an ? plural(an, 'adopted finding') : '', ln ? plural(ln, 'limit history record') : '', p.flatAdd ? plural(p.flatAdd, 'flat answer') : ''].filter(Boolean))}` : 'Continue' })()}</button> : null}
              <button type="button" className="lab-btn" onClick={cancel}>Cancel</button>
            </span>
          </div>
        ) : null}
        {after ? (
          <div className="lab-notice lab-notice--warn bk-ask" role="group" aria-labelledby="bk-diff-h" ref={askRef} tabIndex={-1}>
            <p id="bk-diff-h"><b>{after.changed ? 'Your notes changed meanwhile — check again: ' : ''}{plural(after.differ.length, 'record')} in {after.fileName} {after.differ.length === 1 ? 'differs' : 'differ'} from this device’s. Yours {after.differ.length === 1 ? 'was' : 'were'} kept.</b></p>
            <ul className="bk-ask__accts">{after.differ.map((d) => <li key={`${d.kind}|${d.id}`}><b>{d.account}</b> · {fmtDay(d.day)} · {d.kind === 'reflection' ? 'reflection' : 'daily note'} — yours saved {fmtWhen(d.local.atMs)}, the file’s {fmtWhen(d.incoming.atMs)}</li>)}</ul>
            {after.confirm ? (
              <>
                <p>Replace {after.differ.length === 1 ? 'this record' : `these ${after.differ.length} records`} with the file’s version? This device’s wording of {after.differ.length === 1 ? 'it' : 'them'} is then gone (download daily notes &amp; discipline first to keep it). Nothing else changes.</p>
                <span className="ah-actions">
                  <button type="button" className="lab-btn lab-btn--danger" onClick={replace}>Replace {plural(after.differ.length, 'record')}</button>
                  <button type="button" className="lab-btn" onClick={cancel}>Keep mine</button>
                </span>
              </>
            ) : (
              <span className="ah-actions">
                <button type="button" className="lab-btn" onClick={cancel}>Keep mine</button>
                <button type="button" className="lab-btn" onClick={() => setAfter({ ...after, confirm: true })}>Use the file’s version…</button>
              </span>
            )}
          </div>
        ) : null}
      </details>
    </section>
  )
}
