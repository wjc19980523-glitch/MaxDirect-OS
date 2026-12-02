import {check,requireBoss,localInput,id} from './model.mjs';
import {taskRecords,taskWorkingMilliseconds} from './task-hours.mjs';

export function correctionLocalTime(value,zone){
  return value?localInput(value,zone)+':'+String(new Date(value).getUTCSeconds()).padStart(2,'0'):'';
}

const localTimePattern=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:[0-5]\d)?$/;
export function correctionTimeChoices(value,zone){
  if(typeof value!=='string'||!localTimePattern.test(value))return [];
  const minute=value.slice(0,16),guess=Date.parse(minute+'Z');if(!Number.isFinite(guess))return [];
  const offsets=new Set();
  for(const h of [-36,-12,0,12,36]){const at=guess+h*3600000;offsets.add(Date.parse(localInput(at,zone)+'Z')-at);}
  return [...offsets].map(offset=>guess-offset+Number(value.slice(17)||0)*1000)
    .filter(at=>localInput(at,zone)===minute).sort((a,b)=>a-b).map(at=>new Date(at).toISOString());
}

export function correctionOccurrence(value,zone,instant){
  if(!instant)return null;
  const index=correctionTimeChoices(value,zone).findIndex(at=>Math.floor(Date.parse(at)/1000)===Math.floor(Date.parse(instant)/1000));
  return index<0?null:index;
}

export function taskLinkContext(records,record){
  if(!record)return {next:[],error:'任务记录不存在|Task record is missing'};
  let next=records.filter(r=>r.by===record.by&&r.id!==record.id&&r.timingSpans?.some(p=>p.afterTaskId===record.id));
  if(record.status==='active'&&!record.linkNext&&record.timingState==='current')next=records.filter(r=>r.by===record.by&&r.timingState==='queued').sort((a,b)=>a.queuePosition-b.queuePosition).slice(0,1);
  const error=!['active','complete'].includes(record.status)?'退回任务只能修正本台|Released tasks can only be corrected individually':
    !record.timingSpans?.length||record.sharedTiming?'本台工时涉及批量分摊，暂不能单独联动下一台|This task has shared timing; use an individual correction':
    !next.length?'没有可接续的下一台设备，可选择仅修正本台|There is no next task to adjust; use an individual correction':'';
  return {next,error};
}

const timingShape=r=>JSON.stringify([r.adjustedEnd||null,r.activeStart,r.timingState,r.timingSpans?.map(p=>[p.start,p.end,p.share])]);

