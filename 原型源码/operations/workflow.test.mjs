import assert from 'node:assert/strict';
import test from 'node:test';
import {exampleState,migrateLegacy,upgradeWorkflow} from './data.mjs';
import {claim,complete,formFor,saveReceipt,siteDay,dayBounds,emptyPrep} from './model.mjs';
const now='2026-11-23T02:00:00.000Z';
const fresh=()=>exampleState(now);
const handle=(s,u,actor,result,fields={})=>{
  const k=u.stage;
  claim(s,actor,k,[{n:u.n,revision:u.revision}],now);
  complete(s,actor,k,[{...formFor(u,k),...fields,result}],now);
};
test('actual counts, draft confirmation and fixed IDs',()=>{
  const s=fresh(),d=structuredClone(s.receipts.find(x=>!x.posted));assert.equal(s.units.length,9);
  saveReceipt(s,'manager',d,true,now);assert.equal(s.units.length,18);
  assert.equal(new Set(s.units.map(u=>u.n)).size,18);assert.throws(()=>saveReceipt(s,'manager',d,true,now));
});
test('initial failed inspection, repair, outstanding specs and independent routing',()=>{
  const s=fresh(),u=s.units[0];claim(s,'zhou','inspect',[u],now);
  assert.throws(()=>claim(s,'gu','inspect',[u],now));assert.throws(()=>complete(s,'gu','inspect',[formFor(u,'inspect')],now));
  const f={...formFor(u,'inspect'),result:'fail',faults:['black','other'],other:'USB damage'};
  complete(s,'zhou','inspect',[f],now);assert.equal(u.stage,'repair');
  handle(s,u,'chen','fixed',{note:'Power switch replaced'});assert.equal(u.stage,'inspect');
  handle(s,u,'gu','pass',{spec:{cpu:'i5',ram:'8G',disk:'512G'}});assert.equal(u.stage,'triage');
  handle(s,u,'manager','skip');handle(s,u,'lin','cleaned',{prep:{...u.prep,wipe:'blank'}});
  assert.equal(u.stage,'ready');assert.equal(u.history.filter(e=>e.from==='inspect'&&e.kind==='complete').length,2);
  assert.ok(u.history.find(e=>e.from==='inspect'&&e.rework));assert.equal(s.units.length,9);
});
test('premium rework and replacement drive needs verification before release from finishing',()=>{
  const s=fresh(),u=s.units[3];handle(s,u,'xu','refined',{note:'New SSD',replaced:true,spec:{...u.spec,disk:'1 TB'}});
  assert.deepEqual(u.prep,emptyPrep(2));handle(s,u,'gu','finishIssue',{note:'Finish not even'});assert.equal(u.stage,'refine');
  handle(s,u,'xu','refined',{note:'Finished enclosure'});handle(s,u,'gu','pass');
  assert.throws(()=>claim(s,'gu','prep',[u],now));
  claim(s,'lin','clean',[u],now);assert.throws(()=>complete(s,'lin','clean',[{...formFor(u,'clean'),result:'functional'}],now));
  assert.throws(()=>complete(s,'lin','clean',[formFor(u,'clean')],now),/空白盘/);
  complete(s,'lin','clean',[{...formFor(u,'clean'),prep:{...u.prep,wipe:'blank'}}],now);assert.equal(u.stage,'ready');
  const log=u.history.find(h=>h.replaced);assert.equal(log.before.disk,'256 GB SSD');assert.equal(log.spec.disk,'1 TB');
});
test('functional reinspection returns to repair and scrap needs owner confirmation',()=>{
  const s=fresh(),u=s.units[4];handle(s,u,'gu','functional',{faults:['heat']});handle(s,u,'chen','unfixable',{note:'Broken board'});
  assert.equal(u.stage,'scrapReview');assert.throws(()=>claim(s,'chen','scrapReview',[u],now));
  handle(s,u,'manager','resume',{note:'Test spare board'});handle(s,u,'chen','unfixable',{note:'No suitable board'});handle(s,u,'manager','approve');
  assert.equal(u.wh,'');assert.equal(u.stage,'scrap');
});
test('site days respect daylight saving boundaries',()=>{
  const s=fresh();
  assert.equal(siteDay('2026-11-22T14:00Z',s.zone),'2026-11-23');
  for(const [d,h] of [['2026-10-04',23],['2026-04-05',25]]){const [a,z]=dayBounds(d,s.zone);assert.equal((z-a)/3600000,h);}
});
test('legacy units and draft retain asset numbers and source records',()=>{
  const s=migrateLegacy([{n:73,receipt:'r',serial:'A',batch:'R',supplier:'Old',warehouseId:1,inspection:{from:'inspect',to:'clean',warehouseId:1,note:'Old pass'}}],[{n:1,name:'W'}],[{key:'draft',lines:[{brand:'A'}]}],{inspect:1});
  assert.equal(s.units[0].stage,'triage');assert.equal(s.next,74);assert.equal(s.units[0].history.at(-1).note,'Old pass');assert.equal(s.receipts.length,2);
});
test('upgrade retires the verification queue and leaves posted costs and historical events intact',()=>{
  const s=fresh();s.version=2;
  const u=s.units[0];u.stage='prep';u.prepOwner='gu';u.owner='gu';
  s.policy={gu:{prep:'edit'}};s.routes.prep='qa';
  const receipts=structuredClone(s.receipts),history=structuredClone(u.history);
  u.unitPrice=27.50;
  upgradeWorkflow(s);
  assert.equal(u.stage,'clean');assert.equal(u.wh,s.routes.clean);assert.equal(u.unitPrice,27.50);
  assert.deepEqual(u.history,history);assert.deepEqual(s.receipts,receipts);
  assert.ok(!('prep' in s.routes)&&!s.policy&&!('prepOwner' in u));
  handle(s,u,'lin','cleaned',{prep:{...u.prep,wipe:'blank'}});assert.equal(u.stage,'ready');
});

