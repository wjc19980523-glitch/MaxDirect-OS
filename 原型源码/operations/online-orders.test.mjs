import test from 'node:test';
import assert from 'node:assert/strict';
import {parseOrders,prepareOrders,orderPlan,postOrders,orderHeader,orderFileKind,attachmentSheetIndex} from './online-orders.mjs';
import {revenueReport} from './sales.mjs';

const at='2026-12-02T12:10:00+11:00';
const unit=n=>({n,revision:1,stage:'ready',prep:{wipe:'erased'},wh:'stock',history:[],brand:'Dell',model:'5420',spec:{ram:'16GB'},serial:'00'+n,unitPrice:'100.00'});
const state=()=>({units:[1,2,3,4].map(unit),zone:'Australia/Sydney'});
const header=['订单号','设备编号','型号','数量','成交单价','订单状态'];
const read=(s,lines)=>prepareOrders(s,parseOrders([header,...lines]));
test('different orders for the same model allocate interchangeable devices after reserving explicit assets; retry never sells another unit',()=>{
  const s=state(),lines=[['#001','','Dell 5420','2','250.50','已付款'],['#002','AU-1001','','1','260','已完成'],['#003','','5420','1','250','已取消']];
  const rows=read(s,lines);
  assert.deepEqual(rows.map(r=>r.selected),[[2,3],[1],[]]);
  assert.equal(rows[2].reason,'excluded');
  const plan=orderPlan(s,rows,false);assert.equal(plan.errors.size,0);
  postOrders(s,'manager',plan.entries,'orders.csv',at);
  assert.equal(s.units.filter(u=>u.stage==='ready').length,1);
  const report=revenueReport(s.units,'','online');assert.equal(report.proceeds,76100);
  assert.equal(s.units[1].sale.orderRef,'#001');assert.equal(s.units[1].history.at(-1).orderRef,'#001');
  const snapshot=structuredClone(s);
  assert.throws(()=>postOrders(s,'manager',plan.entries,'another.csv',at),/已登记/);
  assert.deepEqual(s,snapshot);
  assert.deepEqual(read(s,lines).map(r=>r.reason),['posted','posted','excluded']);
});
test('a return preserves imported order lines for preview and posting while allowing a new order for the same asset',()=>{
  const s=state(),oldLine=['#100','AU-1001','','1','250','已付款'];
  const original=orderPlan(s,read(s,[oldLine]),false).entries;
  postOrders(s,'manager',original,'first.csv',at);
  const unit=s.units[0];
  unit.saleHistory=[unit.sale];
  delete unit.sale;
  Object.assign(unit,{stage:'ready',wh:'stock',revision:unit.revision+1});

  const assertAlreadyPosted=()=>{
    const [repeat]=read(s,[oldLine]);
    assert.equal(repeat.reason,'posted');
    assert.deepEqual(repeat.selected,[]);
    assert.throws(()=>postOrders(s,'manager',[{...original[0],revision:unit.revision}],'repeat.csv',at),/已登记/);
  };
  assertAlreadyPosted();
  const next=orderPlan(s,read(s,[['#200','AU-1001','','1','290','已付款']]),false);
  assert.equal(next.errors.size,0);
  postOrders(s,'manager',next.entries,'new.csv',at);
  assert.equal(unit.sale.orderRef,'#200');
  assert.equal(unit.saleHistory[0].orderRef,'#100');
  assertAlreadyPosted();
  const report=revenueReport(s.units);
  assert.deepEqual(report.rows.map(row=>row.sale.orderRef),['#200','#100']);
  assert.equal(report.proceeds,54000);
});
test('mixed configurations require selection; serials outside ready stock cannot match a different device',()=>{
  const s=state();s.units[1].spec.ram='32GB';s.units[2].stage='repair';
  const rows=prepareOrders(s,parseOrders([['Order number','SKU','Model','Quantity','Unit Price (AUD)','Financial Status'],
    ['1','','5420','1','10.00','paid'],['2','003','5420','1','10.00','paid']]));
  assert.deepEqual(rows[0].selected,[]);assert.deepEqual(rows[1].options,[]);
  rows[0].selected=[1];rows[1].defer=true;
  assert.equal(orderPlan(s,rows,false).errors.size,0);
  rows[1].defer=false;rows[1].selected=[2];assert.equal(orderPlan(s,rows,false).errors.get(3),'stock');
});
test('Shopify multi-line order, full and partial refunds, pending payment, missing status, currency and leading zero serials',()=>{
  const s=state(),head=['Name','Lineitem sku','Lineitem name','Lineitem quantity','Lineitem price','Currency','Financial Status','Fulfillment Status','Refunded Amount','Cancelled at','Lineitem discount'];
  function line(id,sku,payment,refund='',currency='AUD',cancelled=''){return [id,sku,'5420','1','210.00',currency,payment,'unfulfilled',refund,cancelled,'10.00'];}
  assert.equal(orderHeader([['Export'],head]),1);
  const rows=prepareOrders(s,parseOrders([head,line('#01','001','paid'),line('#01','002',''),line('#02','003','paid','20.00'),line('#03','004','pending'),line('#04','004','','','USD'),line('#05','004','paid','','AUD','2026-12-01')]));
  assert.deepEqual(rows.map(r=>r.reason),[null,null,'excluded','review',null,'excluded']);
  assert.deepEqual(rows.slice(0,2).map(r=>[r.selected,r.price,r.verifyStatus]),[[[1],'200.00',false],[[2],'200.00',false]]);
  assert.equal(rows[4].price,'');assert.equal(rows[4].verifyStatus,true);
  assert.equal(orderPlan(s,rows,false).errors.get(6),'status');rows[4].price='199.00';
  assert.equal(orderPlan(s,rows,true).errors.size,0);
});
test('repeated indistinguishable lines are flagged, stale or unauthorized transactions leave all devices unchanged',()=>{
  const s=state(),row=['a','','5420','1','10','已成交'];
  assert.deepEqual(read(s,[row,row]).map(r=>r.reason),['duplicate','duplicate']);
  const lines=read(s,[['A','AU-1001','','1','10','已付款'],['B','AU-1002','','1','20','已付款']]);
  const {entries}=orderPlan(s,lines,false);
  assert.throws(()=>postOrders(s,'zhou',entries,'x',at));
  s.units[1].revision++;const before=structuredClone(s);
  assert.throws(()=>postOrders(s,'manager',entries,'x',at),/库存/);assert.deepEqual(s,before);
});
test('unrecognized exports, missing price/cost and inconsistent duplicate selections stay open for review',()=>{
  assert.throws(()=>parseOrders([['seller','model','purchase price'],['x','5420','20']]),/表头/);
  const s=state();delete s.units[0].unitPrice;
  const rows=read(s,[['001','AU-1001','','1','','已付款'],['002','AU-1001','','1','15','已付款']]);
  assert.equal(orderPlan(s,rows,false).errors.get(2),'cost');rows[0].price='0';
  rows[1].selected=[1];assert.equal(orderPlan(s,rows,false,{1:'50'}).errors.get(3),'stock');
  rows[1].defer=true;assert.equal(orderPlan(s,rows,false,{1:'50'}).errors.get(2),'zero');
  rows[0].zeroConfirmed=true;assert.equal(orderPlan(s,rows,false,{1:'50'}).errors.size,0);
});

