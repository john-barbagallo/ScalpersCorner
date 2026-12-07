// ERASE TRADING DATA — the owner's permanent reset (docs/cockpit2/ERASE_ALL_TRADING_DATA_DESIGN.md). Presentation +
// calls into src/erase. Two actions, each: what is on this device and in the cloud now (counts only) -> exactly what will
// and will not be erased -> ONE typed confirmation (the phrase is the final authorisation) -> progress -> every targeted
// store read back -> a content-free receipt. §25 (owner/the reviewer 2026-10-24): erasing the cloud REQUIRES a verified backup
// first — downloaded, the saved file picked and checked (SHA-256 + document counts = the summary) — with no bypass; the
// app never claims "erased" for a store it did not read back empty — not in the dialog, not on the lock screen.
//
// The CLOUD part is a single call to the server reset (functions/reset.js, docs/cockpit2/SERVER_RESET_ARCHITECTURE.md):
// the browser never deletes cloud records itself. 'all' therefore also asks for the password (the server requires a
// sign-in made within the last 5 minutes) and sends the phrase + the counts and reset number shown here.
//
// EraseLauncher: the card in "Accounts & backup" that opens the dialog. EraseDialog: rendered by App at its root so it
// stays mounted while the rest of the cockpit is locked (the cockpit is made inert while the dialog is open, and locks
// — every panel unmounts — only once the run has written its tombstone, i.e. just before the first delete).

import { useEffect, useRef, useState } from 'react'
import { STORES, PRESERVED, OUT_OF_REACH, CLOUD_RULES, confirmPhrase, confirmMatches, planFor, headline, targetedStores, newEraseId, boundaryUnverified, BOUNDARY_STATED, NOT_BROKER_VERIFIED, awaitingSeal as receiptAwaitingSeal } from '../erase/catalog.js'
import { prepareResetBackup, verifySavedBackup, backupMatchesPreview, BACKUP_REASON_TEXT } from '../erase/backup.js'
import { inventory, runErase, cloudTargets, sameTargets } from '../erase/run.js'
import { readTombstone } from '../erase/local.js'
import { downloadText, exportFilename } from '../export/download.js'
import { chartsLine, chartsMissingLine } from '../review/historyBundle.js'

/* global __ERASE_UI__ */
// the lock's erase / reset buttons ship only in an erase-enabled build (vite.config.js __ERASE_UI__), like the dialog
const ERASE_UI = typeof __ERASE_UI__ !== 'undefined' && __ERASE_UI__ === true

/* global __APP_COMMIT__ */
const APP_COMMIT = typeof __APP_COMMIT__ !== 'undefined' ? __APP_COMMIT__ : 'unknown'
const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`
const STATUS_TEXT = {
  'verified-empty': 'Erased — read back empty',
  'not-empty': 'NOT erased — still holds records',
  blocked: 'NOT erased',
  unverified: 'NOT confirmed — could not be read back',
  'not-targeted': 'Not part of this erase',
}
const REASON_TEXT = {
  'rules-deny-delete': 'the database rules do not allow the app to delete it',
  'rules-deny-delete+server-recreates-recent-fills': 'the database rules do not allow the app to delete it (and the broker connection saves recent fills again)',
  'blocked-by-open-tab': 'another cockpit tab or window kept it open — close other cockpit tabs and retry',
  'read-failed': 'it could not be read back',
  'awaiting-seal': 'erased and read back empty, but the reset is not sealed yet (the cockpit could not get the broker’s fills to record them) — use “Finish the reset”; if the broker stays unavailable, your separate statement finishes it',
  'records-added-during-erase': 'records arrived while it ran — retry',
  'server-incomplete': 'the server could not confirm it empty — retry',
  'server-unreachable': 'the server did not answer — retry',
  'delete-failed': 'the connection failed part-way — retry',
  interrupted: 'the erase was interrupted — retry',
}
const storeName = (key) => (STORES.find((s) => s.key === key) || { label: key }).label
// what the app can erase in the cloud under the CURRENT rules (catalog.CLOUD_RULES), in words
const cloudErasable = () => ['journal', 'shadow', 'fills'].filter((k) => CLOUD_RULES[k])
const cloudProtected = () => ['journal', 'shadow', 'fills'].filter((k) => !CLOUD_RULES[k])
const SHORT = { journal: 'your cloud Journal', shadow: 'Shadow Ledger calls and paper trades', fills: 'saved broker fills' }
// "a", "a and b", "a, b and c" (UX L6)
const list = (keys) => { const w = keys.map((k) => SHORT[k]); return w.length <= 1 ? (w[0] || '') : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}` }
const SHADOW_KEPT = 'the Shadow Ledger is kept, its exam calls and its paper trades — its reset waits for a ruling (append-only by its law)'
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t)
// an instant as a short New York time ("Mon Oct 26, 18:00")
const etWhen = (iso) => { try { return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) } catch { return iso } }

export function saveReceipt(r) {
  if (r) downloadText(JSON.stringify(r, null, 2), `cockpit-erase-receipt-${String(r.finishedAt).slice(0, 19).replace(/:/g, '')}.json`)
}

export function EraseLauncher({ onOpen, disabled }) {
  const prot = cloudProtected()
  return (
    <section className="panel erase-panel" aria-labelledby="erase-h">
      <h2 id="erase-h">Erase trading data</h2>
      <p className="ah-intro">Permanently delete your trading records. This is <b>not</b> “Start fresh account”: nothing is archived, nothing is backed up first, and it cannot be undone.
        {' '}The app can erase your Lab histories on this device{cloudErasable().length ? ` and — through the cockpit server, after you re-enter your password — ${list(cloudErasable())}` : ''}. Other devices and downloaded files are not erased by it.
        {prot.includes('shadow') ? ` The Shadow Ledger is kept: its reset waits for a ruling. Its paper trades (Paper trades, all contracts) are kept with it.` : ''}
        {' '}Your sign-in, settings, trading rules, indicators and broker accounts are kept.</p>
      {disabled ? <p className="ah-muted" role="status">Checking for an earlier erase…</p> : null}
      <div className="ah-actions">
        <button type="button" className="erase-btn" onClick={() => onOpen('device')} disabled={disabled}>Erase this device’s Lab histories…</button>
        <button type="button" className="erase-btn erase-btn--all" onClick={() => onOpen('all')} disabled={disabled}>Erase my trading data (this device + cloud)…</button>
      </div>
    </section>
  )
}

function planText(key, inv, mode, includeLegacy) {
  if (key === 'shadow' && !CLOUD_RULES.shadow && mode === 'all') return 'Kept — pending the Shadow Ledger ruling'
  if (!targetedStores(mode, { includeLegacy }).includes(key)) return 'Kept (not part of this erase)'
  const p = planFor(key, inv)
  if (p === 'delete') return 'Will be erased'
  if (p === 'nothing') return 'Already empty'
  if (p === 'blocked') return 'Cannot be erased from the app — stays'
  return 'Could not be counted — will be checked again'
}
// per-store units (UX L9): what one counted item is
const UNIT = { 'lab-histories': ['stored record', 'stored records'], 'lab-legacy': ['stored record', 'stored records'], journal: ['entry', 'entries'], shadow: ['event', 'events'], fills: ['fill', 'fills'] }
const countText = (inv, key) => (!inv || inv.count == null ? 'could not count' : inv.count === 0 ? 'empty' : plural(inv.count, (UNIT[key] || ['record'])[0], (UNIT[key] || [null, 'records'])[1]))
const num = (v) => (v == null ? 'not read' : String(v))

