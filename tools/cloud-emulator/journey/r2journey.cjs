// SC-R2 cloud-sync journey: local emulators (demo-ch), synthetic account and CSVs only, isolated browser contexts. Two tabs and
// the handover between them, a conflict chosen on each side (PC, phone 390, phone 320), offline during a round (before the cloud
// took the change, and after it did), the evaluation switched during a round. One fresh account and emulator: user-r2.json.
const { chromium } = require('playwright-core')
const path = require('path'), fs = require('fs'), crypto = require('crypto')
const EXE = path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1248', 'chrome-win64', 'chrome.exe')
const user = JSON.parse(fs.readFileSync(path.join(__dirname, 'user-r2.json'), 'utf8'))
const URL = process.env.APP_URL, OUT = path.join(__dirname, 'r2-shots'); fs.mkdirSync(OUT, { recursive: true })
const FS = process.env.FS_HOST || '127.0.0.1:8287'
const DB = `http://${FS}/v1/projects/demo-ch/databases/(default)/documents`, ADMIN = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }
const results = [], BJ = 'browser-journeys', MO = 'mobile'
const check = (group, id, ok, detail = '') => { results.push({ group, id, ok: ok === true, detail: String(detail).slice(0, 200) }); console.log(ok === true ? 'PASS' : 'FAIL', group, id, String(detail).slice(0, 200)) }
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex'), served = new Set(), waits = [], errs = []
const watch = (p) => { p.on('pageerror', (e) => errs.push(e.message)); p.on('response', (x) => { if (x.request().resourceType() === 'document' && x.status() === 200) waits.push(x.body().then((b) => served.add(sha(b))).catch(() => served.add('unread'))) }) }
const waitFor = async (fn, ms = 60000, step = 500) => { const t0 = Date.now(); for (;;) { const v = await Promise.resolve(fn()).catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return v; await new Promise((r) => setTimeout(r, step)) } }
const DAY = '2026-03-03'

// ---- the cloud as the emulator holds it (admin reads; admin writes only to switch the evaluation) ----
const docs = async (rel) => ((await (await fetch(`${DB}/${rel}?pageSize=300`, { headers: ADMIN })).json()).documents || [])
const heads = () => docs(`users/${user.uid}/histories`)
const rev = async () => { const d = (await heads())[0]; return d ? Number(d.fields.revision.integerValue) : null }
const filesIn = async () => { const d = (await heads())[0]; return d ? ((d.fields.importOrder.arrayValue || {}).values || []).length : 0 }

