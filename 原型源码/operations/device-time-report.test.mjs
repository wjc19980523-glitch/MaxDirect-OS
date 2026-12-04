import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState,fromLocal} from './model.mjs';
import {calendarDraft,saveWorkCalendar} from './work-calendar.mjs';
import {saveTaskCorrection} from './task-corrections.mjs';
import {taskRecords} from './task-hours.mjs';
import {deviceTimeReport} from './device-time-report.mjs';

const min=60000,zone='Australia/Sydney';
const at=time=>fromLocal('2026-11-30T'+time,zone),asOf=Date.parse(at('14:00'));
const receive=(time,stage='inspect')=>({kind:'receive',at:at(time),to:stage,by:'manager'});
const claim=(time,from='inspect',by='zhou')=>({kind:'claim',at:at(time),from,by});
const done=(time,from,to,by='zhou')=>({kind:'complete',at:at(time),from,to,by});
const unit=(n,stage,history,owner='')=>({n,stage,history,owner,revision:0,receipt:'receipt'});
const state=units=>({...emptyState(),units,receipts:[{id:'receipt',batch:'B-27'}]});

test('batch claims share working time, never queued wait; a correction only changes the affected staff time',()=>{
  const operations=[receive('11:20'),claim('11:30'),done('13:30','inspect','triage')];
  const s=state([unit(1,'triage',operations),unit(2,'triage',structuredClone(operations))]);
  saveWorkCalendar(s,'manager',{revision:0,rule:calendarDraft(zone,'2026-11-01'),exceptions:[]},at('14:00'));
  const before=deviceTimeReport(s,asOf);
  for(const row of before){
    assert.deepEqual([row.elapsedMs/min,row.countedMs/min,row.waitMs/min],[160,30,40]);
    assert.equal(row.stages[0].waitMs,10*min);assert.equal(row.stages[1].countedMs,null);assert.equal(row.stages[1].timed,false);
  }
  const r=taskRecords(s.units)[0];
  saveTaskCorrection(s,'manager',{n:1,taskId:r.id,revision:0,timingToken:r.timingToken,zone,mode:'set',end:'2026-11-30T12:00',reason:'Confirmed finish time'},at('14:00'));
  const rows=deviceTimeReport(s,asOf,taskRecords(s.units));
  assert.deepEqual(rows.map(r=>r.countedMs/min),[15,30]);assert.deepEqual(rows.map(r=>r.waitMs/min),[40,40]);
  assert.equal(rows[0].elapsedMs,before[0].elapsedMs);
  for(const row of rows){
    const [round]=row.stages.find(p=>p.stage==='inspect').rounds;
    const [segment]=round.segments;
    assert.deepEqual([segment.by,segment.claimedAt,segment.endedAt],['zhou',at('11:30'),at('13:30')]);
    assert.equal(segment.heldMs,120*min);
    assert.equal(segment.countedMs,row.countedMs);
    assert.equal(round.countedMs,segment.countedMs);
  }
});

test('repeat visits aggregate without losing wait or owner decision stages; scrap stops the clock',()=>{
  const history=[receive('08:00'),claim('08:15'),done('08:30','inspect','repair'),
    claim('08:40','repair','gu'),done('09:05','repair','inspect','gu'),
    claim('09:10'),done('09:15','inspect','repair'),claim('09:20','repair','gu'),done('09:40','repair','scrapReview','gu'),
    claim('09:55','scrapReview','manager'),done('10:00','scrapReview','scrap','manager')];
  const [r]=deviceTimeReport(state([unit(1,'scrap',history)]),asOf);
  assert.deepEqual([r.elapsedMs/min,r.countedMs/min,r.waitMs/min,r.rework,r.finishedAt],[120,65,50,2,at('10:00')]);
  assert.deepEqual(r.stages.map(s=>[s.stage,s.visits,s.rework,s.elapsedMs/min]),[['inspect',2,1,40],['repair',2,1,60],['scrapReview',1,0,20]]);
});

