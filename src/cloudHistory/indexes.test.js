// CLOUD HISTORY P1 Gate F — the Firestore index exemptions (firestore.indexes.json) and their rollback file. The exemptions
// may only touch the cloud-history collection groups (no other collection in the app has these names: firestore.rules
// denies every other path), never add a composite index, and the rollback restores Firestore's default single-field
// indexes for exactly the same fields.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const read = (p) => JSON.parse(fs.readFileSync(path.resolve(process.cwd(), p), 'utf8'))
const spec = read('firestore.indexes.json')
const rollback = read('tools/cloud-history-admin/firestore.indexes.rollback.json')
const fb = read('firebase.json')
const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8')
const key = (o) => `${o.collectionGroup}.${o.fieldPath}`

describe('Gate F index exemptions', () => {
  it('firebase.json deploys this file; no composite index; only the reviewed six exemptions', () => {
    expect(fb.firestore).toEqual({ rules: 'firestore.rules', indexes: 'firestore.indexes.json' })
    expect(spec.indexes).toEqual([])
    expect(spec.fieldOverrides.map(key).sort()).toEqual(['chunks.data', 'histories.checkpointJson', 'histories.importOrder', 'histories.orphanJson', 'histories.shapeJson', 'records.json'])
    for (const o of spec.fieldOverrides) expect(o.indexes).toEqual([])
  })
  it('the exempted collection groups exist only under users/{uid}/histories in the rules', () => {
    for (const g of ['histories', 'chunks', 'records']) {
      const matches = [...rules.matchAll(new RegExp(`match /[^\n]*${g}/`, 'g'))].map((m) => m[0])
      expect(matches.length).toBe(1)
      expect(matches[0]).toMatch(g === 'histories' ? /users\/\{userId\}\/histories/ : new RegExp(`/${g}/`))
    }
  })
  it('the rollback restores the default single-field indexes for exactly the same fields', () => {
    expect(rollback.indexes).toEqual([])
    expect(rollback.fieldOverrides.map(key).sort()).toEqual(spec.fieldOverrides.map(key).sort())
    for (const o of rollback.fieldOverrides) expect(o.indexes).toEqual([{ order: 'ASCENDING', queryScope: 'COLLECTION' }, { order: 'DESCENDING', queryScope: 'COLLECTION' }, { arrayConfig: 'CONTAINS', queryScope: 'COLLECTION' }])
  })
})
