// ── Sync Engine (Offline-First) ───────────────────────────────────────────
const Sync = (() => {
  let isSyncing = false;
  let syncInterval = null;
  let _listenersBound = false;
  let _sessionWarned = false;
  let _shiftWarned = false;

  async function start() {
    _sessionWarned = false;
    // Background sync loop (har 30 soniyada)
    if (syncInterval) clearInterval(syncInterval);
    syncInterval = setInterval(() => {
      if (!isSyncing && navigator.onLine) {
        uploadSales();
      }
    }, 30000);

    // Tarmoq o'zgarishini kuzatish (faqat bir marta bog'laymiz — qayta login da takrorlanmasin)
    if (!_listenersBound) {
      _listenersBound = true;
      window.addEventListener('online', () => {
        App.updateOnlineStatus(true);
        if (syncInterval) uploadSales();
      });
      window.addEventListener('offline', () => {
        App.updateOnlineStatus(false);
      });
    }

    // Initial sync
    await uploadSales();
  }

  function stop() {
    if (syncInterval) { clearInterval(syncInterval); syncInterval = null; }
    isSyncing = false;
  }

  function setStatus(text, color) {
    const el = document.getElementById('sync-status-text');
    if (el) {
      el.textContent = text;
      el.style.color = color;
    }
  }

  // Har qanday API javob formatidan array ajratib olish
  function extractArray(resp) {
    if (Array.isArray(resp)) return resp;
    if (!resp || typeof resp !== 'object') return null;
    for (const key of ['items', 'results', 'data', 'products', 'list', 'rows', 'records', 'objects']) {
      if (Array.isArray(resp[key])) return resp[key];
    }
    // Oxirgi chora: birinchi array qiymatni olish
    return Object.values(resp).find(v => Array.isArray(v)) || null;
  }


  // ── Mahsulot maydon nomlarini standartlashtirish ─────────────────────────
  function normalizeProduct(p) {
    // Qoldiq (stock)
    if (p.stock === undefined || p.stock === null)
      p.stock = p.stock_quantity ?? p.quantity ?? p.remaining_quantity ?? p.current_stock ?? p.balance ?? 0;
    // Narxlar
    if (p.sale_price === undefined || p.sale_price === null)
      p.sale_price = p.retail_price ?? p.price ?? p.chakana_price ?? 0;
    if (p.wholesale_price === undefined || p.wholesale_price === null)
      p.wholesale_price = p.opt_price ?? p.bulk_price ?? p.wholesale ?? 0;
    // Server Decimal ni satr qilib beradi ("53.000"): bazaga son bo'lib yoziladi
    ['stock', 'sale_price', 'wholesale_price', 'cost_price'].forEach(k => {
      const v = p[k];
      if (typeof v === 'string' && v.trim() !== '' && !isNaN(v)) p[k] = Number(v);
    });
    // ID
    if (!p.id && p.product_id) p.id = p.product_id;
    // Qidiruv satri
    p._searchStr = `${p.name || ''} ${p.sku || ''} ${p.barcode || ''}`.toLowerCase();

    // ── Fiskal maydonlar (Hippo Communicator uchun) ──────────────────────
    // mxik_code → spic (IKPU/MXIK kodi)
    if (!p.spic && p.mxik_code) p.spic = String(p.mxik_code);
    // parent_code → package_code (Soliq tizimidagi o'lchov birlik kodi — BU TO'G'RI MAYDON)
    // unit_id o'ram kodi emas (1, 23, 4 ...) — ishlatilmaydi; kod bo'lmasa Hippo getICPCPackage dan olinadi
    if (!p.package_code && p.parent_code != null) p.package_code = String(p.parent_code);
    // labels — markirifka (odatda bo'sh array)
    if (!p.labels) p.labels = [];
    // ────────────────────────────────────────────────────────────────────

    // Tarkibiy mahsulot uchun conversion ma'lumotlari
    const conv = p.conversion || p.conversion_data || p.recipe || null;
    if (p.product_type === 'sell' && conv) {
      const srcId = conv.source_product_id || conv.sourceProductId || conv.ingredient_id;
      const ratio = parseFloat(conv.ratio || conv.conversion_ratio || 1);
      if (srcId && ratio > 0) {
        p._sourceProductId = srcId;
        p._conversionRatio  = ratio;
      }
    }

    return p;
  }

  // Server 'limit' ni cheklasa (400/422) yoki jimgina qisqartirsa ham hammasini olish uchun:
  // kichraytirib qayta urinamiz va bo'sh / takroriy sahifagacha davom etamiz.
  async function _pagedDownload(fetchPage, limits) {
    let lastErr = null;
    for (const limit of limits) {
      try {
        const all = [];
        const seen = new Set();
        for (let page = 1; page <= 80; page++) {
          const raw = await fetchPage(limit, page);
          const chunk = extractArray(raw) || [];
          const fresh = chunk.filter(x => x && !seen.has(x.id));
          fresh.forEach(x => seen.add(x.id));
          all.push(...fresh);
          const total = raw && typeof raw === 'object' && !Array.isArray(raw) ? Number(raw.total ?? raw.count) : NaN;
          if (fresh.length === 0) break;
          if (!isNaN(total) && total > 0 && all.length >= total) break;
        }
        if (all.length) return all;
      } catch (e) {
        lastErr = e;
        if (!(e.status === 400 || e.status === 422)) throw e; // faqat "limit noto'g'ri" xatosida kichikroq limit bilan urinamiz
      }
    }
    if (lastErr) throw lastErr;
    return [];
  }

  const _downloadAllProducts = (wid) =>
    _pagedDownload((limit, page) => API.products.posList('', wid, limit, page), [2000, 1000, 500, 200]);

  // Dorixona: pos-list dan dorixona maydonlarini qo'shamiz — qadoq birliklari (server hisoblagan narx bilan),
  // "2 quti 5 dona" qoldiq, butun qutilar soni, retsept/nazorat, ta'sir etuvchi modda, muddat, markirovka.
  // Dorixona o'chiq bo'lsa yoki so'rov xato bersa — tovarlar o'zgarishsiz qoladi
  const PHARMA_FIELDS = ['units', 'pack_ratio', 'stock_display', 'full_boxes', 'loose_units', 'substances', 'is_rx',
    'control_class', 'nearest_expiry', 'expiry_warn', 'expired_qty', 'requires_marking',
    'max_retail_price',    // P.16: davlat referent narxi (eng yuqori chakana, 1 asosiy birlik uchun)
    'fiscal_unit_code', 'fiscal_packs'];   // fiskal chek: tasnif dona o'ram kodi va quti kodlari
  async function _mergePharmacy(products, wid) {
    if (!(DB.get('features', {}) || {}).pharmacy || !products.length) return products;
    const byId = new Map();
    const LIMIT = 2000;
    try {
      for (let skip = 0, n = 0; n < 100; n++, skip += LIMIT) {
        const chunk = extractArray(await API.products.pharmaList(wid, LIMIT, skip)) || [];
        chunk.forEach(r => { if (r && r.id != null) byId.set(r.id, r); });
        if (chunk.length < LIMIT) break;
      }
    } catch (e) {
      console.warn('[SYNC] dorixona maydonlari olinmadi:', e.message);
      if (!byId.size) return products;
    }
    return products.map(p => {
      const r = byId.get(p.id);
      if (!r) return p;
      PHARMA_FIELDS.forEach(k => { if (r[k] !== undefined) p[k] = r[k]; });
      p._subsStr = (Array.isArray(p.substances) ? p.substances : [])
        .map(s => [s.name_uz, s.name_ru, s.name_lat].filter(Boolean).join(' ')).join(' ').toLowerCase();
      return p;
    });
  }

  // Mijozlarni sahifalab yuklash (offline qidiruv uchun to'liq ro'yxat kerak)
  async function _downloadAllCustomers() {
    try {
      return await _pagedDownload((limit, page) => API.customers.list({ page, limit }), [2000, 500, 200, 100]);
    } catch (e) {
      if (Journal.isNet(e)) throw e; // server yo'qolsa yuklash "muvaffaqiyatli" deb hisoblanmasin
      console.warn('Mijozlarni yuklashda xato:', e.message);
      return null;
    }
  }

  async function downloadData() {
    if (isSyncing) return;
    isSyncing = true;
    setStatus('Yuklanmoqda...', 'var(--orange)');
    try {
      // Omborlar ro'yxatini yuklash
      try {
        const rawWarehouses = await API.warehouses.list();
        const warehouses = extractArray(rawWarehouses) || [];
        if (warehouses && warehouses.length > 0) {
          DB.set('warehouses', warehouses);
          const activeWid = DB.get('warehouseId');
          if (!activeWid || !warehouses.some(w => w.id === activeWid)) {
            DB.set('warehouseId', warehouses[0].id);
          }
        }
      } catch (e) {
        console.error('Warehouses fetch error:', e);
      }

      // Korxona modullari: dorixona yoqilgan bo'lsa kassada quti/blister tanlash va muddat ranglari ishlaydi
      // (oflayn yoki xato bo'lsa oldingi qiymat qoladi)
      try {
        const feats = await API.companies.features();
        if (feats && typeof feats === 'object') DB.set('features', feats);
      } catch (e) {
        console.warn('Features fetch error:', e.message);
      }

      // Tovarlar — pos-list asosiy (tez)
      let products = [];
      const activeWid = DB.get('warehouseId') || null;

      // 1) Eskirgan mahsulotlarni o'qiymiz (keshlangan mxik_code uchun)
      let oldProducts = [];
      try { oldProducts = await DB.idbGetAll('products') || []; } catch {}
      const oldMap = new Map(oldProducts.map(p => [p.id, p]));

      // 2) pos-list dan tez yuklaymiz
      let netFail = false;
      let posListOk = false;   // server javob berdi (bo'sh ro'yxat ham haqiqiy javob: filialda tovar yo'q)
      try {
        products = await _downloadAllProducts(activeWid);
        posListOk = true;
        console.log('[SYNC] pos-list:', products.length, 'ta tovar');
        
        // Eskirgan ma'lumotlardagi fiskal maydonlarni birlashtiramiz
        products = products.map(p => {
          const old = oldMap.get(p.id);
          if (old) {
            if (!p.mxik_code) p.mxik_code = old.mxik_code;
            if (!p.spic) p.spic = old.spic;
            if (!p.barcode) p.barcode = old.barcode;
            if (!p.unit_id) p.unit_id = old.unit_id;
            if (!p.parent_code) p.parent_code = old.parent_code;
            if (!p.labels) p.labels = old.labels;
            if (!p.package_code) p.package_code = old.package_code;
          }
          return p;
        });
      } catch (e) {
        console.error('pos-list error:', e.message);
        if (Journal.isNet(e)) netFail = true;
      }

      // Server umuman javob bermasa — yangilanmadi ("muvaffaqiyatli" deb xabar bermaymiz, holatni Online qilmaymiz)
      if (netFail) {
        setStatus("Oflayn: ma'lumotlar yangilanmadi", 'var(--orange)');
        setTimeout(() => setStatus('', 'inherit'), 4000);
        return;
      }

      // 3) Orqa fonda /products boyitish (agar hali ham mxik_code yo'q tovarlar bo'lsa)
      const needsEnrich = products.length > 0 && products.some(p => !p.mxik_code && !p.spic);
      
      if (needsEnrich) {
        // Asinxron tarzda orqa fonda ishlaydi, UI ni qotirmaydi
        setTimeout(async () => {
          try {
            console.log('[SYNC] Orqa fonda /products ma\'lumoti olinmoqda...');
            const allFull = [];
            let page = 1;
            while (page <= 50) {
              const raw = await Promise.race([
                API.products.list({ page, limit: 200 }),
                new Promise((_, rej) => setTimeout(() => rej(new Error('Timeout')), 20000)),
              ]);
              const chunk = extractArray(raw) || [];
              if (chunk.length === 0) break;
              allFull.push(...chunk);
              if (chunk.length < 200) break;
              page++;
            }
            if (allFull.length > 0) {
              let currentProducts = await DB.idbGetAll('products') || [];
              const fullMap = new Map(allFull.map(p => [p.id, p]));
              let updated = false;
              currentProducts = currentProducts.map(p => {
                const full = fullMap.get(p.id);
                if (full) {
                  p.mxik_code = full.mxik_code || p.mxik_code;
                  p.barcode = full.barcode || p.barcode;
                  p.unit_id = full.unit_id || p.unit_id;
                  p.parent_code = full.parent_code || p.parent_code;
                  p.labels = full.labels || p.labels;
                  updated = true;
                }
                return p;
              });
              if (updated) {
                currentProducts = currentProducts.map(normalizeProduct);
                await DB.idbReplaceAll('products', currentProducts);
                console.log('[SYNC] Orqa fonda yangilanish tugadi.');
                if (typeof POS !== 'undefined' && POS.loadFromDB) POS.loadFromDB();
              }
            }
          } catch (e) {
            console.warn('[SYNC] Orqa fonda xato:', e.message);
          }
        }, 100);
      } else if (!posListOk && products.length === 0) {
        // pos-list ishlamasa (xato) — bo'sh javobda emas: "Faqat shu filial tovarlari" filialida katalog qaytmasin
        try {
          const raw = await API.products.list({ page: 1, limit: 500 });
          products = extractArray(raw) || [];
        } catch (e) { console.error('Fallback /products error:', e.message); }
      }

      // pos-list javobi bo'sh bo'lsa ham kesh almashtiriladi (eski filial/katalog tovarlari qolmasin)
      if (products && (posListOk || products.length > 0)) {
        products = products.map(normalizeProduct);
        products = await _mergePharmacy(products, activeWid);
        await DB.idbReplaceAll('products', products);
      }

      // Kategoriyalar
      let rawCats;
      try { rawCats = await API.categories.all(); } catch { rawCats = null; }
      if (!rawCats) {
        try { rawCats = await API.categories.list(); } catch { rawCats = null; }
      }
      const cats = extractArray(rawCats);
      if (cats && cats.length > 0) {
        await DB.idbReplaceAll('categories', cats);
      }

      // Mijozlar — barcha sahifalarni yuklaymiz (offline qidiruv uchun to'liq ro'yxat kerak)
      const custs = await _downloadAllCustomers();
      if (custs && custs.length > 0) {
        await DB.idbReplaceAll('customers', custs);
      }

      const savedCount = products ? products.length : 0;
      setStatus(`Sinxronlashdi (${savedCount} tovar)`, 'var(--green)');
      setTimeout(() => setStatus('', 'inherit'), 3000);
      App.updateOnlineStatus(true);
      Toast.success(`Ma'lumotlar yangilandi: ${savedCount} ta tovar`);

      // POS ochiq bo'lsa, qayta yuklaymiz
      if (POS && POS.loadFromDB) await POS.loadFromDB();
    } catch (e) {
      console.error('Download error:', e);
      setStatus('Xato (Download)', 'var(--red)');
      App.updateOnlineStatus(false);
      Toast.error('Yuklashda xato: ' + e.message);
    } finally {
      isSyncing = false;
    }
  }

  // Oflayn qo'shilgan mijozni serverdagi (yangi yoki mavjud) mijozga bog'lash: vaqtinchalik ID -> haqiqiy ID
  async function _linkCustomer(r, real) {
    await DB.idbPut('offline_customers', { ...r, real_id: real.id });
    try {
      const custs = (await DB.idbGetAll('customers')) || [];
      const temp = custs.find(c => c.id === r.temp_id) || {};
      const next = custs.filter(c => c.id !== r.temp_id && c.id !== real.id);
      next.unshift({ ...temp, ...real, id: real.id, _local: false });
      await DB.idbReplaceAll('customers', next);
    } catch {}
  }

  // Telefon takrorlanganda (409) serverda shu mijoz allaqachon bor — uni topamiz
  async function _findExistingCustomer(body) {
    const digits = String((body && body.phone) || '').replace(/\D/g, '');
    const term = (body && (body.phone || body.name)) || '';
    if (!term) return null;
    const list = extractArray(await API.customers.list({ search: term, limit: 20 })) || [];
    return list.find(c => digits && String(c.phone || '').replace(/\D/g, '').endsWith(digits.slice(-9)))
      || (list.length === 1 ? list[0] : null);
  }

  // Oflayn qo'shilgan mijozlarni serverga yuborish
  async function uploadCustomers() {
    const recs = (await DB.idbGetAll('offline_customers')) || [];
    for (const r of recs) {
      if (r.real_id || r.failed) continue;
      try {
        await _linkCustomer(r, await API.customers.create(r.body));
      } catch (e) {
        if (e.authExpired || e.status === 401) throw e;
        if (e.network || e.retryable) return false; // keyinroq
        if (e.status === 409) {
          // Server: telefon takror — mavjud mijozga bog'laymiz
          try {
            const found = await _findExistingCustomer(r.body);
            if (found) {
              await _linkCustomer(r, found);
              Toast.info(`Mijoz "${found.name}" serverda mavjud ekan, sotuvlar shu mijozga bog'landi`);
              continue;
            }
          } catch {}
        }
        await DB.idbPut('offline_customers', { ...r, error: e.message, failed: true });
        Toast.error(`Mijoz "${r.body && r.body.name}" serverga yuborilmadi: ${e.message}`);
      }
    }
    return true;
  }

  // Fiskal ma'lumotni serverdagi sotuvga yuborish (PATCH /sales/{id}/fiscal); tarmoq xatosida navbatda qoladi
  async function pushFiscal() {
    let rows = [];
    try { rows = await Journal.fiscalPending(); } catch { return; }
    for (const r of rows) {
      try {
        await API.sales.fiscal(r.id, r._fiscal_pending);
        await Journal.clearFiscalPending(r.id);
      } catch (e) {
        if (e.authExpired || e.status === 401) return;
        if (e.network || e.retryable) return; // keyinroq
        // 409 (boshqa fiskal belgi allaqachon yozilgan) yoki boshqa 4xx — qayta urinish foydasiz
        console.warn('[fiscal push]', e.status, e.message);
        await Journal.clearFiscalPending(r.id);
        Toast.warning(`Fiskal ma'lumot serverga yozilmadi (${r.number || r.id}): ${e.message}`);
      }
    }
  }

  async function uploadSales() {
    if (isSyncing) return;
    isSyncing = true; // Race condition oldini olish uchun eng boshida

    const token = (typeof DB !== 'undefined') && DB.get('accessToken');
    if (!token) {
      // Token o'qilmasa (masalan shifr ochilmasa) yuborilmagan cheklar jimgina qolib ketmasin
      try {
        const left = await DB.idbGetAll('offline_sales');
        if (left && left.length && navigator.onLine) _sessionExpired();
      } catch {}
      isSyncing = false;
      return;
    }

    try {
      try { await uploadCustomers(); } catch (e) { if (e.authExpired || e.status === 401) { _sessionExpired(); return; } }
      try { await pushFiscal(); } catch {}

      const pendingSales = await DB.idbGetAll('offline_sales');
      if (!pendingSales || pendingSales.length === 0) {
        if (navigator.onLine) {
          try {
            await API.auth.me();
            App.updateOnlineStatus(true);
          } catch (e) {
            if (e.authExpired || e.status === 401) { _sessionExpired(); return; }
            App.updateOnlineStatus(false);
          }
        }
        return;
      }

      setStatus(`Yuborilmoqda (${pendingSales.length})...`, 'var(--orange)');

      const custRecs = (await DB.idbGetAll('offline_customers')) || [];
      let uploaded = 0;

      for (const sale of pendingSales) {
        // Doimiy xato belgilangan sotuvlarni o'tkazib yuboramiz
        if (sale.failed) continue;

        try {
          let body = sale.body;
          // Oflayn qo'shilgan mijozga tegishli sotuv: vaqtinchalik ID ni haqiqiysiga almashtiramiz
          if (Number(body.customer_id) < 0) {
            const map = custRecs.find(c => c.temp_id === body.customer_id) || (await DB.idbGetAll('offline_customers')).find(c => c.temp_id === body.customer_id);
            if (map && map.real_id) body = { ...body, customer_id: map.real_id };
            else if (map && map.failed) {
              await DB.idbPut('offline_sales', { ...sale, failed: true, error: 'Mijoz serverga yuborilmagan: ' + (map.error || '') });
              continue;
            } else break; // mijoz hali yuborilmagan — keyingi urinishda
          }

          const created = await API.sales.create(body, sale.idem_key);
          // Muvaffaqiyatli jo'natildi — mahalliy bazadan o'chiramiz va jurnalga yozamiz
          await DB.idbDelete('offline_sales', sale.local_id);
          uploaded++;
          if (created && created.id != null && sale.meta) {
            const rec = { ...sale.meta, number: created.number || created.receipt_number || sale.meta.number };
            await Journal.recordSale(created.id, rec);
            // Oflayn fiskalizatsiya qilingan bo'lsa — fiskal ma'lumotni serverga yozish navbatiga qo'yamiz
            const fp = Journal.fiscalPayload(rec);
            if (fp) await Journal.setFiscalPending(created.id, fp);
          }
        } catch (e) {
          console.error('Sale upload error:', e);
          if (e.authExpired || e.status === 401) { _sessionExpired(); return; }
          if (e.network || e.retryable) {
            // Tarmoq / server vaqtincha ishlamayapti — keyingi safar qayta urinish
            break;
          }
          if (/smena|shift/i.test(e.message || '')) {
            // Server smena ochilishini kutyapti — chek yo'qolmaydi va "yuborilmadi" bo'lib qolmaydi
            await DB.idbPut('offline_sales', { ...sale, waitShift: true, error: e.message });
            if (!_shiftWarned) { _shiftWarned = true; Toast.warning('Serverda smena ochiq emas. Smenani oching, cheklar avtomatik yuboriladi'); }
            break;
          }
          // Server sotuvni rad etdi (4xx yoki 500) — sotuvni YO'QOTMASDAN, navbatni to'smasdan 'failed' belgilaymiz
          const retries = (sale.retries || 0) + 1;
          const maxRetries = (e.status >= 500) ? 10 : 3;
          if (retries >= maxRetries) {
            await DB.idbPut('offline_sales', { ...sale, failed: true, error: e.message, retries });
            Toast.error(`Sotuv yuborilmadi (${retries} urinish): ` + e.message);
          } else {
            await DB.idbPut('offline_sales', { ...sale, retries, error: e.message });
          }
        }
      }
      if (uploaded > 0) _shiftWarned = false;
      try { await pushFiscal(); } catch {}

      // Tekshirish, nechta qoldi
      const remaining = await DB.idbGetAll('offline_sales');

      // Hech bir sotuv ishlatmayotgan, yuborib bo'lingan mijoz yozuvlarini tozalaymiz
      try {
        for (const c of ((await DB.idbGetAll('offline_customers')) || [])) {
          if (c.real_id && !remaining.some(s => s.body && s.body.customer_id === c.temp_id)) await DB.idbDelete('offline_customers', c.local_id);
        }
      } catch {}

      if (remaining.filter(s => !s.failed).length === 0) {
        setStatus('Barcha cheklar yuborildi', 'var(--green)');
        setTimeout(() => setStatus('', 'inherit'), 3000);
      } else {
        setStatus(`${remaining.filter(s=>!s.failed).length} ta chek qoldi`, 'var(--orange)');
      }

      // Sotuvlar sahifasi ochiq bo'lsa — yangilash
      const activePage = document.querySelector('.page.active')?.id;
      if (uploaded > 0 && activePage === 'page-sales' && typeof Sales !== 'undefined') {
        setTimeout(() => Sales.load(), 200);
      }

    } catch (e) {
      App.updateOnlineStatus(false);
      setStatus('Xato (Upload)', 'var(--red)');
    } finally {
      isSyncing = false;
    }
  }

  function _sessionExpired() {
    stop();
    setStatus('Sessiya tugadi', 'var(--red)');
    if (!_sessionWarned) {
      _sessionWarned = true;
      Toast.error('Sessiya tugadi. Qayta kiring, yuborilmagan cheklar saqlanib turibdi.');
    }
  }

  function newIdemKey() {
    try { return crypto.randomUUID(); }
    catch { return 'k' + Date.now() + '-' + Math.random().toString(36).slice(2); }
  }

  async function saveSaleLocally(body, idemKey, meta) {
    // Mahalliy IndexedDB ga qo'shish (idem_key — qayta yuborilganda dublikat bo'lmasligi uchun bir xil kalit)
    const sale = {
      body: body,
      idem_key: idemKey || newIdemKey(),
      meta: meta || null, // chek ma'lumotlari (tovar nomlari bilan) — oflayn ko'rish/chop etish uchun
      created_at: body.created_at || new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, -1)
    };
    const local_id = await DB.idbPut('offline_sales', sale);
    
    // Orqa fonda darhol yuborishga urinish (kutmasdan)
    if (navigator.onLine) {
      uploadSales();
    }
    
    return { id: 'offline_' + Date.now(), local_id, number: (meta && meta.number) || 'S-OFFLINE', status: 'pending' };
  }

  // Oflayn sotuv yozuvidagi chek ma'lumotlarini yangilash (masalan fiskal belgi qo'shilgach)
  async function updateLocalMeta(localId, patch) {
    try {
      const rows = await DB.idbGetAll('offline_sales');
      const r = (rows || []).find(x => x.local_id === localId);
      if (r) await DB.idbPut('offline_sales', { ...r, meta: { ...(r.meta || {}), ...patch } });
    } catch {}
  }

  async function fullSync() {
    if (isSyncing) { Toast.info('Sinxronizatsiya bajarilmoqda...'); return; }

    const btn = document.getElementById('sync-btn');
    const lbl = document.getElementById('sync-label');
    if (btn) { btn.disabled = true; btn.classList.add('syncing'); }
    if (lbl) lbl.textContent = '...';

    try {
      await uploadSales();
      await downloadData();

      // Ochiq sahifani qayta yuklash
      const activePage = document.querySelector('.page.active')?.id?.replace('page-', '');
      if      (activePage === 'sales')     await Sales.load();
      else if (activePage === 'returns')   await Returns.load();
      else if (activePage === 'products')  await Products.load();
      else if (activePage === 'customers') await Customers.load();
      else if (activePage === 'reports')   await Reports.load();
    } finally {
      if (btn) { btn.disabled = false; btn.classList.remove('syncing'); }
      if (lbl) lbl.textContent = 'Sinxronlash';
    }
  }

  return { start, stop, downloadData, uploadSales, saveSaleLocally, updateLocalMeta, uploadCustomers, pushFiscal, newIdemKey, fullSync };
})();