export function previewTaskCorrection(state,form,at){
  const unit=state.units.find(u=>u.n===form.n);
  check(unit&&unit.revision===form.revision,'设备任务已变更，请返回员工详情后重新打开','Task changed. Return to employee details and reopen');
  const records=taskRecords(state.units),record=records.find(r=>r.id===form.taskId);
  check(record?.n===unit.n,'设备与任务记录不匹配，请重新打开','Device and task do not match. Reopen the form');
  check(record?.start&&['active','complete','released'].includes(record.status),'这条任务缺少可修正的完整领取记录','This task has no complete claim record to correct');
  check(!form.timingToken||form.timingToken===record.timingToken,'员工的提交顺序或计时已变更，请返回列表重新打开','Employee timing changed. Return to the list and reopen');
  check(form.zone===state.zone,'现场时区已变更，请重新打开修正窗口','Site time zone changed. Reopen this form');
  check(['set','restore'].includes(form.mode),'请选择修正方式','Select a correction action');
  const scope=form.mode==='restore'?'single':form.scope||'single';
  check(['single','next'].includes(scope),'请选择修正范围','Select a correction scope');
  const now=Date.parse(at),start=Date.parse(record.timingStart||record.start);
  let end=null;
  if(form.mode==='set'){
    check(record.timingStart,'此设备还在排队，尚无可修正的工时','This device is queued and has no task time to correct');
    check(typeof form.end==='string'&&localTimePattern.test(form.end),'请填写实际结束日期和时间','Enter the actual end date and time');
    const choices=correctionTimeChoices(form.end,form.zone),preferred=record.adjustedEnd||record.end;
    check(choices.length,'该现场时间不存在或日期无效','This local time does not exist or the date is invalid');
    const preferredIndex=correctionOccurrence(form.end,form.zone,preferred);
    const occurrence=form.endOccurrence??(choices.length===1?0:preferredIndex);
    check(Number.isInteger(occurrence)&&occurrence>=0&&occurrence<choices.length,'该时间在夏令时切换时出现两次，请选择对应时刻','This local time occurs twice at the daylight-saving change. Select the occurrence');
    let instant=preferredIndex===occurrence?Date.parse(preferred):Date.parse(choices[occurrence]);
    // The editor has second precision; allow a zero-duration correction at the
    // original claim second without losing its stored millisecond timestamp.
    if(Math.floor(instant/1000)===Math.floor(start/1000))instant=Math.max(instant,start);
    check(instant>=start,'实际结束时间不能早于本台计时开始','Actual end cannot precede this task’s timing start');
    check(instant<=now,'实际结束时间不能晚于当前时间','Actual end cannot be in the future');
    check(!record.end||instant<=Date.parse(record.end),'实际结束时间不能晚于原始提交或退回时间','Actual end cannot be later than the original submission or release');
    end=new Date(instant).toISOString();
  }else check(record.adjustedEnd,'此任务当前没有需要恢复的工时修正','This task has no active correction to restore');
  const context=taskLinkContext(records,record);
  if(scope==='next'){
    if(context.error)throw Error(context.error);
    for(const next of context.next){
      check(Date.parse(end)>=Date.parse(next.start),'下一台尚未领取，联动起点不能早于它的领取时间','The next task cannot start before it was claimed');
      const cutoff=next.adjustedEnd||next.end;
      check(!cutoff||Date.parse(end)<=Date.parse(cutoff),'联动起点晚于下一台的结束时间，请先核对下一台修正','The new start is after the next task’s end; review its correction first');
    }
  }
  const proposed={id:'preview',kind:'end',taskId:record.id,mode:form.mode,end,scope,originalStatus:record.status,timingSpans:record.timingSpans};
  const afterRecords=taskRecords(state.units.map(u=>u.n===unit.n?{...u,timeCorrections:[...(u.timeCorrections||[]),proposed]}:u));
  const afterMap=new Map(afterRecords.map(r=>[r.id,r])),afterRecord=afterMap.get(record.id),allowed=new Set(context.next.map(r=>r.id));
  const linkedChanges=[];
  for(const before of records.filter(r=>r.by===record.by&&r.id!==record.id)){
    const after=afterMap.get(before.id);
    if(timingShape(before)===timingShape(after))continue;
    check(allowed.has(before.id),'此操作会牵动更后面的任务，请先核对或恢复后续联动修正','This would change later tasks; review or restore downstream linked corrections first');
    check(!after.adjustedEnd||!after.timingStart||Date.parse(after.adjustedEnd)>=Date.parse(after.timingStart),'下一台已有结束时间修正，恢复起点会超过结束时间，请先核对下一台','The next task has a corrected end before the restored start; review that task first');
    linkedChanges.push({n:before.n,taskId:before.id,employeeId:before.by,stage:before.from,
      beforeStart:before.timingStart,afterStart:after.timingStart,
      beforeMs:taskWorkingMilliseconds(before,now,state.workCalendar),afterMs:taskWorkingMilliseconds(after,now,state.workCalendar),
      beforeState:before.timingState,afterState:after.timingState,provisional:before.status==='active'});
  }
  const beforeMs=taskWorkingMilliseconds(record,now,state.workCalendar),afterMs=taskWorkingMilliseconds(afterRecord,now,state.workCalendar);
  return {unit,record,afterRecord,end,scope,beforeMs,afterMs,linkedChanges,next:context.next};
}

export function saveTaskCorrection(state,actor,form,at){
  requireBoss(actor);
  const reason=String(form.reason||'').trim();
  check(reason,'请填写修改原因','Enter a correction reason');
  const prepared=previewTaskCorrection(state,form,at),{unit,record,afterRecord,end,scope,beforeMs,afterMs,linkedChanges}=prepared;
  check(form.mode!=='set'||end!==record.adjustedEnd||(scope==='next')!==Boolean(record.linkNext),'结束时间和修正范围与当前修正相同','The end time and correction scope are unchanged');
  const correction={id:id(),kind:'end',taskId:record.id,mode:form.mode,end,scope,reason,by:actor,at,zone:form.zone,
    originalStart:record.start,originalEnd:record.end,originalStatus:record.status,
    beforeEnd:record.adjustedEnd||record.end||null,afterEnd:end||record.end||null,
    beforeMs,afterMs,beforeStart:record.timingStart,afterStart:afterRecord.timingStart,
    timingStart:record.timingStart,timingSpans:record.timingSpans,linkedChanges,calendarRevision:state.workCalendar?.revision||0};
  const touched=new Set([unit]);
  (unit.timeCorrections ||= []).push(correction);
  for(const change of linkedChanges){
    const target=state.units.find(u=>u.n===change.n);
    (target.timeCorrections ||= []).push({id:id(),kind:'linkedStart',operationId:correction.id,sourceN:unit.n,sourceTaskId:record.id,
      ...change,reason,by:actor,at,zone:form.zone,calendarRevision:state.workCalendar?.revision||0});
    touched.add(target);
  }
  for(const target of touched)target.revision++;
  return correction;
}
