import test from 'node:test';
import assert from 'node:assert/strict';
import {readManifestFile,prepareManifestReceipt} from './manifest-file.mjs';
import {connect} from './data.mjs';
import {emptyState,saveReceipt} from './model.mjs';

test('manual and local review retain the source and do not create inventory',async()=>{
  const prepared=await readManifestFile(new File(['Model,Serial number,Qty,Line total (AUD)\nT14,00023,1,250.50'],'stock.CSV'));
  const state=emptyState();
  const matched=await prepareManifestReceipt({prepared,state,method:'table',seller:'  Seller  '});
  assert.deepEqual([matched.doc.quantity,matched.doc.total,matched.doc.seller,matched.doc.lines[0].serial],[1,'250.50','Seller','00023']);
  assert.equal(matched.doc.manifest.method,'table');
  assert.deepEqual(matched.source,{kind:'table',sheet:'CSV',rows:prepared.sheets[0].data});
  const manual=await prepareManifestReceipt({prepared,state,method:'manual'});
  assert.deepEqual([manual.doc.quantity,manual.doc.total,manual.doc.lines],['','',[]]);
  assert.deepEqual([state.receipts,state.units],[[],[]]);
});

test('recognition submits only the selected worksheet and records its provider and source',async t=>{
  const chosen={sheet:'Devices',data:[['Model','Serial number'],['OptiPlex','00017']]};
  const prepared={file:new File(['book'],'sale.xlsx'),sheets:[{sheet:'Cover',data:[['Not part of this sheet']]},chosen]};
  const state=emptyState();
  const fetch=t.mock.method(globalThis,'fetch',async(url,request)=>{
    assert.equal(url,'/api/manifest/recognize');
    assert.equal(request.headers['X-AI-Provider'],'openai');
    assert.equal(request.headers['Content-Type'],'text/plain');
    assert.deepEqual(JSON.parse(request.body),{sheet:'Devices',rows:chosen.data});
    return Response.json({seller:'Vendor',batch:'B-17',quantity:'1',total:'90.00',currency:'AUD',lines:[],provider:'openai',model:'test-model'});
  });
  const result=await prepareManifestReceipt({prepared,sheet:1,state,provider:'openai',recognition:'ready'});
  assert.deepEqual([result.doc.seller,result.doc.batch,result.doc.quantity,result.doc.total],['Vendor','B-17',1,'90.00']);
  assert.deepEqual([result.source.sheet,result.doc.manifest.sheet,result.doc.manifest.model],['Devices','Devices','test-model']);
  assert.equal(result.doc.manifest.provider,'openai');
  assert.equal(fetch.mock.callCount(),1);
  await assert.rejects(prepareManifestReceipt({prepared,sheet:4,state,recognition:'ready'}),/valid worksheet/);
  assert.equal(fetch.mock.callCount(),1);
});

test('file and recognition validation prevents uploads of unsupported or oversized input',async t=>{
  const noNetwork=t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected upload'));
  await assert.rejects(readManifestFile(new File([],'empty.pdf')),/non-empty/);
  await assert.rejects(readManifestFile(new File(['test'],'macro.xlsm')),/Choose XLSX/);
  const prepared=await readManifestFile(new File(['%PDF'],'seller.PDF'));
  const state=emptyState();
  const manual=await prepareManifestReceipt({prepared,state,method:'manual'});
  assert.equal(manual.source.kind,'pdf');assert.equal(manual.source.blob.type,'application/pdf');
  assert.equal(await manual.source.blob.text(),'%PDF');
  await assert.rejects(prepareManifestReceipt({prepared,state,recognition:'offline'}),/Configure the API key/);
  const tooLarge={file:new File(['table'],'data.xlsx'),sheets:[{sheet:'Full',data:[['x'.repeat(8*1024*1024)]]}]};
  await assert.rejects(prepareManifestReceipt({prepared:tooLarge,state,recognition:'ready'}),/Expanded worksheet/);
  assert.equal(noNetwork.mock.callCount(),0);
});

test('seller details, item costs and duplicate checks are shared across upload paths and survive an upgrade',async()=>{
  const file=new File(['Seller,Banksia,Manifest ref.,REL-001\nBrand,Model,Serial,Qty,Unit price (AUD)\nDell,T14,0001,1,80\nHP,Tower,0002,1,325.75'],'source.csv');
  const prepared=await readManifestFile(file),state=emptyState(),now='2026-12-03T02:00:00Z';
  const make=()=>prepareManifestReceipt({prepared,state,method:'table'});
  const first=await make(),second=await make();
  assert.equal(first.doc.seller,'Banksia');assert.equal(first.doc.batch,'REL-001');
  saveReceipt(state,'manager',first.doc,true,now);
  assert.deepEqual(state.units.map(u=>u.unitPrice),['80.00','325.75']);assert.equal(state.units[0].costBasis,'manifest');
  second.doc.batch='different';assert.throws(()=>saveReceipt(state,'manager',second.doc,true,now),/清单已入库/);
  const db=await connect(false,{clean:true});delete first.doc.manifest.fingerprint;delete first.doc.manifest.tableFingerprint;
  await db.update('live',s=>saveReceipt(s,'manager',first.doc,true,now),{id:first.doc.id,source:first.source});
  const migrated=await db.read('live');
  assert.equal(migrated.receipts[0].manifest.tableFingerprint,second.doc.manifest.tableFingerprint);
  await assert.rejects(db.update('live',s=>saveReceipt(s,'manager',second.doc,true,now)),/清单已入库/);
});
