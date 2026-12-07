// Trade Review Lab — retrospective review of exported Tradovate Performance CSVs. LOCAL ONLY.
//
// The CSV is read in the browser tab, never uploaded, never written to Firestore (cloud journal / Shadow Ledger),
// never sent to Tradovate. No props come from the cockpit — it cannot reach the journal, the gates or sizing, and
// nothing here feeds them. The history is SAVED AUTOMATICALLY ON THIS DEVICE (browser IndexedDB, owner-authorised
// 2026-10-15 — review/localHistory.js + review/autosave.js): the stored value is the verified Trading History
// Archive v1 itself, restored automatically when the Lab opens. A TRADING HISTORY file (archive.js) remains the
// portable backup, and the lighter review package (decisions only) still works. The only shared state with the
// cockpit shell is labBridge.js: an "open the Lab" request and an "unsaved review work" flag (= work not yet saved
// on this device, or — when the device copy cannot be used — not yet saved to a file).
//
// Layout: a start screen until the first import, then five tabs (Overview · Performance · Daily review · Trade ideas ·
// Backup & restore). Performance holds only view filters (never saved with the history). Every tab panel stays mounted while hidden, so drafts, open notes and selections survive
// switching tabs. V1.5: ONE context block on top (account history, dates covered, files, what the figures show, the
// on-this-device storage truth with its details, Accounts), then the sticky save bar (device / file status, Save
// history, the polite live region that reports each action's result), then results first (latest day, then the tabs).
//
// Review V2 (2026-11-15): one reading order — Import CSV; what was imported and what needs attention (the cockpit's
// Import review, passed in as `status`); the context (which history, what the figures cover, where it is kept) and the
// sticky save bar; what happened on the latest trading day; then the tabs. Overview keeps results first: the fee and evidence TOOLS (commission calibration,
// broker summaries, dates covered, Journal sync, report figures) are one tap away under "Fees & evidence", opened by
// every jump that targets them; the findings tables moved to Performance. Nothing was removed.
//
// Retrospective analysis only: no signals, no predictions, no order routing.

import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react'
import { emptyState, addImport, setExternal, setDayFee, setDecisions, setBrokerSummaries, brokerSummariesOf, setFeeRates, feeRatesOf, setPlatformSummaries, platformSummariesOf, setReportedTrades, reportedTradesOf } from '../../review/store.js'
import { indexTrips } from '../../review/reconstruct.js'
import { resolveHeld, replaceImport, putBackReplaced } from '../../review/identityOps.js'
import { scopeOptions, normalizeScope, resolveScope, scopedAnalytics, rowDay } from '../../review/scope.js'
import { summaryForScope, summariesError, reconcileSummary } from '../../review/brokerSummary.js'
import { platformSummariesError, admitSummary } from '../../review/platformSummary.js'
import AccountPerformanceSection from './AccountPerformanceSection.jsx'
import ReportedTradesSection from './ReportedTradesSection.jsx'
import { ReconstructedCoverageNotes } from './ImportCoverage.jsx'
import { reportedTradesError, admitReported } from '../../review/reportedTrades.js'
import ExecutionSection from './ExecutionSection.jsx'
import { dateCoverage } from '../../review/coverage.js'
import { feeRatesError } from '../../review/feeRates.js'
import { feeViewForScope, feeLedger } from '../../review/feeView.js'
import { deriveLab } from '../../review/index.js'
import { applyPackage, buildPackage, packageFilename } from '../../review/package.js'
import { downloadJson } from '../../export/download.js'
import { trackStickyHeight, measureStickyHeight } from '../theme/headerLive.js'
import { revealTab, markEdges, prefersLessMotion } from './tabStrip.js'
import { LAB_ANCHOR, registerLabOpener, registerLabFlusher, setReviewUnsaved, setLabSummary, setLabDayCounts, setLabJournalCandidates, setLabTripNotes, setLabExecution, setLabWorkspace, openShellView, openJournalSync, getOwnerFlatTrips, subscribeOwnerFlatTrips, getJournalSyncStatus, subscribeJournalSyncStatus } from './labBridge.js'
import { labTripNotes } from '../../review/tripNotesOut.js'
import { withoutWholeHistoryFigures, wholeHistoryComparison } from '../../review/reportFigures.js'
import { executionSnapshot } from '../../review/executionSnapshot.js'
import TradeFocus from './TradeFocus.jsx'
import { ImportForm, ImportedFiles, ImportWarnings, Reconciliation, SummaryFigures, SavedReviewControls, readFileText } from './ImportSection.jsx'
import OverviewSection from './OverviewSection.jsx'
import JournalSyncLine from './JournalSyncLine.jsx'
import { journalCandidates } from '../../review/journalCandidates.js'
import { labDayCounts } from '../../review/dayCounts.js'
import { tradeDateFees } from '../../review/tradeDateFees.js'
import DailySection from './DailySection.jsx'
import IdeaSection from './IdeaSection.jsx'
import FindingsSection from './FindingsSection.jsx'
import FindingsDesk from './FindingsDesk.jsx'
import WeekReview from './WeekReview.jsx'
import PerformanceSection from './PerformanceSection.jsx'
import TradeDetail from './TradeDetail.jsx'
import { parseCandlePack, buildRequestFile, MAX_PACK_CHARS } from '../../review/candlePack.js'
import { tradeDetail } from '../../review/tradeDetail.js'
import CoverageSection from './CoverageSection.jsx'
import LatestDay from './LatestDay.jsx'
import ScopeHeader from './ScopeHeader.jsx'
import BrokerSummarySection from './BrokerSummarySection.jsx'
import CommissionCalibration from './CommissionCalibration.jsx'
import SessionPatterns from './SessionPatterns.jsx'
import HistorySection, { NeedsReview, sessionHasWork } from './HistorySection.jsx'
import { prepareArchive, archiveFilename, newArchiveId, syncBaseline, reviewFlags, markReviewed } from '../../review/archive.js'
import { downloadText } from '../../export/download.js'
import { createAutosave } from '../../review/autosave.js'
import { survivesJson } from '../../review/localHistory.js'
import { PRIMARY_HISTORY_ID, historyDbName, historyChannelName } from '../../review/storageScope.js'
import DeviceStatus, { deviceStatus, LegacyOffer } from './DeviceStatus.jsx'
import { HistoryLine, ArchivedNote, HeldImport, StrandedChanges, historyName as historyNameOf } from './AccountDestination.jsx'

/* global __APP_COMMIT__ */
const APP_COMMIT = typeof __APP_COMMIT__ !== 'undefined' ? __APP_COMMIT__ : 'unknown'
import { plural } from './copy.js'
import { Icon } from '../Icon.jsx'
import { useSyncedHistory } from './syncedHistory.js'

const hhmm = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })

// storageScope (storageScope.js) picks WHOSE device copy: no valid scope = no storage at all; historyId picks WHICH of
// that user's account histories (histories.js) — each has its own database and channel
// The legacy UNSCOPED copy (from before histories were per sign-in) belongs to the OWNER of this cockpit. It may be offered
// only to the CURRENT original history of an account the BACKEND has just proven to be the owner (AuthGate: ownerProof,
// firestore.rules) — never to an archived history, never with no history, never on an unproven or offline start, and so
// never to another account on the same browser, whatever the build or the rollout stage (docs/cockpit2/AUTH_ONBOARDING.md §3).
export const legacyOfferAllowed = (historyId, archived, ownerProven) => ownerProven === true && historyId === PRIMARY_HISTORY_ID && !archived
export const persistenceOptions = (storageScope, historyId = null, { archived = false, ownerProven = false } = {}) => (historyId
  ? { scope: storageScope, commit: APP_COMMIT, dbName: historyDbName(storageScope, historyId), historyChannel: historyChannelName(storageScope, historyId), legacy: legacyOfferAllowed(historyId, archived, ownerProven) }
  : { scope: storageScope, commit: APP_COMMIT, legacy: false })
const defaultPersistence = (storageScope, historyId = null, opts = {}) => createAutosave(persistenceOptions(storageScope, historyId, opts))
const PERSIST_NOTE = {
  granted: ' This browser has agreed to keep it even when the device runs low on space.',
  denied: ' This browser may still clear it if the device runs low on space — keep a backup file.',
  unsupported: ' This browser does not promise to keep it if the device runs low on space — keep a backup file.',
}

// "Review package" (the core's name) is called a saved review everywhere in the UI.
const savedReviewWording = (m) => m.replace(/^Review package loaded/, 'Saved review loaded')

// dirty = review work (ideas, notes, typed figures) changed since the last export or package load.
// history = the trading-history file in use: { archiveId, revision, savedAt, payloadSha256, source, unsaved };
//   unsaved = anything in the history (imports, ideas, notes, fees, review marks) changed since the last history
//   save / restore. Saving a (smaller) review clears `dirty` only — the trades are not in it.
// baseline = review baseline (archive.js): fingerprints of annotated trades, to flag ones a later import changed.
// feedback = the latest action result, read out by the polite live region in the save bar.
// Actions that change the history. While the device copy is still being read at startup (boot 'starting') they are
// refused, so nothing typed or imported can race the automatic restore (and be overwritten by it).
const EDITS = new Set(['import', 'identityResolve', 'replaceImport', 'putBack', 'external', 'dayFee', 'decisions', 'reviewed', 'restore', 'package', 'clear', 'summaries', 'feeRates', 'platformSummaries', 'platformSummaryAdd', 'reportedTrades', 'reportedTradesAdd'])