test('changing a device from laptop to desktop clears screen and battery specs, and failed claim/complete mutate nothing',()=>{
  const s=fresh(),u=s.units[0];
  const beforeClaim=structuredClone(s);
  assert.throws(()=>claim(s,'zhou','inspect',[{n:u.n,revision:u.revision},{n:999,revision:0}],now));
  assert.deepEqual(s,beforeClaim);
  claim(s,'zhou','inspect',[{n:u.n,revision:u.revision}],now);
  const beforeComplete=structuredClone(s);
  assert.throws(()=>complete(s,'zhou','inspect',[{...formFor(u,'inspect'),result:'pass',type:'laptop',brand:'X',model:'Y',serial:'SN-MUT',spec:{cpu:'',ram:'',disk:''}}],now));
  assert.deepEqual(s,beforeComplete);
  complete(s,'zhou','inspect',[{...formFor(u,'inspect'),result:'fail',type:'laptop',brand:'Dell',model:'5420',spec:{cpu:'i5',ram:'16GB',disk:'256GB',screen:'14 FHD',battery:'90%'},faults:['black']}],now);
  handle(s,u,'chen','fixed',{note:'Fixed'});
  handle(s,u,'zhou','pass',{type:'desktop',brand:'Dell',model:'OptiPlex',spec:{cpu:'i5',ram:'16GB',disk:'256GB'}});
  assert.equal(u.type,'desktop');assert.equal(u.spec.screen,'');assert.equal(u.spec.battery,'');
});

test('v2 and v3 workspaces can derive missing roles and omitted work fields preserve recorded hardware',()=>{
  for(const version of [2,3]){
    const upgraded=upgradeWorkflow({version,units:[],routes:{},receipts:[],policy:{zhou:{refine:'edit'}}});
    assert.equal(upgraded.roles.zhou,'refine');assert.equal(upgraded.version,6);
  }
  const s=fresh(),u=s.units[2];u.stage='repair';u.owner='chen';u.serial='0001';u.spec={cpu:'i5',ram:'16G',disk:'256G'};
  complete(s,'chen','repair',[{n:u.n,revision:u.revision,result:'fixed',note:'Power fixed'}],now);
  assert.equal(u.spec.cpu,'i5');claim(s,'zhou','inspect',[u],now);
  complete(s,'zhou','inspect',[{n:u.n,revision:u.revision,result:'pass',type:'laptop',brand:'Dell',model:'T14'}],now);
  assert.equal(u.serial,'0001');assert.equal(u.spec.disk,'256G');
});
