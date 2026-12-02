import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState,fromLocal} from './model.mjs';
import {calendarDraft,saveWorkCalendar,countedMilliseconds} from './work-calendar.mjs';
import {taskRecords,taskWorkingMilliseconds} from './task-hours.mjs';
import {correctionLocalTime,previewTaskCorrection,saveTaskCorrection} from './task-corrections.mjs';
const zone='Australia/Sydney',iso=t=>fromLocal(t,zone),ms=t=>Date.parse(iso(t)),now=iso('2026-11-30T17:00');
function state(units=[],rule={}){const s=emptyState();s.units=units;saveWorkCalendar(s,'manager',{revision:0,rule:{...calendarDraft(zone,'2026-01-01'),...rule},exceptions:[]},now);return s;}
const unit=n=>({n,revision:0,owner:'zhou',stage:'clean',history:[{kind:'claim',by:'zhou',from:'clean',at:iso('2026-11-30T09:00')}]});
const form=(s,n,end,scope='next')=>{const r=taskRecords(s.units).find(r=>r.n===n);return {n,taskId:r.id,revision:s.units.find(u=>u.n===n).revision,timingToken:r.timingToken,zone,mode:'set',scope,end,reason:'边界情况复核'};};
const minutes=s=>taskRecords(s.units).map(r=>taskWorkingMilliseconds(r,Date.parse(now),s.workCalendar)/60000);

test('a linked handoff exactly at the next submission belongs to the source, not an artificial shared batch',()=>{
  for(const finalized of [false,true]){
    const s=state([unit(1),unit(2)]);saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T09:10'),now);
    s.units[1].history.push({kind:'complete',by:'zhou',from:'clean',at:iso('2026-11-30T09:40')});s.units[1].owner='';s.units[1].stage='ready';
    if(finalized){s.units[0].history.push({kind:'complete',by:'zhou',from:'clean',at:iso('2026-11-30T09:50')});s.units[0].owner='';s.units[0].stage='ready';}
    saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T09:40'),now);
    assert.deepEqual(minutes(s),[40,0]);assert.equal(taskRecords(s.units)[1].timingStart,iso('2026-11-30T09:40'));
  }
});

test('equal-time chained handoffs preserve their causal order even when device numbers are reversed',()=>{
  const s=state([unit(7),unit(2),unit(9)]);
  // Device 7 was actually submitted first; the next provisional device is 2.
  s.units[0].history.push({kind:'complete',by:'zhou',from:'clean',at:iso('2026-11-30T09:30')});s.units[0].owner='';s.units[0].stage='ready';
  saveTaskCorrection(s,'manager',form(s,7,'2026-11-30T09:10'),now);
  saveTaskCorrection(s,'manager',form(s,2,'2026-11-30T09:10'),now);
  assert.deepEqual(minutes(s),[10,0,410]);
  assert.deepEqual(taskRecords([...s.units].reverse()).sort((a,b)=>a.n-b.n).map(r=>taskWorkingMilliseconds(r,Date.parse(now),s.workCalendar)/60000),[0,10,410]);
});

test('saving an identical schedule for a new effective date does not cut an overnight shift at midnight',()=>{
  const s=state([],{start:'22:00',end:'06:00',lunchEnabled:false});
  const range=[[ms('2026-11-30T22:00'),ms('2026-12-01T06:00')]];
  assert.equal(countedMilliseconds(range,s.workCalendar,'zhou'),8*3600000);
  saveWorkCalendar(s,'manager',{revision:1,rule:{...s.workCalendar.periods[0],effectiveFrom:'2026-12-01'},exceptions:[]},now);
  assert.equal(countedMilliseconds(range,s.workCalendar,'zhou'),8*3600000);
  assert.equal(countedMilliseconds([[ms('2026-12-01T00:00'),ms('2026-12-01T06:00')]],s.workCalendar,'zhou'),6*3600000);
});

test('an overnight shift retains its original hours and break when the next day switches to a daytime rule',()=>{
  const s=state([],{start:'22:00',end:'06:00',lunchStart:'01:00',lunchEnd:'02:00'});
  saveWorkCalendar(s,'manager',{revision:1,rule:calendarDraft(zone,'2026-12-01'),exceptions:[]},now);
  assert.equal(countedMilliseconds([[ms('2026-11-30T22:00'),ms('2026-12-01T17:00')]],s.workCalendar,'zhou'),14*3600000);
});

test('the unchanged first occurrence of a repeated local end time retains its original instant',()=>{
  const u=unit(1);u.history=[{kind:'claim',by:'zhou',from:'clean',at:'2026-04-04T14:00:00.000Z'},{kind:'complete',by:'zhou',from:'clean',at:'2026-04-04T15:30:00.000Z'}];u.owner='';u.stage='ready';
  const s=state([u],{weekdays:[0],start:'01:00',end:'04:00',lunchEnabled:false});
  const local=correctionLocalTime(u.history[1].at,zone);assert.equal(local,'2026-04-05T02:30:00');
  assert.equal(previewTaskCorrection(s,form(s,1,local,'single'),now).end,u.history[1].at);
});

test('editing a repeated local time requires an explicit occurrence instead of silently choosing an hour',()=>{
  const u=unit(1);u.history=[{kind:'claim',by:'zhou',from:'clean',at:'2026-04-04T14:00:00.000Z'},{kind:'complete',by:'zhou',from:'clean',at:'2026-04-04T17:00:00.000Z'}];u.owner='';u.stage='ready';
  const s=state([u],{weekdays:[0],start:'01:00',end:'04:00',lunchEnabled:false});
  const f=form(s,1,'2026-04-05T02:30:00','single');
  assert.throws(()=>previewTaskCorrection(s,f,now),/出现两次/);
  assert.equal(previewTaskCorrection(s,{...f,endOccurrence:0},now).afterMs,90*60000);
  assert.equal(previewTaskCorrection(s,{...f,endOccurrence:1},now).afterMs,150*60000);
});

test('a mismatched device ID and task ID cannot write an orphan correction',()=>{
  const s=state([unit(1),unit(2)]),f={...form(s,1,'2026-11-30T09:10','single'),n:2},before=structuredClone(s);
  assert.throws(()=>saveTaskCorrection(s,'manager',f,now),/设备.*任务|任务.*设备/);assert.deepEqual(s,before);
});
