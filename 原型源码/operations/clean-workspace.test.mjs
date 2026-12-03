import test from 'node:test';
import assert from 'node:assert/strict';
import {taskRecords,taskWorkingMilliseconds} from './task-hours.mjs';
import {cleanState,connect} from './data.mjs';
import {saveEmployee,receipt,saveReceipt} from './model.mjs';

test('clean workspace has no example people, transactions, warehouses or schedule',()=>{
  const s=cleanState();
  for(const key of ['employees','receipts','units','warehouses','sellers','shifts'])assert.deepEqual(s[key],[]);
  assert.deepEqual(s.roles,{});assert.deepEqual(s.routes,{});
  assert.deepEqual(s.workCalendar.periods,[]);assert.equal(s.next,1);
});

test('clean repository never seeds examples and keeps newly entered data',async()=>{
  const db=await connect(true,{clean:true});
  assert.equal(db.name,'au-refurb-operations-clean-v1');
  for(const key of ['live','demo'])assert.equal((await db.read(key)).employees.length,0);
  const now='2026-11-30T00:00:00.000Z';
  await db.update('live',s=>{
    saveEmployee(s,'manager',{name:'New employee',username:'employee1',role:'general'},now);
    const d=receipt(s,now);d.quantity=2;d.total=600;
    saveReceipt(s,'manager',d,true,now);
  });
  const saved=await db.read('live'),again=await db.read('live');
  assert.deepEqual(again,saved);assert.equal(saved.employees.length,1);
  assert.equal(saved.receipts.length,1);assert.equal(saved.units.length,2);
  assert.equal(saved.units[0].n,1);assert.equal(saved.next,3);
  assert.equal((await db.read('demo')).units.length,0);
});

test('clean workspace uses separate storage from existing data',async()=>{
  const old=await connect(false),clean=await connect(true,{clean:true});
  assert.notEqual(old.name,clean.name);
  const before=await old.read('demo');assert.ok(before.units.length);
  await clean.read('live');
  assert.deepEqual(await old.read('demo'),before);
});

test('selective cleanup removes linked sources, sales and work but retains shared sellers and configuration',async()=>{
  const db=await connect(true,{clean:true}),at='2026-12-02T00:00:00Z';
  const record=(id,seller)=>db.update('live',s=>{
    const d={...receipt(s,at),id,batch:id,seller,total:10,quantity:1};
    saveReceipt(s,'manager',d,true,at);
  },{id,source:{rows:[[id]]}});
  await record('test','Shared');await record('kept','Shared');await record('extra','Only test');
  const previous=await db.update('live',s=>{
    s.units[0].stage='sold';s.units[0].sale={priceCents:2400};
    saveEmployee(s,'manager',{name:'Pat',username:'pat',role:'general'},at);
  });
  const plan={mode:'batches',ids:['test','extra'],revision:previous.revision};
  assert.throws(()=>db.clearTestData('live','pat',plan),/老板/);
  await assert.rejects(db.clearTestData('live','manager',{...plan,revision:0}),/已变化/);
  await assert.rejects(db.clearTestData('live','manager',{...plan,ids:['test','missing']}),/重新选择/);
  assert.ok(await db.source('live','test'));
  const next=await db.clearTestData('live','manager',plan);
  assert.deepEqual(next.receipts.map(r=>r.id),['kept']);
  assert.deepEqual(next.units.map(u=>u.receipt),['kept']);
  assert.deepEqual(next.sellers,['Shared']);
  for(const field of ['employees','roles','warehouses','routes','workCalendar','next'])assert.deepEqual(next[field],previous[field]);
  assert.equal(await db.source('live','test'),undefined);
  assert.equal(await db.source('live','extra'),undefined);
  assert.deepEqual(await db.source('live','kept'),{rows:[['kept']]});
});

test('full reset includes orphaned files, rejects stale edits and preserves sibling workspaces',async()=>{
  const db=await connect(true,{clean:true});
  const orphan={id:'orphan',source:{rows:[[1]]}};
  await db.update('demo',()=>{},orphan);
  const before=await db.update('live',s=>{
    s.zone='Australia/Perth';s.next=92;s.taskReminders={enabled:true};s.shifts=[{id:'sample'}];
  },orphan);
  const reset=await db.clearTestData('live','manager',{mode:'workspace',ids:[],revision:before.revision});
  assert.deepEqual(reset,{...cleanState(),revision:before.revision+1,lastCleanupRevision:before.revision+1});
  assert.equal(await db.source('live','orphan'),undefined);
  assert.deepEqual(await db.source('demo','orphan'),orphan.source);
  await assert.rejects(db.update('live',s=>{s.next=92;},orphan,0),/已清理/);
  assert.deepEqual(await db.read('live'),reset);
  assert.equal(await db.source('live','orphan'),undefined);
  const next=await db.update('live',s=>{s.sellers.push('New test');},undefined,reset.lastCleanupRevision);
  assert.deepEqual(next.sellers,['New test']);
});

test('batch cleanup preserves surviving serial allocations after reload and on repeat cleanup',async()=>{
  const db=await connect(false,{clean:true}),stamp=h=>'2026-12-02T'+h+':00:00Z';
  let saved=await db.update('live',s=>{
    s.receipts=['A','B','C'].map(id=>({id,seller:''}));
    s.units=s.receipts.map(({id},i)=>({receipt:id,n:i+1,stage:'ready',history:[
      {kind:'claim',from:'clean',by:'zhou',at:stamp('01')},
      {kind:'complete',from:'clean',by:'zhou',at:stamp(['02','03','04'][i])}]}));
  });
  const hours=s=>taskRecords(s.units).map(r=>taskWorkingMilliseconds(r,Date.parse(stamp('05')),s.workCalendar)/3600000);
  assert.deepEqual(hours(saved),[1,1,1]);
  for(const [id,want] of [['A',[1,1]],['B',[1]]]){
    await db.clearTestData('live','manager',{mode:'batches',ids:[id],revision:saved.revision});
    saved=await db.read('live');assert.deepEqual(hours(saved),want);
  }
});
