import {duplicateManifest} from './manifest-fingerprint.mjs';
import {cents,receivedCost} from './pricing.mjs';

export const stages = {
  inspect:['初检','Initial inspection'], triage:['老板分流','Owner routing'], repair:['维修','Repair'],
  refine:['精修','Premium refurbishment'], recheck:['复检','Reinspection'], clean:['清洁翻新','Cleaning & renewal'],
  scrapReview:['报废审批','Scrap approval'], ready:['待售库存','Ready stock'], scrap:['已报废','Scrapped'], sold:['已销售出库','Sold']
};
export const workStages=['inspect','triage','repair','refine','recheck','clean','scrapReview'];
export const physicalStages=workStages.concat('ready');
export const people={
  manager:['老板','Owner'], zhou:['周宁','Ning Zhou'], gu:['顾敏','Min Gu'],
  chen:['陈凯','Kai Chen'], xu:['徐洋','Yang Xu'], lin:['林悦','Yue Lin']
};
export const types={laptop:['笔记本','Laptop'],desktop:['台式机','Desktop']};
export const faults={power:['无法开机','No power'],black:['开机黑屏','Black screen'],button:['电源键损坏','Power button damaged'],
  display:['屏幕破裂或花屏','Cracked or distorted display'],keyboard:['键盘或触控板失灵','Keyboard or touchpad failure'],
  battery:['电池无法充电','Battery fails to charge'],storage:['存储设备无法识别','Drive not detected'],
  ports:['接口失灵','Port failure'],network:['网络异常','Network fault'],heat:['过热自动关机','Thermal shutdown'],other:['其它','Other']};
export const specs={cpu:['处理器','CPU'],ram:['内存','Memory'],disk:['存储','Storage'],gpu:['显卡','Graphics'],screen:['屏幕','Display'],battery:['电池','Battery']};
export const wipes={pending:['待处理','Pending'],erased:['已清除','Erased'],blank:['已确认空白盘','Blank drive verified']};
export const systems={pending:['待准备','Pending'],installed:['系统已就绪','OS ready'],approved:['已确认无需安装','No OS required, verified']};
export const outcomes={pass:['合格','Pass'],fail:['不合格 · 送维修','Fail · send to repair'],fixed:['已修好 · 回初检','Repaired · inspect again'],
  unfixable:['无法修复 · 申请报废','Unrepairable · request scrap'],premium:['高端机 · 送精修','Premium · refurbish'],
  normal:['普通机 · 送复检','Standard · reinspect'],skip:['免复检 · 送品质部','Bypass reinspection · finish'],
  refined:['精修完成 · 送复检','Refurbished · reinspect'],functional:['功能异常 · 送维修','Functional fault · repair'],
  finishIssue:['精修效果未达标','Refurbishment rework'],cleaned:['完成翻新 · 入待售仓','Finished · release to stock'],
  approve:['确认报废','Approve scrap'],resume:['退回继续维修','Return for repair'],verified:['确认当前盘记录','Verify current drive']};
export const moves={inspect:{pass:'triage',fail:'repair'},triage:{premium:'refine',normal:'recheck',skip:'clean'},repair:{fixed:'inspect',unfixable:'scrapReview'},
  refine:{refined:'recheck'},recheck:{pass:'clean',functional:'repair',finishIssue:'refine'},clean:{cleaned:'ready'},
  scrapReview:{approve:'scrap',resume:'repair'}};