test('purchase and ambiguous exports stay separate from positively identified online sales',()=>{
  assert.equal(orderFileKind([['订单号','供应商','型号','数量','采购单价']]),'receipt');
  assert.equal(orderFileKind([['Order Number','SKU','Quantity','Unit Price']]),'choose');
  assert.equal(orderFileKind([['Order Number','SKU','Quantity','Financial Status']]),'orders');
  assert.equal(orderFileKind([['型号','数量','单价'],['T14','2','200']]),'choose');
  assert.equal(orderFileKind([['MaxDirect 采购清单'],['型号','数量','单价'],['T14','2','200']]),'receipt');
  assert.equal(orderFileKind([['销售订单'],['订单号','型号','数量']]),'orders');
});

test('re-exporting with or without a line ID cannot sell another asset, including from a stale preview',()=>{
  for(const firstHasLine of [true,false]){
    const s=state(),head=['Order ID','Line item ID','SKU','Quantity','Unit price','Status'];
    const prepare=hasLine=>prepareOrders(s,parseOrders([head,['A-01',hasLine?'L-1':'','5420','1','500','paid']]));
    const first=orderPlan(s,prepare(firstHasLine),false);
    const stale=orderPlan(s,prepare(!firstHasLine),false);
    postOrders(s,'manager',first.entries,'first.csv',at);
    const repeat=prepare(!firstHasLine);
    assert.equal(repeat[0].reason,'posted');assert.equal(orderPlan(s,repeat,false).units,0);
    // Simulate another tab picking a different ready unit before the first tab committed.
    assert.throws(()=>postOrders(s,'manager',[{...stale.entries[0],n:2}],'repeat.csv',at),/已登记/);
    assert.equal(revenueReport(s.units).proceeds,50000);
    assert.equal(s.units.filter(u=>u.stage==='ready').length,3);
    delete s.units[0].sale.product;
    assert.ok(['changed','posted'].includes(prepare(!firstHasLine)[0].reason));
  }
});

