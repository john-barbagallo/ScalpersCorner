// CLOUD HISTORY P1 — which local histories on this device were OPENED FROM A CLOUD COPY (read-only on this device).
// PURE. The panel records { [cloudHistoryId]: { localId, payloadSha256, revision } } under tc-cloud-opened-<scope>.
// Such a history is review-only here: it is never sent back to the cloud from this device and never offers Journal sync
// (the device that imported the trades adds them to the Journal). Unreadable -> treated as none opened (the panel's own
// list then simply opens the copy again).
export const openedKey = (scope) => (scope ? `tc-cloud-opened-${scope}` : null)
export function readOpened(raw) {
  let o
  try { o = JSON.parse(raw || 'null') } catch { return {} }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return {}
  const out = {}
  for (const [hid, v] of Object.entries(o)) if (/^th-[0-9a-f]{32}$/.test(hid) && v && typeof v.localId === 'string') out[hid] = { localId: v.localId, payloadSha256: typeof v.payloadSha256 === 'string' ? v.payloadSha256 : null, revision: Number.isSafeInteger(v.revision) ? v.revision : null }
  return out
}
// local history ids opened from the cloud (a Set)
export const openedLocalIds = (raw) => new Set(Object.values(readOpened(raw)).map((v) => v.localId))
