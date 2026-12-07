// Track A rehearsal on the EMULATOR (demo-erase): the owner-run CLI steps of OWNER_ONE_TIME_RESET_PROCEDURE.md against
// synthetic uids. Never touches a real project (refuses any non-demo project id).
const { spawnSync, spawn } = require('child_process')
// RETIRED (ruling F): kept only as the historical emulator rehearsal of the retired Track A procedure. Hard guard: a
// demo- project and a local emulator host, or it refuses.
const { guardOrExit } = require('./guard.cjs')
const PROJECT = guardOrExit({ project: process.argv[2] || 'demo-erase' })
const HOST = process.env.FIRESTORE_EMULATOR_HOST
const base = `http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents`
const admin = { Authorization: 'Bearer owner' }
const OWNER = 'synthetic-owner-uid', OTHER = 'synthetic-other-uid'
const log = (...a) => console.log(...a)
async function seed(uid, col, n, prefix = 'd') {
  for (let i = 0; i < n; i += 200) {
    const writes = []
    for (let j = i; j < Math.min(n, i + 200); j++) writes.push({ update: { name: `projects/${PROJECT}/databases/(default)/documents/users/${uid}/${col}/${prefix}${j}`, fields: { synthetic: { booleanValue: true } } } })
    const r = await fetch(`${base}:commit`, { method: 'POST', headers: admin, body: JSON.stringify({ writes }) })
    if (!r.ok) throw new Error('seed ' + r.status)
  }
}
async function count(uid, col) {
  const r = await fetch(`${base}/users/${uid}:runQuery`, { method: 'POST', headers: admin, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: col }] } }) })
  return (await r.json()).filter((x) => x.document).length
}
async function fastCount(uid, col) {
  const r = await fetch(`${base}/users/${uid}:runAggregationQuery`, { method: 'POST', headers: admin, body: JSON.stringify({ structuredAggregationQuery: { structuredQuery: { from: [{ collectionId: col }] }, aggregations: [{ alias: 'n', count: {} }] } }) })
  const j = await r.json()
  return Number(j[0].result.aggregateFields.n.integerValue)
}
const COLS = ['journal', 'shadow', 'fills']
async function snapshot(label) {
  const o = {}
  for (const u of [OWNER, OTHER]) for (const c of [...COLS, 'meta']) o[`${u === OWNER ? 'owner' : 'other'}/${c}`] = await count(u, c)
  log(label, JSON.stringify(o))
  return o
}
const cli = (path) => spawnSync('firebase', ['firestore:delete', path, '--recursive', '--force', '--project', PROJECT], { shell: true, encoding: 'utf8', env: process.env })
;(async () => {
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  await seed(OWNER, 'journal', 40); await seed(OWNER, 'shadow', 12); await seed(OWNER, 'fills', 30); await seed(OWNER, 'meta', 1)
  await seed(OTHER, 'journal', 5); await seed(OTHER, 'shadow', 3); await seed(OTHER, 'fills', 4)
  const before = await snapshot('BEFORE')
  // Step C1-C3: owner-run deletes of exactly the three trading collections (never users/<uid> as a whole)
  for (const c of COLS) { const r = cli(`users/${OWNER}/${c}`); log(`CLI delete ${c}: exit ${r.status}`, (r.stdout || '').trim().split('\n').slice(-1)[0], (r.stderr || '').trim().split('\n').slice(-1)[0]) }
  const after = await snapshot('AFTER ')
  const ok1 = COLS.every((c) => after[`owner/${c}`] === 0) && after['owner/meta'] === before['owner/meta'] && COLS.every((c) => after[`other/${c}`] === before[`other/${c}`])
  log('REHEARSAL 1 (complete deletion + isolation + unrelated record kept):', ok1 ? 'PASS' : 'FAIL')
  // Retry on an already-empty collection (idempotent)
  const again = cli(`users/${OWNER}/journal`)
  log('REHEARSAL 2 (re-run on empty collection): exit', again.status, (await count(OWNER, 'journal')) === 0 ? 'PASS' : 'FAIL')
  // Interruption: a large collection, the CLI killed part-way, then re-run
  await seed(OWNER, 'journal', 20000, 'big')
  const child = spawn('firebase', ['firestore:delete', `users/${OWNER}/journal`, '--recursive', '--force', '--project', PROJECT], { shell: true, env: process.env, stdio: 'ignore' })
  for (let k = 0; k < 300; k++) { const n = await fastCount(OWNER, 'journal'); if (n < 20000) break; await new Promise((r) => setTimeout(r, 20)) }
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { shell: true }); else child.kill('SIGKILL')
  await new Promise((r) => setTimeout(r, 1500))
  const mid = await fastCount(OWNER, 'journal')
  log('after interruption, owner/journal left:', mid)
  const rerun = cli(`users/${OWNER}/journal`)
  const fin = await count(OWNER, 'journal')
  log('REHEARSAL 3 (interrupted then re-run): exit', rerun.status, 'left', fin, fin === 0 && (await count(OTHER, 'journal')) === 5 ? 'PASS' : 'FAIL', mid > 0 && mid < 20000 ? '(interrupted part-way)' : mid === 0 ? '(the first run had already finished before the kill)' : '(nothing deleted before the kill)')
})().catch((e) => { log('ERROR', e.message); process.exit(1) })
