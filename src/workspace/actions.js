// V2.2 EVALUATION WORKSPACES — the owner's actions, each a short sequence of SAFE steps (no React).
// Every step only ADDS: the evaluation list is created or moved forward one revision, links are added on this device,
// assignments are created (never deleted), device notes are copied (never moved). An interrupted sequence is resumed
// by running it again: each step recognises what is already done.
import { planSetup, planStartFresh, evalById } from './evaluations.js'
import { writeCloudRegistry, assignRecord } from './cloudStore.js'
import { copyLegacyLocal } from './localScope.js'
import { isScope } from '../review/storageScope.js'

// the setup plan kept on this device between "write the list" and "link this device" (a reload in between resumes)
export const pendingKey = (scope) => (isScope(scope) ? `tc-ws-setup-${scope}` : null)
export function readPending(raw) {
  try {
    const p = JSON.parse(raw)
    return p && p.v === 1 && p.links && typeof p.links === 'object' ? p : null
  } catch { return null }
}

// SET UP evaluation workspaces from this device's histories.
// input: { names, types } for unnamed / untyped histories; proposals: evidence.proposeCloud(...).proposals the owner
// reviewed; localPicks: { notes, reflections } proposals (localScope.copyLegacyLocal picks).
// -> { ok, step, message, assigned, copied }
export async function setupWorkspaces({ uid, histories, scope, get, set, input = {}, proposals = [], localPicks = null, now = new Date() }) {
  const st = histories.state
  if (st.phase !== 'ready') return { ok: false, step: 'ready', message: 'the histories on this device cannot be read right now' }
  let pending = readPending(get(pendingKey(scope)))
  if (!pending) {
    const plan = planSetup(st.registry, { names: input.names, types: input.types, now })
    if (plan.error) return { ok: false, step: 'input', message: plan.error }
    pending = { v: 1, links: plan.links, registry: plan.registry }
    if (!set(pendingKey(scope), JSON.stringify(pending))) return { ok: false, step: 'pending', message: 'this browser refused to save the setup plan — nothing was changed' }
    try { await writeCloudRegistry(uid, plan.registry, 0) } catch (e) {
      set(pendingKey(scope), null)
      return { ok: false, step: 'list', message: e && e.code === 'workspace-conflict' ? 'workspaces were already set up from another device or tab — reload to see them' : 'the evaluation list could not be saved — nothing was changed' }
    }
  }
  return finishSetup({ uid, histories, scope, get, set, pending, proposals, localPicks })
}

// The steps after the list exists: link this device, apply the reviewed assignments, copy the reviewed notes.
export async function finishSetup({ uid, histories, scope, get, set, pending, proposals = [], localPicks = null }) {
  const st = histories.state
  const toLink = Object.fromEntries(Object.entries(pending.links).filter(([h]) => !st.links[h]))
  if (Object.keys(toLink).length) {
    const l = await histories.linkEvaluations(toLink)
    if (!l.ok) return { ok: false, step: 'link', message: `the evaluation list was saved, but this device's histories could not be linked (${l.message}) — open this page again to finish` }
  }
  // an unnamed history on this device takes its evaluation's name (the V2.1 rename: names are not identity)
  for (const h of histories.state.phase === 'ready' ? histories.state.registry.histories : []) {
    const e = !h.label && pending.registry && pending.registry.evaluations.find((x) => x.id === pending.links[h.id])
    if (e) await histories.editHistory(h.id, { label: e.label, type: e.type })
  }
  set(pendingKey(scope), null)
  const a = await assignMany(uid, proposals.map((p) => ({ collection: p.collection, docId: p.docId, evalId: p.evalId, basis: 'evidence', evidence: p.evidence })))
  const c = localPicks ? copyLegacyLocal(get, set, scope, localPicks) : { copied: 0, kept: 0, failed: 0 }
  const problems = [a.failed ? `${a.failed} record assignment${a.failed === 1 ? '' : 's'} could not be saved (they stay unassigned; apply them again below)` : null, c.error || null].filter(Boolean)
  return { ok: problems.length === 0, step: problems.length ? 'assign' : 'done', message: problems.join('; '), assigned: a.done, copied: c.copied }
}

// assignments one by one (each its own transaction); 'same' counts as done. -> { done, failed }
export async function assignMany(uid, items) {
  let done = 0, failed = 0
  for (const it of items) {
    try { await assignRecord(uid, it); done++ } catch { failed++ }
  }
  return { done, failed }
}

// START FRESH in workspace mode: first the cloud (the current evaluation archived, a new one current), then this
// device's history, then the link. If the device step fails, the device is 'behind' and catchUpDevice finishes it.
export async function startFreshWorkspace({ uid, ws, histories, input, flushLab, now = new Date() }) {
  if (ws.device !== 'ok') return { ok: false, message: 'bring this device up to date first (see the bar at the top)' }
  const p = planStartFresh(ws.registry, { label: input.label, type: input.type, now })
  if (p.error) return { ok: false, message: p.error }
  try { await writeCloudRegistry(uid, p.registry, ws.registry.revision) } catch (e) {
    return { ok: false, message: e && e.code === 'workspace-conflict' ? 'the evaluation list was changed on another device or tab — it has been reloaded; try again' : 'the new evaluation could not be saved; nothing was changed' }
  }
  return startDeviceHistory({ histories, input, flushLab, evalId: p.id, after: 'started' })
}

// This device's current history belongs to an evaluation that is no longer current (started fresh elsewhere): archive it
// here too and start an empty one for the current evaluation.
export async function catchUpDevice({ ws, histories, flushLab, previousLabel }) {
  const cur = ws.activeEval
  if (!cur) return { ok: false, message: 'the current evaluation is not known' }
  return startDeviceHistory({ histories, input: { label: cur.label, type: cur.type, previousLabel, previousType: 'other' }, flushLab, evalId: cur.id, after: 'caught-up' })
}

async function startDeviceHistory({ histories, input, flushLab, evalId, after }) {
  const r = await histories.startFresh({ label: input.label, type: input.type, previousLabel: input.previousLabel, previousType: input.previousType, broker: input.broker || null }, flushLab)
  if (!r.ok) return { ok: false, cloudDone: true, message: `the evaluation is saved in the cloud, but this device's history could not be started (${r.message}) — use “Bring this device up to date” to finish` }
  const l = await histories.linkEvaluations({ [r.id]: evalId })
  if (!l.ok) return { ok: false, cloudDone: true, id: r.id, message: `this device's history was started but not linked (${l.message}) — link it under Evaluation workspaces` }
  return { ok: true, id: r.id, after }
}

// Link histories on this device to evaluations the owner chose (a second device, or a resumed setup).
export async function linkDevice({ histories, ws, picks }) {
  const local = histories.state.phase === 'ready' ? histories.state.registry.histories : []
  for (const [h, e] of Object.entries(picks)) {
    const ev = evalById(ws.registry, e), lh = local.find((x) => x.id === h)
    if (!ev || !lh) return { ok: false, message: 'choose an evaluation from the list for each history' }
    // the device's current history <-> the current evaluation; an archived history <-> an archived evaluation only
    if ((ev.status === 'active') !== (lh.status === 'active')) return { ok: false, message: 'a current history can only belong to the current evaluation, an archived one to an archived evaluation' }
  }
  const l = await histories.linkEvaluations(picks)
  return l.ok ? { ok: true } : { ok: false, message: l.message }
}
