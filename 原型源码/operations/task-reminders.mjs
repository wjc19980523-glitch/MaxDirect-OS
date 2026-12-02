import {check,requireBoss} from './model.mjs';
import {activeWorkRule,countedMilliseconds} from './work-calendar.mjs';

export const reminderSettings=state=>state.taskReminders||{revision:0,enabled:false,minutes:240,changes:[]};

export function saveReminderSettings(state,actor,form,at){
  requireBoss(actor);
  const old=reminderSettings(state),minutes=Number(form.minutes);
  check(form.revision===old.revision,'提醒设置已被修改，请重新打开','Reminder settings changed. Reopen settings');
  check(typeof form.enabled==='boolean','请选择是否开启提醒','Choose whether reminders are enabled');
  check(Number.isSafeInteger(minutes)&&minutes>=1&&Number.isSafeInteger(minutes*60000),'提醒时长须为至少 1 分钟的整数','Reminder duration must be a whole number of at least 1 minute');
  check(!form.enabled||activeWorkRule(state.workCalendar,Date.parse(at)),'请先设置已生效的工作时间，再开启提醒','Configure an effective work schedule before enabling reminders');
  const settings={enabled:form.enabled,minutes};
  state.taskReminders={revision:old.revision+1,...settings,changes:[...(old.changes||[]),{at,by:actor,before:{enabled:old.enabled,minutes:old.minutes},after:settings}]};
}

// This measures how long a result has been outstanding, not corrected labour.
// A manual time cap must not hide a device whose result is still unsubmitted.
export function overdueTasks(records,calendar,settings,now){
  if(!settings?.enabled||!activeWorkRule(calendar,Number(now)))return [];
  const threshold=Number(settings.minutes)*60000;
  if(!Number.isFinite(threshold)||threshold<=0)return [];
  return records.filter(r=>r.status==='active'&&!r.end&&['current','awaitingResult'].includes(r.timingState)).flatMap(record=>{
    const start=Date.parse(record.timingState==='current'&&record.adjustedEnd&&record.timingStart?record.timingStart:record.activeStart);
    if(!Number.isFinite(start)||start>now)return [];
    // Unlike legacy payroll totals, reminders never count time before the first
    // saved schedule: those historical working hours cannot be inferred.
    const waitingMs=countedMilliseconds([[start,Number(now)]],calendar,record.by,{scheduledOnly:true});
    return waitingMs>=threshold?[{...record,waitingMs,overdueMs:waitingMs-threshold,reminderKind:record.timingState==='awaitingResult'?'result':'working'}]:[];
  }).sort((a,b)=>b.waitingMs-a.waitingMs||a.n-b.n);
}
