// V2.2.1 members Function: CORS origin list and the instance ceiling, IN-PROCESS (the Functions emulator forces CORS open
// with its enableCors debug feature, so the origin list can only be checked outside it). No network, no database: a
// preflight never reaches the handler, and a POST without a token is refused before any read.
import { describe, it, expect, beforeAll } from 'vitest'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'

let index
beforeAll(() => {
  process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-members-cors'
  delete process.env.FIREBASE_DEBUG_FEATURES
  index = createRequire(import.meta.url)('./index.js')
})
function call(method, origin, extra = {}) {
  return new Promise((resolve) => {
    const headers = {}
    let body
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      setHeader(k, v) { headers[k.toLowerCase()] = v }, getHeader(k) { return headers[k.toLowerCase()] }, removeHeader(k) { delete headers[k.toLowerCase()] },
      end(b) { if (b !== undefined && body === undefined) body = b; this.emit('finish'); resolve({ status: this.statusCode, headers, body }) },
      status(c) { this.statusCode = c; return this }, json(b) { body = b; this.end() }, send(b) { body = b; this.end() }, set(k, v) { this.setHeader(k, v); return this },
    })
    const reqHeaders = method === 'OPTIONS'
      ? { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' }
      : { origin, 'content-type': 'application/json', ...extra }
    index.members({ method, url: '/', headers: reqHeaders, body: { action: 'list' }, get(h) { return reqHeaders[h.toLowerCase()] } }, res)
  })
}
const ALLOWED = ['https://app.example.com', 'https://your-project-id.web.app', 'https://your-project-id.firebaseapp.com', 'https://your-project-id--pr-7-abc12.web.app']
const REFUSED = ['https://evil.example', 'https://www.app.example.com', 'http://app.example.com', 'https://app.example.com.evil.example',
  'https://evilapp.example.com', 'https://app.example.com:8443', 'https://your-project-id.web.app.evil.example', 'http://your-project-id.web.app', 'null']

describe('members CORS (origin list)', () => {
  it('the primary domain, the Hosting fallbacks and preview channels get a grant', async () => {
    for (const o of ALLOWED) expect((await call('OPTIONS', o)).headers['access-control-allow-origin'], o).toBe(o)
  })
  it('any other origin gets no grant (www, http, look-alikes, ports, null)', async () => {
    for (const o of REFUSED) expect((await call('OPTIONS', o)).headers['access-control-allow-origin'], o).toBeUndefined()
  })
  it('a grant never admits: a granted origin without a token is still 401 unauthorized', async () => {
    const r = await call('POST', 'https://app.example.com')
    expect(r.status).toBe(401)
    expect(r.headers['access-control-allow-origin']).toBe('https://app.example.com')
    expect(JSON.stringify(r.body)).toContain('unauthorized')
  })
  it('a refused origin without a token: 401 and no grant', async () => {
    const r = await call('POST', 'https://evil.example')
    expect(r.status).toBe(401)
    expect(r.headers['access-control-allow-origin']).toBeUndefined()
  })
})

describe('members instance ceiling', () => {
  it('maxInstances 10 on the members options and on the deployed endpoint description', () => {
    expect(index._membersOptions().maxInstances).toBe(10)
    expect(index.members.__endpoint.maxInstances).toBe(10)
    expect(index.members.__endpoint.region).toEqual(['us-central1'])
  })
  it('no other function is changed by it: theirs stay the SDK default marker (ResetValue, serialised null), as at 1728ac0', () => {
    for (const f of ['accountSnapshot', 'accountFills', 'vix']) {
      expect(index[f].__endpoint.maxInstances, f).not.toBe(10)
      expect(JSON.stringify(index[f].__endpoint.maxInstances), f).toBe('null')
    }
  })
})
