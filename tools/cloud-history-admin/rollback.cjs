// CLOUD HISTORY P1 — MIGRATION ROLLBACK (Admin SDK). Removes the CLOUD COPIES of one user's trading histories — the head
// and every nested document (evidence, parts, records), orphaned head paths included — and nothing else: no fill, Journal
// entry, session, setting or device copy is touched, and the PC's own history files are never involved.
//
//   node tools/cloud-history-admin/rollback.cjs --project demo-ch --uid <uid> [--history th-…] [--apply]
//
// * DRY RUN by default: prints what would be removed (counts only, never content). --apply removes it, then reads back
//   and fails unless nothing is left.
// * demo- projects (local emulator) only — unless CLOUD_HISTORY_ROLLBACK_AUTHORIZED equals the exact project id, which
//   the owner sets ONLY after authorizing a production rollback in writing. Never run against production otherwise.
// firebase-admin 14 has no namespace API (SC-024): the modular entry points
const { initializeApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')

function args(argv) {
  const o = { apply: false }
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--apply') o.apply = true
    else if (a === '--project') o.project = argv[++i]
    else if (a === '--uid') o.uid = argv[++i]
    else if (a === '--history') o.history = argv[++i]
    else throw new Error(`unknown argument ${a}`)
  }
  return o
}

async function inventory(db, uid, only) {
  const heads = (await db.collection(`users/${uid}/histories`).listDocuments()).filter((h) => !only || h.id === only)
  const rows = []
  for (const h of heads) {
    let evidence = 0, chunks = 0
    for (const e of await h.collection('imports').listDocuments()) { evidence++; chunks += (await e.collection('chunks').count().get()).data().count }
    const records = (await h.collection('records').count().get()).data().count
    const snap = await h.get()
    rows.push({ historyId: h.id, head: snap.exists ? (snap.data().status || '?') : 'missing (orphaned parts)', evidence, chunks, records })
  }
  return { heads, rows }
}

async function main() {
  const o = args(process.argv)
  if (!o.project || !o.uid) throw new Error('usage: --project <id> --uid <uid> [--history th-…] [--apply]')
  if (o.history && !/^th-[0-9a-f]{32}$/.test(o.history)) throw new Error('--history must be a th-… id')
  const authorized = process.env.CLOUD_HISTORY_ROLLBACK_AUTHORIZED === o.project
  if (!o.project.startsWith('demo-') && !authorized) throw new Error(`refused: ${o.project} is not a demo- project and no written authorization is recorded for it`)
  if (o.project.startsWith('demo-') && !process.env.FIRESTORE_EMULATOR_HOST) throw new Error('refused: a demo- project needs the local emulator (FIRESTORE_EMULATOR_HOST)')
  initializeApp({ projectId: o.project })
  const db = getFirestore()
  const before = await inventory(db, o.uid, o.history)
  console.log(JSON.stringify({ project: o.project, mode: o.apply ? 'apply' : 'dry-run', histories: before.rows }, null, 2))
  if (!o.apply) return
  for (const h of before.heads) await db.recursiveDelete(h)
  const after = await inventory(db, o.uid, o.history)
  const left = after.rows.reduce((n, r) => n + 1 + r.evidence + r.chunks + r.records, 0)
  console.log(JSON.stringify({ removed: before.rows.length, left }))
  if (left !== 0) { console.error('NOT COMPLETE: documents remain — run again'); process.exitCode = 1 }
}
main().catch((e) => { console.error(e.message); process.exitCode = 1 })
