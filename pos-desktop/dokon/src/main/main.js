const { app, BrowserWindow, ipcMain, Menu, dialog, safeStorage, nativeImage } = require('electron');
Menu.setApplicationMenu(null);
const path = require('path');
const os   = require('os');
const fs   = require('fs');
const Store = require('electron-store');
const hippo = require('./hippo');
const uzpos = require('./uzpos');
const rawcut = require('./rawcut');  // chekdan keyin ESC/POS kesish buyrug'i (sozlamada yoqiladi)   // Hippo Universal Communicator (Virtual kassa, 127.0.0.1:8347)

// Ma'lumotlar papkasi (token, offline cheklar, baza). Tanlangan manzil C: dagi ko'rsatkich faylda eslab qolinadi,
// shuning uchun D: (flesh/tashqi disk) ulanib-uzilsa dastur boshqa BO'SH profilga o'tib ketmaydi.
let basePath = app.getPath('userData');
const POINTER_FILE = path.join(app.getPath('appData'), 'e-code-pos-datapath.json');

try {
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(POINTER_FILE, 'utf8')).path || null; } catch (e) {}

  if (saved) {
    if (fs.existsSync(saved)) {
      basePath = saved;
    } else {
      dialog.showErrorBox('E-Code POS',
        `Ma'lumotlar papkasi topilmadi:\n${saved}\n\nDiskni (flesh/tashqi disk) ulab, dasturni qayta ishga tushiring.\n` +
        `Agar disk butunlay yo'q bo'lsa, quyidagi faylni o'chiring va qayta ishga tushiring:\n${POINTER_FILE}`);
      app.exit(1);
    }
  } else {
    // Birinchi ishga tushish yoki eski versiyadan yangilanish: avvalgi versiya ishlatgan papkani topamiz
    const legacy = ['D:\\ECodePOS_Data', 'C:\\ECodePOS_Data'].find(p => fs.existsSync(p));
    if (legacy) basePath = legacy;
    try { fs.writeFileSync(POINTER_FILE, JSON.stringify({ path: basePath })); } catch (e) {}
  }
} catch (e) {
  // Xatolik bo'lsa dastur qulamasligi uchun standart 'userData' (AppData/Roaming) da qolaveradi.
}

// IndexedDB quota xatosini hal qilish uchun xavfsiz papkaga o'rnatamiz
app.setPath('userData', basePath);

// Bir vaqtda faqat bitta nusxa: ikkinchi nusxa band mahalliy bazani (IndexedDB) ocha olmaydi va kirishda
// "Internal error." chiqadi. Qayta ochilganda mavjud oyna oldinga chiqariladi
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

const store = new Store({ cwd: basePath });

let mainWindow;

// ── Tokenlarni shifrlash (Windows DPAPI orqali; foydalanuvchi profilidan tashqarida o'qib bo'lmaydi) ──
function _encrypt(text) {
  try {
    return (typeof text === 'string' && text && safeStorage.isEncryptionAvailable())
      ? 'enc1:' + safeStorage.encryptString(text).toString('base64') : text;
  } catch (e) { return text; }
}
function _decrypt(text) {
  try {
    return (typeof text === 'string' && text.startsWith('enc1:'))
      ? safeStorage.decryptString(Buffer.from(text.slice(5), 'base64')) : text;
  } catch (e) { return ''; }
}
ipcMain.on('secure:encrypt', (e, text) => { e.returnValue = _encrypt(text); });
ipcMain.on('secure:decrypt', (e, text) => { e.returnValue = _decrypt(text); });