// ---- the app ----
async function signIn(p, first = true) {
  watch(p)
  await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 })
  if (first) { await p.waitForSelector('input[type=email]', { timeout: 60000 }); await p.fill('input[type=email]', user.email); await p.fill('input[type=password]', user.password); await p.click('button[type=submit]') }
  await p.waitForSelector('#view-tab-today', { timeout: 60000 })
  await p.waitForTimeout(1500)
  const skip = p.getByRole('button', { name: 'Skip for now' }); if (await skip.count()) await skip.first().click()
}
const go = async (p, k) => { await p.evaluate((id) => document.getElementById(id).click(), `view-tab-${k}`); await p.waitForTimeout(500) }
async function accounts(p) { // the same screen the chip or the menu opens
  if (await p.locator('[data-testid=ch-chip]').count()) await p.locator('[data-testid=ch-chip]').click()
  else { await p.getByRole('button', { name: /Account & tools/ }).first().click(); await p.locator('#app-menu .app__menu-item', { hasText: 'Accounts & backup' }).first().click() }
  await p.waitForSelector('[data-testid=cloud-history]', { state: 'visible', timeout: 30000 })
}
async function importCsv(p, file) {
  await go(p, 'lab')
  const name = p.getByPlaceholder('e.g. TPT 50K eval'); if (await name.count() && await name.first().isVisible() && !(await name.first().inputValue())) await name.first().fill('Eval A')
  const mine = p.getByRole('checkbox', { name: /This CSV is from/ }); if (await mine.count() && await mine.first().isVisible() && !(await mine.first().isChecked())) await mine.first().check()
  await p.setInputFiles('input[aria-label="Performance CSV file"]', path.join(__dirname, file)); await p.waitForTimeout(2500)
}
const csvFiles = async (p) => { await go(p, 'lab'); const m = (await p.locator('#view-panel-lab').innerText()).match(/(\d+) CSV files?/); return m ? Number(m[1]) : 0 }
const daily = async (p) => { await go(p, 'lab'); await p.evaluate(() => document.getElementById('lab-tab-daily').click()); await p.waitForTimeout(400) }
const feeBox = (p) => p.locator(`input[aria-label="Fees for ${DAY}"]`).first()
async function setFee(p, v) { await daily(p); await feeBox(p).fill(v); await feeBox(p).press('Enter'); await p.waitForTimeout(1500) }
const fee = async (p) => { await daily(p); return feeBox(p).inputValue() }
const chip = async (p) => ((await p.locator('[data-testid=ch-chip]').getAttribute('aria-label', { timeout: 2000 }).catch(() => '')) || '')
const synced = (p, ms = 45000) => waitFor(async () => /Cloud sync: Synced \d/.test(await chip(p)) && chip(p), ms)
async function turnOn(p) {
  await accounts(p); await p.click('[data-testid=ch-prepare]'); await p.waitForSelector('[data-testid=ch-plan]', { timeout: 30000 })
  await p.click('[data-testid=ch-consent]'); await p.click('[data-testid=ch-run]')
  return synced(p, 90000)
}
async function phone(b, w) {
  const ctx = await b.newContext({ viewport: { width: w, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' })
  const p = await ctx.newPage(); await signIn(p)
  await accounts(p); await p.click('[data-testid=ch-list]'); await p.waitForSelector('[data-testid=ch-use-here]', { timeout: 30000 }); await p.click('[data-testid=ch-use-here]')
  await p.click('[data-testid=ch-use-consent]'); await p.click('[data-testid=ch-use-confirm]') // P3: it asks first, like turning sync on
  return { ctx, p, on: await synced(p) }
}
// what a phone shows: the page is not wider than the screen, the named controls are on it
const fits = (p, w) => p.evaluate((x) => document.documentElement.scrollWidth <= x + 1 && Math.round(visualViewport.width) === x, w)
const onScreen = (loc, w) => loc.evaluate((el, x) => { el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.left >= 0 && r.right <= x && r.height >= 24 && Boolean(t && (el === t || el.contains(t))) }, w)
// one round stopped at its commit: 'before' = the cloud never got it; 'after' = the cloud took it and the answer was lost
async function cutAtCommit(ctx, how) {
  let cut = false
  const h = async (r) => {
    if (cut || r.request().method() !== 'POST') return r.continue().catch(() => {})
    cut = true
    if (how === 'after') await r.fetch().catch(() => {})
    await ctx.setOffline(true); await r.abort('internetdisconnected').catch(() => {})
  }
  await ctx.route(/documents:commit/, h)
  return { done: () => waitFor(() => cut, 60000), off: () => ctx.unroute(/documents:commit/, h) }
}
// the same fee typed on both devices while `away` is offline -> a conflict shown on `away`
async function conflict(away, here, mine, theirs) {
  await away.ctx.setOffline(true); await setFee(away.p, mine)
  const r0 = await rev(); await setFee(here.p, theirs); await waitFor(async () => (await rev()) > r0)
  await away.ctx.setOffline(false)
  await waitFor(async () => /Choose/.test(await chip(away.p)), 60000)
  const label = await chip(away.p), kept = [await fee(away.p), await fee(here.p)]
  await accounts(away.p); await away.p.waitForSelector('[data-testid=ch-sync-conflicts]', { timeout: 30000 })
  const said = (await away.p.locator('[data-testid=ch-sync-conflicts]').innerText()).replace(/\s+/g, ' ')
  const named = said.includes(`Fees for ${DAY}`) && said.includes(`$${mine}`) && said.includes(`$${theirs}`)
  return { label, kept, said: said.slice(0, 120), ok: /Choose/.test(label) && kept[0] === mine && kept[1] === theirs && named }
}

async function tabs(b) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } })
  let a = await ctx.newPage(); await signIn(a); await importCsv(a, 'mon.csv')
  const on = await turnOn(a)
  check(BJ, 'r2-synced-is-shown-with-the-time-of-a-verified-round', Boolean(on), on)
  let t = await ctx.newPage(); await signIn(t, false)
  check(BJ, 'r2-second-tab-says-another-tab-syncs', Boolean(await waitFor(async () => /Other tab/.test(await chip(t)), 30000)), await chip(t))
  await accounts(t)
  check(BJ, 'r2-second-tab-offers-no-sync-controls-it-cannot-run', await t.locator('[data-testid=ch-sync-now]').isDisabled() && await t.locator('[data-testid=ch-sync-pause]').isDisabled())
  await a.close()
  const lead = await synced(t, 30000)
  check(BJ, 'r2-leader-closed-the-second-tab-takes-over', Boolean(lead), lead || await chip(t))
  const r0 = await rev(); await importCsv(t, 'tue.csv')
  check(BJ, 'r2-the-new-leader-sends-its-import', Boolean(await waitFor(async () => (await rev()) > r0 && (await filesIn()) === 2)), `cloud revision ${r0} -> ${await rev()}`)
  const t3 = await ctx.newPage(); await signIn(t3, false)
  await waitFor(async () => /Other tab/.test(await chip(t3)), 30000)
  await t.goto('about:blank')
  const lead3 = await synced(t3, 30000)
  check(BJ, 'r2-leader-navigated-away-the-next-tab-takes-over', Boolean(lead3), lead3 || await chip(t3))
  await t.close()
  return { ctx, p: t3 }
}

