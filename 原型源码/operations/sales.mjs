import {check,code,requireBoss,siteDay} from './model.mjs';
import {cents} from './pricing.mjs';

export const saleChannels={online:['线上出售','Online sale'],offline:['线下出售','Offline sale']};
export const recordedSaleChannel=unit=>Object.hasOwn(saleChannels,unit.sale?.channel)?unit.sale.channel:'unknown';

export function saleEntry(unit) {
  return {n: unit.n, revision: unit.revision, channel:'', price: '', purchase: unit.unitPrice ?? ''};
}

export function confirmSale(state, actor, entries, at) {
  requireBoss(actor);
  check(entries.length, '请先选择待售设备', 'Select ready stock first');
  const day = siteDay(at, state.zone);
  const inventory = new Map(state.units.map(unit => [unit.n, unit]));
  const seen = new Set();
  const validated = entries.map(entry => {
    const unit = inventory.get(entry.n);
    check(!seen.has(entry.n), '出库设备重复', 'Duplicate device in sale');
    seen.add(entry.n);
    check(unit?.stage === 'ready' && !unit.sale && unit.revision === entry.revision,
      code(entry.n) + ' 库存已变更，请重选', code(entry.n) + ' stock changed. Select again');
    check(Object.hasOwn(saleChannels,entry.channel), '请选择线上或线下出售', 'Choose online or offline sale');
    const priceCents = cents(entry.price);
    const originalCost = cents(unit.unitPrice);
    const costCents = originalCost ?? cents(entry.purchase);
    check(priceCents !== null, '请填写每台设备的成交价，最多两位小数', 'Enter each sale price with up to two decimals');
    check(costCents !== null, '请补录缺失的收购价，最多两位小数', 'Enter the missing purchase price with up to two decimals');
    return {unit, channel:entry.channel, priceCents, costCents, backfill: originalCost === null};
  });

  for (const {unit, channel, priceCents, costCents, backfill} of validated) {
    if (backfill) unit.unitPrice = (costCents / 100).toFixed(2);
    unit.sale = {at, day, by: actor, wh: unit.wh, channel, priceCents, costCents};
    unit.history.push({kind: 'sale', at, by: actor, from: 'ready', to: 'sold', wh: unit.wh, channel});
    unit.stage = 'sold';
    unit.wh = '';
    unit.owner = '';
    unit.revision++;
  }
}

export function revenueReport(units, month = '', channel = 'all', range = null) {
  const rows = units.filter(u => u.sale && (!month || u.sale.day.slice(0, 7) === month) &&
    (!range || (range.start && range.end && u.sale.day>=range.start && u.sale.day<=range.end)) && (channel==='all'||recordedSaleChannel(u)===channel))
    .sort((a, b) => b.sale.at.localeCompare(a.sale.at) || a.n - b.n);
  let proceeds = 0, cost = 0;
  for (const unit of rows) {
    proceeds += unit.sale.priceCents;
    cost += unit.sale.costCents;
  }
  return {rows, proceeds, cost, spread: proceeds - cost};
}
