import test from 'node:test';
import assert from 'node:assert/strict';
import {exampleState,cleanState} from './data.mjs';
import {assistantSnapshot} from './assistant-snapshot.mjs';
import {queryBusiness,normalizeQuery,validateSnapshot,queryRange} from '../assistant-data.mjs';
import {answerQuestion} from '../assistant-service.mjs';
import {createManifestServer} from '../manifest-server.mjs';
import {taskRecords,taskRange} from './task-hours.mjs';
import {saveWorkCalendar,calendarDraft} from './work-calendar.mjs';
import {saveTaskCorrection} from './task-corrections.mjs';
import {confirmSale,revenueReport,saleEntry} from './sales.mjs';
const now=Date.parse('2026-11-30T05:00:00Z');
const result=value=>({status:'completed',steps:[{type:'model_output',content:[{type:'text',text:JSON.stringify(value)}]}]});
const run=(s,q)=>queryBusiness(s,q,now);
const form=(snapshot=exampleState(new Date(now).toISOString()))=>({question:'查询库存',snapshot,history:[],lang:'zh'});
const config={apiKey:'not-a-real-key',model:'test-model'};
const signal=()=>new AbortController().signal;

test('assistant snapshot excludes credentials and files without mutating business records',()=>{
  const s=exampleState();s.apiKey='secret';s.employees[0].password='hidden';s.receipts[0].source='binary';s.units[0].spec.token='hidden';
  const snapshot=assistantSnapshot(s);assert.equal(snapshot.apiKey,undefined);assert.equal(snapshot.employees[0].password,undefined);assert.equal(snapshot.receipts[0].source,undefined);assert.equal(snapshot.units[0].spec.token,undefined);
  assert.equal(s.apiKey,'secret');assert.equal(snapshot.units.length,s.units.length);assert.throws(()=>validateSnapshot({...s,zone:''}));
});
test('inventory queries distinguish all stock from ready, sold and scrap; totals are not page counts',()=>{
  const s=exampleState();for(let i=0;i<35;i++)s.units.push({...structuredClone(s.units[0]),n:100+i});
  s.units.push({...structuredClone(s.units[0]),n:500,stage:'sold'}, {...structuredClone(s.units[0]),n:501,stage:'scrap'});
  const stock=run(s,{entity:'devices',inventory:'inStock',limit:2});assert.equal(stock.data.total,44);assert.equal(stock.data.rows.length,2);assert.equal(stock.data.hasMore,true);
  assert.equal(stock.data.summary.byStage.sold,undefined);assert.equal(stock.data.summary.byStage.scrap,undefined);
  assert.equal(run(s,{entity:'devices',inventory:'ready'}).data.total,1);
  assert.equal(run(s,{entity:'devices',asset:'AU-1001'}).data.total,1);
  assert.equal(run(s,{entity:'devices',asset:'AU-100'}).data.total,0);
  s.units[0].spec={ram:'16 GB',disk:'512 GB SSD'};
  assert.equal(run(s,{entity:'devices',config:'16GB 512GB',brand:'dell'}).data.total,1);
  assert.equal(run(s,{entity:'devices',search:'unrecorded'}).data.total,0);
});
test('batch details cover one batch and preserve progress semantics and draft state',()=>{
  const s=exampleState(),a=run(s,{entity:'batches',batch:'AU-R2408'}).data;
  assert.equal(a.total,1);assert.equal(a.rows[0].totalDevices,9);assert.equal(a.rows[0].counts.ready,1);assert.equal(a.rows[0].posted,true);
  assert.match(a.rows[0].settledMeaning,/报废/);assert.equal(run(s,{entity:'batches',batch:'AU-R2409'}).data.rows[0].posted,false);
  assert.equal(run(s,{entity:'devices',batch:'AU-R2408'}).data.total,9);
  assert.equal(run(s,{entity:'batches',batchStatus:'active'}).data.total,1);assert.equal(run(s,{entity:'batches',batchStatus:'draft'}).data.total,1);assert.equal(run(s,{entity:'batches',batchStatus:'settled'}).data.total,0);
});
test('employee query uses official serial timing and calendar rules before stage filtering',()=>{
  const s=exampleState(new Date(now).toISOString());s.units=[];
  const stamp=(h,m=0)=>`2026-11-30T${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:00+11:00`;
  const event=(kind,at,from)=>({kind,at,from,by:'zhou',to:kind==='complete'?'ready':undefined});
  s.units=[{n:1,stage:'ready',owner:'',receipt:s.receipts[0].id,spec:{},history:[event('claim',stamp(11),'clean'),event('complete',stamp(13,30),'clean')]},
    {n:2,stage:'ready',owner:'',receipt:s.receipts[0].id,spec:{},history:[event('claim',stamp(11),'repair'),event('complete',stamp(14),'repair')]}];
  saveWorkCalendar(s,'manager',{revision:0,rule:calendarDraft(s.zone,'2026-11-01'),exceptions:[]},new Date(now).toISOString());
  const expected=taskRange(taskRecords(s.units),'zhou','2026-11-30','2026-11-30',s.zone,now,s.workCalendar),all=run(s,{entity:'employees',employee:'周宁',period:'today'});
  assert.equal(all.data.rows[0].countedHours,2);assert.equal(all.data.rows[0].countedHours,expected.hours);assert.equal(all.data.rows[0].completedOperations,2);
  assert.equal(run(s,{entity:'employees',employee:'周宁',stage:'repair',period:'today'}).data.rows[0].countedHours,.5);
  assert.equal(all.sources.find(x=>x.kind==='employee').range.start,'2026-11-30');
});
test('relative and custom ranges use site dates and reject invalid dates or executable queries',()=>{
  assert.deepEqual(queryRange({period:'lastMonth'},'Australia/Sydney',now),{start:'2026-10-01',end:'2026-10-31'});
  assert.deepEqual(queryRange({period:'week'},'Australia/Sydney',now),{start:'2026-11-30',end:'2026-12-06'});
  assert.throws(()=>normalizeQuery({entity:'sql',search:'delete from units'}));assert.throws(()=>normalizeQuery({entity:'employees',period:'custom',start:'2026-02-30',end:'2026-03-01'}));
  assert.throws(()=>normalizeQuery({entity:'devices',limit:100000}));assert.throws(()=>normalizeQuery({entity:'devices',stage:'unknown'}));
});
test('device history includes task corrections and read-only query leaves snapshot unchanged',()=>{
  const s=exampleState(new Date(now).toISOString()),before=JSON.stringify(s),u=s.units.find(u=>u.history.some(h=>h.kind==='complete'));
  const answer=run(s,{entity:'history',asset:'AU-'+(u.n+1000)});assert.ok(answer.data.total>0);assert.ok(answer.data.taskDetails.rows.length);assert.ok(answer.sources.some(r=>r.kind==='device'&&r.id===u.n));assert.equal(JSON.stringify(s),before);
});
test('manual corrections affect assistant hours and are included in device audit evidence',()=>{
  const s=exampleState(new Date(now).toISOString());s.units=[{n:1,receipt:s.receipts[0].id,stage:'clean',owner:'zhou',revision:0,spec:{},history:[{kind:'claim',by:'zhou',from:'clean',at:'2026-11-30T09:00:00+11:00'}]}];
  saveWorkCalendar(s,'manager',{revision:0,rule:calendarDraft(s.zone,'2026-11-01'),exceptions:[]},new Date(now).toISOString());
  saveTaskCorrection(s,'manager',{n:1,taskId:'1-0',revision:0,zone:s.zone,mode:'set',end:'2026-11-30T10:00',reason:'已完成，忘记登记'},new Date(now).toISOString());
  assert.equal(run(s,{entity:'employees',employee:'zhou',period:'today'}).data.rows[0].countedHours,1);
  const audit=run(s,{entity:'history',asset:'AU-1001'}).data.taskDetails.rows[0];assert.equal(audit.countedHours,1);assert.equal(audit.corrections[0].reason,'已完成，忘记登记');
});
test('employee ranking and employment filters apply before pagination',()=>{
  const s=exampleState(new Date(now).toISOString());s.employees.find(p=>p.id==='zhou').deletedAt='2026-11-01';
  const ranked=run(s,{entity:'employees',sort:'completed',limit:1});assert.equal(ranked.data.rows[0].id,'zhou');
  assert.equal(run(s,{entity:'employees',employeeStatus:'active'}).data.total,4);assert.equal(run(s,{entity:'employees',employeeStatus:'deleted'}).data.total,1);
});
test('empty workspace returns factual zeros and no invented rows',()=>{
  const s=cleanState();assert.equal(run(s,{entity:'overview'}).data.inStock,0);assert.equal(run(s,{entity:'employees'}).data.total,0);assert.equal(run(s,{entity:'devices'}).data.total,0);
});

