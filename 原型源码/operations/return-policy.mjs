import {computed, ref, watch} from 'vue';
import {check, requireBoss} from './model.mjs';
import {commerceChannels} from './commerce.mjs';

const mindLabels = {
  undecided:['待客户确认', 'Awaiting confirmation'], accept:['接受', 'Accepted'], decline:['不接受', 'Declined']
};
const postageLabels = {
  undecided:['待客户确认', 'Awaiting confirmation'], buyer:['买家承担', 'Buyer pays'], seller:['商家承担', 'Seller pays']
};
const reasons = {
  fault:['设备故障', 'Device fault', '核对序列号、出库检测记录和买家描述的故障现象。', 'Check the serial number, dispatch test results and reported symptoms.'],
  notAsDescribed:['货不对版', 'Item differs from listing', '对照下单时的配置、成色和已披露瑕疵，记录与实物的差异。', 'Compare the machine with its advertised specifications, condition and disclosed defects at the time of sale.'],
  shippingDamage:['运输损伤', 'Transit damage', '核对签收时间、外箱及设备照片，保留运单并记录损伤位置。', 'Check the delivery date, packaging and device photos. Keep the tracking number and record the damage.'],
  changeOfMind:['改变主意', 'Change of mind', '核对买家签收日期和下单时可见的退货承诺。', 'Check the delivery date and the return terms shown to the buyer at purchase.'],
  other:['其他原因', 'Other reason', '记录买家的诉求和订单证据，再确定处理方式。', 'Record the buyer’s request and order evidence before deciding how to proceed.']
};
const channelChecks = {
  Shopify:['对照 Shopify 订单及已有退货记录。', 'Check the Shopify order and any existing return.'],
  'eBay AU':['核对 eBay 退货案件编号及案件页显示的回复期限。', 'Check the eBay return case ID and response deadline shown in the case.'],
  'Amazon AU':['核对 Amazon 退货请求及订单的配送方。', 'Check the Amazon return request and who fulfilled the order.']
};
const copy = value => JSON.parse(JSON.stringify(value));
const note = value => typeof value === 'string' ? value.trim() : '';

export function readReturnPolicy(state, channel) {
  const saved = commerceChannels.includes(channel) ? state?.returnPolicies?.[channel] : null;
  return {channel, revision:saved?.revision ?? 0, updatedAt:saved?.updatedAt ?? '',
    changeOfMind:saved?.changeOfMind ?? 'undecided', windowDays:saved?.windowDays ?? null,
    returnPostage:saved?.returnPostage ?? 'undecided', conditions:saved?.conditions ?? '', caseNotes:saved?.caseNotes ?? '',
    reasonNotes:Object.fromEntries(Object.keys(reasons).map(key => [key, saved?.reasonNotes?.[key] ?? '']))};
}

export function saveReturnPolicy(state, actor, form, at = new Date().toISOString()) {
  requireBoss(actor);
  check(form && commerceChannels.includes(form.channel), '请选择有效的销售渠道', 'Choose a supported sales channel');
  const current = readReturnPolicy(state, form.channel);
  check(current.revision === form.revision, '这份规则已更新，请读取最新版后重新核对', 'This policy changed. Reload the saved draft and review your edits');
  check(Object.hasOwn(mindLabels, form.changeOfMind) && Object.hasOwn(postageLabels, form.returnPostage),
    '请选择有效的退货及运费选项', 'Choose valid return and postage options');
  let windowDays = null;
  if (form.changeOfMind !== 'decline' && form.windowDays != null && String(form.windowDays).trim() !== '') {
    const raw = String(form.windowDays).trim();
    windowDays = Number(raw);
    check(/^\d+$/.test(raw) && Number.isSafeInteger(windowDays) && windowDays > 0,
      '签收日起期限须为正整数，待定可留空', 'Use whole days greater than zero, or leave the window blank');
  }
  const record = {channel:form.channel, revision:current.revision + 1, updatedAt:at, changeOfMind:form.changeOfMind, windowDays,
    returnPostage:form.changeOfMind === 'decline' ? 'undecided' : form.returnPostage,
    conditions:note(form.conditions), caseNotes:note(form.caseNotes),
    reasonNotes:Object.fromEntries(Object.keys(reasons).map(key => [key, note(form.reasonNotes?.[key])]))};
  state.returnPolicies = {...state.returnPolicies, [form.channel]:record};
  return record;
}

