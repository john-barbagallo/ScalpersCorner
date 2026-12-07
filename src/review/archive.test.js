// S4 — Trading History Archive v1: deterministic build, strict restore, exact export/restore parity, daily overlapping
// imports, conflicts, accounts, contract months, partial exits, reversals, same-second trades, DST, review marks,
// corrupted / truncated / unsupported / tampered files, atomic failure, empty and large archives.
// SYNTHETIC rows only — the owner's real export is never a fixture.

import { emptyState, setDecisions, setDayFee, setExternal } from './store.js'
import { deriveLab } from './index.js'
import { confirmIdea, annotateIdea, annotateTrip } from './ideas.js'
import { buildPackage, parsePackage } from './package.js'
import {
  buildArchive, parseArchive, prepareArchive, serializeArchive, canonical, archiveFilename, compareWithSession,
  syncBaseline, reviewFlags, markReviewed, tripFingerprint, newArchiveId, ARCHIVE_VERSION, MAX_ARCHIVE_CHARS, identityDigest,
} from './archive.js'

// an attacker who re-signs EVERYTHING after editing (payload checksum and identity checksum)
const resign = (o) => {
  o.manifest.payloadSha256 = sha256Hex(canonical(o.payload))
  o.manifest.identitySha256 = identityDigest(o.archiveId, o.revision, o.savedAt, o.manifest.payloadSha256)
}
import { sha256Hex } from './sha256.js'
import { importText, toCsv, row, SYNTHETIC_CSV, HEADER } from '../test/fixtures/review/fixtures.js'

const META = { archiveId: 'th-' + 'a'.repeat(32), revision: 1, savedAt: '2026-10-14T21:00:00.000Z', commit: 'test' }
const r = (o) => row({ sym: 'ESZ6', dur: '', ...o })

// --- synthetic days (America/New_York wall clock) ---
const MON = '10/05/2026', TUE = '10/06/2026', WED = '10/07/2026'
const DAY = {
  mon: [r({ buy: '100', sell: '101', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: `${MON} 10:00:00`, st: `${MON} 10:05:00` })],
  // partial exits: one 2-lot buy closed by two sells
  tue: [
    r({ buy: '200', sell: '201', bp: '5010.00', sp: '5011.00', pnl: '$50.00', bt: `${TUE} 10:00:00`, st: `${TUE} 10:03:00` }),
    r({ buy: '200', sell: '202', bp: '5010.00', sp: '5013.00', pnl: '$150.00', bt: `${TUE} 10:00:00`, st: `${TUE} 10:09:00` }),
  ],
  // reversal: long 1 closed by a 2-lot sell that also opens a short, covered later
  wed: [
    r({ buy: '300', sell: '301', bp: '5020.00', sp: '5021.00', pnl: '$50.00', bt: `${WED} 10:00:00`, st: `${WED} 10:04:00` }),
    r({ buy: '302', sell: '301', bp: '5019.00', sp: '5021.00', pnl: '$100.00', bt: `${WED} 10:12:00`, st: `${WED} 10:04:00` }),
  ],
}
const csv = (...days) => toCsv(days.flatMap((d) => DAY[d]))

function load(files) {
  let s = emptyState()
  for (const [text, name, opts] of files) s = importText(s, text, { fileName: name, ...(opts || {}) }).state
  return s
}
const roundTrip = (state, baseline = {}, meta = META) => {
  const { text, error } = prepareArchive(state, meta, baseline)
  if (error) throw new Error(error)
  const p = parseArchive(text)
  if (p.error) throw new Error(p.error)
  return { text, restored: p.restored }
}
// everything the Lab derives from the state, for exact parity
const derived = (state) => {
  const lab = deriveLab(state)
  return { trips: lab.trips, recon: lab.recon, analytics: lab.analytics, suggestions: lab.suggestions, issues: lab.issues }
}