// Per-store result rows (dialog + lock screen). data-label carries the column name into the narrow-screen layout.
function ResultTable({ receipt }) {
  return (
    <table className="erase-table" role="table">
      <caption className="sr-only">Result for each store</caption>
      <thead><tr role="row"><th scope="col" role="columnheader">Store</th><th scope="col" role="columnheader">Before</th><th scope="col" role="columnheader">After</th><th scope="col" role="columnheader">Result</th></tr></thead>
      <tbody>
        {receipt.stores.filter((s) => s.targeted).map((s) => (
          <tr key={s.key} role="row">
            <th scope="row" role="rowheader">{storeName(s.key)}</th>
            <td role="cell" data-label="Before">{num(s.before)}</td><td role="cell" data-label="After">{num(s.after)}</td>
            <td role="cell" data-label="Result">{s.reason === 'awaiting-seal' ? 'Erased and read back empty — but the reset is NOT sealed yet (finish it)' : <>{STATUS_TEXT[s.status]}{s.reason && REASON_TEXT[s.reason] ? ` — ${REASON_TEXT[s.reason]}` : ''}</>}{s.newSinceReset > 0 ? ` · ${s.newSinceReset} new since the reset (not part of it)` : ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const OTHER_DEVICES = 'Other browsers and devices are NOT erased by this. Each one keeps its own Lab copy until it next opens the cockpit: it then sees the reset, locks, and asks to clear its copy there. Until then nothing from it can be written to the cloud (the database refuses records from before the reset).'
const OTHER_DEVICES_UNKNOWN = 'Other browsers and devices were not told about this erase (the server reset did not run), so their Lab copies are untouched.'
// UX-M3 / UX-L7: before the reset finishes (and while it awaits its seal) vs. after it, by how it was sealed
const FILLS_RETURN = 'Broker fills from before the reset are never saved or offered again (Tradovate keeps its own records): to finish the reset, the cockpit asks the broker for its fills and records them so they are never imported again. Fills from the reset’s own exchange session are not imported automatically — enter a trade you make after the reset in that session by hand; from the next session (18:00 ET) on, fills matched to an account are imported as usual. Do not trade while the reset runs.'
// §25: broker import is off — nothing is imported from the broker, and after a reset nothing is synced from a CSV
const IMPORT_OFF_AFTER = 'Broker import is off: nothing is imported from your broker. After the reset, enter your trades in the Journal yourself (Journal → Add a trade) — syncing a Performance CSV to the Journal stays off after a reset (the Lab can still show the file on this device).'
const fillsAfter = (receipt) => (receipt && receipt.sealMode === 'import-off'
  ? IMPORT_OFF_AFTER
  : !receipt || !receipt.sealMode
  ? FILLS_RETURN
  : receipt.sealMode === 'broker-listed'
    ? 'The broker’s fills listed at the seal will never be imported again.'
    : 'The broker’s fills could not be listed at the seal; fills that cannot be proven new are listed in the Account panel as “unresolved”.')
const SERVER_REFUSED = {
  'reauth-required': 'Your password is needed again (the server accepts a sign-in made within the last 5 minutes).',
  'wrong-phrase': 'The server did not accept the phrase.',
  'reset-in-progress': 'A reset is already running (another tab or device). Wait a minute, then retry — it continues where it stopped.',
  forbidden: 'This sign-in is not the cockpit owner.',
  unauthorized: 'You are not signed in (or the sign-in has expired). Sign in again.',
  'tombstone-capacity': 'There are too many saved fills for one reset. Nothing was deleted.',
  'server-unreachable': 'The server could not be reached.',
  'open-position': 'The broker shows an OPEN position. Close every position first, then try again.',
  'position-unknown': 'The broker’s positions could not be read. Tick the owner statement (“I attest that I have no open position…”) only if that is true, then try again.',
  'generation-unverified': 'This device could not confirm the finished reset with the server just now (it must read the reset as finished, signed in as you). Nothing was cleared — reload and try again.',
  'reset-sealing': 'A reset is finishing (sealing) from another tab or device. Wait a moment and count again.',
  'broker-available': 'The broker can be read now, so the cockpit finishes the reset from the broker’s own fills, not from your statement. Retry without the statement.',
  'seal-refused': 'The seal was refused by the server. Count again and retry.',
  'request-replayed': 'That reset request was already used for an earlier reset. Close this dialog, open it again and confirm the new counts.',
  'targets-mismatch': 'The server and this cockpit build disagree about which stores a reset erases. Reload the cockpit; if it persists, do not erase.',
  'backup-required': 'A verified backup is required first: download it, then choose the saved file.',
  'backup-mismatch': 'Your cloud records changed since the backup was made, so the backup does not hold everything. Make the backup again.',
  'bad-backup': 'The backup could not be checked by the server. Make the backup again.',
  'backup-stale': 'A Journal entry or saved fill changed since the backup was made (an edit, a delete or a new one — from this or another device). Make the backup again.',
}
const TARGET_NAME = { journal: 'Journal', shadow: 'Shadow Ledger', fills: 'saved fills' }
const names = (ks) => (ks && ks.length ? ks.map((k) => TARGET_NAME[k] || k).join(', ') : 'none')
// rulings H + item 7: on what the reset relied (fixed codes, no content)
function ReceiptBasis({ receipt }) {
  if (!receipt || receipt.mode !== 'all') return null
  if (receipt.sealMode === 'import-off') return <p className="ah-muted"><b>{NOT_BROKER_VERIFIED}.</b> No broker check was made (none is needed: nothing is imported).{receipt.importFromAt ? <> If broker import is ever turned back on, only activity from {etWhen(receipt.importFromAt)} ET on could be considered.</> : null}{receipt.firstBackup && receipt.backup && receipt.firstBackup.sha256 !== receipt.backup.sha256 ? <> Backup made before the reset: SHA-256 {receipt.firstBackup.sha256.slice(0, 12)}… ({plural(receipt.firstBackup.counts.journal ?? 0, 'journal entry', 'journal entries')}, {plural(receipt.firstBackup.counts.fills ?? 0, 'fill')}, {plural(receipt.firstBackup.counts.shadow ?? 0, 'Shadow Ledger event')}) — keep that file. Backup of what was left at the resume: SHA-256 {receipt.backup.sha256.slice(0, 12)}….</> : receipt.backup ? <> Backup: SHA-256 {receipt.backup.sha256.slice(0, 12)}… ({plural(receipt.backup.counts.journal ?? 0, 'journal entry', 'journal entries')}, {plural(receipt.backup.counts.fills ?? 0, 'fill')}, {plural(receipt.backup.counts.shadow ?? 0, 'Shadow Ledger event')}).</> : null} Lab scope: histories, imported trades, ideas, groupings, notes, fees, the account list and account labels.</p>
  const pos = receipt.positionBasis === 'broker-flat' ? 'the broker reported no open position' : receipt.positionBasis === 'owner-attested-broker-unavailable' ? 'owner-attested, broker unavailable' : null
  const seal = receipt.sealMode === 'broker-listed' ? 'every fill the broker still listed was recorded as erased' : receipt.sealMode === 'owner-attested-broker-unavailable' ? 'owner-attested, broker unavailable' : receipt.sealMode === 'owner-attested-fills-unavailable' ? 'owner-attested, the broker’s fills could not be listed' : 'not sealed'
  // ruling 3: whether the flat boundary is verified by the broker or rests on the owner's statement
  const boundary = !receipt.sealMode ? null : receipt.boundaryVerified !== true ? BOUNDARY_STATED : receipt.boundaryBasis === 'fresh-brokerState' ? 'verified by a fresh broker position read (no open position)' : 'verified by the broker (no open position read at the seal)'
  return <p className="ah-muted">Positions: {pos || 'not recorded'}. Seal: {seal}.{boundary ? <> Boundary: {boundary}.</> : null}{receipt.sealMode ? <> Fills from the reset’s own session{receipt.sealTradeDate ? ` (trade date ${receipt.sealTradeDate})` : ''} are not imported automatically — enter trades made after the reset in that session by hand.</> : null} Lab scope: histories, imported trades, ideas, groupings, notes, fees, the account list and account labels.</p>
}
// UX L-N3: the kept Shadow Ledger is named on every result, with its count (counts only)
function ShadowKept({ receipt }) {
  const sh = receipt && receipt.mode === 'all' && !CLOUD_RULES.shadow ? receipt.stores.find((x) => x.key === 'shadow') : null
  if (!sh) return null
  return <p className="ah-muted">Shadow Ledger: kept (pending the ruling){sh.before != null ? ` — ${plural(sh.before, 'event')}` : ''}.</p>
}

// props: mode 'device'|'all', idb, scope, cloud (eraser | null), onBegin(eraseId) (locks the cockpit), onClose(),
//        resumeId (an unfinished erase)
// ackGeneration: device mode opened because this device's copies predate a cloud reset (the lock screen) — a verified
// device erase records the device as clear for that generation
// onSwitchMode(mode): offered when the server cannot be reached (erase only this device instead — UX L3)
// opener: the element that opened the FIRST dialog (passed through a switch to device-only, so focus still returns to it)
// deviceNotes (Weekly Review V1 evidence protection): { summary: 'N daily notes, …' | null, download: () => { ok, name } | { ok:false, error } }
// — the records kept ONLY on this device that this erase also removes (daily notes, discipline, readiness observations,
// trade plans, guard rules, adopted findings, the limit history). They are in no cloud backup: the dialog names them and
// offers their own file before anything is erased (optional — the erase itself is unchanged).
export function EraseDialog({ mode, idb, scope, cloud, onBegin, onClose, resumeId = null, now, ackGeneration = null, onSwitchMode = null, opener: openerProp = null, deviceNotes = null }) {
  const [inv, setInv] = useState(null) // inventory result
  const [invErr, setInvErr] = useState('')
  const [includeLegacy, setIncludeLegacy] = useState(false)
  const [typed, setTyped] = useState('')
  const [phase, setPhase] = useState('inventory') // inventory | running | result
  const [stage, setStage] = useState('')
  const [result, setResult] = useState(null) // { receipt } | { error, stage }
  const [notice, setNotice] = useState(null) // 'changed' | 'uncounted' | 'retry'
  const [ran, setRan] = useState(false) // this dialog already ran an erase (the cockpit is locked from then on)
  const [password, setPassword] = useState('') // 'all' only: re-authentication for the server (never stored)
  const [refused, setRefused] = useState(null) // a server refusal code (nothing was deleted)
  const [pwError, setPwError] = useState(null) // 'bad-password' | 'reauth-required' — shown AT the password field (UX M1)
  const [flat, setFlat] = useState(false) // F-M2: the owner states no position is open (at the reset)
  const [attestSeal, setAttestSeal] = useState(false) // fin M2b: the SEPARATE statement at seal time (broker unavailable)
  const [prevInv, setPrevInv] = useState(null) // the counts shown before a refused run ("was X -> now Y", UX M3)
  const [serverTargets, setServerTargets] = useState(null) // the server's own targets from a targets-mismatch refusal
  const [retryId, setRetryId] = useState(null) // F-L4: a retry re-uses the reset's own request id (never a NEW reset)
  // §25 the REQUIRED backup: null | { phase: 'preparing' | 'saved' | 'checking' | 'verified', sha256, counts, text, name } | { phase: 'error', reason }
  const [backup, setBackup] = useState(null)
  const [notesMsg, setNotesMsg] = useState(null) // { ok, text } — the device-only records file (optional, before the erase)
  const backupFileRef = useRef(null)
  const needsPassword = mode === 'all' && Boolean(cloud && cloud.canReauthenticate)
  const pwRef = useRef(null)
  const headRef = useRef(null)
  const dlgRef = useRef(null)
  const phrase = confirmPhrase(mode)

  const load = async ({ refocus = false } = {}) => {
    setInv(null); setInvErr('')
    // fin M2a: a fresh broker position read BEFORE the preview, so a reachable broker is never shown as "unavailable" —
    // §25: only while broker import is ON (with import off the preview says so and the broker is never asked)
    try {
      let next = await inventory({ idb, scope, cloud, mode })
      if (mode === 'all' && next && next.reset && next.reset.generation != null && !next.reset.importOff && cloud && typeof cloud.refreshBroker === 'function') {
        await cloud.refreshBroker()
        next = await inventory({ idb, scope, cloud, mode })
      }
      setInv(next)
    } catch { setInvErr('The stores could not be counted. Nothing has been changed.') }
    // UX L-N2: "Count again" removes the button that had focus — focus goes back to the dialog heading
    if (refocus) setTimeout(() => headRef.current?.focus(), 0)
  }
  useEffect(() => { load() }, [mode]) // eslint-disable-line react-hooks/exhaustive-deps
  // focus: the password field after a password problem (UX M1), else the heading
  useEffect(() => { if (phase === 'inventory' && pwError && pwRef.current) pwRef.current.focus(); else headRef.current?.focus() }, [phase, pwError])
  // focus returns to whatever opened the dialog (read during the first render, before the heading takes focus)
  const [opener] = useState(() => openerProp || (typeof document !== 'undefined' ? document.activeElement : null))
  useEffect(() => () => { try { if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus() } catch { /* gone */ } }, [opener])
  // Escape = Cancel, but only BEFORE anything ran: the result screen is the only place the per-store outcome is shown
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && phase === 'inventory' && !ran) { e.preventDefault(); onClose() }
      if (e.key === 'Tab' && dlgRef.current) { // keep keyboard focus inside the dialog
        const f = [...dlgRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), summary, [tabindex="0"]')]
        if (!f.length) return
        const first = f[0], last = f[f.length - 1]
        const a = document.activeElement
        // Shift+Tab from the (programmatically focused) heading also wraps to the last control (UX L4)
        if (e.shiftKey && (a === first || a === headRef.current || !dlgRef.current.contains(a))) { e.preventDefault(); last.focus() }
        else if (!e.shiftKey && (document.activeElement === last || !dlgRef.current.contains(document.activeElement))) { e.preventDefault(); first.focus() }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [phase, onClose, ran])
  // closing the tab mid-run: the browser asks first (the erase is resumable, but say so)
  useEffect(() => {
    if (phase !== 'running') return undefined
    const warn = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [phase])

  const keys = targetedStores(mode, { includeLegacy })
  const legacyPresent = inv && inv['lab-legacy'] && inv['lab-legacy'].count > 0
  const blockedKeys = inv ? keys.filter((k) => planFor(k, inv[k]) === 'blocked') : []
  // ruling E: opened from the "device predates the reset" lock — ONE click (no phrase), but only after a FRESH read of the
  // server reset (finished, the generation this device clears for) as the signed-in owner
  const oneClick = mode === 'device' && ackGeneration != null
  const matches = oneClick || confirmMatches(mode, typed)
  // §25: the server's broker-import policy — off = no broker read, no position statements, one run, NOT broker-verified
  const importOff = mode === 'all' && Boolean(inv && inv.reset && inv.reset.importOff)
  // ruling H/I: the server's position read (meta/brokerState, from the credentialed accountSnapshot)
  const brokerSays = mode === 'all' && inv && inv.reset && !importOff ? inv.reset.broker || 'unknown' : null
  const sealingNow = mode === 'all' && Boolean(inv && inv.reset && inv.reset.state === 'sealing')
  // the reset-time statement is not asked when only the SEAL is left (the claim is already made), nor with import off
  const needAttest = mode === 'all' && !importOff && brokerSays !== 'flat' && !sealingNow
  // sec MEDIUM-1: the broker's positions read flat but its FILLS could not be listed -> the poll can never seal
  const fillsUnavailable = sealingNow && inv && inv.reset && inv.reset.sealBlocked === 'fills-unavailable'
  const offerSealAttest = sealingNow && !importOff && (brokerSays !== 'flat' || fillsUnavailable)
  const brokerOpen = brokerSays === 'open'
  const serverDown = mode === 'all' && Boolean(inv) && Boolean(inv.reset) && inv.reset.generation == null
  // security N1: the server's preview targets must be exactly what this build shows as erased
  const targetsMismatch = mode === 'all' && Boolean(inv) && Boolean(inv.reset) && inv.reset.generation != null && !sameTargets(inv.reset.targets, cloudTargets(keys))
  // §25: the backup counts must equal what the summary shows NOW (a recount that changed anything voids the backup)
  const previewCounts = inv ? { fills: inv.fills && inv.fills.count, journal: inv.journal && inv.journal.count, shadow: inv.shadow && inv.shadow.count } : null
  const needBackup = mode === 'all' && !oneClick && !sealingNow
  const backupOk = !needBackup || Boolean(backup && backup.phase === 'verified' && backupMatchesPreview(backup.counts, previewCounts))
  const canRun = Boolean(inv) && matches && phase === 'inventory' && !serverDown && !targetsMismatch && !brokerOpen && (!needsPassword || password.length > 0) && (!needAttest || flat) && backupOk

  // §25 backup step 1: build + verify + hash the export, check it against the summary, save exactly those bytes
  const makeBackup = async () => {
    if (!cloud || !cloud.canBackup || !inv) { setBackup({ phase: 'error', reason: 'read-failed' }); return }
    setBackup({ phase: 'preparing' })
    // fin MEDIUM: the server's content fingerprint FIRST, then the read — the reset is refused if anything changes after it
    const fp = typeof cloud.backupBegin === 'function' ? await cloud.backupBegin() : null
    if (!fp) { setBackup({ phase: 'error', reason: 'read-failed' }); return }
    let b
    try { b = await prepareResetBackup({ readAll: () => cloud.readAllForExport(), now: now ? () => new Date(now()) : undefined, commit: APP_COMMIT }) } catch { b = { ok: false, reason: 'serialize-failed' } }
    if (!b.ok) { setBackup({ phase: 'error', reason: b.reason }); return }
    if (!backupMatchesPreview(b.counts, previewCounts)) { setBackup({ phase: 'error', reason: 'preview-mismatch' }); return }
    const name = exportFilename(b.exportedAt)
    downloadText(b.text, name)
    setBackup({ phase: 'saved', sha256: b.sha256, counts: b.counts, name, fingerprint: fp.fingerprint })
    setTimeout(() => backupFileRef.current?.focus(), 0) // UX L2: the next step
  }
  // step 2: the owner picks the SAVED file; it must hash to the same SHA-256 and hold the same counts
  const checkBackupFile = async (file) => {
    if (!backup || !backup.sha256) return
    const keep = { sha256: backup.sha256, counts: backup.counts, name: backup.name, fingerprint: backup.fingerprint }
    setBackup({ ...keep, phase: 'checking' })
    const v = await verifySavedBackup(file, keep)
    setBackup(v.ok ? { ...keep, phase: 'verified' } : { ...keep, phase: 'saved', fileError: v.reason })
  }

  const run = async (e) => {
    e && e.preventDefault()
    if (!canRun) return
    if (oneClick) {
      // ruling E: the device verifies the server generation itself, right now, before clearing anything
      let m = null
      try { m = cloud && typeof cloud.readMeta === 'function' ? await cloud.readMeta() : null } catch { m = null }
      if (!m || m.state !== 'done' || m.generation !== ackGeneration) { setRefused('generation-unverified'); return }
    }
    const prior = await readTombstone(idb, scope)
    // resume: the local unfinished erase, else an unfinished SERVER reset (run.js picks its request id), else new
    const serverUnfinished = mode === 'all' && inv && inv.reset && inv.reset.requestId && ['running', 'failed', 'sealing'].includes(inv.reset.state)
    const eraseId = resumeId || retryId || (prior && prior.phase === 'erasing' ? prior.eraseId : (serverUnfinished ? null : newEraseId()))
    setPhase('running'); setStage(needsPassword ? 'Checking your password…' : 'Counting again…'); setNotice(null); setRefused(null); setPwError(null)
    if (needsPassword) {
      try { await cloud.reauthenticate(password) } catch {
        setPassword(''); setPwError('bad-password'); setPhase('inventory'); return
      }
    }
    setPassword('')
    // what the trader just confirmed (counts + a content-free fingerprint of each device store): the run refuses,
    // deleting nothing, if a store now holds more or different records
    // + the reset GENERATION shown (a reset made elsewhere since then refuses the run — never erases what was not seen)
    const expected = Object.fromEntries(Object.entries(inv || {}).map(([k, v]) => [k, k === 'reset' ? { generation: v && Number.isSafeInteger(v.generation) ? v.generation : null, targets: v && v.targets } : v ? { count: v.count, fingerprint: v.fingerprint } : { count: null }]))
    const res = await runErase({
      mode, includeLegacy, idb, scope, cloud, eraseId: eraseId || undefined, commit: APP_COMMIT, expected, now, ackGeneration, confirmFlat: needAttest && flat, attestSeal: offerSealAttest && attestSeal,
      backup: needBackup && backup && backup.phase === 'verified' ? { sha256: backup.sha256, fingerprint: backup.fingerprint, counts: backup.counts, verified: true } : undefined,
      // the cockpit locks only once the tombstone exists (a refused run never locks anything), then gets time to unmount
      onLocked: async (id) => { setRan(true); onBegin(id); setStage('Locking the cockpit in every tab…'); await new Promise((r) => setTimeout(r, 50)) },
      onProgress: (s, d) => setStage(s === 'server' ? 'The server is erasing your cloud records and reading them back…' : s === 'seal' ? 'Finishing the reset (the cockpit asks the broker for its fills and records them so they are never imported again)…' : s === 'device' ? 'Erasing this device’s Lab histories…' : s === 'cloud' ? `Erasing cloud records${d ? ` (${String(d).replace(/^[a-z]+:/, '')})` : ''}…` : s === 'verify' ? 'Reading every store back…' : s === 'inventory' ? 'Counting again…' : s === 'receipt' ? 'Writing the receipt…' : s === 'tombstone' ? 'Recording the erase…' : 'Working…'),
    })
    if (!res.ok && (res.reason === 'changed' || res.reason === 'uncounted' || res.reason === 'stale-preview' || res.reason === 'targets-mismatch')) { setPrevInv(inv); setInv(res.inventory || inv); setNotice(res.reason); setTyped(''); setBackup(null); setPhase('inventory'); return }
    // the server said no BEFORE deleting anything: back to the confirmation with the reason (nothing locked)
    if (!res.ok && res.stage === 'server') {
      if (res.inventory) setInv(res.inventory)
      if (res.reason === 'reauth-required') setPwError('reauth-required'); else setRefused(res.reason)
      setServerTargets(res.reason === 'targets-mismatch' ? res.serverTargets || null : null)
      if (res.reason === 'open-position') setFlat(false) // the statement was wrong: it must be made again (UX)
      if (res.reason === 'backup-mismatch' || res.reason === 'backup-required' || res.reason === 'bad-backup' || res.reason === 'backup-stale') setBackup(null) // §25: make it again
      setPhase('inventory'); return
    }
    setResult(res.ok ? { receipt: res.receipt, warning: res.warning || null, legacyKept: Boolean(legacyPresent && !includeLegacy) } : { error: res.reason, stage: res.stage })
    setPhase('result')
  }
  // Retry = back to fresh counts (what is LEFT), then the same confirmation: anything added meanwhile is shown first
  const [lastResult, setLastResult] = useState(null) // the result Retry left, so the trader can go back to it
  const retry = () => {
    // F-L4: the same request id — a finished server reset answers idempotently (only this device is retried), an
    // unfinished one resumes; a retry never starts a NEW reset silently
    if (result && result.receipt && result.receipt.mode === 'all') setRetryId(result.receipt.eraseId)
    setLastResult(result); setResult(null); setNotice('retry'); setPrevInv(null); setPhase('inventory'); load()
  }
  const backToResult = () => { setResult(lastResult); setLastResult(null); setNotice(null); setPhase('result') }

  const resuming = Boolean(resumeId)
  const title = mode === 'all' ? 'Erase my trading data' : 'Erase this device’s Lab histories'
  return (
    <div className="erase-backdrop">
      <div className="erase-dialog panel" role="dialog" aria-modal="true" aria-labelledby="erase-dlg-h" aria-describedby="erase-dlg-desc" ref={dlgRef}>
        <h2 id="erase-dlg-h" ref={headRef} tabIndex={-1}>{title}</h2>
        {phase === 'inventory' ? (
          <>
            {notice === 'changed' ? <p className="ah-bad" role="alert">Something was added since you looked, so nothing was erased. The changed counts are marked below. Type the phrase{needsPassword ? ' and your password' : ''} again.</p> : null}
            {notice === 'stale-preview' ? <p className="ah-bad" role="alert">Your data was reset or changed from another tab or device since you looked. Nothing was erased. Check the counts below and type the phrase{needsPassword ? ' and your password' : ''} again.</p> : null}
            {notice === 'uncounted' ? <p className="ah-bad" role="alert">Some stores could not be counted when you looked, so nothing was erased. Check the counts now shown and type the phrase again.</p> : null}
            {notice === 'retry' ? <p className="erase-warn" role="status">The counts below are what is left now. Press “{sealingNow ? 'Finish the reset' : 'Erase permanently'}” to {sealingNow ? 'finish it' : 'try again'}.</p> : null}
            {resuming ? <p className="erase-warn" role="note">Resuming an unfinished erase — some records may already be gone; the counts below are what is left.</p> : null}
            {refused ? <p className="ah-bad" role="alert">{(SERVER_REFUSED[refused] || 'The server refused the reset.') + ' Nothing was erased.'}</p> : null}
            {mode === 'all' && inv && inv.reset && (inv.reset.state === 'running' || inv.reset.state === 'failed') ? <p className="erase-warn" role="note">A reset of your cloud records did not finish. Erasing now continues it.</p> : null}
            {sealingNow ? <p className="erase-warn" role="note">Your cloud records were already erased and read back empty, but the reset is <b>not sealed</b> yet (to finish it, the cockpit asks the broker for its fills and records them so they are never imported again). <b>Do not trade until the reset is sealed.</b> Finishing erases no record again.</p> : null}
            {targetsMismatch || notice === 'targets-mismatch' || serverTargets ? <p className="ah-bad" role="alert">The server and this cockpit build disagree about what a reset erases (server: {names(serverTargets || (inv && inv.reset && inv.reset.targets))}; this build: {names(cloudTargets(keys))}). Nothing can be erased until they match — reload the cockpit.</p> : null}
            {brokerOpen ? <p className="ah-bad" role="alert">The broker shows an OPEN position. Close every position, then use “Count again”. Nothing can be erased while a position is open.</p> : null}
            {serverDown ? (
              <div className="ah-bad" role="alert"><p>The server could not be reached, so your cloud records cannot be counted or erased now. Nothing will be deleted.</p>
                <div className="ah-actions"><button type="button" onClick={() => load({ refocus: true })}>Count again</button>{onSwitchMode ? <button type="button" onClick={() => onSwitchMode('device', opener)}>Erase only this device’s Lab histories instead…</button> : <span> To clear only this browser, use “Erase this device’s Lab histories”.</span>}</div></div>
            ) : null}
            <p id="erase-dlg-desc">Permanent.{' '}{mode === 'all' ? <>A verified backup of your cloud records is required first (it stays on your computer — the app keeps no copy).{' '}</> : <>Nothing is archived and no backup is made.{' '}</>}{' '}Your Lab histories and trade screenshots on this device are not in {mode === 'all' ? 'that' : 'any'} backup — to keep them, first use More → Accounts &amp; backup → Download all histories (it includes the screenshots).{' '}
              {mode === 'all'
                ? <>Erased: your Lab histories on this browser and, by the server, {list(cloudErasable())}.{cloudProtected().includes('shadow') ? <> Not erased: {SHADOW_KEPT}.</> : null} Other devices keep their own Lab copies until they next open the cockpit (they then lock and ask to clear them). Downloaded files and offline backups are not touched.</>
                : <>Only this browser on this device is touched — your cloud Journal, Shadow Ledger (paper trades included) and saved fills are kept.</>}
              {' '}The Lab’s account list and the account labels you typed are erased with the Lab histories.
            </p>
            <p className="erase-kept"><b>Kept:</b> sign-in, settings, trading rules, indicators, broker accounts{mode === 'device' ? ', every cloud record' : cloudProtected().includes('shadow') ? ', Shadow Ledger and its paper trades (pending the ruling)' : ''}. <b>Not reached:</b> other devices, downloaded files, F: drive backups.</p>
            {!inv && !invErr ? <p className="ah-muted" role="status">Counting what is stored…</p> : null}
            {invErr ? <p className="ah-bad" role="alert">{invErr} <button type="button" onClick={load}>Try again</button></p> : null}
            {inv ? (
              <table className="erase-table" role="table">
                <caption className="sr-only">What is stored now and what this erase does with it</caption>
                <thead><tr role="row"><th scope="col" role="columnheader">Store</th><th scope="col" role="columnheader">Where</th><th scope="col" role="columnheader">Now</th><th scope="col" role="columnheader">This erase</th></tr></thead>
                <tbody>
                  {STORES.filter((s) => s.key !== 'lab-legacy' || legacyPresent).filter((s) => mode === 'all' || s.where === 'device').map((s) => (
                    <tr key={s.key} role="row" className={planText(s.key, inv[s.key], mode, includeLegacy).startsWith('Cannot') ? 'erase-row--blocked' : ''}>
                      <th scope="row" role="rowheader">{s.label}</th>
                      <td role="cell" data-label="Where">{s.where === 'device' ? 'This device' : 'Cloud'}</td>
                      <td role="cell" data-label="Now">{prevInv && prevInv[s.key] && inv[s.key] && prevInv[s.key].count != null && inv[s.key].count !== prevInv[s.key].count ? <b>was {countText(prevInv[s.key], s.key)} → now </b> : null}{countText(inv[s.key], s.key)}{s.key === 'lab-histories' && inv[s.key] && inv[s.key].count ? ` · ${plural(inv[s.key].histories || 0, 'history', 'histories')}, ${plural(inv[s.key].trips || 0, 'trade')}` : ''}</td>
                      <td role="cell" data-label="This erase">{planText(s.key, inv[s.key], mode, includeLegacy)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            {legacyPresent ? (
              <label className="erase-check"><input type="checkbox" checked={includeLegacy} onChange={(e) => { setIncludeLegacy(e.target.checked); setTyped('') }} /> Also erase the older unlinked Lab copy on this browser. It is not tied to any sign-in: tick only if it is yours.</label>
            ) : null}
            {blockedKeys.length ? (
              <p className="erase-warn" role="note"><b>Not everything can be erased from the app.</b> {blockedKeys.map(storeName).join('; ')} — the database rules do not allow the app to delete {blockedKeys.length === 1 ? 'it' : 'them'}, so {blockedKeys.length === 1 ? 'it stays' : 'they stay'} and the result will say “not complete”. Only you can delete {blockedKeys.length === 1 ? 'it' : 'them'}, in the Firebase console.</p>
            ) : null}
            <details className="erase-more">
              <summary>Kept, and out of the app’s reach</summary>
              <p><b>Always kept:</b></p><ul>{PRESERVED.map((t) => <li key={t}>{t}</li>)}</ul>
              <p><b>The app cannot erase:</b></p><ul>{OUT_OF_REACH.map((t) => <li key={t}>{t}</li>)}</ul>
              {mode === 'all' ? <p>{OTHER_DEVICES} {importOff ? IMPORT_OFF_AFTER : FILLS_RETURN}</p> : null}
              {mode === 'device' ? <p>Session Check entries are never stored; they are cleared when this tab reloads.</p> : <p>Session Check entries are never stored; every cockpit tab is locked and must be reloaded.</p>}
            </details>
            {importOff ? <p className="erase-warn" role="note"><b>Broker import is off.</b> The reset makes no broker check and finishes in one step. Its result is <b>NOT BROKER VERIFIED</b>: nothing is ever imported from your broker. After it, enter your trades in the Journal yourself — syncing a Performance CSV to the Journal stays off after a reset.</p> : null}
            {needBackup && inv && !serverDown ? (
              <section className="erase-backup" aria-labelledby="erase-backup-h">
                <h3 id="erase-backup-h">1 · Back up first (required)</h3>
                <p className="ah-muted">The backup holds every cloud record shown above: Journal, saved fills and the Shadow Ledger. It is checked against these counts, saved to your computer, and then you choose the saved file so the cockpit can check that it is complete before anything is erased.</p>
                <div className="ah-actions">
                  <button type="button" onClick={makeBackup} disabled={!inv || (backup && (backup.phase === 'preparing' || backup.phase === 'checking'))}>{backup && backup.phase === 'preparing' ? 'Preparing the backup…' : backup && backup.sha256 ? 'Download the backup again' : 'Download the backup'}</button>
                </div>
                {backup && backup.phase === 'error' ? <p className="ah-bad" role="alert">{BACKUP_REASON_TEXT[backup.reason] || 'The backup could not be made. Nothing was erased.'}</p> : null}
                {backup && backup.sha256 ? (
                  <>
                    <label htmlFor="erase-backup-file">2 · Choose the saved file <span className="erase-phrase">{backup.name}</span> to check it</label>
                    <input id="erase-backup-file" ref={backupFileRef} type="file" accept="application/json,.json" onChange={(e) => { const f = e.target.files && e.target.files[0]; checkBackupFile(f); e.target.value = '' }} disabled={backup.phase === 'checking'} aria-describedby="erase-backup-state" />
                    <span id="erase-backup-state" className={backup.phase === 'verified' ? 'erase-ok' : backup.fileError ? 'erase-field-err' : 'ah-muted'} role="status" aria-live="polite">
                      {backup.phase === 'saved' && !backup.fileError ? `Saved as ${backup.name}. Now choose that file here to check it.` : backup.phase === 'checking' ? 'Checking the file…' : backup.phase === 'verified' && backupOk ? `Backup verified — SHA-256 ${backup.sha256.slice(0, 12)}…, ${plural(backup.counts.journal, 'journal entry', 'journal entries')}, ${plural(backup.counts.fills, 'fill')}, ${plural(backup.counts.shadow, 'Shadow Ledger event')}.` : backup.phase === 'verified' ? BACKUP_REASON_TEXT['summary-changed'] : backup.fileError ? BACKUP_REASON_TEXT[backup.fileError] : 'Not checked yet — the erase stays disabled until the saved file is checked.'}
                    </span>
                  </>
                ) : null}
              </section>
            ) : null}
            {deviceNotes && deviceNotes.summary && !oneClick ? (
              <section className="erase-backup" aria-labelledby="erase-notes-h" data-testid="erase-notes">
                <h3 id="erase-notes-h">Kept only on this device — erased too</h3>
                <p className="ah-muted">{deviceNotes.summary}. These are in no cloud backup. To keep them, download their file first; it restores under More › Accounts &amp; backup › Daily notes &amp; discipline.</p>
                <div className="ah-actions">
                  <button type="button" onClick={() => { const r = deviceNotes.download(); setNotesMsg(r && r.ok ? { ok: !(r.unread && r.unread.length), text: `${r.unread && r.unread.length ? `The ${r.unread.join(', ')} on this device could not be read and ${r.unread.length === 1 ? 'is' : 'are'} NOT in this file. ` : ''}Download started: ${r.name}. Check that it arrived in your downloads folder before you erase.` } : { ok: false, text: `No file downloaded: ${(r && r.error) || 'the file could not be made'}.` }) }}>Download the daily notes &amp; discipline file</button>
                </div>
                <p className={notesMsg ? (notesMsg.ok ? 'erase-ok' : 'ah-bad') : 'ah-muted'} role="status" aria-live="polite" data-testid="erase-notes-state">{notesMsg ? notesMsg.text : 'Optional — the erase does not wait for it.'}</p>
              </section>
            ) : null}
            <form onSubmit={run} className="erase-confirm">
              {oneClick ? <p className="erase-warn" role="note">Your cloud records were already reset (reset {ackGeneration}). This clears only this browser’s Lab copies; the cockpit first confirms the finished reset with the server.</p> : (
                <>
                  <label htmlFor="erase-phrase">To erase permanently, type <b className="erase-phrase">{phrase}</b></label>
                  <input id="erase-phrase" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={!inv} aria-describedby="erase-phrase-note erase-phrase-state" />
                </>
              )}
              {needsPassword ? (
                <>
                  <label htmlFor="erase-password">Your cockpit password (the server needs a fresh sign-in to erase cloud records)</label>
                  <input id="erase-password" ref={pwRef} type="password" value={password} onChange={(e) => { setPassword(e.target.value); if (pwError) setPwError(null) }} autoComplete="current-password" disabled={!inv}
                    aria-invalid={pwError ? 'true' : undefined} aria-describedby={pwError ? 'erase-password-err' : undefined} />
                  {pwError ? <span id="erase-password-err" className="erase-field-err" role="alert">{pwError === 'bad-password' ? 'That password was not accepted. Nothing was erased — enter it again.' : 'The server needs a sign-in from the last 5 minutes: enter your password again. Nothing was erased.'}</span> : null}
                </>
              ) : null}
              {needAttest && !brokerOpen ? (
                <label className="erase-check"><input type="checkbox" checked={flat} onChange={(e) => setFlat(e.target.checked)} disabled={!inv} /> The broker’s positions cannot be read right now. I attest that I have no open position in any account. (Recorded as “owner-attested, broker unavailable” on the receipt and the reset record; asked again on a resume.)</label>
              ) : mode === 'all' && brokerSays === 'flat' ? <p className="ah-muted">The broker reports no open position (read just now by the cockpit; checked again by the server).</p> : null}
              {offerSealAttest ? (
                <label className="erase-check"><input type="checkbox" checked={attestSeal} onChange={(e) => setAttestSeal(e.target.checked)} disabled={!inv} /> To SEAL the reset without the broker: {fillsUnavailable ? 'the broker’s positions can be read but its fills cannot be listed right now' : 'the broker cannot be read right now'}, and I attest — now, separately — that I have no open position in any account. (Recorded as “owner-attested, {fillsUnavailable ? 'fills unavailable' : 'broker unavailable'}”; the reset then rests on this statement and is not shown as verified; fills of the reset session are not imported automatically.)</label>
              ) : null}
              {oneClick ? null : <span id="erase-phrase-note" className="ah-muted">{sealingNow ? 'This phrase is your final authorisation: finishing starts as soon as you press the button.' : 'This phrase is your final authorisation: the erase starts as soon as you press the button.'} Every cockpit tab is locked while it runs.</span>}
              {oneClick ? null : <span id="erase-phrase-state" className="ah-muted" aria-live="polite">{!inv ? '' : !matches ? 'Type the phrase exactly, in capitals.' : serverDown ? 'Phrase matches — but the server cannot be reached.' : needsPassword && !password ? 'Phrase matches — enter your password to continue.' : brokerOpen ? 'Phrase matches — but a position is open.' : needAttest && !flat ? 'Phrase matches — confirm you have no open position to continue.' : !backupOk ? 'Phrase matches — make and check the backup first.' : 'Phrase matches — the button is now active.'}</span>}
              <div className="ah-actions">
                <button type="submit" className="erase-btn erase-btn--all" disabled={!canRun}>{oneClick ? 'Clear this device’s Lab copies' : sealingNow ? 'Finish the reset' : 'Erase permanently'}</button>
                {!ran ? <button type="button" onClick={onClose}>Cancel</button> : (
                  <>
                    {lastResult ? <button type="button" onClick={backToResult}>Back to the result</button> : null}
                    <button type="button" className="primary" onClick={() => window.location.reload()}>Reload the cockpit</button>
                  </>
                )}
              </div>
            </form>
          </>
        ) : null}
        {phase === 'running' ? <p role="status" aria-live="polite">{stage} Do not close this tab.</p> : null}
        {phase === 'result' && result ? (
          result.receipt ? (
            <>
              <p role="alert" className={result.receipt.complete && !boundaryUnverified(result.receipt) && !receiptAwaitingSeal(result.receipt) ? 'erase-ok' : 'erase-warn'}><b>{headline(result.receipt)}</b></p>
              <ResultTable receipt={result.receipt} />
              <ShadowKept receipt={result.receipt} />
              <ReceiptBasis receipt={result.receipt} />
              {mode === 'all' ? <p className="ah-muted">{result.receipt.crossDevice === 'recorded' ? OTHER_DEVICES : OTHER_DEVICES_UNKNOWN}</p> : null}
              {mode === 'all' ? <p className="ah-muted">{fillsAfter(result.receipt)}</p> : null}
              {result.legacyKept ? <p className="ah-muted">The older unlinked Lab copy on this browser was kept (not ticked); after reloading, the Lab may offer to import it again — decline if you want to stay clean.</p> : null}
              {result.warning ? <p className="erase-warn" role="note">The receipt could not be recorded on this device, so other cockpit tabs stay locked as “did not finish”. Reload them, then use “Resume the erase…”; erasing again is safe.</p> : null}
              <div className="ah-actions">
                <button type="button" onClick={() => saveReceipt(result.receipt)}>Download receipt (counts only, no trades)</button>
                {!result.receipt.complete && result.receipt.stores.some((s) => s.targeted && (s.status === 'not-empty' || s.status === 'unverified')) ? <button type="button" className="erase-btn" onClick={retry}>{receiptAwaitingSeal(result.receipt) ? 'Finish the reset…' : 'Retry the erase…'}</button> : null}
                <button type="button" className="primary" onClick={() => window.location.reload()}>Reload the cockpit</button>
              </div>
            </>
          ) : (
            <>
              <p role="alert" className="erase-warn"><b>The erase did not run to the end ({result.error === 'storage-unavailable' ? 'this browser’s storage could not be used' : result.error === 'not-signed-in' ? 'you are not signed in' : result.error === 'server-unreachable' ? 'the server did not answer — it may have started' : 'it was interrupted'}).</b>{' '}
                {result.stage === 'interrupted' ? 'Some records may already be gone. Retry to finish — erasing again is safe.' : 'Nothing was deleted.'}</p>
              <div className="ah-actions">
                {result.stage === 'interrupted' ? <button type="button" className="erase-btn" onClick={retry}>Retry the erase…</button> : null}
                {ran ? <button type="button" className="primary" onClick={() => window.location.reload()}>Reload the cockpit</button> : <button type="button" onClick={onClose}>Close</button>}
              </div>
            </>
          )
        ) : null}
      </div>
    </div>
  )
}

// The screen a LOCKED tab shows: another tab's erase, this tab's erase after its dialog closed, or an unfinished erase.
// The title comes from the tombstone's receipt — "was erased" only when every targeted store was read back empty.
// reason (guard.js): 'erased-here' | 'erased-elsewhere' | 'unfinished' | 'reset-elsewhere' | 'reset-running' |
// 'device-predates-reset'. onClearDevice: opens the device erase for a device whose copies predate a cloud reset.
// onDownloadBackup: () => Promise<{ ok, name } | { ok: false, message }> — this device's Lab histories as one file (UX M2)
// sealing + onFinishSeal (H1): the cloud records are erased but the reset is not sealed — any tab can finish it
export function EraseLock({ reason, receipt: anyReceipt = null, eraseId = null, onResume, onClearDevice = null, onDownloadBackup = null, sealing = false, onFinishSeal = null }) {
  // only THIS erase's receipt: an older finished erase's receipt is never shown while a newer one runs (re-review M)
  const receipt = anyReceipt && (!eraseId || anyReceipt.eraseId === eraseId) ? anyReceipt : null
  const ref = useRef(null)
  useEffect(() => { ref.current?.focus() }, [])
  const here = reason === 'erased-here'
  const [backup, setBackup] = useState(null) // null | 'working' | { ok, name } | { ok: false, message }
  const [finish, setFinish] = useState(null) // null | 'working' | { done, why }
  const awaitingSeal = Boolean(anyReceipt && anyReceipt.stores && anyReceipt.stores.some((x) => x.reason === 'awaiting-seal'))
  const finishBlock = ERASE_UI && (sealing || awaitingSeal) && onFinishSeal ? (
    <div className="erase-finish">
      <p role="status">{finish === 'working' ? 'Finishing the reset (the cockpit asks the broker for its fills and records them so they are never imported again)…' : finish && finish.done ? 'The reset is sealed. Reload to continue with a clean cockpit.' : finish ? `The broker could not seal it${finish.why ? ` (${finish.why === 'open-position' ? 'a position is open — close it first' : finish.why === 'positions-unknown' ? 'its positions could not be read' : finish.why === 'fills-unavailable' ? 'its fills could not be listed' : finish.why === 'fills-listed' ? 'its fills were listed but the seal did not complete — try again' : finish.why === 'not-empty' ? 'new records appeared in an erased store — continue the reset' : finish.why})` : ''}. Use “Continue the reset…” to give the separate statement instead.` : ''}</p>
      <div className="ah-actions">
        <button type="button" className="erase-btn" aria-disabled={finish === 'working' ? 'true' : undefined} onClick={async () => {
          if (finish === 'working') return
          setFinish('working'); let r; try { r = await onFinishSeal() } catch { r = { done: false, why: null } } setFinish(r || { done: false })
        }}>Finish the reset</button>
      </div>
    </div>
  ) : null
  if (reason === 'reset-elsewhere' || reason === 'reset-running' || reason === 'device-predates-reset') {
    const t = reason === 'reset-running' && sealing
      ? 'Your cloud records were erased — the reset is waiting for its seal'
      : reason === 'reset-running'
      ? 'A reset of your trading data is running or did not finish'
      : reason === 'reset-elsewhere'
        ? 'Your trading data was reset from another tab or device'
        : 'This device still holds Lab copies from before a reset'
    return (
      <section className="panel erase-lock" aria-labelledby="erase-lock-h">
        <h2 id="erase-lock-h" ref={ref} tabIndex={-1}>{t}</h2>
        <div role="alert">
          {!ERASE_UI
            // a default build carries no erase / reset workflow: the lock only protects (nothing is written while it shows)
            ? (reason === 'reset-elsewhere'
              ? <p>This tab was opened before the reset and still shows old data, so it is locked and cannot save anything. Reload it.</p>
              : reason === 'device-predates-reset'
                ? <p>Your cloud records were reset, but this browser still has Lab histories from before. This version of the cockpit cannot clear them, so it stays locked and nothing from them is sent to the cloud. Download a backup if you might want them.</p>
                : <p>A reset of your trading data is not finished. This version of the cockpit cannot continue it, so it stays locked and nothing old is written back. Do not trade from this screen.</p>)
            : reason === 'reset-running' && sealing
            ? <p><b>Do not trade until the reset is sealed.</b> The cloud records were erased and read back empty, but the reset is not sealed: the cockpit stays locked until it is (nothing is written meanwhile; an open position keeps it waiting, by design). “Finish the reset” asks the broker for its fills now and records them so they are never imported again; if the broker cannot be read, “Continue the reset…” asks for your password, the phrase and a separate statement.</p>
            : reason === 'reset-running'
            ? <p>The cockpit stays locked until the reset is finished, so that nothing old is written back. Finish it from the tab where it started, or continue it here (your password and the phrase are asked again).</p>
            : reason === 'reset-elsewhere'
              ? <p>This tab was opened before the reset and still shows old data, so it is locked and cannot save anything. Reload it.</p>
              : <><p>Your cloud records were reset, but this browser still has Lab histories from before. They are NOT erased automatically and nothing from them can be sent to the cloud. Clear them here to continue — files you downloaded and offline backups are not touched.</p>
                <p><b>This browser may hold the only remaining copy of these histories.</b> Download a backup first if you might want them. Clearing is one click, after the cockpit confirms the finished reset with the server.</p></>}
        </div>
        {reason === 'reset-running' ? finishBlock : null}
        {/* UX L-N1: the outcome is a status OUTSIDE the alert, so it is announced on its own */}
        <p role="status">{backup && backup !== 'working' ? (backup.ok ? `Backup downloaded: ${backup.name}. ${chartsLine(backup.charts)} Check it arrived before clearing.` : `No backup downloaded: ${backup.message}.`) : ''}</p>
        {backup && backup !== 'working' && backup.ok && backup.charts && !backup.charts.complete ? <p role="alert" className="ah-bad">{chartsMissingLine(backup.charts)}</p> : null}
        <div className="ah-actions">
          {reason === 'device-predates-reset' && onDownloadBackup ? <button type="button" aria-disabled={backup === 'working' ? 'true' : undefined} onClick={async () => {
            if (backup === 'working') return // a repeat press while preparing is ignored; the button keeps focus (not disabled)
            setBackup('working'); let r; try { r = await onDownloadBackup() } catch { r = { ok: false, message: 'the histories could not be read' } } setBackup(r || { ok: false, message: 'the histories could not be read' })
          }}>{backup === 'working' ? 'Preparing the backup…' : 'Download this device’s Lab backup first'}</button> : null}
          {ERASE_UI && reason === 'device-predates-reset' && onClearDevice ? <button type="button" className="erase-btn" onClick={onClearDevice}>Clear this device’s Lab copies…</button> : null}
          {ERASE_UI && reason === 'reset-running' && onResume ? <button type="button" className="erase-btn" onClick={onResume}>Continue the reset…</button> : null}
          <button type="button" className="primary" onClick={() => window.location.reload()}>Reload</button>
        </div>
      </section>
    )
  }
  const sealPending = Boolean(receipt && receiptAwaitingSeal(receipt))
  const title = reason === 'unfinished'
    ? 'An erase of your trading data did not finish'
    : !receipt
      ? (here ? 'An erase is running in this tab' : 'An erase of your trading data is running in another tab or window')
      : sealPending
        ? 'Your cloud records were erased — the reset is waiting for its seal'
      : receipt.complete
        ? (receipt.mode === 'device' ? 'This device’s Lab histories were erased — read back empty' : boundaryUnverified(receipt) ? `Erased · ${receipt.boundaryBasis === 'import-off' ? NOT_BROKER_VERIFIED : BOUNDARY_STATED}` : `${cap(list(cloudErasable()))} and this device’s Lab histories were erased — every targeted store read back empty`)
        : 'An erase ran, but it is not complete'
  // a store erased and read back empty but awaiting the seal is not "not erased" (UX-M1)
  const left = receipt ? receipt.stores.filter((s) => s.targeted && s.status !== 'verified-empty' && s.reason !== 'awaiting-seal') : []
  return (
    <section className="panel erase-lock" aria-labelledby="erase-lock-h">
      <h2 id="erase-lock-h" ref={ref} tabIndex={-1}>{title}</h2>
      <div role="alert">
        {!ERASE_UI
          // a default build carries no erase / reset workflow: it shows the lock (and any receipt) but offers no step
          ? (receipt && receipt.complete
            ? <p>The erase ran. This tab still showed the old data, so it is locked and cannot save anything. Reload to continue.</p>
            : <p>An erase of your trading data is not finished. This version of the cockpit cannot continue it, so it stays locked and nothing old is written back. Do not trade from this screen.</p>)
          : reason === 'unfinished'
          ? <p>The cockpit stays locked until the erase is finished, so that no tab can save old trades back. Resume it here (or in the tab where it started).</p>
          : sealPending
            ? <p><b>Do not trade until the reset is sealed.</b> Use “Finish the reset” below.{here ? '' : ' This tab still showed the old data, so it is locked and cannot save anything.'}</p>
          : here
            ? <p>The erase {receipt ? 'ran' : 'is running'} in this tab.{receipt ? (receipt.complete ? ' Reload to continue with a clean cockpit.' : awaitingSeal ? ' Your cloud records were erased and read back empty, but the reset is not sealed yet — finish it below.' : ' To finish, reload and open More → Accounts & backup → Erase again — it continues the same reset.') : ' Wait for it to finish.'}</p>
            : <p>{receipt ? 'It ran in another tab or window.' : 'Wait for it to finish.'} This tab still showed the old data, so it is locked and cannot save anything.{receipt ? (receipt.complete ? ' Reload to continue with a clean cockpit.' : ' To finish, reload and open More → Accounts & backup → Erase again — it continues the same reset.') : ' Reload once it has finished.'}</p>}
        {left.length ? <p>Not erased: {left.map((s) => storeName(s.key)).join('; ')}.</p> : null}
      </div>
      {receipt ? <ResultTable receipt={receipt} /> : null}
      {receipt ? <ShadowKept receipt={receipt} /> : null}
      {receipt ? <ReceiptBasis receipt={receipt} /> : null}
      {finishBlock}
      <div className="ah-actions">
        {ERASE_UI && reason === 'unfinished' && onResume ? <button type="button" className="erase-btn" onClick={onResume}>Resume the erase…</button> : null}
        {receipt ? <button type="button" onClick={() => saveReceipt(receipt)}>Download receipt (counts only, no trades)</button> : null}
        <button type="button" className="primary" onClick={() => window.location.reload()}>Reload</button>
      </div>
    </section>
  )
}
