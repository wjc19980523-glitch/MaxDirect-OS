import {computed,ref,watch} from 'vue';
import {code} from './model.mjs';
import {deviceTimeReport} from './device-time-report.mjs';

const visitStatuses={
  complete:['已完成','Completed'],
  active:['已领取 · 待提交','Claimed · awaiting result'],
  waiting:['待领取','Awaiting claim'],
  released:['已退回队列','Returned to queue'],
  legacy:['历史记录','Historical record'],
  unknown:['记录不完整','Incomplete record']
};

export function useDeviceTimeView({state,now,pageKey,boss,taskLog,batchOptions,t}){
  const search=ref(''),batch=ref(''),status=ref('all'),sort=ref('elapsed');
  const page=ref(1),pageSize=ref(10),selectedN=ref(null),asOf=ref(now.value);
  const active=computed(()=>pageKey.value==='deviceTimes'&&boss.value);
  const slot=computed(()=>Math.floor(now.value/15000));
  watch([active,slot,state],()=>{if(active.value)asOf.value=Date.now();},{immediate:true,flush:'sync'});
  const all=computed(()=>active.value?deviceTimeReport(state.value,asOf.value,taskLog.value):[]);
  const statusOptions=computed(()=>[
    {value:'all',label:t('全部状态','All statuses')},
    {value:'active',label:t('整备中','In refurbishment')},
    {value:'ready',label:t('待售','Ready for sale')},
    {value:'sold',label:t('已售','Sold')},
    {value:'scrap',label:t('已报废','Scrapped')}
  ]);
  const sortOptions=computed(()=>[
    {value:'elapsed',label:t('整备历时最长','Longest turnaround')},
    {value:'counted',label:t('计入工时最多','Most counted work time')},
    {value:'wait',label:t('未领取等待最长','Longest unclaimed wait')},
    {value:'asset',label:t('设备编号升序','Asset ID, ascending')}
  ]);
  function metric(row){
    if(sort.value==='counted')return row.countedMs;
    if(sort.value==='wait')return row.waitMs;
    return row.elapsedMs;
  }
  const rows=computed(()=>{
    const term=String(search.value||'').trim().toLowerCase();
    const filtered=all.value.filter(row=>{
      if(batch.value&&row.unit.receipt!==batch.value)return false;
      const group=['ready','sold','scrap'].includes(row.stage)?row.stage:'active';
      if(status.value!=='all'&&status.value!==group)return false;
      return !term||[code(row.n),row.unit.serial,[row.unit.brand,row.unit.model].filter(Boolean).join(' '),row.batch]
        .some(value=>String(value??'').toLowerCase().includes(term));
    });
    if(sort.value==='asset')return filtered.sort((a,b)=>a.n-b.n);
    return filtered.sort((a,b)=>(metric(b)??-1)-(metric(a)??-1)||a.n-b.n);
  });
  const pageCount=computed(()=>Math.max(1,Math.ceil(rows.value.length/pageSize.value)));
  const visibleRows=computed(()=>rows.value.slice((page.value-1)*pageSize.value,page.value*pageSize.value));
  const selected=computed(()=>visibleRows.value.find(row=>row.n===selectedN.value)||null);
  const peak=computed(()=>rows.value.reduce((max,row)=>Math.max(max,metric(row)??0),0));
  const stagePeak=computed(()=>selected.value?.stages.reduce((max,part)=>Math.max(max,part.elapsedMs??0),0)??0);
  function select(n){selectedN.value=selectedN.value===n?null:n;}
  function clearFilters(){search.value='';batch.value='';status.value='all';}
  watch([search,batch,status,sort,pageSize],()=>{page.value=1;selectedN.value=null;});
  watch(page,()=>{selectedN.value=null;});
  watch(pageCount,count=>{if(page.value>count)page.value=count;});
  const statusLabel=status=>t(...(visitStatuses[status]||visitStatuses.unknown));
  function duration(ms){
    if(!Number.isFinite(ms)||ms<0)return '—';
    if(ms>0&&ms<1000)return t('不足1秒','<1s');
    const seconds=Math.floor(ms/1000),h=Math.floor(seconds/3600),m=Math.floor(seconds/60)%60,s=seconds%60;
    const parts=[];
    if(h)parts.push(h+t('小时','h'));
    if(m)parts.push(m+t('分','m'));
    if(s||!parts.length)parts.push(s+t('秒','s'));
    return parts.join(t('',' '));
  }
  return {search,batch,status,sort,page,pageSize,selectedN,asOf,batchOptions,statusOptions,sortOptions,
    rows,visibleRows,pageCount,selected,peak,stagePeak,metric,duration,statusLabel,select,clearFilters};
}
