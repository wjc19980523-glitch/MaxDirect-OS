import {dayBounds,roleStages} from './model.mjs';
import {countedMilliseconds} from './work-calendar.mjs';
import {assignSerialTiming} from './serial-timing.mjs';

const timedStages=new Set(Object.values(roleStages).flat());

export const taskRecordId=(n,historyIndex)=>n+'-'+historyIndex;

// Match each claim with its own completion or release, including repeated visits.
export function taskRecords(units){
  const records=[];
  for(const u of units){
    const firstRecord=records.length;
    let active=null;
    const history=Array.isArray(u.history)?u.history:[];
    for(const [index,h] of history.entries()){
      if(!h||typeof h!=='object')continue;
      if(h.kind==='claim'){
        if(active){active.end=h.at;active.status='released';}
        active=timedStages.has(h.from)?{id:taskRecordId(u.n,index),n:u.n,by:h.by,from:h.from,start:h.at,end:null,status:'active'}:null;
        if(active)records.push(active);
      }else if(['complete','release','legacy','receive','sale'].includes(h.kind)){
        const matched=active&&h.from===active.from&&(h.kind==='release'||h.by===active.by);
        if(active){active.end=h.at;active.status=matched&&h.kind==='complete'?'complete':'released';}
        if(h.kind==='complete'&&timedStages.has(h.from)){
          if(matched)Object.assign(active,{event:h});
          else records.push({id:taskRecordId(u.n,index),n:u.n,by:h.by,from:h.from,start:null,end:h.at,status:'complete',event:h});
        }
        active=null;
      }
    }
    if(active&&(u.owner!==active.by||u.stage!==active.from)){
      active.status='unknown';
    }
    const edits=new Map();
    for(const correction of u.timeCorrections||[]){
      if(!edits.has(correction.taskId))edits.set(correction.taskId,[]);
      edits.get(correction.taskId).push(correction);
    }
    for(let i=firstRecord;i<records.length;i++){
      const corrections=edits.get(records[i].id);if(!corrections)continue;
      const latest=corrections.findLast(c=>c.kind!=='linkedStart');
      Object.assign(records[i],{corrections,adjustedEnd:latest?.mode==='set'?latest.end:null,
        adjustedStart:latest?.mode==='set'?(latest.timingStart||latest.timingSpans?.[0]?.start||null):null,
        linkNext:latest?.mode==='set'&&latest.scope==='next',
        linkPredecessors:[...new Set((latest?.timingSpans||[]).map(p=>p.afterTaskId).filter(Boolean))],
        correctionRevision:corrections.at(-1).id});
    }
  }
  return assignSerialTiming(records);
}

export function taskMilliseconds(record,now){
  if(!record.start)return null;
  const end=record.end?Date.parse(record.end):record.status==='active'?Number(now):NaN;
  const duration=end-Date.parse(record.start);
  if(record.status==='active'&&Number.isFinite(duration))return Math.max(0,duration);
  return Number.isFinite(duration)&&duration>=0?duration:null;
}

export function taskWorkingMilliseconds(record,now,calendar){
  if(!record.start)return null;
  const intervals=taskIntervals(record,now);if(intervals===null)return null;
  return intervals.reduce((sum,p)=>sum+countedMilliseconds([[p.start,p.end]],calendar,record.by)*p.share,0);
}

export function taskIntervals(record,now){
  const start=Date.parse(record.start),end=taskTimingEnd(record,now);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<start)return null;
  if(!record.timingSpans)return [{start,end,share:1}];
  return record.timingSpans.map(p=>({start:Date.parse(p.start),end:Math.min(p.end?Date.parse(p.end):Number(now),end),share:p.share}))
    .filter(p=>p.end>p.start);
}

export function taskTimingEnd(record,now){
  return record.adjustedEnd?Date.parse(record.adjustedEnd):record.end?Date.parse(record.end):record.status==='active'?Math.max(Date.parse(record.start),Number(now)):NaN;
}

const validDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
  Number.isFinite(Date.parse(value+'T00:00Z'))&&new Date(value+'T00:00Z').toISOString().slice(0,10)===value;

// Calendar arithmetic is independent of the browser's zone. Weeks start Monday.
export function periodRange(mode,anchor,last=anchor){
  if(!validDay(anchor))return null;
  if(mode==='custom')return validDay(last)&&last>=anchor?{start:anchor,end:last}:null;
  if(mode==='day')return {start:anchor,end:anchor};
  const date=new Date(anchor+'T00:00Z');
  if(mode==='week'){
    date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);
    const start=date.toISOString().slice(0,10);
    date.setUTCDate(date.getUTCDate()+6);
    return {start,end:date.toISOString().slice(0,10)};
  }
  if(mode==='month'){
    date.setUTCMonth(date.getUTCMonth()+1,0);
    return {start:anchor.slice(0,7)+'-01',end:date.toISOString().slice(0,10)};
  }
  return null;
}

// Serial segments (including shares for batch submissions) cannot double count.
// Completed operations belong to the range containing their submission time.
export function taskRange(records,who,first,last,zone,now,calendar){
  const range=periodRange('custom',first,last);
  const begin=range?dayBounds(range.start,zone)[0]:NaN;
  const finish=range?dayBounds(range.end,zone)[1]:NaN;
  const rows=[],done=[],completedRows=[];let milliseconds=0;
  for(const record of records){
    if(record.by!==who)continue;
    const start=record.start?Date.parse(record.start):NaN;
    const end=taskTimingEnd(record,now),submittedAt=Date.parse(record.end);
    const completedInRange=record.status==='complete'&&submittedAt>=begin&&submittedAt<finish;
    const claimedInRange=start>=begin&&start<finish;
    const intervals=taskIntervals(record,now)||[];
    const overlap=intervals.some(p=>p.start<finish&&p.end>begin);
    if(completedInRange){done.push({...record.event,n:record.n});completedRows.push(record);}
    const openInRange=record.status==='active'&&Number.isFinite(start)&&start<finish&&Number(now)>begin;
    if(overlap||completedInRange||claimedInRange||openInRange)rows.push(record);
    for(const p of intervals)milliseconds+=countedMilliseconds([[Math.max(begin,p.start),Math.min(finish,p.end)]],calendar,who)*p.share;
  }
  const hours=milliseconds/3600000;
  const latestFirst=(a,b)=>(b.start||b.end).localeCompare(a.start||a.end);
  return {hours,done,completedRows:completedRows.sort(latestFirst),rows:rows.sort(latestFirst),
    rework:done.filter(h=>h.rework).length,rate:hours?(done.length/hours).toFixed(1):'—',
    pending:rows.filter(r=>r.status==='active').length,
    missing:rows.filter(r=>r.status==='complete'&&taskMilliseconds(r,now)===null).length};
}

export function taskDay(records,who,day,zone,now,calendar){
  return taskRange(records,who,day,day,zone,now,calendar);
}
