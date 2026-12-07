// TEST-ONLY Functions entry for the Functions + Hosting emulator suite (review ruling 6, 2026-10-23). NEVER deployed: it
// lives under tools/, and run.cjs copies it as index.js into a TEMPORARY functions tree (tools/reset-functions-emulator/
// .out/functions, gitignored) next to a copy of the real functions/index.js renamed index.prod.js. Production functions/
// carries no fault hook at all (guard test: functions/no-fault-hooks.test.js); the reset handler takes faults only as a
// function argument, and this wrapper is the only place that turns a request header into one.
// Honoured only inside the Functions emulator, on a demo- project, with RESET_TEST_FAULTS=1 in the temporary tree's env.
const { onRequest } = require('firebase-functions/v2/https')
const prod = require('./index.prod.js')

function faultsFrom(req) {
  if (process.env.FUNCTIONS_EMULATOR !== 'true' || process.env.RESET_TEST_FAULTS !== '1') return undefined
  if (!String(process.env.GCLOUD_PROJECT || '').startsWith('demo-')) return undefined
  const f = String((req.headers && req.headers['x-reset-test-fault']) || '')
  if (f === 'throw-after-1') return { throwAfterBatches: 1 }
  if (f === 'exit-after-1') return { afterBatch: () => process.exit(1) }
  return undefined
}

module.exports = {
  ...prod,
  // the same function, the same options (cors, region, secrets), the handler wrapped with the test fault reader
  resetTradingData: onRequest(prod._resetOptions(), (req, res) => {
    const faults = faultsFrom(req)
    return prod._handleReset(req, res, faults ? { faults } : {})
  }),
}