describe('build + restore: exact parity', () => {
  it('1. single-day archive restores the identical state and every derived figure', () => {
    const s = load([[csv('mon'), 'mon.csv']])
    const { restored } = roundTrip(s)
    expect(restored.state.lots).toEqual(s.lots)
    expect(restored.state.imports).toEqual(s.imports)
    expect(restored.state.lotImports).toEqual(s.lotImports)
    expect(derived(restored.state)).toEqual(derived(s))
  })

  it('2/3. three daily exports, each overlapping the earlier ones: each lot stored once, history identical', () => {
    const s = load([[csv('mon'), 'mon.csv'], [csv('mon', 'tue'), 'tue.csv'], [csv('mon', 'tue', 'wed'), 'wed.csv']])
    const { text, restored } = roundTrip(s)
    const a = JSON.parse(text)
    expect(a.payload.lots).toHaveLength(5) // 1 + 2 + 2 unique rows, not 1 + 3 + 5
    expect(a.payload.lots.find((l) => l.uid.endsWith('::100|101')).seenIn).toHaveLength(3)
    expect(derived(restored.state)).toEqual(derived(s))
    expect(deriveLab(s).recon.ok).toBe(true)
  })

  it('22. parity on the full synthetic report (partial exits, reversals, same-second provisional trips)', () => {
    const s = load([[SYNTHETIC_CSV, 'Performance.csv']])
    const { restored } = roundTrip(s)
    expect(derived(restored.state)).toEqual(derived(s))
    expect(deriveLab(s).trips.some((t) => t.provisional)).toBe(true) // the fixture really has a same-second trip
  })

  it('6/7. multiple accounts and contract months stay separate and restore identically', () => {
    const h7 = toCsv([row({ sym: 'ESH7', buy: '400', sell: '401', bp: '5100.00', sp: '5101.00', pnl: '$50.00', bt: `${MON} 11:00:00`, st: `${MON} 11:01:00`, dur: '' })])
    const s = load([[csv('mon', 'tue'), 'a.csv'], [h7, 'h7.csv'], [csv('wed'), 'b.csv', { accountLabel: 'Eval B' }]])
    const { text, restored } = roundTrip(s)
    const m = JSON.parse(text).manifest
    expect(m.accounts.map((a) => a.account)).toEqual(['Eval A', 'Eval B'])
    const trips = deriveLab(restored.state).trips
    expect(new Set(trips.map((t) => `${t.accountLabel}|${t.symbol}`))).toEqual(new Set(['Eval A|ESZ6', 'Eval A|ESH7', 'Eval B|ESZ6']))
    expect(derived(restored.state)).toEqual(derived(s))
  })

  it('23. session roll + DST: trades either side of 18:00 ET and on the fall-back Sunday keep their trade dates', () => {
    const rows = [
      r({ buy: '500', sell: '501', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '10/30/2026 17:58:00', st: '10/30/2026 17:59:00' }),
      r({ buy: '502', sell: '503', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '10/30/2026 18:01:00', st: '10/30/2026 18:02:00' }),
      r({ buy: '504', sell: '505', bp: '5000.00', sp: '5001.00', pnl: '$50.00', bt: '11/01/2026 18:30:00', st: '11/01/2026 18:40:00' }),
    ]
    const s = load([[toCsv(rows), 'dst.csv']])
    const { restored } = roundTrip(s)
    const days = deriveLab(restored.state).trips.map((t) => t.tradingDay)
    // accepted roll rule (etSessionDayKey): 18:00 ET rolls to the next calendar date; Sunday 18:30 EST is Monday's
    expect(days).toEqual(['2026-10-30', '2026-10-31', '2026-11-02'])
    expect(derived(restored.state)).toEqual(derived(s))
  })

  it('a restored history continues: the next day imports on top, overlaps count once', () => {
    const s = load([[csv('mon', 'tue'), 'tue.csv']])
    let next = roundTrip(s).restored.state
    next = importText(next, csv('mon', 'tue', 'wed'), { fileName: 'wed.csv' }).state
    const direct = load([[csv('mon', 'tue'), 'tue.csv'], [csv('mon', 'tue', 'wed'), 'wed.csv']])
    expect(derived(next)).toEqual(derived(direct))
    expect(Object.keys(next.lots)).toHaveLength(5)
  })

  it('4. re-importing a file that is already in the restored history changes nothing', () => {
    const s = roundTrip(load([[csv('mon'), 'mon.csv']])).restored.state
    const again = importText(s, csv('mon'), { fileName: 'mon.csv' })
    expect(again.state).toBe(s)
    expect(again.notice.message).toMatch(/already imported/)
  })

  it('deterministic: the same history always produces the same payload and checksums', () => {
    const s = load([[csv('mon', 'tue'), 'a.csv']])
    const a = buildArchive(s, META), b = buildArchive(s, META)
    expect(serializeArchive(a)).toBe(serializeArchive(b))
    const t = load([[csv('mon', 'tue'), 'a.csv']])
    expect(buildArchive(t, META).manifest).toEqual(a.manifest)
  })
})

