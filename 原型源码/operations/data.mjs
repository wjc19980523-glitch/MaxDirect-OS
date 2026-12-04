import {emptyState,receipt,line,id,siteDay,saveReceipt,formFor,claim,complete,physicalStages,emptyPrep,defaultRoles,setStaffRoles,defaultEmployees,check,requireBoss} from './model.mjs';
import {sourceFingerprint} from './manifest-fingerprint.mjs';
import {retainBatchTiming} from './task-hours.mjs';
import {emptyWorkCalendar} from './work-calendar.mjs';
import {createReturnDemo} from './return-demo.mjs';
export function exampleState(now=new Date().toISOString()){
  const s=emptyState();
  s.warehouses=[['qa','质量检测区','QA bay'],['bench','维修与精修区','Technical workshop'],['finish','清洁翻新区','Finishing bay'],['stock','待售仓','Ready stock']].map(([id,name,en],i)=>({id,name,en,code:'WH-00'+(i+1),location:['A1','B1','C1','D1'][i]}));
  s.routes={inspect:'qa',triage:'qa',repair:'bench',refine:'bench',recheck:'qa',clean:'finish',scrapReview:'bench',ready:'stock'};
  const nowMs=Date.parse(now);let step=0;
  const tick=()=>new Date(nowMs-30*60000+(++step)*22000).toISOString();
  const d=receipt(s,now);d.batch='AU-R2408';d.seller='Harbour IT Remarketing';d.quantity=9;d.total=2740;
  d.lines=[{...line(),brand:'Dell',model:'Latitude 5420',declared:'Core i5 / 16 GB / 256 GB SSD',listed:5,actual:4,unitPrice:280},
    {...line(),brand:'Lenovo',model:'ThinkPad T14 Gen 2',declared:'Core i5 / 16 GB / 256 GB SSD',listed:3,actual:3,unitPrice:360},
    {...line(),brand:'HP',model:'EliteDesk 800 G5',type:'desktop',listed:2,actual:2,unitPrice:270}];
  saveReceipt(s,'manager',d,true,tick());
  const config={cpu:'Intel Core i5',ram:'16 GB',disk:'256 GB SSD'};
  function move(index,by,result,overrides={}){
    const u=s.units[index],k=u.stage;claim(s,by,k,[{n:u.n,revision:u.revision}],tick());
    const f=formFor(u,k);Object.assign(f,{result},overrides);complete(s,by,k,[f],tick());
  }
  for(const i of [1,2,3,4,5,6,7,8]){
    if(i===2||i===8){move(i,'zhou','fail',{faults:[i===2?'black':'power']});continue;}
    move(i,i%2?'zhou':'gu','pass',{spec:config,prep:{wipe:'erased',system:'installed'}});
  }
  move(3,'manager','premium');move(4,'manager','normal');move(5,'manager','skip');
  move(6,'manager','premium');move(6,'xu','refined',{spec:{...config,disk:'512 GB SSD'},replaced:true,note:'SSD 256 GB → 512 GB'});
  move(6,'gu','pass');move(7,'manager','skip');move(7,'lin','cleaned');
  move(8,'chen','unfixable',{note:'Mainboard failure'});
  const draft=receipt(s,now);draft.seller='Westside Business IT';draft.batch='AU-R2409';draft.quantity=9;draft.total=2520;draft.lines=[{...line(),brand:'Dell',model:'Latitude 5430',listed:10,actual:9,unitPrice:280}];saveReceipt(s,'manager',draft,false,now);
  return s;
}
function legacyDraft(d,s){
  const {quantity,...defaults}=receipt(s,new Date().toISOString());
  return {...defaults,id:d.key,batch:d.batch||'',seller:d.supplier||'',date:d.date,wh:d.warehouseId?'old-'+d.warehouseId:'',
    lines:(d.lines||[]).map(l=>({...line(),brand:l.brand||'',model:l.model||'',serial:l.serial||''}))};
}
export function migrateLegacy(rows,warehouses,drafts,routeData={},oldPolicy={}){
  const s=emptyState(),map={inspect:'inspect',repair:'repair',clean:'triage',final:'recheck',sale:'ready',scrap:'scrap'};
  s.warehouses=warehouses.map(w=>({id:'old-'+w.n,name:w.name,location:w.location||'',purpose:w.purpose||'',code:'WH-'+String(w.n).padStart(3,'0')}));
  for(const k of physicalStages){
    const ref={inspect:'inspect',triage:'inspect',recheck:'final',repair:'repair',refine:'repair',clean:'clean',ready:'sale',scrapReview:'repair'}[k];
    if(routeData[ref])s.routes[k]='old-'+routeData[ref];
  }
  for(const row of rows){
    const key=row.receipt||'legacy-'+row.n;
    let d=s.receipts.find(d=>d.id===key);
    if(!d){d={...legacyDraft({key,batch:row.batch,supplier:row.supplier,date:row.date,warehouseId:row.warehouseId},s),at:row.receivedAt,posted:true,revision:1};s.receipts.push(d);}
    if(d.seller&&!s.sellers.includes(d.seller))s.sellers.push(d.seller);
    d.lines.push({...line(),brand:row.brand||'',model:row.model||'',serial:row.serial||''});
    const logs=[row.inspection,...(row.handoffs||[])].filter(Boolean),last=logs.at(-1);
    const wh=last?last.warehouseId:row.warehouseId;
    s.units.push({n:row.n,receipt:key,type:'laptop',brand:row.brand||'',model:row.model||'',serial:row.serial||'',stage:map[last?.to]||'inspect',
      revision:0,owner:'',wh:wh?'old-'+wh:'',spec:{},prep:emptyPrep(),history:[{kind:'receive',at:row.receivedAt||row.date,by:row.receivedBy||'manager',to:'inspect',wh:d.wh},...logs.map(h=>({kind:'legacy',at:h.at,by:h.by,from:map[h.from]||'inspect',to:map[h.to],note:h.note,wh:h.warehouseId?'old-'+h.warehouseId:''}))]});
    s.next=Math.max(s.next,row.n+1);
  }
  for(const d of drafts)if(!s.receipts.some(x=>x.id===d.key))s.receipts.push(legacyDraft(d,s));
  return s;
}
const req=q=>new Promise((resolve,reject)=>{q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});
async function oldData(){
  if(!indexedDB.databases)return emptyState();
  const names=(await indexedDB.databases()).map(d=>d.name);
  async function rows(db,table){
    if(!names.includes(db))return [];const conn=await req(indexedDB.open(db));
    try{return await req(conn.transaction(table).objectStore(table).getAll());}finally{conn.close();}
  }
  const drafts=Object.keys(localStorage).filter(k=>k.startsWith('refurb-intake-draft:')||k==='runxing-inspired-inbound-draft-1').map(k=>JSON.parse(localStorage.getItem(k))).filter(d=>d?.key);
  const [units,bins]=await Promise.all([rows('refurb-intake-station-v1','units'),rows('refurb-warehouse-directory','warehouses')]);
  return migrateLegacy(units,bins,drafts,JSON.parse(localStorage.getItem('refurb-station-warehouses-v1')||'{}'),JSON.parse(localStorage.getItem('refurb-work-permissions-v1')||'{}'));
}
export function upgradeWorkflow(s){
  if(s.version>=6)return s;
  s.employees ||= defaultEmployees();
  if(s.version<3){
    for(const policy of Object.values(s.policy||{}))delete policy.prep;
    delete s.routes.prep;
    for(const u of s.units){
      delete u.prepOwner;
      if(u.stage==='prep'){u.stage='clean';u.owner='';u.wh=s.routes.clean||u.wh;u.revision++;}
    }
  }
  if(s.version<4){
    const roles=defaultRoles();
    for(const [p,grants] of Object.entries(s.policy||{})){
      if(Object.hasOwn(roles,p)&&grants.refine==='edit'&&!['inspect','repair','recheck','clean'].some(k=>grants[k]==='edit'))roles[p]='refine';
    }
    s.roles ||= {};
    setStaffRoles(s,'manager',roles,new Date().toISOString());
    delete s.policy;
  }
  s.workCalendar ||= emptyWorkCalendar();
  s.version=6;
  return s;
}
export function cleanState(){
  return {...emptyState(),employees:[],roles:{}};
}
export async function connect(full,{clean=false}={}){
  let db=null;const memory={};let persistent=false;
  const name=clean?'au-refurb-operations-clean-v1':'au-refurb-operations-v2';
  try{const q=indexedDB.open(name,1);q.onupgradeneeded=()=>q.result.createObjectStore('states');db=await req(q);persistent=true;}catch{}
  let legacy;
  function seed(key){
    if(key==='returns-demo')return createReturnDemo();
    return clean?cleanState():key==='demo'?exampleState():legacy||emptyState();
  }
  const sourceKey=(key,id)=>'manifest:'+key+':'+id;
  async function source(key,id){const k=sourceKey(key,id);return db?req(db.transaction('states').objectStore('states').get(k)):memory[k];}
  async function write(key,apply,attachment,removeIds=[]){
    const prefix=sourceKey(key,'');
    function prepare(value){
      const state=upgradeWorkflow(value||seed(key)),revision=state.revision;
      const next=apply(state);
      next.revision=revision+1;
      return next;
    }
    if(!db){
      const next=prepare(structuredClone(memory[key]));
      const removed=removeIds===null?Object.keys(memory).filter(k=>k.startsWith(prefix)):removeIds.map(id=>sourceKey(key,id));
      for(const k of removed)delete memory[k];
      if(attachment)memory[sourceKey(key,attachment.id)]=attachment.source;
      memory[key]=next;return next;
    }
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('states','readwrite'),store=tx.objectStore('states'),q=store.get(key);let s,reason;
      q.onsuccess=()=>{
        try{
          s=prepare(q.result);
          if(removeIds===null){
            // The separator after the workspace key is a colon, immediately before a semicolon.
            store.delete(IDBKeyRange.bound(prefix,'manifest:'+key+';',false,true));
          }else for(const id of removeIds)store.delete(sourceKey(key,id));
          if(attachment)store.put(attachment.source,sourceKey(key,attachment.id));
          store.put(s,key);
        }catch(error){reason=error;tx.abort();}
      };
      tx.oncomplete=()=>resolve(s);tx.onabort=()=>reject(reason||tx.error||Error('保存失败|Save failed'));
    });
  }
  function update(key,change,attachment,expectedCleanup){
    return write(key,state=>{
      check(expectedCleanup===undefined||expectedCleanup===(state.lastCleanupRevision||0),'数据已清理，请刷新后重新操作','Data was cleared. Refresh and try again');
      change(state);return state;
    },attachment);
  }
  function clearTestData(key,actor,{mode,ids,revision}){
    requireBoss(actor);
    check(mode==='batches'||mode==='workspace','清理范围无效','Invalid cleanup scope');
    const selected=new Set(ids);
    return write(key,state=>{
      check(state.revision===revision,'工作区数据已变化，请取消并重新核对','Workspace data changed. Cancel and review again');
      let next=state;
      if(mode==='workspace'){
        next=cleanState();
      }else{
        const removed=state.receipts.filter(r=>selected.has(r.id));
        check(selected.size>0&&removed.length===selected.size,'请重新选择要清理的批次','Select the batches to clear again');
        const sellers=new Set(removed.map(r=>r.seller));
        state.receipts=state.receipts.filter(r=>!selected.has(r.id));
        state.units=retainBatchTiming(state.units,selected);
        if(state.returnReceipts)state.returnReceipts=state.returnReceipts.filter(row=>!selected.has(row.receiptId));
        for(const r of state.receipts)sellers.delete(r.seller);
        state.sellers=state.sellers.filter(seller=>!sellers.has(seller));
      }
      next.lastCleanupRevision=revision+1;
      return next;
    },undefined,mode==='workspace'?null:[...selected]);
  }
  async function read(key){
    const s=db?await req(db.transaction('states').objectStore('states').get(key)):memory[key];
    if(s){
      const state=s.version>=6?s:await update(key,()=>{});
      const legacy=state.receipts.filter(r=>r.posted&&r.manifest&&!r.manifest.fingerprint&&!r.manifest.tableFingerprint);
      const hashes=new Map();
      for(const r of legacy){
        const original=await source(key,r.id),hash=await sourceFingerprint(original);
        if(hash)hashes.set(r.id,original.kind==='table'?{tableFingerprint:hash}:{fingerprint:hash});
      }
      if(!hashes.size)return state;
      return update(key,current=>{
        for(const r of current.receipts)if(hashes.has(r.id)&&r.posted&&r.manifest)Object.assign(r.manifest,hashes.get(r.id));
      });
    }
    if(!clean&&key==='live'&&full&&db)legacy=await oldData();
    return update(key,()=>{});
  }
  return {name,persistent,read,update,source,clearTestData};
}
