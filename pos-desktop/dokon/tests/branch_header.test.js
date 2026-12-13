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
    console.log(`ok - ${app}: X-Branch-Id ombor filialidan`);
  }
}
run().catch((e) => { console.error(e); process.exit(1); });
