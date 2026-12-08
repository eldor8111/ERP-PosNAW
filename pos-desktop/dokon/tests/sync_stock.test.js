// node tests/sync_stock.test.js — Sync.refreshStock: serverdagi qoldiq kassadagi tovarlarga yoziladi (qaytarish, saytdagi kirim)
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');

async function run() {
  const store = { accessToken: 'T', warehouseId: 1 };
  let saved = null, reloaded = 0;
  const local = [
    { id: 1, name: 'Non', stock: 5, sale_price: 3000 },
    { id: 2, name: 'Futbolka', stock: 2, variants: [{ id: 21, stock: 1 }, { id: 22, stock: 1 }] },
    { id: 3, name: 'Serverda yoq', stock: 7 },
  ];
  const ctx = {
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    navigator: { onLine: true },
    DB: { get: (k, d) => (k in store ? store[k] : d), set: (k, v) => { store[k] = v; },
          idbGetAll: async () => JSON.parse(JSON.stringify(local)), idbPutMany: async (n, rows) => { saved = rows; } },
    API: { products: { posList: async () => [
      { id: 1, stock_quantity: '12.000' },
      { id: 2, stock_quantity: 4, variants: [{ id: 21, stock: 3 }, { id: 22, stock: 1 }] },
    ] } },
    POS: { loadFromDB: async () => { reloaded++; } },
    window: {}, document: {},
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/renderer/js/sync.js'), 'utf8') + '\nthis.Sync = Sync;', ctx);

  const n = await ctx.Sync.refreshStock();
  assert.ok(n > 0, 'o\'zgarish bor');
  const by = Object.fromEntries(saved.map(p => [p.id, p]));
  assert.strictEqual(by[1].stock, 12);
  assert.strictEqual(by[1].sale_price, 3000, 'boshqa maydonlar o\'zgarmaydi');
  assert.strictEqual(by[2].stock, 4);
  assert.strictEqual(by[2].variants[0].stock, 3);
  assert.strictEqual(by[3].stock, 7, 'serverda yo\'q tovar o\'zgarmaydi');
  assert.strictEqual(reloaded, 1, 'kassa ekrani yangilandi');
  console.log('ok - qoldiq serverdan yangilandi (oddiy, o\'lchamli), boshqa maydonlar saqlandi');

  ctx.navigator.onLine = false; saved = null;
  assert.strictEqual(await ctx.Sync.refreshStock(), 0);
  assert.strictEqual(saved, null);
  console.log('ok - oflaynda hech narsa o\'zgarmaydi');
}
run().catch(e => { console.error(e); process.exit(1); });
