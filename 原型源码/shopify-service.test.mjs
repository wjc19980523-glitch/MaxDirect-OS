import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createManifestServer} from './manifest-server.mjs';
import {createShopifyService} from './shopify-service.mjs';
import {createTestFulfillment} from './shopify-fulfillment.mjs';

const domain = 'demo.myshopify.com';
const staticEnv = {SHOPIFY_SHOP_DOMAIN: domain, SHOPIFY_ADMIN_ACCESS_TOKEN: 'unit-test-token'};
const json = (body, status = 200) => Response.json(body, {status});
const connection = {shop:{name:'Demo', myshopifyDomain:domain},
  currentAppInstallation:{accessScopes:[{handle:'write_products'}]}};

async function localApi(t, shopify) {
  const server = createManifestServer({shopify});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const origin = 'http://127.0.0.1:' + server.address().port;
  return (action, form, extraHeaders = {}) => fetch(origin + '/api/shopify/' + action, {
    method:'POST', headers:{origin, 'Content-Type':'application/json', 'X-Actor':'manager',
      'X-Shopify-Request':'1', ...extraHeaders}, body:JSON.stringify(form)
  });
}

test('only local owner requests reach the service and an unconfigured shop makes no network requests', async t => {
  const api = await localApi(t, createShopifyService({env:{}, send:() => assert.fail('unexpected request')}));
  assert.equal((await api('status', {}, {origin:'https://example.org'})).status, 403);
  assert.equal((await api('status', {}, {'X-Actor':'worker'})).status, 403);
  assert.equal((await api('status', {}, {'X-Shopify-Request':''})).status, 403);
  assert.equal((await api('status', [], {})).status, 400);
  assert.equal((await api('match', {skus:[]})).status, 400);
  assert.equal((await api('match', {skus:['A']})).status, 503);
  const status = await (await api('status', {})).json();
  assert.equal(status.configured, false);
  assert.equal(status.connected, false);
});

test('client credentials grant uses the store origin, caches the token and reports missing scopes', async () => {
  const calls = [];
  const env = {SHOPIFY_SHOP_DOMAIN:domain, SHOPIFY_CLIENT_ID:'test-id', SHOPIFY_CLIENT_SECRET:'test-secret'};
  const service = createShopifyService({env, send:async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'error');
    if (url === `https://${domain}/admin/oauth/access_token`) {
      assert.deepEqual(Object.fromEntries(options.body), {
        grant_type:'client_credentials', client_id:'test-id', client_secret:'test-secret'
      });
      return json({access_token:'short-lived-test-token', expires_in:86399});
    }
    assert.equal(url, `https://${domain}/admin/api/2026-10/graphql.json`);
    assert.equal(options.headers['X-Shopify-Access-Token'], 'short-lived-test-token');
    return json({data:connection});
  }});
  const result = await service.status();
  assert.deepEqual(result, {configured:true, connected:true, shop:{name:'Demo', domain, partnerDevelopment:false}, testFulfillmentEnabled:false,
    scopes:['write_products'], missingScopes:['read_orders']});
  await service.status();
  assert.equal(calls.length, 3);
});

test('exact SKU matching preserves leading zeros, rejects near matches, and detects duplicates on later pages', async t => {
  const variant = (sku, id) => ({id, sku, title:'Default Title', product:{title:'ThinkPad'}, inventoryQuantity:0});
  const service = createShopifyService({env:staticEnv, send:async (_url, options) => {
    const {query, variables} = JSON.parse(options.body);
    assert.match(query, /^query MatchVariants/);
    assert.match(variables.filter, /sku:"001"/);
    const first = variables.after === null;
    return json({data:{productVariants:{
      nodes:first ? [variant('001','v1'), variant('002','v2'), variant('003b','v3')] : [variant('001','v4')],
      pageInfo:{hasNextPage:first, endCursor:first ? 'next' : null}
    }}});
  }});
  const api = await localApi(t, service);
  const response = await api('match', {skus:['001','002','003','002']});
  assert.equal(response.status, 200);
  const {matches} = await response.json();
  assert.deepEqual(matches.map(row => [row.sku, row.status]), [['001','ambiguous'],['002','matched'],['003','missing']]);
  assert.equal(matches[0].variants.length, 2);
  assert.equal(matches[1].variants[0].inventoryQuantity, 0);
});