describe('conflicts, fees, ideas', () => {
  it('5. a conflicting row is quarantined with both rows as evidence, survives the archive, and blocks analytics', () => {
    const edited = toCsv([DAY.mon[0].replace('5002.00', '5003.00').replace('$100.00', '$150.00')])
    const s = load([[csv('mon'), 'mon.csv'], [edited, 'edited.csv']])
    expect(s.conflicts).toHaveLength(1)
    const { restored } = roundTrip(s)
    expect(restored.state.conflicts).toEqual(s.conflicts)
    expect(restored.state.conflicts[0].other.text).toMatch(/5003\.00/)
    expect(Object.values(restored.state.lots)[0].sellPrice).toBe(5002) // the first-seen record is kept
    const lab = deriveLab(restored.state)
    expect(lab.recon.ok).toBe(false)
    expect(lab.analytics).toBeNull()
  })

  it('11. fees: typed figures keep their labels; unknown fees stay unknown (no net invented)', () => {
    let s = load([[csv('mon', 'tue'), 'a.csv']])
    expect(deriveLab(s).analytics.overview.fees.feesCents ?? null).toBeNull()
    s = setDayFee(s, '2026-10-05', 412)
    s = setExternal(s, { reportNote: 'from Tradovate account summary' })
    const { restored } = roundTrip(s)
    expect(restored.state.external).toEqual(s.external)
    expect(deriveLab(restored.state).analytics.overview.fees).toEqual(deriveLab(s).analytics.overview.fees)
  })

  it('12. confirmed ideas, notes, tags and planned stops restore exactly', () => {
    let s = load([[csv('mon', 'tue', 'wed'), 'a.csv']])
    const lab = deriveLab(s)
    const tue = lab.trips.filter((t) => t.tradingDay === '2026-10-06').map((t) => t.tripKey)
    let d = confirmIdea(s.decisions, tue, lab.tripsByKey).decisions
    d = annotateIdea(d, 'I1', { thesis: 'opening drive', setupTag: 'ORB', note: 'scaled out' }).decisions
    d = annotateTrip(d, tue[0], { plannedStop: 5008, entryReason: 'break of IB', stopMoved: 'no' }).decisions
    s = setDecisions(s, d)
    const { restored } = roundTrip(s)
    expect(restored.state.decisions).toEqual(s.decisions)
    expect(deriveLab(restored.state).analytics.ideas).toEqual(deriveLab(s).analytics.ideas)
  })

  it('13. an idea referencing a trade that is not in the history stays, listed as orphaned — never dropped', () => {
    let s = load([[csv('mon'), 'a.csv']])
    s = setDecisions(s, { ideas: { I1: { id: 'I1', tripKeys: ['Eval A|ESZ6|999|998'], note: '', setupTag: '', thesis: 't', intendedTarget: '', referenceLevel: '' } }, nextIdeaNo: 2, tripNotes: {} })
    const { restored } = roundTrip(s)
    expect(restored.state.decisions.ideas.I1.thesis).toBe('t')
    expect(deriveLab(restored.state).orphans.map((i) => i.id)).toEqual(['I1'])
  })
})

