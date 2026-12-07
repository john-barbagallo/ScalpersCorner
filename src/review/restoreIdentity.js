// Trade Review Lab — RESTORE IDENTITY CHECK: before a history file replaces the history shown in the Lab, say what the
// file IS relative to that history (same version, newer, older, a separate copy of it, or a different history) and
// whether its identity already belongs to ANOTHER of the trader's histories. PURE: no DOM, no storage, no console.
// Identity = the archive id + content checksum the Trading History Archive v1 already carries (archive.js); nothing new
// is stored. A restore never renames a history: the account list keeps its name, type and place.

// current: the Lab's history identity { archiveId, revision, payloadSha256 } (archiveId null = never saved under one)
// file:    the verified file's meta { archiveId, revision, payloadSha256 }
// hasWork / unsaved: the session holds work / changes since the last save
// others:  identities of the trader's OTHER histories [{ id, label, status, archiveId, payloadSha256, revision } |
//          { id, label, status, unchecked: true } | { id, label, status, empty: true }]
// -> { relation, alsoIn: [{ id, label, status, sameContent }], unchecked: [{ id, label, status }], quiet }
//   relation: 'same' (already loaded, nothing to do) | 'same-unsaved' (this file = the last save; later changes would go)
//             | 'newer' | 'older' | 'diverged' (same history and revision, different content) | 'different' (another
//             history's file) | 'unidentified' (work never saved under an identity) | 'empty' (nothing here at all)
//   quiet: true only when nothing can be replaced and nothing else matches (restore without asking)
export function restoreCheck({ current, file, hasWork, unsaved, others = [] }) {
  const cur = current || {}
  let relation
  if (!cur.archiveId) relation = hasWork ? 'unidentified' : 'empty'
  else if (cur.archiveId !== file.archiveId) relation = 'different'
  else if (cur.payloadSha256 === file.payloadSha256) relation = unsaved ? 'same-unsaved' : 'same'
  else if (file.revision > cur.revision) relation = 'newer'
  else if (file.revision < cur.revision) relation = 'older'
  else relation = 'diverged'
  const alsoIn = []
  const unchecked = []
  for (const o of others) {
    if (o.unchecked) { unchecked.push({ id: o.id, label: o.label, status: o.status }); continue }
    if (o.empty || o.archiveId !== file.archiveId) continue
    alsoIn.push({ id: o.id, label: o.label, status: o.status, sameContent: o.payloadSha256 === file.payloadSha256 })
  }
  return { relation, alsoIn, unchecked, quiet: relation === 'empty' && !alsoIn.length && !unchecked.length }
}

// 'th-1a2b…9f0e' — enough to tell two histories apart on screen, without printing the whole id.
export function shortId(archiveId) {
  const s = String(archiveId || '')
  return /^th-[0-9a-f]{32}$/.test(s) ? `${s.slice(0, 7)}…${s.slice(-4)}` : '—'
}
