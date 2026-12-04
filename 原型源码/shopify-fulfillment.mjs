import {randomUUID} from 'node:crypto';

// Read the whole order alongside the fulfillment order. A merchant's app may not
// see fulfillment orders assigned to other services, so counting those alone
// would allow a split shipment to look like a complete order.
const eligibilityQuery = `query TestShipmentPlan($orderId: ID!) {
  shop { myshopifyDomain plan { partnerDevelopment } }
  currentAppInstallation { accessScopes { handle } }
  order(id: $orderId) {
    id name test cancelledAt closed displayFulfillmentStatus updatedAt
    fulfillments(first: 1) { id }
    lineItems(first: 50) { nodes { id quantity currentQuantity } pageInfo { hasNextPage } }
    fulfillmentOrders(first: 2) {
      nodes {
        id orderId status requestStatus updatedAt supportedActions { action }
        deliveryMethod { methodType }
        assignedLocation { location { id name isActive isFulfillmentService } }
        lineItems(first: 50) {
          nodes { id lineItem { id } requiresShipping remainingQuantity totalQuantity }
          pageInfo { hasNextPage }
        }
      }
      pageInfo { hasNextPage }
    }
  }
}`;

const shipmentMutation = `mutation ShipTestOrder($fulfillment: FulfillmentInput!) {
  fulfillmentCreate(fulfillment: $fulfillment) {
    fulfillment { id }
    userErrors { field message }
  }
}`;

const readQuery = `query ReadTestShipment($orderId: ID!) {
  shop { myshopifyDomain plan { partnerDevelopment } }
  order(id: $orderId) {
    id name test displayFulfillmentStatus
    fulfillments(first: 25) { id status trackingInfo { number } }
  }
}`;

const confirmationLifetime = 2 * 60 * 1000;
const changed = '确认已过期或订单已变更，请重新预览|The confirmation expired or the order changed. Preview it again';
const ineligible = '只支持完整、未发货且由单一自营仓配送的测试订单|Use a wholly unfulfilled test order shipping from one merchant location';
const uncertain = '发货请求已发出，请先回读运单或核对 Shopify 后台|The shipment request was sent. Read back the shipment or check the Shopify admin';
const fail = (status, message) => Object.assign(new Error(message), {status});

export function hasTestShippingScopes(scopes) {
  return scopes.includes('write_merchant_managed_fulfillment_orders') &&
    scopes.some(scope => ['read_orders', 'write_orders'].includes(scope)) &&
    scopes.some(scope => ['read_locations', 'write_locations', 'read_inventory', 'write_inventory', 'read_markets_home'].includes(scope));
}

function requireTestOrder({shop, order}, orderId, domain) {
  if (shop?.myshopifyDomain !== domain || shop.plan?.partnerDevelopment !== true) {
    throw fail(409, '测试发货仅限当前配置的 Shopify 开发店|Test shipping is limited to the configured Shopify development store');
  }
  if (!order || order.id !== orderId || order.test !== true) {
    throw fail(409, '请使用该开发店通过测试网关生成的订单|Select an order placed using the test gateway in this development store');
  }
}

function exactLinePlan(order) {
  const orderLines = order.lineItems;
  const assignments = order.fulfillmentOrders;
  if (order.cancelledAt !== null || order.closed !== false || order.displayFulfillmentStatus !== 'UNFULFILLED' ||
      order.fulfillments.length || orderLines.pageInfo.hasNextPage || assignments.pageInfo.hasNextPage ||
      assignments.nodes.length !== 1) throw fail(409, ineligible);
  const [assignment] = assignments.nodes;
  const location = assignment.assignedLocation?.location;
  if (assignment.orderId !== order.id || assignment.status !== 'OPEN' || assignment.requestStatus !== 'UNSUBMITTED' ||
      !assignment.supportedActions.some(item => item.action === 'CREATE_FULFILLMENT') ||
      assignment.deliveryMethod?.methodType !== 'SHIPPING' || !location?.id || location.isActive !== true ||
      location.isFulfillmentService !== false || assignment.lineItems.pageInfo.hasNextPage) throw fail(409, ineligible);
  const quantities = new Map(orderLines.nodes.map(line => [line.id, line.quantity]));
  if (!quantities.size || orderLines.nodes.some(line => line.currentQuantity !== line.quantity)) throw fail(409, ineligible);
  const lines = assignment.lineItems.nodes.map(line => {
    if (line.requiresShipping !== true || !(line.remainingQuantity > 0) || line.remainingQuantity !== line.totalQuantity ||
        line.totalQuantity !== quantities.get(line.lineItem.id)) throw fail(409, ineligible);
    quantities.delete(line.lineItem.id);
    return {id:line.id, quantity:line.remainingQuantity};
  });
  if (quantities.size) throw fail(409, ineligible);
  return {fulfillmentOrderId:assignment.id, fulfillmentOrderLineItems:lines,
    orderRevision:order.updatedAt, assignmentRevision:assignment.updatedAt, locationId:location.id, locationName:location.name};
}