// ── Server so'rovlari asosiy jarayondan o'tadi (renderer to'g'ridan-to'g'ri tarmoqqa chiqmaydi) ──
ipcMain.handle('net:fetch', async (_e, url, opts) => {
  opts = opts || {};
  let u;
  try { u = new URL(String(url)); } catch (e) { return { error: 'network', message: "Noto'g'ri manzil" }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { error: 'network', message: "Noto'g'ri protokol" };
  const method = String(opts.method || 'GET').toUpperCase();
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return { error: 'network', message: "Noto'g'ri metod" };
  const headers = {};
  for (const [k, v] of Object.entries(opts.headers || {})) if (typeof v === 'string' && v !== '') headers[k] = v;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.min(Math.max(Number(opts.timeout) || 30000, 1000), 120000));
  try {
    const res = await fetch(u.toString(), { method, headers, body: typeof opts.body === 'string' ? opts.body : undefined, signal: ctrl.signal });
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch (e) {}
    return { ok: res.ok, status: res.status, url: res.url, json };
  } catch (e) {
    return { error: e.name === 'AbortError' ? 'timeout' : 'network', message: e.message };
  } finally { clearTimeout(timer); }
});

// ── Tovar rasmi (savatdagi yumaloq rasm): asosiy jarayon yuklaydi, 96 px ga kichraytiradi va diskda keshlaydi ──
// Renderer tarmoqqa chiqmaydi (CSP: img-src 'self' data:) — rasm data: URL bo'lib qaytadi; internetsiz ham keshdan.
const _thumbMem = new Map();      // url -> data URL | '' (yuklab bo'lmadi)
const _thumbBusy = new Map();     // url -> Promise
const THUMB_PX = 96;
const THUMB_MAX_BYTES = 8 * 1024 * 1024;
function _thumbFile(url) {
  const h = require('crypto').createHash('sha1').update(url).digest('hex');
  return path.join(basePath, 'img-cache', h + '.png');
}
async function _makeThumb(url) {
  const file = _thumbFile(url);
  try { return 'data:image/png;base64,' + fs.readFileSync(file).toString('base64'); } catch (e) { /* keshda yo'q */ }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok || !/^image\//i.test(res.headers.get('content-type') || 'image/')) return '';
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > THUMB_MAX_BYTES) return '';
    let img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) return '';      // nativeImage o'qiy olmaydigan format (masalan webp) — bosh harflar qoladi
    const { width, height } = img.getSize();
    const k = THUMB_PX / Math.max(1, Math.min(width, height));
    if (k < 1) img = img.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: 'good' });
    const png = img.toPNG();
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, png); } catch (e) { /* kesh ixtiyoriy */ }
    return 'data:image/png;base64,' + png.toString('base64');
  } catch (e) {
    return null;                       // tarmoq xatosi — keyinroq qayta urinish mumkin (eslab qolinmaydi)
  } finally { clearTimeout(timer); }
}
ipcMain.handle('img:thumb', async (_e, url) => {
  let u;
  try { u = new URL(String(url)); } catch (e) { return ''; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  const key = u.toString();
  if (_thumbMem.has(key)) return _thumbMem.get(key);
  if (!_thumbBusy.has(key)) {
    _thumbBusy.set(key, _makeThumb(key).then((r) => {
      if (r !== null) _thumbMem.set(key, r);
      _thumbBusy.delete(key);
      return r || '';
    }));
  }
  return _thumbBusy.get(key);
});

// ── Avtomatik yangilanish (ixtiyoriy: Sozlamalar -> Yangilanish da server manzili kiritilganda) ──
// Do'kon kassasi umumiy kanaldan yangilanadi. Avval dorixona kodidan ko'chganda dorixona kanaliga qarab qolgan edi
// (do'kon yangilanishlarini ko'rmasdi) — saqlangan dorixona manzili ham umumiy kanalga almashtiriladi.
const DEFAULT_UPDATE_URL = 'https://savdo.e-code.uz/pos-updates/';
const OTHER_UPDATE_URL = 'https://savdo.e-code.uz/pos-updates/dorixona/';
const OWN_ARTIFACT_RE = /E-Code-POS-Dokon-Setup-/i;   // faqat do'kon o'rnatuvchisi qabul qilinadi
let _autoUpdater = null;
try { _autoUpdater = require('electron-updater').autoUpdater; } catch (e) {}
let _updateState = { status: 'idle', version: null, percent: 0, error: null };
let _updaterReady = false;
function _pushUpdate(patch) {
  _updateState = { ..._updateState, ...patch };
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update:state', _updateState);
}
function _setupUpdater() {
  let url = String(store.get('updateUrl') || DEFAULT_UPDATE_URL).trim();
  // Boshqa ilova (do'kon / dorixona) kanali saqlangan bo'lsa — o'z kanaliga almashtiriladi
  if (url.replace(/\/+$/, '') === OTHER_UPDATE_URL.replace(/\/+$/, '')) url = DEFAULT_UPDATE_URL;
  if (!_autoUpdater || !url || !app.isPackaged) return false;
  try {
    if (!_updaterReady) {
      // Avval fayl nomi tekshiriladi, keyin yuklanadi: ikkala ilova bir xil appId da — boshqa ilovaning
      // o'rnatuvchisi bu dasturni almashtirib yubormasin (masalan do'kon kassasi dorixonaga aylanmasin)
      _autoUpdater.autoDownload = false;
      _autoUpdater.autoInstallOnAppQuit = true;
      _autoUpdater.on('checking-for-update', () => _pushUpdate({ status: 'checking', error: null }));
      _autoUpdater.on('update-available', (i) => {
        const names = [i && i.path, ...((i && i.files) || []).map((f) => f && f.url)].filter(Boolean).map(String);
        if (!names.length || !names.every((n) => OWN_ARTIFACT_RE.test(n))) {
          _pushUpdate({ status: 'latest', current: app.getVersion(), skipped: i && i.version });
          return;
        }
        _pushUpdate({ status: 'downloading', version: i.version, percent: 0 });
        _autoUpdater.downloadUpdate().catch((err) => _pushUpdate({ status: 'error', error: (err && err.message) || String(err) }));
      });
      _autoUpdater.on('update-not-available', () => _pushUpdate({ status: 'latest', current: app.getVersion() }));
      _autoUpdater.on('download-progress', (pr) => _pushUpdate({ status: 'downloading', percent: Math.round(pr.percent || 0) }));
      _autoUpdater.on('update-downloaded', (i) => _pushUpdate({ status: 'ready', version: i.version, percent: 100 }));
      _autoUpdater.on('error', (err) => _pushUpdate({ status: 'error', error: (err && err.message) || String(err) }));
      _updaterReady = true;
    }
    _autoUpdater.setFeedURL({ provider: 'generic', url });
    return true;
  } catch (e) { _pushUpdate({ status: 'error', error: e.message }); return false; }
}
async function _checkUpdates() {
  if (!_setupUpdater()) { _pushUpdate({ status: 'disabled' }); return _updateState; }
  try { await _autoUpdater.checkForUpdates(); } catch (e) { _pushUpdate({ status: 'error', error: e.message }); }
  return _updateState;
}
ipcMain.handle('update:check', () => _checkUpdates());
ipcMain.handle('update:state', () => _updateState);
ipcMain.handle('update:install', () => { if (_autoUpdater && _updateState.status === 'ready') { _autoUpdater.quitAndInstall(false, true); return true; } return false; });
ipcMain.handle('app:version', () => app.getVersion());

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 920,
    minHeight: 560,
    title: 'E-Code POS',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true, // tarmoq so'rovlari 'net:fetch' orqali asosiy jarayondan o'tadi
      backgroundThrottling: !process.env.ECODE_E2E,
      spellcheck: false,   // kassa maydonlarida imlo tekshiruvi kerak emas (har yozishda ishlaydi)
    },
    frame: true,
    show: false, // ready-to-show ga qadar yashirin
  });

  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow.webContents.setZoomFactor(_zoomOf(store.get('zoomFactor', 1)));
  });

  // Oyna to'liq tayyorlanganidan keyin ko'rsatish — fokus muammosini hal qiladi
  mainWindow.once('ready-to-show', () => {
    if (process.env.ECODE_E2E) return; // avtomatik sinov: oyna ko'rsatilmaydi
    mainWindow.maximize();
    mainWindow.show();
    mainWindow.focus();
  });

  // DevTools faqat F12 orqali ochiladi
  // mainWindow.webContents.openDevTools();

  mainWindow.webContents.on('did-fail-load', (e, code, desc) => {
    console.error('Page load failed:', code, desc);
  });
}

