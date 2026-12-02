import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState,fromLocal} from './model.mjs';
import {calendarDraft,saveWorkCalendar,countedMilliseconds} from './work-calendar.mjs';
import {taskRecords,taskWorkingMilliseconds,taskRange,taskDay,taskMilliseconds} from './task-hours.mjs';
import {saveTaskCorrection,previewTaskCorrection} from './task-corrections.mjs';
import {overdueTasks} from './task-reminders.mjs';

const zone='Australia/Sydney',iso=t=>fromLocal(t,zone),ms=t=>Date.parse(iso(t));
const now=iso('2026-11-30T17:00');
function unit(n,start,end,by='zhou',from='clean',kind='complete'){
  return {n,revision:0,owner:end?'':by,stage:end?'ready':from,history:[{kind:'claim',by,from,at:iso(start)},...(end?[{kind,by,from,at:iso(end),result:'cleaned'}]:[])]};
}
function state(units){const s=emptyState();s.units=units;saveWorkCalendar(s,'manager',{revision:0,rule:calendarDraft(zone,'2026-11-01'),exceptions:[]},now);return s;}
const minutes=(r,s,at=now)=>taskWorkingMilliseconds(r,Date.parse(at),s.workCalendar)/60000;
const total=(s,at=now)=>taskRange(taskRecords(s.units),'zhou','2026-11-01','2026-12-31',zone,Date.parse(at),s.workCalendar).hours*60;
const correction=(s,n,end)=>{const r=taskRecords(s.units).find(r=>r.n===n);return {n,taskId:r.id,revision:s.units.find(u=>u.n===n).revision,timingToken:r.timingToken,zone,mode:'set',end,reason:'补记实际完成时间'};};

test('ten devices claimed together and submitted every ten minutes each receive exactly ten minutes',()=>{
  const units=Array.from({length:10},(_,i)=>unit(i+1,'2026-11-30T09:00','2026-11-30T'+(i===9?'10:40':String(9+Math.floor((i+1)/6)).padStart(2,'0')+':'+String((i+1)%6*10).padStart(2,'0'))));
  const s=state(units),before=structuredClone(units),records=taskRecords(s.units);
  assert.deepEqual(records.map(r=>minutes(r,s)),Array(10).fill(10));
  assert.equal(total(s),100);assert.equal(taskDay(records,'zhou','2026-11-30',zone,Date.parse(now),s.workCalendar).done.length,10);
  assert.equal(records[1].timingStart,iso('2026-11-30T09:10'));
  assert.equal(taskMilliseconds(records[9],Date.parse(now))/60000,100);assert.deepEqual(units,before);
  assert.deepEqual(taskRecords(JSON.parse(JSON.stringify(units))),records);
});

test('actual submission order controls allocation across stations, with only one provisional current device',()=>{
  const s=state([unit(1,'2026-11-30T09:00','2026-11-30T09:20'),unit(2,'2026-11-30T09:00'),unit(8,'2026-11-30T09:00','2026-11-30T09:10','zhou','repair'),unit(9,'2026-11-30T09:00')]);
  const records=taskRecords(s.units),at=iso('2026-11-30T09:30');
  assert.deepEqual(records.map(r=>minutes(r,s,at)),[10,10,10,0]);
  assert.equal(records[1].activeStart,iso('2026-11-30T09:20'));assert.equal(records[3].timingState,'queued');
  assert.equal(records.filter(r=>r.timingState==='current').length,1);assert.equal(total(s,at),30);
});

test('sequential handoffs still exclude lunch, overnight off-duty time and weekends',()=>{
  const s=state([unit(1,'2026-11-27T11:50','2026-11-27T13:10'),unit(2,'2026-11-27T11:50','2026-11-27T16:50'),unit(3,'2026-11-27T11:50','2026-11-30T09:10')]);
  assert.deepEqual(taskRecords(s.units).map(r=>minutes(r,s)),[20,220,20]);assert.equal(total(s),260);
  assert.equal(taskDay(taskRecords(s.units),'zhou','2026-11-30',zone,Date.parse(now),s.workCalendar).hours,1/6);
});

