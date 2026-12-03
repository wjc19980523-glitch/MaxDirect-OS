import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCsv,extractTable,importLine,manifestBatch,sampleManifest,recognizedBatch} from './manifest.mjs';
import {receipt,saveReceipt} from './model.mjs';
import {connect} from './data.mjs';
import {createManifestServer,requestBody} from '../manifest-server.mjs';

test('matches English and Chinese manifests, preserves serials and separates listed, received, unit and line totals',()=>{
  const [dell,lenovo]=extractTable(sampleManifest);
  assert.deepEqual([dell.listed,dell.actual,dell.unitPrice,dell.sourceTotal,dell.sourceRef],[3,'','','900.00','2']);
  const {quantity,total}=manifestBatch(sampleManifest);assert.equal(quantity,4);assert.equal(total,'1185.50');
  assert.deepEqual(manifestBatch([['电脑总数','收购总金额（AUD）'],[3,'1,000.00']]),{quantity:3,total:'1000.00',lines:[]});
  assert.equal(manifestBatch([['电脑总数',2],['总金额（USD）',500]]).total,'');
  assert.deepEqual(manifestBatch([['Quantity','Amount (AUD)'],[3,180]]),{quantity:3,total:'180',lines:[]});
  assert.deepEqual(manifestBatch([['Qty','Amount (AUD)'],[2,150],[1,80]]),{quantity:3,total:'230.00',lines:[]});
  assert.deepEqual(manifestBatch([['总数',3,'总金额',210]]),{quantity:3,total:'210',lines:[]});
  assert.equal(manifestBatch([['Brand','Model','Qty','Amount (AUD)'],['Dell','X',3,300],['Grand total','',3,280]]).total,'280');
  assert.equal(lenovo.currencyReview,false);assert.equal(lenovo.unitPrice,'285.50');
  const input='\uFEFF卖家清单\r\n品牌,型号,序列号,清单数量,单价（AUD）\r\nDell,"Latitude,\n5430",00001,2,"1,245.10"\r\n总计,,,,2490.20';
  const [item]=extractTable(parseCsv(input));
  assert.deepEqual([item.serial,item.model,item.unitPrice,item.listed],['00001','Latitude,\n5430','1245.10',2]);
  assert.equal(extractTable([['brand','unknown']]),null);
  const specs='Core i5-8500 / 8 GB / no drive';
  const [declared]=extractTable([['Model','Seller-declared hardware specifications'],['OptiPlex 5060 SFF',specs]]);
  assert.equal(declared.declared,specs);
  assert.throws(()=>parseCsv('a,b\n1,"open'));
  assert.equal(importLine({unitPrice:'USD 100',currency:'USD'},'2').unitPrice,'');
  assert.equal(importLine({unitPrice:'$50'},'2').currencyReview,true);
});

test('imported drafts and original persist together, then only confirmed physical receipts enter inspection',async()=>{
  const db=await connect(false),at=new Date().toISOString();
  const state=await db.read('demo'),doc=receipt(state,at);
  Object.assign(doc,{seller:'Sample',batch:'MANIFEST-A',manifest:{name:'input.csv'},...manifestBatch(sampleManifest),quantity:''});
  const source={rows:sampleManifest,kind:'table'};
  await db.update('demo',s=>saveReceipt(s,'manager',doc,false,at),{id:doc.id,source});
  assert.deepEqual(await db.source('demo',doc.id),source);
  let stored=await db.read('demo');
  assert.equal(stored.units.length,state.units.length);
  const draft=structuredClone(stored.receipts.at(-1));
  assert.throws(()=>saveReceipt(stored,'manager',draft,true,at));
  draft.quantity=2;draft.total='600.00';
  stored=await db.update('demo',s=>saveReceipt(s,'manager',draft,true,at));
  assert.deepEqual(stored.units.filter(u=>u.receipt===doc.id).map(u=>[u.stage,u.unitPrice]),[['inspect','300.00'],['inspect','300.00']]);
  assert.throws(()=>saveReceipt(stored,'manager',draft,true,at));
});

