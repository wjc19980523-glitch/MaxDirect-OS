import {createApp,ref,reactive,computed,watch,nextTick,onMounted,onBeforeUnmount} from 'vue';
import {Quasar,Notify,Ripple,ClosePopup,useQuasar,QLayout,QHeader,QToolbar,QToolbarTitle,QBtn,QTooltip,QSpace,QBtnDropdown,QList,QItem,QItemLabel,QItemSection,QIcon,QDrawer,QScrollArea,QPageContainer,QPage,QBanner,QCard,QCardSection,QCardActions,QTabs,QTab,QRouteTab,QBtnToggle,QBtnGroup,QCheckbox,QSelect,QInput,QTable,QTd,QTh,QBadge,QPagination,QDialog,QMarkupTable,QForm,QSeparator,QLinearProgress} from 'quasar';
import zhLocale from 'quasar/lang/zh-CN';
import enLocale from 'quasar/lang/en-US';
import {createRouter,createMemoryHistory,createWebHashHistory} from 'vue-router';
import {modules,icons,deskSections,cols,listingColumns} from './presentation.mjs';
import {render} from './render.js';
import * as M from './model.mjs';
import {connect,cleanState} from './data.mjs';
import {taskRecords,taskRange,taskMilliseconds,taskWorkingMilliseconds,periodRange} from './task-hours.mjs';
import {emptyWorkCalendar,calendarDraft,saveWorkCalendar,activeWorkRule,syncScheduleZone,removeWorkRule} from './work-calendar.mjs';
import {correctionLocalTime,previewTaskCorrection,saveTaskCorrection,taskLinkContext,correctionTimeChoices,correctionOccurrence} from './task-corrections.mjs';
import {reminderSettings,saveReminderSettings,overdueTasks} from './task-reminders.mjs';
import {queueReport,routeReport,faultReport,warehouseReport,batchReport,batchGroupColors} from './report-data.mjs';
import {cents,receivedCost} from './pricing.mjs';
import {driveVerified,confirmSale,saleEntry,revenueReport,saleChannels,recordedSaleChannel} from './sales.mjs';
import {useManifestImport} from './manifest-import.mjs';
import {useApiSettings} from './api-settings.mjs';
import {useAssistant} from './assistant.mjs';
import {useProcessView} from './process-view.mjs';
import {useDeviceTimeView} from './device-time-view.mjs';
import {useCommerce} from './commerce-view.mjs';
import {useCommerceOperations} from './commerce-operations.mjs';
import {useReturnPolicy} from './return-policy.mjs';
import {pendingReturnRows, receiveReturn} from './return-receiving.mjs';
import {prepareSampleReturn} from './return-demo.mjs';
import {commercePages} from './commerce.mjs';
import {useChatReceipt} from './chat-receipt.mjs';
import {postAssistantIntake} from './assistant-intake.mjs';
import {postOrders} from './online-orders.mjs';
const root=document.getElementById('au-refurb-os');
const copy=v=>JSON.parse(JSON.stringify(v));
const pageNames={home:['工作台','Workbench'],desk:['老板待办','Owner desk'],receipts:['采购入库','Receiving'],warehouses:['仓库管理','Warehouses'],ready:['待售库存','Ready stock'],
  commerce:['运营总览','Overview'],commerceProducts:['商品与库存','Listings & inventory'],commerceOrders:['订单与发货','Orders & shipping'],commerceReturns:['退货收货','Return receiving'],commerceChannels:['渠道连接','Channels'],commerceRehearsal:['流程演练','Rehearsal'],
  settingsReturnPolicy:['退货规则','Return policies'],
  process:['全流程可视化','Operations flow'],revenue:['销售营收','Sales revenue'],overview:['工作概览','Overview'],batches:['批次进度','Batch progress'],deviceTimes:['单机用时','Device timing'],accounts:['员工账号','Employee accounts'],apiKeys:['API Key','API Key'],testData:['清除测试数据','Clear test data'],assistant:['智能助手','Smart assistant']};
const standalone=root.hasAttribute('data-file');
const clean=root.hasAttribute('data-clean');
const returnDemo = new URLSearchParams(window.location.hash.split('?')[1]).get('demo') === 'returns';
const demoReturnsHref = '#/commerce/returns?demo=returns';
const businessReturnsHref = '#/commerce/returns';
const paths={home:'/workbench',warehouses:'/warehousing/warehouses',receipts:'/warehousing/receipts',ready:'/warehousing/ready',work:'/work/:station',process:'/reports/process-flow',revenue:'/reports/revenue',overview:'/reports/overview',batches:'/reports/batches',deviceTimes:'/reports/device-times',accounts:'/employees',apiKeys:'/settings/api-key',testData:'/settings/test-data',settingsReturnPolicy:'/settings/returns',assistant:'/assistant',
  commerce:'/commerce',commerceProducts:'/commerce/products',commerceOrders:'/commerce/orders',commerceReturns:'/commerce/returns',commerceChannels:'/commerce/channels',commerceRehearsal:'/commerce/rehearsal',...Object.fromEntries(Object.entries(deskSections).map(([key,section])=>[key,section.path]))};
const reportPages=['process','batches','deviceTimes','overview','revenue'];

