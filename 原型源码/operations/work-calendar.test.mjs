import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState,fromLocal} from './model.mjs';
import {exampleState,upgradeWorkflow,connect} from './data.mjs';
import {emptyWorkCalendar,calendarDraft,saveWorkCalendar,countedMilliseconds,activeWorkRule,syncScheduleZone,removeWorkRule} from './work-calendar.mjs';
import {taskRecords,taskRange,taskDay,taskWorkingMilliseconds,taskMilliseconds} from './task-hours.mjs';
const zone='Australia/Sydney',at='2026-11-29T00:00:00Z';
const ms=s=>Date.parse(fromLocal(s,zone)),interval=(a,b)=>[ms(a),ms(b)];
function configured(overrides={}){
  const state=emptyState();saveWorkCalendar(state,'manager',{revision:0,rule:{...calendarDraft(zone,'2026-11-01'),...overrides},exceptions:[]},at);return state;
}
const hours=(s,a,b,who='zhou')=>countedMilliseconds([interval(a,b)],s.workCalendar,who)/3600000;

test('site timezone changes follow current and future site schedules without changing past hours or starting a future rule early',()=>{
  const s=configured(),perth='Australia/Perth',custom='Australia/Brisbane';
  for(const [day,z] of [['2026-12-01',zone],['2027-01-01',custom]]){
    saveWorkCalendar(s,'manager',{revision:s.workCalendar.revision,rule:calendarDraft(z,day),exceptions:[]},at);
  }
  syncScheduleZone(s,'manager',zone,perth,at);
  assert.deepEqual(s.workCalendar.periods.map(r=>[r.effectiveFrom,r.zone]),[['2026-11-01',zone],['2026-11-29',perth],['2026-12-01',perth],['2027-01-01',custom]]);
  const a=Date.parse(fromLocal('2026-12-01T15:00',perth)),b=Date.parse(fromLocal('2026-12-01T17:00',perth));
  assert.equal(countedMilliseconds([[a,b]],s.workCalendar,'zhou')/3600000,2);
  const future=configured({effectiveFrom:'2026-12-15'});
  syncScheduleZone(future,'manager',zone,perth,at);
  assert.deepEqual(future.workCalendar.periods.map(r=>[r.effectiveFrom,r.zone]),[['2026-12-15',perth]]);
});

test('deleting a schedule rule validates owner and revision, retains applicable exceptions and logs removed ones',()=>{
  const s=configured(),exceptions=['2026-11-15','2026-12-15'].map(date=>({date,working:false}));
  saveWorkCalendar(s,'manager',{revision:1,rule:calendarDraft(zone,'2026-12-01'),exceptions},at);
  const original=structuredClone(s.workCalendar);
  assert.throws(()=>removeWorkRule(s,'zhou','2026-11-01',2,at));
  assert.throws(()=>removeWorkRule(s,'manager','2026-11-01',1,at));
  assert.throws(()=>removeWorkRule(s,'manager','2026-11-10',2,at));
  assert.deepEqual(s.workCalendar,original);
  removeWorkRule(s,'manager','2026-11-01',2,at);
  assert.deepEqual(s.workCalendar.exceptions.map(e=>e.date),['2026-12-15']);
  assert.equal(s.workCalendar.changes.at(-1).removedExceptions[0].date,'2026-11-15');
  removeWorkRule(s,'manager','2026-12-01',3,at);
  assert.deepEqual(s.workCalendar.periods,[]);assert.deepEqual(s.workCalendar.exceptions,[]);
  assert.equal(s.workCalendar.changes.at(-1).rule.effectiveFrom,'2026-12-01');
});

test('lunch, overnight off-duty time and weekends are excluded, overlapping devices count once',()=>{
  const s=configured();
  assert.equal(hours(s,'2026-11-30T11:30','2026-11-30T14:00'),1.5);
  assert.equal(hours(s,'2026-11-30T16:30','2026-12-01T09:30'),1);
  assert.equal(hours(s,'2026-11-27T16:30','2026-11-30T09:30'),1);
  assert.equal(hours(s,'2026-11-29T09:00','2026-11-29T17:00'),0);
  assert.equal(countedMilliseconds([interval('2026-11-30T09:00','2026-11-30T11:00'),interval('2026-11-30T10:00','2026-11-30T14:00')],s.workCalendar,'zhou')/3600000,4);
});

