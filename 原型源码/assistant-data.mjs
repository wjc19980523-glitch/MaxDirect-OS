import {assistantSnapshot} from './operations/assistant-snapshot.mjs';
import {stages,code,siteDay,dayBounds,staffRoles} from './operations/model.mjs';
import {taskRecords,taskRange,taskWorkingMilliseconds,periodRange} from './operations/task-hours.mjs';
import {batchReport} from './operations/report-data.mjs';
import {overdueTasks,reminderSettings} from './operations/task-reminders.mjs';
import {cents} from './operations/pricing.mjs';
import {revenueReport,saleChannels,recordedSaleChannel} from './operations/sales.mjs';

export const entities=['overview','devices','batches','employees','warehouses','history','sales','settings'];
export const periods=['all','today','yesterday','week','lastWeek','month','lastMonth','custom'];
export const textFilters=['search','asset','batch','brand','model','config','warehouse','employee','stage','start','end'];
const err=message=>{throw Object.assign(Error(message),{status:400});};
const norm=v=>String(v??'').toLowerCase().replace(/[\s_-]+/g,'');
const has=(value,term)=>!term||norm(value).includes(norm(term));
const matches=(term,...values)=>!term||values.some(v=>has(v,term));
const sum=(values)=>values.reduce((a,b)=>a+(Number.isFinite(b)?b:0),0);
const plusDay=(day,n)=>new Date(Date.parse(day+'T00:00Z')+n*86400000).toISOString().slice(0,10);
const group=(rows,field)=>Object.fromEntries([...rows.reduce((m,r)=>{const k=field(r)||'未记录 / Unknown';m.set(k,(m.get(k)||0)+1);return m;},new Map())].sort((a,b)=>b[1]-a[1]));
export function validateSnapshot(input){
  if(!input||typeof input!=='object'||!['units','receipts','employees','warehouses'].every(k=>Array.isArray(input[k])&&input[k].every(x=>x&&typeof x==='object'&&!Array.isArray(x))))err('业务数据格式无效，请刷新系统后重试|Invalid business data. Refresh and retry');
  try{if(typeof input.zone!=='string'||!input.zone)throw Error();new Intl.DateTimeFormat('en',{timeZone:input.zone}).format();}catch{err('业务时区无效|Invalid business time zone');}
  if(input.units.some(u=>!Number.isSafeInteger(u.n)||!Array.isArray(u.history)))err('设备履历格式无效|Invalid device history');
  return assistantSnapshot(input);
}
export function normalizeQuery(input){
  if(!input||!entities.includes(input.entity))err('助手返回了不支持的查询，请换一种问法|Unsupported query. Rephrase the question');
  const q={entity:input.entity};
  for(const key of textFilters){if(input[key]!=null&&typeof input[key]!=='string')err('查询条件格式无效|Invalid query filter');q[key]=(input[key]||'').trim();if(q[key].length>200)err('查询条件过长|Query filter too long');}
  q.period=input.period||'all';q.inventory=input.inventory||'all';q.claim=input.claim||'all';q.saleChannel=input.saleChannel||'all';q.batchStatus=input.batchStatus||'all';q.employeeStatus=input.employeeStatus||'all';q.sort=input.sort||'default';q.limit=input.limit??20;q.offset=input.offset??0;
  if(!periods.includes(q.period)||!['all','inStock','ready','sold','scrap'].includes(q.inventory)||!['all','unclaimed','claimed'].includes(q.claim)||
    !['all','online','offline','unknown'].includes(q.saleChannel)||!['all','draft','active','settled'].includes(q.batchStatus)||!['all','active','deleted'].includes(q.employeeStatus)||!['default','newest','completed','hours','efficiency','pending'].includes(q.sort)||
    !Number.isInteger(q.limit)||q.limit<1||q.limit>30||!Number.isInteger(q.offset)||q.offset<0||q.offset>1000000||q.stage&&!Object.hasOwn(stages,q.stage))err('查询范围无效|Invalid query scope');
  if(q.period==='custom'&&!periodRange('custom',q.start,q.end))err('查询日期无效，请明确起止日期|Invalid date range. Specify start and end dates');
  return q;
}
export function queryRange(q,zone,now){
  const day=siteDay(now,zone);
  if(q.period==='custom')return periodRange('custom',q.start,q.end);
  if(q.period==='today')return {start:day,end:day};
  if(q.period==='yesterday'){const d=plusDay(day,-1);return {start:d,end:d};}
  if(q.period==='week'||q.period==='month')return periodRange(q.period,day);
  if(q.period==='lastWeek')return periodRange('week',plusDay(day,-7));
  if(q.period==='lastMonth')return periodRange('month',plusDay(day.slice(0,7)+'-01',-1));
  return {start:'1970-01-01',end:day};
}
export function queryCatalog(s,now){
  return {asOf:new Date(now).toISOString(),siteDate:siteDay(now,s.zone),zone:s.zone,revision:s.revision,
    counts:{devices:s.units.length,batches:s.receipts.length,employees:s.employees.length,warehouses:s.warehouses.length},
    stages,saleChannels:{...saleChannels,unknown:['未记录','Not recorded']},roles:staffRoles,periods:Object.fromEntries(periods.filter(p=>p!=='custom').map(period=>[period,queryRange({period},s.zone,now)]))};
}
export function queryBusiness(s,input,now=Date.now()){
  const q=normalizeQuery(input),range=queryRange(q,s.zone,now),sources=new Map();
  const ref=(kind,id,label,extra={})=>{const key=kind+':'+id;sources.set(key,{key,kind,id,label,...extra});return key;};
  const batches=new Map(s.receipts.map(r=>[r.id,r])),people=new Map(s.employees.map(p=>[p.id,p])),warehouses=new Map(s.warehouses.map(w=>[w.id,w]));
  const person=id=>id==='manager'?'老板 / Owner':people.get(id)?.name||id||'';
  const warehouse=id=>warehouses.get(id)?.name||id||'';
  const matchPerson=id=>matches(q.employee,id,person(id),people.get(id)?.username,people.get(id)?.englishName);
  const matchBatch=id=>matches(q.batch,id,batches.get(id)?.batch,batches.get(id)?.seller);
  const matchWarehouse=id=>matches(q.warehouse,id,warehouse(id),warehouses.get(id)?.code);
  const inRange=day=>!!day&&day>=range.start&&day<=range.end;
  const eventInRange=at=>{try{return inRange(siteDay(at,s.zone));}catch{return false;}};
  const salesQuery=q.entity==='sales';
  function unitMatch(u,{current=true,search=true}={}){
    return (!q.asset||norm(code(u.n))===norm(q.asset)||norm(u.serial)===norm(q.asset))&&matchBatch(u.receipt)&&has(u.brand,q.brand)&&has(u.model,q.model)&&
      (q.saleChannel==='all'||u.sale&&recordedSaleChannel(u)===q.saleChannel)&&
      (!q.config||q.config.split(/\s+/).every(term=>has(Object.values(u.spec||{}).join(' '),term)))&&matchWarehouse(salesQuery?u.sale?.wh:u.wh||u.sale?.wh)&&
      (!search||matches(q.search,code(u.n),u.serial,u.brand,u.model,Object.values(u.spec||{}).join(' '),batches.get(u.receipt)?.batch,salesQuery?u.sale?.orderRef:''))&&
      (!current||(!q.stage||u.stage===q.stage)&&matchPerson(q.entity==='sales'?u.sale?.by:u.owner)&&(q.claim==='all'||(q.claim==='claimed')===!!u.owner)&&
      (q.inventory==='all'||(q.inventory==='inStock'?!['sold','scrap'].includes(u.stage):u.stage===q.inventory)));
  }
  const sourceDevice=u=>ref('device',u.n,code(u.n));
  const device=u=>({source:sourceDevice(u),asset:code(u.n),brand:u.brand||'',model:u.model||'',type:u.type||'',serial:u.serial||'',spec:u.spec||{},declared:u.declared||'',
    stage:u.stage,stageLabel:stages[u.stage]?.[0]||u.stage,warehouse:['sold','scrap'].includes(u.stage)?'':warehouse(u.wh),owner:person(u.owner),
    batch:batches.get(u.receipt)?.batch||u.receipt,prep:u.prep,costAUD:cents(u.unitPrice)===null?null:cents(u.unitPrice)/100,costBasis:u.costBasis||'',sale:u.sale||null});
  const page=(rows,render=r=>r)=>({total:rows.length,offset:q.offset,shown:Math.max(0,Math.min(q.limit,rows.length-q.offset)),hasMore:rows.length>q.offset+q.limit,rows:rows.slice(q.offset,q.offset+q.limit).map(render)});
  const report=name=>ref('page',name,({batches:'批次进度',accounts:'员工工作情况',warehouses:'仓库管理',overview:'工作概览',revenue:'销售营收',receipts:'采购入库'})[name]||name,{range,...(name==='revenue'?{saleChannel:q.saleChannel,period:q.period}:{})});
  let data;
  if(q.entity==='overview'){
    const stock=s.units.filter(u=>!['sold','scrap'].includes(u.stage));
    data={source:report('overview'),scope:'全部当前业务记录 / All current business records',devices:s.units.length,inStock:stock.length,ready:s.units.filter(u=>u.stage==='ready').length,
      byStage:group(s.units,u=>u.stage),unclaimedByStage:group(stock.filter(u=>!u.owner&&u.stage!=='ready'),u=>u.stage),postedBatches:s.receipts.filter(r=>r.posted).length,draftBatches:s.receipts.filter(r=>!r.posted).length,
      activeEmployees:s.employees.filter(p=>!p.deletedAt).length,warehouses:s.warehouses.length};
  }else if(q.entity==='devices'||salesQuery){
    const rows=salesQuery
      ?revenueReport(s.units,'',q.saleChannel,q.period==='all'?null:range).rows.filter(u=>unitMatch(u))
      :s.units.filter(u=>unitMatch(u)&&(q.period==='all'||inRange(batches.get(u.receipt)?.date)));
    // The sales report already orders transactions by newest dispatch.
    if(q.sort!=='newest')rows.sort((a,b)=>a.n-b.n);
    else if(!salesQuery)rows.sort((a,b)=>(batches.get(b.receipt)?.date||'').localeCompare(batches.get(a.receipt)?.date||'')||a.n-b.n);
    const costs=rows.map(u=>salesQuery?u.sale.costCents:cents(u.unitPrice));
    const render=u=>salesQuery?{...device(u),saleRowKey:u.saleRowKey,saleSequence:u.saleSequence,
      costAUD:u.sale.costCents/100,dispatchWarehouse:warehouse(u.sale.wh)}:device(u);
    data={source:report(salesQuery?'revenue':'batches'),dateBasis:salesQuery?'sale date':'receiving date',...page(rows,render),
      summary:{total:rows.length,byStage:group(rows,u=>u.stage),byBrand:group(rows,u=>u.brand),byModel:group(rows,u=>u.model),byWarehouse:group(rows,u=>salesQuery?warehouse(u.sale.wh):['sold','scrap'].includes(u.stage)?u.stage:warehouse(u.wh)),
        knownCostAUD:sum(costs)/100,missingCost:costs.filter(v=>v===null).length,
        ...(salesQuery?{basis:'Historical dispatch transactions in AUD. A resale counts separately. Recorded sale prices and costs exclude refund and settlement adjustments.',
          bySaleChannel:group(rows,recordedSaleChannel),revenueAUD:sum(rows.map(u=>u.sale.priceCents))/100,soldCostAUD:sum(costs)/100,saleLessPurchaseAUD:sum(rows.map(u=>u.sale.priceCents-u.sale.costCents))/100}: {})}};
  }else if(q.entity==='batches'){
    const reports=new Map(batchReport(s.receipts,s.units).map(r=>[r.id,r]));
    const hasUnitOnlyFilter=['asset','brand','model','config','employee','stage'].some(k=>q[k])||q.inventory!=='all'||q.claim!=='all'||q.saleChannel!=='all';
    const rows=s.receipts.filter(r=>matchBatch(r.id)&&matches(q.search,r.batch,r.seller,r.id)&&(q.period==='all'||inRange(r.date))&&
      (q.batchStatus==='all'||q.batchStatus==='draft'&&!r.posted||reports.get(r.id)?.status===q.batchStatus)&&
      (!hasUnitOnlyFilter&&!q.warehouse||(r.posted?s.units.some(u=>u.receipt===r.id&&unitMatch(u,{search:false})):!hasUnitOnlyFilter&&matchWarehouse(r.wh)))).sort((a,b)=>(b.date||'').localeCompare(a.date||''));
    data={source:report('batches'),dateBasis:'receiving date',...page(rows,r=>{const p=reports.get(r.id);return {source:ref(r.posted?'batch':'receipt',r.id,r.batch),batch:r.batch,seller:r.seller,date:r.date,posted:r.posted,quantity:r.quantity,totalAUD:r.total,
      receivedAt:r.at||null,warehouse:warehouse(r.wh),lines:r.lines||[],counts:p?.counts||{},stages:p?.stages||{},totalDevices:p?.total||0,settled:p?.settled||0,settledPercent:p?Math.round(p.ratio*10000)/100:0,settledMeaning:'待售 + 已售 + 报废；不代表全部可售',
      matchingDevices:s.units.filter(u=>u.receipt===r.id&&unitMatch(u,{search:false})).length};}),summary:{batches:rows.length,posted:rows.filter(r=>r.posted).length}};
  }else if(q.entity==='employees'){
    // Compute serial timing across every task before filtering: otherwise queue gaps are counted twice.
    const records=taskRecords(s.units),unitMap=new Map(s.units.map(u=>[u.n,u]));
    const filtered=records.filter(r=>(!q.stage||r.from===q.stage)&&unitMatch(unitMap.get(r.n),{current:false,search:false}));
    const filteredIds=new Set(filtered.map(r=>r.id));
    const overdue=overdueTasks(records,s.workCalendar,reminderSettings(s),now);
    const rows=s.employees.filter(p=>matchPerson(p.id)&&matches(q.search,p.name,p.englishName,p.id,p.username)&&(q.employeeStatus==='all'||(q.employeeStatus==='deleted')===!!p.deletedAt)).map(p=>{
      const stats=taskRange(filtered,p.id,range.start,range.end,s.zone,now,s.workCalendar);
      return {id:p.id,name:p.name,username:p.username,role:staffRoles[s.roles?.[p.id]]?.[0]||'',deletedAt:p.deletedAt||null,countedHours:stats.hours,
        completedOperations:stats.done.length,operationsPerHour:stats.hours?Number((stats.done.length/stats.hours).toFixed(2)):null,pendingInRange:stats.pending,rework:stats.rework,missingClaimTimes:stats.missing,
        completedByStage:group(stats.done,r=>r.from),overdueNow:overdue.filter(r=>r.by===p.id&&filteredIds.has(r.id)).length,
        currentClaims:s.units.filter(u=>u.owner===p.id).length};
    }).sort((a,b)=>{const key=({completed:'completedOperations',hours:'countedHours',pending:'pendingInRange'})[q.sort]||'operationsPerHour';return (b[key]||0)-(a[key]||0)||a.name.localeCompare(b.name);});
    const selectedPeople=new Set(rows.map(p=>p.id));
    if(q.employeeStatus!=='deleted'&&matchPerson('manager')&&matches(q.search,'manager','老板','Owner'))selectedPeople.add('manager');
    const late=overdue.filter(r=>selectedPeople.has(r.by)&&filteredIds.has(r.id));
    data={source:report('accounts'),...page(rows,p=>({...p,source:ref('employee',p.id,p.name,{range})})),summary:{employees:rows.length,countedHours:sum(rows.map(p=>p.countedHours)),completedOperations:sum(rows.map(p=>p.completedOperations))},
      overdueDevicesNow:page(late,r=>({source:sourceDevice(unitMap.get(r.n)),asset:code(r.n),employee:person(r.by),stage:r.from,workingMinutesAwaitingResult:r.waitingMs/60000,overdueMinutes:r.overdueMs/60000})),reminders:reminderSettings(s),
      rules:'工时与员工账号页一致：按员工实际提交顺序连续计时、批量提交分摊、扣除已配置的非工作时段，应用老板工时修正。完成量为工序台次；效率=完成台次/范围内计入工时，含进行中工时，不代表维修难度或质量。作息设置生效前沿用历史计时，不能声称已扣除当时休息。',scheduleConfigured:!!s.workCalendar?.periods?.length};
  }else if(q.entity==='warehouses'){
    const rows=s.warehouses.filter(w=>matchWarehouse(w.id)&&matches(q.search,w.id,w.name,w.en,w.code,w.location));
    data={source:report('warehouses'),scope:'当前在库，不包括已售与已报废',...page(rows,w=>{const units=s.units.filter(u=>u.wh===w.id&&!['sold','scrap'].includes(u.stage)&&unitMatch(u,{search:false}));return {...w,source:ref('warehouse',w.id,w.name),stock:units.length,byStage:group(units,u=>u.stage),byBrand:group(units,u=>u.brand)};})};
  }else if(q.entity==='history'){
    const units=s.units.filter(u=>unitMatch(u,{current:false})),unitMap=new Map(units.map(u=>[u.n,u]));
    const todaySite=siteDay(now,s.zone);
    const recordInRange=r=>{
      if(q.period==='all')return true;
      if(eventInRange(r.end||r.start)||(r.corrections||[]).some(c=>eventInRange(c.at)))return true;
      if(r.status==='active'&&r.start){try{const startDay=siteDay(r.start,s.zone);return startDay<=range.end&&todaySite>=range.start;}catch{return false;}}
      return false;
    };
    const records=taskRecords(s.units).filter(r=>unitMap.has(r.n)&&matchPerson(r.by)&&(!q.stage||r.from===q.stage)&&recordInRange(r));
    const events=units.flatMap(u=>u.history.filter(h=>matchPerson(h.by)&&(!q.stage||h.from===q.stage||h.to===q.stage)&&(q.period==='all'||eventInRange(h.at))).map(h=>({...h,asset:code(u.n),n:u.n,employee:person(h.by),warehouse:warehouse(h.wh)}))).sort((a,b)=>(b.at||'').localeCompare(a.at||''));
    data={source:report('batches'),dateBasis:'event timestamp in site time zone',...page(events,h=>({...h,source:sourceDevice(unitMap.get(h.n))})),
      taskDetails:page(records,r=>{
        const ms=taskWorkingMilliseconds(r,now,s.workCalendar);
        return {id:r.id,n:r.n,asset:code(r.n),by:r.by,employee:person(r.by),from:r.from,start:r.start,end:r.end,status:r.status,
          timingStart:r.timingStart,adjustedEnd:r.adjustedEnd||null,linkNext:Boolean(r.linkNext),sharedTiming:Boolean(r.sharedTiming),
          timingState:r.timingState,timingSpans:r.timingSpans,corrections:r.corrections,event:r.event,
          countedHours:ms===null?null:ms/3600000,source:sourceDevice(unitMap.get(r.n))};
      })};
  }else{
    data={source:ref('calendar','workCalendar','工作时间与提醒设置'),zone:s.zone,routes:s.routes,workCalendar:s.workCalendar,taskReminders:reminderSettings(s),scope:'业务作息、仓库分配和提醒设置；不包含密钥或登录凭据'};
  }
  // Bound detail output, never silently turn a partial list into a total count.
  let truncated=false;
  const trimList=list=>{
    while(JSON.stringify(data).length>42000&&list?.rows?.length){list.rows.pop();list.shown=list.rows.length;list.hasMore=true;truncated=true;}
  };
  trimList(data);trimList(data.taskDetails);trimList(data.overdueDevicesNow);
  if(JSON.stringify(data).length>60000)err('此次查询结果过大，请指定员工、设备或日期范围|Query result too large. Specify an employee, asset or date range');
  return {query:q,range,zone:s.zone,asOf:new Date(now).toISOString(),data,truncated,sources:[...sources.values()]};
}
