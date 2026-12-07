// V2.2 EVALUATION WORKSPACES — the app's view of them (React hook; the decisions live in evaluations.js).
//
//   mode 'legacy'     no evaluation list in the cloud yet (or the rules in force do not know it): V2.1 behaviour, every
//                     record in one workspace, records created WITHOUT an evalId
//   mode 'workspace'  the list exists: the cockpit shows ONE evaluation at a time — the current one, an archived one
//                     (read-only), or the unassigned historical records (read-only)
//   mode 'loading'    the list has not been read yet: nothing is created (a create would not know its evaluation)
// The open workspace follows the Lab's open history (its link on this device); the unassigned records are opened
// explicitly. The device is 'behind' when its current history is linked to an evaluation that is no longer current
// (started fresh on another device) and 'unlinked' when its current history belongs to no evaluation yet.

import { useEffect, useMemo, useState } from 'react'
import { subscribeCloudRegistry, subscribeAssignments } from './cloudStore.js'
import { assignmentMap, evalById, UNASSIGNED } from './evaluations.js'
import { setWriteEval } from './writeEval.js'

export function useWorkspace({ uid, hs, viewId }) {
  const [cloud, setCloud] = useState({ kind: 'loading' })
  const [assignDocs, setAssignDocs] = useState([])
  const [unassignedOpen, setUnassignedOpen] = useState(false)

  useEffect(() => {
    setCloud({ kind: 'loading' })
    setUnassignedOpen(false)
    if (!uid) return undefined
    return subscribeCloudRegistry(uid, (r) => setCloud(r), (err) => setCloud({ kind: 'error', code: (err && err.code) || 'unknown' }))
  }, [uid])
  useEffect(() => {
    setAssignDocs([])
    if (!uid || cloud.kind !== 'ok') return undefined
    return subscribeAssignments(uid, (docs) => setAssignDocs(docs), () => setAssignDocs([]))
  }, [uid, cloud.kind])

  const registry = cloud.kind === 'ok' ? cloud.registry : null
  const assignments = useMemo(() => assignmentMap(assignDocs), [assignDocs])
  // permission-denied: the rules in force predate workspaces (an older ruleset) — the list cannot exist for them
  const mode = !uid ? 'legacy' : cloud.kind === 'ok' ? 'workspace' : cloud.kind === 'none' || (cloud.kind === 'error' && cloud.code === 'permission-denied') ? 'legacy' : cloud.kind === 'loading' ? 'loading' : 'blocked'
  const links = (hs && hs.links) || {}
  const localReg = hs && hs.phase === 'ready' ? hs.registry : null
  const deviceActiveLink = localReg ? links[localReg.activeId] || null : null
  const device = mode !== 'workspace' || !localReg ? 'ok' : !deviceActiveLink ? 'unlinked' : deviceActiveLink !== registry.activeId ? 'behind' : 'ok'

  const viewEvalId = mode !== 'workspace' ? null : unassignedOpen ? UNASSIGNED : (viewId && links[viewId]) || (localReg && viewId === localReg.activeId && device === 'ok' ? registry.activeId : null)
  const viewEval = viewEvalId && viewEvalId !== UNASSIGNED ? evalById(registry, viewEvalId) : null
  const readOnly = mode === 'workspace' && (viewEvalId === UNASSIGNED || !viewEval || viewEval.status !== 'active' || device !== 'ok')
  // what the record filters use; a workspace with no resolvable evaluation shows nothing rather than everything
  const scope = useMemo(() => ({ mode: mode === 'workspace' ? 'workspace' : 'legacy', evalId: viewEvalId || '(none)', assignments }), [mode, viewEvalId, assignments])

  useEffect(() => {
    // creators stamp the CURRENT evaluation; while the list is loading (or unreadable) nothing may be created
    if (mode === 'workspace') setWriteEval(registry.activeId, { readOnly })
    else setWriteEval(null, { readOnly: mode === 'loading' || mode === 'blocked' })
  }, [mode, registry, readOnly])

  return {
    mode, cloud, registry, assignments, assignDocs, links, device, viewEvalId, viewEval, readOnly, scope,
    activeEval: registry ? evalById(registry, registry.activeId) : null,
    unassignedOpen, openUnassigned: () => setUnassignedOpen(true), closeUnassigned: () => setUnassignedOpen(false),
  }
}