test('recent orders include current totals and fulfillment, without returning customer details', async t => {
  const shopify = createShopifyService({env:staticEnv, send:async (_url, options) => {
    const {query} = JSON.parse(options.body);
    assert.match(query, /orders\(first: 25, sortKey: CREATED_AT, reverse: true\)/);
    assert.doesNotMatch(query, /email|customer|address|mutation/i);
    assert.match(query, /attribution\s*\{\s*displayName\s*\}/);
    return json({data:{orders:{nodes:[{id:'order-1', name:'#1001', createdAt:'2026-10-10', cancelledAt:null,
      attribution:{displayName:'eBay Australia'}, sourceName:'Marketplace Connect', sourceIdentifier:'02-00001-10001',
      displayFinancialStatus:'PAID', displayFulfillmentStatus:'PARTIALLY_FULFILLED',
      currentTotalPriceSet:{shopMoney:{amount:'123.00', currencyCode:'AUD'}}}], pageInfo:{hasNextPage:true}}}});
  }});
  const response = await (await localApi(t, shopify))('orders', {});
  assert.deepEqual(await response.json(), {orders:[{id:'order-1', name:'#1001', test:false, createdAt:'2026-10-10',
    channelName:'eBay Australia', sourceIdentifier:'02-00001-10001',
    cancelledAt:null, financialStatus:'PAID', fulfillmentStatus:'PARTIALLY_FULFILLED', total:'123.00', currency:'AUD'}], hasMore:true});
});

test('orders keep a generic connector or unknown source when attribution does not identify a sales channel', async () => {
  const rows = [{sourceName:'Marketplace Connect'}, {attribution:{displayName:' '}, sourceName:'web'}, {}];
  const service = createShopifyService({env:staticEnv, send:async () => json({data:{orders:{
    nodes:rows.map((row, i) => ({...row, name:'#' + i, currentTotalPriceSet:{shopMoney:{amount:'0.00', currencyCode:'AUD'}}})),
    pageInfo:{hasNextPage:false}
  }}})});
  const {orders} = await service.orders();
  assert.deepEqual(orders.map(row => row.channelName), ['Marketplace Connect', 'web', '']);
  assert.ok(orders.every(row => row.sourceIdentifier === ''));
});

function catalogProduct(id, status, firstVariant, count, hasNextPage = false) {
  const edges = Array.from({length:count}, (_, index) => {
    const n = firstVariant + index;
    return {cursor:'v' + n, node:{id:`gid://shopify/ProductVariant/${n}`, title:'Size ' + n,
      sku:n === 1 ? null : '00' + n, inventoryQuantity:n === 1 ? null : 0, price:'199.50'}};
  });
  return {id:'gid://shopify/Product/' + id, title:'Refurbished ' + id, status, updatedAt:'2026-12-01T00:00:00Z',
    variants:{edges, pageInfo:{hasNextPage}}};
}

