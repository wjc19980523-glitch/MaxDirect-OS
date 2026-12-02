import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState,fromLocal} from './model.mjs';
import {calendarDraft,saveWorkCalendar,countedMilliseconds} from './work-calendar.mjs';
import {taskRecords,taskWorkingMilliseconds} from './task-hours.mjs';
import {saveTaskCorrection} from './task-corrections.mjs';
import {reminderSettings,saveReminderSettings,overdueTasks} from './task-reminders.mjs';

const zone='Australia/Sydney',iso=t=>fromLocal(t,zone),ms=t=>Date.parse(iso(t)),saved=iso('2026-11-30T17:00');
function state(rule={},exceptions=[]){
  const s=emptyState();
  saveWorkCalendar(s,'manager',{revision:0,rule:{...calendarDraft(zone,'2026-11-01'),...rule},exceptions},saved);
  saveReminderSettings(s,'manager',{revision:0,enabled:true,minutes:60},saved);return s;
}
function unit(n,start,by='zhou',from='clean'){
  return {n,stage:from,owner:by,revision:0,history:[{kind:'claim',by,from,at:iso(start)}]};
}
const due=(s,now)=>overdueTasks(taskRecords(s.units),s.workCalendar,reminderSettings(s),ms(now));

test('reminders count scheduled minutes, freeze over lunch and trigger at the exact threshold',()=>{
  const s=state();s.units=[unit(1,'2026-11-30T11:30')];
  for(const t of ['2026-11-30T12:00','2026-11-30T12:59','2026-11-30T13:29'])assert.equal(due(s,t).length,0);
  const at=due(s,'2026-11-30T13:30');assert.equal(at.length,1);assert.equal(at[0].waitingMs,3600000);assert.equal(at[0].overdueMs,0);
  assert.equal(due(s,'2026-11-30T14:00')[0].overdueMs,1800000);
});

test('overnight, weekend and whole-day leave do not cause premature reminders',()=>{
  const s=state({},[{date:'2026-11-30',employeeId:'zhou',working:false,note:'Leave'}]);s.units=[unit(1,'2026-11-27T16:30')];
  for(const t of ['2026-11-27T23:00','2026-11-29T17:00','2026-11-30T17:00','2026-12-01T09:29'])assert.equal(due(s,t).length,0);
  assert.equal(due(s,'2026-12-01T09:30')[0].waitingMs,3600000);
});

test('employee exceptions override a holiday and scheduled overnight shifts still count',()=>{
  const s=state({},[{date:'2026-11-30',employeeId:'',working:false},{date:'2026-11-30',employeeId:'zhou',working:true,start:'10:00',end:'12:00',lunchEnabled:false}]);
  s.units=[unit(1,'2026-11-30T09:00'),unit(2,'2026-11-30T09:00','gu')];
  assert.deepEqual(due(s,'2026-11-30T11:00').map(r=>r.n),[1]);
  const night=state({start:'22:00',end:'06:00',lunchStart:'01:00',lunchEnd:'02:00'});night.units=[unit(1,'2026-11-30T23:30')];
  assert.equal(due(night,'2026-12-01T02:00')[0].waitingMs,1.5*3600000);
});

test('only the employee current segment is reminded; completed, released, queued and mismatched tasks are excluded',()=>{
  const s=state();s.units=[unit(1,'2026-11-30T09:00'),unit(2,'2026-11-30T10:00'),unit(3,'2026-11-30T11:45'),unit(4,'2026-11-30T09:00'),unit(5,'2026-11-30T09:00')];
  s.units[3].history.push({kind:'complete',by:'zhou',from:'clean',at:iso('2026-11-30T09:30')});s.units[3].owner='';s.units[4].owner='gu';
  assert.deepEqual(due(s,'2026-11-30T12:00').map(r=>r.n),[1]);
  s.units[0].history.push({kind:'release',by:'manager',from:'clean',at:iso('2026-11-30T12:00')});s.units[0].owner='';
  assert.deepEqual(due(s,'2026-11-30T12:00').map(r=>r.n),[]);
  // A new claim starts a fresh reminder clock rather than inheriting past waits.
  s.units[0].history.push({kind:'claim',by:'zhou',from:'clean',at:iso('2026-11-30T12:00')});s.units[0].owner='zhou';
  assert.deepEqual(due(s,'2026-11-30T13:10').map(r=>r.n),[]);
  assert.deepEqual(due(s,'2026-11-30T14:00').map(r=>r.n),[2]);
});

