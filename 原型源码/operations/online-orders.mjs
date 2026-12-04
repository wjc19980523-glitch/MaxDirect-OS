import {code,requireBoss} from './model.mjs';
import {cents} from './pricing.mjs';
import {confirmSale,driveVerified,salesForUnit} from './sales.mjs';

const text=value=>String(value??'').trim();
const norm=value=>text(value).normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
// Keep the original reference for display and normalize only formatting used by exports.
export function orderKey(value){
  return norm(value).replace(/^="([^"]+)"$/,'$1').replace(/^'/,'').replace(/^#/,'').replace(/^(\d+)\.0+$/,'$1').trim();
}
const header=value=>norm(value).replace(/[\s./_():：#-]/g,'');
const fields={
  order:['订单号','订单编号','平台订单号','网店订单号','客户订单号','主订单编号','order','order id','order number','order no','amazon-order-id','sales order number'],
  line:['订单行号','订单明细编号','order line id','line item id','order-item-id','transaction id'],
  asset:['设备编号','资产编号','asset id','asset number','device id'],
  serial:['序列号','原厂序列号','serial','serial number','s/n','service tag'],
  sku:['sku','产品sku','商家编码','商品编码','lineitem sku','seller sku','custom label','custom label (SKU)'],
  model:['型号','设备型号','商品型号','商品名称','商品标题','model','product name','item title','lineitem name','product-name','title'],
  brand:['品牌','brand','manufacturer'],
  qty:['数量','购买数量','销售数量','台数','qty','quantity','lineitem quantity','quantity-purchased'],
  price:['单价','成交价','成交单价','销售单价','售价','unit price','sale price','price each','lineitem price','sold for'],
  total:['行金额','商品小计','行小计','line total','line subtotal','item subtotal'],
  currency:['币种','货币','currency','currency code'],
  status:['订单状态','交易状态','order status','status'],
  payment:['支付状态','付款状态','financial status','payment status'],
  fulfillment:['发货状态','履约状态','fulfillment status','lineitem fulfillment status','shipping status'],
  cancelled:['取消时间','cancelled at','canceled at'],
  refund:['退款金额','refunded amount','refund amount'],
  paidOn:['付款日期','paid on date','paid at','shipped on date'],
  discount:['行折扣','lineitem discount'],orderDiscount:['订单折扣','discount amount','order discount']
};
const aliases=new Map(Object.entries(fields).flatMap(([k,list])=>list.map(h=>[header(h),k])));
function columns(row){
  const keys=row.map(v=>aliases.get(header(v).replace(/(?:aud|usd|nzd|eur|gbp|cad|cny|澳元|美元)$/,'')));
  if(keys.includes('sku')&&keys.includes('qty')&&keys.includes('price')&&row.some(v=>norm(v)==='lineitem sku')){
    row.forEach((v,i)=>{if(norm(v)==='name')keys[i]='order';});
  }
  return keys;
}
export function orderHeader(rows){
  return rows.findIndex(row=>{const keys=columns(row);return keys.includes('order')&&keys.some(k=>['asset','serial','sku','model','qty','payment','status'].includes(k));});
}
function sheetEvidence(rows,index){
  // Only preamble and column labels describe the document. Customer or product
  // text in detail rows is not evidence of the inventory direction.
  const preamble=[];
  for(const row of rows.slice(0,index<0?12:index+1)){
    preamble.push(row.join(' '));
    if(index<0&&columns(row).filter(Boolean).length>=2)break;
  }
  return preamble.join(' ');
}
export function orderFileKind(rows,sourceName=''){
  const index=orderHeader(rows);
  const raw=sheetEvidence(rows,index);
  const purchase=/收购|采购|供货|供应商|回收清单|卖家清单|purchase|supplier|seller manifest/i.test(raw);
  const sales=(index>=0&&columns(rows[index]).some(k=>['payment','fulfillment','status','refund','cancelled','paidOn'].includes(k)))||
    /网店|电商|线上销售|销售订单|销售出库|售出清单|lineitem|sales order|customer order|sold for/i.test(raw);
  if(sales&&purchase)return 'choose';
  if(purchase)return 'receipt';
  if(sales)return 'orders';
  const incoming=/采购清单|回收清单|收购清单|卖家清单|seller[ _-]*manifest|purchase[ _-]*(?:orders?|manifest)/i.test(sourceName);
  const outgoing=/网店订单|销售订单|销售出库|sales[ _-]*orders?|(?:shopify|ebay|amazon)[ _-]+orders?/i.test(sourceName);
  if(incoming===outgoing)return 'choose';
  return incoming?'receipt':'orders';
}
export function attachmentSheetIndex(sheets){
  if(sheets.length<2)return 0;
  const nonempty=sheets.map(({data},i)=>({data,i})).filter(({data})=>data.some(r=>r.some(v=>text(v))));
  if(nonempty.length===1)return nonempty[0].i;
  const candidates=nonempty.filter(({data})=>orderHeader(data)>=0||data.some(r=>columns(r).filter(Boolean).length>=2||
    r.some(v=>/^(?:收购总额|收购总金额|采购总额|整批收购金额|purchase total|batch purchase total)$/i.test(text(v)))));
  return candidates.length===1?candidates[0].i:-1;
}
const foreign=/\b(?:USD|NZD|CAD|GBP|EUR|CNY|JPY|HKD|SGD|RMB)\b|US\$|NZ\$|CA\$|美元|人民币|[€£¥￥]/i;
function money(v){
  const plain=text(v).replace(/^(?:AUD\s*|AU?\$\s*|\$\s*)+/i,'').replace(/(?:\s*(?:AUD|澳元|澳币))+$/i,'').trim();
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(plain))return null;
  return cents(plain.replaceAll(',',''));
}
function discountAmount(v){
  const raw=text(v);
  if(!raw)return 0;
  return money(raw.replace(/^-\s*/,''));
}
const placeholder=/^(?:[-—–]+|n\/?a|none|null|nil|no|false|无|否|未取消|未退款|无退款|0(?:\.0+)?)$/i;
const cleanState=s=>s.replace(/\b(?:no|not|non|un)[-\s]*(?:refund(?:ed|able)?|cancel(?:led|ed)?)\b|无退款|未退款|未取消/gi,'').replace(/^[\s·,;/|+-]+|[\s·,;/|+-]+$/g,'');
const blocked=/cancel|refund|unpaid|not paid|pending payment|awaiting payment|void|returned|return requested|on[ -]hold|fraud|chargeback|failed|partially paid|disputed|未支付|待支付|未付|待付|退款|取消|关闭|交易失败|拒付|退货|已退/;
const settled=/^(paid|payment received|completed|complete|fulfilled|shipped|delivered|dispatched|payment complete|已付款|已支付|已发货|已签收|交易成功|已完成|已成交|已收货|已送达|待发货|待收货)$/;
function stateOf(row){
  const states=[row.payment,row.status,row.fulfillment].filter(Boolean).map(v=>cleanState(norm(v))).filter(Boolean);
  const cancelled=row.cancelled&&!placeholder.test(text(row.cancelled));
  const refunded=row.refund&&!placeholder.test(text(row.refund))&&money(row.refund)!==0;
  if(cancelled||states.some(s=>blocked.test(s))||refunded)return 'excluded';
  const payment=row.payment?cleanState(norm(row.payment)):'';
  if(payment&&!settled.test(payment))return 'review';
  if(states.some(s=>settled.test(s))||(row.paidOn&&Number.isFinite(Date.parse(row.paidOn))&&/\d{4}/.test(row.paidOn)))return 'sold';
  if(!payment&&!row.status&&/^(unfulfilled|partially fulfilled|未发货|未履约)$/i.test(row.fulfillment||''))return 'unspecified';
  return states.length?'review':'unspecified';
}
export function parseOrders(rows){
  const start=orderHeader(rows);
  if(start<0)throw Error('未找到订单表头。请使用含订单号及设备编号、序列号、SKU 或型号的 CSV / XLSX。|No order header found. Include an order number and asset ID, serial, SKU or model in a CSV or XLSX.');
  const keys=columns(rows[start]),result=[],terms=new Map();
  const shopify=rows[start].some(v=>norm(v)==='lineitem sku')&&rows[start].some(v=>norm(v)==='name');
  let previousOrder='';
  // Two fulfilment / date columns are common in platform exports. Keep the most informative value.
  for(let i=start+1;i<rows.length;i++){
    const cells=rows[i];if(!cells.some(c=>text(c))){previousOrder='';continue;}
    const row={row:i+1};
    keys.forEach((k,j)=>{if(k&&text(cells[j])&&(!row[k]||k==='fulfillment'&&settled.test(norm(cells[j]))))row[k]=text(cells[j]);});
    if(shopify&&!row.order&&row.sku&&row.qty)row.order=previousOrder;
    previousOrder=row.order||'';
    if(!row.order&&![row.asset,row.serial,row.sku,row.model,row.qty].some(Boolean))continue;
    const key=orderKey(row.order);
    const termsForOrder=terms.get(key)||{};
    if(row.currency&&!/^(aud|澳元|澳币|a\$|au\$)$/i.test(row.currency))termsForOrder.foreign=row.currency;
    if(row.orderDiscount&&discountAmount(row.orderDiscount)!==0)termsForOrder.discount=row.orderDiscount;
    terms.set(key,termsForOrder);
    const qty=Number(row.qty||((row.asset||row.serial)?1:NaN));
    const priceText=row.price||row.total||'',currencyHeaders=rows[start].filter((v,j)=>keys[j]==='price'||keys[j]==='total');
    const otherCurrency=foreign.test([row.price,row.total,...currencyHeaders].join(' '))||!!row.currency&&!/^(?:aud|澳元|澳币|a\$|au\$)$/i.test(row.currency);
    const unit=money(row.price),line=money(row.total),discount=discountAmount(row.discount);
    const net=discount===null?null:unit!==null?unit*qty-discount:line!==null?line-discount:null;
    const perUnit=unit!==null&&!row.discount?unit:net!==null&&Number.isSafeInteger(net)&&net>=0&&net%qty===0?net/qty:null;
    const priceMismatch=!!row.total&&!!row.price&&(line===null||unit===null||(line!==unit*qty&&line!==net));
    result.push({...row,priceMismatch,sourcePrice:row.price,qty:Number.isSafeInteger(qty)&&qty>0?qty:0,order:text(row.order),statusType:stateOf(row),otherCurrency,
      price:!otherCurrency&&priceText&&Number.isSafeInteger(perUnit)?(perUnit/100).toFixed(2):'',selected:[],omit:false});
  }
  if(!result.length)throw Error('所选工作表没有订单明细|The worksheet contains no order lines');
  for(const row of result){
    const termsForOrder=terms.get(orderKey(row.order));
    if(termsForOrder.foreign){row.otherCurrency=true;row.currency||=termsForOrder.foreign;}
    row.orderDiscount=termsForOrder.discount||'';
    if(row.otherCurrency||row.orderDiscount||row.priceMismatch)row.price='';
  }
  return result;
}

function itemKey(row){return norm(row.line||row.asset||row.serial||row.sku||[row.brand,row.model].filter(Boolean).join(' '));}
function orderLine(row){
  const product={};
  for(const field of ['asset','serial','sku','model','brand'])if(text(row[field]))product[field]=norm(row[field]);
  return {lineId:row.line||'',lineKey:itemKey(row),product};
}
// null means the two exports do not provide a comparable identifier.
function sameLine(a,b){
  const labeled=a.lineId&&b.lineId;
  if(labeled&&norm(a.lineId)===norm(b.lineId))return true;
  if(a.product&&b.product){
    for(const field of ['asset','serial','sku','model']){
      if(!a.product[field]||!b.product[field])continue;
      if(field==='model'){
        if(a.product.brand&&b.product.brand&&a.product.brand!==b.product.brand)return false;
        const brand=a.product.brand||b.product.brand||a.stockBrand;
        const modelName=v=>brand&&v.startsWith(brand+' ')?v.slice(brand.length+1):v;
        return modelName(a.product.model)===modelName(b.product.model)?(labeled?null:true):false;
      }
      return a.product[field]===b.product[field]?(labeled?null:true):false;
    }
  }
  // Older sales stored either the line ID or the product key in one field.
  const legacy=!a.product?a:!b.product?b:null;
  const other=legacy===a?b:a;
  if(legacy&&!legacy.lineId&&legacy.lineKey&&other.product){
    const p=other.product;
    if([p.asset,p.serial,p.sku,p.model,[p.brand,p.model].filter(Boolean).join(' ')].includes(legacy.lineKey))return true;
  }
  return null;
}
function postedOrders(units){
  const orders=new Map();
  for(const unit of units){
    for(const sale of salesForUnit(unit)){
      const key=orderKey(sale.orderRef);
      if(!key)continue;
      if(!orders.has(key))orders.set(key,[]);
      let product=sale.product;
      if(!product&&!sale.lineId&&sale.lineKey){
        // Recover identifiable product keys from exports posted before product fields were stored.
        const brand=norm(unit.brand),model=norm(unit.model);
        if(sale.lineKey===norm(code(unit.n)))product={asset:sale.lineKey};
        else if(sale.lineKey===norm(unit.serial))product={serial:sale.lineKey};
        else if(sale.lineKey===model||sale.lineKey===[brand,model].filter(Boolean).join(' '))product={brand,model};
      }
      orders.get(key).push({...sale,product,stockBrand:norm(unit.brand)});
    }
  }
  return orders;
}
function existingLine(previous,line,qty){
  if(!previous?.length)return null;
  // Prefer the exact line ID when several lines contain the same model.
  const exact=line.lineId&&previous.filter(s=>s.lineId&&norm(s.lineId)===norm(line.lineId));
  if(exact?.length)return exact.length===qty?'posted':'changed';
  const matches=previous.map(s=>sameLine(s,line));
  if(matches.includes(null))return 'changed';
  const count=matches.filter(Boolean).length;
  return count===0?null:count===qty?'posted':'changed';
}
function matchingStock(row,stock,knownSerials){
  const sku=norm(row.sku),assetSku=/^au-\d+$/.test(sku),serialSku=knownSerials.has(sku);
  if(row.asset||row.serial||assetSku||serialSku){
    return {specific:true,options:stock.filter(u=>{
      const id=norm(code(u.n)),serial=norm(u.serial);
      return (!row.asset||norm(row.asset)===id)&&(!row.serial||norm(row.serial)===serial)&&(!assetSku||sku===id)&&
        (!serialSku||sku===serial)&&(!row.brand||norm(row.brand)===norm(u.brand));
    })};
  }
  const names=[row.model,row.sku].filter(Boolean).map(norm);
  const exact=stock.filter(u=>(!row.brand||norm(row.brand)===norm(u.brand))&&u.model&&
    [norm(u.model),norm([u.brand,u.model].filter(Boolean).join(' '))].some(v=>names.includes(v)));
  // An unmapped store SKU can be linked to individual devices by the operator.
  return {specific:false,options:exact.length?exact:stock,exact:exact.length>0};
}
const ready=state=>state.units.filter(u=>u.stage==='ready'&&!u.sale);
function configuration(unit){
  const specs=Object.entries(unit.spec||{}).filter(([,v])=>text(v)).sort(([a],[b])=>a.localeCompare(b));
  return JSON.stringify([unit.brand,unit.model,unit.type,unit.declared,...specs.flat()].map(norm));
}
export function prepareOrders(state,rows){
  const stock=ready(state),posted=postedOrders(state.units);
  const knownSerials=new Set(state.units.filter(u=>u.serial).map(u=>norm(u.serial)));
  const configs=new Map(stock.map(u=>[u.n,configuration(u)]));
  const allOptions=stock.map(u=>u.n),optionsByProduct=new Map();
  const groups=new Map(),taken=new Set();
  for(const row of rows){
    const key=orderKey(row.order);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);
  }
  const prepared=[];
  for(const [order,items] of groups){
    const known=new Set(),lines=items.map(orderLine);
    const labeled=lines.filter(l=>l.lineId),unlabeled=lines.filter(l=>!l.lineId);
    const repeated=lines.some(l=>{if(!l.lineKey)return false;const k=JSON.stringify([!!l.lineId,l.lineKey]);if(known.has(k))return true;known.add(k);return false;})||
      unlabeled.some(l=>labeled.some(other=>sameLine(l,other)!==false));
    const previous=posted.get(order);
    const status=items.some(r=>r.statusType==='excluded')?(previous?'changed':'excluded'):!order?'noOrder':
      repeated?'duplicate':items.some(r=>r.statusType==='review')?'review':null;
    const sold=items.some(r=>r.statusType==='sold');
    for(const row of items){
      const product=JSON.stringify([row.asset,row.serial,row.sku,row.brand,row.model].map(norm));
      if(!optionsByProduct.has(product)){
        const match=matchingStock(row,stock,knownSerials);
        optionsByProduct.set(product,{options:match.options===stock?allOptions:match.options.map(u=>u.n),specific:match.specific,exact:match.specific||match.exact});
      }
      const reason=status||existingLine(previous,orderLine(row),row.qty);
      prepared.push({...row,zeroConfirmed:false,wipeChecks:{},...optionsByProduct.get(product),reason,verifyStatus:!reason&&!sold,selected:[]});
    }
  }
  for(const row of [...prepared].sort((a,b)=>Number(b.specific)-Number(a.specific))){
    if(row.reason||!row.exact||!row.qty)continue;
    const free=row.options.filter(n=>!taken.has(n)).sort((a,b)=>a-b);
    const interchangeable=!row.specific&&free.length>row.qty&&free.every(n=>configs.get(n)===configs.get(free[0]));
    if((!row.specific||row.qty===1)&&(free.length===row.qty||interchangeable)){
      row.selected=free.slice(0,row.qty);row.selected.forEach(n=>taken.add(n));
    }
  }
  return prepared.sort((a,b)=>a.row-b.row);
}

