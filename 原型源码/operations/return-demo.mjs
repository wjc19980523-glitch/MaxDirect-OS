import {check, claim, code, complete, emptyState, formFor, line, physicalStages, receipt, saveReceipt} from './model.mjs';
import {postOrders} from './online-orders.mjs';
import {ingestReturn} from './return-receiving.mjs';

const origin = 'demo-receiving', dispatch = 'demo-dispatch';
const serial = 'MD-DEMO-5420', storeId = 'maxdirect-demo';

export function createReturnDemo(now = new Date().toISOString()) {
  const state = emptyState();
  state.warehouses = [
    {id:origin, code:'WH-001', name:'收货仓', en:'Receiving warehouse', location:'A1', purpose:''},
    {id:dispatch, code:'WH-002', name:'待售仓', en:'Ready stock', location:'D1', purpose:''}
  ];
  state.routes = Object.fromEntries(physicalStages.map(stage => [stage, stage === 'ready' ? dispatch : origin]));
  const receivedAt = new Date(Date.parse(now) - 86400000).toISOString();
  const purchase = {...receipt(state, receivedAt), batch:'DEMO-IN-001', seller:'Demo supplier', wh:origin,
    quantity:1, total:'250.00', lines:[{...line(), brand:'Dell', model:'Latitude 5420', serial, unitPrice:'250.00'}]};
  saveReceipt(state, 'manager', purchase, true, receivedAt);
  prepareSampleReturn(state, receivedAt, now);
  return state;
}

// Replay the sample by following the same machine through the normal inspection and sale flow again.
// Each return has its own order line, sale and receipt. Previous rounds remain available in the device history.
export function prepareSampleReturn(state, startAt, endAt) {
  const unit = state.units.find(item => item.serial === serial && state.receipts.some(r => r.id === item.receipt && r.batch === 'DEMO-IN-001'));
  check(unit?.stage === 'inspect' && !unit.owner && !unit.sale, '样机正在处理中，请先核对当前工序', 'Check the current stage of the sample device');
  const count = (state.returnReceipts || []).filter(row => row.unitN === unit.n && row.source === 'demo').length;
  const reference = 'DEMO-' + (1001 + count), sku = 'DEMO-LAT-5420';
  let step = 0;
  const tick = () => new Date(Date.parse(startAt) + Math.floor((Date.parse(endAt) - Date.parse(startAt)) * ++step / 8)).toISOString();
  function process(result, details = {}) {
    const stage = unit.stage;
    claim(state, 'manager', stage, [{n:unit.n, revision:unit.revision}], tick());
    complete(state, 'manager', stage, [{...formFor(unit, stage), ...details, result}], tick());
  }
  process('pass', {spec:{cpu:'Intel Core i5', ram:'16 GB', disk:'256 GB SSD'}});
  process('skip');
  process('cleaned', {prep:{...unit.prep, wipe:'erased', system:'installed'}});
  const lineId = reference + '-1';
  postOrders(state, 'manager', [{n:unit.n, revision:unit.revision, orderRef:reference, lineKey:lineId,
    lineId, product:{asset:code(unit.n), serial, sku}, price:'450.00'}], 'demo-order.csv', tick());
  Object.assign(unit.sale, {platform:'Shopify', storeId});
  return ingestReturn(state, 'manager', {source:'demo', channel:'Shopify', storeId, returnRef:'R-' + reference,
    returnLineId:'1', orderRef:reference, lineId, sku, reason:'notAsDescribed', refundRef:'RF-' + reference, refundAt:endAt,
    saleAmount:{amount:'450.00', currency:'AUD'}, refundAmount:{amount:'420.00', currency:'AUD'}}, tick());
}
