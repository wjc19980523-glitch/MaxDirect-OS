import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState,fromLocal} from './model.mjs';
import {connect} from './data.mjs';
import {calendarDraft,saveWorkCalendar} from './work-calendar.mjs';
import {taskRecords,taskWorkingMilliseconds,taskDay} from './task-hours.mjs';
import {previewTaskCorrection,saveTaskCorrection,taskLinkContext} from './task-corrections.mjs';
import {overdueTasks} from './task-reminders.mjs';
const zone='Australia/Sydney',iso=t=>fromLocal(t,zone),now=iso('2026-11-30T17:00');
function unit(n,end,who='zhou',start='2026-11-30T09:00'){
  return {n,revision:0,owner:end?'':who,stage:end?'ready':'clean',history:[{kind:'claim',by:who,from:'clean',at:iso(start)},...(end?[{kind:'complete',by:who,from:'clean',at:iso(end)}]:[])]};
}
function state(units=[unit(1,'2026-11-30T09:30'),unit(2,'2026-11-30T09:40'),unit(3,'2026-11-30T09:50')]){
  const s=emptyState();s.units=units;saveWorkCalendar(s,'manager',{revision:0,rule:calendarDraft(zone,'2026-11-01'),exceptions:[]},now);return s;
}
const form=(s,n,end,scope='next',mode='set')=>{const r=taskRecords(s.units).find(r=>r.n===n);return {n,taskId:r.id,revision:s.units.find(u=>u.n===n).revision,timingToken:r.timingToken,zone,end,scope,mode,reason:'忘记提交，实际已接着处理下一台'};};
const minutes=(s,at=now)=>taskRecords(s.units).map(r=>taskWorkingMilliseconds(r,Date.parse(at),s.workCalendar)/60000);

test('single versus linked correction previews both tasks and persists paired before/after audits atomically',()=>{
  const s=state(),original=s.units.map(u=>structuredClone(u.history));
  saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T09:10','single'),now);assert.deepEqual(minutes(s),[10,10,10]);
  const f=form(s,1,'2026-11-30T09:10'),preview=previewTaskCorrection(s,f,now);
  assert.deepEqual(preview.linkedChanges.map(c=>[c.n,c.beforeMs/60000,c.afterMs/60000]),[[2,10,30]]);
  assert.equal(preview.linkedChanges[0].beforeStart,iso('2026-11-30T09:30'));assert.equal(preview.linkedChanges[0].afterStart,iso('2026-11-30T09:10'));
  saveTaskCorrection(s,'manager',f,now);assert.deepEqual(minutes(s),[10,30,10]);
  const source=s.units[0].timeCorrections.at(-1),target=s.units[1].timeCorrections[0];
  assert.equal(source.scope,'next');assert.equal(target.kind,'linkedStart');assert.equal(target.operationId,source.id);
  assert.equal(target.sourceN,1);assert.equal(target.reason,source.reason);assert.equal(target.by,'manager');assert.equal(target.at,now);
  assert.equal(s.units[1].revision,1);assert.equal(s.units[2].revision,0);assert.equal(s.units[2].timeCorrections,undefined);
  assert.deepEqual(s.units.map(u=>u.history),original);assert.deepEqual(minutes(JSON.parse(JSON.stringify(s))),[10,30,10]);
});

test('changing back to single and restoring append reversals without removing earlier audits',()=>{
  const s=state();saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T09:10'),now);
  const original=structuredClone(s.units[1].timeCorrections[0]);
  const preview=previewTaskCorrection(s,form(s,1,'2026-11-30T09:10','single'),now);assert.equal(preview.linkedChanges[0].afterMs,600000);
  saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T09:10','single'),now);assert.deepEqual(minutes(s),[10,10,10]);
  assert.deepEqual(s.units[1].timeCorrections[0],original);assert.equal(s.units[1].timeCorrections.length,2);
  saveTaskCorrection(s,'manager',form(s,1,'','single','restore'),now);assert.deepEqual(minutes(s),[30,10,10]);
  saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T09:15'),now);assert.deepEqual(minutes(s),[15,25,10]);
  saveTaskCorrection(s,'manager',form(s,1,'','single','restore'),now);assert.deepEqual(minutes(s),[30,10,10]);
  assert.equal(s.units[1].timeCorrections.at(-1).beforeMs,25*60000);assert.equal(s.units[1].timeCorrections.at(-1).afterMs,10*60000);
});

test('an unsubmitted source can hand timing to the next task; late results never restart or duplicate its timer',()=>{
  const s=state([unit(1),unit(2),unit(3)]);saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T09:10'),now);
  let rows=taskRecords(s.units);assert.equal(rows[0].status,'active');assert.equal(rows[0].timingState,'awaitingResult');assert.equal(rows[1].timingState,'current');assert.equal(rows[2].timingState,'queued');
  assert.deepEqual(minutes(s,iso('2026-11-30T10:00')),[10,50,0]);
  const reminders=overdueTasks(rows,s.workCalendar,{enabled:true,minutes:30},Date.parse(iso('2026-11-30T10:00')));
  assert.deepEqual(reminders.map(r=>[r.n,r.reminderKind]),[[1,'result'],[2,'working']]);
  for(const [index,time] of [[1,'2026-11-30T10:00'],[0,'2026-11-30T10:10']]){s.units[index].history.push({kind:'complete',by:'zhou',from:'clean',at:iso(time)});s.units[index].owner='';s.units[index].stage='ready';}
  assert.deepEqual(minutes(s,iso('2026-11-30T10:20')),[10,50,20]);
  assert.equal(taskDay(taskRecords(s.units),'zhou','2026-11-30',zone,Date.parse(now),s.workCalendar).done.length,2);
});

