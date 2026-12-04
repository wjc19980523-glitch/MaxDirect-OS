import test from 'node:test';
import assert from 'node:assert/strict';
import {reactive, ref} from 'vue';
import {demoComputer, readyComputers} from './commerce.mjs';
import {commerceProductRows, filterCommerceOrders, filterCommerceProducts, useCommerceOperations} from './commerce-operations.mjs';

const unit = (n, stage = 'ready') => ({n, receipt: 'batch-1', stage, brand: 'Dell', model: 'PC-' + n});
const copy = n => readyComputers([unit(n)])[0];
const reserved = {ref: 'DEMO-0009', channel: 'Amazon AU', tracking: ''};
const shipped = {ref: 'DEMO-0010', channel: 'eBay AU', tracking: 'TEST-SENT'};
const links = [
  {...copy(1), sku: 'D-01', order: null},
  {...copy(2), sku: 'D-02', order: reserved},
  {...copy(3), sku: 'D-03', order: null},
  {...demoComputer, sku: 'SAMPLE', order: shipped}
];
const units = [unit(1), unit(2), unit(3, 'sold'), unit(4), unit(5, 'clean')];

test('product view counts physical copies once and distinguishes ready, retired and fictional devices', () => {
  const rows = commerceProductRows(units, links);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.filter(row => row.source === 'sample').map(row => row.asset), [demoComputer.asset]);
  assert.deepEqual(rows.map(row => [row.asset, row.stockState, row.quantity]), [
    ['AU-1001', 'available', 1], ['AU-1002', 'reserved', 0], ['AU-1004', 'unlinked', null],
    [demoComputer.asset, 'shipped', 0], ['AU-1003', 'departed', 0]
  ]);
  assert.deepEqual(filterCommerceProducts(rows, ' d-0 ', 'linked').map(row => row.asset), ['AU-1001','AU-1002','AU-1003']);
  assert.equal(filterCommerceProducts(rows, '1002', 'reserved').length, 1);
  assert.equal(filterCommerceProducts(rows, null, 'available').length, 1);
  assert.deepEqual(commerceProductRows([], []).map(row => row.asset), [demoComputer.asset]);
});

test('orders are searchable and use intersection of source, shipping status and query', () => {
  const rows = commerceProductRows(units, links);
  assert.deepEqual(filterCommerceOrders(rows, '', 'all', 'all').map(row => row.order.ref), ['DEMO-0010','DEMO-0009']);
  for (const search of ['d-02','1002','-0009']) {
    assert.equal(filterCommerceOrders(rows, search, 'Amazon AU', 'reserved').length, 1);
    assert.equal(filterCommerceOrders(rows, search, 'Amazon AU', 'shipped').length, 0);
    assert.equal(filterCommerceOrders(rows, search, 'Shopify', 'reserved').length, 0);
  }
  assert.equal(filterCommerceOrders(rows, 'test-sent', 'eBay AU', 'shipped')[0].asset, demoComputer.asset);
});

test('overview filters clear old queries, drill-through retains device identity, and ledger changes update totals', () => {
  const opened = [], state = ref({units: structuredClone(units)}), commerce = reactive({rehearsalItems: structuredClone(links)});
  const ui = reactive(useCommerceOperations({state, commerce, t: zh => zh, openDevice: key => opened.push(key)}));
  assert.deepEqual(ui.totals, {unlinked:1, available:1, reserved:1, shipped:1});
  ui.productQuery = 'absent';
  ui.selectProductStatus('unlinked');
  assert.equal(ui.products[0].asset, 'AU-1004');
  ui.open(ui.products[0]);
  ui.orderChannel = 'Shopify';
  ui.orderQuery = 'missing';
  ui.selectOrderStatus('reserved');
  assert.equal(ui.orders[0].order.ref, reserved.ref);
  ui.open(ui.orders[0]);
  assert.deepEqual(opened, [copy(4).key,copy(2).key]);
  commerce.rehearsalItems[1].order.tracking = 'TEST-2';
  assert.equal(ui.orders.length, 0);
  assert.deepEqual(ui.totals, {unlinked:1, available:1, reserved:0, shipped:2});
  commerce.rehearsalItems = [];
  assert.deepEqual(ui.totals, {unlinked:4, available:0, reserved:0, shipped:0});
  assert.deepEqual(state.value.units, units);
});