const settingsPages=['apiKeys','settingsReturnPolicy','testData'];
const router=createRouter({history:standalone||returnDemo?createWebHashHistory():createMemoryHistory(),routes:[
  {path:'/',redirect:{name:!standalone&&['process','batches','overview','ready','receipts'].includes(root.dataset.startPage)?root.dataset.startPage:'home'}},
  ...Object.entries(paths).map(([name,path])=>({name,path,component:{render:()=>null}})),
  {path:'/reports',redirect:{name:'process'}},
  {path:'/reports/staff',redirect:{name:'batches'}},
  {path:'/settings',redirect:{name:'apiKeys'}},
  {path:'/warehousing/commerce',redirect:{name:'commerceRehearsal'}},
  {path:'/work-hours',redirect:{name:'work',params:{station:'inspect'}}},
  {path:'/:catchAll(.*)*',redirect:{name:'home'}}
]});
// Crossing the demo boundary also opens a different database workspace, including on Back and Forward.
router.afterEach((to,from,failure)=>{
  if(!failure && (standalone||returnDemo) && (to.query.demo==='returns')!==returnDemo)window.location.reload();
});
const app=createApp({render,setup(){
  const s=ref(clean?cleanState():M.emptyState()),actor=ref('manager'),lang=ref('zh'),page=ref('home'),workStation=ref('inspect');
  const deskSection=computed(()=>deskSections[page.value]);
  const station=computed(()=>deskSection.value?.station||workStation.value);
  const listPage=computed(()=>deskSection.value?.station?'work':page.value==='desk'?'receipts':page.value);
  const $q=useQuasar(),drawer=ref($q.screen.width>500),refreshing=ref(false);
  const which=ref(returnDemo?'returns-demo':clean?'live':'demo'),busy=ref(true),connected=ref(false),persistent=ref(true);
  const form=ref({}),modal=ref(''),error=ref(''),selection=ref([]),query=ref(''),queue=ref('all');
  const now=ref(Date.now()),day=ref(''),batchFilter=ref(''),drill=ref(null),activeDevice=ref(null);
  const boss=computed(()=>actor.value==='manager'),today=computed(()=>M.siteDay(now.value,s.value.zone));
  const t=(a,b)=>lang.value==='zh'?a:b;const label=pair=>pair?t(pair[0],pair[1]):'—';
  const employeeById=k=>s.value.employees.find(p=>p.id===k);
  const person=k=>{
    if(k==='manager')return t('老板','Owner');
    const p=employeeById(k);
    return p?(lang.value==='en'&&p.englishName?p.englishName:p.name)+(p.deletedAt?t('（已删除）',' (deleted)'):''):k||t('请选择身份','Select identity');
  };
  const whName=key=>{const w=s.value.warehouses.find(w=>w.id===key);return w?(lang.value==='en'&&w.en?w.en:w.name):'—';};
  const warehouseStock=key=>s.value.units.filter(u=>u.wh===key&&!['sold','scrap'].includes(u.stage));
  const stage=k=>k==='prep'?t('历史补核','Historical verification'):label(M.stages[k]); const level=k=>M.access(s.value,actor.value,k);
  const time=v=>v?M.localInput(v,s.value.zone).replace('T',' '):'—';
  const price=v=>v===''||v==null?'—':new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD'}).format(v);
  const cash=c=>c==null?'—':price(c/100);
  const batch=id=>s.value.receipts.find(r=>r.id===id)||{};
  const count=(d,key)=>d.lines.reduce((n,x)=>n+Number(x[key]||0),0);
  const unitsFor=k=>s.value.units.filter(u=>M.eligible(u,k));
  const staffIds=computed(()=>s.value.employees.map(p=>p.id));
  const activeStaff=computed(()=>s.value.employees.filter(p=>!p.deletedAt));
  const identities=computed(()=>['manager',...activeStaff.value.map(p=>p.id)]);
  const accountStatus=ref('active');
  const accountOptions=computed(()=>options({active:['在职账号','Active accounts'],deleted:['已删除账号','Deleted accounts'],all:['全部账号','All accounts']}));
  const accountRows=computed(()=>s.value.employees
    .filter(p=>(accountStatus.value==='all'||Boolean(p.deletedAt)===(accountStatus.value==='deleted'))&&matches(p.name,p.englishName,p.username))
    .map(p=>({...p,stats:workStats(p.id)})));
  const accountTotals=computed(()=>accountRows.value.reduce((sum,p)=>{
    sum.hours+=p.stats.hours;sum.done+=p.stats.done.length;sum.pending+=p.stats.pending;sum.rework+=p.stats.rework;sum.missing+=p.stats.missing;
    return sum;
  },{hours:0,done:0,pending:0,rework:0,missing:0}));
  const accountMetrics=computed(()=>[
    {key:'hours',label:t('总作业工时','Total task hours'),value:accountTotals.value.hours.toFixed(2)+' h'},
    {key:'done',label:t('完成台次','Completed operations'),value:accountTotals.value.done},
    {key:'pending',label:t('进行中任务','Tasks in progress'),value:accountTotals.value.pending},
    {key:'rework',label:t('重复处理台次','Repeat operations'),value:accountTotals.value.rework}
  ]);
  const accountColumns=computed(()=>cols([
    ['name','员工 / 账号','Employee / account',p=>person(p.id)],
    ['role','作业范围','Work scope',p=>label(M.staffRoles[s.value.roles[p.id]])],
    ['hours','作业工时','Task hours',p=>p.stats.hours,'right'],
    ['done','完成台次','Completed operations',p=>p.stats.done.length,'right'],
    ['pending','进行中','In progress',p=>p.stats.pending,'right'],
    ['rate','台次 / 小时','Operations / hour',p=>p.stats.rate,'right'],
    ['actions','操作','Actions',()=>null,'right']
  ],t).map(column=>({...column,sortable:['name','hours','done','pending'].includes(column.name)})));
  const allowed=computed(()=>M.workStages.filter(k=>level(k)!=='none'));
  const main=computed(()=>deskSection.value?'desk':settingsPages.includes(page.value)?'settings':commercePages.includes(page.value)?'commerce':['home','accounts','assistant'].includes(page.value)?page.value:['warehouses','receipts','ready'].includes(page.value)?'stock':reportPages.includes(page.value)?'reports':'work');
  const workStyleTabs=computed(()=>['work','desk','reports'].includes(main.value));
  const matches=(...v)=>v.join(' ').toLowerCase().includes(String(query.value||'').trim().toLowerCase());
  const own=u=>u.owner;
  const costLabel=u=>u.costBasis==='batch'?t('分摊收购成本','Allocated purchase cost'):t('收购价','Purchase price');
  const visible=computed(()=>{
    const k=page.value==='ready'?'ready':station.value;
    return unitsFor(k).filter(u=>matches(M.code(u.n),u.brand,u.model,u.serial,batch(u.receipt).batch)&&
      (page.value==='ready'||queue.value==='all'||(queue.value==='mine'?own(u,k)===actor.value:!own(u,k))));
  });
  const receipts=computed(()=>s.value.receipts.filter(r=>matches(r.batch,r.seller,...s.value.units.filter(u=>u.receipt===r.id).map(u=>M.code(u.n)))).slice().reverse());
  const chosen=computed(()=>visible.value.filter(u=>selection.value.includes(u.n)));
  const claimable=computed(()=>chosen.value.length&&chosen.value.every(u=>!own(u,station.value)));
  const ownerDecision=computed(()=>boss.value&&['triage','scrapReview'].includes(station.value));
  const actionable=computed(()=>chosen.value.length&&chosen.value.every(u=>own(u,station.value)===actor.value||(ownerDecision.value&&!u.owner)));
  const draftCount=computed(()=>s.value.receipts.filter(r=>!r.posted).length);
  const scope=computed(()=>s.value.units.filter(u=>!batchFilter.value||u.receipt===batchFilter.value));
  const saleMonth=ref(''),salePeriod=ref('month'),saleRange=ref({start:'',end:''}),saleChannelFilter=ref('all');
  const saleChannelName=key=>Object.hasOwn(saleChannels,key)?label(saleChannels[key]):t('未记录','Not recorded');
  const saleChannelOptions=computed(()=>options(saleChannels));
  const saleChannelFilters=computed(()=>options({all:['全部渠道','All channels'],...saleChannels,unknown:['历史未记录','Not recorded (legacy)']}));
  const revenue=computed(()=>revenueReport(scope.value,salePeriod.value==='month'?(saleMonth.value||today.value.slice(0,7)):'',saleChannelFilter.value,salePeriod.value==='range'?saleRange.value:null));
  function selectSalePeriod(period){
    if(period==='range'&&!saleRange.value.start)saleRange.value={start:today.value,end:today.value};
    salePeriod.value=period;
  }
  const revenueMetrics=computed(()=>[
    [t('历史成交金额（AUD）','Gross sales (AUD)'),cash(revenue.value.proceeds)],
    [t('逐笔收购成本合计（AUD）','Purchase costs per sale (AUD)'),cash(revenue.value.cost)],
    [t('逐笔买卖差额合计（AUD）','Total sale spreads (AUD)'),cash(revenue.value.spread)],
    [t('销售笔数','Sales transactions'),revenue.value.rows.length]
  ]);
  const salesColumns=computed(()=>cols([
    ['asset','设备编号','Asset',u=>M.code(u.n)],['model','品牌 / 型号','Brand / model',u=>u.brand+' '+u.model],
    ['batch','采购批次','Batch',u=>batch(u.receipt).batch],['sold','出库时间','Dispatched',u=>time(u.sale.at)],
    ['channel','销售渠道','Sales channel',u=>saleChannelName(recordedSaleChannel(u))],
    ['orderRef','网店订单号','Online order',u=>u.sale.orderRef||'—'],
    ['purchase','收购成本','Cost',u=>cash(u.sale.costCents),'right'],['price','成交价','Sale price',u=>cash(u.sale.priceCents),'right'],
    ['spread','买卖差额','Sale less purchase',u=>cash(u.sale.priceCents-u.sale.costCents),'right']
  ],t));
  function openSale(){
    if(boss.value&&chosen.value.length)show('sale',{channel:'',entries:chosen.value.map(saleEntry)});
  }
  function saveSale(){
    const channel=form.value.channel,entries=copy(form.value.entries).map(entry=>({...entry,channel}));
    return change(state=>confirmSale(state,actor.value,entries,iso()),()=>{
      saleMonth.value=today.value.slice(0,7);salePeriod.value='month';batchFilter.value='';saleChannelFilter.value=channel;
      go('revenue');notify('销售已出库，库存已扣减，营收已更新','Sale recorded; inventory deducted and revenue updated');
    });
  }
  const taskLog=computed(()=>taskRecords(s.value.units));
  const periodMode=ref('day'),periodStart=ref(''),periodEnd=ref('');
  const periodOptions=computed(()=>options({day:['按日','Day'],week:['按周','Week'],month:['按月','Month'],custom:['自选范围','Custom range']}));
  const staffRange=computed(()=>periodMode.value==='custom'?periodRange('custom',periodStart.value,periodEnd.value):periodRange(periodMode.value,day.value));
  const periodMonth=computed({get:()=>day.value.slice(0,7),set:v=>day.value=v?v+'-01':''});
  const periodError=computed(()=>staffRange.value?'':periodMode.value==='custom'?
    (periodStart.value&&periodEnd.value&&periodStart.value>periodEnd.value?t('结束日期不能早于开始日期','End date must not precede start date'):t('请选择有效的开始和结束日期','Choose valid start and end dates')):
    t('请选择有效的统计日期','Choose a valid report date'));
  const periodCurrentLabel=computed(()=>label({day:['今天','Today'],week:['本周','This week'],month:['本月','This month']}[periodMode.value]));
  function setPeriodMode(value){
    if(value===periodMode.value)return;
    if(value==='custom'){
      periodStart.value=staffRange.value?.start||today.value;periodEnd.value=staffRange.value?.end||today.value;
    }else if(periodMode.value==='custom')day.value=staffRange.value?.start||today.value;
    periodMode.value=value;
  }
  const employeeStats=computed(()=>new Map(staffIds.value.map(who=>[who,taskRange(taskLog.value,who,staffRange.value?.start,staffRange.value?.end,s.value.zone,now.value,s.value.workCalendar)])));
  function workStats(who){return employeeStats.value.get(who)||taskRange(taskLog.value,who,staffRange.value?.start,staffRange.value?.end,s.value.zone,now.value,s.value.workCalendar);}
  const detailStats=computed(()=>modal.value==='staffDetail'?workStats(form.value.p):null);
  const detailFilters=computed(()=>options({all:['全部任务','All tasks'],done:['已提交','Submitted'],pending:['进行中','In progress'],rework:['重复处理','Repeat operations']}));
  const detailRows=computed(()=>{
    const stats=detailStats.value;if(!stats)return [];
    if(form.value.filter==='done')return stats.completedRows;
    if(form.value.filter==='pending')return stats.rows.filter(r=>r.status==='active');
    if(form.value.filter==='rework')return stats.completedRows.filter(r=>r.event?.rework);
    return stats.rows;
  });
  const taskStatus=r=>r.status==='active'?(r.timingState==='queued'?t('排队中 · 待提交','Queued · awaiting submission'):r.timingState==='awaitingResult'?t('已交接计时 · 待补交结果','Timing handed off · result pending'):r.adjustedEnd?t('已截止计时 · 待提交','Timing stopped · awaiting submission'):t('计时中 · 待提交','Timing · awaiting submission')):label({complete:['已提交','Submitted'],released:['已退回待领取','Returned to queue'],unknown:['历史记录待核对','Historical record incomplete']}[r.status]);
  function effortDuration(r,elapsed=false){
    const ms=elapsed?taskMilliseconds(r,now.value):taskWorkingMilliseconds(r,now.value,s.value.workCalendar);
    return durationText(ms);
  }
  function durationText(ms){
    if(ms===null)return t('计时记录不完整','Timing record incomplete');
    const seconds=Math.floor(ms/1000);
    return Math.floor(seconds/3600)+':'+String(Math.floor(seconds/60)%60).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
  }
  const taskTime=v=>v?time(v)+':'+String(new Date(v).getUTCSeconds()).padStart(2,'0'):'—';
  const claimTimers=computed(()=>new Map(taskLog.value.filter(r=>r.status==='active').map(r=>[r.n,r])));
  const claimDuration=u=>{const r=claimTimers.value.get(u.n);return r?r.timingState==='queued'?t('排队中','Queued'):effortDuration(r):'—';};
  const modalTitle=computed(()=>modal.value==='devices'?drill.value?.title:label({
    clearTestData:form.value.mode==='workspace'?['确认重置整个测试工作区','Reset the entire test workspace?']:['确认清除所选批次','Clear the selected batches?'],
    assistantSource:['原始卖家清单','Original seller manifest'],
    import:['导入卖家清单','Import seller manifest'],sale:['销售出库','Record sale'],receipt:['收货单','Receiving form'],posted:['收货详情','Receipt details'],warehouse:form.value.id?['编辑仓库','Edit warehouse']:['新增仓库','New warehouse'],warehouseCard:['仓库名片','Warehouse details'],
    settings:['工位用仓与时区','Station warehouses & time zone'],workCalendar:['工作时间设置','Work schedule'],taskReminders:['长时间未提交提醒','Overdue results'],reminderSettings:['未提交提醒设置','Result reminder settings'],timeCorrection:['修正任务工时','Correct task time'],employee:form.value.id?['编辑员工账号','Edit employee account']:['创建员工账号','Create employee account'],employeeDelete:['删除员工账号','Delete employee account'],workForm:['登记处理结果','Record work results'],
    batchProgress:['批次设备进度','Batch device progress'],staffDetail:['员工工作详情','Employee work details'],label:['设备标签','Asset label'],batchLabels:['批量打印标签','Print batch labels']}[modal.value]));
  const currentReceipt=computed(()=>batch(form.value.id));
  const item=n=>s.value.units.find(u=>u.n===n);
  const receiptPage=ref(1),sourcePage=ref(1);
  const receiptUnits=computed(()=>s.value.units.filter(u=>u.receipt===currentReceipt.value.id).sort((a,b)=>a.n-b.n));
  const labelUnits=computed(()=>modal.value==='batchLabels'?receiptUnits.value.slice((receiptPage.value-1)*100,receiptPage.value*100):modal.value==='label'?[item(form.value.n)].filter(Boolean):[]);
  const printing=ref(false);
  let labelPrintFrame=null;
  const unit=computed(()=>item(activeDevice.value));
  const recent=computed(()=>s.value.units.flatMap(u=>u.history.filter(h=>h.kind!=='claim').map(h=>({u,h}))).sort((a,b)=>(b.h.at||'').localeCompare(a.h.at||'')).slice(0,6));
  let database,channel,timer;
  function notify(a,b){$q.notify({type:'positive',message:t(a,b)});}
  function fail(e){
    const p=String(e.message||e).split('|');error.value=p[lang.value==='zh'?0:1]||p[0];
    nextTick(()=>{const body=document.querySelector('.refurb-dialog-body');if(body)body.scrollTop=0;});
  }
  const iso=()=>new Date().toISOString();
  const recognition=ref(root.dataset.recognition||'offline');
  const aiProvider=ref(root.dataset.aiProvider||'gemini'),aiProviderName=computed(()=>aiProvider.value==='openai'?'OpenAI GPT':'Google Gemini');
  const assistant=reactive(useAssistant({state:s,boss,busy,connected,recognition,provider:aiProvider,refresh:refreshAssistantData,t,
    handleIntake:text=>chatReceipt.handleText(text),resetIntake:()=>chatReceipt.reset(),intakeBusy:()=>chatReceipt.processing}));
  const chatReceipt=reactive(useChatReceipt({state:s,boss,busy,connected,recognition,provider:aiProvider,t,
    questionPending:()=>assistant.pending,message:assistant.addIntakeMessage,saleMessage:assistant.addSaleMessage,scroll:assistant.scroll,post:postChatReceipt,postSales:postChatOrders,
    showSource:(doc,source)=>{manifest.display(source);show('assistantSource',{manifest:doc.manifest});},
    openPosted:id=>{const saved=batch(id);if(boss.value&&saved.posted)openReceipt(saved);}}));
  watch([actor,which],()=>assistant.clear());
  watch(page,(value)=>{if(value!=='assistant'){assistant.stop();chatReceipt.leave();}else assistant.scroll();});
  const api=reactive(useApiSettings({boss,actor,enabled:root.hasAttribute('data-recognition'),recognition,provider:aiProvider,t}));
  watch([page,boss],([p,owner])=>{if(p==='apiKeys'&&owner)void api.load();else api.leave();});
  const manifest=reactive(useManifestImport({state:s,boss,form,modal,show,fail,clearError:()=>{error.value='';},recognition,provider:aiProvider,readSource:id=>database.source(which.value,id)}));
  function close(){manifest.reset();modal.value='';activeDevice.value=null;error.value='';}
  function show(k,v={}){receiptPage.value=1;sourcePage.value=1;form.value=v;modal.value=k;error.value='';}
  const cleanupMode=ref('batches'),cleanupIds=ref([]);
  const cleanupRows=computed(()=>{
    const counts=new Map();
    for(const u of s.value.units)counts.set(u.receipt,(counts.get(u.receipt)||0)+1);
    return s.value.receipts.map(r=>({id:r.id,batch:r.batch,seller:r.seller,posted:r.posted,units:counts.get(r.id)||0})).reverse();
  });
  const allCleanupSelected=computed({
    get:()=>cleanupRows.value.length>0&&cleanupRows.value.length===cleanupIds.value.length,
    set:all=>{cleanupIds.value=all?cleanupRows.value.map(r=>r.id):[];}
  });
  function reviewCleanup(){
    if(!boss.value||!connected.value||busy.value||page.value!=='testData')return;
    const full=cleanupMode.value==='workspace',selected=new Set(cleanupIds.value);
    const rows=cleanupRows.value.filter(r=>full||selected.has(r.id));
    if(!full&&!rows.length)return;
    const units=full?s.value.units:s.value.units.filter(u=>selected.has(u.receipt));
    show('clearTestData',{mode:cleanupMode.value,ids:rows.map(r=>r.id),revision:s.value.revision,workspace:which.value,
      batches:rows.map(r=>r.batch),units:units.length,sales:units.filter(u=>u.sale).length,employees:s.value.employees.length,warehouses:s.value.warehouses.length,confirmation:''});
  }
  async function confirmCleanup(){
    const plan=form.value;
    if(!boss.value||busy.value||modal.value!=='clearTestData'||page.value!=='testData'||plan.workspace!==which.value)return;
    if(plan.mode==='workspace'&&plan.confirmation.trim()!==t('清空','RESET'))return;
    busy.value=true;error.value='';
    try{
      s.value=await database.clearTestData(plan.workspace,actor.value,plan);
      channel?.postMessage(plan.workspace);
      notify(plan.mode==='workspace'?'测试工作区已清空':'所选测试批次已清除',plan.mode==='workspace'?'Test workspace reset':'Selected test batches cleared');
    }catch(e){fail(e);}finally{busy.value=false;if(modal.value==='clearTestData')await refresh();}
  }
  watch(page,()=>{cleanupMode.value='batches';cleanupIds.value=[];});
  watch(()=>s.value.lastCleanupRevision,(current,previous)=>{
    if(!current||current===previous)return;
    close();form.value={};assistant.clear();selection.value=[];drill.value=null;batchFilter.value='';
    flow.batch='';flow.detailOpen=false;deviceTimes.clearFilters();deviceTimes.selectedN=null;
    cleanupIds.value=[];cleanupMode.value='batches';
  },{flush:'sync'});
  function navClick(){if(root.clientWidth<=500)drawer.value=false;}
  function destination(key,sub){
    const query=returnDemo?{demo:'returns'}:undefined;
    if(key==='stock')key='warehouses';
    if(key==='reports')key='process';
    if(key==='settings')key='apiKeys';
    if(key==='work'){
      const k=sub||allowed.value.find(k=>level(k)==='edit')||allowed.value[0];
      return k?{name:'work',params:{station:k},query}:{name:'home',query};
    }
    return {name:key,query};
  }
  function applyPage(to){
    close();navClick();query.value='';selection.value=[];queue.value='all';drill.value=null;
    page.value=to.name;if(to.name==='work')workStation.value=to.params.station;
  }
  function go(k,sub){const to=destination(k,sub);applyPage(to);void router.push(to);}
  watch(router.currentRoute,route=>{
    if(!route.name)return;
    if(!boss.value&&!['home','work'].includes(route.name)){go('work');return;}
    if(route.name==='work'&&!allowed.value.includes(route.params.station)){go('work');return;}
    if(route.name!==page.value||(route.name==='work'&&route.params.station!==station.value))applyPage(route);
  },{immediate:true});
  function changeActor(p){
    if(p!=='manager'&&!M.activeEmployee(s.value,p)){fail(Error('员工账号已删除，请重新选择|This account was deleted. Choose another'));return;}
    actor.value=p;go(p==='manager'?'home':'work');
  }
  watch([()=>s.value.revision,actor],()=>{
    if(actor.value&&actor.value!=='manager'&&!M.activeEmployee(s.value,actor.value)){
      actor.value='';go('home');fail(Error('当前员工账号已删除，请重新选择身份|Your employee account was deleted. Select another identity'));return;
    }
    if(page.value==='work'&&!allowed.value.includes(station.value))go('work');
  });
  async function refresh(){if(!database||busy.value||refreshing.value)return;refreshing.value=true;const k=which.value;try{const v=await database.read(k);if(k===which.value&&v.revision>=s.value.revision)s.value=v;}catch(e){fail(e);}finally{refreshing.value=false;}}
  async function refreshAssistantData(){
    const k=which.value,v=await database.read(k);
    if(k!==which.value)throw Error('工作区已切换，请重新提问|Workspace changed. Ask again');
    if(v.revision>=s.value.revision)s.value=v;
  }
  async function commitChatDocument(apply,attachment){
    const workspace=which.value;
    if(busy.value||!database)throw Error('暂时无法登记清单，请重试|Cannot post the file yet. Retry');
    M.requireBoss(actor.value);busy.value=true;
    try{
      const result=await database.update(workspace,state=>{
        M.check(which.value===workspace&&page.value==='assistant','工作区已切换，请重新核对清单','Workspace changed. Review the manifest again');
        apply(state);
      },attachment,s.value.lastCleanupRevision||0);
      if(which.value===workspace){s.value=result;now.value=Date.now();}
      channel?.postMessage(workspace);
      return result;
    }finally{busy.value=false;}
  }
  async function postChatReceipt(doc,source){
    if(!source)throw Error('暂时无法保存收货单，请重试|Cannot save this receipt yet. Retry');
    const result=await commitChatDocument(state=>postAssistantIntake(state,actor.value,doc,iso()),{id:doc.id,source});
    return result.receipts.find(r=>r.id===doc.id);
  }
  async function postChatOrders(entries,name){
    const result=await commitChatDocument(state=>postOrders(state,actor.value,entries,name,iso()));
    return result.units.filter(u=>u.stage==='ready').length;
  }
  async function change(fn,after,attachment){
    if(busy.value)return;busy.value=true;error.value='';
    try{const result=await database.update(which.value,fn,attachment,s.value.lastCleanupRevision||0);s.value=result;now.value=Date.now();channel?.postMessage(which.value);if(after)after();}
    catch(e){fail(e);}finally{busy.value=false;}
  }
  async function switchSpace(){
    if(clean||returnDemo||busy.value)return;busy.value=true;const k=which.value==='demo'?'live':'demo';
    try{s.value=await database.read(k);which.value=k;batchFilter.value='';changeActor('manager');day.value=today.value;periodMode.value='day';periodStart.value='';periodEnd.value='';}catch(e){fail(e);}finally{busy.value=false;}
  }
  function openReceipt(r){void manifest.restore(r);show(r?.posted?'posted':'receipt',r?M.batchDraft(copy(r)):M.receipt(s.value,iso()));}
  function saveReceipt(post){
    const d=copy(form.value);
    return change(state=>M.saveReceipt(state,actor.value,d,post,iso()),()=>{if(page.value==='desk')close();else go('receipts');if(post)openReceipt(batch(d.id));notify(post?'已确认入库':'已保存草稿',post?'Receipt confirmed':'Draft saved');},manifest.attachment(d.id));
  }
  function openEmployee(p){
    if(!boss.value)return;
    show('employee',p?{id:p.id,revision:p.revision,name:p.name,username:p.username,role:s.value.roles[p.id]}:{name:'',username:'',role:'general'});
  }
  function saveEmployee(){
    const f=copy(form.value);
    return change(state=>M.saveEmployee(state,actor.value,f,iso()),()=>{accountStatus.value='active';query.value='';close();notify('员工账号已保存','Employee account saved');});
  }
  function askDeleteEmployee(p){
    if(boss.value)show('employeeDelete',{id:p.id,revision:p.revision,name:p.name,username:p.username});
  }
  function deleteEmployee(){
    const entry=copy(form.value);
    return change(state=>M.deleteEmployee(state,actor.value,entry,iso()),()=>{close();notify('员工账号已删除，未完成任务已退回待领取','Account deleted. Open tasks returned to their queues');});
  }
  function openSettings(k){
    if(k==='settings')show(k,{routes:copy(s.value.routes),zone:s.value.zone,original:JSON.stringify([s.value.routes,s.value.zone])});
  }
  function saveSettings(){
    const f=copy(form.value);
    return change(state=>{
      M.requireBoss(actor.value);
      M.check(f.original===JSON.stringify([state.routes,state.zone]),'设置已更新，请重开','Settings changed. Reopen');
      M.check(M.zones.includes(f.zone)&&Object.values(f.routes).every(v=>!v||state.warehouses.some(w=>w.id===v)),'请选择有效的仓库和时区','Select a valid warehouse and time zone');
      syncScheduleZone(state,actor.value,state.zone,f.zone,iso());
      state.routes=f.routes;state.zone=f.zone;
    },()=>{close();notify('设置已保存','Settings saved');});
  }
  const weekdays=computed(()=>[1,2,3,4,5,6,0].map(value=>({value,label:label({1:['周一','Mon'],2:['周二','Tue'],3:['周三','Wed'],4:['周四','Thu'],5:['周五','Fri'],6:['周六','Sat'],0:['周日','Sun']}[value])})));
  const currentWorkRule=computed(()=>activeWorkRule(s.value.workCalendar,now.value));
  const reminderConfig=computed(()=>reminderSettings(s.value));
  const overdueRows=computed(()=>boss.value?overdueTasks(taskLog.value,s.value.workCalendar,reminderConfig.value,now.value):[]);
  const reminderSummary=computed(()=>!reminderConfig.value.enabled?t('提醒尚未开启','Reminders are off'):!currentWorkRule.value?t('等待工作时间规则生效','Waiting for an effective work schedule'):t('累计工作时间达到 ','Remind after ')+reminderConfig.value.minutes+t(' 分钟未提交时提醒',' working minutes without a result'));
  const reminderColumns=computed(()=>[
    {name:'device',label:t('设备 / 批次','Device / batch'),align:'left'},
    {name:'employee',label:t('员工 / 本轮计时开始','Employee / current segment start'),align:'left'},
    {name:'stage',label:t('当前环节 / 仓库','Stage / warehouse'),align:'left'},
    {name:'waiting',label:t('未提交已过工作时间','Working time awaiting result'),align:'left'},
    {name:'actions',label:t('操作','Actions'),align:'right'}
  ]);
  function openReminders(){if(!boss.value)return;if(page.value==='deskOverdue')close();else show('taskReminders');}
  function openReminderSettings(){if(boss.value)show('reminderSettings',{...copy(reminderConfig.value)});}
  function saveReminders(){
    const f=copy(form.value);
    return change(state=>saveReminderSettings(state,actor.value,f,iso()),()=>{openReminders();notify('提醒设置已保存','Reminder settings saved');});
  }
  const calendarPeople=computed(()=>[{value:'',label:t('全部员工','All employees')},...s.value.employees.map(p=>({value:p.id,label:person(p.id)}))]);
  function workRuleSummary(rule){
    if(!rule)return t('尚无已生效的工作时间，工时暂未扣除休息。','No work schedule is effective yet; breaks are not deducted.');
    return weekdays.value.filter(d=>rule.weekdays.includes(d.value)).map(d=>d.label).join(' / ')+' · '+rule.start+'–'+rule.end+
      (rule.end<rule.start?t('（次日）',' (next day)'):'')+' · '+(rule.lunchEnabled?t('午休 ','Break ')+rule.lunchStart+'–'+rule.lunchEnd:t('无固定午休','No fixed break'))+' · '+rule.zone;
  }
  function openWorkCalendar(){
    if(!boss.value)return;
    const calendar=s.value.workCalendar||emptyWorkCalendar(),base=currentWorkRule.value||calendar.periods.at(-1);
    const rule={...calendarDraft(s.value.zone,today.value),...(base?copy(base):{}),effectiveFrom:today.value};
    const defaults={start:rule.start,end:rule.end,lunchEnabled:rule.lunchEnabled===true,lunchStart:rule.lunchStart||'',lunchEnd:rule.lunchEnd||''};
    show('workCalendar',{revision:calendar.revision,rule,exceptions:copy(calendar.exceptions).map(e=>e.working?e:{...defaults,...e})});
  }
  function addWorkException(){
    const {start,end,lunchEnabled,lunchStart,lunchEnd}=form.value.rule;
    form.value.exceptions.push({date:form.value.rule.effectiveFrom,employeeId:'',working:false,start,end,lunchEnabled:lunchEnabled===true,lunchStart:lunchStart||'',lunchEnd:lunchEnd||'',note:''});
  }
  function saveCalendar(){
    if(form.value.removeDate)return;
    const f=copy(form.value);
    return change(state=>saveWorkCalendar(state,actor.value,f,iso()),()=>{close();notify('工作时间已保存，工时已按规则更新','Work schedule saved and task hours updated');});
  }
  function deleteCalendarRule(){
    const {removeDate,revision}=form.value;
    if(modal.value!=='workCalendar'||!removeDate)return;
    return change(state=>removeWorkRule(state,actor.value,removeDate,revision,iso()),()=>{
      close();notify('作息规则已删除，工时已重新计算','Schedule rule removed and working time recalculated');
    });
  }
  const removedExceptionCount=computed(()=>{
    const calendar=s.value.workCalendar;
    const first=calendar.periods.find(r=>r.effectiveFrom!==form.value.removeDate);
    return calendar.exceptions.filter(e=>!first||e.date<first.effectiveFrom).length;
  });
  function openWarehouse(w){show('warehouse',w?{...s.value.warehouses.find(x=>x.id===w.id),original:JSON.stringify(s.value.warehouses.find(x=>x.id===w.id))}:{name:'',location:'',purpose:''});}
  function saveWarehouse(){
    const f=copy(form.value);
    return change(state=>{M.requireBoss(actor.value);const name=f.name.trim(),location=f.location.trim();
      M.check(name,'请填写仓库名称','Enter a warehouse name');
      M.check(!state.warehouses.some(w=>w.id!==f.id&&w.name.toLowerCase()===name.toLowerCase()&&w.location.toLowerCase()===location.toLowerCase()),'该位置的仓库名称重复','Duplicate warehouse at this location');
      if(f.id){const w=state.warehouses.find(x=>x.id===f.id);M.check(w&&JSON.stringify(w)===f.original,'仓库已更新，请重开','Warehouse changed. Reopen');
        if(w.name!==name)delete w.en;Object.assign(w,{name,location,purpose:f.purpose||''});
      }else{const id=M.id();const number=1+Math.max(0,...state.warehouses.map(w=>Number(w.code?.split('-')[1])||0));state.warehouses.push({id,name,location,purpose:f.purpose||'',code:'WH-'+String(number).padStart(3,'0')});if(state.warehouses.length===1)state.routes=Object.fromEntries(M.physicalStages.map(k=>[k,id]));}
    },()=>{close();notify('仓库已保存','Warehouse saved');});
  }
  function claimSelected(){
    const k=station.value,entries=chosen.value.map(u=>({n:u.n,revision:u.revision}));
    return change(state=>M.claim(state,actor.value,k,entries,iso()),()=>notify('已领取，可登记处理结果','Claimed. Ready to record results'));
  }
  function openWork(){
    const job={stage:station.value,entries:chosen.value.map(u=>M.formFor(u,station.value))};
    if(job.stage==='clean')return submitWork(job);
    show('workForm',job);
  }
  function finishWork(){return submitWork(copy(form.value));}
  function submitWork(f){
    return change(state=>{
      const at=iso();
      if(actor.value==='manager'&&['triage','scrapReview'].includes(f.stage)){
        for(const e of f.entries){
          const u=M.workUnit(state,actor.value,f.stage,e);
          if(!u.owner){M.claim(state,actor.value,f.stage,[e],at);e.revision=u.revision;}
        }
      }
      M.complete(state,actor.value,f.stage,f.entries,at);
    },()=>{close();selection.value=[];if(f.stage==='clean')notify('翻新完成，已入待售仓','Finishing complete. Moved to ready stock');else notify('处理结果已保存','Results saved');});
  }
  function trace(n){activeDevice.value=n;error.value='';}
  function openLabel(n){show('label',{n});}
  function openBatchLabels(){
    if(!currentReceipt.value.posted||!receiptUnits.value.length)return;
    show('batchLabels',{id:currentReceipt.value.id});
  }
  async function printLabels(){
    if(printing.value||!labelUnits.value.length)return;
    printing.value=true;
    try{
      await nextTick();
      const markup=document.querySelector('.refurb-label-sheet')?.innerHTML;
      M.check(markup,'标签尚未生成，请重新打开','Labels are not ready. Reopen the preview');
      labelPrintFrame?.remove();
      const frame=document.createElement('iframe');labelPrintFrame=frame;
      frame.title='Device label print document';
      Object.assign(frame.style,{position:'fixed',width:'1px',height:'1px',right:'0',bottom:'0',border:'0',opacity:'0',pointerEvents:'none'});
      frame.setAttribute('aria-hidden','true');
      const loaded=new Promise((resolve,reject)=>{
        frame.onload=resolve;
        frame.onerror=()=>reject(Error('打印页面无法加载|Could not load the print page'));
      });
      frame.srcdoc='<!doctype html><html><head><meta charset="utf-8"><title>Device labels</title><style>'+
        '@page{size:A4;margin:10mm}*{box-sizing:border-box}body{margin:0;color:#000;background:white;font-family:Arial,"Microsoft YaHei",sans-serif}'+
        '.refurb-label-sheet{font-size:0}.refurb-print-label{display:inline-block;vertical-align:top;width:55mm;min-height:32mm;margin:0 3mm 3mm 0;padding:2mm;text-align:center;font-size:12px;line-height:1.35;break-inside:avoid;page-break-inside:avoid;border:0.2mm solid #ddd;overflow-wrap:anywhere}'+
        '.refurb-print-label b{font-size:16px}.refurb-print-label svg{display:block;max-width:100%;height:auto;margin:1mm auto}.refurb-label-batch{font-size:10px}'+
        '</style></head><body><div class="refurb-label-sheet">'+markup+'</div></body></html>';
      document.body.appendChild(frame);
      await loaded;
      await frame.contentDocument.fonts.ready;
      frame.contentWindow.focus();
      frame.contentWindow.print();
    }catch(e){fail(e);}
    finally{printing.value=false;}
  }
  function barcode(el,n){
    if(!el||!window.JsBarcode)return;
    window.JsBarcode(el,M.code(n),{format:'CODE128',height:38,width:2,margin:5,displayValue:false});
    // Transformed SVGs can clip adjacent content on later printed pages.
    el.style.removeProperty('transform');
  }
  const pageAllSelected=computed(()=>tableRows.value.length>0&&tableRows.value.every(u=>selection.value.includes(u.n)));
  function toggleAll(checked){
    const pageIds=tableRows.value.map(u=>u.n),pageSet=new Set(pageIds);
    selection.value=checked?[...new Set([...selection.value,...pageIds])]:selection.value.filter(n=>!pageSet.has(n));
  }
  function list(title,units){drill.value={title,ids:units.map(u=>u.n)};show('devices');}
  function staffDetail(p,filter='all'){show('staffDetail',{p,filter});}
  function openAssistantSource(source){
    if(!boss.value)return;
    if(source.kind==='device'&&item(source.id))trace(source.id);
    else if(source.kind==='batch'&&batch(source.id).posted)openBatchProgress(source.id);
    else if(source.kind==='receipt'&&batch(source.id).id){receiptStatus.value='all';go('receipts');query.value=batch(source.id).batch;}
    else if(source.kind==='employee'&&employeeById(source.id)){
      if(source.range){periodMode.value='custom';periodStart.value=source.range.start;periodEnd.value=source.range.end;}
      staffDetail(source.id);
    }else if(source.kind==='warehouse'&&s.value.warehouses.some(w=>w.id===source.id))list(whName(source.id),s.value.units.filter(u=>u.wh===source.id&&!['sold','scrap'].includes(u.stage)));
    else if(source.kind==='calendar')openWorkCalendar();
    else if(source.kind==='page'&&['batches','accounts','warehouses','overview','revenue','receipts'].includes(source.id)){
      if(source.id==='receipts')receiptStatus.value='all';
      if(source.id==='batches')batchStatus.value='all';
      if(source.id==='accounts'&&source.range){periodMode.value='custom';periodStart.value=source.range.start;periodEnd.value=source.range.end;}
      if(source.id==='revenue'){
        saleChannelFilter.value=source.saleChannel||'all';batchFilter.value='';
        if(source.period==='all'||!source.range){salePeriod.value='all';}
        else if(['month','lastMonth'].includes(source.period)){
          salePeriod.value='month';saleMonth.value=source.range.start.slice(0,7);
        }else{salePeriod.value='range';saleRange.value={...source.range};}
      }
      go(source.id);
    }
  }
  const correctionRecord=computed(()=>modal.value==='timeCorrection'?taskLog.value.find(r=>r.id===form.value.taskId):null);
  const correctionLink=computed(()=>{
    const info=taskLinkContext(taskLog.value,correctionRecord.value);
    return {...info,error:info.error?info.error.split('|')[lang.value==='zh'?0:1]:''};
  });
  const correctionScopes=computed(()=>[{value:'single',label:t('仅修正本台','This task only')},{value:'next',label:t('同时调整下一台起点','Also adjust next start'),disable:!!correctionLink.value.error}]);
  function correctionOffset(value){
    const minutes=(Date.parse(M.localInput(value,s.value.zone)+'Z')-Math.floor(Date.parse(value)/60000)*60000)/60000;
    return 'UTC'+(minutes>=0?'+':'−')+String(Math.floor(Math.abs(minutes)/60)).padStart(2,'0')+':'+String(Math.abs(minutes)%60).padStart(2,'0');
  }
  const correctionOccurrences=computed(()=>modal.value==='timeCorrection'?correctionTimeChoices(form.value.end,form.value.zone).map((value,i)=>({value:i,label:t('第 '+(i+1)+' 次','Occurrence '+(i+1))+' · '+correctionOffset(value)})):[]);
  function correctionEndChanged(value){error.value='';form.value.endOccurrence=correctionOccurrence(value,form.value.zone,correctionRecord.value?.adjustedEnd||correctionRecord.value?.end);}
  function correctionStamp(value){return value?taskTime(value)+(correctionTimeChoices(correctionLocalTime(value,s.value.zone),s.value.zone).length>1?' · '+correctionOffset(value):''):'—';}
  const correctionPreview=computed(()=>{
    if(modal.value!=='timeCorrection'||(!form.value.end&&form.value.mode==='set'))return null;
    try{return previewTaskCorrection(s.value,form.value,new Date(now.value).toISOString());}catch(e){return {error:String(e.message).split('|')[lang.value==='zh'?0:1]||e.message};}
  });
  const correctionModes=computed(()=>options({set:['修正实际结束时间','Correct actual end'],restore:['恢复原始计时','Restore original timing']}));
  function openTimeCorrection(record){
    if(!boss.value)return;
    const fromReminders=modal.value==='taskReminders'||(!modal.value&&page.value==='deskOverdue');
    show('timeCorrection',{p:record.by,returnTo:fromReminders?'taskReminders':form.value.returnTo||'staffDetail',returnFilter:form.value.filter||form.value.returnFilter||'all',n:record.n,taskId:record.id,revision:item(record.n).revision,timingToken:record.timingToken,
      zone:s.value.zone,mode:'set',scope:record.linkNext?'next':'single',end:correctionLocalTime(record.adjustedEnd||record.end,s.value.zone),
      endOccurrence:correctionOccurrence(correctionLocalTime(record.adjustedEnd||record.end,s.value.zone),s.value.zone,record.adjustedEnd||record.end),reason:''});
  }
  function openLinkedCorrection(c){
    const r=taskLog.value.find(r=>r.id===c.sourceTaskId);
    if(r)openTimeCorrection(r);
    else fail(Error('关联的源设备记录已清除，无法打开|The linked source device record was cleared and cannot be opened'));
  }
  function backFromCorrection(f=form.value){if(f.returnTo==='taskReminders')openReminders();else staffDetail(f.p,f.returnFilter||'all');}
  function dismissDialog(){if(modal.value==='timeCorrection')backFromCorrection();else if(modal.value==='reminderSettings')openReminders();else close();}
  function saveTimeCorrection(){
    const f=copy(form.value);
    return change(state=>saveTaskCorrection(state,actor.value,f,iso()),()=>{
      backFromCorrection(f);notify('工时已更新，修改原因与记录已保留','Task time updated. Reason and history retained');
    });
  }
  function desc(h){
    if(h.kind==='returnReceive'){
      const row=boss.value&&s.value.returnReceipts?.find(r=>r.id===h.returnId);
      const fields=[t('退货实收 · 回原仓待检测','Return received · awaiting inspection'),whName(h.wh),h.returnRef];
      if(row?.saleAmount)fields.push(t('原单 ','Original sale ')+returnAmount(row.saleAmount));
      if(row?.refundAmount)fields.push(t('退款记录 ','Recorded refund ')+returnAmount(row.refundAmount));
      return fields.join(' · ');
    }
    if(h.kind==='sale')return t('销售出库','Sold and dispatched')+' · '+saleChannelName(h.channel)+(h.orderRef?' · '+t('网店订单 ','Order ')+h.orderRef:'');if(h.kind==='release')return h.reason==='employeeDeleted'?t('员工账号删除 · 退回待领取','Employee deleted · returned to queue'):t('作业范围变更 · 退回待领取','Access changed · returned to queue');if(h.kind==='receive')return t('确认入库','Receipt confirmed');if(h.kind==='claim')return t('领取','Claimed')+' · '+stage(h.from);
    if(h.kind==='legacy')return t('旧版交接','Legacy handoff')+' · '+stage(h.to);return label(M.outcomes[h.result]);}
  const editSpecKeys=u=>Object.keys(M.specs).filter(k=>u.type==='laptop'||!['screen','battery'].includes(k));
  const faultLine=h=>(h?.faults||[]).map(k=>label(M.faults[k])+(k==='other'&&h.other?' · '+h.other:'')).join(' / ');
  const oldFault=u=>[...u.history].reverse().find(h=>h.faults?.length);
  const summary=u=>[u.spec.cpu,u.spec.ram,u.spec.disk].filter(Boolean).join(' / ')||t('待初检补录','Awaiting inspection');
  const isForm=computed(()=>['receipt','warehouse','settings','workCalendar','reminderSettings','timeCorrection','employee','workForm','sale'].includes(modal.value));
  function onDialogEnter(e){
    if(['receipt','sale'].includes(modal.value)&&e.target?.tagName==='INPUT')e.preventDefault();
  }
  function submitDialog(){
    if(busy.value)return;
    const actions={sale:saveSale,receipt:()=>saveReceipt(true),warehouse:saveWarehouse,settings:saveSettings,workCalendar:saveCalendar,reminderSettings:saveReminders,timeCorrection:saveTimeCorrection,employee:saveEmployee,workForm:finishWork};
    return actions[modal.value]?.();
  }
  const overdueCount=computed(()=>overdueRows.value.length);
  const deskTabs=computed(()=>Object.entries(deskSections).map(([key,section])=>{
    const name=label(section.label);
    const pending=section.station?unitsFor(section.station).length:key==='desk'?draftCount.value:key==='deskOverdue'?overdueCount.value:null;
    const unit=key==='desk'?t('张收货单','receipts'):t('台设备','devices');
    return {key,label:name,icon:section.icon,to:destination(key),pending,ariaLabel:pending===null?name:name+' · '+pending+' '+unit};
  }));
  const deskPendingTotal=computed(()=>deskTabs.value.reduce((sum,tab)=>sum+(tab.pending??0),0));
  const navigation=computed(()=>Object.entries(modules).filter(([k])=>boss.value||k==='home'||k==='work').map(([key,v])=>({
    key,label:label(v),icon:v[2],description:t(v[3],v[4]),to:destination(key),pending:key==='desk'?deskPendingTotal.value:0
  })));
  const moduleItems=computed(()=>navigation.value.filter(item=>item.key!=='home').map(item=>({...item,routeName:item.to.name,params:item.to.params})));
  function translate(text){
    if(text==='欢迎使用 NONWOVEN Factory OS')return t('欢迎使用 MaxDirect OS','Welcome to MaxDirect OS');
    if(text.startsWith('从下方选择模块'))return t('请从下方选择模块，或使用侧边菜单进入。','Select a module below or use the side menu.');
    return text==='模块导航'?t('模块导航','Modules'):text;
  }
  const tabs=computed(()=>{
    if(main.value==='desk')return deskTabs.value;
    const keys=main.value==='settings'?settingsPages:main.value==='stock'?['warehouses','receipts','ready']:main.value==='commerce'?commercePages:main.value==='reports'?reportPages:main.value==='work'?allowed.value:[];
    return keys.map(key=>{
      const work=M.workStages.includes(key),pending=work?unitsFor(key).filter(u=>!own(u)).length:0;
      const name=work?stage(key):label(pageNames[key]);
      const pendingLabel=['triage','scrapReview'].includes(key)?t('待处理','Awaiting review'):t('待领取','Unclaimed');
      return {key,label:name,icon:key==='apiKeys'?'vpn_key':icons[key],to:work?destination('work',key):destination(key),work,pending,
        ariaLabel:work?name+' · '+pendingLabel+' '+pending:name};
    });
  });
  const options=map=>Object.entries(map).map(([value,v])=>({value,label:label(v)}));
  const warehouseOptions=computed(()=>s.value.warehouses.map(w=>({value:w.id,label:whName(w.id)})));
  const batchOptions=computed(()=>[{value:'',label:t('全部批次','All batches')},...s.value.receipts.filter(r=>r.posted).map(r=>({value:r.id,label:r.batch}))]);
  const flow=reactive(useProcessView({state:s,taskLog,active:()=>boss.value&&page.value==='process',t,person,whName}));
  const deviceTimes=reactive(useDeviceTimeView({state:s,now,pageKey:page,boss,taskLog,batchOptions,t}));
  const commerce=reactive(useCommerce({state:s,which,page,boss,t,enabled:!returnDemo&&root.hasAttribute('data-recognition')}));
  const returnPolicy=reactive(useReturnPolicy({state:s,which,page,actor,change,t,notify}));
  const pendingReturns=computed(()=>pendingReturnRows(s.value));
  const lastReturn=computed(()=>(s.value.returnReceipts||[]).filter(row=>row.receivedAt).sort((a,b)=>b.receivedAt.localeCompare(a.receivedAt))[0]);
  const returnScan=ref(''), scanInput=ref(null);
  const returnAmount=money=>money?money.currency+' '+money.amount:'—';
  const returnReady=()=>boss.value && page.value==='commerceReturns';
  watch([page,which,actor],()=>{returnScan.value='';});
  async function submitReturnScan(){
    if(!returnReady()||!connected.value||busy.value)return;
    const scan=returnScan.value.trim(), workspace=which.value;
    if(!scan)return;
    await change(state=>{
      M.check(returnReady()&&which.value===workspace,'工作区已切换，请重新扫码','Workspace changed. Scan again');
      const matches=pendingReturnRows(state).filter(row=>[row.asset,row.serial].some(value=>value&&value.toUpperCase()===scan.toUpperCase()));
      M.check(matches.length>0,'未找到这台设备的待收退货，请核对条码或收货记录','No pending return matches this scan. Check the label or receipt');
      M.check(matches.length===1,'序列号对应多笔退货，请扫描唯一设备编号','Several returns match. Scan the unique asset ID');
      receiveReturn(state,actor.value,matches[0].id,scan,iso());
    },()=>{returnScan.value='';});
    await nextTick();
    scanInput.value?.focus();
    if(returnScan.value)scanInput.value?.select?.();
  }
  function nextSampleReturn(){
    if(!returnDemo||!returnReady()||!connected.value||busy.value)return;
    return change(state=>{
      M.check(which.value==='returns-demo'&&returnReady(),'请在退货演示工作区操作','Open the return demo workspace');
      M.check(!pendingReturnRows(state).length,'演示退货已在待收货清单','A demo return is already awaiting receipt');
      const at=iso();
      prepareSampleReturn(state,at,at);
    },()=>{returnScan.value='';nextTick(()=>scanInput.value?.focus());});
  }
  const commerceOps=reactive(useCommerceOperations({state:s,commerce,t,openDevice:key=>{
    go('commerceRehearsal');
    if(key)commerce.currentKey=key;
  }}));
  const commerceQueueCards=computed(()=>[
    {key:'unlinked',page:'commerceProducts',icon:'link_off',label:t('待关联商品','Unlinked devices')},
    {key:'available',page:'commerceProducts',icon:'inventory_2',label:t('已关联可售','Linked and available')},
    {key:'reserved',page:'commerceOrders',icon:'pending_actions',label:t('待发货订单','Awaiting shipment')},
    {key:'shipped',page:'commerceOrders',icon:'local_shipping',label:t('已发货订单','Shipped orders')}
  ]);
  function openCommerceQueue(section,filter){
    commerce.mode='demo';
    if(section==='commerceProducts')commerceOps.selectProductStatus(filter);
    else commerceOps.selectOrderStatus(filter);
    go(section);
  }
  function openShopifyView(section,fulfillment=''){
    commerce.mode='live';
    if(section==='commerceOrders')commerce.storeFilters={search:'',channel:'',fulfillment};
    go(section);
  }
  const queueOptions=computed(()=>options({all:['全部待办','All tasks'],unclaimed:['待领取','Unclaimed'],mine:['我领取的','My claims']}));
  const roleOptions=computed(()=>options(M.staffRoles));
  const resultOptions=e=>Object.keys(M.moves[form.value.stage]).map(value=>({value,label:label(M.outcomes[value]),disable:value==='finishIssue'&&!item(e.n).history.some(h=>h.result==='refined')}));
  const warehouseKind=ref('all'),receiptStatus=ref('all');
  const warehouseKinds=computed(()=>options({all:['全部仓库','All warehouses'],work:['工序用仓','Workstations'],stock:['待售用仓','Ready stock']}));
  const receiptStatuses=computed(()=>options({all:['全部','All'],draft:['草稿','Draft'],posted:['已入库','Received']}));
  function inWarehouseGroup(w){
    if(warehouseKind.value==='stock')return s.value.routes.ready===w.id;
    if(warehouseKind.value==='work')return M.physicalStages.some(k=>k!=='ready'&&s.value.routes[k]===w.id);
    return true;
  }
  const pageSize=ref(20),pageNumber=ref(1);
  const allRows=computed(()=>{
    if(page.value==='warehouses')return s.value.warehouses.filter(w=>inWarehouseGroup(w)&&matches(w.code,whName(w.id),w.location,w.purpose)).map(w=>({...w,key:w.id,stock:warehouseStock(w.id).length}));
    if(listPage.value==='receipts'){
      const status=page.value==='desk'?'draft':receiptStatus.value;
      return receipts.value.filter(r=>status==='all'||Boolean(r.posted)===(status==='posted')).map(r=>({...r,key:r.id}));
    }
    return visible.value.map(u=>({...u,key:u.n}));
  });
  const maxPage=computed(()=>Math.max(1,Math.ceil(allRows.value.length/pageSize.value)));
  const tableRows=computed(()=>allRows.value.slice((pageNumber.value-1)*pageSize.value,pageNumber.value*pageSize.value));
  const tableColumns=computed(()=>listingColumns(listPage.value,{t,boss:boss.value,stage:station.value,canSelect:(page.value==='ready'&&boss.value)||(listPage.value==='work'&&level(station.value)==='edit'),price,whName,count,batch,own,person,claimDuration,code:M.code}));
  function openTableRow(row){
    if(page.value==='warehouses')return show('warehouseCard',{id:row.id});
    if(listPage.value==='receipts')return openReceipt(batch(row.id));
    trace(row.n);
  }
  const warehouseFields=computed(()=>{
    const w=s.value.warehouses.find(x=>x.id===form.value.id)||{};
    return [[t('仓库编码','Warehouse code'),w.code],[t('仓库名称','Warehouse name'),whName(w.id)],[t('仓库用途','Purpose'),w.purpose],[t('仓库位置','Location'),w.location]];
  });
  const deviceFields=computed(()=>{
    const u=unit.value;if(!u)return [];
    return [[t('设备类型','Type'),label(M.types[u.type])],[t('原厂序列号','Serial'),u.serial],[t('卖家标称配置','Seller specs'),u.declared],
      ...editSpecKeys(u).map(k=>[label(M.specs[k]),u.spec[k]]),[t('当前盘','Drive')+' #'+u.prep.drive,label(M.wipes[u.prep.wipe])+' · '+label(M.systems[u.prep.system])],...(boss.value?[[costLabel(u)+' (AUD)',price(u.unitPrice)]]:[]),
      ...(boss.value&&u.sale?[[t('销售渠道','Sales channel'),saleChannelName(recordedSaleChannel(u))],[t('成交价（AUD）','Sale price (AUD)'),cash(u.sale.priceCents)],[t('买卖差额（AUD）','Sale less purchase (AUD)'),cash(u.sale.priceCents-u.sale.costCents)],[t('销售出库时间','Sold at'),time(u.sale.at)]]:[])];
  });
  const metrics=computed(()=>[['all',t('在库设备','In stock'),u=>!['scrap','sold'].includes(u.stage)],['wip',t('工序待办','Work in progress'),u=>!['ready','scrap','sold'].includes(u.stage)],['ready',stage('ready'),u=>u.stage==='ready'],['scrap',stage('scrap'),u=>u.stage==='scrap']].map(([key,label,predicate])=>({key,label,rows:scope.value.filter(predicate)})));
  const queues=computed(()=>queueReport(scope.value));
  const routesReport=computed(()=>routeReport(scope.value));
  const faultRows=computed(()=>faultReport(scope.value));
  const binReport=computed(()=>warehouseReport(scope.value,s.value.warehouses));
  const binName=r=>r.key==null?t('仓库未记录','Unassigned warehouse'):whName(r.key);
  const routeName=k=>label({premium:['高端机送精修','Premium refurbishment'],normal:['直接复检','Direct reinspection'],skip:['免复检送翻新','Bypass reinspection']}[k]);
  const batchStatus=ref('all');
  const batchStatusOptions=computed(()=>options({all:['全部已入库批次','All received batches'],active:['整备中','In progress'],settled:['已处理完毕','Fully processed']}));
  const batchGroupNames=computed(()=>({wip:t('整备中','In progress'),ready:t('待售','Ready'),sold:t('已售','Sold'),scrap:t('已报废','Scrapped')}));
  const batchReports=computed(()=>batchReport(s.value.receipts,s.value.units));
  const batchRows=computed(()=>batchReports.value.filter(r=>(batchStatus.value==='all'||batchStatus.value===r.status)&&matches(r.receipt.batch,r.receipt.seller)));
  const batchTotals=computed(()=>batchRows.value.reduce((sum,r)=>({total:sum.total+r.total,wip:sum.wip+r.counts.wip,settled:sum.settled+r.settled}),{total:0,wip:0,settled:0}));
  const batchStatusLabel=r=>r.status==='empty'?t('暂无设备记录','No device records'):r.status==='active'?t('整备中','In progress'):r.counts.scrap?t('已处理完毕 · 含报废','Fully processed · includes scrap'):t('整备完成','Refurbishment complete');
  const batchPercent=r=>r.total?(r.ratio>0&&r.ratio<1?(Math.floor(r.ratio*1000)/10).toFixed(1):String(r.ratio*100))+'%':'—';
  const batchColumns=computed(()=>cols([
    ['batch','进货批次 / 卖家','Batch / seller',r=>r.receipt.batch],['total','入库台数','Received',r=>r.total,'right'],
    ['progress','处理进度','Processing progress',r=>r.ratio],
    ...Object.keys(batchGroupColors).map(k=>[k,batchGroupNames.value[k],batchGroupNames.value[k],r=>r.counts[k],'right']),
    ['actions','操作','Actions',()=>null,'right']
  ],t).map(c=>({...c,sortable:['batch','total','progress'].includes(c.name)})));
  const batchProgress=computed(()=>batchReports.value.find(r=>r.id===form.value.id));
  function openBatchProgress(id){if(boss.value)show('batchProgress',{id,stage:'',search:''});}
  function openBatchTimes(id){
    if(!boss.value)return;
    deviceTimes.clearFilters();deviceTimes.batch=id;deviceTimes.page=1;deviceTimes.selectedN=null;
    go('deviceTimes');
  }
  const batchStageRows=computed(()=>{
    const counts=batchProgress.value?.stages||{};
    return [...Object.keys(M.stages),...Object.keys(counts).filter(k=>!M.stages[k])].filter(k=>counts[k]).map(key=>({key,label:stage(key),count:counts[key]}));
  });
  const batchDeviceRows=computed(()=>{
    const search=String(form.value.search||'').trim().toLowerCase();
    return (batchProgress.value?.units||[]).filter(u=>(!form.value.stage||u.stage===form.value.stage)&&
      [M.code(u.n),u.brand,u.model,u.serial].join(' ').toLowerCase().includes(search)).slice().sort((a,b)=>a.n-b.n);
  });
  const deviceWarehouse=u=>u.stage==='sold'?t('已出库','Dispatched'):u.stage==='scrap'?t('已报废，无在库仓位','Scrapped; no stock location'):s.value.warehouses.some(w=>w.id===u.wh)?whName(u.wh):t('仓库未记录','Warehouse not recorded');
  function deviceWarehouseNote(u){
    if(u.stage==='scrap')return '';
    if(u.stage==='sold')return (u.sale?.wh||u.wh)?t('原出库仓','Dispatched from')+' · '+whName(u.sale?.wh||u.wh):'';
    const w=s.value.warehouses.find(w=>w.id===u.wh);
    return w?[w.code,w.location].filter(Boolean).join(' · '):'';
  }
  const deviceProgressLabel=u=>u.stage==='sold'?t('已销售出库','Sold and dispatched'):u.stage==='scrap'?t('报废已确认','Scrap confirmed'):u.stage==='ready'?t('整备完成，等待出售','Refurbished; awaiting sale'):['triage','scrapReview'].includes(u.stage)?t('待老板处理','Awaiting owner review'):u.owner?t('处理中','In progress'):t('待领取','Unclaimed');
  const batchDeviceColumns=computed(()=>cols([
    ['asset','设备编号','Asset',u=>M.code(u.n)],['model','品牌 / 型号','Brand / model',u=>[u.brand,u.model].filter(Boolean).join(' ')||t('待初检登记','Awaiting identification')],
    ['stage','当前环节','Current stage',u=>stage(u.stage)],['progress','处理情况','Status',deviceProgressLabel],
    ['warehouse','所在仓库','Current warehouse',deviceWarehouse],['actions','操作','Actions',()=>null,'right']
  ],t));
  function durationSince(since){
    const minutes=Math.max(0,Math.floor((now.value-since)/60000));
    if(minutes<60)return minutes+t(' 分钟',' min');
    if(minutes<1440)return (minutes/60).toFixed(1)+t(' 小时',' h');
    return (minutes/1440).toFixed(1)+t(' 天',' d');
  }
  watch([query,pageSize,page,queue,station,warehouseKind,receiptStatus],()=>pageNumber.value=1);
  watch(maxPage,max=>{if(pageNumber.value>max)pageNumber.value=max;});
  watch(lang,k=>{$q.lang.set(k==='zh'?zhLocale:enLocale);});
  onMounted(async()=>{try{const full=root.hasAttribute('data-file');database=await connect(full,{clean});persistent.value=database.persistent;
    if(full&&!clean&&!returnDemo){const live=await database.read('live');if(live.receipts.length||live.warehouses.length)which.value='live';}
    s.value=await database.read(which.value);day.value=today.value;connected.value=true;
    try{channel=new BroadcastChannel(clean?database.name:'au-refurb-ops-v2');channel.onmessage=e=>{if(e.data===which.value)refresh();};}catch{}
    window.addEventListener('focus',refresh);timer=setInterval(()=>now.value=Date.now(),1000);
  }catch(e){fail(e);}finally{busy.value=false;}});
  watch(query,()=>selection.value=[]);watch(queue,()=>selection.value=[]);
  onBeforeUnmount(()=>{assistant.clear();api.leave();labelPrintFrame?.remove();manifest.reset();channel?.close();clearInterval(timer);window.removeEventListener('focus',refresh);});
  return {commerce,returnPolicy,returnDemo,demoReturnsHref,businessReturnsHref,pendingReturns,lastReturn,returnScan,scanInput,returnAmount,submitReturnScan,nextSampleReturn,commerceOps,commerceQueueCards,openCommerceQueue,openShopifyView,sourcePage,driveVerified,receiptPage,pageAllSelected,onDialogEnter,cleanupMode,cleanupIds,cleanupRows,allCleanupSelected,reviewCleanup,confirmCleanup,flow,deviceTimes,chatReceipt,saleChannelName,saleChannelOptions,saleChannelFilter,saleChannelFilters,warehouseStock,aiProvider,aiProviderName,assistant,openAssistantSource,recognition,api,clean,correctionOccurrences,correctionEndChanged,correctionStamp,correctionLink,correctionScopes,openLinkedCorrection,reminderConfig,overdueRows,reminderSummary,reminderColumns,openReminders,openReminderSettings,durationText,correctionRecord,correctionPreview,correctionModes,openTimeCorrection,dismissDialog,weekdays,currentWorkRule,calendarPeople,workRuleSummary,openWorkCalendar,addWorkException,batchRows,batchColumns,batchTotals,batchStatus,batchStatusOptions,batchGroupColors,batchGroupNames,batchProgress,openBatchProgress,openBatchTimes,batchDeviceRows,batchDeviceColumns,batchStageRows,batchStatusLabel,batchPercent,deviceProgressLabel,deviceWarehouse,deviceWarehouseNote,periodMode,periodOptions,periodStart,periodEnd,periodMonth,staffRange,periodError,periodCurrentLabel,setPeriodMode,employeeById,activeStaff,identities,accountStatus,accountOptions,accountRows,accountColumns,accountMetrics,accountTotals,detailStats,detailFilters,detailRows,openEmployee,saveEmployee,askDeleteEmployee,deleteEmployee,manifest,costLabel,revenueMetrics,salesColumns,cash,cents,receivedCost,openSale,revenue,saleMonth,salePeriod,saleRange,selectSalePeriod,deleteCalendarRule,removedExceptionCount,warehouseKind,warehouseKinds,receiptStatus,receiptStatuses,drawer,navClick,navigation,moduleItems,translate,tabs,workStyleTabs,listPage,isForm,submitDialog,refreshing,refresh,options,warehouseOptions,batchOptions,roleOptions,queueOptions,resultOptions,pageSize,pageNumber,maxPage,allRows,tableRows,tableColumns,openTableRow,warehouseFields,deviceFields,metrics,queues,routesReport,faultRows,binReport,binName,routeName,durationSince,M,standalone,modalTitle,pageNames,s,actor,lang,page,station,which,busy,connected,persistent,form,modal,error,selection,query,queue,day,today,batchFilter,drill,activeDevice,boss,t,label,person,whName,stage,level,time,price,batch,count,unitsFor,staffIds,allowed,main,own,visible,receipts,chosen,claimable,ownerDecision,actionable,draftCount,scope,workStats,currentReceipt,receiptUnits,labelUnits,printing,printLabels,openBatchLabels,item,unit,recent,close,show,go,changeActor,switchSpace,openReceipt,saveReceipt,openSettings,saveSettings,openWarehouse,saveWarehouse,claimSelected,openWork,finishWork,trace,openLabel,barcode,toggleAll,list,staffDetail,taskStatus,taskTime,desc,editSpecKeys,faultLine,oldFault,summary,effortDuration};
}});
app.use(Quasar,{lang:zhLocale,plugins:{Notify},config:{notify:{position:'right',timeout:2500,textColor:'white'}},
  directives:{Ripple,ClosePopup},components:{QLayout,QHeader,QToolbar,QToolbarTitle,QBtn,QTooltip,QSpace,QBtnDropdown,QList,QItem,QItemLabel,QItemSection,QIcon,QDrawer,QScrollArea,QPageContainer,QPage,QBanner,QCard,QCardSection,QCardActions,QTabs,QTab,QRouteTab,QBtnToggle,QBtnGroup,QCheckbox,QSelect,QInput,QTable,QTd,QTh,QBadge,QPagination,QDialog,QMarkupTable,QForm,QSeparator,QLinearProgress}});
app.use(router);
router.isReady().then(()=>app.mount(root.querySelector('[data-app]')));
