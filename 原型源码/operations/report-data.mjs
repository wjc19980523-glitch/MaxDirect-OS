import {physicalStages,faults} from './model.mjs';

export const routeKeys=['premium','normal','skip'];
export const routeColors=['#335da5','#398ca4','#a06a35'];
export const binColors=['#315f9e','#4c9390','#bd8044','#8276a5','#7594ac','#97935a','#7d858c'];
export const jobColors={inspect:'#3176ad',triage:'#a1784f',repair:'#b96749',refine:'#8271a2',recheck:'#388e91',clean:'#758d50',scrapReview:'#8d6c6e'};

export const batchGroupColors={wip:'#dce5ef',ready:'#32968c',sold:'#447aae',scrap:'#aa7777'};
export const batchGroup=unit=>['ready','sold','scrap'].includes(unit.stage)?unit.stage:'wip';

// One current-state contribution per device, regardless of how many rework visits.
export function batchReport(receipts,units){
  const rows=receipts.filter(r=>r.posted).map(receipt=>({id:receipt.id,receipt,units:[],counts:{wip:0,ready:0,sold:0,scrap:0},stages:{}}));
  const byId=new Map(rows.map(r=>[r.id,r]));
  for(const u of units){
    const row=byId.get(u.receipt);if(!row)continue;
    row.units.push(u);row.counts[batchGroup(u)]++;
    row.stages[u.stage]=(row.stages[u.stage]||0)+1;
  }
  for(const row of rows){
    row.total=row.units.length;
    row.settled=row.counts.ready+row.counts.sold+row.counts.scrap;
    row.ratio=row.total?row.settled/row.total:0;
    row.status=!row.total?'empty':row.counts.wip?'active':'settled';
  }
  return rows.sort((a,b)=>(b.receipt.date||'').localeCompare(a.receipt.date||'')||a.id.localeCompare(b.id));
}

function enteredAt(unit){
  // A claim, release or verification updates the record without moving the device.
  const entry=unit.history.findLast(h=>['receive','complete','legacy'].includes(h.kind)&&h.to===unit.stage);
  if(!entry?.at||!String(entry.at).includes('T'))return null;
  const time=Date.parse(entry.at);return Number.isFinite(time)?time:null;
}
export function queueReport(units){
  const rows=physicalStages.filter(k=>k!=='ready').map(key=>({key,units:[],claimed:0,oldest:null}));
  const byKey=new Map(rows.map(row=>[row.key,row]));
  let oldest=null;
  for(const u of units){
    const row=byKey.get(u.stage);if(!row)continue;
    row.units.push(u);if(u.owner)row.claimed++;
    const since=enteredAt(u);
    if(since!==null&&(!row.oldest||since<row.oldest.since)){
      row.oldest={unit:u,since};if(!oldest||since<oldest.since)oldest=row.oldest;
    }
  }
  return {rows,oldest,peak:Math.max(1,...rows.map(r=>r.units.length))};
}
export function routeReport(units){
  const rows=routeKeys.map((key,i)=>({key,color:routeColors[i],units:[]}));
  const byKey=new Map(rows.map(row=>[row.key,row]));
  for(const u of units){
    const last=u.history.findLast(h=>h.kind==='complete'&&h.from==='triage'&&byKey.has(h.result));
    if(last)byKey.get(last.result).units.push(u);
  }
  const total=rows.reduce((n,r)=>n+r.units.length,0);
  // The source band is divided in proportion to the number of routed devices.
  // All paths share one scale and terminate at the centres of the three labels.
  let start=72;
  for(const [i,row] of rows.entries()){
    const height=total?row.units.length/total*66:0;
    const centre=35+70*i,top=centre-height/2,bottom=centre+height/2;
    row.path='M0 '+start+' C55 '+start+' 55 '+top+' 108 '+top+' L108 '+bottom+' C55 '+bottom+' 55 '+(start+height)+' 0 '+(start+height)+' Z';
    row.percent=total?Math.round(100*row.units.length/total):0;start+=height;
  }
  return {rows,total};
}
export function faultReport(units){
  const groups=new Map(Object.keys(faults).map(key=>[key,[]]));
  for(const u of units){
    const seen=new Set();
    for(const h of u.history){
      if(h.kind==='complete'&&h.from==='inspect'&&h.result==='fail')for(const key of h.faults||[])seen.add(key);
    }
    for(const key of seen)groups.get(key)?.push(u);
  }
  return [...groups].filter(([,units])=>units.length).map(([key,units])=>({key,units})).sort((a,b)=>b.units.length-a.units.length);
}
export function warehouseReport(units,warehouses){
  const rows=warehouses.map((w,i)=>({key:w.id,color:binColors[i%binColors.length],units:[]}));
  const known=new Map(rows.map(row=>[row.key,row])),unknown={key:null,color:'#9099a1',units:[]};
  let total=0;
  for(const u of units){if(['sold','scrap'].includes(u.stage))continue;(known.get(u.wh)||unknown).units.push(u);total++;}
  if(unknown.units.length)rows.push(unknown);
  let offset=0;
  for(const row of rows){
    row.share=total?100*row.units.length/total:0;row.offset=offset;offset+=row.share;
  }
  return {rows,total};
}
export function staffMix(ids,statsFor){
  const rows=ids.map(id=>{
    const stats=statsFor(id),counts=new Map();
    for(const h of stats.done)counts.set(h.from,(counts.get(h.from)||0)+1);
    const segments=Object.keys(jobColors).filter(k=>counts.has(k)).map(key=>({key,count:counts.get(key),color:jobColors[key]}));
    return {id,...stats,segments};
  });
  return {rows,peak:Math.max(1,...rows.map(r=>r.done.length)),legend:Object.keys(jobColors).filter(k=>rows.some(r=>r.segments.some(p=>p.key===k)))};
}
