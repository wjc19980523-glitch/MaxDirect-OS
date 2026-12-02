// Reconstruct one timeline per employee from immutable claim/handoff events.
// Before a result identifies the device being worked on, attribute the open
// segment provisionally to the oldest claim. Any device may be submitted next.
export function assignSerialTiming(records){
  const employees=new Map();
  for(const r of records){
    const start=Date.parse(r.start),end=r.end?Date.parse(r.end):null;
    if(!Number.isFinite(start)||!['active','complete','released'].includes(r.status)||end!==null&&(!Number.isFinite(end)||end<start))continue;
    r.timingSpans=[];r.timingStart=null;r.activeStart=null;r.timingState=r.status==='active'?'queued':'settled';
    if(!employees.has(r.by))employees.set(r.by,[]);employees.get(r.by).push(r);
  }
  const order=(a,b)=>Date.parse(a.start)-Date.parse(b.start)||a.n-b.n||a.id.localeCompare(b.id);
  for(const tasks of employees.values()){
    const events=new Map(),pending=new Set();let cursor=null,cursorSource=null;
    const reservations=new Map();
    for(const r of tasks){
      if(!r.adjustedEnd||r.linkNext)continue;
      const edit=r.corrections?.findLast(c=>c.kind!=='linkedStart');
      if(r.status!=='active'&&edit?.originalStatus!=='active')continue;
      const cap=Date.parse(r.adjustedEnd);
      const spans=edit?.timingSpans||[{start:r.adjustedStart||r.start}];
      reservations.set(r,spans.map(p=>[Date.parse(p.start),p.end?Math.min(cap,Date.parse(p.end)):cap]).filter(([a,b])=>b>a));
    }
    function event(at,key,r){if(!events.has(at))events.set(at,{claims:[],ends:[]});events.get(at)[key].push(r);}
    for(const r of tasks){event(Date.parse(r.start),'claims',r);const handoff=r.linkNext?r.adjustedEnd:r.end;if(handoff)event(Date.parse(handoff),'ends',r);}
    function allocate(end,targets){
      if(cursor===null)return;
      // A newly claimed device may be submitted ahead of an older claim. Keep
      // the earlier segment on the older task, never before the new claim, and
      // Keep time approved while a task was open, even after its eventual submission.
      const lockedSpans=[...pending].filter(r=>reservations.has(r)&&!(targets.length===1&&targets[0]===r))
        .flatMap(r=>reservations.get(r).map(([a,b])=>({r,a,b})));
      const cuts=[...new Set([cursor,end,...targets.map(r=>Date.parse(r.start)).filter(t=>t>cursor&&t<end),
        ...lockedSpans.flatMap(p=>[p.a,p.b]).filter(t=>t>cursor&&t<end)])].sort((a,b)=>a-b);
      for(let i=0;i<cuts.length-1;i++){
        const start=cuts[i],finish=cuts[i+1];if(finish<=start)continue;
        const lock=lockedSpans.find(p=>p.a<=start&&p.b>=finish);
        let eligible=lock?[lock.r]:targets.filter(r=>Date.parse(r.start)<=start);
        if(!eligible.length)eligible=[...pending].filter(r=>Date.parse(r.start)<=start).sort(order).slice(0,1);
        for(const r of eligible)r.timingSpans.push({start:new Date(start).toISOString(),end:new Date(finish).toISOString(),share:1/eligible.length,afterTaskId:cursorSource});
      }
      cursor=end;
    }
    function finish(at,ends){
      const finished=ends.filter(r=>r.status==='complete'||r.linkNext);
      if(finished.length)allocate(at,finished);
      else if(ends.length){const current=[...pending].sort(order)[0];if(ends.includes(current))allocate(at,[current]);}
      for(const r of ends){
        // Keep zero-length submissions explicit, including same-instant claims.
        if(!r.timingSpans.length&&(r.status==='complete'||r.linkNext))r.timingSpans.push({start:new Date(at).toISOString(),end:new Date(at).toISOString(),share:1,afterTaskId:cursorSource});
        if(r.linkNext&&r.status==='active'){r.timingState='awaitingResult';r.activeStart=r.adjustedEnd;}
        pending.delete(r);
      }
      if(ends.length&&cursor===at)cursorSource=finished.length===1?finished[0].id:ends.length===1?ends[0].id:null;
      if(!pending.size){cursor=null;cursorSource=null;}
    }
    for(const [at,e] of [...events].sort((a,b)=>a[0]-b[0])){
      for(const r of e.claims.sort(order)){if(!pending.size){cursor=at;cursorSource=null;}pending.add(r);}
      // A corrected handoff is a boundary, never a member of a simultaneous
      // submission batch. Follow saved predecessor links for zero-time chains.
      const handoffs=e.ends.filter(r=>r.linkNext).sort(order);
      while(handoffs.length){
        const ids=new Set(handoffs.map(r=>r.id));
        const index=handoffs.findIndex(r=>!(r.linkPredecessors||[]).some(id=>ids.has(id)));
        finish(at,[handoffs.splice(index<0?0:index,1)[0]]);
      }
      finish(at,e.ends.filter(r=>!r.linkNext));
    }
    const waiting=[...pending].sort(order),positions=new Map(waiting.map((r,i)=>[r,i+1])),current=waiting[0];
    if(current){
      current.activeStart=new Date(cursor).toISOString();current.timingState='current';
      current.timingSpans.push({start:current.activeStart,end:null,share:1,afterTaskId:cursorSource});
    }
    // A correction form must be reopened if another task changes this timeline.
    const token=JSON.stringify(tasks.map(r=>[r.id,r.start,r.end,r.status,r.adjustedEnd||null,r.linkNext||false,r.correctionRevision||null]).sort((a,b)=>a[0].localeCompare(b[0]))),pendingCount=tasks.filter(t=>t.status==='active').length;
    for(const r of tasks){
      r.timingStart=r.timingSpans[0]?.start||null;r.timingToken=token;
      if(r.status==='active'){r.pendingCount=pendingCount;r.queuePosition=positions.get(r)||0;}
      r.sharedTiming=r.timingSpans.some(p=>p.share<1);
    }
  }
  return records;
}
