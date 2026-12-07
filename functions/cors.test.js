// S-L7 CORS of resetTradingData, IN-PROCESS (the Functions emulator forces CORS open with its enableCors debug feature,
// so the origin list can only be checked outside it — see tools/reset-functions-emulator NOTE). No network.
import { describe, it, expect, beforeAll } from 'vitest'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'

let fn
beforeAll(() => {
  process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-cors'
  delete process.env.FIREBASE_DEBUG_FEATURES
  // the reset is on HOLD and not exported (release-holds.js): the same options and handler, wrapped as the export would be
  const require = createRequire(import.meta.url)
  const index = require('./index.js')
  fn = require('firebase-functions/v2/https').onRequest(index._resetOptions(), (req, res) => index._handleReset(req, res))
})
function preflight(origin) {
  return new Promise((resolve) => {
    const headers = {}
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      setHeader(k, v) { headers[k.toLowerCase()] = v }, getHeader(k) { return headers[k.toLowerCase()] }, removeHeader(k) { delete headers[k.toLowerCase()] },
      end() { this.emit('finish'); resolve({ status: this.statusCode, headers }) },
      status(c) { this.statusCode = c; return this }, json() { this.end() }, send() { this.end() },
    })
    const req = { method: 'OPTIONS', url: '/', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } }
    fn(req, res)
  })
}
describe('resetTradingData CORS (origin list)', () => {
  it('the Hosting origins and preview channels are allowed', async () => {
    for (const o of ['https://your-project-id.web.app', 'https://your-project-id.firebaseapp.com', 'https://your-project-id--pr-7-abc12.web.app']) {
      expect((await preflight(o)).headers['access-control-allow-origin']).toBe(o)
    }
  })
  it('any other origin gets no grant', async () => {
    for (const o of ['https://evil.example', 'https://your-project-id.web.app.evil.example', 'http://your-project-id.web.app', 'null']) {
      expect((await preflight(o)).headers['access-control-allow-origin']).toBeUndefined()
    }
  })
})
