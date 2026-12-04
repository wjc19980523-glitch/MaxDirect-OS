import assert from 'node:assert/strict';
import test from 'node:test';
import {createRenderer, nextTick, reactive, ref} from 'vue';
import {useCommerce} from './commerce-view.mjs';
import {bindDemoSku, demoComputer, emptyRehearsal, readRehearsal, readyComputers, reserveDemoComputer, shipDemoComputer} from './commerce.mjs';

const readyUnit = {n: 19, receipt: 'batch-one', brand: 'Dell', model: '5300', stage: 'ready', revision: 5};

test('one physical device has one reservation across all channels; finishes without changing warehouse or revenue', () => {
  const frozen = Object.freeze({...readyUnit});
  const [copy] = readyComputers([frozen, {...readyUnit, stage: 'sold'}, {...readyUnit, stage: 'clean'}]);
  assert.equal(readyComputers([frozen, {...readyUnit, stage: 'sold'}]).length, 1);
  assert.equal(copy.asset, 'AU-1019');
  assert.equal(copy.sample, false);
  const ledger = emptyRehearsal();
  bindDemoSku(ledger, copy, 'PC-19');
  assert.throws(() => bindDemoSku(ledger, demoComputer, 'pc-19'));
  reserveDemoComputer(ledger, copy.key, 'eBay AU');
  assert.throws(() => reserveDemoComputer(ledger, copy.key, 'Amazon AU'));
  assert.throws(() => bindDemoSku(ledger, copy, 'replacement'));
  assert.throws(() => shipDemoComputer(ledger, copy.key, ' '));
  shipDemoComputer(ledger, copy.key, 'TEST-19');
  assert.throws(() => shipDemoComputer(ledger, copy.key, 'TEST-2'));
  assert.deepEqual(readRehearsal(JSON.stringify(ledger)), ledger);
  assert.deepEqual(frozen, readyUnit);
  assert.deepEqual(readRehearsal('{"version":1,"items":[null]}'), emptyRehearsal());
});

function view(t, saved = new Map()) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', {configurable: true, value: {
    getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key)
  }});
  const state = ref({units: [{...readyUnit}]}), which = ref('live'), page = ref('commerceRehearsal'), boss = ref(true);
  let ui;
  const renderer = createRenderer({createComment: () => ({}), insert() {}, remove() {}, parentNode() {}});
  const app = renderer.createApp({setup() {
    ui = reactive(useCommerce({state, which, page, boss, enabled: true, t: zh => zh}));
    return () => null;
  }});
  app.mount({});
  t.after(() => {
    app.unmount();
    if (descriptor) Object.defineProperty(globalThis, 'sessionStorage', descriptor);
    else delete globalThis.sessionStorage;
  });
  return {ui, state, which, page, boss, saved};
}

test('rehearsal binds current ready stock, retains records per workspace and resets only the selected workspace', async t => {
  const {ui, state, which, saved} = view(t);
  assert.equal(ui.computer.asset, 'AU-1019');
  ui.demoAction('bind');
  assert.equal(ui.quantity, 1);
  ui.channel = 'Shopify';
  ui.demoAction('reserve');
  assert.equal(ui.quantity, 0);
  ui.tracking = 'TEST-1019';
  ui.demoAction('ship');
  const snapshot = saved.values().next().value;
  which.value = 'demo';
  await nextTick();
  assert.equal(ui.item, undefined);
  ui.currentKey = demoComputer.key;
  ui.demoAction('bind');
  which.value = 'live';
  await nextTick();
  assert.equal(ui.item.order.tracking, 'TEST-1019');
  assert.equal(saved.values().next().value, snapshot);
  ui.confirmReset = true;
  ui.demoAction('reset');
  assert.equal(ui.count, 0);
  assert.equal(saved.size, 1);
  assert.deepEqual(state.value.units, [readyUnit]);
});

test('a real device removed from ready stock cannot receive a new simulated order', t => {
  const {ui, state} = view(t);
  ui.currentKey = ui.computer.key;
  ui.demoAction('bind');
  state.value.units[0].stage = 'sold';
  assert.equal(ui.quantity, 0);
  ui.demoAction('reserve');
  assert.equal(ui.item.order, null);
});

