// SC-R1 signed-in journey: local emulators (demo-ch), synthetic account and CSV only, isolated browser contexts. 390 and 320 px.
const { chromium } = require('playwright-core')
const path = require('path'), fs = require('fs'), crypto = require('crypto')
const EXE = path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1248', 'chrome-win64', 'chrome.exe')
const user = JSON.parse(fs.readFileSync(path.join(__dirname, 'user.json'), 'utf8'))
const URL = process.env.APP_URL, OUT = path.join(__dirname, 'r1-shots'); fs.mkdirSync(OUT, { recursive: true })
const scope = 'u-' + crypto.createHash('sha256').update('trading-cockpit/review-lab/storage-scope/v1|' + user.uid).digest('hex').slice(0, 32)
const KEY = `tc-day-notes-${scope}`, RAW = JSON.stringify({ v: 99, notes: { synthetic: 'from a newer build' } })
const results = []
// group and id: the checklists of tools/release/manual.mjs (an id it does not list fails the receipt)
const BJ = 'browser-journeys', MO = 'mobile'
const check = (group, id, ok, detail = '') => { results.push({ group, id, ok: ok === true, detail }); console.log(ok === true ? 'PASS' : 'FAIL', group, id, detail) }
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex'), served = new Set(), waits = []
// the page this browser was really given: its hash must be the artifact's
const watch = (p) => p.on('response', (x) => { if (x.request().resourceType() === 'document' && x.status() === 200) waits.push(x.body().then((b) => served.add(sha(b))).catch(() => served.add('unread'))) })
// against the real screen width: on a phone window.innerWidth grows with an overflowing page
const noScroll = (p) => p.evaluate((w) => document.documentElement.scrollWidth <= w + 1, p.viewportSize().width)
const onScreen = (p, loc) => loc.evaluate((el) => { el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return r.left >= -1 && r.right <= window.innerWidth + 1 && r.height > 0 })
async function signIn(p) {
  await p.goto(URL, { waitUntil: 'networkidle', timeout: 60000 })
  await p.fill('input[type=email]', user.email); await p.fill('input[type=password]', user.password); await p.click('button[type=submit]')
  await p.waitForSelector('#view-tab-today', { timeout: 60000 })
  const skip = p.getByRole('button', { name: 'Skip for now' }); if (await skip.count()) await skip.first().click()
}
const go = async (p, k) => { await p.evaluate((id) => document.getElementById(id).click(), `view-tab-${k}`); await p.waitForTimeout(600) }
// NF-1: the empty Review, with real touches
async function emptyReview(p, w, n) {
  const box = (sel) => p.locator(sel).first().evaluate((e) => { e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height), onTop: Boolean(t && (e === t || e.contains(t))), text: (e.innerText || '').length } })
  const inside = (x) => x.left >= 0 && x.right <= w && x.width > 0 && x.height > 0 && x.onTop
  check(MO, n('review-empty-no-page-scroll'), await noScroll(p), await p.evaluate(() => `page ${document.documentElement.scrollWidth}px wide`))
  const bar = await box('.lab-importbar'), btn = await box('#lab-importbar-btn'), field = await box('#view-panel-lab input[placeholder="e.g. TPT 50K eval"]'), note = await box('#lab-importbar-note')
  check(MO, n('review-empty-import-controls-on-screen'), bar.left >= 0 && bar.right <= w && inside(btn) && btn.height >= 44 && inside(field), JSON.stringify({ bar, btn, field }))
  check(MO, n('review-empty-import-note-visible'), inside(note) && note.text > 40, JSON.stringify(note))
  const taps = []
  for (const k of ['journal', 'insights', 'lab']) { try { await p.tap(`#view-tab-${k}`, { timeout: 4000 }); await p.waitForTimeout(400); taps.push(await p.locator(`#view-panel-${k}`).isVisible()) } catch { taps.push(false) } }
  check(MO, n('review-empty-bottom-navigation-taps'), taps.length === 3 && taps.every(Boolean), taps.join(','))
  let tapped = false
  try { await p.tap('#lab-importbar-btn', { timeout: 4000 }); await p.waitForTimeout(600); tapped = await p.evaluate(() => { const h = document.getElementById('lab-import-h'); return Boolean(h) && document.activeElement === h }) } catch { /* recorded */ }
  check(MO, n('review-empty-import-button-taps'), tapped)
  await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: path.join(OUT, `review-empty-${w}.png`) })
}
async function atWidth(b, w) {
  const ctx = await b.newContext({ viewport: { width: w, height: 844 }, isMobile: true, hasTouch: true })
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); const n = (s) => `${w}px-${s}`
  watch(p)
  await signIn(p)
  const vv = await p.evaluate(() => ({ visual: Math.round(visualViewport.width), screen: screen.width, page: document.documentElement.scrollWidth }))
  check(MO, n('viewport-is-the-device'), vv.visual === w && vv.screen === w, JSON.stringify(vv))
  for (const k of ['today', 'check', 'lab', 'journal', 'insights']) {
    await go(p, k)
    check(BJ, n(`${k}-opens`), await p.locator(`#view-panel-${k}`).isVisible())
    if (k !== 'lab') check(MO, n(`${k}-no-page-scroll`), await noScroll(p), await p.evaluate(() => `page ${document.documentElement.scrollWidth}px wide`))
    else await emptyReview(p, w, n)
  }
  // CSV import
  await go(p, 'lab')
  const name = p.getByPlaceholder('e.g. TPT 50K eval'); if (await name.count() && await name.first().isVisible()) await name.first().fill('Eval A')
  const mine = p.getByRole('checkbox', { name: /This CSV is from/ }); if (await mine.count() && await mine.first().isVisible()) await mine.first().evaluate((el) => { if (!el.checked) el.click() })
  await p.setInputFiles('input[aria-label="Performance CSV file"]', path.join(__dirname, 'mon.csv')); await p.waitForTimeout(3000)
  check(BJ, n('synthetic-csv-imported'), /1 CSV file/.test(await p.locator('#view-panel-lab').innerText()))
  check(MO, n('review-imported-no-page-scroll'), await noScroll(p), await p.evaluate(() => `page ${document.documentElement.scrollWidth}px wide`))
  // SC-031 in the real Session Check
  await go(p, 'check')
  // open the step that holds the Trade plan, the way a trader does: through the control that owns each closed ancestor
  const opened = ['Step 3']; await p.locator('#view-panel-check button', { hasText: 'Risk & size' }).first().click()
  await p.waitForTimeout(800)
  const box = p.locator('[data-testid=sc-stoprisk]'), stop = p.locator('[data-testid=sc-risk-stop]')
  check(BJ, n('stop-field-reachable'), await stop.isVisible(), opened.join(','))
  for (const [unit, re] of [['points', /could mean 1000 or 1[.]000/], ['ticks', /whole/i]]) {
    await box.getByRole('radio', { name: new RegExp(unit, 'i') }).first().evaluate((el) => el.click())
    await p.locator('[data-testid=sc-risk-qty]').fill('1'); await stop.fill('1,000'); await stop.blur(); await p.waitForTimeout(400)
    const out = await p.locator('[data-testid=sc-risk-out]').innerText(), t = await box.innerText()
    check(BJ, n(`stop-1-000-${unit}-not-read-as-a-number`), !out.includes('$') && re.test(unit === 'points' ? t : out + ' ' + await box.locator('.mt-err').allInnerTexts()), out.slice(0, 80))
  }
  await stop.fill('')
  // SC-009: an unreadable record is held, offered, and kept
  await p.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, RAW])
  await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForSelector('[data-testid=record-recovery]', { timeout: 30000 })
  const note = p.locator('[data-testid=record-recovery]')
  check(MO, n('record-notice-no-page-scroll'), await note.isVisible() && await noScroll(p))
  check(MO, n('record-notice-buttons-on-screen'), await onScreen(p, note.getByRole('button', { name: /^Download/ }).first()) && await onScreen(p, note.getByRole('button', { name: /^Set aside/ }).first()))
  check(BJ, n('unreadable-record-untouched'), (await p.evaluate((k) => localStorage.getItem(k), KEY)) === RAW)
  await p.screenshot({ path: path.join(OUT, `record-${w}.png`) })
  await note.getByRole('button', { name: /^Set aside/ }).first().click(); await p.waitForTimeout(500)
  const copy = await p.evaluate((k) => Object.keys(localStorage).filter((x) => x.startsWith('tc-set-aside-' + k)).map((x) => localStorage.getItem(x)), KEY)
  check(BJ, n('set-aside-keeps-an-exact-copy'), copy.length === 1 && copy[0].includes('from a newer build'))
  check(BJ, n('no-uncaught-page-error'), errs.length === 0, errs.join(' | ').slice(0, 120))
  // SC-005: a script that cannot be loaded (release while the tab is open)
  const p2 = await ctx.newPage(); watch(p2); await p2.route('**/CloudSyncHost*', (r) => r.abort())
  await p2.goto(URL, { waitUntil: 'domcontentloaded' }); await p2.waitForSelector('#view-tab-today', { timeout: 60000 }); await p2.waitForTimeout(3000)
  check(BJ, n('sync-script-failure-said'), await p2.getByText('Cloud sync is not running in this tab').first().isVisible())
  check(MO, n('sync-failure-notice-no-page-scroll'), await p2.getByText('Cloud sync is not running in this tab').first().isVisible() && await noScroll(p2))
  await p2.screenshot({ path: path.join(OUT, `chunk-${w}.png`) })
  // the root page: the module of a whole view cannot fail separately, so the root boundary is shown with a broken browser API
  const p3 = await ctx.newPage(); watch(p3); await p3.addInitScript(() => { const m = Object.getOwnPropertyDescriptor(Document.prototype, 'activeElement'); window.__m = m; const f = Intl.DateTimeFormat; window.__break = () => { Intl.DateTimeFormat = function () { throw new Error('synthetic failure 778899') }; Intl.DateTimeFormat.prototype = f.prototype } })
  await p3.goto(URL, { waitUntil: 'domcontentloaded' }); await p3.waitForSelector('#view-tab-today', { timeout: 60000 })
  await p3.evaluate(() => { window.__break() }); await p3.evaluate(() => { const b = document.getElementById('view-tab-check'); if (b) b.click() }); await p3.waitForTimeout(2500)
  const body = await p3.locator('body').innerText()
  check(BJ, n('rendering-failure-not-blank'), body.trim().length > 100, body.slice(0, 80).replace(/\s+/g, ' '))
  const failed = p3.locator('.app-failed')
  const shown = (await failed.count()) === 1
  check(BJ, n('rendering-failure-redacted'), shown && !/778899/.test(body))
  check(MO, n('failure-screen-fits-with-reload'), shown && await onScreen(p3, failed.getByRole('button', { name: 'Reload the app' }).first()) && await noScroll(p3))
  await p3.screenshot({ path: path.join(OUT, `failed-${w}.png`) })
  await ctx.close()
}
;(async () => {
  const b = await chromium.launch({ executablePath: EXE })
  for (const w of [390, 320]) { try { await atWidth(b, w) } catch (e) { console.log(`${w}px stopped: ${e.message.split('\n')[0]}`) } } // its later checks stay unaccounted for: the receipt fails
  await b.close()
  await Promise.all(waits)
  fs.writeFileSync(path.join(__dirname, 'r1-run.json'), JSON.stringify({ script: 'tools/cloud-emulator/journey/r1journey.cjs', scriptSha256: sha(fs.readFileSync(__filename)), servedIndex: [...served], checks: results }, null, 2))
  console.log(`${results.filter((r) => r.ok).length}/${results.length} PASS`)
})()