describe('review marks: a later import that changes an annotated trade flags its idea', () => {
  it('baseline is recorded for referenced trips, survives the archive, and flags a changed reconstruction', () => {
    // Monday export cut off mid-trade (only the first partial exit), Tuesday export carries the full trade
    const partial = toCsv([DAY.tue[0]])
    let s = load([[partial, 'cut.csv']])
    let lab = deriveLab(s)
    const key = lab.trips[0].tripKey
    s = setDecisions(s, confirmIdea(s.decisions, [key], lab.tripsByKey).decisions)
    let baseline = syncBaseline({}, s.decisions, lab.tripsByKey)
    expect(Object.keys(baseline)).toEqual([key])
    expect(syncBaseline(baseline, s.decisions, lab.tripsByKey)).toBe(baseline) // unchanged -> same object

    const { restored } = roundTrip(s, baseline)
    expect(restored.reviewBaseline).toEqual(baseline)
    s = importText(restored.state, csv('tue'), { fileName: 'full.csv' }).state
    lab = deriveLab(s)
    const flags = reviewFlags(restored.reviewBaseline, s.decisions, lab.tripsByKey)
    expect(flags).toHaveLength(1)
    expect(flags[0]).toMatchObject({ ideaId: 'I1', tripKey: key })
    // the idea is NOT silently re-pointed: it keeps its (possibly stale) reference until the trader reviews it
    expect(s.decisions.ideas.I1.tripKeys).toEqual([key])
    if (flags[0].change === 'changed') {
      baseline = markReviewed(restored.reviewBaseline, [key], lab.tripsByKey)
      expect(reviewFlags(baseline, s.decisions, lab.tripsByKey)).toEqual([])
    } else {
      expect(deriveLab(s).orphans.map((i) => i.id)).toEqual(['I1'])
    }
  })

  it('review L3: baseline entries for trades nothing references any more are dropped; a missing trade can be acknowledged', () => {
    let s = load([[csv('mon', 'tue'), 'a.csv']])
    const lab = deriveLab(s)
    const [k1, k2] = lab.trips.map((t) => t.tripKey)
    s = setDecisions(s, annotateTrip(confirmIdea(s.decisions, [k1], lab.tripsByKey).decisions, k2, { note: 'x' }).decisions)
    let b = syncBaseline({}, s.decisions, lab.tripsByKey)
    expect(Object.keys(b).sort()).toEqual([k1, k2].sort())
    const d = { ...s.decisions, tripNotes: {} }
    b = syncBaseline(b, d, lab.tripsByKey)
    expect(Object.keys(b)).toEqual([k1])
    // acknowledge a trade that disappeared: its entry is removed, the idea itself is untouched
    const gone = markReviewed(b, [k1], {})
    expect(gone[k1]).toBeUndefined()
    expect(reviewFlags(gone, d, {})).toEqual([])
  })

  it('editing notes never raises a review flag (fingerprint ignores annotation text)', () => {
    let s = load([[csv('mon'), 'a.csv']])
    const lab = deriveLab(s)
    const key = lab.trips[0].tripKey
    s = setDecisions(s, confirmIdea(s.decisions, [key], lab.tripsByKey).decisions)
    const b = syncBaseline({}, s.decisions, lab.tripsByKey)
    s = setDecisions(s, annotateIdea(s.decisions, 'I1', { note: 'changed text' }).decisions)
    expect(reviewFlags(b, s.decisions, deriveLab(s).tripsByKey)).toEqual([])
    expect(b[key]).toBe(tripFingerprint(lab.tripsByKey[key]))
  })
})