export function snapshotReturnPolicy(state, channel, reason) {
  const policy = readReturnPolicy(state, channel);
  const key = Object.hasOwn(reasons, reason) ? reason : 'other';
  const [zh, en, zhStep, enStep] = reasons[key];
  const zhParts = [], enParts = [];
  if (key === 'changeOfMind') {
    zhParts.push('改变主意退货 · ' + mindLabels[policy.changeOfMind][0]);
    enParts.push('Change-of-mind returns · ' + mindLabels[policy.changeOfMind][1]);
    if (policy.changeOfMind !== 'decline') {
      zhParts.push(policy.windowDays == null ? '申请期限待定' : '签收后 ' + policy.windowDays + ' 天内申请',
        '退货运费 · ' + postageLabels[policy.returnPostage][0]);
      enParts.push(policy.windowDays == null ? 'Return window undecided' : 'Request within ' + policy.windowDays + ' days of delivery',
        'Return postage · ' + postageLabels[policy.returnPostage][1]);
    }
    if (policy.conditions) { zhParts.push(policy.conditions); enParts.push(policy.conditions); }
  } else {
    zhParts.push('按实际情况核对澳洲消费者保障及渠道案件要求。');
    enParts.push('Assess the circumstances under Australian consumer guarantees and the channel’s case requirements.');
  }
  zhParts.push(policy.reasonNotes[key] || zhStep, policy.caseNotes || channelChecks[channel]?.[0]);
  enParts.push(policy.reasonNotes[key] || enStep, policy.caseNotes || channelChecks[channel]?.[1]);
  return {version:policy.revision, title:channel + ' · ' + zh + ' · 内部草案',
    titleEn:channel + ' · ' + en + ' · Internal draft', summary:zhParts.filter(Boolean).join('\n'), summaryEn:enParts.filter(Boolean).join('\n')};
}

export function useReturnPolicy({state, which, page, actor, change, t, notify}) {
  const channel = ref('Shopify'), reason = ref('fault'), editors = ref({});
  const saved = computed(() => readReturnPolicy(state.value, channel.value));
  const entry = computed(() => editors.value[channel.value]);
  const changed = item => !!item && JSON.stringify(item.form) !== JSON.stringify(item.original);
  const dirty = computed(() => changed(entry.value));
  const conflicted = computed(() => dirty.value && saved.value.revision !== entry.value.original.revision);
  function reset() {
    if (actor.value !== 'manager') return;
    editors.value[channel.value] = {form:copy(saved.value), original:copy(saved.value)};
  }
  watch([which, actor], () => { editors.value = {}; channel.value = 'Shopify'; reason.value = 'fault'; }, {flush:'sync'});
  watch([saved, which, actor], () => { if (!changed(entry.value)) reset(); }, {immediate:true, flush:'sync'});

  function save() {
    if (actor.value !== 'manager' || page.value !== 'settingsReturnPolicy' || !dirty.value || conflicted.value) return;
    const workspace = which.value, form = copy(entry.value.form);
    return change(current => {
      check(which.value === workspace && page.value === 'settingsReturnPolicy', '设置页面或工作区已切换，请重新核对草案', 'The settings page or workspace changed. Review the draft again');
      saveReturnPolicy(current, actor.value, form);
    }, () => {
      if (which.value !== workspace || actor.value !== 'manager') return;
      const current = readReturnPolicy(state.value, form.channel);
      const editor = editors.value[form.channel];
      if (editor && JSON.stringify(editor.form) === JSON.stringify(form)) {
        editors.value[form.channel] = {form:copy(current), original:copy(current)};
      } else if (editor) {
        editor.original = copy(current);
        editor.form.revision = current.revision;
        editor.form.updatedAt = current.updatedAt;
      }
      notify('渠道退货草案已保存', 'Channel return draft saved');
    });
  }
  const options = labels => Object.entries(labels).map(([value, words]) => ({value, label:t(words[0],words[1])}));
  return {channel, channels:commerceChannels, reason, form:computed(() => entry.value?.form), saved, dirty, conflicted, reset, save,
    mindOptions:computed(() => options(mindLabels)), postageOptions:computed(() => options(postageLabels)),
    reasonOptions:computed(() => options(reasons)),
    reasonHint:computed(() => t(reasons[reason.value][2], reasons[reason.value][3])),
    channelHint:computed(() => t(...channelChecks[channel.value]))};
}
