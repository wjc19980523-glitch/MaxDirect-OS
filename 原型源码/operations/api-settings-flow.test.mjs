import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import Module,{createRequire} from 'node:module';
import {createManifestServer} from '../manifest-server.mjs';

// Use the same Vue runtime and dependency location as the standalone build.
const here=path.dirname(fileURLToPath(import.meta.url));
const lib=path.resolve(here,'../node_modules');
const dependency=createRequire(path.join(lib,'../package.json'));
const code=dependency('esbuild').buildSync({stdin:{contents:"export {ref} from 'vue';export {useApiSettings} from './api-settings.mjs';",resolveDir:here},bundle:true,platform:'node',format:'cjs',nodePaths:[lib],write:false}).outputFiles[0].text;
const filename=path.join(here,'api-settings-flow.cjs'),compiled=new Module(filename);compiled._compile(code,filename);
const {ref,useApiSettings}=compiled.exports;
const nativeFetch=globalThis.fetch;
const reply={seller:'',batch:'',quantity:'1',total:'0',currency:'AUD',lines:[]};

async function setup(t){
  let fail=false,conflict=false,release;
  const calls=[];
  const server=createManifestServer({apiKey:'existing-gemini-test',openaiKey:'',send:async(url,options)=>{
    calls.push(url);
    if(release)await new Promise(resolve=>{release=resolve;});
    if(fail)throw Object.assign(Error('sensitive upstream text'),{cause:{code:'ECONNRESET'}});
    return Response.json(url.includes('openai')?{status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(reply)}]}]}:{status:'completed',steps:[{type:'model_output',content:[{type:'text',text:JSON.stringify(reply)}]}]});
  }});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
  globalThis.fetch=(url,options)=>{
    if(conflict&&url==='/api/settings/ai/provider')return Promise.resolve(Response.json({error:'AI 服务商设置已变更，请刷新后重试|Settings changed. Refresh and retry'},{status:409}));
    return nativeFetch(base+url,{...options,headers:{...options.headers,Origin:base}});
  };
  t.after(()=>{globalThis.fetch=nativeFetch;release?.();server.closeAllConnections();server.close();});
  const provider=ref('gemini'),recognition=ref('ready'),boss=ref(true);
  const api=useApiSettings({provider,recognition,boss,actor:ref('manager'),enabled:true,t:zh=>zh});
  const state=()=>nativeFetch(base+'/api/settings/ai',{headers:{'X-Settings-Request':'1','X-Actor':'manager'}}).then(r=>r.json());
  await api.load();
  return {api,provider,recognition,calls,state,setFailure:value=>fail=value,setConflict:value=>conflict=value,pause:()=>release=()=>{},resume:()=>{const r=release;release=null;r?.();}};
}

test('saving GPT verifies, saves and enables both AI features; tab selection alone never switches',async t=>{
  const {api,provider,recognition,calls,state}=await setup(t);
  api.select('openai');assert.equal(provider.value,'gemini');api.key.value='sk-flow-test-only';
  await api.test();assert.equal((await state()).providers.openai.configured,false);assert.equal(provider.value,'gemini');
  await api.save();const value=await state();assert.equal(value.activeProvider,'openai');assert.equal(value.providers.openai.configured,true);assert.equal(value.providers.gemini.configured,true);
  assert.equal(provider.value,'openai');assert.equal(recognition.value,'ready');assert.equal(api.key.value,'');assert.match(api.success.value,/OpenAI GPT 已验证并启用/);
  assert.ok(calls.every(url=>url==='https://api.openai.com/v1/responses'));
  api.select('gemini');await api.save();assert.equal(provider.value,'gemini');assert.equal((await state()).activeProvider,'gemini');
});

test('a failed verification keeps the draft and does not replace a working provider',async t=>{
  const {api,provider,state,setFailure}=await setup(t);api.select('openai');api.key.value='sk-flow-test-only';setFailure(true);
  await api.save();assert.match(api.error.value,/OpenAI.*连接中断/);assert.equal(provider.value,'gemini');assert.equal(api.key.value,'sk-flow-test-only');assert.equal((await state()).providers.openai.configured,false);assert.equal(api.pending.value,'');
});

test('activation conflicts report a saved key without claiming the provider has switched',async t=>{
  const {api,provider,state,setConflict}=await setup(t);api.select('openai');api.key.value='sk-flow-test-only';setConflict(true);
  await api.save();assert.match(api.error.value,/配置已保存，但未完成启用/);assert.equal(api.saved.value.configured,true);assert.equal(api.key.value,'');assert.equal(provider.value,'gemini');assert.equal((await state()).activeProvider,'gemini');
  setConflict(false);await api.save();assert.equal(provider.value,'openai');
});

test('leaving settings during verification prevents later save and activation',async t=>{
  const {api,state,calls,pause,resume}=await setup(t);api.select('openai');api.key.value='sk-flow-test-only';pause();const pending=api.save();
  for(let i=0;i<100&&!calls.length;i++)await new Promise(r=>setTimeout(r,5));assert.equal(calls.length,1);
  api.leave();resume();await pending;assert.equal((await state()).providers.openai.configured,false);assert.equal(api.key.value,'');assert.equal(api.pending.value,'');
});
