import test from 'node:test';
import assert from 'node:assert/strict';
import {readManifestFile,prepareManifestReceipt} from './manifest-file.mjs';
import {emptyState} from './model.mjs';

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