test('time correction caps labour but a pending result remains overdue until submitted',()=>{
  const s=state();s.units=[unit(1,'2026-11-30T09:00')];
  saveTaskCorrection(s,'manager',{n:1,taskId:'1-0',revision:0,zone,mode:'set',end:'2026-11-30T09:15',reason:'Forgot result'},saved);
  assert.equal(taskWorkingMilliseconds(taskRecords(s.units)[0],ms('2026-11-30T17:00'),s.workCalendar),900000);
  assert.equal(due(s,'2026-11-30T17:00')[0].waitingMs,7*3600000);
  s.units[0].history.push({kind:'complete',by:'zhou',from:'clean',at:saved});s.units[0].owner='';
  assert.equal(due(s,'2026-11-30T17:00').length,0);
});

test('unconfigured and pre-schedule time never counts toward reminders; legacy payroll stays intact',()=>{
  const s=emptyState();s.units=[unit(1,'2026-11-27T09:00')];
  assert.equal(reminderSettings(s).enabled,false);
  assert.equal(overdueTasks(taskRecords(s.units),s.workCalendar,{enabled:true,minutes:1},ms('2026-11-30T17:00')).length,0);
  assert.throws(()=>saveReminderSettings(s,'manager',{revision:0,enabled:true,minutes:60},saved),/生效/);
  const future=state({effectiveFrom:'2026-11-30'});future.units=s.units;
  assert.equal(due(future,'2026-11-29T17:00').length,0);
  assert.equal(due(future,'2026-11-30T09:59').length,0);
  assert.equal(due(future,'2026-11-30T10:00')[0].waitingMs,3600000);
  const range=[[ms('2026-11-27T09:00'),ms('2026-11-27T10:00')]];
  assert.equal(countedMilliseconds(range,future.workCalendar,'zhou'),3600000);
  assert.equal(countedMilliseconds(range,future.workCalendar,'zhou',{scheduledOnly:true}),0);
});

test('boss settings validate, retain audit history, reject stale saves and persist across reloads',()=>{
  const s=state();s.units=[unit(1,'2026-11-30T09:00')];const before=JSON.stringify(s);
  for(const minutes of ['',0,-1,1.5,'abc',Infinity,Number.MAX_SAFE_INTEGER])assert.throws(()=>saveReminderSettings(s,'manager',{revision:1,enabled:true,minutes},saved),/整数/);
  assert.throws(()=>saveReminderSettings(s,'zhou',{revision:1,enabled:true,minutes:120},saved));
  assert.throws(()=>saveReminderSettings(s,'manager',{revision:0,enabled:true,minutes:120},saved),/重新打开/);
  assert.equal(JSON.stringify(s),before);
  saveReminderSettings(s,'manager',{revision:1,enabled:true,minutes:'240'},saved);
  assert.equal(due(s,'2026-11-30T12:00').length,0);
  assert.equal(due(JSON.parse(JSON.stringify(s)),'2026-11-30T14:00').length,1);
  saveReminderSettings(s,'manager',{revision:2,enabled:false,minutes:240},saved);
  assert.equal(due(s,'2026-12-01T17:00').length,0);
  assert.equal(s.taskReminders.changes.length,3);assert.equal(s.taskReminders.changes[1].before.minutes,60);assert.equal(s.taskReminders.changes[1].after.minutes,240);
});