app.whenReady().then(() => {
  createWindow();
  setTimeout(() => { _checkUpdates().catch(() => {}); }, 20000);
  setInterval(() => { _checkUpdates().catch(() => {}); }, 4 * 60 * 60 * 1000);

  // Electron-store da saqlangan Hippo tokeni bo'lsa — yuklab o'rnatamiz
  const savedHippoToken = _decrypt(store.get('hippo_token'));
  if (savedHippoToken) hippo.setToken(savedHippoToken);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ── IPC: Settings ──────────────────────────────────────────────────────────
// Ekran masshtabi (Sozlamalar -> Ekran, Ctrl +/-/0): 70%-150%, saqlanadi va har ochilishda qo'llanadi
const ZOOM_MIN = 0.7, ZOOM_MAX = 1.5;
function _zoomOf(v) {
  const z = Number(v);
  return z >= ZOOM_MIN && z <= ZOOM_MAX ? Math.round(z * 100) / 100 : 1;
}
ipcMain.handle('zoom:get', () => _zoomOf(store.get('zoomFactor', 1)));
ipcMain.handle('zoom:set', (e, f) => {
  const z = _zoomOf(f);
  store.set('zoomFactor', z);
  e.sender.setZoomFactor(z);
  return z;
});

ipcMain.handle('settings:get', (_, key) => store.get(key));
ipcMain.handle('settings:set', (_, key, value) => { store.set(key, value); return true; });
ipcMain.handle('settings:getAll', () => store.store);

// ── IPC: Print ────────────────────────────────────────────────────────────
// Print navbati — bir vaqtda faqat bitta chek chiqariladi (race condition yo'q)
let _printQueue = Promise.resolve();

async function _doPrint(receiptHtml, width, printerName, cut) {
  // Har bir chek uchun noyob fayl nomi — bir vaqtda bir nechta bo'lsa ham to'qnashuv yo'q
  const tmpFile = path.join(os.tmpdir(), `epos_${Date.now()}_${Math.random().toString(36).slice(2)}.html`);
  try {
    fs.writeFileSync(tmpFile, receiptHtml, 'utf8');
    
    // Qog'oz kengligini piksellarda hisoblaymiz (layout to'g'ri o'ralishi uchun)
    const mmW = (width === '58mm') ? 58 : (width === '80mm') ? 80 : 76;
    const pxW = Math.ceil(mmW * (96 / 25.4));

    const win = new BrowserWindow({
      show: false,
      width: pxW, // Oyna kengligi qog'oz bilan bir xil, shunda tekst to'g'ri qatorga tushadi
      webPreferences: { nodeIntegration: false, contextIsolation: true },
    });
    // did-finish-load ni kutish
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Sahifa yuklanmadi (10s)')), 10000);
      win.webContents.once('dom-ready', () => { clearTimeout(t); resolve(); });
      win.webContents.once('did-fail-load',   () => { clearTimeout(t); reject(new Error('Sahifa yuklashda xato')); });
      win.loadFile(tmpFile).catch(reject);
    });
    // CSS layout render bo'lishi uchun kutish — 150ms yetarli thermal printer uchun
    await new Promise(r => setTimeout(r, 150));
    // Rasmlar (masalan fiskal QR) ko'pi bilan 3 soniya kutiladi; internet yo'q bo'lsa QR siz chop etiladi
    try {
      await win.webContents.executeJavaScript(
        "Promise.race([Promise.all(Array.from(document.images).map(function(i){return i.complete?1:new Promise(function(r){i.onload=i.onerror=r;});})), new Promise(function(r){setTimeout(r,3000);})])"
      );
    } catch (e) {}

    // Sahifa balandligi = chek balandligi (+8 mm): "sahifa oxirida kesish" sozlamali drayverlar chek tugashi
    // bilan kesadi (avval 3.2 m sahifa edi — ba'zi printerlar umuman kesmasdi). Windows DEVMODE 16-bit:
    // 3276 mm dan oshsa chop etilmaydi, shuning uchun eng ko'pi 3200 mm.
    let mmH = 3200;
    try {
      const px = await win.webContents.executeJavaScript(
        'Math.max(document.body ? document.body.scrollHeight : 0, document.documentElement.scrollHeight)');
      if (px > 0) mmH = Math.min(3200, Math.max(60, Math.ceil(px * 25.4 / 96) + 8));
    } catch (e) {}
    const opts = {
      silent: true,
      printBackground: true,
      pageSize: { width: mmW * 1000, height: mmH * 1000 },
      margins: { marginType: 'none' },
    };
    if (printerName) opts.deviceName = printerName;

    const result = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (!win.isDestroyed()) win.destroy();
        resolve({ success: false, failureReason: 'Timeout — printer javob bermadi (20s)' });
      }, 20000);
      win.webContents.print(opts, (success, failureReason) => {
        clearTimeout(timer);
        // Print job spoolga to'liq o'tishi uchun 1 soniya kutib, keyin oynani yopamiz
        setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, 1000);
        resolve({ success, failureReason: failureReason || null });
      });
    });
    if (result.success && cut) {
      // Drayveri o'zi kesmaydigan printer: chekdan keyin ESC/POS kesish (xato bo'lsa chek baribir chiqqan)
      let name = printerName;
      if (!name && mainWindow && !mainWindow.isDestroyed()) {
        try { name = ((await mainWindow.webContents.getPrintersAsync()).find(p => p.isDefault) || {}).name; } catch (e) {}
      }
      const c = await rawcut.sendCut(name);
      if (!c.success) console.warn('[print] kesish buyrug\'i yuborilmadi:', c.error);
      result.cut = c.success;
    }
    return result;
  } catch (e) {
    return { success: false, error: e.message };
  } finally {
    // Printer hali faylni o'qiyotgan bo'lishi mumkin — 3 soniyadan keyin o'chiramiz
    setTimeout(() => { try { fs.unlinkSync(tmpFile); } catch {} }, 3000);
  }
}

