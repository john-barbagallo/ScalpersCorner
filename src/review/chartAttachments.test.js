// Chart attachments: validation, linkage + scope isolation, backup round trip + tamper refusal + clean-browser restore,
// erase, candle coverage. SYNTHETIC bytes and trades only; fake-indexeddb; no network.
import { describe, it, expect } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { sniffImage, checkImage, buildAttachment, recordError, attachmentsForTrip, capError, candleCoverage, buildBackup, parseBackup, planRestore,
  cleanCaption, cleanFileName, MAX_BYTES, MAX_PER_TRADE, CA_KIND, unattachedCount, toBase64, fromBase64 } from './chartAttachments.js'
import { createChartStore, chartsDbName } from './chartAttachmentStore.js'
import { labStorageScope, PRIMARY_HISTORY_ID, scopeDbName } from './storageScope.js'
import { sha256Hex } from './sha256.js'
import { sha256BytesHex } from './sha256Bytes.js'
import { ROOTS } from '../instruments/registry.js'
import { listScopeDatabases, inventoryLocal, eraseLocal } from '../erase/local.js'
import { png, jpeg, webpVp8x, webpVp8, svg, html, gif, exe } from '../test/fixtures/chartImages.js'

const A = labStorageScope('synthetic-owner-a'), B = labStorageScope('synthetic-other-b')
const H2 = 'h-0123456789abcdef'
const trip = (acct, sym, first, last) => ({ tripKey: `${acct}|${sym}|${first}|${last}`, accountLabel: acct, symbol: sym, fillIds: [first, last] })
const T1 = trip('Eval A', 'NQZ6', 'f1', 'f2'), T2 = trip('Eval A', 'NQZ6', 'f3', 'f4')
const trips = [T1, T2]
const byKey = (ts) => Object.fromEntries(ts.map((t) => [t.tripKey, t]))
let n = 0
const rec = (over = {}) => {
  const r = buildAttachment({ bytes: png(4, 3, 4, n), trip: T1, historyId: PRIMARY_HISTORY_ID, fileName: 'C:\\shots\\nq.png', caption: 'entry  view', now: 1_700_000_000_000 + n, id: `ca-${String(n++).padStart(16, '0')}`, ...over })
  expect(r.error).toBeUndefined()
  return r
}

