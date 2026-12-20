// ── POS Module ─────────────────────────────────────────────────────────────
const POS = (() => {
  let allProducts     = [];
  let categories      = [];
  let customers       = [];
  let cart            = [];
  let payType         = 'cash';
  let selectedCustomer = null;
  let currentCat      = '';
  let searchTimer     = null;
  let currentQuery    = '';
  let printEnabled    = false;
  let priceMode       = 'retail'; // 'retail' | 'wholesale'
  // Dorixona build: Chakana/Ulgurji tugmasi yo'q — narx har doim chakana
  const PRICE_MODE_TOGGLE = false;
  let parkedCarts     = []; // Kutayotgan savatlar (bir vaqtda bir nechta mijoz)

  const PAY_TYPES = ['cash', 'card', 'uzcard', 'humo', 'click', 'payme', 'uzum', 'cashback'];

  // Sozlamada 'qoldiqdan ortiq sotish' o'chirilgan bo'lsa, qoldiqdan oshib ketishni to'sadi.
  // Dorixonada sotuv cheklanmaydi (qoldiqdan ortiq ham sotiladi)
  function _parseDec(raw) {
    if (typeof raw === 'number') return raw;
    return parseFloat(String(raw ?? '').trim().replace(/\s+/g, '').replace(',', '.'));
  }
  function _isNonDonaUnit(unit) {
    const u = String(unit || '').trim().toLowerCase();
    return !!u && !['dona', 'ta', 'шт', 'sht', 'pcs', 'pc'].includes(u);
  }
  function _prodMatchesCode(p, v, opts) {
    const s = String(v || '').trim();
    if (!s || !p) return false;
    return collectProductCodes(p, opts).includes(s);
  }
  function _exactProdMatch(v) {
    const s = String(v || '').trim();
    if (!s) return null;
    return allProducts.find(p => _prodMatchesCode(p, s)) || null;
  }
  function _exactBarcodeOnly(v) {
    const s = String(v || '').trim();
    if (!s) return null;
    return allProducts.find(p => _prodMatchesCode(p, s, { includeUnits: _pharmacy() })) || null;
  }
  function _isBarcodeScanInput(val) {
    const v = String(val || '').trim();
    if (!v) return false;
    if (parseMarkings(v) || GS1.parse(v) || parseWeightBarcode(v)) return true;
    if (_exactProdMatch(v)) return true;
    if (customers.some(c => c.loyalty_card === v || c.card_number === v || c.barcode === v || c.card === v)) return true;
    if (_pharmacy() && allProducts.some(p => Array.isArray(p.units) && p.units.some(u => u.barcode && String(u.barcode).trim() === v))) return true;
    return /^\d{6,}$/.test(v);
  }

  function _stockBlocked(p, want) {
    if (_pharmacy() || DB.get('allowSellZeroStock', true)) return false;
    if (p.product_type === 'sell' || p._sourceProductId) return false;
    const st = Number(p.stock);
    return !isNaN(st) && want > st;
  }

  function _getPrice(p) {
    if (priceMode === 'wholesale') return p.wholesale_price || p.sale_price || 0;
    return p.sale_price || 0;
  }

  const _OVERLAY_IDS = [
    'unit-pick-overlay', 'variant-pick-overlay', 'kg-dialog-overlay', 'cart-qty-overlay',
    'analog-overlay', 'rx-overlay', 'retlot-overlay', 'plu-overlay'
  ];

  // Server Decimal qiymatni satr qilib beradi ("53.000", "6000.00"): qoldiq va narxlar son bo'lishi kerak,
  // aks holda qoldiq "53.000" bo'lib ko'rinadi, qaytarishda esa p.stock += ... satrga yopishib ketadi
  function _numify(p) {
    for (const k of ['stock', 'sale_price', 'wholesale_price', 'cost_price', 'plu_code']) {
      const v = p[k];
      if (typeof v === 'string' && v.trim() !== '' && !isNaN(v)) p[k] = Number(v);
    }
    if (p.plu_code === '') p.plu_code = null;
    return p;
  }

  function _effectivePlu(p) {
    if (!p) return null;
    if (p.plu_code != null && p.plu_code !== '') {
      const explicit = Math.trunc(Number(p.plu_code));
      if (!isNaN(explicit) && explicit > 0) return explicit;
    }
    if (!isWeightUnit(p.unit)) return null;
    // Ko'p do'konlarda tarozili tovarlarning 5 xonali PLU raqami sku/product_code da saqlanadi ("00005" -> 5)
    const fields = [p.sku, p.product_code, p.barcode];
    for (let i = 0; i < fields.length; i++) {
      const raw = String(fields[i] || '').trim();
      if (!raw) continue;
      // barcode uchun faqat 1..5 xonali kodni olamiz (8-13 xonali shtrix-kodni PLU deb olmaymiz)
      const re = i < 2 ? /^0*\d{1,5}$/ : /^\d{1,5}$/;
      if (!re.test(raw)) continue;
      const n = parseInt(raw, 10);
      if (n > 0 && n <= 99999) return n;
    }
    return null;
  }

  function _weightProducts() {
    const out = [];
    const seen = new Set();
    for (let i = 0; i < allProducts.length; i++) {
      const p = allProducts[i];
      if (!p) continue;
      const plu = _effectivePlu(p);
      if (isWeightUnit(p.unit) || plu !== null) {
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        out.push(p);
      }
    }
    return out.sort((a, b) => {
      const pa = _effectivePlu(a) ?? 999999;
      const pb = _effectivePlu(b) ?? 999999;
      if (pa !== pb) return pa - pb;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
  }

  function _findByPlu(code) {
    const num = parseInt(String(code || '').trim(), 10);
    if (!num || isNaN(num) || num <= 0) return null;
    return allProducts.find(p => p && p.plu_code != null && Math.trunc(Number(p.plu_code)) === num)
      || allProducts.find(p => p && _effectivePlu(p) === num)
      || null;
  }

  function _unitTabsFor(unitRaw) {
    const uLow = String(unitRaw || 'kg').trim().toLowerCase();
    const isVol = ['litr', 'л', 'l', 'ml', 'мл'].includes(uLow);
    const isLen = ['metr', 'м', 'm', 'sm', 'см', 'cm'].includes(uLow);
    const isBaseSub = ['gr', 'gramm', 'g', 'г', 'гр', 'ml', 'мл', 'sm', 'см', 'cm'].includes(uLow);
    if (isVol) return [{ label: 'litr', factor: isBaseSub ? 1000 : 1 }, { label: 'ml', factor: isBaseSub ? 1 : 0.001 }];
    if (isLen) return [{ label: 'metr', factor: isBaseSub ? 100 : 1 }, { label: 'sm', factor: isBaseSub ? 1 : 0.01 }];
    return [{ label: 'kg', factor: isBaseSub ? 1000 : 1 }, { label: 'gramm', factor: isBaseSub ? 1 : 0.001 }];
  }

  function _insertCartItem(p, qty, unitPrice, unitLabel, opts = {}) {
    if (!opts.skipCust) {
      if (!selectedCustomer) _tryAutoSelectCustomer();
      if (!selectedCustomer && _custRequired()) { Toast.error(_t('pos.select_cust_first', 'Avval mijozni tanlang!')); return false; }
    }
    if (!opts.skipStock) {
      const _inCart = cart.filter(i => String(i.product_id) === String(p.id)).reduce((s, i) => s + i.quantity * (i._ratio || 1), 0);
      if (_stockBlocked(p, _inCart + qty)) {
        Toast.error(_t('pos.stock_low', '{name}: omborda yetarli emas (qoldiq {stock})', { name: p.name, stock: p.stock }));
        return false;
      }
      if (p.stock != null && p.stock <= 0) {
        Toast.warning(_t('pos.stock_exhausted', "{name}: qoldig'i tugagan.", { name: p.name }));
      }
    }
    const activeWid = DB.get('warehouseId') || null;
    const warehouses = DB.get('warehouses', []);
    const activeWhName = warehouses.find(w => String(w.id) === String(activeWid))?.name || '';
    const existingIdx = cart.findIndex(i => {
      if (String(i.product_id) !== String(p.id) || String(i.warehouse_id) !== String(activeWid)) return false;
      if (i.pack_unit_id) return false;
      return opts.fromScale ? !!i._fromScale : true;
    });
    if (existingIdx !== -1) {
      if (opts.fromScale) {
        cart[existingIdx].quantity += qty;
      } else {
        const existing = cart.splice(existingIdx, 1)[0];
        existing.quantity = parseFloat((existing.quantity + qty).toFixed(3));
        cart.unshift(existing);
      }
    } else {
      cart.unshift({
        product_id:     p.id,
        name:           p.name           || '—',
        sku:            p.sku            || '',
        unit_price:     unitPrice,
        quantity:       qty,
        unit:           unitLabel,
        warehouse_id:   activeWid,
        warehouse_name: activeWhName,
        ...(opts.fromScale ? { _fromScale: true } : {}),
        // ── Fiskal maydonlar ──
        barcode:        p.barcode        || '',
        spic:           p.mxik_code      || p.spic        || '',
        package_code:   String(opts.preferParentCode ? (p.parent_code || p.unit_id || p.package_code || '') : (p.unit_id || p.package_code || '')),
        vat_percent:    p.vat_percent    ?? null,
        labels:         Array.isArray(p.labels) ? p.labels : [],
      });
    }
    renderCart();
    calcTotals();
    return true;
  }

  function _matchScaleProduct(list, prodNum, possibleCodes) {
    const byPlu = list.find(p => p && p.plu_code != null && Number(p.plu_code) === prodNum)
      || list.find(p => p && _effectivePlu(p) === prodNum);
    if (byPlu) return byPlu;
    return list.find(p => {
      if (!p || (!p.barcode && !p.sku)) return false;
      if (possibleCodes.includes(p.sku) || possibleCodes.includes(p.barcode)) return true;
      const bc  = p.barcode ? parseInt(p.barcode, 10) : null;
      const sku = p.sku     ? parseInt(p.sku,     10) : null;
      return (bc  !== null && !isNaN(bc)  && bc  === prodNum) ||
             (sku !== null && !isNaN(sku) && sku === prodNum);
    }) || null;
  }

  // Serverdan (qidiruv / shtrix-kod) kelgan tovar: maydon nomlari kassadagidek, son maydonlari son
  function _srvProduct(p) {
    if (p.stock == null) p.stock = p.stock_quantity ?? p.quantity ?? p.remaining_quantity ?? 0;
    if (p.sale_price == null) p.sale_price = p.retail_price ?? p.price ?? 0;
    if (p.wholesale_price == null) p.wholesale_price = p.opt_price ?? p.bulk_price ?? p.wholesale ?? 0;
    if (!p._searchStr) p._searchStr = buildProductSearchStr(p);
    return _numify(p);
  }

  // ── DORIXONA: quti/blister birliklari va yaroqlilik muddati — faqat korxonada dorixona yoqilganda ─────
  // Mahsulotni id bo'yicha tez topish (har safar butun ro'yxatni aylanmasdan). Ro'yxat almashsa yoki
  // unga yangi tovar qo'shilsa indeks qayta quriladi
  let _pIdx = null, _pIdxSrc = null, _pIdxLen = -1;
  function _prodById(id) {
    if (_pIdxSrc !== allProducts || _pIdxLen !== allProducts.length) {
      _pIdx = new Map(allProducts.map(x => [String(x.id), x]));
      _pIdxSrc = allProducts;
      _pIdxLen = allProducts.length;
    }
    return _pIdx.get(String(id));
  }
  // Korxona modullari: bitta amal (task) davomida bir marta o'qiladi — savat chizishda har qator uchun
  // localStorage + JSON o'qilmasin. Keyingi amalda yangidan o'qiladi (sinxronlashdan keyin o'zgargan bo'lsa ham)
  let _featCache = null;
  function _features() {
    if (!_featCache) {
      _featCache = DB.get('features', {}) || {};
      setTimeout(() => { _featCache = null; }, 0);
    }
    return _featCache;
  }
  function _pharmacy() { return !!_features().pharmacy; }
  // Dorixonada mijoz tanlash ixtiyoriy (qarz, keshbek va ball uchungina kerak)
  function _custRequired() { return !_pharmacy(); }
  function _phSettings() { return _features().pharmacy_settings || {}; }

  // Nisbati 1 dan katta birliklar (quti, ichki quti / blister), kattadan kichikka
  function _rawPackUnits(p) {
    if (!p) return [];
    if (_pharmacy()) return Array.isArray(p.units) ? p.units : [];
    if (Array.isArray(p.attributes)) {
      const packAttr = p.attributes.find(a => a && a.key === 'pack_config' && Array.isArray(a.units));
      if (packAttr && packAttr.units.length) return packAttr.units;
    }
    return [];
  }
  function _packUnits(p) {
    return _rawPackUnits(p).filter(u => (Number(u.ratio) || 1) > 1).sort((a, b) => Number(b.ratio) - Number(a.ratio));
  }

  // Tanlash oynasi faqat quti VA blister (yoki ichki quti) bor tovarda; donalab yoki 1 birlikli tovar — avvalgidek savatga
  function _needsUnitPick(p) { return _packUnits(p).length >= 2; }

  function _packRatio(p) {
    if (Number(p && p.pack_ratio) > 0) return Number(p.pack_ratio);   // pos-list (server hisoblagan)
    const pq = Number(p && p.pharma && p.pharma.pack_qty);
    if (pq > 0) return pq;
    const rs = _rawPackUnits(p).map(u => Number(u.ratio) || 0).filter(r => r > 0);
    return rs.length ? Math.max(...rs) : null;
  }

  // Birlik narxi serverdagi qoida bilan bir xil: birlik narxi; bo'lmasa quti narxidan nisbat bo'yicha
  // (price_round qadamiga yuqoriga yaxlitlab); u ham bo'lmasa asosiy narx × nisbat. Ulgurji rejimda — ulgurji × nisbat
  function _unitPrice(p, u) {
    const ratio = Number(u.ratio) || 1;
    const base = Number(_getPrice(p)) || 0;
    if (base !== (Number(p.sale_price) || 0)) return base * ratio;
    if (u.price != null) return Number(u.price);   // pos-list: server ro'yxat narxi (filial narxi bilan)
    if (u.sale_price != null) return Number(u.sale_price);
    const pack = _packRatio(p);
    if (pack && ratio < pack) {
      const box = _rawPackUnits(p).find(x => Number(x.ratio) === pack && x.sale_price != null);
      if (box) {
        const step = Number(_phSettings().price_round) || 0;
        const raw = Number(box.sale_price) * ratio / pack;
        return step > 0 ? Math.ceil(raw / step - 1e-9) * step : raw;
      }
    }
    return (Number(p.sale_price) || 0) * ratio;
  }

  // Savatdagi shu tovar miqdori asosiy birlikda (quti qatori = miqdor × nisbat); skipIdx — hisobga olinmaydigan qator
  function _cartBase(productId, skipIdx) {
    return cart.reduce((s, i, k) => (k !== skipIdx && String(i.product_id) === String(productId))
      ? s + i.quantity * (i._ratio || 1) : s, 0);
  }

  // Yaroqlilik muddati: yashil — vaqt ko'p, sariq — yaqinlashmoqda, qizil — kam qoldi (sozlamadagi expiry_warn_days);
  // omborda muddati o'tgan partiya bo'lsa — qizil miltillaydi. Chegaralar veb kassa bilan bir xil
  function _expiryDays(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) return null;
    const t0 = new Date();
    t0.setHours(0, 0, 0, 0);
    return Math.round((new Date(+m[1], +m[2] - 1, +m[3]) - t0) / 86400000);
  }
  function _expiryLevel(days) {
    if (days == null) return null;
    const red = Math.max(1, Number(_phSettings().expiry_warn_days) || 30);
    if (days < 0) return 'expired';
    if (days <= red) return 'red';
    if (days <= red * 3) return 'yellow';
    return 'green';
  }
  function _fmtExpiry(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
  }
  function _expiryBadges(p) {
    if (!p || !_pharmacy()) return '';
    const days = _expiryDays(p.nearest_expiry);
    const lvl = _expiryLevel(days);
    const expiredQty = Number(p.expired_qty) || 0;
    let html = '';
    if (lvl) {
      html += `<span class="ph-exp ph-exp-${lvl}" title="${days} kun qoldi">${lvl === 'red' || lvl === 'expired' ? '⚠ ' : ''}${_fmtExpiry(p.nearest_expiry)}</span>`;
    }
    if (expiredQty > 0) {
      html += `<span class="ph-exp ph-exp-expired" title="Omborda muddati o'tgan partiya bor">Muddati o'tgan: ${fmtNum(expiredQty)}</span>`;
    }
    return html;
  }
   // ── INIT ─────────────────────────────────────────────────────────────────
  let _qaAutoTimer = null;
  let _qaSuppressAuto = false;

  async function init() {
    // Sensorli monobloklarda bo'sh joyga bosganda Touch Keyboard chiqmasligi uchun
    // yashirin <input id="scan-cap"> ishlatilmaydi — skaner oqimi bevosita document keydown da ushlanadi.
    document.getElementById('scan-cap')?.remove();

    const posPage = document.getElementById('page-pos');
    if (posPage && !posPage._scanBound) {
      posPage._scanBound = true;
      // Bo'sh joyga bosilganda ochiq inputdan fokusni olib tashlash (klaviatura yopiladi, qayta ochilmaydi)
      posPage.addEventListener('mousedown', e => {
        const tag = e.target.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && tag !== 'BUTTON' &&
            !e.target.closest('button, a, label, .dd, .qa-item, .soft-fav-card, .soft-pill')) {
          focusScan();
        }
      });

      // Kursor boshqa maydonda ochiq turganda ham, yoki hech qayerda kursor bo'lmasa ham apparat skanerini ushlash
      if (!document._posBurstBound) {
        document._posBurstBound = true;
        let _burst = { el: null, chars: '', lastAt: 0, prevVal: '', allFast: true, timer: null };
        let _idle  = { chars: '', lastAt: 0, allFast: true, timer: null };
        const _resetBurst = () => { clearTimeout(_burst.timer); _burst = { el: null, chars: '', lastAt: 0, prevVal: '', allFast: true, timer: null }; };
        const _resetIdle  = () => { clearTimeout(_idle.timer);  _idle  = { chars: '', lastAt: 0, allFast: true, timer: null }; };

        const _commitInputScan = (el, prevVal, code) => {
          clearTimeout(_qaAutoTimer);
          if (el) el.value = prevVal;
          if (el && el.closest('#search-modal')) {
            closeSearchModal();
          } else if (el && el.id === 'pos-cust-input') {
            if (selectedCustomer) _restoreCustomerUI();
            else { el.value = ''; el.blur(); }
          } else if (el && el.closest('#cart-items')) {
            _draft = null;
            renderCart();
            calcTotals();
            focusScan();
          } else {
            calcTotals();
            focusScan();
          }
          handleScan(code);
        };

        document.addEventListener('keydown', e => {
          if (!document.getElementById('page-pos')?.classList.contains('active')) { _resetBurst(); _resetIdle(); return; }
          if (!document.getElementById('modal-overlay')?.classList.contains('hidden')) { _resetBurst(); _resetIdle(); return; }
          if (_OVERLAY_IDS.some(id => document.getElementById(id))) {
            _resetBurst(); _resetIdle();
            return;
          }

          const el = document.activeElement;
          if (el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) {
            _resetBurst(); _resetIdle();
            return;
          }
          const inInput = !!(el && el.tagName === 'INPUT' && !el.closest('#modal-overlay'));
          if (inInput && (el.type === 'password' || el.type === 'date')) {
            _resetBurst();
            return;
          }

          const now = Date.now();
          const isCtrlJ = e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'j';
          const isCtrlGS = e.ctrlKey && !e.altKey && !e.metaKey && e.key === ']';
          const isEndKey = e.key === 'Enter' || e.key === 'NumpadEnter' || isCtrlJ;

          // 1) Kursor ochiq INPUT ichida bo'lsa — tez skaner oqimini ajratib olib avto qo'shamiz
          if (inInput) {
            _resetIdle();
            if (isEndKey || e.key === 'Tab') {
              const canTab = e.key === 'Tab' && _burst.allFast && _burst.chars.length >= 6;
              if (_burst.el === el && _burst.chars.length >= 4 && (now - _burst.lastAt) <= 180 && (isEndKey || canTab)) {
                const code = _burst.chars.trim();
                const prevVal = _burst.prevVal;
                _resetBurst();
                if (_isBarcodeScanInput(code)) {
                  e.preventDefault();
                  e.stopPropagation();
                  _commitInputScan(el, prevVal, code);
                }
              } else {
                _resetBurst();
              }
              return;
            }
            if ((e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) || isCtrlGS) {
              const ch = isCtrlGS ? '\x1d' : e.key;
              const gap = now - _burst.lastAt;
              if (_burst.el !== el || gap > 145) {
                clearTimeout(_burst.timer);
                _burst = { el, chars: ch, lastAt: now, prevVal: el.value, allFast: true, timer: null };
              } else {
                _burst.chars += ch;
                _burst.lastAt = now;
                _burst.allFast = _burst.allFast && (gap <= 145);
              }
              // Agar skanerda Enter/CR yoqilmagan bo'lsa ham — 165ms pauzada avtomatik qo'shamiz
              clearTimeout(_burst.timer);
              _burst.timer = setTimeout(() => {
                const code = _burst.chars.trim();
                const prevVal = _burst.prevVal;
                const fast = _burst.allFast;
                const targetEl = _burst.el;
                _resetBurst();
                const fastCode = targetEl?.id !== 'pos-cust-input' && /^\S{6,}$/.test(code) && /\d/.test(code);
                if (!fast || code.length < 6 || (!_isBarcodeScanInput(code) && !fastCode)) return;
                if (!document.getElementById('page-pos')?.classList.contains('active')) return;
                if (_OVERLAY_IDS.some(id => document.getElementById(id))) return;
                _commitInputScan(targetEl, prevVal, code);
              }, 165);
            } else if (e.key === 'Escape' || e.key === 'Backspace') {
              _resetBurst();
            }
            return;
          }

          // 2) Hech qaysi inputda kursor yo'q (asosiy kassa ekrani / sensor rejim)
          _resetBurst();
          if (isEndKey || e.key === 'Tab') {
            const code = _idle.chars.trim();
            const canTab = e.key === 'Tab' && _idle.allFast && code.length >= 4;
            if (code.length >= 3 && (now - _idle.lastAt) <= 300 && (isEndKey || canTab)) {
              e.preventDefault();
              e.stopPropagation();
              _resetIdle();
              if (el && el.tagName === 'BUTTON') el.blur();
              if (document.getElementById('search-modal')?.style.display === 'flex') closeSearchModal();
              handleScan(code);
            } else {
              _resetIdle();
            }
            return;
          }

          if ((e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) || isCtrlGS) {
            // Probel (Space): agar oldin belgilar terilayotgan bo'lmasa app.js (ombor almashtirish)ga qoldiramiz
            if (e.code === 'Space' && !_idle.chars.length) return;
            if (e.code === 'Space') { e.preventDefault(); e.stopPropagation(); }
            const ch = isCtrlGS ? '\x1d' : e.key;
            const gap = now - _idle.lastAt;
            if (!_idle.lastAt || gap > 300) {
              clearTimeout(_idle.timer);
              _idle = { chars: ch, lastAt: now, allFast: true, timer: null };
            } else {
              _idle.allFast = _idle.allFast && (gap <= 145);
              _idle.chars += ch;
              _idle.lastAt = now;
            }
            if (el && el.tagName === 'BUTTON' && _idle.chars.length >= 2) el.blur();
            clearTimeout(_idle.timer);
            _idle.timer = setTimeout(() => {
              const code = _idle.chars.trim();
              const fast = _idle.allFast;
              _resetIdle();
              const fastCode = /^\S{6,}$/.test(code) && /\d/.test(code);
              if (!fast || code.length < 6 || (!_isBarcodeScanInput(code) && !fastCode)) return;
              if (!document.getElementById('page-pos')?.classList.contains('active')) return;
              if (document.getElementById('search-modal')?.style.display === 'flex') closeSearchModal();
              handleScan(code);
            }, 165);
          } else if (e.key === 'Escape' || e.key === 'Backspace') {
            _resetIdle();
          }
        }, true);
      }
    }

    // Savat jadvali bo'sh joyiga bosilganda ochiq inputdan fokusni tushirish (klaviatura chiqmaydi)
    const cartWrap = document.querySelector('.scc-table-wrap');
    if (cartWrap && !cartWrap._scanBound) {
      cartWrap._scanBound = true;
      cartWrap.addEventListener('mousedown', e => {
        const tag = e.target.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && tag !== 'BUTTON' &&
            !e.target.closest('button, a, label')) {
          focusScan();
        }
      });
    }

    // Reset any stale edit/return state from previous session
    _editingSaleId = null;
    _returnMode = false;
    const _banner = document.getElementById('pos-edit-banner');
    if (_banner) _banner.style.display = 'none';
    _restoreNormalSellBtn();

    await loadFromDB();
    setPayType('cash');

    // Sync print toggle from DB
    printEnabled = DB.get('autoPrint', false);
    const tog = document.getElementById('print-toggle');
    if (tog) tog.classList.toggle('on', printEnabled);

    // Restore price mode
    priceMode = DB.get('priceMode', 'retail') === 'wholesale' ? 'wholesale' : 'retail';   // Sozlamalar -> Narx turi
    _applyPriceBadge();
    _applyPriceModeUI();
    applyPriceModeVisibility();

    // Park slots
    parkedCarts = DB.get('parkedCarts', []);
    _renderParkSlots();

    if ((allProducts.length === 0 || DB.get('sync_ep_ver') !== 'poslist2') && navigator.onLine) {
      setTimeout(() => Sync.downloadData(false), 800);
    }
  }

  function focusScan() {
    const ae = document.activeElement;
    if (ae && ae !== document.body && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName)) {
      ae.blur();
    }
  }

  // ── DATA LOADING (OFFLINE FROM INDEXEDDB) ─────────────────────────────────
  async function loadFromDB() {
    try {
      // _searchStr yo'q bo'lsa ham har doim qayta hisoblaymiz
      allProducts = (await DB.idbGetAll('products') || []).map(p => {
        p._searchStr = buildProductSearchStr(p);
        return _numify(p);   // eski versiya sinxronlagan tovarlarda qoldiq/narx satr bo'lishi mumkin
      });
      categories  = await DB.idbGetAll('categories') || [];
      customers   = await DB.idbGetAll('customers') || [];

      // Tarkibiy mahsulotlar uchun manba qoldiqlarini bog'lash
      // Masalan: Dumba → Butun qo'y (conversion.source_product_id)
      allProducts.forEach(p => {
        if (p.product_type === 'sell') {
          // conversion maydonini turli nomlar ostida qidiramiz
          const conv = p.conversion || p.conversion_data || p.recipe || null;
          if (conv) {
            const srcId = conv.source_product_id || conv.sourceProductId || conv.ingredient_id;
            const ratio = parseFloat(conv.ratio || conv.conversion_ratio || 1);
            if (srcId) {
              p._sourceProductId = srcId;
              p._conversionRatio  = ratio;
              // Manba mahsulotning hozirgi qoldig'ini topib bog'laymiz
              const src = allProducts.find(x => String(x.id) === String(srcId));
              p._sourceStock = src ? (src.stock ?? 0) : null;
            }
          }
        }
      });

      // Kategoriyalarni UI ga joylash
      const catSel = document.getElementById('pos-cat-filter');
      if (catSel) {
        while (catSel.options.length > 1) catSel.remove(1);
        categories.forEach(c => {
          const o = document.createElement('option');
          o.value = c.name; o.textContent = c.name;
          catSel.appendChild(o);
        });
      }

      // Omborlar dropdown ni yangilash
      const warehouses = DB.get('warehouses', []);
      const activeWid  = DB.get('warehouseId');
      const whSel = document.getElementById('pos-warehouse-select');
      if (whSel && warehouses.length > 0) {
        whSel.innerHTML = warehouses.map(w =>
          `<option value="${w.id}" ${String(w.id) === String(activeWid) ? 'selected' : ''}>${esc(w.name)}</option>`
        ).join('');
      }

      // 1. Avval foydalanuvchi oxirgi tanlagan (active) mijozni tiklash
      const activeCustId = DB.get('activeCustId');
      if (activeCustId && !selectedCustomer) {
        let activeC = customers.find(c => String(c.id) === String(activeCustId));
        if (!activeC) {
          // IndexedDB da yo'q bo'lsa — localStorage dan tiklash
          const savedAct = DB.get('defaultCustomer');
          if (savedAct && savedAct.name && String(savedAct.id) === String(activeCustId)) {
            activeC = { id: activeCustId, name: savedAct.name, phone: savedAct.phone || '' };
            customers.push(activeC);
          }
        }
        if (activeC) custSelect(activeC.id);
      }

      // 2. Agar hech kim tanlanmagan bo'lsa — doimiy (default) mijozni tanlash
      const defCustId = DB.get('defaultCustomerId');
      if (defCustId && !selectedCustomer) {
        let defC = customers.find(c => String(c.id) === String(defCustId));
        if (!defC) {
          const savedDefC = DB.get('defaultCustomer');
          if (savedDefC && savedDefC.name) {
            defC = { id: defCustId, name: savedDefC.name, phone: savedDefC.phone || '' };
            customers.push(defC);
          }
        }
        if (defC) custSelect(defC.id);
      }

      // Re-sync print toggle (settings may have changed while on another page)
      printEnabled = DB.get('autoPrint', false);
      const tog = document.getElementById('print-toggle');
      if (tog) tog.classList.toggle('on', printEnabled);

      renderContent();
      // Navigatsiya yoki sync dan keyin mijoz UI ni qayta tiklash
      _restoreCustomerUI();
    } catch (e) {
      console.error('Bazada xato:', e);
    }
  } // end loadFromDB

  // ── WAREHOUSE SELECTION ───────────────────────────────────────────────────
  function changeWarehouse(id) {
    if (!id) return;
    DB.set('warehouseId', id);
    const warehouses = DB.get('warehouses', []);
    const wh = warehouses.find(w => String(w.id) === String(id));
    const whName = wh ? wh.name : _t('common.warehouse', 'Ombor');
    // Dropdown ni sinxronlash
    const whSel = document.getElementById('pos-warehouse-select');
    if (whSel) whSel.value = id;
    Toast.info(_t('pos.wh_selected', `🏢 ${whName} tanlandi, tovarlar yangilanmoqda...`, { name: whName }));
    Sync.downloadData();
  }

  function cycleWarehouse() {
    const warehouses = DB.get('warehouses', []);
    if (!warehouses || warehouses.length <= 1) { Toast.info(_t('pos.wh_only_one', 'Faqat bitta ombor mavjud')); return; }
    const activeWid = DB.get('warehouseId');
    const idx = warehouses.findIndex(w => String(w.id) === String(activeWid));
    const nextIdx = (idx === -1 ? 0 : idx + 1) % warehouses.length;
    changeWarehouse(warehouses[nextIdx].id);
  }

  function renderContent() {
    renderFavBar();
    const q = currentQuery.trim().toLowerCase();
    const content = document.getElementById('pos-content');
    
    // Agar eski pos-content yo'q bo'lsa (Soft POS layout), davom etmaymiz
    if (!content) return;

    const results = allProducts.filter(p => {
      const inName    = p.name.toLowerCase().includes(q);
      const inSku     = (p.sku || '').toLowerCase().includes(q);
      const inBarcode = (p.barcode || '').includes(q);
      const inSubs    = !!p._subsStr && p._subsStr.includes(q);   // dorixona: ta'sir etuvchi modda
      const inCat     = currentCat === '' || p.category_name === currentCat;
      return (!q || inName || inSku || inBarcode || inSubs) && inCat;
    });

    if (!results.length) {
      content.innerHTML = `
        <div class="pos-empty">
          <span class="icon">🔍</span>
          <p style="font-weight:700">${_t('pos.no_prods', 'Tovarlar topilmadi')}</p>
        </div>`;
      return;
    }

    content.innerHTML = `
      <div class="pos-grid">${results.map(p => productCardHtml(p)).join('')}</div>`;
  }

  let _bottomTab = DB.get('pos_bottom_tab', null);

  function setBottomTab(tab) {
    _bottomTab = (tab === 'plu') ? 'plu' : 'fav';
    DB.set('pos_bottom_tab', _bottomTab);
    DB.set('pos_bottom_collapsed', false);   // yig'ilgan panelda bo'lim tanlansa — ochiladi
    renderFavBar();
  }

  // Pastki panel (Sevimli / Tarozili): yashirish yoki ko'rsatish, tanlov eslab qolinadi
  function toggleBottomPanel() {
    DB.set('pos_bottom_collapsed', !DB.get('pos_bottom_collapsed', false));
    renderFavBar();
  }

  function _renderPluBar(pluBar, weightProds) {
    pluBar.innerHTML = weightProds.map(p => {
      const effPlu = _effectivePlu(p);
      const hasPlu = effPlu !== null;
      const u = esc(p.unit || 'kg');
      return `
      <button type="button" class="soft-fav-card soft-plu-card" onclick="POS.openPluModal(null, ${p.id})" title="${esc(p.name)}">
        <span class="spc-plu-badge${hasPlu ? '' : ' no-plu'}">
          <span class="spc-plu-tag">${hasPlu ? 'PLU' : u}</span>
          <span class="spc-plu-num">${hasPlu ? esc(String(effPlu)) : '⚖️'}</span>
        </span>
        <span class="sfc-body">
          <span class="sfc-name">${esc(p.name)}</span>
          <span class="sfc-price">${fmt(_getPrice(p))}<span class="sfc-unit"> / ${u}</span></span>
        </span>
      </button>`;
    }).join('');
  }

  function renderFavBar() {
    const favs = DB.get('favorites_full', []);
    const weightProds = _weightProducts();
    const bar = document.getElementById('pos-fav-bar');
    const pluBar = document.getElementById('pos-plu-bar');
    if (!bar) return;

    const parentSection = bar.closest('.soft-section');
    const tabFav = document.getElementById('sec-tab-fav');
    const tabPlu = document.getElementById('sec-tab-plu');
    const cntPlu = document.getElementById('sec-plu-cnt');
    const quickWrap = document.getElementById('plu-quick-wrap');

    if (!favs.length && !weightProds.length) {
      if (parentSection) parentSection.style.display = 'none';
      return;
    }
    if (parentSection) parentSection.style.display = 'block';

    if (tabFav) tabFav.style.display = favs.length ? '' : 'none';
    if (tabPlu) tabPlu.style.display = weightProds.length ? '' : 'none';
    if (quickWrap) quickWrap.style.display = weightProds.length ? '' : 'none';
    if (cntPlu) cntPlu.textContent = String(weightProds.length);

    let effectiveTab = 'fav';
    if (favs.length && weightProds.length) effectiveTab = (_bottomTab === 'plu') ? 'plu' : 'fav';
    else if (weightProds.length) effectiveTab = 'plu';

    if (tabFav) {
      tabFav.classList.toggle('active', effectiveTab === 'fav');
      tabFav.setAttribute('aria-selected', effectiveTab === 'fav' ? 'true' : 'false');
    }
    if (tabPlu) {
      tabPlu.classList.toggle('active', effectiveTab === 'plu');
      tabPlu.setAttribute('aria-selected', effectiveTab === 'plu' ? 'true' : 'false');
    }

    const collapsed = !!DB.get('pos_bottom_collapsed', false);
    if (parentSection) parentSection.classList.toggle('is-collapsed', collapsed);
    const colBtn = document.getElementById('sec-collapse-btn');
    if (colBtn) {
      colBtn.classList.toggle('collapsed', collapsed);
      colBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      const lbl = document.getElementById('sec-collapse-lbl');
      if (lbl) lbl.textContent = collapsed ? _t('pos.panel_show', "Ko'rsatish") : _t('pos.panel_hide', 'Yashirish');
    }

    bar.style.display = !collapsed && effectiveTab === 'fav' ? 'grid' : 'none';
    if (pluBar) pluBar.style.display = !collapsed && effectiveTab === 'plu' ? 'grid' : 'none';

    if (favs.length) {
      // To'rtburchak kartochka: do'konda tovar qutisi belgisi, dorixonada dori shakli stikeri
      const STORE_ICON = '<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>';
      const ph = _pharmacy();
      bar.innerHTML = favs.map(f => {
        const p = _prodById(f.id) || f;
        const kind = ph ? _drugKind(p) : 'box';
        const iconSvg = ph ? DRUG_ICONS[kind] : STORE_ICON;
        const box = ph ? _packUnits(p)[0] : null;   // dorixona: eng katta birlik narxi (quti)
        const price = box ? `${fmt(_unitPrice(p, box))}<span class="sfc-unit"> / ${esc(box.name)}</span>` : `${fmt(_getPrice(p))}`;
        return `
        <div class="soft-fav-card" onclick="POS.addToCart(${p.id})" title="${esc(p.name)}">
          <span class="sfc-img sfc-${kind}"><svg viewBox="0 0 24 24">${iconSvg}</svg></span>
          <span class="sfc-body">
            <span class="sfc-name">${esc(p.name)}</span>
            <span class="sfc-price">${price}</span>
          </span>
        </div>`;
      }).join('');
    } else {
      bar.innerHTML = '';
    }

    if (pluBar) {
      if (weightProds.length) _renderPluBar(pluBar, weightProds);
      else pluBar.innerHTML = '';
    }
  }

  // Sevimlilar: rasm o'rnida dori shakli belgisi. Shakl kiritilgan bo'lsa (pharma.dosage_form) shundan, aks holda nomidan
  const DRUG_ICONS = {
    tab:  '<circle cx="9" cy="9" r="5.5"/><path d="M5.1 12.9l7.8-7.8"/><circle cx="17" cy="17" r="3.5"/><path d="M14.5 19.5l5-5"/>',
    cap:  '<path d="M10.5 3.5a5 5 0 0 1 7 7l-7 7a5 5 0 0 1-7-7z"/><path d="M7 7l7 7"/>',
    liq:  '<path d="M9.5 3h5M10 3v3.5L7 10v9a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-9l-3-3.5V3"/><path d="M7 14h10"/>',
    inj:  '<path d="M17 3l4 4M19 5l-3.5 3.5M15 7l2 2M15.5 8.5L8 16l-3-3 7.5-7.5M5 13l-1.5 1.5v3h3L8 16M3.5 20.5l2-2M9.5 11.5l1.5 1.5"/>',
    tube: '<path d="M9 3h6v3H9z"/><path d="M9 6h6l2.5 12.5A2 2 0 0 1 15.5 21h-7a2 2 0 0 1-2-2.5z"/><path d="M8 17h8"/>',
    box:  '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V4.5h8V7M12 10.5v6M9 13.5h6"/>',
  };
  const FORM_KIND = { tablet: 'tab', capsule: 'cap', suppository: 'cap', syrup: 'liq', drops: 'liq', solution: 'liq',
    injection: 'inj', ointment: 'tube', powder: 'box' };
  function _drugKind(p) {
    const f = p && p.pharma && p.pharma.dosage_form;
    if (FORM_KIND[f]) return FORM_KIND[f];
    const s = String((p && p.name) || '').toLowerCase();
    if (/ампул|инъек|in['ʼ]?ek|укол|шприц|д\/и/.test(s)) return 'inj';
    if (/капсул|kapsul/.test(s)) return 'cap';
    if (/мазь|крем|гель|линимент|malham|krem|\bgel\b/.test(s)) return 'tube';
    if (/сироп|sirop|раствор|eritma|суспенз|suspenz|капли|tomchi|микроклизм|mikrokliz|спрей|sprey|флакон|flakon|\d\s*(мл|ml)\b/.test(s)) return 'liq';
    if (/таб|tab|драже|draje/.test(s)) return 'tab';
    return 'box';
  }

  function productCardHtml(p) {
    const favs       = DB.get('favorites_full', []);
    const isFav      = favs.some(f => f.id === p.id);
    const isTarkibiy = p.product_type === 'sell';
    const isKgUnit   = p.unit === 'kg' || p.unit === 'litr' || p.unit === 'gr';
    const outOfStock = !isTarkibiy && !isKgUnit && p.stock <= 0;
    const lowStock   = !isTarkibiy && !isKgUnit && p.stock > 0 && p.stock <= 10;

    // Tarkibiy mahsulot uchun qoldiq hisoblash (manba mahsulot qoldig'idan)
    let tarkibiyLabel = '⭐ Tarkibiy';
    if (isTarkibiy) {
      if (p._conversionRatio && p._sourceStock != null) {
        const available = p._sourceStock / p._conversionRatio;
        if (available <= 0) {
          tarkibiyLabel = '❌ Xom-ashyo tugagan';
        } else {
          const disp = Number.isInteger(available) ? available : available.toFixed(1);
          tarkibiyLabel = `🔄 ~${disp} ${p.unit || 'ta'}`;
        }
      }
    }

    // Sozlamaga qarab: sotuv ruxsat etilganda out-of-stock klass QOLLANMAYDI
    const allowSellZero = DB.get('allowSellZeroStock', true);
    // outOfStock CSS klass faqat taqiqlanganda — cursor:not-allowed ni oldini olish uchun
    const outOfStockCss = outOfStock && !allowSellZero;
    const expHtml = _expiryBadges(p);   // dorixona: yaroqlilik muddati (boshqa korxonada bo'sh)
    // Dorixona: ta'sir etuvchi modda, retsept/nazorat belgisi, qoldiq "2 quti 5 dona" ko'rinishida, analoglar
    const ph = _pharmacy();
    const subs = ph && Array.isArray(p.substances) ? p.substances.map(s => s.name_uz || s.name_lat || s.name_ru).filter(Boolean).join(', ') : '';
    const rxHtml = ph ? _rxBadges(p) : '';
    const stockTxt = (ph && p.stock_display) ? esc(p.stock_display) : `${fmtNum(p.stock)} ${p.unit||'ta'}`;

    return `
      <div class="product-card ${outOfStockCss ? 'out-of-stock' : ''}"
           onclick="${isKgUnit ? `POS.openKgDialog(${p.id})` : `POS.addToCart(${p.id})`}"
           title="${esc(p.name)}">
        <button class="fav-star ${isFav ? 'active' : ''}"
          onclick="event.stopPropagation();POS.toggleFav(${p.id})"
          title="${isFav ? 'Sevimlilardan olib tashlash' : 'Sevimlilarga qo\'shish'}">⭐</button>
        ${p.category_name ? `<span class="pc-cat">${esc(p.category_name)}</span>` : ''}
        <div class="pc-name">${esc(p.name)}</div>
        ${subs ? `<div class="pc-subs" title="Ta'sir etuvchi modda">${esc(subs)}</div>` : ''}
        ${rxHtml ? `<div class="pc-exp">${rxHtml}</div>` : ''}
        <div class="pc-price">${fmt(_getPrice(p))}</div>
        <div class="pc-stock ${lowStock ? 'low' : ''}">
          ${isTarkibiy ? tarkibiyLabel
            : outOfStock
              ? (allowSellZero ? _t('pos.stock_zero_allow', '⚠️ Tugagan (sotiladi)') : _t('pos.stock_zero_deny', '❌ Tugagan'))
              : lowStock ? `⚠️ ${stockTxt}` : `✓ ${stockTxt}`}
        </div>
        ${expHtml || ph ? `<div class="pc-exp">${expHtml}${ph ? `<button class="ph-analog-btn" onclick="event.stopPropagation();POS.openAnalogs(${p.id})" title="Analoglar" tabindex="-1">Analog</button>` : ''}</div>` : ''}
      </div>`;
  }

  // ── SEARCH ────────────────────────────────────────────────────────────────
  function onSearchInput(val) {
    currentQuery = val;
    const clearBtn = document.getElementById('search-clear-btn');
    if (clearBtn) clearBtn.style.display = val ? 'block' : 'none';
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderContent(), 150);
  }

  function clearSearch() {
    const input = document.getElementById('pos-search');
    if (input) input.value = '';
    currentQuery = '';
    const clearBtn = document.getElementById('search-clear-btn');
    if (clearBtn) clearBtn.style.display = 'none';
    renderContent();
    input && input.focus();
  }

  function searchKey(e) {
    if (e.key === 'Enter') {
      const val = e.target.value.trim();
      if (parseMarkings(val)) { handleScan(val); clearSearch(); return; }
      if (/^\d{8,}$/.test(val)) {
        const found = allProducts.find(p => p.barcode === val);
        if (found) {
          addToCart(found.id); clearSearch();
        } else {
          const activeWid = DB.get('warehouseId') || null;
          API.products.barcode(val, activeWid)
            .then(p => { 
              if (p) { 
                if (!_prodById(p.id)) allProducts.push(p);
                addToCart(p.id); 
                clearSearch(); 
              } 
            })
            .catch(() => Toast.error(_t('pos.barcode_not_found', `Barkod topilmadi: ${val}`, { val })));
        }
        e.target.value = '';
      }
    }
    if (e.key === 'Escape') clearSearch();
  }

  function filterCat(cat) {
    currentCat = cat;
    renderContent();
  }

  // ── FAVORITES ─────────────────────────────────────────────────────────────
  function toggleFav(id) {
    const p = _prodById(id);
    if (!p) return;
    
    let favs = DB.get('favorites_full', []);
    const exists = favs.find(f => f.id === id);
    
    if (exists) {
      favs = favs.filter(f => f.id !== id);
      Toast.info(_t('pos.fav_removed', 'Sevimlilardan olib tashlandi'));
    } else {
      favs.push(p);
      Toast.success(_t('pos.fav_added', "Sevimlilarga qo'shildi ⭐"));
    }
    DB.set('favorites_full', favs);
    renderContent();
  }

  // ── CART ──────────────────────────────────────────────────────────────────
  // Mijozni DBdan sinxron tiklash (race condition & IndexedDB miss uchun)
  function _tryAutoSelectCustomer() {
    if (selectedCustomer) return true;

    // 1. activeCustId dan tiklash
    const activeCustId = DB.get('activeCustId');
    if (activeCustId) {
      let c = customers.find(x => String(x.id) === String(activeCustId));
      if (!c) {
        // IndexedDB da yo'q — localStorage backupdan olamiz
        const saved = DB.get('defaultCustomer');
        if (saved && saved.name) {
          c = { id: activeCustId, name: saved.name, phone: saved.phone || '' };
          if (!customers.find(x => String(x.id) === String(c.id))) customers.push(c);
        }
      }
      if (c) { custSelect(c.id); return !!selectedCustomer; }
    }

    // 2. defaultCustomerId dan tiklash
    const defCustId = DB.get('defaultCustomerId');
    if (defCustId) {
      let defC = customers.find(x => String(x.id) === String(defCustId));
      if (!defC) {
        const savedDefC = DB.get('defaultCustomer');
        if (savedDefC && savedDefC.name) {
          defC = { id: defCustId, name: savedDefC.name, phone: savedDefC.phone || '' };
          if (!customers.find(x => String(x.id) === String(defC.id))) customers.push(defC);
        }
      }
      if (defC) { custSelect(defC.id); return !!selectedCustomer; }
    }

    return false;
  }

  // unit: undefined — dorixonada quti/blister tanlash oynasi chiqishi mumkin; null — asosiy birlik (dona);
  // birlik obyekti — shu qadoq birligida (faqat dorixona). qty — qo'shiladigan miqdor (standart 1)
  // ── O'lchamli (variantli) tovar: linoleum 2,5 m / 3 m, bo'yoq 0,8 kg / 2,5 kg ─────────────────────
  // Asosiy (yoki bir nechta o'lchamda bir xil) shtrix-kod skanerlansa tovar chaqiriladi va o'lcham tanlanadi;
  // o'lchamning o'z kodi skanerlansa — o'sha o'lcham darhol savatga.
  function _variantsOf(p) { return p && Array.isArray(p.variants) ? p.variants.filter(v => v && v.id != null) : []; }
  function _variantPrice(p, v) {
    if (priceMode === 'wholesale') {
      const w = Number(v.wholesale_price);
      if (w > 0) return w;
    }
    const sp = Number(v.sale_price);
    return sp > 0 ? sp : _getPrice(p);
  }
  // Kod aniq bitta o'lchamniki bo'lsa {p, v}; asosiy shtrix-kod yoki bir nechta o'lchamda bir xil kod — null
  function _variantByCode(code) {
    const c = String(code || '').trim();
    if (!c) return null;
    let hit = null, n = 0;
    for (const p of allProducts) {
      for (const v of _variantsOf(p)) {
        if (String(v.barcode || '').trim() === c || String(v.sku || '').trim() === c) { hit = { p, v }; n++; }
      }
    }
    if (n !== 1) return null;
    return String(hit.p.barcode || '').trim() === c ? null : hit;
  }
  function _addVariantToCart(p, v, qty) {
    if (!selectedCustomer) _tryAutoSelectCustomer();
    const _q = Number(qty) > 0 ? Number(qty) : 1;
    const activeWid    = DB.get('warehouseId') || null;
    const activeWhName = DB.get('warehouses', []).find(w => String(w.id) === String(activeWid))?.name || '';
    const inCart = cart.filter(i => String(i.product_id) === String(p.id) && String(i.variant_id) === String(v.id))
      .reduce((s, i) => s + i.quantity, 0);
    if (v.stock != null && _stockBlocked({ ...p, stock: Number(v.stock) }, inCart + _q)) {
      Toast.error(_t('pos.stock_low', '{name}: omborda yetarli emas (qoldiq {stock})', { name: `${p.name} · ${v.name}`, stock: v.stock }));
      return;
    }
    if (v.stock != null && Number(v.stock) <= 0) {
      Toast.warning(_t('pos.stock_zero_warn', `⚠️ ${p.name}: qoldig'i tugagan, baribir qo'shildi.`, { name: `${p.name} · ${v.name}` }));
    }
    const idx = cart.findIndex(i => String(i.product_id) === String(p.id) && String(i.variant_id) === String(v.id)
      && String(i.warehouse_id) === String(activeWid));
    if (idx !== -1) {
      const ex = cart.splice(idx, 1)[0];
      ex.quantity += _q;
      cart.unshift(ex);
    } else {
      cart.unshift({
        product_id:     p.id,
        variant_id:     v.id,
        variant_name:   v.name,
        name:           `${p.name} · ${v.name}`,
        sku:            v.sku || p.sku || '',
        unit_price:     _variantPrice(p, v),
        quantity:       _q,
        unit:           p.unit || '',
        warehouse_id:   activeWid,
        warehouse_name: activeWhName,
        barcode:        v.barcode || p.barcode || '',
        spic:           p.mxik_code || p.spic || '',
        package_code:   String(p.parent_code || p.unit_id || p.package_code || ''),
        vat_percent:    p.vat_percent ?? null,
        labels:         [],
      });
    }
    renderCart();
    calcTotals();
    setTimeout(() => focusScan(), 50);
  }

  // O'lcham tanlash oynasi (↑ ↓ tanlash, Enter savatga, 1-9 tez tanlash, Esc bekor)
  let _variantPickClose = null;
  function _openVariantPick(p, qty) {
    if (_variantPickClose) _variantPickClose();
    const opts = _variantsOf(p);
    if (!opts.length) return;
    let sel = 0;
    const baseName = p.unit || _t('common.unit_pcs', 'dona');
    const overlay = document.createElement('div');
    overlay.id = 'variant-pick-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9000;display:flex;align-items:center;justify-content:center;';
    const draw = () => {
      overlay.innerHTML = `
      <div style="background:#fff;border-radius:16px;padding:24px 28px;width:420px;max-height:86vh;display:flex;flex-direction:column;box-shadow:0 24px 60px rgba(0,0,0,.25);">
        <div style="font-size:11px;font-weight:800;color:#94a3b8;text-transform:uppercase;letter-spacing:.5px;">${_t('pos.variant_pick_hdr', "O'lchamni tanlang")}</div>
        <div style="font-size:18px;font-weight:800;color:#0f172a;margin:2px 0 14px;">${esc(p.name)}</div>
        <div style="overflow-y:auto;">
        ${opts.map((v, i) => `
          <button type="button" class="vp-opt" data-i="${i}" tabindex="-1"
            style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 16px;margin-bottom:8px;border-radius:12px;border:2px solid ${i === sel ? '#0560ff' : '#e2e8f0'};background:${i === sel ? '#eef4ff' : '#fff'};cursor:pointer;text-align:left;">
            <span style="display:flex;align-items:center;gap:10px;">
              ${i < 9 ? `<kbd style="min-width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;border-radius:6px;background:#f1f5f9;color:#475569;font-size:12px;font-weight:800;">${i + 1}</kbd>` : ''}
              <span>
                <span style="display:block;font-size:16px;font-weight:800;color:#0f172a;">${esc(v.name)}</span>
                <span style="display:block;font-size:12px;font-weight:600;color:${Number(v.stock) > 0 ? '#64748b' : '#dc2626'};">${_t('pos.stock_short', 'Qoldiq: {val}', { val: fmtNum(Number(v.stock) || 0) + ' ' + esc(baseName) })}</span>
              </span>
            </span>
            <span style="font-size:16px;font-weight:900;color:#0560ff;white-space:nowrap;">${fmt(_variantPrice(p, v))}</span>
          </button>`).join('')}
        </div>
        <div style="font-size:12px;color:#94a3b8;text-align:center;margin-top:6px;">${_t('pos.variant_modal_hint', '↑ ↓ yoki 1-9 tanlash · Enter savatga · Esc bekor')}</div>
      </div>`;
    };
    const close = () => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      _variantPickClose = null;
      setTimeout(() => focusScan(), 50);
    };
    const confirm = (i) => {
      const v = opts[i != null ? i : sel];
      close();
      if (v) _addVariantToCart(p, v, qty);
    };
    let buf = '', last = 0;
    const onKey = (e) => {
      const now = Date.now();
      const fast = now - last < 60;
      last = now;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); e.stopPropagation();
        sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
        draw();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        const code = buf;
        buf = '';
        if (code.length >= 3) { close(); setTimeout(() => handleScan(code), 0); return; }   // skaner kodi keldi
        confirm();
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault(); e.stopPropagation();
        buf = fast ? buf + e.key : e.key;
        // qo'lda bosilgan bitta raqam (skaner emas) — tez tanlash
        if (!fast && /^[1-9]$/.test(e.key) && Number(e.key) <= opts.length) {
          setTimeout(() => { if (buf === e.key && _variantPickClose === close) confirm(Number(e.key) - 1); }, 80);
        }
      }
    };
    overlay.addEventListener('click', e => {
      if (e.target === overlay) { close(); return; }
      const b = e.target.closest('.vp-opt');
      if (b) confirm(Number(b.dataset.i));
    });
    draw();
    document.body.appendChild(overlay);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    window.addEventListener('keydown', onKey, true);
    _variantPickClose = close;
  }

  function addToCart(productId, unit, qty, variant) {
    // Mijoz yo'q bo'lsa DBdan tiklash (silent, bloklamaymiz)
    if (!selectedCustomer) _tryAutoSelectCustomer();

    let p = _prodById(productId);
    if (!p) {
      const favs = DB.get('favorites_full', []);
      p = favs.find(x => x.id === productId);
    }
    if (!p) { Toast.error(_t('pos.no_product', 'Bu tovar mavjud emas')); return; }
    // O'lchamli tovar: o'lcham berilgan bo'lsa o'sha, aks holda tanlash oynasi
    if (_variantsOf(p).length) {
      if (variant) _addVariantToCart(p, variant, qty);
      else _openVariantPick(p, qty);
      return;
    }

    // kg/litr mahsulotlar uchun vazn kiritish darchasini ochamiz
    const isKgUnit = isWeightUnit(p.unit);
    if (isKgUnit) { openKgDialog(productId); return; }

    const _q = Number(qty) > 0 ? Number(qty) : 1;
    // Dorixona: quti va blister bor dori — qanday sotilishini (quti / blister / dona) so'raymiz
    if (unit === undefined && _needsUnitPick(p)) { _openUnitPick(p, _q); return; }
    if (unit && (Number(unit.ratio) || 1) > 1) { _addUnitToCart(p, unit, _q); return; }

    {
      const _inCart = cart.filter(i => String(i.product_id) === String(p.id)).reduce((s, i) => s + i.quantity * (i._ratio || 1), 0);
      if (_stockBlocked(p, _inCart + _q)) { Toast.error(_t('pos.stock_low', `${p.name}: omborda yetarli emas (qoldiq ${p.stock})`, { name: p.name, stock: p.stock })); _autoAnalogs(p); return; }
    }
    // Qoldiq tekshiruvi — sozlamada ruxsat berilgan bo'lsa faqat ogohlantirish
    if (p.stock != null && p.stock <= 0) {
      Toast.warning(_t('pos.stock_zero_warn', `⚠️ ${p.name}: qoldig'i tugagan, baribir qo'shildi.`, { name: p.name }));
      _autoAnalogs(p);   // dorixona: analoglar taklif qilinadi
    }

    // Faol ombor ma'lumotlarini olamiz
    const activeWid = DB.get('warehouseId') || null;
    const warehouses = DB.get('warehouses', []);
    const activeWhName = warehouses.find(w => String(w.id) === String(activeWid))?.name || '';

    // Faqat ayni tovar VA ayni ombor mos kelsagina miqdorni oshiramiz (dorixonaning quti/blister qatori alohida)
    const existingIdx = cart.findIndex(i => String(i.product_id) === String(p.id) && String(i.warehouse_id) === String(activeWid) && !i.pack_unit_id);
    if (existingIdx !== -1) {
      // Mavjud tovarni boshga ko'chirib miqdorini oshiramiz
      const existing = cart.splice(existingIdx, 1)[0];
      existing.quantity += _q;
      cart.unshift(existing);
    } else {
      cart.unshift({
        product_id:     p.id,
        name:           p.name,
        sku:            p.sku            || '',
        unit_price:     _getPrice(p),
        quantity:       _q,
        unit:           p.unit           || '',
        warehouse_id:   activeWid,
        warehouse_name: activeWhName,
        // ── Fiskal maydonlar (Hippo Communicator uchun) ──
        barcode:        p.barcode        || '',
        spic:           p.mxik_code      || p.spic        || '',  // MXIK/IKPU kodi
        package_code:   String(p.parent_code || p.unit_id || p.package_code || ''), // O'lchov birlik kodi
        vat_percent:    p.vat_percent    ?? null,                   // null = DB default ishlatiladi
        labels:         p.labels         || [],                     // Markirifka
      });
    }
    renderCart();
    calcTotals();
    setTimeout(() => focusScan(), 50);
  }

  // Dorixona: qadoq birligi (quti/blister) qatori — miqdor shu birlikda, serverga unit_id bilan yuboriladi
  function _cartUnitLine(p, u, qty, labels) {
    const activeWid    = DB.get('warehouseId') || null;
    const activeWhName = DB.get('warehouses', []).find(w => String(w.id) === String(activeWid))?.name || '';
    return {
      product_id:     p.id,
      name:           p.name           || '—',
      sku:            p.sku            || '',
      unit_price:     _unitPrice(p, u),
      quantity:       qty,
      unit:           u.name,
      warehouse_id:   activeWid,
      warehouse_name: activeWhName,
      pack_unit_id:   u.id,
      _ratio:         Number(u.ratio) || 1,
      base_unit:      p.unit           || 'dona',
      // ── Fiskal maydonlar ──
      barcode:        u.barcode        || p.barcode || '',
      spic:           p.mxik_code      || p.spic    || '',
      package_code:   String(p.parent_code || p.unit_id || p.package_code || ''),
      vat_percent:    p.vat_percent    ?? null,
      labels:         labels           || [],
    };
  }

  // Asosiy birlik (dona) qatori — addToCart dagi bilan bir xil maydonlar
  function _cartBaseLine(p, qty, labels) {
    const activeWid    = DB.get('warehouseId') || null;
    const activeWhName = DB.get('warehouses', []).find(w => String(w.id) === String(activeWid))?.name || '';
    return {
      product_id:     p.id,
      name:           p.name           || '—',
      sku:            p.sku            || '',
      unit_price:     _getPrice(p),
      quantity:       qty,
      unit:           p.unit           || '',
      warehouse_id:   activeWid,
      warehouse_name: activeWhName,
      barcode:        p.barcode        || '',
      spic:           p.mxik_code      || p.spic    || '',
      package_code:   String(p.parent_code || p.unit_id || p.package_code || ''),
      vat_percent:    p.vat_percent    ?? null,
      labels:         labels           || [],
    };
  }

  // Omborda butun quti yo'q, faqat ochilgan quti bor (pos-list full_boxes / loose_units). Cheklov emas: skanerda quti
  // o'rniga kichik birlik taklif qilinadi, savatda quti tanlash mumkin. Qoldiq umuman yo'q bo'lsa — quti
  function _openedBoxOnly(p) {
    return !!p && p.full_boxes != null && Number(p.full_boxes) < 1 && Number(p.loose_units) > 0;
  }

  // Skanerda birlik o'zi tanlanadi: quti -> blister -> dona (null); savatda birlikni almashtirish mumkin
  function _scanUnit(p, skipId) {
    const pack = Number(_packRatio(p)) || 0;
    for (const u of _packUnits(p)) {
      if (skipId != null && String(u.id) === String(skipId)) continue;
      if (_openedBoxOnly(p) && pack && (Number(u.ratio) || 1) >= pack) continue;
      return u;
    }
    return null;
  }

  function _addUnitToCart(p, u, qty) {
    const ratio = Number(u.ratio) || 1;
    if (_stockBlocked(p, _cartBase(p.id) + qty * ratio)) { Toast.error(_t('pos.stock_low', '{name}: omborda yetarli emas (qoldiq {stock})', { name: p.name, stock: p.stock })); _autoAnalogs(p); return; }
    if (p.stock != null && p.stock <= 0) { Toast.warning(_t('pos.stock_zero_warn', "⚠️ {name}: qoldig'i tugagan, baribir qo'shildi.", { name: p.name })); _autoAnalogs(p); }
    const activeWid = DB.get('warehouseId') || null;
    const idx = cart.findIndex(i => String(i.product_id) === String(p.id) && String(i.warehouse_id) === String(activeWid)
      && String(i.pack_unit_id || '') === String(u.id));
    if (idx !== -1) {
      const existing = cart.splice(idx, 1)[0];
      existing.quantity += qty;
      cart.unshift(existing);
    } else {
      cart.unshift(_cartUnitLine(p, u, qty));
    }
    renderCart();
    calcTotals();
    Toast.success(_t('pos.added_unit', "✅ {name}: {qty} {unit} savatga qo'shildi", { name: p.name, qty, unit: u.name }));
    setTimeout(() => focusScan(), 50);
  }

  // Dorixona: quti / blister / dona tanlash oynasi (↑ ↓ — tanlash, Enter — savatga, Esc — bekor).
  // Oyna ochiq paytda skaner kodi kelsa: joriy tanlov savatga qo'shiladi va yangi kod odatdagidek qayta ishlanadi
  let _unitPickClose = null;
  function _openUnitPick(p, qty) {
    if (_unitPickClose) _unitPickClose();
    const baseName = p.unit || _t('common.unit_pcs', 'dona');
    const opts = [
      ..._packUnits(p).map(u => ({ unit: u, name: u.name, ratio: Number(u.ratio) || 1, price: _unitPrice(p, u) })),
      { unit: null, name: baseName, ratio: 1, price: _getPrice(p) },
    ];
    let sel = 0;
    const expHtml = _expiryBadges(p);
    const overlay = document.createElement('div');
    overlay.id = 'unit-pick-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9000;display:flex;align-items:center;justify-content:center;';
    const draw = () => {
      overlay.innerHTML = `
      <div style="background:#fff;border-radius:16px;padding:24px 28px;width:380px;box-shadow:0 24px 60px rgba(0,0,0,.25);">
        <div style="font-size:11px;font-weight:800;color:#94a3b8;text-transform:uppercase;letter-spacing:.5px;">${_t('pos.unit_pick_hdr', 'Qanday sotiladi?')}</div>
        <div style="font-size:18px;font-weight:800;color:#0f172a;margin:2px 0 6px;">${esc(p.name)}</div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:14px;font-size:12px;font-weight:600;color:#64748b;">
          ${expHtml}<span>${_t('pos.stock_short', 'Qoldiq: {val}', { val: fmtNum(p.stock) + ' ' + esc(baseName) })}</span>
        </div>
        ${opts.map((o, i) => `
          <button type="button" class="up-opt" data-i="${i}" tabindex="-1"
            style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px;margin-bottom:8px;border-radius:12px;border:2px solid ${i === sel ? '#0560ff' : '#e2e8f0'};background:${i === sel ? '#eef4ff' : '#fff'};cursor:pointer;text-align:left;">
            <span>
              <span style="display:block;font-size:16px;font-weight:800;color:#0f172a;">${esc(o.name)}</span>
              ${o.ratio > 1 ? `<span style="display:block;font-size:12px;font-weight:600;color:#64748b;">${fmtNum(o.ratio)} ${esc(baseName)}</span>` : ''}
            </span>
            <span style="font-size:16px;font-weight:900;color:#0560ff;white-space:nowrap;">${fmt(o.price)}</span>
          </button>`).join('')}
        <div style="font-size:12px;color:#94a3b8;text-align:center;margin-top:6px;">${_t('pos.unit_modal_hint', '↑ ↓ tanlash · Enter savatga · Esc bekor')}</div>
      </div>`;
    };
    let buf = '', last = 0;
    const close = () => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      _unitPickClose = null;
      setTimeout(() => focusScan(), 50);
    };
    const confirm = (i) => {
      const o = opts[i != null ? i : sel];
      close();
      if (!o) return;
      if (o.unit) _addUnitToCart(p, o.unit, qty);
      else addToCart(p.id, null, qty);
    };
    const onKey = (e) => {
      const now = Date.now();
      const fast = now - last < 60;
      last = now;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); e.stopPropagation();
        sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
        draw();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        const code = buf;
        buf = '';
        confirm();
        if (code.length >= 3) setTimeout(() => handleScan(code), 0);
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault(); e.stopPropagation();
        buf = fast ? buf + e.key : e.key;
      }
    };
    overlay.addEventListener('click', e => {
      if (e.target === overlay) { close(); return; }
      const b = e.target.closest('.up-opt');
      if (b) confirm(Number(b.dataset.i));
    });
    draw();
    document.body.appendChild(overlay);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    window.addEventListener('keydown', onKey, true);
    _unitPickClose = close;
  }

  // Dorixona: savat qatorida birlikni almashtirish (quti <-> blister <-> dona). Narx qayta hisoblanadi,
  // miqdor butun songa to'g'ri kelsa saqlanadi, aks holda 1
  // keepAmount: dori miqdori saqlanadi (butun quti yo'q: 1 quti -> 30 dona). Aks holda savatdagi tanlagich:
  // soni o'zgarmaydi, narx tanlangan birlikniki bo'ladi (1 quti -> 1 blister -> 1 dona)
  function switchUnit(idx, unitIdRaw, keepAmount) {
    const it = cart[idx];
    const p = it && _prodById(it.product_id);
    if (!it || !p) return;
    const unit = unitIdRaw ? _packUnits(p).find(u => String(u.id) === String(unitIdRaw)) || null : null;
    if (String(it.pack_unit_id || '') === String(unit ? unit.id : '')) return;
    const newRatio = unit ? Number(unit.ratio) || 1 : 1;
    const q = keepAmount ? (it.quantity * (it._ratio || 1)) / newRatio : it.quantity;
    let qty = Number.isInteger(q) && q >= 1 ? q : 1;
    const line = unit ? _cartUnitLine(p, unit, qty, it.labels) : _cartBaseLine(p, qty, it.labels);
    line.warehouse_id = it.warehouse_id;
    line.warehouse_name = it.warehouse_name;
    if (_stockBlocked(p, _cartBase(p.id, idx) + qty * newRatio)) {
      Toast.error(_t('pos.stock_low', '{name}: omborda yetarli emas (qoldiq {stock})', { name: p.name, stock: p.stock })); renderCart(); return;
    }
    // Qutidan bo'lib sotishda markirovka kodi ko'pi bilan 1 ta (ochilgan quti kodi)
    const pack = _packRatio(p);
    if (!(unit && pack && newRatio >= pack)) line.labels = (line.labels || []).slice(0, 1);
    _trimMarks(line);
    // Shu birlikdagi qator allaqachon bo'lsa — birlashtiramiz
    const dup = cart.findIndex((x, k) => k !== idx && String(x.product_id) === String(p.id)
      && String(x.warehouse_id) === String(line.warehouse_id) && String(x.pack_unit_id || '') === String(line.pack_unit_id || ''));
    if (dup !== -1) {
      cart[dup].quantity += line.quantity;
      cart[dup].labels = [...(cart[dup].labels || []), ...(line.labels || [])];
      cart.splice(idx, 1);
    } else {
      cart[idx] = line;
    }
    renderCart();
    calcTotals();
    setTimeout(() => focusScan(), 50);
  }

  // ── Dorixona: analoglar (GET /products/{id}/analogs). Qoldiq yo'q bo'lsa o'zi taklif qilinadi ─────────
  let _analogSeq = 0;
  function _autoAnalogs(p) {
    if (!p || !_pharmacy() || !navigator.onLine) return;
    if ((p.product_type || 'stock') !== 'stock' || Number(p.stock) > 0) return;
    if (document.getElementById('analog-overlay')) return;
    openAnalogs(p.id, true);
  }
  function openAnalogs(productId, auto) {
    if (!_pharmacy()) return;
    if (!navigator.onLine) { if (!auto) Toast.warning(_t('pos.analog_need_net', 'Analoglar uchun internet kerak')); return; }
    const p = _prodById(productId) || { id: productId, name: '' };
    const seq = ++_analogSeq;
    API.products.analogs(productId).then(list => {
      if (seq !== _analogSeq) return;
      const items = Array.isArray(list) ? list : [];
      if (!items.length) { if (!auto) Toast.info(_t('pos.analog_none', 'Analog topilmadi')); return; }
      _showAnalogs(p, items, auto);
    }).catch(e => { if (!auto) Toast.error(_t('pos.analog_err', 'Analoglar: {err}', { err: e.message })); });
  }
  function _showAnalogs(p, items, auto) {
    document.getElementById('analog-overlay')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'analog-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9000;display:flex;align-items:center;justify-content:center;';
    const rows = items.map((a, i) => {
      const qty = a.valid_quantity ?? a.stock_quantity ?? 0;
      const meta = [a.dosage_form, a.strength, a.manufacturer].filter(Boolean).map(esc).join(' · ');
      return `
        <button type="button" class="an-row" data-i="${i}" tabindex="-1"
          style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;margin-bottom:6px;border-radius:10px;border:1.5px solid #e2e8f0;background:${Number(qty) > 0 ? '#fff' : '#f8fafc'};cursor:pointer;text-align:left;">
          <span style="min-width:0;">
            <span style="display:block;font-size:15px;font-weight:800;color:#0f172a;">${esc(a.name)} ${_rxBadges(a)}</span>
            ${meta ? `<span style="display:block;font-size:12px;color:#64748b;">${meta}</span>` : ''}
            <span style="display:flex;flex-wrap:wrap;gap:4px;margin-top:3px;font-size:12px;font-weight:700;color:${Number(qty) > 0 ? '#047857' : '#b91c1c'};">
              ${Number(qty) > 0 ? _t('pos.stock_short', 'Qoldiq: {val}', { val: fmtNum(qty) + ' ' + esc(a.unit || _t('common.unit_pcs', 'dona')) }) : _t('pos.stock_zero', "Qoldiq yo'q")} ${_expiryBadges(a)}
            </span>
          </span>
          <span style="font-size:15px;font-weight:900;color:#0560ff;white-space:nowrap;">${fmt(a.sale_price)}</span>
        </button>`;
    }).join('');
    overlay.innerHTML = `
      <div style="background:#fff;border-radius:16px;padding:22px 24px;width:520px;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 24px 60px rgba(0,0,0,.25);">
        <div style="font-size:18px;font-weight:900;color:#0f172a;">${_t('pos.analogs_title', 'Analoglar')}</div>
        <div style="font-size:13px;color:#64748b;margin:2px 0 12px;">${auto ? _t('pos.analogs_sub', "Qoldiq yo'q. {name} o'rniga:", { name: esc(p.name) }) : esc(p.name)}</div>
        <div style="overflow-y:auto;flex:1;">${rows}</div>
        <button type="button" class="an-close" style="margin-top:10px;padding:10px;border-radius:8px;border:1.5px solid #e2e8f0;background:#fff;font-weight:700;color:#475569;cursor:pointer;">${_t('pos.close_esc', 'Yopish (Esc)')}</button>
      </div>`;
    const close = () => { window.removeEventListener('keydown', onKey, true); overlay.remove(); setTimeout(() => focusScan(), 50); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    overlay.addEventListener('click', e => {
      if (e.target === overlay || e.target.closest('.an-close')) { close(); return; }
      const b = e.target.closest('.an-row');
      if (!b) return;
      const a = items[Number(b.dataset.i)];
      close();
      if (!a) return;
      if (!_prodById(a.id)) {
        allProducts.push({
          id: a.id, name: a.name, barcode: a.barcode || '', unit: a.unit || 'dona', sale_price: a.sale_price || 0,
          wholesale_price: a.sale_price || 0, stock: a.valid_quantity ?? a.stock_quantity ?? 0, labels: [],
          nearest_expiry: a.nearest_expiry, expiry_warn: a.expiry_warn, is_rx: a.is_rx, control_class: a.control_class,
          _searchStr: `${a.name || ''} ${a.barcode || ''}`.toLowerCase(),
        });
      }
      addToCart(a.id);
    });
    document.body.appendChild(overlay);
    window.addEventListener('keydown', onKey, true);
  }

  // ── Dorixona: retsept va nazorat belgilari ─────────────────────────────────────
  const CONTROL_LABELS = { potent: "Kuchli ta'sirli", psychotropic: 'Psixotrop', narcotic: 'Narkotik', precursor: 'Prekursor' };
  function _isControlled(p) { return !!(p && p.control_class && p.control_class !== 'none'); }
  function _rxBadges(p) {
    if (!p || !_pharmacy()) return '';
    let html = '';
    if (p.is_rx) html += '<span class="ph-badge ph-rx" title="Retsept bilan sotiladi">Retsept</span>';
    if (_isControlled(p)) html += `<span class="ph-badge ph-ctrl" title="Nazoratdagi dori">${esc(CONTROL_LABELS[p.control_class] || p.control_class)}</span>`;
    return html;
  }

  // ── Dorixona: retsept oynasi (to'lovdan oldin). rx_mode "warn" — retseptsiz sotish sabab bilan, "block" — taqiq ──
  const RX_BLANKS = [['simple', 'Oddiy blank'], ['form_107', '107-shakl'], ['form_148', '148-shakl'], ['special', 'Maxsus blank']];
  let _rxData = {};      // { product_id: { mode: 'rx'|'norx', number, issued_at, doctor, clinic, patient, blank_type } }
  let _rxReason = '';
  function _rxMode() { return 'warn'; }   // dorixonada sotuv cheklanmaydi: retsept ixtiyoriy
  function _todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  // Savatdagi retseptli yoki nazoratdagi dorilar (har dori bir marta)
  function _rxItems() {
    if (!_pharmacy()) return [];
    const seen = new Set();
    const out = [];
    cart.forEach(i => {
      const p = _prodById(i.product_id);
      if (p && (p.is_rx || _isControlled(p)) && !seen.has(p.id)) { seen.add(p.id); out.push(p); }
    });
    return out;
  }
  function _rxItemMode(p) { return _isControlled(p) || _rxMode() === 'block' ? 'rx' : ((_rxData[p.id] || {}).mode || 'rx'); }
  // So'rovga qo'shiladigan maydonlar: { prescriptions, rx_override_reason }. Retsept ixtiyoriy: faqat kassir kiritgan
  // (hech bo'lmasa bitta maydoni to'ldirilgan) retseptlar yuboriladi
  function _rxPayload(items) {
    const prescriptions = [];
    let needReason = false;
    for (const p of items) {
      const d = _rxData[p.id] || {};
      if (_rxItemMode(p) === 'norx') { needReason = true; continue; }
      if (![d.number, d.doctor, d.clinic, d.issued_at].some(v => String(v || '').trim())) continue;
      prescriptions.push({
        product_id: p.id,
        number: String(d.number || '').trim(),
        issued_at: d.issued_at,
        doctor: String(d.doctor || '').trim(),
        clinic: String(d.clinic || '').trim(),
        patient: String(d.patient || '').trim() || undefined,
        blank_type: _isControlled(p) ? (d.blank_type || 'form_107') : (d.blank_type || 'simple'),
      });
    }
    const out = {};
    if (prescriptions.length) out.prescriptions = prescriptions;
    if (needReason && String(_rxReason || '').trim()) out.rx_override_reason = String(_rxReason).trim();
    return out;
  }
  function _openRxModal(message, onOk) {
    const items = _rxItems();
    if (!items.length) { onOk && onOk(); return; }
    document.getElementById('rx-overlay')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'rx-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9000;display:flex;align-items:center;justify-content:center;';
    const mode = _rxMode();
    const inp = 'width:100%;padding:8px 10px;border:1.5px solid #e2e8f0;border-radius:8px;font-size:14px;outline:none;';
    const lbl = 'display:block;font-size:11px;font-weight:800;color:#94a3b8;text-transform:uppercase;letter-spacing:.4px;margin-bottom:3px;';
    const blocks = items.map(p => {
      const d = _rxData[p.id] || {};
      const ctrl = _isControlled(p);
      const canNoRx = !ctrl && mode === 'warn';
      const m = _rxItemMode(p);
      const blanks = RX_BLANKS.filter(([v]) => !(ctrl && v === 'simple'))
        .map(([v, t]) => `<option value="${v}" ${(d.blank_type || (ctrl ? 'form_107' : 'simple')) === v ? 'selected' : ''}>${t}</option>`).join('');
      return `
        <div class="rx-item" data-pid="${p.id}" style="border:1.5px solid #e2e8f0;border-radius:12px;padding:12px 14px;margin-bottom:10px;">
          <div style="font-size:15px;font-weight:800;color:#0f172a;margin-bottom:6px;">${esc(p.name)} ${_rxBadges(p)}</div>
          ${canNoRx ? `
          <div style="display:flex;gap:16px;margin-bottom:8px;font-size:13px;font-weight:700;color:#334155;">
            <label style="cursor:pointer;"><input type="radio" name="rx-mode-${p.id}" value="rx" ${m === 'rx' ? 'checked' : ''}/> Retsept bilan</label>
            <label style="cursor:pointer;"><input type="radio" name="rx-mode-${p.id}" value="norx" ${m === 'norx' ? 'checked' : ''}/> Retseptsiz (sabab bilan)</label>
          </div>` : ''}
          <div class="rx-fields" style="display:${m === 'norx' ? 'none' : 'grid'};grid-template-columns:1fr 1fr;gap:8px;">
            <div><label style="${lbl}">Retsept raqami *</label><input data-f="number" style="${inp}" value="${esc(d.number || '')}"/></div>
            <div><label style="${lbl}">Sana *</label><input data-f="issued_at" type="date" max="${_todayIso()}" style="${inp}" value="${esc(d.issued_at || '')}"/></div>
            <div><label style="${lbl}">Shifokor *</label><input data-f="doctor" style="${inp}" value="${esc(d.doctor || '')}"/></div>
            <div><label style="${lbl}">Muassasa *</label><input data-f="clinic" style="${inp}" value="${esc(d.clinic || '')}"/></div>
            <div><label style="${lbl}">Bemor</label><input data-f="patient" style="${inp}" value="${esc(d.patient || '')}" placeholder="ixtiyoriy"/></div>
            <div><label style="${lbl}">Blank turi</label><select data-f="blank_type" style="${inp}">${blanks}</select></div>
          </div>
        </div>`;
    }).join('');
    const anyNoRx = mode === 'warn' && items.some(p => !_isControlled(p));
    overlay.innerHTML = `
      <div style="background:#fff;border-radius:16px;padding:22px 24px;width:600px;max-height:88vh;display:flex;flex-direction:column;box-shadow:0 24px 60px rgba(0,0,0,.25);">
        <div style="font-size:18px;font-weight:900;color:#0f172a;">Retsept</div>
        <div style="font-size:13px;color:#64748b;margin:2px 0 10px;">${mode === 'block' ? "Retseptli dori faqat retsept bilan sotiladi" : "Retseptli dori uchun retsept ma'lumotini kiriting yoki retseptsiz sotish sababini yozing"}</div>
        ${message ? `<div style="background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;border-radius:8px;padding:8px 10px;font-size:13px;font-weight:700;margin-bottom:10px;">${esc(message)}</div>` : ''}
        <div style="overflow-y:auto;flex:1;">${blocks}
          ${anyNoRx ? `<div id="rx-reason-wrap"><label style="${lbl}">Retseptsiz sotish sababi</label>
            <textarea id="rx-reason" rows="2" style="${inp}resize:vertical;">${esc(_rxReason || '')}</textarea></div>` : ''}
        </div>
        <div id="rx-error" style="color:#b91c1c;font-size:13px;font-weight:700;min-height:18px;margin-top:8px;"></div>
        <div style="display:flex;gap:10px;margin-top:6px;">
          <button type="button" class="rx-cancel" style="flex:1;padding:12px;border-radius:8px;border:1.5px solid #e2e8f0;background:#fff;font-size:14px;font-weight:700;color:#475569;cursor:pointer;">Bekor</button>
          <button type="button" class="rx-ok" style="flex:2;padding:12px;border-radius:8px;border:none;background:#0560ff;color:#fff;font-size:14px;font-weight:800;cursor:pointer;">Davom etish</button>
        </div>
      </div>`;
    const read = () => {
      overlay.querySelectorAll('.rx-item').forEach(box => {
        const pid = Number(box.dataset.pid);
        const d = { ...(_rxData[pid] || {}) };
        const r = box.querySelector(`input[name="rx-mode-${pid}"]:checked`);
        if (r) d.mode = r.value;
        box.querySelectorAll('[data-f]').forEach(el => { d[el.dataset.f] = el.value; });
        _rxData[pid] = d;
      });
      const reasonEl = overlay.querySelector('#rx-reason');
      if (reasonEl) _rxReason = reasonEl.value;
    };
    const close = () => { overlay.remove(); setTimeout(() => focusScan(), 50); };
    overlay.addEventListener('change', e => {
      if (e.target.name && e.target.name.startsWith('rx-mode-')) {
        const box = e.target.closest('.rx-item');
        const f = box && box.querySelector('.rx-fields');
        if (f) f.style.display = e.target.value === 'norx' ? 'none' : 'grid';
      }
    });
    overlay.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    overlay.addEventListener('click', e => {
      if (e.target.closest('.rx-cancel')) { close(); return; }
      if (!e.target.closest('.rx-ok')) return;
      read();
      close();
      onOk && onOk();
    });
    document.body.appendChild(overlay);
    setTimeout(() => overlay.querySelector('input:not([type=radio]), textarea')?.focus(), 50);
  }

  // Markirovkali dori: butun quti (yoki qadoqsiz dori) qatorida kodlar soni quti soniga teng bo'lishi shart;
  // qutidan bo'lib sotishda (blister/dona) kod ixtiyoriy

  // Server rad etgan sotuv (dorixona): retsept — oyna; butun quti yetmasa — "dona qilib sotish"; boshqasi — to'liq matn.
  // Savat saqlanadi
  function _pharmacyReject(e, retry) {
    const d = e && e.detail;
    if (d && typeof d === 'object' && (d.code === 'rx_required' || d.code === 'rx_blank_invalid')) {
      const prods = Array.isArray(d.products) ? d.products : [];
      // Kassa keshida belgilanmagan bo'lsa ham server aytgan dorilar retseptli/nazoratdagi deb olinadi
      prods.forEach(x => {
        const p = x && allProducts.find(y => y.id === x.product_id);
        if (!p) return;
        p.is_rx = true;
        if (x.control_class && x.control_class !== 'none') p.control_class = x.control_class;
      });
      const names = prods.map(x => x && x.name).filter(Boolean).join(', ');
      const text = `${d.message || 'Retsept kerak'}${names ? ` (${names})` : ''}`;
      if (_rxItems().length) { _openRxModal(text, retry); return; }
      e = new Error(text);   // savatda mos dori topilmadi — qayta yubormasdan xabar ko'rsatamiz
    }
    const msg = (typeof d === 'string' ? d : (e && e.message)) || _t('pos.server_err', 'Server xatosi');
    const box = /^(.*?):\s*butun quti\s+([\d.,]+)\s*ta,\s*ochilgan qutida\s+([\d.,]+)\s*dona/i.exec(msg);
    const btns = [];
    if (box) {
      const name = box[1].replace(/^['"]|['"]$/g, '').trim();
      const idx = cart.findIndex(i => i.pack_unit_id && i.name === name);
      if (idx >= 0) btns.push({ label: _t('pos.sell_unit_pcs', 'Dona qilib sotish'), cls: 'btn-teal', fn: () => { Modal.close(); switchUnit(idx, '', true); } });
    }
    btns.push({ label: _t('common.close', 'Yopish'), cls: 'btn-secondary', fn: () => { Modal.close(); focusScan(); } });
    Modal.show(_t('pos.sale_rejected', 'Sotuv rad etildi'),
      `<div style="font-size:15px;line-height:1.5;color:#b91c1c;font-weight:700;">${esc(msg)}</div>
       <div style="margin-top:8px;font-size:12px;color:#64748b;">${_t('pos.sale_rejected_note', 'Savat saqlandi. Tuzatib, qayta yuboring.')}</div>`, btns);
  }

  // Kg/litr mahsulotlar uchun vazn kiritish muloqot oynasi
  function openKgDialog(productId) {
    // Race condition: loadFromDB async bo'lsa ham — DBdan qayta tiklash
    if (!selectedCustomer) _tryAutoSelectCustomer();
    if (!selectedCustomer && _custRequired()) { Toast.error(_t('pos.select_cust_first', 'Avval mijozni tanlang!')); return; }
    let p = _prodById(productId);
    if (!p) {
      const favs = DB.get('favorites_full', []);
      p = favs.find(x => x.id === productId);
    }
    if (!p) { Toast.error(_t('pos.no_product', 'Bu tovar mavjud emas')); return; }

    // Mavjud overlay bo'lsa olib tashlaymiz
    const old = document.getElementById('kg-dialog-overlay');
    if (old) old.remove();

    const unitLabel = p.unit || 'kg';
    const overlay = document.createElement('div');
    overlay.id = 'kg-dialog-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9000;display:flex;align-items:center;justify-content:center;';
    overlay.innerHTML = `
      <div style="background:#fff;border-radius:16px;padding:28px 32px;width:340px;box-shadow:0 24px 60px rgba(0,0,0,.25);">
        <div style="font-size:18px;font-weight:800;color:#0f172a;margin-bottom:4px;">⚖️ ${esc(p.name)}</div>
        <div style="font-size:13px;color:#64748b;margin-bottom:20px;">${p.sale_price ? (fmt(p.sale_price) + ' / ' + unitLabel) : ''}</div>
        <label style="font-size:11px;font-weight:800;color:#94a3b8;text-transform:uppercase;letter-spacing:.5px;">${_t('pos.qa_qty_unit', 'Miqdor ({unit})', { unit: unitLabel })}</label>
        <input id="kg-dialog-input" type="number" step="0.001" min="0.001" placeholder="0.000"
          style="width:100%;padding:14px;font-size:24px;font-weight:900;text-align:center;border:2px solid #e2e8f0;border-radius:10px;margin:8px 0 20px;outline:none;"
          oninput="this.style.borderColor='#0560ff'"
        />
        <div style="display:flex;gap:10px;">
          <button onclick="document.getElementById('kg-dialog-overlay').remove();"
            style="flex:1;padding:12px;border-radius:8px;border:1.5px solid #e2e8f0;background:#fff;font-size:14px;font-weight:700;color:#475569;cursor:pointer;">${_t('common.cancel', 'Bekor')}</button>
          <button id="kg-dialog-ok"
            style="flex:2;padding:12px;border-radius:8px;border:none;background:#0560ff;color:#fff;font-size:14px;font-weight:800;cursor:pointer;box-shadow:0 4px 12px rgba(5,96,255,.3);">${_t('pos.kg_add_btn', '✅ Savatga')}</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);

    const inp = document.getElementById('kg-dialog-input');
    const okBtn = document.getElementById('kg-dialog-ok');

    // Tashqariga bosgan vaqtda yopish
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });

    function _doAdd() {
      const val = (inp.value || '').replace(',', '.');
      const qty = parseFloat(val);
      if (!qty || qty <= 0) { inp.style.borderColor = '#ef4444'; inp.focus(); return; }

      _insertCartItem(p, qty, _getPrice(p), unitLabel, { skipStock: true, skipCust: true });
      overlay.remove();
      Toast.success(_t('pos.added_unit', "✅ {name}: {qty} {unit} savatga qo'shildi", { name: p.name, qty, unit: unitLabel }));
      setTimeout(() => focusScan(), 50);
    }

    okBtn.addEventListener('click', _doAdd);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') _doAdd(); if (e.key === 'Escape') overlay.remove(); });

    setTimeout(() => inp.focus(), 50);
  }

  // Savatdagi kiloli / o'lchovli tovar miqdorini qulay tahrirlash (kg/gr, litr/ml, metr/sm yoki summa)
  function openCartWeightModal(idx) {
    const item = cart[idx];
    if (!item) return;
    const old = document.getElementById('cart-qty-overlay');
    if (old) old.remove();

    const baseUnitRaw = String(item.unit || 'kg').trim();
    const tabs = _unitTabsFor(baseUnitRaw);

    let activeFactor = 1;
    let activeUnitLabel = baseUnitRaw;
    const initQty = Number(item.quantity) || 1;
    const unitPrice = Number(item.unit_price) || 0;
    const fmtClean = (v) => Number((v || 0).toFixed(4)).toString();

    const overlay = document.createElement('div');
    overlay.id = 'cart-qty-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,31,58,.45);z-index:9100;display:flex;align-items:center;justify-content:center;';
    overlay.innerHTML = `
      <div style="background:#fff;border-radius:16px;padding:22px 24px;width:min(420px,94vw);box-shadow:0 24px 60px rgba(15,31,58,.28);">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:10px;">
          <div>
            <div style="font-size:11px;font-weight:700;color:#6b7a94;text-transform:uppercase;letter-spacing:.05em;">${esc(_t('pos.edit_weight_title', 'Miqdor va summani tahrirlash'))}</div>
            <div style="font-size:17px;font-weight:800;color:#0f1f3a;margin-top:2px;">⚖️ ${esc(item.name)}</div>
            <div style="font-size:12.5px;color:#4b5b76;margin-top:2px;">${fmt(unitPrice)} / ${esc(baseUnitRaw)}</div>
          </div>
          <button type="button" id="cq-close-x" style="border:none;background:transparent;font-size:20px;color:#8593aa;cursor:pointer;padding:2px 6px;">✕</button>
        </div>
        <div class="qa-unit-tabs" id="cq-unit-tabs" style="margin-bottom:12px;">
          ${tabs.map((t, ti) => `<button type="button" class="qa-unit-tab ${ti === 0 ? 'active' : ''}" data-factor="${t.factor}" data-unit="${esc(t.label)}">${esc(t.label)}</button>`).join('')}
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px;">
          <div>
            <label id="cq-qty-lbl" style="font-size:11.5px;font-weight:700;color:#4b5b76;display:block;margin-bottom:4px;">${esc(_t('pos.qa_qty_unit', 'Miqdor ({unit})', { unit: activeUnitLabel }))}</label>
            <input id="cq-qty-inp" type="text" inputmode="decimal" value="${fmtClean(initQty)}"
              style="width:100%;padding:10px 12px;font-size:20px;font-weight:800;text-align:center;border:2px solid #0560ff;border-radius:10px;outline:none;color:#0f1f3a;" />
          </div>
          <div>
            <label style="font-size:11.5px;font-weight:700;color:#4b5b76;display:block;margin-bottom:4px;">${esc(_t('pos.qa_sum_lbl', "Jami Summa (so'm)"))}</label>
            <input id="cq-sum-inp" type="text" inputmode="decimal" value="${Math.round(initQty * unitPrice)}"
              style="width:100%;padding:10px 12px;font-size:20px;font-weight:800;text-align:center;border:1.5px solid #d5dce8;border-radius:10px;outline:none;color:#0f1f3a;" />
          </div>
        </div>
        <div class="cq-presets" id="cq-presets" style="margin-bottom:16px;"></div>
        <div style="display:flex;gap:10px;">
          <button type="button" id="cq-cancel" style="flex:1;padding:11px;border-radius:10px;border:1.5px solid #d5dce8;background:#fff;font-size:14px;font-weight:700;color:#4b5b76;cursor:pointer;">${esc(_t('common.cancel', 'Bekor'))}</button>
          <button type="button" id="cq-save" style="flex:2;padding:11px;border-radius:10px;border:none;background:#0560ff;color:#fff;font-size:14px;font-weight:800;cursor:pointer;">✅ ${esc(_t('pos.save_qty_btn', 'Saqlash (Enter)'))}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const qInp = document.getElementById('cq-qty-inp');
    const sInp = document.getElementById('cq-sum-inp');
    const lblEl = document.getElementById('cq-qty-lbl');
    const presetsEl = document.getElementById('cq-presets');
    let baseQty = initQty;

    const renderPresets = () => {
      const vals = (activeFactor < 1) ? [100, 200, 250, 300, 500, 750] : [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5];
      presetsEl.innerHTML = vals.map(v => `<button type="button" class="cq-chip" data-v="${v}">${v} ${esc(activeUnitLabel)}</button>`).join('');
      presetsEl.querySelectorAll('.cq-chip').forEach(btn => {
        btn.addEventListener('click', () => {
          const v = parseFloat(btn.dataset.v);
          qInp.value = fmtClean(v);
          baseQty = v * activeFactor;
          sInp.value = Math.round(baseQty * unitPrice) || '';
          qInp.focus();
        });
      });
    };
    renderPresets();

    document.getElementById('cq-unit-tabs').querySelectorAll('.qa-unit-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.getElementById('cq-unit-tabs').querySelectorAll('.qa-unit-tab').forEach(x => x.classList.remove('active'));
        tab.classList.add('active');
        activeFactor = parseFloat(tab.dataset.factor || '1') || 1;
        activeUnitLabel = tab.dataset.unit || baseUnitRaw;
        lblEl.textContent = _t('pos.qa_qty_unit', 'Miqdor ({unit})', { unit: activeUnitLabel });
        qInp.value = fmtClean(baseQty / activeFactor);
        renderPresets();
        qInp.focus();
        qInp.select();
      });
    });

    qInp.addEventListener('input', () => {
      const v = _parseDec(qInp.value);
      baseQty = (!isNaN(v) && v >= 0) ? v * activeFactor : 0;
      sInp.value = baseQty > 0 ? Math.round(baseQty * unitPrice) : '';
    });
    sInp.addEventListener('input', () => {
      const s = _parseDec(sInp.value);
      if (!unitPrice || isNaN(s) || s < 0) return;
      baseQty = s / unitPrice;
      qInp.value = baseQty > 0 ? fmtClean(baseQty / activeFactor) : '';
    });

    const close = () => { overlay.remove(); setTimeout(() => focusScan(), 50); };
    const save = () => {
      const q = parseFloat(Number(baseQty).toFixed(3));
      if (!q || q <= 0) { qInp.style.borderColor = '#ef4444'; qInp.focus(); return; }
      const _p = _prodById(item.product_id);
      if (_p && _stockBlocked(_p, q)) {
        Toast.error(_t('pos.stock_low', '{name}: omborda yetarli emas (qoldiq {stock})', { name: item.name, stock: _p.stock }));
        qInp.focus();
        return;
      }
      cart[idx].quantity = q;
      overlay.remove();
      renderCart();
      calcTotals();
      Toast.success(_t('pos.qty_updated', "{name}: {qty} {unit} ga o'zgartirildi", { name: item.name, qty: fmtClean(q), unit: baseUnitRaw }));
      setTimeout(() => focusScan(), 50);
    };

    document.getElementById('cq-close-x').addEventListener('click', close);
    document.getElementById('cq-cancel').addEventListener('click', close);
    document.getElementById('cq-save').addEventListener('click', save);
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    [qInp, sInp].forEach(inp => inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); save(); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    }));

    setTimeout(() => { qInp.focus(); qInp.select(); }, 30);
  }

  function _pluPresetsForMode(mode) {
    if (!mode) return [0.25, 0.5, 1, 1.5, 2, 5];
    if (mode.isSum) return [5000, 10000, 20000, 50000];
    if (mode.factor < 1) return [100, 250, 500, 750];
    return [0.25, 0.5, 1, 1.5, 2, 5];
  }

  function _filterPluList(baseList, codeBuf, filterTxt) {
    const f = String(filterTxt || '').trim().toLowerCase();
    let list = baseList;
    if (f) {
      list = list.filter(p => (p._searchStr || buildProductSearchStr(p)).includes(f));
    }
    if (codeBuf) {
      const rawCode = String(codeBuf).trim();
      const normCode = String(parseInt(rawCode, 10) || '');
      const exact = [];
      const prefix = [];
      const partial = [];
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const eff = _effectivePlu(p);
        const pc = eff !== null ? String(eff) : '';
        const sku = String(p.sku || '').trim();
        if ((pc && (pc === rawCode || (normCode && pc === normCode))) || sku === rawCode) exact.push(p);
        else if ((pc && (pc.startsWith(rawCode) || (normCode && pc.startsWith(normCode)))) || (sku && sku.startsWith(rawCode))) prefix.push(p);
        else if ((pc && (pc.includes(rawCode) || (normCode && pc.includes(normCode)))) || (sku && sku.includes(rawCode))) partial.push(p);
      }
      return exact.concat(prefix, partial);
    }
    return list;
  }

  // Tarozidek tezkor PLU klaviaturasi — sensor monoblokda Windows klaviaturasisiz
  function openPluModal(initialCode, directProductId) {
    const oldClose = document.getElementById('plu-close-x');
    if (oldClose) oldClose.click();
    else document.getElementById('plu-overlay')?.remove();

    const baseList = _weightProducts();
    let step = 'plu';
    let codeBuf = '';
    let valBuf = '';
    let filterTxt = '';
    let selected = null;
    let unitModes = _unitTabsFor('kg').concat([{ label: _t('pos.plu_sum_mode', "so'm"), factor: null, isSum: true }]);
    let modeIdx = 0;

    const _selectProd = (p, goWeight) => {
      selected = p || null;
      if (selected) {
        unitModes = _unitTabsFor(selected.unit || 'kg').concat([{ label: _t('pos.plu_sum_mode', "so'm"), factor: null, isSum: true }]);
        modeIdx = 0;
        if (goWeight) {
          const _effSelPlu = _effectivePlu(selected);
        if (_effSelPlu) codeBuf = String(_effSelPlu);
          step = 'weight';
          valBuf = '';
        }
      }
    };

    if (directProductId != null) {
      const dp = _prodById(directProductId);
      if (dp) _selectProd(dp, true);
    } else if (initialCode != null && String(initialCode).trim() !== '') {
      codeBuf = String(initialCode).replace(/\D/g, '').slice(0, 5);
      const mp = _findByPlu(codeBuf);
      if (mp) _selectProd(mp, true);
    }

    const overlay = document.createElement('div');
    overlay.id = 'plu-overlay';
    overlay.className = 'plu-overlay';
    overlay.innerHTML = `
      <div class="plu-modal" role="dialog" aria-modal="true">
        <div class="plu-head">
          <div>
            <div class="plu-head-title">⚖️ ${esc(_t('pos.plu_title', 'Tarozidek tezkor PLU'))}</div>
            <div class="plu-head-sub">${esc(_t('pos.plu_subtitle', "PLU raqamini tering yoki ro'yxatdan tanlang"))}</div>
          </div>
          <button type="button" id="plu-close-x" class="plu-close-x" aria-label="Close">✕</button>
        </div>
        <div class="plu-body">
          <div class="plu-left">
            <div class="plu-filter-wrap">
              <input id="plu-filter-inp" class="plu-filter-inp" type="text" autocomplete="off"
                placeholder="${esc(_t('pos.plu_filter_ph', 'Nomi yoki PLU qidirish...'))}"/>
            </div>
            <div id="plu-list" class="plu-list"></div>
          </div>
          <div class="plu-right">
            <div class="plu-steps">
              <button type="button" id="plu-step-code" class="plu-step-btn">${esc(_t('pos.plu_step_code', '1. PLU'))}</button>
              <button type="button" id="plu-step-wt" class="plu-step-btn">${esc(_t('pos.plu_step_wt', '2. Vazn'))}</button>
            </div>
            <div id="plu-screen" class="plu-screen"></div>
            <div id="plu-unit-tabs" class="plu-unit-tabs"></div>
            <div id="plu-presets" class="plu-presets"></div>
            <div id="plu-pad-grid" class="plu-pad-grid">
              ${['1','2','3','4','5','6','7','8','9','.','0'].map(k =>
                `<button type="button" class="plu-key" data-k="${k}">${k}</button>`
              ).join('')}
              <button type="button" class="plu-key fn" data-k="back">⌫</button>
              <button type="button" class="plu-key fn" data-k="clear">C</button>
              <button type="button" id="plu-ok-btn" class="plu-key ok" data-k="ok"></button>
            </div>
          </div>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const listEl = document.getElementById('plu-list');
    const filterEl = document.getElementById('plu-filter-inp');
    const stepCodeBtn = document.getElementById('plu-step-code');
    const stepWtBtn = document.getElementById('plu-step-wt');
    const screenEl = document.getElementById('plu-screen');
    const unitTabsEl = document.getElementById('plu-unit-tabs');
    const presetsEl = document.getElementById('plu-presets');
    const okBtn = document.getElementById('plu-ok-btn');

    const _computeKg = () => {
      if (!selected || !valBuf) return 0;
      const n = parseFloat(valBuf.replace(',', '.'));
      if (!n || isNaN(n) || n <= 0) return 0;
      const mode = unitModes[modeIdx] || unitModes[0];
      if (mode.isSum) {
        const price = _getPrice(selected);
        if (!price || price <= 0) return 0;
        return Math.max(0.001, parseFloat((n / price).toFixed(3)));
      }
      return parseFloat((n * (mode.factor || 1)).toFixed(3));
    };

    let onKeyDown;
    const _close = () => {
      document.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
      setTimeout(() => focusScan(), 40);
    };

    const _submitAdd = () => {
      if (!selected) {
        Toast.error(_t('pos.plu_select_first', 'Avval PLU orqali tovar tanlang'));
        step = 'plu';
        _render();
        return;
      }
      const kg = _computeKg();
      if (!kg || kg <= 0) {
        Toast.error(_t('pos.plu_enter_weight', 'Avval vazn yoki summa kiriting'));
        screenEl.style.borderColor = '#ef4444';
        setTimeout(() => { if (screenEl) screenEl.style.borderColor = ''; }, 700);
        return;
      }
      const unitLabel = selected.unit || 'kg';
      const ok = _insertCartItem(selected, kg, _getPrice(selected), unitLabel, { preferParentCode: true });
      if (!ok) return;
      _close();
      Toast.success(_t('pos.added_unit', "✅ {name}: {qty} {unit} savatga qo'shildi", { name: selected.name, qty: kg, unit: unitLabel }));
    };

    const _render = () => {
      const filtered = _filterPluList(baseList, step === 'plu' ? codeBuf : '', filterTxt);
      const mode = unitModes[modeIdx] || unitModes[0];

      stepCodeBtn.classList.toggle('active', step === 'plu');
      stepWtBtn.classList.toggle('active', step === 'weight');
      stepWtBtn.disabled = !selected;

      if (step === 'plu') {
        const matchedName = selected
          ? esc(selected.name)
          : (codeBuf && !filtered.length
            ? `<span style="color:#ef4444">${esc(_t('pos.plu_not_found', 'Bu PLU raqamli tovar topilmadi'))}</span>`
            : `<span style="color:#64748b">${esc(_t('pos.plu_pick_step', 'Tovar tanlash (PLU)'))}</span>`);
        const matchedPrice = selected ? `${fmt(_getPrice(selected))} / ${esc(selected.unit || 'kg')}` : '';
        screenEl.innerHTML = `
          <div class="plu-screen-top">
            <span class="plu-screen-lbl">${esc(_t('pos.plu_code_lbl', 'PLU raqami'))}</span>
            <span class="plu-screen-val">#${esc(codeBuf || '—')}</span>
          </div>
          <div class="plu-screen-prod">
            <span>${matchedName}</span>
            <span>${matchedPrice}</span>
          </div>`;
        unitTabsEl.innerHTML = '';
        presetsEl.innerHTML = '';
        okBtn.textContent = _t('pos.plu_step_wt', '2. Vazn') + ' →';
        okBtn.disabled = !selected && !(filtered.length === 1 && codeBuf);
      } else {
        const kg = _computeKg();
        const price = selected ? _getPrice(selected) : 0;
        const unitLbl = selected?.unit || 'kg';
        const lineTotal = mode.isSum
          ? Math.round(parseFloat((valBuf || '0').replace(',', '.')) || 0)
          : Math.round(kg * price);
        const valDisplay = valBuf ? esc(valBuf) : '0';
        const calcHtml = kg > 0
          ? `= ${kg} ${esc(unitLbl)} × ${fmt(price)} = ${fmt(lineTotal)}`
          : esc(_t('pos.plu_qty_step', 'Vazn / Summa'));
        screenEl.innerHTML = `
          <div class="plu-screen-top">
            <span class="plu-screen-lbl">${esc(mode.label)}</span>
            <span class="plu-screen-val">${valDisplay} <small style="font-size:14px;font-weight:700">${esc(mode.label)}</small></span>
          </div>
          <div class="plu-screen-prod">
            <span>${_effectivePlu(selected) ? `#${_effectivePlu(selected)} · ` : ''}${esc(selected?.name || '')}</span>
            <span>${fmt(price)} / ${esc(unitLbl)}</span>
          </div>
          <div class="plu-screen-calc">${calcHtml}</div>`;

        unitTabsEl.innerHTML = unitModes.map((m, idx) =>
          `<button type="button" class="qa-unit-tab ${idx === modeIdx ? 'active' : ''}" data-mode="${idx}">${esc(m.label)}</button>`
        ).join('');
        const chips = _pluPresetsForMode(mode);
        presetsEl.innerHTML = chips.map(v =>
          `<button type="button" class="plu-chip" data-preset="${v}">${mode.isSum ? fmtNum(v) : v} ${esc(mode.label)}</button>`
        ).join('');
        okBtn.textContent = '✅ ' + _t('pos.plu_add_btn', "Savatga qo'shish");
        okBtn.disabled = kg <= 0;
      }

      if (!baseList.length) {
        listEl.innerHTML = `<div class="plu-empty">${esc(_t('pos.plu_empty_prods', "Tarozili tovarlar yo'q"))}</div>`;
      } else if (!filtered.length) {
        listEl.innerHTML = `<div class="plu-empty">${esc(_t('pos.plu_not_found', 'Bu PLU raqamli tovar topilmadi'))}</div>`;
      } else {
        listEl.innerHTML = filtered.slice(0, 80).map(p => {
          const active = selected && String(selected.id) === String(p.id);
          const effPlu = _effectivePlu(p);
          const hasPlu = effPlu !== null;
          const u = esc(p.unit || 'kg');
          return `
          <button type="button" class="plu-item${active ? ' active' : ''}" data-pid="${p.id}">
            <span class="plu-item-code${hasPlu ? '' : ' no-plu'}">${hasPlu ? '#' + esc(String(effPlu)) : esc(u)}</span>
            <span class="plu-item-info">
              <div class="plu-item-name">${esc(p.name)}</div>
              <div class="plu-item-meta">${esc(_t('pos.qa_stock_avail', '{val} bor', { val: fmtNum(p.stock) + ' ' + u }))}</div>
            </span>
            <span class="plu-item-price">${fmt(_getPrice(p))}</span>
          </button>`;
        }).join('');
      }
    };

    const _onKey = (k) => {
      if (k === 'clear') {
        if (step === 'plu') { codeBuf = ''; selected = null; }
        else valBuf = '';
        _render();
        return;
      }
      if (k === 'back') {
        if (step === 'plu') {
          codeBuf = codeBuf.slice(0, -1);
          const ep = _findByPlu(codeBuf);
          selected = ep || null;
        } else {
          valBuf = valBuf.slice(0, -1);
        }
        _render();
        return;
      }
      if (k === 'ok') {
        if (step === 'plu') {
          const filtered = _filterPluList(baseList, codeBuf, filterTxt);
          const cand = _findByPlu(codeBuf) || selected || (filtered.length === 1 && codeBuf ? filtered[0] : null);
          if (cand) {
            _selectProd(cand, true);
            _render();
          } else if (codeBuf && navigator.onLine && typeof API !== 'undefined' && API?.products?.posList) {
            const lookupCode = codeBuf;
            okBtn.disabled = true;
            Promise.resolve(API.products.posList(lookupCode, DB.get('warehouse_id') || undefined, 30))
              .then(rows => {
                const list = Array.isArray(rows) ? rows : (rows?.items || rows?.products || []);
                let added = false;
                for (let i = 0; i < list.length; i++) {
                  const r = list[i];
                  if (!r || r.id == null) continue;
                  const norm = _numify({
                    ...r,
                    stock: r.stock ?? r.stock_quantity ?? r.quantity ?? 0,
                    price: r.price ?? r.selling_price ?? 0,
                    wholesale_price: r.wholesale_price ?? r.price ?? r.selling_price ?? 0,
                  });
                  norm._searchStr = buildProductSearchStr(norm);
                  const idx = allProducts.findIndex(x => x && String(x.id) === String(norm.id));
                  if (idx >= 0) allProducts[idx] = { ...allProducts[idx], ...norm };
                  else allProducts.push(norm);
                  added = true;
                }
                if (added) baseList.splice(0, baseList.length, ..._weightProducts());
                if (!okBtn || okBtn.isConnected === false) return;
                const serverFiltered = _filterPluList(baseList, lookupCode, filterTxt);
                const found = _findByPlu(lookupCode) || (serverFiltered.length === 1 ? serverFiltered[0] : null);
                if (found) {
                  _selectProd(found, true);
                  _render();
                } else {
                  okBtn.disabled = false;
                  _render();
                  Toast.error(_t('pos.plu_not_found', 'Bu PLU raqamli tovar topilmadi'));
                }
              })
              .catch(() => {
                if (okBtn && okBtn.isConnected !== false) okBtn.disabled = false;
                Toast.error(_t('pos.plu_not_found', 'Bu PLU raqamli tovar topilmadi'));
              });
          } else {
            Toast.error(codeBuf
              ? _t('pos.plu_not_found', 'Bu PLU raqamli tovar topilmadi')
              : _t('pos.plu_select_first', 'Avval PLU orqali tovar tanlang'));
          }
        } else {
          _submitAdd();
        }
        return;
      }
      if (k === '.') {
        const mode = unitModes[modeIdx] || unitModes[0];
        if (step !== 'weight' || mode.isSum) return;
        if (!valBuf.includes('.')) valBuf = (valBuf || '0') + '.';
        _render();
        return;
      }
      if (/^\d$/.test(k)) {
        if (step === 'plu') {
          if (codeBuf.length >= 5) return;
          codeBuf += k;
          const exact = _findByPlu(codeBuf);
          _selectProd(exact, false);
        } else {
          if (valBuf.length >= 10) return;
          valBuf = (valBuf === '0') ? k : (valBuf + k);
        }
        _render();
      }
    };

    document.getElementById('plu-close-x').addEventListener('click', _close);
    overlay.addEventListener('click', e => { if (e.target === overlay) _close(); });
    stepCodeBtn.addEventListener('click', () => { step = 'plu'; _render(); });
    stepWtBtn.addEventListener('click', () => { if (selected) { step = 'weight'; _render(); } });
    screenEl.addEventListener('click', () => { if (step === 'weight') { step = 'plu'; _render(); } });

    filterEl.addEventListener('input', () => { filterTxt = filterEl.value; _render(); });
    listEl.addEventListener('click', e => {
      const btn = e.target.closest('[data-pid]');
      if (!btn) return;
      const p = _prodById(btn.dataset.pid);
      if (!p) return;
      if (filterEl) filterEl.blur();
      _selectProd(p, true);
      _render();
    });
    unitTabsEl.addEventListener('click', e => {
      const btn = e.target.closest('[data-mode]');
      if (!btn || !selected) return;
      const newIdx = parseInt(btn.dataset.mode, 10);
      if (isNaN(newIdx) || newIdx === modeIdx) return;
      const prevKg = _computeKg();
      modeIdx = newIdx;
      if (prevKg > 0) {
        const nm = unitModes[modeIdx];
        const price = _getPrice(selected);
        if (nm.isSum) valBuf = price > 0 ? String(Math.round(prevKg * price)) : '';
        else valBuf = String(parseFloat((prevKg / (nm.factor || 1)).toFixed(4)));
      }
      _render();
    });
    presetsEl.addEventListener('click', e => {
      const btn = e.target.closest('[data-preset]');
      if (!btn) return;
      valBuf = String(btn.dataset.preset);
      _render();
    });
    document.getElementById('plu-pad-grid').addEventListener('click', e => {
      const btn = e.target.closest('[data-k]');
      if (!btn) return;
      if (filterEl && document.activeElement === filterEl) filterEl.blur();
      _onKey(btn.dataset.k);
    });

    onKeyDown = (e) => {
      if (!document.getElementById('plu-overlay')) return;
      const inFilter = document.activeElement === filterEl;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (inFilter && filterEl.value) {
          filterEl.value = '';
          filterTxt = '';
          filterEl.blur();
          _render();
        } else {
          _close();
        }
        return;
      }
      if (inFilter) {
        if (e.key === 'Enter') {
          e.preventDefault();
          const filtered = _filterPluList(baseList, '', filterTxt);
          if (filtered.length) {
            filterEl.blur();
            _selectProd(filtered[0], true);
            _render();
          }
        }
        return;
      }
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); e.stopPropagation(); _onKey(e.key); }
      else if (e.key === '.' || e.key === ',') { e.preventDefault(); e.stopPropagation(); _onKey('.'); }
      else if (e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); _onKey('back'); }
      else if (e.key === 'Delete' || e.key === 'c' || e.key === 'C') { e.preventDefault(); e.stopPropagation(); _onKey('clear'); }
      else if (e.key === 'Enter' || e.key === 'NumpadEnter') { e.preventDefault(); e.stopPropagation(); _onKey('ok'); }
      else if (e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        if (selected) { step = (step === 'plu') ? 'weight' : 'plu'; _render(); }
      }
    };
    document.addEventListener('keydown', onKeyDown, true);

    _render();
  }

  function changeQty(idx, delta) {
    const item = cart[idx];
    if (!item) return;
    const newQty = Math.round((item.quantity + delta) * 1000) / 1000;
    if (_markLocked(item, newQty)) { Toast.info(_t('pos.mark_scan_next', 'Markirovkali tovar: keyingi donani skanerlang')); return; }
    if (delta > 0) {
      const _p = _prodById(item.product_id);
      // Dorixona va qutili tovarlar: savatdagi barcha qatorlar (quti + dona) asosiy birlikda hisoblanadi
      const _want = (_pharmacy() || (item._ratio || 1) > 1) ? _cartBase(item.product_id, idx) + newQty * (item._ratio || 1) : newQty;
      if (_p && _stockBlocked(_p, _want)) { Toast.error(_t('pos.stock_low', '{name}: omborda yetarli emas (qoldiq {stock})', { name: item.name, stock: _p.stock })); return; }
    }
    item.quantity = newQty;
    _trimMarks(item);
    if (item.quantity <= 0) cart.splice(idx, 1);
    renderCart();
    calcTotals();
    setTimeout(() => focusScan(), 50);
  }

  function removeItem(idx) {
    cart.splice(idx, 1);
    renderCart();
    calcTotals();
  }

  // Savatdagi tovar narxini tahrirlash (inline edit)
  function editItemPrice(idx) {
    const item = cart[idx];
    if (!item) return;
    const displayEl = document.getElementById(`price-display-${idx}`);
    if (!displayEl) return;
    const td = displayEl.parentElement;
    td.innerHTML = `<input id="price-inp-${idx}" type="number" value="${item.unit_price}"
      style="width:90px;padding:4px 6px;border:2px solid var(--soft-dark);border-radius:6px;font-size:14px;font-weight:700;text-align:right;outline:none;"
      onblur="POS.setItemPrice(${idx},this.value)"
      onkeydown="if(event.key==='Enter'){POS.setItemPrice(${idx},this.value)}else if(event.key==='Escape'){POS.renderCart();POS.calcTotals();}" />`;
    setTimeout(() => { const inp = document.getElementById(`price-inp-${idx}`); if (inp) { inp.focus(); inp.select(); } }, 30);
  }

  // Savat qatorida yozish paytida (oninput): qator jami va "To'lovga" darhol yangilanadi.
  // Qiymat savatga va tekshiruvlar (qoldiq, butun quti, markirovka) maydondan chiqqanda — setItemQty / setItemPrice
  let _draft = null;   // { idx, quantity } yoki { idx, unit_price }
  function previewLine(idx, field, raw) {
    const it = cart[idx];
    if (!it) return;
    const v = _parseDec(raw);
    _draft = isNaN(v) || v < 0 ? null : { idx, [field]: v };
    const row = document.querySelectorAll('#cart-items tr.ci-row')[idx];
    const tot = row && row.querySelector('.ci-total');
    const sum = Math.round(_lineQty(it, idx) * _linePrice(it, idx));
    if (tot && tot.tagName !== 'INPUT') tot.textContent = fmtNum(sum);
    else if (tot && document.activeElement !== tot) tot.value = sum;
    calcTotals();
  }
  function _lineQty(it, k) { return _draft && _draft.idx === k && _draft.quantity != null ? _draft.quantity : it.quantity; }
  function _linePrice(it, k) { return _draft && _draft.idx === k && _draft.unit_price != null ? _draft.unit_price : it.unit_price; }
  // To'lov / saqlashdan oldin: maydondan chiqilmagan qiymat savatga yoziladi (tekshiruvlar bilan).
  // Tekshiruv qiymatni o'zgartirsa yoki rad etsa — false: to'lov to'xtaydi, kassir tuzatilgan qatorni ko'radi
  function _commitDraft() {
    if (!_draft) return true;
    const d = _draft;
    const it = cart[d.idx];
    if (d.quantity != null) setItemQty(d.idx, d.quantity); else setItemPrice(d.idx, d.unit_price);
    if (!it || cart[d.idx] !== it) return false;
    return d.quantity != null ? it.quantity === parseFloat(d.quantity.toFixed(3)) : it.unit_price === d.unit_price;
  }

  function setItemPrice(idx, newPrice) {
    _draft = null;
    const price = _parseDec(newPrice);
    if (isNaN(price) || price < 0) { renderCart(); return; }
    if (cart[idx]) { cart[idx].unit_price = price; renderCart(); calcTotals(); }
  }

  // Savatdagi tovar miqdorini inline tahrirlash (soniga bosish orqali)
  function editItemQty(idx) {
    const item = cart[idx];
    if (!item) return;
    const displayEl = document.getElementById(`qty-display-${idx}`);
    if (!displayEl) return;
    const currentVal = Number(item.quantity).toFixed(3).replace(/\.?0+$/, '');
    displayEl.outerHTML = `<input id="qty-inp-${idx}" type="text" inputmode="decimal" value="${currentVal}"
      style="width:60px;padding:4px 6px;border:2px solid var(--soft-dark);border-radius:6px;font-size:14px;font-weight:700;text-align:center;outline:none;"
      onblur="POS.setItemQty(${idx},this.value)"
      onkeydown="if(event.key==='Enter'){POS.setItemQty(${idx},this.value);POS.focusScan();}else if(event.key==='Escape'){POS.renderCart();POS.calcTotals();POS.focusScan();}" />`;
    setTimeout(() => { const inp = document.getElementById(`qty-inp-${idx}`); if (inp) { inp.focus(); inp.select(); } }, 30);
  }

  function setItemQty(idx, newQty) {
    _draft = null;
    let qty = _parseDec(newQty);
    if (!qty || qty <= 0) { renderCart(); return; }
    if (cart[idx] && cart[idx].pack_unit_id) qty = Math.max(1, Math.round(qty));   // quti/blister — butun son
    {
      const _p = cart[idx] && _prodById(cart[idx].product_id);
      const _want = cart[idx] && (_pharmacy() || (cart[idx]._ratio || 1) > 1) ? _cartBase(cart[idx].product_id, idx) + qty * (cart[idx]._ratio || 1) : qty;
      if (_p && _stockBlocked(_p, _want)) { Toast.error(_t('pos.stock_low', '{name}: omborda yetarli emas (qoldiq {stock})', { name: cart[idx].name, stock: _p.stock })); renderCart(); return; }
    }
    if (_markLocked(cart[idx], qty)) { Toast.info(_t('pos.mark_scan_next', 'Markirovkali tovar: keyingi donani skanerlang')); renderCart(); return; }
    if (cart[idx]) {
      cart[idx].quantity = parseFloat(qty.toFixed(3));
      _trimMarks(cart[idx]);
      renderCart();
      calcTotals();
    }
  }

  // Jami summani kiritib miqdorni hisoblash (dona dan boshqa o'lchov birligi uchun)
  function editItemTotal(idx) {
    const item = cart[idx];
    if (!item) return;
    if (!_isNonDonaUnit(item.unit)) return; // faqat kg/litr/metr uchun
    const totalCell = document.getElementById(`total-cell-${idx}`);
    if (!totalCell) return;
    const currentTotal = Math.round(item.unit_price * item.quantity);
    totalCell.innerHTML = `<input id="total-inp-${idx}" type="text" inputmode="decimal" value="${currentTotal}"
      style="width:100px;padding:4px 6px;border:2px solid #0560ff;border-radius:6px;font-size:14px;font-weight:700;text-align:right;outline:none;"
      onblur="POS.setItemTotal(${idx},this.value)"
      onkeydown="if(event.key==='Enter'){POS.setItemTotal(${idx},this.value);POS.focusScan();}else if(event.key==='Escape'){POS.renderCart();POS.calcTotals();POS.focusScan();}" />`;
    setTimeout(() => { const inp = document.getElementById(`total-inp-${idx}`); if (inp) { inp.focus(); inp.select(); } }, 30);
  }

  function setItemTotal(idx, newTotal) {
    const totalSum = _parseDec(newTotal);
    if (isNaN(totalSum) || totalSum < 0) { renderCart(); return; }
    const item = cart[idx];
    if (!item || !item.unit_price) { renderCart(); return; }
    // Jami summadan miqdorni hisoblaymiz
    const newQty = parseFloat((totalSum / item.unit_price).toFixed(3));
    if (newQty <= 0) { renderCart(); return; }
    const _p = _prodById(item.product_id);
    if (_p && _stockBlocked(_p, newQty)) {
      Toast.error(_t('pos.stock_low', '{name}: omborda yetarli emas (qoldiq {stock})', { name: item.name, stock: _p.stock }));
      renderCart();
      return;
    }
    item.quantity = newQty;
    renderCart();
    calcTotals();
    // Qoldig'ini hisoblash va ko'rsatish
    if (_p && _p.stock != null) {
      const remaining = _p.stock - item.quantity;
      const qtyStr = Number(item.quantity).toFixed(3).replace(/\.?0+$/, '');
      const remStr = remaining >= 0 ? remaining.toFixed(3).replace(/\.?0+$/, '') : _t('pos.stock_not_enough', '⚠️ yetmaydi');
      Toast.info(_t('pos.stock_toast', '📦 {name}: {qty} {unit}, qoldiq: {rem} {unit}', { name: item.name, qty: qtyStr, unit: item.unit, rem: remStr }));
    }
  }

  function clearCart() {
    cart = [];
    selectedCustomer = null;
    _rxData = {};      // dorixona: retsept ma'lumoti keyingi xaridorga o'tmasin
    _rxReason = '';
    _retLots = null;
    const custInput = document.getElementById('pos-cust-input');
    const custClearBtn = document.getElementById('pos-cust-clear');
    if (custInput) custInput.value = '';
    if (custClearBtn) custClearBtn.style.display = 'none';
    const debtEl = document.getElementById('customer-debt-info');
    if (debtEl) debtEl.textContent = '';
    // To'lov panelida mijoz blokini yashirish
    const spcInfo = document.getElementById('spc-customer-info');
    if (spcInfo) spcInfo.style.display = 'none';
    const discEl = document.getElementById('discount-val');
    if (discEl) discEl.value = '';
    // Clear all mix inputs
    PAY_TYPES.forEach(t => {
      const el = document.getElementById(`mix-${t}`);
      if (el) el.value = '';
    });
    renderCart();
    calcTotals();
    setPayType('cash');

    // Default mijozni qayta tanlash — har safar savatdan so'ng
    const defCustId = DB.get('defaultCustomerId');
    if (defCustId) {
      // Sotuv uchun almashtirilgan mijoz keyingi savatga o'tmasin: "oxirgi tanlangan" ham doimiy mijozga qaytadi
      DB.set('activeCustId', String(defCustId));
      let defC = customers.find(c => String(c.id) === String(defCustId));
      if (!defC) {
        const savedDefC = DB.get('defaultCustomer');
        if (savedDefC && savedDefC.name) {
          defC = { id: defCustId, name: savedDefC.name, phone: savedDefC.phone || '' };
          customers.push(defC);
        }
      }
      if (defC) {
        // Sync: to'g'ridan-to'g'ri selectedCustomer ni o'rnatamiz (loop yo'q)
        setTimeout(() => {
          // Faqat agar boshqa mijoz tanlanmagan bo'lsa
          if (!selectedCustomer) custSelect(defC.id);
        }, 100);
      }
    }
  }

  // ── Savatdagi yumaloq tovar rasmi (Telegram kontaktidagidek): rasm bo'lsa rasm, bo'lmasa bosh harflar ──
  const _AVA_COLORS = ['#e17076', '#faa774', '#a695e7', '#7bc862', '#6ec9cb', '#65aadd', '#ee7aae'];
  const _thumbs = new Map();   // to'liq URL -> data: URL | '' (rasm yo'q) | Promise
  function _imgFullUrl(src) {
    const s = String(src || '').trim();
    if (!s || /^data:/i.test(s)) return s;
    if (/^https?:\/\//i.test(s)) return s;
    const api = String(DB.get('apiUrl', 'https://savdo.e-code.uz/api') || '');
    let origin = 'https://savdo.e-code.uz';
    try { origin = new URL(api).origin; } catch {}
    return origin + (s.startsWith('/') ? s : '/' + s);
  }
  function _initials(name) {
    const words = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
    return ((words[0] || '?')[0] + (words[1] ? words[1][0] : '')).toUpperCase();
  }
  function _avatarHtml(item, prod) {
    const key = Number(item.product_id) || String(item.name || '').length;
    const color = _AVA_COLORS[Math.abs(key) % _AVA_COLORS.length];
    const url = _imgFullUrl((prod && prod.image_url) || item.image_url);
    const cached = url ? _thumbs.get(url) : '';
    const img = typeof cached === 'string' && cached ? `<img src="${esc(cached)}" alt="">` : '';
    return `<span class="ci-ava${img ? ' has-img' : ''}" style="background:${color}"${url && !img ? ` data-img="${esc(url)}"` : ''}>` +
      `${img || esc(_initials(item.name))}</span>`;
  }
  // Rasmlar asosiy jarayondan (yuklab, kichraytirib, keshlab) olinadi; kelgach shu URL dagi barcha doiralar yangilanadi
  function _hydrateAvatars(root) {
    const api = window.electron && window.electron.img;
    if (!api || !root) return;
    root.querySelectorAll('.ci-ava[data-img]').forEach(el => {
      const url = el.getAttribute('data-img');
      if (/^data:/i.test(url)) { _thumbs.set(url, url); }
      if (!_thumbs.has(url)) {
        _thumbs.set(url, api.thumb(url).then(d => { _thumbs.set(url, d || ''); return d || ''; }, () => { _thumbs.delete(url); return ''; }));
      }
      Promise.resolve(_thumbs.get(url)).then(d => {
        if (!d) return;
        document.querySelectorAll('.ci-ava[data-img]').forEach(a => {
          if (a.getAttribute('data-img') !== url) return;
          a.removeAttribute('data-img');
          a.classList.add('has-img');
          a.innerHTML = `<img src="${esc(d)}" alt="">`;
        });
      });
    });
  }

  function renderCart() {
    _draft = null;
    const el = document.getElementById('cart-items');
    
    // Also update count badge if there's any
    const totalItems = cart.reduce((s, i) => s + i.quantity, 0);
    const countBadge = document.getElementById('cart-count');
    if (countBadge) {
      if (totalItems > 0) { countBadge.textContent = totalItems; countBadge.style.display = 'inline-flex'; }
      else countBadge.style.display = 'none';
    }

    if (!cart.length) {
      el.innerHTML = `<tr><td colspan="5" class="cart-empty-soft" style="text-align:center;padding:40px;color:#888;">${_t('pos.cart_empty', "Savat bo'sh. Tovar qidiring yoki tanlang.")}</td></tr>`;
      document.getElementById('pos-sell-btn').disabled = true;
      return;
    }

    // Ombor nomi faqat bir nechta ombor bo'lsa ko'rsatiladi
    const _multiWh = DB.get('warehouses', []).length > 1;
    el.innerHTML = cart.map((item, i) => {
      // Soft POS Cart Item Row
      const whBadge = item.warehouse_name && _multiWh
        ? `<span class="ci-wh">${esc(item.warehouse_name)}</span>`
        : '';
      // Dorixonaning quti/blister qatori butun sonda sotiladi — jami summadan miqdor hisoblanmaydi
      const isNonDona = !item.pack_unit_id && _isNonDonaUnit(item.unit);
      const isWt = !item.pack_unit_id && isWeightUnit(item.unit);
      const qtyDisplay = Number(item.quantity).toFixed(3).replace(/\.?0+$/, '');
      const packHint = item.pack_unit_id
        ? ` <span class="ci-pack">(${fmtNum(item._ratio)} ${esc(item.base_unit || 'dona')})</span>` : '';
      const weightBtn = isWt
        ? `<button type="button" class="ci-weight-btn" onclick="POS.openCartWeightModal(${i})" tabindex="-1" title="${esc(_t('pos.edit_weight_title', 'Miqdor va summani tahrirlash'))}">⚖️ ${esc(_t('pos.edit_weight_btn', 'Miqdor'))}</button>`
        : '';
      // Dorixona va qutili tovarlar: muddat, retsept belgisi, birlik tanlagich (quti / ichki quti / blister / dona) va analoglar
      const _prod = _prodById(item.product_id);
      const _pp = _pharmacy() ? _prod : null;
      const expHtml = _pp ? _expiryBadges(_pp) + _rxBadges(_pp) : '';
      const _units = _prod ? _packUnits(_prod) : [];
      const _baseU = (_prod && _prod.unit) || item.base_unit || 'dona';
      const unitSel = _units.length ? `<select class="ph-unit-sel" data-dd-fluid onchange="POS.switchUnit(${i}, this.value)" tabindex="-1" title="Birlik">
          ${_units.map(u => `<option value="${u.id}" ${String(item.pack_unit_id || '') === String(u.id) ? 'selected' : ''}>${esc(u.name)} (${fmtNum(u.ratio)} ${esc(_baseU)})</option>`).join('')}
          <option value="" ${!item.pack_unit_id ? 'selected' : ''}>${esc(_baseU)}</option>
        </select>` : '';
      const analogBtn = _pp ? `<button class="ph-analog-btn" onclick="POS.openAnalogs(${item.product_id})" tabindex="-1" title="Analoglar">Analog</button>` : '';
      const rxBtn = _pp && (_pp.is_rx || _isControlled(_pp))
        ? `<button class="ph-analog-btn" onclick="POS.openRx()" tabindex="-1" title="Retsept ma'lumoti (ixtiyoriy)">Retsept</button>` : '';
      const totalSum = Math.round(item.unit_price * item.quantity);
      const mkN = (item.labels || []).length;
      const mkBadge = mkN
        ? `<button class="mk-badge${mkN < item.quantity ? ' warn' : ''}" onclick="POS.showMarks(${i})" tabindex="-1" title="Markirovkani ko'rish">${QR_SVG}<span>${mkN < item.quantity ? mkN + '/' + qtyDisplay : mkN}</span></button>`
        : '';
      return `
      <tr class="ci-row">
        <td class="ci-del-cell">
          <button class="ci-del" onclick="POS.removeItem(${i})" tabindex="-1" title="O'chirish"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        </td>
        <td class="ci-main">
          <div class="ci-line">${_avatarHtml(item, _prod)}<div class="ci-text">
          <div class="ci-name">${esc(item.name)}${mkBadge}</div>
          <div class="ci-meta"><span class="ci-price">${fmtNum(item.unit_price)} / ${esc(item.unit || 'ta')}${packHint}</span>${weightBtn}${whBadge}${unitSel}${expHtml}${analogBtn}${rxBtn}</div>
          </div></div>
        </td>
        <td class="ci-qty-cell">
          <div class="scc-qty-controls">
            <button class="scc-btn" onclick="POS.changeQty(${i},-1)" tabindex="-1">-</button>
            <input type="text" inputmode="decimal" class="cart-inline-input ci-qty" value="${qtyDisplay}"
              oninput="POS.previewLine(${i},'quantity',this.value)" onchange="POS.setItemQty(${i},this.value)" onclick="this.select()"
              onkeydown="if(event.key==='Enter'){event.preventDefault();this.blur();POS.focusScan();}else if(event.key==='Escape'){POS.renderCart();POS.calcTotals();POS.focusScan();}"
              title="Miqdorni o'zgartirish" />
            <button class="scc-btn plus" onclick="POS.changeQty(${i},1)" tabindex="-1">+</button>
          </div>
        </td>
        <td class="ci-num-cell">
          <input type="number" step="any" class="cart-inline-input ci-unit-price" value="${Number(item.unit_price) || 0}"
            oninput="POS.previewLine(${i},'unit_price',this.value)" onchange="POS.setItemPrice(${i},this.value)" onclick="this.select()"
            onkeydown="if(event.key==='Enter'){event.preventDefault();this.blur();POS.focusScan();}else if(event.key==='Escape'){POS.renderCart();POS.calcTotals();POS.focusScan();}"
            title="Narxni o'zgartirish" />
        </td>
        <td class="ci-num-cell">
          ${isNonDona
            ? `<input type="text" inputmode="decimal" class="cart-inline-input ci-total" value="${totalSum}"
            onchange="POS.setItemTotal(${i},this.value)" onclick="this.select()"
            onkeydown="if(event.key==='Enter'){event.preventDefault();this.blur();POS.focusScan();}else if(event.key==='Escape'){POS.renderCart();POS.calcTotals();POS.focusScan();}"
            title="Jami summani kiriting" />`
            : `<span class="ci-total">${fmtNum(totalSum)}</span>`}
        </td>
      </tr>
      `;
    }).join('');
    _hydrateAvatars(el);

    document.getElementById('pos-sell-btn').disabled = false;
  }

  // ── TOTALS ────────────────────────────────────────────────────────────────
  function calcTotals() {
    const subtotal  = cart.reduce((s, i, k) => s + Math.round(_linePrice(i, k) * _lineQty(i, k)), 0);
    const discRaw   = parseFloat(document.getElementById('discount-val').value) || 0;
    const discType  = document.getElementById('discount-type').value;
    const discount  = discType === 'percent' ? subtotal * discRaw / 100 : discRaw;
    const total     = Math.max(0, subtotal - discount);

    const subEl = document.getElementById('cart-subtotal');
    const totEl = document.getElementById('cart-total');
    if (subEl) subEl.textContent = fmt(subtotal);
    if (totEl) totEl.textContent = fmt(total);

    // Sum all mix inputs for paid
    let paid = 0;
    if (payType === 'debt') {
      paid = 0;
    } else {
      PAY_TYPES.forEach(t => {
        paid += parseFloat(document.getElementById(`mix-${t}`)?.value) || 0;
      });
    }

    const change = Math.max(0, paid - total);
    const changeEl = document.getElementById('cart-change');
    if (changeEl) changeEl.textContent = fmt(change);
    const changeInput = document.getElementById('cart-change-input');
    if (changeInput) changeInput.value = change > 0 ? _t('pos.change_lbl', 'Qaytim: {val}', { val: fmt(change) }) : _t('pos.change_ph', 'Qaytim: 0');

    const sellBtn = document.getElementById('pos-sell-btn');
    if (sellBtn && !sellBtn.dataset.confirming) {
      if (cart.length) {
        sellBtn.disabled = false;
        if (_returnMode) {
          sellBtn.innerHTML = `<span class="icon">🔄</span> <span class="spc-label">${_t('pos.do_return', 'Qaytarishni amalga oshirish')}</span> <span class="spc-sum">${fmt(total)}</span>`;
        } else if (_editingSaleId) {
          sellBtn.innerHTML = `<span class="icon">✅</span> <span class="spc-label">${_t('pos.confirm_order', 'Tasdiqlash')}</span> <span class="spc-sum">${fmt(total)}</span>`;
        } else {
          sellBtn.innerHTML = `<span class="icon">🛒</span> <span class="spc-label">${_t('pos.finish_order', 'Buyurtmani yakunlash')}</span> <span class="spc-sum">${fmt(total)}</span>`;
        }
      } else {
        sellBtn.disabled = true;
        if (_returnMode) {
          sellBtn.innerHTML = `<span class="icon">🔄</span> <span class="spc-label">${_t('pos.do_return', 'Qaytarishni amalga oshirish')}</span>`;
        } else if (!_editingSaleId) {
          sellBtn.innerHTML = `<span class="icon">🛒</span> <span class="spc-label">${_t('pos.finish_order', 'Buyurtmani yakunlash')}</span>`;
        }
      }
    }

    return { subtotal, discount, total, paid };
  }

  // ── PAYMENT TYPE ──────────────────────────────────────────────────────────
  function setPayType(type) {
    payType = type;

    // Highlight ALL matching pay-btn buttons (both hidden grid and pm-check)
    document.querySelectorAll('.pay-btn, .spc-btn').forEach(b => b.classList.remove('selected', 'active'));
    document.querySelectorAll(`.pay-btn[data-type="${type}"], .spc-btn[data-type="${type}"]`).forEach(b => {
      b.classList.add('selected');
      if(b.classList.contains('spc-btn')) b.classList.add('active');
    });

    if (type === 'debt') {
      // Clear all mix inputs for debt
      PAY_TYPES.forEach(t => {
        const el = document.getElementById(`mix-${t}`);
        if (el) el.value = '';
      });
    } else {
      // Auto-fill this type's input with total, clear others
      const total = calcTotals().total;
      PAY_TYPES.forEach(t => {
        const el = document.getElementById(`mix-${t}`);
        if (!el) return;
        if (t === type) {
          el.value = total || '';
        } else {
          el.value = '';
        }
      });
    }
    calcTotals();
  }

  async function fillRemaining(type) {
    const total = calcTotals().total;
    let otherPaid = 0;
    PAY_TYPES.forEach(t => {
      if (t !== type) {
        otherPaid += parseFloat(document.getElementById(`mix-${t}`)?.value) || 0;
      }
    });
    let remaining = Math.max(0, total - otherPaid);

    if (type === 'cashback') {
      if (!selectedCustomer) { Toast.error(_t('pos.select_cust_first', 'Avval mijozni tanlang')); return; }
      // Serverdan real vaqt balansini olamiz
      let bonus = selectedCustomer.cashback_balance || selectedCustomer.bonus_balance || 0;
      try {
        const cb = await API.customers.cashback(selectedCustomer.id);
        bonus = cb.bonus_balance ?? cb.cashback_balance ?? bonus;
        // Mahalliy cache ni yangilaymiz
        selectedCustomer.bonus_balance    = bonus;
        selectedCustomer.cashback_balance = bonus;
        // UI da ham ko'rsatamiz
        const meta = document.getElementById('spc-cust-meta');
        if (meta && bonus > 0) {
          const txt = meta.innerHTML;
          const ballLbl = _t('common.ball', 'Ball') + ':';
          if (!txt.includes(ballLbl)) {
            meta.innerHTML = txt + ` &nbsp;|&nbsp; 🟣 ${ballLbl} ${fmtNum(bonus)}`;
          }
        }
      } catch {}
      if (bonus <= 0) { Toast.error(_t('pos.bonus_low', 'Keshbek balansi yetarli emas (0)')); return; }
      if (remaining > bonus) remaining = bonus;
    }

    const input = document.getElementById(`mix-${type}`);
    if (input) input.value = remaining;
    calcTotals();
  }

  function toggleMorePay(btn) {
    const moreRows = document.getElementById('more-pay-rows');
    if (!moreRows) return;
    const isHidden = moreRows.style.display === 'none';
    moreRows.style.display = isHidden ? 'block' : 'none';
    btn.querySelector('span').textContent = isHidden ? '∧' : '∨';
  }

  function togglePrint(el) {
    printEnabled = !printEnabled;
    DB.set('autoPrint', printEnabled);
    el.classList.toggle('on', printEnabled);
  }

  // ── PRICE MODE (Chakana / Ulgurji) ────────────────────────────────────────
  function _applyPriceModeUI() {
    const r = document.getElementById('pm-retail-btn');
    const w = document.getElementById('pm-wholesale-btn');
    if (!r || !w) return;
    const isW = priceMode === 'wholesale';
    r.style.background = isW ? 'transparent' : '#0560ff';
    r.style.color      = isW ? '#6b7280'     : '#fff';
    w.style.background = isW ? '#0f1f3a'     : 'transparent';
    w.style.color      = isW ? '#fff'        : '#6b7280';
  }

  // Sozlamalardan: Chakana/Ulgurji tugmasini ko'rsatish yoki yashirish
  function applyPriceModeVisibility() {
    const show = PRICE_MODE_TOGGLE && DB.get('showPriceMode', true);
    const wrap = document.getElementById('pm-toggle-wrap');
    if (wrap) wrap.style.display = show ? 'flex' : 'none';
  }

  // Ulgurji rejimda kassa ustida doimiy belgi (kassir chakana deb o'ylab sotmasin)
  function _applyPriceBadge() {
    const el = document.getElementById('pos-price-mode-badge');
    if (el) el.style.display = priceMode === 'wholesale' ? 'inline-flex' : 'none';
  }

  function setPriceMode(mode) {
    priceMode = mode === 'wholesale' ? 'wholesale' : 'retail';
    DB.set('priceMode', priceMode);
    _applyPriceModeUI();
    _applyPriceBadge();

    // Update existing cart item prices based on product's new mode price
    cart.forEach(item => {
      const p = allProducts.find(x => x.id == item.product_id)
             || DB.get('favorites_full', []).find(x => x.id == item.product_id);
      if (!p) return;
      if (item.variant_id) {
        const v = _variantsOf(p).find(x => String(x.id) === String(item.variant_id));
        if (v) item.unit_price = _variantPrice(p, v);
        return;
      }
      if (item.pack_unit_id) {
        const u = _packUnits(p).find(x => String(x.id) === String(item.pack_unit_id));
        item.unit_price = u ? _unitPrice(p, u) : _getPrice(p) * (item._ratio || 1);
      } else {
        item.unit_price = _getPrice(p);
      }
    });

    renderCart();
    calcTotals();
    renderContent();
    Toast.info(mode === 'wholesale' ? _t('pos.mode_wholesale', "🏭 Ulgurji narxlarga o'tildi") : _t('pos.mode_retail', "🛒 Chakana narxlarga o'tildi"));
  }

  // ── CUSTOMER SEARCH ───────────────────────────────────────────────────────
  let custBlurTimer = null;

  let custSearchTimer = null;
  // Serverdan (butun korxona) topilganlar: faqat shu qidiruv uchun ko'rsatiladi, kassa ro'yxatiga qo'shilmaydi
  let custRemote = [];

  const _custNorm = s => String(s || '').toLowerCase().replace(/[\u02BB\u02BC\u2018\u2019`\u00B4]/g, "'").trim();

  // Mijoz qidiruvi: ism boshidan yoki biror so'z boshidan (1-2 harf faqat shunday), 3+ harfda ism ichidan ham.
  // Telefon raqami va bonus kartasi bo'yicha ham. Natija: 0 ism boshi, 1 so'z boshi, 2 ism ichida/telefon; -1 mos emas.
  function custMatchRank(c, q) {
    q = _custNorm(q);
    if (!q) return 0;
    const name = _custNorm(c && c.name);
    if (name.startsWith(q)) return 0;
    if (name.split(/[\s.,()\-]+/).some(w => w && w.startsWith(q))) return 1;
    if (q.length >= 3 && name.includes(q)) return 2;
    const qDigits = q.replace(/\D/g, '');
    if (qDigits.length >= 2 && qDigits.length === q.replace(/[\s+()\-]/g, '').length
        && c && c.phone && String(c.phone).replace(/\D/g, '').includes(qDigits)) return 2;
    if (c && c.loyalty_card && String(c.loyalty_card).toLowerCase() === q) return 0;
    return -1;
  }

  function custOnInput(val) {
    const drop = document.getElementById('pos-cust-drop');
    const clearBtn = document.getElementById('pos-cust-clear');
    if (clearBtn) clearBtn.style.display = val ? 'inline' : 'none';
    const q = val.trim().toLowerCase();
    custRemote = [];
    _renderCustDrop(q);
    drop.style.display = 'block';

    clearTimeout(custSearchTimer);
    if (q.length >= 2 && navigator.onLine) {
      custSearchTimer = setTimeout(async () => {
        try {
          let resp = await API.customers.list({ search: q, limit: 15 });
          if (resp && resp.items) resp = resp.items;
          else if (resp && resp.results) resp = resp.results;
          else if (!Array.isArray(resp)) resp = [];
          
          const cur = (document.getElementById('pos-cust-input')?.value || '').trim().toLowerCase();
          if (cur !== q) return; // kassir yozishda davom etgan: eski javob kerak emas
          if (Array.isArray(resp) && resp.length > 0) {
            custRemote = resp.filter(apiC => !customers.some(c => String(c.id) === String(apiC.id)));
            if (custRemote.length) _renderCustDrop(q);
          }
        } catch {}
      }, 400);
    }
  }

  function custOnFocus() {
    clearTimeout(custBlurTimer);
    const input = document.getElementById('pos-cust-input');
    // Select all text so user can immediately type new name without clearing manually
    if (input) input.select();
    // Show ALL customers on focus (don't filter by current default name)
    _renderCustDrop('');
    document.getElementById('pos-cust-drop').style.display = 'block';
  }

  function custKeyDown(e) {
    const val = (e.target.value || '').trim();
    if (e.key === 'Enter' || e.key === 'Tab') {
      // Shtrix-kod / loyalty karta skanerlandi: avtomatik savatga qo'shamiz va mijoz UI ni buzmaymiz
      if (_isBarcodeScanInput(val)) {
        e.preventDefault();
        e.target.value = '';
        Promise.resolve(handleScan(val)).finally(() => {
          _restoreCustomerUI();
          custHideDrop();
          if (e.target.blur) e.target.blur();
          focusScan();
        });
        return;
      }
      if (e.key === 'Tab') return;
      // Select first item in dropdown
      const first = document.querySelector('#pos-cust-drop div[onmousedown]');
      if (first) { e.preventDefault(); first.dispatchEvent(new MouseEvent('mousedown', {bubbles:true})); }
    }
    if (e.key === 'Escape') {
      custHideDrop();
      e.target.blur();
    }
  }

  function custHideDrop() {
    custBlurTimer = setTimeout(() => {
      document.getElementById('pos-cust-drop').style.display = 'none';
    }, 200);
  }

  // Qarz toifasi (server: debt_risk green/yellow/red, debt_days) — kichik rangli belgi
  const _RISK = { green: ['#e7f7ef', '#0f7a4d', '#10b981'], yellow: ['#fdf4e3', '#92600a', '#f59e0b'], red: ['#fdecec', '#b42323', '#dc2626'] };
  function _riskBadgeHtml(c) {
    const r = c && _RISK[c.debt_risk];
    if (!r || !(Number(c.debt_balance) > 0)) return '';
    const name = _t('pos.risk_' + c.debt_risk, { green: 'Yashil', yellow: 'Sariq', red: 'Qizil' }[c.debt_risk]);
    const days = c.debt_days != null ? ' · ' + _t('pos.risk_days', '{n} kun', { n: c.debt_days }) : '';
    return `<span class="cd-chip cd-risk" style="background:${r[0]};color:${r[1]}"><i style="background:${r[2]}"></i>${esc(name)}${days}</span>`;
  }

  function _renderCustDrop(q) {
    const drop = document.getElementById('pos-cust-drop');
    if (!drop) return;

    const list = q
      ? customers.concat(custRemote)
          .map(c => [c, custMatchRank(c, q)])
          .filter(([, r]) => r >= 0)
          .sort((a, b) => a[1] - b[1])
          .map(([c]) => c)
      : customers;

    const rows = list.slice(0, 30).map(c => {
      const initial = esc((c.name || '?').trim().charAt(0).toUpperCase() || '?');
      const debtN  = Number(c.debt_balance) || 0;
      const bonusN = Number(c.cashback_balance || c.bonus_balance) || 0;
      const chips = _riskBadgeHtml(c) +
                    (debtN  > 0 ? `<span class="cd-chip cd-debt">${_t('pos.cust_debt_chip', 'Qarz {val}', { val: fmtNum(debtN) })}</span>` : '') +
                    (bonusN > 0 ? `<span class="cd-chip cd-bonus">${_t('pos.cust_ball_chip', 'Ball {val}', { val: fmtNum(bonusN) })}</span>` : '');
      return `
        <div class="cd-item" onmousedown="event.preventDefault();POS.custSelect(${c.id})">
          <span class="cd-avatar">${initial}</span>
          <span class="cd-main">
            <span class="cd-name">${esc(c.name)}</span>
            <span class="cd-phone">${c.phone ? esc(c.phone) : _t('pos.no_phone', 'Telefon kiritilmagan')}</span>
          </span>
          <span class="cd-chips">${chips}</span>
        </div>`;
    }).join('');

    drop.innerHTML = rows || `<div class="cd-empty">${_t('pos.cust_not_found', 'Mijoz topilmadi')}</div>`;
  }

  function custSelect(id) {
    // Use == (loose) to handle string/number ID mismatch from server
    let c = customers.find(x => x.id == id);
    if (!c) {
      // boshqa filial mijozi (qidiruvdan): tanlanganda kassa ro'yxatiga qo'shiladi
      c = custRemote.find(x => x.id == id);
      if (!c) return;
      customers.push(c);
      if (typeof DB !== 'undefined') DB.idbPut('customers', c).catch(() => {});
    }
    custRemote = [];
    selectedCustomer = c;
    DB.set('activeCustId', String(c.id)); // Tanlangan mijozni doimiy saqlaymiz

    const input = document.getElementById('pos-cust-input');
    const clearBtn = document.getElementById('pos-cust-clear');
    if (input) input.value = c.name;
    if (clearBtn) clearBtn.style.display = 'inline';
    document.getElementById('pos-cust-drop').style.display = 'none';

    // Qarz/bonus ma'lumotini ko'rsatish (top bar)
    const debtLbl = _t('common.debt', 'Qarz');
    const ballLbl = _t('common.ball', 'Ball');
    const info = document.getElementById('customer-debt-info');
    if (info) {
      let html = '';
      if (c.debt_balance > 0) html += `<span style="color:#ef4444;margin-right:8px">${debtLbl}: ${fmt(c.debt_balance)}</span>`;
      html += _riskBadgeHtml(c);
      const bonus = c.cashback_balance || c.bonus_balance || 0;
      if (bonus > 0) html += `<span style="color:#8b5cf6">${ballLbl}: ${fmtNum(bonus)}</span>`;
      info.innerHTML = html;
    }

    // To'lov panelida mijoz blokini yangilash
    const spcInfo = document.getElementById('spc-customer-info');
    const spcName = document.getElementById('spc-cust-name');
    const spcMeta = document.getElementById('spc-cust-meta');
    if (spcInfo && spcName) {
      spcName.textContent = c.name;
      const _renderMeta = (bonus, debt) => {
        const dL = _t('common.debt', 'Qarz');
        const bL = _t('common.ball', 'Ball');
        let metaParts = [];
        if (c.phone) metaParts.push(c.phone);
        if (debt > 0)  metaParts.push(`🔴 ${dL}: ${fmt(debt)}`);
        if (bonus > 0) metaParts.push(`🟣 ${bL}: ${fmtNum(bonus)}`);
        if (spcMeta) spcMeta.innerHTML = metaParts.join(' &nbsp;|&nbsp; ') || '&nbsp;';
      };
      _renderMeta(c.cashback_balance || c.bonus_balance || 0, c.debt_balance || 0);
      spcInfo.style.display = 'block';

      // Orqa fonda serverdan real balansni yangilaymiz
      API.customers.cashback(c.id).then(cb => {
        const bonus = cb.bonus_balance ?? cb.cashback_balance ?? 0;
        const debt  = cb.debt_balance ?? c.debt_balance ?? 0;
        selectedCustomer.bonus_balance    = bonus;
        selectedCustomer.cashback_balance = bonus;
        selectedCustomer.debt_balance     = debt;
        _renderMeta(bonus, debt);
        // Qarz info (top bar) ham yangilansin
        const info = document.getElementById('customer-debt-info');
        if (info) {
          const dL = _t('common.debt', 'Qarz');
          const bL = _t('common.ball', 'Ball');
          let html = '';
          if (debt  > 0) html += `<span style="color:#ef4444;margin-right:8px">${dL}: ${fmt(debt)}</span>`;
          html += _riskBadgeHtml(selectedCustomer);
          if (bonus > 0) html += `<span style="color:#8b5cf6">${bL}: ${fmtNum(bonus)}</span>`;
          info.innerHTML = html;
        }
      }).catch(() => {});
    }
  }

  function custClear() {
    selectedCustomer = null;
    DB.remove('activeCustId'); // Saqlangan active mijozni ham tozalaymiz
    const input = document.getElementById('pos-cust-input');
    const clearBtn = document.getElementById('pos-cust-clear');
    const drop = document.getElementById('pos-cust-drop');
    if (input) { input.value = ''; input.focus(); }
    if (clearBtn) clearBtn.style.display = 'none';
    if (drop) drop.style.display = 'none';
    const info = document.getElementById('customer-debt-info');
    if (info) info.innerHTML = '';
    // To'lov panelida mijoz blokini yashirish
    const spcInfo = document.getElementById('spc-customer-info');
    if (spcInfo) spcInfo.style.display = 'none';
  }

  function selectCustomer(id) {
    if (!id) { custClear(); return; }
    custSelect(typeof id === 'number' ? id : parseInt(id));
  }

  // ── CUSTOMER UI RESTORE (navigatsiya/sync dan keyin) ────────────────────
  function _restoreCustomerUI() {
    if (!selectedCustomer) return;
    // Input maydoni
    const input = document.getElementById('pos-cust-input');
    if (input && input.value !== selectedCustomer.name) {
      input.value = selectedCustomer.name;
    }
    // "X" tugmasi
    const clearBtn = document.getElementById('pos-cust-clear');
    if (clearBtn) clearBtn.style.display = 'inline';
    // To'lov paneli mijoz bloki
    const debtLbl = _t('common.debt', 'Qarz');
    const ballLbl = _t('common.ball', 'Ball');
    const spcInfo = document.getElementById('spc-customer-info');
    const spcName = document.getElementById('spc-cust-name');
    const spcMeta = document.getElementById('spc-cust-meta');
    if (spcInfo && spcName) {
      spcName.textContent = selectedCustomer.name;
      if (spcMeta) {
        const bonus = selectedCustomer.cashback_balance || selectedCustomer.bonus_balance || 0;
        const debt  = selectedCustomer.debt_balance || 0;
        const parts = [];
        if (selectedCustomer.phone) parts.push(selectedCustomer.phone);
        if (debt  > 0) parts.push(`🔴 ${debtLbl}: ${fmt(debt)}`);
        if (bonus > 0) parts.push(`🟣 ${ballLbl}: ${fmtNum(bonus)}`);
        spcMeta.innerHTML = parts.join(' &nbsp;|&nbsp; ') || '&nbsp;';
      }
      spcInfo.style.display = 'block';
    }
    // Topbar qarz/bonus ma'lumoti
    const info = document.getElementById('customer-debt-info');
    if (info) {
      let html = '';
      const debt  = selectedCustomer.debt_balance || 0;
      const bonus = selectedCustomer.cashback_balance || selectedCustomer.bonus_balance || 0;
      if (debt  > 0) html += `<span style="color:#ef4444;margin-right:8px">${debtLbl}: ${fmt(debt)}</span>`;
      html += _riskBadgeHtml(selectedCustomer);
      if (bonus > 0) html += `<span style="color:#8b5cf6">${ballLbl}: ${fmtNum(bonus)}</span>`;
      info.innerHTML = html;
    }
  }

  // ── YANGI MIJOZ QO'SHISH (POS dan) ───────────────────────────────────────
  function openAddCustomerModal() {
    // Karta raqamini avtomatik generatsiya
    function _genCard() {
      return '8888 ' + Math.floor(1000 + Math.random()*9000) + ' '
           + Math.floor(1000 + Math.random()*9000) + ' '
           + Math.floor(1000 + Math.random()*9000);
    }

    const inp = 'width:100%;padding:10px 12px;border:1.5px solid #e5e7eb;border-radius:9px;font-size:14px;outline:none;box-sizing:border-box;transition:.15s';
    const lbl = 'font-size:12px;font-weight:700;color:#6b7280;display:block;margin-bottom:4px;margin-top:10px';

    Modal.show(_t('cust_add.title', "👤 Yangi mijoz qo'shish"), `
      <div style="min-width:320px">
        <label style="${lbl}">${_t('cust_add.name_lbl', 'Ism familiya')} <span style="color:#ef4444">*</span></label>
        <input id="ncm-name" type="text" placeholder="${esc(_t('cust_add.name_ph', 'Javohir Toshmatov'))}" style="${inp}"
          onfocus="this.style.borderColor='#6366f1'" onblur="this.style.borderColor='#e5e7eb'"/>

        <label style="${lbl}">${_t('cust_add.phone_lbl', 'Telefon')}</label>
        <input id="ncm-phone" type="text" placeholder="${esc(_t('cust_add.phone_ph', '+998 90 123 45 67'))}" style="${inp}"
          onfocus="this.style.borderColor='#6366f1'" onblur="this.style.borderColor='#e5e7eb'"/>

        <label style="${lbl}">${_t('cust_add.address_lbl', 'Manzil')}</label>
        <input id="ncm-address" type="text" maxlength="500" placeholder="${esc(_t('cust_add.address_ph', "Shahar, ko'cha, uy"))}" style="${inp}"
          onfocus="this.style.borderColor='#6366f1'" onblur="this.style.borderColor='#e5e7eb'"/>

        <label style="${lbl}">${_t('cust_add.debt_lbl_cur', "Boshlang'ich qarz / Joriy qarz ({cur})", { cur: _cur() })}</label>
        <input id="ncm-debt" type="number" min="0" placeholder="${esc(_t('cust_add.debt_ph', 'Masalan: 50000'))}" style="${inp}"
          onfocus="this.style.borderColor='#6366f1'" onblur="this.style.borderColor='#e5e7eb'"/>

        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;margin-bottom:4px">
          <span style="font-size:12px;font-weight:700;color:#6b7280">${_t('cust_add.card_lbl', 'Karta raqami')}</span>
          <button onclick="document.getElementById('ncm-card').value=POS._genCardPublic()"
            style="background:none;border:none;color:#6366f1;font-size:12px;font-weight:700;cursor:pointer;padding:0">${_t('cust_add.gen_btn', 'Generatsiya qilish')}</button>
        </div>
        <input id="ncm-card" type="text" placeholder="${esc(_t('cust_add.card_ph', 'Masalan: 8888 1234 5678 9012'))}" style="${inp}"
          onfocus="this.style.borderColor='#6366f1'" onblur="this.style.borderColor='#e5e7eb'"/>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <div>
            <label style="${lbl}">${_t('cust_add.cashback_lbl', 'Keshbek (%)')}</label>
            <input id="ncm-cashback" type="number" min="0" max="100" step="0.1" placeholder="${esc(_t('cust_add.cashback_ph', 'Masalan: 3.5'))}" style="${inp}"
              onfocus="this.style.borderColor='#6366f1'" onblur="this.style.borderColor='#e5e7eb'"/>
          </div>
          <div>
            <label style="${lbl}">${_t('cust_add.limit_lbl2', 'Kredit limiti')}</label>
            <input id="ncm-limit" type="number" min="0" placeholder="0" value="0" style="${inp}"
              onfocus="this.style.borderColor='#6366f1'" onblur="this.style.borderColor='#e5e7eb'"/>
          </div>
        </div>
      </div>`,
      [
        { label: _t('common.save', '💾 Saqlash'), cls: 'btn-primary', fn: _saveNewCustomer },
        { label: _t('common.cancel', 'Bekor'),   cls: 'btn-secondary', fn: Modal.close },
      ]
    );
    setTimeout(() => document.getElementById('ncm-name')?.focus(), 80);
  }

  async function _saveNewCustomer() {
    const name     = document.getElementById('ncm-name')?.value.trim();
    const phone    = document.getElementById('ncm-phone')?.value.trim();
    const address  = document.getElementById('ncm-address')?.value.trim()     || '';
    const debt     = parseFloat(document.getElementById('ncm-debt')?.value)   || 0;
    const card     = document.getElementById('ncm-card')?.value.trim()        || '';
    const cashback = parseFloat(document.getElementById('ncm-cashback')?.value) || 0;
    const limit    = parseFloat(document.getElementById('ncm-limit')?.value)   || 0;

    if (!name) { Toast.error(_t('cust_add.need_name', 'Ism familiyani kiriting!')); document.getElementById('ncm-name')?.focus(); return; }

    const saveBtn = document.querySelector('#modal-actions .btn-primary');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = _t('common.saving', '⏳ Saqlanmoqda...'); }

    try {
      const body = {
        name,
        phone:           phone   || undefined,
        address:         address || undefined,
        debt_balance:    debt    || undefined,
        card_number:     card    || undefined,
        loyalty_card:    card    || undefined,
        cashback_rate:   cashback || undefined,
        credit_limit:    limit   || undefined,
      };

      let created;
      try {
        created = await API.customers.create(body);
      } catch (err) {
        if (!Journal.isNet(err)) throw err;
        // Internet yo'q: mijoz mahalliy saqlanadi (vaqtincha manfiy ID) va internet paydo bo'lganda serverga yuboriladi
        const tempId = -Date.now();
        await DB.idbPut('offline_customers', { temp_id: tempId, body });
        created = { ...body, id: tempId, _local: true };
        Toast.info(_t('cust_add.saved_off', "Mijoz oflayn saqlandi. Internet paydo bo'lganda serverga yuboriladi"));
      }

      // Mahalliy customers massiviga qo'shamiz
      const newCust = {
        _local:        !!created._local,
        id:            created.id,
        name:          created.name          || name,
        phone:         created.phone         || phone,
        address:       created.address       || address,
        debt_balance:  created.debt_balance  ?? debt,
        bonus_balance: created.bonus_balance ?? 0,
        cashback_balance: created.cashback_balance ?? 0,
        loyalty_card:  created.loyalty_card  || card,
        card_number:   created.card_number   || card,
      };
      customers.unshift(newCust);

      // IndexedDB ga ham saqlaymiz
      try {
        const allCusts = await DB.idbGetAll('customers') || [];
        allCusts.unshift(newCust);
        await DB.idbPutMany('customers', allCusts);
      } catch {}

      Modal.close();
      Toast.success(_t('cust_add.saved_pos', "✅ {name}: mijoz qo'shildi va tanlandi", { name }));

      // Yangi mijozni avtomatik tanlaymiz
      custSelect(newCust.id);

      // Mijozlar sahifasi ochiq bo'lsa yangilaymiz
      const ap = document.querySelector('.page.active')?.id;
      if (ap === 'page-customers' && typeof Customers !== 'undefined') {
        setTimeout(() => Customers.load(), 200);
      }
    } catch (e) {
      Toast.error(_t('common.error_prefix', 'Xato: ') + e.message);
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = _t('common.save', '💾 Saqlash'); }
    }
  }

  // ── PARK CART (bir vaqtda bir nechta mijoz) ───────────────────────────────
  function _renderParkSlots() {
    const bar = document.getElementById('park-bar');
    if (!bar) return;
    if (parkedCarts.length === 0) { bar.style.display = 'none'; return; }
    bar.style.display = 'flex';
    bar.innerHTML = parkedCarts.map(p => `
      <button onclick="POS.restoreCart(${p.id})"
        style="padding:6px 14px;border-radius:20px;border:2px solid var(--soft-dark);background:#fff;
               color:var(--soft-dark);font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap;
               display:flex;align-items:center;gap:5px">
        🛒 <span>${esc((p.label || _t('pos.client_fallback', 'Mijoz')).slice(0, 12))}</span>
        <span style="opacity:.6">${fmtNum(p.total)}</span>
      </button>`).join('');
  }

  function parkCart() {
    if (!cart.length) { Toast.info(_t('pos.park_empty', "Savat bo'sh")); return; }
    if (parkedCarts.length >= 4) { Toast.error(_t('pos.park_max', 'Maksimum 4 ta savat kutishi mumkin')); return; }
    const { total } = calcTotals();
    parkedCarts.push({
      id:       Date.now(),
      label:    selectedCustomer?.name || selectedCustomer?.full_name || _t('pos.unknown_cust', "Noma'lum"),
      cart:     cart.map(i => ({ ...i })),
      customer: selectedCustomer ? { ...selectedCustomer } : null,
      payType,
      total,
    });
    DB.set('parkedCarts', parkedCarts);
    clearCart();
    _renderParkSlots();
    Toast.info(_t('pos.park_done', "Savat kutishga qo'yildi"));
  }

  function restoreCart(id) {
    const idx = parkedCarts.findIndex(p => p.id === id);
    if (idx === -1) return;
    if (cart.length > 0) {
      // Joriy savatni ham park qilamiz
      if (parkedCarts.length >= 4) { Toast.error(_t('pos.park_finish_cur', 'Avval joriy savatni yakunlang')); return; }
      const { total } = calcTotals();
      parkedCarts.push({
        id:       Date.now(),
        label:    selectedCustomer?.name || selectedCustomer?.full_name || _t('pos.unknown_cust', "Noma'lum"),
        cart:     cart.map(i => ({ ...i })),
        customer: selectedCustomer ? { ...selectedCustomer } : null,
        payType,
        total,
      });
    }
    const parked = parkedCarts.splice(idx, 1)[0];
    DB.set('parkedCarts', parkedCarts);
    // Savatni tiklash
    cart = parked.cart.map(i => ({ ...i }));
    setPayType(parked.payType || 'cash');
    if (parked.customer) {
      custSelect(parked.customer.id);
    } else {
      custClear();
    }
    renderCart();
    calcTotals();
    _renderParkSlots();
    Toast.success(_t('pos.park_restored', 'Savat tiklandi'));
  }

  // ── SELL ──────────────────────────────────────────────────────────────────
  let _selling = false; // sotuv jarayonida qayta bosishdan himoya
  async function sell() {
    if (!_commitDraft()) return;
    if (!cart.length || _selling) return;

    // Smena yopiq bo'lsa sotuv amalga oshmaydi: ochish oynasi chiqadi (holat noma'lum, oflayn — to'xtamaydi)
    if (typeof Shift !== 'undefined' && !(await Shift.ensure())) return;

    // Mijoz tanlanmagan bo'lsa sotuv amalga oshirilmaydi (dorixonada mijoz ixtiyoriy)
    if (!selectedCustomer && _custRequired()) {
      Toast.error(_t('pos.select_cust_first', 'Avval mijozni tanlang!'));
      return;
    }

    // Dorixona: sotuv cheklanmaydi — retsept ixtiyoriy (savat qatoridagi "Retsept" tugmasi), markirovka majburiy emas

    const { discount, total } = calcTotals();

    // Qancha to'langan hisoblash
    let paidAmount = PAY_TYPES.reduce((sum, t) =>
      sum + (parseFloat(document.getElementById(`mix-${t}`)?.value) || 0), 0);

    // Keshbek miqdori mijoz balansidan oshmasligi kerak
    const pCashbackCheck = parseFloat(document.getElementById('mix-cashback')?.value) || 0;
    if (pCashbackCheck > 0) {
      const maxBonus = selectedCustomer?.bonus_balance || selectedCustomer?.cashback_balance || 0;
      if (pCashbackCheck > maxBonus) {
        Toast.error(_t('pos.bonus_exceeds', 'Keshbek balansi yetarli emas. Mavjud: {max} ball', { max: fmtNum(maxBonus) }));
        return;
      }
    }

    // Effective payment type aniqlash
    const filledTypes = PAY_TYPES.filter(t =>
      (parseFloat(document.getElementById(`mix-${t}`)?.value) || 0) > 0);

    let effectiveType;
    if (payType === 'debt' || paidAmount === 0) {
      // Hech narsa kiritilmasa — qarzga sotuv
      effectiveType = 'debt';
      paidAmount = 0;
    } else if (filledTypes.length > 1) {
      effectiveType = 'mixed';
    } else if (filledTypes.length === 1) {
      effectiveType = filledTypes[0];
    } else {
      effectiveType = payType;
    }

    const debtAmount = effectiveType === 'debt' ? total : Math.max(0, total - paidAmount);

    // Mijozsiz sotuv (dorixona): qarz bo'lmaydi, to'lov to'liq kiritilishi kerak (server ham shunday talab qiladi)
    if (debtAmount > 0 && !selectedCustomer) {
      Toast.error(_t('pos.enter_full_pay', "To'lov summasini kiriting: {total}. Qarzga sotish uchun mijozni tanlang.", { total: fmt(total) }));
      return;
    }

    if (debtAmount > 0) {
      Modal.show(
        _t('pos.debt_modal_title', 'Qarzga sotish'),
        _t('pos.debt_modal_msg', 'Mijoz <b>{name}</b> ga haqiqatan ham <b>{amount}</b> qarzga sotmoqchimisiz?', { name: esc(selectedCustomer.name), amount: fmt(debtAmount) }),
        [
          { label: _t('pos.debt_modal_yes', 'Ha, qarzga sotish'), cls: 'btn-danger', fn: () => { Modal.close(); _proceedSell(); } },
          { label: _t('common.cancel_full', "Yo'q, bekor qilish"), cls: 'btn-secondary', fn: () => { Modal.close(); document.getElementById('pos-sell-btn').disabled = false; } }
        ]
      );
    } else {
      _proceedSell();
    }

    async function _proceedSell() {
      if (_selling) return;
      _selling = true;

      const apiPaymentType = effectiveType;
      const btn = document.getElementById('pos-sell-btn');
      btn.disabled    = true;
      btn.textContent = _t('common.saving', '⏳ Saqlanmoqda...');

      // Sotuv boshida snapshot: keyingi await lar paytida savat/mijoz o'zgarsa ham chek va qoldiq to'g'ri bo'ladi
      const soldItems = cart.map(i => ({ ...i }));
      const custSnap  = selectedCustomer;

      const pCash     = parseFloat(document.getElementById('mix-cash')?.value)     || 0;
      const pCard     = parseFloat(document.getElementById('mix-card')?.value)     || 0;
      const pUzcard   = parseFloat(document.getElementById('mix-uzcard')?.value)   || 0;
      const pHumo     = parseFloat(document.getElementById('mix-humo')?.value)     || 0;
      const pClick    = parseFloat(document.getElementById('mix-click')?.value)    || 0;
      const pPayme    = parseFloat(document.getElementById('mix-payme')?.value)    || 0;
      const pUzum     = parseFloat(document.getElementById('mix-uzum')?.value)     || 0;
      const pCashback = parseFloat(document.getElementById('mix-cashback')?.value) || 0;

      const _now = new Date();
      const _pad = n => String(n).padStart(2, '0');
      // Mahalliy chek raqami (soniya + tasodifiy raqam); server raqami kelsa u bilan almashtiriladi
      let _receiptNum = `S${_now.getFullYear()}${_pad(_now.getMonth()+1)}${_pad(_now.getDate())}` +
                        `${_pad(_now.getHours())}${_pad(_now.getMinutes())}${_pad(_now.getSeconds())}${Math.floor(Math.random() * 90 + 10)}`;
      const _prevDebt = custSnap?.debt_balance ?? custSnap?.balance ?? custSnap?.debt ?? 0;
      const _idemKey  = Sync.newIdemKey();

      // Server items ni ketma-ket qayta ishlaydi. Tarkibiy (son) avval bo'lsa,
      // uning konversiyasi manba to'g'ridan sotilishidan oldin bo'ladi.
      const _cartIdSet = new Set(soldItems.map(i => String(i.product_id)));
      const _isConv = item => {
        const p = _prodById(item.product_id);
        return !!(p && p._sourceProductId && _cartIdSet.has(String(p._sourceProductId)));
      };
      const _sorted = [...soldItems.filter(_isConv), ...soldItems.filter(i => !_isConv(i))];

      // Qaytim naqddan beriladi: serverga SOF (qaytimsiz) to'lov yuboramiz — kassa summasi oshib ketmasin
      const _change = Math.max(0, paidAmount - total);
      const _net = { cash: pCash, card: pCard, uzcard: pUzcard, humo: pHumo, click: pClick, payme: pPayme, uzum: pUzum, cashback: pCashback };
      let _rem = _change;
      for (const k of ['cash', 'card', 'uzcard', 'humo', 'click', 'payme', 'uzum', 'cashback']) {
        const t = Math.min(_net[k], _rem); _net[k] -= t; _rem -= t;
      }
      const _paidNet = paidAmount - _change;

      const body = {
        items: _sorted.map(i => {
          const isPh = _pharmacy();
          const ratio = (!isPh && i.pack_unit_id && (Number(i._ratio) || 1) > 1) ? Number(i._ratio) : 1;
          const effQty = i.quantity * ratio;
          const effPrice = ratio > 1 ? Math.round((i.unit_price / ratio) * 10000) / 10000 : i.unit_price;
          return {
            product_id:   i.product_id,
            ...(i.variant_id ? { variant_id: i.variant_id } : {}),   // o'lcham
            quantity:     effQty,
            unit_price:   effPrice,
            ...(ratio > 1 ? { price_manual: true } : {}),
            discount:     0,
            warehouse_id: i.warehouse_id || null,
            ...(isPh && i.pack_unit_id ? { unit_id: i.pack_unit_id } : {}),   // dorixona: quti/blister (miqdor shu birlikda)
            ...(i.labels && i.labels.length ? { marking_codes: i.labels } : {}),   // skanerlangan Data Matrix kodlari
          };
        }),
        ...(_pharmacy() ? _rxPayload(_rxItems()) : {}),   // dorixona: retsept(lar) yoki retseptsiz sotish sababi
        status:          'completed',
        payment_type:    apiPaymentType,
        paid_amount:     _paidNet,
        debt_amount:     debtAmount,
        discount_amount: discount,
        customer_id:     custSnap ? custSnap.id : null,
        paid_cash:       _net.cash,
        paid_card:       _net.card,
        paid_uzcard:     _net.uzcard,
        paid_humo:       _net.humo,
        paid_click:      _net.click,
        paid_payme:      _net.payme,
        paid_uzum:       _net.uzum,
        paid_cashback:   _net.cashback,
        price_mode:      priceMode,   // Sozlamalar -> Narx turi: ulgurjida server ulgurji narxni qabul qiladi
      };
      const offlineBody = {
        ...body,
        created_at:      _now.toISOString(),
        date:            _now.toISOString(),
      };

      // ── 1) Sotuvni saqlash: avval serverga; tarmoq muammosi bo'lsa mahalliy navbatga ─────────
      // Chek FAQAT sotuv saqlangandan keyin chiqariladi (saqlanmagan sotuv uchun chek chiqmasin).
      const baseReceipt = {
        receipt_number: _receiptNum, number: _receiptNum, date: _now.toISOString(),
        cashier: DB.get('user')?.name || _t('nav.cashier_def', 'Kassir'),
        customer_name: custSnap?.name || custSnap?.full_name || custSnap?.first_name || '',
        customer_phone: custSnap?.phone || '',
        customer_prev_debt: _prevDebt,
        items: soldItems.map(i => ({ name: i.name, quantity: i.quantity, unit_price: i.unit_price, total: Math.round(i.quantity * i.unit_price), unit: i.unit,
          warehouse_name: i.warehouse_name || '', _ratio: i._ratio, base_unit: i.base_unit })),
        total, discount, paid: paidAmount, paid_amount: paidAmount, debt: debtAmount, debt_amount: debtAmount,
        change: _change, payment_type: effectiveType,
        paid_cash: pCash, paid_card: pCard, paid_uzcard: pUzcard, paid_humo: pHumo,
        paid_click: pClick, paid_payme: pPayme, paid_uzum: pUzum, paid_cashback: pCashback,
        prescriptions: body.prescriptions || [],   // dorixona: chek oxirida retsept raqami va sanasi
      };
      let _serverId = null, _localId = null;
      let savedOffline = false;
      try {
        if (navigator.onLine) {
          try {
            const created = await API.sales.create(body, _idemKey);
            // Dorixona: server ogohlantirishlari (masalan, eski retsept)
            if (created && Array.isArray(created.warnings)) created.warnings.forEach(w => w && w.message && Toast.warning('⚠️ ' + w.message));
            const srvNum = created && (created.receipt_number || created.number);
            if (srvNum) _receiptNum = String(srvNum);
            if (created && (created.created_at || created.date)) baseReceipt.date = created.created_at || created.date;
            _serverId = (created && created.id != null) ? created.id : null;
            // Oldingi qarz: kassadagi mijoz ma'lumoti eskirgan bo'lishi mumkin (boshqa kassa / saytdagi qarz) — server qiymati
            const _srvPrev = _srvPrevDebt(created);
            if (_srvPrev != null) {
              baseReceipt.customer_prev_debt = _srvPrev;
              if (custSnap) custSnap.debt_balance = _srvPrev;
            }
          } catch (serverErr) {
            if (!(serverErr.network || serverErr.retryable)) throw serverErr;
            // Internet "bor" ko'rinadi, lekin server javob bermadi — sotuvni yo'qotmaymiz
            _localId = (await Sync.saveSaleLocally(offlineBody, _idemKey, baseReceipt)).local_id;
            savedOffline = true;
          }
        } else {
          _localId = (await Sync.saveSaleLocally(offlineBody, _idemKey, baseReceipt)).local_id;
          savedOffline = true;
        }
      } catch (e) {
        console.error('[SELL ERROR]', e.message, JSON.stringify(body));
        _selling = false;
        btn.disabled  = false;
        btn.innerHTML = `<span class="icon">🛒</span> <span class="spc-label">${_t('pos.finish_order', 'Buyurtmani yakunlash')}</span> <span class="spc-sum">${fmt(total)}</span>`;
        // Dorixona: retsept — oyna va qayta yuborish; butun quti — "dona qilib sotish"; boshqasi — to'liq matn
        if (_pharmacy() && !e.network) { _pharmacyReject(e, () => sell()); return; }
        Toast.error('❌ ' + (e.message || _t('pos.server_err', 'Server xatosi')));
        return;
      }

      // Sotuv saqlandi — savatni DARHOL tozalaymiz (qayta bosilsa dublikat sotuv bo'lmasligi uchun)
      Toast.success(savedOffline
        ? _t('pos.sale_saved_off', "✅ Sotuv yozildi (Fonda serverga jo'natiladi)")
        : _t('pos.sale_saved_ok', '✅ Sotuv amalga oshirildi'));
      clearCart();
      renderContent();
      if (_serverId != null) Journal.recordSale(_serverId, { ...baseReceipt, receipt_number: _receiptNum, number: _receiptNum });

      try {
        // ── 2) Mahalliy qoldiq va qarzni yangilash ───────────────────────────────────────────
        soldItems.forEach(item => {
          const p = _prodById(item.product_id);
          if (p) {
            p.stock -= item.quantity * (item._ratio || 1);
            // Tarkibiy mahsulot uchun manba mahsulot qoldig'ini ham kamaytiramiz
            if (p._sourceProductId && p._conversionRatio) {
              const src = allProducts.find(x => String(x.id) === String(p._sourceProductId));
              if (src) {
                src.stock -= item.quantity * p._conversionRatio;
                src._sourceStock = src.stock;
              }
            }
          }
        });
        try { await DB.idbPutMany('products', allProducts); } catch (e) { console.warn('Qoldiqni saqlashda xato:', e); }

        if (custSnap && debtAmount > 0) {
          custSnap.debt_balance = (custSnap.debt_balance || 0) + debtAmount;
          const cIdx = customers.findIndex(c => String(c.id) === String(custSnap.id));
          if (cIdx !== -1) {
            customers[cIdx].debt_balance = custSnap.debt_balance;
            try { await DB.idbPutMany('customers', customers); } catch (e) { console.warn('Mijozni saqlashda xato:', e); }
          }
        }

        // ── 3) Hippo Communicator: Fiskalizatsiya (sotuv saqlangandan KEYIN) ────────────────
        let _fiscalSign   = '';
        let _fiscalRes    = null;
        let _fiscalQR     = '';
        let _fiscalPending = false;
        let _pdfPrinted   = false;
        if (typeof Fiscal !== 'undefined' && Fiscal.isEnabled()) {
          // Esc / fon bosilganda yopilmasligi uchun persistent (aks holda sotuv qotib qoladi)
          const doFiscalize = await new Promise(resolve => {
            Modal.show(_t('pos.fiscal_ask_title', '🧾 Fiskal chek'), `<p style="margin-bottom:10px;font-size:16px;">${_t('pos.fiscal_ask_msg', 'Ushbu chekni fiskalizatsiya (Soliq) qilasizmi?')}</p>`, [
              { label: _t('pos.fiscal_ask_yes', '✅ Ha (Fiskal)'), cls: 'btn-success', fn: () => { Modal.close(); resolve(true); } },
              { label: _t('common.no', "❌ Yo'q"), cls: 'btn-outline', fn: () => { Modal.close(); resolve(false); } }
            ], { persistent: true });
          });

          if (doFiscalize) {
            btn.textContent = _t('pos.fiscal_working', '⏳ Fiskalizatsiya...');
            const _fiscalArgs = {
              paid_cash:       pCash,
              paid_card:       pCard + pUzcard + pHumo + pClick + pPayme + pUzum,
              discount_amount: discount,
              debt_amount:     debtAmount,
              staff_name:      DB.get('user')?.name || '',
            };
            let fiscalResult = await Fiscal.fiscalizeSale(_fiscalArgs, soldItems);
            // Virtual kassa: xato bo'lsa sababini ko'rsatib so'raymiz (jimgina oddiy chek chiqarmaymiz)
            while (Fiscal.isUniversal?.() && !fiscalResult.success && !fiscalResult.skipped && !fiscalResult.pending) {
              const again = await new Promise(resolve => {
                Modal.show(_t('pos.fiscal_fail_title', 'Fiskal chek chiqmadi'),
                  `<p style="margin-bottom:8px;font-size:15px;">${esc(fiscalResult.error || _t('pos.server_err', 'xato'))}</p>` +
                  `<p style="font-size:13px;color:var(--text-muted,#666);">${_t('pos.fiscal_fail_hint', "Sotuv saqlandi. Qayta urinib ko'ring yoki fiskalsiz oddiy chek chiqaring.")}</p>`, [
                  { label: _t('pos.fiscal_retry', 'Qayta urinish'), cls: 'btn-primary', fn: () => { Modal.close(); resolve(true); } },
                  { label: _t('pos.fiscal_plain', 'Oddiy chek'), cls: 'btn-outline', fn: () => { Modal.close(); resolve(false); } },
                ], { persistent: true });
              });
              if (!again) { fiscalResult = { skipped: true, reason: 'user_plain' }; break; }
              fiscalResult = await Fiscal.fiscalizeSale(_fiscalArgs, soldItems);
            }
            if (fiscalResult.skipped && fiscalResult.reason === 'debt') Toast.info(_t('pos.fiscal_debt_skip', 'Qarzga sotuv fiskal qilinmaydi'));

            _fiscalRes = fiscalResult;
            if (fiscalResult.skipped) {
              // Hippo o'chiq yoki sozlanmagan — hech narsa qilmaymiz
            } else if (fiscalResult.success) {
              _fiscalSign = fiscalResult.fiscal_sign || '';
              _fiscalQR   = fiscalResult.qr_code_url || '';
              Toast.success(_t('pos.fiscal_ready', '🧾 Fiskal chek tayyor: {sign}', { sign: _fiscalSign || 'OK' }));

              // Hippo PDF si mavjud bo'lsa — uni to'g'ridan-to'g'ri printerga yuboramiz
              const printerName = DB.get('printerName', '') || undefined;
              if (fiscalResult.receipt_pdf_base64 && window.electron?.print?.fiscalPdf) {
                _pdfPrinted = true;
                window.electron.print.fiscalPdf(fiscalResult.receipt_pdf_base64, printerName)
                  .then(res => {
                    if (res && !res.success) Toast.error(_t('pos.fiscal_print_err', 'Fiskal chek chiqarilmadi: {err}', { err: res.failureReason || res.error || _t('pos.printer_err', 'Printer xatosi') }));
                  }).catch(() => {});
              }
            } else if (fiscalResult.pending) {
              _fiscalPending = true;
              Toast.warn(_t('pos.fiscal_pending', '⚠️ Fiskal chek kutilmoqda, keyinroq avtomatik qayta yuboriladi'));
            } else {
              Toast.warn(_t('pos.fiscal_err', '⚠️ Fiskalizatsiya: {err}', { err: fiscalResult.error || _t('pos.server_err', 'xato') }));
            }
          }
        }

        // ── 4) Chek ──────────────────────────────────────────────────────────────────────────
        const mockReceipt = {
          ...baseReceipt,
          receipt_number: _receiptNum, number: _receiptNum,
          fiscal_sign:    _fiscalSign,
          qr_code_url:    _fiscalQR,
          fiscal_pending: _fiscalPending,
          fiscal_receipt_seq:    _fiscalSign && _fiscalRes ? _fiscalRes.receipt_seq : undefined,
          fiscal_transaction_id: _fiscalSign && _fiscalRes ? _fiscalRes.transaction_id : undefined,
          fiscal_at:             _fiscalSign ? new Date().toISOString() : undefined,
          fiscal_factory_id:     _fiscalSign && _fiscalRes ? (_fiscalRes.terminal_id || undefined) : undefined,
          fiscal_date_time:      _fiscalSign && _fiscalRes ? (_fiscalRes.date_time || undefined) : undefined,
          fiscal_vk_sn:          _fiscalSign && _fiscalRes ? (_fiscalRes.vk_sn || undefined) : undefined,
          fiscal_vk_version:     _fiscalSign && _fiscalRes ? (_fiscalRes.vk_version || undefined) : undefined,
          fiscal_company_inn:    _fiscalSign && _fiscalRes ? (_fiscalRes.company_inn || undefined) : undefined,
        };
        // To'liq chek (fiskal belgi bilan) jurnalga / oflayn yozuvga saqlanadi
        if (_serverId != null) await Journal.recordSale(_serverId, mockReceipt);
        else if (_localId != null) Sync.updateLocalMeta(_localId, mockReceipt);
        // Fiskal ma'lumotni serverdagi sotuvga yozish (oflayn sotuv bo'lsa — yuborilgach avtomatik)
        if (_serverId != null && _fiscalSign) {
          await Journal.setFiscalPending(_serverId, Journal.fiscalPayload(mockReceipt));
          Sync.pushFiscal();
        }

        // Hippo PDF si chiqarilgan bo'lsa qayta chop etmaymiz; aks holda oddiy chek (fiskal belgi bilan)
        if (!_pdfPrinted) {
          if (printEnabled) {
            try { printReceipt(mockReceipt); } catch {}
          } else {
            Modal.show(_t('pos.receipt_title', '🧾 Chek'), `
              <p style="margin-bottom:10px">${_t('pos.sale_done_msg', 'Sotuv muvaffaqiyatli yakunlandi')}</p>
              <p style="color:var(--text2)">${_t('pos.total_colon', 'Jami:')} <strong>${fmt(mockReceipt.total)}</strong></p>
              <p style="margin-top:6px;font-size:12px;color:var(--text2)">${_t('pos.receipt_print_ask', 'Chekni chop etasizmi?')}</p>`,
              [
                { label: _t('common.print', '🖨️ Chop etish'), cls: 'btn-teal',    fn: () => { printReceipt(mockReceipt); Modal.close(); } },
                { label: _t('common.close', 'Yopish'),         cls: 'btn-outline', fn: Modal.close },
              ]
            );
          }
        }

        // Sotuvlar sahifasi ochiq bo'lsa — yangilash
        const ap = document.querySelector('.page.active')?.id;
        if (ap === 'page-sales' && typeof Sales !== 'undefined') setTimeout(() => Sales.load(), 300);
      } catch (postErr) {
        // Sotuv allaqachon saqlangan, savat tozalangan — qayta sotish xavfi yo'q
        console.error('[SELL post-save]', postErr);
        Toast.warn(_t('pos.post_sale_warn', 'Sotuv saqlandi, lekin chek/fiskal bosqichida xato: {err}', { err: postErr.message || postErr }));
      } finally {
        _selling = false;
      }
    }
  }

  async function showReceiptModal(saleId) {
    try {
      const receipt = await API.sales.receipt(saleId);
      Modal.show(_t('pos.receipt_title', '🧾 Chek'), `
        <p style="margin-bottom:10px">${_t('sales.sale_prefix', 'Sotuv:')} <strong>${receipt.receipt_number}</strong></p>
        <p style="color:var(--text2)">${_t('pos.total_colon', 'Jami:')} <strong>${fmt(receipt.total)}</strong></p>
        <p style="margin-top:6px;font-size:12px;color:var(--text2)">${_t('pos.receipt_print_ask', 'Chekni chop etasizmi?')}</p>`,
        [
          { label: _t('common.print', '🖨️ Chop etish'), cls: 'btn-teal',    fn: () => { printReceipt(receipt); Modal.close(); } },
          { label: _t('common.close', 'Yopish'),         cls: 'btn-outline', fn: Modal.close },
        ]
      );
    } catch {}
  }

  // ── PRINT ─────────────────────────────────────────────────────────────────
  // Nusxalar soni (saytdagi "Nusxalar soni") — faqat yangi sotuv chekida; qayta chop etish 1 ta
  function printReceipt(receipt) {
    const width       = DB.get('printerWidth', '76mm');
    const printerName = DB.get('printerName', '') || undefined;
    const html        = buildReceiptHtml(receipt, null, width);
    const copies      = (typeof ReceiptCfg !== 'undefined') ? ReceiptCfg.forWidth(width)._copies : 1;
    if (window.electron) {
      for (let n = 0; n < copies; n++) {
        window.electron.print.receipt(html, width, printerName).then(res => {
          if (res && !res.success) {
            Toast.error(_t('pos.receipt_err', 'Chek chiqarilmadi: {err}', { err: res.failureReason || res.error || _t('pos.printer_err', 'Printer xatosi') }));
          }
        }).catch(() => {});
      }
    } else {
      // Brauzer printida chek hech qachon kesmaydi —
      // oyna balandligini juda katta qilamiz (auto scroll yo'q, sahifaga bo'linmaydi)
      const px = width === '58mm' ? 250 : width === '80mm' ? 360 : 330;
      const w = window.open('', '_blank', `width=${px},height=9999,menubar=no,toolbar=no,scrollbars=no`);
      if (!w) { Toast.error(_t('common.popup_blocked', 'Pop-up bloklangan. Brauzer sozlamalarini tekshiring.')); return; }
      w.document.open();
      w.document.write(html);
      w.document.close();
      w.onload = () => { w.focus(); w.print(); };
    }
  }

  // Chek ko'rinishi saytdagi "Sozlamalar -> Chek sozlamalari" (58mm / 80mm shablon) bo'yicha.
  // tmpl — eski chaqiruvlar uchun qoldirilgan; sozlama ReceiptCfg dan olinadi (printer kengligiga qarab r58 yoki r80).
  function buildReceiptHtml(r, tmpl, width, isReturn) {
    const is58 = width === '58mm';
    const is80 = width === '80mm';
    const fs   = is58 ? '11px' : '13px';
    const fsLg = is58 ? '13px' : '15px';
    const fsSm = is58 ? '10px' : '11px';

    const c = (typeof ReceiptCfg !== 'undefined')
      ? ReceiptCfg.forWidth(width, tmpl && tmpl.__draft ? tmpl : null)
      : { ...(tmpl || {}), _company: (tmpl && tmpl.header) || '', _address: (tmpl && tmpl.address) || '', _phone: (tmpl && tmpl.phone) || '', _inn: '', _branch_name: '',
          show_number: true, show_date: true, show_employee: true, show_customer: true, show_price_per_unit: true, show_total: true,
          show_discount: true, show_payment_type: true, show_debt: true, show_before_debt: true, show_note: true, header: '' };
    const on = (k) => !!c[k];

    const rNum = (() => {
      const n = r.receipt_number || r.number || r.sale_number || '';
      if (!n || n.toLowerCase().includes('sinxron') || n.toLowerCase().includes('offline'))
        return r.number || (r.id ? `#${r.id}` : '—');
      return n;
    })();

    const shortDate = d => {
      if (!d) return '—';
      try {
        const dt = new Date(d);
        if (isNaN(dt.getTime())) return String(d).slice(0, 16) || '—';
        const p = n => String(n).padStart(2, '0');
        return `${p(dt.getDate())}.${p(dt.getMonth()+1)}.${dt.getFullYear()} ${p(dt.getHours())}:${p(dt.getMinutes())}`;
      } catch { return String(d).slice(0, 16); }
    };

    // Logotip: saytdagi "Logo" va "Hajmi" (px balandlik); faqat rasm data URL yoki https
    const logoSrc = (typeof ReceiptCfg !== 'undefined') ? ReceiptCfg.safeImg(c.logo) : '';
    const logoPx  = Math.min(200, Math.max(12, Number(c.logo_size) || 40));
    const logoHtml = logoSrc ? `<div class="logo"><img src="${esc(logoSrc)}" alt="" style="height:${logoPx}px"/></div>` : '';

    const row    = (lbl, val) => `<div class="row"><span class="lbl">${lbl}</span><span class="val">${val}</span></div>`;
    const rowBig = (lbl, val) => `<div class="row row-big"><span class="lbl">${lbl}</span><span class="val">${val}</span></div>`;
    const rowRed = (lbl, val) => `<div class="row" style="font-weight:900"><span class="lbl">${lbl}</span><span class="val">${val}</span></div>`;
    const dsep = `<div class="dsep"></div>`;
    const ssep = `<div class="ssep"></div>`;
    const cur  = on('show_currency') ? ' ' + _cur() : '';

    // Items
    const items = r.items || [];
    const qtyOf = (i) => parseFloat(i.quantity ?? i.qty ?? 0) || 0;
    const priceOf = (i) => Number(i.unit_price ?? i.price ?? 0) || 0;
    const totOf = (i) => Number(i.total ?? i.subtotal ?? (qtyOf(i) * priceOf(i))) || 0;
    const gross = items.reduce((s, i) => s + totOf(i), 0);
    const discount = Number(r.discount ?? r.discount_amount ?? 0) || 0;
    const discK = gross > 0 && discount > 0 ? Math.max(0, 1 - discount / gross) : 1;
    const totalQty = items.reduce((s, i) => s + qtyOf(i), 0);
    const nQty = (q) => (q % 1 === 0 ? Math.floor(q) : parseFloat(q.toFixed(3)));
    const itemsHtml = items.map((i, idx) => {
      const qtyNum = qtyOf(i);
      const qty    = nQty(qtyNum);
      const price  = priceOf(i);
      const tot    = totOf(i);
      const unit   = on('show_unit') && i.unit ? ' ' + esc(i.unit) : '';
      const left   = on('show_price_per_unit') ? `${qty}${unit} × ${fmtNum(price)}${cur}` : `${qty}${unit}`;
      const right  = on('show_total') ? `${fmtNum(tot)}${cur}` : '';
      const iDisc  = Number(i.discount || 0) || 0;
      const ratio  = Number(i._ratio || i.ratio || 1) || 1;
      let extra = '';
      if (on('show_package') && ratio > 1 && i.base_unit) extra += row(_t('rcp.package', 'Qadoq:'), `1 ${esc(i.unit || '')} = ${nQty(ratio)} ${esc(i.base_unit)}`);
      if (on('show_warehouse') && i.warehouse_name) extra += row(_t('rcp.warehouse', 'Ombor:'), esc(i.warehouse_name));
      if (on('show_discount') && iDisc > 0) extra += row(_t('rcp.discount', 'Chegirma:'), '-' + fmtNum(iDisc) + cur);
      if (on('show_price_with_discount') && (discK < 1 || iDisc > 0)) {
        const dp = qtyNum > 0 ? ((tot - iDisc) * discK) / qtyNum : price * discK;
        extra += row(_t('rcp.disc_price', 'Chegirmali narx:'), fmtNum(Math.round(dp)) + cur);
      }
      return `<div class="iname">${on('show_ordering_number') ? (idx + 1) + '. ' : ''}${esc(i.name || '')}</div>
${row(left, right)}${extra}
<div class="dsep"></div>`;
    }).join('');

    // Dorixona: retsept bilan sotilgan bo'lsa — raqami va sanasi
    const rxList = Array.isArray(r.prescriptions) ? r.prescriptions.filter(x => x && x.number) : [];
    const rxSection = rxList.length
      ? rxList.map(x => row(_t('rcp.prescription', 'Retsept:'), `${esc(x.number)} (${esc(_fmtExpiry(x.issued_at) || x.issued_at || '')})`)).join('') + dsep
      : '';

    // Payment rows
    const pt = r.payment_type || '';
    let paymentRows = '';
    if (r.payments && Array.isArray(r.payments) && r.payments.length > 0) {
      paymentRows = r.payments
        .filter(p => (p.amount || 0) > 0)
        .map(p => row(`${payLabel(p.type || p.payment_type)}:`, fmt(p.amount)))
        .join(dsep);
    } else if (pt === 'mixed') {
      const parts = [];
      const cv = (a, b) => (a ?? b ?? 0);
      const pCash   = cv(r.paid_cash,    r.cash_amount);
      const pCard   = cv(r.paid_card,    r.card_amount);
      const pUzcard = cv(r.paid_uzcard,  r.uzcard_amount);
      const pHumo   = cv(r.paid_humo,    r.humo_amount);
      const pClick  = cv(r.paid_click,   r.click_amount);
      const pPayme  = cv(r.paid_payme,   r.payme_amount);
      const pUzum   = cv(r.paid_uzum,    r.uzum_amount);
      const pCback  = cv(r.paid_cashback, r.cashback_amount);
      if (pCash   > 0) parts.push(row(`${_t('pay.cash', 'Naqd')}:`,     fmt(pCash)));
      if (pCard   > 0) parts.push(row(`${_t('pay.card', 'Karta')}:`,    fmt(pCard)));
      if (pUzcard > 0) parts.push(row(`${_t('pay.uzcard', 'UzCard')}:`, fmt(pUzcard)));
      if (pHumo   > 0) parts.push(row(`${_t('pay.humo', 'Humo')}:`,     fmt(pHumo)));
      if (pClick  > 0) parts.push(row(`${_t('pay.click', 'Click')}:`,   fmt(pClick)));
      if (pPayme  > 0) parts.push(row(`${_t('pay.payme', 'Payme')}:`,   fmt(pPayme)));
      if (pUzum   > 0) parts.push(row(`${_t('pay.uzum', 'Uzum')}:`,     fmt(pUzum)));
      if (pCback  > 0) parts.push(row(`${_t('pay.cashback', 'Cashback')}:`, fmt(pCback)));
      if (!parts.length && (r.paid || 0) > 0) parts.push(row(_t('rcp.payment', "To'lov:"), fmt(r.paid)));
      paymentRows = parts.join(dsep);
    } else {
      const paid = r.paid ?? r.paid_amount ?? 0;
      if (paid > 0) paymentRows = row(`${payLabel(pt)}:`, fmt(paid));
    }
    const paymentSection = on('show_payment_type') && paymentRows ? paymentRows : '';

    // Qarz bo'limi (mijoz tanlangan bo'lsa): "Oldingi qarz" va "Joriy qarzdorlik" (qarzga + jami qarz) sozlamaga qarab
    const prevDebt  = Number(r.customer_prev_debt ?? r.prev_debt ?? r.previous_debt ?? r.customer_balance ?? r.customer?.debt_balance ?? r.customer?.balance ?? 0) || 0;
    const newDebt   = Number(r.debt ?? r.debt_amount ?? 0) || 0;
    const totalDebt = prevDebt + newDebt;
    const change    = r.change ?? r.change_amount ?? 0;
    const custName  = r.customer_name || r.client_name || r.buyer || '';
    const custPhone = r.customer_phone || r.client_phone || '';
    let debtSection = '';
    if (custName) {
      const parts = [];
      if (on('show_before_debt')) parts.push(row(_t('rcp.prev_debt', 'Oldingi qarz:'), fmt(prevDebt)));
      if (on('show_debt')) parts.push(row(_t('rcp.new_debt', 'Qarzga:'), fmt(newDebt)));
      if (on('show_last_payment') && r.last_payment != null) parts.push(row(_t('rcp.last_payment', "Oxirgi to'lov:"), fmt(r.last_payment)));
      if (on('show_debt')) parts.push(ssep + rowRed(_t('rcp.total_debt', 'Jami qarz:'), fmt(totalDebt)));
      if (parts.length) debtSection = dsep + parts.join('\n');
    }

    const printWidth = is80 ? '72mm' : is58 ? '44mm' : '72mm';
    const _jobId = `${rNum}-${Date.now()}`;

    // Fiskal qism
    let fiscalSection = '';
    if (r.fiscal_sign || r.qr_code_url) {
      fiscalSection += ssep;
      fiscalSection += `<div style="text-align:center; font-size:${fsSm}; font-weight:900; margin-bottom:4px; margin-top:4px;">${_t('rcp.fiscal_hdr', 'FISKAL CHEK')}</div>`;
      if (r.fiscal_company_inn) fiscalSection += row(_t('rcp.fiscal_inn', 'STIR:'), esc(r.fiscal_company_inn));
      if (r.fiscal_receipt_seq) fiscalSection += row(_t('rcp.fiscal_seq', 'Chek raqami:'), esc(r.fiscal_receipt_seq));
      if (r.fiscal_date_time)   fiscalSection += row(_t('rcp.fiscal_dt', 'Sana va vaqt:'), esc(r.fiscal_date_time));
      if (r.fiscal_vk_sn)       fiscalSection += row(_t('rcp.fiscal_vk', 'Virtual kassa:'), esc(r.fiscal_vk_sn));
      if (r.fiscal_factory_id)  fiscalSection += row(_t('rcp.fiscal_fm', 'Fiskal modul:'), esc(r.fiscal_factory_id));
      if (r.fiscal_sign) {
        fiscalSection += row(_t('rcp.fiscal_sign', 'Fiskal belgi (FM):'), esc(r.fiscal_sign));
      }
      if (r.fiscal_vk_version)  fiscalSection += row(_t('rcp.fiscal_ver', 'VK versiyasi:'), esc(r.fiscal_vk_version));
      if (r.qr_code_url) {
        // QR internetsiz chizamiz (vendor/qrcode.js); kutubxona bo'lmasa — eski onlayn usul
        let qrHtml = '';
        if (r.qr_code_url.startsWith('http') && typeof qrcode === 'function') {
          try {
            const q = qrcode(0, 'M'); q.addData(r.qr_code_url); q.make();
            qrHtml = q.createSvgTag({ cellSize: 3, margin: 0, scalable: true }).replace('<svg ', '<svg style="width:110px;height:110px;" ');
          } catch { qrHtml = ''; }
        }
        if (!qrHtml) {
          const qrSrc = r.qr_code_url.startsWith('http')
              ? `https://api.qrserver.com/v1/create-qr-code/?size=120x120&margin=0&data=${encodeURIComponent(r.qr_code_url)}`
              : r.qr_code_url; // agar rasm linki kelsa o'zini ishlatamiz
          qrHtml = `<img src="${esc(qrSrc)}" alt="QR" onerror="this.style.display='none'" style="width:110px;height:110px;"/>`;
        }
        fiscalSection += `<div style="text-align:center; margin-top:6px; margin-bottom:6px;">${qrHtml}</div>`;
      }
    }

    // Shtrix-kod va QR (chek raqami). Fiskal QR bo'lsa, ikkinchi QR chiqarilmaydi
    let codesHtml = '';
    if (on('show_barcode') && typeof ReceiptCfg !== 'undefined') {
      const bc = ReceiptCfg.barcodeSvg(rNum, 40);
      if (bc) codesHtml += `<div style="text-align:center;margin-top:6px">${bc}<div style="font-size:${fsSm}">${esc(rNum)}</div></div>`;
    }
    if (on('show_qr') && !r.qr_code_url && typeof ReceiptCfg !== 'undefined') {
      const q = ReceiptCfg.qrSvg(`Chek: ${rNum} | Jami: ${fmtNum(r.total)}`, 90);
      if (q) codesHtml += `<div style="text-align:center;margin-top:6px">${q}</div>`;
    }

    // Sarlavha: logo, korxona nomi, filial, manzil, telefon, STIR, bosh satr
    const hdrLines = [
      c._company ? `<span class="hname">${esc(c._company)}</span>` : '',
      on('show_branch') && c._branch_name ? `<span class="hsub">${esc(_t('rcp.branch', 'Filial:'))} ${esc(c._branch_name)}</span>` : '',
      c._address ? `<span class="hsub">${esc(c._address)}</span>` : '',
      c._phone ? `<span class="hsub">Tel: ${esc(c._phone)}</span>` : '',
      c._inn ? `<span class="hsub">${esc(_t('rcp.stir', 'STIR:'))} ${esc(c._inn)}</span>` : '',
      c.header ? `<span class="hsub">${esc(c.header)}</span>` : '',
    ].filter(Boolean).join('\n  ');
    const headerHtml = hdrLines ? `<div class="header">\n  ${hdrLines}\n</div><div class="ssep"></div>` : '';

    const statusTxt = isReturn ? _t('rcp.st_return', 'Qaytarilgan') : (r.status === 'debt' || newDebt > 0 ? _t('rcp.st_debt', 'Qarzga') : _t('rcp.st_done', 'Yakunlangan'));
    const topRows = [
      on('show_number') ? row(_t('rcp.check', 'Chek:'), esc(rNum)) : '',
      on('show_employee') ? row(_t('rcp.cashier', 'Kassir:'), esc(r.cashier || r.cashier_name || '—')) : '',
      on('show_date') ? row(_t('rcp.date', 'Sana:'), shortDate(r.date || r.created_at)) : '',
      on('show_status') ? row(_t('rcp.status', 'Holat:'), esc(statusTxt)) : '',
    ].filter(Boolean).join('\n');
    const custRows = [
      on('show_customer') && custName ? row(_t('rcp.customer', 'Mijoz:'), esc(custName)) : '',
      on('show_contractor_contact') && custPhone ? row('Tel:', esc(custPhone)) : '',
    ].filter(Boolean).join('\n');

    const totalsRows = [
      row(_t('pos.total_colon', 'Jami:'), _t('rcp.items_count', '{n} xil mahsulot', { n: items.length })),
      on('show_total_quantity') ? row(_t('rcp.total_qty', 'Jami miqdor:'), String(nQty(totalQty))) : '',
    ].filter(Boolean).join('\n');

    return `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>ECodePOS-${_jobId}</title>
<style>
  @media print {
    @page { margin: 0; }
    html, body { width: 100% !important; margin: 0 !important; padding: 0 !important; }
    * { page-break-inside: avoid !important; }
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; background: #fff; color: #000; }
  .receipt-wrap {
    width: ${printWidth};
    margin: 0;
    padding: 0 4mm 4mm 0;
    line-height: 1.3;
    font-family: 'Courier New', Courier, monospace;
    font-size: ${fs};
    font-weight: 700;
  }
  .header { text-align:center; margin-bottom:3px; }
  .hname  { font-size:${fsLg}; font-weight:900; display:block; }
  .hsub   { font-size:${fsSm}; display:block; }
  .ssep   { border-bottom:2px solid #000; margin:3px 0; }
  .dsep   { border-bottom:1px dashed #000; margin:2px 0; }
  .row    { display:flex; justify-content:space-between; align-items:flex-start; padding:1px 0; gap:4px; }
  .lbl    { font-weight:700; white-space:normal; overflow-wrap:break-word; word-break:break-word; flex-shrink:0; max-width:55%; }
  .val    { font-weight:700; text-align:right; white-space:nowrap; flex:1; min-width:0; padding-left:2px; }
  .row-big .lbl, .row-big .val { font-size:${fsLg}; font-weight:900; }
  .row-red .lbl, .row-red .val { font-weight:900; }
  .iname  { font-weight:700; padding:2px 0 0; overflow-wrap:break-word; word-break:break-word; white-space:normal; }
  .footer { text-align:center; font-size:${fsSm}; font-weight:900; margin-top:6px; overflow-wrap:break-word; word-break:break-word; }
  .sign   { margin-top:10px; font-size:${fsSm}; }
  .return-hdr { text-align:center; font-size:${fsLg}; font-weight:900; margin-bottom:3px; border:2px solid #000; padding:2px; }
  .logo { text-align:center; margin:0 0 4px; }
  .logo img { width:auto; max-width:100%; max-height:40mm; object-fit:contain; }
</style>
</head><body>
<div class="receipt-wrap">
${logoHtml}
${isReturn ? `<div class="return-hdr">${_t('rcp.return_hdr', '*** QAYTARISH ***')}</div>` : ''}
${headerHtml}
${topRows}
${custRows ? dsep + custRows : ''}
${dsep}
${itemsHtml}
${rxSection}
${on('show_note') && r.note ? `<div style="text-align:center;margin-top:4px;margin-bottom:4px;font-size:${fs};font-weight:bold;">${_t('rcp.note_prefix', 'Izoh:')} ${esc(r.note)}</div>` + dsep : ''}
${totalsRows}
${ssep}
${on('show_net_price') && discount > 0 ? row(_t('rcp.gross', 'Chegirmasiz:'), fmt(gross)) + dsep : ''}
${on('show_discount') && discount > 0 ? row(_t('rcp.discount', 'Chegirma:'), '-' + fmt(discount)) + dsep : ''}
${rowBig(_t('rcp.total', 'JAMI:'), fmt(r.total))}
${on('show_total_national') ? row(_t('rcp.total_national', "Milliy valyutada:"), fmt(r.total)) : ''}
${dsep}
${paymentSection}
${debtSection}
${change > 0 ? dsep + row(_t('rcp.change', 'Qaytim:'), fmt(change)) : ''}
${fiscalSection}
${codesHtml}
${on('show_cashier') ? `<div class="sign">${_t('rcp.cashier_sign', 'Kassir imzosi:')} ____________</div>` : ''}
<div class="footer">${esc(c.footer || _t('rcp.default_footer', 'Xaridingiz uchun raxmat!'))}</div>
</div>
</body></html>`;
  }

  // Server javobidagi sotuvdan oldingi mijoz qarzi (before_debt_balances: {UZS: ...}); yo'q bo'lsa null
  function _srvPrevDebt(s) {
    const b = s && s.before_debt_balances;
    if (!b || typeof b !== 'object') return null;
    if (b.UZS != null) return Number(b.UZS) || 0;
    return Object.values(b).reduce((a, v) => a + (Number(v) || 0), 0);
  }

  // ── BARCODE / LOYALTY CARD SCANNER ─────────────────────────────────────────
  // Oddiy barkod uchun (og'irliksiz) — sonini 1 ta qilib savatga qo'shadi
  function scanAddProduct(p) {
    if (!selectedCustomer) _tryAutoSelectCustomer();
    if (!selectedCustomer && _custRequired()) { Toast.error(_t('pos.select_cust_first', 'Avval mijozni tanlang!')); return; }
    // O'lchamli tovar (asosiy shtrix-kod): o'lcham tanlanadi
    if (_variantsOf(p).length) { _openVariantPick(p, 1); return; }
    // Dorixona: skanerda eng katta mavjud birlik o'zi tanlanadi — quti, bo'lmasa blister, bo'lmasa dona
    // (tanlash oynasi faqat qo'lda tanlaganda: F3 qidiruv, sevimlilar)
    const su = _scanUnit(p);
    if (su) { _addUnitToCart(p, su, 1); return; }
    const activeWid    = DB.get('warehouseId') || null;
    const warehouses   = DB.get('warehouses', []);
    const activeWhName = warehouses.find(w => String(w.id) === String(activeWid))?.name || '';
    {
      const _inCart = cart.filter(i => String(i.product_id) === String(p.id)).reduce((s, i) => s + i.quantity * (i._ratio || 1), 0);
      if (_stockBlocked(p, _inCart + 1)) { Toast.error(_t('pos.stock_low', '{name}: omborda yetarli emas (qoldiq {stock})', { name: p.name, stock: p.stock })); _autoAnalogs(p); return; }
    }
    _autoAnalogs(p);   // dorixona: qoldiq yo'q bo'lsa analoglar taklif qilinadi
    const norm = {
      product_id:     p.id,
      name:           p.name           || '—',
      unit_price:     _getPrice(p),
      quantity:       1,
      unit:           p.unit           || 'dona',
      sku:            p.sku            || '',
      warehouse_id:   activeWid,
      warehouse_name: activeWhName,
      // ── Fiskal maydonlar ──
      barcode:        p.barcode        || '',
      spic:           p.mxik_code      || p.spic        || '',
      package_code:   String(p.unit_id || p.package_code || ''),
      vat_percent:    p.vat_percent    ?? null,
      labels:         p.labels         || [],
    };
    const existingIdx = cart.findIndex(i =>
      String(i.product_id) === String(norm.product_id) &&
      String(i.warehouse_id) === String(activeWid) &&
      !i.pack_unit_id
    );
    if (existingIdx !== -1) {
      const existing = cart.splice(existingIdx, 1)[0];
      existing.quantity += 1;
      cart.unshift(existing);
    } else {
      cart.unshift(norm);
    }
    renderCart();
    calcTotals();
    Toast.success(_t('pos.added_simple', "✅ {name} savatga qo'shildi", { name: norm.name }));
    setTimeout(() => focusScan(), 50);
  }

  // ── TAROZI (VAZN) BARKODNI TAHLIL QILISH ─────────────────────────────────

  // Formatlar:
  // 1) Rongta (Yangi): PP CCCCC WWWWW X (jami 13 raqam)
  //    PP = 20, 21, 22
  //    CCCCC = 5 xonali SKU
  //    WWWWW = 5 xonali vazn
  // 2) Shtrix-M (Eski): 2 PPPPPP WWWWW X
  //    2 = prefiks
  //    PPPPPP = 6 xonali SKU
  //    WWWWW = 5 xonali vazn
  function parseWeightBarcode(code) {
    if (!/^2\d{12}$/.test(code)) return null; // 13 raqam, '2' dan boshlanadi
    
    const prefix2 = code.substring(0, 2);
    // 5 xonali mahsulot kodi (Rongta: PP CCCCC ...)
    const productCode5 = code.substring(2, 7);
    // 6 xonali mahsulot kodi (Shtrix-M: 2 PPPPPP ...)
    const productCode6 = code.substring(1, 7);
    
    // Odatda 20,21,22 prefiks kelsa 5 xonali (Rongta) deb faraz qilamiz
    const isRongta = ['20', '21', '22'].includes(prefix2);
    const primaryCode = isRongta ? productCode5 : productCode6;
    
    const weightRaw   = code.substring(7, 12);  // 5 ta raqam
    const weightKg    = parseInt(weightRaw, 10) / 1000;
    if (isNaN(weightKg) || weightKg <= 0) return null;
    
    return { 
      productCode: primaryCode, 
      possibleCodes: [productCode5, productCode6],
      weightKg 
    };
  }

  // Tarozi og'irligini bevosita quantity sifatida savatga qo'shish
  function scanAddWeightProduct(p, weightKg) {
    if (!_insertCartItem(p, weightKg, _getPrice(p), p.unit || 'kg', { fromScale: true, skipStock: true })) return;
    const weightFmt = weightKg < 1
      ? `${Math.round(weightKg * 1000)} gr`
      : `${weightKg.toFixed(3)} kg`;
    Toast.success(_t('pos.added_weight', "⚖️ {name}: {w} savatga qo'shildi", { name: p.name, w: weightFmt }));
    setTimeout(() => focusScan(), 50);
  }

  // ── MARKIROVKA (Asl Belgisi, GS1 DataMatrix) ──────────────────────────────
  // Kod tuzilishi: 01 + GTIN(14) + 21 + seriya + [GS] + 93 + kripto(4). Blok upakovkada bir necha kod ketma-ket kelishi mumkin.
  const GS = '\x1d';
  const MARK_RE = /01(\d{14})21([\x21-\x7e]{1,24}?)[\x1d ]?93([\x21-\x7e]{4})(?=[\x1d ]?01\d{14}21|[\x1d ]*$)/y;
  const QR_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v3M14 20h3M20 20h1"/></svg>';

  // Skanerdan kelgan matn markirovka(lar) bo'lsa [{gtin, serial, crypto, code}], aks holda null
  function parseMarkings(raw) {
    const block = _parseMarkBlock(raw);
    if (block) return block;
    // Boshqa GS1 formatlari: dori (91/92), Yevropa (17/10/21), qavsli, kirill klaviaturada yozilgan kod
    const g = GS1.parse(raw);
    return g && g.serial ? [{ gtin: g.gtin, serial: g.serial, crypto: null, code: g.code }] : null;
  }
  // 01 GTIN 21 seriya 93 kripto: bitta kod yoki blok upakovkadagi ketma-ket kodlar
  function _parseMarkBlock(raw) {
    let s = String(raw || '').replace(/^\]d2/, '');
    if (/%[0-9A-Fa-f]{2}/.test(s)) { try { s = decodeURIComponent(s); } catch {} }
    s = s.replace(/[\r\n\t]+/g, GS).replace(/^[\x1d ]+|[\x1d ]+$/g, '');
    if (!/^01\d{14}21/.test(s)) return null;
    const out = [];
    let pos = 0;
    while (pos < s.length) {
      MARK_RE.lastIndex = pos;
      const m = MARK_RE.exec(s);
      if (!m) return null;
      out.push({ gtin: m[1], serial: m[2], crypto: m[3], code: '01' + m[1] + '21' + m[2] + GS + '93' + m[3] });
      pos = MARK_RE.lastIndex;
      while (s[pos] === GS || s[pos] === ' ') pos++;
    }
    return out.length ? out : null;
  }

  const _z = (v) => String(v || '').replace(/^0+/, '');
  function _matchesScannedCode(p, code) {
    const s = String(code || '').trim();
    if (!p || !s) return false;
    const codes = collectProductCodes(p, { includeUnits: _pharmacy() });
    if (codes.includes(s)) return true;
    const z = _z(s);
    return /^\d{8,14}$/.test(s) && z.length >= 7 && codes.some(c => _z(c) === z);
  }
  function _productByGtin(gtin) {
    const g = _z(gtin);
    if (!g) return null;
    return allProducts.find(p =>
      collectProductCodes(p, { includeSku: false, includeUnits: _pharmacy() }).some(c => _z(c) === g)
    ) || null;
  }
  async function _fetchByBarcode(code, wid, stripZeroFirst) {
    const s = String(code || '').trim();
    if (!s) return null;
    const z = _z(s);
    const candidates = stripZeroFirst
      ? (z && z !== s ? [z, s] : [s])
      : (/^\d{8,14}$/.test(s) && z.length >= 7 && z !== s ? [s, z] : [s]);
    for (const c of candidates) {
      try {
        const p = await API.products.barcode(c, wid);
        if (p && p.id != null) {
          _srvProduct(p);
          if (!_prodById(p.id)) allProducts.push(p);
          return p;
        }
      } catch {}
    }
    return null;
  }
  async function _fetchByGtin(gtin) {
    return _fetchByBarcode(gtin, DB.get('warehouseId') || null, true);
  }
  function _addMatchedScannedProduct(p, code) {
    if (_pharmacy() && Array.isArray(p.units) && p.units.length) {
      const s = String(code || '').trim();
      const z = _z(s);
      const zu = p.units.find(u => u.barcode && (String(u.barcode).trim() === s || (z.length >= 7 && _z(u.barcode) === z)) && (Number(u.ratio) || 1) > 1);
      if (zu) {
        if (!selectedCustomer) _tryAutoSelectCustomer();
        if (!selectedCustomer && _custRequired()) { Toast.error(_t('pos.select_cust_first', 'Avval mijozni tanlang!')); return; }
        addToCart(p.id, zu, 1);
        return;
      }
    }
    scanAddProduct(p);
  }

  function _markInCart(code) { return cart.some(i => (i.labels || []).includes(code)); }

  // Bitta markirovkali donani savatga qo'shish (shu tovar qatoriga labels ga qo'shiladi)
  function _addMarked(p, code) {
    const activeWid    = DB.get('warehouseId') || null;
    const activeWhName = DB.get('warehouses', []).find(w => String(w.id) === String(activeWid))?.name || '';
    // Dorixona: markirovka (DataMatrix) qutida — bitta kod = bitta quti (quti birligi bo'lsa)
    const box = _packUnits(p)[0] || null;
    const step = box ? (Number(box.ratio) || 1) : 1;
    const idx = cart.findIndex(i => String(i.product_id) === String(p.id) && String(i.warehouse_id) === String(activeWid)
      && String(i.pack_unit_id || '') === String(box ? box.id : ''));
    const grows = idx === -1 || (cart[idx].labels || []).length >= cart[idx].quantity;
    if (grows && _stockBlocked(p, _cartBase(p.id) + step)) { Toast.error(_t('pos.stock_low', '{name}: omborda yetarli emas (qoldiq {stock})', { name: p.name, stock: p.stock })); return false; }
    let item;
    if (idx !== -1) {
      item = cart.splice(idx, 1)[0];
      // Qatorda kodi hali skanerlanmagan quti/dona bo'lsa — kod shunga yoziladi, miqdor oshmaydi
      if ((item.labels || []).length >= item.quantity) item.quantity += 1;
    }
    else if (box) item = _cartUnitLine(p, box, 1, []);
    else {
      item = {
        product_id: p.id, name: p.name || '—', sku: p.sku || '', unit_price: _getPrice(p), quantity: 1,
        unit: p.unit || 'dona', warehouse_id: activeWid, warehouse_name: activeWhName,
        barcode: p.barcode || '', spic: p.mxik_code || p.spic || '',
        package_code: String(p.parent_code || p.unit_id || p.package_code || ''),
        vat_percent: p.vat_percent ?? null, labels: [],
      };
    }
    item.labels = [...(item.labels || []), code];
    cart.unshift(item);
    return true;
  }

  async function handleMarking(marks) {
    if (!selectedCustomer) _tryAutoSelectCustomer();
    if (!selectedCustomer && _custRequired()) { Toast.error(_t('pos.select_cust_first', 'Avval mijozni tanlang!')); return; }
    let added = 0, dup = 0, miss = 0, lastName = '', missG = '';
    for (const m of marks) {
      if (_markInCart(m.code)) { dup++; continue; }
      const p = _productByGtin(m.gtin) || await _fetchByGtin(m.gtin);
      if (!p) { miss++; missG = m.gtin; continue; }
      if (_addMarked(p, m.code)) { added++; lastName = p.name; }
    }
    renderCart(); calcTotals();
    if (added) Toast.success(marks.length > 1 ? _t('pos.mark_added_bulk', "Blok: {n} ta markirovkali dona qo'shildi", { n: added }) : _t('pos.mark_added_one', '{name}: markirovka qabul qilindi', { name: lastName }));
    if (dup) Toast.error(dup === 1 && marks.length === 1 ? _t('pos.mark_dup_one', 'Bu markirovka allaqachon savatda') : _t('pos.mark_dup_many', '{n} ta markirovka allaqachon savatda', { n: dup }));
    if (miss) {
      if (marks.length === 1 && !added && !dup) openAddProductModal(_z(missG));
      else Toast.error(_t('pos.mark_not_found', "{n} ta markirovka bo'yicha tovar topilmadi (GTIN {gtin})", { n: miss, gtin: _z(missG) }));
    }
    setTimeout(() => focusScan(), 50);
  }

  function _markHtml(code) {
    const parts = String(code).split(GS);
    const [a, b = ''] = parts;
    const g = GS1.parse(code);
    const gtin = g ? g.gtin : a.slice(2, 16), serial = g ? (g.serial || '') : a.slice(18);
    const crypto = parts.slice(1).map(x => x.slice(2)).join(' ') || b.slice(2);
    return `<div class="mk-line"><span>GTIN</span><b>${esc(gtin)}</b></div>
      <div class="mk-line"><span>${_t('pos.mark_serial', 'Seriya')}</span><b>${esc(serial)}</b></div>
      <div class="mk-line"><span>${_t('pos.mark_crypto', 'Kripto')}</span><b>${esc(crypto)}</b></div>
      <div class="mk-raw">${parts.map(esc).join('<i class="mk-gs">GS</i>')}</div>`;
  }

  // Savatdagi qatorning markirovkalarini bitta oynada ko'rsatish
  function showMarks(idx) {
    const item = cart[idx];
    const list = (item && item.labels) || [];
    if (!list.length) { Modal.close(); return; }
    const rows = list.map((c, k) => `
      <div class="mk-row">
        <div class="mk-n">${k + 1}</div>
        <div class="mk-body">${_markHtml(c)}</div>
        <button class="mk-del" onclick="POS.removeMark(${idx},${k})" title="${esc(_t('pos.mark_remove_title', 'Olib tashlash'))}" tabindex="-1">\u2715</button>
      </div>`).join('');
    Modal.show(_t('pos.mark_modal_title', 'Markirovka: {name}', { name: esc(item.name) }),
      `<div class="mk-head">${QR_SVG}<span>${_t('pos.mark_labeled_head', '{n} ta dona markirovkalangan', { n: list.length })}${list.length < item.quantity ? ` · <b class="mk-warn">${_t('pos.mark_unlabeled_tail', '{n} ta markirovkasiz', { n: item.quantity - list.length })}</b>` : ''}</span></div><div class="mk-list">${rows}</div>`,
      [{ label: _t('common.close', 'Yopish'), cls: 'btn-secondary', fn: () => { Modal.close(); focusScan(); } }]);
  }

  // Bitta markirovkani (va unga tegishli donani) savatdan olib tashlash
  function removeMark(idx, k) {
    const item = cart[idx];
    if (!item || !item.labels || !item.labels[k]) return;
    item.labels.splice(k, 1);
    item.quantity = Math.max(0, item.quantity - 1);
    if (item.quantity <= 0) cart.splice(idx, 1);
    renderCart(); calcTotals();
    showMarks(idx);
  }

  // Miqdor kamaysa ortiqcha markirovkalarni kesib tashlaymiz; to'liq markirovkali qatorda miqdorni qo'lda oshirib bo'lmaydi.
  // Dorixonada mumkin: markirovka majburiy emas (server kodlar kam bo'lsa ham sotadi), qatorda "1/3" ogohlantirishi chiqadi
  function _trimMarks(item) {
    if (item.labels && item.labels.length > item.quantity) item.labels = item.labels.slice(0, Math.max(0, Math.floor(item.quantity)));
  }
  function _markLocked(item, newQty) {
    if (_pharmacy()) return false;
    return !!(item && item.labels && item.labels.length && item.labels.length >= item.quantity && newQty > item.quantity);
  }

  async function handleScan(code) {
    // 0. Markirovka (DataMatrix) — tovar GTIN bo'yicha topiladi, kod savatdagi qatorga yoziladi
    const _marks = parseMarkings(code);
    if (_marks) return handleMarking(_marks);

    // 1. Loyalty card — customer search
    const cust = customers.find(c =>
      c.loyalty_card === code || c.card_number === code ||
      c.barcode === code || c.card === code
    );
    if (cust) {
      custSelect(cust.id);
      Toast.info(_t('pos.cust_selected', '👤 {name} tanlandi', { name: cust.name }));
      return;
    }

    // 2. Local product cache by barcode (Avval to'liq moslikni tekshiramiz)
    const cleanCode = String(code || '').trim();
    // 2-. O'lchamning o'z shtrix-kodi (faqat bitta o'lchamniki bo'lsa) — o'lcham darhol savatga
    const _vh = _variantByCode(cleanCode);
    if (_vh) {
      if (!selectedCustomer) _tryAutoSelectCustomer();
      if (!selectedCustomer && _custRequired()) { Toast.error(_t('pos.select_cust_first', 'Avval mijozni tanlang!')); return; }
      _addVariantToCart(_vh.p, _vh.v, 1);
      return;
    }
    // bir nechta o'lchamda bir xil kod (asosiy kod bilan teng bo'lmasa ham) — tovar chaqiriladi, o'lcham tanlanadi
    const _vp = allProducts.find(p => _variantsOf(p).some(v => String(v.barcode || '').trim() === cleanCode));
    if (_vp && !_exactProdMatch(cleanCode)) { _openVariantPick(_vp, 1); return; }
    const prod = _exactProdMatch(cleanCode);
    if (prod) { scanAddProduct(prod); return; }

    // 2a. Dorixona: quti/blister shtrix-kodi — tovar ham, birlik ham o'zi tanlanadi (oyna chiqmaydi)
    if (_pharmacy()) {
      const up = allProducts.find(p => Array.isArray(p.units) && p.units.some(u => u.barcode && u.barcode === cleanCode));
      if (up) {
        if (!selectedCustomer) _tryAutoSelectCustomer();
        if (!selectedCustomer && _custRequired()) { Toast.error(_t('pos.select_cust_first', 'Avval mijozni tanlang!')); return; }
        addToCart(up.id, up.units.find(u => u.barcode === cleanCode), 1);
        return;
      }
    }
    // 2c. Shtrix-kod boshidagi 0 lar farqi (UPC-A/Excel importi): barcha korxonalar uchun 8-14 xonali raqamli kod nollarsiz ham tekshiriladi
    if (/^\d{8,14}$/.test(cleanCode) && _z(cleanCode).length >= 7) {
      const zp = _productByGtin(cleanCode);
      if (zp) { _addMatchedScannedProduct(zp, cleanCode); return; }
    }

    // 2b. GS1 kodi seriyasiz (faqat GTIN, masalan 01+GTIN+17+10): tovar GTIN bo'yicha topiladi
    const _g = GS1.parse(code);
    if (_g) {
      const gp = _productByGtin(_g.gtin) || await _fetchByGtin(_g.gtin);
      if (gp) { scanAddProduct(gp); return; }
    }

    // 3. TAROZI BARKODI — faqat to'liq moslik topilmagandagina ishlaydi
    const weightData = parseWeightBarcode(code);
    if (weightData) {
      const { productCode, possibleCodes, weightKg } = weightData;
      const prodNum = parseInt(productCode, 10);

      if (prodNum === 0) {
        Toast.error(_t('pos.scale_bad_code', "⚖️ Tarozi mahsulot kodi noto'g'ri ({code}). Tarozida mahsulotni qayta sozlang", { code: productCode }));
        return;
      }

      // Mahsulotni LOCAL keshdan qidiramiz (PLU kodi birinchi, keyin SKU/barkod)
      const scaleProd = _matchScaleProduct(allProducts, prodNum, possibleCodes);

      if (scaleProd) {
        scanAddWeightProduct(scaleProd, weightKg);
      } else {
        // APIdan avval /products/barcode/{plu}, so'ng qidiruv orqali izlaymiz
        try {
          const activeWid = DB.get('warehouseId') || null;
          const byPluSrv = await _fetchByBarcode(String(prodNum), activeWid, false);
          if (byPluSrv) {
            scanAddWeightProduct(byPluSrv, weightKg);
            return;
          }

          let resp = await API.products.list({ search: productCode, limit: 20 });
          if (resp && resp.items) resp = resp.items;
          else if (resp && resp.results) resp = resp.results;
          else if (!Array.isArray(resp)) resp = [];

          let arr = (Array.isArray(resp) ? resp : []).map(_srvProduct);

          // Agar 5 xonalisida topa olmasa va bizda 6 xonalisi ham bo'lsa, uni ham izlab ko'ramiz
          if (arr.length === 0 && possibleCodes[1] !== productCode) {
            let resp2 = await API.products.list({ search: possibleCodes[1], limit: 20 });
            if (resp2 && resp2.items) arr = resp2.items.map(_srvProduct);
            else if (resp2 && resp2.results) arr = resp2.results.map(_srvProduct);
            else if (Array.isArray(resp2)) arr = resp2.map(_srvProduct);
          }

          const found = _matchScaleProduct(arr, prodNum, possibleCodes);
          if (found) {
            if (!_prodById(found.id)) allProducts.push(found);
            scanAddWeightProduct(found, weightKg);
          } else {
            Toast.error(_t('pos.scale_not_found', '⚖️ Tarozi kodi {code}: mahsulot topilmadi (SKU/Barcode {num} mavjud emas)', { code: productCode, num: prodNum }));
          }
        } catch {
          Toast.error(_t('pos.scale_not_found_off', '⚖️ Tarozi kodi {code}: mahsulot topilmadi (oflayn)', { code: productCode }));
        }
      }
      return; // tarozi logikasi tugadi
    }

    // 4. API fallback: avval aniq /products/barcode/{code}, so'ng qidiruv (extra_barcodes/variants bilan)
    try {
      const activeWid = DB.get('warehouseId') || null;
      const byBc = await _fetchByBarcode(cleanCode, activeWid, false);
      if (byBc) {
        _addMatchedScannedProduct(byBc, cleanCode);
        return;
      }
      let resp = await API.products.list({ search: cleanCode, limit: 5 });
      if (resp && resp.items) resp = resp.items;
      else if (resp && resp.results) resp = resp.results;
      else if (!Array.isArray(resp)) resp = [];
      const arr = (Array.isArray(resp) ? resp : []).map(_srvProduct);
      let exact = arr.find(x => _matchesScannedCode(x, cleanCode));
      if (!exact && arr.length === 1 && /^\d{6,}$/.test(cleanCode)) exact = arr[0];
      if (exact) {
        if (!_prodById(exact.id)) allProducts.push(exact);
        _addMatchedScannedProduct(exact, cleanCode);
      } else if (arr.length > 0) {
        _qaSuppressAuto = true;
        openSearchModal();
        const inp = document.getElementById('qa-search-input');
        if (inp) { inp.value = cleanCode; qaOnInput(cleanCode); }
        _qaSuppressAuto = false;
      } else {
        // Topilmadi — yangi mahsulot qo'shish oynasini ochamiz
        openAddProductModal(cleanCode);
      }
    } catch {
      // Offline yoki server xatosi — yangi mahsulot qo'shish oynasini ochamiz
      openAddProductModal(cleanCode);
    }
  }


  // ── YANGI MAHSULOT QO'SHISH MODALI ─────────────────────────────────────
  let _addProdCategories = [];

  // EAN-13 avtomatik generatsiya (200 prefiks — mahalliy tovarlar uchun)
  function _genEAN13() {
    const digits = '200' + String(Date.now()).slice(-6) + String(Math.floor(Math.random() * 1000)).padStart(3, '0');
    // Check digit
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += parseInt(digits[i]) * (i % 2 === 0 ? 1 : 3);
    const check = (10 - (sum % 10)) % 10;
    return digits + check;
  }

  // ── YANGI MAHSULOT QO'SHISH (veb-forma bilan bir xil maydonlar) ─────────────
  const _BC_FORMATS = [
    { v: 'ean8',   t: 'EAN-8',  len: 8 },
    { v: 'ean13',  t: 'EAN-13', len: 13 },
    { v: 'upca',   t: 'UPC-A',  len: 12 },
    { v: 'free',   t: 'Erkin',  len: null },
    { v: 'skaner', t: 'Skaner', len: null },
  ];

  // Nazorat raqami bilan shtrix kod (EAN-8 / EAN-13 / UPC-A): o'ngdan 3,1,3,1... vaznlar
  function _genBarcode(format) {
    const f = _BC_FORMATS.find(x => x.v === format) || _BC_FORMATS[0];
    if (f.v === 'skaner') return '';
    if (!f.len) return String(Math.floor(1e7 + Math.random() * 9e7));
    let body = String(1 + Math.floor(Math.random() * 9));
    while (body.length < f.len - 1) body += Math.floor(Math.random() * 10);
    let sum = 0;
    for (let i = 0; i < body.length; i++) sum += parseInt(body[i], 10) * ((body.length - 1 - i) % 2 === 0 ? 3 : 1);
    return body + ((10 - (sum % 10)) % 10);
  }

  function _guessBarcodeFormat(code) {
    if (/^\d{8}$/.test(code))  return 'ean8';
    if (/^\d{13}$/.test(code)) return 'ean13';
    if (/^\d{12}$/.test(code)) return 'upca';
    return 'free';
  }

  function pfGenBarcode() {
    const fmt = document.getElementById('apm-bcfmt')?.value || 'ean8';
    const el = document.getElementById('apm-barcode');
    if (!el) return;
    el.value = _genBarcode(fmt);
    if (fmt === 'skaner') { el.placeholder = _t('apm.scanner_ph', "Skanerni shu maydonga yo'naltiring"); el.focus(); }
  }

  let _pfLookupTimer = null;
  // Qo'lda kiritilgan / skanerlangan shtrix koddan nom va MXIK ni serverdan topamiz
  function pfBarcodeInput(el) {
    clearTimeout(_pfLookupTimer);
    const code = (el.value || '').trim();
    if (!/^\d{8,14}$/.test(code)) return;
    _pfLookupTimer = setTimeout(() => _pfLookup(code), 500);
  }

  async function _pfLookup(code) {
    try {
      const d = await API.mxik.byBarcode(code);
      if (!d || !d.mxik_name) return;
      const fill = (id, v) => { const el = document.getElementById(id); if (el && v && !el.value.trim()) el.value = v; };
      // Dorixona: tasnifning uzun rasmiy nomi o'rniga qisqa nom (brend + doza + soni)
      fill('apm-name', (_pharmacy() && d.short_name) || d.mxik_name);
      fill('apm-mxik', d.mxik_code);
      fill('apm-pkg', d.parent_code);
      Toast.info(_t('apm.mxik_filled', "Ma'lumotlar (MXIK) topildi va to'ldirildi"));
    } catch {}
  }

  function pfAddRow(kind) {
    const box = document.getElementById(kind === 'bc' ? 'apm-extra-bc' : 'apm-extra-pc');
    if (!box) return;
    const row = document.createElement('div');
    row.className = 'pf-row';
    row.innerHTML = '<input type="text" class="pf-input" data-kind="' + kind + '" placeholder="' +
      esc(kind === 'bc' ? _t('apm.extra_bc_ph', "Qo'shimcha shtrix kod") : _t('apm.extra_pc_ph', "Qo'shimcha maxsus kod")) + '"/>' +
      '<button type="button" class="pf-x" onclick="POS.pfRemoveRow(this)" title="' + esc(_t('pos.mark_remove_title', "Olib tashlash")) + '"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
    box.appendChild(row);
    row.querySelector('input').focus();
  }

  function pfRemoveRow(btn) { btn.closest('.pf-row')?.remove(); }

  function pfToggleBoxCalc() {
    const panel = document.getElementById('apm-box-panel');
    const arrow = document.getElementById('apm-box-arrow');
    const btn = document.getElementById('apm-box-toggle');
    if (!panel) return;
    const open = panel.style.display === 'none';
    panel.style.display = open ? 'block' : 'none';
    if (arrow) arrow.textContent = open ? '▲' : '▼';
    if (btn) {
      btn.style.background = open ? '#ecfdf5' : '#f8fafc';
      btn.style.borderColor = open ? '#6ee7b7' : '#cbd5e1';
      btn.style.color = open ? '#047857' : '#334155';
    }
  }

  function _calcApmBox() {
    const v = (id) => Number((document.getElementById(id)?.value ?? '').toString().replace(',', '.')) || 0;
    const boxPrice = v('apm-box-price');
    const boxCost  = v('apm-box-cost');
    const bigQty   = Math.floor(v('apm-box-big'));
    const midQty   = Math.floor(v('apm-box-mid'));
    const hasInner = bigQty > 1 && midQty > 1;
    const topRatio = hasInner ? bigQty * midQty : (midQty > 1 ? midQty : (bigQty > 1 ? bigQty : 0));
    const midPrice = hasInner && boxPrice > 0 ? Math.round((boxPrice / bigQty) * 100) / 100 : null;
    const unitPrice = topRatio > 1 && boxPrice > 0 ? Math.round((boxPrice / topRatio) * 100) / 100 : null;
    const unitCost  = topRatio > 1 && boxCost > 0  ? Math.round((boxCost / topRatio) * 100) / 100 : null;
    return { boxPrice, boxCost, bigQty, midQty, hasInner, topRatio, midPrice, unitPrice, unitCost };
  }

  function pfBoxCalcInput(field) {
    const c = _calcApmBox();
    const midLbl = document.getElementById('apm-box-mid-lbl');
    if (midLbl) midLbl.textContent = c.bigQty > 1 ? 'Ichki qutidagi dona soni' : 'Quti ichidagi dona soni';
    const cntEl = document.getElementById('apm-box-count');
    if (c.topRatio > 1 && (c.boxPrice > 0 || c.boxCost > 0) && cntEl && cntEl.value === '' && field !== 'box_count') {
      cntEl.value = '1';
    }
    if (c.unitPrice != null && ['box_price', 'big_qty', 'mid_qty'].includes(field)) {
      const pEl = document.getElementById('apm-price');
      if (pEl) pEl.value = String(c.unitPrice);
    }
    if (c.unitCost != null && ['box_cost', 'big_qty', 'mid_qty'].includes(field)) {
      const cEl = document.getElementById('apm-cost');
      if (cEl) cEl.value = String(c.unitCost);
    }
    if (c.topRatio > 1 && cntEl && cntEl.value !== '') {
      const stEl = document.getElementById('apm-stock');
      const boxCnt = Number(cntEl.value.replace(',', '.')) || 0;
      if (stEl) stEl.value = String(boxCnt * c.topRatio);
    }
    const sumEl = document.getElementById('apm-box-summary');
    if (sumEl) {
      if (c.topRatio > 1) {
        let txt = c.hasInner
          ? `1 quti = ${c.bigQty} ichki quti × ${c.midQty} dona = ${c.topRatio} dona`
          : `1 quti = ${c.topRatio} dona`;
        if (c.midPrice != null) txt += ` · 1 ichki quti: ${fmt(c.midPrice)}`;
        if (c.unitPrice != null) txt += ` · 1 dona: ${fmt(c.unitPrice)}`;
        sumEl.textContent = txt;
        sumEl.style.display = 'block';
      } else {
        sumEl.style.display = 'none';
      }
    }
  }

  function _buildApmBoxAttr(baseSale, baseCost) {
    const c = _calcApmBox();
    if (c.topRatio <= 1) return null;
    const boxSale = c.boxPrice > 0 ? c.boxPrice : Math.round((Number(baseSale) || 0) * c.topRatio * 100) / 100;
    const boxCost = c.boxCost > 0  ? c.boxCost  : Math.round((Number(baseCost) || 0) * c.topRatio * 100) / 100;
    const units = [];
    if (c.hasInner) {
      const innerPrice = c.boxPrice > 0
        ? Math.round((c.boxPrice / c.bigQty) * 100) / 100
        : Math.round((Number(baseSale) || 0) * c.midQty * 100) / 100;
      units.push({ id: 'ichki_quti', name: 'ichki quti', ratio: c.midQty, sale_price: innerPrice, price: innerPrice });
    }
    units.push({ id: 'quti', name: 'quti', ratio: c.topRatio, sale_price: boxSale, price: boxSale });
    return {
      key: 'pack_config',
      sale_price: boxSale,
      cost_price: boxCost,
      big_qty: c.bigQty > 1 ? String(c.bigQty) : '',
      mid_qty: String(c.hasInner ? c.midQty : c.topRatio),
      pack_ratio: c.topRatio,
      units,
    };
  }

  async function openAddProductModal(prefillBarcode = '') {
    try {
      const catResp = await API.categories.all().catch(() => API.categories.list());
      _addProdCategories = Array.isArray(catResp) ? catResp : (catResp.items || catResp.results || []);
    } catch { _addProdCategories = []; }

    const fmt0     = prefillBarcode ? _guessBarcodeFormat(prefillBarcode) : 'ean13';
    const barcode0 = prefillBarcode || _genBarcode(fmt0);
    const catOptions  = _addProdCategories.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    const units = ['dona', 'kg', 'litr', 'metr', 'juft', 'quti', 'paket', 'gramm'];
    const unitOptions = units.map(u => `<option value="${u}">${u}</option>`).join('');
    const whList = DB.get('warehouses', []) || [];
    const activeWid = DB.get('warehouseId');
    const whOptions = `<option value="">${_t('apm.wh_opt', 'Ombor tanlang')}</option>` +
      whList.map(w => `<option value="${w.id}" ${String(w.id) === String(activeWid) ? 'selected' : ''}>${esc(w.name)}</option>`).join('');
    const fmtOptions = _BC_FORMATS.map(f => `<option value="${f.v}" ${f.v === fmt0 ? 'selected' : ''}>${f.t}</option>`).join('');
    const money = (id, ph, extra = '') => `<div class="pf-money"><input id="${id}" class="pf-input" type="number" min="0" step="any" placeholder="${ph}" ${extra}/></div>`;

    const html = `
    <div class="pf">
      <section class="pf-sec">
        <div class="pf-grid pf-g2">
          <div class="pf-f pf-span2">
            <label>${_t('apm.name_lbl', 'Nomi *').replace('*', '')} <b class="req">*</b></label>
            <input id="apm-name" class="pf-input" type="text" placeholder="${esc(_t('apm.name_ph', 'Masalan: Coca-Cola 0.5 L'))}" autocomplete="off"/>
          </div>
          <div class="pf-f"><label>${_t('apm.cat_lbl', 'Kategoriya')}</label>
            <select id="apm-cat"><option value="">${_t('apm.no_cat', 'Kategoriyasiz')}</option>${catOptions}</select></div>
          <div class="pf-f"><label>${_t('apm.unit_lbl', "O'lchov birligi")}</label>
            <select id="apm-unit">${unitOptions}</select></div>
          <div class="pf-f"><label>${_t('apm.brand_lbl', 'Brend')}</label>
            <input id="apm-brand" class="pf-input" type="text" placeholder="${esc(_t('apm.brand_ph', 'Masalan: Nestle, Samsung'))}"/></div>
          <div class="pf-f"><label>${_t('apm.status_lbl', 'Holat')}</label>
            <select id="apm-status"><option value="active">${_t('apm.status_active', 'Faol')}</option><option value="inactive">${_t('apm.status_inactive', 'Nofaol')}</option></select></div>
        </div>
      </section>

      <section class="pf-sec">
        <h4>${_t('apm.sec_prices', 'Narxlar')}</h4>
        <div class="pf-grid pf-g3">
          <div class="pf-f"><label>${_t('apm.cost_price', 'Tan narxi')}</label>${money('apm-cost', '0')}</div>
          <div class="pf-f"><label>${_t('apm.wholesale_price', 'Ulgurji narxi')}</label>${money('apm-wholesale', '0')}</div>
          <div class="pf-f pf-key"><label>${_t('apm.retail_price', 'Chakana narxi')} <b class="req">*</b></label>${money('apm-price', '0')}</div>
        </div>
        <div style="margin-top:10px;">
          <button type="button" id="apm-box-toggle" onclick="POS.pfToggleBoxCalc()"
            style="display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:8px;border:1px solid #cbd5e1;background:#f8fafc;color:#334155;font-size:12px;font-weight:700;cursor:pointer;">
            📦 Quti (karobka) bo'yicha hisoblash <span id="apm-box-arrow">▼</span>
          </button>
          <div id="apm-box-panel" style="display:none;margin-top:8px;padding:12px;border-radius:10px;border:1px solid #a7f3d0;background:rgba(236,253,245,.6);">
            <div class="pf-grid pf-g3">
              <div class="pf-f"><label>1 quti sotuv narxi</label>${money('apm-box-price', 'Masalan: 100000', 'oninput="POS.pfBoxCalcInput(\'box_price\')"')}</div>
              <div class="pf-f"><label>1 quti tan narxi</label>${money('apm-box-cost', '0', 'oninput="POS.pfBoxCalcInput(\'box_cost\')"')}</div>
              <div class="pf-f"><label>Quti ichidagi quti soni</label><input id="apm-box-big" class="pf-input" type="number" min="1" step="1" placeholder="Ixtiyoriy (masalan: 5)" oninput="POS.pfBoxCalcInput('big_qty')"/></div>
              <div class="pf-f"><label id="apm-box-mid-lbl">Quti ichidagi dona soni</label><input id="apm-box-mid" class="pf-input" type="number" min="1" step="1" placeholder="Masalan: 10" oninput="POS.pfBoxCalcInput('mid_qty')"/></div>
              <div class="pf-f"><label>Quti soni (qoldiq)</label><input id="apm-box-count" class="pf-input" type="number" min="0" step="any" placeholder="1" oninput="POS.pfBoxCalcInput('box_count')"/></div>
            </div>
            <div id="apm-box-summary" style="display:none;margin-top:8px;font-size:12px;font-weight:700;color:#047857;"></div>
          </div>
        </div>
      </section>

      <section class="pf-sec">
        <h4>${_t('apm.sec_stock', 'Qoldiq')}</h4>
        <div class="pf-grid pf-g4">
          <div class="pf-f"><label>${_t('apm.init_stock', "Boshlang'ich qoldiq")}</label>
            <input id="apm-stock" class="pf-input" type="number" min="0" step="any" value="1"/></div>
          <div class="pf-f"><label>${_t('apm.wh_lbl', 'Qaysi omborga')}</label>
            <select id="apm-wh">${whOptions}</select></div>
          <div class="pf-f"><label>${_t('apm.min_stock', 'Min. qoldiq')}</label>
            <input id="apm-min-stock" class="pf-input" type="number" min="0" step="any" value="0"/></div>
          <div class="pf-f"><label>${_t('apm.max_stock', 'Maks. qoldiq')}</label>
            <input id="apm-max-stock" class="pf-input" type="number" min="0" step="any" placeholder="${esc(_t('apm.max_stock_ph', 'Cheksiz'))}"/></div>
        </div>
        ${_pharmacy() ? `
        <div class="pf-grid pf-g3" style="margin-top:10px;">
          <div class="pf-f"><label>${_t('apm.lot_lbl', 'Seriya')}</label>
            <input id="apm-lot" class="pf-input pf-mono" type="text" placeholder="${esc(_t('apm.lot_ph', 'Ixtiyoriy'))}"/></div>
          <div class="pf-f pf-key"><label>${_t('apm.exp_lbl', 'Yaroqlilik muddati')}</label>
            <input id="apm-exp" class="pf-input" type="date"/></div>
          <div class="pf-f"><label>${_t('apm.mfg_lbl', 'Ishlab chiqarilgan sana')}</label>
            <input id="apm-mfg" class="pf-input" type="date"/></div>
        </div>` : ''}
      </section>

      <section class="pf-sec">
        <h4>${_t('apm.sec_codes', 'Kodlar')}</h4>
        <div class="pf-grid pf-g2">
          <div class="pf-f pf-span2">
            <label>${_t('apm.barcode_lbl', 'Shtrix kod')}</label>
            <div class="pf-bc">
              <select id="apm-bcfmt" onchange="POS.pfGenBarcode()">${fmtOptions}</select>
              <input id="apm-barcode" class="pf-input pf-mono" type="text" value="${esc(barcode0)}" oninput="POS.pfBarcodeInput(this)" autocomplete="off"/>
              <button type="button" class="pf-icon-btn" onclick="POS.pfGenBarcode()" title="${esc(_t('apm.gen_bc_tip', 'Yangi shtrix kod yaratish'))}">
                <svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 1-15.5 6.2M3 12a9 9 0 0 1 15.5-6.2"/><path d="M21 4v5h-5M3 20v-5h5"/></svg>
              </button>
            </div>
            <span class="pf-hint">${_t('apm.bc_hint', 'Skanerlang yoki kiriting: nom va MXIK kod serverdan avtomatik topiladi.')}</span>
          </div>
          <div class="pf-f"><label>${_t('apm.sku_lbl', 'SKU / Artikul')}</label>
            <input id="apm-sku" class="pf-input" type="text" placeholder="${esc(_t('apm.sku_ph', "Bo'sh qoldirsangiz avtomatik"))}"/></div>
          <div class="pf-f"><label>${_t('apm.pcode_lbl', 'Birlamchi maxsus kod')}</label>
            <input id="apm-pcode" class="pf-input" type="text" placeholder="${esc(_t('apm.pcode_ph', 'Ixtiyoriy'))}"/></div>
          <div class="pf-f"><label>${_t('apm.plu_lbl', 'PLU kodi (tarozi)')}</label>
            <input id="apm-plu" class="pf-input pf-mono" type="number" min="1" max="99999" step="1" placeholder="${esc(_t('apm.plu_ph', '1–99999 (ixtiyoriy)'))}"/></div>
        </div>

        <div class="pf-extra">
          <div class="pf-extra-head"><span>${_t('apm.extra_bc', "Qo'shimcha shtrix kodlar")}</span>
            <button type="button" class="pf-add" onclick="POS.pfAddRow('bc')"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>${_t('common.add', "Qo'shish")}</button></div>
          <div id="apm-extra-bc"></div>
        </div>
        <div class="pf-extra">
          <div class="pf-extra-head"><span>${_t('apm.extra_pc', "Qo'shimcha maxsus kodlar")}</span>
            <button type="button" class="pf-add" onclick="POS.pfAddRow('pc')"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>${_t('common.add', "Qo'shish")}</button></div>
          <div id="apm-extra-pc"></div>
        </div>
      </section>

      <section class="pf-sec">
        <h4>${_t('apm.sec_fiscal', 'Soliq va fiskal chek')}</h4>
        <div class="pf-grid pf-g2">
          <div class="pf-f"><label>${_t('apm.mxik_lbl', 'MXIK (IKPU) kod')}</label>
            <input id="apm-mxik" class="pf-input pf-mono" type="text" inputmode="numeric" placeholder="${esc(_t('apm.mxik_ph', '17 xonali kod'))}"/></div>
          <div class="pf-f"><label>${_t('apm.pkg_lbl', "O'lchov kodi")}</label>
            <input id="apm-pkg" class="pf-input pf-mono" type="text" inputmode="numeric" placeholder="${esc(_t('apm.pkg_ph', 'Masalan: 1500'))}"/></div>
        </div>
        <label class="pf-check"><input id="apm-marking" type="checkbox"/><span>${_t('apm.marking_lbl', 'Markirovka talab qilinadi')}</span><small>${_t('apm.marking_sub', 'kassada Data Matrix kod skanerlanadi')}</small></label>
      </section>

      <details class="pf-more">
        <summary>${_t('apm.sec_more', "Qo'shimcha ma'lumotlar")}</summary>
        <div class="pf-grid pf-g3">
          <div class="pf-f"><label>${_t('apm.weight_lbl', 'Vazn (kg)')}</label>
            <input id="apm-weight" class="pf-input" type="number" min="0" step="any" placeholder="0.000"/></div>
          <div class="pf-f"><label>${_t('apm.dims_lbl', "O'lchamlar (sm)")}</label>
            <input id="apm-dims" class="pf-input" type="text" placeholder="${esc(_t('apm.dims_ph', 'UxBxH'))}"/></div>
          <div class="pf-f"><label>${_t('apm.bin_lbl', 'Ombor joylashuvi')}</label>
            <input id="apm-bin" class="pf-input" type="text" placeholder="${esc(_t('apm.bin_ph', 'Masalan: A-12'))}"/></div>
        </div>
      </details>
    </div>`;

    Modal.show(_t('apm.title', "Yangi mahsulot qo'shish"), html, [
      { label: _t('common.save', 'Saqlash'), cls: 'btn-primary', fn: () => _saveNewProduct() },
      { label: _t('common.cancel', 'Bekor'), cls: 'btn-secondary', fn: Modal.close },
    ], { wide: true });

    setTimeout(() => document.getElementById('apm-name')?.focus(), 80);
    if (prefillBarcode && /^\d{8,14}$/.test(prefillBarcode)) _pfLookup(prefillBarcode);
  }

  async function _saveNewProduct() {
    const g = (id) => (document.getElementById(id)?.value ?? '').toString().trim();
    const num = (id) => { const v = g(id).replace(',', '.'); return v === '' ? null : Number(v); };
    const fail = (msg, id) => { Toast.error(msg); document.getElementById(id)?.focus(); };

    const name  = g('apm-name');
    const price = num('apm-price') || 0;
    if (!name)  return fail(_t('apm.err_name', 'Mahsulot nomini kiriting'), 'apm-name');
    if (!price) return fail(_t('apm.err_price', 'Chakana narxini kiriting'), 'apm-price');

    const mxik = g('apm-mxik').replace(/\s+/g, '');
    if (mxik && !/^\d+$/.test(mxik)) return fail(_t('apm.err_mxik', "MXIK kod faqat raqamlardan iborat bo'lishi kerak"), 'apm-mxik');
    const pkgRaw = g('apm-pkg');
    if (pkgRaw && isNaN(Number(pkgRaw))) return fail(_t('apm.err_pkg', "O'lchov kodi raqam bo'lishi kerak"), 'apm-pkg');
    const pluRaw = g('apm-plu');
    const pluVal = pluRaw === '' ? null : Number(pluRaw);
    if (pluRaw && (!Number.isInteger(pluVal) || pluVal < 1 || pluVal > 99999)) {
      return fail(_t('apm.err_plu', "PLU kodi 1 dan 99999 gacha butun son bo'lishi kerak"), 'apm-plu');
    }

    const barcode = g('apm-barcode');
    const catId   = g('apm-cat');
    const whId    = g('apm-wh');
    const cost    = num('apm-cost') || 0;
    const stock   = num('apm-stock') ?? 0;
    const collect = (kind) => Array.from(document.querySelectorAll(`#apm-extra-${kind} input`)).map(i => i.value.trim()).filter(Boolean);
    const wholesale = num('apm-wholesale');
    // Dorixona: boshlang'ich qoldiq partiyasi — yaroqlilik muddati, seriya va ishlab chiqarilgan sana ixtiyoriy
    // (muddati yo'q tovarlar ham bor)
    const phBatch = {};
    if (_pharmacy() && stock > 0) {
      const exp = g('apm-exp');
      const mfg = g('apm-mfg');
      if (mfg && mfg > _todayIso()) return fail(_t('apm.err_mfg_future', "Ishlab chiqarilgan sana kelajakda bo'lishi mumkin emas"), 'apm-mfg');
      if (exp && mfg && mfg >= exp) return fail(_t('apm.err_mfg_exp', "Ishlab chiqarilgan sana yaroqlilik muddatidan oldin bo'lishi kerak"), 'apm-mfg');
      if (exp) phBatch.initial_expiry_date = exp;
      if (g('apm-lot')) phBatch.initial_lot_number = g('apm-lot');
      if (mfg) phBatch.initial_manufacture_date = mfg;
    }

    const boxAttr = _buildApmBoxAttr(price, cost);
    const body = {
      name,
      sku:                g('apm-sku') || undefined,
      plu_code:           pluVal,
      product_code:       g('apm-pcode') || null,
      extra_product_codes: collect('pc'),
      mxik_code:          mxik || null,
      parent_code:        pkgRaw ? Number(pkgRaw) : null,
      barcode:            barcode || undefined,
      extra_barcodes:     collect('bc'),
      brand:              g('apm-brand') || null,
      category_id:        catId ? Number(catId) : null,
      unit:               g('apm-unit') || 'dona',
      cost_price:         cost,
      wholesale_price:    wholesale,
      sale_price:         price,
      min_stock:          num('apm-min-stock') || 0,
      max_stock:          num('apm-max-stock'),
      bin_location:       g('apm-bin') || null,
      weight:             num('apm-weight'),
      dimensions:         g('apm-dims') || null,
      status:             g('apm-status') || 'active',
      requires_marking:   !!document.getElementById('apm-marking')?.checked,
      product_type:       'stock',
      initial_stock:      stock,
      initial_warehouse_id: whId ? Number(whId) : undefined,
      ...(boxAttr ? { attributes: [boxAttr] } : {}),
      ...phBatch,
    };

    const saveBtn = document.querySelector('#modal-actions .btn-primary');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = _t('common.saving', 'Saqlanmoqda...'); }

    try {
      const created = await API.products.create(body);

      // Yaratilgan tovarni mahalliy keshga (fiskal maydonlari bilan) qo'shamiz
      const newProd = {
        id:              created.id,
        name:            created.name || name,
        barcode:         created.barcode || barcode,
        sku:             created.sku || body.sku || '',
        plu_code:        created.plu_code ?? pluVal ?? null,
        unit:            created.unit || body.unit,
        sale_price:      created.sale_price ?? price,
        wholesale_price: created.wholesale_price ?? wholesale ?? 0,
        stock:           created.stock ?? created.stock_quantity ?? stock,
        category_name:   _addProdCategories.find(c => String(c.id) === String(catId))?.name || '',
        mxik_code:       created.mxik_code || mxik || '',
        parent_code:     created.parent_code ?? body.parent_code,
        package_code:    String(created.parent_code ?? body.parent_code ?? ''),
        labels:          [],
        attributes:      Array.isArray(created.attributes) && created.attributes.length ? created.attributes : (boxAttr ? [boxAttr] : []),
        ...(phBatch.initial_expiry_date ? { nearest_expiry: phBatch.initial_expiry_date } : {}),
      };
      newProd._searchStr = buildProductSearchStr(newProd);
      allProducts.unshift(newProd);
      await DB.idbPutMany('products', allProducts);

      Modal.close();
      Toast.success(_t('apm.saved_added', "{name} saqlandi va savatga qo'shildi", { name }));

      scanAddProduct(newProd);
      renderContent();

      if (typeof Products !== 'undefined') {
        try { Products.load(); } catch {}
      }
    } catch (e) {
      Toast.error(_t('common.error_prefix', 'Xato: ') + e.message);
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = _t('common.save', 'Saqlash'); }
    }
  }

  let qaSelectedProduct = null;

  // ── QUICK ADD BAR ────────────────────────────────────────────────────────
  // Serverdan topilgan tovarlar. Qatorda tovar JSON emas, shu ro'yxatdagi tartib raqami turadi:
  // ma'lumotdagi ' belgisi (masalan "o'") onclick ni buzib, bosish ishlamay qolardi
  let _qaFound = [];
  let _qaSeq = 0;   // eski so'rov javobi kech kelsa, yangi natija ustiga yozilmaydi

  async function _qaServerSearch(params) {
    let resp = await API.products.list(params);
    if (resp && resp.items) resp = resp.items;
    else if (resp && resp.results) resp = resp.results;
    else if (resp && resp.data) resp = resp.data;
    else if (!Array.isArray(resp)) resp = Object.values(resp || {}).find(v => Array.isArray(v)) || [];
    return (Array.isArray(resp) ? resp : []).map(_srvProduct);
  }

  function _qaRowHtml(p, clickExpr) {
    const bcLbl = _t('pos.qa_barcode_lbl', 'Barkod:');
    const isTarkibiy = p.product_type === 'sell';
    const stockLabel = isTarkibiy
      ? _t('pos.qa_tarkibiy', '⭐ Tarkibiy')
      : _t('pos.qa_stock_avail', '{val} bor', { val: fmtNum(p.stock) + ' ' + esc(p.unit || _t('common.pcs', 'ta')) });
    const _qaPlu = _effectivePlu(p);
    const pluTag = _qaPlu !== null
      ? `<span style="background:#eef4ff;color:#0450d6;padding:1px 6px;border-radius:4px;font-weight:800;margin-right:4px">PLU #${esc(String(_qaPlu))}</span>`
      : '';
    return `
      <div class="qa-item" onclick="${clickExpr}">
        <div>
          <div class="qa-item-name">${esc(p.name)}</div>
          <div class="qa-item-sku">${pluTag}SKU: ${esc(p.sku || '')} | ${bcLbl} ${esc(p.barcode || '—')} | ${stockLabel}</div>
        </div>
        <div class="qa-item-price">${fmt(_getPrice(p))}</div>
      </div>`;
  }

  function _qaServerRows(list) {
    _qaFound = list;
    return list.map((p, i) => _qaRowHtml(p, `POS.qaSelectObj(${i})`)).join('');
  }

  function _canAutoAddFromSearch(v) {
    if (!v || v.length < 6) return false;
    if (parseMarkings(v) || GS1.parse(v)) return true;
    const wd = parseWeightBarcode(v);
    if (wd && parseInt(wd.productCode, 10) > 0) return true;
    const exactLocal = _exactBarcodeOnly(v) ||
      (/^\d{8,14}$/.test(v) && _z(v).length >= 7 && _productByGtin(v));
    if (!exactLocal) return false;
    const hasLongerPrefix = allProducts.some(p =>
      collectProductCodes(p, { includeUnits: _pharmacy() }).some(b => b.startsWith(v) && b !== v)
    );
    return !hasLongerPrefix;
  }

  function _tryAutoAddFromServerRows(apiResults, trimmed) {
    if (_qaSuppressAuto || !trimmed || trimmed.length < 6 || !Array.isArray(apiResults) || !apiResults.length) return;
    let exactSrv = apiResults.find(x => _matchesScannedCode(x, trimmed));
    if (!exactSrv && apiResults.length === 1 && /^\d{6,}$/.test(trimmed)) exactSrv = apiResults[0];
    if (!exactSrv) return;
    const hasLongerPrefix = apiResults.some(x =>
      collectProductCodes(x, { includeUnits: _pharmacy() }).some(b => b.startsWith(trimmed) && b !== trimmed)
    );
    if (hasLongerPrefix) return;
    if (!_prodById(exactSrv.id)) allProducts.push(exactSrv);
    _scheduleQaAutoAdd(trimmed, 100);
  }

  function _scheduleQaAutoAdd(code, delayMs = 150) {
    clearTimeout(_qaAutoTimer);
    if (_qaSuppressAuto || !code) return;
    _qaAutoTimer = setTimeout(() => {
      const modal = document.getElementById('search-modal');
      const det = document.getElementById('qa-details');
      const inp = document.getElementById('qa-search-input');
      if (!modal || modal.style.display === 'none' || (det && det.style.display === 'flex')) return;
      if (!inp || inp.value.trim() !== code) return;
      closeSearchModal();
      handleScan(code);
    }, delayMs);
  }

  async function qaOnInput(val) {
    clearTimeout(_qaAutoTimer);
    const trimmed = String(val || '').trim();
    const q = trimmed.toLowerCase();
    const drop = document.getElementById('qa-dropdown');
    const seq = ++_qaSeq;

    if (!q) { drop.style.display = 'none'; return; }

    // Mahalliy cache bo'sh bo'lsa — APIdan qidiramiz
    if (allProducts.length === 0) {
      drop.style.display = 'block';
      drop.innerHTML = `<div class="qa-item" style="color:var(--text3);justify-content:center">${_t('common.loading', '⏳ Yuklanmoqda...')}</div>`;
      try {
        const activeWid = DB.get('warehouseId') || null;
        const apiResults = await _qaServerSearch({ search: trimmed, warehouse_id: activeWid, limit: 20 });
        if (seq !== _qaSeq) return;
        if (!apiResults.length) {
          drop.innerHTML = `<div class="qa-item" style="color:var(--text3);justify-content:center;flex-direction:column;gap:8px">
            <span>${_t('qa.not_found', 'Topilmadi')}</span>
            <button onclick="POS.openAddProductModal('${trimmed.replace(/'/g, '')}');POS.closeSearchModal();"
              style="background:#0560ff;color:#fff;border:none;border-radius:8px;padding:8px 16px;font-size:13px;font-weight:700;cursor:pointer;">
              ${_t('pos.qa_add_new_btn', "➕ Yangi mahsulot qo'shish")}
            </button>
          </div>`;
        } else {
          drop.innerHTML = _qaServerRows(apiResults);
          _tryAutoAddFromServerRows(apiResults, trimmed);
        }
      } catch {
        if (seq === _qaSeq) drop.innerHTML = `<div class="qa-item" style="color:var(--red)">${_t('qa.sync_check_err', 'Xato. Sinxronlashni tekshiring.')}</div>`;
      }
      return;
    }

    const isIntQ = /^\d{1,5}$/.test(trimmed);
    const exactPluMatches = [];
    const otherMatches = [];
    for (let i = 0; i < allProducts.length; i++) {
      const p = allProducts[i];
      if (isIntQ && _effectivePlu(p) === Number(trimmed)) {
        exactPluMatches.push(p);
        continue;
      }
      const str = p._searchStr || buildProductSearchStr(p);
      if (str.includes(q) || (p._subsStr && p._subsStr.includes(q))) {
        if (otherMatches.length < 15) otherMatches.push(p);
      }
    }
    const results = exactPluMatches.concat(otherMatches).slice(0, 12);

    if (!results.length) {
      if (navigator.onLine) {
        drop.style.display = 'block';
        drop.innerHTML = `<div class="qa-item" style="color:var(--text3);justify-content:center">${_t('qa.server_searching', '⏳ Serverdan izlanmoqda...')}</div>`;
        try {
          const apiResults = await _qaServerSearch({ search: trimmed, limit: 20 });
          if (seq !== _qaSeq) return;
          if (!apiResults.length) {
            drop.innerHTML = `<div class="qa-item" style="color:var(--text3);justify-content:center;flex-direction:column;gap:8px">
              <span>${_t('qa.not_found', 'Topilmadi')}</span>
              <button onclick="POS.openAddProductModal('${trimmed.replace(/'/g, '')}');POS.closeSearchModal();"
                style="background:#0560ff;color:#fff;border:none;border-radius:8px;padding:8px 16px;font-size:13px;font-weight:700;cursor:pointer;">
                ${_t('pos.qa_add_new_btn', "➕ Yangi mahsulot qo'shish")}
              </button>
            </div>`;
            return;
          }
          
          drop.innerHTML = _qaServerRows(apiResults);
          _tryAutoAddFromServerRows(apiResults, trimmed);
        } catch {
          if (seq === _qaSeq) drop.innerHTML = `<div class="qa-item" style="color:var(--text3);justify-content:center">${_t('qa.not_found', 'Topilmadi')}</div>`;
        }
      } else {
        drop.style.display = 'block';
        drop.innerHTML = `<div class="qa-item" style="color:var(--text3);justify-content:center;flex-direction:column;gap:8px">
          <span>${_t('pos.qa_not_found_off', 'Topilmadi (Offline)')}</span>
          <button onclick="POS.openAddProductModal('${trimmed.replace(/'/g, '')}');POS.closeSearchModal();"
            style="background:#6b7280;color:#fff;border:none;border-radius:8px;padding:8px 16px;font-size:13px;font-weight:700;cursor:pointer;">
            ${_t('pos.qa_add_manual_btn', "➕ Qo'lda qo'shish")}
          </button>
        </div>`;
      }
      if (_canAutoAddFromSearch(trimmed)) _scheduleQaAutoAdd(trimmed, 150);
      return;
    }

    drop.style.display = 'block';
    drop.innerHTML = results.map(p => _qaRowHtml(p, `POS.qaSelect(${p.id})`)).join('');

    // Skaner Enter yubormagan taqdirda ham to'liq shtrix-kod mos kelsa 150ms da savatga avto qo'shamiz
    if (_canAutoAddFromSearch(trimmed)) _scheduleQaAutoAdd(trimmed, 150);
  }

  function qaSelectObj(i) {
    const p = _qaFound[i];
    if (!p) return;
    if (!_prodById(p.id)) allProducts.push(p);
    qaSelect(p.id);
  }

  function qaOnKey(e) {
    if (e.key === 'Enter' || e.key === 'Tab') {
      const val = e.target.value.trim();
      const drop = document.getElementById('qa-dropdown');
      // Shtrix-kod / tarozi / SKU / markirovka skanerlanganda: miqdor so'ramay savatga darhol qo'shamiz
      if (_isBarcodeScanInput(val)) {
        clearTimeout(_qaAutoTimer);
        e.preventDefault();
        e.target.value = '';
        closeSearchModal();
        handleScan(val);
        return;
      }
      if (e.key === 'Tab') return;
      const first = drop.querySelector('.qa-item');
      if (first && first.onclick) {
        first.onclick();
      }
    }
    if (e.key === 'Escape') {
      closeSearchModal();
    }
  }

  function qaClear(shouldFocus = true) {
    clearTimeout(_qaAutoTimer);
    const input = document.getElementById('qa-search-input');
    if (input) input.value = '';
    const drop = document.getElementById('qa-dropdown');
    if (drop) drop.style.display = 'none';
    const details = document.getElementById('qa-details');
    if (details) details.style.display = 'none';
    qaSelectedProduct = null;
    if (input && shouldFocus) input.focus();
  }

  function openSearchModal() {
    const modal = document.getElementById('search-modal');
    if (modal) modal.style.display = 'flex';
    qaClear(true);
  }

  function closeSearchModal() {
    const modal = document.getElementById('search-modal');
    if (modal) modal.style.display = 'none';
    qaClear(false);
    focusScan();
  }

  // F3 tugmasi app.js da global tarzda boshqariladi, shu yerda olib tashlandi.

  // O'lchov birligi kg ga o'xshash (og'irlik/hajm/uzunlik) ekanini tekshirish
  function isWeightUnit(unit) {
    const u = String(unit || '').trim().toLowerCase().replace(/\.+$/, '');
    return ['kg','kilogramm','кг','килограмм','gr','gramm','g','г','гр','грамм','tonna','тонна','t','т','litr','литр','л','l','ml','мл','metr','метр','м','m','sm','см','cm']
      .includes(u);
  }

  // Birlik faktorini olish (kg / litr / metr ekvivalentida)
  function _getUnitFactor() {
    const activeTab = document.querySelector('#qa-unit-tabs .qa-unit-tab.active');
    return activeTab ? parseFloat(activeTab.dataset.factor || '1') : 1;
  }

  // Aktiv tab birlik nomini olish
  function _getActiveUnitName() {
    const activeTab = document.querySelector('#qa-unit-tabs .qa-unit-tab.active');
    return activeTab ? (activeTab.dataset.unit || 'kg') : 'kg';
  }

  // Birlikni o'rnatish (tab bosish) 
  function qaSetUnit(btn) {
    // Barcha tablardan active ni olib tashlaymiz
    document.querySelectorAll('#qa-unit-tabs .qa-unit-tab').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');

    const unitName = btn.dataset.unit;
    const lbl = document.getElementById('qa-weight-label');
    if (lbl) lbl.textContent = _t('pos.qa_qty_unit', 'Miqdor ({unit})', { unit: unitName });

    // Hint ko'rsatamiz
    const hintEl = document.getElementById('qa-unit-hint');
    const factor = parseFloat(btn.dataset.factor || '1');
    const baseUnit = qaSelectedProduct?.unit || 'kg';

    const hintTexts = {
      kg:    '', gramm: `1000 gramm = 1 ${baseUnit}`,
      tonna: `1 tonna = 1000 ${baseUnit}`,
      litr:  '', ml: `1000 ml = 1 ${baseUnit}`,
      metr:  '', sm: `100 sm = 1 ${baseUnit}`
    };
    const hint = hintTexts[unitName] || '';
    if (hintEl) { hintEl.textContent = hint; hintEl.style.display = hint ? 'block' : 'none'; }

    // Joriy weight inputni recalculate qilamiz
    qaWeightChanged();
  }

  function qaSelect(id) {
    const p = _prodById(id);
    if (!p) return;
    // O'lchamli (variantli) tovar: son oynasi emas, o'lcham tanlash oynasi ochiladi
    if (_variantsOf(p).length) {
      if (!selectedCustomer) _tryAutoSelectCustomer();
      if (!selectedCustomer && _custRequired()) { Toast.error(_t('pos.select_cust_first', 'Avval mijozni tanlang!')); return; }
      closeSearchModal();
      _openVariantPick(p, 1);
      return;
    }
    qaSelectedProduct = p;

    document.getElementById('qa-dropdown').style.display = 'none';
    document.getElementById('qa-search-input').value = p.name;
    document.getElementById('qa-details').style.display = 'flex';
    document.getElementById('qa-prod-name').textContent = p.name;
    // Narxni tahrirlanadigan input sifatida ko'rsatamiz
    const priceEl = document.getElementById('qa-prod-price');
    if (priceEl) {
      priceEl.innerHTML = `<input id="qa-custom-price" type="number" value="${_getPrice(p)}"
        style="width:130px;padding:5px 10px;border:2px solid var(--soft-dark);border-radius:8px;font-size:18px;font-weight:700;color:var(--soft-dark);text-align:right;outline:none;"
        onkeydown="POS.qaAddKey(event)" /><span style="font-size:13px;color:#888;margin-left:4px"> ${_cur()} / ${p.unit||_t('common.unit_pcs', 'dona')}</span>`;
    }

    const isKg = isWeightUnit(p.unit);
    document.getElementById('qa-inputs-dona').style.display = isKg ? 'none' : 'flex';
    document.getElementById('qa-inputs-kg').style.display   = isKg ? 'flex' : 'none';

    if (isKg) {
      // Aktiv tabni mahsulot birligiga mos qilamiz
      const unitTabs = document.querySelectorAll('#qa-unit-tabs .qa-unit-tab');
      let matched = false;
      unitTabs.forEach(t => {
        t.classList.remove('active');
        if (t.dataset.unit === p.unit) { t.classList.add('active'); matched = true; }
      });
      // Mos tab topilmasa — birinchi tab (kg)
      if (!matched && unitTabs[0]) unitTabs[0].classList.add('active');

      const lbl = document.getElementById('qa-weight-label');
      if (lbl) lbl.textContent = _t('pos.qa_qty_unit', 'Miqdor ({unit})', { unit: p.unit || 'kg' });

      // Hint ni yangilaymiz
      const hintEl = document.getElementById('qa-unit-hint');
      if (hintEl) { hintEl.textContent = ''; hintEl.style.display = 'none'; }

      const wEl = document.getElementById('qa-weight');
      const sEl = document.getElementById('qa-sum');
      wEl.value = '1';
      wEl.dataset.exactValue = '1';
      wEl.dataset.exactKgValue = '1'; // base unit (kg/litr/metr) miqdor
      sEl.value = _getPrice(p);
      wEl.focus();
      wEl.select();
    } else {
      const qEl = document.getElementById('qa-qty');
      qEl.value = '1';
      qEl.focus();
      qEl.select();
    }
  }

  function qaWeightChanged() {
    if (!qaSelectedProduct) return;
    const wEl = document.getElementById('qa-weight');
    const val = (wEl.value || '').replace(',', '.');
    let displayQty = parseFloat(val) || 0;

    // Tanlangan birlik bo'yicha kg/litr/metr ga konvertatsiya
    const factor = _getUnitFactor();
    const baseQty = displayQty * factor; // asosiy birlik (kg yoki litr yoki metr)

    wEl.dataset.exactValue    = displayQty;
    wEl.dataset.exactKgValue  = baseQty; // bu savatga qo'shiladigan miqdor

    const price = parseFloat(document.getElementById('qa-custom-price')?.value) || _getPrice(qaSelectedProduct);
    const s = Math.round(baseQty * price);
    document.getElementById('qa-sum').value = s || '';
  }

  function qaSumChanged() {
    if (!qaSelectedProduct) return;
    const s = parseFloat((document.getElementById('qa-sum').value || '').replace(',', '.')) || 0;
    const price = parseFloat(document.getElementById('qa-custom-price')?.value) || _getPrice(qaSelectedProduct);
    if (!price) return;

    // Asosiy birlikdagi miqdor (kg/litr/metr)
    const baseQty = s / price;

    // Display birligidagi miqdor
    const factor = _getUnitFactor();
    const displayQty = factor ? baseQty / factor : baseQty;

    const wEl = document.getElementById('qa-weight');
    wEl.value = displayQty > 0 ? parseFloat(displayQty.toFixed(4)) : '';
    wEl.dataset.exactValue    = displayQty;
    wEl.dataset.exactKgValue  = baseQty;
  }

  function qaAddKey(e) {
    if (e.key === 'Enter') qaAddToCart();
    if (e.key === 'Escape') {
      document.getElementById('qa-details').style.display = 'none';
      qaClear();
    }
  }

  function qaAddToCart() {
    try {
      // Mijoz yo'q bo'lsa tiklash (bloklamaymiz)
      if (!selectedCustomer) _tryAutoSelectCustomer();

      // Tovar tekshiruvi
      if (!qaSelectedProduct) { Toast.error(_t('qa.select_first', 'Avval tovar tanlang!')); return; }
      const p = qaSelectedProduct;

      // Miqdor — default 1, hech qachon 0 emas
      let qty = 1;
      if (isWeightUnit(p.unit)) {
        const wEl = document.getElementById('qa-weight');
        if (wEl) {
          // kg/litr/metr ekvivalentidagi miqdor (exactKgValue) ni olamiz
          const kgVal = parseFloat(wEl.dataset.exactKgValue);
          if (!isNaN(kgVal) && kgVal > 0) {
            qty = kgVal;
          } else {
            // Fallback: display qiymat × factor
            const displayQty = parseFloat(wEl.dataset.exactValue) || parseFloat((wEl.value || '').replace(',', '.')) || 1;
            qty = displayQty * _getUnitFactor();
          }
        }
      } else {
        const qEl = document.getElementById('qa-qty');
        if (qEl) {
          const parsed = parseInt(qEl.value);
          qty = (isNaN(parsed) || parsed <= 0) ? 1 : parsed;
        }
      }

      // O'lchamli tovar: kiritilgan son bilan o'lcham tanlanadi
      if (_variantsOf(p).length) { closeSearchModal(); _openVariantPick(p, qty); return; }
      // Dorixona: quti va blister bor dori — kiritilgan miqdor bilan quti / blister / dona tanlanadi
      if (_needsUnitPick(p)) { closeSearchModal(); _openUnitPick(p, qty); return; }

      {
        const _inCart = cart.filter(i => String(i.product_id) === String(p.id)).reduce((s, i) => s + i.quantity * (i._ratio || 1), 0);
        if (_stockBlocked(p, _inCart + qty)) { Toast.error(_t('pos.stock_low', '{name}: omborda yetarli emas (qoldiq {stock})', { name: p.name, stock: p.stock })); return; }
      }
      // Qoldiq — sozlamada ruxsat berilgan bo'lsa faqat ogohlantirish
      if (p.stock != null && p.stock <= 0) {
        Toast.warning(_t('pos.stock_exhausted', "{name}: qoldig'i tugagan.", { name: p.name }));
      }

      const activeWid = DB.get('warehouseId') || null;
      const warehouses = DB.get('warehouses', []);
      const activeWhName = warehouses.find(w => String(w.id) === String(activeWid))?.name || '';

      const existingIdx = cart.findIndex(i =>
        String(i.product_id) === String(p.id) &&
        String(i.warehouse_id) === String(activeWid) &&
        !i.pack_unit_id
      );
      if (existingIdx !== -1) {
        const existing = cart.splice(existingIdx, 1)[0];
        existing.quantity += qty;
        cart.unshift(existing);
      } else {
        const _cpEl = document.getElementById('qa-custom-price');
        const _customPrice = _cpEl ? (parseFloat(_cpEl.value) || _getPrice(p)) : _getPrice(p);
        cart.unshift({
          product_id:     p.id,
          name:           p.name,
          sku:            p.sku            || '',
          unit_price:     _customPrice,
          quantity:       qty,
          unit:           p.unit           || '',
          warehouse_id:   activeWid,
          warehouse_name: activeWhName,
          // ── Fiskal maydonlar (Hippo Communicator uchun) ──
          barcode:        p.barcode        || '',
          spic:           p.mxik_code      || p.spic  || '',
          package_code:   String(p.parent_code || p.unit_id || p.package_code || ''),
          vat_percent:    p.vat_percent    ?? null,
          labels:         Array.isArray(p.labels) ? p.labels : [],
        });
      }

      Toast.success(_t('pos.added_simple', "✅ {name} savatga qo'shildi", { name: p.name }));
      
      const detEl = document.getElementById('qa-details');
      if (detEl) detEl.style.display = 'none';
      
      const inputEl = document.getElementById('qa-search-input');
      if (inputEl) {
        inputEl.focus();
        inputEl.select();
        
        // Agar matn bo'lsa, uni dropdown sifatida qaytadan ko'rsatamiz
        const drop = document.getElementById('qa-dropdown');
        if (drop && inputEl.value.trim()) {
           drop.style.display = 'block';
        }
      }
      renderCart();
      calcTotals();
    } catch (err) {
      Toast.error(_t('common.error_prefix', 'Xato: ') + (err.message || err));
      console.error('[qaAddToCart]', err);
    }
  }




  // ── PENDING SALE EDIT MODE ────────────────────────────────────────────────
  let _editingSaleId = null;

  async function loadPendingSale(saleData) {
    // Clear cart and customer first
    cart = [];
    selectedCustomer = null;
    const custInput = document.getElementById('pos-cust-input');
    const custClearBtn = document.getElementById('pos-cust-clear');
    if (custInput) custInput.value = '';
    if (custClearBtn) custClearBtn.style.display = 'none';
    PAY_TYPES.forEach(t => { const el = document.getElementById(`mix-${t}`); if (el) el.value = ''; });

    // Select customer
    const sCustId = saleData.customer_id || saleData.client_id || saleData.customer?.id;
    if (sCustId) {
      let c = customers.find(x => String(x.id) === String(sCustId));
      if (!c) {
        const cName = saleData.customer_name || saleData.customer?.name || saleData.client_name || "Noma'lum";
        c = { 
          id: sCustId, 
          name: cName, 
          phone: saleData.customer_phone || saleData.customer?.phone || '', 
          debt_balance: saleData.customer_prev_debt || saleData.customer?.debt_balance || 0 
        };
        customers.push(c);
      }
      if (c) custSelect(c.id);
    }

    // Load items into cart
    const activeWid = DB.get('warehouseId') || null;
    const warehouses = DB.get('warehouses', []);
    const activeWhName = warehouses.find(w => String(w.id) === String(activeWid))?.name || '';
    (saleData.items || []).forEach(item => {
      const p = _prodById(item.product_id);
      // Dorixona: quti/blister qatori — miqdor va narx shu birlikda tiklanadi
      const _ui = item.unit_info && item.unit_info.unit_id ? item.unit_info : null;
      // Agar bu product allaqachon cartda bo'lsa — miqdorini qo'shamiz (dublikat bo'lmasin)
      const existingIdx = cart.findIndex(i => String(i.product_id) === String(item.product_id)
        && String(i.pack_unit_id || '') === String(_ui ? _ui.unit_id : ''));
      if (existingIdx !== -1) {
        cart[existingIdx].quantity += _ui ? Number(_ui.unit_qty) : (item.quantity ?? item.qty ?? 1);
      } else {
        cart.push({
          product_id: item.product_id,
          name:       item.name || (p ? p.name : '—'),
          sku:        p ? (p.sku || '') : '',
          unit_price: _ui && _ui.unit_price != null ? Number(_ui.unit_price) : (item.unit_price ?? item.price ?? 0),
          quantity:   _ui ? Number(_ui.unit_qty) : (item.quantity ?? item.qty ?? 1),
          unit:       _ui ? _ui.unit_name : (p ? (p.unit || '') : ''),
          ...(_ui ? { pack_unit_id: _ui.unit_id, _ratio: Number(_ui.unit_ratio) || 1, base_unit: p ? (p.unit || 'dona') : 'dona' } : {}),
          // warehouse_id saqlash — addToCart dublikat tekshiruvi uchun zarur
          warehouse_id:   item.warehouse_id ?? activeWid,
          warehouse_name: item.warehouse_name ?? activeWhName,
          barcode:        p ? (p.barcode || '') : '',
          spic:           p ? (p.mxik_code || p.spic || '') : '',
          package_code:   p ? String(p.unit_id || p.package_code || '') : '',
          vat_percent:    p ? (p.vat_percent ?? null) : null,
          labels:         p ? (p.labels || []) : [],
        });
      }
    });

    // Narx rejimini aniqlash (saqlangan bo'lsa o'sha, bo'lmasa mahsulot narxlaridan topamiz)
    let detectedMode = saleData.price_mode || null;
    if (!detectedMode && saleData.items && saleData.items.length > 0) {
      const firstItem = saleData.items[0];
      const prod = _prodById(firstItem.product_id);
      if (prod && prod.wholesale_price && prod.wholesale_price > 0 && prod.sale_price > 0) {
        const itemPrice = firstItem.unit_price ?? firstItem.price ?? 0;
        const wholesaleDiff = Math.abs(itemPrice - prod.wholesale_price);
        const retailDiff    = Math.abs(itemPrice - prod.sale_price);
        detectedMode = (wholesaleDiff < retailDiff) ? 'wholesale' : 'retail';
      }
    }
    if (detectedMode && detectedMode !== priceMode && PRICE_MODE_TOGGLE && DB.get('showPriceMode', true)) {
      // faqat UI va priceMode ni o'zgartiramiz, cart narxlarini QAYTA HISOBLAMAYMIZ
      priceMode = detectedMode;
      _applyPriceModeUI();
    }

    _editingSaleId = saleData.id;
    renderCart();
    calcTotals();
    _showEditBanner(saleData.number || `#${saleData.id}`);
  }

  function _restoreNormalSellBtn() {
    const sellBtn = document.getElementById('pos-sell-btn');
    if (sellBtn) {
      sellBtn.style.background = '';
      sellBtn.style.boxShadow = '';
      sellBtn.removeAttribute('data-confirming');
      sellBtn.setAttribute('onclick', 'POS.sellOrSave()');
      sellBtn.disabled = cart.length === 0;
      sellBtn.innerHTML = `<span class="icon">🛒</span> <span class="spc-label">${_t('pos.finish_order', 'Buyurtmani yakunlash')}</span>`;
    }
    const saveBtn = document.getElementById('pos-save-btn');
    if (saveBtn) saveBtn.style.display = '';
  }

  let _editSaleNumber = '';
  function _showEditBanner(saleNumber) {
    _editSaleNumber = saleNumber;
    let banner = document.getElementById('pos-edit-banner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'pos-edit-banner';
      banner.style.cssText = 'background:#d97706;color:#fff;padding:8px 16px;font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:space-between;flex-shrink:0;';
      const posPage = document.getElementById('page-pos');
      if (posPage) posPage.insertBefore(banner, posPage.firstChild);
    }
    banner.style.background = '#d97706';
    banner.innerHTML = `<span>${_t('pos.edit_banner', '✏️ Tahrirlash rejimi: {num}', { num: saleNumber })}</span><button onclick="POS.cancelEdit()" style="background:rgba(255,255,255,.2);border:none;color:#fff;padding:3px 10px;border-radius:5px;cursor:pointer;font-size:12px;font-weight:700">✕ ${_t('common.cancel', 'Bekor')}</button>`;
    banner.style.display = 'flex';

    // Repurpose sell button → amber confirm button
    const sellBtn = document.getElementById('pos-sell-btn');
    if (sellBtn) {
      sellBtn.style.background = '#d97706';
      sellBtn.style.boxShadow = 'none';
      sellBtn.setAttribute('onclick', 'POS.confirmEditingSale()');
      sellBtn.disabled = false;
      const { total } = calcTotals();
      sellBtn.innerHTML = `<span class="icon">✅</span> <span class="spc-label">${_t('pos.confirm_order', 'Tasdiqlash')}</span> <span class="spc-sum">${fmt(total)}</span>`;
    }
    // Hide save-pending button in edit mode
    const saveBtn = document.getElementById('pos-save-btn');
    if (saveBtn) saveBtn.style.display = 'none';

    // Narx rejimi tugmalarini qulflash (tahrirlash paytida o'zgartirib bo'lmaydi)
    const lockTip = _t('pos.edit_price_lock_tip', "Tahrirlash rejimida narx rejimi o'zgartirilmaydi");
    const rBtn = document.getElementById('pm-retail-btn');
    const wBtn = document.getElementById('pm-wholesale-btn');
    if (rBtn) { rBtn.disabled = true; rBtn.style.opacity = '0.5'; rBtn.title = lockTip; }
    if (wBtn) { wBtn.disabled = true; wBtn.style.opacity = '0.5'; wBtn.title = lockTip; }
  }

  function cancelEdit() {
    _editingSaleId = null;
    _editSaleNumber = '';
    const banner = document.getElementById('pos-edit-banner');
    if (banner) banner.style.display = 'none';
    _restoreNormalSellBtn();

    // Narx rejimi tugmalarini qayta yoqish
    const rBtn = document.getElementById('pm-retail-btn');
    const wBtn = document.getElementById('pm-wholesale-btn');
    if (rBtn) { rBtn.disabled = false; rBtn.style.opacity = ''; rBtn.title = ''; }
    if (wBtn) { wBtn.disabled = false; wBtn.style.opacity = ''; wBtn.title = ''; }

    clearCart();
  }

  async function confirmEditingSale() {
    if (!_commitDraft()) return;
    if (!_editingSaleId) return;
    if (!cart.length) { Toast.error(_t('pos.park_empty', "Savat bo'sh")); return; }
    if (!selectedCustomer) { Toast.error(_t('pos.select_cust_first', 'Avval mijozni tanlang!')); return; }

    const { discount, total } = calcTotals();
    let paidAmount = PAY_TYPES.reduce((sum, t) =>
      sum + (parseFloat(document.getElementById(`mix-${t}`)?.value) || 0), 0);
    const filledTypes = PAY_TYPES.filter(t =>
      (parseFloat(document.getElementById(`mix-${t}`)?.value) || 0) > 0);

    let effectiveType;
    if (payType === 'debt' || paidAmount === 0) { effectiveType = 'debt'; paidAmount = 0; }
    else if (filledTypes.length > 1) effectiveType = 'mixed';
    else if (filledTypes.length === 1) effectiveType = filledTypes[0];
    else effectiveType = payType;

    const debtAmount = effectiveType === 'debt' ? total : Math.max(0, total - paidAmount);
    const saleId = _editingSaleId;

    // Save receipt data before clearing cart
    const prevDebtSnap = parseFloat(selectedCustomer?.debt ?? selectedCustomer?.balance ?? 0) || 0;
    const localReceipt = {
      receipt_number: `#${saleId}`,
      date: new Date().toISOString(),
      cashier: DB.get('user')?.name || _t('nav.cashier_def', 'Kassir'),
      customer_name: selectedCustomer?.name || selectedCustomer?.full_name || selectedCustomer?.first_name || '',
      customer_prev_debt: prevDebtSnap,
      items: cart.map(i => ({ name: i.name, quantity: i.quantity, unit_price: i.unit_price, total: i.quantity * i.unit_price, unit: i.unit })),
      total, discount,
      paid: paidAmount, paid_amount: paidAmount,
      debt: debtAmount, debt_amount: debtAmount,
      change: Math.max(0, paidAmount - total),
      payment_type: effectiveType,
      paid_cash:    parseFloat(document.getElementById('mix-cash')?.value)     || 0,
      paid_card:    parseFloat(document.getElementById('mix-card')?.value)     || 0,
      paid_uzcard:  parseFloat(document.getElementById('mix-uzcard')?.value)   || 0,
      paid_humo:    parseFloat(document.getElementById('mix-humo')?.value)     || 0,
      paid_click:   parseFloat(document.getElementById('mix-click')?.value)    || 0,
      paid_payme:   parseFloat(document.getElementById('mix-payme')?.value)    || 0,
    };

    const sellBtn = document.getElementById('pos-sell-btn');
    if (sellBtn) { sellBtn.dataset.confirming = '1'; sellBtn.disabled = true; sellBtn.innerHTML = _t('common.saving', '⏳ Saqlanmoqda...'); }

    try {
      const _upd = {
        status:          'completed',
        payment_type:    effectiveType,
        paid_amount:     paidAmount,
        debt_amount:     debtAmount,
        discount_amount: discount,
        customer_id:     selectedCustomer.id,
        // Savatda o'zgartirilgan tovar/miqdor/narx ham serverga yuborilsin
        items: cart.map(i => {
          const isPh = _pharmacy();
          const ratio = (!isPh && i.pack_unit_id && (Number(i._ratio) || 1) > 1) ? Number(i._ratio) : 1;
          const effQty = i.quantity * ratio;
          const effPrice = ratio > 1 ? Math.round((i.unit_price / ratio) * 10000) / 10000 : i.unit_price;
          return {
            product_id:   i.product_id,
            ...(i.variant_id ? { variant_id: i.variant_id } : {}),   // o'lcham
            quantity:     effQty,
            unit_price:   effPrice,
            ...(ratio > 1 ? { price_manual: true } : {}),
            discount:     0,
            warehouse_id: i.warehouse_id || null,
            ...(isPh && i.pack_unit_id ? { unit_id: i.pack_unit_id } : {}),
            ...(i.labels && i.labels.length ? { marking_codes: i.labels } : {}),
          };
        }),
        ...(_pharmacy() ? _rxPayload(_rxItems()) : {}),
        paid_uzum:     parseFloat(document.getElementById('mix-uzum')?.value)     || 0,
        paid_cashback:   parseFloat(document.getElementById('mix-cashback')?.value) || 0,
        paid_cash:       parseFloat(document.getElementById('mix-cash')?.value)  || 0,
        paid_card:       parseFloat(document.getElementById('mix-card')?.value)  || 0,
        paid_uzcard:     parseFloat(document.getElementById('mix-uzcard')?.value) || 0,
        paid_humo:       parseFloat(document.getElementById('mix-humo')?.value)   || 0,
        paid_click:      parseFloat(document.getElementById('mix-click')?.value)  || 0,
        paid_payme:      parseFloat(document.getElementById('mix-payme')?.value)  || 0,
      };
      try {
        await API.sales.update(saleId, _upd);
      } catch (e) {
        // Server tovar qatorlarini (items) qabul qilmasa — to'lovni tasdiqlaymiz, kassirni ogohlantiramiz.
        // Dorixonada emas: rad etish sababi (retsept, muddat, quti, markirovka) chetlab o'tilmasin
        if ((e.status === 400 || e.status === 422) && !_pharmacy()) {
          const { items, ...rest } = _upd;
          await API.sales.update(saleId, rest);
          Toast.warn(_t('pos.edit_items_warn', "Server tovar/miqdor o'zgarishini qabul qilmadi, faqat to'lov tasdiqlandi"));
        } else { throw e; }
      }

      Toast.success(_t('pos.sale_confirmed', '✅ Sotuv tasdiqlandi!'));
      DB.set('_autoPendingIds', DB.get('_autoPendingIds', []).filter(x => String(x) !== String(saleId)));
      cancelEdit(); // clear cart, restore button, hide banner

      // Print or show receipt (merge localReceipt fields API might not return)
      let receipt = localReceipt;
      try {
        const api = await API.sales.receipt(saleId);
              if (!api.customer_name) api.customer_name = localReceipt.customer_name;
        if (!api.cashier && !api.cashier_name) api.cashier = localReceipt.cashier;
        if (!api.debt && !api.debt_amount) { api.debt = localReceipt.debt; api.debt_amount = localReceipt.debt_amount; }
        // Oldingi qarz — serverdagi (sotuv oldidan) qiymat, bo'lmasa localdan olamiz
        if (api.customer_prev_debt == null) api.customer_prev_debt = _srvPrevDebt(api) ?? localReceipt.customer_prev_debt;
        receipt = api;
      } catch {}

      if (printEnabled) {
        try { printReceipt(receipt); } catch {}
      } else {
        Modal.show(_t('pos.receipt_title', '🧾 Chek'), `
          <p style="margin-bottom:10px">${_t('pos.sale_confirmed_num', 'Sotuv tasdiqlandi: <strong>{num}</strong>', { num: receipt.receipt_number || '#' + saleId })}</p>
          <p style="color:var(--text2)">${_t('pos.total_colon', 'Jami:')} <strong>${fmt(receipt.total)}</strong></p>
          <p style="margin-top:6px;font-size:12px;color:var(--text2)">${_t('pos.receipt_print_ask', 'Chekni chop etasizmi?')}</p>`,
          [
            { label: _t('common.print', '🖨️ Chop etish'), cls: 'btn-teal',    fn: () => { printReceipt(receipt); Modal.close(); } },
            { label: _t('common.close', 'Yopish'),         cls: 'btn-outline', fn: Modal.close },
          ]
        );
      }

      // Go back to sales list and refresh it (status now shows Bajarilgan, pencil gone)
      App.nav('sales');
      setTimeout(() => Sales.load(), 150);

    } catch (e) {
      if (_pharmacy() && !e.network) _pharmacyReject(e, () => confirmEditingSale());
      else Toast.error(_t('common.error_prefix', 'Xato: ') + e.message);
      if (sellBtn) {
        delete sellBtn.dataset.confirming;
        sellBtn.disabled = false;
        sellBtn.innerHTML = `<span class="icon">✅</span> <span class="spc-label">${_t('pos.confirm_order', 'Tasdiqlash')}</span> <span class="spc-sum">${fmt(total)}</span>`;
      }
    }
  }

  // ── PENDING SALE (Wholesale draft) ────────────────────────────────────────
  async function savePending(auto = false) {
    if (!_commitDraft()) return false;
    if (!cart.length) return false;
    if (!selectedCustomer) {
      if (!auto) Toast.error(_t('pos.select_cust_first', 'Avval mijozni tanlang!'));
      return false;
    }

    const { discount, total } = calcTotals();
    const sellBtn = document.getElementById('pos-sell-btn');
    if (sellBtn && !auto) { sellBtn.disabled = true; sellBtn.innerHTML = _t('common.saving', '⏳ Saqlanmoqda...'); }

    try {
      const _snap = JSON.stringify(cart.map(i => [i.product_id, i.quantity, i.unit_price]));
      const savedSale = await API.sales.create({
        items: cart.map(i => {
          const isPh = _pharmacy();
          const ratio = (!isPh && i.pack_unit_id && (Number(i._ratio) || 1) > 1) ? Number(i._ratio) : 1;
          const effQty = i.quantity * ratio;
          const effPrice = ratio > 1 ? Math.round((i.unit_price / ratio) * 10000) / 10000 : i.unit_price;
          return {
            product_id: i.product_id,
            ...(i.variant_id ? { variant_id: i.variant_id } : {}),
            quantity:   effQty,
            unit_price: effPrice,
            ...(ratio > 1 ? { price_manual: true } : {}),
            discount:   0,
            ...(isPh && i.pack_unit_id ? { unit_id: i.pack_unit_id } : {}),
            ...(i.labels && i.labels.length ? { marking_codes: i.labels } : {}),
          };
        }),
        ...(_pharmacy() ? _rxPayload(_rxItems()) : {}),
        status:          'pending',
        payment_type:    null,
        paid_amount:     0,
        debt_amount:     0,
        discount_amount: discount,
        customer_id:     selectedCustomer.id,
        total_amount:    total,
        price_mode:      priceMode,
      });
      if (auto && savedSale && savedSale.id) {
        DB.set('_autoPendingIds', [...DB.get('_autoPendingIds', []), savedSale.id]);
      }
      Toast.info(_t('pos.sale_saved_pending', '💾 Sotuv saqlandi, tasdiqlash kutilmoqda'));
      // So'rov davomida savat o'zgargan bo'lsa (kassir qaytib yangi savat boshlagan) — uni tozalamaymiz
      const _now = JSON.stringify(cart.map(i => [i.product_id, i.quantity, i.unit_price]));
      if (_now === _snap) {
        clearCart();
        renderContent();
      }
      return true;
    } catch (e) {
      if (!auto) Toast.error(_t('common.error_prefix', 'Xato: ') + e.message);
      return false;
    } finally {
      if (sellBtn && !auto) {
        sellBtn.disabled = false;
        sellBtn.innerHTML = `<span class="icon">🛒</span> <span class="spc-label">${_t('pos.finish_order', 'Buyurtmani yakunlash')}</span>`;
      }
    }
  }

  // ── SELL OR SAVE — bitta tugma, kontekstga qarab ishlaydi ─────────────────
  async function sellOrSave() {
    if (!_commitDraft()) return;
    if (!cart.length) return;
    if (!selectedCustomer && _custRequired()) { Toast.error(_t('pos.select_cust_first', 'Avval mijozni tanlang!')); return; }

    // Agar qaytarish rejimida bo'lsak — return logikasini ishlatamiz
    if (_returnMode) { await submitReturnFromPOS(); return; }

    // To'lov kiritilmasa ham qarzga sotuv sifatida yakunlash (xato emas)
    // sell() funksiyasi o'zi paidAmount===0 bo'lsa effectiveType='debt' qiladi
    await sell();
  }

  function cartIsEmpty() { return cart.length === 0; }

  // ── RETURN MODE (Qaytarish rejimi) ────────────────────────────────────────
  let _returnMode = false;

  function enterReturnMode() {
    _returnMode = true;
    // Savatni tozalaymiz
    cart = [];
    _retLots = null;
    selectedCustomer = null;
    const custInput = document.getElementById('pos-cust-input');
    const custClearBtn = document.getElementById('pos-cust-clear');
    if (custInput) custInput.value = '';
    if (custClearBtn) custClearBtn.style.display = 'none';
    PAY_TYPES.forEach(t => { const el = document.getElementById(`mix-${t}`); if (el) el.value = ''; });
    renderCart();
    calcTotals();
    setPayType('cash');

    // Banner ko'rsatamiz
    let banner = document.getElementById('pos-edit-banner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'pos-edit-banner';
      banner.style.cssText = 'background:#dc2626;color:#fff;padding:8px 16px;font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:space-between;flex-shrink:0;';
      const posPage = document.getElementById('page-pos');
      if (posPage) posPage.insertBefore(banner, posPage.firstChild);
    } else {
      banner.style.background = '#dc2626';
    }
    banner.innerHTML = `<span>${_t('pos.ret_banner', "🔄 Qaytarish rejimi: tovarlarni savatga qo'shing")}</span><button onclick="POS.exitReturnMode()" style="background:rgba(255,255,255,.2);border:none;color:#fff;padding:3px 10px;border-radius:5px;cursor:pointer;font-size:12px;font-weight:700">✕ ${_t('common.cancel', 'Bekor')}</button>`;
    banner.style.display = 'flex';

    // Sell tugmasini qaytarish tugmasiga o'zgartirish
    const sellBtn = document.getElementById('pos-sell-btn');
    if (sellBtn) {
      sellBtn.style.background = '#dc2626';
      sellBtn.style.boxShadow = 'none';
      sellBtn.setAttribute('onclick', 'POS.sellOrSave()');
      sellBtn.disabled = true;
      sellBtn.innerHTML = `<span class="icon">🔄</span> <span class="spc-label">${_t('pos.do_return', 'Qaytarishni amalga oshirish')}</span>`;
    }

    // Mijoz tanlash ixtiyoriy ekanligini bildiruvchi hint
    const custInputEl = document.getElementById('pos-cust-input');
    if (custInputEl) custInputEl.placeholder = _t('pos.cust_opt_ph', 'Mijoz (ixtiyoriy)');

    Toast.info(_t('pos.ret_banner', "🔄 Qaytarish rejimi: tovarlarni savatga qo'shing"));
  }

  function exitReturnMode() {
    _returnMode = false;

    // Bannerni yashirish
    const banner = document.getElementById('pos-edit-banner');
    if (banner) banner.style.display = 'none';

    // Tugmani tiklash
    const sellBtn = document.getElementById('pos-sell-btn');
    if (sellBtn) {
      sellBtn.style.background = '';
      sellBtn.style.boxShadow = '';
      sellBtn.setAttribute('onclick', 'POS.sellOrSave()');
    }

    // Placeholder qaytarish
    const custInputEl = document.getElementById('pos-cust-input');
    if (custInputEl) custInputEl.placeholder = _t('pos.cust_ph', "Noma'lum mijoz");

    clearCart();
    Toast.info(_t('pos.ret_exited', 'Qaytarish rejimidan chiqildi'));
  }

  // Dorixona: sotuvsiz qaytarishda tovar yangi partiyaga tushadi — seriya (ixtiyoriy) va yaroqlilik muddati (majburiy)
  let _retLots = null;   // { savat qatori indeksi: { lot, exp } }
  function _openReturnLots(onOk) {
    document.getElementById('retlot-overlay')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'retlot-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9000;display:flex;align-items:center;justify-content:center;';
    const inp = 'width:100%;padding:8px 10px;border:1.5px solid #e2e8f0;border-radius:8px;font-size:14px;outline:none;';
    const prev = _retLots || {};
    const defUnit = _t('common.unit_pcs', 'dona');
    const rows = cart.map((i, k) => `
      <div style="display:grid;grid-template-columns:1.4fr 1fr 1fr;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid #f1f5f9;">
        <div style="font-size:14px;font-weight:700;color:#0f172a;">${esc(i.name)}
          <span style="display:block;font-size:12px;font-weight:600;color:#64748b;">${fmtNum(i.quantity)} ${esc(i.unit || defUnit)}${i.pack_unit_id ? ` (${fmtNum(i.quantity * i._ratio)} ${esc(i.base_unit || defUnit)})` : ''}</span></div>
        <input data-k="${k}" data-f="lot" placeholder="${esc(_t('pos.ret_lot_ph', 'Seriya (ixtiyoriy)'))}" style="${inp}" value="${esc((prev[k] || {}).lot || '')}"/>
        <input data-k="${k}" data-f="exp" type="date" title="${esc(_t('ret.exp_title', 'Yaroqlilik muddati'))}" style="${inp}" value="${esc((prev[k] || {}).exp || '')}"/>
      </div>`).join('');
    overlay.innerHTML = `
      <div style="background:#fff;border-radius:16px;padding:22px 24px;width:640px;max-height:85vh;display:flex;flex-direction:column;box-shadow:0 24px 60px rgba(0,0,0,.25);">
        <div style="font-size:18px;font-weight:900;color:#0f172a;">${_t('pos.ret_lot_hdr', 'Qaytarilayotgan dori partiyasi')}</div>
        <div style="font-size:13px;color:#64748b;margin:2px 0 10px;">${_t('pos.ret_lot_sub', 'Qadoqdagi seriya va yaroqlilik muddatini kiriting (muddat majburiy)')}</div>
        <div style="overflow-y:auto;flex:1;">${rows}</div>
        <div id="retlot-error" style="color:#b91c1c;font-size:13px;font-weight:700;min-height:18px;margin-top:8px;"></div>
        <div style="display:flex;gap:10px;margin-top:6px;">
          <button type="button" class="rl-cancel" style="flex:1;padding:12px;border-radius:8px;border:1.5px solid #e2e8f0;background:#fff;font-size:14px;font-weight:700;color:#475569;cursor:pointer;">${_t('common.cancel', 'Bekor')}</button>
          <button type="button" class="rl-ok" style="flex:2;padding:12px;border-radius:8px;border:none;background:#dc2626;color:#fff;font-size:14px;font-weight:800;cursor:pointer;">${_t('pos.ret_lot_btn', 'Qaytarish')}</button>
        </div>
      </div>`;
    const close = () => { overlay.remove(); setTimeout(() => focusScan(), 50); };
    overlay.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    overlay.addEventListener('click', e => {
      if (e.target.closest('.rl-cancel')) { close(); return; }
      if (!e.target.closest('.rl-ok')) return;
      const lots = {};
      overlay.querySelectorAll('[data-k]').forEach(el => {
        const k = el.dataset.k;
        lots[k] = { ...(lots[k] || {}), [el.dataset.f]: el.value.trim() };
      });
      const miss = cart.findIndex((_, k) => !(lots[k] && lots[k].exp));
      if (miss !== -1) { overlay.querySelector('#retlot-error').textContent = _t('pos.ret_lot_need_exp', '{name}: yaroqlilik muddatini kiriting', { name: cart[miss].name }); return; }
      const past = cart.findIndex((_, k) => lots[k].exp < _todayIso());
      if (past !== -1) { overlay.querySelector('#retlot-error').textContent = _t('pos.ret_lot_expired', "{name}: muddati o'tgan dori qaytarib olinmaydi", { name: cart[past].name }); return; }
      _retLots = lots;
      close();
      onOk && onOk();
    });
    document.body.appendChild(overlay);
    setTimeout(() => overlay.querySelector('input')?.focus(), 50);
  }

  async function submitReturnFromPOS() {
    if (!cart.length) { Toast.error(_t('pos.ret_empty', "Savat bo'sh. Qaytariladigan tovarlarni qo'shing")); return; }
    if (_pharmacy() && !_retLots) { _openReturnLots(() => submitReturnFromPOS()); return; }

    const reason = '';
    const _d = new Date();
    const _autoLot = `RET-${_d.getFullYear()}${String(_d.getMonth() + 1).padStart(2, '0')}${String(_d.getDate()).padStart(2, '0')}`;
    const body = {
      customer_id: selectedCustomer ? selectedCustomer.id : null,
      reason,
      // Qaytarishda server birlik qabul qilmaydi — quti/blister qatori asosiy birlikka (dona) o'tkaziladi
      items: cart.map((i, k) => ({
        product_id: i.product_id,
        ...(i.variant_id ? { variant_id: i.variant_id } : {}),   // o'lcham qoldig'iga qaytadi
        quantity:   i.quantity * (i._ratio || 1),
        unit_price: i._ratio ? i.unit_price / i._ratio : i.unit_price,
        // Dorixona: yangi partiya seriyasi va muddati; qaytayotgan markirovka kodlari
        ...(_pharmacy() && _retLots && _retLots[k] ? { lot_number: _retLots[k].lot || _autoLot, expiry_date: _retLots[k].exp } : {}),
        ...(_pharmacy() && i.labels && i.labels.length ? { marking_codes: i.labels } : {}),
      })),
    };

    const sellBtn = document.getElementById('pos-sell-btn');
    if (sellBtn) { sellBtn.disabled = true; sellBtn.innerHTML = _t('common.saving', '⏳ Saqlanmoqda...'); }

    try {
      await API.sales.return(body);

      // Fiskal qaytarish cheki (Hippo yoqilgan bo'lsa)
      if (typeof Fiscal !== 'undefined' && Fiscal.isEnabled()) {
        const _refundSum = cart.reduce((s, i) => s + Math.round(i.unit_price * i.quantity), 0);
        Fiscal.fiscalizeRefund({ paid_cash: _refundSum, paid_card: 0 }, cart.map(i => ({ ...i })))
          .then(r => {
            if (r && r.success) Toast.success(_t('ret.fiscal_ok', '🧾 Qaytarish fiskalizatsiya qilindi'));
            else if (r && r.reason === 'no_original_fiscal') Toast.warn(_t('ret.fiscal_no_orig', "Fiskal qaytarish uchun asl chek kerak: qaytarishni Sotuvlar tarixidan qiling"));
            else if (r && !r.skipped) Toast.warn(_t('ret.fiscal_warn', '⚠️ Qaytarish fiskalizatsiyasi: {err}', { err: r.error || _t('status.pending', 'kutilmoqda') }));
          }).catch(() => {});
      }

      // Qaytarilgan tovarlar omborda qaytarilsin
      cart.forEach(item => {
        const p = _prodById(item.product_id);
        if (p) p.stock += item.quantity * (item._ratio || 1);
      });
      await DB.idbPutMany('products', allProducts);
      if (typeof Sync !== 'undefined' && Sync.refreshStock) Sync.refreshStock().catch(() => {});

      // Qaytarish chekini yasash (exitReturnMode cart ni tozalaydi, shuning uchun OLDIN yasaymiz)
      const _now = new Date();
      const _pad = n => String(n).padStart(2,'0');
      const _retTotal = cart.reduce((s, i) => s + Math.round(i.unit_price * i.quantity), 0);
      const _retReceipt = {
        receipt_number: `RET-${_now.getFullYear()}${_pad(_now.getMonth()+1)}${_pad(_now.getDate())}${_pad(_now.getHours())}${_pad(_now.getMinutes())}`,
        date:           _now.toISOString(),
        cashier:        DB.get('user')?.name || _t('nav.cashier_def', 'Kassir'),
        customer_name:  selectedCustomer?.name || selectedCustomer?.full_name || '',
        items: cart.map(i => ({ name: i.name, quantity: i.quantity, unit_price: i.unit_price, total: Math.round(i.unit_price * i.quantity), unit: i.unit })),
        total: _retTotal, discount: 0,
        paid: 0, paid_amount: 0,
        payment_type: 'return',
      };

      Toast.success(_t('pos.ret_done', '✅ Qaytarish amalga oshirildi!'));
      exitReturnMode();

      // Chek chiqarish
      const _tmpl  = DB.get('receiptTemplate', {});
      const _width = DB.get('printerWidth', '76mm');
      const _pName = DB.get('printerName', '') || undefined;
      const _html  = buildReceiptHtml(_retReceipt, _tmpl, _width, true);

      function _doPrint() {
        if (window.electron) {
          window.electron.print.receipt(_html, _width, _pName).then(res => {
            if (res && !res.success) Toast.error(_t('pos.receipt_err', 'Chek chiqarilmadi: {err}', { err: res.failureReason || res.error || _t('pos.printer_err', 'Printer xatosi') }));
          }).catch(() => {});
        } else {
          const px = _width === '58mm' ? 250 : _width === '80mm' ? 360 : 330;
          const w = window.open('', '_blank', `width=${px},height=9999,menubar=no,toolbar=no,scrollbars=no`);
          if (!w) { Toast.error(_t('common.popup_blocked', 'Pop-up bloklangan')); return; }
          w.document.open(); w.document.write(_html); w.document.close();
          w.onload = () => { w.focus(); w.print(); };
        }
      }

      if (printEnabled) {
        try { _doPrint(); } catch {}
      } else {
        Modal.show(_t('pos.ret_modal_title', '🔄 Qaytarish cheki'), `
          <p style="margin-bottom:10px;font-weight:600">${_t('pos.ret_modal_ok', 'Qaytarish muvaffaqiyatli amalga oshirildi')}</p>
          <p style="color:var(--text2)">${_t('pos.total_colon', 'Jami:')} <strong>${fmt(_retTotal)}</strong></p>
          <p style="margin-top:6px;font-size:12px;color:var(--text2)">${_t('pos.receipt_print_ask', 'Chekni chop etasizmi?')}</p>`,
          [
            { label: _t('common.print', '🖨️ Chop etish'), cls: 'btn-teal',    fn: () => { _doPrint(); Modal.close(); } },
            { label: _t('common.close', 'Yopish'),         cls: 'btn-outline', fn: Modal.close },
          ]
        );
      }

      // Qaytarish sahifasiga o'tamiz
      if (typeof App !== 'undefined') {
        App.nav('returns');
        setTimeout(() => { if (typeof Returns !== 'undefined') Returns.load(); }, 300);
      }
    } catch (e) {
      _retLots = null;   // keyingi urinishda seriya/muddat qayta so'raladi
      if (_pharmacy() && !e.network) _pharmacyReject(e, () => submitReturnFromPOS());
      else Toast.error(_t('common.error_prefix', 'Xato: ') + e.message);
      if (sellBtn) {
        sellBtn.disabled = false;
        sellBtn.innerHTML = `<span class="icon">🔄</span> <span class="spc-label">${_t('pos.do_return', 'Qaytarishni amalga oshirish')}</span>`;
      }
    }
  }

  function refreshLang() {
    renderContent();
    renderCart();
    calcTotals();
    _renderParkSlots();
    _restoreCustomerUI();
    const pluWin = document.getElementById('plu-overlay');
    if (pluWin) openPluModal();
    const banner = document.getElementById('pos-edit-banner');
    const custInputEl = document.getElementById('pos-cust-input');
    if (_returnMode) {
      if (banner) banner.innerHTML = `<span>${_t('pos.ret_banner', "🔄 Qaytarish rejimi: tovarlarni savatga qo'shing")}</span><button onclick="POS.exitReturnMode()" style="background:rgba(255,255,255,.2);border:none;color:#fff;padding:3px 10px;border-radius:5px;cursor:pointer;font-size:12px;font-weight:700">✕ ${_t('common.cancel', 'Bekor')}</button>`;
      if (custInputEl) custInputEl.placeholder = _t('pos.cust_opt_ph', 'Mijoz (ixtiyoriy)');
    } else if (_editingSaleId) {
      if (banner) banner.innerHTML = `<span>${_t('pos.edit_banner', '✏️ Tahrirlash rejimi: {num}', { num: _editSaleNumber || ('#' + _editingSaleId) })}</span><button onclick="POS.cancelEdit()" style="background:rgba(255,255,255,.2);border:none;color:#fff;padding:3px 10px;border-radius:5px;cursor:pointer;font-size:12px;font-weight:700">✕ ${_t('common.cancel', 'Bekor')}</button>`;
      const lockTip = _t('pos.edit_price_lock_tip', "Tahrirlash rejimida narx rejimi o'zgartirilmaydi");
      const rBtn = document.getElementById('pm-retail-btn');
      const wBtn = document.getElementById('pm-wholesale-btn');
      if (rBtn && rBtn.disabled) rBtn.title = lockTip;
      if (wBtn && wBtn.disabled) wBtn.title = lockTip;
    } else {
      if (custInputEl) custInputEl.placeholder = _t('pos.cust_ph', "Noma'lum mijoz");
    }
  }

  return {
    init, addToCart, changeQty, removeItem, editItemPrice, setItemPrice,
    editItemQty, setItemQty, previewLine, editItemTotal, setItemTotal, clearCart,
    onSearchInput, clearSearch, searchKey, filterCat,
    setPayType, fillRemaining, toggleMorePay, togglePrint,
    printReceipt, buildReceiptHtml,
    qaOnInput, qaOnKey, qaClear, qaSelect, qaSelectObj,
    openSearchModal, closeSearchModal, qaWeightChanged, qaSumChanged, qaAddKey, qaAddToCart, qaSetUnit,
    custOnInput, custOnFocus, custHideDrop, custKeyDown, custSelect, custClear, selectCustomer, custMatchRank,
    openAddCustomerModal,
    setPriceMode, applyPriceModeVisibility,
    parkCart, restoreCart,
    loadFromDB, sell, sellOrSave, savePending, cartIsEmpty, calcTotals, handleScan, parseMarkings, showMarks, removeMark, getCart: () => cart, focusScan, renderContent, renderCart,
    loadPendingSale, cancelEdit, confirmEditingSale,
    enterReturnMode, exitReturnMode, submitReturnFromPOS,
    openAddProductModal, pfGenBarcode, pfBarcodeInput, pfAddRow, pfRemoveRow, pfToggleBoxCalc, pfBoxCalcInput,
    changeWarehouse, cycleWarehouse,
    openKgDialog, openCartWeightModal, openPluModal, setBottomTab, toggleBottomPanel,
    switchUnit, openAnalogs,   // dorixona: savatda birlik almashtirish, analoglar
    openRx: () => _openRxModal('', null),   // dorixona: retsept ma'lumoti (ixtiyoriy)
    _genBarcodePublic: _genEAN13,
    _genCardPublic: () => '8888 ' + Math.floor(1000+Math.random()*9000) + ' ' + Math.floor(1000+Math.random()*9000) + ' ' + Math.floor(1000+Math.random()*9000),
    _restoreCustomerUI,
    refreshLang,
  };
})();