test('assistant channel totals follow sale records, preserve unknown history and exclude sold stock',()=>{
  const s=exampleState(new Date(now).toISOString()),[a,b,c]=s.units;
  for(const u of [a,b,c]){u.stage='ready';u.wh='stock';u.owner='';u.prep.wipe='erased';}
  confirmSale(s,'manager',[{...saleEntry(a),price:'500',channel:'online'},{...saleEntry(b),price:'400',channel:'offline'},{...saleEntry(c),price:'300',channel:'online'}],new Date(now).toISOString());
  delete c.sale.channel;
  assert.equal(run(s,{entity:'sales',saleChannel:'online'}).data.summary.revenueAUD,500);
  assert.equal(run(s,{entity:'sales',saleChannel:'offline'}).data.summary.revenueAUD,400);
  assert.equal(run(s,{entity:'sales',saleChannel:'unknown'}).data.total,1);
  assert.deepEqual(run(s,{entity:'sales'}).data.summary.bySaleChannel,{online:1,offline:1,unknown:1});
  assert.equal(run(s,{entity:'devices',inventory:'inStock',saleChannel:'online'}).data.total,0);
  assert.equal(run(s,{entity:'devices',inventory:'inStock'}).data.total,6);
  assert.throws(()=>normalizeQuery({entity:'sales',saleChannel:'marketplace'}),/查询范围/);
});

