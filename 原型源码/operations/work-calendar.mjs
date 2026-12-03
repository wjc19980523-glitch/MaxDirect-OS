import {check,requireBoss,localInput,siteDay} from './model.mjs';

export const emptyWorkCalendar=()=>({revision:0,periods:[],exceptions:[],changes:[]});
export const calendarDraft=(zone,date)=>({effectiveFrom:date,zone,weekdays:[1,2,3,4,5],start:'09:00',end:'17:00',lunchEnabled:true,lunchStart:'12:00',lunchEnd:'13:00'});
export const validCalendarDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00Z'))&&new Date(d+'T00:00Z').toISOString().slice(0,10)===d;
const minute=t=>typeof t==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(t)?Number(t.slice(0,2))*60+Number(t.slice(3)):NaN;
const plusDay=(day,n=1)=>new Date(Date.parse(day+'T00:00Z')+n*86400000).toISOString().slice(0,10);

function hoursFor(rule){
  const a=minute(rule.start);let b=minute(rule.end);
  check(Number.isFinite(a)&&Number.isFinite(b)&&a!==b,'请填写不同的上下班时间','Enter distinct valid start and end times');
  if(b<a)b+=1440;
  if(!rule.lunchEnabled)return [[a,b]];
  let c=minute(rule.lunchStart),d=minute(rule.lunchEnd);
  check(Number.isFinite(c)&&Number.isFinite(d)&&c!==d,'请填写有效的午休起止时间','Enter valid break times');
  if(c<a)c+=1440;if(d<=c%1440)d+=1440;else if(c>=1440)d+=1440;
  check(c>=a&&d<=b&&c<d&&d-c<b-a,'午休必须在上下班时间内，且不能占满整个班次','Break must fit inside the shift and leave working time');
  return [[a,c],[d,b]];
}

function cleanHours(input){
  const value={start:input.start,end:input.end,lunchEnabled:input.lunchEnabled===true,lunchStart:input.lunchStart||'',lunchEnd:input.lunchEnd||''};
  hoursFor(value);return value;
}

export function saveWorkCalendar(state,actor,form,at){
  requireBoss(actor);
  const old=state.workCalendar||emptyWorkCalendar(),r=form.rule;
  check(form.revision===old.revision,'工作时间已被修改，请重新打开设置','Work schedule changed. Reopen settings');
  check(r&&validCalendarDate(r.effectiveFrom),'请选择有效的生效日期','Choose a valid effective date');
  check(Array.isArray(r.weekdays)&&r.weekdays.length>0&&r.weekdays.every(d=>Number.isInteger(d)&&d>=0&&d<=6)&&new Set(r.weekdays).size===r.weekdays.length,'请至少选择一个工作日','Choose at least one valid workday');
  try{new Intl.DateTimeFormat('en',{timeZone:r.zone}).format();}catch{throw Error('请选择有效的工作时区|Choose a valid work time zone');}
  check(typeof r.zone==='string'&&r.zone,'请选择工作时区','Choose a work time zone');
  const rule={effectiveFrom:r.effectiveFrom,zone:r.zone,weekdays:[...r.weekdays].sort(),...cleanHours(r),updatedAt:at,updatedBy:actor};
  const periods=old.periods.filter(p=>p.effectiveFrom!==rule.effectiveFrom).concat(rule).sort((a,b)=>a.effectiveFrom.localeCompare(b.effectiveFrom));
  const keys=new Set();
  const exceptions=(form.exceptions||[]).map(e=>{
    check(validCalendarDate(e.date)&&e.date>=periods[0].effectiveFrom,'例外日期不能早于首条工作时间规则的生效日期','Exception must be on or after the first schedule starts');
    const who=e.employeeId||'',key=e.date+'|'+who;
    check(!who||state.employees.some(p=>p.id===who),'例外设置中的员工不存在','Employee in schedule exception does not exist');
    check(!keys.has(key),'同一天同一员工或全员的例外设置不能重复','Duplicate date and employee scope in exceptions');keys.add(key);
    return {date:e.date,employeeId:who,working:e.working===true,...(e.working?cleanHours(e):{}),note:String(e.note||'').trim()};
  }).sort((a,b)=>a.date.localeCompare(b.date)||a.employeeId.localeCompare(b.employeeId));
  state.workCalendar={revision:old.revision+1,periods,exceptions,changes:[...(old.changes||[]),{at,by:actor,rule,exceptions}]};
}

export function syncScheduleZone(state,actor,oldZone,newZone,at){
  requireBoss(actor);
  const old=state.workCalendar;
  if(oldZone===newZone||!old?.periods.length)return;
  const day=siteDay(at,newZone),current=old.periods.findLast(r=>r.effectiveFrom<=day);
  const affected=old.periods.filter(r=>r.zone===oldZone&&(r.effectiveFrom>=day||r===current));
  if(!affected.length)return;
  const changed=affected.map(r=>({...r,effectiveFrom:r.effectiveFrom<day?day:r.effectiveFrom,zone:newZone,updatedAt:at,updatedBy:actor}));
  const dates=new Set(changed.map(r=>r.effectiveFrom));
  const periods=old.periods.filter(r=>!dates.has(r.effectiveFrom)).concat(changed).sort((a,b)=>a.effectiveFrom.localeCompare(b.effectiveFrom));
  state.workCalendar={...old,periods,revision:old.revision+1,changes:[...(old.changes||[]),{kind:'siteZone',at,by:actor,oldZone,newZone,rules:changed}]};
}

