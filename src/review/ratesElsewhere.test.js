// The history manager's read-only view of fee rates in the owner's OTHER histories (2026-11-12 fee reuse). SYNTHETIC data.
// Same signed-in user only; active rates only; the current history excluded; nothing written.
import { describe, it, expect } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { labStorageScope, historyDbName } from './storageScope.js'
import { createHistoryManager, PRIMARY_HISTORY_ID } from './histories.js'
import { emptyState, setFeeRates } from './store.js'
import { createAutosave } from './autosave.js'
import { importText, toCsv, row } from '../test/fixtures/review/fixtures.js'
import { buildManualRate, deactivateRate } from './feeRates.js'

const A = labStorageScope('synthetic-user-rates-a')
const B = labStorageScope('synthetic-user-rates-b')
const AT = '2026-05-20T15:00:00.000Z'

async function seed(idb, scope) {
  const r = (o) => row({ sym: 'ESZ6', dur: '', ...o })
  const state = importText(emptyState(), toCsv([r({ buy: '100', sell: '101', bp: '5000.00', sp: '5002.00', pnl: '$100.00', bt: '10/05/2026 10:00:00', st: '10/05/2026 10:05:00' })]), { fileName: 'old.csv', accountLabel: 'Sim Eval 1' }).state
  const es = buildManualRate({ account: 'Sim Eval 1', root: 'ES', rate: { num: 450, den: 1 }, id: 'fr-0000000000e1', approvedAt: AT })
  const old = deactivateRate([buildManualRate({ account: 'Sim Eval 1', root: 'MES', rate: { num: 100, den: 1 }, id: 'fr-0000000000e2', approvedAt: AT })], 'fr-0000000000e2', AT)
  const a = createAutosave({ idb, scope, dbName: historyDbName(scope, PRIMARY_HISTORY_ID), channel: null, commit: 'test' })
  await a.start()
  await a.request({ lab: setFeeRates(state, [es, ...old]), baseline: {} })
  await new Promise((res) => setTimeout(res, 150))
  await a.close()
}

describe('ratesElsewhere', () => {
  it('lists the active rates of the other histories of this user; never the current one; writes nothing', async () => {
    const idb = new IDBFactory()
    await seed(idb, A)
    const m = createHistoryManager({ scope: A, idb, channelName: null })
    await m.start()
    const got = await m.ratesElsewhere('h-0000000000000099') // a current history that is not the seeded one
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ historyId: PRIMARY_HISTORY_ID })
    expect(got[0].rates.map((r) => [r.id, r.root, r.status])).toEqual([['fr-0000000000e1', 'ES', 'active']])
    expect(await m.ratesElsewhere(PRIMARY_HISTORY_ID)).toEqual([]) // the current history itself is never "elsewhere"
    m.close()
  })
  it('another signed-in user sees none of them', async () => {
    const idb = new IDBFactory()
    await seed(idb, A)
    const m = createHistoryManager({ scope: B, idb, channelName: null })
    await m.start()
    expect(await m.ratesElsewhere('h-0000000000000099')).toEqual([])
    m.close()
  })
})
