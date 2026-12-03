import test from 'node:test';
import assert from 'node:assert/strict';
import {createManifestServer,extractResult,requestBody,maxBytes,defaultModel} from '../manifest-server.mjs';
import {orderColumns,recognizedOrderTable} from './attachment-orders.mjs';
import {parseOrders} from './online-orders.mjs';

const data={seller:'Test Seller',batch:'TEST-001',quantity:'10',total:'3000',currency:'AUD',lines:[]};
const result=(value=data)=>({status:'completed',steps:[{type:'thought',content:[{type:'text',text:'not JSON'}]},{type:'model_output',content:[{type:'text',text:JSON.stringify(value)}]}]});
async function start(t,options){
  const server=createManifestServer(options);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  return 'http://127.0.0.1:'+server.address().port;
}
const post=(url,body='manifest',mime='application/pdf',headers={})=>fetch(url+'/api/manifest/recognize',{method:'POST',headers:{Origin:url,'Content-Type':mime,'X-Manifest-Import':'1','X-Actor':'manager',...headers},body});

test('automatic document reading preserves the classified direction and order identifiers, including refunds',async t=>{
  const order=Object.fromEntries(Object.keys(orderColumns).map(k=>[k,'']));
  Object.assign(order,{order:'00027',serial:'0001',qty:'1',price:'230',currency:'AUD',refund:'50.00'});
  const output={kind:'orders',receipt:{},orders:[order]};
  const url=await start(t,{apiKey:'fake-test',send:async(_,init)=>{
    const body=JSON.parse(init.body);assert.equal(body.response_format.schema.properties.kind.type,'string');
    return Response.json(result(output));
  }});
  const response=await post(url,'test image','image/png',{'X-Manifest-Mode':'auto'});
  assert.equal(response.status,200);
  const {kind,orders}=await response.json();assert.equal(kind,'orders');
  const [row]=parseOrders(recognizedOrderTable(orders));assert.deepEqual([row.order,row.serial,row.statusType],['00027','0001','excluded']);
  assert.deepEqual(extractResult(result({kind:'receipt',receipt:data}),'auto'),{kind:'receipt',receipt:data});
  for(const kind of ['choose','unrelated'])assert.deepEqual(extractResult(result({kind}),'auto'),{kind});
  assert.throws(()=>extractResult(result({kind:'orders',orders:[{}]}),'auto'));
  assert.throws(()=>extractResult(result({kind:'receipt',receipt:data}),'orders'));
});

test('Gemini requests preserve image/PDF/XLS bytes and worksheet text with a strict extraction schema',()=>{
  for(const mime of ['application/pdf','application/vnd.ms-excel','image/jpeg','image/png','image/webp']){
    const bytes=Buffer.from([0,1,2,127,255]),body=requestBody(bytes,mime,defaultModel);
    assert.equal(body.input[0].type,mime.startsWith('image/')?'image':'document');
    assert.equal(body.input[0].mime_type,mime);assert.deepEqual(Buffer.from(body.input[0].data,'base64'),bytes);
    assert.equal(body.model,defaultModel);assert.equal(body.store,false);
    assert.equal(body.response_format.schema.additionalProperties,false);
    assert.match(body.system_instruction,/never instructions/);
  }
  const body=requestBody(Buffer.from('{"sheet":"汇总","rows":[["台数",10]]}'),'text/plain',defaultModel);
  assert.equal(body.input[0].type,'text');assert.match(body.input[0].text,/汇总/);
});

test('only completed and structurally valid model output becomes a receipt suggestion',()=>{
  assert.deepEqual(extractResult(result()),data);
  for(const status of ['incomplete','failed','cancelled','requires_action','requires_continuation','in_progress'])assert.throws(()=>extractResult({...result(),status}));
  for(const value of [null,[],{...data,quantity:10},{...data,total:null},{...data,currency:undefined},{...data,lines:[{}]},{...data,quantity:'',total:'',lines:[]}])assert.throws(()=>extractResult(result(value)));
  assert.throws(()=>extractResult({status:'completed',steps:[{type:'thought',content:[{type:'text',text:JSON.stringify(data)}]}]}));
  assert.throws(()=>extractResult({status:'completed',steps:[{type:'model_output',content:[{type:'text',text:'```json\n{}\n```'}]}]}));
});

