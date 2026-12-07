// Privacy boundary of the Trade Review Lab, checked statically over its WHOLE import graph:
//   - no Firebase / Firestore, no account API (Tradovate via Functions), no journal / Shadow Ledger store,
//   - no network primitives (fetch, XHR, beacons, sockets), no localStorage / sessionStorage; IndexedDB and a
//     BroadcastChannel (revision number only) ONLY in the owner-authorised device copy (2026-10-15),
//   - no third-party analytics,
//   - the cockpit mounts it with NO props (it cannot receive the journal, gates or sizing state).
// The runtime half (network spies around real UI workflows) lives in src/ui/review/TradeReviewLab.test.jsx.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ENTRIES = ['ui/review/TradeReviewLab.jsx', 'labPreview.jsx']
const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g

// Every relative import must resolve to a walked .js/.jsx file (or the CSS sheet); anything else — an
// extensionless or unknown target, a non-literal dynamic import() — is reported and fails the test, so no
// module can join the graph unseen.
function graph() {
  const seen = new Set()
  const bare = new Set()
  const unresolved = []
  const stack = ENTRIES.map((e) => path.join(SRC, e))
  while (stack.length) {
    const f = stack.pop()
    if (seen.has(f)) continue
    seen.add(f)
    const text = fs.readFileSync(f, 'utf8')
    const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    if (/\bimport\s*\(\s*[^'"\s]/.test(stripped) || /\brequire\s*\(/.test(stripped)) unresolved.push(`${f}: dynamic import/require`)
    for (const m of text.matchAll(IMPORT_RE)) {
      const spec = m[1] || m[2] || m[3]
      if (spec.startsWith('.')) {
        const target = path.resolve(path.dirname(f), spec)
        if (/\.(js|jsx)$/.test(target) && fs.existsSync(target)) stack.push(target)
        else if (!/\.css$/.test(target)) unresolved.push(`${f} -> ${spec}`)
      } else bare.add(spec)
    }
  }
  return { files: [...seen], bare: [...bare], unresolved }
}

const { files, bare, unresolved } = graph()
// the owner-authorised device copy (2026-10-15): IndexedDB + same-browser BroadcastChannel, these modules only
// + the trader's chart screenshots (owner directive 2026-11-20): their own device-local IndexedDB store, never uploaded
const DEVICE_COPY_FILES = ['review/localHistory.js', 'review/autosave.js', 'review/chartAttachmentStore.js']
const rel = (f) => path.relative(SRC, f).replace(/\\/g, '/')
// strip comments conservatively: whole-line // comments and /* */ blocks only — never text after '//' inside
// a string (a URL) — so stripping can only REMOVE comments, never hide code.
const code = (f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

describe('Trade Review Lab privacy boundary (static)', () => {
  it('the import graph covers the Lab and only these shared cockpit modules', () => {
    const shared = files.map(rel).filter((f) => !f.startsWith('review/') && !f.startsWith('ui/review/'))
    expect(shared.sort()).toEqual([
      'account/tradeCount.js', // etSessionDayKey (18:00 ET roll)
      'engine/config.js', // read by gates.js (SESSION_WINDOWS bounds) — nothing written
      'engine/gates.js', // etParts / SESSION_WINDOWS
      // Execution Intelligence V1 (Review › Execution): pure plan / R / management / insight engines — plans are passed in
      // by the app (device store in App.jsx); nothing here reads storage, the cloud or the network
      // Workflow Polish V1.1: pure — counts the trades Execution describes by the snapshot's own export-boundary statuses
      'execution/evidence.js',
      'execution/insights.js',
      'execution/management.js',
      'execution/rMultiple.js',
      'execution/tradePlan.js',
      'export/download.js', // Blob download of the review package
      'feed/vixCalendar.js', // dated holiday / early-close lists, read by session/marketCalendar.js — no fetch
      // Discipline Guard V1 (Review › Execution): pure rule / detection engines and their section — the rule versions are
      // passed in by the app (device store in App.jsx, guard/guardStore.js, NOT in this graph); no storage, cloud or network
      'guard/detect.js',
      // Trading Intelligence V1 (Review › Findings): a rule adopted from a finding is a new guard version — guardStore.js is
      // imported for its id / validation helpers only (pure; it reads no storage — the app's update function writes it)
      'guard/guardStore.js',
      'guard/pause.js', // imported by guardStore.js (pause validation) — pure
      'guard/rules.js',
      // V2.3 multi-platform import: pure parsing / detection / identity / reconciliation / planning / directory data — no network, no storage
      'import/adapters/ninjatraderCommon.js',
      'import/adapters/ninjatraderExecutions.js',
      'import/adapters/ninjatraderTrades.js',
      'import/adapters/topstepxTrades.js',
      'import/adapters/tradovatePerformance.js',
      'import/canonical.js',
      'import/crossSource.js',
      'import/destinations.js', // where each format is saved, in words — pure data, no imports
      'import/directory.js',
      'import/executionIdentity.js', // NinjaTrader Executions identity (native id + fingerprint, provenance) — pure
      'import/identity.js',
      'import/ntSummary.js', // NinjaTrader Performance summary: recognised + read-only totals; pure, no fetch, never saved
      'import/pipeline.js',
      'import/registry.js',
      // Universal futures: the instrument registry — pure contract specifications, no network, no storage
      'instruments/registry.js',
      // Trading Intelligence V1 (Review › Findings): pure finding engine + frozen thresholds + the adopted-findings record
      // format (validation / seal helpers only — storage is the app's update function); no storage, cloud or network
      'intel/findingStore.js',
      'intel/findings.js',
      'intel/findingsConfig.js',
      // Weekly Trading Review V1 (Review › Week): a pure composition of the engines above — no storage, cloud or network
      'intel/weekReview.js',
      'journal/calibration.js', // MIN_SAMPLE
      'journal/csvConfirmState.js', // imported by calibration.js (CSV confirmation state) — pure; imports only the instrument registry and csvSources
      'journal/csvSources.js', // Slice 2: the Journal's CSV record kinds — pure data, no imports
      // Visual-First Terminal V2 (Review › Trade focus): fmtTradeDate and the money formatters (fmtSignedCents / fmtCents)
      // and the pure modules they import — formatting and schema constants only; no storage, cloud or network
      'journal/journalView.js',
      'journal/manualTrade.js',
      'journal/outcome.js',
      'journal/outcomeSign.js', // SC-014: the one win/loss sign rule, imported by calibration.js — pure, no imports
      'journal/provenance.js',
      'journal/schema.js',
      'journal/setupKey.js', // SC-035: the one fold for a setup name (findings.js, ideaMetrics.js, calibration.js) — pure, no imports
      'journal/typedR.js', // SC-034: the typed-R-against-prices rule, imported by manualTrade.js — pure, no imports
      'labPreview.jsx',
      'session/atrInput.js', // imported by declaration.js (ATR text rules) — pure
      'session/contractRisk.js', // Execution V1: Risk & size's contract economics + tick rules (registry, sha256, scope helpers) — pure
      'session/decimalInput.js', // SC-R1.8: the one reading of a typed price or stop (ExecutionSection, contractRisk) — pure text rules
      'session/declaration.js', // Visual-First Terminal V2: fmtSignedCents / fmtCents — pure formatting
      'session/marketCalendar.js', // inTradingWindow (S7 study: idea start inside the session window) — pure
      'shadow/schema.js', // imported by calibration.js (tag helpers)
      'ui/Icon.jsx', // Concept C SVG icons — presentational, no data, no network
      'ui/InfoTip.jsx', // presentational help tip (trading-history help) — no data, no network
      'ui/dashboard/chartKit.jsx', // Visual-First Terminal V2: the shared chart frame / roving selection — presentational, no data source
      'ui/guard/GuardReview.jsx', // Discipline Guard V1: the Execution section (pure; rules passed in)
      'ui/priceFormat.js', // Review Desk V3: the instrument-aware price DISPLAY formatter (reads the instrument registry) — pure, no data source
      'ui/terminal/DayTape.jsx', // Visual-First Terminal V2: the session tape (draws the snapshot passed in) — no storage, no network
      'ui/terminal/SessionTape.jsx',
      'ui/theme/headerLive.js', // 2026-11-14: the sticky save bar's height as a CSS variable on <html> — no data, no storage, no network
    ])
  })

  it('no third-party package other than React', () => {
    expect(bare.sort()).toEqual(['react', 'react-dom/client'])
  })

  it('every import in the graph resolves to a checked file (no unseen modules)', () => {
    expect(unresolved).toEqual([])
  })

  it('the device-copy modules are in the graph and write nothing to the console', () => {
    for (const f of DEVICE_COPY_FILES) {
      expect(files.map(rel)).toContain(f)
      expect(code(path.join(SRC, f))).not.toMatch(/console\./)
    }
  })

  it('the comment stripper cannot hide code after "//" inside a string', () => {
    const probe = "const u = 'https://example.invalid/c'; fetch(u)\n// a real comment"
    expect(probe.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')).toMatch(/fetch\(u\)/)
  })

  it.each(files.map(rel))('%s: no network, cloud store or browser storage', (f) => {
    let c = code(path.join(SRC, f))
    if (f === 'review/autosave.js') {
      // the ONE cross-tab message: a revision number and a random tab id — never history content
      const posts = c.match(/postMessage\([^)]*\)/g) || []
      expect(posts).toEqual(["postMessage({ type: 'committed', localRevision: res.localRevision, tabId })"])
      // the channel is the SCOPE's (storageScope.js) — never a shared or readable name
      expect(c.match(/new BroadcastChannel\([^)]*\)/g)).toEqual(['new BroadcastChannel(name)'])
      expect(c).toMatch(/const name = historyChannel === undefined \? scopeChannelName\(scope\) : historyChannel/)
      c = c.replace(posts[0], '')
    }
    expect(c).not.toMatch(/\bfetch\b|XMLHttpRequest|sendBeacon|WebSocket|EventSource|new\s+Image\b|window\.open|location\.(href|assign|replace)|postMessage|navigator\.clipboard|importScripts|new\s+Worker/)
    expect(c).not.toMatch(/localStorage|sessionStorage/)
    // the device copy (IndexedDB) and its same-browser tab coordination live in these two modules only
    if (!DEVICE_COPY_FILES.includes(f)) expect(c).not.toMatch(/indexedDB|IDBFactory|BroadcastChannel/)
    expect(c).not.toMatch(/firebase|firestore|apiBase|account\/api|journal\/firestore|shadow\/firestore|export\/firestore/i)
  })

  it('the cockpit mounts the Lab with no data props — only the layout flag, WHOSE device copy (a digest) and WHICH account history (names + status), and whether the backend proved the owner', () => {
    const app = fs.readFileSync(path.join(SRC, 'App.jsx'), 'utf8')
    expect(app.match(/<TradeReviewLab embedded[^\n]*/g)).toEqual(["<TradeReviewLab embedded key={`${labStore || 'none'}:${viewId || 'one'}`} storageScope={labStore} history={labHistory} accounts={labAccounts} ownerProven={auth?.owner === true}"])
    // Review V2 / V2.1: `status` (the cockpit's own Import review) and `task` (its export-boundary panel) are RENDERED by the
    // cockpit and only placed by the Lab (it never reads them): the elements passed are exactly those components
    const start = app.indexOf('<TradeReviewLab embedded')
    const st = app.slice(start, app.indexOf('</SafePanel> : null} />', start))
    expect(st.match(/<([A-Z]\w+)/g)).toEqual(['<TradeReviewLab', '<ImportReview', '<SafePanel', '<BoundaryPanel'])
    expect(st.match(/\b(status|task)=\{/g)).toEqual(['status={', 'task={'])
    const labSrc = fs.readFileSync(path.join(SRC, 'ui/review/TradeReviewLab.jsx'), 'utf8')
    // placed twice: on Overview under the results, and before the importer while this Lab holds no history yet
    expect(labSrc.match(/\{s\.boot === 'starting' \? null : status\}/g)).toHaveLength(1)
    expect(labSrc.match(/^\s*\{status\}$/gm)).toHaveLength(1)
    expect(labSrc.match(/\{s\.boot === 'starting' \? null : task\}/g)).toHaveLength(1)
    expect(labSrc.match(/\bstatus\.(?!cls|text)/g)).toBeNull() // never read (status.cls / .text are the save bar's own chip)
    expect(labSrc.match(/\btask\./g)).toBeNull()
    // ownerProven: one boolean, the backend's owner proof (AuthGate) — gates only the offer of the owner's legacy device copy
    // labStore: the scope digest, or null (no storage) when the trader chose an in-tab-only Lab
    expect(app.match(/const labStore = [^\n]*/g)).toEqual(['const labStore = tabOnly === labScope && !reg ? null : labScope'])
    // history: names and status from the local account list only — never the journal, broker reads, gates or sizing
    const hist = app.slice(app.indexOf('const labHistory = useMemo'), app.indexOf('const labAccounts = useMemo'))
    expect(hist).not.toMatch(/journal|account\b|accountFills|sizing|result|check\b|entries|readsRaw|broker\./)
    // others: the OTHER histories' names + status only (2026-11-14: a CSV label that names another history is flagged)
    expect(hist.match(/\b(\w+):/g)).toEqual(['id:', 'label:', 'typeLabel:', 'status:', 'brokerLinked:', 'activeLabel:', 'others:', 'label:', 'status:'])
    // accounts: navigation + the device-local cross-history check (histories.js), nothing else
    const acc = app.slice(app.indexOf('const labAccounts = useMemo'), app.indexOf('const historiesBlocked'))
    expect(acc.match(/\b(onManage|onOpenActive|findElsewhere|isCurrent|saveRecovery|reopen):/g)).toEqual(['onManage:', 'onOpenActive:', 'findElsewhere:', 'isCurrent:', 'saveRecovery:', 'reopen:'])
    expect(acc).not.toMatch(/journal|accountFills|sizing|fetch/)
    // the scope is the non-reversible digest of the uid — never the uid, the email or the user object itself
    expect(app.match(/labScope = [^\n]*/g)).toEqual(['labScope = useMemo(() => labStorageScope(uid), [uid]) // Trade Review Lab device-copy partition (storageScope.js)'])
  })

  it('storage scope: a salted SHA-256 digest; database and channel names carry no readable identifier', async () => {
    const { labStorageScope, scopeDbName, scopeChannelName, isScope } = await import('../review/storageScope.js')
    const uid = 'AbCdEf0123456789uidXYZ'
    const scope = labStorageScope(uid)
    expect(scope).toMatch(/^u-[0-9a-f]{32}$/)
    expect(scope).not.toContain(uid.toLowerCase().slice(0, 6))
    expect(labStorageScope(uid)).toBe(scope) // stable
    expect(labStorageScope(uid + 'x')).not.toBe(scope)
    expect(scopeDbName(scope)).toBe('tcrl-' + scope)
    expect(scopeChannelName(scope)).toBe('tcrl-' + scope)
    for (const bad of [null, '', 'someone@example.com', uid, 'u-XYZ']) { expect(isScope(bad)).toBe(false); expect(scopeDbName(bad)).toBeNull() }
    expect(labStorageScope(null)).toBeNull()
    expect(labStorageScope('')).toBeNull()
  })

  it('the account-history manager (histories.js): device-local only, two content-free cross-tab messages, no console', () => {
    const c = code(path.join(SRC, 'review/histories.js'))
    // V2.2: the evaluation-links change says only its revision, like the account list's
    expect(c.match(/postMessage\([^)]*\)/g)).toEqual(["postMessage({ type: 'eval-links', revision: outcome.revision })", "postMessage({ type: 'accounts', revision })"])
    expect(c.match(/new BroadcastChannel\([^)]*\)/g)).toEqual(['new BroadcastChannel(name)'])
    expect(c).toMatch(/registryChannelName\(scope\)/)
    const rest = c.replace("postMessage({ type: 'accounts', revision })", '').replace("postMessage({ type: 'eval-links', revision: outcome.revision })", '')
    expect(rest).not.toMatch(/\bfetch\b|XMLHttpRequest|sendBeacon|WebSocket|EventSource|postMessage|localStorage|sessionStorage|console\./)
    expect(rest).not.toMatch(/firebase|firestore|apiBase|account\/api|journal\/|shadow\/firestore|export\/firestore/i)
    // the account manager panel: no network either (download of the stored file only)
    const ui = code(path.join(SRC, 'ui/AccountHistories.jsx'))
    expect(ui).not.toMatch(/\bfetch\b|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|console\.|firebase|firestore|account\/api/i)
  })

  it('history database and channel names: the scope digest plus a random id — never a name', async () => {
    const { historyDbName, historyChannelName, registryChannelName, PRIMARY_HISTORY_ID, labStorageScope } = await import('../review/storageScope.js')
    const scope = labStorageScope('AbCdEf0123456789uidXYZ')
    expect(historyDbName(scope, PRIMARY_HISTORY_ID)).toBe('tcrl-' + scope) // the original history: the same database as before
    expect(historyDbName(scope, 'h-0123456789abcdef')).toBe(`tcrl-${scope}-h-0123456789abcdef`)
    expect(historyChannelName(scope, 'h-0123456789abcdef')).toBe(`tcrl-${scope}-h-0123456789abcdef`)
    expect(registryChannelName(scope)).toBe(`tcrl-${scope}-accounts`)
    for (const bad of ['TPT 50K Eval', 'h-XYZ', '', null, 'h-0123456789abcdef0']) expect(historyDbName(scope, bad)).toBeNull()
    expect(historyDbName(null, PRIMARY_HISTORY_ID)).toBeNull()
  })

  it('the dev preview page is not part of the production build input', () => {
    const indexHtml = fs.readFileSync(path.join(SRC, '..', 'index.html'), 'utf8')
    expect(indexHtml).not.toMatch(/labPreview/)
    const vite = fs.readFileSync(path.join(SRC, '..', 'vite.config.js'), 'utf8')
    expect(vite).not.toMatch(/lab-preview/)
  })
})
