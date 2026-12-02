import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import Module,{createRequire} from 'node:module';
import {connect} from './data.mjs';
import {postAssistantIntake} from './assistant-intake.mjs';
import {orderColumns} from './attachment-orders.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const lib=path.resolve(here,'../node_modules');
const project=createRequire(path.join(lib,'../package.json'));
const code=project('esbuild').buildSync({stdin:{contents:"export {ref} from 'vue';export {useChatReceipt} from './chat-receipt.mjs';",resolveDir:here},
  bundle:true,format:'cjs',platform:'node',nodePaths:[lib],write:false}).outputFiles[0].text;
const fixture=new Module(path.join(here,'chat-receipt-test.cjs'));
fixture._compile(code,fixture.id);
const {ref,useChatReceipt}=fixture.exports;
const file=new File(['seller test data'],'manifest.pdf');
const answer={seller:'Test seller',batch:'TEST-08',quantity:'2',total:'144.20',currency:'AUD',lines:[],provider:'openai',model:'test'};
const purchase={kind:'receipt',receipt:answer,provider:'openai',model:'test'};

async function setup(){
  const db=await connect(true,{clean:true}),state=ref(await db.read('live')),messages=[];
  const chat=useChatReceipt({state,boss:ref(true),busy:ref(false),connected:ref(true),recognition:ref('ready'),provider:ref('openai'),
    questionPending:()=>false,t:zh=>zh,scroll(){},message:(role,text,id)=>messages.push({role,text,id}),
    async post(doc,source){
      state.value=await db.update('live',s=>postAssistantIntake(s,'manager',doc,new Date().toISOString()),{id:doc.id,source});
      return state.value.receipts.find(r=>r.id===doc.id);
    }});
  return {chat,db,messages};
}

test('chat posts a corrected preview once and stores its source with the receipt',async t=>{
  const {chat,db,messages}=await setup();
  const calls=t.mock.method(globalThis,'fetch',async(_,request)=>{
    assert.equal(request.headers['X-Manifest-Mode'],'auto');return Response.json(purchase);
  });
  await chat.acceptFile(file);
  assert.equal(chat.phase.value,'preview');
  assert.equal(calls.mock.callCount(),1);
  assert.equal((await db.read('live')).receipts.length,0);
  assert.equal(chat.handleText('金额改为 150.10 澳元'),true);
  assert.equal(chat.preview.value.total,'150.10');
  const id=chat.preview.value.id;
  await Promise.all([chat.confirm(),chat.confirm()]);
  const saved=await db.read('live');
  assert.equal(saved.receipts.length,1);
  assert.equal(saved.receipts[0].total,'150.10');
  assert.equal(saved.units.length,2);
  assert.equal(await (await db.source('live',id)).blob.text(),'seller test data');
  assert.equal(messages.at(-1).id,id);
  await chat.acceptFile(file);
  chat.preview.value.batch='RENAMED';
  await chat.confirm();
  assert.equal(chat.phase.value,'preview');
  assert.match(chat.error.value,/已经入库/);
  assert.equal((await db.read('live')).receipts.length,1);
});

test('cancelling an in-flight upload ignores its late result and writes no receipt',async t=>{
  const {chat,db}=await setup();
  const started=Promise.withResolvers(),reply=Promise.withResolvers();
  t.mock.method(globalThis,'fetch',async()=>{started.resolve();return reply.promise;});
  const pending=chat.acceptFile(file);
  await started.promise;
  chat.cancel();
  reply.resolve(Response.json(purchase));
  await pending;
  assert.equal(chat.phase.value,'idle');
  assert.equal(chat.preview.value,null);
  assert.equal((await db.read('live')).receipts.length,0);
  assert.equal((await db.read('live')).units.length,0);
});

test('a photo of outgoing stock takes the order path and ambiguous photos wait for a chat reply',async t=>{
  const {chat,db}=await setup();
  const row=Object.fromEntries(Object.keys(orderColumns).map(k=>[k,'']));
  Object.assign(row,{order:'00089',qty:'1',asset:'AU-1001',price:'120.50',status:'paid'});
  const sale={kind:'orders',orders:[row]};
  const file=new File(['test attachment'],'clipboard.png',{type:'image/png'});
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json(sale));
  await chat.acceptFile(file);assert.equal(chat.phase.value,'orders');assert.equal(chat.orders.value[0].order,'00089');
  chat.reset();
  mock.mock.mockImplementation(async(_,req)=>Response.json(req.headers['X-Manifest-Mode']==='auto'?{kind:'choose'}:sale));
  await chat.acceptFile(file);assert.equal(chat.phase.value,'kind');
  assert.equal(chat.handleText('销售出库'),true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(chat.phase.value,'orders');
  assert.equal((await db.read('live')).receipts.length,0);
});