async function devices(b, pc) {
  const ph = await phone(b, 390)
  check(BJ, 'r2-phone-390-joins', Boolean(ph.on), ph.on)
  check(MO, '390px-r2-chip-no-page-scroll', await fits(ph.p, 390) && await onScreen(ph.p.locator('[data-testid=ch-chip]'), 390))
  await synced(pc.p)
  const c1 = await conflict(ph, pc, '1.11', '2.22')
  check(BJ, 'r2-conflict-on-the-phone-nothing-overwritten', c1.ok, JSON.stringify(c1))
  check(MO, '390px-r2-conflict-no-page-scroll', await fits(ph.p, 390))
  check(MO, '390px-r2-conflict-choices-on-screen', await onScreen(ph.p.locator('[data-testid=ch-keep-mine]').first(), 390) && await onScreen(ph.p.locator('[data-testid=ch-keep-theirs]').first(), 390))
  await ph.p.screenshot({ path: path.join(OUT, 'conflict-390.png') })
  await ph.p.locator('[data-testid=ch-keep-mine]').first().tap()
  const k1 = await waitFor(async () => (await fee(pc.p)) === '1.11')
  check(BJ, 'r2-phone-keeps-its-own-the-pc-receives-it', Boolean(k1) && (await fee(ph.p)) === '1.11', `${await fee(pc.p)} / ${await fee(ph.p)}`)

  const ph3 = await phone(b, 320)
  check(BJ, 'r2-phone-320-joins', Boolean(ph3.on), ph3.on)
  check(MO, '320px-r2-chip-no-page-scroll', await fits(ph3.p, 320) && await onScreen(ph3.p.locator('[data-testid=ch-chip]'), 320))
  const c2 = await conflict(ph3, pc, '3.33', '4.44')
  check(BJ, 'r2-conflict-on-the-320-phone-nothing-overwritten', c2.ok, JSON.stringify(c2))
  check(MO, '320px-r2-conflict-no-page-scroll', await fits(ph3.p, 320))
  check(MO, '320px-r2-conflict-choices-on-screen', await onScreen(ph3.p.locator('[data-testid=ch-keep-mine]').first(), 320) && await onScreen(ph3.p.locator('[data-testid=ch-keep-theirs]').first(), 320))
  await ph3.p.screenshot({ path: path.join(OUT, 'conflict-320.png') })
  await ph3.p.locator('[data-testid=ch-keep-theirs]').first().tap()
  const k2 = await waitFor(async () => (await fee(ph3.p)) === '4.44')
  check(BJ, 'r2-phone-takes-the-pc-s-value', Boolean(k2) && (await fee(pc.p)) === '4.44', await fee(ph3.p))
  await synced(ph3.p); await ph3.ctx.setOffline(true)
  check(MO, '320px-r2-offline-no-page-scroll', Boolean(await waitFor(async () => /Offline/.test(await chip(ph3.p)), 40000)) && await fits(ph3.p, 320))
  await ph3.ctx.close()

  const c3 = await conflict(pc, ph, '5.55', '6.66')
  check(BJ, 'r2-conflict-on-the-pc-nothing-overwritten', c3.ok, JSON.stringify(c3))
  await pc.p.locator('[data-testid=ch-keep-theirs]').first().click()
  const k3 = await waitFor(async () => (await fee(pc.p)) === '6.66')
  check(BJ, 'r2-pc-takes-the-phone-s-value', Boolean(k3) && (await fee(ph.p)) === '6.66', await fee(pc.p))
  await synced(ph.p); await synced(pc.p)

  // offline during a round: the cloud never got it
  let before = await rev(); let cut = await cutAtCommit(ph.ctx, 'before')
  await importCsv(ph.p, 'wed.csv'); const was = await cut.done()
  const off = await waitFor(async () => /Offline/.test(await chip(ph.p)), 40000)
  check(BJ, 'r2-offline-during-a-round-said-nothing-sent-file-kept', Boolean(was) && Boolean(off) && (await rev()) === before && (await csvFiles(ph.p)) === 3, `${await chip(ph.p)}; revision ${before} -> ${await rev()}`)
  check(MO, '390px-r2-offline-no-page-scroll', Boolean(off) && await fits(ph.p, 390))
  await cut.off(); await ph.ctx.setOffline(false)
  check(BJ, 'r2-back-online-the-round-is-finished-and-the-pc-has-the-file', Boolean(await waitFor(async () => (await filesIn()) === 3, 90000)) && Boolean(await waitFor(async () => (await csvFiles(pc.p)) === 3)), `cloud files ${await filesIn()}`)
  await synced(ph.p); await synced(pc.p)
  // offline during a round: the cloud took it, the answer was lost
  before = await rev(); cut = await cutAtCommit(ph.ctx, 'after')
  await setFee(ph.p, '7.77'); const was2 = await cut.done()
  const took = await waitFor(async () => (await rev()) === before + 1, 20000)
  await cut.off(); await ph.ctx.setOffline(false)
  const ok = await synced(ph.p, 90000)
  await waitFor(async () => (await fee(pc.p)) === '7.77')
  check(BJ, 'r2-answer-lost-the-change-is-there-once-and-no-conflict', Boolean(was2) && Boolean(took) && Boolean(ok) && (await rev()) === before + 1 && (await fee(pc.p)) === '7.77' && (await fee(ph.p)) === '7.77', `revision ${before} -> ${await rev()}; ${await chip(ph.p)}`)
  check(BJ, 'r2-still-one-history-and-three-files-in-the-cloud', (await heads()).length === 1 && (await filesIn()) === 3, `${(await heads()).length} / ${await filesIn()}`)
  await ph.ctx.close(); await pc.ctx.close()
}

