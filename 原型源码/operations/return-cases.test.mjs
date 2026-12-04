import test from 'node:test';
import assert from 'node:assert/strict';
import {effectScope, reactive} from 'vue';
import {applyReturnAction, restoreReturnCase, useReturnCases} from './return-cases.mjs';
import {bindDemoSku, demoComputer, emptyRehearsal, readRehearsal, reserveDemoComputer, shipDemoComputer} from './commerce.mjs';

const policy = {version:2,title:'草案',titleEn:'Draft',summary:'按故障申请人工核验。',summaryEn:'Review fault manually.'};
const demo = {...demoComputer,serial:'AU-SN-55'};
function build(device=demo,shipped=true) {
  const ledger = emptyRehearsal();
  bindDemoSku(ledger,device,'PC-001');
  reserveDemoComputer(ledger,device.key,'eBay AU');
  if (shipped) shipDemoComputer(ledger,device.key,'PARCEL-1');
  const run = (type,data) => applyReturnAction(ledger,device.key,type,data);
  return {ledger,item:ledger.items[0],run};
}
const inspection = {finding:'fault',outcome:'refund',disposition:'quarantine',note:'充电端口两次断电。'};

test('retains full bilingual policy drafts including long conditions through ledger restore', () => {
  const {ledger,run} = build();
  const long = {...policy,summary:'附加信息'.repeat(1400)+' · 最终条款',summaryEn:'Condition '.repeat(600)+'Final condition'};
  run('apply',{reason:'changeOfMind',policy:long});
  const saved = readRehearsal(JSON.stringify(ledger)).items[0].order.returnCase;
  assert.equal(saved.policy.summary,long.summary);
  assert.equal(saved.policy.summaryEn,long.summaryEn);
});

test('one shipped line can have one case, snapshots channel rules and never creates an external refund or warehouse transaction', () => {
  const {ledger,run,item} = build(demo,false);
  assert.throws(()=>run('apply',{reason:'fault',policy}));
  shipDemoComputer(ledger,demo.key,'PARCEL-1');
  assert.throws(()=>run('apply',{reason:'other',note:'',policy}));
  const draft = {...policy};
  const created = run('apply',{reason:'fault',policy:draft});
  draft.summary = 'Changed after application';
  assert.equal(created.policy.summary,policy.summary);
  assert.equal(created.channel,'eBay AU');
  assert.equal(created.sku,'PC-001');
  assert.equal(created.asset,demo.asset);
  assert.equal(created.serial,demo.serial);
  assert.throws(()=>run('apply',{reason:'other',note:'again',policy}));
  assert.throws(()=>run('finish',inspection));
  assert.throws(()=>run('review',{decision:'decline',note:''}));
  const declined = run('review',{decision:'decline',note:'已按原购货凭证核对，记录有误。'});
  assert.equal(declined.stage,'declined');
  assert.throws(()=>run('receive',{serial:demo.serial}));
  assert.deepEqual(Object.keys(item.order).sort(),['channel','ref','returnCase','tracking']);
  assert.equal(item.order.tracking,'PARCEL-1');
});

test('a mismatching serial or conflicting asset label goes to quarantine until corrected and audited', () => {
  const {ledger,run,item} = build();
  run('apply',{reason:'notAsDescribed',policy});
  run('review',{decision:'approve',note:'请寄回所购机器。'});
  const held = run('receive',{serial:'another serial',asset:demo.asset});
  assert.equal(held.stage,'identityReview');
  assert.equal(held.disposition,'quarantine');
  assert.throws(()=>run('finish',inspection));
  assert.throws(()=>run('identify',{serial:'another serial',asset:demo.asset,note:'Reviewed'}));
  assert.throws(()=>run('identify',{serial:demo.serial,asset:'different',note:'Reviewed'}));
  assert.throws(()=>run('identify',{serial:demo.serial,asset:demo.asset,note:''}));
  const checked = run('identify',{serial:' au-sn-55 ',asset:demo.asset,note:'订正扫码录入并核对机身贴纸。'});
  assert.equal(checked.identity,'serial');
  assert.equal(checked.stage,'inspection');
  const completed = run('finish',inspection);
  assert.equal(completed.stage,'completed');
  assert.equal(completed.events[2].data.serial,'another serial');
  assert.throws(()=>run('finish',inspection));
  assert.deepEqual(readRehearsal(JSON.stringify(ledger)).items[0].order.returnCase,completed);
  const fresh = build().item;
  assert.equal(fresh.order.ref,item.order.ref);
  assert.equal(fresh.order.returnCase,undefined);
});

test('a missing manufacturer serial requires affirmative manual verification with the asset ID and supporting notes', () => {
  const {run,ledger} = build(demoComputer);
  run('apply',{reason:'changeOfMind',policy});
  run('review',{decision:'approve'});
  assert.equal(run('receive',{serial:'NEW-LABEL',asset:demoComputer.asset}).stage,'identityReview');
  assert.throws(()=>run('identify',{serial:'NEW-LABEL',asset:'',note:'Reviewed'}));
  const record = run('identify',{serial:'NEW-LABEL',asset:demoComputer.asset,note:'机身资产贴与原发货凭证一致。'});
  assert.equal(record.identity,'manual');
  assert.equal(record.serial,'');
  assert.throws(()=>run('finish',{...inspection,note:''}));
  run('finish',{...inspection,disposition:'releaseReview'});
  assert.equal(readRehearsal(JSON.stringify(ledger)).items[0].order.returnCase.disposition,'releaseReview');
  assert.equal(ledger.items[0].order.tracking,'PARCEL-1');
});

test('unreadable or misattached case history cannot reopen an order; a valid matching serial reaches inspection directly', () => {
  const {run,item} = build();
  run('apply',{reason:'shippingDamage',policy});
  run('review',{decision:'approve'});
  const original = run('receive',{serial:demo.serial});
  assert.equal(original.stage,'inspection');
  const second = build();
  restoreReturnCase(second.item,{...original,sku:'OTHER-SKU'});
  assert.equal(second.item.order.returnCase.stage,'unreadable');
  assert.throws(()=>second.run('apply',{reason:'fault',policy}));
  assert.equal(item.order.returnCase.id,'RMA-DEMO-0001');
});

test('switching items discards unsaved inputs and uses only the chosen shipped order and rule revision', () => {
  const first = build(), upcoming = build({...demoComputer,key:'not-yet-shipped'},false).item;
  const commerce = reactive({rehearsalItems:[first.item,upcoming],rehearsalReturn(key,type,data) {
    applyReturnAction({items:this.rehearsalItems},key,type,data);
  }});
  const scope = effectScope(), ui = scope.run(()=>reactive(useReturnCases({commerce,t:zh=>zh,policyFor:()=>policy,openRehearsal() {}})));
  assert.equal(ui.itemOptions.length,1);
  ui.selectItem(first.item.key);
  ui.form.reason = 'fault';
  assert.equal(ui.draftPolicy.version,2);
  ui.submit('apply');
  assert.equal(ui.record.stage,'requested');
  ui.form.reviewNote = 'private draft';
  ui.resetView();
  assert.equal(ui.form.reviewNote,'');
  assert.equal(ui.caseCount,1);
  scope.stop();
});
