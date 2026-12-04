import assert from 'node:assert/strict';
import test from 'node:test';
import {code, emptyState} from './model.mjs';
import {confirmSale, revenueReport, saleEntry} from './sales.mjs';
import {ingestReturn, pendingReturnRows, receiveReturn} from './return-receiving.mjs';

const saleAt = '2026-12-01T00:00:00Z', at = '2026-12-02T00:00:00Z', receivedAt = '2026-12-03T00:00:00Z';
const event = {channel:'Shopify', storeId:'sample.myshopify.com', returnRef:'R-1',returnLineId:'RL-1',
  orderRef:'#500',lineId:'L1',sku:'SKU-1',reason:'not_as_described',source:'platform'};
const actor = 'manager';
function device(n=1) {
  return {n,receipt:'po1',serial:'SN-' + n,wh:'dispatch',stage:'ready',owner:'',revision:1,
    brand:'Lenovo',model:'T14',unitPrice:'250.00',history:[{kind:'receive',at:'2026-11-01T00:00:00Z',wh:'original'}],
    prep:{drive:2,wipe:'erased',system:'installed'},spec:{ram:'16 GB'}};
}
function sold(n=1) {
  const unit = device(n);
  const state = emptyState();
  state.units.push(unit);
  confirmSale(state,actor,[{...saleEntry(unit),price:'450.00',channel:'online'}],saleAt);
  Object.assign(unit.sale,{platform:event.channel,storeId:event.storeId,orderRef:event.orderRef,lineId:event.lineId,
    product:{sku:event.sku,asset:code(n),serial:unit.serial},sourceFile:'orders.csv'});
  return unit;
}
function setup(...units) {
  const state = emptyState();
  state.warehouses = [{id:'original',name:'Original'},{id:'dispatch',name:'Dispatch'},{id:'current',name:'Default'}];
  state.routes.inspect = 'current';
  state.receipts = [{id:'po1',batch:'B-01',posted:true,wh:'original'}];
  state.units = units.length ? units : [sold()];
  return state;
}
test('ingests a per-device return, scans to the original receiving warehouse and preserves the sale for a new inspection and resale', () => {
  const state = setup(), unit = state.units[0], originalSale = structuredClone(unit.sale);
  assert.deepEqual(pendingReturnRows(state),[]);
  const row = ingestReturn(state,actor,{...event,saleAmount:{amount:'450.00',currency:'AUD'},
    refundRef:'RF-101',refundAt:at,refundAmount:{amount:'420.00',currency:'AUD'}},at);
  assert.deepEqual(row.saleAmount,{amount:'450.00',currency:'AUD'});
  assert.deepEqual(row.refundAmount,{amount:'420.00',currency:'AUD'});
  assert.equal(row.refundAt,at);
  assert.equal(row.unitN,unit.n);
  assert.equal(row.asset,code(unit.n));
  assert.equal(row.serial,unit.serial);
  assert.equal(row.warehouseId,'original');
  assert.equal(row.batch,'B-01');
  assert.equal(unit.stage,'sold');
  assert.equal(pendingReturnRows(state).length,1);
  const result = receiveReturn(state,actor,row.id,'  sn-1  ',receivedAt);
  assert.equal(result,row);
  assert.equal(result.status,'received');
  assert.equal(unit.stage,'inspect');
  assert.equal(unit.wh,'original');
  assert.equal(unit.sale,undefined);
  assert.equal(unit.revision,3);
  assert.deepEqual(unit.saleHistory,[originalSale]);
  assert.equal(revenueReport(state.units).proceeds,45000);
  assert.deepEqual(unit.prep,{drive:2,wipe:'pending',system:'pending'});
  assert.equal(unit.unitPrice,'250.00');
  assert.equal(unit.history.at(-1).returnId,row.id);
  assert.equal(unit.history.at(-1).previousPrep.wipe,'erased');
  assert.deepEqual(pendingReturnRows(state),[]);
  unit.stage='ready'; unit.wh='dispatch'; unit.prep.wipe='blank';
  confirmSale(state,actor,[{...saleEntry(unit),price:'460.00',channel:'online'}],'2026-12-04T00:00:00Z');
  assert.equal(unit.sale.priceCents,46000);
  assert.deepEqual(unit.saleHistory,[originalSale]);
  assert.equal(revenueReport(state.units).proceeds,91000);
});

