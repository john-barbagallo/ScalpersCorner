// SERVER RESET — "Download this device's Lab backup first" on the device-predates-reset lock screen (UX review M2).
// The same verified one-file bundle as Account histories → "Download all histories" (review/historyBundle.js), built
// from the history manager: every listed history exported, packed, READ BACK, then offered. The cockpit is locked here
// (the Lab is not mounted), so there is no pending Lab save to finish first. No React, no console, no network.
import { prepareHistoryBundle } from '../review/historyBundle.js'
import { collectBundleCharts, bundleChartsUnchanged } from '../review/chartAttachmentStore.js'

// manager: review/histories.js createHistoryManager(...) (started). download(bytes, name, type): export/download.js.
// charts + scope (owner decision 2026-11-20): the trade screenshots go in the same file (history bundle version 2);
// screenshots that could not be read are named in the result, never reported as included.
// -> { ok: true, name, files, charts: summary | null } | { ok: false, message }
export async function downloadDeviceBackup(manager, { download, commit = 'unknown', now = () => new Date(), charts = null, scope = null } = {}) {
  if (!manager || typeof download !== 'function') return { ok: false, message: 'this browser’s histories are not available' }
  try {
    if (manager.state.phase !== 'ready') await manager.reload()
    const before = manager.state.registry
    if (!before || !Array.isArray(before.histories) || !before.histories.length) return { ok: false, message: 'there is no history on this device' }
    const items = {}
    for (const h of before.histories) {
      const r = await manager.exportBackup(h.id)
      if (r.ok) { items[h.id] = { kind: 'ok', text: r.text }; continue }
      const d = await manager.describe(h.id)
      items[h.id] = d && d.kind === 'empty' ? { kind: 'empty' } : { kind: 'unreadable', message: r.message }
    }
    const createdAt = now().toISOString()
    const cc = charts ? await collectBundleCharts(charts, before.histories.map((h) => h.id), { owner: scope, createdAt }) : null
    const res = prepareHistoryBundle(before, items, { createdAt, commit, ...(cc ? { owner: scope, charts: cc.charts } : {}) })
    if (res.error) return { ok: false, message: res.unreadable ? 'some histories could not be read' : String(res.error) }
    if (cc && !(await bundleChartsUnchanged(charts, cc.fps, { owner: scope, createdAt }))) return { ok: false, message: 'a screenshot was added or removed while the backup was made — try again' }
    download(res.bytes, res.name, 'application/zip')
    return { ok: true, name: res.name, files: res.manifest.counts.files, charts: res.charts }
  } catch { return { ok: false, message: 'the histories could not be read safely' } }
}
