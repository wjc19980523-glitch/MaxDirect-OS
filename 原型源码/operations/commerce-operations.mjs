import {computed, ref} from 'vue';
import {commerceChannels, demoComputer, readyComputers} from './commerce.mjs';
import {cols} from './presentation.mjs';

export function commerceProductRows(units, rehearsalItems) {
  const current = [...readyComputers(units), demoComputer];
  const currentKeys = new Set(current.map(device => device.key));
  const links = new Map(rehearsalItems.map(item => [item.key, item]));
  // Keep order history visible if the original was sold or removed from the warehouse.
  return [...current, ...rehearsalItems.filter(item => !currentKeys.has(item.key))].map(device => {
    const link = links.get(device.key), order = link?.order;
    const source = device.sample ? 'sample' : currentKeys.has(device.key) ? 'warehouse' : 'departed';
    const stockState = order ? (order.tracking ? 'shipped' : 'reserved') :
      source === 'departed' ? 'departed' : link ? 'available' : 'unlinked';
    return {key: device.key, asset: device.asset, name: device.name, source, sku: link?.sku || '',
      stockState, quantity: link ? Number(stockState === 'available') : null, order};
  });
}

const searchText = value => String(value ?? '').trim().toLowerCase();
function matches(query, ...values) {
  const needle = searchText(query);
  return !needle || values.some(value => searchText(value).includes(needle));
}
export function filterCommerceProducts(rows, query, status) {
  return rows.filter(row => matches(query, row.asset, row.sku, row.name) &&
    (status === 'all' || (status === 'linked' ? !!row.sku : row.stockState === status)));
}
export function filterCommerceOrders(rows, query, channel, status) {
  return rows.filter(row => row.order &&
    (channel === 'all' || row.order.channel === channel) &&
    (status === 'all' || row.stockState === status) &&
    matches(query, row.order.ref, row.sku, row.asset, row.name, row.order.tracking))
    .sort((first, second) => Number(second.order.ref.slice(5)) - Number(first.order.ref.slice(5)));
}

const states = {
  all: ['全部状态', 'All statuses'], unlinked: ['待关联', 'Unlinked'], linked: ['已关联', 'Linked'],
  available: ['可售', 'Available'], reserved: ['已预留 · 待发货', 'Reserved · awaiting shipment'],
  shipped: ['已模拟发货', 'Demo shipped'], departed: ['已离开待售仓', 'Left ready stock']
};
const sources = {warehouse: ['待售仓设备', 'Ready-stock device'], sample: ['虚构样机', 'Fictional sample'],
  departed: ['历史设备副本', 'Historical device copy']};
const colors = {unlinked: 'grey-7', available: 'positive', reserved: 'orange-9', shipped: 'primary', departed: 'grey-7'};

export function useCommerceOperations({state, commerce, t, openDevice}) {
  const productQuery = ref(''), productStatus = ref('all');
  const orderQuery = ref(''), orderChannel = ref('all'), orderStatus = ref('all');
  const allProducts = computed(() => commerceProductRows(state.value.units, commerce.rehearsalItems));
  const products = computed(() => filterCommerceProducts(allProducts.value, productQuery.value, productStatus.value));
  const orders = computed(() => filterCommerceOrders(allProducts.value, orderQuery.value, orderChannel.value, orderStatus.value));
  const orderCount = computed(() => allProducts.value.filter(row => row.order).length);
  const totals = computed(() => {
    const counts = {unlinked: 0, available: 0, reserved: 0, shipped: 0};
    for (const row of allProducts.value) if (Object.hasOwn(counts, row.stockState)) counts[row.stockState]++;
    return counts;
  });
  const statusLabel = key => t(...states[key]);
  const options = keys => keys.map(value => ({value, label: statusLabel(value)}));
  const productStatuses = computed(() => options(Object.keys(states)));
  const orderStatuses = computed(() => options(['all', 'reserved', 'shipped']));
  const channelOptions = computed(() => [{value: 'all', label: t('全部渠道', 'All channels')},
    ...commerceChannels.map(value => ({value, label: value}))]);
  const productColumns = computed(() => cols([
    ['device', '设备 / 来源', 'Device / source', 'asset'], ['sku', '演练 SKU', 'Demo SKU'],
    ['stockState', '商品状态', 'Product status'], ['quantity', '共享可售量', 'Shared available', 'quantity', 'right'],
    ['action', '操作', 'Action', 'key', 'right']
  ], t));
  const orderColumns = computed(() => cols([
    ['order', '订单 / 渠道', 'Order / channel', row => row.order.ref], ['device', '设备 / SKU', 'Device / SKU', 'asset'],
    ['stockState', '发货状态', 'Shipment status'], ['tracking', '测试运单号', 'Test tracking', row => row.order.tracking],
    ['action', '操作', 'Action', 'key', 'right']
  ], t));
  function open(row) {
    if (row && allProducts.value.some(device => device.key === row.key)) openDevice(row.key);
  }
  function start() {
    const ready = allProducts.value.find(row => !row.order && row.source !== 'departed');
    openDevice(ready?.key || demoComputer.key);
  }
  function selectProductStatus(status) {
    productQuery.value = '';
    productStatus.value = status;
  }
  function selectOrderStatus(status) {
    orderQuery.value = '';
    orderChannel.value = 'all';
    orderStatus.value = status;
  }
  const actionLabel = row => row.stockState === 'unlinked' ? t('关联 SKU', 'Link SKU') :
    row.stockState === 'available' ? t('模拟下单', 'Place demo order') :
    row.stockState === 'reserved' ? t('模拟发货', 'Ship demo order') : t('查看记录', 'View record');
  return {products, orders, productCount: computed(() => allProducts.value.length), orderCount, totals, selectProductStatus, selectOrderStatus,
    productQuery, productStatus, orderQuery, orderChannel, orderStatus, productStatuses, orderStatuses, channelOptions,
    productColumns, orderColumns, statusLabel, statusColor: key => colors[key], sourceLabel: key => t(...sources[key]),
    actionLabel, open, start};
}