export const zones=['Australia/Sydney','Australia/Melbourne','Australia/Brisbane','Australia/Adelaide','Australia/Perth','Australia/Darwin','Australia/Hobart','Australia/Lord_Howe','Australia/Broken_Hill','Australia/Eucla'];
export const id=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
export const code=n=>'AU-'+(1000+n);
export const check=(condition,zh,en)=>{if(!condition)throw Error(zh+'|'+en);};
export const staffRoles={general:['跨区域作业','General operations'],refine:['精修专岗','Premium refurbishment only']};
export const roleStages={general:['inspect','repair','recheck','clean'],refine:['refine']};
export const defaultRoles=()=>Object.fromEntries(Object.keys(people).filter(p=>p!=='manager').map(p=>[p,p==='xu'?'refine':'general']));
export const defaultEmployees=()=>Object.entries(people).filter(([key])=>key!=='manager').map(([key,names])=>({
  id:key,name:names[0],englishName:names[1],username:key,revision:0,createdAt:null,deletedAt:null
}));
export function activeEmployee(s,key){return s.employees.find(p=>p.id===key&&!p.deletedAt);}
export function access(s,who,station){
  if(!workStages.includes(station))return 'none';
  if(who==='manager')return 'edit';
  return activeEmployee(s,who)&&roleStages[s.roles?.[who]]?.includes(station)?'edit':'none';
}
export function setStaffRoles(s,actor,roles,now){
  requireBoss(actor);
  const active=s.employees.filter(p=>!p.deletedAt);
  check(Object.keys(roles).length===active.length&&active.every(p=>Object.hasOwn(staffRoles,roles[p.id])),'请选择有效的员工作业范围','Select a valid work scope for every employee');
  for(const p of active)if(s.roles[p.id]!==roles[p.id])p.revision++;
  s.roles={...s.roles,...roles};
  releaseUnauthorizedClaims(s,actor,now,'scope');
}
function releaseUnauthorizedClaims(s,actor,now,reason){
  for(const u of s.units){
    if(u.owner&&access(s,u.owner,u.stage)!=='edit'){
      const previousOwner=u.owner;u.owner='';u.revision++;
      u.history.push({at:now,by:actor,kind:'release',from:u.stage,wh:u.wh,previousOwner,reason});
    }
  }
}
export function saveEmployee(s,actor,form,now){
  requireBoss(actor);
  const existing=form.id?activeEmployee(s,form.id):null;
  check(!form.id||(existing&&existing.revision===form.revision),'员工账号已变更，请重新打开','Account changed. Reopen it');
  const name=String(form.name||'').trim(),username=String(form.username||'').trim().toLowerCase();
  check(name,'请填写员工姓名','Enter the employee name');
  check(/^[a-z0-9][a-z0-9._-]*$/.test(username),'账号名请使用字母、数字、点、横线或下划线','Use letters, numbers, dots, hyphens or underscores for the account name');
  check(username!=='manager'&&!s.employees.some(p=>p.id!==form.id&&p.username.toLowerCase()===username),'账号名已被使用，请使用新的账号名','Account name already used. Choose another');
  check(Object.hasOwn(staffRoles,form.role),'请选择员工作业范围','Select the employee work scope');
  const key=existing?.id||'employee-'+id();
  if(existing){
    if(existing.name!==name)delete existing.englishName;
    Object.assign(existing,{name,username,updatedAt:now,revision:existing.revision+1});
  }else s.employees.push({id:key,name,username,revision:0,createdAt:now,createdBy:actor,deletedAt:null});
  s.roles[key]=form.role;
  releaseUnauthorizedClaims(s,actor,now,'scope');
  return key;
}
export function deleteEmployee(s,actor,entry,now){
  requireBoss(actor);
  const employee=activeEmployee(s,entry.id);
  check(employee&&employee.revision===entry.revision,'员工账号已变更，请重新打开','Account changed. Reopen it');
  employee.deletedAt=now;employee.deletedBy=actor;employee.revision++;
  releaseUnauthorizedClaims(s,actor,now,'employeeDeleted');
}
export const emptyPrep=(drive=1)=>({drive,wipe:'pending',system:'pending'});
export const line=()=>({type:'laptop',brand:'',model:'',listed:1,actual:1,serial:'',unitPrice:''});
export function receipt(s,now){
  const key=id(),date=siteDay(now,s.zone);
  return {id:key,revision:0,batch:'AU-'+date.replaceAll('-','')+'-'+key.slice(-6).toUpperCase(),seller:'',date,
    wh:s.routes.inspect||s.warehouses[0]?.id||'',quantity:'',total:'',lines:[]};
}
export function batchDraft(doc){
  const d=structuredClone(doc);
  if(d.posted||Object.hasOwn(d,'quantity'))return d;
  const rows=d.lines||[],complete=rows.length&&rows.every(l=>l.actual!==''&&l.actual!=null);
  d.quantity=complete?rows.reduce((sum,l)=>sum+Number(l.actual),0):'';
  const cost=complete?receivedCost(rows):null;
  if((d.total===''||d.total==null)&&cost!==null)d.total=(cost/100).toFixed(2);
  return d;
}
export function emptyState(){
  return {version:6,revision:0,zone:'Australia/Sydney',warehouses:[],routes:{},sellers:[],receipts:[],units:[],shifts:[],employees:defaultEmployees(),roles:defaultRoles(),next:1,workCalendar:{revision:0,periods:[],exceptions:[],changes:[]}};
}
const timeFormats=new Map();
function parts(value,zone){
  if(!timeFormats.has(zone))timeFormats.set(zone,new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}));
  return Object.fromEntries(timeFormats.get(zone).formatToParts(new Date(value)).map(p=>[p.type,p.value]));
}
export function localInput(value,zone){const p=parts(value,zone);return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;}
export const siteDay=(v,z)=>localInput(v,z).slice(0,10);
export function fromLocal(value,zone){
  const guess=Date.parse(value+'Z');check(Number.isFinite(guess),'时间无效','Invalid time');
  let instant=guess;
  for(let i=0;i<4;i++){const offset=Date.parse(localInput(instant,zone)+'Z')-instant;instant=guess-offset;}
  check(localInput(instant,zone)===value,'该现场时间不存在','This local time does not exist');
  return new Date(instant).toISOString();
}
export function dayBounds(day,zone){
  const next=new Date(Date.parse(day+'T00:00Z')+86400000).toISOString().slice(0,10);
  return [Date.parse(fromLocal(day+'T00:00',zone)),Date.parse(fromLocal(next+'T00:00',zone))];
}
export function mayWork(s,actor,k){check(access(s,actor,k)==='edit','当前身份没有编辑权限','Edit permission required');}
export function requireBoss(actor){check(actor==='manager','仅老板可操作','Owner access required');}
export const largeReceiptThreshold=1000;
export function saveReceipt(s,actor,doc,post,now){
  requireBoss(actor);
  const old=s.receipts.find(r=>r.id===doc.id);
  check(!old?.posted&&(old?.revision||0)===doc.revision,'收货单已变更，请重开','Receipt changed. Reopen it');
  check(doc.batch.trim(),'请填写采购批次','Enter a batch reference');
  check(!s.receipts.some(r=>r.id!==doc.id&&r.batch.trim().toLowerCase()===doc.batch.trim().toLowerCase()),'批次编号重复','Batch already exists');
  const d=batchDraft(doc);d.batch=d.batch.trim();d.seller=(d.seller||'').trim();d.revision++;d.posted=post;
  const cost=cents(d.total);
  check(d.total===''||d.total==null||cost!==null,'总金额须为非负澳元金额，最多两位小数','Enter a non-negative AUD total with up to two decimals');
  if(post){
    const qty=Number(d.quantity);
    check(Number.isSafeInteger(qty)&&qty>0,'请输入大于零的电脑总数','Enter a positive whole number of computers');
    check(qty<=100000,'本机单次最多可生成 100000 个设备编号，请分批入库','Split receipts over 100,000 devices');
    check(qty<=largeReceiptThreshold||Number(d.confirmedQuantity)===qty,'请再次核实本批台数后勾选确认','Verify and confirm the large batch quantity');
    check(!duplicateManifest(s.receipts,d),'这份清单已入库，请核对已登记批次','This manifest has already been received');
    check(cost!==null,'请输入整批收购总金额','Enter the batch purchase total');
    check(d.date,'请选择收货日期','Select a receiving date');
    const rows=d.lines||[],count=l=>Number(l.actual!==''&&l.actual!=null?l.actual:l.listed);
    const matched=rows.every(l=>Number.isSafeInteger(count(l))&&count(l)>=0)&&rows.reduce((n,l)=>n+count(l),0)===qty;
    const serials=new Set(s.units.filter(u=>u.serial).map(u=>(u.brand+'|'+u.serial).toLowerCase()));
    for(const l of rows){
      const serial=String(l.serial||'').trim(),key=(String(l.brand||'').trim()+'|'+serial).toLowerCase();
      if(!serial||count(l)!==1)continue;
      check(!serials.has(key),'序列号重复，请核对清单：'+serial,'Duplicate serial in manifest or inventory: '+serial);
      serials.add(key);
    }
    const rowCosts=rows.map(l=>{
      const n=count(l),unit=cents(l.unitPrice),sourceTotal=cents(l.sourceTotal);
      if(sourceTotal!==null&&n===Number(l.listed))return sourceTotal;
      return unit===null?null:unit*n;
    });
    const useRowCosts=matched&&rowCosts.every(Number.isSafeInteger)&&rowCosts.reduce((a,b)=>a+b,0)===cost;
    if(!s.warehouses.length&&!d.wh){
      d.wh=id();s.warehouses.push({id:d.wh,code:'WH-001',name:'收货仓',en:'Receiving warehouse',location:'',purpose:''});
      s.routes=Object.fromEntries(physicalStages.map(k=>[k,d.wh]));
    }else{
      d.wh=d.wh||s.routes.inspect||s.warehouses[0]?.id;
      check(s.warehouses.some(w=>w.id===d.wh),'请选择有效的入库仓库','Select a valid receiving warehouse');
    }
    d.quantity=qty;d.at=now;d.by=actor;
    // Reuse manifest identities only if the source rows account for the entire received batch.
    let offset=0;
    for(const [rowIndex,l] of (matched?rows:[{}]).entries()){
      const length=matched?count(l):qty;
      for(let i=0;i<length;i++,offset++){
        const brand=String(l.brand||'').trim(),serial=length===1?String(l.serial||'').trim():'';
        const amount=useRowCosts?rowCosts[rowIndex]:cost,divisor=useRowCosts?length:qty,index=useRowCosts?i:offset;
        const deviceCost=Math.floor(amount/divisor)+(index<amount%divisor?1:0);
        s.units.push({n:s.next++,receipt:d.id,type:types[l.type]?l.type:'',brand,model:String(l.model||'').trim(),declared:l.declared||'',serial,
          unitPrice:(deviceCost/100).toFixed(2),costBasis:useRowCosts?'manifest':'batch',stage:'inspect',wh:d.wh,owner:'',revision:0,spec:{},prep:emptyPrep(),
          history:[{at:now,by:actor,kind:'receive',to:'inspect',wh:d.wh}]});
      }
    }
  }
  if(d.seller&&!s.sellers.includes(d.seller))s.sellers.push(d.seller);
  if(old)s.receipts[s.receipts.indexOf(old)]=d;else s.receipts.push(d);
}
export function eligible(u,stage){return u.stage===stage;}
export function workUnit(s,actor,stage,entry){
  mayWork(s,actor,stage);const u=s.units.find(u=>u.n===entry.n);
  check(u&&eligible(u,stage)&&u.revision===entry.revision,'设备已变更，请刷新后重选','Device changed. Refresh and select it again');return u;
}
export function claim(s,actor,stage,entries,now){
  check(entries.length,'请选择设备','Select a device');
  const seen=new Set();
  const targets=entries.map(e=>{
    check(!seen.has(e.n),'所选设备重复','Duplicate device selected');seen.add(e.n);
    const u=workUnit(s,actor,stage,e);
    check(!u.owner,'设备已被领取','Already claimed');
    return u;
  });
  for(const u of targets){
    u.owner=actor;u.revision++;
    u.history.push({at:now,by:actor,kind:'claim',from:stage,wh:u.wh});
  }
}
export function formFor(u,stage){
  return {n:u.n,revision:u.revision,result:Object.keys(moves[stage])[0],type:u.type||'',brand:u.brand||'',model:u.model||'',serial:u.serial||'',spec:{...u.spec},prep:{...emptyPrep(),...u.prep},
    faults:[],other:'',note:'',replaced:false};
}
export function complete(s,actor,stage,entries,now){
  check(entries.length,'请选择设备','Select a device');
  const seen=new Set(),plans=[],pendingSerials=new Map();
  for(const e of entries){
    check(!seen.has(e.n),'所选设备重复','Duplicate device selected');seen.add(e.n);
    const u=workUnit(s,actor,stage,e);
    check(u.owner===actor,'请先由当前员工领取设备','Claim the device with the current identity first');
    const to=moves[stage]?.[e.result];check(to,'请选择处理结果','Choose an outcome');
    const note=(e.note||'').trim(),spec={...u.spec},before={...u.spec},beforePrep={...u.prep},beforeSerial=u.serial;
    let nextType=u.type,nextBrand=u.brand,nextModel=u.model,nextSerial=u.serial;
    if(stage==='inspect'){
      nextBrand=String(e.brand??u.brand??'').trim();nextModel=String(e.model??u.model??'').trim();nextType=e.type??u.type;
      if(e.result==='pass')check(types[nextType]&&nextBrand&&nextModel,'初检合格前请补齐类型、品牌和型号','Enter type, brand and model before passing');
      nextSerial=String(e.serial??u.serial??'').trim();
    }
    if(['inspect','refine','repair'].includes(stage)){
      const resolvedType=stage==='inspect'?nextType:u.type;
      for(const k of Object.keys(specs)){
        if(resolvedType==='desktop'&&['screen','battery'].includes(k))spec[k]='';
        else spec[k]=String(e.spec?.[k]??u.spec?.[k]??'').trim();
      }
    }
    if(stage==='inspect'&&e.result==='pass')check(spec.cpu&&spec.ram&&spec.disk,'初检合格前请补齐 CPU、内存和存储','Enter CPU, memory and storage before passing');
    const faultIds=[...new Set(e.faults||[])];
    if(['fail','functional'].includes(e.result)){
      check(faultIds.length&&faultIds.every(k=>faults[k]),'请至少选择一个故障现象','Select at least one fault');
      check(!faultIds.includes('other')||e.other?.trim(),'请说明其它故障','Describe the other fault');
    }
    if(['repair','refine'].includes(stage)||['finishIssue','resume'].includes(e.result))check(note,'请填写处理项目或原因','Enter the work performed or reason');
    if(e.result==='finishIssue')check(u.history.some(h=>h.result==='refined'),'该设备尚无精修记录','No previous premium refurbishment');
    let nextPrep={...u.prep};
    if(['inspect','recheck','clean'].includes(stage)&&e.prep){
      check(wipes[e.prep?.wipe]&&systems[e.prep?.system],'请选择当前盘处理结果','Select the current drive status');
      nextPrep={...nextPrep,wipe:e.prep.wipe,system:e.prep.system};
    }
    if(['repair','refine'].includes(stage)&&e.replaced){
      check(spec.disk,'换盘后请填写当前存储配置','Enter the new drive specification');nextPrep=emptyPrep(nextPrep.drive+1);
    }
    if(to==='ready')check(['erased','blank'].includes(nextPrep.wipe),'请先确认当前硬盘已清除或为空白盘','Verify drive erasure or a blank drive before moving to ready stock');
    if(to!=='scrap')check(s.warehouses.some(w=>w.id===s.routes[to]),'请先在仓库管理设置接收工序用仓','Assign a warehouse to the destination stage first');
    if(stage==='inspect'&&nextSerial){
      const key=(nextBrand+'|'+nextSerial).toLowerCase();
      check(!pendingSerials.has(key),'原厂序列号重复','Duplicate serial number');
      pendingSerials.set(key,u.n);
    }
    plans.push({u,e,to,note,spec,before,beforePrep,beforeSerial,nextType,nextBrand,nextModel,nextSerial,nextPrep,faultIds});
  }
  if(stage==='inspect'){
    const updated=new Set(plans.map(p=>p.u.n));
    for(const {u,nextBrand,nextSerial} of plans){
      if(!nextSerial)continue;
      check(!s.units.some(x=>!updated.has(x.n)&&x.brand.toLowerCase()===nextBrand.toLowerCase()&&x.serial.toLowerCase()===nextSerial.toLowerCase()),'原厂序列号重复','Duplicate serial number');
    }
  }
  for(const {u,e,to,note,spec,before,beforePrep,beforeSerial,nextType,nextBrand,nextModel,nextSerial,nextPrep,faultIds} of plans){
    if(stage==='inspect')Object.assign(u,{type:nextType,brand:nextBrand,model:nextModel,serial:nextSerial});
    u.prep=nextPrep;
    const rework=u.history.some(h=>h.kind==='complete'&&h.from===stage);
    u.spec=spec;u.revision++;u.owner='';
    u.stage=to;u.wh=to==='scrap'?'':s.routes[to];
    u.history.push({at:now,by:actor,kind:'complete',from:stage,to,wh:u.wh,result:e.result,note,
      faults:['fail','functional'].includes(e.result)?faultIds:[],other:faultIds.includes('other')?e.other.trim():'',rework,
      before,spec:{...spec},beforePrep,prep:{...u.prep},beforeSerial,serial:u.serial,replaced:!!e.replaced});
  }
}