async function evaluation(b) {
  await fetch(`http://${FS}/emulator/v1/projects/demo-ch/databases/(default)/documents`, { method: 'DELETE', headers: ADMIN }) // the local emulator's synthetic documents
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }), p = await ctx.newPage()
  await signIn(p); await importCsv(p, 'mon.csv'); await p.waitForTimeout(1500)
  await accounts(p)
  await p.getByRole('button', { name: 'Set up evaluation workspaces…' }).click()
  const row = p.locator('[data-testid=ws-setup] .ws-row').first()
  if (await row.locator('input').count()) await row.locator('input').fill('Eval A')
  if (await row.locator('select').count()) await row.locator('select').selectOption('tpt-eval')
  await p.waitForSelector('[data-testid=ws-preview]', { timeout: 30000 })
  await p.getByRole('button', { name: /^Set up — nothing is deleted/ }).click()
  await p.waitForSelector('[data-testid=ws-panel]', { timeout: 30000 })
  await turnOn(p)
  const head = (await heads())[0], first = head && head.fields.evalId && head.fields.evalId.stringValue
  check(BJ, 'r2-the-cloud-copy-belongs-to-the-evaluation', Boolean(first), first)
  // the evaluation is switched (as another device would) while this tab's round is at its commit
  const before = await rev(); let cut = false
  const W = `${DB}/users/${user.uid}/workspace/evaluations`
  await ctx.route(/documents:commit/, async (r) => {
    if (cut || r.request().method() !== 'POST') return r.continue().catch(() => {})
    cut = true
    const d = await (await fetch(W, { headers: ADMIN })).json(), f = d.fields, now = new Date().toISOString(), next = 'e-' + '2'.repeat(16), ev = f.evaluations.mapValue.fields
    ev[f.activeId.stringValue].mapValue.fields.status = { stringValue: 'archived' }; ev[f.activeId.stringValue].mapValue.fields.archivedAt = { stringValue: now }
    ev[next] = { mapValue: { fields: { label: { stringValue: 'Eval B' }, type: { stringValue: 'tpt-eval' }, status: { stringValue: 'active' }, createdAt: { stringValue: now }, archivedAt: { nullValue: null }, origin: { stringValue: 'fresh' } } } }
    f.activeId = { stringValue: next }; f.revision = { integerValue: String(Number(f.revision.integerValue) + 1) }; f.updatedAt = { timestampValue: now }
    const w = await fetch(W, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: f }) })
    console.log('evaluation switched during the round:', w.status)
    await new Promise((x) => setTimeout(x, 1500)); await r.continue().catch(() => {})
  })
  await importCsv(p, 'tue.csv'); await waitFor(() => cut, 60000)
  const said = await waitFor(async () => /Stopped/.test(await chip(p)), 30000)
  check(BJ, 'r2-evaluation-switched-during-a-round-stopped-and-said', cut && Boolean(said), await chip(p))
  check(BJ, 'r2-evaluation-switched-nothing-more-sent', (await rev()) === before && (await filesIn()) === 1, `revision ${before} -> ${await rev()}, cloud files ${await filesIn()}`)
  await ctx.unroute(/documents:commit/)
  await p.getByRole('button', { name: 'Bring this device up to date' }).click(); await p.waitForTimeout(4000)
  await accounts(p)
  const look = p.getByRole('button', { name: 'Look back' }).first()
  const kept = await look.count() ? (await look.click(), await p.waitForTimeout(2500), await csvFiles(p)) : -1
  check(BJ, 'r2-the-previous-evaluation-keeps-both-files-on-the-device', kept === 2, `${kept} files`)
  const back = p.getByRole('button', { name: 'Back to current evaluation' }).first(); if (await back.count()) { await back.click(); await p.waitForTimeout(2000) }
  await importCsv(p, 'wed.csv'); const inNew = await csvFiles(p); await p.waitForTimeout(12000) // longer than the send delay
  check(BJ, 'r2-the-new-evaluation-s-cloud-is-not-written', inNew === 1 && (await heads()).length === 1 && (await rev()) === before && (await filesIn()) === 1, `${inNew} file here; ${(await heads()).length} cloud histories, revision ${await rev()}`)
  await ctx.close()
}

;(async () => {
  const b = await chromium.launch({ executablePath: EXE })
  // a part that stops leaves its later checks unaccounted for: the receipt fails
  const part = async (name, fn) => { try { return await fn() } catch (e) { console.log(`${name} stopped: ${e.message.split('\n')[0]}`); return null } }
  const pc = await part('tabs', () => tabs(b))
  if (pc) await part('devices', () => devices(b, pc))
  await part('evaluation', () => evaluation(b))
  check(BJ, 'r2-no-uncaught-page-error', errs.length === 0, errs.join(' | '))
  await b.close(); await Promise.all(waits)
  fs.writeFileSync(path.join(__dirname, 'r2-run.json'), JSON.stringify({ script: 'tools/cloud-emulator/journey/r2journey.cjs', scriptSha256: sha(fs.readFileSync(__filename)), servedIndex: [...served], checks: results }, null, 2))
  console.log(`${results.filter((r) => r.ok).length}/${results.length} PASS`)
})()
