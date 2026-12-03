// Use the same column names as local order exports so photographed and tabular
// orders share stock matching, currency checks, exclusions and duplicate checks.
export const orderColumns={
  order:'Order number',line:'Order line ID',asset:'Asset ID',serial:'Serial number',sku:'SKU',
  model:'Model',brand:'Brand',qty:'Quantity',price:'Unit price',total:'Line total',currency:'Currency',
  status:'Order status',payment:'Payment status',fulfillment:'Fulfillment status',cancelled:'Cancelled at',
  refund:'Refund amount',paidOn:'Paid at',discount:'Lineitem discount',orderDiscount:'Discount Amount'
};
export function recognizedOrderTable(orders){
  return [Object.values(orderColumns),...orders.map(row=>Object.keys(orderColumns).map(key=>row[key]))];
}