ipcMain.handle('print:receipt', (_, receiptHtml, width, printerName, cut) => {
  // Navbatga qo'shamiz — oldingi chek to'liq tugaguncha keyingisi kutadi
  const job = _printQueue.then(() => _doPrint(receiptHtml, width, printerName, !!cut));
  _printQueue = job.catch(() => {}); // Xatoda ham navbat davom etsin
  return job;
});

// ── Fiskal PDF chekni chop etish ───────────────────────────────────────────
// Hippo dan kelgan base64 PDF ni dekod qilib vaqtincha faylga yozib, chop etadi.
ipcMain.handle('print:fiscalPdf', (_, base64Pdf, printerName) => {
  const job = _printQueue.then(async () => {
    const tmpFile = path.join(os.tmpdir(), `epos_fiscal_${Date.now()}.pdf`);
    try {
      const pdfBuf = Buffer.from(base64Pdf, 'base64');
      fs.writeFileSync(tmpFile, pdfBuf);

      const win = new BrowserWindow({
        show: false,
        width: 400,
        webPreferences: { nodeIntegration: false, contextIsolation: true, plugins: true },
      });

      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('PDF yuklanmadi (10s)')), 10000);
        win.webContents.once('did-finish-load', () => { clearTimeout(t); resolve(); });
        win.webContents.once('did-fail-load',   () => { clearTimeout(t); reject(new Error('PDF yuklashda xato')); });
        win.loadURL('file://' + tmpFile).catch(reject);
      });

      await new Promise(r => setTimeout(r, 800));

      const opts = { silent: true, printBackground: true, margins: { marginType: 'none' } };
      if (printerName) opts.deviceName = printerName;

      const result = await new Promise(resolve => {
        const timer = setTimeout(() => {
          if (!win.isDestroyed()) win.destroy();
          resolve({ success: false, failureReason: 'Timeout (20s)' });
        }, 20000);
        win.webContents.print(opts, (success, failureReason) => {
          clearTimeout(timer);
          setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, 1000);
          resolve({ success, failureReason: failureReason || null });
        });
      });
      return result;
    } catch (e) {
      return { success: false, error: e.message };
    } finally {
      setTimeout(() => { try { fs.unlinkSync(tmpFile); } catch {} }, 4000);
    }
  });
  _printQueue = job.catch(() => {});
  return job;
});