test('active task time freezes during lunch and after work and resumes on the next workday',()=>{
  const s=configured(),record={by:'zhou',start:fromLocal('2026-11-27T11:00',zone),status:'active'};
  for(const [time,want] of [['2026-11-27T12:10',1],['2026-11-27T12:50',1],['2026-11-27T13:30',1.5],['2026-11-27T17:30',5],['2026-11-29T22:00',5],['2026-11-30T09:30',5.5]])assert.equal(taskWorkingMilliseconds(record,ms(time),s.workCalendar)/3600000,want);
  assert.equal(taskWorkingMilliseconds({...record,start:null},ms('2026-11-30T10:00'),s.workCalendar),null);
});

test('individual exceptions override whole-company holidays and permit weekend overtime',()=>{
  const s=configured(),rule=s.workCalendar.periods[0];
  saveWorkCalendar(s,'manager',{revision:1,rule,exceptions:[
    {date:'2026-11-30',employeeId:'',working:false,note:'Holiday'},
    {date:'2026-11-30',employeeId:'zhou',working:true,start:'10:00',end:'12:00',lunchEnabled:false},
    {date:'2026-11-29',employeeId:'gu',working:true,start:'10:00',end:'12:00',lunchEnabled:false},
    {date:'2026-12-01',employeeId:'zhou',working:true,start:'09:00',end:'15:00',lunchEnabled:true,lunchStart:'12:00',lunchEnd:'13:00'}
  ]},at);
  assert.equal(hours(s,'2026-11-30T09:00','2026-11-30T17:00','zhou'),2);
  assert.equal(hours(s,'2026-11-30T09:00','2026-11-30T17:00','gu'),0);
  assert.equal(hours(s,'2026-11-29T09:00','2026-11-29T17:00','gu'),2);
  assert.equal(hours(s,'2026-11-29T09:00','2026-11-29T17:00','zhou'),0);
  assert.equal(hours(s,'2026-12-01T09:00','2026-12-01T17:00','zhou'),5);
});

test('effective dates preserve prior schedules and legacy elapsed records, including after reload',()=>{
  const s=configured();
  saveWorkCalendar(s,'manager',{revision:1,rule:{...calendarDraft(zone,'2026-12-01'),start:'10:00',end:'16:00'},exceptions:[]},at);
  assert.equal(hours(s,'2026-11-30T09:00','2026-11-30T17:00'),7);
  assert.equal(hours(s,'2026-12-01T09:00','2026-12-01T17:00'),5);
  assert.equal(hours(s,'2026-10-30T11:30','2026-10-30T14:00'),2.5);
  assert.equal(hours(JSON.parse(JSON.stringify(s)),'2026-11-30T09:00','2026-12-01T17:00'),12);
  assert.equal(activeWorkRule(s.workCalendar,ms('2026-11-30T14:00')).start,'09:00');
  assert.equal(activeWorkRule(s.workCalendar,ms('2026-12-01T14:00')).start,'10:00');
  assert.equal(s.workCalendar.changes.length,2);
  assert.equal(countedMilliseconds([interval('2026-11-30T09:00','2026-11-30T17:00')],emptyWorkCalendar(),'zhou')/3600000,8);
});

test('overnight shifts and midnight breaks use the shift-start workday',()=>{
  const s=configured({start:'22:00',end:'06:00',lunchStart:'23:30',lunchEnd:'00:30'});
  assert.equal(hours(s,'2026-11-27T21:00','2026-11-28T07:00'),7);
  assert.equal(hours(s,'2026-11-28T00:00','2026-11-28T07:00'),5.5);
  assert.equal(hours(s,'2026-11-28T22:00','2026-11-29T06:00'),0);
});

