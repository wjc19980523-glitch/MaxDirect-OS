import test from 'node:test';
import assert from 'node:assert/strict';
import {queueReport,routeReport,faultReport,warehouseReport,staffMix,batchReport} from './report-data.mjs';

const event=(from,to,at,result)=>({kind:'complete',from,to,at,result});
const unit=(n,stage,history=[],more={})=>({n,stage,history,wh:'A',...more});

test('queue duration starts at the most recent arrival, independent of claims and drive checks',()=>{
  const first=unit(1,'inspect',[
    {kind:'receive',to:'inspect',at:'2026-11-01T00:00Z'},
    event('inspect','repair','2026-11-01T04:00Z','fail'),
    event('repair','inspect','2026-11-02T09:00Z','fixed'),
    {kind:'claim',from:'inspect',at:'2026-11-02T10:00Z'}],{owner:'gu'});
  const finishing=unit(2,'clean',[event('recheck','clean','2026-11-02T07:00Z','pass'),
    {kind:'verify',from:'prep',to:'clean',at:'2026-11-02T11:00Z'}]);
  const result=queueReport([first,finishing,unit(3,'ready'),unit(4,'repair',[{kind:'legacy',to:'repair',at:'2026-11-01'}])]);
  assert.equal(result.oldest.unit.n,2);
  assert.equal(result.rows.find(r=>r.key==='inspect').oldest.since,Date.parse('2026-11-02T09:00Z'));
  assert.equal(result.rows.find(r=>r.key==='inspect').claimed,1);
  assert.equal(result.rows.find(r=>r.key==='repair').oldest,null);
  assert.equal(result.rows.reduce((n,r)=>n+r.units.length,0),3);
});
test('latest owner decision per unit and unique devices per initial inspection fault',()=>{
  const fail=(faults,from='inspect')=>({...event(from,'repair','2026-11-01T00:00Z',from==='inspect'?'fail':'functional'),faults});
  const rows=[unit(1,'ready',[event('triage','refine',null,'premium'),fail(['black','ports']),fail(['black']),event('triage','clean',null,'skip')]),unit(2,'inspect',[fail(['black']),fail(['network'],'clean')])];
  const routes=routeReport(rows);
  assert.equal(routes.total,1);assert.deepEqual(routes.rows.map(r=>r.units.length),[0,0,1]);
  assert.deepEqual(faultReport(rows).map(r=>[r.key,r.units.map(u=>u.n)]),[['black',[1,2]],['ports',[1]]]);
});
test('stock reconciles unknown locations and scrap; chart handles an empty batch',()=>{
  const bins=warehouseReport([unit(1,'ready'),unit(2,'scrap'),unit(3,'repair',[],{wh:null})],[{id:'A'},{id:'B'}]);
  assert.equal(bins.total,2);assert.deepEqual(bins.rows.map(r=>r.share),[50,0,50]);
  assert.equal(bins.rows.at(-1).key,null);assert.equal(queueReport([]).oldest,null);
  assert.equal(routeReport([]).total,0);assert.equal(warehouseReport([],[]).total,0);
});
test('staff segments count completed operations, including repeated visits and employees with no output',()=>{
  const mix=staffMix(['zhou','gu'],id=>({hours:2,done:id==='gu'?[]:[{from:'inspect'},{from:'inspect',rework:true},{from:'recheck'}]}));
  assert.deepEqual(mix.legend,['inspect','recheck']);assert.equal(mix.peak,3);
  assert.deepEqual(mix.rows[0].segments.map(r=>r.count),[2,1]);assert.equal(mix.rows[1].segments.length,0);
});

test('batch progress groups posted receipts by ID and reconciles every current device stage',()=>{
  const receipts=[{id:'A',batch:'Same name',date:'2026-11-28',posted:true},{id:'B',batch:'Same name',date:'2026-11-27',posted:true},{id:'draft',posted:false}];
  const stages=['inspect','triage','repair','refine','recheck','clean','scrapReview','ready','sold','scrap','unknown'];
  const units=stages.map((stage,i)=>unit(i+1,stage,[],{receipt:'A'}));
  units.push(unit(12,'ready',[],{receipt:'B'}),unit(13,'ready',[],{receipt:'draft'}),unit(14,'ready',[],{receipt:'missing'}));
  const before=structuredClone({receipts,units}),rows=batchReport(receipts,units);
  assert.deepEqual(rows.map(r=>r.id),['A','B']);assert.deepEqual(rows[0].counts,{wip:8,ready:1,sold:1,scrap:1});
  assert.equal(rows[0].total,11);assert.equal(rows[0].settled,3);assert.equal(rows[0].ratio,3/11);assert.equal(rows[0].status,'active');
  assert.equal(rows[0].stages.scrapReview,1);assert.equal(rows[0].stages.scrap,1);assert.equal(rows[0].units.length,11);
  assert.equal(rows[1].total,1);assert.equal(rows[1].ratio,1);assert.equal(rows[1].status,'settled');
  assert.deepEqual({receipts,units},before);
});

test('rework counts once per device and sales move ready counts without lowering processing progress',()=>{
  const receipt={id:'A',posted:true},device=unit(1,'inspect',[
    event('inspect','repair','2026-11-01T04:00Z','fail'),event('repair','inspect','2026-11-02T09:00Z','fixed')
  ],{receipt:'A'});
  let row=batchReport([receipt],[device])[0];assert.equal(row.total,1);assert.equal(row.stages.inspect,1);assert.equal(row.ratio,0);
  device.stage='ready';row=batchReport([receipt],[device])[0];assert.equal(row.settled,1);assert.equal(row.counts.ready,1);
  device.stage='sold';row=batchReport([receipt],[device])[0];assert.equal(row.settled,1);assert.equal(row.ratio,1);assert.equal(row.counts.ready,0);assert.equal(row.counts.sold,1);
});

test('scrap is separately counted and empty posted batches never imply completion',()=>{
  const rows=batchReport([{id:'A',posted:true},{id:'B',posted:true}],[unit(1,'scrap',[],{receipt:'A'})]);
  assert.equal(rows[0].counts.scrap,1);assert.equal(rows[0].counts.ready,0);assert.equal(rows[0].ratio,1);
  assert.equal(rows[1].total,0);assert.equal(rows[1].ratio,0);assert.equal(rows[1].status,'empty');
  assert.deepEqual(batchReport([],[]),[]);
});
