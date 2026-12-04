const chinese = (zh, en) => zh;
const text = value => String(value ?? '').trim();
const searchText = value => text(value).normalize('NFKC').toLowerCase();

const statusLabels = new Map([
  ['UNFULFILLED', ['未发货', 'Unfulfilled']],
  ['PARTIALLY_FULFILLED', ['部分发货', 'Partially fulfilled']],
  ['FULFILLED', ['已发货', 'Fulfilled']],
  ['CANCELLED', ['已取消', 'Cancelled']],
  ['ON_HOLD', ['暂停发货', 'On hold']],
  ['SCHEDULED', ['已安排发货', 'Scheduled']],
  ['IN_PROGRESS', ['履约中', 'In progress']],
  ['FULFILLMENT_NOT_REQUIRED', ['无需发货', 'Fulfillment not required']],
  ['OPEN', ['未处理', 'Open']],
  ['PENDING_FULFILLMENT', ['等待履约', 'Pending fulfillment']],
  ['REQUEST_DECLINED', ['履约请求被拒绝', 'Request declined']],
  ['RESTOCKED', ['已重新入库', 'Restocked']]
]);

export function storeOrderChannel(order, t = chinese) {
  const raw = text(order.channelName);
  if (!raw) return {value:'unknown', label:t('未识别来源', 'Unknown source')};
  const normalized = searchText(raw);
  if (normalized === 'web' || normalized === 'online store') {
    return {value:'source:web', label:t('Shopify 网店', 'Shopify online store')};
  }
  return {value:'source:' + normalized, label:raw};
}

export function storeOrderFulfillment(order, t = chinese) {
  const value = order.cancelledAt ? 'CANCELLED' : text(order.fulfillmentStatus).toUpperCase();
  if (!value) return {value:'unknown', label:t('未识别状态', 'Unknown status')};
  const labels = statusLabels.get(value);
  return {value, label:labels ? t(...labels) : value};
}

export function storeOrderFilterOptions(orders = [], t = chinese) {
  const channels = new Map();
  const fulfillments = new Map();
  for (const order of orders) {
    const channel = storeOrderChannel(order, t);
    const status = storeOrderFulfillment(order, t);
    if (!channels.has(channel.value)) channels.set(channel.value, channel);
    if (!fulfillments.has(status.value)) fulfillments.set(status.value, status);
  }
  return {channels:[...channels.values()], fulfillments:[...fulfillments.values()]};
}

export function filterStoreOrders(orders = [], {search = '', channel = '', fulfillment = ''} = {}) {
  const number = searchText(search);
  return orders.filter(order =>
    (!number || searchText(order.name).includes(number) || searchText(order.sourceIdentifier).includes(number)) &&
    (!channel || storeOrderChannel(order).value === channel) &&
    (!fulfillment || storeOrderFulfillment(order).value === fulfillment));
}
