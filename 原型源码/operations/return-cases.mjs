import {computed, ref, watch} from 'vue';
import {check} from './model.mjs';

const reasons = {fault:['设备故障','Device fault'],notAsDescribed:['描述不符','Not as described'],
  shippingDamage:['运输损坏','Transit damage'],changeOfMind:['改变主意','Change of mind'],other:['其他','Other']};
const stages = {requested:['待审核','Pending review'],approved:['待收货','Awaiting receipt'],identityReview:['身份待复核','Identity review'],
  inspection:['隔离待验机','Quarantined for inspection'],completed:['已记录处置','Disposition recorded'],
  declined:['审核未通过','Request declined'],unreadable:['记录待核对','Record needs review']};
const findings = {fault:['确认设备故障','Fault confirmed'],damage:['确认损坏','Damage confirmed'],
  mismatch:['配置或描述不符','Specification mismatch'],noFault:['未发现故障','No fault found'],other:['其他验机结果','Other finding']};
const outcomes = {refund:['提请退款','Refer for refund'],replace:['提请换机','Refer for replacement'],
  repair:['安排维修评估','Refer for repair'],customer:['安排退回客户','Arrange return to customer'],review:['交由售后跟进','Refer for follow-up']};
const dispositions = {quarantine:['保留隔离','Keep quarantined'],repair:['待转维修','Pending repair transfer'],
  releaseReview:['待复核可售性','Pending resale review'],customer:['待寄回客户','Pending return shipment']};
const actionNames = {apply:['提交申请','Request filed'],review:['审核退货申请','Request reviewed'],
  receive:['收货并隔离','Received into quarantine'],identify:['人工复核身份','Identity reviewed'],finish:['完成验机并记录处置','Inspection and disposition recorded']};
const text = v => String(v ?? '').trim();
const sameId = (first, second) => !!text(first) && text(first).toUpperCase() === text(second).toUpperCase();
function field(value, max = 1000) {
  const cleaned = text(value);
  check(cleaned.length <= max,'输入内容过长，请缩短后重试','Entry too long. Shorten it and retry');
  return cleaned;
}
function snapshot(policy) {
  check(policy && (typeof policy.version === 'number' && Number.isFinite(policy.version) || typeof policy.version === 'string') &&
    text(policy.title) && typeof policy.summary === 'string' && text(policy.summary) &&
    (policy.summaryEn == null || typeof policy.summaryEn === 'string'), '未取得该渠道的退货规则草案','The channel return policy draft is unavailable');
  return {version:policy.version, title:field(policy.title, 200), titleEn:field(policy.titleEn || policy.title, 200),
    summary:policy.summary, summaryEn:policy.summaryEn || policy.summary};
}
function transition(item, previous, action, input, at) {
  const order = item?.order;
  check(order?.ref && order.tracking,'请先选择已模拟发货的订单行','Select a shipped demo order line');
  let changes, data;
  if (action === 'apply') {
    check(!previous,'该订单行已有退货申请','A return case already exists for this order line');
    check(Object.hasOwn(reasons,input.reason),'请选择退货原因','Choose a reason for return');
    const note = field(input.note);
    check(input.reason !== 'other' || note,'请说明其他退货原因','Describe the other reason for return');
    data = {reason:input.reason, note, policy:snapshot(input.policy)};
    changes = {id:'RMA-' + order.ref, channel:order.channel, orderRef:order.ref, asset:item.asset, sku:item.sku,
      serial:text(item.serial), reason:data.reason, policy:data.policy, stage:'requested'};
  } else {
    check(previous && previous.stage !== 'unreadable','请选择可处理的退货申请','Select a valid return case');
    if (action === 'review') {
      check(previous.stage === 'requested' && ['approve','decline'].includes(input.decision),'请审核待处理的申请','Review a pending request');
      const note = field(input.note);
      check(input.decision !== 'decline' || note,'请记录未通过的具体原因','Record the reason for declining');
      data = {decision:input.decision,note};
      changes = {stage:input.decision === 'approve'?'approved':'declined'};
    } else if (action === 'receive' || action === 'identify') {
      const review = action === 'identify';
      check(previous.stage === (review?'identityReview':'approved'),'当前状态无法执行此操作','The case is not ready for this action');
      const serial = field(input.serial, 128), asset = field(input.asset, 128), note = field(input.note);
      const assetMismatch = asset && !sameId(asset, previous.asset);
      const matched = !assetMismatch && (previous.serial ? sameId(serial, previous.serial) : review && sameId(asset, previous.asset));
      if (review) {
        check(matched, '标识仍与原订单不符，请核对实物后更正','The identifier still differs from the order. Check the device');
        check(note,'请记录更正或人工核验的依据','Explain how the identity was corrected or verified');
      }
      data = {serial,asset,note};
      changes = {stage:matched?'inspection':'identityReview',receivedSerial:serial,receivedAsset:asset,
        identity:matched?(previous.serial?'serial':'manual'):'pending',disposition:'quarantine'};
    } else {
      check(action === 'finish' && previous.stage === 'inspection','请先完成收货及设备身份核对','Receive and verify the device before inspection');
      check(Object.hasOwn(findings,input.finding) && Object.hasOwn(outcomes,input.outcome) && Object.hasOwn(dispositions,input.disposition),
        '请填写验机结果、售后处理和设备去向','Select the inspection finding, customer outcome and device disposition');
      const note = field(input.note);
      check(note,'请填写实际检查项目与结果说明','Describe the checks performed and their results');
      data = {finding:input.finding,outcome:input.outcome,disposition:input.disposition,note};
      changes = {...data, stage:'completed'};
    }
  }
  return {...previous,...changes,events:[...(previous?.events || []),{action,at,data}]};
}