test('later claims cannot receive pre-claim time, and gaps after the queue empties stay uncounted',()=>{
  const s=state([unit(1,'2026-11-30T09:00','2026-11-30T10:00'),unit(2,'2026-11-30T09:00','2026-11-30T10:10'),unit(3,'2026-11-30T09:30','2026-11-30T09:40'),unit(4,'2026-11-30T11:00','2026-11-30T11:10')]);
  assert.deepEqual(taskRecords(s.units).map(r=>minutes(r,s)),[50,10,10,10]);assert.equal(total(s),80);
  const reverse=taskRecords([...s.units].reverse()).sort((a,b)=>a.n-b.n);assert.deepEqual(reverse,taskRecords(s.units));
});

test('a simultaneous batch shares effective time equally, and correcting one share reduces only that share',()=>{
  const s=state([unit(1,'2026-11-30T11:30','2026-11-30T13:30'),unit(2,'2026-11-30T11:30','2026-11-30T13:30')]);
  assert.deepEqual(taskRecords(s.units).map(r=>minutes(r,s)),[30,30]);assert.equal(total(s),60);
  saveTaskCorrection(s,'manager',correction(s,1,'2026-11-30T12:00'),now);
  assert.deepEqual(taskRecords(s.units).map(r=>minutes(r,s)),[15,30]);assert.equal(total(s),45);
  assert.ok(taskRecords(s.units).every(r=>r.sharedTiming));
});

test('releasing a queued device does not steal time; releasing the current device hands off at release',()=>{
  const s=state([unit(1,'2026-11-30T09:00','2026-11-30T09:30','zhou','clean','release'),unit(2,'2026-11-30T09:00','2026-11-30T09:10','zhou','clean','release'),unit(3,'2026-11-30T09:00')]);
  assert.deepEqual(taskRecords(s.units).map(r=>minutes(r,s,iso('2026-11-30T09:40'))),[30,0,10]);
  const deleted=state([1,2,3].map(n=>unit(n,'2026-11-30T09:00','2026-11-30T10:00','zhou','clean','release')));
  assert.deepEqual(taskRecords(deleted.units).map(r=>minutes(r,deleted)),[60,0,0]);assert.equal(total(deleted),60);
});

test('a capped task does not start the next task early, and late submission preserves the correction gap',()=>{
  const s=state([unit(1,'2026-11-30T09:00'),unit(2,'2026-11-30T09:00')]);
  saveTaskCorrection(s,'manager',correction(s,1,'2026-11-30T09:10'),now);
  assert.equal(total(s,iso('2026-11-30T10:00')),10);
  assert.throws(()=>saveTaskCorrection(s,'manager',correction(s,2,'2026-11-30T09:30'),now),/排队/);
  s.units[0].history.push({kind:'complete',by:'zhou',from:'clean',at:iso('2026-11-30T09:30')});s.units[0].owner='';s.units[0].stage='ready';
  assert.deepEqual(taskRecords(s.units).map(r=>minutes(r,s,iso('2026-11-30T09:40'))),[10,10]);
  assert.equal(s.units[0].timeCorrections[0].reason,'补记实际完成时间');
  saveTaskCorrection(s,'manager',{...correction(s,1,''),mode:'restore'},now);
  assert.equal(total(s,iso('2026-11-30T09:40')),40);
});

test('a correction cannot predate its allocated segment, and another submission invalidates an open correction form',()=>{
  const s=state([unit(1,'2026-11-30T09:00','2026-11-30T09:10'),unit(2,'2026-11-30T09:00'),unit(3,'2026-11-30T09:00')]);
  assert.throws(()=>previewTaskCorrection(s,correction(s,2,'2026-11-30T09:05'),now),/本台计时开始/);
  const old=correction(s,2,'2026-11-30T09:30');
  s.units[2].history.push({kind:'complete',by:'zhou',from:'clean',at:iso('2026-11-30T09:20')});s.units[2].owner='';s.units[2].stage='ready';
  assert.throws(()=>saveTaskCorrection(s,'manager',old,now),/提交顺序或计时已变更/);
  saveTaskCorrection(s,'manager',correction(s,2,'2026-11-30T09:30'),now);
  assert.equal(taskRecords(s.units)[1].timingStart,iso('2026-11-30T09:20'));
});

