// Owner decision 2026-11-20: the pre-erase backup ("Download all histories" / the lock screen's "Download this device's
// Lab backup") holds the trade screenshots and everything needed to put them back on their trades. Isolated proof:
// synthetic histories + synthetic images in fake-indexeddb -> bundle -> device erase -> CLEAN browser restore -> the same
// images on the same trades. Plus: version-1 bundles unchanged when there are no screenshots, incomplete backups are
// never presented as complete, tampering refused, other sign-ins / other histories isolated. No network.
import { describe, it, expect } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { emptyState } from './store.js'
import { prepareArchive, parseArchive } from './archive.js'
import { deriveLab } from './index.js'
import { importText, SYNTHETIC_CSV } from '../test/fixtures/review/fixtures.js'
import { prepareHistoryBundle, verifyHistoryBundle, buildZip, readZip, chartsLine, chartsMissingLine, BUNDLE_VERSION, BUNDLE_VERSION_CHARTS } from './historyBundle.js'
import { planBundleRestore, planBundleCharts, describeChartsRestore } from './bundleRestore.js'
import { createChartStore, chartsDbName, collectBundleCharts, bundleChartsUnchanged } from './chartAttachmentStore.js'
import { buildAttachment, linkOf, attachmentsForTrip, buildBackup } from './chartAttachments.js'
import { createHistoryManager } from './histories.js'
import { labStorageScope } from './storageScope.js'
import { eraseLocal, listScopeDatabases } from '../erase/local.js'
import { downloadDeviceBackup } from '../erase/deviceBackup.js'
import { png, jpeg } from '../test/fixtures/chartImages.js'

const A = labStorageScope('synthetic-owner-a'), B = labStorageScope('synthetic-other-b')
const CREATED = '2026-11-20T12:00:00.000Z'
const archiveOf = (account, id) => {
  const s = importText(emptyState(), SYNTHETIC_CSV, { accountLabel: account, fileName: `${account}.csv` }).state
  const { text, error } = prepareArchive(s, { archiveId: id, revision: 1, savedAt: '2026-11-19T21:30:00.000Z', commit: 'test' }, {})
  expect(error).toBeUndefined()
  return text
}
const TEXT = archiveOf('Synthetic NT Eval', 'th-' + 'd'.repeat(32))
const LAB = deriveLab(parseArchive(TEXT).restored.state)
let n = 0
const shot = (trip, historyId, bytes = png(6, 4, 4, n)) => {
  const r = buildAttachment({ bytes, trip, historyId, fileName: `shot-${n}.png`, caption: `synthetic ${n}`, now: 1_763_000_000_000 + n, id: `ca-${String(n++).padStart(16, '0')}` })
  expect(r.error).toBeUndefined()
  return r
}

// A device with one archived history holding the synthetic trades + two screenshots on two different trades.
async function device() {
  const idb = new IDBFactory()
  const manager = createHistoryManager({ scope: A, idb, channelName: null })
  await manager.start()
  const r = await manager.restoreAsArchived(TEXT, { label: 'NT eval (synthetic)', previousLabel: 'Original' })
  expect(r.ok).toBe(true)
  const charts = createChartStore({ scope: A, idb })
  const [t1, t2] = LAB.trips
  expect(t1 && t2).toBeTruthy()
  const s1 = shot(t1, r.id), s2 = shot(t2, r.id, jpeg(5, 3))
  expect((await charts.add(s1)).ok).toBe(true)
  expect((await charts.add(s2)).ok).toBe(true)
  return { idb, manager, charts, hid: r.id, shots: [s1, s2], trips: [t1, t2] }
}
const download = () => { const got = {}; return { got, fn: (bytes, name) => { got.bytes = bytes; got.name = name } } }