export function applyReturnAction(ledger, key, action, input = {}, at = new Date().toISOString()) {
  const item = ledger.items.find(row => row.key === key);
  const record = transition(item,item?.order?.returnCase,action,input,at);
  item.order.returnCase = record;
  return record;
}

export function restoreReturnCase(item, saved) {
  if (saved == null || !item.order) return;
  try {
    check(saved.orderRef === item.order.ref && saved.asset === item.asset && saved.sku === item.sku && saved.channel === item.order.channel &&
      Array.isArray(saved.events) && saved.events.length > 0 && saved.events.length <= 5, '退货记录不匹配','Return record mismatch');
    let record;
    for (const event of saved.events) {
      check(typeof event.at === 'string' && Number.isFinite(Date.parse(event.at)),'时间戳无效','Invalid timestamp');
      record = transition(item,record,event.action,event.data,event.at);
    }
    item.order.returnCase = record;
  } catch {
    // Block another application for a line whose saved history cannot be reconstructed.
    item.order.returnCase = {id:'RMA-' + item.order.ref,stage:'unreadable',events:[]};
  }
}

function blankForm() {
  return {reason:'', applicationNote:'', decision:'approve', reviewNote:'', receivedSerial:'', receivedAsset:'',
    identityNote:'', finding:'', inspectionNote:'', outcome:'', disposition:'quarantine'};
}
export function useReturnCases({commerce, t, policyFor, openRehearsal}) {
  const selected = ref(''), form = ref(blankForm()), error = ref('');
  const shipped = computed(() => commerce.rehearsalItems.filter(item => !!item.order?.tracking));
  const current = computed(() => shipped.value.find(item => item.key === selected.value) || shipped.value[0]);
  const record = computed(() => current.value?.order?.returnCase || null);
  const draftPolicy = computed(() => current.value && form.value.reason && !record.value ?
    policyFor(current.value.order.channel,form.value.reason) : null);
  const caseCount = computed(() => shipped.value.filter(item => item.order.returnCase).length);
  const label = (map,key) => map[key] ? t(...map[key]) : '—';
  const options = map => Object.entries(map).map(([value,names]) => ({value,label:t(...names)}));
  const itemOptions = computed(() => shipped.value.map(item => ({value:item.key,
    label:[item.order.ref,item.order.channel,item.asset,item.sku,item.order.returnCase?label(stages,item.order.returnCase.stage):t('可申请','Eligible')].join(' · ')})));
  function resetForm() {
    form.value = {...blankForm(),receivedSerial:record.value?.receivedSerial || '',receivedAsset:record.value?.receivedAsset || ''};
    error.value = '';
  }
  function selectItem(key) { selected.value = key || ''; resetForm(); }
  function resetView() { selectItem(''); }
  function submit(action) {
    if (!current.value) return;
    const value = form.value;
    const payloads = {
      apply:{reason:value.reason,note:value.applicationNote,policy:draftPolicy.value},
      review:{decision:value.decision,note:value.reviewNote},
      receive:{serial:value.receivedSerial,asset:value.receivedAsset},
      identify:{serial:value.receivedSerial,asset:value.receivedAsset,note:value.identityNote},
      finish:{finding:value.finding,outcome:value.outcome,disposition:value.disposition,note:value.inspectionNote}
    };
    try {
      commerce.rehearsalReturn(current.value.key,action,payloads[action]);
      resetForm();
    } catch (e) {
      const [zh,en] = String(e.message || '').split('|');
      error.value = en?t(zh,en):t('保存失败，请重新选择订单后重试。','Could not save. Select the order again and retry.');
    }
  }
  watch(() => current.value?.key,resetForm,{flush:'sync'});
  return {form,error,current,record,draftPolicy,caseCount,itemOptions,selectItem,resetView,submit,openRehearsal,
    stageLabel:key=>label(stages,key), reasonLabel:key=>label(reasons,key), findingLabel:key=>label(findings,key),
    outcomeLabel:key=>label(outcomes,key), dispositionLabel:key=>label(dispositions,key),actionLabel:key=>label(actionNames,key),
    reasons:computed(()=>options(reasons)),findings:computed(()=>options(findings)),outcomes:computed(()=>options(outcomes)),
    dispositions:computed(()=>options(dispositions)),decisions:computed(()=>[{value:'approve',label:t('同意退回验机','Approve return for inspection')},
      {value:'decline',label:t('审核未通过','Decline request')}])};
}