// Printerlar ro'yxatini olish
ipcMain.handle('print:getPrinters', async () => {
  try {
    const printers = await mainWindow.webContents.getPrintersAsync();
    return printers;
  } catch (e) {
    return [];
  }
});

// ── IPC: Hippo Communicator ────────────────────────────────────────────────
// Har bir handler xatolikni ushlaydi va { ok: false, error: msg } formatida qaytaradi,
// bu renderer da try/catch bilan ishlashni osonlashtiradi.

function _hippoWrap(fn) {
  return async (_event, ...args) => {
    try {
      const result = await fn(...args);
      return { ok: true, data: result };
    } catch (e) {
      return { ok: false, error: e.message || 'Hippo: Noma\'lum xatolik', status: e.status };
    }
  };
}

// Universal Communicator: POST /uzpos (faqat ruxsat etilgan metodlar) va UI-API (versiya, tashkilot)
ipcMain.handle('uzpos:call', _hippoWrap((method, body, timeoutMs) => uzpos.call(method, body, timeoutMs)));
ipcMain.handle('uzpos:ui',   _hippoWrap((path) => uzpos.ui(path)));
ipcMain.handle('hippo:health',          _hippoWrap(() => hippo.health()));
ipcMain.handle('hippo:listDevices',     _hippoWrap(() => hippo.listDevices()));
ipcMain.handle('hippo:getFactoryId',    _hippoWrap(() => hippo.getFactoryId()));
ipcMain.handle('hippo:deviceInfo',      _hippoWrap((fId) => hippo.deviceInfo(fId)));
ipcMain.handle('hippo:syncDevice',      _hippoWrap((fId) => hippo.syncDevice(fId)));
ipcMain.handle('hippo:getLicense',      _hippoWrap(() => hippo.getLicenseStatus()));
ipcMain.handle('hippo:requestLicense',  _hippoWrap((phone, orgName) => hippo.requestLicense(phone, orgName)));
ipcMain.handle('hippo:activateLicense', _hippoWrap((token) => hippo.activateLicense(token)));
ipcMain.handle('hippo:openShift',       _hippoWrap((fId) => hippo.openShift(fId)));
ipcMain.handle('hippo:closeShift',      _hippoWrap((fId) => hippo.closeShift(fId)));
ipcMain.handle('hippo:getZReport',      _hippoWrap((fId, idx) => hippo.getZReport(fId, idx)));
ipcMain.handle('hippo:fiscalize',       _hippoWrap((fId, receipt, items) => hippo.registerReceipt(fId, receipt, items)));
ipcMain.handle('hippo:printReceipt',    _hippoWrap((fId, txId) => hippo.printReceipt(fId, txId)));

ipcMain.handle('hippo:syncReceipts',    _hippoWrap((fId, count) => hippo.syncReceipts(fId, count)));
ipcMain.handle('hippo:syncZReports',    _hippoWrap((fId, count) => hippo.syncZReports(fId, count)));
ipcMain.handle('hippo:getSettings',     _hippoWrap(() => hippo.getSettings()));

// ── IPC: Hippo Token ──────────────────────────────────────────────────────
// Renderer dan tokenni o'rnatish (login yoki settings dan)
ipcMain.handle('hippo:setToken', (_, token) => {
  hippo.setToken(token);
  // electron-store ga saqlaymiz (dastur qayta ishga tushganda ham tiklanadi)
  if (token) store.set('hippo_token', _encrypt(token));
  else       store.delete('hippo_token');
  return { ok: true };
});

ipcMain.handle('hippo:getToken', () => {
  return { ok: true, data: hippo.getToken() };
});
