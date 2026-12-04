import test from 'node:test';
import assert from 'node:assert/strict';
import {effectScope, ref, reactive} from 'vue';
import {useCommerceCatalog} from './commerce-catalog.mjs';

const shop = domain => ({connected: true, shop: {domain}, missingScopes: []});
const variant = (id, sku, status = 'ACTIVE') => ({
  id, productTitle: 'Latitude ' + id, title: 'Black', sku, status, inventoryQuantity: 0, price: '0.00', currency: 'AUD'
});
function setup(t) {
  const active = ref(true), status = ref(null), calls = [], scope = effectScope();
  const request = (action, body, controller) => new Promise((resolve, reject) => {
    calls.push({action, body, signal: controller.signal, resolve, reject});
  });
  const ui = scope.run(() => reactive(useCommerceCatalog({active: () => active.value, status, request, t: zh => zh})));
  t.after(() => scope.stop());
  return {active, status, calls, ui, scope};
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('loads a verified store automatically, filters variants on this page and uses Shopify cursors in both directions', async t => {
  const {ui, status, calls} = setup(t);
  assert.equal(calls.length, 0);
  status.value = shop('dev-a.myshopify.com');
  assert.deepEqual(calls[0].body, {});
  const first = {variants: [variant('A', 'ABC'), variant('D', '', 'DRAFT')], nextCursor: 'to-page-two'};
  calls[0].resolve(first);
  await settle();
  ui.query = ' bLAcK ';
  ui.statusFilter = 'DRAFT';
  assert.deepEqual(ui.filtered.map(row => row.id), ['D']);
  ui.statusFilter = '';
  ui.query = 'abc';
  assert.equal(ui.filtered[0].inventoryQuantity, 0);
  ui.query = 'latitude';
  const next = ui.load('next');
  assert.deepEqual(calls[1].body, {after:'to-page-two'});
  calls[1].resolve({variants: [variant('B','B1')], nextCursor: null});
  await next;
  assert.equal(ui.page, 2);
  assert.equal(ui.hasNext, false);
  assert.equal(ui.filtered[0].id, 'B');
  const back = ui.load('previous');
  assert.deepEqual(calls[2].body, {});
  calls[2].resolve(first);
  await back;
  assert.equal(ui.page, 1);
  assert.equal(ui.filtered[0].id, 'A');
});

test('failed pagination keeps the last page, while an explicit permission error clears retained catalog data', async t => {
  const {ui, status, calls} = setup(t);
  status.value = shop('dev-a.myshopify.com');
  calls[0].resolve({variants: [variant('A','A1')], nextCursor:'after-a'});
  await settle();
  const failed = ui.load('next');
  calls[1].reject(Error('稍后重试|Try again'));
  await failed;
  assert.equal(ui.filtered[0].sku, 'A1');
  assert.equal(ui.page, 1);
  assert.equal(ui.error, '稍后重试');
  const blocked = ui.load('next');
  calls[2].reject(Object.assign(Error('无商品权限|No access'), {status: 403}));
  await blocked;
  assert.equal(ui.count, 0);
  assert.equal(ui.loaded, false);
  assert.equal(ui.hasNext, false);
});

test('leaving, replacing stores or revoking read_products aborts work and discards stale responses', async t => {
  const {ui, status, active, calls, scope} = setup(t);
  status.value = shop('first.myshopify.com');
  ui.query = 'old search';
  status.value = shop('second.myshopify.com');
  assert.equal(calls[0].signal.aborted, true);
  calls[0].resolve({variants:[variant('private','old')], nextCursor:null});
  await settle();
  assert.equal(ui.count, 0);
  assert.equal(ui.query, '');
  assert.equal(ui.pending, true);
  status.value.missingScopes.push('read_products');
  assert.equal(calls[1].signal.aborted, true);
  assert.equal(ui.enabled, false);
  status.value.missingScopes = [];
  active.value = false;
  assert.equal(calls[2].signal.aborted, true);
  calls[1].resolve({variants:[variant('stale','stale')], nextCursor:null});
  calls[2].resolve({variants:[variant('closed','closed')], nextCursor:null});
  await settle();
  assert.equal(ui.loaded, false);
  active.value = true;
  scope.stop();
  assert.equal(calls[3].signal.aborted, true);
  calls[3].resolve({variants:[], nextCursor:null});
});
