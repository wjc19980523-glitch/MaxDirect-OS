import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  filterStoreOrders, storeOrderChannel, storeOrderFilterOptions, storeOrderFulfillment
} from './commerce-store-orders.mjs';

const english = (_, en) => en;
const rows = Object.freeze([
  {name:'#AU-01002', sourceIdentifier:'02-00111-89612', channelName:'eBay Australia', fulfillmentStatus:'UNFULFILLED'},
  {name:'#AU-01001', channelName:'Marketplace Connect', fulfillmentStatus:'PARTIALLY_FULFILLED'},
  {name:'#00999', channelName:'eBay Australia', fulfillmentStatus:'UNFULFILLED', cancelledAt:'2026-10-02'},
  {name:'#00998', channelName:'web', fulfillmentStatus:'FULFILLED'},
  {name:'#00997', channelName:'Online Store', fulfillmentStatus:'ON_HOLD'},
  {name:'#00996'}
].map(Object.freeze));

test('only the loaded orders are searched by store or external order number, preserving their original order', () => {
  assert.deepEqual(filterStoreOrders(rows, {search:' ＡＵ－０１ '}), rows.slice(0, 2));
  assert.deepEqual(filterStoreOrders(rows, {search:'00111-89'}), [rows[0]]);
  assert.deepEqual(filterStoreOrders(rows, {search:'#00998'}), [rows[3]]);
  assert.deepEqual(filterStoreOrders(rows, {search:'no-such-order'}), []);
  assert.deepEqual(filterStoreOrders(rows), rows);
});

test('channel and fulfillment filters combine with order number, canceled orders are excluded from unfulfilled', () => {
  const channel = storeOrderChannel(rows[0]).value;
  assert.deepEqual(filterStoreOrders(rows, {channel, fulfillment:'UNFULFILLED', search:'01002'}), [rows[0]]);
  assert.deepEqual(filterStoreOrders(rows, {channel, fulfillment:'CANCELLED'}), [rows[2]]);
  assert.deepEqual(filterStoreOrders(rows, {channel, fulfillment:'PARTIALLY_FULFILLED'}), []);
  assert.equal(storeOrderFulfillment(rows[2], english).label, 'Cancelled');
});

test('filter options reflect this result set, keep connector labels and provide both languages for unknowns', () => {
  const options = storeOrderFilterOptions(rows, english);
  assert.deepEqual(options.channels.map(option => option.label), ['eBay Australia','Marketplace Connect','Shopify online store','Unknown source']);
  assert.deepEqual(filterStoreOrders(rows, {channel:'unknown'}), [rows[5]]);
  assert.deepEqual(filterStoreOrders(rows, {channel:storeOrderChannel(rows[1]).value}), [rows[1]]);
  assert.equal(storeOrderChannel(rows[5]).label, '未识别来源');
  assert.equal(storeOrderFulfillment({fulfillmentStatus:'FUTURE_ENUM'}).label, 'FUTURE_ENUM');
  assert.equal(storeOrderFulfillment(rows[5], english).label, 'Unknown status');
  assert.deepEqual(storeOrderFilterOptions([]), {channels:[], fulfillments:[]});
});
