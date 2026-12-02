import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState,fromLocal,claim,complete,formFor,deleteEmployee} from './model.mjs';
import {exampleState,connect} from './data.mjs';
import {calendarDraft,saveWorkCalendar} from './work-calendar.mjs';
import {taskRecords,taskDay,taskRange,taskWorkingMilliseconds,taskMilliseconds} from './task-hours.mjs';
import {saveTaskCorrection,previewTaskCorrection,correctionLocalTime} from './task-corrections.mjs';

const zone='Australia/Sydney',iso=t=>fromLocal(t,zone),clock=t=>Date.parse(iso(t));
const now=iso('2026-11-30T17:00');
function stateWith(units){
  const s=emptyState();s.units=units;
  saveWorkCalendar(s,'manager',{revision:0,rule:calendarDraft(zone,'2026-11-01'),exceptions:[]},now);return s;
}
function unit(n,start,end,who='zhou'){
  return {n,receipt:'batch',stage:end?'ready':'clean',owner:end?'':who,revision:0,history:[
    {kind:'claim',by:who,from:'clean',at:iso(start)},...(end?[{kind:'complete',by:who,from:'clean',to:'ready',result:'cleaned',at:iso(end)}]:[])
  ]};
}
const form=(s,n,end,extra={})=>({n,taskId:n+'-0',revision:s.units.find(u=>u.n===n).revision,zone,mode:'set',end,reason:'已完成但忘记提交',...extra});

test('a correction stops active task timing, preserves original workflow and audits before/after values',()=>{
  const s=stateWith([unit(1,'2026-11-30T09:00')]),before=structuredClone(s.units[0]);
  saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T12:00'),now);
  const row=taskRecords(s.units)[0],edit=s.units[0].timeCorrections[0];
  assert.equal(taskWorkingMilliseconds(row,clock('2026-12-02T17:00'),s.workCalendar),3*3600000);
  assert.equal(taskMilliseconds(row,clock('2026-11-30T17:00')),8*3600000);
  assert.equal(row.status,'active');assert.equal(row.end,null);assert.deepEqual(s.units[0].history,before.history);
  assert.equal(s.units[0].stage,before.stage);assert.equal(s.units[0].owner,before.owner);
  assert.equal(edit.by,'manager');assert.equal(edit.at,now);assert.equal(edit.reason,'已完成但忘记提交');
  assert.equal(edit.beforeMs,7*3600000);assert.equal(edit.afterMs,3*3600000);assert.equal(edit.originalEnd,null);
  assert.equal(edit.calendarRevision,1);assert.equal(s.units[0].revision,1);
  const tomorrow=taskDay(taskRecords(s.units),'zhou','2026-12-01',zone,clock('2026-12-01T17:00'),s.workCalendar);
  assert.equal(tomorrow.hours,0);assert.equal(tomorrow.pending,1);assert.equal(tomorrow.rows.length,1);assert.equal(tomorrow.done.length,0);
});

test('correcting the current task caps its time without assigning the deducted time to queued devices',()=>{
  const s=stateWith([unit(1,'2026-11-30T09:00'),unit(2,'2026-11-30T09:00')]);
  saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T10:00'),now);
  assert.equal(taskDay(taskRecords(s.units),'zhou','2026-11-30',zone,Date.parse(now),s.workCalendar).hours,1);
  assert.throws(()=>saveTaskCorrection(s,'manager',form(s,2,'2026-11-30T11:00'),now),/排队/);
  const stats=taskDay(taskRecords(s.units),'zhou','2026-11-30',zone,Date.parse(now),s.workCalendar);
  assert.equal(stats.hours,1);assert.equal(stats.pending,2);
});

test('late submission keeps its actual submission date and retains corrected hours through reload and rework',()=>{
  const s=stateWith([unit(1,'2026-11-27T16:30','2026-11-30T10:00')]),original=structuredClone(s.units[0].history);
  saveTaskCorrection(s,'manager',form(s,1,'2026-11-27T17:00'),now);
  let records=taskRecords(JSON.parse(JSON.stringify(s.units)));
  assert.deepEqual(s.units[0].history,original);
  assert.equal(taskDay(records,'zhou','2026-11-27',zone,Date.parse(now),s.workCalendar).hours,0.5);
  const monday=taskDay(records,'zhou','2026-11-30',zone,Date.parse(now),s.workCalendar);
  assert.equal(monday.hours,0);assert.equal(monday.done.length,1);assert.equal(monday.completedRows.length,1);
  s.units[0].history.push({kind:'claim',by:'zhou',from:'clean',at:iso('2026-11-30T11:00')});s.units[0].stage='clean';s.units[0].owner='zhou';
  records=taskRecords(s.units);assert.equal(records.length,2);assert.equal(records[1].adjustedEnd,undefined);
  assert.equal(taskRange(records,'zhou','2026-11-27','2026-11-30',zone,Date.parse(now),s.workCalendar).hours,5.5);
});