describe('restore refuses bad files whole (14–19, 24)', () => {
  const good = () => prepareArchive(load([[csv('mon', 'tue'), 'a.csv']]), META, {}).text
  const mutate = (fn) => { const o = JSON.parse(good()); fn(o); return JSON.stringify(o) }

  it('14. corrupted JSON', () => { expect(parseArchive(good().replace('"payload"', '"payload" x')).error).toMatch(/not complete JSON/) })
  it('15. truncated file', () => { const t = good(); expect(parseArchive(t.slice(0, Math.floor(t.length * 0.7))).error).toMatch(/not complete JSON/) })
  it('16. unsupported version', () => { expect(parseArchive(mutate((o) => { o.schemaVersion = 5 })).error).toMatch(/unsupported archive version 5 — this app reads versions 1, 2, 3 and 4/) })
  it('17. invalid checksum / tampered row', () => {
    expect(parseArchive(mutate((o) => { o.manifest.payloadSha256 = '0'.repeat(64) })).error).toMatch(/checksum mismatch/)
    expect(parseArchive(mutate((o) => { o.payload.lots[0].text = o.payload.lots[0].text.replace('5002.00', '5009.00') })).error).toMatch(/checksum mismatch/)
  })
  it('a re-signed tampered row is still caught by the reconstruction check', () => {
    const t = mutate((o) => {
      o.payload.lots[0].text = o.payload.lots[0].text.replace('5002.00', '5003.00').replace('$100.00', '$150.00')
      resign(o)
    })
    expect(parseArchive(t).error).toMatch(/does not match the archive summary|differ from the trades saved/)
  })
  it('wrong kind: a saved review or random JSON is refused with a pointer', () => {
    const pkg = JSON.stringify(buildPackage(load([[csv('mon'), 'a.csv']]), '2026-10-14T00:00:00Z'))
    expect(parseArchive(pkg).error).toMatch(/saved review, not a trading history archive/)
    expect(parseArchive('{"a":1}').error).toMatch(/not a trading history archive/)
    expect(parseArchive('').error).toMatch(/empty/)
  })
  it('prototype-pollution keys anywhere are refused', () => {
    const t = good().replace('"decisions":{', '"decisions":{"__proto__":{"polluted":true},')
    expect(parseArchive(t).error).toMatch(/forbidden key "__proto__"/)
    expect({}.polluted).toBeUndefined()
    expect(parseArchive(mutate((o) => { o.payload.reviewBaseline = { constructor: 'x' } })).error).toMatch(/forbidden key/)
  })
  it('malformed structure: wrong lot owner, bad uid, repeated import, oversize', () => {
    expect(parseArchive(mutate((o) => { o.payload.lots[0].uid = 'Eval B::100|101' })).error).toMatch(/lot .* malformed|malformed/)
    expect(parseArchive(mutate((o) => { o.payload.imports.push(o.payload.imports[0]) })).error).toMatch(/repeated/)
    expect(parseArchive('x'.repeat(MAX_ARCHIVE_CHARS + 1)).error).toMatch(/larger than/)
  })
  it('bad ideas inside a valid-checksum archive are refused by the saved-review validators', () => {
    const t = mutate((o) => {
      o.payload.decisions.ideas = { I9: { id: 'I9', tripKeys: [], note: '', setupTag: '', thesis: '', intendedTarget: '', referenceLevel: '' } }
      resign(o)
    })
    expect(parseArchive(t).error).toMatch(/ideas \/ notes \/ fees: idea I9 has no valid trades/)
  })
  it('review M1: deeply nested JSON is refused, never a crash', () => {
    let deep = '0'
    for (let i = 0; i < 200_000; i++) deep = '[' + deep + ']'
    const t = good().replace('"reviewBaseline":{}', '"reviewBaseline":{},"x":' + deep)
    expect(() => parseArchive(t)).not.toThrow()
    expect(parseArchive(t).error).toMatch(/nested too deeply/)
  })
  it('review M2: every summary field is verified — a re-signed fake account, count, date or reconciliation is refused', () => {
    const fakes = [
      (o) => { o.manifest.accounts = [{ account: 'Live Z', firstTradeDate: '2001-01-02', lastTradeDate: '2030-01-02', trips: 9999, lots: 9999 }] },
      (o) => { o.manifest.counts.ideas = 42 },
      (o) => { o.manifest.counts.conflicts = 3 },
      (o) => { o.manifest.counts.imports = 9 },
      (o) => { o.manifest.reconciled = !o.manifest.reconciled },
    ]
    for (const f of fakes) {
      expect(parseArchive(mutate((o) => { f(o); resign(o) })).error).toMatch(/summary .* does not match its own content/)
    }
  })
  it('review M2: the file identity is bound to its content — an edited revision, id or save time is refused', () => {
    expect(parseArchive(mutate((o) => { o.revision = 99 })).error).toMatch(/file identity .* was changed/)
    expect(parseArchive(mutate((o) => { o.archiveId = 'th-' + 'b'.repeat(32) })).error).toMatch(/file identity/)
    expect(parseArchive(mutate((o) => { o.savedAt = '2030-01-01T00:00:00.000Z' })).error).toMatch(/file identity/)
  })
  it('what restore returns as the summary is rebuilt from the content, not copied from the file', () => {
    const r = parseArchive(good()).restored
    expect(r.manifest.accounts.map((a) => a.account)).toEqual(['Eval A'])
    expect(r.manifest.counts.trips).toBe(deriveLab(r.state).trips.length)
  })

  it('19. a refused restore returns no state at all (atomic)', () => {
    const res = parseArchive(mutate((o) => { o.manifest.payloadSha256 = '1'.repeat(64) }))
    expect(res.restored).toBeUndefined()
  })
  it('18. restoring the same archive twice gives identical results; compare reports no differences', () => {
    const t = good()
    const a = parseArchive(t).restored, b = parseArchive(t).restored
    expect(b.state).toEqual(a.state)
    expect(b.meta.payloadSha256).toBe(a.meta.payloadSha256)
    expect(compareWithSession(a.state, b)).toMatchObject({ onlyInSession: 0, onlyInArchive: 0, differing: 0 })
  })
  it('compare: lots only in the session, only in the archive, or different are counted for the replace decision', () => {
    const arc = parseArchive(good()).restored
    const session = load([[csv('mon', 'wed'), 'x.csv']])
    expect(compareWithSession(session, arc)).toMatchObject({ onlyInSession: 2, onlyInArchive: 2, differing: 0 })
  })
})

