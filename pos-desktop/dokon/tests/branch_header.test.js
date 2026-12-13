// node tests/branch_header.test.js — kassa so'rovlariga ombor filiali X-Branch-Id bo'lib qo'shiladi
// (sotuvlar tarixi, hisobot, smena boshqa filial bilan aralashmasin); omborlar ro'yxati va kirish sarlavhasiz.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');

async function run() {
  const store = {
    accessToken: 'T', warehouseId: 82,
    warehouses: [{ id: 65, name: 'Asosiy ombor', branch_id: 54 }, { id: 82, name: 'QOSHIMCHA', branch_id: 67 }],
  };
  const seen = [];
  let ctx = {
    console, setTimeout, clearTimeout, URL, AbortController,
    DB: { get: (k, d) => (k in store ? store[k] : d), set: (k, v) => { store[k] = v; } },
    window: { __mockFetch: true },
    fetch: async (url, opts) => {
      seen.push({ url: String(url), h: opts.headers || {} });
      return { ok: true, status: 200, url: String(url), json: async () => ({}) };
    },
  };
  for (const app of ['dokon', 'dorixona']) {
    seen.length = 0;
    vm.createContext(ctx = { ...ctx });
    const src = fs.readFileSync(path.join(__dirname, `../../${app}/src/renderer/js/api.js`), 'utf8');
    vm.runInContext(src + '\nthis.API = API;', ctx);
    const API = ctx.API;
    await API.sales.list({});
    await API.warehouses.list();
    await API.auth.me();
    await API.sales.create({ warehouse_id: 65, items: [] });
    const h = (re) => seen.find(s => re.test(s.url)).h['X-Branch-Id'];
    assert.strictEqual(h(/\/sales\?|\/sales$/), '67', `${app}: tanlangan ombor filiali`);
    assert.strictEqual(h(/\/warehouses/), undefined, `${app}: omborlar ro'yxati sarlavhasiz`);
    assert.strictEqual(h(/\/auth\/me/), undefined, `${app}: kirish sarlavhasiz`);
    assert.strictEqual(seen[3].h['X-Branch-Id'], '54', `${app}: oflayn sotuv o'z ombori filiali bilan`);
    // hisobot (finance/*) branch_id parametrini oladi; Tovarlar bo'limi own=1 bilan
    seen.length = 0;
    await API.finance.cashBalance({ date_from: '2026-12-13' });
    await API.finance.profitLoss({ date_from: '2026-12-13' });
    await API.finance.customerDebts();
    await API.products.list({ search: 'x' });
    await API.customers.list({ page: 1, limit: 2000 });
    await API.customers.list({ search: 'ab', limit: 15 });
    const q = (re) => new URL(seen.find(s => re.test(s.url)).url).searchParams;
    assert.strictEqual(q(/cash-balance/).get('branch_id'), '67', `${app}: tushum shu filial`);
    assert.strictEqual(q(/cash-balance/).get('date_from'), '2026-12-13', `${app}: sana saqlanadi`);
    assert.strictEqual(q(/profit-loss/).get('branch_id'), '67', `${app}: foyda shu filial`);
    assert.strictEqual(q(/customer-debts/).get('branch_id'), '67', `${app}: qarzdorlar shu filial`);
    assert.strictEqual(q(/\/products\?/).get('own'), '1', `${app}: Tovarlar own=1`);
    const cust = seen.filter(s => /\/customers\?/.test(s.url)).map(s => new URL(s.url).searchParams);
    assert.strictEqual(cust[0].get('branch_id'), '67', `${app}: mijozlar ro'yxati shu filial`);
    assert.strictEqual(cust[1].get('branch_id'), null, `${app}: mijoz qidiruvi butun korxona`);
    console.log(`ok - ${app}: X-Branch-Id ombor filialidan`);
  }
}
run().catch((e) => { console.error(e); process.exit(1); });
