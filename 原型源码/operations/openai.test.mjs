import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {openaiRequest,normalizeOpenaiResponse} from '../ai-gateway.mjs';
import {createProviderRegistry,openaiDefaultModel} from '../ai-providers.mjs';
import {createManifestServer,requestBody,defaultModel} from '../manifest-server.mjs';
import {cleanState} from './data.mjs';
const key='mock-openai-key-5678',data={seller:'Test',batch:'R-1',quantity:'10',total:'3000',currency:'AUD',lines:[]};
const output=value=>({status:'completed',output:[{type:'reasoning',summary:[]},{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(value)}]}]});
async function fixture(t){const dir=await mkdtemp(path.join(os.tmpdir(),'refurb-openai-'));t.after(()=>rm(dir,{recursive:true,force:true}));return path.join(dir,'gemini-settings.json');}
test('Responses API receives strict schemas, stateless text, images, PDF and XLS inputs',()=>{
  for(const mime of ['text/plain','image/png','image/jpeg','image/webp','application/pdf','application/vnd.ms-excel']){
    const b=openaiRequest(requestBody(Buffer.from('fixture'),mime,openaiDefaultModel));assert.equal(b.store,false);assert.equal(b.model,openaiDefaultModel);assert.equal(b.text.format.type,'json_schema');assert.equal(b.text.format.strict,true);assert.equal(b.input[0].role,'user');
    const part=b.input[0].content[0];assert.equal(part.type,mime==='text/plain'?'input_text':mime.startsWith('image/')?'input_image':'input_file');
    if(mime==='application/pdf')assert.equal(part.filename,'manifest.pdf');if(mime==='application/vnd.ms-excel')assert.equal(part.filename,'manifest.xls');
    if(mime!=='text/plain')assert.match(part.image_url||part.file_data,/base64,Zml4dHVyZQ==$/);
  }
});
test('OpenAI response normalization rejects partial output and refusals and ignores reasoning',()=>{
  const good=normalizeOpenaiResponse(output(data));assert.deepEqual(JSON.parse(good.steps[0].content[0].text),data);
  assert.throws(()=>normalizeOpenaiResponse({status:'incomplete',output:output(data).output}),/未完成/);
  assert.throws(()=>normalizeOpenaiResponse({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'refusal',refusal:'private reason'}]}]}),/未能处理/);
  assert.throws(()=>normalizeOpenaiResponse({status:'completed',output:[{type:'reasoning',text:'not an answer'}]}),/空内容/);
});
test('legacy Gemini configuration survives adding OpenAI; selection and both credentials persist independently',async t=>{
  const file=await fixture(t),legacy=JSON.stringify({revision:7,apiKey:'old-gemini-key',model:'gemini-custom',updatedAt:null});await writeFile(file,legacy);
  let registry=createProviderRegistry({configFile:file,model:defaultModel});assert.equal((await registry.config()).provider,'gemini');
  assert.equal((await registry.publicState()).providers.gemini.revision,7);
  await assert.rejects(registry.activate({revision:0,provider:'openai'}),/先保存/);
  await registry.stores.openai.save({revision:0,apiKey:key,model:openaiDefaultModel});await registry.activate({revision:0,provider:'openai'});
  registry=createProviderRegistry({configFile:file,model:defaultModel,openaiKey:'env-fallback'});
  assert.equal((await registry.config()).apiKey,key);assert.equal((await readFile(file,'utf8')),legacy);assert.equal((await registry.config('gemini')).apiKey,'old-gemini-key');
  let publicState=await registry.publicState();assert.ok(!JSON.stringify(publicState).includes(key));assert.equal(publicState.providers.openai.keyHint,'••••••••5678');
  await registry.stores.openai.save({revision:1,apiKey:'',model:'gpt-custom'});assert.equal((await registry.config()).apiKey,key);
  await registry.stores.openai.save({revision:2,clear:true,model:'gpt-custom'});assert.equal((await registry.config()).apiKey,'');assert.equal((await registry.config()).provider,'openai');assert.equal((await registry.config('gemini')).apiKey,'old-gemini-key');
  assert.equal((await createProviderRegistry({configFile:file,model:defaultModel,openaiKey:'env-fallback'}).config()).apiKey,'');
});
test('provider activation rejects stale, unknown and concurrent selections',async()=>{
  const r=createProviderRegistry({apiKey:'gem',model:defaultModel,openaiKey:key});
  await assert.rejects(r.activate({revision:0,provider:'https://evil.invalid'}));
  const values=await Promise.allSettled([r.activate({revision:0,provider:'openai'}),r.activate({revision:0,provider:'gemini'})]);assert.equal(values.filter(v=>v.status==='fulfilled').length,1);assert.equal(values.find(v=>v.status==='rejected').reason.status,409);
});
async function server(t,options){const s=createManifestServer(options);await new Promise(r=>s.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{s.closeAllConnections();s.close(r)}));return 'http://127.0.0.1:'+s.address().port;}
const settings=(url,route,body,headers={})=>fetch(url+'/api/settings/'+route,{method:body?'POST':'GET',headers:{Origin:url,'X-Settings-Request':'1','X-Actor':'manager','Content-Type':'application/json',...headers},...(body?{body:JSON.stringify(body)}:{})});
const recognize=(url,provider,mime='text/plain')=>fetch(url+'/api/manifest/recognize',{method:'POST',headers:{Origin:url,'X-Manifest-Import':'1','X-Actor':'manager','Content-Type':mime,...(provider?{'X-AI-Provider':provider}:{})},body:'fixture'});
test('new settings endpoints enforce owner and origin checks',async t=>{
  const url=await server(t,{apiKey:'',openaiKey:''});
  assert.equal((await settings(url,'ai',null,{'X-Actor':'zhou'})).status,403);assert.equal((await settings(url,'openai',null,{Origin:'http://foreign.invalid'})).status,403);
  assert.equal((await settings(url,'openai/test',{revision:0,apiKey:key,model:openaiDefaultModel},{'X-Settings-Request':''})).status,403);
  assert.equal((await settings(url,'ai/provider',{revision:0,provider:'openai'})).status,400);
});
test('OpenAI tests do not save; save plus activation changes the served default and recognition provider',async t=>{
  const calls=[],url=await server(t,{apiKey:'gemini-only',openaiKey:'',send:async(target,o)=>{calls.push({target,headers:o.headers,body:JSON.parse(o.body)});return Response.json(target.includes('openai')?output(data):{status:'completed',steps:[{type:'model_output',content:[{type:'text',text:JSON.stringify(data)}]}]});}});
  const form={revision:0,apiKey:key,model:openaiDefaultModel};assert.equal((await settings(url,'openai/test',form)).status,200);assert.equal((await(await settings(url,'openai')).json()).configured,false);
  assert.equal((await settings(url,'openai',form)).status,200);assert.equal((await(await settings(url,'ai')).json()).activeProvider,'gemini');
  assert.equal((await settings(url,'ai/provider',{revision:0,provider:'openai'})).status,200);
  assert.match(await(await fetch(url)).text(),/data-ai-provider="openai"/);
  for(const mime of ['text/plain','image/jpeg','application/pdf','application/vnd.ms-excel']){const res=await recognize(url,null,mime);assert.equal(res.status,200);assert.deepEqual(await res.json(),{...data,provider:'openai',model:openaiDefaultModel});}
  assert.ok(calls.every(c=>c.target==='https://api.openai.com/v1/responses'&&c.headers.Authorization==='Bearer '+key));assert.ok(calls.every(c=>!JSON.stringify(c.body).includes(key)));
  assert.equal((await(await recognize(url,'gemini')).json()).provider,'gemini');assert.ok(calls.at(-1).target.includes('googleapis'));assert.equal(calls.at(-1).headers['x-goog-api-key'],'gemini-only');
  assert.equal((await recognize(url,'unrecognized')).status,400);
});
test('assistant uses OpenAI for both query planning and answers and returns provider provenance',async t=>{
  const calls=[],url=await server(t,{apiKey:'',openaiKey:key,send:async(target,o)=>{const b=JSON.parse(o.body);calls.push({target,b});return Response.json(output(b.text.format.schema.properties.clarification?{clarification:'',queries:[{entity:'overview'}]}:{answer:'当前没有库存记录。',sourceIds:['page:overview']}));}});
  const res=await fetch(url+'/api/assistant/chat',{method:'POST',headers:{Origin:url,'Content-Type':'application/json','X-Actor':'manager','X-Assistant-Request':'1','X-AI-Provider':'openai'},body:JSON.stringify({question:'库存情况',snapshot:cleanState(),history:[]})});
  assert.equal(res.status,200);assert.equal((await res.json()).provider,'openai');assert.equal(calls.length,2);assert.ok(calls.every(c=>c.target==='https://api.openai.com/v1/responses'&&c.b.store===false));
  assert.equal(JSON.parse(calls[1].b.input[0].content[0].text).evidence[0].data.inStock,0);
});
test('OpenAI failures never fall back to Gemini or expose raw provider errors',async t=>{
  let calls=0;const url=await server(t,{apiKey:'gemini-key',openaiKey:key,send:async()=>{calls++;return new Response('secret '+key,{status:429});}});
  const res=await recognize(url,'openai');assert.equal(res.status,502);const error=(await res.json()).error;assert.match(error,/OpenAI.*额度/);assert.ok(!error.includes(key));assert.equal(calls,1);
  const partial=await server(t,{openaiKey:key,send:async()=>Response.json({status:'incomplete',output:[]})});assert.equal((await recognize(partial,'openai')).status,502);
});
test('OpenAI requests honor timeout cancellation',async t=>{
  let aborted=false;const url=await server(t,{openaiKey:key,timeoutMs:20,send:async(_,o)=>new Promise((r,j)=>o.signal.addEventListener('abort',()=>{aborted=true;j(o.signal.reason)}))});
  assert.equal((await recognize(url,'openai')).status,504);assert.equal(aborted,true);
});

