import {computed,ref,watch} from 'vue';
import {outcomes} from './model.mjs';
import {mapEdges,mapNodes,flowStatuses,processSnapshot} from './process-map.mjs';

export function useProcessView({state,taskLog,active,t,person,whName}){
  const batch=ref(''),nodeKey=ref(''),warehouseId=ref(null),groupKey=ref(''),page=ref(1);
  const detailOpen=ref(false);
  let detailTrigger=null;
  const snapshot=computed(()=>processSnapshot(state.value,batch.value,taskLog.value));
  const nodes=computed(()=>[...snapshot.value.nodes.values()]);
  const node=computed(()=>snapshot.value.nodes.get(nodeKey.value||snapshot.value.preferred));
  const warehouse=computed(()=>warehouseId.value!==null?snapshot.value.warehouses.get(warehouseId.value):null);
  const batchOptions=computed(()=>[{label:t('全部批次','All batches'),value:''},...state.value.receipts.map(r=>({
    label:(r.batch||r.id)+(r.posted?'':t(' · 待收货',' · Pending receipt')),value:r.id
  }))]);
  const caption=key=>t(...mapNodes.find(n=>n.key===key).label);
  const batchName=(r,id)=>r?.batch||id||t('批次未记录','Batch unrecorded');
  function warehouseName(id){
    if(!id)return t('仓库未记录','Warehouse unrecorded');
    const name=whName(id);return name==='—'?id:name;
  }
  const isReceipt=computed(()=>!warehouse.value&&node.value.key==='receive');
  const groupName=g=>(g.owner?person(g.owner):statusName(g.status))+' · '+batchName(g.receipt,g.id);
  const statusName=k=>t(...(flowStatuses[k]||flowStatuses.claimed));
  const crewLabel=status=>status==='current'?t('工作中','Working'):statusName(status);
  const crewNames=g=>g.people.map(person).join(t('、',', '));
  function idleLabel(n){
    if(!n.waiting)return t('暂无作业人员','No active staff');
    return n.tone==='decision'?t('待老板处理','Awaiting owner'):t('尚无人领取','Unclaimed');
  }
  const rows=computed(()=>{
    if(warehouse.value)return warehouse.value.rows;
    if(isReceipt.value)return snapshot.value.receipts;
    if(!groupKey.value)return node.value.rows;
    return node.value.rows.filter(r=>JSON.stringify([r.owner,r.unit.receipt||''])===groupKey.value);
  });
  const pageCount=computed(()=>Math.max(1,Math.ceil(rows.value.length/10)));
  const visible=computed(()=>rows.value.slice((page.value-1)*10,page.value*10));
  const warehouseList=computed(()=>[...snapshot.value.warehouses.values()]);
  const outgoing=computed(()=>mapEdges.filter(e=>e.from===node.value.key));
  function edgeName(e){
    if(e.result==='received')return t('确认收货','Receive');
    if(e.result==='dispatched')return t('确认销售','Confirm sale');
    return t(...outcomes[e.result]).split(' · ')[0];
  }
  function location(n){
    if(n.key==='receive'){
      const ids=[...new Set(snapshot.value.pending.map(r=>r.wh||''))];
      return ids.length?ids.map(warehouseName).join(t('、',', ')):t('待收货批次','Pending batches');
    }
    if(!n.physical)return t('已离库','Out of stock');
    if(n.warehouses.length)return n.warehouses.map(warehouseName).join(t('、',', '));
    const id=state.value.routes[n.key];return id?warehouseName(id):t('工位仓未设置','No assigned warehouse');
  }
  function openDetail(trigger){
    if(trigger)detailTrigger=trigger;
    groupKey.value='';page.value=1;detailOpen.value=true;
  }
  function restoreTrigger(){
    if(detailOpen.value)return;
    if(active()&&detailTrigger?.isConnected)detailTrigger.focus({preventScroll:true});
    detailTrigger=null;
  }
  function selectNode(key,trigger){warehouseId.value=null;nodeKey.value=key;openDetail(trigger);}
  function selectWarehouse(id,trigger){warehouseId.value=id;openDetail(trigger);}
  function highlight(n){
    if(warehouse.value)return n.physical&&(n.warehouses.includes(warehouse.value.id)||(!n.rows.length&&state.value.routes[n.key]===warehouse.value.id));
    return n.key===node.value.key;
  }
  function selectGroup(key){groupKey.value=groupKey.value===key?'':key;page.value=1;}
  watch(batch,()=>{detailOpen.value=false;nodeKey.value='';warehouseId.value=null;groupKey.value='';page.value=1;},{flush:'sync'});
  watch(active,shown=>{if(!shown){detailTrigger=null;detailOpen.value=false;}},{flush:'sync'});
  watch(()=>active()?pageCount.value:null,max=>{if(max!==null&&page.value>max)page.value=max;});
  watch(()=>active()?node.value.groups:null,groups=>{if(groups&&groupKey.value&&!groups.some(g=>g.key===groupKey.value))groupKey.value='';});
  return {batch,node,detailOpen,warehouse,groupKey,page,snapshot,nodes,edges:mapEdges,batchOptions,isReceipt,warehouseList,rows,visible,pageCount,
    outgoing,caption,batchName,warehouseName,groupName,statusName,crewLabel,crewNames,idleLabel,edgeName,location,selectNode,selectWarehouse,selectGroup,highlight,restoreTrigger};
}
