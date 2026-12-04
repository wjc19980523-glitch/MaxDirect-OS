import {moves,roleStages,workStages} from './model.mjs';
import {taskRecordId,taskRecords,taskWorkingMilliseconds} from './task-hours.mjs';

const timedStages=new Set(Object.values(roleStages).flat());
const terminal=stage=>stage==='ready'||stage==='scrap';
// Migrated receipts may carry only a local date. A date gives no measurable start time.
function timestamp(value){
  if(typeof value!=='string'||!/[T ]\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value))return null;
  const ms=Date.parse(value);
  return Number.isFinite(ms)?ms:null;
}
const duration=(start,end)=>start!==null&&end!==null&&end>=start?end-start:null;
const iso=ms=>ms===null?null:new Date(ms).toISOString();
function newStage(stage){
  const timed=timedStages.has(stage);
  return {stage,timed,visits:0,people:[],rounds:[]};
}

const total=(rows,field)=>rows.reduce((n,r)=>n+r[field],0);
const completeTotal=(rows,field)=>rows.some(r=>r[field]===null)?null:total(rows,field);
function summarizeStage(stage){
  const rounds=stage.rounds;
  stage.rework=rounds.filter(r=>r.rework).length;
  stage.people=[...new Set(rounds.flatMap(r=>r.segments.map(s=>s.by)).filter(Boolean))];
  stage.elapsedMs=completeTotal(rounds,'elapsedMs');
  stage.waitMs=completeTotal(rounds,'waitMs');
  stage.countedMs=stage.timed?completeTotal(rounds,'countedMs'):null;
  stage.knownWaitMs=total(rounds,'knownWaitMs');
  stage.knownCountedMs=total(rounds,'knownCountedMs');
  return stage;
}

