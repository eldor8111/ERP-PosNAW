// Kassa tezligini o'lchash: yashirin oyna, vaqtinchalik profil, tarmoq yopiq, N dori + 2000 mijoz.
// Ishga tushirish: electron tools/perf.js [loyiha] [dorilar soni] [profile] [qo'shimcha CSS]
//   profile — CPU profil: eng ko'p vaqt olgan funksiyalar
const { app, BrowserWindow, session } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = process.argv[2] || path.join(__dirname, '..');
const N = Number(process.argv[3]) || 6000;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'ecode-pos-perf-')));

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_d, cb) => cb({ cancel: true }));
  const win = new BrowserWindow({ show: false, width: 1920, height: 1080, webPreferences: { contextIsolation: true, offscreen: true } });
  win.webContents.on('console-message', (_e, level, msg) => { if (msg.startsWith('PERF') || level >= 3) process.stdout.write(msg + '\n'); });
  setTimeout(() => { process.stdout.write('VAQT TUGADI\n'); app.exit(4); }, 240000);
  const page = path.join(ROOT, 'src', 'renderer', 'index.html');
  const run = (js) => win.webContents.executeJavaScript(js, true);
  await win.loadFile(page);
  await run(`(async () => {
    localStorage.clear();
    DB.setCompany(1);
    DB.set('accessToken', 'perf'); DB.set('user', { name: 'Kassir', company_id: 1 });
    DB.set('features', { pharmacy: true, pharmacy_settings: { expiry_warn_days: 30, price_round: 100, rx_mode: 'warn' } });
    DB.set('warehouses', [{ id: 1, name: 'Dorixona' }]); DB.set('warehouseId', 1);
    await DB.initDB();
    const iso = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
    const prods = [];
    for (let i = 1; i <= ${N}; i++) {
      prods.push({ id: i, name: 'Препарат-' + i + ' - J01MA02: ПРЕПАРАТ-' + i + ' (Pharma ' + (i % 50) + '), Таблеткалар 500 мг №100(10x10)',
        unit: 'dona', sale_price: 1000 + i, stock: 500, barcode: String(4780000000000 + i), sku: 'S' + i, labels: [],
        units: [{ id: i * 10 + 1, name: 'quti', ratio: 100, price: 100000 }, { id: i * 10 + 2, name: 'blister', ratio: 10, price: 10000 }],
        pack_ratio: 100, full_boxes: 5, loose_units: 0, stock_display: '5 quti', nearest_expiry: iso(200 + i % 300), expired_qty: 0,
        substances: [{ id: 1, name_uz: 'Modda ' + (i % 300) }], _subsStr: 'modda ' + (i % 300), is_rx: i % 7 === 0 });
    }
    await DB.idbReplaceAll('products', prods);
    const custs = [];
    for (let i = 1; i <= 2000; i++) custs.push({ id: i, name: 'Mijoz ' + i, phone: '99890' + String(1000000 + i) });
    await DB.idbReplaceAll('customers', custs);
  })()`);
  await win.loadFile(page);
  await new Promise(r => setTimeout(r, 4000));
  if (process.argv[4] === 'profile') {
    const dbg = win.webContents.debugger;
    dbg.attach('1.3');
    await dbg.sendCommand('Profiler.enable');
    await dbg.sendCommand('Profiler.setSamplingInterval', { interval: 100 });
    await run(`(async () => {
      for (let k = 0; k < 15; k++) POS.addToCart(100 + k, { id: (100 + k) * 10 + 2, name: 'blister', ratio: 10, price: 10000 }, 1);
      document.getElementById('toast-container').innerHTML = '';
    })()`);
    await dbg.sendCommand('Profiler.start');
    await run(`(async () => {
      const frame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
      for (let k = 0; k < 20; k++) { POS.renderCart(); POS.calcTotals(); await frame(); }
      for (let k = 0; k < 10; k++) { await POS.handleScan(String(4780000000000 + 300 + k)); document.querySelectorAll('#unit-pick-overlay').forEach(e => e.remove()); await frame(); }
    })()`);
    const { profile } = await dbg.sendCommand('Profiler.stop');
    const self = {};
    const byId = new Map(profile.nodes.map(n => [n.id, n]));
    const dt = profile.timeDeltas; let total = 0;
    profile.samples.forEach((id, i) => { const n = byId.get(id); const f = n.callFrame; const key = (f.functionName || '(anon)') + ' ' + (f.url || '').split('/').pop() + ':' + (f.lineNumber + 1); self[key] = (self[key] || 0) + (dt[i] || 0); total += dt[i] || 0; });
    console.log('JAMI ' + (total / 1000).toFixed(0) + ' ms');
    Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 25).forEach(([k, v]) => console.log((v / 1000).toFixed(1).padStart(8) + ' ms  ' + k));
    app.exit(0);
    return;
  }
  await run(`(async () => {
    const T = async (label, fn, n = 1) => {
      const t0 = performance.now();
      for (let k = 0; k < n; k++) await fn(k);
      const ms = (performance.now() - t0) / n;
      console.log('PERF ' + label + ': ' + ms.toFixed(1) + ' ms');
    };
    const longTasks = [];
    new PerformanceObserver(l => l.getEntries().forEach(e => longTasks.push(e.duration))).observe({ entryTypes: ['longtask'] });
    const frame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
    document.getElementById('toast-container').innerHTML = '';
    await T('loadFromDB (sahifaga qaytish)', () => POS.loadFromDB(), 3);
    await T('skaner: blister shtrix-kodi -> savat (x15)', async (k) => {
      await POS.handleScan(String(4780000000000 + 100 + k)); document.querySelectorAll('#unit-pick-overlay').forEach(e => e.remove());
      POS.addToCart(100 + k, { id: (100 + k) * 10 + 2, name: 'blister', ratio: 10, price: 10000 }, 1); await frame();
    }, 15);
    const extra = ${JSON.stringify(process.argv[5] || '')};
    if (extra) { const st = document.createElement('style'); st.textContent = extra; document.head.appendChild(st); await frame(); }
    {
      void document.body.offsetHeight;
      let sty = 0, lay = 0;
      for (let k = 0; k < 20; k++) {
        POS.renderCart(); await Promise.resolve();
        const t0 = performance.now(); getComputedStyle(document.body).color; const t1 = performance.now();
        void document.body.offsetHeight; const t2 = performance.now();
        sty += t1 - t0; lay += t2 - t1;
        await frame();
      }
      console.log('PERF style ' + (sty / 20).toFixed(1) + ' ms, layout ' + (lay / 20).toFixed(1) + ' ms');
    }
    await T('renderCart (15 qator) + frame', async () => { POS.renderCart(); await frame(); }, 10);
    {
      let js = 0, mo = 0, lay = 0, fr = 0;
      for (let k = 0; k < 20; k++) {
        const t0 = performance.now(); POS.renderCart(); const t1 = performance.now();
        await Promise.resolve(); const t2 = performance.now();
        void document.body.offsetHeight; const t3 = performance.now();
        await frame(); const t4 = performance.now();
        js += t1 - t0; mo += t2 - t1; lay += t3 - t2; fr += t4 - t3;
      }
      console.log('PERF renderCart qismlari: JS ' + (js / 20).toFixed(1) + ' ms, observer ' + (mo / 20).toFixed(1) + ' ms, layout ' + (lay / 20).toFixed(1) + ' ms, kadr/paint ' + (fr / 20).toFixed(1) + ' ms');
    }
    await T('calcTotals', () => POS.calcTotals(), 50);
    const q = document.querySelector('#cart-items .ci-qty');
    await T('miqdor yozish (oninput)', async (k) => { q.value = String(2 + k % 5); q.dispatchEvent(new Event('input', { bubbles: true })); await frame(); }, 20);
    POS.openSearchModal();
    const inp = document.getElementById('qa-search-input');
    await T('F3 qidiruv harfi (para.. 5 harf)', async (k) => { inp.value = 'препа'.slice(0, k + 1); await POS.qaOnInput(inp.value); await frame(); }, 5);
    await T('F3 qidiruv: modda', async () => { inp.value = 'modda 12'; await POS.qaOnInput(inp.value); await frame(); }, 3);
    POS.closeSearchModal();
    console.log('PERF longtasks: ' + longTasks.length + ' ta, eng uzuni ' + Math.max(0, ...longTasks).toFixed(0) + ' ms, jami ' + longTasks.reduce((a, b) => a + b, 0).toFixed(0) + ' ms');
    console.log('PERF DOM tugunlari: ' + document.getElementsByTagName('*').length);
  })()`);
  app.exit(0);
});
