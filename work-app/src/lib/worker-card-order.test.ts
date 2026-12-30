import test from 'node:test'
import assert from 'node:assert/strict'
import { reconcileWorkerOrder, moveWorkerCard, parseWorkerOrder } from './worker-card-order.ts'

const current = ['antanas','heiki','sten','sven']

test('dragging a worker from third to first changes the presentation order only', () => {
  assert.deepEqual(moveWorkerCard(current, 'sten', 'antanas'), ['sten','antanas','heiki','sven'])
  assert.deepEqual(current, ['antanas','heiki','sten','sven'])
})

test('persisted order survives reload, ignores stale and duplicate ids, and appends new workers', () => {
  const saved = parseWorkerOrder('["sten","deleted","sven","sten"]')
  assert.deepEqual(reconcileWorkerOrder(current, saved), ['sten','sven','antanas','heiki'])
})

test('invalid storage, unknown targets and no-op drops keep the default order', () => {
  assert.deepEqual(reconcileWorkerOrder(current, parseWorkerOrder('{broken')), current)
  assert.deepEqual(reconcileWorkerOrder(current, parseWorkerOrder('[1,null,{}]')), current)
  assert.deepEqual(moveWorkerCard(current, 'sten', 'unknown'), current)
  assert.deepEqual(moveWorkerCard(current, 'sten', 'sten'), current)
})