test('recognition relay accepts selected source, validates response, and reports missing configuration',async t=>{
  const row=Object.fromEntries(['reference','brand','model','type','serial','declared','listed','unitPrice','lineTotal','currency'].map(k=>[k,'']));
  const modelData={seller:'Example',batch:'REF',quantity:'',total:'',currency:'',lines:[{...row,model:'Laptop'}]};
  const pdf=Buffer.from('%PDF-1.7 fixture');let sent;
  async function start(config){
    const server=createManifestServer(config);
    await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
    return 'http://127.0.0.1:'+server.address().port;
  }
  const url=await start({apiKey:'test-only',send:async (u,opts)=>{sent=JSON.parse(opts.body);return Response.json({status:'completed',steps:[{type:'model_output',content:[{type:'text',text:JSON.stringify(modelData)}]}]});}});
  const post=async url=>fetch(url+'/api/manifest/recognize',{method:'POST',headers:{Origin:url,'Content-Type':'application/pdf','X-Manifest-Import':'1','X-Actor':'manager'},body:pdf});
  assert.deepEqual(await (await post(url)).json(),{...modelData,provider:'gemini',model:'gemini-3.8-flash'});
  Object.assign(modelData,{quantity:'3',total:'1000.00',currency:'AUD',lines:[]});
  assert.deepEqual(await (await post(url)).json(),{...modelData,provider:'gemini',model:'gemini-3.8-flash'});
  assert.equal(sent.input[0].mime_type,'application/pdf');assert.equal(Buffer.from(sent.input[0].data,'base64').toString(),pdf.toString());
  assert.equal(sent.store,false);assert.equal(sent.response_format.mime_type,'application/json');
  assert.equal(requestBody(pdf,'image/png','m').input[0].type,'image');
  assert.equal((await post(await start({apiKey:''}))).status,503);
  assert.equal((await post(await start({apiKey:'test',send:async()=>Response.json({status:'incomplete'})}))).status,502);
});

test('AI batch totals and document-level currency carry through without currency conversion',()=>{
  const row={reference:'1',brand:'Dell',model:'Latitude',type:'laptop',serial:'0000123',declared:'',listed:'2',unitPrice:'100',lineTotal:'200',currency:''};
  let parsed=recognizedBatch({quantity:'',total:'',currency:'AUD',lines:[row]});
  assert.equal(parsed.quantity,2);assert.equal(parsed.total,'200.00');assert.equal(parsed.lines[0].serial,'0000123');
  parsed=recognizedBatch({quantity:'2',total:'',currency:'USD',lines:[row]});
  assert.equal(parsed.total,'');assert.equal(parsed.lines[0].unitPrice,'');
  parsed=recognizedBatch({quantity:'10',total:'3000',currency:'AUD',lines:[row]});
  assert.equal(parsed.quantity,10);assert.equal(parsed.total,'3000');
  assert.deepEqual(recognizedBatch({quantity:'10',total:'3000',currency:'AUD',lines:[]}),{quantity:10,total:'3000',lines:[]});
  // Suffix AUD currency, zero header quantity and blank header total preserve line totals.
  parsed=recognizedBatch({quantity:'0',total:'   ',currency:'AUD',lines:[row]});
  assert.equal(parsed.quantity,2);assert.equal(parsed.total,'200.00');
  parsed=recognizedBatch({quantity:'2',total:'1,000.00 AUD',currency:'AUD',lines:[row]});
  assert.equal(parsed.quantity,2);assert.equal(parsed.total,'1000.00');
});

test('footers and charges never become devices, with spaced and currency-qualified totals',()=>{
  for(const row of [['Total units','','','',4],['Total (AUD)','','','',4,'',1185.50],['合 计','','','',4,'',1185.50],
    ['Freight','','','','','',50],['GST','','','','','',118.55]]){
    const result=manifestBatch([...sampleManifest,row]);
    assert.equal(result.quantity,4);assert.equal(Number(result.total),1185.5);assert.equal(result.lines.length,2);
  }
  const zh=manifestBatch([['品牌','型号','数量','单价','行合计'],['Dell','X',2,100,200],['总计(含GST)','',2,'',220]]);
  assert.equal(zh.quantity,2);assert.equal(Number(zh.total),220);assert.equal(zh.lines.length,1);
});

test('only near-cent floating point noise is rounded in source amounts',()=>{
  assert.equal(importLine({unitPrice:'285.57999999999998'},'1').unitPrice,'285.58');
  assert.equal(importLine({lineTotal:'4.4000000000000004'},'2').sourceTotal,'4.40');
  assert.equal(importLine({unitPrice:'285.575'},'3').unitPrice,'');
});
