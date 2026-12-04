import {check, code, emptyPrep, id, requireBoss} from './model.mjs';
import {cents} from './pricing.mjs';
import {salesForUnit} from './sales.mjs';

const platforms = ['Shopify','eBay AU','Amazon AU'];
const clean = value => typeof value === 'string' ? value.trim() : '';
const identifier = value => clean(value).toUpperCase();
const sameLabel = (a,b) => !!identifier(a) && identifier(a) === identifier(b);
const validTime = at => typeof at === 'string' && Number.isFinite(Date.parse(at));
const allRows = state => state.returnReceipts || [];

function money(value) {
  if (value == null) return null;
  const amount = typeof value.amount === 'number' && Number.isSafeInteger(value.amount)
    ? String(value.amount) : clean(value.amount);
  const currency = identifier(value.currency);
  check(/^\d+(?:\.\d+)?$/.test(amount) && amount.length <= 64 && /^[A-Z]{3}$/.test(currency),
    '金额必须是含币种的非负十进制数','Enter a non-negative decimal amount with a currency');
  return {amount,currency};
}
function audFromCents(value) {
  if (!Number.isSafeInteger(value) || value < 0) return null;
  return {amount:Math.floor(value/100) + '.' + String(value%100).padStart(2,'0'),currency:'AUD'};
}
function amountEqual(a,b) {
  const decimal = value => value.replace(/^0+(?=\d)/,'').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');
  return a.currency === b.currency && decimal(a.amount) === decimal(b.amount);
}
function normalize(event) {
  check(event && platforms.includes(event.channel) && clean(event.storeId) && clean(event.returnRef) &&
    clean(event.returnLineId) && clean(event.orderRef),'请提供渠道、店铺、退货单号、退货行及原订单号','Provide the channel, store, return ID, return line and original order');
  check(event.quantity == null || event.quantity === 1, '每条退货须对应一台设备，请拆分多台明细并核对出库设备','Each return line must identify one device. Split multi-unit returns using dispatch identities');
  check(event.requiresReceipt == null || typeof event.requiresReceipt === 'boolean',
    '请明确是否需要实物寄回','Specify whether the item must be returned');
  const source = event.source ?? 'manual';
  check(['platform','manual','demo'].includes(source),'未知的退货来源','Unknown return source');
  check(event.refundAt == null || event.refundAt === '' || validTime(event.refundAt),'平台退款时间无效','Invalid platform refund time');
  return {channel:event.channel,storeId:clean(event.storeId),returnRef:clean(event.returnRef),returnLineId:clean(event.returnLineId),
    orderRef:clean(event.orderRef),lineId:clean(event.lineId),reportedSku:clean(event.sku),reportedAsset:clean(event.asset),
    reportedSerial:clean(event.serial),reason:clean(event.reason),source,refundRef:clean(event.refundRef),refundAt:event.refundAt || null,
    requiresReceipt:event.requiresReceipt !== false,refundAmount:money(event.refundAmount),reportedSaleAmount:money(event.saleAmount)};
}
function saleScopeMatches(sale,event) {
  return sale?.platform === event.channel && clean(sale.storeId) === event.storeId && clean(sale.orderRef) === event.orderRef;
}
function matchingLine(sale,event) {
  if (!saleScopeMatches(sale,event)) return false;
  if (!event.lineId) return true;
  if (clean(sale.lineId)) return clean(sale.lineId) === event.lineId;
  // Older exports overloaded lineKey with identifiers or product text. Require a physical identity to rely on it.
  return !!(event.reportedAsset || event.reportedSerial) && clean(sale.lineKey) === event.lineId;
}
function physicalMatch(unit,sale,event) {
  if (event.reportedAsset && !sameLabel(event.reportedAsset,code(unit.n))) return false;
  const serial = clean(sale.product?.serial) || (unit.sale === sale ? clean(unit.serial) : '');
  if (event.reportedSerial && !sameLabel(event.reportedSerial,serial)) return false;
  return true;
}
function resolveSale(state,event) {
  check(event.lineId || event.reportedAsset || event.reportedSerial,
    '请提供原订单行号或出库设备标识，单凭 SKU 无法确认实物','Provide the original order line or dispatch identity. A SKU alone cannot identify the device');
  const lines = [];
  for (const unit of state.units) {
    for (const sale of salesForUnit(unit)) {
      if (matchingLine(sale,event)) lines.push({unit,sale});
    }
  }
  const matches = lines.filter(({unit,sale})=>physicalMatch(unit,sale,event));
  check(matches.length === 1,matches.length?'原订单对应多台或多次出库，请补充原订单行和可靠的出库设备标识':'找不到与店铺、订单及明细一致的出库设备，请核对原销售记录',
    matches.length?'Multiple devices or sales match. Provide the original line and dispatch identity':'No matching dispatch for this store and order line. Verify the original sale');
  const {unit,sale} = matches[0];
  const activeSale = unit.stage === 'sold' && unit.sale === sale;
  check(event.requiresReceipt === false || activeSale,'这次出库对应的设备已退回或不在已售状态','The device from this sale has already returned or is no longer sold');
  check(!sale.product?.asset || sameLabel(sale.product.asset,code(unit.n)),'出库设备编号与设备档案冲突','The dispatch asset ID conflicts with the device record');
  check(!activeSale || !sale.product?.serial || !unit.serial || sameLabel(sale.product.serial,unit.serial),'出库序列号与设备档案冲突','The dispatch serial conflicts with the device record');
  const sku = clean(sale.product?.sku) || clean(sale.sku);
  check(!event.reportedSku || !sku || sameLabel(event.reportedSku,sku),'退货 SKU 与原出库记录不符','The reported SKU conflicts with the original dispatch');
  check(validTime(sale.at),'原销售出库时间缺失，请先核对原始出库记录','Verify the original sale timestamp before receiving a return');
  return {unit,sale};
}
function origin(state,unit) {
  const docs = state.receipts.filter(doc => doc.id === unit.receipt);
  const first = unit.history?.find(event => event.kind === 'receive');
  check(docs.length <= 1 && (!docs.length || docs[0].posted !== false),'原入库单重复或尚未入库，请核对采购记录','The original receipt is duplicated or unposted');
  const receipt = docs[0], eventWarehouse = clean(first?.wh), receiptWarehouse = clean(receipt?.wh);
  check(!eventWarehouse || !receiptWarehouse || eventWarehouse === receiptWarehouse,
    '原入库单与首次收货历史的仓库不一致，请人工核对','The original receipt and first receiving event identify different warehouses');
  const warehouseId = receiptWarehouse || eventWarehouse;
  check(warehouseId && state.warehouses.filter(warehouse=>warehouse.id === warehouseId).length === 1,
    '原收货仓缺失或已删除，无法安全分仓','The original receiving warehouse is missing or no longer exists');
  return {warehouseId,receiptId:unit.receipt || '',batch:receipt?.batch || ''};
}
function sameReturn(row,event) {
  return row.channel === event.channel && row.storeId === event.storeId && row.returnRef === event.returnRef && row.returnLineId === event.returnLineId;
}
function mergeDuplicate(row,event) {
  check(row.orderRef === event.orderRef && row.source === event.source && (!event.lineId || row.lineId === event.lineId) &&
    (!event.reportedAsset || sameLabel(row.asset,event.reportedAsset)) && (!event.reportedSerial || sameLabel(row.serial,event.reportedSerial)) &&
    (!event.reportedSku || sameLabel(row.sku,event.reportedSku)),
    '重复退货事件指向不同的订单或设备，请核对','Repeated return event conflicts with its order or device');
  check(!row.refundRef || !event.refundRef || row.refundRef === event.refundRef,'退款参考号与已登记记录冲突','The refund reference conflicts with the registered return');
  check(!row.refundAt || !event.refundAt || Date.parse(row.refundAt) === Date.parse(event.refundAt),
    '平台退款时间与已登记记录冲突','The refund time conflicts with the registered return');
  check(!row.refundAmount || !event.refundAmount || amountEqual(row.refundAmount,event.refundAmount),
    '退款金额或币种与已登记记录冲突','The refund amount or currency conflicts with the registered return');
  check(!row.reportedSaleAmount || !event.reportedSaleAmount || amountEqual(row.reportedSaleAmount,event.reportedSaleAmount),
    '原销售金额或币种与已登记记录冲突','The original sale amount or currency conflicts with the registered return');
  if (event.reportedSaleAmount) { row.reportedSaleAmount = event.reportedSaleAmount; row.saleAmount = event.reportedSaleAmount; }
  if (event.refundAmount) row.refundAmount = event.refundAmount;
  if (event.refundRef) row.refundRef = event.refundRef;
  if (event.refundAt && !row.refundAt) row.refundAt = event.refundAt;
  return row;
}
export function ingestReturn(state,actor,input,at) {
  requireBoss(actor);
  check(validTime(at),'退货登记时间无效','Invalid return registration time');
  const event = normalize(input);
  const duplicate = allRows(state).find(row=>sameReturn(row,event));
  if (duplicate) {
    check(input.requiresReceipt == null || (duplicate.requiresReceipt !== false) === event.requiresReceipt,
      '同一退货明细的寄回要求不一致','The receipt requirement conflicts with the registered return line');
    return mergeDuplicate(duplicate,event);
  }
  const {unit,sale} = resolveSale(state,event);
  const receiving = event.requiresReceipt ? origin(state,unit) : {warehouseId:null,receiptId:unit.receipt || '',
    batch:state.receipts.find(doc=>doc.id===unit.receipt)?.batch || ''};
  check(Date.parse(at) >= Date.parse(sale.at),'退货登记时间早于销售出库','Return registration predates the sale');
  check(!event.requiresReceipt || !allRows(state).some(row=>row.requiresReceipt !== false && row.unitN===unit.n && row.saleAt===sale.at),
    '这台设备的本次出库已有退货记录','A return already exists for this dispatch');
  const lineId = event.lineId || clean(sale.lineId);
  const sku = clean(sale.product?.sku) || clean(sale.sku) || event.reportedSku;
  const row = {...event,...receiving,id:id(),status:event.requiresReceipt?'pending':'refundOnly',unitN:unit.n,asset:code(unit.n),
    serial:(unit.sale===sale?clean(unit.serial):'')||clean(sale.product?.serial),model:[unit.brand,unit.model].filter(Boolean).join(' '),
    lineId,sku,saleAmount:event.reportedSaleAmount || audFromCents(sale.priceCents),
    saleAt:sale.at,createdAt:at,createdBy:actor,receivedAt:null,receivedBy:null};
  (state.returnReceipts ||= []).push(row);
  return row;
}
export function pendingReturnRows(state) {
  return allRows(state).filter(row=>row.status === 'pending' && row.requiresReceipt !== false);
}
export function receiveReturn(state,actor,id,scan,at) {
  requireBoss(actor);
  const row = allRows(state).find(candidate=>candidate.id===id);
  check(row?.status === 'pending' && row.requiresReceipt !== false,'该退货不在待收队列，请刷新记录','This return is not awaiting receipt. Refresh the queue');
  check(validTime(at) && Date.parse(at) >= Date.parse(row.createdAt),'实收时间无效或早于退货登记','Invalid receipt time or receipt predates registration');
  const input = identifier(scan);
  check(input,'请扫描原资产码或原厂序列号','Scan the original asset ID or manufacturer serial');
  const scanned = state.units.filter(unit=>sameLabel(code(unit.n),input) || sameLabel(unit.serial,input) || sameLabel(unit.sale?.product?.serial,input));
  check(scanned.length === 1 && scanned[0].n === row.unitN,
    scanned.length>1?'扫描标识对应多台设备，请扫描唯一资产码':'扫描设备与该退货明细不符',
    scanned.length>1?'The scan identifies several devices. Scan a unique asset ID':'The scanned device does not match this return line');
  // Revalidate inside the same state transaction; a sale, warehouse or dispatch mapping can change between event ingestion and scanning.
  const {unit,sale} = resolveSale(state,row), receiving = origin(state,unit);
  check(unit.n === row.unitN && sale.at === row.saleAt && receiving.warehouseId === row.warehouseId && receiving.receiptId === row.receiptId &&
    (!row.serial || sameLabel(unit.serial || sale.product?.serial,row.serial)),
    '设备出库记录或原入库仓已变更，请复核该退货','The dispatch or original warehouse has changed. Review the return');
  const previousPrep = unit.prep ? {...unit.prep} : null;
  const transaction = {kind:'returnReceive',from:'sold',to:'inspect',wh:row.warehouseId,by:actor,at,returnId:row.id,
    returnRef:row.returnRef,orderRef:row.orderRef,asset:row.asset,scan:clean(scan),previousPrep};
  // Moving the original sale object preserves legacy financial and order-import metadata.
  (unit.saleHistory ||= []).push(sale);
  delete unit.sale;
  const originalCost = audFromCents(sale.costCents);
  if (cents(unit.unitPrice) === null && originalCost) unit.unitPrice = originalCost.amount;
  unit.stage = 'inspect';
  unit.wh = row.warehouseId;
  unit.owner = '';
  unit.prep = emptyPrep(previousPrep?.drive || 1);
  (unit.history ||= []).push(transaction);
  unit.revision = (unit.revision || 0) + 1;
  Object.assign(row,{status:'received',receivedAt:at,receivedBy:actor,scan:clean(scan)});
  return row;
}
