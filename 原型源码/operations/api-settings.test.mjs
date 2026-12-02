import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createSettingsStore,publicSettings,candidateSettings} from '../api-settings.mjs';
import {createManifestServer,defaultModel} from '../manifest-server.mjs';

const key='AIza-Unit-Test-Only-Do-Not-Use-1234';
async function fixture(t){const dir=await mkdtemp(path.join(os.tmpdir(),'refurb-api-settings-'));t.after(()=>rm(dir,{recursive:true,force:true}));return path.join(dir,'gemini.json');}
async function server(t,options){const app=createManifestServer(options);await new Promise(r=>app.listen(0,'127.0.0.1',r));t.after(()=>{app.closeAllConnections();app.close();});return 'http://127.0.0.1:'+app.address().port;}
function request(url,body,suffix='',extra={}){return fetch(url+'/api/settings/gemini'+suffix,{method:body===undefined?'GET':'POST',headers:{Origin:url,'X-Settings-Request':'1','X-Actor':'manager',...(body===undefined?{}:{'Content-Type':'application/json'}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});}
const ok=()=>Response.json({status:'completed',steps:[{type:'model_output',content:[{type:'text',text:JSON.stringify({seller:'',batch:'',quantity:'1',total:'0',currency:'AUD',lines:[]})}]}]});

test('saving masks credentials, retains them across restarts and preserves blank replacement',async t=>{
  const file=await fixture(t),store=createSettingsStore({file,model:defaultModel});
  const saved=await store.save({revision:0,apiKey:key,model:defaultModel});
  assert.equal(saved.configured,true);assert.equal(saved.keyHint,'••••••••1234');assert.ok(!JSON.stringify(saved).includes(key));
  const reloaded=createSettingsStore({file,model:defaultModel,apiKey:'environment-key'});
  assert.equal((await reloaded.read()).apiKey,key);
  await reloaded.save({revision:1,apiKey:'',model:'gemini-3.6-flash'});
  assert.equal((await reloaded.read()).apiKey,key);assert.equal((await reloaded.read()).model,'gemini-3.6-flash');
  const cleared=await reloaded.save({revision:2,clear:true,apiKey:'',model:defaultModel});
  assert.equal(cleared.configured,false);assert.equal(cleared.keyHint,'');
  assert.equal((await createSettingsStore({file,model:defaultModel,apiKey:'environment-key'}).read()).apiKey,'');
});

test('concurrent and stale saves cannot overwrite the current key',async t=>{
  const store=createSettingsStore({file:await fixture(t),model:defaultModel});
  const results=await Promise.allSettled(['first-key','second-key'].map(apiKey=>store.save({revision:0,apiKey,model:defaultModel})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.find(r=>r.status==='rejected').reason.status,409);
  assert.equal((await store.read()).apiKey,'first-key');
});

test('invalid settings do not overwrite a working key or reflect the submitted secret',async t=>{
  const store=createSettingsStore({file:await fixture(t),model:defaultModel});
  await store.save({revision:0,apiKey:key,model:defaultModel});
  const before=await store.read();
  for(const form of [null,{}, {revision:1,model:'../bad',apiKey:key},{revision:1,model:defaultModel,apiKey:key+'\nsecret'}, {revision:1,model:defaultModel,apiKey:key,clear:true}]){
    await assert.rejects(store.save(form),e=>!e.message.includes(key));assert.deepEqual(await store.read(),before);
  }
  assert.equal(candidateSettings(before,{revision:1,model:defaultModel,apiKey:'  replacement-key  '}).apiKey,'replacement-key');
  assert.equal(publicSettings(before).apiKey,undefined);
});

test('corrupt configuration and failed disk writes are reported without losing the saved file',async t=>{
  const file=await fixture(t);await writeFile(file,'invalid JSON');
  const store=createSettingsStore({file,model:defaultModel});
  await assert.rejects(store.read(),e=>e.status===500);assert.equal(await readFile(file,'utf8'),'invalid JSON');
  const invalidTarget=createSettingsStore({file:path.join(file,'child.json'),model:defaultModel});
  await assert.rejects(invalidTarget.save({revision:0,apiKey:key,model:defaultModel}));assert.equal(await readFile(file,'utf8'),'invalid JSON');
});

test('settings endpoint requires owner context and same-origin custom headers',async t=>{
  const url=await server(t,{apiKey:''});
  assert.equal((await fetch(url+'/api/settings/gemini')).status,403);
  assert.equal((await request(url,undefined,'',{'X-Actor':'zhou'})).status,403);
  assert.equal((await request(url,{revision:0,apiKey:key,model:defaultModel},'',{Origin:'http://foreign.invalid'})).status,403);
  assert.equal((await request(url,{revision:0,apiKey:key,model:defaultModel},'',{'X-Settings-Request':''})).status,403);
  assert.equal((await(await request(url)).json()).configured,false);
});

test('connection tests do not save and saved settings immediately control recognition',async t=>{
  const calls=[],file=await fixture(t),url=await server(t,{apiKey:'',configFile:file,send:async(_,options)=>{calls.push({key:options.headers['x-goog-api-key'],body:JSON.parse(options.body)});return ok();}});
  const draft={revision:0,apiKey:key,model:defaultModel};
  assert.equal((await request(url,draft,'/test')).status,200);assert.equal((await(await request(url)).json()).configured,false);
  assert.equal((await request(url,draft)).status,200);assert.equal((await(await request(url)).json()).keyHint,'••••••••1234');
  const post=()=>fetch(url+'/api/manifest/recognize',{method:'POST',headers:{Origin:url,'X-Manifest-Import':'1','X-Actor':'manager','Content-Type':'text/plain'},body:'Total computers: 1; AUD 0'});
  assert.equal((await post()).status,200);assert.equal(calls.at(-1).key,key);
  assert.match(await(await fetch(url)).text(),/data-recognition="ready"/);
  assert.equal((await request(url,{revision:1,apiKey:'',model:defaultModel,clear:true})).status,200);
  assert.equal((await post()).status,503);assert.match(await(await fetch(url)).text(),/data-recognition="unconfigured"/);
});

test('failed key tests expose a useful error and leave persisted settings unchanged',async t=>{
  const url=await server(t,{apiKey:key,send:async()=>new Response('secret provider error',{status:403})});
  const response=await request(url,{revision:0,apiKey:'new-key',model:defaultModel},'/test');
  assert.equal(response.status,502);const body=await response.json();assert.match(body.error,/密钥无效/);assert.ok(!body.error.includes('secret'));
  assert.equal((await(await request(url)).json()).keyHint,'••••••••1234');
});