function deviceRow(unit,receipt,records,calendar,now){
  // Keep original history indices, even for damaged histories. Task corrections refer to
  // claim event IDs and two different visits can begin at exactly the same timestamp.
  const history=Array.isArray(unit.history)?unit.history:[];
  const groups=new Map(),completed=new Set(),segmentsByTask=new Map();
  const receive=history.find(h=>h?.kind==='receive');
  const asOf=value=>{const t=timestamp(value);return t!==null&&t<=now?t:null;};
  const received=asOf(receive?.at)??asOf(receipt?.at);
  // An impossible sequence cannot establish a duration. Keep other independently timed spans usable.
  const invalidTimes=new Set();
  let previous=received,beforeReceipt=false;
  for(const h of history){
    if(!['receive','returnReceive','claim','release','complete','legacy','sale'].includes(h?.kind))continue;
    const t=timestamp(h.at);
    if(t===null)continue;
    if(t>now||previous!==null&&t<previous){invalidTimes.add(h);if(received!==null&&t<received)beforeReceipt=true;}
    else previous=t;
  }
  const eventTime=h=>invalidTimes.has(h)?null:asOf(h.at);
  let visit=null,ended=false,finished=null,uncertainHistory=invalidTimes.size>0;
  let cycleStart=received,previousCyclesMs=0,returned=false,lastSale=null;
  function group(stage){
    if(!groups.has(stage))groups.set(stage,newStage(stage));
    return groups.get(stage);
  }
  function enter(stage,start,known){
    if(!workStages.includes(stage)){visit=null;return;}
    const g=group(stage);
    const round={number:++g.visits,rework:completed.has(stage),enteredAt:iso(start),endedAt:null,
      status:'unknown',result:null,to:null,note:'',faults:[],other:'',elapsedMs:null,
      waitMs:known?0:null,knownWaitMs:0,countedMs:g.timed&&known?0:null,knownCountedMs:0,segments:[]};
    g.rounds.push(round);
    // null = released/unclaimed, undefined = the historical claim state is unknown.
    visit={group:g,round,start,last:start,owner:known?null:undefined,segment:null};
  }
  function advance(at,known=true){
    const r=visit.round,span=duration(visit.last,at);
    if(!known||span===null||visit.owner===undefined)r.waitMs=null;
    else if(visit.owner===null){r.knownWaitMs+=span;if(r.waitMs!==null)r.waitMs+=span;}
    visit.last=at;
  }
  function beginSegment(by,at,index){
    const segment={by:by||null,claimedAt:iso(at),endedAt:null,heldMs:null,countedMs:null,status:'unknown'};
    visit.round.segments.push(segment);
    visit.segment=segment;
    if(index!==undefined)segmentsByTask.set(taskRecordId(unit.n,index),{segment,round:visit.round});
  }
  function endSegment(at,status){
    const segment=visit.segment;
    if(!segment)return;
    segment.status=status;
    segment.endedAt=status==='active'?null:iso(at);
    segment.heldMs=duration(timestamp(segment.claimedAt),at);
    visit.segment=null;
  }
  function leave(at,status){
    const r=visit.round;
    r.elapsedMs=duration(visit.start,at);
    r.status=status;
    r.endedAt=status==='complete'||status==='legacy'?iso(at):null;
    endSegment(null,'unknown');
    visit=null;
  }
  function ensureStage(stage){
    if(visit?.group.stage===stage)return;
    uncertainHistory=true;
    if(visit){advance(null,false);leave(null,'unknown');}
    enter(stage,null,false);
  }
  // A confirmed receipt also establishes initial inspection for native units with a lost receive event.
  if(receive||received!==null)enter(receive?.to||'inspect',received,!invalidTimes.has(receive));
  else uncertainHistory=true;
  for(const [index,event] of history.entries()){
    if(event?.kind==='returnReceive'){
      // Only add time spent in the previous refurbishment cycle. A new receipt
      // starts a fresh inspection even if the same device was sold several times.
      const worked=duration(cycleStart,finished);
      previousCyclesMs=worked===null||previousCyclesMs===null?null:previousCyclesMs+worked;
      if(visit){advance(null,false);leave(null,'unknown');uncertainHistory=true;}
      cycleStart=eventTime(event);
      completed.clear();
      returned=true;ended=false;finished=null;lastSale=null;
      enter(event.to||'inspect',cycleStart,cycleStart!==null);
      continue;
    }
    if(event?.kind==='sale'){lastSale=eventTime(event);continue;}
    if(ended||!['claim','release','complete','legacy'].includes(event?.kind))continue;
    const {kind,from,by}=event,at=eventTime(event);
    const to=event.to||moves[from]?.[event.result];
    const stage=from||visit?.group.stage;
    if(workStages.includes(stage)){
      ensureStage(stage);
      const r=visit.round;
      if(kind==='claim'){
        advance(at);
        endSegment(at,'released');
        beginSegment(by,at,index);
        visit.owner=by||undefined;
        if(!from||!by||at===null)r.countedMs=null;
        continue;
      }
      if(kind==='release'){
        const matched=Boolean(visit.owner)&&(!event.previousOwner||event.previousOwner===visit.owner);
        advance(at,matched);
        if(!matched){
          r.countedMs=null;
          endSegment(null,'unknown');
          // The administrator releasing the device is not its previous worker.
          beginSegment(event.previousOwner,null);
        }
        endSegment(at,'released');
        visit.owner=null;
        continue;
      }
      const matched=kind==='complete'&&Boolean(visit.owner)&&visit.owner===by;
      advance(at,matched);
      if(!matched||!from)r.countedMs=null;
      if(!visit.segment||visit.segment.by!==by){
        endSegment(null,'unknown');
        beginSegment(by,null,index);
      }
      endSegment(at,kind);
      Object.assign(r,{result:event.result||null,to:to||null,note:event.note||'',
        faults:Array.isArray(event.faults)?[...event.faults]:[],other:event.other||''});
      r.rework=r.rework||Boolean(event.rework);
      completed.add(stage);
      leave(at,kind);
    }else if(kind!=='legacy')continue;
    if(kind==='legacy')uncertainHistory=true;
    if(terminal(to)){ended=true;finished=at;}
    else enter(to,at,kind==='complete');
  }
  if(!ended){
    if(workStages.includes(unit.stage)){
      ensureStage(unit.stage);
      const actualOwner=unit.owner||null;
      const matched=visit.owner===actualOwner;
      advance(now,matched);
      if(!matched){
        visit.round.countedMs=null;
        endSegment(null,'unknown');
        if(actualOwner)beginSegment(actualOwner,null);
      }
      endSegment(now,'active');
      leave(now,actualOwner?'active':'waiting');
    }else{
      uncertainHistory=true;
      if(visit){advance(null,false);leave(null,'unknown');}
    }
  }
  for(const record of records){
    const associated=segmentsByTask.get(record.id);
    if(!associated)continue;
    const {segment,round}=associated;
    const start=timestamp(segment.claimedAt),end=timestamp(segment.endedAt);
    if(finished!==null&&(start??end)>finished)continue;
    const value=!record.by||start===null||record.end&&end===null||finished!==null&&end>finished||record.adjustedEnd&&asOf(record.adjustedEnd)===null
      ?null:taskWorkingMilliseconds(record,now,calendar);
    if(!Number.isFinite(value)){round.countedMs=null;continue;}
    segment.countedMs=value;
    round.knownCountedMs+=value;
    if(round.countedMs!==null)round.countedMs+=value;
  }
  const stages=workStages.filter(k=>groups.has(k)).map(k=>summarizeStage(groups.get(k)));
  const sum=field=>total(stages,field);
  const knownCountedMs=sum('knownCountedMs'),knownWaitMs=sum('knownWaitMs');
  const inProcess=workStages.includes(unit.stage);
  const cycleMs=duration(cycleStart,ended?finished:inProcess?now:null);
  const activeSaleTime=returned&&unit.stage!=='sold'?null:asOf(unit.sale?.at);
  return {n:unit.n,unit,receipt:unit.receipt,batch:receipt?.batch||'',stage:unit.stage,
    receivedAt:iso(received),finishedAt:iso(finished),soldAt:iso(activeSaleTime??lastSale),
    elapsedMs:beforeReceipt||previousCyclesMs===null||cycleMs===null?null:previousCyclesMs+cycleMs,
    countedMs:uncertainHistory||stages.some(g=>g.timed&&g.countedMs===null)?null:knownCountedMs,
    waitMs:uncertainHistory||stages.some(g=>g.waitMs===null)?null:knownWaitMs,
    knownCountedMs,knownWaitMs,rework:sum('rework'),stages};
}

// Serial timing depends on every device assigned to the same worker. Filter the returned rows, not the inputs.
export function deviceTimeReport(state,nowMs=Date.now(),records){
  const byUnit=new Map(),receipts=new Map(state.receipts.map(r=>[r.id,r]));
  for(const record of records??taskRecords(state.units)){
    if(!byUnit.has(record.n))byUnit.set(record.n,[]);
    byUnit.get(record.n).push(record);
  }
  return state.units.map(u=>deviceRow(u,receipts.get(u.receipt),byUnit.get(u.n)||[],state.workCalendar,nowMs));
}