test('released time and reclaims follow the device; another queued claim has zero counted work and no unclaimed wait after claim',()=>{
  const base=[receive('08:00'),claim('09:00')];
  const s=state([unit(1,'inspect',[...base,{kind:'release',at:at('09:10'),from:'inspect',previousOwner:'zhou',by:'manager'},claim('09:30','inspect','gu')],'gu'),
    unit(2,'inspect',base,'zhou'),unit(3,'inspect',base,'zhou'),unit(4,'inspect',[receive('08:00')])]);
  const rows=deviceTimeReport(s,Date.parse(at('10:00')));
  assert.deepEqual(rows.map(r=>[r.countedMs/min,r.waitMs/min]),[[40,80],[50,60],[0,60],[0,120]]);
});

test('ready and sold stop at the same first ready event; selling never fills a missing ready timestamp',()=>{
  const history=[receive('08:00'),claim('08:10'),done('08:30','inspect','triage'),claim('08:35','triage','manager'),
    done('08:35','triage','clean','manager'),claim('08:40','clean','lin'),done('09:00','clean','ready','lin')];
  const sold={kind:'sale',at:at('13:00'),from:'ready',to:'sold',by:'manager'};
  const rows=deviceTimeReport(state([unit(1,'ready',history),unit(2,'sold',[...history,sold]),unit(3,'sold',[receive('08:00'),sold])]),asOf);
  assert.deepEqual(rows.map(r=>r.elapsedMs),[60*min,60*min,null]);assert.deepEqual(rows.map(r=>r.soldAt),[null,at('13:00'),at('13:00')]);
  assert.equal(rows[2].waitMs,null);assert.equal(rows[2].countedMs,null);
});

test('a physical return restarts inspection without counting time on the shelf or with the buyer',()=>{
  const sold=time=>({kind:'sale',at:at(time),from:'ready',to:'sold',by:'manager'});
  const returned=time=>({kind:'returnReceive',at:at(time),from:'sold',to:'inspect',by:'manager'});
  const first=[receive('08:00'),claim('08:10'),done('08:30','inspect','ready'),sold('09:00')];
  const receivedBack=[...first,returned('13:00')];
  const row=(stage,history,now)=>deviceTimeReport(state([unit(1,stage,history)]),Date.parse(at(now)))[0];
  const waiting=row('inspect',receivedBack,'13:15');
  assert.deepEqual([waiting.receivedAt,waiting.finishedAt,waiting.soldAt,waiting.elapsedMs/min,waiting.waitMs/min,waiting.countedMs/min],
    [at('08:00'),null,null,45,25,20]);
  assert.deepEqual(waiting.stages[0].rounds.map(r=>[r.status,r.enteredAt,r.rework]),
    [['complete',at('08:00'),false],['waiting',at('13:00'),false]]);
  const secondSale=[...receivedBack,claim('13:05'),done('13:20','inspect','ready'),sold('13:40')];
  const resold=row('sold',secondSale,'14:00');
  assert.deepEqual([resold.finishedAt,resold.soldAt,resold.elapsedMs/min,resold.waitMs/min,resold.countedMs/min],
    [at('13:20'),at('13:40'),50,15,35]);
  const thirdCycle=row('inspect',[...secondSale,returned('13:45')],'14:00');
  assert.deepEqual([thirdCycle.soldAt,thirdCycle.elapsedMs/min,thirdCycle.waitMs/min,thirdCycle.stages[0].visits],
    [null,65,30,3]);
});

test('a legacy sale without a recorded finish does not block known waiting time on its return',()=>{
  const s=state([unit(1,'inspect',[receive('08:00'),{kind:'sale',at:at('09:00')},
    {kind:'returnReceive',at:at('13:00'),to:'inspect'}])]);
  const [row]=deviceTimeReport(s,asOf);
  assert.equal(row.elapsedMs,null);
  const last=row.stages[0].rounds.at(-1);
  assert.deepEqual([last.status,last.enteredAt,last.waitMs],['waiting',at('13:00'),60*min]);
});