function validateOrderId(orderId) {
  if (typeof orderId !== 'string' || !/^gid:\/\/shopify\/Order\/[1-9]\d{0,24}$/.test(orderId)) {
    throw fail(400, '请选择 Shopify 订单|Select a Shopify order');
  }
}

export function createTestFulfillment(query, domain) {
  const pending = new Map();
  const active = new Set();
  const attempted = new Map();

  function prune() {
    for (const [orderId, preview] of pending) if (preview.until <= Date.now()) pending.delete(orderId);
    for (const [orderId, until] of attempted) if (until <= Date.now()) attempted.delete(orderId);
  }
  function available(orderId) {
    if (active.has(orderId) || attempted.has(orderId)) throw fail(409, uncertain);
  }
  async function inspect(orderId, signal) {
    validateOrderId(orderId);
    const data = await query(eligibilityQuery, {orderId}, signal);
    requireTestOrder(data, orderId, domain);
    if (!hasTestShippingScopes(data.currentAppInstallation.accessScopes.map(scope => scope.handle))) {
      throw fail(403, '请在开发店授予自营仓发货和地点权限|Grant merchant-managed fulfillment and location scopes in the development store');
    }
    return {orderName:data.order.name, plan:exactLinePlan(data.order)};
  }
  async function preview({orderId, trackingNumber}, signal) {
    prune();
    if (typeof trackingNumber !== 'string' || !trackingNumber.trim() || trackingNumber.trim().length > 80 ||
        /[\u0000-\u001f\u007f]/.test(trackingNumber)) throw fail(400, '请填写有效的测试运单号（最多 80 个字符）|Enter a test tracking number of up to 80 characters');
    available(orderId);
    const {orderName, plan} = await inspect(orderId, signal);
    available(orderId);
    const confirmationId = randomUUID();
    const until = Date.now() + confirmationLifetime;
    trackingNumber = trackingNumber.trim();
    pending.set(orderId, {confirmationId, until, trackingNumber, plan});
    return {orderId, orderName, trackingNumber, confirmationId, expiresAt:new Date(until).toISOString(),
      quantity:plan.fulfillmentOrderLineItems.reduce((sum,line) => sum + line.quantity, 0), locationName:plan.locationName};
  }
  async function read({orderId}, signal) {
    validateOrderId(orderId);
    const data = await query(readQuery, {orderId}, signal);
    requireTestOrder(data, orderId, domain);
    const {order} = data;
    return {orderId, orderName:order.name, fulfillmentStatus:order.displayFulfillmentStatus,
      fulfillments:order.fulfillments.map(item => ({id:item.id, status:item.status,
        trackingNumbers:item.trackingInfo.map(info => info.number).filter(Boolean)}))};
  }
  async function confirm({orderId, trackingNumber, confirmationId, action}, signal) {
    prune();
    validateOrderId(orderId);
    available(orderId);
    const preview = pending.get(orderId);
    if (action !== 'fulfill-test-order' || !preview || confirmationId !== preview.confirmationId ||
        trackingNumber !== preview.trackingNumber) throw fail(409, changed);
    pending.delete(orderId);
    active.add(orderId);
    try {
      const {plan} = await inspect(orderId, signal);
      if (preview.until <= Date.now() || JSON.stringify(plan) !== JSON.stringify(preview.plan)) throw fail(409, changed);
      // Persist the attempt in memory even if the request times out after Shopify receives it.
      attempted.set(orderId, Date.now() + confirmationLifetime);
      let result;
      try {
        result = await query(shipmentMutation, {fulfillment:{
          lineItemsByFulfillmentOrder:[{fulfillmentOrderId:plan.fulfillmentOrderId,
            fulfillmentOrderLineItems:plan.fulfillmentOrderLineItems}],
          trackingInfo:{number:trackingNumber}, notifyCustomer:false
        }}, signal);
      } catch { throw fail(502, uncertain); }
      if (result.fulfillmentCreate.userErrors.length) {
        attempted.delete(orderId);
        throw fail(409, 'Shopify 拒绝测试发货，请核对订单状态和员工发货权限|Shopify declined the shipment. Check the order and staff fulfillment permission');
      }
      const id = result.fulfillmentCreate.fulfillment?.id;
      if (!id) throw fail(502, uncertain);
      let snapshot;
      try { snapshot = await read({orderId}, signal); } catch { throw fail(502, uncertain); }
      if (snapshot.fulfillmentStatus !== 'FULFILLED' ||
          !snapshot.fulfillments.some(item => item.id === id && item.trackingNumbers.includes(trackingNumber))) throw fail(502, uncertain);
      return {...snapshot, verified:true};
    } finally {
      active.delete(orderId);
    }
  }
  return {'fulfill-preview':preview, 'fulfill-confirm':confirm, 'fulfill-read':read};
}
