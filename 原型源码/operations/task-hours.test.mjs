import test from 'node:test';
import assert from 'node:assert/strict';
import {exampleState,upgradeWorkflow,connect} from './data.mjs';
import {access,claim,complete,formFor,setStaffRoles,defaultRoles,dayBounds} from './model.mjs';
import {taskRecords,taskDay,taskRange,taskMilliseconds,periodRange} from './task-hours.mjs';

const start='2026-11-25T22:00:00.000Z',end='2026-11-25T23:00:00.000Z',zone='Australia/Sydney';
const at=(hour,minute=0)=>'2026-11-25T'+String(hour).padStart(2,'0')+':'+String(minute).padStart(2,'0')+':00.000Z';
const event=(kind,time,by='zhou',from='clean')=>({kind,at:time,by,from});
const unit=(n,history,owner='',stage='ready')=>({n,history,owner,stage});

test('general staff share all ordinary stations and specialists can only claim premium work',()=>{
  const s=exampleState(start);
  for(const actor of ['zhou','gu','chen','lin']){
    for(const station of ['inspect','repair','recheck','clean'])assert.equal(access(s,actor,station),'edit');
    for(const station of ['refine','triage','scrapReview'])assert.equal(access(s,actor,station),'none');
  }
  for(const station of ['inspect','repair','recheck','clean','triage','scrapReview'])assert.equal(access(s,'xu',station),'none');
  assert.equal(access(s,'xu','refine'),'edit');assert.equal(access(s,'intruder','clean'),'none');
  const u=s.units.find(u=>u.stage==='clean');
  assert.throws(()=>claim(s,'xu','clean',[{...u}],start));
  assert.throws(()=>complete(s,'chen','clean',[formFor(u,'clean')],end));
  claim(s,'chen','clean',[{...u}],start);
  assert.throws(()=>claim(s,'lin','clean',[{...u}],start));
  complete(s,'chen','clean',[formFor(u,'clean')],end);
  const record=taskRecords([u]).at(-1);assert.equal(taskMilliseconds(record,Date.parse(end)),3600000);
  assert.equal(record.by,'chen');assert.equal(record.status,'complete');
});

test('daily employee time merges simultaneous tasks and includes active work until now',()=>{
  const units=[
    unit(1,[event('claim',at(22)),event('complete',at(23))]),
    unit(2,[event('claim',at(22,30)),event('complete',at(23,30))]),
    unit(3,[event('claim',at(23,15))],'zhou','clean')
  ];
  const stats=taskDay(taskRecords(units),'zhou','2026-11-26',zone,Date.parse(at(23,45)));
  assert.equal(stats.hours,1.75);assert.equal(stats.done.length,2);assert.equal(stats.pending,1);
  assert.equal(taskMilliseconds(taskRecords(units).at(-1),Date.parse(at(23))),0);
  assert.deepEqual(taskRecords(units).map(r=>taskMilliseconds(r,Date.parse(at(23,45)))),[3600000,3600000,1800000]);
  assert.equal(taskDay(taskRecords(units),'gu','2026-11-26',zone,Date.parse(end)).hours,0);
});

test('midnight and daylight saving split task intervals by actual site date',()=>{
  const rows=taskRecords([unit(1,[event('claim',at(12)),event('complete',at(14))])]);
  for(const day of ['2026-11-25','2026-11-26'])assert.equal(taskDay(rows,'zhou',day,zone,Date.parse(end)).hours,1);
  for(const [day,hours] of [['2026-10-04',23],['2026-04-05',25]]){
    const [a,b]=dayBounds(day,zone),records=taskRecords([unit(1,[event('claim',new Date(a).toISOString()),event('complete',new Date(b).toISOString())])]);
    assert.equal(taskDay(records,'zhou',day,zone,b).hours,hours);
  }
});

test('returns, repeated visits, missing claim records and reload keep timing attributable',()=>{
  const history=[event('claim',at(20)),event('release',at(21),'manager'),event('claim',at(22),'gu'),
    event('complete',at(23),'gu'),event('claim',at(23,10)),{...event('complete',at(23,40)),rework:true}];
  const rows=taskRecords([unit(1,history),unit(2,[event('complete',at(23))])]);
  assert.deepEqual(taskRecords(JSON.parse(JSON.stringify([unit(1,history)]))),rows.slice(0,3));
  const zhou=taskDay(rows,'zhou','2026-11-26',zone,Date.parse(end));
  assert.equal(zhou.hours,1.5);assert.equal(zhou.done.length,2);assert.equal(zhou.rework,1);assert.equal(zhou.missing,1);
  assert.equal(taskDay(rows,'gu','2026-11-26',zone,Date.parse(end)).hours,1);
});

test('version 3 accounts migrate once and reassignment ends the previous employee timer',()=>{
  const s=exampleState(start),u=s.units.find(u=>u.stage==='clean');
  claim(s,'lin','clean',[u],start);
  setStaffRoles(s,'manager',{...defaultRoles(),lin:'refine'},end);
  assert.equal(u.owner,'');assert.equal(taskRecords([u]).at(-1).status,'released');
  assert.equal(taskMilliseconds(taskRecords([u]).at(-1),Date.parse(end)),3600000);
  assert.equal(access(s,'lin','clean'),'none');assert.equal(access(s,'lin','refine'),'edit');
  assert.throws(()=>setStaffRoles(s,'lin',defaultRoles(),end));
  assert.throws(()=>setStaffRoles(s,'manager',{lin:'bad'},end));
  s.version=3;s.policy={zhou:{inspect:'edit'},gu:{recheck:'edit'},chen:{repair:'edit'},xu:{refine:'edit'},lin:{clean:'edit'}};
  const before=structuredClone(s.units);upgradeWorkflow(s);
  assert.equal(s.version,6);assert.equal(access(s,'chen','inspect'),'edit');assert.equal(access(s,'xu','clean'),'none');
  assert.deepEqual(s.units,before);assert.deepEqual(upgradeWorkflow(s),s);
});