export function orderPlan(state,rows,confirmedStatus,costs={}){
  const items=rows.filter(r=>!r.reason&&!r.omit&&!r.defer),entries=[],seen=new Set();
  const stock=new Map(ready(state).map(u=>[u.n,u]));
  const errors=new Map();
  for(const r of items){
    let why;
    if(r.verifyStatus&&!confirmedStatus)why='status';
    else if(!r.qty||r.selected.length!==r.qty||r.specific&&r.qty!==1)why='selection';
    else if(cents(r.price)===null)why='price';
    else if(cents(r.price)===0&&r.zeroConfirmed!==true)why='zero';
    for(const n of r.selected){
      const u=stock.get(n);
      if(!u||!r.options.includes(n)||seen.has(n))why='stock';
      else if(!driveVerified(u.prep?.wipe)&&!driveVerified(r.wipeChecks?.[n]))why='wipe';
      else if(cents(u.unitPrice)===null&&cents(costs[n])===null)why='cost';
      seen.add(n);
      if(u)entries.push({n,revision:u.revision,channel:'online',price:r.price,zeroConfirmed:r.zeroConfirmed===true,verifiedWipe:r.wipeChecks?.[n],purchase:costs[n],orderRef:r.order,...orderLine(r)});
    }
    if(why)errors.set(r.row,why);
  }
  return {entries,errors,units:entries.length,ready:stock.size};
}

export function postOrders(state,actor,entries,fileName,at){
  requireBoss(actor);
  const posted=postedOrders(state.units);
  if(!entries.length||entries.some(e=>!orderKey(e.orderRef)||existingLine(posted.get(orderKey(e.orderRef)),e,1)))throw Error('订单已登记或预览已失效，请重新导入核对|Order already posted or preview expired. Re-import to review.');
  confirmSale(state,actor,entries.map(e=>({...e,channel:'online'})),at);
  const byId=new Map(state.units.map(u=>[u.n,u]));
  for(const e of entries){
    const unit=byId.get(e.n);
    Object.assign(unit.sale,{orderRef:e.orderRef,lineKey:e.lineKey,lineId:e.lineId||'',product:e.product,sourceFile:fileName});
    unit.history.at(-1).orderRef=e.orderRef;
  }
}
