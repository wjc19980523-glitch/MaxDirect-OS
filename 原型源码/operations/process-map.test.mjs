import test from 'node:test';
import assert from 'node:assert/strict';
import {moves,workStages,emptyState} from './model.mjs';
import {mapEdges,mapNodes,processSnapshot} from './process-map.mjs';
import {taskRecords} from './task-hours.mjs';

const at=minute=>'2026-11-20T08:'+String(minute).padStart(2,'0')+':00Z';
const claim=(by,from,minute)=>({kind:'claim',by,from,at:at(minute)});
const row=(n,receipt,stage,owner,wh,history=[])=>({n,receipt,stage,owner,wh,history});
function inventory(){
  return {...emptyState(),warehouses:['east','west','empty'].map(id=>({id,name:id})),routes:{inspect:'east',repair:'east'},
    receipts:[{id:'r1',batch:'First',posted:true},{id:'r2',batch:'Second',posted:true},{id:'draft',posted:false}],
    units:[row(1,'r1','inspect','p','west',[claim('p','inspect',1)]),
      row(2,'r2','repair','p','east',[claim('p','repair',3)]),row(3,'r1','inspect','','east'),
      row(4,'r2','triage','','east'),row(5,'r1','ready','','west'),
      row(6,'r1','sold','old','west'),row(7,'r2','scrap','','east')]};
}
const snapshot=(s,filter='')=>processSnapshot(s,filter,taskRecords(s.units));

test('every allowed transfer has exactly one directed connector and its two stations',()=>{
  const links=Object.entries(moves).flatMap(([from,results])=>Object.entries(results).map(([r,to])=>[from,to,r]));
  links.push(['receive','inspect','received'],['ready','sold','dispatched']);
  assert.equal(mapEdges.length,links.length);
  for(const [from,to,result] of links){
    const matches=mapEdges.filter(e=>e.from===from&&e.to===to&&e.result===result);
    assert.equal(matches.length,1);assert.match(matches[0].path,/^M/);
    assert.ok([from,to].every(key=>mapNodes.some(n=>n.key===key)));
  }
  assert.deepEqual(mapEdges.filter(e=>e.back).map(e=>e.result).sort(),['finishIssue','fixed','functional','resume']);
  assert.deepEqual(mapNodes.filter(n=>n.work).map(n=>n.key).sort(),[...workStages].sort());
});

test('stock reconciles by actual warehouse, batch and station, including owner decisions',()=>{
  const s=inventory(),flow=snapshot(s),inspection=flow.nodes.get('inspect');
  assert.deepEqual([flow.wip,flow.claimed,flow.workers,flow.waiting,flow.review,flow.ready],[4,2,1,1,1,1]);
  assert.equal(inspection.claimed,1);assert.equal(inspection.waiting,1);
  assert.deepEqual(inspection.warehouses,['west','east']);
  assert.deepEqual(inspection.groups.map(g=>[g.owner,g.receipt.batch,g.count,g.current]),[['p','First',1,1],['','First',1,0]]);
  assert.deepEqual(flow.nodes.get('triage').rows.map(r=>[r.owner,r.status]),[['','review']]);
  assert.deepEqual([...flow.warehouses].map(([id,w])=>[id,w.rows.length]),[['east',3],['west',2],['empty',0]]);
  assert.deepEqual([flow.nodes.get('sold').claimed,flow.nodes.get('sold').rows[0].owner],[0,'']);
  assert.equal(flow.pending.length,1);assert.equal(flow.receipts[0].id,'draft');
  assert.equal(flow.preferred,'inspect');
});

test('filtering by batch keeps employee queue order across batches and includes receipt drafts',()=>{
  const s=inventory(),f=snapshot(s,'r2'),repair=f.nodes.get('repair');
  assert.deepEqual([f.claimed,f.wip,f.review,f.ready,f.pending.length],[1,2,1,0,0]);
  assert.equal(repair.rows[0].status,'queued');assert.equal(repair.groups[0].current,0);
  assert.equal(f.warehouses.get('west').rows.length,0);
  const draft=snapshot(s,'draft');
  assert.equal(draft.preferred,'receive');assert.equal(draft.wip,0);
  assert.deepEqual(draft.receipts.map(r=>r.id),['draft']);
});

test('released work and employee handoffs use only the current handler',()=>{
  const s=inventory();
  s.units[0].owner='';
  s.units[0].history.push({kind:'release',from:'inspect',previousOwner:'p',by:'manager',at:at(6)});
  let f=snapshot(s);
  assert.equal(f.nodes.get('repair').rows[0].status,'current');
  assert.equal(f.nodes.get('inspect').groups.some(g=>g.owner==='p'),false);
  s.units[0].owner='new';s.units[0].history.push(claim('new','inspect',7));
  f=snapshot(s);assert.deepEqual(f.nodes.get('inspect').groups.map(g=>g.owner),['new','']);
  assert.equal(f.workers,2);
});

test('empty stores and legacy missing references remain visible and never create operational data',()=>{
  const s=emptyState();assert.equal(snapshot(s).preferred,'receive');
  s.units=[row(8,'legacy','repair','retired','missing'),row(9,'','clean','','')];
  const f=snapshot(s);
  assert.deepEqual(f.nodes.get('repair').rows.map(r=>[r.receipt,r.status,r.owner]),[[undefined,'claimed','retired']]);
  assert.deepEqual([...f.warehouses.keys()],['missing','']);
  assert.equal(f.nodes.get('clean').groups[0].id,'');
  assert.equal(s.warehouses.length,0);assert.equal(s.receipts.length,0);
});

test('the station roster names each person once and separates current, queued and other claimed work',()=>{
  const s=inventory();
  s.units.push(row(10,'r1','repair','m','east',[claim('m','repair',1)]),
    row(11,'r2','repair','m','west',[claim('m','repair',2)]),
    row(12,'r1','repair','y','west',[claim('y','repair',3)]),row(13,'r1','repair','legacy','east'),
    row(14,'r1','repair','done','west',[claim('done','repair',4)]));
  const records=taskRecords(s.units);
  records.find(r=>r.n===14).adjustedEnd=at(6);
  const f=processSnapshot(s,'',records);
  assert.deepEqual(f.nodes.get('repair').crew,[
    {status:'current',people:['m','y']},{status:'queued',people:['p']},
    {status:'claimed',people:['legacy']},{status:'awaiting',people:['done']}]);
  assert.equal(f.nodes.get('repair').batchCount,2);
  assert.deepEqual(processSnapshot(s,'r2',records).nodes.get('repair').crew,[{status:'queued',people:['p','m']}]);
  assert.deepEqual(f.nodes.get('triage').crew,[]);assert.deepEqual(f.nodes.get('sold').crew,[]);
  s.units.find(u=>u.n===10).owner='';
  assert.deepEqual(snapshot(s).nodes.get('repair').crew[0].people.sort(),['done','m','y']);
});
