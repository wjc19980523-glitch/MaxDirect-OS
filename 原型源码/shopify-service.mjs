import {createTestFulfillment, hasTestShippingScopes} from './shopify-fulfillment.mjs';

const apiVersion = '2026-10';
const requiredScopes = ['read_products', 'read_orders'];
const connectionQuery = `query Connection {
  shop { name myshopifyDomain plan { partnerDevelopment } }
  currentAppInstallation { accessScopes { handle } }
}`;
const variantsQuery = `query MatchVariants($filter: String!, $after: String) {
  productVariants(first: 100, query: $filter, after: $after) {
    nodes { id sku title inventoryQuantity product { title } }
    pageInfo { hasNextPage endCursor }
  }
}`;
// Shopify supports UPDATED_AT on products. A variant cursor keeps large products
// reachable when a page ends between two variants of the same product.
const catalogProductFields = `id title status updatedAt
  variants(first: 25, sortKey: ID, after: $variantsAfter) {
    edges { cursor node { id title sku price inventoryQuantity } }
    pageInfo { hasNextPage }
  }`;
const catalogQuery = `query CatalogProducts($productsAfter: String, $variantsAfter: String) {
  shop { currencyCode }
  products(first: 25, sortKey: UPDATED_AT, reverse: true, after: $productsAfter) {
    edges { cursor node { ${catalogProductFields} } }
    pageInfo { hasNextPage }
  }
}`;
const catalogContinuationQuery = `query CatalogProductVariants($id: ID!, $variantsAfter: String!) {
  shop { currencyCode }
  product(id: $id) { ${catalogProductFields} }
}`;
const ordersQuery = `query RecentOrders {
  orders(first: 25, sortKey: CREATED_AT, reverse: true) {
    nodes {
      id name test createdAt cancelledAt displayFinancialStatus displayFulfillmentStatus
      attribution { displayName }
      sourceName sourceIdentifier
      currentTotalPriceSet { shopMoney { amount currencyCode } }
    }
    pageInfo { hasNextPage }
  }
}`;

const noConnection = '请先在本机服务配置 Shopify 店铺域名和应用凭据|Configure the Shopify shop domain and app credentials on the local server';
const invalidAuth = 'Shopify 拒绝授权，请检查店铺域名、凭据和应用安装状态|Shopify rejected authorization. Check the domain, credentials and app installation';
const accessDenied = 'Shopify 拒绝读取，请在店铺核对应用权限和订单数据访问许可|Shopify denied access. Check the app scopes and order data access in the store';
const badResponse = 'Shopify 响应异常，请检查连接后重试|Unexpected Shopify response. Check the connection and retry';
const throttled = 'Shopify 暂时限制请求频率，请稍后重试|Shopify rate limit reached. Retry shortly';
const error = (status, message) => Object.assign(new Error(message), {status});

function validateResponse(response) {
  if (response.ok) return;
  if (response.status === 401) throw error(401, invalidAuth);
  if (response.status === 403) throw error(403, accessDenied);
  if (response.status === 429) throw error(429, throttled);
  throw error(502, badResponse);
}