test('catalog traverses inside a product and then resumes ordered products without losing variants', async t => {
  const shop = {currencyCode:'AUD'};
  const data = (products, hasNextPage = false) => ({shop, products:{
    edges:products.map(product => ({cursor:'p' + product.id.split('/').at(-1), node:product})), pageInfo:{hasNextPage}
  }});
  let calls = 0;
  const service = createShopifyService({env:staticEnv, send:async (_url, options) => {
    const {query, variables} = JSON.parse(options.body);
    assert.doesNotMatch(query, /mutation/);
    calls++;
    if (calls === 1) {
      assert.match(query, /products\(first: 25, sortKey: UPDATED_AT, reverse: true/);
      assert.deepEqual(variables, {productsAfter:null, variantsAfter:null});
      return json({data:data([catalogProduct(101,'ACTIVE',1,1), catalogProduct(102,'DRAFT',2,25,true), catalogProduct(103,'UNLISTED',29,1)])});
    }
    if (calls === 2) {
      assert.match(query, /product\(id: \$id\)/);
      assert.deepEqual(variables, {id:'gid://shopify/Product/102', variantsAfter:'v25'});
      return json({data:{shop, product:catalogProduct(102,'DRAFT',26,3)}});
    }
    assert.deepEqual(variables, {productsAfter:'p102', variantsAfter:null});
    return json({data:data([catalogProduct(103,'UNLISTED',29,1), catalogProduct(104,'ARCHIVED',30,1)])});
  }});
  const api = await localApi(t, service);
  const read = async (after) => {
    const response = await api('catalog', {after});
    assert.equal(response.status, 200);
    return response.json();
  };
  const first = await read();
  assert.equal(first.variants.length, 25);
  assert.deepEqual(first.variants[0], {id:'gid://shopify/ProductVariant/1', title:'Size 1', sku:'',
    inventoryQuantity:null, price:'199.50', currency:'AUD', productId:'gid://shopify/Product/101',
    productTitle:'Refurbished 101', status:'ACTIVE', updatedAt:'2026-12-01T00:00:00Z'});
  const middle = await read(first.nextCursor);
  const last = await read(middle.nextCursor);
  assert.deepEqual([...first.variants, ...middle.variants, ...last.variants].map(row => row.id),
    Array.from({length:30}, (_, i) => 'gid://shopify/ProductVariant/' + (i + 1)));
  assert.deepEqual(last.variants.map(row => row.status), ['UNLISTED', 'ARCHIVED']);
  assert.equal(last.variants[0].inventoryQuantity, 0);
  assert.equal(last.nextCursor, null);
});

test('catalog rejects malformed cursors and cross-origin calls, returns an empty list only for a successful empty page', async t => {
  let attempts = 0;
  const service = createShopifyService({env:staticEnv, send:async () => {
    attempts++;
    if (attempts === 1) return json({data:{shop:{currencyCode:'AUD'}, products:{edges:[], pageInfo:{hasNextPage:false}}}});
    return json({errors:[{extensions:{code:'ACCESS_DENIED'}}]});
  }});
  const api = await localApi(t, service);
  assert.equal((await api('catalog', {}, {origin:'https://other.example'})).status, 403);
  for (const after of ['', 42, '!!!!', Buffer.from(JSON.stringify(['p1','wrong','v1',false])).toString('base64url')]) {
    assert.equal((await api('catalog', {after})).status, 400);
  }
  assert.equal(attempts, 0);
  assert.deepEqual(await (await api('catalog', {})).json(), {variants:[], nextCursor:null});
  assert.equal((await api('catalog', {})).status, 403);
});

test('invalid store domains never receive credentials and upstream errors do not echo sensitive data', async t => {
  const badDomain = createShopifyService({env:{...staticEnv, SHOPIFY_SHOP_DOMAIN:'shop.myshopify.com.example.org'},
    send:() => assert.fail('unexpected request')});
  await assert.rejects(() => badDomain.status(), {status:400});
  const denied = createShopifyService({env:staticEnv, send:async () => json({
    errors:[{message:'private upstream diagnostic', extensions:{code:'ACCESS_DENIED'}}], data:{orders:null}
  })});
  const response = await (await localApi(t, denied))('orders', {});
  assert.equal(response.status, 403);
  assert.doesNotMatch(await response.text(), /private upstream diagnostic|unit-test-token/);
});

const testOrderId = 'gid://shopify/Order/1001';
const permissions = ['read_products', 'read_orders', 'read_locations', 'write_merchant_managed_fulfillment_orders'];
function eligibleShipment() {
  const pageInfo = {hasNextPage:false};
  const productLine = {id:'order-line-1', quantity:2, currentQuantity:2};
  const shipmentLine = {id:'fulfillment-line-1', lineItem:{id:productLine.id}, requiresShipping:true, remainingQuantity:2, totalQuantity:2};
  const assignment = {id:'fulfillment-order-1', orderId:testOrderId, status:'OPEN', requestStatus:'UNSUBMITTED', updatedAt:'v1',
    deliveryMethod:{methodType:'SHIPPING'}, supportedActions:[{action:'CREATE_FULFILLMENT'}],
    assignedLocation:{location:{id:'location-1', name:'Melbourne', isActive:true, isFulfillmentService:false}},
    lineItems:{nodes:[shipmentLine], pageInfo}};
  return {shop:{myshopifyDomain:domain, plan:{partnerDevelopment:true}},
    currentAppInstallation:{accessScopes:permissions.map(handle => ({handle}))},
    order:{id:testOrderId, name:'#1001', test:true, closed:false, cancelledAt:null, displayFinancialStatus:'PAID',
      displayFulfillmentStatus:'UNFULFILLED', updatedAt:'v1', fulfillments:[],
      lineItems:{nodes:[productLine], pageInfo}, fulfillmentOrders:{nodes:[assignment], pageInfo}}};
}
const previewForm = {orderId:testOrderId, trackingNumber:'AU-TEST-1001'};
const confirmForm = preview => ({...previewForm, action:'fulfill-test-order', confirmationId:preview.confirmationId});

test('development store shipment needs explicit confirmation and independent readback of the stored tracking number', async t => {
  const data = eligibleShipment();
  let writes = 0;
  let reads = 0;
  const service = createShopifyService({env:staticEnv, send:async (_url, options) => {
    const {query, variables} = JSON.parse(options.body);
    if (query.includes('mutation ShipTestOrder')) {
      writes++;
      assert.deepEqual(variables.fulfillment, {lineItemsByFulfillmentOrder:[{fulfillmentOrderId:'fulfillment-order-1',
        fulfillmentOrderLineItems:[{id:'fulfillment-line-1', quantity:2}]}], trackingInfo:{number:'AU-TEST-1001'}, notifyCustomer:false});
      data.order.displayFulfillmentStatus = 'FULFILLED';
      data.order.fulfillments = [{id:'shipment-1', status:'SUCCESS', trackingInfo:[{number:'AU-TEST-1001'}]}];
      return json({data:{fulfillmentCreate:{fulfillment:{id:'shipment-1'}, userErrors:[]}}});
    }
    if (query.includes('ReadTestShipment')) reads++;
    assert.equal(variables.orderId, testOrderId);
    return json({data});
  }});
  const api = await localApi(t, service);
  const planResponse = await api('fulfill-preview', previewForm);
  assert.equal(planResponse.status, 200);
  const plan = await planResponse.json();
  assert.equal(plan.quantity, 2);
  assert.equal(plan.locationName, 'Melbourne');
  assert.equal(writes, 0);
  assert.equal((await api('fulfill-confirm', {...confirmForm(plan), action:''})).status, 409);
  assert.equal((await api('fulfill-confirm', {...confirmForm(plan), trackingNumber:'other'})).status, 409);
  assert.equal((await api('fulfill-confirm', confirmForm(plan), {origin:'https://other.example'})).status, 403);
  assert.equal(writes, 0);
  const [first, second] = await Promise.all([api('fulfill-confirm', confirmForm(plan)), api('fulfill-confirm', confirmForm(plan))]);
  assert.deepEqual([first.status, second.status].sort(), [200, 409]);
  const confirmed = await (first.ok ? first : second).json();
  assert.equal(confirmed.verified, true);
  assert.deepEqual(confirmed.fulfillments[0].trackingNumbers, ['AU-TEST-1001']);
  assert.equal(writes, 1);
  assert.equal(reads, 1);
  const readBack = await (await api('fulfill-read', {orderId:testOrderId})).json();
  assert.equal(readBack.fulfillmentStatus, 'FULFILLED');
  assert.equal(reads, 2);
  assert.equal(writes, 1);
});

test('real store, real order, wrong store, stale quantities, split locations, pickup and partial shipments cannot be submitted', async () => {
  const cases = [
    data => { data.shop.plan.partnerDevelopment = false; },
    data => { data.shop.myshopifyDomain = 'other.myshopify.com'; },
    data => { data.order.test = false; },
    data => { data.order.cancelledAt = '2026-11-01'; },
    data => { data.order.fulfillmentOrders.nodes.push(data.order.fulfillmentOrders.nodes[0]); },
    data => { data.order.fulfillmentOrders.nodes[0].orderId = 'gid://shopify/Order/500'; },
    data => { data.order.fulfillmentOrders.nodes[0].assignedLocation.location.isFulfillmentService = true; },
    data => { data.order.fulfillmentOrders.nodes[0].deliveryMethod.methodType = 'PICK_UP'; },
    data => { data.order.fulfillmentOrders.nodes[0].supportedActions = []; },
    data => { data.order.fulfillmentOrders.nodes[0].lineItems.nodes[0].remainingQuantity = 1; },
    data => { data.order.lineItems.nodes.push({id:'hidden-location-line', quantity:1, currentQuantity:1}); },
    data => { data.order.displayFulfillmentStatus = 'PARTIALLY_FULFILLED'; },
    data => { data.order.fulfillments.push({id:'old'}); },
    data => { data.order.lineItems.pageInfo.hasNextPage = true; },
    data => { data.order.fulfillmentOrders.nodes[0].status = 'ON_HOLD'; },
    data => { data.order.updatedAt = 'new revision'; }
  ];
  for (const change of cases) {
    const data = eligibleShipment();
    const service = createTestFulfillment(async query => {
      assert.match(query, /^query TestShipmentPlan/);
      return data;
    }, domain);
    const plan = await service['fulfill-preview'](previewForm);
    change(data);
    await assert.rejects(() => service['fulfill-confirm'](confirmForm(plan)), {status:409});
  }
});

test('expired and superseded confirmations fail and ambiguous network outcomes never replay a mutation', async t => {
  t.mock.timers.enable({apis:['Date'], now:new Date('2026-11-10T00:00:00Z')});
  let writes = 0;
  const service = createTestFulfillment(async query => {
    if (query.startsWith('mutation')) { writes++; throw new Error('network interrupted'); }
    return eligibleShipment();
  }, domain);
  const obsolete = await service['fulfill-preview'](previewForm);
  const current = await service['fulfill-preview'](previewForm);
  await assert.rejects(() => service['fulfill-confirm'](confirmForm(obsolete)), {status:409});
  t.mock.timers.tick(120001);
  await assert.rejects(() => service['fulfill-confirm'](confirmForm(current)), {status:409});
  const fresh = await service['fulfill-preview'](previewForm);
  await assert.rejects(() => service['fulfill-confirm'](confirmForm(fresh)), {status:502});
  await assert.rejects(() => service['fulfill-confirm'](confirmForm(fresh)), {status:409});
  await assert.rejects(() => service['fulfill-preview'](previewForm), {status:409});
  assert.equal(writes, 1);
  assert.deepEqual((await service['fulfill-read'](previewForm)).fulfillments, []);
});

test('write scope is optional for connection and mandatory for shipment, and a successful mutation alone is never proof of a shipment', async () => {
  const data = eligibleShipment();
  const service = createTestFulfillment(async query => {
    if (query.startsWith('mutation')) return {fulfillmentCreate:{fulfillment:{id:'shipment-1'}, userErrors:[]}};
    return data;
  }, domain);
  data.currentAppInstallation.accessScopes = [{handle:'read_orders'}];
  await assert.rejects(() => service['fulfill-preview'](previewForm), {status:403});
  data.currentAppInstallation.accessScopes = permissions.map(handle => ({handle}));
  const plan = await service['fulfill-preview'](previewForm);
  await assert.rejects(() => service['fulfill-confirm'](confirmForm(plan)), {status:502});
});
