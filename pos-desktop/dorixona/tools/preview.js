// Kassa ekranining rasmi (dizaynni tekshirish uchun). Haqiqiy profilga tegmaydi: vaqtinchalik papka, tarmoq yopiq.
// Ishga tushirish: electron tools/preview.js <chiqish.png> [kenglik] [balandlik] [holat] [masshtab]
//   holat: cart (savatda dorilar) | empty (bo'sh savat) | search (F3 oynasi) | pick (quti/blister tanlash) | login | login-dark | screen (Sozlamalar -> Ekran)
//          | shift-open (tepada "Smenani yopish") | shift-start (kirishdagi "Smena ochish") | shift-close (yopish oynasi)
//          | favs (bo'sh savat, 30 ta sevimli dori; nechtasi ko'rinishi va kesilgan matnlar chiqariladi)
//          | toast (savat, sevimlilar va "savatga qo'shildi" xabari; to'lov paneliga tegmasligi tekshiriladi)
//   masshtab: Windows ekran masshtabi, masalan 1.5 (150%) yoki 1 (100%)
const { app, BrowserWindow, session } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const out = path.resolve(process.argv[2] || 'preview.png');
const width = Number(process.argv[3]) || 1920;
const height = Number(process.argv[4]) || 1080;
const scenario = process.argv[5] || 'cart';
if (process.argv[6]) app.commandLine.appendSwitch('force-device-scale-factor', process.argv[6]);
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'ecode-pos-preview-')));