test('incomplete and legacy records preserve known parts; a date-only receipt does not invent a midnight timestamp',()=>{
  const broken=[receive('08:00'),claim('08:10'),done('08:25','inspect','repair'),done('09:05','repair','inspect')];
  const legacy=unit(2,'ready',[{kind:'receive',at:'2026-11-30',to:'inspect'}, {kind:'legacy',at:at('11:00'),from:'inspect',to:'ready'}]);
  const s=state([unit(1,'inspect',broken),legacy,unit(3,'inspect',null)]);
  const original=structuredClone(s);
  const [partial,old,missing]=deviceTimeReport(s,asOf);
  assert.equal(partial.elapsedMs,360*min);assert.equal(partial.countedMs,null);assert.equal(partial.knownCountedMs,15*min);
  assert.equal(partial.waitMs,null);assert.equal(partial.knownWaitMs,(10+295)*min);
  assert.equal(old.receivedAt,null);assert.equal(old.elapsedMs,null);assert.equal(old.countedMs,null);assert.equal(old.finishedAt,at('11:00'));
  assert.equal(missing.countedMs,null);assert.equal(missing.waitMs,null);assert.deepEqual(s,original);
});

test('out-of-order and future event timestamps cannot produce false turnaround, labour or waiting totals',()=>{
  const rows=deviceTimeReport(state([
    unit(1,'ready',[receive('10:00'),claim('08:00'),done('11:00','inspect','ready')]),
    unit(2,'ready',[receive('10:00'),claim('11:00'),done('15:00','inspect','ready')]),
    unit(3,'inspect',[receive('15:00')]),
    unit(4,'inspect',[receive('10:00')],'gu'),
    unit(5,'inspect',[receive('10:00'),{kind:'claim',by:'gu',at:at('11:00')}],'gu')
  ]),asOf);
  for(const r of rows.slice(0,4))assert.deepEqual([r.countedMs,r.waitMs],[null,null]);
  assert.equal(rows[4].countedMs,null);assert.equal(rows[4].waitMs,60*min);
  assert.deepEqual(rows.map(r=>r.elapsedMs),[null,null,null,4*60*min,4*60*min]);
  assert.equal(rows[0].knownCountedMs,0);assert.equal(rows[1].finishedAt,null);
  assert.equal(rows[2].receivedAt,null);assert.equal(rows[3].stages[0].countedMs,null);
});

test('linked handoff adjusts both devices; missing array entries do not shift historical correction IDs',()=>{
  const s=state([
    unit(1,'triage',[receive('08:50'),null,claim('09:00'),done('09:30','inspect','triage')]),
    unit(2,'triage',[receive('08:50'),claim('09:00'),done('09:40','inspect','triage')])
  ]);
  const first=taskRecords(s.units)[0];
  assert.equal(first.id,'1-2');
  saveTaskCorrection(s,'manager',{n:1,taskId:first.id,revision:0,timingToken:first.timingToken,zone,mode:'set',scope:'next',end:'2026-11-30T09:15',reason:'Joint handoff'},at('14:00'));
  const rows=deviceTimeReport(s,asOf);
  assert.deepEqual(rows.map(r=>r.countedMs/min),[15,25]);assert.deepEqual(rows.map(r=>r.waitMs/min),[280,270]);
  assert.deepEqual(rows.map(r=>r.stages[0].rounds[0].segments[0].countedMs/min),[15,25]);
});

test('one release and handoff stays within a visit, and rework retains a separate outcome and handler',()=>{
  const released={kind:'release',at:at('09:10'),from:'inspect',previousOwner:'zhou',by:'manager'};
  const history=[receive('09:00'),claim('09:05'),released,claim('09:10','inspect','gu'),
    {...done('09:20','inspect','repair','gu'),result:'fail',note:'No power'},
    claim('09:20','repair','chen'),{...done('09:35','repair','inspect','chen'),result:'fixed',note:'Replaced battery'},
    claim('09:40','inspect','gu'),{...done('09:50','inspect','triage','gu'),result:'pass',note:'Power restored',rework:true}];
  const [row]=deviceTimeReport(state([unit(1,'triage',history)]),asOf);
  const part=row.stages.find(p=>p.stage==='inspect');
  assert.deepEqual(new Set(part.people),new Set(['zhou','gu']));
  assert.equal(part.people.length,2);
  assert.deepEqual(part.rounds.map(r=>[r.number,r.rework,r.enteredAt,r.endedAt,r.status,r.result,r.to,r.note]),[
    [1,false,at('09:00'),at('09:20'),'complete','fail','repair','No power'],
    [2,true,at('09:35'),at('09:50'),'complete','pass','triage','Power restored']
  ]);
  assert.deepEqual(part.rounds.map(r=>[r.elapsedMs/min,r.waitMs/min,r.countedMs/min]),[[20,5,15],[15,5,10]]);
  assert.deepEqual(part.rounds.flatMap(r=>r.segments.map(p=>[p.by,p.status,p.claimedAt,p.endedAt,p.heldMs/min,p.countedMs/min])),[
    ['zhou','released',at('09:05'),at('09:10'),5,5],
    ['gu','complete',at('09:10'),at('09:20'),10,10],
    ['gu','complete',at('09:40'),at('09:50'),10,10]
  ]);
  assert.equal(part.rounds.reduce((sum,r)=>sum+r.countedMs,0),part.countedMs);
});