// draft = a field holds typed text not yet committed (blur / Enter): set by 'touch', cleared by any committed change
// to the history. It counts as unsaved work (sign-out warning, leave-page prompt) — autosave cannot see it yet.
function reducer(s, a) {
  if (a.type === 'touch' && s.readOnly) return s // nothing typed in a read-only (archived) history can be applied or saved
  let next = step(s, a)
  // read-only follows the history, not the session: a restore / clear that resets the session keeps it
  if (a.type !== 'readOnly' && next.readOnly !== s.readOnly) next = { ...next, readOnly: s.readOnly }
  if (a.type === 'touch') return next.draft ? next : { ...next, draft: true }
  return next.draft && next.lab !== s.lab ? { ...next, draft: false } : next
}
function step(s, a) {
  if (s.boot === 'starting' && EDITS.has(a.type) && !a.fromDevice) return s
  // an ARCHIVED history is read-only (its database refuses writes too — localHistory.js): edits are refused here, with a word
  if (s.readOnly && EDITS.has(a.type) && !a.fromDevice) return { ...s, feedback: { seq: s.feedback.seq + 1, level: 'info', text: 'This account history is archived, so it is read-only. Changes go to your current account.' } }
  if (a.type === 'readOnly') return s.readOnly === Boolean(a.on) ? s : { ...s, readOnly: Boolean(a.on) }
  if (a.type === 'recovered') return { ...s, recovered: a.on !== false }
  const say = (level, text, extra = {}) => ({ seq: s.feedback.seq + 1, level, text, ...extra })
  const note = (r) => {
    const n = { ...r.notice, message: savedReviewWording(r.notice.message) }
    return { ...s, lab: r.state, notices: [n, ...s.notices].slice(0, 6), feedback: say(n.level, n.message) }
  }
  switch (a.type) {
    case 'import': {
      const r = { ...note(addImport(s.lab, a.parsed, a.meta)), held: null, expected: s.expected.filter((x) => x.importId !== a.meta.importId) }
      // parse warnings (same-second fills, DST fall-back, durations...) stay visible after the import
      if (a.parsed.warnings.length && r.lab !== s.lab) r.importNotes = [...s.importNotes, { fileName: a.meta.fileName, warnings: a.parsed.warnings }]
      if (r.lab !== s.lab) r.history = { ...s.history, unsaved: true } // a new import is history not yet saved
      return r
    }
    // NinjaTrader Executions identity: the trader's explicit decisions, applied to the history as it is NOW (pure ops,
    // review/identityOps.js — a held span that is no longer held, or a stale preview, is refused with the reason)
    case 'identityResolve':
    case 'replaceImport':
    case 'putBack': {
      const r = a.type === 'identityResolve' ? resolveHeld(s.lab, a.importId, a.segmentKey, a.choice, a.at)
        : a.type === 'replaceImport' ? replaceImport(s.lab, a.oldImportId, a.parsed, a.meta, a.at)
          : putBackReplaced(s.lab, a.keptImportId, a.at)
      if (r.error) return { ...s, feedback: say('error', `Nothing changed: ${r.error}.`) }
      return { ...note(r), history: { ...s.history, unsaved: true } }
    }
    case 'problems': return { ...s, problems: a.problems }
    // an import whose fill pairs are already in ANOTHER of the trader's histories waits for an explicit decision
    case 'hold': return { ...s, held: a.held || null, ...(a.held ? { feedback: say('warn', 'This CSV was not imported yet: some of its trades are already in another account history. Decide in the import card.') } : {}) }
    case 'reading': return { ...s, reading: Boolean(a.on) }
    case 'rejected': return { ...s, notices: [a.notice, ...s.notices].slice(0, 6), feedback: say(a.notice.level, a.notice.message) }
    case 'external': return { ...s, lab: setExternal(s.lab, a.patch), dirty: true, history: { ...s.history, unsaved: true }, feedback: say('ok', 'Report figures applied.') }
    case 'dayFee': return { ...s, lab: setDayFee(s.lab, a.day, a.cents), dirty: true, history: { ...s.history, unsaved: true } }
    // V1.2 broker summaries (typed figures beside the rows; never a change to a row)
    case 'summaries': {
      // validated here too (defence in depth): an invalid list never reaches the history
      const bad = summariesError(a.list)
      if (bad) return { ...s, feedback: say('error', `Broker summary not saved: ${bad}.`) }
      return { ...s, lab: setBrokerSummaries(s.lab, a.list), dirty: true, history: { ...s.history, unsaved: true }, feedback: say('ok', a.text || 'Broker summaries updated.') }
    }
    // saved platform performance summaries (aggregate reports beside the trades; never a lot, trip, fee or session count)
    case 'platformSummaries': {
      const bad = platformSummariesError(a.list)
      if (bad) return { ...s, feedback: say('error', `Performance summary not saved: ${bad}.`) }
      return { ...s, lab: setPlatformSummaries(s.lab, a.list), dirty: true, history: { ...s.history, unsaved: true }, feedback: say('ok', a.text || 'Performance summaries updated.') }
    }
    // one summary saved from the importer: admitted against the history as it is NOW (another tab or a restore may have
    // changed it while the save was being confirmed)
    case 'platformSummaryAdd': {
      const list = platformSummariesOf(s.lab)
      const adm = admitSummary(list, a.record)
      if (adm.kind !== 'new') return { ...s, feedback: say('warn', `${a.fileName} was not saved: it repeats or overlaps a report already saved${adm.with && !Array.isArray(adm.with) ? ` for ${adm.with.account}` : ''}. Nothing changed.`) }
      const next = [...list, a.record]
      const bad = platformSummariesError(next)
      if (bad) return { ...s, feedback: say('error', `Performance summary not saved: ${bad}.`) }
      return { ...s, lab: setPlatformSummaries(s.lab, next), dirty: true, history: { ...s.history, unsaved: true }, feedback: say('ok', a.text) }
    }
    // saved NinjaTrader Trades reports (source-reported matched trades beside the reconstructed ones; never a lot, trip,
    // Journal record, fee or session count)
    case 'reportedTrades': {
      const bad = reportedTradesError(a.list)
      if (bad) return { ...s, feedback: say('error', `Reported trades not saved: ${bad}.`) }
      return { ...s, lab: setReportedTrades(s.lab, a.list), dirty: true, history: { ...s.history, unsaved: true }, feedback: say('ok', a.text || 'Reported trades updated.') }
    }
    // one report saved from the importer: admitted against the history as it is NOW
    case 'reportedTradesAdd': {
      const list = reportedTradesOf(s.lab)
      const adm = admitReported(list, a.record)
      if (adm.kind !== 'new') return { ...s, feedback: say('warn', `${a.fileName} was not saved: it repeats or overlaps a Trades report already saved${adm.with && !Array.isArray(adm.with) ? ` for ${adm.with.account}` : ''}. Nothing changed.`) }
      const next = [...list, a.record]
      const bad = reportedTradesError(next)
      if (bad) return { ...s, feedback: say('error', `Reported trades not saved: ${bad}.`) }
      return { ...s, lab: setReportedTrades(s.lab, next), dirty: true, history: { ...s.history, unsaved: true }, feedback: say('ok', a.text) }
    }
    // commission calibration: an approved rate list, with the broker summary typed for it when there is one (one change)
    case 'feeRates': {
      const bad = feeRatesError(a.list) || (a.summaries ? summariesError(a.summaries) : null)
      if (bad) return { ...s, feedback: say('error', `Fee rate not saved: ${bad}.`) }
      const withSummaries = a.summaries ? setBrokerSummaries(s.lab, a.summaries) : s.lab
      return { ...s, lab: setFeeRates(withSummaries, a.list), dirty: true, history: { ...s.history, unsaved: true }, feedback: say('ok', a.text || 'Fee rates updated.') }
    }
    case 'decisions': return { ...s, lab: setDecisions(s.lab, a.decisions), dirty: true, history: { ...s.history, unsaved: true }, feedback: a.feedback ? say('ok', a.feedback.text, a.feedback) : s.feedback }
    // baseline entries for newly annotated trades (no user-visible change -> not "unsaved" on its own)
    case 'baseline': return { ...s, baseline: a.baseline }
    case 'reviewed': return { ...s, baseline: a.baseline, dirty: true, history: { ...s.history, unsaved: true }, feedback: say('ok', 'Marked as reviewed.') }
    // By design (the accepted export contract) the unsaved guards clear when the download STARTS — the Lab cannot see
    // the file arrive and says so. Only work that is IN the file is cleared: if anything changed while the file was
    // being built (a.lab is no longer the session), the session stays unsaved.
    case 'historySaved': {
      const current = s.lab === a.lab
      return {
      ...s, dirty: current ? false : s.dirty, lastExport: { at: a.meta.savedAt, name: a.name, kind: 'history' },
      history: { archiveId: a.meta.archiveId, revision: a.meta.revision, savedAt: a.meta.savedAt, payloadSha256: a.payloadSha256, source: 'saved', unsaved: !current },
      feedback: say('ok', `Download started: ${a.name} (trading history, revision ${a.meta.revision}). Check that it arrived in your downloads folder; restore it here next time with “Restore trading history”.${current ? '' : ' Changes made while it was being prepared are not in it — save again.'}`),
      }
    }
    case 'historyFailed': return { ...s, feedback: say('error', a.text) }
    // a verified history file replaces the whole session (atomic: the restored state was fully built first)
    // a.fromDevice: the copy saved on this device (startup, or newer changes saved in another tab)
    case 'restore': {
      const m = a.restored.meta
      const n = a.restored.manifest.counts
      const what = `${n.trips} trade${n.trips === 1 ? '' : 's'}, ${n.ideas} idea${n.ideas === 1 ? '' : 's'}${n.conflicts ? `, ${n.conflicts} conflict${n.conflicts === 1 ? '' : 's'} still to resolve` : ''}`
      const message = a.fromDevice === 'legacy' ? `The earlier history found on this browser was imported: ${what}. It is now saved for your sign-in; the earlier copy was left as it was.`
        : a.fromDevice === 'previous' ? `Previous version opened in this tab: ${what}. It is not saved on this device until you choose “Keep this history on this device”.`
        : a.fromDevice === 'other-tab' ? `Updated with the history saved in another tab: ${what}.`
        : a.fromDevice ? `Your trading history was restored from this device: ${what}.`
          : `Trading history restored: revision ${m.revision}, ${what}.${a.note ? ' ' + a.note : ''}`
      return {
        ...initial(), boot: 'ready', lab: a.restored.state, baseline: a.restored.reviewBaseline, gen: s.gen + 1,
        history: { archiveId: m.archiveId, revision: m.revision, savedAt: m.savedAt, payloadSha256: m.payloadSha256, source: a.fromDevice ? 'device' : 'restored', unsaved: a.fromDevice === 'previous' || a.fromDevice === 'legacy' },
        // a restore the trader chose from a file moves keyboard focus once the restored Lab has rendered (never a startup one)
        restoreFocus: a.focus && !a.fromDevice ? s.gen + 1 : null,
        lastExport: a.fromDevice ? s.lastExport : { at: m.savedAt, name: a.fileName || 'trading history' },
        notices: [{ level: n.conflicts ? 'warn' : 'ok', message }, ...s.notices].slice(0, 6),
        feedback: say(n.conflicts ? 'warn' : 'ok', message),
      }
    }
    case 'booted': return { ...s, boot: 'ready' }
    // the device copy now holds this history: keep its archive identity so a backup file continues the same history
    case 'deviceSaved': return s.history.archiveId === a.archiveId && s.history.revision >= a.revision ? s : { ...s, history: { ...s.history, archiveId: a.archiveId, revision: Math.max(s.history.revision, a.revision) } }
    case 'touch': return s.dirty ? s : { ...s, dirty: true }
    case 'feedback': return { ...s, feedback: say(a.level || 'info', a.text) }
    // the browser takes the download from here; the Lab cannot see whether the file arrived, so it says so
    case 'exported': return { ...s, dirty: false, lastExport: { at: a.at, name: a.name }, feedback: say('ok', `Download started: ${a.name}. Check that it arrived in your downloads folder; load it here later with “Load saved review”.${brokerSummariesOf(s.lab).length ? ' Your broker summaries are not in this file; they stay in the trading history.' : ''}`) }
    // generation bump: remounts sections that hold local input state (selection, open note forms, fee boxes)
    // so nothing typed before a package load / clear can be written into the new decisions.
    // expected = files the loaded review was made from that are not imported yet (UI hint only)
    // a history that has a file identity is changed by the review (its ideas / notes / figures now differ from that file),
    // so it counts as unsaved even with no imports — otherwise restoring that same file would wrongly say "already loaded"
    // (stale-checksum investigation 2026-10-18)
    case 'package': return { ...note(applyPackage(s.lab, a.pkg)), gen: s.gen + 1, dirty: false, history: { ...s.history, unsaved: s.lab.imports.length > 0 || Boolean(s.history.archiveId) }, expected: a.pkg.sources.filter((x) => !s.lab.imports.some((i) => i.importId === x.importId)) }
    case 'clear': return { ...initial(), boot: 'ready', notices: [{ level: 'info', message: 'Session cleared.' }], gen: s.gen + 1, feedback: say('info', 'Session cleared.') }
    default: return s
  }
}
const NO_HISTORY = { archiveId: null, revision: 0, savedAt: null, payloadSha256: null, source: null, unsaved: false }
const initial = (boot = 'ready') => ({ boot, draft: false, held: null, reading: false, readOnly: false, recovered: false, lab: emptyState(), history: NO_HISTORY, baseline: {}, notices: [], gen: 0, dirty: false, lastExport: null, expected: [], importNotes: [], problems: { errors: [], warnings: [], fileName: '', kind: 'ok' }, feedback: { seq: 0, level: 'info', text: '' } })

// Review V2.1: the scope line of each tab with figures (ScopeHeader ids)
const SCOPE_HEAD = { overview: 'lab-ov-h', performance: 'lab-pf-h', daily: 'lab-dy-h' }
const TABS = [
  ['overview', 'Overview'],
  ['week', 'Week'], // Weekly Trading Review V1: one account, one ET trading week, built from the existing engines
  ['performance', 'Performance'],
  ['daily', 'Daily review'],
  ['ideas', 'Trade setups'], // V1.7 user-facing name; the tab id, schema and storage keep 'ideas'
  ['save', 'Backup & restore'],
]

// Review-wide mobile UX (2026-11-23): when the save bar pins itself to the top of the screen. Pure, exported for tests.
//   feedback: the bar's message { text, level, ideaId }; quiet: it has faded (8 s); device / file: status classes
//   ('ok' | 'warn' | 'fail' | 'none'); phase: the device copy's phase; reconFailed: totals withheld
export function saveBarPinned({ feedback = {}, quiet = false, device = 'none', file = null, phase = 'ready', reconFailed = false } = {}) {
  const fresh = !quiet && Boolean(feedback.text) && (feedback.level === 'error' || feedback.level === 'warn' || Boolean(feedback.ideaId))
  return fresh || device === 'fail' || Boolean(reconFailed) || (phase !== 'ready' && (device === 'warn' || file === 'warn'))
}

function SaveBar({ s, ps, canExport, onExport, saving, reconFailed, onShowRecon, onShowIdea }) {
  // with the device copy working, autosave is the save and the file is an optional backup (secondary button)
  const backupOnly = ps.phase !== 'ready' || ps.save === 'failed'
  const [quiet, setQuiet] = useState(false)
  // the bar's live height (--lab-bar-live) keeps jump targets in the Review below it, not under it (components.css)
  const barRef = useRef(null)
  useEffect(() => trackStickyHeight(barRef.current, '--lab-bar-live'), [])
  useEffect(() => {
    setQuiet(false)
    const t = setTimeout(() => setQuiet(true), 8000)
    return () => clearTimeout(t)
  }, [s.feedback.seq])
  // the device copy's state (autosave) — "Saved" only after the browser committed the write
  const d = deviceStatus(ps, canExport)
  const status = { cls: d.cls, text: <>{d.text}{d.more ? <span className="lab-save__more">{d.more}</span> : null}{d.tail || null}</> }
  // when the device copy cannot be used, the backup FILE is the only save: show its state beside the device chip
  const fileStatus = ps.phase === 'ready' || ps.phase === 'starting' ? null
    : s.dirty ? { cls: 'warn', text: <>Unsaved<span className="lab-save__more"> changes</span></> }
      : s.history.unsaved ? { cls: 'warn', text: <>History not saved</> }
        : s.lastExport ? { cls: 'ok', text: s.history.source === 'restored' && !s.history.unsaved && s.lastExport.at === s.history.savedAt ? `Restored r${s.history.revision}` : s.lastExport.kind === 'history' ? `Download started ${hhmm(s.lastExport.at)}` : `Exported at ${hhmm(s.lastExport.at)}` }
          : { cls: 'none', text: canExport ? 'Nothing changed yet' : 'Nothing to save yet' }
  // Review-wide mobile UX (2026-11-23): the bar is pinned to the top of the screen ONLY while it needs the trader — a
  // failed or impossible save, work kept nowhere yet, a failed reconciliation. With everything saved it scrolls away with
  // the page, so it never sits over figures, controls or warnings. (Autosave's brief "Unsaved changes" between an edit
  // and its save does not pin it: the device copy is working.) The class is set here, not by a CSS sibling selector, so
  // the importer opening between the history block and the bar cannot change it.
  // review H1: the bar is also the only visible place for the answer to the trader's own action (a refused restore, a
  // failed download, the Show I# link): while a fresh warning / error / link is showing (its first 8 s) the bar stays
  // pinned so it is seen wherever the trader is on the page; once it has faded the bar is calm again
  const pinned = saveBarPinned({ feedback: s.feedback, quiet, device: d.cls, file: fileStatus ? fileStatus.cls : null, phase: ps.phase, reconFailed })
  // pinned <-> calm changes the bar's position, not always its size: measure again so jump targets clear it only when pinned
  useEffect(() => { measureStickyHeight(barRef.current, '--lab-bar-live') }, [pinned])
  return (
    <div className={`lab-bar${pinned ? ' lab-bar--pinned' : ' lab-bar--calm'}`} ref={barRef} data-testid="lab-bar">
      <div className="lab-bar__row">
        <span className={`lab-save lab-save--${status.cls}`}>{status.text}</span>
        {fileStatus ? <span className={`lab-save lab-save--file lab-save--${fileStatus.cls}`}>{fileStatus.text}</span> : null}
        {reconFailed ? <button type="button" className="lab-save lab-save--fail" onClick={onShowRecon}>Not reconciled</button> : null}
        {/* nothing to save yet (start screen): no disabled button taking a row — the chip says it */}
        {canExport || saving ? <button type="button" className={backupOnly ? 'primary lab-bar__save' : 'lab-btn lab-bar__save lab-bar__save--backup'} onClick={onExport} disabled={!canExport || saving} title="Download a backup file of your trading history">{saving ? 'Verifying…' : <>Save<span className="lab-save__more"> trading</span> history</>}</button> : null}
      </div>
      {/* the message fades from view on a phone after a few seconds (it stays readable to screen readers) so the
          sticky bar is one row; the "Show I#" button sits outside the live region so it is not read every time */}
      <div className={`lab-live-row ${quiet ? 'lab-live-row--quiet' : ''}`}>
        <div className={`lab-live lab-live--${s.feedback.level}`} role="status" aria-live="polite" aria-atomic="true">
          {s.feedback.text ? <span key={s.feedback.seq}>{s.feedback.text}</span> : null}
        </div>
        {s.feedback.ideaId ? <button type="button" className="lab-btn lab-live__go" onClick={() => onShowIdea(s.feedback.ideaId)}>Show {s.feedback.ideaId}</button> : null}
      </div>
    </div>
  )
}