test('assistant counts archived and current sale transactions like the report, independently of current stock and master price',()=>{
  const s=exampleState(new Date(now).toISOString()),u=s.units[0];
  u.saleHistory=[{at:'2026-10-20T03:00:00Z',day:'2026-10-20',channel:'online',by:'manager',wh:'old-dock',orderRef:'SO-ORIGINAL',priceCents:30000,costCents:12000}];
  u.stage='inspect';u.wh='returns-bay';u.unitPrice='999.00';
  const q={entity:'sales',search:'SO-ORIGINAL',warehouse:'old-dock',period:'lastMonth',saleChannel:'online'};
  const old=run(validateSnapshot(s),q).data;
  assert.equal(old.total,1);
  assert.equal(old.rows[0].dispatchWarehouse,'old-dock');
  assert.equal(old.rows[0].costAUD,120);
  assert.equal(old.summary.revenueAUD,300);
  assert.equal(run(s,{...q,warehouse:'returns-bay'}).data.total,0);
  assert.equal(run(s,{entity:'devices',asset:old.rows[0].asset,inventory:'inStock'}).data.total,1);

  u.stage='sold';u.wh='';
  u.sale={at:'2026-11-28T04:00:00Z',day:'2026-11-28',channel:'offline',by:'manager',wh:'new-dock',priceCents:42000,costCents:14000};
  const full=run(validateSnapshot(s),{entity:'sales',sort:'newest'}).data;
  const report=revenueReport(s.units);
  assert.deepEqual(full.rows.map(r=>r.saleRowKey),report.rows.map(r=>r.saleRowKey));
  assert.equal(full.summary.total,2);
  assert.equal(full.summary.revenueAUD,report.proceeds/100);
  assert.equal(full.summary.soldCostAUD,report.cost/100);
  assert.equal(full.summary.knownCostAUD,report.cost/100);
  assert.equal(full.summary.saleLessPurchaseAUD,report.spread/100);
  assert.deepEqual(full.summary.bySaleChannel,{offline:1,online:1});
  const page=run(s,{entity:'sales',sort:'newest',limit:1,offset:1}).data;
  assert.equal(page.rows[0].saleRowKey,old.rows[0].saleRowKey);
  assert.equal(page.rows[0].sale.orderRef,'SO-ORIGINAL');
});
test('Gemini plans read-only queries then receives evidence and only valid source links are returned',async()=>{
  const input=form(),calls=[];
  const response=await answerQuestion({form:input,config,signal:signal(),now,generate:async(c,b)=>{calls.push(b);return calls.length===1?result({clarification:'',queries:[{entity:'devices',asset:'AU-1001'}]}):result({answer:'AU-1001 当前待初检。',sourceIds:['device:1','https://fake.invalid','device:9999']});}});
  assert.equal(calls.length,2);assert.equal(calls[0].store,false);assert.equal(calls[1].store,false);assert.ok(!JSON.stringify(calls).includes(config.apiKey));
  assert.equal(JSON.parse(calls[0].input[0].text).snapshot,undefined);assert.equal(JSON.parse(calls[1].input[0].text).evidence[0].data.total,1);
  assert.deepEqual(response.sources.map(r=>r.key),['device:1']);assert.equal(response.revision,input.snapshot.revision);
});
test('clarifications do not query data; malformed model results fail without invented answers',async()=>{
  const answer=await answerQuestion({form:form(),config,signal:signal(),now,generate:async()=>result({clarification:'请提供设备编号。',queries:[]})});assert.equal(answer.sources.length,0);
  await assert.rejects(answerQuestion({form:form(),config,signal:signal(),generate:async()=>({status:'in_progress',steps:[]})}),/未完成回答/);
  await assert.rejects(answerQuestion({form:form(),config,signal:signal(),generate:async()=>result({clarification:'',queries:[{entity:'shell'}]})}),/不支持的查询/);
});

