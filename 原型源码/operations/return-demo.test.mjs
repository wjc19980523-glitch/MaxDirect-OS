import assert from 'node:assert/strict';
import test from 'node:test';
import {connect} from './data.mjs';
import {prepareSampleReturn} from './return-demo.mjs';
import {pendingReturnRows, receiveReturn} from './return-receiving.mjs';

test('the customer demo receives the original device in its first warehouse while the business workspace stays empty', async () => {
  const db = await connect(false, {clean:true});
  const workspace = 'returns-demo';
  const before = await db.read(workspace);
  const [pending] = pendingReturnRows(before);
  const [sold] = before.units;
  assert.equal(pending.unitN, sold.n);
  assert.equal(pending.orderRef, sold.sale.orderRef);
  assert.equal(pending.warehouseId, before.receipts[0].wh);
  assert.notEqual(pending.warehouseId, sold.sale.wh);
  assert.deepEqual(pending.refundAmount, {amount:'420.00', currency:'AUD'});
  assert.deepEqual(pending.saleAmount, {amount:'450.00', currency:'AUD'});
  const at = new Date(Date.parse(pending.createdAt) + 1000).toISOString();
  await assert.rejects(db.update(workspace, state => receiveReturn(state, 'manager', pending.id, 'AU-OTHER', at)));
  const received = await db.update(workspace, state => receiveReturn(state, 'manager', pending.id, pending.asset, at));
  assert.equal(received.units.length, 1);
  assert.equal(received.units[0].n, sold.n);
  assert.equal(received.units[0].stage, 'inspect');
  assert.equal(received.units[0].wh, before.receipts[0].wh);
  assert.equal(received.units[0].saleHistory[0].lineId, pending.lineId);
  assert.equal(pendingReturnRows(await db.read(workspace)).length, 0);
  assert.equal((await db.read('live')).units.length, 0);

  const next = await db.update(workspace, state => prepareSampleReturn(state, at, at));
  assert.equal(next.returnReceipts.length, 2);
  assert.equal(next.units.length, 1);
  assert.notEqual(pendingReturnRows(next)[0].orderRef, pending.orderRef);
  const cleared = await db.clearTestData(workspace, 'manager', {mode:'batches', ids:[pending.receiptId], revision:next.revision});
  assert.deepEqual(cleared.returnReceipts, []);
});
