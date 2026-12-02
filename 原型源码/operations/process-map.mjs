import {moves,physicalStages,workStages} from './model.mjs';

const labels={
  receive:['采购收货','Receiving'],inspect:['初检','Inspection'],triage:['老板分流','Owner routing'],refine:['精修','Refurbishment'],
  recheck:['复检','Reinspection'],repair:['维修','Repair'],scrapReview:['报废审批','Scrap review'],scrap:['已报废','Scrapped'],
  clean:['清洁翻新','Finishing'],ready:['待售库存','Ready stock'],sold:['销售出库','Dispatched']
};
// The same coordinate system drives the HTML station cards and the SVG connectors.
const layout=[
  ['receive',0,0,'move_to_inbox','intake'],['inspect',1,0,'fact_check','work'],['triage',2,0,'alt_route','decision'],['refine',3,0,'handyman','work'],
  ['recheck',3,1,'verified','work'],['repair',2,1,'build','work'],['scrapReview',1,1,'rule','decision'],['scrap',0,1,'recycling','exit'],
  ['clean',2,2,'cleaning_services','work'],['ready',1,2,'inventory_2','stock'],['sold',0,2,'local_shipping','exit']
];
export const mapNodes=layout.map(([key,col,row,icon,tone])=>({
  key,label:labels[key],icon,tone,work:workStages.includes(key),physical:physicalStages.includes(key),
  style:{gridColumn:2+col*2,gridRow:2+row*2}
}));
const paths={
  'receive-inspect':'M222 77 H270','inspect-triage':'M476 77 H524','triage-refine':'M730 77 H778',
  'inspect-repair':'M345 132 V142 Q345 148 351 148 H548 Q554 148 554 154 V190',
  'repair-inspect':'M596 190 V168 Q596 162 590 162 H399 Q393 162 393 156 V132',
  'triage-recheck':'M730 100 H757 Q763 100 763 106 V151 Q763 157 769 157 H819 Q825 157 825 163 V190',
  'triage-clean':'M684 132 V137 Q684 143 690 143 H739 Q745 143 745 149 V329 Q745 335 739 335 H650 Q644 335 644 341 V358',
  'refine-recheck':'M870 132 V190','recheck-refine':'M937 190 V132',
  'recheck-repair':'M778 248 H730','repair-scrapReview':'M524 231 H476','scrapReview-repair':'M476 263 H524','scrapReview-scrap':'M270 245 H222',
  'recheck-clean':'M876 300 V407 Q876 413 870 413 H730','clean-ready':'M524 413 H476','ready-sold':'M270 413 H222'
};
const returnMoves=new Set(['fixed','finishIssue','functional','resume']);
const routes=[['receive','inspect','received'],...Object.entries(moves).flatMap(([from,results])=>Object.entries(results).map(([result,to])=>[from,to,result])),['ready','sold','dispatched']];
export const mapEdges=routes.map(([from,to,result])=>({from,to,result,key:from+'-'+to,path:paths[from+'-'+to],back:returnMoves.has(result)}));

export const flowStatuses={
  current:['当前计时','Current task'],queued:['已领排队','Claimed · queued'],awaiting:['待补交结果','Awaiting result'],
  review:['待老板处理','Awaiting owner review'],claimed:['已领取','Claimed'],unclaimed:['待领取','Unclaimed'],ready:labels.ready,sold:labels.sold,scrap:labels.scrap
};
function unitStatus(unit,record){
  if(!workStages.includes(unit.stage))return unit.stage;
  if(!unit.owner)return ['triage','scrapReview'].includes(unit.stage)?'review':'unclaimed';
  if(!record||record.by!==unit.owner||record.from!==unit.stage)return 'claimed';
  if(record.timingState==='awaitingResult'||record.adjustedEnd)return 'awaiting';
  return ['current','queued'].includes(record.timingState)?record.timingState:'claimed';
}

// A handler can hold devices from several batches at this station. Show their
// current activity once on the map and retain each device status in the dialog.
const crewOrder=['current','queued','claimed','awaiting'];
function stationCrew(rows){
  const byOwner=new Map();
  for(const {owner,status} of rows){
    if(!owner)continue;
    const rank=crewOrder.indexOf(status);
    if(!byOwner.has(owner)||rank<byOwner.get(owner))byOwner.set(owner,rank);
  }
  const groups=crewOrder.map(status=>({status,people:[]}));
  for(const [owner,rank] of byOwner)groups[rank].people.push(owner);
  return groups.filter(g=>g.people.length);
}

export function processSnapshot(state,filter,records){
  const receipts=state.receipts.filter(r=>!filter||r.id===filter);
  const receiptById=new Map(receipts.map(r=>[r.id,r]));
  const active=new Map(records.filter(r=>r.status==='active').map(r=>[r.n,r]));
  const nodes=new Map(mapNodes.map(def=>[def.key,{...def,rows:[],groups:[],warehouses:new Set(),claimed:0,waiting:0}]));
  const warehouses=new Map(state.warehouses.map(w=>[w.id,{id:w.id,warehouse:w,rows:[]}]));
  const groups=new Map(mapNodes.map(n=>[n.key,new Map()]));
  const workers=new Set();
  let wip=0,claimed=0,review=0;
  for(const unit of state.units){
    if(filter&&unit.receipt!==filter)continue;
    const node=nodes.get(unit.stage);
    if(!node)continue;
    const owner=node.work?unit.owner||'':'';
    const status=unitStatus(unit,active.get(unit.n)),receipt=receiptById.get(unit.receipt);
    const row={unit,receipt,owner,status};
    node.rows.push(row);
    const groupKey=JSON.stringify([owner,unit.receipt||'']);
    const groupMap=groups.get(node.key);
    if(!groupMap.has(groupKey))groupMap.set(groupKey,{key:groupKey,owner,receipt,id:unit.receipt,status,count:0,current:0});
    const group=groupMap.get(groupKey);group.count++;
    if(status==='current')group.current++;
    if(node.work){
      wip++;
      if(owner){node.claimed++;claimed++;workers.add(owner);}else{node.waiting++;if(status==='review')review++;}
    }
    if(node.physical){
      const id=unit.wh||'';
      node.warehouses.add(id);
      if(!warehouses.has(id))warehouses.set(id,{id,rows:[]});
      warehouses.get(id).rows.push(row);
    }
  }
  for(const node of nodes.values()){
    node.groups=[...groups.get(node.key).values()].sort((a,b)=>b.current-a.current||Number(!!b.owner)-Number(!!a.owner)||b.count-a.count||a.key.localeCompare(b.key));
    node.rows.sort((a,b)=>Number(b.status==='current')-Number(a.status==='current')||Number(!!b.owner)-Number(!!a.owner)||a.unit.n-b.unit.n);
    node.warehouses=[...node.warehouses];
    node.crew=node.work?stationCrew(node.rows):[];
    node.batchCount=new Set(node.groups.map(g=>g.id)).size;
  }
  const pending=receipts.filter(r=>!r.posted);
  const preferred=[...nodes.values()].find(n=>n.groups.some(g=>g.current))||[...nodes.values()].find(n=>n.claimed)||
    [...nodes.values()].find(n=>n.work&&n.waiting)||(!pending.length&&nodes.get('ready').rows.length?nodes.get('ready'):nodes.get('receive'));
  return {nodes,warehouses,receipts:[...pending,...receipts.filter(r=>r.posted).reverse()],pending,
    wip,claimed,review,waiting:wip-claimed-review,workers:workers.size,ready:nodes.get('ready').rows.length,preferred:preferred.key};
}