test('connection diagnostics distinguish provider failures without reflecting secrets or saving drafts',async t=>{
  const secret='sk-sensitive-provider-echo';
  const scenarios=[
    {send:async()=>{throw Object.assign(Error(secret),{cause:{code:'ENOTFOUND'}})},match:/OpenAI.*域名解析/},
    {send:async()=>{throw Object.assign(Error(secret),{cause:{code:'ECONNRESET'}})},match:/OpenAI.*连接中断/},
    {send:async()=>{throw Object.assign(Error(secret),{cause:{code:'UNABLE_TO_VERIFY_LEAF_SIGNATURE'}})},match:/OpenAI.*证书校验/},
    {send:async()=>{throw TypeError(secret)},match:/OpenAI.*尚未完成密钥验证/},
    {send:async()=>new Response('<html>'+secret+'</html>'),match:/OpenAI.*非 JSON/},
    {send:async()=>Response.json(output({bad:secret})),match:/OpenAI.*已返回内容.*清单结构/},
    {send:async()=>Response.json({error:{code:'invalid_api_key',message:secret}},{status:401}),match:/OpenAI.*Key 验证失败.*401/},
    {send:async()=>Response.json({error:{code:'insufficient_quota',message:secret}},{status:429}),match:/OpenAI.*额度不足.*429/},
    {send:async()=>Response.json({error:{code:'model_not_found',message:secret}},{status:404}),match:/OpenAI.*模型不存在.*404/},
    {send:async()=>Response.json({error:{code:'unsupported_country_region_territory',message:secret}},{status:403}),match:/OpenAI.*地区.*403/}
  ];
  for(const {send,match} of scenarios){
    const url=await server(t,{apiKey:'gemini-existing',openaiKey:'',send});
    const res=await settings(url,'openai/test',{revision:0,model:openaiDefaultModel,apiKey:secret});
    assert.equal(res.status,502);const body=await res.json();assert.match(body.error,match);assert.ok(!JSON.stringify(body).includes(secret));
    const state=await(await settings(url,'ai')).json();assert.equal(state.activeProvider,'gemini');assert.equal(state.providers.openai.configured,false);assert.equal(state.providers.gemini.configured,true);
  }
});