test('duplicate delivery coalesces refund information even after receipt, conflicts and repeated scans do not change state', () => {
  const state=setup(), row=ingestReturn(state,actor,event,at);
  assert.equal(row.refundAmount,null);
  assert.deepEqual(row.saleAmount,{amount:'450.00',currency:'AUD'});
  receiveReturn(state,actor,row.id,row.asset,receivedAt);
  const update = {...event,refundAmount:{amount:'0.00',currency:'JPY'},refundRef:'RF',refundAt:'2026-12-03T10:00:00+10:00',
    saleAmount:{amount:'330.50',currency:'USD'}};
  const again = ingestReturn(state,actor,update,receivedAt);
  assert.equal(again.id,row.id); assert.equal(state.returnReceipts.length,1);
  assert.equal(row.saleAmount.currency,'USD'); assert.equal(row.refundAmount.amount,'0.00'); assert.equal(row.refundRef,'RF');
  assert.equal(row.refundAt,update.refundAt);
  const before = structuredClone(state);
  for (const changes of [{refundRef:'NEW'},{orderRef:'#other'},{lineId:'other'},{storeId:'other'},{refundAmount:{amount:'1',currency:'JPY'}},
    {refundAt:'bad'},{refundAt:at},{asset:code(2)},{saleAmount:{amount:'1.00',currency:'AUD'}}]) {
    assert.throws(()=>ingestReturn(state,actor,{...update,...changes},receivedAt));
    assert.deepEqual(state,before);
  }
  assert.throws(()=>receiveReturn(state,actor,row.id,row.asset,receivedAt));
  assert.throws(()=>ingestReturn(state,actor,{...event,returnRef:'R-2'},receivedAt));
  assert.deepEqual(state,before);
});

test('checks store, platform and order line and never uses a SKU to choose between physical units', () => {
  const first=sold(),second=sold(2);
  second.sale.product.sku = 'DIFFERENT';
  const state=setup(first,second);
  for (const changes of [{},{lineId:''},{lineId:'wrong'},{storeId:'other'},{channel:'Amazon AU'},{asset:code(99)},
    {asset:code(2),sku:event.sku},{asset:code(1),serial:second.serial},{quantity:2}]) {
    const before = structuredClone(state);
    assert.throws(()=>ingestReturn(state,actor,{...event,...changes},at));
    assert.deepEqual(state,before);
  }
  const row=ingestReturn(state,actor,{...event,asset:code(1)},at);
  assert.equal(row.unitN,1);
  assert.throws(()=>ingestReturn(state,actor,{...event,asset:code(1),returnRef:'different'},at));
  receiveReturn(state,actor,row.id,row.asset,receivedAt);
  // An archived first unit must not make an otherwise ambiguous second unit look unique.
  assert.throws(()=>ingestReturn(state,actor,{...event,sku:'DIFFERENT',returnRef:'R-2'},receivedAt));
  const other=ingestReturn(state,actor,{...event,sku:'DIFFERENT',returnRef:'R-2',serial:second.serial},receivedAt);
  assert.equal(other.unitN,2);
});

