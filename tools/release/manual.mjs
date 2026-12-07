// THE checklists of the two manual suites, and what a receipt must prove (SC-R1 residual, L-SC-R1-02). A receipt counts only when
// every listed check is there once and true, it names this commit, tree and journey artifact, every page it loaded was that
// artifact's, and it was made by the committed scripts. Anything else cannot establish readiness.
// The journeys drive tools/cloud-emulator/journey/{r1,p2,r2,p3}journey.cjs on LOCAL emulators against the journey artifact
// (journey-artifact.mjs): the candidate built with the released features and the emulator addresses. The production artifact itself
// talks to the real project and is never driven; it is checked by the `artifact` suite.
export const MANUAL_SCHEMA = 'sc-manual-receipt/1'
export const ARTIFACT_SCHEMA = 'sc-journey-artifact/1'
export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

const J = 'tools/cloud-emulator/journey'
const SCRIPTS = [`${J}/r1journey.cjs`, `${J}/p2journey.cjs`, `${J}/r2journey.cjs`, `${J}/p3journey.cjs`]
const WIDTHS = [320, 390]
const at = (list) => WIDTHS.flatMap((w) => list.map((x) => `${w}px-${x}`))
export const CHECKLISTS = Object.freeze({
  'browser-journeys': { scripts: SCRIPTS, checks: [
    ...at(['today-opens', 'check-opens', 'lab-opens', 'journal-opens', 'insights-opens', 'synthetic-csv-imported', 'stop-field-reachable',
      'stop-1-000-points-not-read-as-a-number', 'stop-1-000-ticks-not-read-as-a-number', 'unreadable-record-untouched', 'set-aside-keeps-an-exact-copy',
      'no-uncaught-page-error', 'sync-script-failure-said', 'rendering-failure-not-blank', 'rendering-failure-redacted']),
    'pc-consent-required-before-turning-sync-on', 'pc-sync-on-status-synced', 'pc-header-chip-shows-cloud-synced',
    'phone-uses-the-cloud-history-two-way-into-its-own-current-history', 'phone-header-chip-cloud-synced', 'phone-import-sent-automatically-no-button',
    'pc-shows-the-phone-s-file-in-place-no-reload-no-extra-history', 'pc-still-exactly-one-history-in-accounts-no-archived-copy-added',
    'phone-offline-kept-on-the-device-chip-says-offline', 'phone-back-online-sent-automatically', 'pc-receives-the-offline-file-in-place',
    'r2-synced-is-shown-with-the-time-of-a-verified-round', 'r2-second-tab-says-another-tab-syncs',
    'r2-second-tab-offers-no-sync-controls-it-cannot-run', 'r2-leader-closed-the-second-tab-takes-over',
    'r2-the-new-leader-sends-its-import', 'r2-leader-navigated-away-the-next-tab-takes-over', 'r2-phone-390-joins',
    'r2-conflict-on-the-phone-nothing-overwritten', 'r2-phone-keeps-its-own-the-pc-receives-it', 'r2-phone-320-joins',
    'r2-conflict-on-the-320-phone-nothing-overwritten', 'r2-phone-takes-the-pc-s-value', 'r2-conflict-on-the-pc-nothing-overwritten',
    'r2-pc-takes-the-phone-s-value', 'r2-offline-during-a-round-said-nothing-sent-file-kept',
    'r2-back-online-the-round-is-finished-and-the-pc-has-the-file', 'r2-answer-lost-the-change-is-there-once-and-no-conflict',
    'r2-still-one-history-and-three-files-in-the-cloud', 'r2-the-cloud-copy-belongs-to-the-evaluation',
    'r2-evaluation-switched-during-a-round-stopped-and-said', 'r2-evaluation-switched-nothing-more-sent',
    'r2-the-previous-evaluation-keeps-both-files-on-the-device', 'r2-the-new-evaluation-s-cloud-is-not-written',
    'r2-no-uncaught-page-error',
    // P3 integrated onto SC-R2: the complete trading record (p3journey.cjs)
    'p3-consent-plan-names-the-trading-record-with-counts', 'p3-consent-wording-covers-the-trading-record', 'p3-consent-required-before-turning-sync-on',
    'p3-plan-rule-version-and-note-are-in-the-cloud-history', 'p3-use-on-this-device-asks-first', 'p3-phone-receives-the-plan-and-the-note-into-its-own-stores',
    'p3-phone-plan-is-the-same-plan-for-its-own-current-history', 'p3-phone-rule-version-arrived', 'p3-pc-receives-the-phone-s-note-edit-no-button-pressed',
    'p3-conflict-is-named-and-shows-both-versions', 'p3-phone-keeps-its-own-words-until-the-owner-chooses', 'p3-choice-buttons-have-plain-names',
    'p3-after-keep-this-device-s-the-pc-has-the-phone-s-words', 'p3-phone-status-back-to-synced', 'p3-no-uncaught-page-error',
  ] },
  mobile: { scripts: SCRIPTS, checks: [
    ...at(['viewport-is-the-device', 'today-no-page-scroll', 'check-no-page-scroll', 'journal-no-page-scroll', 'insights-no-page-scroll',
      'review-empty-no-page-scroll', 'review-empty-import-controls-on-screen', 'review-empty-import-note-visible', 'review-empty-bottom-navigation-taps',
      'review-empty-import-button-taps', 'review-imported-no-page-scroll', 'record-notice-no-page-scroll', 'record-notice-buttons-on-screen',
      'sync-failure-notice-no-page-scroll', 'failure-screen-fits-with-reload',
      'r2-chip-no-page-scroll', 'r2-conflict-no-page-scroll', 'r2-conflict-choices-on-screen', 'r2-offline-no-page-scroll',
      'p3-conflict-no-page-scroll', 'p3-conflict-choices-on-screen']),
    'phone-390-no-horizontal-page-scroll', 'phone-320-no-horizontal-page-scroll',
  ] },
})

