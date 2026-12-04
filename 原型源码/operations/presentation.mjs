export const modules={
  home:['工作台','Workbench','dashboard'],
  stock:['仓储管理','Warehousing','warehouse','仓库管理、采购入库、待售库存与销售出库','Warehouses, receiving, ready stock and sales'],
  commerce:['电商平台','E-commerce','storefront','渠道商品、可售库存、订单发货、退货收货与店铺连接','Channel listings, available stock, order fulfillment, return receiving and store connections'],
  work:['作业中心','Work centre','assignment','按区域领取任务、初检、维修、精修、复检与清洁翻新','Inspection, repair, premium refurbishment and finishing'],
  desk:['老板待办','Owner desk','assignment_turned_in','确认收货、设备分流与报废审批','Confirm receipts, route devices and review scrap'],
  accounts:['员工账号','Employee accounts','manage_accounts','创建员工账号、分配岗位和处理离职','Create accounts, assign work scopes and manage departures'],
  reports:['报表 / BI','Reports / BI','insights','全流程可视化、批次进度、单机用时与销售营收','Operations flow, batch progress, device timing and sales revenue'],
  assistant:['智能助手','Smart assistant','auto_awesome','询问员工工作、批次进度、设备履历与库存情况','Ask about staff, batches, device history and inventory'],
  settings:['设置','Settings','settings','AI 服务、渠道退货规则与测试数据清理','AI services, channel return policies and test data cleanup']
};
export const icons={warehouses:'warehouse',receipts:'move_to_inbox',ready:'inventory_2',commerce:'dashboard',commerceProducts:'inventory_2',commerceOrders:'local_shipping',commerceReturns:'assignment_return',commerceChannels:'hub',commerceRehearsal:'play_circle_outline',inspect:'fact_check',repair:'build',refine:'handyman',triage:'alt_route',recheck:'verified',clean:'cleaning_services',scrapReview:'rule',
  process:'account_tree',batches:'inventory',deviceTimes:'timer',overview:'assessment',revenue:'payments',settingsReturnPolicy:'policy',testData:'delete_sweep'};
export const deskSections={
  desk:{path:'/owner',label:['待确认收货','Pending receipts'],icon:icons.receipts},
  deskTriage:{path:'/owner/routing',label:['初检合格待分流','Awaiting routing'],icon:icons.triage,station:'triage'},
  deskScrap:{path:'/owner/scrap-review',label:['报废待确认','Scrap requests'],icon:icons.scrapReview,station:'scrapReview'},
  deskOverdue:{path:'/owner/overdue',label:['长时间未提交','Overdue results'],icon:'notifications_active'},
  deskHandoffs:{path:'/owner/handoffs',label:['最近交接','Recent handoffs'],icon:'history'}
};
export const cols=(definitions,t)=>definitions.map(([name,zh,en,field=name,align='left'])=>({name,label:t(zh,en),field,align}));
export function listingColumns(page,ctx){
  const {t,boss,stage,canSelect,whName,count,batch,own,person,claimDuration,code,price}=ctx;
  if(page==='warehouses')return cols([
    ['code','仓库编码','Warehouse code'],['name','仓库名称','Warehouse',r=>whName(r.id)],
    ['location','仓库位置','Location',r=>r.location||'—'],['purpose','仓库用途','Purpose',r=>r.purpose||'—'],
    ['stock','在库设备','Stock',r=>r.stock,'center'],['edit','操作','Actions',()=>null,'center']
  ],t);
  if(page==='receipts')return cols([
    ['code','采购批次','Batch','batch'],['seller','卖家','Seller'],['qty','电脑总数','Computers',r=>r.quantity??count(r,'actual')],
    ['total','整批金额（AUD）','Batch total (AUD)',r=>price(r.total)],['state','单据状态','Status',r=>r.posted?t('已入库','Received'):t('草稿','Draft')],['date','收货日期','Received date']
  ],t);
  return cols([...(canSelect?[['select','','',()=>null]]:[]),['code','设备编号','Asset',r=>code(r.n)],['equipment','设备 / 实测配置','Device / verified specs',r=>[r.brand,r.model].filter(Boolean).join(' ')||t('待初检登记','Awaiting identification')],
    ['batch','采购批次','Batch',r=>batch(r.receipt).batch],['wh','所在仓库','Warehouse',r=>whName(r.wh)],
    ...(page==='ready'?[['cost','收购成本（AUD）','Cost (AUD)',r=>price(r.unitPrice),'right']]:[]),
    ...(page==='work'?[['owner','经手人','Assignee',r=>own(r,stage)?person(own(r,stage)):t('待领取','Unclaimed')]]:[]),...(page==='work'&&boss?[['elapsed','计入工时','Counted task time',r=>claimDuration(r)]]:[])],t);
}
