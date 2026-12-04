import {check, code} from './model.mjs';
import {restoreReturnCase} from './return-cases.mjs';

export const commerceChannels = ['Amazon AU', 'eBay AU', 'Shopify'];
export const commercePages = ['commerce', 'commerceProducts', 'commerceOrders', 'commerceReturns', 'commerceChannels', 'commerceRehearsal'];
export const demoComputer = Object.freeze({
  key: 'sample:latitude', asset: 'DEMO-001', name: 'Dell Latitude 5420', sample: true
});

export function readyComputers(units) {
  return units.filter(unit => unit.stage === 'ready' && !unit.sale).map(unit => ({
    key: JSON.stringify([unit.receipt, unit.n]), asset: code(unit.n),
    name: [unit.brand, unit.model].filter(Boolean).join(' '), sample: false,
    ...(typeof unit.serial === 'string' && unit.serial.trim() ? {serial:unit.serial.trim()} : {})
  }));
}

// This ledger contains copies only. Warehouse records are never passed to a transition.
export const emptyRehearsal = () => ({version: 1, items: []});

export function bindDemoSku(ledger, computer, input) {
  const sku = String(input ?? '').trim();
  check(computer?.key && sku.length > 0 && sku.length <= 128,
    '请选择设备并填写 1–128 个字符的 SKU', 'Select a device and enter a SKU of 1–128 characters');
  const existing = ledger.items.find(item => item.key === computer.key);
  check(!existing?.order, '该设备已被模拟订单预留', 'A demo order has already reserved this device');
  check(!ledger.items.some(item => item.key !== computer.key && item.sku.toUpperCase() === sku.toUpperCase()),
    '该 SKU 已关联其他演示设备', 'Another demo device already uses this SKU');
  if (existing) existing.sku = sku;
  else ledger.items.push({...computer, sku, order: null});
}

export function reserveDemoComputer(ledger, key, channel) {
  const item = ledger.items.find(row => row.key === key);
  check(item && commerceChannels.includes(channel), '请先关联设备并选择渠道', 'Link a device and select a channel');
  check(!item.order, '这台设备已被预留，可售库存为 0', 'This device is reserved and has no available stock');
  const index = ledger.items.filter(row => row.order).length + 1;
  item.order = {ref: 'DEMO-' + String(index).padStart(4, '0'), channel, tracking: ''};
}

export function shipDemoComputer(ledger, key, input) {
  const order = ledger.items.find(item => item.key === key)?.order;
  check(order && !order.tracking, '请选择待发货的模拟订单', 'Select a demo order awaiting shipment');
  const tracking = String(input ?? '').trim();
  check(tracking.length > 0 && tracking.length <= 128,
    '请填写 1–128 个字符的测试运单号', 'Enter a test tracking number of 1–128 characters');
  order.tracking = tracking;
}

export function readRehearsal(raw) {
  try {
    const saved = JSON.parse(raw);
    if (saved?.version !== 1 || !Array.isArray(saved.items)) return emptyRehearsal();
    const result = emptyRehearsal();
    const orderRefs = new Set();
    for (const row of saved.items) {
      if (!row || typeof row.key !== 'string' || typeof row.asset !== 'string' ||
          typeof row.name !== 'string' || typeof row.sample !== 'boolean' || typeof row.sku !== 'string' ||
          result.items.some(item => item.key === row.key)) return emptyRehearsal();
      bindDemoSku(result, {key: row.key, asset: row.asset, name: row.name, sample: row.sample,
        ...(typeof row.serial === 'string' && row.serial.trim() ? {serial:row.serial.trim()} : {})}, row.sku);
      if (row.order !== null) {
        const order = row.order;
        if (!order || !commerceChannels.includes(order.channel) || !/^DEMO-\d+$/.test(order.ref) ||
            orderRefs.has(order.ref) || typeof order.tracking !== 'string' || order.tracking.length > 128) return emptyRehearsal();
        orderRefs.add(order.ref);
        result.items.at(-1).order = {ref: order.ref, channel: order.channel, tracking: order.tracking};
        restoreReturnCase(result.items.at(-1),order.returnCase);
      }
    }
    return result;
  } catch {
    return emptyRehearsal();
  }
}