test('a not-yet-submitted next device remains provisional and settles on the actual submission',()=>{
  const s=state([unit(1),unit(2),unit(3)]);saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T09:10'),now);
  assert.equal(s.units[0].timeCorrections[0].linkedChanges[0].provisional,true);
  s.units[2].history.push({kind:'complete',by:'zhou',from:'clean',at:iso('2026-11-30T09:40')});s.units[2].owner='';s.units[2].stage='ready';
  assert.deepEqual(minutes(s,iso('2026-11-30T09:50')),[10,10,30]);
  assert.equal(s.units[1].timeCorrections[0].afterMs,410*60000); // Snapshot at 17:00 is retained after subsequent submissions.
});

test('next-device claims and independent end corrections bound the linked start',()=>{
  const later=state([unit(1,'2026-11-30T09:30'),unit(2,'2026-11-30T09:40','zhou','2026-11-30T09:20')]);
  assert.throws(()=>saveTaskCorrection(later,'manager',form(later,1,'2026-11-30T09:10'),now),/领取时间/);
  const s=state();saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T09:10'),now);saveTaskCorrection(s,'manager',form(s,2,'2026-11-30T09:20','single'),now);
  const before=structuredClone(s);
  assert.throws(()=>saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T09:25'),now),/下一台的结束时间/);
  assert.throws(()=>saveTaskCorrection(s,'manager',form(s,1,'','single','restore'),now),/下一台已有结束时间修正/);assert.deepEqual(s,before);
});

test('dependent downstream links cannot be silently rewritten when restoring an earlier boundary',()=>{
  const s=state();saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T09:10'),now);saveTaskCorrection(s,'manager',form(s,2,'2026-11-30T09:20'),now);
  assert.deepEqual(minutes(s),[10,10,30]);const before=structuredClone(s);
  assert.throws(()=>saveTaskCorrection(s,'manager',form(s,1,'','single','restore'),now),/更后面|下一台已有/);assert.deepEqual(s,before);
  saveTaskCorrection(s,'manager',form(s,2,'','single','restore'),now);saveTaskCorrection(s,'manager',form(s,1,'','single','restore'),now);assert.deepEqual(minutes(s),[30,10,10]);
});

test('the next simultaneous batch is previewed and audited per device; a shared source cannot be linked separately',()=>{
  const s=state([unit(1,'2026-11-30T09:30'),unit(2,'2026-11-30T09:40'),unit(3,'2026-11-30T09:40'),unit(4,'2026-11-30T09:50','gu')]);
  const preview=previewTaskCorrection(s,form(s,1,'2026-11-30T09:10'),now);assert.equal(preview.linkedChanges.length,2);
  saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T09:10'),now);assert.deepEqual(minutes(s),[10,15,15,50]);assert.equal(s.units[2].timeCorrections.length,1);assert.equal(s.units[3].timeCorrections,undefined);
  assert.throws(()=>saveTaskCorrection(s,'manager',form(s,2,'2026-11-30T09:20'),now),/分摊/);
});

test('linked intervals still deduct weekends and breaks; completions retain their real submission dates',()=>{
  const s=state([unit(1,'2026-11-30T09:30','zhou','2026-11-27T16:30'),unit(2,'2026-11-30T10:00','zhou','2026-11-27T16:30')]);
  saveTaskCorrection(s,'manager',form(s,1,'2026-11-27T17:00'),now);assert.deepEqual(minutes(s),[30,60]);
  assert.equal(taskDay(taskRecords(s.units),'zhou','2026-11-27',zone,Date.parse(now),s.workCalendar).done.length,0);
  assert.equal(taskDay(taskRecords(s.units),'zhou','2026-11-30',zone,Date.parse(now),s.workCalendar).done.length,2);
});

test('a task with earlier carried time can link its final handoff without changing the intervening task',()=>{
  const s=state([unit(1,'2026-11-30T09:50'),unit(2,'2026-11-30T09:30','zhou','2026-11-30T09:20'),unit(3,'2026-11-30T10:00')]);
  assert.deepEqual(minutes(s),[40,10,10]);assert.equal(taskRecords(s.units)[0].timingSpans.length,2);
  const preview=previewTaskCorrection(s,form(s,1,'2026-11-30T09:40'),now);assert.deepEqual(preview.linkedChanges.map(c=>c.n),[3]);
  saveTaskCorrection(s,'manager',form(s,1,'2026-11-30T09:40'),now);assert.deepEqual(minutes(s),[30,10,20]);assert.equal(s.units[1].timeCorrections,undefined);
});

test('permissions, missing reasons, no next task and stale parallel saves cannot partially change either device',async()=>{
  const s=state(),snapshot=structuredClone(s),f=form(s,1,'2026-11-30T09:10');
  assert.throws(()=>saveTaskCorrection(s,'zhou',f,now));assert.throws(()=>saveTaskCorrection(s,'manager',{...f,reason:' '},now));assert.deepEqual(s,snapshot);
  const last=taskRecords(s.units).at(-1);assert.match(taskLinkContext(taskRecords(s.units),last).error,/没有/);assert.throws(()=>saveTaskCorrection(s,'manager',form(s,3,'2026-11-30T09:45'),now),/没有/);
  const db=await connect(false);await db.update('demo',x=>Object.assign(x,s));
  const results=await Promise.allSettled([1,2].map(()=>db.update('demo',x=>saveTaskCorrection(x,'manager',f,now))));assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const saved=await db.read('demo');assert.equal(saved.units[0].timeCorrections.length,1);assert.equal(saved.units[1].timeCorrections.length,1);assert.deepEqual(minutes(saved),[10,30,10]);
});