describe('pre-erase backup holds the screenshots: backup -> erase -> clean-browser restore', () => {
  it('the same images come back on the same trades, with their provenance', async () => {
    const d = await device()
    const dl = download()
    const res = await downloadDeviceBackup(d.manager, { download: dl.fn, commit: 'test', now: () => new Date(CREATED), charts: d.charts, scope: A })
    expect(res.ok).toBe(true)
    expect(res.charts).toEqual({ included: 2, imageBytes: d.shots[0].size + d.shots[1].size, complete: true, missing: [] })
    expect(chartsLine(res.charts)).toMatch(/includes all 2 trade screenshots/)
    const v = verifyHistoryBundle(dl.got.bytes)
    expect(v.ok).toBe(true)
    expect(v.manifest.bundleVersion).toBe(BUNDLE_VERSION_CHARTS)
    expect(v.manifest.chartAttachments).toMatchObject({ owner: A, complete: true, counts: { files: 1, attachments: 2 } })

    // erase this device (the Lab histories AND the screenshots database)
    expect((await listScopeDatabases(d.idb, A)).names).toContain(chartsDbName(A))
    const er = await eraseLocal(d.idb, A)
    expect(er.ok ?? true).toBeTruthy()
    expect((await createChartStore({ scope: A, idb: d.idb }).list(d.hid)).records).toEqual([])

    // a CLEAN browser: restore the whole bundle
    const idb2 = new IDBFactory()
    const m2 = createHistoryManager({ scope: A, idb: idb2, channelName: null })
    await m2.start()
    const plan = planBundleRestore(dl.got.bytes)
    expect(plan.ok).toBe(true)
    expect(plan.charts).toEqual({ owner: A, complete: true, attachments: 2 })
    const it0 = plan.items.find((x) => x.state === 'saved')
    expect(it0.chartsState).toBe('saved')
    const r = await m2.restoreAsArchived(it0.text, { label: it0.label, type: it0.type, previousLabel: 'Original' })
    expect(r.ok).toBe(true)
    expect(r.id).not.toBe(d.hid) // a new archived history on the new device
    const c2 = createChartStore({ scope: A, idb: idb2 })
    const p = planBundleCharts((await c2.list(r.id)).records, it0.charts, { scope: A, targetId: r.id })
    expect(p).toMatchObject({ status: 'ok', same: 0, kept: 0 })
    expect(p.add).toHaveLength(2)
    expect((await c2.restore(r.id, p.add)).ok).toBe(true)
    expect(describeChartsRestore(it0, p)).toBe('screenshots: 2 restored')

    // same bytes, checksums, provenance; each on ITS trade of the restored history
    const back = (await c2.list(r.id)).records
    const lab2 = deriveLab(parseArchive((await m2.exportBackup(r.id)).text).restored.state)
    for (const [i, s] of d.shots.entries()) {
      const b = back.find((x) => x.id === s.id)
      expect(b).toBeTruthy()
      expect([b.sha256, b.fileName, b.caption, b.addedAt, b.mime, b.size]).toEqual([s.sha256, s.fileName, s.caption, s.addedAt, s.mime, s.size])
      expect(new Uint8Array(b.bytes)).toEqual(new Uint8Array(s.bytes))
      expect(b.link).toEqual(linkOf(d.trips[i]))
      const trip2 = lab2.tripsByKey[d.trips[i].tripKey]
      expect(trip2).toBeTruthy()
      expect(attachmentsForTrip(back, trip2, lab2.tripsByKey, lab2.trips).filter((x) => x.state === 'linked').map((x) => x.rec.id)).toEqual([s.id])
    }
    // restoring the same bundle again adds nothing (additive, no duplicates)
    expect(planBundleCharts(back, it0.charts, { scope: A, targetId: r.id })).toMatchObject({ status: 'ok', add: [], same: 2 })
  })

  it('another sign-in cannot restore the screenshots (histories are device files; screenshots stay with their owner)', async () => {
    const d = await device()
    const dl = download()
    await downloadDeviceBackup(d.manager, { download: dl.fn, now: () => new Date(CREATED), charts: d.charts, scope: A })
    const it0 = planBundleRestore(dl.got.bytes).items.find((x) => x.state === 'saved')
    const p = planBundleCharts([], it0.charts, { scope: B, targetId: 'h-00000000000000aa' })
    expect(p.status).toBe('other-user')
    expect(describeChartsRestore(it0, p)).toMatch(/another sign-in/)
  })

  it('a screenshot that cannot be read is NAMED as missing — the backup is never called complete', async () => {
    const d = await device()
    // damage one stored image on the device
    const db = await new Promise((res) => { const q = d.idb.open(chartsDbName(A)); q.onsuccess = () => res(q.result) })
    const bad = new Uint8Array(d.shots[0].bytes.slice(0)); bad[bad.length - 1] ^= 1
    await new Promise((res) => { const tx = db.transaction(['attachments'], 'readwrite'); tx.objectStore('attachments').put({ ...d.shots[0], bytes: bad.buffer }); tx.oncomplete = res })
    db.close()
    const dl = download()
    const res = await downloadDeviceBackup(d.manager, { download: dl.fn, now: () => new Date(CREATED), charts: d.charts, scope: A })
    expect(res.ok).toBe(true)
    expect(res.charts.complete).toBe(false)
    expect(res.charts.included).toBe(1)
    expect(res.charts.missing).toEqual([{ id: d.hid, label: 'NT eval (synthetic)', count: 1 }])
    expect(chartsLine(res.charts)).toMatch(/but not all of them/)
    expect(chartsMissingLine(res.charts)).toMatch(/1 screenshot could not be read.*NOT in this file/)
    const v = verifyHistoryBundle(dl.got.bytes)
    expect(v.manifest.chartAttachments.complete).toBe(false)
    expect(v.manifest.chartAttachments.histories[0]).toMatchObject({ state: 'incomplete', missing: 1, attachments: 1 })
    const readme = new TextDecoder().decode(readZip(dl.got.bytes).entries.find((e) => e.name === 'README.txt').bytes)
    expect(readme).toMatch(/INCOMPLETE/)
    const plan = planBundleRestore(dl.got.bytes)
    expect(plan.charts.complete).toBe(false)
    const it0 = plan.items.find((x) => x.state === 'saved')
    expect(describeChartsRestore(it0, { status: 'ok', add: [{}], same: 0, kept: 0 })).toMatch(/1 restored \(the backup says 1 screenshot could not be read/)
  })

  it('a screenshots database that cannot be opened is reported as unreadable, not as "no screenshots"', async () => {
    const d = await device()
    const broken = { snapshot: async () => ({ kind: 'failed' }) }
    const dl = download()
    const res = await downloadDeviceBackup(d.manager, { download: dl.fn, now: () => new Date(CREATED), charts: broken, scope: A })
    expect(res.ok).toBe(true)
    expect(res.charts.complete).toBe(false)
    expect(res.charts.missing.every((x) => x.count === null)).toBe(true)
    expect(chartsMissingLine(res.charts)).toMatch(/its screenshots could not be read/)
    expect(verifyHistoryBundle(dl.got.bytes).manifest.chartAttachments.histories.every((h) => h.state === 'unreadable' && h.file === null)).toBe(true)
  })

  it('a screenshot added while the backup is made refuses the backup (interrupted / changing export)', async () => {
    const d = await device()
    const ids = d.manager.state.registry.histories.map((h) => h.id)
    const cc = await collectBundleCharts(d.charts, ids, { owner: A, createdAt: CREATED })
    expect(await bundleChartsUnchanged(d.charts, cc.fps, { owner: A, createdAt: CREATED })).toBe(true)
    expect((await d.charts.add(shot(d.trips[0], d.hid, png(7, 7, 4, 99)))).ok).toBe(true)
    expect(await bundleChartsUnchanged(d.charts, cc.fps, { owner: A, createdAt: CREATED })).toBe(false)
  })

  it('no screenshots on the device: the bundle stays version 1, byte-identical in format to before', async () => {
    const idb = new IDBFactory()
    const manager = createHistoryManager({ scope: A, idb, channelName: null })
    await manager.start()
    expect((await manager.restoreAsArchived(TEXT, { label: 'x', previousLabel: 'Original' })).ok).toBe(true)
    const dl = download(), dl0 = download()
    const res = await downloadDeviceBackup(manager, { download: dl.fn, now: () => new Date(CREATED), charts: createChartStore({ scope: A, idb }), scope: A })
    const res0 = await downloadDeviceBackup(manager, { download: dl0.fn, now: () => new Date(CREATED) })
    expect(res.charts).toEqual({ included: 0, imageBytes: 0, complete: true, missing: [] })
    expect(res0.charts).toBe(null)
    expect(chartsLine(res0.charts)).toMatch(/not in it/)
    expect(verifyHistoryBundle(dl.got.bytes).manifest.bundleVersion).toBe(BUNDLE_VERSION)
    expect(dl.got.bytes).toEqual(dl0.got.bytes) // identical to a bundle made without reading screenshots at all
  })
})

describe('bundle v2 verification refuses damage', () => {
  it('a changed, removed or unlisted screenshots file fails the whole bundle', async () => {
    const d = await device()
    const dl = download()
    await downloadDeviceBackup(d.manager, { download: dl.fn, now: () => new Date(CREATED), charts: d.charts, scope: A })
    const entries = readZip(dl.got.bytes).entries.map((e) => ({ name: e.name, bytes: new Uint8Array(e.bytes) }))
    const shotFile = entries.find((e) => e.name.startsWith('screenshots/'))
    expect(shotFile).toBeTruthy()
    // removed
    expect(verifyHistoryBundle(buildZip(entries.filter((e) => e !== shotFile))).error).toMatch(/missing/)
    // altered (a valid chart backup, but another one)
    const other = new TextEncoder().encode(buildBackup([d.shots[1]], { owner: A, historyId: d.hid, createdAt: CREATED }).text)
    expect(verifyHistoryBundle(buildZip(entries.map((e) => (e === shotFile ? { name: e.name, bytes: other } : e)))).error).toMatch(/size|checksum/)
    // an extra unlisted file
    expect(verifyHistoryBundle(buildZip([...entries, { name: 'screenshots/99-extra.json', bytes: other }])).error).toMatch(/not listed/)
  })
  it('prepareHistoryBundle refuses screenshots of another owner or history', async () => {
    const d = await device()
    const reg = d.manager.state.registry
    const items = {}
    for (const h of reg.histories) { const r = await d.manager.exportBackup(h.id); items[h.id] = r.ok ? { kind: 'ok', text: r.text } : { kind: 'empty' } }
    const { charts } = await collectBundleCharts(d.charts, reg.histories.map((h) => h.id), { owner: A, createdAt: CREATED })
    expect(prepareHistoryBundle(reg, items, { createdAt: CREATED, commit: 't', owner: B, charts }).error).toMatch(/another history/)
    const swapped = Object.fromEntries(Object.keys(charts).map((k) => [k, charts[d.hid]]))
    expect(prepareHistoryBundle(reg, items, { createdAt: CREATED, commit: 't', owner: A, charts: swapped }).error).toMatch(/another history/)
  })
})

describe('Gate 1 review fixes', () => {
  it('restore never overwrites a same-id screenshot kept under ANOTHER history (refused, the other history unchanged)', async () => {
    const d = await device()
    const other = 'h-00000000000000ee'
    const moved = d.shots.map((s) => ({ ...s, h: other }))
    const r = await d.charts.restore(other, moved)
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/already kept under another account history/)
    expect((await d.charts.list(d.hid)).records.map((x) => x.id).sort()).toEqual(d.shots.map((s) => s.id).sort())
    expect((await d.charts.list(other)).records).toEqual([])
  })
  it('one history whose screenshots do not pack is named unreadable; the bundle is still made for the rest', async () => {
    const d = await device()
    const reg = d.manager.state.registry
    const items = {}
    for (const h of reg.histories) { const r = await d.manager.exportBackup(h.id); items[h.id] = r.ok ? { kind: 'ok', text: r.text } : { kind: 'empty' } }
    const { charts } = await collectBundleCharts(d.charts, reg.histories.map((h) => h.id), { owner: A, createdAt: CREATED })
    charts[d.hid] = { kind: 'ok', text: '{"not":"a chart backup"}', unreadable: 0 }
    const res = prepareHistoryBundle(reg, items, { createdAt: CREATED, commit: 't', owner: A, charts })
    expect(res.error).toBeUndefined()
    expect(res.charts.complete).toBe(false)
    expect(res.charts.missing).toEqual([{ id: d.hid, label: 'NT eval (synthetic)', count: null }])
    expect(verifyHistoryBundle(res.bytes).ok).toBe(true)
  })
  it('a relink or caption change during the export is detected (fingerprint covers the link and caption)', async () => {
    const d = await device()
    const ids = d.manager.state.registry.histories.map((h) => h.id)
    const cc = await collectBundleCharts(d.charts, ids, { owner: A, createdAt: CREATED })
    const t = d.trips[0]
    expect((await d.charts.relink(d.hid, d.shots[0].id, { ...t, tripKey: t.tripKey + '-ext' })).ok).toBe(true)
    expect(await bundleChartsUnchanged(d.charts, cc.fps, { owner: A, createdAt: CREATED })).toBe(false)
  })
  it('a browser without device storage: "no screenshots", not "incomplete"', async () => {
    const s = createChartStore({ scope: A, idb: null })
    expect(await s.snapshot('h-00000000000000aa', { owner: A, createdAt: CREATED })).toEqual({ kind: 'none', fp: '' })
  })
})
