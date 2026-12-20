// ── API wrapper (renderer process) ─────────────────────────────────────────
const API = (() => {
  function baseUrl() { return DB.get('apiUrl') || 'https://savdo.e-code.uz/api'; }
  function token()   { return DB.get('accessToken') || ''; }

  const TIMEOUT_MS = 30000;
  const RETRYABLE_STATUS = [408, 429, 502, 503, 504];
  const NO_REFRESH_PATHS = ['/auth/login', '/auth/login-verify', '/auth/select-company', '/auth/refresh'];

  // Tarmoq xatolari: err.network = true (server javob bermadi / internet yo'q)
  // Haqiqiy server holati (navigator.onLine ga ishonib bo'lmaydi): so'rov natijasiga qarab yon paneldagi belgi yangilanadi
  let _lastMark = null;
  function _mark(ok) {
    if (_lastMark === ok) return;
    _lastMark = ok;
    try { if (typeof App !== 'undefined' && App.updateOnlineStatus) App.updateOnlineStatus(ok); } catch {}
  }

  function netErr(msg) {
    _mark(false);
    const err = new Error(msg);
    err.network = true;
    err.retryable = true;
    return err;
  }

  // Ilovada so'rovlar Electron asosiy jarayoni orqali yuboriladi (webSecurity yoqilgan, renderer tarmoqqa chiqmaydi).
  // window.__mockFetch — faqat avtomatik sinovlar uchun: to'g'ridan-to'g'ri (soxta) fetch ishlatiladi.
  async function fetchT(url, opts, ms = TIMEOUT_MS) {
    const w = (typeof window !== 'undefined') ? window : {};
    const bridge = !w.__mockFetch && w.electron && w.electron.net;
    if (!bridge) return fetchDirect(url, opts, ms);
    let r;
    try {
      r = await Promise.race([
        bridge.fetch(String(url), { method: opts.method, headers: opts.headers, body: opts.body, timeout: ms }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms + 3000)),
      ]);
    } catch (e) {
      throw netErr(e.message === 'timeout' ? 'Server javob bermadi (vaqt tugadi)' : 'Server bilan ulanish uzildi. Internetni tekshiring.');
    }
    if (!r || r.error) throw netErr(r && r.error === 'timeout' ? 'Server javob bermadi (vaqt tugadi)' : 'Server bilan ulanish uzildi. Internetni tekshiring.');
    _mark(true);
    return { ok: r.ok, status: r.status, url: r.url, json: async () => (r.json == null ? {} : r.json) };
  }

  async function fetchDirect(url, opts, ms = TIMEOUT_MS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const res = await fetch(url, { ...opts, signal: ctrl.signal });
      _mark(true);
      return res;
    } catch (e) {
      _mark(false);
      const err = new Error(e.name === 'AbortError'
        ? 'Server javob bermadi (vaqt tugadi)'
        : 'Server bilan ulanish uzildi. Internetni tekshiring.');
      err.network = true;
      err.retryable = true;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  function errorMessage(json, status) {
    if (json && json.detail) {
      if (typeof json.detail === 'string') return json.detail;
      // FastAPI validation errors: [{loc, msg, type}, ...]
      if (Array.isArray(json.detail)) return json.detail.map(d => d.msg || JSON.stringify(d)).join('; ');
      // Dorixona (retsept va h.k.): detail — obyekt {code, message, products}
      if (json.detail.message) return String(json.detail.message);
      return JSON.stringify(json.detail);
    }
    if (json && json.message) return json.message;
    return `HTTP ${status}`;
  }

  // Kassa filiali (X-Branch-Id) = ombor filiali: so'rovda ombor bo'lsa o'shaniki (oflayn navbatdagi sotuv),
  // aks holda tanlangan ombor. Sotuvlar tarixi, hisobot, smena va qoldiq boshqa filial bilan aralashmaydi.
  // Omborlar ro'yxati, kirish va filial so'rovlari sarlavhasiz (barcha ruxsat etilgan omborlar ko'rinsin).
  function kassaBranchId(body) {
    try {
      if (typeof DB === 'undefined') return null;
      const wid = (body && body.warehouse_id) || DB.get('warehouseId');
      const wh = (DB.get('warehouses', []) || []).find(w => String(w.id) === String(wid));
      return wh && wh.branch_id ? wh.branch_id : null;
    } catch (_) { return null; }
  }

  function branchHeader(path, body) {
    if (/^\/(auth|warehouses|branches)(\/|$|\?)/.test(path)) return {};
    const bid = kassaBranchId(body);
    return bid ? { 'X-Branch-Id': String(bid) } : {};
  }

  // Hisobot endpointlari (finance/*) X-Branch-Id ni emas, branch_id parametrini oladi: kassa hisobotida
  // tushum, foyda va qarzdorlar faqat shu kassa filiali bo'yicha (boshqa filial tushumi qo'shilmaydi)
  const withBranch = (p) => { const bid = kassaBranchId(); return bid ? { branch_id: bid, ...(p || {}) } : (p || {}); };

  async function reqOnce(method, path, body, params, headers) {
    const url = new URL(baseUrl() + path);
    if (params) Object.entries(params).forEach(([k, v]) => { if (v != null && v !== '') url.searchParams.set(k, v); });
    const opts = {
      method,
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token()}`, ...branchHeader(path, body), ...(headers || {}) },
    };
    if (body) opts.body = JSON.stringify(body);
    const res = await fetchT(url.toString(), opts);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error('[API ERROR]', res.status, res.url, json);
      const err = new Error(errorMessage(json, res.status));
      err.status = res.status;
      err.retryable = RETRYABLE_STATUS.includes(res.status);
      err.detail = json ? json.detail : undefined;   // obyekt bo'lsa (retsept xatosi) yo'qolmasin
      throw err;
    }
    return json;
  }

  // Access token muddati tugaganda refresh token bilan yangilash (bir vaqtda bitta so'rov)
  let _refreshing = null;
  function tryRefresh() {
    if (_refreshing) return _refreshing;
    const rt = DB.get('refreshToken');
    if (!rt) return Promise.resolve(false);
    const p = (async () => {
      try {
        const r = await reqOnce('POST', '/auth/refresh', { refresh_token: rt }, null, { 'Authorization': '' });
        if (r && r.access_token) {
          DB.set('accessToken', r.access_token);
          if (r.refresh_token) DB.set('refreshToken', r.refresh_token);
          return true;
        }
      } catch {}
      return false;
    })();
    _refreshing = p;
    p.finally(() => { _refreshing = null; });
    return p;
  }

  async function req(method, path, body = null, params = null, headers = null) {
    try {
      return await reqOnce(method, path, body, params, headers);
    } catch (e) {
      if (e.status === 401 && !NO_REFRESH_PATHS.includes(path)) {
        if (await tryRefresh()) return reqOnce(method, path, body, params, headers);
        e.authExpired = true;
      }
      throw e;
    }
  }

  return {
    auth: {
      login: async (phone, password) => {
        const url = new URL(baseUrl() + '/auth/login');
        
        const res = await fetchT(url.toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, password })
        }, 10000);

        const json = await res.json().catch(() => ({}));
        
        if (!res.ok) {
          let errStr = 'Login xatosi';
          if (json.detail) {
            if (typeof json.detail === 'string') errStr = json.detail;
            else if (Array.isArray(json.detail)) errStr = json.detail.map(d => d.msg).join(', ');
          } else {
            errStr = `Tizimga kirishda xato: HTTP ${res.status}`;
          }
          const err = new Error(errStr);
          err.status = res.status;
          throw err;
        }

        return json;
      },
      me:           ()                  => req('GET',  '/auth/me'),
      refresh:      (rt)                 => req('POST', '/auth/refresh', { refresh_token: rt }),
      loginVerify:  (phone, otp, otp_session) => req('POST', '/auth/login-verify', { phone, otp, otp_session }),
      selectCompany:(temp_token, company_id)  => req('POST', '/auth/select-company', { temp_token, company_id }),
    },
    products: {
      posList: (search, wid, limit, page, offset) => {
        const lim = limit || 1000;
        const skip = offset != null ? (offset || undefined) : (page > 1 ? (page - 1) * lim : undefined);
        return req('GET', '/products/pos-list', null, { search: search || undefined, warehouse_id: wid, limit: lim, skip });
      },
      barcode: (bc, wid)     => req('GET', `/products/barcode/${bc}`, null, { warehouse_id: wid }),
      // own=1: filialda "Faqat shu filial tovarlari" yoqilgan bo'lsa boshqa filial tovarlari kelmaydi
      list:    (p)           => req('GET', '/products', null, { own: 1, ...(p || {}) }),
      create:  (b)           => req('POST', '/products', b),
      update:  (id, b)       => req('PUT',  `/products/${id}`, b),
      // Dorixona: qadoq birliklari, "2 quti 5 dona" qoldiq, retsept, modda va muddat maydonlari bilan
      pharmaList: (wid, limit, skip) => req('GET', '/products/pos-list', null, { warehouse_id: wid, limit, skip: skip || undefined }),
      analogs: (id)          => req('GET', `/products/${id}/analogs`, null, { limit: 20 }),
    },
    categories: {
      all:  ()  => req('GET', '/categories/all'),
      list: (p) => req('GET', '/categories', null, p), // fallback uchun
    },
    sales: {
      create:  (b, idemKey) => req('POST', '/sales', b, null, idemKey ? { 'Idempotency-Key': idemKey } : null),
      list:    (p)    => req('GET',  '/sales', null, p),
      get:     (id)   => req('GET',  `/sales/${id}`),
      receipt: (id)   => req('GET',  `/sales/${id}/receipt`),
      update:  (id,b) => req('PUT',  `/sales/${id}`, b),
      refund:  (id,b) => req('POST', `/sales/${id}/refund`, b),
      // Sotuvdan qisman qaytarish: items[{sale_item_id, quantity (asosiy birlikda), lot_number?, expiry_date?, marking_codes?}]
      returnItems: (id, b, idemKey) => req('POST', `/sales/${id}/return-items`, b, null, idemKey ? { 'Idempotency-Key': idemKey } : null),
      return:  (b)    => req('POST', '/sales/return', b),
      del:     (id)   => req('DELETE', `/sales/${id}`),
      // Fiskal chek ma'lumotini sotuvga yozish (faqat fiskal maydonlar yangilanadi; boshqa qiymat bilan takror -> 409)
      fiscal:  (id, b) => req('PATCH', `/sales/${id}/fiscal`, b),
    },
    users: {
      list: () => req('GET', '/users/'),
    },
    shifts: {
      current: ()  => req('GET',  '/shifts/current'),
      open:    (b) => req('POST', '/shifts/open', b),
      close:   (b) => req('POST', '/shifts/close', b),
    },
    customers: {
      // Qidiruvsiz ro'yxat (Mijozlar bo'limi, kesh) — shu kassa filiali mijozlari; ism/telefon qidiruvi butun korxona
      list:     (p)    => req('GET',  '/customers', null, (p && p.search) ? p : withBranch(p)),
      create:   (b)    => req('POST', '/customers', b),
      stats:    (id)   => req('GET',  `/customers/${id}/stats`),
      cashback: (id)   => req('GET',  `/customers/${id}/cashback`),
      payDebt:  (id,b) => req('POST', `/customers/${id}/pay-debt`, b),
      history:  (id)   => req('GET',  `/customers/${id}/history`),
    },
    finance: {
      cashBalance:    (p) => req('GET', '/finance/cash-balance', null, withBranch(p)),
      profitLoss:     (p) => req('GET', '/finance/profit-loss', null, withBranch(p)),
      customerDebts:  ()  => req('GET', '/finance/customer-debts', null, withBranch()),
    },
    currencies: {
      active: () => req('GET', '/currencies/active'),
    },
    warehouses: {
      list: () => req('GET', '/warehouses'),
    },
    mxik: {
      byBarcode: (bc) => req('GET', `/mxik/barcode/${encodeURIComponent(bc)}`),
    },
    settings: {
      receiptTemplates: () => req('GET', '/companies/me/receipt_templates'),
      saveReceiptTemplates: (b) => req('PUT', '/companies/me/receipt_templates', b),
      branchReceiptTemplates: (id) => req('GET', `/branches/${id}/receipt_templates`),
    },
    companies: {
      // Korxonada yoqilgan modullar (dorixona va h.k.) va dorixona sozlamalari
      features: () => req('GET', '/companies/me/features'),
    },
    inventory: {
      stock: (p) => req('GET', '/inventory/stock', null, p),
      lowStockCount: () => req('GET', '/inventory/low-stock-count'),
    },
  };
})();