test('repeat corrections and restoration append audit records and preserve earlier snapshots',()=>{
  const s=stateWith([unit(1,'2026-11-30T09:00','2026-11-30T16:00')]);
  saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T11:00'),now);const first=structuredClone(s.units[0].timeCorrections[0]);
  saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T14:00',{reason:'复核结束时间'}),now);
  assert.equal(taskWorkingMilliseconds(taskRecords(s.units)[0],Date.parse(now),s.workCalendar),4*3600000);
  saveTaskCorrection(s,'manager',form(s,1,'',{mode:'restore',reason:'核对后恢复原始记录'}),now);
  assert.equal(taskWorkingMilliseconds(taskRecords(s.units)[0],Date.parse(now),s.workCalendar),6*3600000);
  assert.equal(taskRecords(s.units)[0].adjustedEnd,null);assert.equal(s.units[0].timeCorrections.length,3);
  assert.deepEqual(s.units[0].timeCorrections[0],first);assert.equal(s.units[0].timeCorrections[2].mode,'restore');
  assert.equal(s.units[0].timeCorrections[2].beforeMs,4*3600000);assert.equal(s.units[0].timeCorrections[2].afterMs,6*3600000);
});

test('future, pre-claim, post-submission, missing reason and unauthorized changes are rejected without mutation',()=>{
  const s=stateWith([unit(1,'2026-11-30T09:00','2026-11-30T15:00')]),snapshot=structuredClone(s);
  for(const extra of [{end:'2026-11-30T08:59'},{end:'2026-11-30T18:00'},{end:'2026-11-30T16:00'},{end:'2026-02-30T10:00'},{end:''},{reason:'  '},{mode:'restore'},{revision:9},{zone:'Australia/Perth'},{taskId:'missing'}]){
    assert.throws(()=>saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T12:00',extra),now));assert.deepEqual(s,snapshot);
  }
  assert.throws(()=>saveTaskCorrection(s,'zhou',form(s,1,'2026-11-30T12:00'),now));assert.deepEqual(s,snapshot);
  const noClaim=stateWith([{...unit(2,'2026-11-30T09:00','2026-11-30T15:00'),history:[{kind:'complete',by:'zhou',from:'clean',at:now}]}]);
  assert.throws(()=>saveTaskCorrection(noClaim,'manager',form(noClaim,2,'2026-11-30T12:00'),now));
});

test('active corrections survive actual completion and employee deletion, and stale employee submissions fail safely',()=>{
  const s=exampleState(now),u=s.units.find(u=>u.stage==='clean');claim(s,'zhou','clean',[u],iso('2026-11-30T09:00'));
  const record=taskRecords([u]).at(-1),stale=formFor(u,'clean');
  saveTaskCorrection(s,'manager',{...form(s,u.n,'2026-11-30T10:00'),taskId:record.id},now);
  assert.throws(()=>complete(s,'zhou','clean',[stale],now));
  complete(s,'zhou','clean',[formFor(u,'clean')],now);
  assert.equal(u.stage,'ready');assert.equal(taskRecords([u]).at(-1).adjustedEnd,iso('2026-11-30T10:00'));
  const p=s.employees.find(e=>e.id==='zhou');deleteEmployee(s,'manager',{id:p.id,revision:p.revision},now);
  assert.equal(u.timeCorrections.length,1);assert.equal(taskRecords([u]).at(-1).corrections[0].reason,'已完成但忘记提交');
});

test('competing corrections commit once and second-precision zero duration is valid',async()=>{
  const s=stateWith([unit(1,'2026-11-30T09:00')]);s.units[0].history[0].at=iso('2026-11-30T09:00').replace('.000Z','.550Z');
  assert.equal(correctionLocalTime(s.units[0].history[0].at,zone),'2026-11-30T09:00:00');
  assert.equal(previewTaskCorrection(s,form(s,1,'2026-11-30T09:00:00'),now).afterMs,0);
  const db=await connect(false);await db.update('demo',x=>Object.assign(x,s));const f=form(s,1,'2026-11-30T12:00');
  const results=await Promise.allSettled([1,2].map(()=>db.update('demo',x=>saveTaskCorrection(x,'manager',f,now))));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await db.read('demo')).units[0].timeCorrections.length,1);
});
