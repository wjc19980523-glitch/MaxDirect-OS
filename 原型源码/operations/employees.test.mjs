import test from 'node:test';
import assert from 'node:assert/strict';
import {exampleState,upgradeWorkflow,connect} from './data.mjs';
import {saveEmployee,deleteEmployee,claim,complete,formFor,access} from './model.mjs';
import {taskRecords,taskDay} from './task-hours.mjs';

const now='2026-11-28T00:00:00.000Z',end='2026-11-28T01:00:00.000Z';
const profile={name:'李明',username:'liming',role:'general'};
const find=(s,key)=>s.employees.find(p=>p.id===key);

test('new employees claim all ordinary stations and specialists stay in premium work',()=>{
  const s=exampleState(now),key=saveEmployee(s,'manager',profile,now);
  assert.notEqual(key,profile.username);
  for(const k of ['inspect','repair','recheck','clean'])assert.equal(access(s,key,k),'edit');
  for(const k of ['refine','triage','scrapReview'])assert.equal(access(s,key,k),'none');
  const specialist=saveEmployee(s,'manager',{...profile,username:'refiner',role:'refine'},now);
  assert.equal(access(s,specialist,'refine'),'edit');assert.equal(access(s,specialist,'clean'),'none');
  for(const form of [{...profile,username:'LiMing'},{...profile,username:'manager'},{...profile,name:''},{...profile,role:'constructor'}]){
    const before=structuredClone(s);
    assert.throws(()=>saveEmployee(s,'manager',form,now));assert.deepEqual(s,before);
  }
  assert.throws(()=>saveEmployee(s,key,{...profile,username:'another'},now));
});

test('delete stops current work, preserves completed output and cost, and rejects stale submissions',()=>{
  const s=exampleState(now),key=saveEmployee(s,'manager',profile,now);
  const units=s.units.filter(u=>u.stage==='clean');
  claim(s,key,'clean',units.map(u=>({...u})),now);
  complete(s,key,'clean',[formFor(units[0],'clean')],end);
  const pending=formFor(units[1],'clean'),completed=structuredClone(units[0]),before=structuredClone(s.receipts);
  const identity={...find(s,key)};deleteEmployee(s,'manager',identity,end);
  assert.equal(find(s,key).deletedAt,end);
  assert.equal(units[1].owner,'');assert.equal(units[1].stage,'clean');
  assert.deepEqual(units[0],completed);assert.deepEqual(s.receipts,before);
  assert.throws(()=>complete(s,key,'clean',[pending],end));
  assert.throws(()=>claim(s,key,'clean',[{...units[1]}],end));
  assert.throws(()=>deleteEmployee(s,'manager',identity,end));
  const stats=taskDay(taskRecords(s.units),key,'2026-11-28',s.zone,Date.parse(end));
  assert.equal(stats.hours,1);assert.equal(stats.done.length,1);assert.equal(stats.pending,0);
  const newcomer=saveEmployee(s,'manager',{...profile,username:'liming2'},end);
  assert.notEqual(newcomer,key);
  assert.equal(taskDay(taskRecords(s.units),newcomer,'2026-11-28',s.zone,Date.parse(end)).hours,0);
  assert.throws(()=>saveEmployee(s,'manager',profile,end));
  claim(s,newcomer,'clean',[{...units[1]}],end);assert.equal(units[1].owner,newcomer);
});

test('role edits return incompatible work and stale edits cannot recreate deleted accounts',()=>{
  const s=exampleState(now),key=saveEmployee(s,'manager',profile,now),u=s.units.find(u=>u.stage==='clean');
  claim(s,key,'clean',[{...u}],now);
  const old={...find(s,key),role:'general'};
  saveEmployee(s,'manager',{...old,role:'refine'},end);
  assert.equal(u.owner,'');assert.equal(access(s,key,'refine'),'edit');
  assert.throws(()=>deleteEmployee(s,'manager',old,end));
  assert.throws(()=>saveEmployee(s,'manager',old,end));
  const latest={...find(s,key),role:'refine'};
  deleteEmployee(s,'manager',latest,end);
  assert.throws(()=>saveEmployee(s,'manager',latest,end));
  assert.throws(()=>deleteEmployee(s,'manager',{id:'manager',revision:0},end));
  assert.throws(()=>deleteEmployee(s,'zhou',{id:'gu',revision:0},end));
});

test('v4 migration preserves names, custom roles, claims and historical links',()=>{
  const s=exampleState(now);s.version=4;delete s.employees;
  s.roles.gu='refine';
  const before=structuredClone(s.units);
  upgradeWorkflow(s);
  assert.equal(s.version,6);assert.equal(find(s,'gu').name,'顾敏');
  assert.equal(access(s,'gu','refine'),'edit');assert.equal(access(s,'gu','inspect'),'none');
  assert.deepEqual(s.units,before);
  const key=saveEmployee(s,'manager',profile,now);
  deleteEmployee(s,'manager',find(s,key),end);
  const snapshot=structuredClone(s);upgradeWorkflow(s);
  assert.deepEqual(s,snapshot);assert.ok(find(s,key).deletedAt);
});

test('competing creates and stale deletes remain atomic in the repository',async()=>{
  const db=await connect(false);
  const creations=await Promise.allSettled([1,2].map(()=>db.update('demo',s=>saveEmployee(s,'manager',profile,now))));
  assert.equal(creations.filter(r=>r.status==='fulfilled').length,1);
  let s=await db.read('demo');const employee=s.employees.find(p=>p.username==='liming');
  await db.update('demo',state=>saveEmployee(state,'manager',{...employee,role:'refine'},end));
  const before=await db.read('demo');
  await assert.rejects(db.update('demo',state=>deleteEmployee(state,'manager',employee,end)));
  assert.deepEqual(await db.read('demo'),before);
});

