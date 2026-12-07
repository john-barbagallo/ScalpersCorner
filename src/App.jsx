import { Fragment, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { evaluate } from './engine/index.js'
import { etMinutesOf } from './engine/gates.js'
import { computeCockpitReads } from './engine/reads/index.js'
import { priorTags } from './tags.js'
import { resolveSizingBalance, eligibleAccounts, liveBalanceFromSnapshot } from './account/balance.js'
import { resolveTradeCount, resetBlocksTradeDate } from './account/tradeCount.js'
import { resolveDayLosses } from './account/dayLosses.js'
import { brokerStatus } from './account/brokerStatus.js'
import * as journalStore from './journal/firestore.js'
import { logTrade, recordOutcome, deleteEntry, subscribeJournal, importRoundTrip, addManualTrade, updateManualTrade } from './journal/firestore.js'
import JournalSync from './ui/JournalSync.jsx'
import { planCsvSync, withFlatChecks, watchConflicts, writable } from './journal/csvSync.js'
import { flatKey, readFlat, flatRecord, moveLegacyAnswers } from './journal/flatStore.js'
import { flatOtherKey, readFlatOther, flatOtherRecord, answerFact } from './journal/flatOther.js'
import { importReview, groupState, boundaryAvailability } from './review/importReview.js'
import { ImportReview, BoundaryPanel, groupHeadingId } from './ui/guide/ImportReview.jsx'
import { dayNoteKey, dayNoteMoreKey, readAllDayNotes, dayNotesRecords, withDayNote } from './journal/dayNoteStore.js'
import { disciplineKey, readDiscipline, disciplineRecord, emptyDiscipline, withReflection, addCommitment, editCommitment, retireCommitment, withAssessment, newCommitmentId, blankReflection, cleanReflection } from './discipline/disciplineStore.js'
import { fromDayFor, activeCommitmentFor, dueAssessment, commitmentsForSession } from './discipline/select.js'
import { dayEvidence } from './discipline/evidence.js'
import { CommitmentsPanel } from './ui/CommitmentsPanel.jsx'
import DashboardPanel from './ui/dashboard/DashboardPanel.jsx'
import { Icon } from './ui/Icon.jsx'
import { readTheme, saveTheme } from './ui/theme/theme.js'
import { installFocusGuard } from './ui/theme/focusGuard.js'
import { installHeaderLive } from './ui/theme/headerLive.js'
import { ownerFlatId } from './review/ownerFlat.js'
import { submitCall, logExit, subscribeShadow } from './shadow/firestore.js'
import { assembleCalls } from './shadow/stats.js'
import { submitPaperTrade, logPaperExit } from './shadow/paperStore.js'
import { fetchAccountSnapshot, fetchAccountFills } from './account/api.js'
import { useVixFeed } from './feed/useVixFeed.js'
import { vixReading, canConfirm } from './feed/vixStatus.js'
import { disciplineState, reconcileWithCsv } from './session/discipline.js'
import config from './engine/config.js'
import ReadsPanel from './ui/ReadsPanel.jsx'
import JournalPanel from './ui/JournalPanel.jsx'
import CalibrationPanel from './ui/CalibrationPanel.jsx'
import TradeChartsPanel from './ui/TradeChartsPanel.jsx'
import PerformancePanel from './ui/PerformancePanel.jsx'
import ExecutionPanel from './ui/ExecutionPanel.jsx'
import PatternsPanel from './ui/PatternsPanel.jsx'
import CsvExecutions from './ui/CsvExecutions.jsx'
import SafePanel from './ui/SafePanel.jsx'
import { ScopedBoundary } from './ui/AppBoundary.jsx'
import RecordRecovery from './ui/RecordRecovery.jsx'
import { heldRecords, readyToWrite, setAside, recordState } from './storage/recordGuard.js'
import ShadowLedger from './ui/ShadowLedger.jsx'
import PaperTrades from './ui/PaperTrades.jsx'
import AccountPanel from './ui/AccountPanel.jsx'
import ExportPanel from './ui/ExportPanel.jsx'
import TradeReviewLab from './ui/review/TradeReviewLab.jsx'
import { labStorageScope } from './review/storageScope.js'
import { LAB_ANCHOR, openReviewLab, hasUnsavedReview, subscribeReviewUnsaved, flushReviewLab, getLabSummary, subscribeLabSummary, getLabDayCounts, getLabDayCountsOwner, subscribeLabDayCounts, getLabJournalCandidates, subscribeLabJournalCandidates, setJournalSyncStatus, registerJournalSyncOpener, getLabTripNotes, subscribeLabTripNotes, getLabExecution, subscribeLabExecution, registerShellOpener, setOwnerFlatTrips, getLabWorkspace, subscribeLabWorkspace } from './ui/review/labBridge.js'
import WelcomePanel from './ui/onboarding/WelcomePanel.jsx'
import { onboardKey, readPref, welcomeMode } from './onboarding/onboardingState.js'
import { createHistoryManager, typeLabel } from './review/histories.js'
import AccountHistories from './ui/AccountHistories.jsx'
import { HistoryChip, ArchivedBar, showHistoryChip } from './ui/HistoryStatus.jsx'
import { shellDayCounts as pickShellDayCounts, activityGuardDay } from './review/shellCounts.js'
import { BackupOverview, DailyNotesBackup, notesFileOf, deviceNotesFilename } from './ui/DeviceBackup.jsx'
import { EraseLauncher, EraseDialog, EraseLock } from './ui/EraseTradingData.jsx'
import { downloadDeviceBackup } from './erase/deviceBackup.js'
import { createChartStore } from './review/chartAttachmentStore.js'
import { downloadText as downloadFile } from './export/download.js'
import { plural } from './ui/review/copy.js'
import { createEraseWatch } from './erase/guard.js'
import { db } from './firebase.js'
import { appResetClient, appResetWatch } from './erase/appCloud.js'
import { readTombstone } from './erase/local.js'
import { defaultIdb } from './review/localHistory.js'
import ResearchLibrary, { MyPlaybook } from './ui/shell/ResearchLibrary.jsx'
import { Tabs, TabPanel } from './ui/shell/Tabs.jsx'
import TodayView from './ui/shell/TodayView.jsx'
import { makeEntry, currentValue, isExpired } from './session/entries.js'
import { auditKey, readAudit, auditRecord, restrictionState, validateCorrection, adoptedFrom } from './session/limitAudit.js'
import { countIntegrity, csvCountOffer, csvCountsOpen } from './session/countSources.js'
import { declarationStatus } from './session/declaration.js'
import { entriesKey, rememberedKey, entriesRecord, readEntries, sameEntries, mergeTabs, flooredCount, rememberedRecord, readRemembered, suggestionFor } from './session/entryStore.js'
import { marketDayAt, nextTradingDay } from './session/marketCalendar.js'
import { windowStatus } from './session/windowStatus.js'
import { sessionCheck } from './session/check.js'
import { atrPairReady } from './session/atrInput.js'
import { buildEngineCtx } from './session/engineInputs.js'
import { sizeAvailability } from './session/sizeAvailability.js'
import { guardSizeSuggestion, riskKey, riskRecord, readRisk } from './session/contractRisk.js'
import { buildInputsSnapshot, DEFAULT_TICK_SIZE } from './journal/provenance.js'
import SessionCheckView, { revealTarget } from './ui/shell/SessionCheckView.jsx'
import RiskPanel from './ui/RiskPanel.jsx'
import { subscribeSessions, saveSessionPlan, confirmSession, reopenSession } from './session/sessionStore.js'
import { journalDayOf, sessionRows, sessionStatus } from './session/sessionReconcile.js'
import PlaybookView from './ui/shell/PlaybookView.jsx'
import { pendingRoundTrips } from './account/import.js'
import { etSessionDayKey } from './account/tradeCount.js'
import { useWorkspace } from './workspace/useWorkspace.js'
import { recordsFor, sessionsFor, planFirst } from './workspace/evaluations.js'
import { writeCloudRegistry } from './workspace/cloudStore.js'
import { evalScope } from './workspace/localScope.js'
import { startFreshWorkspace, catchUpDevice } from './workspace/actions.js'
import { writeEvalReadOnly, ReadOnlyWorkspaceError } from './workspace/writeEval.js'
import EvaluationWorkspaces from './ui/EvaluationWorkspaces.jsx'
import MemberManagement from './ui/MemberManagement.jsx'
import { WorkspaceChip, WorkspaceBar } from './ui/WorkspaceStatus.jsx'
import IntelPanel from './ui/IntelPanel.jsx'
import { intelligenceModel } from './intel/intelModel.js'
import { obsLogKey, readLog, logRecord, observeEntries, OBS_FIELDS } from './intel/observationLog.js'
import { plansKey, readPlans, plansRecord } from './execution/planStore.js'
import { guardKey, readGuard, guardRecord, guardError, prunePauses } from './guard/guardStore.js'
import { adoptKey, readAdopt, adoptRecord, adoptError } from './intel/findingStore.js'
import GuardToday from './ui/guard/GuardToday.jsx'
import { pauseState, PAUSE_LABEL } from './guard/pause.js'
import { versionsInScope, rulesInForce } from './guard/detect.js'
import { describeRules } from './guard/rules.js'
import { fmtEtTime } from './review/time.js'
import GuardRules from './ui/guard/GuardRules.jsx'
import { linkSession, READINESS_FIELDS } from './intel/link.js'
import { plansError, buildPlan, newPlanId } from './execution/tradePlan.js'
import { planDayStatus, plansForDay, viewsCurrentHistory } from './execution/dailyStatus.js'
import { isEvalId } from './workspace/evaluations.js'

const GATE_ITEMS = [['readiness', 'Readiness'], ['volatility', 'Conditions'], ['lossLimit', 'Loss limit'], ['window', 'Session window']] // = CHECK_LABELS
/* global __SIMULATED_BROKER__ */
/* global __APP_COMMIT__ */
const APP_COMMIT_STAMP = typeof __APP_COMMIT__ !== 'undefined' ? __APP_COMMIT__ : 'unknown'
// true only on the owner-preview server (simulated account stubs); false in every real build (vite.config.js)
const SIMULATED_BROKER = typeof __SIMULATED_BROKER__ !== 'undefined' && __SIMULATED_BROKER__ === true
/* global __ERASE_UI__ */
// the erase entry points ship only when the build enables them (vite.config.js __ERASE_UI__; off in a default production build)
const ERASE_UI = typeof __ERASE_UI__ !== 'undefined' && __ERASE_UI__ === true
/* global __CLOUD_HISTORY__ */
// CLOUD HISTORY P1: the "Cloud copy" panel ships only in a build that enables it (vite.config.js; off by default)
const CLOUD_HISTORY = typeof __CLOUD_HISTORY__ !== 'undefined' && __CLOUD_HISTORY__ === true
const CloudHistoryPanel = CLOUD_HISTORY ? lazy(() => import('./ui/CloudHistoryPanel.jsx')) : null
/* global __CLOUD_SYNC__ */
// CLOUD HISTORY P2: automatic two-way sync — its own build switch (vite.config.js), on top of the P1 panel
const CLOUD_SYNC = CLOUD_HISTORY && typeof __CLOUD_SYNC__ !== 'undefined' && __CLOUD_SYNC__ === true
const CloudSyncHost = CLOUD_SYNC ? lazy(() => import('./ui/CloudSyncHost.jsx')) : null
import { openedKey, openedLocalIds } from './cloudHistory/openedCopies.js'
import { readLink, linkKey } from './cloudHistory/linkStore.js'
import { SyncedHistory } from './ui/review/syncedHistory.js'
const noSubscribe = () => () => {}
const initialView = () => (typeof window !== 'undefined' && window.location.hash === `#${LAB_ANCHOR}` ? 'lab' : 'today')

const fmtEt = (mins) =>
  `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')} ET`

// Cockpit context — post-teardown, only what the gates + sizing consume. (The retired strategy-read fields
// are gone; see docs/BATCH1_COMMIT0_FINDINGS.md.)
// Readiness, VIX, ATR + baseline, self-reported counts and a typed balance are NOT here: they are session-scoped
// ENTRIES (src/session/entries.js) — blank until entered for the current ES trade date, expired at the 18:00 ET
// roll. No default rating or bucket can silently pass a check any more (see src/session/check.js).
const defaultCtx = {
  // NOTE: no manual `balance` — sizing reads the LIVE account balance (resolveSizingBalance); the only manual
  // path is a labelled, session-scoped self-report. No separate sizing ATR either: the session ATR feeds both
  // the volatility check and the stop (S3c).
  instrument: 'MES', // sizing
  // NOTE: no manual `tradeCount` or `dayLosses` — the loss-limit cap reads them LIVE from today's
  // fill-derived round-trips (resolveTradeCount / resolveDayLosses). The only manual path is a marked
  // override; when the fills can't be read, the gate fails CLOSED (never a silent zero).
  // No Evening window and no window switch: the session window is policy SW-3 (one window, 10:00–15:00 ET on regular
  // trading days — engine/config.js gates.window, session/marketCalendar.js). Nothing the trader sets changes it.
}

// Market reads (advanced) — raw numbers the trader reads off the chart. BLANK until entered: the old placeholder
// readings (close 5005, VWAP 5000, VAH 5012 …) were journalled as if real. Tick size is an instrument constant.
const defaultReadsRaw = {
  close: '', vwap: '', sigma: '',
  poc: '', vah: '', val: '', tickSize: DEFAULT_TICK_SIZE,
  cvdPriceChange: '', cvdChange: '', cvdSwing: '',
}

// V1.3 (D2/D3): this device's Session Check record — storage access never throws (blocked storage = 'unavailable')
function storageGet(key) {
  if (!key) return null
  try { return window.localStorage.getItem(key) } catch { return null }
}
// Workflow Polish V1.1: can this device's storage be read at all for this key (blocked storage throws on access)
function plansStorageReadable(key) {
  if (!key) return false
  try { window.localStorage.getItem(key); return true } catch { return false }
}
// CLOUD HISTORY P3: a stored record the sync may read: one the record guard (SC-R1.3, storage/recordGuard.js) does not hold.
// A held record (damaged, or written by a newer build) is UNKNOWN to the sync: it sends nothing from it, removes nothing for
// it and takes nothing into it (review HIGH 2)
function storedReadable(kind, raw) { const st = recordState(kind, raw); return st !== 'newer' && st !== 'damaged' }
// CLOUD HISTORY P3 (security re-check HIGH 2): a travelling record that could not be read when the app loaded it is
// replaced by the app with an empty one (as before). The sync must never take that for "everything was deleted here":
// the store is marked DAMAGED (per scope, kept until a sync round has acted on it), and the sync then forgets what it had
// agreed for that store — the cloud's records are TAKEN BACK onto this device instead of being removed everywhere.
const damagedKey = (scope) => (scope ? `tc-cloud-damaged-${scope}` : null)
function readDamaged(scope) { try { const a = JSON.parse(window.localStorage.getItem(damagedKey(scope)) || '[]'); return Array.isArray(a) ? a : [] } catch { return [] } }
function markDamaged(scope, name) {
  if (!CLOUD_SYNC || !scope) return
  const a = readDamaged(scope)
  if (!a.includes(name)) { try { window.localStorage.setItem(damagedKey(scope), JSON.stringify([...a, name])) } catch { /* blocked */ } }
}
function clearDamaged(scope, name) { try { const a = readDamaged(scope).filter((x) => x !== name); if (a.length) window.localStorage.setItem(damagedKey(scope), JSON.stringify(a)); else window.localStorage.removeItem(damagedKey(scope)) } catch { /* blocked */ } }
// the app's own loads of the state-held travelling stores (they also mark a damaged record)
function loadFlatNow(scope) { const raw = storageGet(flatKey(scope)); if (!storedReadable('flat', raw)) markDamaged(scope, 'boundary'); return readFlat(raw) }
function loadFlatOtherNow(scope) { const raw = storageGet(flatOtherKey(scope)); if (!storedReadable('flatOther', raw)) markDamaged(scope, 'boundary'); return readFlatOther(raw) }
// CLOUD HISTORY P3: who wants to hear of this tab's storage writes (the cloud sync of the current history starts a round
// when a record that travels with it changes). Nothing listens in a build without cloud sync.
const storageWriteListeners = new Set()
const watchStorageWrites = (fn) => { storageWriteListeners.add(fn); return () => storageWriteListeners.delete(fn) }
function storageSet(key, value) {
  if (!key) return false
  try { window.localStorage.setItem(key, value) } catch { return false }
  for (const f of storageWriteListeners) { try { f(key) } catch { /* a listener never breaks a save */ } }
  return true
}
// null / undefined removes the key (the cloud-history link and outbox stores clear themselves this way)
function storageSetOrRemove(key, value) {
  if (!key) return false
  if (value == null) { try { window.localStorage.removeItem(key); return true } catch { return false } }
  return storageSet(key, value)
}
function loadDeviceEntries(scope, tradeDate) {
  const key = entriesKey(scope)
  if (!key) return { status: 'unavailable', day: tradeDate, entries: {} }
  let raw
  try { raw = window.localStorage.getItem(key) } catch { return { status: 'unavailable', day: tradeDate, entries: {} } }
  const r = readEntries(raw, tradeDate)
  if (r.status === 'expired') { try { window.localStorage.removeItem(key) } catch { /* ignore */ } }
  // fin review M3: this device already held entries for THIS trade date (remembered seenDay) but the record is gone —
  // it was lost, not never made: fail closed (no one-tap start) instead of reading as a first visit
  if (r.status === 'none' && readRemembered(storageGet(rememberedKey(scope))).seenDay === tradeDate) return { status: 'invalid', why: 'missing', day: tradeDate, entries: {} }
  return { ...r, day: tradeDate }
}

export default function App({ auth }) {
  const [ctx, setCtx] = useState(defaultCtx)
  const [readsRaw, setReadsRaw] = useState(defaultReadsRaw)
  // ONE clock state: the instant the screen is drawn for. The ET minute the window gate reads is DERIVED from it (DST-safe,
  // engine etMinutesOf), so the gate's minute, the market-calendar date and the session entries always describe the same
  // instant — any handler that refreshes nowMs refreshes all three (S6 SW-3 safety review M1).
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [reviewPick, setReviewPick] = useState(null) // the completed trade date picked in the Session Check's CSV review
  const inWindowSeen = useRef({}) // see the effect beside `check`
  const timeET = etMinutesOf(new Date(nowMs))
  const [signOutWarn, setSignOutWarn] = useState(false) // unexported Trade Review Lab work would be lost
  const [view, setView] = useState(initialView) // today | check | lab | journal | insights | more — every view stays mounted
  const [moreTab, setMoreTab] = useState('myplaybook') // the account menu's tools: myplaybook | research | reads | broker
  const [journalTab, setJournalTab] = useState('entries') // entries | csv | sync
  const [insightsTab, setInsightsTab] = useState('dashboard') // dashboard | execution | patterns | discipline
  const dashboardOpened = useRef(false) // V2.0: the panel mounts on first opening and stays
  const [menuOpen, setMenuOpen] = useState(false)
  const [jumpTo, setJumpTo] = useState(null) // V2.2.1: { id } of an Accounts & backup heading to bring into view once shown
  const jumpStop = useRef(() => {}) // V2.2.1: ends the current jump's re-alignment (a new jump, or leaving the app)
  const [cloudSync, setCloudSync] = useState(null) // CLOUD HISTORY P2 (CloudSyncHost): the current history's sync state + actions
  const [syncWaiting, setSyncWaiting] = useState(0) // CSV trades the Journal sync could add (ready + waiting for a flat check)
  const [syncFlatWaiting, setSyncFlatWaiting] = useState(0) // …of which waiting for the trader's flat check (cannot be added yet)
  // V1.5 workspace context: the trading day the trader is looking into (from Insights or Today). MEMORY ONLY — never
  // persisted, so a reload can never show a stale filter; always visible as a removable chip where it applies.
  // V1.6: or the exact round trips of an Insights › Patterns group (keys + its label), with the way back to Patterns.
  const [focusDay, setFocusDay] = useState(null) // { day | null, account | null, keys | null, label | null, from | null, seq }
  // V1.6.1: the trading days (account|day) the trader opened THIS visit — memory only. Today uses it only to move the
  // emphasis to the next step; it never says a day was "reviewed".
  const [openedDays, setOpenedDays] = useState(() => new Set())
  // V1.6.1: the account label Insights › Patterns should show when opened from a day (seq re-applies the same label)
  const [patternsFocus, setPatternsFocus] = useState(null) // { account, seq, back: 'today' | the day's focusDay | null }
  useEffect(() => installFocusGuard(), []) // focus never hidden under the header or the bottom bar (WebKit)
  useEffect(() => installHeaderLive(), []) // sticky offsets follow the header when larger text makes it grow
  const [theme, setThemeState] = useState(readTheme)
  const [logStatus, setLogStatus] = useState('')
  const reviewUnsaved = useSyncExternalStore(subscribeReviewUnsaved, hasUnsavedReview, hasUnsavedReview)
  const labSummary = useSyncExternalStore(subscribeLabSummary, getLabSummary, getLabSummary) // counts + dates only (labBridge.js)
  const labDayCounts = useSyncExternalStore(subscribeLabDayCounts, getLabDayCounts, getLabDayCounts) // per trade date: counts + the day's gross P&L before fees
  const labTripNotesNow = useSyncExternalStore(subscribeLabTripNotes, getLabTripNotes, getLabTripNotes) // V1.3 D1: the owner's Lab trip annotations
  // Journal sync: the Lab's CSV candidates (in memory) — sent to the Journal only on the trader's confirm (JournalSync)
  const labJournalCandidates = useSyncExternalStore(subscribeLabJournalCandidates, getLabJournalCandidates, getLabJournalCandidates)
  // V1.4: the Lab's execution snapshot (Insights › Execution, the Journal's CSV trade list) — device-local, memory only
  const labExecution = useSyncExternalStore(subscribeLabExecution, getLabExecution, getLabExecution)
  const uid = auth?.user?.uid || null
  const labScope = useMemo(() => labStorageScope(uid), [uid]) // Trade Review Lab device-copy partition (storageScope.js)
  // CLOUD HISTORY P1: a history OPENED FROM A CLOUD COPY is review-only on this device — it never offers Journal sync (no
  // candidates, no badge, no write button): the device that imported the trades adds them to the Journal
  const journalCandidates = useMemo(() => (CLOUD_HISTORY && labJournalCandidates && labJournalCandidates.historyId && openedLocalIds(storageGet(openedKey(labScope))).has(labJournalCandidates.historyId) ? null : labJournalCandidates), [labJournalCandidates, labScope])
  // first-run welcome (onboardingState.js): from the Lab's empty / has-history report and one per-sign-in preference
  const labWorkspace = useSyncExternalStore(subscribeLabWorkspace, getLabWorkspace, getLabWorkspace)
  const [onboardPref, setOnboardPref] = useState(() => (onboardKey(labScope) ? readPref(storageGet(onboardKey(labScope))) : null))
  const welcome = welcomeMode(labWorkspace, labScope, onboardPref)
  const saveOnboard = (v) => { setOnboardPref(v); const k = onboardKey(labScope); if (k) storageSet(k, v) }
  useEffect(() => { if (welcome === 'welcome' && onboardPref == null) saveOnboard('started') }, [welcome, onboardPref]) // eslint-disable-line react-hooks/exhaustive-deps
  const viewKey = labScope ? `tc-view-${labScope}` : null
  const viewRestored = useRef(null) // the scope whose saved view was read (a new sign-in in the same tab reads its own)
  useEffect(() => {
    if (!viewKey || viewRestored.current === viewKey) return
    viewRestored.current = viewKey
    if (typeof window !== 'undefined' && window.location.hash === `#${LAB_ANCHOR}`) return
    try {
      const v = JSON.parse(window.sessionStorage.getItem(viewKey) || 'null')
      if (!v || typeof v !== 'object') return
      if (['today', 'check', 'lab', 'journal', 'insights', 'more'].includes(v.view)) setView(v.view)
      if (['entries', 'csv', 'sync'].includes(v.journalTab)) setJournalTab(v.journalTab)
      if (['dashboard', 'execution', 'patterns', 'discipline'].includes(v.insightsTab)) setInsightsTab(v.insightsTab)
      if (['myplaybook', 'research', 'reads', 'broker'].includes(v.moreTab)) setMoreTab(v.moreTab)
    } catch { /* storage blocked or unreadable: start on Today */ }
  }, [viewKey])
  useEffect(() => {
    if (!viewKey || viewRestored.current !== viewKey) return
    try { window.sessionStorage.setItem(viewKey, JSON.stringify({ view, journalTab, insightsTab, moreTab })) } catch { /* storage blocked: nothing kept */ }
  }, [viewKey, view, journalTab, insightsTab, moreTab])
  // The signed-in user's LOCAL account histories (review/histories.js): which one is current, which are archived.
  // One manager per sign-in; closed (deferred, for React StrictMode's double effect) when the sign-in changes.
  const histories = useMemo(() => (labScope ? createHistoryManager({ scope: labScope }) : null), [labScope])
  // the trade screenshots of this sign-in (device-local) — packed into "Download all histories" / the pre-erase backup
  const labCharts = useMemo(() => (labScope ? createChartStore({ scope: labScope }) : null), [labScope])
  const historiesClose = useRef(new Map()) // per manager: a switch of user must never cancel the previous user's close
  useEffect(() => {
    if (!histories) return undefined
    const m = histories
    clearTimeout(historiesClose.current.get(m))
    m.start()
    return () => { historiesClose.current.set(m, setTimeout(() => { historiesClose.current.delete(m); m.close() }, 0)) }
  }, [histories])
  // ERASE (src/erase): this tab's erase watch. Another tab's erase — heard on the channel, or found in the tombstone on
  // focus / before any cloud write — LOCKS this tab: only the lock screen is drawn, so nothing it still holds is saved.
  const [eraseWatch, setEraseWatch] = useState(null)
  useEffect(() => {
    if (!labScope) { setEraseWatch(null); return undefined }
    // cloud: read-only users/{uid}/meta/reset (the reset generation this tab writes under) — every build ships it
    const w = createEraseWatch({ scope: labScope, idb: defaultIdb(), cloud: uid ? appResetWatch(uid) : null })
    setEraseWatch(w)
    w.start()
    // on focus / becoming visible: the local erase epoch AND the cloud reset generation (a reset made elsewhere)
    const recheck = () => { if (document.visibilityState !== 'hidden') w.check().then(() => w.checkCloud()) }
    document.addEventListener('visibilitychange', recheck)
    window.addEventListener('focus', recheck)
    return () => { document.removeEventListener('visibilitychange', recheck); window.removeEventListener('focus', recheck); w.close() }
  }, [labScope, uid])
  const ew = useSyncExternalStore(eraseWatch ? eraseWatch.subscribe : noSubscribe, () => (eraseWatch ? eraseWatch.state : null), () => (eraseWatch ? eraseWatch.state : null))
  // §25: CSV sync to the Journal after a reset — 'off' once a reset exists, 'unknown' while the reset state cannot be read
  // (the rules deny it either way; UX M3: the words differ), false otherwise
  const csvSyncOff = !ew ? false : (Number.isSafeInteger(ew.resetGeneration) && ew.resetGeneration > 0) || ew.resetCutoffAt ? 'off' : ew.resetUnknown ? 'unknown' : false
  const eraseLocked = Boolean(ew) && ew.phase === 'locked'
  const eraseLockedRef = useRef(false)
  eraseLockedRef.current = eraseLocked
  const [eraseOpen, setEraseOpen] = useState(null) // { mode, resumeId }
  // every cloud write from this tab first re-checks the erase epoch (a tab asleep through another tab's erase)
  // V2.2: and refuses while the open workspace is read-only (an archived evaluation, the unassigned records, the list not
  // read yet) — the rules refuse it too; anyWorkspace: the Shadow Ledger (one per user, not an evaluation's record)
  const guarded = (fn, opt) => async (...args) => {
    if (!(opt && opt.anyWorkspace) && writeEvalReadOnly()) throw new ReadOnlyWorkspaceError()
    if (eraseWatch) await eraseWatch.assertWritable(opt); return fn(...args)
  }
  const hs = useSyncExternalStore(histories ? histories.subscribe : noSubscribe, () => (histories ? histories.state : null), () => (histories ? histories.state : null))
  // WHICH history the Lab shows: pinned once the list is read, so another tab starting a fresh account never swaps
  // this tab's Lab (and anything typed in it) out from under the trader — this tab then shows the archived one, says so
  const [viewing, setViewing] = useState(null) // { scope, id }
  const [tabOnly, setTabOnly] = useState(null) // scope for which the trader chose "use the Lab in this tab only" (storage blocked)
  // Account histories -> the Lab: which one, by name and status only (no trade data, no broker data)
  const reg = hs && hs.phase === 'ready' ? hs.registry : null
  const pinned = viewing && viewing.scope === labScope && reg && reg.histories.some((h) => h.id === viewing.id) ? viewing.id : null
  useEffect(() => {
    if (reg && !pinned) setViewing({ scope: labScope, id: reg.activeId })
  }, [reg, pinned, labScope])
  const viewId = pinned || (reg ? reg.activeId : null)
  const viewH = reg && viewId ? reg.histories.find((h) => h.id === viewId) : null
  const activeH = reg ? reg.histories.find((h) => h.id === reg.activeId) : null
  // V2.2 EVALUATION WORKSPACES (workspace/useWorkspace.js): which evaluation the cockpit shows — the open history's —
  // and the filters every cloud record list below goes through (legacy mode: every record, exactly as V2.1)
  const ws = useWorkspace({ uid, hs, viewId })
  // the open evaluation's device notes + discipline record live under their own keys (workspace/localScope.js); the
  // unassigned view and legacy mode read the original keys
  const noteScope = ws.mode === 'workspace' ? (ws.viewEval ? evalScope(labScope, ws.viewEvalId) : ws.unassignedOpen ? labScope : null) : ws.mode === 'legacy' ? labScope : null
  // V2.1 ACCOUNT LIFECYCLE: Today, Session Check, the Journal's sessions and Risk describe the CURRENT account history —
  // never an archived one the trader opened in the Lab to look back at. The Lab publishes its per-day counts tagged with
  // the history they came from (labBridge.js); the shell keeps the CURRENT history's last counts and shows those (or none
  // yet) while an archived history is open. Without an account list (one history, or the Lab in this tab only) the
  // published counts are used as before.
  const labDayCountsOwner = useSyncExternalStore(subscribeLabDayCounts, getLabDayCountsOwner, getLabDayCountsOwner)
  const currentDayCounts = useRef(null) // { scope, id, counts } of the CURRENT history, as last published
  const shellPick = pickShellDayCounts({ registry: hs && hs.phase === 'ready' ? hs.registry : null, scope: labScope, owner: labDayCountsOwner, counts: labDayCounts, kept: currentDayCounts.current })
  currentDayCounts.current = shellPick.kept
  const shellDayCounts = shellPick.counts
  const [journalAll, setJournal] = useState([])
  // V2.2: the OPEN evaluation's Journal entries (every view below); journalAll only where identity must be checked across
  // evaluations (the CSV sync's create-if-absent plan)
  const journal = useMemo(() => recordsFor('journal', journalAll, ws.scope), [journalAll, ws.scope])
  // the trader's flat checks in the Journal sync panel (memory only, never stored): held here so the Lab's line counts
  // checked same-day trades as ready (S5 audit 2026-10-20)
  // V1.4: the flat-check answers are kept on this device per signed-in user (journal/flatStore.js), so a reload does
  // not ask them again; each answer belongs to one account label + contract + set of imported files
  // SC-R1.3: a stored record this build cannot read is never written over (storage/recordGuard.js); heldTick re-runs the
  // saves below once the trader has set one aside
  const [heldTick, setHeldTick] = useState(0)
  const mayWrite = (kind, key) => readyToWrite({ getItem: storageGet, setItem: storageSet }, kind, key)
  const [jsyncFlat, setJsyncFlat] = useState(() => loadFlatNow(labScope))
  const flatFor = useRef(labScope)
  useEffect(() => {
    if (flatFor.current !== labScope) { flatFor.current = labScope; setJsyncFlat(loadFlatNow(labScope)); return }
    const k = flatKey(labScope)
    if (!k || eraseLockedRef.current) return // an erased / locked tab never writes its old answers back (sec L2)
    const next = flatRecord(jsyncFlat)
    if (storageGet(k) !== next && (Object.keys(jsyncFlat).length || storageGet(k) != null) && mayWrite('flat', k)) storageSet(k, next)
  }, [jsyncFlat, labScope, heldTick]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (eraseLocked) setJsyncFlat({}) }, [eraseLocked])
  useEffect(() => {
    const on = (ev) => { if (!eraseLockedRef.current && ev.storageArea === window.localStorage && ev.key === flatKey(labScope)) { if (!storedReadable('flat', ev.newValue)) markDamaged(labScope, 'boundary'); setJsyncFlat(readFlat(ev.newValue)) } }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [labScope])
  // 2026-11-13 guided review: the owner's "No" / "Not sure" answers (journal/flatOther.js) — never evidence, kept beside
  // the flat answers with the same per-user scope, erase lock and cross-tab rules, so a reload does not ask again
  const [flatOther, setFlatOther] = useState(() => loadFlatOtherNow(labScope))
  const otherFor = useRef(labScope)
  useEffect(() => {
    if (otherFor.current !== labScope) { otherFor.current = labScope; setFlatOther(loadFlatOtherNow(labScope)); return }
    const k = flatOtherKey(labScope)
    if (!k || eraseLockedRef.current) return
    const next = flatOtherRecord(flatOther)
    if (storageGet(k) !== next && (Object.keys(flatOther).length || storageGet(k) != null) && mayWrite('flatOther', k)) storageSet(k, next)
  }, [flatOther, labScope, heldTick]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (eraseLocked) setFlatOther({}) }, [eraseLocked])
  useEffect(() => {
    const on = (ev) => { if (!eraseLockedRef.current && ev.storageArea === window.localStorage && ev.key === flatOtherKey(labScope)) { if (!storedReadable('flatOther', ev.newValue)) markDamaged(labScope, 'boundary'); setFlatOther(readFlatOther(ev.newValue)) } }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [labScope])
  // 2026-11-13 CSV-assisted counts: this device's limit AUDIT (session/limitAudit.js) — limit-reached events, the trader's
  // corrections of a mistaken entry, CSV adoptions. Append-only: every append re-reads the disk first (another tab's events
  // are kept), and an unreadable log is never overwritten (it is reported instead). Never a gate input.
  const [audit, setAudit] = useState(() => readAudit(storageGet(auditKey(labScope))))
  useEffect(() => { setAudit(readAudit(storageGet(auditKey(labScope)))) }, [labScope])
  useEffect(() => { if (eraseLocked) setAudit({ events: [], invalid: false }) }, [eraseLocked])
  useEffect(() => {
    const on = (ev) => { if (!eraseLockedRef.current && ev.storageArea === window.localStorage && ev.key === auditKey(labScope)) setAudit(readAudit(ev.newValue)) }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [labScope])
  // -> true when kept on this device
  const appendAudit = (ev) => {
    const k = auditKey(labScope)
    if (!k || eraseLockedRef.current) return false
    const disk = readAudit(storageGet(k))
    if (disk.invalid) { setAudit(disk); return false }
    let rec
    try { rec = auditRecord(disk.events, ev, ev.tradeDate) } catch { return false } // an event the log cannot hold is never a crash
    if (!storageSet(k, JSON.stringify(rec))) return false
    setAudit({ events: rec.events, invalid: false })
    return true
  }
  // a Yes given anywhere (Journal sync's tick included) replaces a No / Not sure to the same question
  useEffect(() => {
    setFlatOther((o) => {
      let changed = false
      const next = {}
      for (const [k, a] of Object.entries(o)) {
        const f = jsyncFlat[k] || {}
        const kept = Object.fromEntries(Object.entries(a).filter(([fact]) => !(f[fact] && Number.isFinite(f[fact + 'AtMs']))))
        if (Object.keys(kept).length !== Object.keys(a).length) changed = true
        if (Object.keys(kept).length) next[k] = kept
      }
      return changed ? next : o
    })
  }, [jsyncFlat])
  // Review V2 flat-boundary fix (2026-11-15): answers saved under a check's pre-fix key move to its current key once
  // (journal/flatStore.js moveLegacyAnswers: exact same evidence only, moved never copied)
  // only for the checks of THIS sign-in's open history (the execution snapshot names its device scope; financial review L3)
  const legacyChecks = journalCandidates && labExecution && (labExecution.scope ?? null) === labScope ? journalCandidates.checks : null
  useEffect(() => {
    if (!legacyChecks || !legacyChecks.length || eraseLockedRef.current || flatFor.current !== labScope || otherFor.current !== labScope) return
    setJsyncFlat((f) => moveLegacyAnswers(f, legacyChecks))
    setFlatOther((o) => moveLegacyAnswers(o, legacyChecks))
  }, [legacyChecks, labScope])
  const [bcOpen, setBcOpen] = useState(false)
  const [bcFrom, setBcFrom] = useState(null) // where the boundary panel was opened from: its way back (used once)
  // functional updates (financial review L2): an answer from another tab that arrived after this render is never dropped
  const answerBoundary = (key, fact, value) => {
    const at = Date.now()
    setJsyncFlat((f) => answerFact(f, {}, key, fact, value, at).flat)
    setFlatOther((o) => answerFact({}, o, key, fact, value, at).other)
  }
  // V1.6: the owner's optional day notes (journal/dayNoteStore.js) — this device, per signed-in user; no figure reads them
  // V1.8: two keys — the original holds the newest 400 exactly as an older build reads them, the rest live beside it
  const readNotesNow = (scope) => {
    const main = storageGet(dayNoteKey(scope)), more = storageGet(dayNoteMoreKey(scope))
    if (!storedReadable('notes', main) || !storedReadable('notesMore', more)) markDamaged(scope, 'notes')
    return readAllDayNotes(main, more)
  }
  // -> true when both records are on this device as given (a key with nothing to hold is removed)
  const writeNotes = (scope, notes) => {
    const k = dayNoteKey(scope), km = dayNoteMoreKey(scope)
    if (!mayWrite('notes', k) || !mayWrite('notesMore', km)) return Object.keys(notes).length === 0
    const { main, more } = dayNotesRecords(notes)
    // order matters (review): the notes moving beside the original key are written FIRST — if that write fails, the
    // original key is left as it was, so no note is ever in neither; the key beside is emptied only after the original
    if (more != null && storageGet(km) !== more && !(storageSet(km, more) && storageGet(km) === more)) return false
    if (storageGet(k) !== main && (Object.keys(notes).length || storageGet(k) != null) && !(storageSet(k, main) && storageGet(k) === main)) return false
    if (more == null && storageGet(km) != null) { try { window.localStorage.removeItem(km) } catch { return false } }
    return true
  }
  const [dayNotes, setDayNotes] = useState(() => readNotesNow(noteScope))
  const [dayNotesSaveFailed, setDayNotesSaveFailed] = useState(false) // the device refused the write (full / blocked): the form says so
  const notesFor = useRef(noteScope)
  useEffect(() => {
    if (notesFor.current !== noteScope) { notesFor.current = noteScope; setDayNotes(readNotesNow(noteScope)); return }
    if (!dayNoteKey(noteScope) || eraseLockedRef.current) return
    setDayNotesSaveFailed(!writeNotes(noteScope, dayNotes))
  }, [dayNotes, noteScope, heldTick]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (eraseLocked) setDayNotes({}) }, [eraseLocked])
  useEffect(() => {
    const on = (ev) => { if (!eraseLockedRef.current && ev.storageArea === window.localStorage && (ev.key === dayNoteKey(noteScope) || ev.key === dayNoteMoreKey(noteScope))) setDayNotes(readNotesNow(noteScope)) }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [noteScope])
  // fin review HIGH-3: an archived evaluation's (or the unassigned) notes and discipline record are read-only on the device too
  const notesReadOnly = ws.readOnly
  const saveDayNote = (account, day, note) => { if (notesReadOnly) return false; setDayNotes((n) => withDayNote(n, account, day, note)); return true }
  // CLOUD HISTORY P3: the stores held in React state, as the sync of the CURRENT history reads and writes them
  // (cloudHistory/extras.js). Every write is a functional update, so an answer or a note typed in the same moment is never
  // dropped; the sync's own compare-and-swap then keeps whichever came first and sees the other next round. Notes and the
  // discipline record travel only while the notes shown are those of the synced history's evaluation (never another
  // evaluation's, never a read-only archived one).
  const flatRef = useRef(jsyncFlat); flatRef.current = jsyncFlat
  const otherRef = useRef(flatOther); otherRef.current = flatOther
  // V1.9: the owner's discipline record — reflections, commitments, self-assessments (discipline/disciplineStore.js):
  // this device, per signed-in user, one key; no figure, check or limit reads it. Held exactly as the day notes are.
  const readDisciplineNow = (scope) => { const raw = storageGet(disciplineKey(scope)); if (!storedReadable('discipline', raw)) markDamaged(scope, 'disc'); return readDiscipline(raw) }
  const [disc, setDisc] = useState(() => readDisciplineNow(noteScope))
  const [discSaveFailed, setDiscSaveFailed] = useState(false)
  const discFor = useRef(noteScope)
  useEffect(() => {
    if (discFor.current !== noteScope) { discFor.current = noteScope; setDisc(readDisciplineNow(noteScope)); return }
    const k = disciplineKey(noteScope)
    if (!k || eraseLockedRef.current) return
    const next = disciplineRecord(disc)
    const empty = !Object.keys(disc.commitments).length && !Object.keys(disc.reflections).length && !Object.keys(disc.assessments).length
    if (storageGet(k) === next || (empty && storageGet(k) == null)) return
    if (!mayWrite('discipline', k)) { setDiscSaveFailed(!empty); return }
    setDiscSaveFailed(!(storageSet(k, next) && storageGet(k) === next))
  }, [disc, noteScope, heldTick]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (eraseLocked) setDisc(emptyDiscipline()) }, [eraseLocked])
  useEffect(() => {
    const on = (ev) => { if (!eraseLockedRef.current && ev.storageArea === window.localStorage && ev.key === disciplineKey(noteScope)) { if (!storedReadable('discipline', ev.newValue)) markDamaged(noteScope, 'disc'); setDisc(readDiscipline(ev.newValue)) } }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [noteScope])
  // read again whenever one of these records changes here or in another tab (the storage listeners set the state)
  const heldList = useMemo(() => heldRecords(storageGet, { scope: labScope, noteScope }), [labScope, noteScope, heldTick, jsyncFlat, flatOther, dayNotes, disc]) // eslint-disable-line react-hooks/exhaustive-deps
  // each handler -> false when the store REFUSES the words (over-long, unknown commitment): the form then says so
  // instead of "saved" (security review); the refusal is decided on the record as held now, the write on the latest
  const saveReflection = (account, day, r) => { if (notesReadOnly) return false; if (!blankReflection(r) && !cleanReflection({ ...r, atMs: r.atMs || 1 })) return false; setDisc((s) => withReflection(s, account, day, r)); return true }
  const addDisciplineCommitment = (input) => { if (notesReadOnly) return false; const id = newCommitmentId(), now = Date.now(); if (addCommitment(disc, input, now, id) === disc) return false; setDisc((s) => addCommitment(s, input, now, id)); return true }
  const editDisciplineCommitment = (id, patch) => { if (notesReadOnly) return false; const nid = newCommitmentId(), now = Date.now(); if (editCommitment(disc, id, patch, now, nid) === disc) return false; setDisc((s) => editCommitment(s, id, patch, now, nid)); return true }
  const retireDisciplineCommitment = (id) => { if (notesReadOnly) return false; const now = Date.now(); if (retireCommitment(disc, id, now) === disc) return false; setDisc((s) => retireCommitment(s, id, now)); return true }
  const assessCommitment = (a) => { if (notesReadOnly) return false; const now = Date.now(); if (withAssessment(disc, a, now) === disc) return false; setDisc((s) => withAssessment(s, a, now)); return true }
  // V1.8: a daily notes file restored (ui/DeviceBackup.jsx: only additions, or the differing notes the owner chose) —
  // written to this device first and read back, so the outcome shown is what the device now holds
  // the notes as stored right now (another tab may have saved since this tab's last render) — the restore plans on these
  // V2.2: a download holds the OPEN evaluation's notes; a restore is written to the pre-workspace keys — in workspace mode
  // that is the UNASSIGNED historical records (a notes file names no evaluation, so it is never silently attributed to the
  // current one; the owner assigns what it restored, workspace/localScope.js)
  // Trading Intelligence V1.1: the observation log rides in the same file (intel/observationBackup.js) — read from storage
  // NOW (another tab may have logged since), with whose it is (the scope), the current trade date and this browser's
  // account histories (to say which restored observations can link here)
  const readDeviceNotes = () => ({
    dayNotes: readNotesNow(noteScope), flatChecks: readFlat(storageGet(flatKey(labScope))), discipline: readDisciplineNow(noteScope),
    // "today" = the EARLIER of the Session Check's trade date and the clock's (integrity review L1: in the tick after 18:00 ET
    // the Session Check may still log under the day that just ended — that day is held too)
    observations: readLog(storageGet(obsLogKey(labScope))), scope: labScope, today: [tradeDate, etSessionDayKey(new Date())].sort()[0],
    knownHistories: hs && hs.phase === 'ready' ? hs.registry.histories.map((h) => h.id) : null,
    tradePlans: readPlans(storageGet(plansKey(labScope))), guard: readGuard(storageGet(guardKey(labScope))), adoptions: readAdopt(storageGet(adoptKey(labScope))), limitHistory: readAudit(storageGet(auditKey(labScope))), now: Date.now(),
  })
  // Weekly Review V1 evidence fix: a restore is PLANNED on the records it writes to (the pre-workspace keys), never on the
  // open evaluation's — otherwise restoring a file in an open evaluation overwrote the unassigned notes with the evaluation's
  const readRestoreTarget = () => ({ ...readDeviceNotes(), dayNotes: readNotesNow(labScope), discipline: readDisciplineNow(labScope) })
  // Weekly Review V1: the erase dialog names the device-only records it also removes (the same keys eraseDeviceEntries
  // clears: the pre-workspace scope) and offers their file first
  const eraseNotesOffer = () => {
    const f = readRestoreTarget()
    const n = (x, w, p) => (x ? plural(x, w, p) : '')
    const d = f.discipline || {}
    const discN = Object.keys(d.commitments || {}).length + Object.keys(d.reflections || {}).length + Object.keys(d.assessments || {}).length
    const len = (x, k) => (x && !x.invalid && x[k] ? x[k].length : 0)
    const parts = [n(Object.keys(f.dayNotes || {}).length, 'daily note'), n(discN, 'discipline record'), n(len(f.observations, 'obs'), 'readiness observation'), n(len(f.tradePlans, 'plans'), 'trade plan'),
      n(len(f.guard, 'versions') + len(f.guard, 'pauses'), 'discipline guard record'), n(len(f.adoptions, 'items'), 'adopted finding'), n(len(f.limitHistory, 'events'), 'limit history record')].filter(Boolean)
    return {
      summary: parts.length ? parts.join(', ') : null,
      download: () => {
        const at = new Date().toISOString()
        const fresh = readRestoreTarget()
        const r = notesFileOf(fresh, labScope, at)
        if (r.error) return { ok: false, error: r.error }
        const name = deviceNotesFilename(at)
        downloadFile(r.text, name)
        // review M2: a section this device cannot read is not in the file — said, never silently left out
        const unread = [['observations', 'readiness observations'], ['tradePlans', 'trade plans'], ['guard', 'discipline guard records'], ['adoptions', 'adopted findings'], ['limitHistory', 'limit history']].filter(([k]) => fresh[k] && fresh[k].invalid).map(([, w]) => w)
        return { ok: true, name, unread }
      },
    }
  }
  const restoreDeviceNotes = ({ dayNotes: nextNotes, flatChecks: nextFlat, discipline: nextDisc = null, observations: nextObs = null, tradePlans: nextPlans = null, guard: nextGuard = null, adoptions: nextAdopt = null, limitHistory: nextAudit = null }) => {
    const nk = dayNoteKey(labScope), fk = flatKey(labScope), dk = disciplineKey(labScope), ok = obsLogKey(labScope), pk = plansKey(labScope), gk = guardKey(labScope), ak = adoptKey(labScope)
    if (!nk || !fk || !dk || !ok || !pk || !gk || !ak || eraseLockedRef.current) return { ok: false, message: 'notes cannot be saved in this tab right now' }
    // SC-R1.3: a restore writes the notes, discipline and flat records — never over one that cannot be read
    const cannot = heldRecords(storageGet, { scope: labScope, noteScope: labScope }).filter((h) => h.kind !== 'flatOther')
    if (cannot.length) return { ok: false, message: `the ${cannot.map((h) => h.label).join(', ')} on this device cannot be read, so nothing was written over them — set them aside first (the notice at the top of the page)` }
    for (const [kind, key] of [['notes', nk], ['notesMore', dayNoteMoreKey(labScope)], ['discipline', dk], ['flat', fk]]) if (!mayWrite(kind, key)) return { ok: false, message: 'this device refused to keep a copy of the current records (storage full or blocked)' }
    const lk = auditKey(labScope)
    const before = { main: storageGet(nk), more: storageGet(dayNoteMoreKey(labScope)), disc: storageGet(dk), obs: storageGet(ok), plans: storageGet(pk), guard: storageGet(gk), adopt: storageGet(ak), audit: lk ? storageGet(lk) : null }
    const putBack = (key, was) => { if (was == null) { try { window.localStorage.removeItem(key) } catch { /* blocked */ } } else storageSet(key, was) }
    const putBackObs = () => { if (nextObs) putBack(ok, before.obs); if (nextPlans) putBack(pk, before.plans); if (nextGuard) putBack(gk, before.guard); if (nextAdopt) putBack(ak, before.adopt); if (nextAudit && lk) putBack(lk, before.audit) }
    // Weekly Review V1: the Session Check limit history first of all (read back); a refusal changes nothing
    if (nextAudit) {
      const rec = JSON.stringify(nextAudit)
      if (!lk || !(storageSet(lk, rec) && storageGet(lk) === rec)) { if (lk) putBack(lk, before.audit); return { ok: false, message: 'this device refused to save the limit history (storage full or blocked)' } }
    }
    // Trading Intelligence V1: the adopted findings are written before everything else (read back); a refusal changes nothing
    if (nextAdopt) {
      const rec = adoptRecord(nextAdopt)
      if (!(storageSet(ak, rec) && storageGet(ak) === rec)) { putBack(ak, before.adopt); if (nextAudit && lk) putBack(lk, before.audit); return { ok: false, message: 'this device refused to save the adopted findings (storage full or blocked)' } }
    }
    // Discipline Guard V1: the guard records are written first of all (read back); a refusal leaves everything as it was
    if (nextGuard) {
      const rec = guardRecord(nextGuard)
      if (!(storageSet(gk, rec) && storageGet(gk) === rec)) { putBack(gk, before.guard); if (nextAdopt) putBack(ak, before.adopt); if (nextAudit && lk) putBack(lk, before.audit); return { ok: false, message: 'this device refused to save the discipline guard records (storage full or blocked)' } }
    }
    // Execution Intelligence V1: the trade plans are written first too (read back); a refusal puts everything back
    if (nextPlans) {
      const rec = plansRecord(nextPlans)
      if (!(storageSet(pk, rec) && storageGet(pk) === rec)) { putBack(pk, before.plans); if (nextGuard) putBack(gk, before.guard); if (nextAdopt) putBack(ak, before.adopt); if (nextAudit && lk) putBack(lk, before.audit); return { ok: false, message: 'this device refused to save the trade plans (storage full or blocked)' } }
    }
    // the observation log FIRST (read back): a log that cannot be written leaves everything as it was. The merged log was
    // built from storage read at the moment of the click (DeviceBackup apply -> readNow), so another tab's newer
    // observations are kept; a change in what the restore would ADD makes it ask again
    if (nextObs) {
      const rec = logRecord(nextObs)
      if (!(storageSet(ok, rec) && storageGet(ok) === rec)) { putBackObs(); return { ok: false, message: 'this device refused to save the readiness observations (storage full or blocked)' } }
    }
    // V1.9: the discipline records are written FIRST (and read back) — if the device refuses them, nothing else changes
    if (nextDisc) {
      const rec = disciplineRecord(nextDisc)
      if (storageGet(dk) !== rec && !(storageSet(dk, rec) && storageGet(dk) === rec)) {
        if (before.disc == null) { try { window.localStorage.removeItem(dk) } catch { /* blocked */ } } else storageSet(dk, before.disc)
        putBackObs()
        return { ok: false, message: 'this device refused to save them (storage full or blocked)' }
      }
    }
    if (!writeNotes(labScope, nextNotes)) {
      // put back exactly what was there (a half-written pair must not stay)
      if (before.main == null) { try { window.localStorage.removeItem(nk) } catch { /* blocked */ } } else storageSet(nk, before.main)
      if (before.more == null) { try { window.localStorage.removeItem(dayNoteMoreKey(labScope)) } catch { /* blocked */ } } else storageSet(dayNoteMoreKey(labScope), before.more)
      if (nextDisc) { if (before.disc == null) { try { window.localStorage.removeItem(dk) } catch { /* blocked */ } } else storageSet(dk, before.disc) }
      putBackObs()
      return { ok: false, message: 'this device refused to save them (storage full or blocked)' }
    }
    const flatSaved = storageSet(fk, flatRecord(nextFlat))
    if (nextObs) setObsLog(readLog(storageGet(ok)))
    if (nextPlans) setPlansState(readPlans(storageGet(pk)))
    if (nextGuard) setGuardState(readGuard(storageGet(gk)))
    if (nextAdopt) setAdoptState(readAdopt(storageGet(ak)))
    if (nextAudit && lk) setAudit(readAudit(storageGet(lk)))
    const plansSaved = nextPlans ? nextPlans.length - readPlans(before.plans).plans.length : 0
    setDayNotesSaveFailed(false)
    setDayNotes(readNotesNow(noteScope))
    setJsyncFlat(readFlat(storageGet(fk)))
    if (nextDisc) { setDiscSaveFailed(false); setDisc(readDisciplineNow(noteScope)) }
    return { ok: true, flatSaved, unassigned: ws.mode === 'workspace', plansSaved: nextPlans ? plansSaved : null }
  }
  const [journalError, setJournalError] = useState('')
  const [journalLoaded, setJournalLoaded] = useState(false) // the first snapshot arrived (sync matches only against a loaded Journal)
  // the Shadow Ledger is one per user (the paper exam, not an evaluation's results): shown in every workspace
  const [shadowEvents, setShadowEvents] = useState([])
  const [shadowError, setShadowError] = useState('')
  const [account, setAccount] = useState(null) // snapshot payload { connected, ... }
  const [accountFills, setAccountFills] = useState(null) // { connected, fills:[...] }
  // Session-scoped entries: focus/stress/sleep, vix, atr, atrBaseline, trades, losses, balance, limitLatch. V1.3 (D2): kept
  // on THIS device for the current ES trade date (session/entryStore.js) and restored after a reload; a record that cannot
  // be restored intact fails closed (restore.status 'invalid' -> no one-tap "Start session", see discipline.js).
  const [restore, setRestore] = useState(() => loadDeviceEntries(labScope, etSessionDayKey(new Date())))
  const [entries, setEntries] = useState(() => restore.entries)
  const entriesRef = useRef(entries) // for handlers registered once (the storage event)
  entriesRef.current = entries
  // the record on this device this tab last read, adopted or wrote (its check): any other record there is another
  // tab's, not seen yet — its counts are merged, never overwritten (release-gate fix)
  const syncedCheck = useRef(restore.check || null)
  // D3: the last confirmed balance / ATR baseline, offered on a later trade date (never used until the trader taps)
  const [remembered, setRemembered] = useState(() => readRemembered(storageGet(rememberedKey(labScope))))
  const [tickSizeEdited, setTickSizeEdited] = useState(false)

  // A #trade-review-lab link (old bookmarks, the Lab's own anchor) switches to the Lab view.
  useEffect(() => {
    const onHash = () => { if (window.location.hash === `#${LAB_ANCHOR}`) setView('lab') }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // Live ET clock (drives the window gate, the 18:00 roll and the market-calendar date). Read every second, but the
  // state changes only when the minute does (every rule is whole-minute), so the window opens / closes on screen within
  // a second of 10:00:00 / 15:00:00 ET without re-rendering every second. A hidden tab's timers are throttled by the
  // browser: returning to the tab (visibility / focus / pageshow) re-reads the clock at once.
  useEffect(() => {
    const read = () => {
      const t = Date.now()
      setNowMs((prev) => (Math.floor(prev / 60000) === Math.floor(t / 60000) ? prev : t))
    }
    const id = setInterval(read, 1000)
    const onVis = () => { if (document.visibilityState !== 'hidden') read() }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('focus', read)
    window.addEventListener('pageshow', read)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('focus', read)
      window.removeEventListener('pageshow', read)
    }
  }, [])

  // F0 — VIX auto-feed. A bucket the trader chose for this session wins; otherwise the feed's bucket (labelled
  // "VIX feed"); otherwise NOT SET (the conditions check stays incomplete). Never a silent default.
  const vixFeed = useVixFeed()

  // T4.2 — live subscription to the signed-in user's Firestore journal.
  useEffect(() => {
    setJournalLoaded(false)
    if (!uid) {
      setJournal([])
      return
    }
    const unsub = subscribeJournal(
      uid,
      (entries) => {
        setJournal(entries)
        setJournalLoaded(true)
        setJournalError('')
      },
      () =>
        setJournalError(
          'Could not load your journal — make sure Firestore is enabled and the security rules are published (docs/INSTALL.md).',
        ),
    )
    return unsub
  }, [uid])

  // Session Management V1 — live subscription to the owner's session documents (users/{uid}/sessions/{tradeDate}): the
  // plan and the confirmed declaration per trade date. Review evidence only: nothing here feeds a Session Check count.
  const [sessionsAll, setSessions] = useState({})
  const sessions = useMemo(() => sessionsFor(sessionsAll, ws.scope), [sessionsAll, ws.scope])
  // fin review HIGH-2: Today, Session Check and the discipline workflow describe the CURRENT evaluation, whichever one is
  // open on screen (the V2.1 rule for the current account history)
  const curScope = useMemo(() => (ws.mode === 'workspace' ? { mode: 'workspace', evalId: ws.registry.activeId, assignments: ws.assignments } : ws.scope), [ws.mode, ws.registry, ws.assignments, ws.scope])
  const journalCurrent = useMemo(() => recordsFor('journal', journalAll, curScope), [journalAll, curScope])
  const sessionsCurrent = useMemo(() => sessionsFor(sessionsAll, curScope), [sessionsAll, curScope])
  const [sessionsError, setSessionsError] = useState('')
  useEffect(() => {
    setSessions({})
    setSessionsError('')
    if (!uid) return undefined
    return subscribeSessions(
      uid,
      (docs) => { setSessions(docs); setSessionsError('') },
      (err) => setSessionsError(err && err.code === 'permission-denied'
        ? 'the database rules for session declarations are not published yet (Journal, Insights and the Session Check work without them)'
        : 'they could not be loaded just now'),
    )
  }, [uid])

  // R5 — live subscription to the user's Shadow Ledger event stream (append-only calls + exits).
  useEffect(() => {
    if (!uid) {
      setShadowEvents([])
      return
    }
    const unsub = subscribeShadow(
      uid,
      (events) => {
        setShadowEvents(events)
        setShadowError('')
      },
      () => setShadowError('Could not load the Shadow Ledger — ensure Firestore is enabled and rules are published.'),
    )
    return unsub
  }, [uid])

  // F2 — Account reads (read-only, server-side creds). Manual refresh + a GENTLE poll (every 5 min while
  // signed in) — rate-limit respectful. Graceful blocked-state: the panel renders "not connected" when the
  // server has no Tradovate key configured (no crash).
  // §25 import-off: once the server answers that broker import is off, this tab stops polling (display + fewer requests
  // only — the server refuses every broker login and read regardless of what any client does)
  const importOffRef = useRef(false)
  const pollRef = useRef(null)
  const refreshAccount = async () => {
    // a locked tab (an erase ran or is running) stops polling the broker: the account function re-saves fills on
    // every poll (security review L2)
    if (!uid || eraseLockedRef.current || importOffRef.current) return
    const [snap, fl] = await Promise.all([fetchAccountSnapshot(), fetchAccountFills()])
    if ((snap && snap.importOff) || (fl && fl.importOff)) {
      importOffRef.current = true
      if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null }
    }
    setAccount(snap)
    setAccountFills(fl)
  }
  useEffect(() => {
    if (!uid) { setAccount(null); setAccountFills(null); return }
    refreshAccount()
    const id = setInterval(refreshAccount, 5 * 60 * 1000) // gentle poll (stopped by an import-off answer)
    pollRef.current = id
    return () => { clearInterval(id); if (pollRef.current === id) pollRef.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid])
  const onConfirmRoundTrip = async (draft, confirm) => {
    if (eraseWatch) await eraseWatch.assertWritable()
    await importRoundTrip(uid, draft, confirm)
    // refresh so the just-confirmed trip drops out of the pending list (deduped by tripKey) — never while import is off
    if (!importOffRef.current) setAccountFills(await fetchAccountFills())
  }

  // Top-level field setter and section setter (immutable).
  const set = (key, value) => setCtx((c) => ({ ...c, [key]: value }))
  const setRaw = (key, value) => {
    if (key === 'tickSize') setTickSizeEdited(true)
    setReadsRaw((r) => ({ ...r, [key]: value }))
  }

  // Session-scoped entries, read for "now" (the clock re-reads at each new minute, so the 18:00 ET roll expires them on time).
  const cur = (k) => currentValue(entries[k], nowMs)
  // the limit latch (entryStore.js): once a limit is reached on a trade date its counts are a floor for that trade date
  const latch = cur('limitLatch')
  const selfCount = (k) => flooredCount(cur(k), latch, k)
  // Which account a typed balance would be for right now: the chosen one while it is ACTIVE, else the only active
  // one; 'none' while several are active and none is chosen; 'stale-choice' while the chosen account is no longer
  // active (removed or archived) — a balance typed then is never used, so it can never become an archived account's;
  // 'no-account' when the broker lists no active account (a typed balance is then MANUAL-ONLY, tied to no account);
  // 'offline' while the broker is not connected (also manual-only). Keys never match across these states.
  const eligibleNow = eligibleAccounts(account)
  const chosenNow = cur('sizingAccount')
  const balanceKey = !(account && account.connected) ? 'offline'
    : chosenNow != null ? (eligibleNow.some((a) => String(a.id) === String(chosenNow)) ? `acct:${chosenNow}` : 'stale-choice')
      : eligibleNow.length === 1 ? `acct:${eligibleNow[0].id}` : eligibleNow.length === 0 ? 'no-account' : 'none'
  const typedBalanceInUse = cur('balance') != null && balanceKey !== 'none' && balanceKey !== 'stale-choice' && cur('balanceFor') === balanceKey
  const sessionEntries = {
    // the counts read through the limit latch: a cleared or lower count never shows a reached limit as clear
    val: (k) => (k === 'trades' || k === 'losses' ? selfCount(k) : cur(k)),
    // 2026-11-13: what the trader's own entry says, WITHOUT the latch floor — the count fields show this, so clearing a
    // field never puts the latched number back into it (the root cause of "11 of 3" / "21 of 2": the floor reappeared
    // in the emptied field and the next digit typed was appended to it). The gate still reads val() (floored).
    typed: (k) => cur(k),
    // stamp and read with the same instant, so an entry made just after the 18:00 roll is never read as expired
    enter: (k, v) => {
      const t = Date.now(); setNowMs(t)
      // a typed balance remembers the account it was typed for (see typedBalanceInUse)
      setEntries((e) => ({ ...e, [k]: makeEntry(v, t), ...(k === 'balance' ? { balanceFor: makeEntry(v == null ? null : balanceKey, t) } : {}) }))
      // D3: remember a confirmed balance (manual-only account keys) and ATR baseline for a later dated suggestion
      if (v != null && v !== '' && (k === 'atrBaseline' || (k === 'balance' && (balanceKey === 'offline' || balanceKey === 'no-account')))) {
        const n = Number(v)
        if (Number.isFinite(n) && n > 0) {
          const rec = rememberedRecord(remembered, k, n, { tradeDate: etSessionDayKey(new Date(t)), atMs: t, accountKey: balanceKey })
          storageSet(rememberedKey(labScope), JSON.stringify(rec))
          setRemembered(readRemembered(JSON.stringify(rec)))
        }
      }
    },
    expiredFrom: (k) => (isExpired(entries[k], nowMs) ? entries[k].sessionKey : null),
    enteredAt: (k) => (currentValue(entries[k], nowMs) != null ? entries[k].enteredAtMs : null),
    // an entry brought back from this device after a reload (labelled "restored")
    restored: (k) => Boolean(entries[k] && entries[k].restored && currentValue(entries[k], nowMs) != null),
    // what came back from this device after a reload, and whether this device keeps entries at all (D2)
    restoredInfo: () => {
      const xs = Object.values(entries).filter((x) => x && x.restored && x.sessionKey === etSessionDayKey(new Date(nowMs)))
      return xs.length ? { n: xs.length, atMs: Math.max(...xs.map((x) => x.enteredAtMs)) } : null
    },
    storeStatus: restore.status,
    // D3: a dated suggestion for an entry not made yet today, or null
    suggestion: (k) => (cur(k) != null ? null : suggestionFor(remembered, k, { tradeDate: etSessionDayKey(new Date(nowMs)), accountKey: balanceKey })),
  }
  const readiness = { focus: cur('focus'), stress: cur('stress'), sleep: cur('sleep') }
  // Session window (policy SW-3): the market-calendar verdict for the ET date of the clock instant. The gate is open
  // only on a regular full trading day; a weekend, holiday, early-close day or a date the calendar does not cover is
  // NO-GO all day (fail closed). timeET is derived from nowMs, so the date and the minute always agree.
  const market = marketDayAt(nowMs)
  const ctxEff = { ...ctx, windowPolicy: config.gates.window.policy }
  // The feed's reading judged against THIS trade date (vixStatus.js): only the close this trade date needs is
  // 'latest'; an older close (publication lag after the 18:00 roll, a holiday, a stuck source) is shown but never
  // offered for confirmation, and an unavailable feed shows no value at all.
  const vixRead = vixReading(vixFeed, etSessionDayKey(new Date(nowMs)))
  const feedBucket = canConfirm(vixRead) && vixFeed.data?.bucket ? vixFeed.data.bucket : null
  // VIX counts only once it is ENTERED or CONFIRMED for this session: the feed's bucket is a suggestion (it is a
  // daily close fetched on load and does not roll at 18:00), confirmed with one click into a session-scoped entry.
  const vix = {
    reading: vixRead,
    today: etSessionDayKey(new Date(nowMs)),
    readingBucket: feedBucket, // only for the close this trade date needs; an older close shows no bucket
    bucket: cur('vix'),
    source: cur('vix') != null ? (cur('vixSource') === 'feed' ? 'feed' : 'user') : null,
    feedBucket,
    tradeDate: entries.vix?.sessionKey,
    confirmFeed: () => {
      const t = Date.now()
      // re-judged at the click: a roll between render and click must not confirm a close the new trade date does not need
      const r = vixReading(vixFeed, etSessionDayKey(new Date(t)))
      if (!canConfirm(r) || !vixFeed.data?.bucket) { setNowMs(t); return }
      setNowMs(t); setEntries((e) => ({ ...e, vix: makeEntry(vixFeed.data.bucket, t), vixSource: makeEntry('feed', t), vixFeedClose: makeEntry(`${r.value}|${r.closeDate}|${r.kind || ''}`, t) }))
    },
    choose: (v) => { const t = Date.now(); setNowMs(t); setEntries((e) => ({ ...e, vix: makeEntry(v, t), vixSource: makeEntry(v == null ? null : 'user', t), vixFeedClose: null })) },
    confirmedClose: cur('vixSource') === 'feed' && cur('vixFeedClose') ? (([v, d, k]) => ({ value: Number(v), closeDate: d, kind: k || null }))(String(cur('vixFeedClose')).split('|')) : null,
  }
  const atrIn = cur('atr'), atrBaseIn = cur('atrBaseline')
  // an ATR state is shown as an observation only when BOTH inputs are finite and above 0 (session/atrInput.js)
  const atrReady = atrPairReady(atrIn, atrBaseIn)

  // Broker connection status (header chip). timeET dep so "stale" re-evaluates on the clock tick.
  const broker = useMemo(() => brokerStatus(account, Date.now(), undefined, { simulated: SIMULATED_BROKER }), [account, timeET])

  // Phase C: the four §1 reads are COMPUTED from raw entry via the shared /reads
  // functions, then injected into the ctx the scorer evaluates (engine untouched).
  const reads = useMemo(() => computeCockpitReads({ ...readsRaw, atr: atrIn ?? '', atrBaseline: atrBaseIn ?? '' }), [readsRaw, atrIn, atrBaseIn])

  // Sizing balance — resolved from the LIVE account snapshot with safe degradation (override > fresh live >
  // suspended). timeET is a dep so staleness re-evaluates on each new clock minute. See account/balance.js.
  // ONE account only (never a sum): the only eligible account, or the one chosen for this session (a session
  // entry, in memory, expiring at the 18:00 ET roll).
  // A typed balance belongs to the account it was typed for (balanceFor): switching the account, an account appearing
  // or the broker connecting never carries it over to a different account — it then reads "not used" until re-entered.
  const sizing = useMemo(
    () => resolveSizingBalance({ snapshot: account, override: typedBalanceInUse ? cur('balance') : null, accountId: cur('sizingAccount'), nowMs }),
    [account, entries, nowMs], // eslint-disable-line react-hooks/exhaustive-deps
  )

  // The accounts the trader can size for (non-archived), each with its own balance for the selector — never summed.
  const sizingAccounts = useMemo(
    () => eligibleAccounts(account).map((a) => ({ id: a.id, name: a.name, balance: liveBalanceFromSnapshot(account, a.id) })),
    [account],
  )

  // Trade count — today's fill-derived round-trips + open positions, with safe degradation (override > live >
  // unavailable). timeET dep so the session-day roll + staleness re-evaluate on the clock tick.
  const tradeCount = useMemo(
    () => resolveTradeCount({ fills: accountFills, override: selfCount('trades'), nowMs }),
    [accountFills, entries, nowMs], // eslint-disable-line react-hooks/exhaustive-deps
  )
  // Day losses — completed round-trips today with net-of-commission P&L < 0, same source + boundary.
  const dayLosses = useMemo(
    () => resolveDayLosses({ fills: accountFills, override: selfCount('losses'), nowMs }),
    [accountFills, entries, nowMs], // eslint-disable-line react-hooks/exhaustive-deps
  )
  // The broker's own values, shown BESIDE any self-report (never replaced by it). The resolvers above apply the
  // self-report exactly as the old manual override did; these re-read the fills with no override.
  const brokerCounts = useMemo(() => {
    const tc = resolveTradeCount({ fills: accountFills, override: null, nowMs })
    const dl = resolveDayLosses({ fills: accountFills, override: null, nowMs })
    const live = resolveSizingBalance({ snapshot: account, override: null, accountId: cur('sizingAccount'), nowMs })
    // the broker's own balance is shown as it is, even when it cannot be used for sizing (negative / $0)
    const b = (r, v) => ({ value: v, status: r.status === 'suspended' ? 'unavailable' : r.status, ageMs: r.ageMs })
    // the balance beside the self-report is ONE account's: until one is identified there is no broker figure to show
    const acctPending = live.accountProblem === 'needs-selection' || live.accountProblem === 'not-found'
    // connected, but every account archived: there is no broker figure to show (an archived balance is never shown as one)
    const noActive = live.accountProblem === 'no-account'
    // a self-report that differs from the broker's own count (live or stale) is a CONFLICT, never a silent pass
    const differs = (r, own) => own != null && r.status !== 'unavailable' && Number(own) !== Number(r.count)
    return {
      trades: b(tc, tc.count),
      losses: b(dl, dl.count),
      balance: acctPending ? { value: null, status: 'needs-account', ageMs: null } : noActive ? { value: null, status: 'no-account', ageMs: null } : { ...b(live, live.status === 'invalid' ? live.live : live.balance), account: live.account },
      needSelfReport: tc.status === 'unavailable' || dl.status === 'unavailable',
      // why the broker's counts cannot be used (not connected / not separated by account and contract / unverified)
      unverifiedReason: accountFills && accountFills.connected && (tc.status === 'unavailable' || dl.status === 'unavailable') ? (tc.reason || dl.reason || '').replace(/^(trade count|day losses) unavailable — /, '') : null,
      conflict: differs(tc, selfCount('trades')) || differs(dl, selfCount('losses')),
      // V1.3: production answers "broker import off" — say so instead of "not connected" (nothing the trader can connect)
      importOff: Boolean((accountFills && accountFills.importOff) || (account && account.importOff)),
    }
  }, [accountFills, account, entries, nowMs]) // eslint-disable-line react-hooks/exhaustive-deps

  const result = useMemo(() => {
    // Post-teardown, the engine (gates + sizing) only needs the live ATR state from the reads. VWAP zone,
    // CVD, and profile are still shown by the reads panel, but nothing in evaluate() consumes them anymore.
    // Sizing runs on the RESOLVED live/override balance (0 when suspended — the Dashboard hides the card then).
    // The 3-trade cap reads the fill-derived count; when unavailable the gate fails CLOSED (never a silent 0).
    // One ATR feeds both the volatility check and the stop / size (S3c — see session/engineInputs.js).
    const merged = buildEngineCtx({ ctx: ctxEff, readiness, vixBucket: vix.bucket, atrState: reads.atrState, atr: atrIn, timeET, market, sizing, tradeCount, dayLosses })
    const r = evaluate(merged)
    // V3.2: the engine sizes ES / MES only (an unknown instrument would fall back to MES): any other contract chosen in
    // Risk & size gets NO size — never the fallback. ES / MES: the engine's result, untouched (session/contractRisk.js)
    const guarded = guardSizeSuggestion(r.sizeSuggestion, ctx.instrument)
    return guarded === r.sizeSuggestion ? r : { ...r, sizeSuggestion: guarded }
  }, [ctx, market.date, market.status, readiness.focus, readiness.stress, readiness.sleep, vix.bucket, reads, atrIn, timeET, sizing, tradeCount, dayLosses]) // eslint-disable-line react-hooks/exhaustive-deps

  // The window's one status line, built from the gate result itself (session/windowStatus.js)
  const windowView = windowStatus(result.gates.window, nextTradingDay(market.date))

  // Today view: the ES trade date (rolls at 18:00 ET), the session-check summary and the round trips waiting
  // in the account panel (null = cannot be known while the broker is not connected).
  const tradeDate = etSessionDayKey(new Date(nowMs))
  // V3.2 Risk & size: the contract, and the trader's own stop / quantity for its dollar risk — this device, this trade date
  // (session/contractRisk.js: a record of its own, never a check input, never sent). Restored once per (sign-in, trade
  // date) BEFORE anything is written, so a reload never overwrites the record with the defaults; the 18:00 ET roll clears
  // the stop and quantity (the contract choice stays for the tab).
  const [riskIn, setRiskIn] = useState({ stop: null, qty: null, unit: 'points', budget: null })
  const riskRestored = useRef(null)
  const riskJustRestored = useRef(false) // the restore's own commit still holds the pre-restore values: never written
  // V3.2 (review): the open evaluation's own record when there is one (never another evaluation's contract)
  const riskScope = noteScope || labScope
  useEffect(() => {
    const k = riskKey(riskScope)
    const tag = `${riskScope}|${tradeDate}`
    if (!k || riskRestored.current === tag) return
    const rec = readRisk(storageGet(k), tradeDate)
    // another evaluation (or sign-in) with nothing saved starts from the default contract — never the previous one's
    const scopeChanged = riskRestored.current != null && riskRestored.current.split('|')[0] !== riskScope
    if (rec) { setCtx((c) => (c.instrument === rec.root ? c : { ...c, instrument: rec.root })); setRiskIn({ stop: rec.stop, qty: rec.qty, unit: rec.unit, budget: rec.budget }) } else {
      setRiskIn((r) => (r.stop == null && r.qty == null && r.unit === 'points' && r.budget == null ? r : { stop: null, qty: null, unit: 'points', budget: null }))
      if (scopeChanged) setCtx((c) => (c.instrument === defaultCtx.instrument ? c : { ...c, instrument: defaultCtx.instrument }))
    }
    riskRestored.current = tag
    riskJustRestored.current = true
  }, [riskScope, tradeDate])
  useEffect(() => {
    const k = riskKey(riskScope)
    if (!k || riskRestored.current !== `${riskScope}|${tradeDate}`) return
    if (riskJustRestored.current) { riskJustRestored.current = false; return }
    // nothing chosen and nothing on record: write nothing (no device record until the trader uses Risk & size)
    if (storageGet(k) == null && ctx.instrument === defaultCtx.instrument && riskIn.stop == null && riskIn.qty == null && riskIn.unit === 'points' && riskIn.budget == null) return
    storageSet(k, riskRecord(tradeDate, { root: ctx.instrument, stop: riskIn.stop, qty: riskIn.qty, unit: riskIn.unit, budget: riskIn.budget }))
  }, [riskScope, tradeDate, ctx.instrument, riskIn])
  // Session Management V1: today's recorded Journal trades (display only) and the latest EARLIER trade date with activity
  // that is not declared complete — offered for declaration beside today's
  const journalToday = useMemo(() => journalDayOf(journalCurrent, tradeDate), [journalCurrent, tradeDate])
  // fin review HIGH-1: the one-tap "no trades yet" guard counts today's Journal trades of EVERY evaluation (fail closed: a
  // same-day restart must not hide the trades already taken today)
  const journalTodayAny = useMemo(() => journalDayOf(journalAll, tradeDate), [journalAll, tradeDate])
  const prevSession = useMemo(() => {
    const r = sessionRows({ entries: journalCurrent, sessions: sessionsCurrent, csvDays: shellDayCounts, to: tradeDate, limit: 40 }).find((x) => x.date < tradeDate)
    return r && r.status !== 'complete' ? r : null
  }, [journalCurrent, sessionsCurrent, shellDayCounts, tradeDate])
  // Discipline workflow (presentation only — the loss-limit check is unchanged): where the trader is in the session.
  // F-M1: an owner reset in THIS trade date (from the fills response, else from meta/reset via the erase watch): the
  // counts must be self-reported — no one-tap "no trades yet", never a clear-looking limit
  const resetInfo = (accountFills && accountFills.reset) || (ew && ew.resetCutoffAt ? { cutoffAt: ew.resetCutoffAt, heldUntil: ew.resetSealAt || ew.resetCutoffAt } : null)
  // fin L6: the reset state could not be read AND the broker is unavailable -> treat as a reset day (no one-tap 0/0)
  const resetToday = resetBlocksTradeDate(resetInfo, nowMs) || Boolean(ew && ew.resetUnknown && !(accountFills && accountFills.connected))
  // V1.3: the one-tap "no trades yet" is never offered while today's Journal already holds a trade, while this device's
  // record of today could not be restored intact (D2, fail closed), or after a limit was reached (the latch)
  // 2026-11-13: the limit restriction today (ACTIVE / AWAITING CORRECTION) and the history of earlier trade dates, from the
  // audit; the integrity of the counts in force — checked against the trader's correction while one is on record (the
  // latched counts it corrects stay the gate's floor until the 18:00 ET roll)
  const inForceIntegrity = tradeCount.source === 'override' && dayLosses.source === 'override' ? countIntegrity({ trades: selfCount('trades'), losses: selfCount('losses') }) : { valid: true, problem: null }
  const restriction = restrictionState({ latch, events: audit.events, tradeDate, invalid: !inForceIntegrity.valid })
  // with a correction on record, the trader's own entries (the correction, or anything typed since) are checked (fin L1)
  const integrity = restriction.correction ? countIntegrity({ trades: cur('trades'), losses: cur('losses') })
    : inForceIntegrity
  const discipline = disciplineState({ invalid: !integrity.valid, self: { trades: selfCount('trades'), losses: selfCount('losses') }, broker: brokerCounts, conflict: brokerCounts.conflict, limits: config.gates.lossLimit, csvToday: activityGuardDay(shellDayCounts?.[tradeDate] || null, labDayCountsOwner && labDayCountsOwner.scope === labScope ? labDayCounts?.[tradeDate] || null : null), resetToday,
    journalToday: Math.max(journalToday.records, journalTodayAny.records), restoreProblem: restore.day === tradeDate && (restore.status === 'invalid' || restore.blockStart) ? restore.why || 'invalid' : null, latched: Boolean(latch) })
  // After the session: the Lab's CSV counts for this trade date (beside this session's counts) and for a COMPLETED
  // trade date before it (whose entries expired at the roll). Retrospective, display only — never a gate input.
  // The completed trade date is the latest one the imported CSV holds before this trade date (or one the trader picks
  // from those) — never weekday arithmetic, so a holiday or a gap in trading never hides the last session's review.
  const windowOver = result.gates.window.status === 'after' || result.gates.window.status === 'market-closed'
  const pastCsvDays = shellDayCounts ? Object.keys(shellDayCounts).filter((d) => d < tradeDate).sort().reverse() : []
  const prevTradeDate = pastCsvDays.includes(reviewPick) ? reviewPick : (pastCsvDays[0] || null)
  const recordedFor = (day) => (entries.trades && entries.losses && entries.trades.sessionKey === day && entries.losses.sessionKey === day
    ? { trades: entries.trades.value, losses: entries.losses.value, source: 'self' } : null)
  const afterSession = {
    csvOff: csvSyncOff, // §25 (UX L6): after a reset the review's footer never points to a Journal sync that is off
    today: reconcileWithCsv(shellDayCounts?.[tradeDate] || null, discipline),
    // what THIS tab recorded for the previous trade date before the roll (expired entries, in memory only) — compared
    // with its CSV after the fact; null when the tab was not open or nothing was recorded
    previous: prevTradeDate ? reconcileWithCsv(shellDayCounts[prevTradeDate], recordedFor(prevTradeDate)) : null,
    prevTradeDate,
    pastDays: pastCsvDays,
    pastTrips: shellDayCounts ? Object.fromEntries(pastCsvDays.map((d) => [d, shellDayCounts[d].trades])) : null,
    pickDay: setReviewPick,
    // the SW-3 window is over for the rest of this calendar day (closed at 15:00, or no window today): the review leads
    reviewFirst: windowOver,
    // ...and the CURRENT trade date is still that calendar day (before the 18:00 roll): no window remains for it, so a
    // missing count is not pressed for. After the roll the trade date is the next one, whose window is still ahead (and
    // whose evening trades count): the counts are pressed for exactly as before.
    windowShut: windowOver && tradeDate === market.date,
    // the last Session Check this tab showed while the window was open, per trade date (memory only; see below)
    seen: inWindowSeen.current,
  }
  // V1.9: the discipline loop's session arithmetic (discipline/select.js) — the next session a commitment made now is
  // for, the ONE session waiting for an answer, what the Session Check shows (display only), the CSV context beside an
  // answer. The verdict, gates, counts and limits above never read any of it.
  // the CURRENT trade date's window is over only while the trade date is still this calendar day: after the 18:00 ET roll
  // the new trade date's window is ahead (exactly afterSession.windowShut), so the session to answer for is the one before
  const sessionOver = windowOver && tradeDate === market.date
  const nextSessionDay = fromDayFor({ tradeDate, sessionOver })
  const discDue = useMemo(() => dueAssessment(disc, { tradeDate, sessionOver }), [disc, tradeDate, sessionOver])
  const discNext = useMemo(() => (nextSessionDay ? activeCommitmentFor(disc, { account: null, day: nextSessionDay }) : null), [disc, nextSessionDay])
  const checkCommitments = useMemo(() => commitmentsForSession(disc, tradeDate).slice(0, 2), [disc, tradeDate])
  const evidenceFor = (account, day) => dayEvidence(labExecutionNow, account, day)
  // the way back from Insights › Discipline › Commitments to where it was opened from (UX review): Today, the Session
  // Check, or the day's review as it was — used once, like Patterns' way back
  const [commitmentsBack, setCommitmentsBack] = useState(null) // 'today' | 'check' | { day, account, from } | null
  const openCommitments = (from = null) => { setCommitmentsBack(from || null); setInsightsTab('discipline'); setView('insights'); focusSoon('cm-h') }
  const openReflect = (day, account) => openDay(day, account, 'today', 'rc-h')
  // set both counts in one step ("Not started trading" = an explicit self-report of 0 and 0; "+1" adjusts a report)
  // forDate: the trade date the card showed. A tap in the seconds after the 18:00 ET roll (before the clock tick
  // re-renders) writes nothing — the previous trade date's counts never land in the new one.
  // opts.undo: the trader's own one-minute Undo (SessionFlow) of the change that reached a limit lifts the latch — nothing
  // else does. Another tab's newer counts (this device's record moved on) are adopted first and nothing is written:
  // returns 'stale' so the card asks for the tap again on the counts now shown.
  const recordCounts = (trades, losses, forDate = tradeDate, opts = {}) => {
    const t = Date.now(); setNowMs(t)
    if (etSessionDayKey(new Date(t)) !== forDate) return false
    const disk = readEntries(storageGet(entriesKey(labScope)), forDate)
    const val = (m, k) => JSON.stringify(m[k] ? m[k].value : null)
    if (disk.status === 'restored' && ['trades', 'losses', 'limitLatch'].some((k) => val(disk.entries, k) !== val(entries, k))) {
      syncedCheck.current = disk.check
      setEntries(disk.entries)
      return 'stale'
    }
    const { maxTrades, maxLosses } = config.gates.lossLimit
    setEntries((e) => {
      const next = { ...e, trades: makeEntry(trades, t), losses: makeEntry(losses, t) }
      if (opts.undo && trades < maxTrades && losses < maxLosses) { delete next.limitLatch; latchLiftedFor.current = forDate }
      return next
    })
    if (opts.undo && latch && trades < maxTrades && losses < maxLosses) appendAudit({ tradeDate: forDate, kind: 'undone', atMs: t, trades: latch.trades, losses: latch.losses })
    return true
  }
  // 2026-11-13: adopt a count the imported CSV supports, after the trader's tap (session/countSources.js csvCountOffer).
  // Only fills a missing count or raises one — never lowers, never lifts a latch; the adoption is kept in the audit as
  // the count's provenance. -> true | false (nothing written: the offer changed, or the trade date rolled)
  const adoptCsvCount = (field, value, forDate = tradeDate) => {
    const t = Date.now(); setNowMs(t)
    if (etSessionDayKey(new Date(t)) !== forDate || !Number.isInteger(value) || value < 0) return false
    // with a correction on record the offer is made against the trader's own (corrected) entries — the latch floor still
    // holds for the gate either way, so an adoption can never lower what the gate reads (fin L4)
    const own = restriction.correction ? (k) => cur(k) : selfCount
    const now = own(field)
    if (now != null && now >= value) return false
    if (field === 'losses' && (own('trades') == null || value > own('trades'))) return false
    setEntries((e) => ({ ...e, [field]: makeEntry(value, t) }))
    const c = shellDayCounts && shellDayCounts[forDate]
    appendAudit({ tradeDate: forDate, kind: 'csv-adopted', atMs: t, field, value, csv: c ? { trips: c.trades, provisional: c.provisional || 0, losersGross: c.losersGross, accounts: c.accounts } : null })
    return true
  }
  // 2026-11-13: the trader reports today's latched counts as a data-entry mistake. The corrected counts become the typed
  // entries (the factual record) and the correction is kept with the original latched counts and the explanation. The
  // latch is NOT lifted: the restriction stays in force until the 18:00 ET roll (owner policy; any narrower lift needs a
  // separate owner decision). -> { ok, why }
  const submitCorrection = (form, forDate = tradeDate) => {
    const t = Date.now(); setNowMs(t)
    if (etSessionDayKey(new Date(t)) !== forDate) return { ok: false, why: 'rolled' }
    const v = validateCorrection(form, latch)
    if (!v.ok) return v
    if (!appendAudit({ tradeDate: forDate, kind: 'correction', atMs: t, trades: latch.trades, losses: latch.losses, corrected: v.corrected, note: v.note })) return { ok: false, why: 'storage' }
    setEntries((e) => ({ ...e, trades: makeEntry(v.corrected.trades, t), losses: makeEntry(v.corrected.losses, t) }))
    return { ok: true }
  }
  // D2: keep today's entries on this device. Only a real change is written; nothing is written over an unrestorable
  // record until the trader enters something, and that record then carries blockStart so a reload stays fail-closed.
  useEffect(() => {
    const key = entriesKey(labScope)
    if (!key || restore.status === 'unavailable') return
    // the entries in memory must be the ones loaded for THIS scope and trade date (a user or trade-date change reloads
    // first, below) — another user's entries are never written under this user's key (security review M1)
    if (loadedFor.current !== `${labScope}|${tradeDate}`) return
    const disk = readEntries(storageGet(key), tradeDate)
    if (disk.status === 'restored' && sameEntries(disk.entries, entries, tradeDate) && Boolean(disk.blockStart) === Boolean(restore.blockStart || restore.status === 'invalid')) { syncedCheck.current = disk.check; return }
    // nothing of today's to keep: write nothing — unless today's record exists (every field cleared: it is emptied too)
    if (!Object.values(entries).some((e) => e && e.sessionKey === tradeDate) && disk.status !== 'restored') return
    // fin review L7: never write a LOWER latch than this device already holds for today (another tab's), unless this
    // tab's own Undo just lifted it
    let toWrite = entries
    // another tab wrote a record this tab has not seen yet: keep its newer counts and its latch (release-gate fix)
    if (disk.status === 'restored' && disk.check !== syncedCheck.current) {
      toWrite = mergeTabs(entries, disk.entries, tradeDate)
      if (!sameEntries(toWrite, entries, tradeDate)) setEntries(toWrite)
    }
    const dl = disk.status === 'restored' && disk.entries.limitLatch ? disk.entries.limitLatch : null
    if (dl && latchLiftedFor.current !== tradeDate) {
      const ml = toWrite.limitLatch && toWrite.limitLatch.sessionKey === tradeDate ? toWrite.limitLatch.value : null
      if (!ml || ml.trades < dl.value.trades || ml.losses < dl.value.losses) {
        toWrite = { ...toWrite, limitLatch: { ...dl, value: { trades: Math.max(dl.value.trades, ml ? ml.trades : 0), losses: Math.max(dl.value.losses, ml ? ml.losses : 0) } } }
        setEntries(toWrite)
      }
    }
    latchLiftedFor.current = null
    const rec = entriesRecord(toWrite, tradeDate, Date.now(), restore.day === tradeDate && (restore.status === 'invalid' || restore.blockStart))
    if (storageSet(key, JSON.stringify(rec))) syncedCheck.current = rec.check
    else setRestore((r) => (r.status === 'unwritable' ? r : { ...r, status: 'unwritable' }))
    // the trade date this device holds entries for (seenDay) — a lost record on the same trade date then fails closed
    const rem = readRemembered(storageGet(rememberedKey(labScope)))
    if (rem.seenDay !== tradeDate && !rem.invalid) storageSet(rememberedKey(labScope), JSON.stringify(rememberedRecord(rem, 'seen', null, { tradeDate, atMs: Date.now() })))
  }, [entries, tradeDate, labScope]) // eslint-disable-line react-hooks/exhaustive-deps
  // the 18:00 ET roll or another signed-in user: read this device's record again
  const loadedFor = useRef(`${labScope}|${tradeDate}`)
  const latchLiftedFor = useRef(null) // the trade date whose latch this tab's own Undo just lifted (one write)
  useEffect(() => {
    const k = `${labScope}|${tradeDate}`
    if (loadedFor.current === k) return
    loadedFor.current = k
    const r = loadDeviceEntries(labScope, tradeDate)
    syncedCheck.current = r.check || null
    setRestore(r)
    setEntries((e) => ({ ...Object.fromEntries(Object.entries(e).filter(([, x]) => x && x.sessionKey !== tradeDate)), ...r.entries }))
    setRemembered(readRemembered(storageGet(rememberedKey(labScope))))
  }, [labScope, tradeDate])
  // another tab of this browser changed today's entries: adopt them (this device's record is the latest statement)
  useEffect(() => {
    const key = entriesKey(labScope)
    if (!key) return undefined
    const on = (ev) => {
      if (ev.storageArea === window.localStorage && ev.key === rememberedKey(labScope)) { setRemembered(readRemembered(ev.newValue)); return }
      if (ev.storageArea !== window.localStorage || ev.key !== key) return
      const day = etSessionDayKey(new Date())
      // another tab removed today's record (cleared, erased): nothing is assumed — fail closed (fin review M3)
      if (ev.newValue == null) { if (Object.values(entriesRef.current).some((x) => x && x.sessionKey === day)) setRestore({ status: 'invalid', why: 'removed', day, entries: {} }); return }
      const r = readEntries(ev.newValue, day)
      // adopted with this tab's newer counts and latch kept (a tab that never saw the limit does not lift it)
      if (r.status === 'restored') { syncedCheck.current = r.check; setEntries(mergeTabs(r.entries, entriesRef.current, day)); if (r.blockStart) setRestore((x) => ({ ...x, day, blockStart: true })) }
      else if (r.status === 'invalid') setRestore({ status: 'invalid', why: r.why, day, entries: {} })
    }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [labScope])
  // V2.4 TRADING INTELLIGENCE: this device's readiness & market OBSERVATION LOG (intel/observationLog.js). The Session Check
  // record above is deleted at each 18:00 ET roll; this keeps, from now on, each value entered with the instant it was
  // entered, stamped with the CURRENT history and evaluation (what the Session Check describes). Device only, never sent.
  // An unreadable log is never overwritten (fail closed); nothing is logged while an erase holds the tab.
  const [obsLog, setObsLog] = useState(() => readLog(storageGet(obsLogKey(labScope))))
  // EXECUTION INTELLIGENCE V1: this device's TRADE PLANS (execution/planStore.js) — per sign-in, sealed, never sent. Every
  // change re-reads the stored list first (another tab may have saved since) and writes it back read-checked; an
  // unreadable list is never written over.
  const [plansState, setPlansState] = useState(() => readPlans(storageGet(plansKey(labScope))))
  // Workflow Polish V1.1 (financial review L2): which key the list in memory was read from — until the re-read after a
  // scope change lands, Today says nothing (never a zero or another scope's counts)
  const [plansStateKey, setPlansStateKey] = useState(() => plansKey(labScope))
  useEffect(() => { setPlansState(readPlans(storageGet(plansKey(labScope)))); setPlansStateKey(plansKey(labScope)) }, [labScope])
  useEffect(() => { if (eraseLocked) setPlansState({ plans: [], invalid: false }) }, [eraseLocked])
  useEffect(() => {
    const key = plansKey(labScope)
    if (!key) return undefined
    const on = (ev) => { if (ev.storageArea === window.localStorage && ev.key === key) setPlansState(readPlans(ev.newValue)) }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [labScope])
  // fn(current plans) -> next plans | { error }. -> { ok } | { ok: false, message }
  const updatePlans = (fn) => {
    const key = plansKey(labScope)
    if (!key || eraseLockedRef.current) return { ok: false, message: 'plans cannot be saved in this tab right now' }
    const disk = readPlans(storageGet(key))
    if (disk.invalid) { setPlansState(disk); return { ok: false, message: 'the trade plans on this device cannot be read, so nothing was saved over them' } }
    const next = fn(disk.plans)
    if (next && next.error) return { ok: false, message: next.error }
    if (!next || next === disk.plans) return { ok: true }
    const bad = plansError(next)
    if (bad) return { ok: false, message: bad }
    const rec = plansRecord(next)
    if (!(storageSet(key, rec) && storageGet(key) === rec)) return { ok: false, message: 'this device refused to save the plan (storage full or blocked)' }
    setPlansState({ plans: next, invalid: false })
    return { ok: true }
  }
  // DISCIPLINE GUARD V1: this device's rule versions and voluntary pauses (guard/guardStore.js) — per sign-in, sealed,
  // never sent; same discipline as the plans: re-read before every change, written read-checked, never over an unreadable one
  const [guardState, setGuardState] = useState(() => readGuard(storageGet(guardKey(labScope))))
  const [guardStateKey, setGuardStateKey] = useState(() => guardKey(labScope))
  useEffect(() => { setGuardState(readGuard(storageGet(guardKey(labScope)))); setGuardStateKey(guardKey(labScope)) }, [labScope])
  useEffect(() => { if (eraseLocked) setGuardState({ versions: [], pauses: [], invalid: false }) }, [eraseLocked])
  useEffect(() => {
    const key = guardKey(labScope)
    if (!key) return undefined
    const on = (ev) => { if (ev.storageArea === window.localStorage && ev.key === key) setGuardState(readGuard(ev.newValue)) }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [labScope])
  // fn({ versions, pauses }) -> next | { error }. -> { ok } | { ok: false, message }
  const updateGuard = useCallback((fn) => {
    const key = guardKey(labScope)
    if (!key || eraseLockedRef.current) return { ok: false, message: 'the discipline guard cannot be saved in this tab right now' }
    const disk = readGuard(storageGet(key))
    if (disk.invalid) { setGuardState(disk); return { ok: false, message: 'the discipline guard records on this device cannot be read, so nothing was saved over them' } }
    const out = fn({ versions: disk.versions, pauses: disk.pauses })
    if (out && out.error) return { ok: false, message: out.error }
    if (!out) return { ok: true }
    const next = { versions: out.versions, pauses: prunePauses(out.pauses, Date.now()) }
    const bad = guardError(next)
    if (bad) return { ok: false, message: bad }
    const rec = guardRecord(next)
    if (!(storageSet(key, rec) && storageGet(key) === rec)) return { ok: false, message: 'this device refused to save it (storage full or blocked)' }
    setGuardState({ ...next, invalid: false })
    return { ok: true }
  }, [labScope])
  // Trading Intelligence V1: findings the trader explicitly adopted as a rule, with their evidence then (intel/findingStore.js).
  // Same discipline as the guard: per sign-in, sealed, re-read before every change, never written over an unreadable record.
  const [adoptState, setAdoptState] = useState(() => readAdopt(storageGet(adoptKey(labScope))))
  const [adoptStateKey, setAdoptStateKey] = useState(() => adoptKey(labScope))
  useEffect(() => { setAdoptState(readAdopt(storageGet(adoptKey(labScope)))); setAdoptStateKey(adoptKey(labScope)) }, [labScope])
  useEffect(() => { if (eraseLocked) setAdoptState({ items: [], invalid: false }) }, [eraseLocked])
  useEffect(() => {
    const key = adoptKey(labScope)
    if (!key) return undefined
    const on = (ev) => { if (ev.storageArea === window.localStorage && ev.key === key) setAdoptState(readAdopt(ev.newValue)) }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [labScope])
  // fn({ items }) -> next | { error }. -> { ok } | { ok: false, message }
  const updateAdopt = useCallback((fn) => {
    const key = adoptKey(labScope)
    if (!key || eraseLockedRef.current) return { ok: false, message: 'adopted findings cannot be saved in this tab right now' }
    const disk = readAdopt(storageGet(key))
    if (disk.invalid) { setAdoptState(disk); return { ok: false, message: 'the adopted findings on this device cannot be read, so nothing was saved over them' } }
    const out = fn({ items: disk.items })
    if (out && out.error) return { ok: false, message: out.error }
    if (!out) return { ok: true }
    const bad = adoptError(out)
    if (bad) return { ok: false, message: bad }
    const rec = adoptRecord(out)
    if (!(storageSet(key, rec) && storageGet(key) === rec)) return { ok: false, message: 'this device refused to save it (storage full or blocked)' }
    setAdoptState({ items: out.items, invalid: false })
    return { ok: true }
  }, [labScope])
  useEffect(() => { setObsLog(readLog(storageGet(obsLogKey(labScope)))) }, [labScope])
  const obsHistoryId = activeH ? activeH.id : null
  const obsEvalId = ws.mode === 'workspace' && ws.device === 'ok' && ws.registry && isEvalId(ws.registry.activeId) ? ws.registry.activeId : null
  // CLOUD HISTORY P3 (see flatRef above): built only for a sync build; read by the sync at the moment it needs them
  const syncNoteScope = ws.mode === 'workspace' ? (obsEvalId ? evalScope(labScope, obsEvalId) : null) : ws.mode === 'legacy' ? labScope : null
  const notesSyncable = Boolean(syncNoteScope) && noteScope === syncNoteScope && !notesReadOnly
  const notesSyncRef = useRef(notesSyncable); notesSyncRef.current = notesSyncable
  const syncNoteScopeRef = useRef(syncNoteScope); syncNoteScopeRef.current = syncNoteScope
  const labScopeRef = useRef(labScope); labScopeRef.current = labScope
  // The sync READS what is saved (storage, for the synced evaluation's scope: never a value not stored yet, never another
  // scope's state during a switch — review MEDIUM 4) and WRITES through the app's state, only while that state is the
  // synced scope's (notesFor / discFor / flatFor / otherFor), as one functional update the store's compare-and-swap checks.
  const cloudStateStores = useMemo(() => (CLOUD_SYNC ? {
    boundary: {
      read: () => {
        const sc = labScopeRef.current, f = storageGet(flatKey(sc)), o = storageGet(flatOtherKey(sc))
        if (!storedReadable('flat', f) || !storedReadable('flatOther', o)) return null
        return { flat: readFlat(f), other: readFlatOther(o) }
      },
      // one snapshot of both halves; each half is applied only while NEITHER changed since (a11y review M1): never a
      // mixed Yes + No the cloud never had
      update: (fn) => {
        const sc = labScopeRef.current
        if (flatFor.current !== sc || otherFor.current !== sc) return
        const snapF = flatRef.current, snapO = otherRef.current
        const n = fn({ flat: snapF, other: snapO })
        if (!n) return
        // the first updater (jsyncFlat is the earlier hook, processed first in the same render) decides for both
        let go = null
        setJsyncFlat((f) => { if (go === null) go = f === snapF && otherRef.current === snapO; return go ? n.flat : f })
        setFlatOther((o) => (go === true && o === snapO ? n.other : o))
      },
      damaged: () => readDamaged(labScopeRef.current).includes('boundary'),
      clearDamaged: () => clearDamaged(labScopeRef.current, 'boundary'),
    },
    notes: {
      read: () => {
        const sc = syncNoteScopeRef.current
        if (!notesSyncRef.current || !sc) return null
        const main = storageGet(dayNoteKey(sc)), more = storageGet(dayNoteMoreKey(sc))
        if (!storedReadable('notes', main) || !storedReadable('notesMore', more)) return null
        return readAllDayNotes(main, more)
      },
      update: (fn) => { if (notesSyncRef.current && notesFor.current === syncNoteScopeRef.current) setDayNotes((cur) => fn(cur) || cur) },
      damaged: () => Boolean(syncNoteScopeRef.current) && readDamaged(syncNoteScopeRef.current).includes('notes'),
      clearDamaged: () => clearDamaged(syncNoteScopeRef.current, 'notes'),
    },
    disc: {
      read: () => {
        const sc = syncNoteScopeRef.current
        if (!notesSyncRef.current || !sc) return null
        const raw = storageGet(disciplineKey(sc))
        if (!storedReadable('discipline', raw)) return null
        return readDiscipline(raw)
      },
      update: (fn) => { if (notesSyncRef.current && discFor.current === syncNoteScopeRef.current) setDisc((cur) => fn(cur) || cur) },
      damaged: () => Boolean(syncNoteScopeRef.current) && readDamaged(syncNoteScopeRef.current).includes('disc'),
      clearDamaged: () => clearDamaged(syncNoteScopeRef.current, 'disc'),
    },
  } : null), [])
  // the scope new plans are saved in (savePlan below): the CURRENT history / evaluation
  const planScope = { historyId: obsHistoryId, evalId: obsEvalId, mode: ws.mode === 'workspace' ? 'workspace' : 'legacy' }
  // review L2 / H1: nothing is logged until the account list and the evaluation list are settled, so a value is never
  // logged first without its history and then again with it
  const obsSettled = (!histories || (Boolean(hs) && hs.phase !== 'starting')) && ws.mode !== 'loading'
  // only a change to a LOGGED field (or its VIX source / close) re-runs the log: typing a trade count never reads the log
  const obsSig = [...OBS_FIELDS, 'vixSource', 'vixFeedClose'].map((f) => (entries[f] ? `${entries[f].value}@${entries[f].enteredAtMs}@${entries[f].sessionKey}` : '')).join('|')
  useEffect(() => { if (eraseLocked) setObsLog({ obs: [], invalid: false }) }, [eraseLocked])
  useEffect(() => {
    const key = obsLogKey(labScope)
    if (!key || !obsSettled || eraseLockedRef.current || loadedFor.current !== `${labScope}|${tradeDate}`) return
    const disk = readLog(storageGet(key)) // another tab may have logged since this tab read it
    if (disk.invalid) { setObsLog(disk); return }
    const next = observeEntries(disk.obs, { entries, tradeDate, historyId: obsHistoryId, evalId: obsEvalId, nowMs: Date.now() })
    if (next !== disk.obs) { if (storageSet(key, logRecord(next))) setObsLog({ obs: next, invalid: false }) }
    else if (disk.obs.length !== obsLog.obs.length) setObsLog(disk)
  }, [obsSig, tradeDate, labScope, obsHistoryId, obsEvalId, obsSettled]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const key = obsLogKey(labScope)
    if (!key) return undefined
    const on = (ev) => { if (ev.storageArea === window.localStorage && ev.key === key) setObsLog(readLog(ev.newValue)) }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [labScope])
  // the latch: the first time a limit reads as reached on this trade date, keep its counts (never lowered afterwards)
  useEffect(() => {
    if (discipline.phase !== 'limit' || discipline.staleLimit || discipline.trades == null || discipline.losses == null) return
    if (latch && latch.trades >= discipline.trades && latch.losses >= discipline.losses) return
    const t = Date.now()
    if (etSessionDayKey(new Date(t)) !== tradeDate) return
    const reached = { trades: Math.max(discipline.trades, latch ? latch.trades : 0), losses: Math.max(discipline.losses, latch ? latch.losses : 0) }
    setEntries((e) => ({ ...e, limitLatch: makeEntry(reached, t) }))
    // never silently erased: the reading stays on record after the roll (session/limitAudit.js)
    appendAudit({ tradeDate, kind: 'reached', atMs: t, ...reached })
  }, [discipline.phase, discipline.trades, discipline.losses, discipline.staleLimit, tradeDate]) // eslint-disable-line react-hooks/exhaustive-deps
  // a picked completed date is for the trade date it was picked under: at the roll the review returns to the latest
  useEffect(() => { setReviewPick(null) }, [tradeDate])
  // at the 18:00 ET roll, re-fetch the VIX feed so a confirmation is offered on the latest value, not the one
  // loaded when the tab opened
  const firstTradeDate = useRef(tradeDate)
  useEffect(() => {
    if (tradeDate !== firstTradeDate.current && vixFeed.status !== 'off') vixFeed.refresh()
  }, [tradeDate]) // eslint-disable-line react-hooks/exhaustive-deps
  const check = useMemo(() => {
    const c = sessionCheck(result, {
      readiness,
      vixBucket: vix.bucket,
      atr: atrIn,
      atrBaseline: atrBaseIn,
      countsUnavailable: tradeCount.status === 'unavailable' || dayLosses.status === 'unavailable',
      countsUnverified: Boolean(brokerCounts.unverifiedReason),
      countsConflict: brokerCounts.conflict,
      countsStale: [tradeCount, dayLosses].some((r) => r.source === 'live' && r.status === 'stale'),
      countsSelfReported: tradeCount.source === 'override' || dayLosses.source === 'override',
      countsInvalid: !integrity.valid,
      // the same rule as the size card and the journal: no ATR, no stop width, no usable single-account balance -> no size
      sizingAvailable: sizeAvailability({ atr: atrIn, stopPts: result.sizeSuggestion?.stopPts, sizing, instrument: ctx.instrument }).available,
    })
    return { ...c, items: GATE_ITEMS.map(([k, label]) => ({ key: k, label, state: c.gates[k].state })) }
  }, [result, sizing, tradeCount, dayLosses, brokerCounts, integrity.valid, atrIn, atrBaseIn, vix.bucket, readiness.focus, readiness.stress, readiness.sleep]) // eslint-disable-line react-hooks/exhaustive-deps
  // Memory only (never stored, never sent): the last Session Check this tab showed WHILE THE WINDOW WAS OPEN, per trade
  // date — shown beside that date's CSV review exactly as it was, so a later import can never rewrite or upgrade it.
  useEffect(() => {
    if (result.gates.window.status !== 'open') return
    const keep = Object.fromEntries(Object.entries(inWindowSeen.current).filter(([d]) => d !== tradeDate).sort().slice(-4))
    inWindowSeen.current = { ...keep, [tradeDate]: { state: check.state, discipline: check.steps.discipline.state, source: discipline.source, atMin: timeET } }
  }, [check, tradeDate, timeET, discipline.source, result.gates.window.status])
  const pending = accountFills && accountFills.connected ? pendingRoundTrips(accountFills.roundTrips || [], journalAll).length : null
  // the most recent journal timestamp (for Today's Journal card); entries without a readable ts are skipped
  const latestJournalTs = useMemo(() => {
    let best = null
    for (const j of journalCurrent) { const t = j && j.ts ? Date.parse(j.ts) : NaN; if (Number.isFinite(t) && (best == null || t > best)) best = t }
    return best == null ? null : new Date(best).toISOString()
  }, [journalCurrent])

  // Shadow-ledger graded calls feed the per-playbook-tag calibration (paper reps, in R). Separate collection
  // from the journal — no crossover; this is a read-only analytics roll-up of { setupTag, netR }.
  const shadowGraded = useMemo(
    () =>
      assembleCalls(shadowEvents)
        .filter((c) => !c.open && c.grade && c.grade.valid)
        .map((c) => ({ setupTag: c.setupTag, netR: c.grade.netR })),
    [shadowEvents],
  )

  // Free-text tag autocomplete pool — every distinct tag already used across the journal (real trades) and
  // the Shadow Ledger (paper calls, open + graded), so both entry forms suggest the same vocabulary.
  const tagSuggestions = useMemo(
    () => priorTags(journal, assembleCalls(shadowEvents).map((c) => c.setupTag)),
    [journal, shadowEvents],
  )

  // "Log trade" -> snapshot the evaluation into Firestore (ts from the UI; engine stays
  // pure / time-free). "Record outcome" fills the post-trade fields later.
  const onLogTrade = async () => {
    if (!uid) { setLogStatus('Sign in to log trades to the journal.'); return }
    // the verdict on screen was drawn for an earlier minute (a throttled background tab, a late clock tick): never log
    // it — re-read the clock, let the trader see the current status, and log again
    const t = Date.now()
    if (Math.floor(t / 60000) !== Math.floor(nowMs / 60000)) {
      setNowMs(t)
      setLogStatus('The clock moved on since this screen was drawn — nothing was logged. Check the updated status, then log again.')
      return
    }
    try {
      if (eraseWatch) await eraseWatch.assertWritable()
      await logTrade(uid, {
        ts: new Date().toISOString(),
        // record the balance + trade-count actually used and their trust state (source/status), not manual fields
        // every value carries its provenance; nothing untouched is stored as a reading (journal/provenance.js)
        inputsSnapshot: buildInputsSnapshot({
          ctx: { ...ctxEff, atrPoints: atrIn }, readsRaw, tickSizeEdited, reads, readiness, vix, atr: atrIn, atrBaseline: atrBaseIn, atrState: reads.atrState,
          sizing, tradeCount, dayLosses, check, timeET, tradeDate,
        }),
        result,
      })
      setLogStatus(`Logged to the journal at ${fmtEt(etMinutesOf(new Date()))}.`)
    } catch (e) {
      setJournalError('Could not log the trade — check Firestore + rules (docs/INSTALL.md).')
      setLogStatus('Could not log the trade — see the Journal for details.')
    }
  }
  // the stored outcome travels with the write so an unchanged R keeps its provenance (journal/outcome.js)
  // outcome.base: the stored outcome the form opened on — the write is refused if the record changed since (stale form)
  const onRecordOutcome = guarded((docId, outcome) => recordOutcome(uid, docId, outcome, outcome.prevOutcome !== undefined ? outcome.prevOutcome : (journal.find((j) => j.id === docId) || {}).outcome || null, outcome.base ? { expected: outcome.base } : {}))
  const onDeleteEntry = guarded((docId) => deleteEntry(uid, docId))
  // MANUAL TRADE ENTRY (journal/manualTrade.js): add / edit a completed trade typed by the trader. Guarded like every
  // Journal write — refused while a reset runs or after one finished elsewhere (erase/guard.js); stamped with the reset
  // generation in the writer.
  const onAddManual = useMemo(() => (uid ? guarded((data) => addManualTrade(uid, data)) : null), [uid, eraseWatch]) // eslint-disable-line react-hooks/exhaustive-deps
  const onUpdateManual = useMemo(() => (uid ? guarded((id, data, expected) => updateManualTrade(uid, id, data, expected)) : null), [uid, eraseWatch]) // eslint-disable-line react-hooks/exhaustive-deps
  // V1.1: confirm a CSV round trip in place (journal/csvConfirm.js) — the record's CSV figures are never rewritten
  const onConfirmCsv = useMemo(() => (uid ? guarded((id, patch, expected) => journalStore.confirmCsvTrip(uid, id, patch, expected)) : null), [uid, eraseWatch]) // eslint-disable-line react-hooks/exhaustive-deps
  // Session writes (plan, declaration, reopen) — refused like every cloud write while a reset runs or after one elsewhere
  // V2.2 (fin MEDIUM-3): a pre-workspace session document assigned to the current evaluation is written in place (its own
  // id); every other write goes to the (current evaluation, date) document
  const sessionIdFor = (date) => { const d = sessionsCurrent[date]; return d && d.id === date && !d.evalId ? date : undefined }
  const onSavePlan = useMemo(() => (uid ? guarded((date, plan) => saveSessionPlan(uid, date, plan, { docId: sessionIdFor(date) })) : null), [uid, eraseWatch, sessionsCurrent]) // eslint-disable-line react-hooks/exhaustive-deps
  const onConfirmSession = useMemo(() => (uid ? guarded((date, value, extras, rev) => confirmSession(uid, date, { value, ...extras }, rev, { docId: sessionIdFor(date) })) : null), [uid, eraseWatch, sessionsCurrent]) // eslint-disable-line react-hooks/exhaustive-deps
  const onReopenSession = useMemo(() => (uid ? guarded((date, rev) => reopenSession(uid, date, rev, { docId: sessionIdFor(date) })) : null), [uid, eraseWatch, sessionsCurrent]) // eslint-disable-line react-hooks/exhaustive-deps

  // R5 Shadow Ledger — submit an immutable call / log an immutable exit (server timestamps in the layer).
  const onSubmitCall = guarded((input) => submitCall(uid, input), { anyWorkspace: true })
  const onLogExit = guarded((callId, input) => logExit(uid, callId, input), { anyWorkspace: true })
  // Shadow Ledger V2 — paper trades on any registry contract (same append-only collection, paper kinds; never exam calls)
  const onSubmitPaper = guarded((input) => submitPaperTrade(uid, input), { anyWorkspace: true })
  const onLogPaperExit = guarded((paperId, input) => logPaperExit(uid, paperId, input), { anyWorkspace: true })

  const openLab = () => { setView('lab'); openReviewLab() }
  // Daily Trading Workflow V1: Today -> Review › Execution on one day's trades (plans and R); Today -> the declaration
  const openExecutionDay = (day, account) => { setView('lab'); openReviewLab('execution', { day: day || null, account: account || null }) }
  const openDeclaration = () => { setView('check'); focusSoon('sc-declare-start') }
  // 2026-11-14 (Session Check V3 gate): Session Check's import links go straight to the importer (the current account's
  // history, as the Review shows it), with a way back to the link that was used (its id; the top line's by default)
  const openLabImport = (fromId) => { checkReturn.current = typeof fromId === 'string' ? fromId : 'sc-after-import-btn'; setView('lab'); openReviewLab('import') }
  // Review V2 (V3 finding 3): ANY way into Review from Session Check (its import links, its "Past session" review, the
  // navigation) gets "← Back to Session Check" at the top of Review, landing on the control that was used (or the top of
  // the check). It stays while the trader works in Review and goes once they move elsewhere (GOV.UK back link).
  const checkReturn = useRef(null)
  const lastView = useRef(view)
  const [fromCheck, setFromCheck] = useState(null)
  useEffect(() => {
    const was = lastView.current
    lastView.current = view
    if (view === 'lab' && was === 'check' && checkReturn.current !== false) setFromCheck(checkReturn.current || 'sc-after-import-btn')
    else if (view !== 'lab') setFromCheck(null)
    if (was === 'lab' && view !== 'lab') openReviewLab('away') // Review V2.1: an importer left open closes (Lab)
    checkReturn.current = null
  }, [view])
  const backToCheck = () => { const id = fromCheck; setFromCheck(null); setView('check'); setTimeout(() => (id && document.getElementById(id) ? focusSoon(id) : document.getElementById('view-tab-check')?.focus()), 0) }
  const openPerformance = () => { setView('lab'); openReviewLab('performance') }
  // Concept C: Journal and Insights are main destinations; the remaining tools open from the account menu
  const openMore = (sub) => {
    if (sub === 'journal') { setJournalTab('entries'); setView('journal'); return }
    if (sub === 'insights') { setInsightsTab('execution'); setView('insights'); return }
    setMoreTab(sub); setView('more')
  }
  // V3: a target inside Session Check's one-step-at-a-time view first shows its step (revealTarget), then is focused
  const focusSoon = (id) => setTimeout(() => { revealTarget(id); const h = document.getElementById(id); h?.scrollIntoView?.({ block: 'start' }); h?.focus({ preventScroll: true }) }, 0)
  // drill-down: a trading day -> its round trips in the Journal's CSV list (context kept: account label in the snapshot)
  const openDay = (day, account = null, from = null, focusId = 'ex-trades-h') => {
    if (day && account) setOpenedDays((s) => (s.has(`${account}|${day}`) ? s : new Set([...s, `${account}|${day}`])))
    setFocusDay((f) => ({ day: day || null, account: account || null, keys: null, label: null, from, seq: ((f && f.seq) || 0) + 1 })); setJournalTab('csv'); setView('journal'); focusSoon(focusId)
  }
  // V1.6.1: Patterns for one account label (all of its imported days), from Today or a day's review
  // QA 2026-11-03: remembers where Patterns was opened from (Today, or the day's review as it was) for its way back
  const openPatterns = (account = null, back = null) => { if (account) setPatternsFocus((p) => ({ account, back, seq: ((p && p.seq) || 0) + 1 })); setInsightsTab('patterns'); setView('insights'); focusSoon('pt-h') }
  const backToToday = () => { setView('today'); focusSoon('today-review-h') }
  const backToInsights = () => { setInsightsTab('execution'); setView('insights'); focusSoon('ex-h') }
  // back to the day's review exactly as it was opened (account, date, its own way back); a fresh seq clears any finding filter
  const backToDay = (f) => { setFocusDay((cur) => ({ ...f, seq: ((cur && cur.seq) || 0) + 1 })); setJournalTab('csv'); setView('journal'); focusSoon('ex-day-review-h') }
  const backToReview = () => { setView('lab'); setTimeout(() => (document.getElementById('lab-importbar-btn') ? focusSoon('lab-importbar-btn') : document.getElementById('view-tab-lab')?.focus()), 0) }
  // where a day / trade set was opened from -> its way back (the filter chip shows it; Clear keeps it)
  const BACK = { intel: ['Back to Trading intelligence', () => backToIntel()], dashboard: ['Back to Dashboard', () => backToDashboard()], patterns: ['Back to Patterns', () => backToPatterns()], today: ['Back to Today', () => backToToday()], lab: ['Back to Review', () => backToReview()], insights: ['Back to Insights', () => backToInsights()] }
  // used once: the way back goes with it (Patterns opened later from its own tab offers none)
  const patternsBack = patternsFocus && patternsFocus.back ? (patternsFocus.back === 'today' ? ['Back to Today', backToToday] : ["Back to the day's review", () => backToDay(patternsFocus.back)]) : null
  const leavePatterns = patternsBack ? () => { setPatternsFocus((p) => (p ? { ...p, back: null } : p)); patternsBack[1]() } : null
  // V1.6: a Patterns group -> exactly its round trips in the same list (the group's label names the filter)
  const openTrades = ({ account, keys, label, from = 'patterns' }) => { setFocusDay((f) => ({ day: null, account: account || null, keys: [...keys], label, from, seq: ((f && f.seq) || 0) + 1 })); setJournalTab('csv'); setView('journal'); focusSoon('ex-trades-h') }
  // V2.0: the way back to the Dashboard lands on the chart it was opened from (label and range were never left: the panel stays mounted)
  const dashReturn = useRef('db-h')
  const backToDashboard = () => { setInsightsTab('dashboard'); setView('insights'); focusSoon(document.getElementById(dashReturn.current) ? dashReturn.current : 'db-h') }
  const dashOpenDay = (day, account, chartId) => { dashReturn.current = chartId || 'db-h'; openDay(day, account, 'dashboard', 'ex-day-review-h') }
  const dashOpenTrades = ({ from, ...rest }) => { dashReturn.current = from || 'db-h'; openTrades({ ...rest, from: 'dashboard' }) }
  const backToPatterns = () => { setInsightsTab('patterns'); setView('insights'); focusSoon('pt-h') }
  // V2.4: back from a Trading intelligence drill-down to the panel (it stays mounted: the opened group is still open)
  // UX review HIGH-2: focus returns to the control that opened the drill-down (the panel stays mounted, so it is still there)
  const intelReturn = useRef('in-h')
  const backToIntel = () => { setInsightsTab('intel'); setView('insights'); focusSoon(document.getElementById(intelReturn.current) ? intelReturn.current : 'in-h') }
  // Clear keeps the way back to Patterns (UX review 2026-11-02): only the filter goes
  const clearDay = () => setFocusDay((f) => (f && f.from ? { day: null, account: f.account, keys: null, label: null, from: f.from, seq: f.seq } : null))
  // V1.9: the way back from Insights › Discipline › Commitments (set by openCommitments above; used once)
  const commitmentsWayBack = commitmentsBack === 'today' ? ['Back to Today', backToToday] : commitmentsBack === 'check' ? ['Back to Session Check', () => { setView('check'); focusSoon('sc-summary-status') }] : commitmentsBack === 'dashboard' ? ['Back to Dashboard', () => backToDashboard()] : commitmentsBack && commitmentsBack.day ? ["Back to the day's review", () => backToDay(commitmentsBack)] : null
  const leaveCommitments = commitmentsWayBack ? () => { setCommitmentsBack(null); commitmentsWayBack[1]() } : null
  // the boundary panel's way back: to where it was opened from (Patterns, Execution, the Dashboard with its filters, Today)
  const bcBack = bcFrom === 'patterns' ? ['Back to Patterns', backToPatterns] : bcFrom === 'execution' ? ['Back to Execution', backToInsights]
    : bcFrom === 'dashboard' ? ['Back to Dashboard', () => backToDashboard()] : bcFrom === 'today' ? ['Back to Today', backToToday] : null
  // leaving by the way back closes the panel too (UX review M4): Review is not left with the questions open
  const leaveBoundaries = bcBack ? () => { setBcFrom(null); setBcOpen(false); bcBack[1]() } : null
  // Review V2.1: the Import review lives on Review › Overview under the results — the Lab opens that tab and focuses it
  const closeBoundaries = () => { setBcOpen(false); if (leaveBoundaries) leaveBoundaries(); else openReviewLab('status') }
  const openFeesFor = (account) => { setView('lab'); openReviewLab('calibration', { account, backLabel: 'Back to the Import review', onBack: () => { setView('lab'); openReviewLab('status') } }) }
  // 2026-11-13: Review -> the Session Check's counts (Step 4, the CSV offer) or its declarations, with a way back
  const [countsBack, setCountsBack] = useState(false)
  const openSessionCounts = (what) => { setCountsBack(true); setView('check'); focusSoon(what === 'counts' && shellDayCounts?.[tradeDate] ? 'ca-csv-h' : 'sc-declare-start') }
  // back to Review from the counts it opened: that is a return, not a new way in from the check (no back-link ping-pong)
  const backFromCounts = () => { setCountsBack(false); checkReturn.current = false; setView('lab'); openReviewLab('status') }
  useEffect(() => { if (view !== 'check') setCountsBack(false) }, [view])
  const openDashboardTab = () => { setInsightsTab('dashboard'); setView('insights'); focusSoon('db-h') }
  const openExecutionTab = () => { setInsightsTab('execution'); setView('insights'); focusSoon('ex-h') }
  // V1.4: the Lab's "see it in Insights / the Journal" links
  useEffect(() => registerShellOpener((target, arg) => {
    if (target === 'day' && arg) { openDay(arg.day, arg.account, 'lab', 'ex-day-review-h'); return } // V1.6.1 the imported day
    if (target === 'insights') { setInsightsTab('execution'); setView('insights'); focusSoon('ex-h') } else { setJournalTab('csv'); setView('journal'); focusSoon('ex-trades-h') }
  }), [])
  // trips whose flat check the owner answered (owner-confirmed, never broker-verified) — the same rule Journal sync uses
  const ownerFlat = useMemo(() => new Set(withFlatChecks(journalCandidates, jsyncFlat).filter((c) => c.completeness && c.completeness.basis === 'owner-flat-check').map((c) => ownerFlatId(c.tripKey, c.check && c.check.key)).filter(Boolean)), [journalCandidates, jsyncFlat])
  // V1.4: "Enrich" from the CSV trade list opens that record's confirmation in the Journal list
  const [enrichReq, setEnrichReq] = useState(null)
  useEffect(() => { setOwnerFlatTrips([...ownerFlat]) }, [ownerFlat])
  const toJournalSync = () => { setJournalTab('sync'); setView('journal'); focusSoon('jsync-h') }
  // 2026-11-13 guided review: the export-boundary (flat check) questions are answered in ONE place, Review › Export
  // boundaries, with the same device answers Journal sync reads. They can be answered whenever the owner is signed in and
  // the reset state is confirmed — writing to the cloud Journal is a separate, later choice. Otherwise every link says why.
  // the reset state must have been READ before a question can be answered (financial review M1): until the account's reset
  // record is read (a cloud build), it is treated as paused — never as "no reset"
  const flatAvail = boundaryAvailability({ signedIn: Boolean(uid), cloudDb: Boolean(db), ew, csvSyncOff })
  // the questions still waiting for an answer (not those answered No / Not sure: asking again would be nagging toward
  // Yes — UX review M1); every way in counts only these and otherwise offers "Review your answers"
  const patternsFlatCheck = useMemo(() => ({
    reason: flatAvail,
    liveKeys: new Set(((journalCandidates && journalCandidates.checks) || []).filter((g) => ['open', 'partial'].includes(groupState(g, jsyncFlat, flatOther))).map((g) => g.key)),
    // the checks whose every open question the owner answered No / Not sure: the ONLY ones "you answered No" is said for
    answeredKeys: new Set(((journalCandidates && journalCandidates.checks) || []).filter((g) => ['declined', 'unsure'].includes(groupState(g, jsyncFlat, flatOther))).map((g) => g.key)),
    known: Boolean(journalCandidates && journalCandidates.reconciled),
  }), [flatAvail, journalCandidates, jsyncFlat, flatOther])
  // from: where it was opened (its way back); account: land on that label's first question still waiting (UX review M5)
  const openBoundaries = (from = 'review', account = null) => {
    setBcFrom(from === 'review' ? null : from); setBcOpen(true); setView('lab')
    const checks = (journalCandidates && journalCandidates.checks) || []
    const mine = account ? checks.filter((g) => g.accountLabel === account) : []
    const first = mine.find((g) => patternsFlatCheck.liveKeys.has(g.key)) || mine[0]
    focusSoon(first ? groupHeadingId(first.key, 'bc') : 'bc-h')
  }
  // Journal sync: counts back to the Lab's line, and the Lab's "Review trades for the Journal" opens the review here
  useEffect(() => {
    if (!journalCandidates) { setJournalSyncStatus(null); setSyncWaiting(0); setSyncFlatWaiting(0); return }
    const plan = planCsvSync(withFlatChecks(journalCandidates, jsyncFlat), journalAll)
    const check = plan.new.filter((c) => !writable(c)).length // same-day trades still waiting for the trader's flat check
    // §25 (UX H1/M3): after a reset CSV sync to the Journal is off — the Lab's line says so too (no offer it cannot keep)
    setSyncWaiting(uid && !csvSyncOff && journalLoaded ? plan.new.length : 0) // never against a Journal not read yet
    setSyncFlatWaiting(uid && !csvSyncOff && journalLoaded ? check : 0)
    setJournalSyncStatus({ ready: plan.new.length - check, check, recorded: plan.recorded.length, conflicts: plan.conflicts.length + watchConflicts(journalCandidates, journalAll).length, ineligible: journalCandidates.ineligible.length, signedIn: Boolean(uid), loaded: journalLoaded, csvOff: csvSyncOff })
  }, [journalCandidates, journalAll, journalLoaded, uid, jsyncFlat, csvSyncOff])
  useEffect(() => registerJournalSyncOpener(() => {
    setJournalTab('sync'); setView('journal'); focusSoon('jsync-h')
  }), []) // eslint-disable-line react-hooks/exhaustive-deps
  // looked up at the moment of the write only (the Journal sync's one writer: create-if-absent transactions)
  // fromDevice: this writes the device's Lab trades into the cloud — refused on a device whose copies predate an erase
  const writeCsvTrips = guarded((u, docs) => journalStore.addCsvTrips(u, docs), { fromDevice: true })
  const openJournalList = () => { const h = document.querySelector('.journal-panel h2'); h?.scrollIntoView({ block: 'start' }); h?.focus({ preventScroll: true }) }

  // Show another history in the Lab. The Lab remounts for it, so it must first finish its own work: anything typed but
  // not applied, or an import waiting for a decision, refuses the switch with its reason (nothing is dropped).
  const switchRef = useRef(null)
  const switchHistory = async (id) => {
    if (id === viewId) return { ok: true }
    const f = await flushReviewLab()
    if (!f || !f.ok) return { ok: false, message: (f && f.message) || 'the Lab could not finish saving' }
    setViewing({ scope: labScope, id })
    return { ok: true }
  }
  switchRef.current = switchHistory
  // others (2026-11-14 import-destination gate): the OTHER account histories' names and status only, so the importer can
  // say when the account label typed for a CSV is another history's name (the trades still go into THIS history)
  const labHistory = useMemo(() => (viewH ? {
    id: viewH.id, label: viewH.label, typeLabel: viewH.type ? typeLabel(viewH.type) : null, status: viewH.status,
    brokerLinked: Boolean(viewH.broker), activeLabel: activeH ? activeH.label : null,
    others: reg ? reg.histories.filter((h) => h.id !== viewH.id).map((h) => ({ label: h.label || null, status: h.status })) : [],
  } : null), [viewH, activeH, reg])
  function openAccountHistories() { setMenuOpen(false); setMoreTab('broker'); setView('more'); setTimeout(() => document.getElementById('acct-h')?.focus(), 0) }
  const labAccounts = useMemo(() => (histories ? {
    onManage: openAccountHistories,
    onOpenActive: () => (histories.state.phase === 'ready' ? switchRef.current(histories.state.registry.activeId) : Promise.resolve({ ok: false, message: 'the account list cannot be read' })),
    findElsewhere: (keys, exceptId, incoming) => histories.findElsewhere(keys, exceptId, incoming),
    ratesElsewhere: (exceptId) => histories.ratesElsewhere(exceptId), // 2026-11-12 fee reuse (read-only, this user's histories only)
    // the owner's "not for this account" answers to a reuse offer: this browser, this signed-in user, that history
    reuseDismissed: (historyId) => { try { return new Set(JSON.parse(storageGet(`tc-fee-reuse-no-${labScope}-${historyId}`) || '[]')) } catch { return new Set() } },
    dismissReuse: (historyId, k) => { try { const key = `tc-fee-reuse-no-${labScope}-${historyId}`; const s = new Set(JSON.parse(storageGet(key) || '[]')); s.add(k); storageSet(key, JSON.stringify([...s].slice(-50))) } catch { /* not remembered */ } },
    isCurrent: (id) => histories.isCurrent(id),
    // the archive identities of the OTHER listed histories (a restore that is already kept elsewhere asks first)
    otherIdentities: async (exceptId) => {
      if (histories.state.phase !== 'ready') return [{ id: '?', label: 'your other histories', status: 'archived', unchecked: true }]
      const out = []
      for (const h of histories.state.registry.histories) {
        if (h.id === exceptId) continue
        const who = { id: h.id, label: h.label || 'your trading history (unnamed)', status: h.status }
        const ident = await histories.identityOf(h.id)
        out.push(ident === null ? { ...who, empty: true } : ident.unchecked ? { ...who, unchecked: true } : { ...who, ...ident })
      }
      return out
    },
    // a stale tab's changes to a history archived elsewhere, kept as their OWN archived history (new archive identity)
    saveRecovery: (text, label) => histories.restoreAsArchived(text, { label, keepSeparate: true }),
    reopen: (id) => histories.reopen(id),
  } : null), [histories, labScope])
  // the list could not be read (damaged, saved by a newer version, or the database did not open / read this time): the
  // Lab is NOT opened on a guess — the wrong history could otherwise take imports. Only a browser that offers no local
  // storage at all (hs.noStorage) keeps the one in-tab history as before.
  const historiesBlocked = Boolean(hs) && (hs.phase === 'corrupt' || hs.phase === 'incompatible' || (hs.phase === 'unavailable' && !hs.noStorage)) && tabOnly !== labScope
  const historiesStarting = Boolean(hs) && hs.phase === 'starting'
  // Daily Trading Workflow V1: the day's plans are shown only once the account list is known (never under a provisional
  // empty scope — security review LOW) and only for the history the cockpit shows as current
  // Workflow Polish V1.1: blocked storage reads as an EMPTY list (storageGet never throws), so it is checked apart — an
  // unreadable plan store is said as unreadable, never as "no plans saved"
  // Discipline Guard V1: shown only once THIS sign-in's guard record is the one in memory and the account context is known
  // (never another scope's rules or pauses, never during an erase); rules and pauses belong to the CURRENT account history
  const guardReady = Boolean(guardKey(labScope)) && guardStateKey === guardKey(labScope) && !eraseLocked && !historiesStarting && !historiesBlocked && ws.mode !== 'loading' && ws.mode !== 'blocked'
  const guardMode = ws.mode === 'workspace' ? 'workspace' : 'legacy'
  const guardScope = useMemo(() => ({ historyId: obsHistoryId, evalId: obsEvalId, mode: guardMode }), [obsHistoryId, obsEvalId, guardMode])
  const guardOnRules = useCallback(() => { setView('check'); focusSoon('gd-summary'); setTimeout(() => { const d = document.querySelector('[data-testid="sc-guard"]'); if (d) d.open = true }, 0) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const guardOnReview = useCallback(() => openExecutionDay(null, null), []) // eslint-disable-line react-hooks/exhaustive-deps
  const plansContextKnown = Boolean(plansKey(labScope)) && plansStateKey === plansKey(labScope) && !eraseLocked && !historiesStarting && !historiesBlocked && ws.mode !== 'loading' && ws.mode !== 'blocked'
  const plansStoreReadable = plansContextKnown && !plansState.invalid && plansStorageReadable(plansKey(labScope))
  const plansReady = plansStoreReadable
  const viewingCurrent = viewsCurrentHistory({ viewId: viewH ? viewH.id : null, activeId: activeH ? activeH.id : null, viewEval: ws.viewEval || null, unassignedOpen: Boolean(ws.unassignedOpen) })
  // V2.2: a MEMBER (never the owner) whose account holds nothing yet — no Journal entry, no session, and an empty, unnamed
  // history on this device — starts with one evaluation, so their first CSV import already belongs to it. Anything
  // already there means the member sets up workspaces themselves (the same reviewed setup as the owner).
  const firstEvalTried = useRef(null)
  useEffect(() => {
    if (!uid || auth?.owner !== false || ws.mode !== 'legacy' || ws.cloud.kind !== 'none' || !journalLoaded || journalAll.length || Object.keys(sessionsAll).length || sessionsError) return
    if (!hs || hs.phase !== 'ready' || !hs.registry.implicit || hs.linksRevision !== 0 || firstEvalTried.current === uid) return
    firstEvalTried.current = uid
    ;(async () => {
      const ev = await histories.evidenceOf(hs.registry.activeId)
      if (!ev || ev.fills.size) return
      const p = planFirst({ label: 'My evaluation', type: 'tpt-eval' })
      if (p.error) return
      try { await writeCloudRegistry(uid, p.registry, 0) } catch { return }
      await histories.linkEvaluations({ [hs.registry.activeId]: p.id })
    })()
  }, [uid, auth?.owner, ws.mode, ws.cloud.kind, journalLoaded, journalAll, sessionsAll, sessionsError, hs, histories])
  // V2.2: the way back to the current evaluation, the device catch-up, the Lab guard, and Start fresh through the cloud
  const wsBack = async () => {
    ws.closeUnassigned()
    if (!reg) return { ok: false, message: 'the account list cannot be read' }
    const cur = ws.registry && reg.histories.find((h) => hs.links[h.id] === ws.registry.activeId && h.status === 'active')
    return switchHistory(cur ? cur.id : reg.activeId)
  }
  const wsCatchUp = async () => {
    const r = await catchUpDevice({ ws, histories, flushLab: flushReviewLab, previousLabel: (activeH && activeH.label) || 'Previous evaluation' })
    if (r.ok) setViewing({ scope: labScope, id: r.id })
    return r
  }
  const labGuard = ws.mode === 'workspace' && reg && viewId === reg.activeId && ws.device !== 'ok' ? ws.device : null
  const wsHistories = useMemo(() => (histories && ws.mode === 'workspace' ? Object.create(histories, {
    // Start fresh: the cloud list first (the current evaluation archived, a new one current), then this device
    startFresh: { value: async (input, flushLab) => {
      const r = await startFreshWorkspace({ uid, ws, histories, input, flushLab })
      return r.ok ? { ok: true, id: r.id } : { ok: false, uncertain: Boolean(r.cloudDone), message: r.message }
    } },
  }) : histories), [histories, ws, uid])
  // the trader chose to use the Lab in this tab only while storage stays blocked: NO storage at all (never a guessed history)
  const labStore = tabOnly === labScope && !reg ? null : labScope
  // only the snapshot of THIS user's device copy is shown (security review L1: never a frame of another user's figures)
  const labExecutionNow = labExecution && (labExecution.scope ?? null) === labStore ? labExecution : null
  // 2026-11-13: what the open history's import still needs (review/importReview.js) — derived, so it survives leaving
  // V2.4 Trading intelligence: the OPEN history (viewId) and its evaluation only; computed once the tab has been opened
  const intelOpened = useRef(false)
  const [intelAccount, setIntelAccount] = useState(null)
  const intelEvalId = ws.mode === 'workspace' && isEvalId(ws.viewEvalId) ? ws.viewEvalId : null
  const intelModel = useMemo(() => (intelOpened.current || (view === 'insights' && insightsTab === 'intel')
    ? intelligenceModel({ snap: labExecutionNow, account: intelAccount, historyId: viewId, evalId: intelEvalId, mode: intelEvalId ? 'workspace' : 'legacy', obs: obsLog.obs, obsInvalid: obsLog.invalid, journal, declarations: sessions, dayNotes, discipline: disc, audit: audit.events, notesShared: !intelEvalId && Boolean(reg && reg.histories.length > 1) })
    : null), [labExecutionNow, intelAccount, viewId, intelEvalId, obsLog, journal, sessions, dayNotes, disc, audit, view, insightsTab, reg])
  const review = useMemo(() => importReview({ snap: labExecutionNow, candidates: journalCandidates, flat: jsyncFlat, other: flatOther }), [labExecutionNow, journalCandidates, jsyncFlat, flatOther])

  const tabs = [
    { key: 'today', label: 'Today', icon: <Icon name="today" size={22} /> },
    { key: 'check', label: 'Session Check', short: 'Check', icon: <Icon name="check" size={22} /> },
    { key: 'lab', label: 'Trade Review Lab', short: 'Review', icon: <Icon name="review" size={22} />, badge: reviewUnsaved ? '•' : null, badgeText: 'unsaved review work' },
    { key: 'journal', label: 'Journal', icon: <Icon name="journal" size={22} />, badge: pending || syncWaiting ? String(pending || syncWaiting) : null, badgeText: pending ? `${pending} round trips to confirm` : `${syncWaiting} CSV trades to add or flat-check` },
    { key: 'insights', label: 'Insights', icon: <Icon name="insights" size={22} /> },
  ]
  // the account menu's tools (the former More tabs other than Journal and Insights)
  const moreTabs = [
    { key: 'myplaybook', label: 'My Playbook' },
    { key: 'research', label: 'Research Library' },
    { key: 'reads', label: 'Market reads' },
    { key: 'broker', label: 'Accounts & backup', badge: pending ? String(pending) : null, badgeText: `${pending} to confirm` },
  ]
  const journalTabs = [
    { key: 'entries', label: 'Entries' },
    { key: 'csv', label: 'CSV trades' },
    { key: 'sync', label: 'Journal sync', badge: syncWaiting ? String(syncWaiting) : null, badgeText: `${syncWaiting} CSV trades to add or flat-check` },
  ]
  const insightsTabs = [
    // short labels on phones (UX review 2026-11-02: three long labels cut off "Discipline" at 320px); the long label stays the name
    { key: 'dashboard', label: 'Dashboard', short: 'Dashboard' },
    { key: 'execution', label: 'Execution · CSV', short: 'Execution' },
    { key: 'patterns', label: 'Patterns · CSV', short: 'Patterns' },
    { key: 'discipline', label: 'Discipline · your Journal', short: 'Discipline' },
    { key: 'intel', label: 'Trading intelligence', short: 'Intel' },
  ]
  // V2.4: mounted on first opening and kept, like the Dashboard (topic, account and opened lists survive a drill-down and back)
  if (view === 'insights' && insightsTab === 'intel') intelOpened.current = true
  if (view === 'insights' && insightsTab === 'dashboard') dashboardOpened.current = true
  // focus lands on the Tools heading (the tapped menu item unmounts: never drop focus to the page — mobile review MEDIUM-2)
  const openTool = (k) => { setMenuOpen(false); setMoreTab(k); setView('more'); focusSoon('tools-h') }
  // V2.2.1 shortcuts into Accounts & backup: the SAME panels, reached by heading id (no second screen). Members is offered
  // only to the PROVEN owner (AuthGate's ownerProof answer; the app is not shown until it is in, and a refused or offline
  // probe answers "not owner"); the members Function enforces the owner on every request regardless.
  const showMembers = Boolean(uid && auth?.owner === true)
  const showWorkspaces = Boolean(histories && hs && labScope)
  const jumps = [
    { id: 'bk-where-h', label: 'Backups' },
    ...(showMembers ? [{ id: 'mm-title', label: 'Members' }] : []),
    ...(showWorkspaces ? [{ id: 'ws-h', label: 'Evaluation workspaces' }] : []),
    ...(histories && hs ? [{ id: 'acct-h', label: 'Account histories' }] : []),
  ]
  const openPanel = (id) => { setMenuOpen(false); setMoreTab('broker'); setView('more'); setJumpTo({ id, n: Date.now() }) }
  useEffect(() => {
    if (!jumpTo || view !== 'more' || moreTab !== 'broker') return undefined
    // after the tab is painted: put the heading under the sticky header (html scroll-padding-top) at once, and move focus to
    // it so keyboard and screen-reader users land there too. Panels above it may still be filling in (the Members list,
    // the workspace preview), which would push it out of view: while the heading keeps focus and the user has not scrolled,
    // typed or touched, it is re-aligned whenever the page's size changes, for at most 1.5 s. A panel that is not there
    // (not owner, not signed in) -> nothing happens.
    jumpStop.current()
    const t = setTimeout(() => {
      setJumpTo(null)
      const el = document.getElementById(jumpTo.id)
      if (!el) return
      const align = () => { if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start', behavior: 'auto' }) }
      align()
      try { el.focus({ preventScroll: true }) } catch { el.focus() }
      if (typeof ResizeObserver !== 'function') return
      const quit = () => jumpStop.current()
      const ro = new ResizeObserver(() => { if (document.activeElement === el) align(); else quit() })
      const until = setTimeout(quit, 1500)
      const evs = ['wheel', 'touchstart', 'keydown', 'pointerdown']
      jumpStop.current = () => { ro.disconnect(); clearTimeout(until); for (const e of evs) window.removeEventListener(e, quit, true); jumpStop.current = () => {} }
      for (const e of evs) window.addEventListener(e, quit, { capture: true, passive: true })
      ro.observe(document.body)
    }, 0)
    return () => clearTimeout(t) // clearing jumpTo re-runs this effect: the re-alignment above must survive that
  }, [jumpTo, view, moreTab])
  useEffect(() => () => jumpStop.current(), [])
  const pickTheme = (t) => setThemeState(saveTheme(t))
  const initials = auth?.user?.email ? auth.user.email.replace(/[^a-z]/gi, '').slice(0, 2).toUpperCase() || 'SC' : 'SC'
  // the imported CSV for THIS trade date only (the current history's counts), never another date's — one offer for the
  // check's Step 4 and Review's "Session counts" row
  const csvOffer = csvCountOffer({ csv: shellDayCounts?.[tradeDate] || null, self: restriction.correction ? { trades: cur('trades'), losses: cur('losses') } : { trades: selfCount('trades'), losses: selfCount('losses') }, windowOpen: !afterSession.windowShut })

  // SC-019: what the sentences about where the current history is kept read. From the stored link itself, so they are true
  // before the sync chunk has loaded, and when it cannot load.
  const syncedOf = (id) => Boolean(CLOUD_SYNC && labScope && id && readLink(storageGet(linkKey(labScope, id))))
  const syncedHere = Boolean(CLOUD_SYNC && labScope && hs && hs.registry && ((cloudSync && cloudSync.link) || readLink(storageGet(linkKey(labScope, hs.registry.activeId)))))

  return (
    <SyncedHistory.Provider value={syncedHere}>
    <div className="app">
      {/* inert while the erase dialog is open: keyboard and screen-reader focus stay in the dialog */}
      <div className="app-inert" inert={eraseOpen ? true : undefined}>
      {CLOUD_SYNC && CloudSyncHost && uid && hs && hs.registry ? (
        <ScopedBoundary name="Cloud sync"><Suspense fallback={null}><CloudSyncHost onChange={setCloudSync} onOpenChip={openAccountHistories} enabled uid={uid} db={db} scope={labScope} localId={hs.registry.activeId} evalId={ws.mode === 'workspace' && ws.registry && isEvalId(ws.registry.activeId) ? ws.registry.activeId : null}
          stateStores={cloudStateStores} locked={() => eraseLockedRef.current} watchWrites={watchStorageWrites}
          get={storageGet} set={storageSetOrRemove} device={typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || '') ? 'phone' : 'computer'} /></Suspense></ScopedBoundary>
      ) : null}
      <header className="app__header">
        <h1 className="app__title">
          <span className="app__mark" aria-hidden="true"></span>Scalpers Corner <small className="app__tagline">advisory only</small>
        </h1>
        {/* V2.1: outside the account group, so it is the part of the bar that gives way (its name truncates; the state stays) */}
        {ws.mode === 'workspace' ? <WorkspaceChip ws={ws} onManage={openAccountHistories} /> : showHistoryChip(reg) ? <HistoryChip viewH={viewH} onManage={openAccountHistories} /> : null}
        {CLOUD_SYNC ? <span id="ch-chip-slot" className="ch-chip-slot" /> : null}
        <div className="app__user">
          <span className="app__clock">{fmtEt(timeET)}</span>
          <span className={`broker-chip broker-chip--${broker.state}${broker.simulated ? ' broker-chip--sim' : ''}`} title={broker.detail}>{broker.label}</span>
          <div className="app__menu-wrap" onKeyDown={(e) => { if (e.key === 'Escape' && menuOpen) { setMenuOpen(false); document.getElementById('app-menu-btn')?.focus() } }}
            onBlur={(e) => { if (menuOpen && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setMenuOpen(false) }}>
            <button type="button" id="app-menu-btn" className="app__menu-btn" aria-expanded={menuOpen} aria-controls={menuOpen ? 'app-menu' : undefined} aria-current={view === 'more' ? 'page' : undefined}
              // the visible label is hidden on phones: the button keeps its name there (2026-11-13 mobile review HIGH-1)
              aria-label={`Account & tools${pending ? `, ${pending} to confirm` : ''}`}
              title={auth?.user?.email ? `Signed in as ${auth.user.email}` : undefined} onClick={() => setMenuOpen((o) => !o)}>
              <span className="app__avatar" aria-hidden="true">{initials}</span><span className="app__menu-label">Account &amp; tools</span>
              {pending ? <span className="tabs__badge" aria-hidden="true">{pending}</span> : null}
              {pending ? <span className="sr-only">, {pending} to confirm</span> : null}
            </button>
            {menuOpen ? (
              <>
                <div className="app__menu-scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />
                <div className="app__menu" id="app-menu" role="group" aria-label="Account and tools">
                  <div className="app__menu-head">{auth?.user ? <><b title={`Signed in (project: ${auth.projectId})`}>{auth.user.email}</b><span>Signed in · {fmtEt(timeET)}</span></> : <span>{fmtEt(timeET)}</span>}<span className={`broker-chip broker-chip--${broker.state}${broker.simulated ? ' broker-chip--sim' : ''}`} title={broker.detail}>{broker.label}</span></div>
                  {moreTabs.map((t) => (
                    <Fragment key={t.key}>
                      <button type="button" className="app__menu-item" onClick={() => openTool(t.key)}>
                        {t.label}{t.badge ? <span className="tabs__badge" aria-hidden="true">{t.badge}</span> : null}{t.badge ? <span className="sr-only">, {t.badgeText}</span> : null}
                      </button>
                      {t.key === 'broker' && showMembers ? <button type="button" className="app__menu-item app__menu-item--sub" data-testid="menu-members" onClick={() => openPanel('mm-title')}>Members<span className="sr-only"> (in Accounts &amp; backup)</span></button> : null}
                      {t.key === 'broker' && showWorkspaces ? <button type="button" className="app__menu-item app__menu-item--sub" data-testid="menu-workspaces" onClick={() => openPanel('ws-h')}>Evaluation workspaces<span className="sr-only"> (in Accounts &amp; backup)</span></button> : null}
                    </Fragment>
                  ))}
                  <div className="app__menu-sep" />
                  <div className="app__menu-theme"><span id="theme-label">Theme</span>
                    <div className="seg-tabs" role="group" aria-labelledby="theme-label">
                      {['dark', 'light'].map((t) => <button key={t} type="button" aria-pressed={theme === t} className={`tabs__tab ${theme === t ? 'tabs__tab--on' : ''}`} onClick={() => pickTheme(t)}>{t === 'dark' ? 'Dark' : 'Light'}</button>)}
                    </div>
                  </div>
                  {auth?.user ? (<>
                    <div className="app__menu-sep" />
                    <button type="button" className="app__menu-item app__signout" onClick={() => { setMenuOpen(false); if (hasUnsavedReview()) setSignOutWarn(true); else auth.signOut() }}>Sign out</button>
                  </>) : null}
                </div>
              </>
            ) : null}
          </div>
        </div>
      </header>
      {signOutWarn && auth?.user ? (
        <div className="app__signout-warn" role="alert">
          <span>Your Trade Review Lab work is not saved yet. Signing out loses it.</span>
          <button type="button" className="app__signout" onClick={() => { setSignOutWarn(false); openLab() }}>Go to the Lab to save</button>
          <button type="button" className="app__signout app__signout--danger" onClick={() => { setSignOutWarn(false); auth.signOut() }}>Sign out anyway</button>
          <button type="button" className="app__signout" onClick={() => setSignOutWarn(false)}>Cancel</button>
        </div>
      ) : null}

      {!eraseLocked ? (
        <RecordRecovery held={heldList}
          onDownload={(h) => downloadFile(storageGet(h.key) || '', `scalpers-corner-${h.kind}-as-stored.txt`)}
          onSetAside={(h) => { const r = setAside(window.localStorage, h.key); setHeldTick((n) => n + 1); return r }} />
      ) : null}

      {eraseLocked && !(eraseOpen && ew.reason === 'erased-here') ? (
        // the lock always shows (it protects); its erase / reset actions exist only in an erase-enabled build (ERASE_UI)
        <EraseLock reason={ew.reason} receipt={ew.receipt} eraseId={ew.eraseId} onResume={!ERASE_UI || auth?.owner !== true ? null : ew.reason === 'unfinished' ? async () => { const t = await readTombstone(defaultIdb(), labScope); if (t && t.eraseId) setEraseOpen({ mode: t.mode, resumeId: t.eraseId }) } : ew.reason === 'reset-running' ? () => setEraseOpen({ mode: 'all' }) : null}
          onClearDevice={ERASE_UI && auth?.owner === true && ew.reason === 'device-predates-reset' ? () => setEraseOpen({ mode: 'device', ackGeneration: ew.resetGeneration }) : null}
          sealing={ew.resetState === 'sealing'}
          onFinishSeal={ERASE_UI && auth?.owner === true && uid ? async () => {
            // H1: a LOCKED tab can still finish a sealing reset — the account poll (broker seal) with the SERVER's own
            // request id; no reliance on the cockpit's own (stopped) broker polling
            const c = appResetClient(uid)
            if (!c) return { done: false, why: 'unavailable' }
            const m = await c.readMeta()
            if (!m || m.state !== 'sealing') return { done: Boolean(m && m.state === 'done'), why: m && m.state }
            const m2 = await c.seal({ requestId: m.requestId })
            if (eraseWatch) eraseWatch.checkCloud()
            // fin L-a: a reason is shown only when THIS attempt recorded it (a changed block time), never an older one
            const fresh = m2 && m2.sealBlockedAt && m2.sealBlockedAt !== m.sealBlockedAt
            return { done: Boolean(m2 && m2.state === 'done'), why: m2 && m2.state === 'failed' ? m2.lastError || null : fresh ? m2.sealBlocked : null }
          } : null}
          onDownloadBackup={ew.reason === 'device-predates-reset' && histories ? () => downloadDeviceBackup(histories, { download: downloadFile, commit: APP_COMMIT_STAMP, charts: labCharts, scope: labScope }) : null} />
      ) : null}
      {eraseLocked ? null : (<>
      <nav className="app-nav" aria-label="Cockpit">
        <Tabs tabs={tabs} value={view} onChange={(v) => { if (v !== view) { setView(v); if (typeof document !== 'undefined') { const se = document.scrollingElement || document.documentElement; if (se) se.scrollTop = 0 } } }} idPrefix="view" label="Cockpit views" className="app-nav__tabs" />
      </nav>

      {/* Every view stays MOUNTED; only the inactive ones are hidden — typed inputs, journal drafts and the
          Lab's unexported work survive switching views. */}
      {/* V2.1: an ARCHIVED history open in the Lab — said on every screen, with the way back */}
      {ws.mode === 'workspace' || ws.mode === 'blocked'
        ? <WorkspaceBar ws={ws} onBack={wsBack} onCatchUp={wsCatchUp} onManage={openAccountHistories} />
        : <ArchivedBar viewH={viewH} activeH={activeH} onBack={() => (reg ? switchHistory(reg.activeId) : Promise.resolve({ ok: false, message: 'the account list cannot be read' }))} />}
      {/* V2.0: fills split across files that cannot be proven either way: said on every screen that shows CSV money, one line, never a verdict */}
      {labExecutionNow && labExecutionNow.accounts && labExecutionNow.accounts.some((x) => x.pairingNote) ? (
        <p className="ex-warn" role="note" data-testid="shell-pairing-note"><b>{labExecutionNow.accounts.filter((x) => x.pairingNote).map((x) => x.account).join(', ')}:</b> {labExecutionNow.accounts.find((x) => x.pairingNote).pairingNote.text}</p>
      ) : null}
      <TabPanel idPrefix="view" k="today" value={view}>
        <WelcomePanel
          mode={welcome}
          onImport={openLab}
          onSkip={() => { saveOnboard('skipped'); setTimeout(() => document.getElementById('welcome-resume-btn')?.focus(), 0) }}
          onResume={() => { saveOnboard('started'); setTimeout(() => document.getElementById('welcome-h')?.focus(), 0) }}
          onOpenDashboard={() => { saveOnboard('done'); setInsightsTab('dashboard'); setView('insights'); focusSoon('db-h') }}
          onDone={() => { saveOnboard('done'); setTimeout(() => document.getElementById('today-review-h')?.focus(), 0) }}
        />
        <TodayView
          // 2026-11-13 acceptance HIGH-3: today's declaration state, so Today never asks to declare a declared session
          declaredToday={declarationStatus(sessionsCurrent[tradeDate] || null) === 'complete' ? sessionStatus({ session: sessionsCurrent[tradeDate], journal: journalToday, csv: (sessionsCurrent[tradeDate] && sessionsCurrent[tradeDate].csvEvidence) || null, live: discipline.trades != null && discipline.losses != null && !discipline.invalid ? { trades: discipline.trades, losses: discipline.losses } : null }).status : declarationStatus(sessionsCurrent[tradeDate] || null)}
          clock={fmtEt(timeET)}
          tradeDate={tradeDate}
          windowStatus={windowView}
          windowOpen={result.gates.window.pass}
          broker={broker}
          check={check}
          onOpenCheck={() => setView('check')}
          onOpenLab={openLab}
          labSummary={labSummary}
          onOpenPerformance={openPerformance}
          onLogTrade={onLogTrade}
          logStatus={logStatus}
          journalCount={journalCurrent.length}
          latestJournalTs={latestJournalTs}
          onOpenJournal={() => openMore('journal')}
          pending={pending}
          onOpenBroker={() => openMore('broker')}
          reviewUnsaved={reviewUnsaved}
          execSnap={labExecutionNow}
          syncWaiting={syncWaiting}
          syncFlatWaiting={syncFlatWaiting}
          onOpenInsights={() => { setInsightsTab('execution'); setView('insights') }}
          onOpenJournalSync={toJournalSync}
          importReview={review}
          flatReason={flatAvail}
          onBoundaries={(account) => openBoundaries('today', account)}
          onOpenDashboard={openDashboardTab}
          dayNotes={dayNotes}
          onNoteDay={(day, account) => openDay(day, account, 'today', 'day-note-h')}
          onReviewDay={(day, account) => openDay(day, account, 'today', 'ex-day-review-h')}
          onOpenPatterns={(account) => openPatterns(account, 'today')}
          openedDays={openedDays}
          disciplineDue={discDue}
          disciplineNext={discNext}
          disciplineEvidence={discDue ? evidenceFor(discDue.commitment.account, discDue.day) : null}
          nextSessionDay={nextSessionDay}
          onAssess={assessCommitment}
          onOpenCommitments={() => openCommitments('today')}
          onOpenReflect={openReflect}
          disciplineSaveFailed={discSaveFailed}
          // the CURRENT account (Session Check, counts and plans are its); an archived history being viewed is said on its
          // results card (today-archived), never in this strip (security review LOW)
          accountName={ws.mode === 'workspace' && ws.activeEval ? ws.activeEval.label : activeH ? (activeH.label || 'Your trading history (unnamed)') : null}
          // plan status only while the CURRENT history is the one shown (financial review H1 / security M / a11y M6): an
          // archived history's results never carry the current account's plans
          planStatus={plansReady && viewingCurrent ? planDayStatus(plansState.plans, planScope, tradeDate) : null}
          // Workflow Polish V1.1: the current history's plan store exists but cannot be read — said, never shown as zero
          plansUnreadable={plansContextKnown && viewingCurrent && !plansStoreReadable}
          layoutScope={labScope} windowGate={result.gates.window} nowMin={timeET}
          pause={(() => {
            // Premium Cockpit final polish: a running voluntary pause, said once at the top of Today (display only)
            if (!guardReady || !guardState || guardState.invalid) return null
            const p = pauseState(guardState.pauses, Date.now(), guardScope).active
            return p ? { label: PAUSE_LABEL[p.kind], until: `${fmtEtTime(p.endAt).slice(0, 5)} ET`, endAt: p.endAt } : null
          })()}
          guardCard={guardReady ? <SafePanel name="Discipline guard"><GuardToday guard={guardState} scope={guardScope} onUpdate={updateGuard} onRules={guardOnRules} onReview={guardOnReview} /></SafePanel> : null}
          onOpenExecution={plansKey(labScope) ? openExecutionDay : null}
          onDeclare={openDeclaration}
          // Visual-First Terminal V2: the risk & guard panel (display only) and the way from a tape bar to that one trip
          risk={riskIn} riskRoot={ctx.instrument} size={result.sizeSuggestion}
          guardSummary={(() => {
            if (!guardReady || !guardState) return { state: 'unknown' }
            if (guardState.invalid) return { state: 'unknown' }
            const r = rulesInForce(versionsInScope(guardState.versions, guardScope), Date.now())
            return !r ? { state: 'none' } : r.off ? { state: 'off' } : { state: 'on', on: describeRules(r).filter((x) => x.on).map((x) => x.title) }
          })()}
          onOpenTrip={(t) => openTrades({ account: t.account, keys: [t.tripKey], label: `Trip ${t.n} of ${t.day}`, from: 'today' })}
        />
      </TabPanel>

      <TabPanel idPrefix="view" k="check" value={view}>
        <SessionCheckView
          stepStoreKey={labScope ? `tc-sc-step-${labScope}` : null}
          guardRules={guardReady ? <GuardRules guard={guardState} scope={guardScope} onUpdate={updateGuard} /> : null}
          discipline={discipline}
          afterSession={afterSession}
          dayNotes={dayNotes}
          commitments={checkCommitments}
          onOpenCommitments={() => openCommitments('check')}
          recordCounts={recordCounts}
          countAssist={{
            offer: csvOffer,
            csvOff: csvSyncOff,
            importOff: Boolean(brokerCounts.importOff),
            adopt: adoptCsvCount,
            adopted: { trades: adoptedFrom(audit.events, tradeDate, 'trades', entries.trades), losses: adoptedFrom(audit.events, tradeDate, 'losses', entries.losses) },
            restriction, latch, integrity, auditInvalid: audit.invalid, submitCorrection,
            back: countsBack ? backFromCounts : null,
          }}
          onOpenLab={openLab}
          onOpenImport={openLabImport}
          check={check}
          result={result}
          ctx={ctxEff}
          set={set}
          risk={{ ...riskIn, set: (key, v) => setRiskIn((r) => ({ ...r, [key]: key === 'unit' ? v : v === '' ? null : v })),
            // Execution Intelligence V1: save the CURRENT plan as a pre-trade trade plan (explicit; never applied to trades by itself)
            savePlan: plansKey(labScope) ? (input) => {
              let made = null
              const r = updatePlans((list) => { const b = buildPlan({ ...input, account: activeH && activeH.label ? activeH.label : null }, { id: newPlanId(), now: Date.now(), method: 'pre-trade', source: 'session-check', h: obsHistoryId, e: obsEvalId }); if (b.error) return b; made = b.plan; return [...list, b.plan] })
              return r.ok ? { ok: true, plan: made } : r
            } : null,
            todayPlans: plansReady ? plansForDay(plansState.plans, planScope, tradeDate) : null }}
          windowView={windowView}
          e={sessionEntries}
          tradeDate={tradeDate}
          reads={reads}
          atrReady={atrReady}
          vix={vix}
          vixFeed={vixFeed}
          counts={brokerCounts}
          sizing={sizing}
          sizingAccounts={sizingAccounts}
          typedBalanceNotUsed={cur('balance') != null && !typedBalanceInUse
            ? (balanceKey === 'none' || balanceKey === 'stale-choice' ? 'Not used until you choose an active account above.' : 'Not used: entered for a different account, before this account was chosen, or before the broker connected. Enter it again for this account.')
            : null}
          onLogTrade={onLogTrade}
          logStatus={logStatus}
          journalCount={journalCurrent.length}
          sessionMgmt={{
            session: sessionsCurrent[tradeDate] || null, journalToday, csvToday: shellDayCounts?.[tradeDate] || null, prev: prevSession,
            csvSource: activeH ? activeH.label || null : null, // V3.2: the CURRENT history the shell's CSV figures come from
            prevCsv: prevSession && shellDayCounts ? shellDayCounts[prevSession.date] || null : null,
            riskPct: config.sizing.riskPct, error: sessionsError,
            onSavePlan: onSavePlan ? (plan) => onSavePlan(tradeDate, plan) : null,
            onConfirm: onConfirmSession, onReopen: onReopenSession,
          }}
        />
      </TabPanel>

      <TabPanel idPrefix="view" k="lab" value={view}>
        {fromCheck ? <p className="view-back"><button type="button" className="ex-link view-back__btn" onClick={backToCheck} data-testid="review-back-check"><span aria-hidden="true">←</span> Back to Session Check</button></p> : null}
        {/* Local, retrospective CSV review — deliberately given NO data props: it cannot read or write the journal,
            the Shadow Ledger, the account reads, the gates or sizing. Its only input is WHOSE device copy to use: a
            non-reversible digest of the sign-in (never the uid or email). Keyed by it, so a change of user remounts the
            Lab with nothing of the previous user's history in memory. */}
        {historiesStarting ? <div className="panel lab-booting" role="status">Opening your account histories…</div>
          : historiesBlocked ? (
            <div className="panel lab-notice lab-notice--error" role="alert">
              {hs.phase === 'unavailable' ? <>Your account histories could not be opened just now ({hs.message}).</> : <>The list of your account histories on this device could not be read ({hs.message}).</>}{' '}
              Nothing has been changed or deleted. The Lab stays closed so that no CSV is imported into the wrong account.{' '}
              {hs.phase === 'unavailable'
                ? <>
                    <button type="button" className="lab-btn" onClick={() => histories.retry()}>Try again</button>{' '}
                    <button type="button" className="lab-btn" onClick={() => setTabOnly(labScope)}>Use the Lab in this tab only (nothing saved)</button>
                  </>
                : <button type="button" className="lab-btn" onClick={() => openMore('broker')}>Open Accounts &amp; backup</button>}
            </div>
          ) : labGuard ? (
            <div className="panel lab-notice lab-notice--error" role="alert" data-testid="ws-lab-guard">
              {labGuard === 'behind' ? <>A new evaluation was started on another device. The Lab stays closed for this device’s previous history so that no CSV is imported into an archived evaluation — use “Bring this device up to date” above.</>
                : <>This device’s history is not linked to an evaluation yet. The Lab stays closed so that no CSV is imported into the wrong evaluation.{' '}<button type="button" className="lab-btn" onClick={openAccountHistories}>Link this device</button></>}
            </div>
          ) : <>
            {/* Review V2.1: the Import review (what needs the trader) sits on Review › Overview right under the results; the
                export-boundary questions, opened from anywhere, show above the Review's tabs */}
            <SyncedHistory.Provider value={!labHistory || !hs || !hs.registry || labHistory.id === hs.registry.activeId ? syncedHere : syncedOf(labHistory.id) ? 'archived' : false}>
            <TradeReviewLab embedded key={`${labStore || 'none'}:${viewId || 'one'}`} storageScope={labStore} history={labHistory} accounts={labAccounts} ownerProven={auth?.owner === true}
              onFileRead={cloudSync && labHistory && hs && hs.registry && labHistory.id === hs.registry.activeId ? cloudSync.onFileRead : null}
              execution={plansKey(labScope) ? { plans: plansState.plans, invalid: plansState.invalid, update: updatePlans, importTaskOpen: Boolean(review && review.state === 'ready' && review.openGroups > 0), guard: guardStateKey === guardKey(labScope) && !eraseLocked ? { state: guardState, update: updateGuard } : null,
                adopt: adoptStateKey === adoptKey(labScope) && !eraseLocked ? { state: adoptState, update: updateAdopt } : null,
                // Trading Intelligence V1: rules are adopted only for the history the trader trades in now (never a past one)
                current: !labHistory || !activeH || labHistory.id === activeH.id, historyId: labHistory ? labHistory.id : obsHistoryId, evalId: labHistory && activeH && labHistory.id !== activeH.id ? null : obsEvalId, mode: ws.mode === 'workspace' ? 'workspace' : 'legacy', obs: obsLog.invalid ? null : obsLog.obs, linkSession, readinessFields: READINESS_FIELDS,
                // Workflow Polish V1.1: Execution's patterns say how many trades are export-boundary confirmed and offer the
                // existing questions (owner-answered; never answered for the trader); not while the flat check is unavailable
                onBoundaries: flatAvail ? null : (account) => openBoundaries('review', account),
                // the questions still OPEN (the Import review's own rule): answered No / Not sure are never re-asked
                boundaryLive: patternsFlatCheck.known ? patternsFlatCheck.liveKeys : null,
                // answered No / Not sure: said only on a positive match (verification LOW)
                boundaryAnswered: patternsFlatCheck.known ? patternsFlatCheck.answeredKeys : null } : null}
              status={<>
                <ImportReview review={review} reason={flatAvail} onBoundaries={(account) => openBoundaries('review', account)} onFees={openFeesFor} onDashboard={openDashboardTab} onExecution={openExecutionTab} onPlans={plansKey(labScope) ? openExecutionDay : null}
                  sessionCounts={{ tradeDate, today: shellDayCounts?.[tradeDate] || null, open: csvCountsOpen(csvOffer), onOpen: openSessionCounts }}
                  onPatterns={(account) => openPatterns(account)} onReflect={(day, account) => openDay(day, account, 'lab', 'rc-h')} />
              </>}
              task={bcOpen ? <SafePanel name="Export boundaries"><BoundaryPanel review={review} candidates={journalCandidates} flat={jsyncFlat} other={flatOther} onAnswer={answerBoundary} reason={flatAvail} onClose={closeBoundaries} back={bcBack ? [bcBack[0], leaveBoundaries] : null} /></SafePanel> : null} />
            </SyncedHistory.Provider>
          </>}
      </TabPanel>

      <TabPanel idPrefix="view" k="journal" value={view}>
        <div className="view-head"><div><h2><Icon name="journal" size={22} className="view-head__icon" />Journal</h2><p>Every trade, whichever way it arrived: your own entries and the trades from your CSV. Nothing is merged.</p></div></div>
        <Tabs tabs={journalTabs} value={journalTab} onChange={setJournalTab} idPrefix="journal" label="Journal views" className="seg-tabs" />
        <TabPanel idPrefix="journal" k="entries" value={journalTab}>
          <JournalPanel openReq={enrichReq} entries={journal} error={journalError} onRecordOutcome={onRecordOutcome} onDelete={onDeleteEntry} onAddManual={onAddManual} onUpdateManual={onUpdateManual} onConfirmCsv={onConfirmCsv} labNotes={labTripNotesNow} tagPool={tagSuggestions}
            sessions={sessions} sessionsError={sessionsError} csvDays={shellDayCounts} onConfirmSession={onConfirmSession} onReopenSession={onReopenSession} />
        </TabPanel>
        <TabPanel idPrefix="journal" k="csv" value={journalTab}>
          <SafePanel name="Trades from your CSV">
            <CsvExecutions snap={labExecutionNow} entries={journal} ownerFlat={ownerFlat} focusDay={focusDay ? focusDay.day : null} focusAccount={focusDay ? focusDay.account : null} focusSeq={focusDay ? focusDay.seq : 0} focusKeys={focusDay ? focusDay.keys : null} focusLabel={focusDay ? focusDay.label : null} onBack={focusDay && BACK[focusDay.from] ? BACK[focusDay.from][1] : null} backLabel={focusDay && BACK[focusDay.from] ? BACK[focusDay.from][0] : null} onOpenPatterns={(account) => openPatterns(account, focusDay && focusDay.day ? focusDay : null)} onOpenSetups={() => { setView('lab'); openReviewLab('ideas') }} dayNotes={dayNotes} dayNotesSaveFailed={dayNotesSaveFailed} onSaveDayNote={saveDayNote} discipline={disc} disciplineSaveFailed={discSaveFailed} onSaveReflection={saveReflection} onAddCommitment={addDisciplineCommitment} onEditCommitment={editDisciplineCommitment} onRetireCommitment={retireDisciplineCommitment} onOpenCommitments={() => openCommitments(focusDay && focusDay.day ? focusDay : null)} nextSessionDay={nextSessionDay} onClearDay={clearDay} onEnrich={(id) => { setJournalTab('entries'); setEnrichReq({ id, n: Date.now() }) }} onAddToJournal={toJournalSync} archivedName={viewH && viewH.status === 'archived' ? (ws.viewEval ? ws.viewEval.label : viewH.label || 'Your trading history (unnamed)') : ws.readOnly ? (ws.viewEval ? ws.viewEval.label : 'Unassigned historical records') : null} />
          </SafePanel>
        </TabPanel>
        <TabPanel idPrefix="journal" k="sync" value={journalTab}>
          <JournalSync uid={uid} entries={journalAll} loaded={journalLoaded} data={journalCandidates} flat={jsyncFlat} setFlat={setJsyncFlat} write={writeCsvTrips} onOpenJournal={() => { setJournalTab('entries'); openJournalList() }} appCommit={APP_COMMIT_STAMP} resetDone={csvSyncOff} />
        </TabPanel>
      </TabPanel>

      <TabPanel idPrefix="view" k="insights" value={view}>
        <div className="view-head"><div><h2><Icon name="insights" size={22} className="view-head__icon" />Insights</h2><p>Two layers, never mixed: what your Performance CSV shows on this device (Dashboard, Execution, Patterns), and what only your Journal answers can say (Discipline). Trading intelligence sets your CSV sessions beside what you recorded before trading.</p></div></div>
        <Tabs tabs={insightsTabs} value={insightsTab} onChange={setInsightsTab} idPrefix="insights" label="Insight layers" className="seg-tabs" />
        <TabPanel idPrefix="insights" k="dashboard" value={insightsTab} className="more-stack">
          {/* V2.0: mounted on first opening and kept (label, range and selections survive a drill-down and back); no cost before that */}
          {dashboardOpened.current ? <SafePanel name="Dashboard"><DashboardPanel layoutScope={labScope} snap={labExecutionNow} tradeDate={tradeDate} onFlatCheck={(account) => { dashReturn.current = 'db-h'; openBoundaries('dashboard', account) }} flatReason={flatAvail} boundaryKeys={patternsFlatCheck} discipline={labScope ? disc : null} historyArchived={Boolean(viewH && viewH.status === 'archived')} onOpenCalibration={(account) => { dashReturn.current = 'db-h'; setView('lab'); openReviewLab('calibration', { account, onBack: backToDashboard }) }} onOpenLab={() => setView('lab')} onOpenDay={dashOpenDay} onOpenTrades={dashOpenTrades} onOpenCommitments={() => { dashReturn.current = 'db-disc-h'; openCommitments('dashboard') }} onOpenTab={(k, account) => { if (k === 'patterns') openPatterns(account); else { setInsightsTab(k); setView('insights'); focusSoon(k === 'discipline' ? 'cm-h' : 'ex-h') } }} /></SafePanel> : null}
        </TabPanel>
        <TabPanel idPrefix="insights" k="execution" value={insightsTab} className="more-stack">
          <SafePanel name="Execution"><ExecutionPanel snap={labExecutionNow} ownerFlat={ownerFlat} onFlatCheck={(account) => openBoundaries('execution', account)} flatReason={flatAvail} boundaryKeys={patternsFlatCheck} onOpenLab={() => setView('lab')} onOpenDay={(day, account) => openDay(day, account, 'insights')} /></SafePanel>
        </TabPanel>
        <TabPanel idPrefix="insights" k="patterns" value={insightsTab} className="more-stack">
          <SafePanel name="Patterns"><PatternsPanel snap={labExecutionNow} focusAccount={patternsFocus} onOpenLab={() => setView('lab')} onOpenTrades={openTrades} onOpenDay={(day, account) => openDay(day, account, 'patterns')} onFlatCheck={(account) => openBoundaries('patterns', account)} flatCheck={patternsFlatCheck} onBack={leavePatterns} backLabel={patternsBack ? patternsBack[0] : null} /></SafePanel>
        </TabPanel>
        <TabPanel idPrefix="insights" k="intel" value={insightsTab} className="more-stack">
          {intelOpened.current ? <SafePanel name="Trading intelligence"><IntelPanel model={intelModel} scopeName={ws.viewEval ? ws.viewEval.label : viewH && reg && reg.histories.length > 1 ? (viewH.label || 'Your trading history (unnamed)') : null} onPickAccount={setIntelAccount} onOpenLab={() => setView('lab')} onOpenDay={(day, account, from) => { intelReturn.current = from || 'in-h'; openDay(day, account, 'intel') }} onOpenTrades={(o, from) => { intelReturn.current = from || 'in-h'; openTrades({ ...o, from: 'intel' }) }} onOpenCheck={() => setView('check')} /></SafePanel> : null}
        </TabPanel>
        <TabPanel idPrefix="insights" k="discipline" value={insightsTab} className="more-stack">
          {/* V1.9: the owner's commitments and self-assessments — this device, self-reported, before the Journal layer */}
          {labScope ? <SafePanel name="Commitments"><CommitmentsPanel discipline={disc} tradeDate={tradeDate} sessionOver={sessionOver} fromDay={nextSessionDay} evidenceFor={evidenceFor} accounts={(labExecutionNow && labExecutionNow.accounts ? labExecutionNow.accounts : []).map((a) => a.account)} onAdd={addDisciplineCommitment} onEdit={editDisciplineCommitment} onRetire={retireDisciplineCommitment} onAssess={assessCommitment} saveFailed={discSaveFailed} onBack={leaveCommitments} backLabel={commitmentsWayBack ? commitmentsWayBack[0] : null} /></SafePanel> : null}
          <div className="ex-divider" data-testid="discipline-divider">
            <h2 className="ex-divider__h">Discipline <span className="ex-sub">— from your Journal (cloud)</span></h2>
            <p>Stops, R, setups and rule answers need your own judgment: these figures count manual trades and the CSV trades you enriched. Execution figures never wait for them.</p>
          </div>
          <PerformancePanel entries={journal} today={etSessionDayKey(new Date(nowMs))} sessions={sessions} />
          <RiskPanel entries={journal} sessions={sessions} csvDays={shellDayCounts} limits={config.gates.lossLimit} riskPct={config.sizing.riskPct} today={tradeDate} />
          <CalibrationPanel entries={journal} shadowGraded={shadowGraded} />
          <TradeChartsPanel entries={journal} />
        </TabPanel>
      </TabPanel>

      <TabPanel idPrefix="view" k="more" value={view}>
        <div className="view-head"><div><h2 id="tools-h" tabIndex={-1}><Icon name="more" size={22} className="view-head__icon" />Tools &amp; accounts</h2><p>Your playbook, the research library, market reads — and, under Accounts &amp; backup, your backups, {showMembers ? 'members, ' : ''}evaluation workspaces and account histories.</p></div></div>
        <Tabs tabs={moreTabs} value={moreTab} onChange={setMoreTab} idPrefix="more" label="Tools" className="more-tabs" />
        <TabPanel idPrefix="more" k="myplaybook" value={moreTab}>
          <MyPlaybook />
        </TabPanel>
        <TabPanel idPrefix="more" k="research" value={moreTab}>
          <ResearchLibrary
            playbook={<PlaybookView />}
            paper={uid ? <ShadowLedger events={shadowEvents} error={shadowError} onSubmitCall={onSubmitCall} onLogExit={onLogExit} tagSuggestions={tagSuggestions} /> : null}
            paperTrades={uid ? <PaperTrades events={shadowEvents} error={shadowError} onSubmit={onSubmitPaper} onLogExit={onLogPaperExit} tagSuggestions={tagSuggestions} /> : null}
          />
        </TabPanel>
        <TabPanel idPrefix="more" k="reads" value={moreTab}>
          <ReadsPanel raw={readsRaw} setRaw={setRaw} reads={reads} atrInSessionCheck atrReady={atrReady} />
        </TabPanel>
        <TabPanel idPrefix="more" k="broker" value={moreTab} className="more-stack">
          <nav className="tools-jump" aria-label="On this page" data-testid="tools-jump">
            <span className="tools-jump__lead">On this page:</span>
            {jumps.map((j) => <button key={j.id} type="button" className="tools-jump__link" onClick={() => setJumpTo({ id: j.id, n: Date.now() })}>{j.label}</button>)}
          </nav>
          <BackupOverview notesCount={Object.keys(dayNotes).length} disciplineCount={Object.keys(disc.commitments).length + Object.keys(disc.reflections).length + Object.keys(disc.assessments).length} cloud={Boolean(uid)} />
          {/* V2.2: Member Management — shown to the PROVEN owner only (ownerProof); the members Function enforces it regardless */}
          {showMembers ? <SafePanel name="Members"><MemberManagement getIdToken={() => auth.user.getIdToken()} /></SafePanel> : null}
          {showWorkspaces ? (
            <SafePanel name="Evaluation workspaces"><EvaluationWorkspaces ws={ws} hs={hs} histories={histories} uid={uid} journalAll={journalAll} sessionsAll={sessionsAll} journalLoaded={journalLoaded} scope={labScope}
              get={storageGet} set={(k, v) => { if (v == null) { try { window.localStorage.removeItem(k); return true } catch { return false } } return storageSet(k, v) }}
              onOpenHistory={(id) => switchHistory(id)} onNotesChanged={() => { setDayNotes(readNotesNow(noteScope)); setDisc(readDisciplineNow(noteScope)) }} /></SafePanel>
          ) : null}
          {histories && hs ? (
            <AccountHistories
              manager={wsHistories}
              hs={hs}
              viewId={viewId}
              onView={async (id) => { const r = await switchHistory(id); if (r.ok) openLab(); return r }}
              onStarted={(id) => setViewing({ scope: labScope, id })}
              flushLab={flushReviewLab}
              brokerAccounts={sizingAccounts}
              brokerConnected={Boolean(account && account.connected)}
              visible={view === 'more' && moreTab === 'broker'}
              chartStore={labCharts}
              scope={labScope}
              anySynced={Boolean(hs.registry) && hs.registry.histories.some((h) => syncedOf(h.id))}
            />
          ) : null}
          {CLOUD_HISTORY && CloudHistoryPanel && histories && hs && hs.registry ? (
            <SafePanel name="Cloud copy"><Suspense fallback={null}><CloudHistoryPanel uid={uid} db={db} scope={labScope} manager={wsHistories} activeId={hs.registry.activeId}
              localIds={hs.registry.histories.map((h) => h.id)} evalId={obsEvalId}
              boundary={{ flat: jsyncFlat, other: flatOther }} onBoundaries={({ flat, other }) => { setJsyncFlat(flat); setFlatOther(other) }}
              onOpen={async (id) => { const r = await switchHistory(id); if (r.ok) openLab(); return r }}
              get={storageGet} set={storageSetOrRemove} sync={CLOUD_SYNC ? cloudSync : null} deps={cloudSync ? cloudSync.deps : null}
              device={typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || '') ? 'phone' : 'computer'} /></Suspense></SafePanel>
          ) : null}
          {labScope ? <DailyNotesBackup dayNotes={dayNotes} flatChecks={jsyncFlat} discipline={disc} observations={obsLog} tradePlans={plansState} guard={guardState} adoptions={adoptState} scope={labScope} readNow={readDeviceNotes} readTarget={readRestoreTarget} onRestore={restoreDeviceNotes} limitHistory={audit} saveFailed={dayNotesSaveFailed || discSaveFailed} /> : null}
          {uid ? (
            <AccountPanel
              snapshot={account}
              fills={accountFills}
              journal={journalAll}
              status={account || {}}
              onRefresh={refreshAccount}
              onConfirmRoundTrip={onConfirmRoundTrip}
              tagSuggestions={tagSuggestions}
            />
          ) : null}
          {uid ? <ExportPanel uid={uid} /> : null}
          {/* V2.1 (security review LOW-3): only the backend-proven OWNER is offered an erase — it would list the owner's legacy
              device copy, and invitees are never given reset or erase (erase-enabled builds only; off in production) */}
          {labScope && ERASE_UI && auth?.owner === true ? <EraseLauncher onOpen={(mode) => setEraseOpen({ mode })} disabled={!ew || ew.phase !== 'clear'} /> : null}
        </TabPanel>
      </TabPanel>
      </>)}

      <div className="footer-note">
        Advisory only — your trading decisions remain your responsibility. Reps before judgment.
      </div>
      </div>
      {ERASE_UI && auth?.owner === true && eraseOpen ? (
        <EraseDialog
          deviceNotes={labScope ? eraseNotesOffer() : null}
          key={`${eraseOpen.mode}-${labScope}`}
          mode={eraseOpen.mode}
          idb={defaultIdb()}
          scope={labScope}
          cloud={uid ? appResetClient(uid) : null}
          resumeId={eraseOpen.resumeId || null}
          ackGeneration={eraseOpen.ackGeneration ?? null}
          onSwitchMode={(m, opener) => setEraseOpen({ mode: m, opener })}
          opener={eraseOpen.opener || null}
          onBegin={(id) => eraseWatch && eraseWatch.beginOwn(id)}
          onClose={() => { setEraseOpen(null); if (eraseWatch) eraseWatch.check() }}
        />
      ) : null}
    </div>
    </SyncedHistory.Provider>
  )
}
