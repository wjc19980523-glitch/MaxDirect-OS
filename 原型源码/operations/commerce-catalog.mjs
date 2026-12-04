import {computed, onScopeDispose, ref, watch} from 'vue';
import {cols} from './presentation.mjs';

const labels = {
  ACTIVE: ['已启用', 'Active'], DRAFT: ['草稿', 'Draft'],
  ARCHIVED: ['已归档', 'Archived'], UNLISTED: ['不公开', 'Unlisted']
};
const colors = {ACTIVE: 'positive', DRAFT: 'orange-9', ARCHIVED: 'grey-7', UNLISTED: 'blue-grey-7'};
export function filterCatalogVariants(rows, query, status) {
  const needle = String(query ?? '').trim().toLowerCase();
  return rows.filter(row => (!status || row.status === status) &&
    (!needle || [row.productTitle, row.title, row.sku].some(value => String(value ?? '').toLowerCase().includes(needle))));
}

export function useCommerceCatalog({active, status, request, t}) {
  const variants = ref([]), cursors = ref([null]), nextCursor = ref(null), loaded = ref(false);
  const pending = ref(false), error = ref(''), query = ref(''), statusFilter = ref('');
  const domain = computed(() => active() && status.value?.connected && !status.value.missingScopes?.includes('read_products')
    ? status.value.shop?.domain || '' : '');
  const page = computed(() => cursors.value.length);
  const statusLabel = value => labels[value] ? t(...labels[value]) : value || '—';
  const statusOptions = computed(() => [{value: '', label: t('全部状态', 'All statuses')},
    ...[...new Set([...Object.keys(labels), ...variants.value.map(row => row.status).filter(Boolean)])].map(value => ({value, label: statusLabel(value)}))]);
  const filtered = computed(() => filterCatalogVariants(variants.value, query.value, statusFilter.value));
  const columns = computed(() => cols([
    ['product', '商品 / 规格', 'Product / variant', 'productTitle'], ['sku', 'SKU', 'SKU'],
    ['price', '售价', 'Price', 'price', 'right'], ['stock', '库存', 'Inventory', 'inventoryQuantity', 'right'],
    ['status', '商品状态', 'Product status']
  ], t));
  let controller;
  function clearPage() {
    variants.value = [];
    cursors.value = [null];
    nextCursor.value = null;
    loaded.value = false;
  }
  function clear() {
    controller?.abort();
    controller = undefined;
    clearPage();
    pending.value = false;
    error.value = '';
    query.value = '';
    statusFilter.value = '';
  }
  async function load(direction = 'refresh') {
    if (!domain.value || pending.value) return;
    let target = cursors.value;
    if (direction === 'next') {
      if (!nextCursor.value) return;
      target = [...target, nextCursor.value];
    } else if (direction === 'previous') {
      if (target.length <= 1) return;
      target = target.slice(0, -1);
    }
    const operation = new AbortController();
    controller = operation;
    pending.value = true;
    error.value = '';
    const timer = setTimeout(() => operation.abort(), 35000);
    try {
      const after = target.at(-1);
      const result = await request('catalog', after ? {after} : {}, operation);
      if (controller !== operation) return;
      variants.value = result.variants;
      cursors.value = target;
      nextCursor.value = result.nextCursor;
      loaded.value = true;
    } catch (e) {
      if (controller !== operation) return;
      if (e.status === 401 || e.status === 403) clearPage();
      const [zh, en] = String(e.message || '').split('|');
      error.value = e.name === 'AbortError' ? t('读取目录超时，请重试。', 'The catalog request timed out. Try again.') :
        en ? t(zh, en) : t('无法读取店铺目录，请重试。', 'Could not read the store catalog. Try again.');
    } finally {
      clearTimeout(timer);
      if (controller === operation) { controller = undefined; pending.value = false; }
    }
  }
  watch(domain, () => { clear(); if (domain.value) void load(); }, {immediate: true, flush: 'sync'});
  onScopeDispose(clear);
  return {query, statusFilter, statusOptions, statusLabel, statusColor: value => colors[value] || 'grey-7', pending,
    enabled: computed(() => !!domain.value), error, loaded, filtered, page, columns, load,
    count: computed(() => variants.value.length), hasNext: computed(() => !!nextCursor.value)};
}