test('failed and concurrent claims do not commit partial work or restart a timer',async()=>{
  const db=await connect(false),s=await db.read('demo'),units=s.units.filter(u=>u.stage==='clean'),entries=units.map(u=>({...u}));
  const results=await Promise.allSettled(['zhou','chen'].map(actor=>db.update('demo',state=>claim(state,actor,'clean',entries,start))));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const updated=await db.read('demo');
  assert.ok(entries.every(e=>updated.units.find(u=>u.n===e.n).owner==='zhou'));
  const snapshot=structuredClone(updated);
  await assert.rejects(db.update('demo',state=>complete(state,'zhou','clean',entries.map(e=>({...formFor(updated.units.find(u=>u.n===e.n),'clean'),result:e.n===entries[0].n?'cleaned':'invalid'})),end)));
  assert.deepEqual(await db.read('demo'),snapshot);
});

test('calendar periods include Monday through Sunday, whole months and inclusive custom dates',()=>{
  assert.deepEqual(periodRange('week','2026-01-01'),{start:'2025-12-29',end:'2026-01-04'});
  assert.deepEqual(periodRange('week','2026-01-04'),periodRange('week','2026-01-01'));
  assert.deepEqual(periodRange('week','2026-01-05'),{start:'2026-01-05',end:'2026-01-11'});
  assert.deepEqual(periodRange('month','2024-02-12'),{start:'2024-02-01',end:'2024-02-29'});
  assert.deepEqual(periodRange('month','2026-12-31'),{start:'2026-12-01',end:'2026-12-31'});
  assert.deepEqual(periodRange('custom','2025-12-31','2026-01-02'),{start:'2025-12-31',end:'2026-01-02'});
  assert.deepEqual(periodRange('custom','2026-01-01','2026-01-01'),periodRange('day','2026-01-01'));
  for(const [first,last] of [['2026-01-02','2026-01-01'],['','2026-01-01'],['2026-01-01',''],['2026-02-30','2026-03-01']]){
    assert.equal(periodRange('custom',first,last),null);
    assert.equal(taskRange([],'zhou',first,last,zone,Date.now()).hours,0);
  }
  assert.equal(periodRange('month','2026-02-30'),null);
});

test('range statistics merge overlapping work across days without duplicating completions',()=>{
  const records=taskRecords([
    unit(1,[event('claim',at(12)),event('complete',at(14))]),
    unit(2,[event('claim',at(13,30)),{...event('complete',at(15)),rework:true}]),
    unit(3,[event('complete',at(16))]),
    unit(4,[event('claim',at(12),'gu'),event('complete',at(14),'gu')])
  ]);
  const combined=taskRange(records,'zhou','2026-11-25','2026-11-26',zone,Date.parse(end));
  const earlier=taskDay(records,'zhou','2026-11-25',zone,Date.parse(end));
  const later=taskDay(records,'zhou','2026-11-26',zone,Date.parse(end));
  assert.equal(combined.hours,3);assert.equal(combined.hours,earlier.hours+later.hours);
  assert.equal(combined.done.length,3);assert.equal(combined.completedRows.length,3);
  assert.equal(combined.done.length,earlier.done.length+later.done.length);
  assert.equal(combined.rows.length,3);assert.equal(combined.rework,1);assert.equal(combined.missing,1);
  assert.equal(combined.rate,'1.0');
});

test('range hours clip both boundaries while submissions count on their own date',()=>{
  const [begin]=dayBounds('2025-12-31',zone),[,finish]=dayBounds('2026-01-02',zone);
  const iso=ms=>new Date(ms).toISOString(),hour=3600000;
  const records=taskRecords([
    unit(1,[event('claim',iso(begin-hour)),event('complete',iso(begin))]),
    unit(2,[event('claim',iso(begin-hour)),event('complete',iso(begin+hour))]),
    unit(3,[event('claim',iso(finish-hour)),event('complete',iso(finish+hour))]),
    unit(4,[event('claim',iso(finish-2*hour)),event('complete',iso(finish))]),
    unit(5,[event('claim',iso(finish+hour)),event('complete',iso(finish+2*hour))])
  ]);
  const stats=taskRange(records,'zhou','2025-12-31','2026-01-02',zone,finish+3*hour);
  assert.equal(stats.hours,3);assert.deepEqual(stats.done.map(r=>r.n),[1,2]);
  assert.deepEqual(stats.completedRows.map(r=>r.n).sort(),[1,2]);assert.equal(stats.rows.length,4);
  const active=taskRecords([unit(6,[event('claim',iso(begin-hour))],'zhou','clean')]);
  const past=taskRange(active,'zhou','2025-12-31','2026-01-02',zone,finish+hour);
  assert.equal(past.hours,72);assert.equal(past.pending,1);
  assert.equal(taskRange(active,'zhou','2026-01-05','2026-01-06',zone,finish+hour).hours,0);
});

test('week and month ranges preserve actual daylight-saving durations',()=>{
  for(const [mode,anchor,expected] of [['week','2026-10-04',167],['week','2026-04-05',169],['month','2026-10-12',743],['month','2026-04-12',721]]){
    const range=periodRange(mode,anchor),[begin]=dayBounds(range.start,zone),[,finish]=dayBounds(range.end,zone);
    const records=taskRecords([unit(1,[event('claim',new Date(begin-3600000).toISOString())],'zhou','clean')]);
    const stats=taskRange(records,'zhou',range.start,range.end,zone,finish+3600000);
    assert.equal(stats.hours,expected);assert.equal(stats.pending,1);
  }
});
