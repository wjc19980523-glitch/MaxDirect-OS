import test from 'node:test';
import assert from 'node:assert/strict';
import {exampleState} from './data.mjs';
import {saveReceipt,receipt,batchDraft,emptyState} from './model.mjs';
import {cents} from './pricing.mjs';
import {saleEntry,confirmSale,revenueReport} from './sales.mjs';
import {warehouseReport} from './report-data.mjs';

const at = '2026-11-30T13:15:00.000Z'; // December 1 at the site in Sydney
const owner = 'manager';
const makeState = () => exampleState(at);
const ready = state => state.units.find(u => u.stage === 'ready');
const sell = (unit, price, channel='online') => ({...saleEntry(unit), price, channel});

test('sales source ranges include both boundary dates across months, while retaining the channel filter',()=>{
  const units=['2026-11-27','2026-11-28','2026-11-30','2026-12-04','2026-12-05'].map((day,n)=>({
    n,sale:{day,at:day,priceCents:50000,costCents:10000,channel:n===2?'offline':'online'}
  }));
  const report=revenueReport(units,'','online',{start:'2026-11-28',end:'2026-12-04'});
  assert.deepEqual(report.rows.map(u=>u.n),[3,1]);assert.equal(report.proceeds,100000);
  assert.equal(revenueReport(units,'','all',{start:'2026-11-30',end:'2026-11-30'}).rows.length,1);
});

test('a returned device retains each dispatch under a stable row key and its original period, channel and cost',()=>{
  const unit={n:12,sale:{day:'2026-11-28',at:'2026-11-28T10:00:00Z',priceCents:49000,costCents:18000,channel:'online',orderRef:'A-12'}};
  const originalKey=revenueReport([unit]).rows[0].saleRowKey;
  unit.saleHistory=[unit.sale];
  delete unit.sale;
  const returned=revenueReport([unit],'2026-11','online');
  assert.equal(returned.rows[0].saleRowKey,originalKey);
  assert.equal(returned.proceeds,49000);

  unit.sale={day:'2026-12-02',at:'2026-12-02T09:00:00Z',priceCents:52000,costCents:18000,channel:'offline'};
  const before=structuredClone(unit);
  const full=revenueReport([unit]);
  assert.deepEqual(full.rows.map(row=>[row.n,row.saleSequence,row.sale.orderRef]),[[12,2,undefined],[12,1,'A-12']]);
  assert.equal(full.rows[1].saleRowKey,originalKey);
  assert.notEqual(full.rows[0].saleRowKey,originalKey);
  assert.deepEqual([full.proceeds,full.cost,full.spread],[101000,36000,65000]);
  assert.deepEqual(revenueReport([unit],'','offline',{start:'2026-12-02',end:'2026-12-02'}).rows.map(row=>row.saleSequence),[2]);
  assert.deepEqual(unit,before);
});

test('batch quantity and total suffice, allocated costs reconcile to the cent', () => {
  const s=makeState(),draft=receipt(s,at);
  for(const [quantity,total] of [[0,100],[1.5,100],[1,''],[2,-1],[2,'0.111']]){
    assert.throws(()=>saveReceipt(s,owner,{...draft,quantity,total},true,at));
    assert.equal(s.units.length,9);
  }
  assert.throws(()=>saveReceipt(s,'zhou',{...draft,quantity:3,total:100},true,at));
  Object.assign(draft,{quantity:3,total:'100.00'});
  saveReceipt(s,owner,draft,true,at);
  const units=s.units.filter(u=>u.receipt===draft.id);
  assert.deepEqual(units.map(u=>cents(u.unitPrice)),[3334,3333,3333]);
  assert.ok(units.every(u=>u.stage==='inspect'&&u.costBasis==='batch'));
  assert.throws(()=>saveReceipt(s,owner,draft,true,at));
  assert.equal(batchDraft({total:'',lines:[{actual:2,unitPrice:10}]}).total,'20.00');
  const fresh=emptyState(),first=receipt(fresh,at);
  saveReceipt(fresh,owner,{...first,quantity:2,total:'0.00'},true,at);
  assert.equal(fresh.warehouses.length,1);
  assert.ok(fresh.units.every(u=>u.unitPrice==='0.00'&&u.wh===fresh.routes.inspect));
  assert.equal(cents('0'), 0);
  for (const amount of [null, '', ' ', '-1', '1.234', '1e3', Infinity]) assert.equal(cents(amount),null);
});

test('only the owner can dispatch ready stock and a failed multi-unit sale commits nothing', () => {
  const s = makeState(), u = ready(s), entry = sell(u, '300');
  const other = s.units.find(x=>x.n!==u.n);
  const snapshot = structuredClone(s);
  for (const [actor, entries] of [
    ['zhou',[entry]], [owner,[]], [owner,[entry,entry]], [owner,[entry,sell(other,400)]],
    [owner,[{...entry, revision:entry.revision - 1}]], [owner,[{...entry,price:''}]],
    [owner,[{...entry,channel:''}]], [owner,[{...entry,channel:'both'}]]
  ]) {
    assert.throws(() => confirmSale(s, actor, entries, at));
    assert.deepEqual(s, snapshot);
  }
});

