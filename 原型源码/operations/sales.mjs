import {check,code,requireBoss,siteDay} from './model.mjs';
import {cents} from './pricing.mjs';

export const saleChannels={online:['线上出售','Online sale'],offline:['线下出售','Offline sale']};
export const recordedSaleChannel=unit=>Object.hasOwn(saleChannels,unit.sale?.channel)?unit.sale.channel:'unknown';

export function salesForUnit(unit) {
  const history = unit.saleHistory ?? [];
  return unit.sale ? [...history, unit.sale] : history;
}

export const driveVerified=wipe=>wipe==='erased'||wipe==='blank';

export function saleEntry(unit) {
  return {n: unit.n, revision: unit.revision, channel:'', zeroConfirmed:false, price: '', purchase: unit.unitPrice ?? ''};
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
    const wipe=driveVerified(unit.prep?.wipe)?unit.prep.wipe:entry.verifiedWipe;
    check(driveVerified(wipe),code(unit.n)+' 请确认硬盘已清除或为空白盘','Verify erasure or a blank drive for '+code(unit.n));
    check(priceCents!==0||entry.zeroConfirmed===true,'请确认零元出库','Confirm the zero-price sale');
    return {unit, wipe, channel:entry.channel, priceCents, costCents, backfill: originalCost === null};
  });

  for (const {unit, wipe, channel, priceCents, costCents, backfill} of validated) {
    if (backfill) unit.unitPrice = (costCents / 100).toFixed(2);
    if(!driveVerified(unit.prep?.wipe)){
      unit.prep={drive:1,system:'pending',...unit.prep,wipe};
      unit.history.push({kind:'driveVerified',by:actor,at,wipe,drive:unit.prep.drive});
    }
    unit.sale = {at, day, by: actor, wh: unit.wh, channel, priceCents, costCents};
    unit.history.push({kind: 'sale', at, by: actor, from: 'ready', to: 'sold', wh: unit.wh, channel});
    unit.stage = 'sold';
    unit.wh = '';
    unit.owner = '';
    unit.revision++;
  }
}

export function revenueReport(units, month = '', channel = 'all', range = null) {
  const rows = units.flatMap(unit => salesForUnit(unit).map((sale, index) => ({
    ...unit, sale, saleSequence: index + 1, saleRowKey: unit.n + '/' + (index + 1)
  }))).filter(row => (!month || row.sale.day.slice(0, 7) === month) &&
    (!range || (range.start && range.end && row.sale.day >= range.start && row.sale.day <= range.end)) &&
    (channel === 'all' || recordedSaleChannel(row) === channel))
    .sort((a, b) => b.sale.at.localeCompare(a.sale.at) || a.n - b.n || b.saleSequence - a.saleSequence);
  let proceeds = 0, cost = 0;
  for (const unit of rows) {
    proceeds += unit.sale.priceCents;
    cost += unit.sale.costCents;
  }
  return {rows, proceeds, cost, spread: proceeds - cost};
}