test('a workbook with one relevant sheet skips the cover; multiple plausible sheets require a choice',()=>{
  const cover={data:[['How to use the file'],['Contact the supplier if you have questions.']]};
  const sales={data:[['Order Number','SKU','Quantity','Financial Status'],['002','AU-1001',1,'paid']]};
  const units={data:[['型号','数量','收购价'],['T14',2,100]]};
  assert.equal(attachmentSheetIndex([{data:[['说明']]},sales]),1);
  assert.equal(attachmentSheetIndex([cover,sales]),1);
  assert.equal(attachmentSheetIndex([sales,units]),-1);
  assert.equal(attachmentSheetIndex([{data:[]},cover]),1);
});

test('a later export can add a new stable order line but cannot double-post or silently apply a quantity change',()=>{
  const s=state(),head=['Order ID','Line item ID','Asset ID','Quantity','Unit price','Status'];
  const first=['001','L1','AU-1001','1','99','paid'],second=['001','L2','AU-1002','1','109','paid'];
  const from=rs=>prepareOrders(s,parseOrders([head,...rs]));
  postOrders(s,'manager',orderPlan(s,from([first]),false).entries,'first.csv',at);
  const batch=from([first,second]);assert.deepEqual(batch.map(r=>r.reason),['posted',null]);
  const entries=orderPlan(s,batch,false).entries;postOrders(s,'manager',entries,'overlap.csv',at);
  assert.equal(revenueReport(s.units).rows.length,2);
  assert.throws(()=>postOrders(s,'manager',entries,'repeat.csv',at),/已登记/);
  assert.equal(from([['001','L2','AU-1002','2','109','paid']])[0].reason,'changed');
  assert.equal(from([['001','L2','AU-1002','1','109','refunded']])[0].reason,'changed');
});

test('placeholders, negated refund wording, suffix AUD, line discounts and multi-line backfills without line IDs work accurately',()=>{
  const parsed=parseOrders([
    ['Order number','Asset ID','Quantity','Unit price','Line total','Lineitem discount','Currency','Payment status','Cancelled at','Refund amount'],
    ['ORD-1','AU-1001','1','500.00 AUD','','','AUD','paid','N/A','-'],
    ['ORD-2','AU-1002','1','500.00','','','AUD','paid · no refund','','0.00 AUD'],
    ['ORD-3','AU-1003','1','','500.00','50.00','AUD','paid','',''],
    ['ORD-4','AU-1004','1','500.00','','-50.00','AUD','paid','','']
  ]);
  assert.deepEqual(parsed.map(r=>[r.statusType,r.price]),[['sold','500.00'],['sold','500.00'],['sold','450.00'],['sold','450.00']]);
  const s={zone:'Australia/Sydney',units:[
    {...unit(1),brand:'Dell',model:'5420'},
    {...unit(2),brand:'Lenovo',model:'T14'}
  ]};
  const head=['Order number','Model','Quantity','Unit price','Payment status'];
  const l1=['ORD-100','5420','1','200.00','paid'],l2=['ORD-100','T14','1','300.00','paid'];
  const first=prepareOrders(s,parseOrders([head,l1]));
  postOrders(s,'manager',orderPlan(s,first,false).entries,'p1.csv',at);
  const second=prepareOrders(s,parseOrders([head,l1,l2]));
  assert.deepEqual(second.map(r=>r.reason),['posted',null]);
  postOrders(s,'manager',orderPlan(s,second,false).entries,'p2.csv',at);
  assert.equal(revenueReport(s.units).rows.length,2);
});