const devStore = {configured: true, connected: true, missingScopes: [], shop: {name: 'Test', partnerDevelopment: true}, testFulfillmentEnabled: true};
const order = {id: 'gid://shopify/Order/123', name: '#1001', test: true, fulfillmentStatus: 'UNFULFILLED'};
function storeMock(t, failConfirm = false) {
  const calls = [], record = {fulfillmentStatus: 'FULFILLED', fulfillments: [{id: 'f1', status: 'SUCCESS', trackingNumbers: ['TEST-123']}]};
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers['X-Shopify-Request'], '1');
    const name = url.split('/').at(-1), body = JSON.parse(options.body);
    calls.push({name, body});
    if (name === 'fulfill-confirm' && failConfirm) return Response.json({error: '回读确认|Read required'}, {status: 502});
    const result = {status: devStore, orders: {orders: [order]}, match: {matches: [{sku: 'TEST', status: 'missing', variants: []}]},
      'fulfill-preview': {confirmationId: 'preview-token', orderId: order.id, trackingNumber: body.trackingNumber},
      'fulfill-confirm': {...record, verified: true}, 'fulfill-read': record};
    assert.ok(name in result);
    return Response.json(result[name]);
  });
  return calls;
}

test('only eligible dev-store test shipments can be selected; preview, explicit confirmation and readback are separate', async t => {
  const {ui, state, saved, page} = view(t), calls = storeMock(t);
  page.value = 'commerceOrders';
  ui.mode = 'live';
  await ui.query('status');
  await ui.query('orders');
  assert.equal(ui.canShip({...order, test: false}), false);
  assert.equal(ui.canShip({...order, cancelledAt: 'today'}), false);
  assert.equal(ui.canShip({...order, fulfillmentStatus: 'PARTIALLY_FULFILLED'}), false);
  ui.status.shop.partnerDevelopment = false;
  assert.equal(ui.canShip(order), false);
  ui.status.shop.partnerDevelopment = true;
  ui.selectShipment(ui.orders.orders[0]);
  ui.testTracking = 'TEST-one';
  await ui.testShipment('confirm');
  assert.equal(calls.length, 2);
  await ui.testShipment('preview');
  ui.testTracking = 'TEST-123';
  assert.equal(ui.preview, null);
  await ui.testShipment('confirm');
  assert.equal(calls.length, 3);
  await ui.testShipment('preview');
  await ui.testShipment('confirm');
  assert.deepEqual(calls.slice(-2).map(call => call.name), ['fulfill-confirm', 'fulfill-read']);
  assert.equal(calls.at(-2).body.confirmationId, 'preview-token');
  assert.equal(ui.receipt.fulfillments[0].trackingNumbers[0], 'TEST-123');
  assert.equal(ui.orders.orders[0].fulfillmentStatus, 'FULFILLED');
  await ui.testShipment('confirm');
  assert.equal(calls.filter(call => call.name === 'fulfill-confirm').length, 1);
  assert.deepEqual(state.value.units, [readyUnit]);
  assert.equal(saved.size, 0);
});

test('an uncertain Shopify write permits a readback without retrying the write; leaving clears store data', async t => {
  const {ui, page} = view(t), calls = storeMock(t, true);
  page.value = 'commerceOrders';
  ui.mode = 'live';
  await ui.query('status');
  await ui.query('orders');
  ui.selectShipment(ui.orders.orders[0]);
  ui.testTracking = 'TEST-123';
  await ui.testShipment('preview');
  await ui.testShipment('confirm');
  assert.equal(ui.receipt, null);
  assert.match(ui.liveError, /重新读取/);
  await ui.testShipment('confirm');
  await ui.testShipment('read');
  assert.equal(calls.filter(call => call.name === 'fulfill-confirm').length, 1);
  assert.equal(ui.receipt.fulfillmentStatus, 'FULFILLED');
  page.value = 'ready';
  assert.equal(ui.receipt, null);
  assert.equal(ui.orders, null);
});

test('verified store overview drills into an order queue while leaving the module clears store data', async t => {
  const {ui, page} = view(t);
  const calls = storeMock(t);
  page.value = 'commerceChannels';
  await ui.query('status');
  assert.equal(ui.mode, 'live');
  page.value = 'commerce';
  await ui.query('orders');
  assert.equal(ui.storeQueues.find(queue => queue.value === 'UNFULFILLED').count, 1);
  ui.storeFilters.fulfillment = 'UNFULFILLED';
  page.value = 'commerceOrders';
  assert.equal(ui.filteredOrders[0].id, order.id);
  assert.equal(calls.filter(call => call.name === 'orders').length, 1);
  page.value = 'warehouses';
  assert.equal(ui.orders, null);
  assert.equal(ui.storeFilters.fulfillment, '');
});
