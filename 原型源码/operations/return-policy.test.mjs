import {test} from 'node:test';
import assert from 'node:assert/strict';
import {effectScope, reactive, ref} from 'vue';
import {readReturnPolicy, saveReturnPolicy, snapshotReturnPolicy, useReturnPolicy} from './return-policy.mjs';

const at = '2026-12-04T03:05:00.000Z';
function mindDraft(state, channel='Shopify') {
  return {...readReturnPolicy(state,channel), changeOfMind:'accept', windowDays:'14', returnPostage:'buyer',
    conditions:'Retain the supplied charger.', caseNotes:'Check the dispatch note.'};
}

test('older workspaces have undecided drafts without mutating storage and editable terms are isolated per channel', () => {
  const state = {};
  const old = readReturnPolicy(state,'Shopify');
  assert.equal(old.revision,0);
  assert.equal(old.windowDays,null);
  assert.equal(old.returnPostage,'undecided');
  assert.deepEqual(state,{});
  saveReturnPolicy(state,'manager',mindDraft(state),at);
  const saved = readReturnPolicy(state,'Shopify');
  assert.equal(saved.windowDays,14);
  assert.equal(saved.updatedAt,at);
  assert.equal(saved.revision,1);
  assert.equal(readReturnPolicy(state,'Amazon AU').revision,0);
  saveReturnPolicy(state,'manager',mindDraft(state,'Amazon AU'),at);
  assert.equal(state.returnPolicies.Shopify.revision,1);
  assert.equal(readReturnPolicy(state,'eBay AU').changeOfMind,'undecided');
});

test('rules reject unauthorized, stale and invalid saves without partial writes', () => {
  const state={};
  const stale=mindDraft(state);
  for (const days of [-1,0,1.5,'1e2','infinite']) {
    assert.throws(() => saveReturnPolicy(state,'manager',{...stale,windowDays:days}),/正整数/);
  }
  assert.throws(() => saveReturnPolicy(state,'worker',stale),/仅老板/);
  assert.throws(() => saveReturnPolicy(state,'manager',{...stale,channel:'Unknown'}),/销售渠道/);
  assert.throws(() => saveReturnPolicy(state,'manager',{...stale,returnPostage:'invalid'}),/有效/);
  assert.deepEqual(state,{});
  const before=saveReturnPolicy(state,'manager',stale,at);
  assert.throws(() => saveReturnPolicy(state,'manager',stale),/已更新/);
  assert.deepEqual(state.returnPolicies.Shopify,before);
  saveReturnPolicy(state,'manager',{...before,changeOfMind:'decline'},at);
  assert.equal(state.returnPolicies.Shopify.windowDays,null);
  assert.equal(state.returnPolicies.Shopify.returnPostage,'undecided');
});

test('case snapshot retains the exact policy revision and protects fault, transit and description claims from change-of-mind terms', () => {
  const state={};
  assert.equal(snapshotReturnPolicy(state,'eBay AU','changeOfMind').version,0);
  const draft=mindDraft(state,'eBay AU');
  draft.reasonNotes.fault='Compare serial number against test sheet.';
  saveReturnPolicy(state,'manager',draft,at);
  const mind=snapshotReturnPolicy(state,'eBay AU','changeOfMind');
  assert.equal(mind.version,1);
  assert.match(mind.summary,/14 天/);
  assert.match(mind.summaryEn,/Buyer pays/);
  assert.match(mind.summaryEn,/Retain the supplied charger/);
  for (const reason of ['fault','notAsDescribed','shippingDamage','other','unrecognized']) {
    const claim=snapshotReturnPolicy(state,'eBay AU',reason);
    assert.doesNotMatch(claim.summary + claim.summaryEn,/14 天|14 days|Buyer pays|Retain the supplied charger/);
    assert.match(claim.summaryEn,/consumer guarantees/);
    assert.match(claim.summaryEn,/Check the dispatch note/);
    if (reason === 'fault') assert.match(claim.summaryEn,/Compare serial number/);
  }
  saveReturnPolicy(state,'manager',{...readReturnPolicy(state,'eBay AU'),windowDays:30},at);
  assert.equal(mind.version,1);
  assert.match(mind.summaryEn,/14 days/);
  assert.match(snapshotReturnPolicy(state,'eBay AU','changeOfMind').summaryEn,/30 days/);
});

test('long terms and instructions in previously saved policy records remain editable without losing text', () => {
  const state={};
  const draft=mindDraft(state);
  draft.conditions='完整条件'.repeat(1100) + '条件结尾';
  draft.caseNotes='核对说明'.repeat(1100) + '核对结尾';
  draft.reasonNotes.changeOfMind='操作提示'.repeat(1100) + '操作结尾';
  saveReturnPolicy(state,'manager',draft,at);
  const snapshot=snapshotReturnPolicy(state,'Shopify','changeOfMind');
  for (const summary of [snapshot.summary,snapshot.summaryEn]) {
    assert.ok(summary.includes(draft.conditions));
    assert.ok(summary.includes(draft.reasonNotes.changeOfMind));
    assert.ok(summary.endsWith(draft.caseNotes));
  }
  const reopened = readReturnPolicy(JSON.parse(JSON.stringify(state)), 'Shopify');
  const updated = saveReturnPolicy(state,'manager',{...reopened,windowDays:21},at);
  assert.equal(updated.conditions,draft.conditions);
  assert.equal(updated.caseNotes,draft.caseNotes);
  assert.equal(updated.reasonNotes.changeOfMind,draft.reasonNotes.changeOfMind);
});

test('owner editor preserves channel edits, handles remote revisions and prevents an old edit entering another workspace', async t => {
  const scope=effectScope();
  t.after(() => scope.stop());
  const state=ref({}), which=ref('demo'), page=ref('settingsReturnPolicy'), actor=ref('manager');
  let applied=0, authorizedSave, afterSave;
  const editor=scope.run(() => reactive(useReturnPolicy({state,which,page,actor,t:(zh,en)=>en,notify:()=>{},
    change:(fn,after)=>{authorizedSave=fn; afterSave=after; applied++;}})));
  editor.form.changeOfMind='accept';
  editor.form.windowDays='21';
  page.value='commerceReturns';
  editor.save();
  assert.equal(applied,0);
  page.value='settingsReturnPolicy';
  editor.channel='eBay AU';
  assert.equal(editor.form.changeOfMind,'undecided');
  editor.channel='Shopify';
  assert.equal(editor.form.windowDays,'21');
  const other={};
  saveReturnPolicy(other,'manager',mindDraft(other),at);
  state.value=other;
  assert.equal(editor.conflicted,true);
  editor.save();
  assert.equal(applied,0);
  editor.reset();
  assert.equal(editor.form.windowDays,14);
  editor.form.windowDays=28;
  editor.save();
  const candidate=JSON.parse(JSON.stringify(state.value));
  authorizedSave(candidate);
  state.value=candidate;
  afterSave();
  assert.equal(editor.saved.revision,2);
  assert.equal(editor.dirty,false);
  editor.form.windowDays=35;
  editor.save();
  which.value='live';
  state.value={};
  assert.throws(() => authorizedSave(state.value), /工作区已切换/);
  assert.equal(editor.dirty,false);
  assert.equal(editor.form.windowDays,null);
  actor.value='worker';
  editor.save();
  assert.equal(applied,2);
});