test('refund without shipment is financial only, idempotent, and leaves its original sale eligible for a separate physical return', () => {
  const state=setup(), original=structuredClone(state.units);
  const financial={...event,returnRef:'REFUND-ONLY',requiresReceipt:false,refundRef:'PARTIAL-1',
    saleAmount:{amount:'300.00',currency:'USD'},refundAmount:{amount:'30.00',currency:'USD'},refundAt:at};
  const row=ingestReturn(state,actor,financial,at);
  assert.equal(row.status,'refundOnly');
  assert.equal(row.warehouseId,null);
  assert.deepEqual(row.saleAmount,financial.saleAmount);
  assert.deepEqual(row.refundAmount,financial.refundAmount);
  assert.equal(row.receivedAt,null);
  assert.deepEqual(pendingReturnRows(state),[]);
  assert.deepEqual(state.units,original);
  assert.equal(ingestReturn(state,actor,financial,at),row);
  const retry={...financial}; delete retry.requiresReceipt;
  assert.equal(ingestReturn(state,actor,retry,at),row);
  assert.throws(()=>ingestReturn(state,actor,{...financial,requiresReceipt:true},at));
  assert.throws(()=>ingestReturn(state,actor,{...financial,refundAmount:{amount:'29',currency:'USD'}},at));
  assert.throws(()=>ingestReturn(state,actor,{...financial,requiresReceipt:'false'},at));
  assert.throws(()=>receiveReturn(state,actor,row.id,row.asset,receivedAt));
  assert.deepEqual(state.units,original);
  const physical=ingestReturn(state,actor,event,at);
  assert.deepEqual(pendingReturnRows(state).map(entry=>entry.id),[physical.id]);
  receiveReturn(state,actor,physical.id,physical.asset,receivedAt);
  const after=structuredClone(state.units);
  state.warehouses=[];
  const final=ingestReturn(state,actor,{...financial,returnRef:'ADJUSTMENT',refundRef:'PARTIAL-2',
    refundAmount:{amount:'5.00',currency:'USD'}},receivedAt);
  assert.equal(final.status,'refundOnly');
  assert.equal(final.saleAt,original[0].sale.at);
  assert.deepEqual(state.units,after);
  assert.equal(state.returnReceipts.length,3);
});

test('ambiguous serials and serials equal to another asset code do not transfer stock', () => {
  const a=sold(),b=sold(2); b.serial=a.serial; b.sale.product.serial=a.serial;
  const state=setup(a,b), row=ingestReturn(state,actor,{...event,asset:code(1)},at);
  const before=structuredClone(state);
  assert.throws(()=>receiveReturn(state,actor,row.id,a.serial,receivedAt)); assert.deepEqual(state,before);
  assert.throws(()=>receiveReturn(state,actor,row.id,code(2),receivedAt)); assert.deepEqual(state,before);
  b.serial=code(1); b.sale.product.serial=b.serial;
  assert.throws(()=>receiveReturn(state,actor,row.id,code(1),receivedAt));
  b.serial='SN-2'; b.sale.product.serial=b.serial;
  assert.equal(receiveReturn(state,actor,row.id,code(1),receivedAt).status,'received');
});

test('validates original receiving evidence and rejects missing scope, warehouse changes or unauthorized work atomically', () => {
  const state=setup(), unit=state.units[0];
  delete unit.sale.storeId;
  assert.throws(()=>ingestReturn(state,actor,event,at));
  unit.sale.storeId=event.storeId;
  delete unit.sale.lineId; unit.sale.lineKey=event.lineId;
  assert.throws(()=>ingestReturn(state,actor,event,at));
  const explicit={...event,asset:code(1)};
  state.receipts[0].wh='dispatch';
  assert.throws(()=>ingestReturn(state,actor,explicit,at));
  state.receipts=[];
  assert.throws(()=>ingestReturn(state,'employee',explicit,at));
  const row=ingestReturn(state,actor,explicit,at);
  assert.equal(row.warehouseId,'original');
  assert.throws(()=>receiveReturn(state,'employee',row.id,row.asset,receivedAt));
  const originalWh=state.warehouses.shift();
  const before=structuredClone(state);
  assert.throws(()=>receiveReturn(state,actor,row.id,row.asset,receivedAt)); assert.deepEqual(state,before);
  state.warehouses.push(originalWh);
  unit.sale.at=at;
  assert.throws(()=>receiveReturn(state,actor,row.id,row.asset,receivedAt));
  assert.equal(unit.stage,'sold'); assert.equal(row.status,'pending');
});