test('Australian daylight-saving boundaries count real scheduled time including repeated and skipped minutes',()=>{
  let s=configured({effectiveFrom:'2026-01-01',weekdays:[0],start:'01:00',end:'04:00',lunchEnabled:false});
  assert.equal(hours(s,'2026-10-04T01:00','2026-10-04T04:00'),2);
  assert.equal(hours(s,'2026-04-05T01:00','2026-04-05T04:00'),4);
  s=configured({effectiveFrom:'2026-01-01',weekdays:[0],start:'02:30',end:'04:00',lunchEnabled:false});
  assert.equal(hours(s,'2026-10-04T01:00','2026-10-04T04:00'),1);
  s=configured({effectiveFrom:'2026-01-01',weekdays:[0],start:'01:30',end:'02:30',lunchEnabled:false});
  assert.equal(hours(s,'2026-04-05T01:00','2026-04-05T04:00'),2);
});

test('employee ranges and task details use the same schedule while completion counts remain unchanged',()=>{
  const s=configured(),make=(n,a,b)=>({n,owner:'',stage:'ready',history:[{kind:'claim',by:'zhou',from:'clean',at:fromLocal(a,zone)},{kind:'complete',by:'zhou',from:'clean',result:'cleaned',at:fromLocal(b,zone)}]});
  const records=taskRecords([make(1,'2026-11-27T11:30','2026-11-30T14:00'),make(2,'2026-11-30T09:00','2026-11-30T11:00')]);
  const stats=taskRange(records,'zhou','2026-11-27','2026-11-30',zone,ms('2026-11-30T17:00'),s.workCalendar);
  assert.equal(stats.hours,8.5);assert.equal(stats.done.length,2);
  assert.equal(taskDay(records,'zhou','2026-11-27',zone,ms('2026-11-30T17:00'),s.workCalendar).hours,4.5);
  assert.equal(taskDay(records,'zhou','2026-11-30',zone,ms('2026-11-30T17:00'),s.workCalendar).hours,4);
  assert.equal(taskWorkingMilliseconds(records[0],0,s.workCalendar)/3600000,6.5);
  assert.equal(taskWorkingMilliseconds(records[1],0,s.workCalendar)/3600000,2);
  assert.equal(taskMilliseconds(records[0],0)/3600000,74.5);
});

test('save validates schedules and permissions atomically and rejects stale settings',async()=>{
  const s=configured(),good={revision:1,rule:calendarDraft(zone,'2026-11-01'),exceptions:[]};
  const original=structuredClone(s);
  for(const changes of [{weekdays:[]},{weekdays:[1,1]},{start:'09:00',end:'09:00'},{lunchStart:'08:00'},{zone:'bad-zone'},{effectiveFrom:'2026-02-30'}]){
    assert.throws(()=>saveWorkCalendar(s,'manager',{...good,rule:{...good.rule,...changes}},at));assert.deepEqual(s,original);
  }
  assert.throws(()=>saveWorkCalendar(s,'zhou',good,at));assert.deepEqual(s,original);
  assert.throws(()=>saveWorkCalendar(s,'manager',{...good,exceptions:[{date:'2026-11-30',working:false},{date:'2026-11-30',working:false}]},at));assert.deepEqual(s,original);
  const db=await connect(false),state=await db.read('demo'),form={revision:state.workCalendar.revision,rule:good.rule,exceptions:[]};
  const outcomes=await Promise.allSettled([1,2].map(()=>db.update('demo',x=>saveWorkCalendar(x,'manager',form,at))));
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);assert.equal((await db.read('demo')).workCalendar.revision,1);
});

test('v5 migration adds an unconfigured schedule without changing existing tasks or employee records',()=>{
  const s=exampleState(at);s.version=5;delete s.workCalendar;const before=structuredClone(s);
  upgradeWorkflow(s);assert.equal(s.version,6);assert.deepEqual(s.workCalendar,emptyWorkCalendar());
  for(const key of ['units','employees','roles','receipts'])assert.deepEqual(s[key],before[key]);
  const once=structuredClone(s);upgradeWorkflow(s);assert.deepEqual(s,once);
});

test('Sydney fallback night deducts a single thirty-minute break inside the repeated hour',()=>{
  const s=configured({effectiveFrom:'2026-01-01',weekdays:[6],start:'22:00',end:'06:00',lunchStart:'02:00',lunchEnd:'02:30'});
  assert.equal(hours(s,'2026-04-04T22:00','2026-04-05T06:00'),8.5);
  assert.equal(hours(s,'2026-04-11T22:00','2026-04-12T06:00'),7.5);
});