// scripts: { [path]: sha256 } of the committed files -> problems ([] = the receipt supports the suite)
export function manualProblems({ group, receipt, candidate, artifact, scripts }) {
  const list = CHECKLISTS[group]
  if (!list) return [`${group} has no checklist`]
  if (!receipt || typeof receipt !== 'object') return ['no readable receipt']
  const out = []
  if (receipt.schema !== MANUAL_SCHEMA) out.push(`schema is not ${MANUAL_SCHEMA}`)
  if (receipt.group !== group) out.push(`the receipt is for another group (${receipt.group})`)
  if (receipt.commit !== candidate.commit) out.push('the receipt names another commit')
  if (receipt.tree !== candidate.tree) out.push('the receipt names another tree')
  if (!artifact || artifact.schema !== ARTIFACT_SCHEMA) out.push('no journey artifact record to compare with')
  else {
    if (artifact.commit !== candidate.commit || artifact.tree !== candidate.tree) out.push('the journey artifact is of another commit or tree')
    if (artifact.releaseConfigSha256 !== candidate.releaseConfigSha256) out.push('the journey artifact was built from another release configuration')
    const a = receipt.artifact || {}
    if (a.sha256 !== artifact.sha256) out.push('the receipt names another artifact')
    if (!Array.isArray(a.servedIndex) || !a.servedIndex.length || a.servedIndex.some((h) => h !== artifact.index)) out.push('a served page was not the artifact’s')
  }
  for (const f of list.scripts) if (!receipt.scripts || !scripts[f] || receipt.scripts[f] !== scripts[f]) out.push(`script ${f} is not the committed one`)
  const checks = Array.isArray(receipt.checks) ? receipt.checks : [], ids = checks.map((c) => c && c.id)
  for (const id of list.checks) if (!ids.includes(id)) out.push(`${id}: not accounted for`)
  checks.forEach((c, i) => {
    if (!c || !list.checks.includes(c.id)) out.push(`${c && c.id}: not on the checklist`)
    else if (ids.indexOf(c.id) !== i) out.push(`${c.id}: listed twice`)
    else if (c.ok !== true) out.push(`${c.id}: failed`)
  })
  return out
}