test('answer and clarification requests use the current question language with UI language only as fallback',async()=>{
  for(const [lang,question,history,clarification] of [
    ['zh','How many computers are in stock?',[],false],
    ['en','现在库存有多少台？',[{role:'assistant',text:'There are no records.'}],false],
    ['zh','目前库存有多少？Please answer in English.',[],false],
    ['zh','AU-1001',[{role:'user',text:'Which computer needs repair?'}],true]
  ]){
    const calls=[];
    await answerQuestion({form:{...form(),lang,question,history},config,signal:signal(),now,generate:async(c,b)=>{
      calls.push(b);return result(calls.length===1?{clarification:clarification?'Which record do you mean?':'',queries:clarification?[]:[{entity:'overview'}]}:{answer:'Test answer',sourceIds:['page:overview']});
    }});
    assert.equal(calls.length,clarification?1:2);
    for(const call of calls){
      const context=JSON.parse(call.input[0].text);assert.equal(context.question,question);assert.deepEqual(context.history,history);
      assert.equal(context.uiLanguage,lang==='en'?'English':'简体中文');assert.equal(context.language,undefined);
      assert.match(call.system_instruction,/explicit response-language request in the latest question/);
      assert.match(call.system_instruction,/Apply this rule to both answers and clarifying questions/);
      assert.doesNotMatch(call.system_instruction,/Respond in the supplied language|Reply in the supplied language/);
    }
  }
});
async function server(t,options){const s=createManifestServer(options);await new Promise(r=>s.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{s.closeAllConnections();s.close(r);}));return 'http://127.0.0.1:'+s.address().port;}
const post=(url,input,headers={})=>fetch(url+'/api/assistant/chat',{method:'POST',headers:{Origin:url,'Content-Type':'application/json','X-Actor':'manager','X-Assistant-Request':'1',...headers},body:JSON.stringify(input)});
test('assistant endpoint requires owner and same-origin context; no key gives a useful error',async t=>{
  const url=await server(t,{apiKey:''});assert.equal((await post(url,form(),{'X-Actor':'zhou'})).status,403);assert.equal((await post(url,form(),{Origin:'http://other.invalid'})).status,403);
  assert.equal((await post(url,form(),{'X-Assistant-Request':''})).status,403);assert.equal((await post(url,form())).status,503);
});
test('assistant shares saved Gemini configuration, preserves multi-turn context and masks provider errors',async t=>{
  const calls=[],url=await server(t,{apiKey:config.apiKey,model:config.model,send:async(_,o)=>{const b=JSON.parse(o.body);calls.push({b,key:o.headers['x-goog-api-key']});return Response.json(calls.length===1?result({clarification:'',queries:[{entity:'overview'}]}):result({answer:'目前有 9 台记录。',sourceIds:['page:overview']}));}});
  const input={...form(),history:[{role:'user',text:'现在库存怎么样？'},{role:'assistant',text:'请说明范围。'}]};
  const response=await post(url,input);assert.equal(response.status,200);assert.equal((await response.json()).sources[0].kind,'page');assert.equal(calls[0].key,config.apiKey);assert.equal(calls[0].b.model,config.model);assert.equal(JSON.parse(calls[0].b.input[0].text).history.length,2);
  const bad=await server(t,{apiKey:'secret-key',send:async()=>new Response('provider secret-key',{status:429})});const error=await(await post(bad,form())).json();assert.match(error.error,/额度/);assert.ok(!error.error.includes('secret-key'));
});
test('timeout cancels the provider call and returns a useful failure',async t=>{
  let aborted=false;const url=await server(t,{apiKey:'test',timeoutMs:30,send:async(_,o)=>new Promise((_,reject)=>o.signal.addEventListener('abort',()=>{aborted=true;reject(o.signal.reason);} ))});
  const response=await post(url,form());assert.equal(response.status,504);assert.equal(aborted,true);
});