function decodeCatalogCursor(encoded) {
  if (encoded == null) return [null];
  const invalid = () => error(400, '商品页码无效，请重新读取首页|Invalid catalog cursor. Reload the first page');
  if (typeof encoded !== 'string' || encoded.length > 8192 || !/^[a-zA-Z0-9_-]+$/.test(encoded)) throw invalid();
  let cursor;
  try { cursor = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')); } catch { throw invalid(); }
  const validPosition = value => typeof value === 'string' && value.length > 0 && value.length <= 2048;
  if (!Array.isArray(cursor) || !validPosition(cursor[0])) throw invalid();
  if (cursor.length === 1) return cursor;
  if (cursor.length !== 4 || typeof cursor[1] !== 'string' || !/^gid:\/\/shopify\/Product\/[1-9]\d{0,24}$/.test(cursor[1]) ||
      !validPosition(cursor[2]) || typeof cursor[3] !== 'boolean') throw invalid();
  return cursor;
}

const catalogCursor = (...parts) => Buffer.from(JSON.stringify(parts)).toString('base64url');

export function createShopifyService({env = process.env, send = fetch} = {}) {
  const domain = (env.SHOPIFY_SHOP_DOMAIN || '').trim().toLowerCase();
  const staticToken = (env.SHOPIFY_ADMIN_ACCESS_TOKEN || '').trim();
  const clientId = (env.SHOPIFY_CLIENT_ID || '').trim();
  const clientSecret = (env.SHOPIFY_CLIENT_SECRET || '').trim();
  const configured = Boolean(domain && (staticToken || (clientId && clientSecret)));
  let cachedToken = '';
  let expiresAt = 0;

  async function token(signal) {
    if (!configured) throw error(503, noConnection);
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(domain)) {
      throw error(400, '请填写完整的店铺域名，例如 shop-name.myshopify.com|Enter a shop domain such as shop-name.myshopify.com');
    }
    if (staticToken) return staticToken;
    if (cachedToken && Date.now() < expiresAt - 60_000) return cachedToken;
    const response = await send(`https://${domain}/admin/oauth/access_token`, {
      method: 'POST', redirect: 'error', signal,
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret})
    });
    if ([400, 401, 403].includes(response.status)) throw error(401, invalidAuth);
    validateResponse(response);
    const result = await response.json();
    if (typeof result.access_token !== 'string' || !result.access_token || !(Number(result.expires_in) > 0)) {
      throw error(502, badResponse);
    }
    cachedToken = result.access_token;
    expiresAt = Date.now() + Number(result.expires_in) * 1000;
    return cachedToken;
  }

  async function query(document, variables, signal) {
    const accessToken = await token(signal);
    const response = await send(`https://${domain}/admin/api/${apiVersion}/graphql.json`, {
      method: 'POST', redirect: 'error', signal,
      headers: {'Content-Type': 'application/json', 'X-Shopify-Access-Token': accessToken},
      body: JSON.stringify({query: document, variables})
    });
    if (response.status === 401 && cachedToken === accessToken) cachedToken = '';
    validateResponse(response);
    const {data, errors} = await response.json();
    if (errors?.some(item => item.extensions?.code === 'ACCESS_DENIED')) throw error(403, accessDenied);
    if (errors?.some(item => item.extensions?.code === 'THROTTLED')) throw error(429, throttled);
    if (errors?.length || !data) throw error(502, badResponse);
    return data;
  }

  async function status(signal) {
    if (!configured) return {configured, connected: false, shop: null, scopes: [], missingScopes: [...requiredScopes], testFulfillmentEnabled:false};
    const {shop, currentAppInstallation} = await query(connectionQuery, {}, signal);
    const scopes = currentAppInstallation.accessScopes.map(scope => scope.handle);
    const missingScopes = requiredScopes.filter(scope =>
      !scopes.includes(scope) && !scopes.includes(scope.replace('read_', 'write_')));
    const partnerDevelopment = shop.plan?.partnerDevelopment === true;
    return {configured, connected: true, shop: {name: shop.name, domain: shop.myshopifyDomain, partnerDevelopment}, scopes, missingScopes,
      testFulfillmentEnabled:partnerDevelopment && hasTestShippingScopes(scopes)};
  }

  async function match(skus, signal) {
    if (!Array.isArray(skus) || skus.length < 1 || skus.length > 50 ||
      skus.some(sku => typeof sku !== 'string' || !sku.trim() || sku.length > 255 || /[\u0000-\u001f\u007f]/.test(sku))) {
      throw error(400, '每次请提供 1 至 50 个 SKU，每个最多 255 个字符|Send 1–50 SKUs of up to 255 characters each');
    }
    const bySku = new Map([...new Set(skus)].map(sku => [sku, new Map()]));
    const filter = [...bySku.keys()].map(sku => 'sku:"' + sku.replace(/[\\":()*]/g, '\\$&') + '"').join(' OR ');
    let after = null;
    do {
      const {productVariants: page} = await query(variantsQuery, {filter, after}, signal);
      for (const variant of page.nodes) {
        // Search may include case-insensitive, partial or punctuation-normalized hits.
        const exact = bySku.get(variant.sku);
        if (exact) exact.set(variant.id, {id: variant.id, sku: variant.sku, title: variant.title,
          productTitle: variant.product.title, inventoryQuantity: variant.inventoryQuantity});
      }
      if (!page.pageInfo.hasNextPage) break;
      if (!page.pageInfo.endCursor || after === page.pageInfo.endCursor) throw error(502, badResponse);
      after = page.pageInfo.endCursor;
    } while (after);
    const matches = [...bySku].map(([sku, found]) => ({
      sku, status: found.size > 1 ? 'ambiguous' : found.size === 1 ? 'matched' : 'missing', variants: [...found.values()]
    }));
    return {matches};
  }

  async function orders(signal) {
    const {orders: page} = await query(ordersQuery, {}, signal);
    return {orders: page.nodes.map(order => ({
      id: order.id, name: order.name, test: order.test === true, createdAt: order.createdAt, cancelledAt: order.cancelledAt,
      channelName: order.attribution?.displayName?.trim() || order.sourceName?.trim() || '',
      sourceIdentifier: order.sourceIdentifier || '',
      financialStatus: order.displayFinancialStatus, fulfillmentStatus: order.displayFulfillmentStatus,
      total: order.currentTotalPriceSet.shopMoney.amount, currency: order.currentTotalPriceSet.shopMoney.currencyCode
    })), hasMore: page.pageInfo.hasNextPage};
  }

  async function catalog({after} = {}, signal) {
    const [productsAfter, id, variantsAfter, trailingProducts] = decodeCatalogCursor(after);
    let edges, currency, moreProducts;
    if (id) {
      const {shop, product} = await query(catalogContinuationQuery, {id, variantsAfter}, signal);
      if (product?.id !== id) throw error(409, '商品目录已变化，请重新读取首页|The product catalog changed. Reload the first page');
      currency = shop.currencyCode;
      edges = [{node:product, cursor:productsAfter}];
      moreProducts = trailingProducts;
    } else {
      const {shop, products} = await query(catalogQuery, {productsAfter, variantsAfter:null}, signal);
      currency = shop.currencyCode;
      edges = products.edges;
      moreProducts = products.pageInfo.hasNextPage;
    }
    const variants = [];
    for (const [index, edge] of edges.entries()) {
      const product = edge.node;
      const items = product.variants.edges;
      const visible = items.slice(0, 25 - variants.length);
      variants.push(...visible.map(({node}) => ({id:node.id, title:node.title, sku:node.sku ?? '',
        inventoryQuantity:node.inventoryQuantity, price:node.price, currency, productId:product.id,
        productTitle:product.title, status:product.status, updatedAt:product.updatedAt})));
      const moreAfterProduct = index + 1 < edges.length || moreProducts;
      if (visible.length < items.length || product.variants.pageInfo.hasNextPage) {
        const lastVariant = visible.at(-1)?.cursor;
        if (!lastVariant || lastVariant === variantsAfter || !edge.cursor) throw error(502, badResponse);
        return {variants, nextCursor:catalogCursor(edge.cursor, product.id, lastVariant, moreAfterProduct)};
      }
      if (variants.length === 25 || index === edges.length - 1) {
        if (moreAfterProduct && (!edge.cursor || (!id && edge.cursor === productsAfter))) throw error(502, badResponse);
        return {variants, nextCursor:moreAfterProduct ? catalogCursor(edge.cursor) : null};
      }
    }
    if (moreProducts) throw error(502, badResponse);
    return {variants, nextCursor:null};
  }
  return {status, match, catalog, orders, ...createTestFulfillment(query, domain)};
}