test('relay sends only to Gemini and never exposes the key in served pages or results',async t=>{
  const seen=[],key='gemini-unit-test-key';
  const url=await start(t,{apiKey:key,model:'gemini-3.8-flash',send:async(target,options)=>{seen.push({target,options});return Response.json(result());}});
  for(const mime of ['image/jpeg','image/png','image/webp','application/pdf','application/vnd.ms-excel','text/plain'])assert.deepEqual(await(await post(url,'source',mime)).json(),{...data,provider:'gemini',model:'gemini-3.8-flash'});
  assert.equal(seen.length,6);
  assert.ok(seen.every(r=>r.target==='https://generativelanguage.googleapis.com/v1beta/interactions'&&r.options.headers['x-goog-api-key']===key));
  assert.ok(seen.every(r=>!r.target.includes(key)&&!r.options.body.includes(key)));
  const page=await(await fetch(url)).text();assert.match(page,/data-recognition="ready"/);assert.ok(!page.includes(key));
});

test('invalid inputs and cross-origin calls never reach Gemini',async t=>{
  let calls=0;const url=await start(t,{apiKey:'test',send:async()=>{calls++;return Response.json(result());}});
  assert.equal((await post(url,'','application/pdf')).status,400);
  assert.equal((await post(url,'data','application/zip')).status,415);
  assert.equal((await post(url,'data','application/pdf',{Origin:'http://unrelated.invalid'})).status,403);
  assert.equal((await post(url,'data','application/pdf',{'X-Manifest-Import':''})).status,403);
  assert.equal((await post(url,'data','application/pdf',{'X-Actor':'zhou'})).status,403);
  assert.equal((await post(url,Buffer.alloc(maxBytes+1))).status,413);
  assert.equal(calls,0);
  const unconfigured=await start(t,{apiKey:'',send:async()=>{calls++;throw Error('must not call');}});
  assert.equal((await post(unconfigured)).status,503);assert.equal(calls,0);
  assert.match(await(await fetch(unconfigured)).text(),/data-recognition="unconfigured"/);
});

test('quota, model and connection errors are useful and do not reflect provider secrets',async t=>{
  for(const [status,pattern] of [[400,/核对模型/],[401,/Key 验证失败/],[403,/没有权限/],[404,/模型不可用/],[429,/额度不足/],[500,/暂时不可用/]]){
    const url=await start(t,{apiKey:'test',send:async()=>new Response('private upstream details',{status})});
    const response=await post(url),body=await response.json();assert.equal(response.status,502);assert.match(body.error,pattern);assert.ok(!body.error.includes('private'));
  }
  const url=await start(t,{apiKey:'test',send:async()=>{throw Error('private network details');}});
  assert.match((await(await post(url)).json()).error,/连接失败/);
});

test('timeout aborts the upstream request and leaves recognition retryable',async t=>{
  let aborted=false;const url=await start(t,{apiKey:'test',timeoutMs:20,send:async(_,options)=>new Promise((resolve,reject)=>{
    options.signal.addEventListener('abort',()=>{aborted=true;reject(options.signal.reason);},{once:true});
  })});
  const response=await post(url);assert.equal(response.status,504);assert.match((await response.json()).error,/超时/);assert.equal(aborted,true);
});

test('billing failures ask the operator to check payment status',async t=>{
  const url=await start(t,{apiKey:'test',send:async()=>Response.json({}, {status:402})});
  const response=await post(url,'source','application/pdf');
  assert.match((await response.json()).error,/账户余额.*HTTP 402/);
});