test('order references keep leading zeros and deduplicate spreadsheet and platform formatting at posting',()=>{
  const s=state(),head=['Order ID','Order line ID','Model','Qty','Unit price','Payment status'];
  const rows=(order,line)=>prepareOrders(s,parseOrders([head,[order,line,'5420',1,500,'paid']]));
  const id='0001234567890123456789',stale=orderPlan(s,rows('#'+id,'1'),false).entries;
  postOrders(s,'manager',orderPlan(s,rows(id,'L-88'),false).entries,'original.csv',at);
  for(const alias of ['#'+id,id+'.0',"'"+id,'="'+id+'"'])assert.equal(rows(alias,'L-88')[0].reason,'posted');
  assert.equal(rows(id,'1')[0].reason,'changed');
  assert.throws(()=>postOrders(s,'manager',[{...stale[0],n:2}],'again.csv',at),/已登记/);
  assert.equal(rows(id.slice(3),'L-88')[0].reason,null);
  assert.equal(revenueReport(s.units).proceeds,50000);
});

test('order-level currency and discounts reach continuation lines and conflicting line amounts need review',()=>{
  const head=['Name','Lineitem SKU','Lineitem quantity','Lineitem price','Currency','Discount Amount','Financial Status'];
  const rows=parseOrders([head,['#1','5420',1,300,'USD','','paid'],['','T14',1,350,'','',''],
    ['#2','5420',1,500,'AUD',100,'paid'],['#2','T14',1,500,'','',''],['#3','5420',1,400,'AUD',0,'paid']]);
  assert.deepEqual(rows.map(r=>r.price),['','','','','400.00']);
  assert.equal(rows[1].order,'#1');assert.equal(rows[1].otherCurrency,true);assert.equal(rows[3].orderDiscount,'100');
  const [bad,good]=parseOrders([['Order ID','Model','Qty','Unit price','Line total'],['A','T14',2,500,900],['B','T14',2,500,1000]]);
  assert.equal(bad.priceMismatch,true);assert.equal(bad.price,'');assert.equal(good.price,'500.00');
});

test('returned or held paid orders do not dispatch; a pending drive and zero price need explicit checks',()=>{
  const s=state();
  for(const status of ['Returned','Return requested','On hold']){
    const [r]=prepareOrders(s,parseOrders([['Order ID','Model','Qty','Unit price','Payment status','Order status'],['A','5420',1,500,'Paid',status]]));
    assert.equal(r.reason,'excluded');assert.deepEqual(r.selected,[]);
  }
  s.units[0].prep.wipe='pending';
  const rows=read(s,[['A','AU-1001','',1,0,'paid']]);
  assert.ok(orderPlan(s,rows,false).errors.size);
  rows[0].zeroConfirmed=true;assert.equal(orderPlan(s,rows,false).errors.get(2),'wipe');
  rows[0].wipeChecks[1]='blank';const plan=orderPlan(s,rows,false);
  assert.equal(plan.errors.size,0);
  postOrders(s,'manager',plan.entries,'gift.csv',at);
  assert.equal(s.units[0].prep.wipe,'blank');assert.equal(s.units[0].sale.priceCents,0);
  assert.equal(s.units[0].history.at(-2).kind,'driveVerified');
});
