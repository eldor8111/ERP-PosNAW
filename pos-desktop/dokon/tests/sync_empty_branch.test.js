// node tests/sync_empty_branch.test.js — "Faqat shu filial tovarlari" filiali: pos-list bo'sh qaytsa kassa keshi bo'shatiladi,
// /products (butun katalog) zaxira so'roviga o'tilmaydi. pos-list xato bersa — zaxira ishlaydi (eski xatti-harakat).
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');

function makeCtx(app, posList) {
  const store = { accessToken: 'T', warehouseId: 82, warehouses: [{ id: 82, name: 'QOSHIMCHA', branch_id: 67 }] };
  const idb = { products: [{ id: 1, name: 'Eski katalog tovari', stock: 0 }] };
  const calls = [];
  const anyArr = async () => [];
  const API = new Proxy({}, { get: (_, grp) => new Proxy({}, { get: (_, fn) => {
    if (grp === 'products' && fn === 'posList') return async (...a) => { calls.push('posList'); return posList(...a); };
    if (grp === 'products' && fn === 'list') return async () => { calls.push('products'); return [{ id: 9, name: 'Katalog' }]; };
    if (grp === 'warehouses' && fn === 'list') return async () => store.warehouses;
    return anyArr;
  } }) });
  const ctx = {
    console: { log() {}, warn() {}, error() {} }, setTimeout: (f) => 0, clearTimeout() {}, setInterval() { return 0; }, clearInterval() {},
    navigator: { onLine: true },
    DB: {
      get: (k, d) => (k in store ? store[k] : d), set: (k, v) => { store[k] = v; },
      idbGetAll: async (n) => JSON.parse(JSON.stringify(idb[n] || [])),
      idbReplaceAll: async (n, rows) => { idb[n] = rows; }, idbPutMany: async () => {},
    },
    API, Journal: { isNet: (e) => !!(e && e.network) },
    POS: { loadFromDB: async () => {} }, App: { updateOnlineStatus() {} },
    Toast: { info() {}, success() {}, error() {}, warning() {} },
    I18n: { t: (k, f) => f || k }, _t: (k, f) => f || k,
    window: { addEventListener() {} }, document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, `../../${app}/src/renderer/js/sync.js`), 'utf8') + '\nthis.Sync = Sync;', ctx);
  return { ctx, idb, calls };
}

async function run() {
  for (const app of ['dokon', 'dorixona']) {
    const a = makeCtx(app, async () => []);
    await a.ctx.Sync.downloadData();
    assert.strictEqual(a.idb.products.length, 0, `${app}: bo'sh pos-list — kesh bo'shatildi`);
    assert.ok(!a.calls.includes('products'), `${app}: butun katalog zaxira so'rovi yuborilmadi`);

    const b = makeCtx(app, async () => { const e = new Error('500'); e.status = 500; throw e; });
    await b.ctx.Sync.downloadData();
    assert.ok(b.calls.includes('products'), `${app}: pos-list xato bersa zaxira ishlaydi`);
    console.log(`ok - ${app}: bo'sh filial keshi tozalanadi, katalog zaxirasi faqat xatoda`);
  }
}
run().catch((e) => { console.error(e); process.exit(1); });