test('history omits internal timing tokens, captures same-day corrections, and aligns overdue and draft batch filters',()=>{
  const s=exampleState('2026-12-01T00:00:00Z'),recId=s.receipts[0].id;
  s.units=[];
  for(let i=1;i<=800;i++){
    const t1=new Date(Date.parse('2026-11-01T00:00:00Z')+i*600000).toISOString();
    const t2=new Date(Date.parse('2026-11-01T00:00:00Z')+i*600000+300000).toISOString();
    s.units.push({n:i,receipt:recId,brand:'Dell',model:'5420',type:'laptop',serial:'SN'+i,stage:'triage',wh:'qa',owner:'',revision:2,spec:{},prep:{drive:1,wipe:'erased',system:'installed'},
      history:[{kind:'claim',at:t1,by:'zhou',from:'inspect',wh:'qa'},{kind:'complete',at:t2,by:'zhou',from:'inspect',to:'triage',wh:'qa',result:'pass'}]});
  }
  const single=queryBusiness(s,{entity:'history',asset:'AU-1001'},Date.parse('2026-12-01T00:00:00Z'));
  assert.equal(single.data.taskDetails.total,1);
  assert.equal(single.data.taskDetails.rows[0].timingToken,undefined);
  const many=queryBusiness(s,{entity:'history',employee:'zhou',limit:10},Date.parse('2026-12-01T00:00:00Z'));
  assert.ok(many.data.taskDetails.rows.length>0);
  // Same-day correction on an older task appears in today's history query.
  saveWorkCalendar(s,'manager',{revision:0,rule:calendarDraft(s.zone,'2026-10-01'),exceptions:[]},'2026-12-01T00:00:00Z');
  saveTaskCorrection(s,'manager',{n:1,taskId:'1-0',revision:2,zone:s.zone,mode:'set',end:'2026-11-01T11:12',reason:'补核'},'2026-12-01T02:00:00Z');
  const todayHistory=queryBusiness(s,{entity:'history',period:'today'},Date.parse('2026-12-01T03:00:00Z'));
  assert.equal(todayHistory.data.taskDetails.total,1);
  // Overdue boss claim and stage-filtered employee overdue counts stay consistent.
  s.units.push({n:901,receipt:recId,stage:'repair',owner:'zhou',wh:'bench',revision:1,spec:{},history:[{kind:'claim',by:'zhou',from:'repair',at:'2026-12-01T09:00:00+11:00'}]});
  s.units.push({n:902,receipt:recId,stage:'inspect',owner:'manager',wh:'qa',revision:1,spec:{},history:[{kind:'claim',by:'manager',from:'inspect',at:'2026-12-01T09:00:00+11:00'}]});
  s.taskReminders={revision:1,enabled:true,minutes:60,changes:[]};
  const checkAt=Date.parse('2026-12-01T11:30:00+11:00');
  const allOverdue=queryBusiness(s,{entity:'employees'},checkAt).data.overdueDevicesNow;
  assert.deepEqual(allOverdue.rows.map(r=>r.asset).sort(),['AU-1901','AU-1902']);
  const inspectOnly=queryBusiness(s,{entity:'employees',employee:'zhou',stage:'inspect'},checkAt).data;
  assert.equal(inspectOnly.rows[0].overdueNow,0);assert.equal(inspectOnly.overdueDevicesNow.total,0);
  // Draft batch matches its receiving warehouse.
  const draftBatch=queryBusiness(s,{entity:'batches',batchStatus:'draft',warehouse:'qa'},checkAt).data;
  assert.equal(draftBatch.total,1);
});