test('routing attributes its observed holding time to the owner, and an unclaimed next stage has no handler',()=>{
  const history=[receive('09:00'),claim('09:00'),done('09:10','inspect','triage'),
    claim('09:13','triage','manager'),{...done('09:17','triage','recheck','manager'),result:'normal'}];
  const [row]=deviceTimeReport(state([unit(1,'recheck',history)]),Date.parse(at('09:25')));
  const ownerStage=row.stages.find(p=>p.stage==='triage'),[routing]=ownerStage.rounds,[owner]=routing.segments;
  assert.deepEqual(ownerStage.people,['manager']);
  assert.deepEqual([owner.by,owner.status,owner.claimedAt,owner.endedAt,owner.heldMs,owner.countedMs],
    ['manager','complete',at('09:13'),at('09:17'),4*min,null]);
  assert.deepEqual([routing.elapsedMs,routing.waitMs,routing.countedMs],[7*min,3*min,null]);
  const next=row.stages.find(p=>p.stage==='recheck'),[waiting]=next.rounds;
  assert.deepEqual(next.people,[]);
  assert.deepEqual([waiting.status,waiting.enteredAt,waiting.endedAt,waiting.elapsedMs,waiting.waitMs,waiting.segments],
    ['waiting',at('09:17'),null,8*min,8*min,[]]);
});

test('a second visit already in progress has its own rework record even when both claims have the same timestamp',()=>{
  const history=[receive('08:55'),claim('09:00'),done('09:00','inspect','repair'),
    claim('09:00','repair','gu'),done('09:00','repair','inspect','gu'),claim('09:00')];
  const [row]=deviceTimeReport(state([unit(1,'inspect',history,'zhou')]),Date.parse(at('09:10')));
  const inspect=row.stages.find(p=>p.stage==='inspect');
  assert.deepEqual(inspect.people,['zhou']);
  assert.equal(inspect.rework,1);
  assert.equal(row.rework,1);
  assert.deepEqual(inspect.rounds.map(r=>[r.rework,r.status,r.elapsedMs,r.countedMs,r.segments.length]),[
    [false,'complete',5*min,0,1],[true,'active',10*min,10*min,1]
  ]);
  assert.deepEqual(inspect.rounds.map(r=>r.segments[0].countedMs),[0,10*min]);
});

test('an active batch claim can be queued with zero counted time, and a missing claim preserves only known submission evidence',()=>{
  const common=[receive('09:00'),claim('09:05')];
  const rows=deviceTimeReport(state([unit(1,'inspect',common,'zhou'),unit(2,'inspect',structuredClone(common),'zhou'),
    unit(3,'triage',[receive('08:45'),done('09:00','inspect','triage','gu')])]),Date.parse(at('09:15')));
  const active=rows.slice(0,2).map(row=>row.stages[0].rounds[0]);
  for(const round of active){
    assert.deepEqual([round.status,round.endedAt,round.waitMs],['active',null,5*min]);
    const [worker]=round.segments;
    assert.deepEqual([worker.by,worker.status,worker.endedAt,worker.heldMs],['zhou','active',null,10*min]);
  }
  assert.deepEqual(active.map(r=>r.segments[0].countedMs),[10*min,0]);
  const missing=rows[2].stages[0],[round]=missing.rounds,[submitted]=round.segments;
  assert.deepEqual(missing.people,['gu']);
  assert.deepEqual([round.countedMs,round.waitMs,submitted.by,submitted.claimedAt,submitted.endedAt,submitted.heldMs,submitted.countedMs],
    [null,null,'gu',null,at('09:00'),null,null]);
});