test('reminders check one current segment per employee, reset on submission and preserve manually capped pending work',()=>{
  const s=state([unit(1,'2026-11-30T11:00'),unit(2,'2026-11-30T11:00'),unit(3,'2026-11-30T11:00','', 'chen')]);
  const due=t=>overdueTasks(taskRecords(s.units),s.workCalendar,{enabled:true,minutes:30},ms(t));
  assert.deepEqual(due('2026-11-30T11:30').map(r=>r.n),[1,3]);
  saveTaskCorrection(s,'manager',correction(s,1,'2026-11-30T11:10'),now);assert.equal(due('2026-11-30T11:30').length,2);
  s.units[0].history.push({kind:'complete',by:'zhou',from:'clean',at:iso('2026-11-30T11:50')});s.units[0].owner='';s.units[0].stage='ready';
  assert.deepEqual(due('2026-11-30T13:19').map(r=>r.n),[3]);assert.deepEqual(due('2026-11-30T13:20').map(r=>r.n),[3,2]);
  assert.equal(due('2026-11-30T13:20')[1].waitingMs,30*60000);
});

test('serial allocations conserve effective employee time across varied claims and out-of-order handoffs',()=>{
  let seed=13;const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32;};
  const start=ms('2026-11-27T09:00'),end=ms('2026-12-01T17:00');
  for(let attempt=0;attempt<35;attempt++){
    const units=Array.from({length:25},(_,i)=>{
      const a=start+Math.floor(random()*(end-start)),b=Math.min(end,a+Math.floor(random()*20)*3600000);
      const u=unit(i+1,'2026-11-30T09:00');u.history[0].at=new Date(a).toISOString();
      if(i%4){u.history.push({kind:i%7?'complete':'release',by:'zhou',from:'clean',at:new Date(b).toISOString()});u.owner='';u.stage='ready';}
      return u;
    });
    const s=state(units),raw=units.map(u=>[Date.parse(u.history[0].at),u.history[1]?Date.parse(u.history[1].at):end]);
    const expected=countedMilliseconds(raw,s.workCalendar,'zhou');
    const actual=taskRecords(units).reduce((sum,r)=>sum+taskWorkingMilliseconds(r,end,s.workCalendar),0);
    assert.ok(Math.abs(actual-expected)<0.001,`trial ${attempt}: ${actual} vs ${expected}`);
  }
});

test('submitting a later claim does not shrink an active single-task correction or reset its overdue reminder',()=>{
  const s=state([unit(1,'2026-11-30T09:00'),unit(2,'2026-11-30T09:10')]);
  saveTaskCorrection(s,'manager',correction(s,1,'2026-11-30T09:30'),iso('2026-11-30T10:00'));
  s.units[1].history.push({kind:'complete',by:'zhou',from:'clean',at:iso('2026-11-30T10:30'),result:'cleaned'});
  s.units[1].owner='';s.units[1].stage='ready';
  const records=taskRecords(s.units),at=iso('2026-11-30T10:35');
  assert.deepEqual(records.map(r=>minutes(r,s,at)),[30,60]);
  const due=overdueTasks(records,s.workCalendar,{enabled:true,minutes:60},ms('2026-11-30T10:35'));
  assert.equal(due.length,1);assert.equal(due[0].n,1);assert.equal(due[0].waitingMs,95*60000);
  s.units[0].history.push({kind:'complete',by:'zhou',from:'clean',at:iso('2026-11-30T10:40'),result:'cleaned'});
  s.units[0].owner='';s.units[0].stage='ready';
  const reloaded=JSON.parse(JSON.stringify(s));
  assert.deepEqual(taskRecords(reloaded.units).map(r=>minutes(r,reloaded)),[30,60]);
  assert.equal(total(reloaded),90);
});