// Import → Review results → Confirm trade ideas → Save review, with the one next action
function Journey({ lab, s, go, onExport, saved, unsaved, deviceOn = false, saveFailed = false, onRetry }) {
  const imported = s.lab.imports.length > 0
  const steps = [
    ['Import', imported],
    ['Review results', imported && lab.recon.ok],
    ['Saved', imported && saved],
  ]
  const current = steps.findIndex(([, done]) => !done)
  let next = null
  // a save problem comes before confirming ideas: work that is not kept anywhere is the first thing to fix
  if (imported && !lab.recon.ok) next = { text: 'Reconciliation failed: see what to do', action: () => go('overview', 'lab-recon'), label: 'Open Overview' }
  else if (deviceOn && saveFailed) next = { text: 'the latest changes are not saved on this device', action: onRetry, label: 'Try again' }
  else if (!deviceOn && unsaved) next = { text: 'Your trading history is not saved on this device', action: onExport, label: 'Save trading history' }
  // Review V2.1: the optional suggestions moved to where they belong — the imported day is the Import review's Reflect
  // step and the Latest trading day card; setup groups are on that card; importing is the Import CSV button beside the
  // history. This line now appears only for something that must be fixed.
  // Review V2: the Import → Review results → Saved step list is gone (the save bar says what is saved, the Import review
  // what still needs the trader): only the one next action stays, and nothing when there is none
  if (!next) return null
  return (
    <div className="lab-journey" data-step={steps[current] ? steps[current][0] : 'done'}>
      {next ? (
        <div className="lab-next"><span>Next: {next.text}.</span> <button type="button" className="lab-btn lab-btn--go" onClick={next.action}>{next.label}</button></div>
      ) : null}
    </div>
  )
}

// The storage truth, said once: a short visible phrase while the device copy works, the full state when it does not,
// and the long explanation behind "How your history is stored" (never removed, only folded).
function storageHeadline(ps) {
  return ps.phase === 'starting' ? 'Opening the history saved in this browser…'
    : ps.phase === 'archived' ? 'This account history is archived: kept in this browser, read-only.'
      : ps.phase !== 'ready' ? 'This browser is not keeping your history right now — use Save trading history to keep a copy.'
        : ps.save === 'failed' ? 'Your latest changes are not saved on this device yet.'
          : null
}

// V1.5 context bar: WHICH history, WHAT it covers, WHAT the figures show, WHERE it is kept — one block, read in a glance.
// facts = { ranges: [{ account, first, last }], files, scope, scopeNote, withheld } (display only: derived from rows the
// Lab already holds; one date range per account label)
const span = (x) => (x.first === x.last ? x.first : `${x.first} – ${x.last}`)
function LabContext({ history, onManage, ps, facts, importBar = null }) {
  const synced = useSyncedHistory()
  const head = storageHeadline(ps)
  return (
    <div className="lab-ctx">
      <HistoryLine history={history} onManage={onManage} />
      {importBar}
      {facts ? (
        <p className="lab-ctx__facts" data-testid="lab-ctx-facts">
          {facts.ranges.length === 1 ? <span className="lab-ctx__fact"><span className="lab-ctx__k">Saved history</span> {span(facts.ranges[0])}</span> : null}
          {facts.ranges.length > 1 ? (
            // several account labels: each label's own dates, never one range that reads as one account's history
            <span className="lab-ctx__fact" data-testid="lab-ctx-ranges">
              <span className="lab-ctx__k">Saved history · {facts.ranges.length} account labels, kept apart:</span>{' '}
              {facts.ranges.map((x, i) => <span key={x.account}>{i ? ' · ' : ''}<b>{x.account}</b> {span(x)}</span>)}
            </span>
          ) : null}
          <span className="lab-ctx__fact">{plural(facts.files, 'CSV file')}</span>
          {/* Review V2.1: what the figures cover is said beside the figures (Overview, Performance, Daily review) */}
          {facts.withheld ? <span className="lab-ctx__fact lab-ctx__fact--warn">Totals withheld: not reconciled</span> : null}
        </p>
      ) : null}
      <div className="lab-ctx__store" role="note">
        {head ? <><b className="lab-ctx__alert">{head}</b>{' '}<span className="lab-privacy__line">{synced === 'archived' ? 'A cloud copy was made of this history.' : synced ? 'Cloud sync is set up for this history.' : 'Nothing is uploaded and it is not a cloud backup.'}</span></>
          : <span className="lab-ctx__where">{synced === 'archived' ? 'On this device · a cloud copy was made of it' : synced ? 'On this device · cloud sync is set up for it' : 'On this device only · not a cloud backup'}</span>}
        <details className="lab-privacy__more">
          <summary>How your history is stored</summary>
          {synced ? (
            <span className="lab-privacy__long">{head ? null : <><b>Saved automatically in this browser.</b>{' '}</>}Your imported trades,
            ideas, notes, typed figures and export-boundary answers for this history are kept by this browser.{' '}
            {synced === 'archived' ? 'Cloud sync was set up for it while it was your current history: your account has a copy from then (Google’s cloud, encrypted by Google, not end-to-end).'
              : 'Cloud sync is set up for it: while sync runs, they are sent to your ScalpersCorner account (Google’s cloud, encrypted by Google, not end-to-end), and your other devices that sync this history receive them. The sync state in the header says when this device was last verified against it.'} Nothing goes to the cloud
            journal or the Shadow Ledger by itself, and nothing is sent to Tradovate. On this device it is kept separately for each
            sign-in, but not encrypted: anyone with access to this browser profile&apos;s files could still read it.{PERSIST_NOTE[ps.persisted] || ''} Use{' '}
            <b>Save trading history</b> to keep a backup file. Figures describe what happened; they do not predict anything.</span>
          ) : <span className="lab-privacy__long">{head ? null : <><b>Saved automatically in this browser, on this device only.</b>{' '}</>}Your imported trades, ideas, notes and typed
          figures are kept by this browser on this computer or phone and come back when you reopen the Lab. They are not
          uploaded: nothing goes to the cloud journal or the Shadow Ledger, and nothing is sent to Tradovate. This is not a
          cloud backup: another browser or device will not see it, and clearing this site&apos;s data removes it. It is kept
          separately for each sign-in, so someone else signing in on this browser does not see it — but it is not encrypted:
          anyone with access to this browser profile&apos;s files could still read it.{PERSIST_NOTE[ps.persisted] || ''} Use{' '}
          <b>Save trading history</b> to keep a backup file. Figures describe what happened; they do not predict anything.</span>}
        </details>
      </div>
    </div>
  )
}

