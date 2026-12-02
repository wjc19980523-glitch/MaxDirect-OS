import {computed,ref,watch} from 'vue';
import {readManifestFile,prepareManifestReceipt,recognizeAttachment} from './manifest-file.mjs';
import {intakeIntent,applyIntakeChanges,intakeIssues,intakeFingerprint} from './assistant-intake.mjs';
import {attachmentSheetIndex,orderFileKind,parseOrders,prepareOrders,orderPlan} from './online-orders.mjs';
import {recognizedOrderTable} from './attachment-orders.mjs';
import {cents} from './pricing.mjs';
import {code} from './model.mjs';

export function useChatReceipt({state,boss,busy,connected,recognition,provider,questionPending,post,postSales,message,saleMessage,showSource,openPosted,scroll,t}){
  const phase=ref('idle'),name=ref(''),sheets=ref([]),sheet=ref(0),preview=ref(null),error=ref('');
  let generation=0,controller,prepared,source,fingerprint,requestedKind,rawOrderRows=null;
  const ordersMode=ref(false),orders=ref([]),paidOnly=ref(false),costs=ref({}),orderPage=ref(1);
  const pageOrders=computed(()=>orders.value.slice((orderPage.value-1)*10,orderPage.value*10));
  const processing=computed(()=>['reading','recognizing','posting','postingOrders'].includes(phase.value));
  const canAttach=computed(()=>boss.value&&connected.value&&!busy.value&&!questionPending()&&['idle','error'].includes(phase.value));
  const plan=computed(()=>orderPlan(state.value,orders.value,paidOnly.value,costs.value));
  const stockLabels=computed(()=>new Map(state.value.units.filter(u=>u.stage==='ready').map(u=>[u.n,{
    value:u.n,label:[code(u.n),u.brand,u.model,u.serial].filter(Boolean).join(' · '),needsCost:cents(u.unitPrice)===null
  }])));
  const optionsFor=row=>{
    const items=row.options.map(n=>stockLabels.value.get(n)).filter(Boolean);
    const present=new Set(items.map(o=>o.value));
    for(const n of row.selected||[]){
      if(!present.has(n))items.push({value:n,label:code(n)+' · '+t('已离库或已变更','No longer ready'),disable:true});
    }
    return items;
  };
  // Keep available stock options synced if ready inventory changes while reviewing orders.
  watch(()=>state.value.revision,()=>{
    if(phase.value!=='orders'||!rawOrderRows)return;
    const fresh=new Map(prepareOrders(state.value,rawOrderRows.map(r=>({...r,selected:[]}))).map(r=>[r.row,r]));
    for(const row of orders.value){
      const next=fresh.get(row.row);
      if(!next)continue;
      row.options=next.options;row.exact=next.exact;row.specific=next.specific;
    }
  });
  function deferOrder(row,flag){for(const r of orders.value)if(r.order.toLowerCase()===row.order.toLowerCase())r.defer=flag;}
  function orderMessage(key){
    const labels={posted:['订单已登记，跳过','Order already posted, skipped'],excluded:['订单未付款、已取消或有退款，跳过','Unpaid, cancelled or refunded order, skipped'],
      changed:['已出库订单与本次清单有差异，请核对原销售记录','This order differs from its posted sale. Review the original sales record'],
      noOrder:['订单号缺失，跳过','Missing order number, skipped'],duplicate:['同一订单的明细无法区分，请补充唯一订单行号后重导','Indistinguishable lines. Add unique order line IDs and re-import'],
      review:['交易状态待核对，跳过','Unverified sale status, skipped'],status:['请核实无状态订单是否已成交','Verify the sale status'],
      selection:['所选待售设备数量须等于订单数量','Select one ready device for each unit ordered'],price:['请核对并填写每台成交价（AUD）','Enter the confirmed unit sale price in AUD'],
      stock:['设备已被选用或库存已变化，请重选','Device already selected or stock changed. Select again'],cost:['请补录设备收购价（AUD）','Enter the missing unit cost in AUD']};
    return key?t(...labels[key]):'';
  }
  const canRetry=computed(()=>phase.value==='error'&&!!prepared);
  const translate=value=>{const [zh,en]=String(value?.message||value).split('|');return t(zh,en||zh);};
  const issues=computed(()=>preview.value?intakeIssues(state.value,preview.value).map(translate):[]);
  const quantityMismatch=computed(()=>{
    const doc=preview.value;
    if(!doc?.lines?.length||!Number.isInteger(Number(doc.quantity))||Number(doc.quantity)<1)return false;
    return doc.lines.some(row=>row.listed===''||row.listed==null)||doc.lines.reduce((sum,row)=>sum+Number(row.listed),0)!==Number(doc.quantity);
  });
  function reset(){
    generation++;controller?.abort();controller=null;prepared=null;source=null;fingerprint='';requestedKind=null;rawOrderRows=null;
    phase.value='idle';name.value='';sheets.value=[];sheet.value=0;preview.value=null;error.value='';
    ordersMode.value=false;orders.value=[];paidOnly.value=false;costs.value={};orderPage.value=1;
  }
  function clearHint(){requestedKind=null;}
  function cancel(){
    if(phase.value==='idle'||phase.value==='posting'||phase.value==='postingOrders')return;
    const wasOrders=ordersMode.value;
    const fileName=name.value;reset();
    if(wasOrders)saleMessage('assistant',t('已取消网店订单导入。','Order import cancelled.'));
    else message('assistant',t('已取消处理附件 ','Cancelled attachment ')+fileName);
  }
  function leave(){
    if(['reading','recognizing'].includes(phase.value))cancel();
  }
  async function acceptFile(file){
    if(!file||!canAttach.value)return;
    const hint=phase.value==='idle'?requestedKind:null;
    reset();requestedKind=hint;const token=generation;
    phase.value='reading';name.value=file.name;
    message('user',file.name);
    try{
      const input=await readManifestFile(file);
      if(generation!==token||!boss.value)return;
      prepared=input;sheets.value=input.sheets.map(s=>s.sheet);
      const selected=attachmentSheetIndex(input.sheets);
      if(selected<0){phase.value='sheet';scroll();return;}
      sheet.value=selected;
      await recognize();
    }catch(e){if(generation===token){phase.value='error';error.value=translate(e);scroll();}}
  }
  async function recognize(kind){
    if(!prepared||!boss.value||!['sheet','reading','error','kind'].includes(phase.value)||questionPending())return;
    const token=generation;
    controller=new AbortController();phase.value='recognizing';error.value='';
    try{
      const tab=prepared.sheets[sheet.value];
      let documentKind=kind||(tab?orderFileKind(tab.data,[prepared.file.name,tab.sheet].join(' ')):'auto'),detected;
      const readDocument=mode=>recognizeAttachment({prepared,sheet:sheet.value,provider:provider.value,recognition:recognition.value,signal:controller.signal,mode});
      if(documentKind==='auto'){
        detected=await readDocument('auto');
        if(generation!==token||!boss.value)return;
        documentKind=detected.kind;
      }
      if(documentKind==='choose'&&!kind&&requestedKind)documentKind=requestedKind;
      if(documentKind==='orders'&&!tab&&detected?.kind!=='orders'){
        detected=await readDocument('orders');
        if(generation!==token||!boss.value)return;
        documentKind=detected.kind;
      }
      if(documentKind==='choose'){
        phase.value='kind';scroll();return;
      }
      if(documentKind==='unrelated')throw Error('没有识别到采购清单或销售订单，请检查附件内容|No purchase manifest or sales order was found in this attachment');
      ordersMode.value=documentKind==='orders';
      if(documentKind==='orders'){
        rawOrderRows=parseOrders(detected?recognizedOrderTable(detected.orders):tab.data);
        orders.value=prepareOrders(state.value,rawOrderRows.map(r=>({...r,selected:[]})));
        phase.value='orders';scroll();return;
      }
      fingerprint=await intakeFingerprint(prepared.file);
      if(generation!==token||!boss.value)return;
      const recognized=detected?.receipt?{...detected.receipt,model:detected.model,provider:detected.provider}:undefined;
      const result=await prepareManifestReceipt({prepared,sheet:sheet.value,state:state.value,recognition:recognition.value,provider:provider.value,signal:controller.signal,
        recognized,method:tab&&recognition.value!=='ready'?'table':'ai'});
      if(generation!==token||!boss.value)return;
      result.doc.manifest.fingerprint=fingerprint;
      preview.value=result.doc;source=result.source;phase.value='preview';scroll();
    }catch(e){if(generation===token){phase.value='error';error.value=translate(e);scroll();}}
    finally{if(generation===token)controller=null;}
  }
  function choose(event){
    const files=Array.from(event.target.files||[]);event.target.value='';
    return selectSingle(files);
  }
  function selectSingle(files){
    if(!canAttach.value||!files.length)return;
    if(files.length>1){error.value=t('每次请选择一份清单。','Select one file at a time.');return;}
    return acceptFile(files[0]);
  }
  function drop(event){return selectSingle(Array.from(event.dataTransfer?.files||[]));}
  function paste(event){
    if(!canAttach.value)return;
    const clipboard=event.clipboardData;
    const files=clipboard?.files?.length?Array.from(clipboard.files):
      Array.from(clipboard?.items||[]).filter(item=>item.kind==='file').map(item=>item.getAsFile()).filter(Boolean);
    if(!files.length)return;
    event.preventDefault();return selectSingle(files);
  }
  async function confirm(){
    if(phase.value!=='preview'||!boss.value||busy.value||questionPending())return;
    if(issues.value.length){error.value=issues.value[0];return;}
    const doc=JSON.parse(JSON.stringify(preview.value)),token=generation;
    phase.value='posting';error.value='';
    try{
      const receipt=await post(doc,source);
      if(generation!==token||!boss.value)return;
      const total=new Intl.NumberFormat('en-AU',{minimumFractionDigits:2,maximumFractionDigits:2}).format(receipt.total);
      reset();
      message('assistant',t('已确认入库。批次 '+receipt.batch+'，共 '+receipt.quantity+' 台，收购总额 AUD '+total+'。设备已进入初检。','Receipt posted for '+receipt.batch+': '+receipt.quantity+' computers, AUD '+total+'. The devices are in initial inspection.'),receipt.id);
    }catch(e){if(generation===token){error.value=translate(e);phase.value='preview';}}
  }
  async function confirmOrders(){
    if(phase.value!=='orders'||!boss.value||busy.value||questionPending()||!plan.value.units||plan.value.errors.size)return;
    const token=generation,entries=plan.value.entries.map(e=>({...e}));
    phase.value='postingOrders';error.value='';
    try{
      const remaining=await postSales(entries,name.value);
      if(generation!==token||!boss.value)return;
      const count=new Set(entries.map(e=>e.orderRef)).size;
      reset();saleMessage('assistant',t('已登记 '+count+' 笔网店订单，线上出库 '+entries.length+' 台。待售库存现有 '+remaining+' 台。',
        'Posted '+count+' online orders and sold '+entries.length+' devices. Ready stock now holds '+remaining+' devices.'));
    }catch(e){if(generation===token){phase.value='orders';error.value=translate(e);}}
  }
  function handleText(text){
    if(phase.value==='kind'){
      const reply=text.trim().replace(/[。！.!]$/,'');
      const kind=/^(?:采购|入库|采购入库|卖家清单|purchase|receipt)$/i.test(reply)?'receipt':
        /^(?:销售|出库|销售出库|网店订单|sales?|orders?)$/i.test(reply)?'orders':null;
      if(kind){message('user',text);void recognize(kind);return true;}
    }
    if(phase.value==='orders'){
      const cleaned=text.trim().replace(/[。.!！]+$/,'').trim();
      if(/^(?:(?:好的?|没问题|信息无误)[,，\s]+)?(?:请)?(?:确认|确认(?:线上)?出库|确认扣减库存|confirm(?:\s+(?:(?:this|the|online)\s+)*(?:sales?|dispatch|orders?))?)$/i.test(cleaned)){
        saleMessage('user',text);
        if(plan.value.errors.size||!plan.value.units)error.value=t('请先核对待处理的订单，并至少匹配一台可出库设备。','Resolve the outstanding lines and match at least one ready device.');
        else void confirmOrders();
        return true;
      }
      if(/^(?:请)?(?:取消(?:这次|本次)?(?:出库|导入|订单)?|放弃(?:出库|导入|订单)|cancel(?:\s+(?:(?:this|the)\s+)?(?:import|sales?|orders?))?)$/i.test(cleaned)){saleMessage('user',text);cancel();return true;}
    }
    if(canAttach.value&&/((?:网店|网购|电商|线上|销售)(?:销售)?(?:订单|清单)|online orders?|shop orders?)/i.test(text)&&/(导入|上传|扣减|调整|出库|import|upload|deduct)/i.test(text)){
      requestedKind='orders';saleMessage('user',text);saleMessage('assistant',t('请把订单发到对话里，我会匹配待售设备并列出库存变化。','Attach the orders to match ready devices and review the stock change.'));return true;
    }
    const intent=intakeIntent(text,phase.value==='preview');
    if(intent.kind==='unknown')return false;
    message('user',text);error.value='';
    if(intent.kind==='start'){
      if(phase.value==='idle')requestedKind='receipt';
      message('assistant',phase.value==='idle'?t('请点附件按钮发送卖家清单，也可以将文件拖入对话。','Attach the seller manifest or drop it into this chat.'):
        t('请先处理当前清单，或取消后再发送另一份。','Finish or cancel the current manifest before sending another.'));
    }else if(intent.kind==='cancel'){cancel();}
    else if(phase.value!=='preview'){message('assistant',t('当前没有待确认的收货单。要办理下一笔入库，请发送卖家清单。','There is no receipt awaiting confirmation. Attach a seller manifest to start another receipt.'));}
    else if(intent.kind==='confirm'){void confirm();}
    else if(intent.kind==='edit'){
      try{
        preview.value=applyIntakeChanges(JSON.parse(JSON.stringify(preview.value)),intent.changes,state.value);
        message('assistant',t('已更新下方待核对的收货单。','The receipt awaiting confirmation has been updated.'));
      }catch(e){error.value=translate(e);}
    }
    return true;
  }
  function openOriginal(){if(phase.value==='preview'&&source&&boss.value)showSource(preview.value,source);}
  return {phase,name,sheets,sheet,preview,error,issues,quantityMismatch,processing,canRetry,canAttach,choose,acceptFile,drop,paste,recognize,confirm,cancel,reset,clearHint,leave,handleText,openOriginal,openPosted,
    ordersMode,orders,paidOnly,costs,stockLabels,optionsFor,deferOrder,plan,orderMessage,pageOrders,orderPage,confirmOrders};
}