test('sales fix cost at dispatch, leave stock, and cannot be counted twice', () => {
  const s = makeState(), u = ready(s);
  const entry = {...sell(u,'180.55'),purchase:'99.99'};
  assert.equal(revenueReport(s.units).rows.length,0);
  confirmSale(s,owner,[entry],at);
  assert.equal(u.stage,'sold');
  assert.equal(u.wh,'');
  assert.equal(u.sale.day,'2026-12-01');
  assert.equal(u.sale.channel,'online');
  assert.equal(u.history.at(-1).channel,'online');
  assert.equal(u.history.at(-1).wh,'stock');
  assert.throws(()=>confirmSale(s,owner,[entry],at));
  assert.equal(u.history.filter(h=>h.kind==='sale').length,1);
  assert.equal(warehouseReport(s.units,s.warehouses).total,8);
  assert.equal(revenueReport(s.units,'2026-11').rows.length,0);
  u.unitPrice = 500; // The ledger uses the recorded cost even if master data changes later.
  const totals = revenueReport(s.units,'2026-12');
  assert.deepEqual([totals.proceeds,totals.cost,totals.spread],[18055,27000,-8945]);
});

test('online and offline dispatch reduce stock once and reports filter by recorded channel',()=>{
  const s=makeState(),first=ready(s),second=s.units.find(u=>u.n!==first.n);
  second.stage='ready';second.wh='stock';second.prep.wipe='blank';
  const entries=[sell(first,'500','online'),sell(second,'400','offline')];
  const before=structuredClone(s);
  assert.throws(()=>confirmSale(s,owner,[entries[0],{...entries[1],channel:''}],at));assert.deepEqual(s,before);
  confirmSale(s,owner,entries,at);
  assert.equal(warehouseReport(s.units,s.warehouses).total,7);
  assert.deepEqual([first.stage,second.stage],['sold','sold']);assert.deepEqual([first.wh,second.wh],['','']);
  assert.equal(revenueReport(s.units,'2026-12','online').proceeds,50000);assert.equal(revenueReport(s.units,'2026-12','offline').proceeds,40000);
  assert.equal(revenueReport(s.units,'2026-12','all').proceeds,90000);
  assert.equal(second.history.at(-1).channel,'offline');
  const sold=structuredClone(s);assert.throws(()=>confirmSale(s,owner,[{...entries[0],revision:first.revision,channel:'offline'}],at));assert.deepEqual(s,sold);
  delete first.sale.channel;const historical=structuredClone(s);
  assert.equal(revenueReport(s.units,'','unknown').rows.length,1);assert.equal(revenueReport(s.units,'','online').rows.length,0);
  assert.equal(revenueReport(s.units).rows.length,2);assert.deepEqual(s,historical);
});

test('multiple selling prices and missing historical costs are recorded per device', () => {
  const s = makeState(), first = ready(s), second = s.units.find(u=>u.n!==first.n);
  second.stage='ready';second.wh='stock';second.prep.wipe='blank';delete second.unitPrice;
  const entries=[sell(first,'450.25'),sell(second,'100.50')];
  assert.throws(()=>confirmSale(s,owner,entries,at),/补录/);
  assert.equal(first.stage,'ready');
  entries[1].purchase='0.00';
  confirmSale(s,owner,entries,at);
  assert.equal(cents(second.unitPrice),0);
  const totals=revenueReport(s.units);
  assert.deepEqual([totals.rows.length,totals.proceeds,totals.cost,totals.spread],[2,55075,27000,28075]);
});

test('large receipts require confirmation for the current quantity; duplicate serials are rejected atomically',()=>{
  const state=emptyState(),d=receipt(state,at);Object.assign(d,{quantity:1001,total:'100'});
  for(const confirmedQuantity of [null,1002])assert.throws(()=>saveReceipt(state,owner,{...d,confirmedQuantity},true,at),/再次核实/);
  assert.equal(state.warehouses.length,0);
  d.quantity=2;d.lines=['Ab12','ab12'].map(serial=>({brand:'Dell',model:'T14',serial,listed:1}));
  assert.throws(()=>saveReceipt(state,owner,d,true,at),/序列号重复/);assert.equal(state.units.length,0);
  d.lines[1].serial='Ab13';saveReceipt(state,owner,d,true,at);assert.deepEqual(state.units.map(u=>u.serial),['Ab12','Ab13']);
  const large={...receipt(state,at),quantity:1001,confirmedQuantity:1001,total:100};saveReceipt(state,owner,large,true,at);
  assert.equal(state.units.length,1003);
});
