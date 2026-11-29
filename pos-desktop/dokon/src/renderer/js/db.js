// ── Local storage & IndexedDB wrapper (renderer) ───────────────────────────────────────
const DB = (() => {
  // Joriy kompaniya ID si — login bo'lganda o'rnatiladi
  let _companyId = null;

  // Bu kalitlar global (kompaniyaga bog'liq emas)
  const GLOBAL_KEYS = new Set([
    'accessToken', 'refreshToken', 'apiUrl', 'user', 'currentCompanyId'
  ]);

  // Kompaniyaga bog'liq kalitlarga prefiks qo'shish
  function scopedKey(k) {
    if (GLOBAL_KEYS.has(k) || !_companyId) return k;
    return `c${_companyId}_${k}`;
  }

  // Kompaniya o'rnatish — login yoki boot da chaqiriladi
  function setCompany(id) {
    if (!id) return;
    const prev = _companyId;
    _companyId = String(id);
    localStorage.setItem('currentCompanyId', _companyId);

    // Kompaniya o'zgarganda IndexedDB ni qayta ochamiz
    if (prev !== _companyId) {
      _dbSuffix = '';
      if (idbInstance) { idbInstance.close(); idbInstance = null; }
    }
  }

  // Boot da saqlangan company ID ni tiklash
  function restoreCompany() {
    const saved = localStorage.getItem('currentCompanyId');
    if (saved) _companyId = saved;
  }

  // --- Tokenlar qurilmada shifrlangan holda saqlanadi (Electron safeStorage / Windows DPAPI) ---
  const SECURE_KEYS = new Set(['accessToken', 'refreshToken', 'hippo_token']);
  function secureEnc(v) {
    try { const s = window.electron && window.electron.secure; return (s && typeof v === 'string' && v) ? s.encrypt(v) : v; } catch { return v; }
  }
  function secureDec(v) {
    try { const s = window.electron && window.electron.secure; return (s && typeof v === 'string' && v.startsWith('enc1:')) ? s.decrypt(v) : v; } catch { return ''; }
  }

  // --- LocalStorage ---
  const lsGet    = (k, def = null) => {
    try {
      const v = localStorage.getItem(scopedKey(k));
      if (v == null) return def;
      const parsed = JSON.parse(v);
      return SECURE_KEYS.has(k) ? secureDec(parsed) : parsed;
    } catch { return def; }
  };
  const lsSet    = (k, v) => { try { localStorage.setItem(scopedKey(k), JSON.stringify(SECURE_KEYS.has(k) ? secureEnc(v) : v)); } catch {} };
  const lsRemove = (k)    => { try { localStorage.removeItem(scopedKey(k)); } catch {} };

  // Faqat joriy kompaniyaning ma'lumotlarini tozalash
  const lsClear = () => {
    if (_companyId) {
      const prefix = `c${_companyId}_`;
      Object.keys(localStorage)
        .filter(k => k.startsWith(prefix))
        .forEach(k => localStorage.removeItem(k));
    } else {
      // Kompaniya tanlanmagan — faqat global bo'lmagan kalitlarni tozalaymiz
      Object.keys(localStorage)
        .filter(k => !GLOBAL_KEYS.has(k))
        .forEach(k => localStorage.removeItem(k));
    }
  };

  // --- IndexedDB (Kompaniyaga bog'liq alohida bazalar) ---
  const DB_VERSION = 3;
  let idbInstance = null;
  // Asosiy baza ochilmasa (buzilgan) — uni O'CHIRMAYMIZ (yuborilmagan cheklar bo'lishi mumkin), zaxira nomda ochamiz
  let _dbSuffix = '';

  function getDbName() {
    const base = _companyId ? `ECodePOS_${_companyId}` : 'ECodePOS_OfflineDB';
    return base + _dbSuffix;
  }

  function _openOnce(dbName) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('products'))    db.createObjectStore('products',    { keyPath: 'id' });
        if (!db.objectStoreNames.contains('categories'))  db.createObjectStore('categories',  { keyPath: 'id' });
        if (!db.objectStoreNames.contains('customers'))   db.createObjectStore('customers',   { keyPath: 'id' });
        if (!db.objectStoreNames.contains('offline_sales')) db.createObjectStore('offline_sales', { keyPath: 'local_id', autoIncrement: true });
        if (!db.objectStoreNames.contains('sales_cache'))      db.createObjectStore('sales_cache',      { keyPath: 'id' });
        if (!db.objectStoreNames.contains('offline_customers')) db.createObjectStore('offline_customers', { keyPath: 'local_id', autoIncrement: true });
      };
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror   = (e) => reject(e.target.error || new Error('IndexedDB ochilmadi'));
      req.onblocked = () => reject(new Error('IndexedDB bloklangan'));
    });
  }

  async function initDB() {
    // Agar allaqachon ochilgan bo'lsa va kompaniya o'zgarmagan bo'lsa — qayta ochmaydi
    if (idbInstance && idbInstance.name === getDbName()) return;

    let lastErr;
    for (let attempt = 0; attempt < 2; attempt++) {
      try { idbInstance = await _openOnce(getDbName()); return; }
      catch (e) { lastErr = e; await new Promise(r => setTimeout(r, 300)); }
    }
    console.warn('IndexedDB ochilmadi, zaxira bazada ishlaymiz:', lastErr);
    _dbSuffix = '_r1';
    idbInstance = await _openOnce(getDbName());
    if (typeof Toast !== 'undefined') Toast.warning('Mahalliy baza buzilgan — yangi bazada ishlanmoqda. Yordam uchun murojaat qiling.');
  }

  function idbOp(storeName, mode, callback) {
    return new Promise((resolve, reject) => {
      if (!idbInstance) return reject(new Error('IndexedDB ishga tushmagan'));
      let tx;
      try { tx = idbInstance.transaction(storeName, mode); } catch (e) { return reject(e); }
      const store = tx.objectStore(storeName);
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onerror    = (e) => reject(e.target.error);
      tx.onabort    = () => reject(tx.error || new Error('IndexedDB tranzaksiyasi bekor qilindi (joy yetmasligi mumkin)'));
      callback(store, (res) => { result = res; });
    });
  }

  // clear + put bitta tranzaksiyada: dastur o'rtada yopilsa ham eski ma'lumot saqlanadi
  function idbReplaceAll(storeName, items) {
    return idbOp(storeName, 'readwrite', (store, setRes) => {
      store.clear();
      items.forEach(item => store.put(item));
      setRes(true);
    });
  }

  function idbGetAll(storeName) {
    return idbOp(storeName, 'readonly', (store, setRes) => {
      const req = store.getAll();
      req.onsuccess = () => setRes(req.result);
    });
  }

  function idbPutMany(storeName, items) {
    return idbOp(storeName, 'readwrite', (store, setRes) => {
      items.forEach(item => store.put(item));
      setRes(true);
    });
  }

  function idbPut(storeName, item) {
    return idbOp(storeName, 'readwrite', (store, setRes) => {
      const req = store.put(item);
      req.onsuccess = () => setRes(req.result);
    });
  }

  function idbGet(storeName, key) {
    return idbOp(storeName, 'readonly', (store, setRes) => {
      const req = store.get(key);
      req.onsuccess = () => setRes(req.result);
    });
  }

  function idbDelete(storeName, key) {
    return idbOp(storeName, 'readwrite', (store, setRes) => {
      store.delete(key);
      setRes(true);
    });
  }

  function idbClear(storeName) {
    return idbOp(storeName, 'readwrite', (store, setRes) => {
      store.clear();
      setRes(true);
    });
  }

  // Boot da company ni tiklash
  restoreCompany();

  return {
    get: lsGet, set: lsSet, remove: lsRemove, clear: lsClear,
    setCompany, restoreCompany,
    initDB, idbGetAll, idbGet, idbPutMany, idbPut, idbDelete, idbClear, idbReplaceAll, enc: secureEnc, dec: secureDec
  };
})();
