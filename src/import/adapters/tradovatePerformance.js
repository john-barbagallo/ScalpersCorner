// V2.3 adapter: Tradovate Performance report (matched lots). The REGRESSION BASELINE: it wraps the existing,
// validated parser (review/performance.js) without changing a single figure, and adds the canonical records
// beside the lots. The store, reconstruction and archive keep consuming `lots` exactly as before.

import { parsePerformanceCsv, REPORT_VARIANTS } from '../../review/performance.js'
import { parseCsv } from '../../review/csv.js'
import { ADAPTER_STATUS, EVIDENCE, PNL_MEANING, canonicalFromLot, rowFingerprint } from '../canonical.js'

const VARIANT = REPORT_VARIANTS.find((v) => v.id === 'tradovate-performance-v1')

export const tradovatePerformance = Object.freeze({
  id: VARIANT.id, // the id the store and archives already record (variantId) — never renamed
  platform: 'tradovate',
  platformLabel: 'Tradovate',
  reportType: 'performance',
  reportLabel: 'Performance report (CSV)',
  status: ADAPTER_STATUS.VALIDATED,
  verifiedAgainst: 'a real Tradovate Performance export (not committed); every row reconciles: pnl = (sell - buy) x qty x point value',
  evidence: EVIDENCE.EXECUTION_PAIRED,
  pnlMeaning: PNL_MEANING.GROSS, // fees are not in the report (verified)
  requiredColumns: VARIANT.columns,
  needs: Object.freeze({ accountLabel: true, timeZone: true }), // the report has neither column
  parse(text, meta) {
    const parsed = parsePerformanceCsv(text, meta)
    if (!parsed.ok) return { ...parsed, records: [] }
    // fingerprints from the verbatim fields (re-split here so the parser above stays untouched)
    const csv = parseCsv(text)
    const byLine = new Map(csv.records.map((r) => [r.line, r.fields]))
    const m = { ...meta, timeZoneSource: 'user-declared' }
    const records = parsed.lots.map((lot) => canonicalFromLot(lot, this, m, {
      rowFingerprint: rowFingerprint(this.platform, this.reportType, byLine.get(lot.source.line)),
      nativeIds: { buyFillId: lot.buyFillId, sellFillId: lot.sellFillId },
      reportedFeeCents: null,
    }))
    return { ...parsed, records }
  },
})
