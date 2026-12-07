// Journey setup on the LOCAL emulators (demo-ch only): one synthetic owner account, the branch's rules with the owner
// literal swapped to it (in memory). Prints the uid. Never a real project.
const fs = require('fs')
const HOST = '127.0.0.1:8287', AUTH = '127.0.0.1:9398', PROJECT = 'demo-ch'
const RULES = process.argv[2]
;(async () => {
  const email = 'owner@synthetic.test', password = 'synthetic-pass-123'
  let r = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) })
  let j = await r.json()
  if (!j.localId) {
    r = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) })
    j = await r.json()
  }
  const uid = j.localId
  await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ localId: uid, emailVerified: true }) })
  const src = fs.readFileSync(RULES, 'utf8')
  const re = /function owner\(\) \{ return '[^']+'; \}/
  if (!re.test(src)) throw new Error('owner literal not found')
  const content = src.replace(re, `function owner() { return '${uid}'; }`)
  const lr = await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) })
  if (!lr.ok) throw new Error('rules not loaded ' + lr.status + ' ' + (await lr.text()))
  console.log(JSON.stringify({ uid, email, password }))
})().catch((e) => { console.error(e); process.exit(1) })
