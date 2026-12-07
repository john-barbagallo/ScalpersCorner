// READ-ONLY reset state: users/{uid}/meta/reset as the rules let the owner read it. No React, no console, no network
// call of its own. Shared by the full reset client (resetClient.js, erase-enabled builds) and the erase watch's reader
// (appCloud.js appResetWatch), which every build ships: the watch stamps writes with the reset generation and locks a
// tab after a reset made elsewhere, without the reset request or any destructive step being in the bundle.

const nn = (v) => Number.isSafeInteger(v) && v >= 0

// -> { generation, state, cutoffAt, ... } | { none: true, generation: 0 } | { unavailable: true }
export async function readResetMeta(readMetaDoc) {
  if (typeof readMetaDoc !== 'function') return { unavailable: true }
  let d
  try { d = await readMetaDoc() } catch { return { unavailable: true } }
  if (!d) return { none: true, generation: 0 }
  if (!nn(d.generation)) return { unavailable: true }
  const state = d.state === 'done' ? 'done' : d.state === 'running' ? 'running' : d.state === 'sealing' ? 'sealing' : 'failed'
  return { generation: d.generation, state, requestId: typeof d.requestId === 'string' ? d.requestId : null, cutoffAt: typeof d.cutoffAt === 'string' ? d.cutoffAt : null, sealAt: typeof d.sealAt === 'string' ? d.sealAt : null, sealMode: typeof d.sealMode === 'string' ? d.sealMode : null, positionBasis: typeof d.positionBasis === 'string' ? d.positionBasis : null, boundaryBasis: typeof d.boundaryBasis === 'string' ? d.boundaryBasis : null, boundaryVerified: d.state === 'done' ? d.boundaryVerified === true : null, sealTradeDate: d.sealSession && typeof d.sealSession.tradeDate === 'string' ? d.sealSession.tradeDate : null, importFromAt: typeof d.importFromAt === 'string' ? d.importFromAt : null, firstBackup: d.firstBackup && typeof d.firstBackup.sha256 === 'string' ? { sha256: d.firstBackup.sha256, counts: d.firstBackup.counts || null } : Array.isArray(d.backups) && d.backups[0] && typeof d.backups[0].sha256 === 'string' ? { sha256: d.backups[0].sha256, counts: d.backups[0].counts || null } : null, sealBlocked: typeof d.sealBlocked === 'string' ? d.sealBlocked : null, sealBlockedAt: typeof d.sealBlockedAt === 'string' ? d.sealBlockedAt : null, lastError: typeof d.lastError === 'string' ? d.lastError : null }
}

// The erase watch's cloud reader: readMeta only (guard.js uses nothing else).
export const createResetMetaReader = (readMetaDoc) => ({ readMeta: () => readResetMeta(readMetaDoc) })
