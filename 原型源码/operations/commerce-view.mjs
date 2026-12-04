import {computed, onBeforeUnmount, ref, watch} from 'vue';
import {
  bindDemoSku, commerceChannels, commercePages, demoComputer, emptyRehearsal, readRehearsal,
  readyComputers, reserveDemoComputer, shipDemoComputer
} from './commerce.mjs';
import {filterStoreOrders, storeOrderChannel, storeOrderFulfillment, storeOrderFilterOptions} from './commerce-store-orders.mjs';
import {useCommerceCatalog} from './commerce-catalog.mjs';

export function useCommerce({state, which, page, boss, t, enabled = !!globalThis.document?.getElementById('au-refurb-os')?.hasAttribute('data-recognition')}) {
  const mode = ref('demo'), channel = ref(commerceChannels[0]), ledger = ref(emptyRehearsal());
  const choice = ref(''), sku = ref(''), tracking = ref(''), demoError = ref(''), confirmReset = ref(false);
  const realChoice = ref(''), realSku = ref(''), status = ref(null), match = ref(null), orders = ref(null);
  const pending = ref(''), liveError = ref(''), storageFailed = ref(false);
  const storeFilters = ref({search:'', channel:'', fulfillment:''});
  const orderFilters = computed(() => storeOrderFilterOptions(orders.value?.orders || [], t));
  const filteredOrders = computed(() => filterStoreOrders(orders.value?.orders || [], storeFilters.value));
  const storeQueues = computed(() => [
    ['UNFULFILLED',t('待发货','Unfulfilled'),'pending_actions'],
    ['PARTIALLY_FULFILLED',t('部分发货','Partially fulfilled'),'inventory_2'],
    ['FULFILLED',t('已发货','Fulfilled'),'local_shipping'],
    ['CANCELLED',t('已取消','Cancelled'),'event_busy']
  ].map(([value,label,icon]) => ({value,label,icon,count:filterStoreOrders(orders.value?.orders || [],{fulfillment:value}).length})));
  const ordersPage = () => page.value === 'commerceOrders' && mode.value === 'live';
  const productPage = () => page.value === 'commerceProducts' && mode.value === 'live';
  const catalog = useCommerceCatalog({active:() => enabled && boss.value && productPage(), status, request:requestShopify, t});
  const shopStatus = computed(() => {
    if (status.value?.connected) return status.value.shop?.partnerDevelopment ? t('开发店已连接','Dev store connected') : t('店铺已连接','Store connected');
    if (!enabled) return t('离线演示','Offline demo');
    return status.value?.configured === false ? t('未配置','Not configured') : t('待验证','Unverified');
  });
  const shippingOrder = ref(null), testTracking = ref(''), preview = ref(null), receipt = ref(null);
  const submitted = ref(false), needsRead = ref(false);
  let controller;
  const ready = computed(() => readyComputers(state.value.units));
  const deviceOption = device => ({
    value: device.key,
    label: [device.sample ? t('虚构样机', 'Fictional sample') : '', device.asset, device.name].filter(Boolean).join(' · ')
  });
  const realOptions = computed(() => ready.value.map(deviceOption));
  const devices = computed(() => {
    const current = [...ready.value, demoComputer];
    const keys = new Set(current.map(device => device.key));
    return [...current, ...ledger.value.items.filter(item => !keys.has(item.key))];
  });
  const options = computed(() => devices.value.map(deviceOption));
  const currentKey = computed({
    get: () => devices.value.some(row => row.key === choice.value) ? choice.value : devices.value[0]?.key,
    set: key => { choice.value = key; }
  });
  const computer = computed(() => devices.value.find(row => row.key === currentKey.value));
  const item = computed(() => ledger.value.items.find(row => row.key === currentKey.value));
  const available = computed(() => currentKey.value === demoComputer.key || ready.value.some(row => row.key === currentKey.value));
  const quantity = computed(() => Number(available.value && !!item.value && !item.value.order));
  const linked = computed(() => !!item.value && sku.value.trim() === item.value.sku);
  const storageKey = () => 'maxdirect-commerce-rehearsal-v1:' + which.value;
  const localizedError = e => {
    const [zh, en] = String(e?.message || '').split('|');
    return en ? t(zh, en) : t('请求失败，请重试。', 'Request failed. Try again.');
  };
  function load() {
    let raw = null;
    storageFailed.value = false;
    try { raw = globalThis.sessionStorage.getItem(storageKey()); } catch { storageFailed.value = true; }
    ledger.value = readRehearsal(raw);
    choice.value = ledger.value.items[0]?.key || '';
    fillDevice();
    confirmReset.value = false;
  }
  function fillDevice() {
    sku.value = item.value?.sku || computer.value?.asset || '';
    tracking.value = item.value?.order?.tracking || '';
    demoError.value = '';
  }
  function persist() {
    try {
      if (ledger.value.items.length) globalThis.sessionStorage.setItem(storageKey(), JSON.stringify(ledger.value));
      else globalThis.sessionStorage.removeItem(storageKey());
    } catch { storageFailed.value = true; }
  }
  function demoAction(action) {
    if (!boss.value || page.value !== 'commerceRehearsal') return;
    demoError.value = '';
    if (action === 'reset') {
      if (!confirmReset.value) return;
      ledger.value = emptyRehearsal();
      confirmReset.value = false;
      choice.value = '';
      channel.value = commerceChannels[0];
      fillDevice();
      persist();
      return;
    }
    try {
      if (action === 'ship') shipDemoComputer(ledger.value, currentKey.value, tracking.value);
      else {
        if (!available.value) throw Error('该设备已离开待售仓，请重新选择|This device has left ready stock. Choose another.');
        if (action === 'bind') {
          bindDemoSku(ledger.value, computer.value, sku.value);
          choice.value = currentKey.value;
        }
        if (action === 'reserve' && linked.value) reserveDemoComputer(ledger.value, currentKey.value, channel.value);
      }
      fillDevice();
      persist();
    } catch (e) { demoError.value = localizedError(e); }
  }
  function resetLiveAction() {
    if (pending.value === 'confirm' || pending.value === 'read') orders.value = null;
    controller?.abort();
    controller = undefined;
    pending.value = '';
    selectShipment(null);
  }
  function clearLive() {
    resetLiveAction();
    status.value = null;
    match.value = null;
    orders.value = null;
    storeFilters.value = {search:'', channel:'', fulfillment:''};
  }
  function canShip(order) {
    return !!status.value?.shop?.partnerDevelopment && status.value?.testFulfillmentEnabled === true &&
      order?.test === true && !order.cancelledAt && order.fulfillmentStatus === 'UNFULFILLED';
  }
  function canReadShipment(order) {
    return !!status.value?.shop?.partnerDevelopment && order?.test === true && order.fulfillmentStatus !== 'UNFULFILLED';
  }
  function selectShipment(order, readOnly = false) {
    if (order && (!(readOnly ? canReadShipment(order) : canShip(order)) || pending.value)) return;
    shippingOrder.value = order;
    testTracking.value = '';
    preview.value = null;
    receipt.value = null;
    submitted.value = readOnly;
    needsRead.value = false;
    liveError.value = '';
    if (readOnly) return testShipment('read');
  }
  function chooseReal(key) {
    realChoice.value = key || '';
    realSku.value = ready.value.find(row => row.key === key)?.asset || '';
  }
  async function requestShopify(action, body, request) {
    const response = await fetch('/api/shopify/' + action, {
      method: 'POST', signal: request.signal,
      headers: {'Content-Type': 'application/json', 'X-Shopify-Request': '1', 'X-Actor': 'manager'},
      body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(Error(data.error || '查询失败|Query failed'),{status:response.status});
    return data;
  }
  async function query(action) {
    if (!enabled || !boss.value || pending.value) return;
    if (action === 'status' && !(page.value === 'commerceChannels' || productPage() || ordersPage())) return;
    const overview = page.value === 'commerce' && mode.value === 'live';
    if ((action === 'match' && !productPage()) || (action === 'orders' && !ordersPage() && !overview)) return;
    if (action !== 'status' && !status.value?.connected) return;
    if (action === 'match' && !realSku.value.trim()) return;
    const request = new AbortController();
    controller = request;
    pending.value = action;
    liveError.value = '';
    if (action === 'status') { selectShipment(null); status.value = null; match.value = null; orders.value = null; }
    if (action === 'match') match.value = null;
    if (action === 'orders') { selectShipment(null); orders.value = null; }
    const timer = setTimeout(() => request.abort(), 35000);
    try {
      const data = await requestShopify(action, action === 'match' ? {skus: [realSku.value.trim()]} : {}, request);
      if (controller !== request) return;
      if (action === 'status') {
        status.value = data;
        if (data.connected && page.value === 'commerceChannels') mode.value = 'live';
      }
      if (action === 'match') match.value = data.matches[0];
      if (action === 'orders') orders.value = data;
    } catch (e) {
      if (controller === request) liveError.value = e.name === 'AbortError'
        ? t('本次查询超时，请重试。', 'The query timed out. Please retry.') : localizedError(e);
    } finally {
      clearTimeout(timer);
      if (controller === request) { pending.value = ''; controller = undefined; }
    }
  }
  async function testShipment(action) {
    const order = shippingOrder.value;
    if (!boss.value || !ordersPage() || !order || !enabled || pending.value) return;
    const trackingNumber = testTracking.value.trim();
    if (action !== 'read' && (!canShip(order) || !trackingNumber || submitted.value)) return;
    if (action === 'confirm' && (!preview.value || preview.value.trackingNumber !== trackingNumber)) return;
    const request = new AbortController();
    controller = request;
    pending.value = action;
    liveError.value = '';
    const timer = setTimeout(() => request.abort(), 55000);
    try {
      const orderId = order.id;
      if (action === 'preview') {
        preview.value = null;
        const data = await requestShopify('fulfill-preview', {orderId, trackingNumber}, request);
        if (controller === request) preview.value = data;
        return;
      }
      if (action === 'confirm') {
        const confirmationId = preview.value.confirmationId;
        submitted.value = true;
        needsRead.value = true;
        preview.value = null;
        const confirmed = await requestShopify('fulfill-confirm', {orderId, trackingNumber, confirmationId, action: 'fulfill-test-order'}, request);
        if (controller !== request) return;
        if (confirmed.verified !== true) throw Error('尚未收到履约验证结果。|The fulfillment has not been verified.');
        receipt.value = confirmed;
        order.fulfillmentStatus = confirmed.fulfillmentStatus;
        pending.value = 'read';
      }
      const data = await requestShopify('fulfill-read', {orderId}, request);
      if (controller !== request) return;
      receipt.value = data;
      order.fulfillmentStatus = data.fulfillmentStatus;
      needsRead.value = false;
    } catch (e) {
      if (controller === request) liveError.value = (submitted.value
        ? t('请重新读取店铺履约状态，核对运单。', 'Read the store fulfillment status again to check tracking. ') : '') +
        (e.name === 'AbortError' ? t('请求超时。', 'Request timed out.') : localizedError(e));
    } finally {
      clearTimeout(timer);
      if (controller === request) { pending.value = ''; controller = undefined; }
    }
  }
  watch(which, () => { clearLive(); chooseReal(''); mode.value = 'demo'; load(); }, {immediate: true});
  watch(currentKey, fillDevice, {flush: 'sync'});
  watch(realSku, () => { match.value = null; liveError.value = ''; }, {flush: 'sync'});
  watch(testTracking, () => { preview.value = null; }, {flush: 'sync'});
  watch([page, boss], () => {
    if (!commercePages.includes(page.value) || !boss.value) {
      clearLive(); chooseReal(''); mode.value = 'demo'; confirmReset.value = false;
    } else { resetLiveAction(); confirmReset.value = false; }
  }, {flush: 'sync'});
  watch(mode, resetLiveAction, {flush: 'sync'});
  onBeforeUnmount(clearLive);
  return {mode, channel, channels: commerceChannels, options, currentKey, computer, item, available, linked, quantity,
    rehearsalItems:computed(() => ledger.value.items), storeFilters, orderFilters, filteredOrders, storeQueues,
    storeChannel: order => storeOrderChannel(order,t).label, storeFulfillment: order => storeOrderFulfillment(order,t).label,
    sku, tracking, demoError, confirmReset, storageFailed, demoAction, count: computed(() => ledger.value.items.length),
    enabled, catalog, shopStatus, realChoice, realOptions, realSku, chooseReal, pending, status, match, orders, liveError, query,
    canShip, canReadShipment, shippingOrder, selectShipment, testTracking, preview, receipt, submitted, needsRead, testShipment,
    trackingFound: computed(() => !!testTracking.value.trim() && receipt.value?.fulfillments?.some(row => row.trackingNumbers.includes(testTracking.value.trim())))};
}
