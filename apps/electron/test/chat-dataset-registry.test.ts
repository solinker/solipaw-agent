import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { TaskTable } from '@solipaw/task-data'
import { DatasetRegistry } from '../src/core/agent/dataset-registry'

const owner = () => ({ scope: 'one', id: randomUUID(), replyId: randomUUID() })
const page = { headers: ['Code'], rows: [['001'], ['001']] }
function sample() {
  const table = new TaskTable()
  assert.equal(table.append(page), 'ok')
  return table
}

test('immutable publications keep provenance and exact workspace and thread ownership independently of reply lookup', t => {
  let now = 1_000
  const dropped: string[] = []
  const registry = new DatasetRegistry(() => true, key => dropped.push(key), () => now)
  t.after(() => registry.clear())
  const writer = registry.register('test.orders', 'orders.read')
  const supplier = registry.register('test.stock', 'inventory')
  const source = owner()
  const table = sample()
  const first = writer.publish(source, table, false)
  const second = supplier.publish(source, table, true)
  const { datasetId } = first
  assert.notEqual(datasetId, source.replyId)
  assert.notEqual(datasetId, second.datasetId)
  assert.throws(() => writer.publish(source, table, false), /已发布/)
  assert.deepEqual(registry.list(source, source.replyId), [])
  assert.deepEqual(registry.list(source), [second, first])
  assert.deepEqual(registry.siblings(source, 'test.orders'), [])
  assert.doesNotMatch(JSON.stringify(registry.list(source)), /Code|001|replyId|orders\.read/)
  assert.equal(registry.current({ ...source, replyId: randomUUID() }, 'test.orders'), undefined)
  for (const key of ['scope', 'id']) {
    const wrong = { ...source, [key]: randomUUID() }
    assert.equal(registry.current(wrong, 'test.orders'), undefined)
    assert.equal(registry.metadata(wrong, datasetId), undefined)
    assert.equal(registry.read(wrong, datasetId), null)
    assert.equal(registry.discard(wrong, datasetId), false)
    assert.deepEqual(registry.list(wrong), [])
  }
  table.append({ headers: ['Code'], rows: [['later']] })
  first.rows = 0
  registry.list(source)[1].ordinal = 100
  const snapshot = registry.read(source, datasetId, true)!
  assert.deepEqual(snapshot.rows, [['001']])
  snapshot.rows[0][0] = 'edited'
  snapshot.headers[0] = 'secret'
  snapshot.pageNumbers[0] = 75
  assert.equal(registry.metadata(source, datasetId)?.rows, 2)
  assert.equal(registry.metadata(source, datasetId)?.ordinal, 1)
  now = first.expiresAt - 1
  assert.deepEqual(registry.read(source, datasetId), { ...page, pageNumbers: [1, 1], expiresAt: first.expiresAt })
  assert.equal(registry.discard(source, second.datasetId), true)
  assert.equal(registry.discard(source, second.datasetId), false)
  now++
  assert.equal(registry.read(source, datasetId), null)
  assert.deepEqual(dropped, [second.datasetId, datasetId])
  const replacement = writer.publish(source, table, false)
  assert.notEqual(replacement.datasetId, datasetId)
  assert.equal(registry.read(source, datasetId), null)
})

test('only registered producers with their exact permission may publish or retain readable data', t => {
  let enabled = false
  const registry = new DatasetRegistry((scope, id, permission) => {
    if (scope === 'broken') throw new Error('Unavailable grants')
    return enabled && id === 'test.orders' && permission === 'orders.read'
  })
  t.after(() => registry.clear())
  const producer = registry.register('test.orders', 'orders.read')
  assert.throws(() => registry.register('test.orders', 'read'))
  assert.throws(() => registry.register('anonymous', 'read'))
  assert.throws(() => registry.register('test.unsupported', ''))
  const source = owner()
  assert.equal(registry.allowed(source.scope, 'test.unknown'), false)
  assert.throws(() => producer.publish(source, sample(), false), /无权/)
  enabled = true
  assert.equal(producer.allowed('broken'), false)
  assert.throws(() => producer.publish(source, new TaskTable(), false))
  const published = producer.publish(source, sample(), false)
  assert.equal(published.ordinal, 1)
  enabled = false
  assert.equal(registry.read(source, published.datasetId), null)
  enabled = true
  assert.deepEqual(registry.list(source), [])
})

test('capacity, producer revocation and thread cleanup invalidate only affected datasets', t => {
  const dropped: string[] = []
  const registry = new DatasetRegistry(() => true, key => dropped.push(key))
  t.after(() => registry.clear())
  const stock = registry.register('test.stock', 'read')
  const orders = registry.register('test.orders', 'read')
  const source = owner()
  const first = stock.publish(source, sample(), false)
  const next = { ...source, replyId: randomUUID() }
  const retained = orders.publish(next, sample(), false)
  const elsewhere = { ...source, scope: 'two' }
  const other = stock.publish(elsewhere, sample(), false)
  for (let i = 0; i < 6; i++) stock.publish({ ...source, replyId: randomUUID() }, sample(), false)
  assert.deepEqual(dropped, [first.datasetId])
  assert.equal(registry.read(source, first.datasetId), null)
  registry.revoke(source.scope, 'test.stock')
  assert.deepEqual(registry.list(source), [retained])
  assert.deepEqual(registry.list(elsewhere), [other])
  registry.clear(source.scope, randomUUID())
  assert(registry.read(source, retained.datasetId))
  registry.clear(source.scope, source.id)
  assert.deepEqual(registry.list(source), [])
  assert.deepEqual(registry.list(elsewhere), [other])
  registry.clear()
  assert.equal(dropped.length, 9)
  assert.equal(new Set(dropped).size, 9)
})