describe('24. empty and large archives', () => {
  it('an empty history saves and restores', () => {
    const { restored } = roundTrip(emptyState())
    expect(restored.state).toEqual(emptyState())
    expect(restored.manifest.counts.lots).toBe(0)
  })
  it('a 4,000-lot history (years of daily trading) round-trips exactly and in reasonable time', () => {
    const rows = []
    const start = Date.UTC(2023, 0, 2)
    let id = 1_000_000
    for (let d = 0, made = 0; made < 4000; d++) {
      const day = new Date(start + d * 86400000)
      if ([0, 6].includes(day.getUTCDay())) continue
      const mmddyyyy = `${String(day.getUTCMonth() + 1).padStart(2, '0')}/${String(day.getUTCDate()).padStart(2, '0')}/${day.getUTCFullYear()}`
      for (let k = 0; k < 4 && made < 4000; k++, made++) {
        const up = (made % 3) !== 0
        rows.push(row({ sym: 'MESH4', buy: String(id++), sell: String(id++), bp: '5000.00', sp: up ? '5001.00' : '4999.00', pnl: up ? '$5.00' : '$(5.00)', bt: `${mmddyyyy} ${10 + k}:00:00`, st: `${mmddyyyy} ${10 + k}:10:00`, dur: '' }))
      }
    }
    const s = load([[toCsv(rows), 'years.csv']])
    expect(Object.keys(s.lots)).toHaveLength(4000)
    const { text, restored } = roundTrip(s) // timing is reported in the packet, not asserted (suite load varies)
    expect(text.length).toBeLessThan(2_000_000)
    expect(deriveLab(restored.state).trips).toEqual(deriveLab(s).trips)
  }, 120_000)
})

describe('identity, filenames, privacy', () => {
  it('archive id format and safe filename', () => {
    expect(newArchiveId()).toMatch(/^th-[0-9a-f]{32}$/)
    expect(archiveFilename('2026-10-14T21:05:00.000Z', 7)).toBe('trading-history-2026-10-14-2105-r7.json')
    expect(archiveFilename('../../evil', -1)).toBe('trading-history-undated-r1.json')
  })
  it('the saved review stays a saved review: package v1 is unchanged and holds no rows', () => {
    const s = load([[csv('mon'), 'a.csv']])
    const pkg = buildPackage(s, '2026-10-14T00:00:00Z')
    expect(pkg.kind).toBe('trading-cockpit/trade-review-lab-package')
    expect(JSON.stringify(pkg)).not.toMatch(/5002\.00/)
    expect(parsePackage(JSON.stringify(pkg)).error).toBeUndefined()
  })
  it('21. no console output and no network while building or restoring', () => {
    const spies = ['log', 'info', 'warn', 'error', 'debug'].map((m) => vi.spyOn(console, m))
    const fetchSpy = vi.fn(); vi.stubGlobal('fetch', fetchSpy)
    roundTrip(load([[SYNTHETIC_CSV, 'p.csv']]))
    parseArchive('{bad')
    for (const s of spies) expect(s).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  it('archive schema version is 1 and the header line is stored per import', () => {
    const a = buildArchive(load([[csv('mon'), 'a.csv']]), META)
    expect(a.schemaVersion).toBe(ARCHIVE_VERSION)
    expect(a.payload.imports[0].header).toBe(HEADER)
  })
})