const isoIn = (days) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
const SEED = {
  features: { pharmacy: true, pharmacy_settings: { expiry_warn_days: 30, price_round: 100, rx_mode: 'warn' } },
  warehouses: [{ id: 1, name: 'Dorixona' }],
  products: [
    { id: 1, name: 'Paracetamol 500 mg tabletka', unit: 'dona', sale_price: 1000, stock: 95, barcode: '4780000000011', labels: [],
      units: [{ id: 12, name: 'quti', ratio: 30, price: 25000 }, { id: 11, name: 'blister', ratio: 10, price: 8400 }],
      pack_ratio: 30, full_boxes: 3, loose_units: 5, stock_display: '3 quti 5 dona',
      substances: [{ id: 1, name_uz: 'Paratsetamol' }], nearest_expiry: isoIn(240), expired_qty: 0 },
    { id: 2, name: 'Amoksiklav 625 mg', unit: 'dona', sale_price: 5000, stock: 50, barcode: '4780000000444', labels: [],
      is_rx: true, control_class: 'none', nearest_expiry: isoIn(20), expired_qty: 0 },
    { id: 3, name: 'Nurofen 200 mg', unit: 'dona', sale_price: 2000, stock: 100, barcode: '4780000000666', labels: [],
      units: [{ id: 31, name: 'quti', ratio: 20, price: 40000 }], pack_ratio: 20, full_boxes: 5, loose_units: 0,
      nearest_expiry: isoIn(500), expired_qty: 0 },
    { id: 4, name: 'Vitamin C 500 mg', unit: 'dona', sale_price: 1500, stock: 40, barcode: '4780000000777', labels: [],
      nearest_expiry: isoIn(-3), expired_qty: 4 },
  ],
};

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  const win = new BrowserWindow({ show: false, width, height, useContentSize: true, webPreferences: { contextIsolation: true, offscreen: true } });
  win.webContents.on('console-message', (_e, level, message) => { if (level >= 2 && !/Content Security Policy|fetch error|pos-list error|ulanish uzildi/.test(message)) process.stdout.write('[renderer] ' + message + '\n'); });
  setTimeout(() => { process.stdout.write('VAQT TUGADI\n'); app.exit(4); }, 60000);
  const page = path.join(__dirname, '..', 'src', 'renderer', 'index.html');
  const run = (js) => win.webContents.executeJavaScript(js, true);
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  await win.loadFile(page);
  if (scenario.startsWith('login')) {   // kirish oynasi (token yo'q)
    await run(`localStorage.clear(); localStorage.setItem('ecode_theme', '${scenario === 'login-dark' ? 'dark' : 'light'}');`);
    await win.loadFile(page);
    await sleep(1500);
    const shot = await win.webContents.capturePage();
    fs.writeFileSync(out, shot.toPNG());
    process.stdout.write('RASM: ' + out + '\n');
    app.exit(0);
    return;
  }
  await run(`(async () => {
    const s = ${JSON.stringify(SEED)};
    localStorage.clear();
    DB.setCompany(1);
    DB.set('accessToken', 'preview'); DB.set('user', { name: 'Kassir', company_id: 1 });
    DB.set('features', s.features); DB.set('warehouses', s.warehouses); DB.set('warehouseId', 1);
    if (['favs', 'toast'].includes(${JSON.stringify(scenario)})) {   // toast: sevimlilar bilan, haqiqiy joylashuv
      const f = (id, name, price, form) => ({ id, name, unit: 'dona', sale_price: price, stock: 20, labels: [], pharma: form ? { dosage_form: form } : null });
      const bl = (id, name, price) => ({ ...f(id, name, price / 10, 'tablet'), units: [{ id: id * 10, name: 'blister', ratio: 10, price }] });
      DB.set('favorites_full', [
        s.products[0],
        f(101, '4LAX MIKROKLIZMIY DEZINFEKSIYA 10 ml', 12000, null),
        f(102, 'A05AA: ХОЛЕНЗИМ (Belmedpreparaty) таблетки №50', 18500, null),
        f(103, 'A05BA: ЛИВ 52 (The Himalaya Drug Company)', 32000, 'tablet'),
        f(104, 'A05AX: АЛЛОХОЛ (Borisov zavod)', 9000, null),
        f(105, 'Omeprazol 20 mg kapsula №30', 15000, 'capsule'),
        f(106, 'Seftriakson 1 g in\\'eksiya uchun kukun', 7000, 'injection'),
        f(107, 'Levomekol malham 40 g', 21000, 'ointment'),
        f(108, 'Nurofen sirop bolalar uchun 100 ml', 39000, 'syrup'),
        f(109, 'Paxta momiq 100 g', 6000, null),
        f(110, 'NOVOKAIN', 1000, null),
        f(111, 'LIDOKAINA GIDROXLORID H150324', 1000, null),
        f(112, 'GLYUIKOZA JURABEK 40%', 1200, null),
        bl(113, 'LETFIKSIM-200', 25000),
        bl(114, 'LETFIKSIM-400', 46000),
        bl(115, 'Piracetam 20% S060326', 15000),
        f(116, 'SEFTRAKSON 1G YASHIL Q', 7000, null),
        f(117, 'SEFOTAKSIM 1G KOK Q', 4000, null),
        ...Array.from({ length: 12 }, (_, k) => f(200 + k, 'Qoshimcha dori ' + (k + 1), 5000 + k * 500, null)),
      ]);
    }
    await DB.initDB();
    await DB.idbReplaceAll('products', s.products);
  })()`);
  await win.loadFile(page);
  await sleep(2500);
  if (scenario !== 'empty' && scenario !== 'favs') await run(`(async () => {
    document.getElementById('toast-container').innerHTML = '';
    POS.addToCart(1, { id: 11, name: 'blister', ratio: 10, price: 8400 }, 2);
    POS.addToCart(1, { id: 12, name: 'quti', ratio: 30, price: 25000 }, 1);
    POS.addToCart(2);
    POS.addToCart(3);
    POS.addToCart(4);
    await new Promise(r => setTimeout(r, 400));
    document.querySelectorAll('#unit-pick-overlay, #rx-overlay').forEach(e => e.remove());
    document.getElementById('toast-container').innerHTML = '';
  })()`);
  if (scenario === 'search') await run(`POS.openSearchModal(); document.getElementById('qa-search-input').value = 'para'; POS.qaOnInput('para');`);
  if (scenario === 'pick') await run(`POS.addToCart(1);`);
  if (scenario === 'screen') await run(`App.nav('settings'); Settings.tab('screen');`);
  const SHIFT = { id: 7, status: 'open', opened_at: new Date(Date.now() - 5 * 3600e3).toISOString(), opening_cash: '100000.00',
    expected_cash: '1250000.00', balances: { cash: { UZS: '1150000.00' }, card: { UZS: '420000.00' }, click: { UZS: '86000.00' } },
    handover_wallets: [{ id: 3, name: 'Asosiy kassa', type: 'cash', balance: 0 }, { id: 4, name: 'Terminal', type: 'card', balance: 0 }] };
  if (scenario === 'shift-open') await run(`Shift.set(${JSON.stringify(SHIFT)});`);
  if (scenario === 'shift-start') await run(`Shift.set(null); Shift.openDialog(false);`);
  if (scenario === 'shift-close') await run(`Shift.set(${JSON.stringify(SHIFT)}); Shift.closeDialog().then(() => {
    const i = document.getElementById('sh-closing-cash'); i.value = '1240000'; Shift.diff(1250000); });`);
  if (scenario === 'shift-close') await sleep(1500);
  await sleep(500);
  if (scenario === 'toast') process.stdout.write(await run(`new Promise(res => {   // xabar to'lov paneli (jami summa) ustiga tushmasin
    Toast.success("Ибупрофен 200 мг №50 (Технолог): 1 blister savatga qo'shildi");
    setTimeout(() => {
      const a = document.querySelector('#toast-container .toast').getBoundingClientRect(), b = document.querySelector('.soft-right').getBoundingClientRect();
      const hit = a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
      res('XABAR: ' + (hit ? "to'lov paneli ustida" : "to'lov paneliga tegmaydi") + ' (' + Math.round(a.left) + ',' + Math.round(a.top) + ' ' + Math.round(a.width) + 'x' + Math.round(a.height) + ')\\n');
    }, 400);
  })`));
  if (scenario === 'favs') process.stdout.write(await run(`(() => {   // nechta kartochka ko'rinadi va qaysi matn kesilgan
    const bar = document.getElementById('pos-fav-bar'), box = bar.getBoundingClientRect();
    const cards = [...bar.querySelectorAll('.soft-fav-card')];
    const seen = cards.filter(c => { const r = c.getBoundingClientRect(); return r.top >= box.top - 1 && r.bottom <= box.bottom + 1; });
    const cols = new Set(cards.map(c => Math.round(c.getBoundingClientRect().left))).size;
    const cut = cards.flatMap(c => [...c.querySelectorAll('.sfc-name, .sfc-price')]
      .filter(e => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map(e => e.textContent));
    return 'SEVIMLILAR: ' + cols + ' ustun, ' + seen.length + '/' + cards.length + ' ko\\'rinadi, karta ' + Math.round(cards[0].getBoundingClientRect().width) + 'px; kesilgan: ' + (cut.join(' | ') || 'yo\\'q') + '\\n';
  })()`));
  const img = await win.webContents.capturePage();
  fs.writeFileSync(out, img.toPNG());
  process.stdout.write('RASM: ' + out + '\n');
  app.exit(0);
});
