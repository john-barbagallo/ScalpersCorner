// TEST-ONLY Functions entry for the members emulator suite (the reset suite's ruling-6 pattern). NEVER deployed: it lives
// under tools/, and run.cjs copies it as index.js into a TEMPORARY functions tree (tools/members-emulator/.out/functions,
// gitignored) next to a copy of the real functions/index.js renamed index.prod.js. Production functions/ carries no hook
// (guard test: functions/members-policy.test.js); the members handler takes its seams only as a function argument (deps),
// and this wrapper is the only place that turns request headers into them.
// Honoured only inside the Functions emulator, on a demo- project, with MEMBERS_TEST_HOOKS=1 in the temporary tree's env:
//   the owner uid: MEMBERS_TEST_OWNER_UID (exec mode) or the synthetic one (the rules copy swaps the owner literal for the
//   same value),
//   x-members-test-now: <epoch ms>  -> the handler's clock (expiry and rate-limit windows)
//   x-members-test-nokey: 1         -> no WEB_API_KEY (the "not sent" delivery path)
const { onRequest } = require('firebase-functions/v2/https')
const prod = require('./index.prod.js')

function depsFrom(req) {
  if (process.env.FUNCTIONS_EMULATOR !== 'true' || process.env.MEMBERS_TEST_HOOKS !== '1') return {}
  if (!String(process.env.GCLOUD_PROJECT || '').startsWith('demo-')) return {}
  const deps = { ownerUid: process.env.MEMBERS_TEST_OWNER_UID || 'synthetic-owner-uid' }
  const n = Number(req.headers && req.headers['x-members-test-now'])
  if (Number.isFinite(n) && n > 0) deps.now = () => n
  if (req.headers && req.headers['x-members-test-nokey'] === '1') deps.config = { webApiKey: '', appUrl: '' }
  return deps
}

module.exports = {
  ...prod,
  // the same function with the same options, the handler given the test seams
  members: onRequest(prod._membersOptions(), (req, res) => prod._handleMembers(req, res, depsFrom(req))),
}