// embedded = the Lab is its own view in the cockpit navigation: always open, no open/close toggle.
// storageScope: whose device copy (App passes the signed-in user's digest, the dev preview its own scope). The Lab
//   remounts when it changes (App keys it), so nothing of one user's history stays in memory for the next.
// createPersistence(scope, historyId): the device-copy controller (tests inject one over a fake IndexedDB)
// history: WHICH account history this Lab shows (histories.js) — { id, label, typeLabel, status, brokerLinked, activeLabel }
//   — or null (the standalone dev preview: one unnamed history). Only names and status: no trade data, no broker data.
// accounts: { onManage, onOpenActive, findElsewhere(lotKeys) } from the cockpit's account list, or null. findElsewhere
//   only reports fill pairs already in the trader's OTHER histories on this device, so an import can stop and ask.
// status: Review V2 — what needs the trader's attention (the cockpit's Import review + export-boundary questions), shown
//   right under the import bar, above the context, the save bar and the results. Display only: the Lab passes nothing back through it.
export default function TradeReviewLab({ defaultOpen = false, embedded = false, storageScope = null, history = null, accounts = null, ownerProven = false, createPersistence = defaultPersistence, status = null, task = null, execution = null, onFileRead = null }) {
  const synced = useSyncedHistory()
  // Execution Intelligence V1: the Execution tab exists when the app supplies this device's trade plans
  // Trading Intelligence V1: Findings sits beside Execution (it needs the same device records: plans, rules, adoptions)
  const tabs = execution ? [...TABS.slice(0, 3), ['findings', 'Findings'], ['execution', 'Execution'], ...TABS.slice(3)] : TABS
  const archived = Boolean(history && history.status === 'archived')
  const [openState, setOpen] = useState(defaultOpen || embedded)
  const open = embedded || openState
  const [tab, setTab] = useState('overview')
  // Daily Trading Workflow V1: a request to open Execution on one day's trades ({ day, account, seq })
  const [execFocus, setExecFocus] = useState(null)
  // Trading Intelligence V1: Findings' own view state (filters, an open confirmation) lives here, so opening a finding's
  // trades in the Review Desk and coming back finds the same filters and the same button; tradeSet = what the desk walks
  const [findUi, setFindUi] = useState({ filters: {}, ask: null, stop: null, returnTo: null })
  const [tradeSet, setTradeSet] = useState(null) // { label, keys, start, seq, returnTo, origin: 'findings' | 'week' }
  // Weekly review: the chosen account and week survive a visit to the Review Desk and back
  const [weekUi, setWeekUi] = useState({ account: null, week: null, returnTo: null })
  // consumed once: leaving the tab drops it, so a later visit by hand opens unfiltered (security review LOW)
  useEffect(() => { if (tab !== 'execution') setExecFocus(null) }, [tab])
  const tabRef = useRef(tab)
  tabRef.current = tab
  const [currentIdea, setCurrentIdea] = useState(null)
  const [detailKey, setDetailKey] = useState(null) // the trade shown in the read-only Trade detail panel
  const [shotsRev, setShotsRev] = useState(0) // Review Desk V3: the workstation re-reads this trade's screenshots after the detail closes
  const [focusReq, setFocusReq] = useState(null) // { id } of an element to focus after the next render
  const [importReq, setImportReq] = useState(0)
  const [evidenceOpen, setEvidenceOpen] = useState(false) // Overview › Fees & evidence (view state only)
  const [calFrom, setCalFrom] = useState(null) // V2.0: { account, onBack } when opened from the Dashboard's fee line
  const headRef = useRef(null)
  const tabRefs = useRef({})
  // the phone tab strip: the selected tab always in view (the strip scrolls, never the page) and its edges marked
  const tabStripRef = useRef(null)
  // the device copy (one controller per mounted Lab). Edits wait until its startup read has finished.
  const persistRef = useRef(null)
  if (!persistRef.current) persistRef.current = createPersistence(storageScope, history ? history.id : null, { archived, ownerProven })
  const persist = persistRef.current
  const ps = useSyncExternalStore(persist.subscribe, () => persist.state, () => persist.state)
  const [s, dispatch] = useReducer(reducer, persist.state.phase === 'starting' ? 'starting' : 'ready', initial)
  // V1.3 (D5): the Lab computes WITHOUT whole-history report figures typed in an earlier version (they are kept as
  // typed in the history and shown non-blocking below — review/reportFigures.js)
  const view = useMemo(() => withoutWholeHistoryFigures(s.lab), [s.lab])
  const lab = useMemo(() => deriveLab(view), [view])
  const refusedFiles = lab.recon.checks.some((c) => c.id === 'fill-pairing' && c.status === 'fail') // V2.0: files that contradict each other
  const wholeCmp = useMemo(() => (refusedFiles ? null : wholeHistoryComparison(s.lab, lab)), [s.lab, lab, refusedFiles])
  const [bsPrefill, setBsPrefill] = useState(null)
  // V1.2 view scope (review/scope.js): which saved rows Overview / Performance / Daily review describe. View state
  // only — never saved with the history, never a change to it.
  // Review Overview V2.1 (2026-11-15): starts on ALL SAVED HISTORY of the open evaluation — every saved row once (overlapping
  // imports never double-count, store.js), the only scope whole-history fees apply to. The owner incident 2026-10-30 (an
  // all-history total read as the last export) is answered by saying the scope first, beside the figures, with the latest
  // import's own figures one line below and one tap away (ScopeHeader). A scope the trader chooses is kept: a new import
  // never switches it silently (effect below).
  const [scopeReq, setScopeReq] = useState({ kind: 'all' })
  // the scope options: null = automatic (open when the view is not all saved history or carries a note), else the trader's
  const [scopeOpen, setScopeOpen] = useState(null)
  const scopeOpts = useMemo(() => scopeOptions(lab, view, scopeReq.account), [lab, view, scopeReq.account])
  const scope = useMemo(() => normalizeScope(scopeReq, scopeOpts), [scopeReq, scopeOpts])
  const scoped = useMemo(() => resolveScope(lab, view, scope), [lab, view, scope])
  const summaries = brokerSummariesOf(s.lab)
  const scopeFit = useMemo(() => summaryForScope(summaries, lab, scoped), [summaries, lab, scoped])
  const scopedA = useMemo(() => scopedAnalytics(lab, view, scoped, { singleAccount: scopeOpts.accounts.length <= 1, summaryFees: scopeFit ? scopeFit.summary.feesCents : null }),
    [lab, view, scoped, scopeOpts.accounts.length, scopeFit])
  // V1.7 (P0 audit 2026-11-02): the "Latest trading day" card never adds account labels together. With more than one
  // label, each label's own days come from the SAME engine, scoped to that label (scope.js: all of its saved rows)
  const latestByAccount = useMemo(() => {
    if (!lab.analytics || scopeOpts.accounts.length <= 1) return null
    return scopeOpts.accounts.map((account) => {
      const a = scopedAnalytics(lab, view, resolveScope(lab, view, { kind: 'all', account }), { singleAccount: false })
      return { account, daily: a ? a.daily : [], withheldFeeDays: a ? a.withheldFeeDays || [] : [] }
    })
  }, [lab, view, scopeOpts.accounts])
  // Commission calibration (review/feeView.js): the fees this scope has and where they come from. Read-only overlay.
  const feeView = useMemo(() => feeViewForScope(lab, view, scoped), [lab, view, scoped])
  const ledgers = useMemo(() => Object.fromEntries((lab.analytics ? scopeOpts.accounts : []).map((a) => [a, feeLedger(lab, view, a)])), [lab, view, scopeOpts.accounts])
  // the Lab as the scoped tabs see it: the scope's round trips and the existing analytics recomputed on them
  // Daily review rows keep the fee AS TYPED in their input (a fee withheld from a partial day is never shown as blank,
  // so it cannot be retyped over by mistake); only the net uses the scope's fees.
  const scopedLab = useMemo(() => {
    if (!scopedA) return lab
    const typed = s.lab.external.dayFeesCents
    const withheld = new Set(scopedA.withheldFeeDays)
    const daily = scopedA.daily.map((d) => (withheld.has(d.day) ? { ...d, feesCents: typed[d.day], netCents: null, feeWithheld: true } : d))
    const a = scopedA
    return { ...lab, trips: scoped.trips, tripsByKey: indexTrips(scoped.trips), analytics: { ...lab.analytics, overview: a.overview, daily, ideas: a.ideas, ideaSummary: a.ideaSummary, attempts: a.attempts, reentry: a.reentry, timeOfDay: a.timeOfDay, streaks: a.streaks, afterResult: a.afterResult, study: a.study, provisional: a.provisional } }
  }, [lab, scoped, scopedA, s.lab.external.dayFeesCents])
  // what Performance reads beside the trips: the scope's fees and the ideas wholly inside the scope
  const scopedState = useMemo(() => (scopedA ? { ...view, external: scopedA.external, decisions: scopedA.decisions } : view), [view, scopedA])
  // the context bar's facts (display only): trading days the saved rows cover, files read, and what the figures show —
  // the latest import vs all saved history said explicitly
  const ctxFacts = useMemo(() => {
    if (!s.lab.imports.length) return null
    const byAccount = new Map()
    for (const lot of lab.lots) {
      const d = rowDay(lot)
      if (!d) continue
      const x = byAccount.get(lot.accountLabel)
      if (!x) byAccount.set(lot.accountLabel, { account: lot.accountLabel, first: d, last: d })
      else { if (d < x.first) x.first = d; if (d > x.last) x.last = d }
    }
    const ranges = [...byAccount.values()].sort((a, b) => (a.account < b.account ? -1 : a.account > b.account ? 1 : 0))
    const imp = scope.importId ? s.lab.imports.find((i) => i.importId === scope.importId) : null
    const what = scope.kind === 'all' ? 'all saved history' : scope.kind === 'latest' ? 'the latest import only' : scope.kind === 'import' ? 'one import only' : `trading days ${scope.from} – ${scope.to}`
    const note = [imp ? `(${imp.fileName})` : scope.kind === 'all' ? null : '(not all saved history)', scopeOpts.accounts.length > 1 && scope.account ? `· ${scope.account}` : null].filter(Boolean).join(' ')
    return { ranges, files: s.lab.imports.length, scope: what, scopeNote: note, withheld: !lab.analytics }
  }, [s.lab.imports, lab.lots, lab.analytics, scope, scopeOpts.accounts.length])
  // a new import: its account label is shown (several labels are never added together); the KIND of scope the trader is on
  // stays — "all" stays all saved history, "latest" now means this file; one chosen import stays that import
  // (release gate 2026-11-15: adjusted DURING render, not in an effect — an effect left one committed render where the new
  // import showed under the previous label's scope; now the import and its label land in the same commit)
  const [seenImports, setSeenImports] = useState(s.lab.imports.length)
  if (s.lab.imports.length !== seenImports) {
    const n = s.lab.imports.length
    if (n > seenImports) { const account = s.lab.imports[n - 1].accountLabel; setScopeReq((r) => (r.kind === 'import' ? r : { ...r, account })) }
    setSeenImports(n)
  }
  // the account's latest import, for the line under the scope (only when the history holds more than one import)
  const latestScoped = useMemo(() => (scopeOpts.imports.length > 1 && scopeOpts.latestImportId ? resolveScope(lab, view, { kind: 'latest', account: scopeOpts.account, importId: scopeOpts.latestImportId }) : null), [lab, view, scopeOpts])
  const scopeKey = `${scope.kind}|${scope.account}|${scope.importId || ''}|${scope.from || ''}|${scope.to || ''}`
  const latestS = useRef(s)
  latestS.current = s
  const execRef = useRef(execution)
  execRef.current = execution

  // startup: read the device copy; restore it automatically when it verifies (archive.js rules), else explain
  useEffect(() => {
    let live = true
    const p = persist
    p.onExternalUpdate(async (rev) => {
      // another tab saved a newer copy and this tab has nothing unsaved: load it — unless a field in THIS (focused)
      // tab holds typed text not yet committed: then stop and ask instead
      if (typeof document !== 'undefined' && document.hasFocus && document.hasFocus() && latestS.current.draft) { p.markConflict(rev); return }
      const before = latestS.current.lab
      const r = await p.loadLatest()
      // an edit landed in this tab while the newer copy was being read: never load over it — stop and ask
      if (live && latestS.current.lab !== before) { p.markConflict(rev); return }
      if (live && r.kind === 'ok') { p.markCommitted({ lab: r.restored.state, baseline: r.restored.reviewBaseline }); dispatch({ type: 'restore', restored: r.restored, fromDevice: 'other-tab' }) }
    })
    if (p.state.phase === 'starting') {
      p.start().then((r) => {
        if (!live) return
        if (r.kind === 'ok') { p.markCommitted({ lab: r.restored.state, baseline: r.restored.reviewBaseline }); dispatch({ type: 'restore', restored: r.restored, fromDevice: 'startup' }) }
        else dispatch({ type: 'booted' })
      }).catch(() => { if (live) dispatch({ type: 'booted' }) }) // never left on "Opening…" (start() itself does not reject)
    }
    return () => { live = false }
  }, [persist])
  // close the database and channel when the Lab really unmounts (deferred: React StrictMode unmounts and remounts once)
  const closeTimer = useRef(null)
  useEffect(() => {
    clearTimeout(closeTimer.current)
    return () => { closeTimer.current = setTimeout(() => persist.close(), 0) }
  }, [persist])

  // AUTOSAVE: every change to the history (imports, ideas, notes, fees, stops, account labels, review marks, restores)
  // is handed to the controller, which writes the latest state in one serialised transaction at a time.
  useEffect(() => {
    if (s.boot !== 'ready') return
    if (s.readOnly) return // archived: nothing is written (and a review-baseline sync is not a change of the trader's)
    if (!sessionHasWork(s.lab) && !persist.state.localRevision) return // nothing to keep yet: no empty copy is created
    persist.request({ lab: s.lab, baseline: s.baseline, archiveId: s.history.archiveId, revision: s.history.revision })
  }, [s.lab, s.baseline, s.boot, s.readOnly]) // eslint-disable-line react-hooks/exhaustive-deps
  // the current device copy cannot be read: find out whether the version it replaced ('previous') still can
  const [previous, setPrevious] = useState(null)
  const unreadable = ps.phase === 'corrupt' || ps.phase === 'incompatible'
  useEffect(() => {
    if (!unreadable) { setPrevious(null); return undefined }
    let live = true
    persist.loadPrevious().then((r) => { if (live) setPrevious(r.kind === 'ok' ? r : null) })
    return () => { live = false }
  }, [unreadable, persist])
  const openPrevious = () => {
    if (!previous) return
    // into this tab only — the device keeps the unreadable copy until the trader chooses "Keep"
    dispatch({ type: 'restore', restored: previous.restored, fromDevice: 'previous' })
  }
  const downloadUnreadable = async () => {
    const u = await persist.unreadableCopies()
    if (!u || (!u.current && !u.setAside.length)) { dispatch({ type: 'feedback', level: 'info', text: 'There is no unreadable copy on this device to download.' }); return null }
    const now = new Date().toISOString()
    const name = `unreadable-history-copies-${now.slice(0, 10)}-${now.slice(11, 13)}${now.slice(14, 16)}.json`
    // values JSON cannot hold (BigInt, Map, cycles…) are written as descriptions — and then the copies are NOT
    // removable from the device, because the download does not hold them exactly
    const seen = new WeakSet()
    const safe = (k, v) => {
      if (typeof v === 'bigint') return `[BigInt ${v}]`
      if (v && typeof v === 'object') { if (seen.has(v)) return '[repeated or circular value]'; seen.add(v) }
      if (v instanceof Map) return { '[Map]': [...v.entries()] }
      if (v instanceof Set) return { '[Set]': [...v.values()] }
      return v
    }
    let text
    try { text = JSON.stringify({ kind: 'trading-cockpit/unreadable-device-copies', exportedAt: now, note: 'Private trading record: copies of the Trade Review Lab history this browser could not read. Kept for inspection; not restorable as they are.', current: u.current, setAside: u.setAside }, safe) } catch {
      dispatch({ type: 'feedback', level: 'error', text: 'The unreadable copies could not be written to a file. Nothing was downloaded or removed.' }); return null
    }
    downloadText(text, name)
    const exact = u.setAside.every(survivesJson)
    dispatch({ type: 'feedback', level: exact ? 'ok' : 'warn', text: `Download started: ${name}. Check that it arrived in your downloads folder.${exact ? '' : ' Some set-aside data cannot be written exactly to a file, so those copies stay on this device.'}` })
    return exact && u.keys.length ? { keys: u.keys, count: u.keys.length } : null
  }
  const removeSetAside = async (keys) => {
    const ok = await persist.removeSetAside(keys)
    dispatch({ type: 'feedback', level: ok ? 'ok' : 'warn', text: ok ? 'The set-aside copies were removed from this device.' : 'Nothing was removed: the set-aside copies changed since the download — download again.' })
  }

  // the legacy UNSCOPED copy (first candidate, before histories were separated per sign-in): offered once ready, only
  // ever imported on the trader's explicit, confirmed choice; the legacy copy itself is never written or deleted
  const [legacy, setLegacy] = useState(null)
  const legacyAsked = useRef(false)
  useEffect(() => {
    if (s.boot !== 'ready' || ps.phase !== 'ready' || legacyAsked.current) return undefined
    legacyAsked.current = true
    let live = true
    persist.legacyOffer().then((o) => { if (live) setLegacy(o) }).catch(() => {})
    return () => { live = false }
  }, [s.boot, ps.phase, persist])
  // 'imported' is recorded only once the imported history is SAVED for this user (its archive id committed); if that
  // save fails or conflicts, nothing is recorded and the offer comes back
  const [legacyImport, setLegacyImport] = useState(null) // { archiveId, fingerprint } waiting for its save
  const importLegacy = async () => {
    if (!legacy || legacy.kind !== 'ok' || archived) return
    if (history && accounts && accounts.isCurrent) {
      dispatch({ type: 'reading', on: true })
      let current = false
      try { current = await accounts.isCurrent(history.id) } finally { dispatch({ type: 'reading', on: false }) }
      if (!current) { dispatch({ type: 'feedback', level: 'error', text: 'The earlier copy was not imported: this history is no longer your current account.' }); return }
    }
    setLegacyImport({ archiveId: legacy.restored.meta.archiveId, fingerprint: legacy.fingerprint })
    dispatch({ type: 'restore', restored: legacy.restored, fromDevice: 'legacy' })
  }
  useEffect(() => {
    if (!legacyImport) return
    if (ps.phase === 'ready' && ps.save === 'saved' && ps.archiveId === legacyImport.archiveId && !persist.hasPending) {
      const { fingerprint } = legacyImport
      persist.decideLegacy('imported', fingerprint).then((ok) => { if (ok) setLegacy(null); setLegacyImport(null) })
    } else if (ps.save === 'failed' || (ps.phase !== 'ready' && ps.phase !== 'starting')) {
      setLegacyImport(null) // not saved: the offer stays, so the trader can try again
    }
  }, [legacyImport, ps.phase, ps.save, ps.archiveId, persist])
  const declineLegacy = async () => {
    if (!legacy) return
    await persist.decideLegacy('declined', legacy.fingerprint)
    setLegacy(null)
  }

  // keep the archive identity in step with the device copy, so a backup file continues the same history
  useEffect(() => {
    if (ps.archiveId && ps.save === 'saved') dispatch({ type: 'deviceSaved', archiveId: ps.archiveId, revision: ps.archiveRevision || 0 })
  }, [ps.archiveId, ps.archiveRevision, ps.save])

  // the header's "Trade Review Lab" entry (and a #trade-review-lab link) open the Lab and move focus to it
  useEffect(() => {
    const openHere = (target, arg = null) => {
      setOpen(true)
      // 2026-11-14 (Session Check V3 gate): from Session Check's "After trading · Import your CSV": straight to the
      // importer (opened and focused, as the Import CSV button does — nothing is read until a file is chosen), with the
      // way back to the check
      // (the way back to the check is the cockpit's own back link above the Review — App.jsx)
      if (target === 'import') { setImportReq((n) => n + 1); return }
      // Review V2.1 (blind returning test): the cockpit left the Review — an importer left open closes, so the next visit
      // opens on the results (a file with problems or warnings keeps it open: it still needs the trader)
      if (target === 'away') { if (!autoOpenRef.current) setAddOpen(false); return }
      // V2.0: from the Dashboard's fee line: the section, on its tab, for that label, with the way back
      if (target === 'calibration') { setCalFrom(arg); setTab('overview'); setFocusReq({ id: 'lab-fees-h', scroll: 'start' }); return }
      // Review V2.1: back to the Import review (it lives on Overview, under the results)
      if (target === 'status') { setTab('overview'); setFocusReq({ id: 'ir-h', scroll: 'start' }); return }
      // Daily Trading Workflow V1: Today / the import -> Execution (plans and R), on that day's trades when given
      if (target === 'execution') {
        if (latestS.current.lab.imports.length && execRef.current) { setExecFocus((f) => ({ day: (arg && arg.day) || null, account: (arg && arg.account) || null, seq: ((f && f.seq) || 0) + 1 })); setTab('execution'); setFocusReq({ id: arg && arg.day ? 'exi-tr-h' : 'exi-h', scroll: 'start' }) } else setFocusReq({ id: 'lab-title', scroll: 'start' })
        return
      }
      if ((target === 'performance' || target === 'ideas') && latestS.current.lab.imports.length) { setTab(target); setFocusReq({ id: `lab-tab-${target}`, scroll: 'start' }) } else setFocusReq({ id: 'lab-title', scroll: 'start' })
    }
    const unregister = registerLabOpener(openHere)
    if (typeof window !== 'undefined' && window.location.hash === `#${LAB_ANCHOR}`) openHere()
    const onHash = () => { if (window.location.hash === `#${LAB_ANCHOR}`) openHere() }
    window.addEventListener('hashchange', onHash)
    return () => { unregister(); window.removeEventListener('hashchange', onHash) }
  }, [])
  useEffect(() => {
    if (!focusReq) return
    const el = document.getElementById(focusReq.id)
    // Review V2.1: a target on another tab: that tab opens first, then the same request runs again
    const panel = el ? el.closest('[role=tabpanel]') : null
    if (panel && panel.hidden && panel.id.startsWith('lab-panel-')) { setTab(panel.id.slice('lab-panel-'.length)); setFocusReq({ ...focusReq }); return }
    if (el) {
      // Review V2: a jump into a folded group opens it first (never focus into something closed)
      for (let d = el.parentElement ? el.parentElement.closest('details') : null; d; d = d.parentElement ? d.parentElement.closest('details') : null) {
        const sum = d.querySelector(':scope > summary')
        if (sum && sum.contains(el)) continue // its own summary: focusing it never opens it
        if (!d.open) { d.open = true; if (d.id === 'lab-evidence') setEvidenceOpen(true) }
      }
      // the save bar's height now (the Review may have been hidden until this same task): jump targets land below it
      if (focusReq.scroll) measureStickyHeight(document.querySelector('#lab-body > .lab-bar'), '--lab-bar-live')
      if (focusReq.scroll) el.scrollIntoView({ block: focusReq.scroll })
      el.focus({ preventScroll: true })
    }
    setFocusReq(null)
  }, [focusReq])

  // unsaved-work safety: tell the shell (sign-out warning) and the browser (reload / close warning). With the device
  // copy working, "unsaved" = not yet committed on this device; without it, not yet saved to a file (as before).
  const deviceOn = ps.phase === 'ready'
  const fileUnsaved = (s.dirty || s.history.unsaved) && sessionHasWork(s.lab)
  const deviceUnsaved = deviceOn && (ps.save === 'saving' || ps.save === 'unsaved' || ps.save === 'failed' || (ps.save === 'idle' && sessionHasWork(s.lab)))
  const anyUnsaved = s.boot === 'ready' && (s.draft || (deviceOn ? deviceUnsaved : fileUnsaved) || (ps.phase === 'archived' && persist.hasPending && !s.recovered))
  useEffect(() => {
    setReviewUnsaved(anyUnsaved)
    if (!anyUnsaved) return undefined
    const warn = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [anyUnsaved])
  useEffect(() => () => setReviewUnsaved(false), [])

  // "Start fresh account" (cockpit account list) first asks the Lab to finish saving: everything it holds must be
  // committed on this device, and nothing may be half-entered — never silently left behind
  useEffect(() => registerLabFlusher(async () => {
    const cur = latestS.current
    // still opening: nothing can have been entered yet (edits wait for the startup read), so nothing is left behind
    if (cur.boot !== 'ready') return { ok: true, historyId: history ? history.id : null, localRevision: null }
    // archived (read-only): nothing to save into it; changes this tab still holds must be kept or explicitly left first
    if (persist.state.phase === 'archived') {
      if (persist.hasPending && !cur.recovered) return { ok: false, message: 'this tab still holds changes that were not saved because the history was archived — in the Trade Review Lab, save them as a separate archived history, download them, or choose to leave them' }
      return { ok: true, historyId: history ? history.id : null, localRevision: null }
    }
    if (cur.reading) return { ok: false, message: 'the Trade Review Lab is still reading a CSV — wait for it to finish' }
    if (cur.held) return { ok: false, message: 'an import in the Trade Review Lab is waiting for your decision — import or cancel it first' }
    if (cur.draft) return { ok: false, message: 'something typed in the Trade Review Lab is not applied yet (a note, a fee or a figure) — apply it (Enter, or leave the field) first' }
    const r = await persist.flush()
    if (!r.ok) return { ok: false, message: persist.state.phase === 'conflict' ? 'the history was changed in another tab — open the Lab and load the latest copy first' : `the Trade Review Lab could not save its latest changes (${r.message}) — open the Lab to fix it first` }
    if (latestS.current.draft || latestS.current.held) return { ok: false, message: 'something new was entered in the Trade Review Lab meanwhile — try again' }
    return { ok: true, historyId: history ? history.id : null, localRevision: r.localRevision }
  }), [persist]) // eslint-disable-line react-hooks/exhaustive-deps

  const sealedHere = ps.phase === 'archived'
  useEffect(() => { dispatch({ type: 'readOnly', on: archived || sealedHere }) }, [archived, sealedHere])
  // changes this tab made that the archived history refused: kept for the trader to recover, never dropped silently
  const strandedWork = sealedHere && persist.hasPending && !s.recovered
  // sealed while this tab's view may be stale: ask the account list itself (fails closed: "archived elsewhere")
  const [listedCurrent, setListedCurrent] = useState(false)
  useEffect(() => {
    if (!sealedHere || !history || !accounts || !accounts.isCurrent) { setListedCurrent(false); return undefined }
    let live = true
    accounts.isCurrent(history.id).then((c) => { if (live) setListedCurrent(c === true) }, () => { if (live) setListedCurrent(false) })
    return () => { live = false }
  }, [sealedHere, history && history.id, history && history.status]) // eslint-disable-line react-hooks/exhaustive-deps
  const recoveryText = () => {
    const meta = { archiveId: newArchiveId(), revision: 1, savedAt: new Date().toISOString(), commit: APP_COMMIT }
    // exactly the change storage refused (the controller's held snapshot), else what this tab shows
    const held = persist.pendingSnapshot
    const r = prepareArchive(held ? held.lab : latestS.current.lab, meta, held ? held.baseline : latestS.current.baseline)
    return r.error ? null : { text: r.text, name: archiveFilename(meta.savedAt, 1).replace(/^trading-history-/, 'trading-history-unsaved-changes-') }
  }
  const recoverAsArchived = async () => {
    const r = recoveryText()
    if (!r || !accounts || !accounts.saveRecovery) { dispatch({ type: 'feedback', level: 'error', text: 'The changes could not be packed into a history file. Use Download instead.' }); return }
    const res = await accounts.saveRecovery(r.text, `${historyNameOf(history)} (changes from another tab)`.slice(0, 60))
    if (!res.ok) { dispatch({ type: 'feedback', level: 'error', text: `Not saved: ${res.message}. Use Download instead.` }); return }
    dispatch({ type: 'recovered' })
    dispatch({ type: 'feedback', level: 'ok', text: 'Your changes from this tab were saved as a separate archived history (see Accounts & backup).' })
  }
  const recoverDownload = () => {
    const r = recoveryText()
    if (!r) { dispatch({ type: 'feedback', level: 'error', text: 'The changes could not be packed into a history file.' }); return }
    downloadText(r.text, r.name)
    dispatch({ type: 'recovered' })
    dispatch({ type: 'feedback', level: 'ok', text: `Download started: ${r.name}. Check that it arrived; restore it later with “Restore a backup as an archived history”.` })
  }
  const reopenHere = async () => {
    const r = accounts && accounts.reopen ? await accounts.reopen(history.id) : { ok: false, message: 'not available' }
    if (!r.ok) { dispatch({ type: 'feedback', level: 'warn', text: `Not reopened: ${r.message}.` }); return }
    const res = await persist.resume()
    if (!res.ok) { dispatch({ type: 'feedback', level: 'warn', text: 'Not reopened yet: try again in a moment — your changes are still held in this tab.' }); return }
    dispatch({ type: 'recovered', on: false }) // a later archive of it must offer recovery again
    dispatch({ type: 'feedback', level: 'ok', text: 'Reopened: this is your current account again, and your changes are being saved.' })
  }

  // Today's Performance line (labBridge): counts and dates only, and only from a reconciled history
  useEffect(() => {
    if (!lab.analytics) { setLabSummary(null); return }
    // the account Performance opens on (D1 / never combined silently): the most recently traded label
    const labels = [...new Set(lab.trips.map((t) => t.accountLabel))]
    const recent = labels.length > 1 ? [...lab.trips].sort((a, b) => b.exitMs - a.exitMs)[0].accountLabel : null
    const days = lab.trips.filter((t) => !t.provisional && (!recent || t.accountLabel === recent)).map((t) => t.entryTradingDay).sort()
    setLabSummary({ trades: days.length, firstDay: days[0], lastDay: days[days.length - 1] })
  }, [lab])
  useEffect(() => () => setLabSummary(null), [])
  // Session Check's after-the-session comparison (labBridge): per exit trade date, counts only. A provisional round
  // trip is counted separately, never as a settled trade; a loser is gross < 0 (before commission — fees are per day).
  // S6: also break-even trips (0 before fees: a loss once any commission is charged), trips the files alone do not prove
  // complete (journalCandidates' completeness — the CSV states no export range), and whether that day's fees were entered.
  // computed ONCE per change and shared by the day counts and Journal sync (S6 safety review: it is the costly pass)
  const ownerFlatNow = useSyncExternalStore(subscribeOwnerFlatTrips, getOwnerFlatTrips, getOwnerFlatTrips)
  const jcand = useMemo(() => (s.lab.imports.length ? journalCandidates(lab, { historyId: history ? history.id : null, readOnly: s.readOnly, lotImports: s.lab.lotImports, imports: s.lab.imports, state: { imports: s.lab.imports, lots: s.lab.lots, identityLinks: s.lab.identityLinks } }) : null),
    [lab, s.lab.imports, s.lab.lotImports, s.lab.lots, s.lab.identityLinks, s.readOnly, history && history.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const counts = labDayCounts(lab, jcand, s.lab.external && s.lab.external.dayFeesCents, ownerFlatNow) // review/dayCounts.js
    // 2026-11-12: each trade date also carries its fees across every account label, from the fee selector (tradeDateFees.js):
    // supplied / estimated / unknown / conflict — the Session Declaration reads this, so it agrees with the Lab and Today
    const withFees = counts ? Object.fromEntries(Object.entries(counts).map(([d, r]) => [d, { ...r, fee: tradeDateFees(ledgers, d) }])) : counts
    setLabDayCounts(withFees, storageScope ? { scope: storageScope, historyId: history ? history.id : null } : null)
  }, [lab, jcand, s.lab.external, ledgers, storageScope, history && history.id, ownerFlatNow]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => setLabDayCounts(null), [])
  // Journal sync (labBridge): this history's candidates, in memory only — the shell sends nothing until the trader
  // reviews and confirms. No imports yet -> nothing published.
  useEffect(() => {
    setLabJournalCandidates(jcand)
  }, [jcand])
  // V1.3 (D1): the owner's trip annotations for the Journal's confirmation prefill — only from a reconciled history
  useEffect(() => {
    setLabTripNotes(lab.analytics ? labTripNotes(lab.trips, s.lab.decisions, (s.lab.external && s.lab.external.dayFeesCents) || {}) : null)
  }, [lab, s.lab.decisions, s.lab.external]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => setLabTripNotes(null), [])
  // V1.4: the execution snapshot for Insights and the Journal (labBridge) — the same engines and view the Lab's own
  // figures use, per account label; withheld while reconciliation fails
  const ownerFlat = useSyncExternalStore(subscribeOwnerFlatTrips, getOwnerFlatTrips, getOwnerFlatTrips)
  const histInfo = history ? { label: history.label || null, archived: history.status === 'archived' } : null
  const execSnap = useMemo(() => executionSnapshot(lab, view, jcand, { summaries: brokerSummariesOf(s.lab), ownerFlat, history: histInfo }),
    [lab, view, jcand, s.lab.brokerSummaries, ownerFlat, histInfo && histInfo.label, histInfo && histInfo.archived]) // eslint-disable-line react-hooks/exhaustive-deps
  // tagged with the device-copy scope it belongs to: the shell ignores a snapshot of another signed-in user (sec L1)
  useEffect(() => { setLabExecution(execSnap ? { ...execSnap, scope: storageScope || null } : null) }, [execSnap, storageScope])
  // the Lab's Overview and Insights › Execution count win/loss over different trips until every boundary is proven
  // per account label (the Overview never combines accounts)
  const execGap = useMemo(() => {
    if (!execSnap || execSnap.status !== 'ready') return null
    const rows = execSnap.accounts.map((x) => {
      const b = x.coverage.boundary || {}
      return { account: x.account, lab: x.coverage.labSettled, counted: x.coverage.counted, check: b.check || 0, other: (b.edge || 0) + (b.ineligible || 0) }
    }).filter((g) => g.lab > g.counted)
    return rows.length ? rows : null
  }, [execSnap])
  useEffect(() => () => setLabExecution(null), [])
  // first-run welcome (App.jsx): empty or not, once this device's copy has loaded; tagged with its scope like the snapshot
  const loaded = s.boot === 'ready' && ps.phase !== 'starting'
  const hasWork = sessionHasWork(s.lab)
  useEffect(() => { setLabWorkspace(loaded && storageScope ? { scope: storageScope, state: hasWork ? 'has' : 'empty' } : null) }, [loaded, hasWork, storageScope])
  useEffect(() => () => setLabWorkspace(null), [])
  useEffect(() => () => setLabJournalCandidates(null), [])

  // review baseline: record a fingerprint when a trade is first annotated; flag annotated trades a later import changed
  useEffect(() => {
    const next = syncBaseline(s.baseline, s.lab.decisions, lab.tripsByKey)
    if (next !== s.baseline) dispatch({ type: 'baseline', baseline: next })
  }, [s.baseline, s.lab.decisions, lab.tripsByKey])
  const flags = useMemo(() => reviewFlags(s.baseline, s.lab.decisions, lab.tripsByKey), [s.baseline, s.lab.decisions, lab.tripsByKey])
  const onMarkReviewed = (keys) => dispatch({ type: 'reviewed', baseline: markReviewed(s.baseline, keys, lab.tripsByKey) })

  // Save trading history: build -> serialise -> parse -> verify, THEN download. A file that would not restore is
  // never offered. The browser takes the download from here; the Lab cannot see whether the file arrived.
  const [saving, setSaving] = useState(false)
  const latestLab = useRef(s.lab)
  latestLab.current = s.lab
  const saveHistory = () => {
    if (saving) return
    persist.askPersistence() // a user gesture (see lab-body)
    setSaving(true)
    setTimeout(() => {
      const meta = { archiveId: s.history.archiveId || newArchiveId(), revision: (s.history.revision || 0) + 1, savedAt: new Date().toISOString(), commit: APP_COMMIT }
      const lab = latestLab.current // the session as it is NOW, not as it was at the click
      const res = prepareArchive(lab, meta, s.baseline)
      if (res.error) { dispatch({ type: 'historyFailed', text: `Trading history not saved: ${res.error}` }); setSaving(false); return }
      const name = archiveFilename(meta.savedAt, meta.revision)
      downloadText(res.text, name)
      dispatch({ type: 'historySaved', meta, name, payloadSha256: res.archive.manifest.payloadSha256, lab })
      setSaving(false)
    }, 0)
  }

  // after an import: the first one lands on Overview; one that leaves the session unreconciled is announced
  const importCount = s.lab.imports.length
  const lastImports = useRef(importCount)
  const lastGen = useRef(s.gen)
  useEffect(() => {
    const before = lastImports.current
    lastImports.current = importCount
    // a restore (from this device or a file) replaced the session: not an import, its own message stands
    if (lastGen.current !== s.gen) {
      lastGen.current = s.gen
      const fromStart = importCount > 0 && before === 0
      if (fromStart) setTab('overview')
      // the control that was pressed is gone (start screen replaced by the tabs, or the question closed): focus the
      // Overview tab, or the history heading when the Lab stays where it was — after this render, never into a hidden panel
      if (s.restoreFocus === s.gen) setFocusReq({ id: fromStart ? 'lab-tab-overview' : 'hist-h' })
      return
    }
    if (importCount <= before) return
    if (before === 0) { setTab('overview'); setFocusReq({ id: 'lab-tab-overview' }) }
    // Review V2.1: a clean import closes the importer so the results lead again — the tab stays the trader's; focus goes to
    // what its figures now cover (the Import CSV button on a tab without figures). A file with problems or warnings keeps
    // it open (autoOpen).
    else if (!autoOpenRef.current) { setAddOpen(false); setFocusReq({ id: SCOPE_HEAD[tabRef.current] || 'lab-importbar-btn', scroll: 'start' }) }
    if (!lab.recon.ok) {
      const n = lab.recon.checks.filter((c) => c.status === 'fail').length
      dispatch({ type: 'feedback', level: 'warn', text: `${s.lab.imports.at(-1).fileName} was read, but ${n === 1 ? 'one reconciliation check failed' : `${n} reconciliation checks failed`}. Totals are withheld; what to do is under Reconciliation in Overview.` })
    }
  }, [importCount, lab.recon, s.lab.imports, s.gen])

  const canExport = sessionHasWork(s.lab)
  const exportPkg = () => {
    const now = new Date().toISOString()
    const name = packageFilename(now)
    downloadJson(buildPackage(s.lab, now), name)
    dispatch({ type: 'exported', at: now, name })
  }
  const markDraft = () => { if (!s.dirty || !s.draft) dispatch({ type: 'touch' }) }
  const go = (t, focusId) => { setTab(t); setFocusReq({ id: focusId || `lab-tab-${t}`, scroll: focusId ? 'start' : undefined }) }
  const showIdea = (id) => { setCurrentIdea(id); setTab('ideas'); setFocusReq({ id: `lab-idea-${id}`, scroll: 'center' }) }
  const showTrade = (key) => setDetailKey(key)
  // a restore, a saved-review load or a clear replaces the session: an open Trade detail closes with it
  useEffect(() => { setDetailKey(null) }, [s.gen])
  // the panel reads THIS history only: a trade another restore or import removed shows "not in this history"
  const detail = useMemo(() => (detailKey ? tradeDetail(lab, view, detailKey) : null), [detailKey, lab, view])
  // Historical candles for Trade detail: a candle file the trader loads (review/candlePack.js), kept in MEMORY for this
  // session only — never stored, uploaded or fetched (candle storage HELD; no provider connected). A refused file
  // leaves the previous one in place.
  const [candles, setCandles] = useState({ series: [], fileName: null, error: null })
  // a replaced session (clear, restore, package) starts without the previous one's candle file (S8 financial review LOW)
  const firstGen = useRef(s.gen)
  useEffect(() => { if (s.gen !== firstGen.current) setCandles({ series: [], fileName: null, error: null }) }, [s.gen])
  const loadCandles = async (file) => {
    if (!file) return
    if (file.size > MAX_PACK_CHARS) { setCandles((c) => ({ ...c, error: `${file.name}: ${(file.size / 1e6).toFixed(1)} MB; the limit is 20 MB — split it into smaller packs` })); return }
    const gen = latestS.current.gen
    let text
    try { text = await readFileText(file) } catch { setCandles((c) => ({ ...c, error: `${file.name}: the file could not be read` })); return }
    if (latestS.current.gen !== gen) return // the session was cleared or replaced while the file was read: never carried into the new one
    const r = parseCandlePack(text)
    setCandles((c) => (r.ok ? { series: r.series, fileName: file.name, error: null } : { ...c, error: `${file.name}: ${r.errors.slice(0, 3).join('; ')}` }))
  }
  // the request file names the exact contract and minutes only (no prices, P&L, account or fills)
  const downloadCandleRequest = (trip) => downloadJson(buildRequestFile([trip]), `candle-request-${trip.symbol}-${trip.tradingDay}.json`)

  // arrow keys move between tabs (automatic activation), Home / End jump to the ends
  const onTabKey = (e) => {
    const i = tabs.findIndex(([k]) => k === tab)
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key]
    if (to == null) return
    e.preventDefault()
    const k = tabs[(to + tabs.length) % tabs.length][0]
    setTab(k)
    tabRefs.current[k]?.focus()
  }

  const started = s.lab.imports.length > 0
  // phone tab strip: bring the selected tab into view whenever it changes (a tab chosen from elsewhere — Findings' Inspect,
  // a jump to Execution — included) and keep the edge marks true on resize / rotation
  useEffect(() => {
    const strip = tabStripRef.current
    if (!strip) return undefined
    const sync = (smooth) => { revealTab(strip, tabRefs.current[tab], { smooth }); markEdges(strip) }
    sync(!prefersLessMotion())
    // review M2: the strip's own width changes too (fonts arriving, a tab's unsaved / review badge, text size, the Lab
    // shown after mounting hidden) — observe the strip itself, not only the window
    const onResize = () => sync(false)
    window.addEventListener('resize', onResize)
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => markEdges(strip)) : null
    if (ro) { ro.observe(strip); for (const el of strip.children) ro.observe(el) }
    let live = true
    if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (live) sync(false) }).catch(() => {})
    return () => { live = false; window.removeEventListener('resize', onResize); if (ro) ro.disconnect() }
  }, [tab, started, tabs.length, anyUnsaved, flags.length])
  // Review V2 (financial-integrity review H1/M2/M3): a WARNING inside Fees & evidence is never hidden — it is named on
  // the group's line and the group opens for it; only the tools fold. Same derivations the sections themselves use.
  const jsyncNow = useSyncExternalStore(subscribeJournalSyncStatus, getJournalSyncStatus, getJournalSyncStatus)
  const evidenceAlerts = useMemo(() => {
    if (!started) return []
    const out = []
    const differ = lab.analytics ? summaries.map((x) => reconcileSummary(x, lab)).filter((r) => r.status === 'differs').length : 0
    if (differ) out.push(`${plural(differ, 'broker summary', 'broker summaries')} ${differ === 1 ? 'does' : 'do'} not match`)
    const gaps = dateCoverage(s.lab, lab.trips).reduce((n, a) => n + (a.counts ? a.counts.notCovered : 0), 0)
    if (gaps) out.push(`${plural(gaps, 'date')} not covered by any export`)
    if (jsyncNow && jsyncNow.csvOff === 'unknown') out.push('Journal sync paused')
    else if (jsyncNow && jsyncNow.csvOff) out.push('Journal sync off after a reset')
    else if (jsyncNow && jsyncNow.loaded && lab.recon.ok && jsyncNow.conflicts) out.push(`${plural(jsyncNow.conflicts, 'Journal conflict')} to review`)
    return out
  }, [started, lab, summaries, s.lab, jsyncNow])
  const alertKey = evidenceAlerts.join('|')
  // a NEW warning opens the group in the SAME render that shows it (release gate 2026-11-15: an effect left one committed
  // render with the warning on the closed line and the group still closed)
  const [seenAlerts, setSeenAlerts] = useState('')
  if (alertKey !== seenAlerts) { setSeenAlerts(alertKey); if (alertKey) setEvidenceOpen(true) }
  // Review V2: the closed "Fees & evidence" group says what is inside it, so nothing important hides behind it
  const evidenceStatus = (() => {
    const rates = feeRatesOf(s.lab).length
    const parts = [
      rates ? `${plural(rates, 'fee rate')} saved` : 'no fee rate saved',
      plural(summaries.length, 'broker summary', 'broker summaries'),
      ctxFacts ? plural(ctxFacts.files, 'CSV file') : null,
    ]
    return parts.filter(Boolean).join(' · ')
  })()
  // V1.6 (owner finding 2026-11-02): "Import CSV" is a primary action — one persistent button at the top of the Review
  // screen opens the importer (the "Add a CSV" section once the history holds data) and focuses it. Adding never replaces
  // or clears anything: rows already imported are counted once, as before.
  // ONE source for whether "Add a CSV" is open (code review 2026-11-02): it opens by itself when the last import left
  // problems or a warning, closes after a clean import, and the button / the summary set it otherwise
  const autoOpen = Boolean((s.problems && ((s.problems.errors || []).length || (s.problems.warnings || []).length)) || (s.notices[0] && (s.notices[0].level === 'warn' || s.notices[0].level === 'error')))
  const [addOpen, setAddOpen] = useState(autoOpen)
  useEffect(() => { setAddOpen(autoOpen) }, [s.gen, autoOpen])
  const autoOpenRef = useRef(autoOpen)
  autoOpenRef.current = autoOpen
  const readOnly = archived || sealedHere
  const openImport = () => {
    if (readOnly) { setFocusReq({ id: 'lab-readonly-note', scroll: 'start' }); return }
    if (started) setAddOpen(true)
    setFocusReq({ id: 'lab-import-h', scroll: 'start' })
  }
  // a request from Session Check runs once, after this device's saved history has been read (the importer shows then)
  const importDone = useRef(0)
  useEffect(() => {
    if (!importReq || importReq === importDone.current || s.boot === 'starting') return
    importDone.current = importReq
    openImport()
  }, [importReq, s.boot]) // eslint-disable-line react-hooks/exhaustive-deps
  // ONE scope header, rendered inside the active scoped tab only (directly above the figures it governs; unique ids).
  // Review V2.1: what the figures cover is said first in one line; the options open on request, and by themselves when
  // the view is a subset or carries a note (a cut round trip, a withheld fee, an idea across its edge)
  const scopeNotes = Boolean(scoped.partialTrips.length || scoped.cutDays.length || scoped.scope.note || (scopedA && (scopedA.withheldFeeDays.length || scopedA.edgeIdeas)))
  // a NEW note (another file, fee or idea changes what the view leaves out) opens the options again, even after the trader
  // hid them (financial review L1): a note is never kept closed because of an earlier choice
  const scopeNoteKey = scopeNotes ? [scoped.partialTrips.length, scoped.cutDays.join(','), scoped.scope.note || '', scopedA ? scopedA.withheldFeeDays.join(',') : '', scopedA ? scopedA.edgeIdeas : 0].join('|') : ''
  const lastNoteKey = useRef(scopeNoteKey)
  useEffect(() => { if (scopeNoteKey !== lastNoteKey.current) { lastNoteKey.current = scopeNoteKey; if (scopeNoteKey) setScopeOpen(null) } }, [scopeNoteKey])
  const scopeShown = scopeOpen == null ? scope.kind !== 'all' || scopeNotes : scopeOpen
  const scopeHeader = (id, withLatest = false) => (
    <ScopeHeader
      id={id} opts={scopeOpts} scope={scope} res={scoped} onChange={(x, quick) => { setScopeReq(x); setScopeOpen(quick ? null : scopeShown); if (quick) setFocusReq({ id: `${id}-h`, scroll: 'start' }) }}
      open={scopeShown} onToggle={() => setScopeOpen(!scopeShown)} latest={withLatest ? latestScoped : null}
      withheldFeeDays={scopedA ? scopedA.withheldFeeDays : []} edgeIdeas={scopedA ? scopedA.edgeIdeas : 0}
      onCheck={tab === 'overview' ? () => setFocusReq({ id: 'lab-bsum-h', scroll: 'start' }) : () => { setTab('overview'); setFocusReq({ id: 'lab-bsum-h', scroll: 'start' }) }}
    />
  )
  const held = archived || sealedHere ? null : (
    <HeldImport
      held={s.held}
      history={history}
      onImport={async () => {
        const h = s.held
        if (confirmCurrent && !(await confirmCurrent())) { dispatch({ type: 'hold', held: null }); notCurrent(h.meta.fileName); return }
        if (latestS.current.held !== h) return // decided meanwhile
        dispatch({ type: 'import', parsed: h.parsed, meta: h.meta }); setFocusReq({ id: 'lab-import-h' })
      }}
      onCancel={() => { const name = s.held.meta.fileName; dispatch({ type: 'hold', held: null }); dispatch({ type: 'feedback', level: 'info', text: `${name} was not imported. Nothing changed.` }); setFocusReq({ id: 'lab-import-h' }) }}
    />
  )
  const openActive = async () => {
    const r = accounts && accounts.onOpenActive ? await accounts.onOpenActive() : null
    if (r && !r.ok) dispatch({ type: 'feedback', level: 'warn', text: `Not switched: ${r.message}.` })
  }
  const findElsewhere = accounts && accounts.findElsewhere && history ? (keys, incoming = null) => accounts.findElsewhere(keys, history.id, incoming) : null
  // 2026-11-12 fee reuse: the owner's other histories' rates (read-only) and the "not for this account" answers — both kept
  // by the cockpit shell (the Lab touches no storage of its own: review-privacy.test.js)
  const reuse = useMemo(() => (accounts && accounts.ratesElsewhere && accounts.reuseDismissed && accounts.dismissReuse && history ? {
    load: () => accounts.ratesElsewhere(history.id),
    dismissed: () => accounts.reuseDismissed(history.id),
    dismiss: (k) => accounts.dismissReuse(history.id, k),
  } : null), [accounts, history && history.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // just before anything lands in this history: is it STILL the current account? (re-read: another tab may have started a
  // fresh account since this one was shown) — an archived history takes no import, restore or legacy import
  const confirmCurrent = accounts && accounts.isCurrent && history ? () => accounts.isCurrent(history.id) : null
  const otherIdentities = accounts && accounts.otherIdentities && history ? () => accounts.otherIdentities(history.id) : null
  const notCurrent = (what) => dispatch({ type: 'rejected', notice: { level: 'error', message: `${what} was not imported: ${historyNameOf(history)} is no longer your current account (a fresh account was started, perhaps in another tab). Nothing changed — open the current account to import.` } })
  // the trade screenshots of this history (one device store): the Lab's trade detail and Review › Execution's trade
  // detail show the same records (Premium Cockpit V1: a selected trade carries its visual context in both places)
  const attachSpec = storageScope ? { scope: storageScope, historyId: history ? history.id : PRIMARY_HISTORY_ID, evalId: execution && execution.evalId ? execution.evalId : null, readOnly: s.readOnly, trips: lab.trips, tripsByKey: lab.tripsByKey } : null
  return (
    <section className="panel lab-panel" id={LAB_ANCHOR} aria-label="Trade Review Lab">
      {embedded ? <p className="desk-tag"><Icon name="desk" size={16} />Review desk · after the session</p> : null}
      <h2 id="lab-title" ref={headRef} tabIndex={-1}>
        Trade Review Lab
        <span className="lab-local">local only · retrospective · no signals</span>
        {embedded ? null : (
          <button type="button" className="lab-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="lab-body">
            {open ? 'Close review lab' : 'Open review lab'}
          </button>
        )}
      </h2>
      {!open ? (
        <>
          <HistoryLine history={history} onManage={accounts ? accounts.onManage : null} />
          <div className="reads-hint">
            Review exported Tradovate Performance CSVs: how many times you entered each idea, what the early entries cost,
            and each day&apos;s closed-trade P&amp;L. Runs entirely in this browser tab.
          </div>
        </>
      ) : null}
      {/* choosing a file (a CSV, a history file, a saved review) is a user gesture: ask the browser, once, to keep this
          site's storage (navigator.storage.persist) — a browser that prompts allows it only then */}
      <div id="lab-body" hidden={!open} onChangeCapture={(e) => { if (e.target && e.target.type === 'file' && e.target.files && e.target.files.length) persist.askPersistence() }}>
        {/* Review V2.1: WHICH evaluation and history first (with Import CSV beside it once there is one); the results lead
            the Overview below; the Import review follows them there */}
        <LabContext history={history} onManage={accounts ? accounts.onManage : null} ps={ps} facts={s.boot === 'starting' ? null : ctxFacts}
          importBar={s.boot === 'starting' ? null : (
            <div className={`lab-importbar${started ? ' lab-importbar--started' : ''}`} data-testid="lab-importbar">
              {/* the solid primary only while there is nothing yet; with a history the Import review's to-do leads */}
              <button type="button" id="lab-importbar-btn" className={`${readOnly || started ? 'lab-btn' : 'primary'} lab-importbar__btn`} onClick={openImport} aria-describedby="lab-importbar-note"
                aria-expanded={started && !readOnly ? addOpen : undefined} aria-controls={started && !readOnly ? 'lab-add' : undefined}>
                <Icon name="plus" size={18} /> Import CSV
              </button>
              <span className="lab-importbar__note" id="lab-importbar-note">
                {readOnly ? 'This archived history is read-only: open your current account to import.'
                  : started ? 'Adds to this history · rows already imported count once · nothing is replaced'
                    : synced ? 'A Tradovate Performance CSV · read in this browser; cloud sync sends its trades to your cloud copy while it runs' : 'A Tradovate Performance CSV · read in this browser, nothing uploaded'}
              </span>
            </div>
          )} />
        {/* Review V2.1: the importer opens right here, under the button that opened it (one way in, no second "Add a CSV");
            closed, it stays in the page hidden, so a half-filled form is kept as it was */}
        {started && s.boot !== 'starting' && !readOnly ? (
          <section key={`add${s.gen}`} className="lab-add lab-add--open" id="lab-add" data-testid="lab-add" hidden={!addOpen}
            onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); setAddOpen(false); setFocusReq({ id: 'lab-importbar-btn' }) } }}>
            <ImportForm key={`daily${s.gen}`} lab={lab} state={s.lab} notices={s.notices} problems={s.problems} dispatch={dispatch} suggest={s.expected[0]} title="Add a trading day" daily history={history} findElsewhere={findElsewhere} confirmCurrent={confirmCurrent} readOnly={s.readOnly} onFileRead={onFileRead}
              leadReview={!(execution && execution.importTaskOpen)}
              onReviewImported={execution ? (day, account) => { setExecFocus((f) => ({ day, account, seq: ((f && f.seq) || 0) + 1 })); go('execution', 'exi-tr-h') } : null} />
            <p className="lab-add__close"><button type="button" className="lab-btn" data-testid="lab-add-close" onClick={() => { setAddOpen(false); setFocusReq({ id: 'lab-importbar-btn' }) }}>Close the importer</button></p>
          </section>
        ) : null}
        <SaveBar s={s} ps={ps} canExport={canExport} onExport={saveHistory} saving={saving} reconFailed={started && !lab.recon.ok} onShowRecon={() => go('overview', 'lab-recon')} onShowIdea={showIdea} />
        {sealedHere && history && (strandedWork || listedCurrent) ? (
          <StrandedChanges history={history} stranded={strandedWork} listedCurrent={listedCurrent}
            onSaveArchived={accounts && accounts.saveRecovery ? recoverAsArchived : null} onDownload={recoverDownload}
            onLeave={() => dispatch({ type: 'recovered' })} onOpenActive={accounts ? openActive : null} onReopen={accounts && accounts.reopen ? reopenHere : null} />
        ) : null}
        {legacy && !legacyImport && !archived ? <LegacyOffer offer={legacy} hasWork={canExport} onImport={importLegacy} onDecline={declineLegacy} onSaveFile={saveHistory} canSaveFile={canExport && !saving} /> : null}
        <DeviceStatus
          ps={ps}
          hasWork={canExport}
          tabUnsaved={persist.hasPending || s.dirty}
          canSaveFile={canExport && !saving}
          onSaveFile={saveHistory}
          onRetry={() => persist.retry()}
          previous={previous ? { revision: previous.restored.meta.revision, savedAt: previous.restored.meta.savedAt, trips: previous.restored.manifest.counts.trips } : null}
          onOpenPrevious={openPrevious}
          onDownloadUnreadable={downloadUnreadable}
          onRemoveSetAside={removeSetAside}
          onKeep={() => persist.saveOverUnreadable({ lab: latestS.current.lab, baseline: latestS.current.baseline, archiveId: latestS.current.history.archiveId, revision: latestS.current.history.revision })}
          onLoadLatest={async () => {
            const r = await persist.loadLatest()
            if (r.kind === 'ok') { persist.markCommitted({ lab: r.restored.state, baseline: r.restored.reviewBaseline }); dispatch({ type: 'restore', restored: r.restored, fromDevice: 'other-tab' }) }
          }}
        />
        {started && s.boot !== 'starting' ? held : null}
        {started && s.boot !== 'starting' && (archived || sealedHere) ? <ArchivedNote history={history} onOpenActive={accounts ? openActive : null} /> : null}
        {/* Review V2.1: a task opened from elsewhere (Export boundaries) shows here, above the tabs */}
        {s.boot === 'starting' ? null : task}
        <Journey lab={lab} s={s} go={go} onExport={saveHistory} saved={deviceOn ? ps.save === 'saved' && !persist.hasPending : !fileUnsaved && Boolean(s.lastExport)} unsaved={anyUnsaved}
          deviceOn={deviceOn} saveFailed={ps.save === 'failed'} onRetry={() => persist.retry()} />

        {s.boot === 'starting' ? (
          <div className="lab-start lab-booting" role="status">Opening the trading history saved on this device…</div>
        ) : !started ? (
          <div className="lab-start">
            {/* no history in this Lab yet: anything the cockpit still has to say about imports shows before the importer */}
            {status}
            {archived || sealedHere ? <ArchivedNote history={history} onOpenActive={accounts ? openActive : null} />
              : <ImportForm key={`start${s.gen}`} lab={lab} state={s.lab} notices={s.notices} problems={s.problems} dispatch={dispatch} suggest={s.expected[0]} title="Start: import a Performance CSV" history={history} findElsewhere={findElsewhere} confirmCurrent={confirmCurrent} readOnly={s.readOnly} onFileRead={onFileRead} />}
            {archived || sealedHere ? null : (
              <details className="lab-help">
                <summary>Where the CSV comes from</summary>
                <p>Export the Performance report from Tradovate as a CSV — one day or a longer range. Exports may overlap:
                  rows already imported are counted once. {synced ? 'The file is read in this browser; cloud sync sends its trades to your cloud copy while it runs.' : 'The file is read in this browser only; nothing is uploaded.'} The CSV
                  has no account number, so you name the account it came from.</p>
              </details>
            )}
            {held}
            <AccountPerformanceSection list={platformSummariesOf(s.lab)} state={s.lab} readOnly={s.readOnly} onChange={(list, text) => dispatch({ type: 'platformSummaries', list, text })} />
            <ReportedTradesSection list={reportedTradesOf(s.lab)} state={s.lab} readOnly={s.readOnly} onChange={(list, text) => dispatch({ type: 'reportedTrades', list, text })} />
            {archived ? null : <HistorySection s={s} lab={lab} dispatch={dispatch} onSave={saveHistory} saving={saving} deviceOn={deviceOn} compact findElsewhere={findElsewhere} confirmCurrent={confirmCurrent} otherIdentities={otherIdentities} history={history} />}
            {archived ? null : <div className="lab-section">
              <h3 className="sl-h3">Or continue a saved review</h3>
              <div className="cal-sub">Load a file saved earlier with Export / Save review, then import the same CSV to reattach your ideas and notes.</div>
              <SavedReviewControls state={s.lab} dispatch={dispatch} dirty={anyUnsaved} deviceCopy={deviceOn && ps.localRevision > 0} onExport={saveHistory} canExport={canExport} allowClear={Object.keys(s.lab.decisions.ideas).length > 0} />
              {s.expected.length ? (
                <div className="lab-notice lab-notice--info">
                  Import {s.expected.map((x) => `${x.fileName} (${x.accountLabel}, ${x.timeZone})`).join(', ')} to reattach your ideas and notes. The account and time zone above are filled in from the saved review.
                </div>
              ) : null}
            </div>}
          </div>
        ) : (
          <>
            {refusedFiles ? <div className="lab-notice lab-notice--warn" role="alert" data-testid="lab-refused-files"><b>Two of your files contradict each other, so no totals are shown.</b> Your rows, notes, fees and rates are all kept. See Reconciliation on the Overview for the files and what to do.</div> : null}
            <div className="lab-tabs" role="tablist" aria-label="Trade Review Lab views" ref={tabStripRef} onScroll={(e) => markEdges(e.currentTarget)} data-testid="lab-tabs">
              {tabs.map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  id={`lab-tab-${k}`}
                  ref={(el) => { tabRefs.current[k] = el }}
                  aria-selected={tab === k}
                  aria-controls={`lab-panel-${k}`}
                  tabIndex={tab === k ? 0 : -1}
                  className={`lab-tab ${tab === k ? 'lab-tab--on' : ''}`}
                  // WebKit touch (acceptance 2026-11-20): focusing a tab whose top edge sits under the sticky save bar scrolls
                  // the page between the tap's focus and its click, so the click lands beside the tab and the first tap is
                  // lost. The pointer press does not take focus; the click selects and then focuses the tab without scrolling.
                  // Keyboard behaviour (arrow keys, Tab) is unchanged.
                  onMouseDown={(e) => { if (e.button === 0) e.preventDefault() }}
                  onClick={(e) => { setTab(k); if (e.detail > 0) { try { e.currentTarget.focus({ preventScroll: true }) } catch { /* focus unavailable */ } } }}
                  onKeyDown={onTabKey}
                >
                  {label}
                  {/* V1.7: optional grouping is never shown as a backlog count */}
                  {k === 'ideas' ? <span className="lab-tab__opt"> · optional</span> : null}
                  {k === 'save' && anyUnsaved ? <><span className="lab-tab__dot" aria-hidden="true">•</span><span className="lab-vh">, unsaved changes</span></> : null}
                  {k === 'ideas' && flags.length ? <><span className="lab-tab__dot" aria-hidden="true">!</span><span className="lab-vh">, {flags.length} need review</span></> : null}
                </button>
              ))}
            </div>

            <div role="tabpanel" id="lab-panel-overview" aria-labelledby="lab-tab-overview" hidden={tab !== 'overview'} className="lab-tabpanel">
              {/* Review V2.1 results first: a failed reconciliation (it withholds every figure) and import warnings stay on
                  top; then what the figures cover, the figures, what needs the trader, the latest trading day; the checks and
                  tools after them */}
              {!lab.recon.ok ? <Reconciliation lab={lab} state={view} dispatch={dispatch} /> : null}
              <ImportWarnings notes={s.importNotes} />
              {/* Review Desk V3: the trade-inspection workstation first (it is not scoped: every trade of the history, by day) */}
              {lab.analytics && lab.recon.ok && tab === 'overview' ? <TradeFocus key={history ? history.id : 'h'} lab={lab} view={view} state={s.lab} execSnap={execSnap} candles={candles} attachments={attachSpec} shotsRev={shotsRev} execution={execution}
                onOpenDetail={showTrade} onShowIdea={showIdea} onBoundaries={execution && execution.onBoundaries ? execution.onBoundaries : null}
                onOpenExecution={execution ? ({ day, account, tripKey }) => { setExecFocus((f) => ({ day, account, tripKey, seq: ((f && f.seq) || 0) + 1 })); setTab('execution'); setFocusReq({ id: 'exi-detail-h', scroll: 'start' }) } : null}
                tradeSet={tradeSet ? { ...tradeSet, ...(tradeSet.origin === 'week' ? { from: 'Week', unit: 'list' } : {}), onBack: () => { const back = tradeSet.returnTo; setTradeSet(null); if (tradeSet.origin === 'week') { setWeekUi((u) => ({ ...u, returnTo: back })); setTab('week') } else { setFindUi((u) => ({ ...u, returnTo: back })); setTab('findings') } } } : null} /> : null}
              {lab.analytics && tab === 'overview' ? scopeHeader('lab-ov', true) : null}
              {lab.analytics ? <OverviewSection analytics={scopedLab.analytics} feeView={feeView} feeSourceId={scopeFit ? scopeFit.summary.id : null} onCalibrate={() => setFocusReq({ id: 'lab-fees-h', scroll: 'start' })} scopeLabel={scoped.label} feeSource={scopeFit ? `from your broker summary (${scopeFit.summary.from} – ${scopeFit.summary.to})` : null} /> : null}
              {s.boot === 'starting' ? null : status}
              {lab.analytics ? <LatestDay lab={lab} byAccount={latestByAccount} ledgers={ledgers} onOpenDaily={() => go('daily', 'lab-daily-h')} onOpenIdeas={() => go('ideas', 'lab-ideas-h')}
                subsetNote={scope.kind !== 'all' && (scoped.outsideRows || scoped.partialTrips.length) ? scoped.label : null} /> : null}
              {lab.recon.ok ? <Reconciliation lab={lab} state={view} dispatch={dispatch} /> : null}
              {lab.recon.ok && execGap ? execGap.map((g) => (
                <p key={g.account} className="lab-shell-gap" data-testid="lab-exec-gap">
                  {execGap.length > 1 ? <b>{g.account}: </b> : null}
                  Insights counts win/loss over {g.counted} of the {plural(g.lab, 'round trip')} (the Overview with its scope set to All).
                  {g.check ? <> {plural(g.check, 'round trip')} {g.check === 1 ? 'has' : 'have'} no Yes to {g.check === 1 ? 'its' : 'their'} flat check yet (not answered, or answered No / Not sure).</> : null}
                  {g.other ? <> {plural(g.other, 'round trip')} the files cannot prove — the reasons are in Insights.</> : null}
                  {g.check ? <>{' '}<button type="button" className="lab-btn" onClick={() => { if (!openJournalSync()) openShellView('journal') }}>Review the flat check</button></> : null}
                </p>
              )) : null}
              {/* Review V2: the tools that check and complete the figures — one tap away, their state said on the closed
                  group; any jump into them (fee line, Import review, scope bar) opens it */}
              <details className="lab-evidence" id="lab-evidence" data-testid="lab-evidence" open={evidenceOpen} onToggle={(e) => setEvidenceOpen(e.currentTarget.open)}>
                <summary className="lab-evidence__sum" id="lab-evidence-sum">
                  <span className="lab-evidence__t">Fees &amp; evidence</span>
                  {evidenceAlerts.length ? <span className="lab-evidence__alert" data-testid="lab-evidence-alert"><span className="lab-vh">Needs attention: </span>{evidenceAlerts.join(' · ')}</span> : null}
                  <span className="lab-evidence__s" data-testid="lab-evidence-status">{evidenceStatus}</span>
                </summary>
                <p className="lab-evidence__lead">Where your fees come from, the dates your files cover, and checks against your broker&apos;s own figures. Nothing here is broker-verified unless it says so.</p>
              {lab.recon.ok && execSnap && execSnap.status === 'ready' ? (
                <p className="lab-shell-links" data-testid="lab-shell-links">
                  Ready from this CSV — no per-trade confirmation needed (not broker-verified):{' '}
                  <button type="button" className="lab-btn" onClick={() => openShellView('insights')}>Execution in Insights</button>{' '}
                  <button type="button" className="lab-btn" onClick={() => openShellView('journal')}>Trades in the Journal</button>
                </p>
              ) : null}
              <JournalSyncLine reconciled={lab.recon.ok} readOnly={s.readOnly} />
              <CoverageSection state={s.lab} trips={lab.trips} deviceOn={deviceOn} saveFailed={ps.save === 'failed'} />
              {lab.analytics ? (
                <CommissionCalibration
                  key={`fees${s.gen}`} lab={lab} state={view} view={feeView} rates={feeRatesOf(s.lab)} summaries={summaries} accounts={scopeOpts.accounts} defaultAccount={(calFrom && calFrom.account) || scope.account}
                  scopeLabel={scoped.label} onBack={calFrom && calFrom.onBack ? () => { const f = calFrom.onBack; setCalFrom(null); f() } : null} backLabel={(calFrom && calFrom.backLabel) || 'Back to Dashboard'}
                  defaultFrom={scoped.days[0]} defaultTo={scoped.days[scoped.days.length - 1]} readOnly={s.readOnly} onDraft={markDraft}
                  onSave={(list, nextSummaries, text) => dispatch({ type: 'feeRates', list, summaries: nextSummaries, text })}
                  reuse={archived ? null : reuse}
                />
              ) : null}
              {s.lab.imports.length ? (
                <BrokerSummarySection
                  lab={lab} summaries={summaries} accounts={scopeOpts.accounts} defaultAccount={scope.account}
                  defaultFrom={scoped.days[0]} defaultTo={scoped.days[scoped.days.length - 1]} readOnly={s.readOnly}
                  onSave={(list, text) => dispatch({ type: 'summaries', list, text })} onDraft={markDraft} prefill={bsPrefill}
                  onShow={(x) => { setScopeReq({ kind: 'range', account: x.account, from: x.from, to: x.to }); setScopeOpen(true); setFocusReq({ id: 'lab-scope-h', scroll: 'start' }) }}
                />
              ) : null}
              <SummaryFigures cmp={wholeCmp} dispatch={dispatch} readOnly={s.readOnly}
                onToSummary={() => setBsPrefill((p) => ({ n: (p ? p.n : 0) + 1, values: {
                  ...(wholeCmp.accounts.length === 1 ? { account: wholeCmp.accounts[0] } : {}),
                  from: wholeCmp.firstDay || '', to: wholeCmp.lastDay || '',
                  rows: wholeCmp.rows ? String(wholeCmp.rows.typed) : '', gross: wholeCmp.gross ? (wholeCmp.gross.typed / 100).toFixed(2) : '', fees: wholeCmp.fees ? (wholeCmp.fees.typed / 100).toFixed(2) : '',
                  note: `Re-entered from whole-history figures typed earlier${wholeCmp.note ? ` (${wholeCmp.note})` : ''} — check the dates they covered`.slice(0, 200),
                } }))} />
              </details>
              <ReconstructedCoverageNotes state={s.lab} />
              <AccountPerformanceSection list={platformSummariesOf(s.lab)} state={s.lab} readOnly={s.readOnly} onChange={(list, text) => dispatch({ type: 'platformSummaries', list, text })} />
              <ReportedTradesSection list={reportedTradesOf(s.lab)} state={s.lab} readOnly={s.readOnly} onChange={(list, text) => dispatch({ type: 'reportedTrades', list, text })} />
            </div>
            <div role="tabpanel" id="lab-panel-week" aria-labelledby="lab-tab-week" hidden={tab !== 'week'} className="lab-tabpanel">
              {tab === 'week' ? (lab.analytics && lab.recon.ok
                ? <WeekReview key={history ? history.id : 'h'} lab={lab} state={view} execSnap={execSnap} execution={execution} ui={weekUi} setUi={setWeekUi}
                  onInspect={({ label, keys, returnTo }) => { setTradeSet((t) => ({ label, keys, start: null, returnTo, origin: 'week', seq: ((t && t.seq) || 0) + 1 })); setTab('overview') }} />
                : <p className="cal-sub" data-testid="wk-held">{refusedFiles ? 'The weekly review comes back once your files agree with each other.' : lab.analytics ? 'The weekly review appears once the history reconciles (see Reconciliation on the Overview).' : 'Import a CSV to review your trading week.'}</p>) : null}
            </div>
            <div role="tabpanel" id="lab-panel-performance" aria-labelledby="lab-tab-performance" hidden={tab !== 'performance'} className="lab-tabpanel">
              {lab.analytics && tab === 'performance' ? scopeHeader('lab-pf') : null}
              <PerformanceSection key={`p${s.gen}|${scopeKey}`} lab={scopedLab} state={scopedState} feeView={feeView} onShowIdea={showIdea} onShowTrade={showTrade} onOpenWeek={() => { setTab('week'); setFocusReq({ id: 'wk-h', scroll: 'start' }) }} />
              {lab.analytics ? <FindingsSection lab={scopedLab} /> : null}
            </div>
            <div role="tabpanel" id="lab-panel-daily" aria-labelledby="lab-tab-daily" hidden={tab !== 'daily'} className="lab-tabpanel">
              {lab.analytics && tab === 'daily' ? scopeHeader('lab-dy') : null}
              {scopedA ? <SessionPatterns sessions={scopedA.sessions} timeOfDay={scopedA.timeOfDay} cutDays={scoped.cutDays} onShowTrade={showTrade} /> : null}
              <DailySection key={`d${s.gen}`} lab={scopedLab} state={s.lab} dispatch={dispatch} feeView={feeView} onShowTrade={showTrade} cutDays={scope.kind === 'all' ? [] : scoped.cutDays} />
            </div>
            <div role="tabpanel" id="lab-panel-ideas" aria-labelledby="lab-tab-ideas" hidden={tab !== 'ideas'} className="lab-tabpanel">
              <NeedsReview flags={flags} onShowIdea={showIdea} onMarkReviewed={onMarkReviewed} />
              {refusedFiles ? <p className="ex-sub" data-testid="lab-ideas-held">Your ideas and notes are kept. Their figures come back once the files agree.</p> : <IdeaSection key={`i${s.gen}`} lab={lab} state={s.lab} dispatch={dispatch} onDraft={markDraft} currentIdea={currentIdea} onCurrentIdea={setCurrentIdea} onShowTrade={showTrade} />}
            </div>
            {execution ? (
              <div role="tabpanel" id="lab-panel-findings" aria-labelledby="lab-tab-findings" hidden={tab !== 'findings'} className="lab-tabpanel">
                {tab === 'findings' ? (lab.analytics && lab.recon.ok
                  ? <FindingsDesk lab={lab} state={s.lab} execSnap={execSnap} execution={execution} history={history} readOnly={s.readOnly || archived} ui={findUi} setUi={setFindUi}
                    onInspect={({ label, keys, start, returnTo }) => { setTradeSet((t) => ({ label, keys, start, returnTo, origin: 'findings', seq: ((t && t.seq) || 0) + 1 })); setTab('overview') }} />
                  : <p className="cal-sub" data-testid="fd-held">{refusedFiles ? 'Findings come back once your files agree with each other.' : lab.analytics ? 'Findings appear once the history reconciles (see Reconciliation on the Overview).' : 'Import a CSV to see findings from your trades.'}</p>) : null}
              </div>
            ) : null}
            {execution ? (
              <div role="tabpanel" id="lab-panel-execution" aria-labelledby="lab-tab-execution" hidden={tab !== 'execution'} className="lab-tabpanel">
                {tab === 'execution' ? <ExecutionSection lab={lab} state={s.lab} exec={execution} readOnly={s.readOnly} focus={execFocus} evidence={execSnap} attachments={attachSpec} /> : null}
              </div>
            ) : null}
            <div role="tabpanel" id="lab-panel-save" aria-labelledby="lab-tab-save" hidden={tab !== 'save'} className="lab-tabpanel">
              <HistorySection s={s} lab={lab} dispatch={dispatch} onSave={saveHistory} saving={saving} deviceOn={deviceOn} allowRestore={!archived} findElsewhere={findElsewhere} confirmCurrent={confirmCurrent} otherIdentities={otherIdentities} history={history} />
              <NeedsReview flags={flags} onShowIdea={showIdea} onMarkReviewed={onMarkReviewed} />
              <div className="lab-section">
                <h3 className="sl-h3">Save review only (smaller file)</h3>
                <div className="cal-sub">
                  Export / Save review writes one file with your confirmed ideas, notes, day fees and whole-history report
                  figures (not the CSV rows). Keep it with the CSV; load both here later to carry on. It does not replace the
                  trading history file.
                </div>
                <div className="cal-sub" data-testid="lab-pkg-no-summaries">
                  {summaries.length
                    ? `Not in this file: your ${plural(summaries.length, 'broker summary', 'broker summaries')}. They are kept in the trading history file (above)${deviceOn ? ' and the copy on this device' : ''}; loading a saved review leaves them as they are.`
                    : `Broker summaries are not in this file: they are kept in the trading history file (above)${deviceOn ? ' and the copy on this device' : ''}.`}
                </div>
                <button type="button" className="primary" onClick={exportPkg} disabled={!canExport}>Export / Save review</button>
              </div>
              {archived ? null : (
                <div className="lab-section">
                  <h3 className="sl-h3">Restore or start over</h3>
                  <SavedReviewControls state={s.lab} dispatch={dispatch} dirty={anyUnsaved} deviceCopy={deviceOn && ps.localRevision > 0} onExport={saveHistory} canExport={canExport} />
                </div>
              )}
              <ImportedFiles state={s.lab} />
            </div>
          </>
        )}
        {detailKey ? <TradeDetail key={detailKey} detail={detail} trip={lab.tripsByKey[detailKey] || null} candles={candles} onLoadCandles={loadCandles} onCandleRequest={downloadCandleRequest} onClose={() => { setDetailKey(null); setShotsRev((n) => n + 1) }} onShowIdea={showIdea}
          attachments={attachSpec} /> : null}
      </div>
    </section>
  )
}

// exported for reducer unit tests only (no behaviour)
export { reducer as labReducer, initial as labInitial }