export function removeWorkRule(state,actor,effectiveFrom,revision,at){
  requireBoss(actor);
  const old=state.workCalendar;
  check(old?.revision===revision,'工作时间已被修改，请重新打开设置','Work schedule changed. Reopen settings');
  const rule=old.periods.find(r=>r.effectiveFrom===effectiveFrom);
  check(rule,'这条工作时间规则已不存在','This schedule rule no longer exists');
  const periods=old.periods.filter(r=>r!==rule);
  const first=periods[0]?.effectiveFrom;
  const exceptions=old.exceptions.filter(e=>first&&e.date>=first);
  const removedExceptions=old.exceptions.filter(e=>!first||e.date<first);
  state.workCalendar={revision:revision+1,periods,exceptions,changes:[...(old.changes||[]),{kind:'removeRule',at,by:actor,rule,removedExceptions}]};
}

// Resolve wall-clock boundaries including repeated/skipped DST times.
// A skipped boundary moves to the next existing minute; a repeated start/end
// uses the first/last occurrence, so actual elapsed time is preserved.
const wallCache=new Map();
function wallTime(day,minutes,zone,edge){
  const localDay=plusDay(day,Math.floor(minutes/1440)),m=minutes%1440;
  const target=localDay+'T'+String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
  const key=zone+'|'+target+'|'+edge;if(wallCache.has(key))return wallCache.get(key);
  const guess=Date.parse(target+'Z'),offsets=new Set();
  for(const h of [-36,-12,0,12,36]){const at=guess+h*3600000;offsets.add(Date.parse(localInput(at,zone)+'Z')-at);}
  for(let shift=0;shift<=180;shift++){
    const desired=new Date(guess+shift*60000).toISOString().slice(0,16);
    const candidates=[...offsets].map(o=>guess+shift*60000-o).filter(at=>localInput(at,zone)===desired).sort((a,b)=>a-b);
    if(candidates.length){const result=edge==='end'?candidates.at(-1):candidates[0];wallCache.set(key,result);return result;}
  }
  throw Error('无法解析工作时间，请核对时区|Cannot resolve scheduled time. Check the time zone');
}

export function mergeIntervals(intervals){
  const result=[];
  for(const [a,b] of intervals.filter(([a,b])=>Number.isFinite(a)&&Number.isFinite(b)&&b>a).sort((x,y)=>x[0]-y[0])){
    const last=result.at(-1);
    if(last&&a<=last[1])last[1]=Math.max(last[1],b);else result.push([a,b]);
  }
  return result;
}

const dayCache=new WeakMap();
function scheduledDay(calendar,rule,who,day){
  if(!dayCache.has(calendar))dayCache.set(calendar,new Map());
  const cache=dayCache.get(calendar),key=rule.effectiveFrom+'|'+who+'|'+day;
  if(cache.has(key))return cache.get(key);
  const exceptions=calendar.exceptions||[];
  const override=exceptions.find(e=>e.date===day&&e.employeeId===who)||exceptions.find(e=>e.date===day&&!e.employeeId);
  const works=override?override.working:rule.weekdays.includes(new Date(day+'T00:00Z').getUTCDay());
  const segments=works?hoursFor(override||rule):[];
  // Resolve both break boundaries against the first occurrence of a repeated hour.
  // The outer end of the shift still includes the second occurrence.
  const value=segments.flatMap(([a,b],i)=>b>a?[[wallTime(day,a,rule.zone,'start'),
    wallTime(day,b,rule.zone,i===segments.length-1?'end':'start')]]:[]);
  cache.set(key,value);return value;
}

export function workWindows(calendar,who,begin,finish,{scheduledOnly=false}={}){
  if(!Number.isFinite(begin)||!Number.isFinite(finish)||finish<=begin)return [];
  const periods=calendar?.periods||[];if(!periods.length)return scheduledOnly?[]:[[begin,finish]];
  const result=[];
  const first=wallTime(periods[0].effectiveFrom,0,periods[0].zone,'start');
  // Preserve legacy elapsed-time records before the first explicit effective date.
  if(!scheduledOnly&&begin<first)result.push([begin,Math.min(finish,first)]);
  for(const [i,rule] of periods.entries()){
    const next=periods[i+1],previousDay=plusDay(siteDay(begin,rule.zone),-1);
    const firstDay=previousDay>rule.effectiveFrom?previousDay:rule.effectiveFrom;
    const endDay=siteDay(finish-1,rule.zone),lastRuleDay=next?plusDay(next.effectiveFrom,-1):endDay;
    const lastDay=endDay<lastRuleDay?endDay:lastRuleDay;
    // Effective dates select the shift-start date. A shift already in progress
    // retains its whole original schedule across midnight and rule changes.
    for(let day=firstDay;day<=lastDay;day=plusDay(day)){
      for(const [x,y] of scheduledDay(calendar,rule,who,day))if(y>begin&&x<finish)result.push([Math.max(x,begin),Math.min(y,finish)]);
    }
  }
  return mergeIntervals(result);
}

export function countedMilliseconds(intervals,calendar,who,options){
  const tasks=mergeIntervals(intervals);if(!tasks.length)return 0;
  const windows=workWindows(calendar,who,tasks[0][0],tasks.at(-1)[1],options);
  let ms=0,i=0,j=0;
  while(i<tasks.length&&j<windows.length){
    const [a,b]=tasks[i],[x,y]=windows[j];ms+=Math.max(0,Math.min(b,y)-Math.max(a,x));
    if(b<y)i++;else j++;
  }
  return ms;
}

export function activeWorkRule(calendar,instant){
  return (calendar?.periods||[]).findLast(r=>wallTime(r.effectiveFrom,0,r.zone,'start')<=instant)||null;
}