describe('validation by content (magic bytes), never by name', () => {
  it('reads PNG, JPEG and WebP sizes from their headers', () => {
    expect(sniffImage(png(4, 3))).toEqual({ mime: 'image/png', width: 4, height: 3 })
    expect(sniffImage(jpeg(5, 2))).toEqual({ mime: 'image/jpeg', width: 5, height: 2 })
    expect(sniffImage(webpVp8x(7, 6))).toEqual({ mime: 'image/webp', width: 7, height: 6 })
    expect(sniffImage(webpVp8(9, 8))).toEqual({ mime: 'image/webp', width: 9, height: 8 })
  })
  it('refuses SVG, HTML, GIF, executables, empty and truncated files', () => {
    expect(sniffImage(svg()).error).toMatch(/SVG/)
    expect(sniffImage(html()).error).toMatch(/SVG \/ HTML/)
    expect(sniffImage(gif()).error).toMatch(/not a PNG, JPEG or WebP/)
    expect(sniffImage(exe()).error).toMatch(/not a PNG, JPEG or WebP/)
    expect(sniffImage(new Uint8Array()).error).toMatch(/empty/)
    expect(sniffImage(png().slice(0, 20)).error).toBeTruthy()
    expect(sniffImage(jpeg().slice(0, 10)).error).toMatch(/JPEG/)
  })
  it('a spoofed name or type changes nothing: an SVG named .png is refused, a PNG named .txt is a PNG', () => {
    const fake = buildAttachment({ bytes: svg(), trip: T1, historyId: PRIMARY_HISTORY_ID, fileName: 'chart.png' })
    expect(fake.error).toMatch(/SVG/)
    const real = buildAttachment({ bytes: png(), trip: T1, historyId: PRIMARY_HISTORY_ID, fileName: 'notes.txt' })
    expect(real.mime).toBe('image/png')
    expect(real.fileName).toBe('notes.txt') // kept as provenance only
  })
  it('size and dimension limits', () => {
    const big = png(10, 10, MAX_BYTES)
    const c = checkImage(big)
    expect(c.error).toMatch(/limit is 2\.0 MB per screenshot/)
    expect(c.tooBig).toBe(true)
    expect(sniffImage(png(20000, 10)).error).toMatch(/too large/)
    expect(sniffImage(png(0, 10)).error).toMatch(/no size/)
  })
  it('fingerprint is SHA-256 of the exact bytes; byte helper matches the string helper', () => {
    const b = png()
    expect(checkImage(b).sha256).toBe(sha256BytesHex(b))
    expect(sha256BytesHex(new TextEncoder().encode('abc'))).toBe(sha256Hex('abc'))
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
  it('captions and file names are cleaned (paths, control characters, length)', () => {
    expect(cleanFileName('C:\\Users\\x\\shot.png')).toBe('shot.png')
    expect(cleanFileName('')).toBe('pasted image')
    expect(cleanCaption('a\u202eb\n  c')).toBe('a b c')
    expect(cleanCaption('x'.repeat(400))).toHaveLength(300)
  })
  it('a stored record is re-verified whole: altered bytes or header facts are refused', () => {
    const r = rec()
    expect(recordError(r)).toBeNull()
    const b = new Uint8Array(r.bytes.slice(0)); b[b.length - 1] ^= 1
    expect(recordError({ ...r, bytes: b.buffer })).toMatch(/checksum/)
    expect(recordError({ ...r, mime: 'image/jpeg' })).toMatch(/does not match/)
    expect(recordError({ ...r, mime: 'image/svg+xml' })).toMatch(/malformed/)
    expect(recordError({ ...r, extra: 1 })).toMatch(/malformed/)
  })
  it('base64 round trip', () => {
    const b = png(3, 3, 70000, 7)
    expect(fromBase64(toBase64(b))).toEqual(b)
    expect(fromBase64('abc')).toBeNull()
  })
})

describe('linkage', () => {
  it('shows an attachment on its own trade only; a re-import that extends the trade re-identifies it (never another trade)', () => {
    const r = rec()
    expect(attachmentsForTrip([r], T1, byKey(trips), trips).map((x) => x.state)).toEqual(['linked'])
    expect(attachmentsForTrip([r], T2, byKey(trips), trips)).toEqual([])
    const ext = trip('Eval A', 'NQZ6', 'f1', 'f9') // same first fill, new last fill
    expect(attachmentsForTrip([r], ext, byKey([ext, T2]), [ext, T2]).map((x) => x.state)).toEqual(['reimported'])
    expect(unattachedCount([r], byKey([T2]), [T2])).toBe(1) // trade gone: shown on no trade
    expect(attachmentsForTrip([r], T2, byKey([T2]), [T2])).toEqual([])
  })
  it('per-trade and duplicate limits', () => {
    const list = []
    for (let i = 0; i < MAX_PER_TRADE; i++) list.push(rec())
    expect(capError(list, rec())).toMatch(/at most 6/)
    expect(capError([list[0]], { ...list[0], id: 'ca-ffffffffffffffff' })).toMatch(/already attached/)
    expect(capError(list, rec({ trip: T2 }))).toBeNull()
  })
})

describe('device store: scope + history isolation', () => {
  it('another history, evaluation or sign-in never sees the attachment; reads never create the database', async () => {
    const idb = new IDBFactory()
    const sa = createChartStore({ scope: A, idb })
    expect(await sa.list(PRIMARY_HISTORY_ID)).toEqual({ records: [], unreadable: 0 })
    expect((await idb.databases()).map((d) => d.name)).toEqual([]) // nothing created by a read
    const r = rec({ evalId: 'e-00000000000000aa' })
    expect((await sa.add(r)).ok).toBe(true)
    expect((await sa.list(PRIMARY_HISTORY_ID)).records.map((x) => x.id)).toEqual([r.id])
    expect((await sa.list(PRIMARY_HISTORY_ID, 'e-00000000000000aa')).records).toHaveLength(1)
    expect((await sa.list(PRIMARY_HISTORY_ID, 'e-00000000000000bb')).records).toHaveLength(0)
    expect((await sa.list(H2)).records).toHaveLength(0)
    expect((await createChartStore({ scope: B, idb }).list(PRIMARY_HISTORY_ID)).records).toHaveLength(0)
    expect(createChartStore({ scope: null, idb }).available).toBe(false)
    expect((await idb.databases()).map((d) => d.name)).toEqual([chartsDbName(A)])
  })
  it('limits re-checked in the transaction; remove and relink', async () => {
    const idb = new IDBFactory()
    const s = createChartStore({ scope: A, idb })
    const r = rec()
    expect((await s.add(r)).ok).toBe(true)
    expect(await s.add({ ...r, id: 'ca-eeeeeeeeeeeeeeee' })).toEqual({ ok: false, message: 'this screenshot is already attached to this trade' })
    const ext = trip('Eval A', 'NQZ6', 'f1', 'f9')
    expect((await s.relink(PRIMARY_HISTORY_ID, r.id, T2)).ok).toBe(false) // another trade: refused
    expect((await s.relink(PRIMARY_HISTORY_ID, r.id, ext)).ok).toBe(true)
    expect((await s.list(PRIMARY_HISTORY_ID)).records[0].link.tripKey).toBe(ext.tripKey)
    expect((await s.remove(H2, r.id)).ok).toBe(false) // not that history's
    expect((await s.remove(PRIMARY_HISTORY_ID, r.id)).ok).toBe(true)
    expect((await s.list(PRIMARY_HISTORY_ID)).records).toEqual([])
  })
  it('a stored record altered on the device is not shown (reported unreadable)', async () => {
    const idb = new IDBFactory()
    const s = createChartStore({ scope: A, idb })
    const r = rec()
    await s.add(r)
    const db = await new Promise((res) => { const q = idb.open(chartsDbName(A)); q.onsuccess = () => res(q.result) })
    const b = new Uint8Array(r.bytes.slice(0)); b[b.length - 1] ^= 1
    await new Promise((res) => { const tx = db.transaction(['attachments'], 'readwrite'); tx.objectStore('attachments').put({ ...r, bytes: b.buffer }); tx.oncomplete = res })
    db.close()
    expect(await s.list(PRIMARY_HISTORY_ID)).toEqual({ records: [], unreadable: 1 })
  })
})

describe('backup file', () => {
  const ctx = { scope: A, historyId: PRIMARY_HISTORY_ID, trips, tripsByKey: byKey(trips) }
  it('round trip into a CLEAN browser restores the same bytes and provenance', async () => {
    const idb = new IDBFactory()
    const s = createChartStore({ scope: A, idb })
    const r1 = rec(), r2 = buildAttachment({ bytes: jpeg(), trip: T2, historyId: PRIMARY_HISTORY_ID, fileName: 'b.jpg', caption: '', id: 'ca-00000000000000ff', now: 5 })
    await s.add(r1); await s.add(r2)
    const { text, counts } = buildBackup((await s.list(PRIMARY_HISTORY_ID)).records, { owner: A, historyId: PRIMARY_HISTORY_ID, createdAt: '2026-11-20T00:00:00.000Z' })
    expect(counts).toEqual({ attachments: 2, bytes: r1.size + r2.size })
    expect(JSON.parse(text).kind).toBe(CA_KIND)
    const p = parseBackup(text)
    expect(p.error).toBeUndefined()
    const clean = createChartStore({ scope: A, idb: new IDBFactory() })
    const plan = planRestore([], p, ctx)
    expect(plan.status).toBe('ok')
    expect((await clean.restore(PRIMARY_HISTORY_ID, plan.add)).ok).toBe(true)
    const back = (await clean.list(PRIMARY_HISTORY_ID)).records
    expect(back.map((x) => [x.id, x.sha256, x.fileName, x.caption]).sort()).toEqual([r1, r2].map((x) => [x.id, x.sha256, x.fileName, x.caption]).sort())
    expect(new Uint8Array(back.find((x) => x.id === r1.id).bytes)).toEqual(new Uint8Array(r1.bytes))
    // additive: restoring again adds nothing; a same-id different copy keeps THIS device's
    expect(planRestore(back, p, ctx)).toMatchObject({ status: 'ok', add: [], same: 2 })
  })
  it('tampered, foreign or malformed files are refused whole', () => {
    const r = rec()
    const { text } = buildBackup([r], { owner: A, historyId: PRIMARY_HISTORY_ID })
    const o = JSON.parse(text)
    expect(parseBackup(JSON.stringify({ ...o, createdAt: 'x' })).error).toMatch(/checksum/)
    // re-sealed tamper: the image no longer matches its own checksum
    const bad = { ...o, attachments: [{ ...o.attachments[0], caption: 'changed', sha256: '0'.repeat(64) }] }
    expect(parseBackup(JSON.stringify(bad)).error).toMatch(/checksum/)
    expect(parseBackup('not json').error).toMatch(/not JSON/)
    expect(parseBackup(JSON.stringify({ kind: CA_KIND, version: 2 })).error).toMatch(/unsupported/)
    expect(parseBackup(JSON.stringify({ kind: 'other' })).error).toMatch(/not a chart-attachments backup/)
  })
  it('a re-sealed backup whose image was swapped for an SVG is refused by the content checks', async () => {
    const { canonical } = await import('./archive.js')
    const r = rec()
    const { text } = buildBackup([r], { owner: A, historyId: PRIMARY_HISTORY_ID })
    const { payloadSha256, ...body } = JSON.parse(text) // eslint-disable-line no-unused-vars
    const s = svg()
    body.attachments[0] = { ...body.attachments[0], data: toBase64(s), size: s.length, sha256: sha256BytesHex(s) }
    body.counts.bytes = s.length
    const resealed = JSON.stringify({ ...body, payloadSha256: sha256BytesHex(new TextEncoder().encode(canonical(body))) })
    expect(parseBackup(resealed).error).toMatch(/image is malformed|does not match|nothing was restored/)
  })
  it('owner / evaluation / history checks', () => {
    const r = rec()
    const p = parseBackup(buildBackup([r], { owner: A, historyId: PRIMARY_HISTORY_ID, evalId: 'e-00000000000000aa' }).text)
    expect(planRestore([], p, { ...ctx, scope: B }).status).toBe('other-user')
    expect(planRestore([], p, { ...ctx, evalId: 'e-00000000000000bb' }).status).toBe('other-evaluation')
    expect(planRestore([], p, { ...ctx, historyId: H2 }).status).toBe('other-history')
    // into another history only on confirmation, and only for trades found there
    const across = planRestore([], p, { ...ctx, historyId: H2, acrossHistories: true })
    expect(across).toMatchObject({ status: 'ok', skipped: 0 })
    expect(across.add[0].h).toBe(H2)
    expect(planRestore([], p, { ...ctx, historyId: H2, acrossHistories: true, trips: [T2], tripsByKey: byKey([T2]) })).toMatchObject({ status: 'ok', add: [], skipped: 1 })
    // same id, different content: this device's copy is kept
    expect(planRestore([{ ...r, caption: 'mine' }], p, ctx)).toMatchObject({ add: [], kept: [r.id] })
  })
})

describe('erase', () => {
  it('the scope\'s chart attachments are listed, counted and erased with its Lab histories; another sign-in\'s are kept', async () => {
    const idb = new IDBFactory()
    await createChartStore({ scope: A, idb }).add(rec())
    await createChartStore({ scope: B, idb }).add(rec())
    expect((await listScopeDatabases(idb, A)).names).toEqual([chartsDbName(A)])
    expect((await inventoryLocal(idb, A)).histories.records).toBe(1)
    const res = await eraseLocal(idb, A)
    expect(res.histories).toEqual({ deleted: 1, blocked: 0, failed: 0 })
    expect((await inventoryLocal(idb, A)).histories.count).toBe(0)
    expect((await createChartStore({ scope: A, idb }).list(PRIMARY_HISTORY_ID)).records).toEqual([])
    expect((await createChartStore({ scope: B, idb }).list(PRIMARY_HISTORY_ID)).records).toHaveLength(1)
  })
  it('found without indexedDB.databases() too', async () => {
    const idb = new IDBFactory()
    await createChartStore({ scope: A, idb }).add(rec())
    const noList = { open: idb.open.bind(idb), deleteDatabase: idb.deleteDatabase.bind(idb) }
    expect((await listScopeDatabases(noList, A)).names).toEqual([chartsDbName(A)])
    expect(scopeDbName(A)).not.toBe(chartsDbName(A))
  })
})

describe('candle coverage: ES / MES charted, the 14 other roots say so', () => {
  it.each(ROOTS.filter((r) => r !== 'ES' && r !== 'MES'))('%s: unavailable, explained, screenshot offered', (root) => {
    const c = candleCoverage(`${root}Z6`)
    expect(c.candles).toBe(false)
    expect(c.text).toContain(`historical candles are unavailable for ${root} (${root}Z6)`)
    expect(c.text).toMatch(/never estimates one\. Attach a screenshot/)
  })
  it('ES and MES quarterly contracts keep the candle chart', () => {
    expect(ROOTS).toHaveLength(16)
    expect(candleCoverage('ESZ6').candles).toBe(true)
    expect(candleCoverage('MESH7').candles).toBe(true)
    expect(candleCoverage('ESF7').candles).toBe(false) // not a quarterly month
  })
})

describe('sha256Bytes (review/sha256.js stays pinned to the accepted base)', () => {
  it('equals sha256Hex over the same UTF-8 bytes', () => {
    for (const t of ['', 'abc', 'chart ✓ 2026', 'x'.repeat(200)]) expect(sha256BytesHex(new TextEncoder().encode(t))).toBe(sha256Hex(t))
  })
})
