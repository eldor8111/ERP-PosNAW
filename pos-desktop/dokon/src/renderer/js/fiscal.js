// ── Fiscal Module (Smena & Hippo Communicator boshqaruvi) ─────────────────
const Fiscal = (() => {

  // ── Ichki holat ──────────────────────────────────────────────────────────
  let _factoryId   = null;  // Joriy FactoryID (DB dan yuklanadi)
  // Fiskal smena holati faqat DB ('hippo_shift_open') da saqlanadi — Settings bilan bir xil manba
  let _pendingTimer = null;
  let _hippoOnline = false; // Hippo Communicator ishlayaptimi

  // ── Ichki yordamchilar ───────────────────────────────────────────────────
  function _db()  { return typeof DB !== 'undefined' ? DB : null; }
  function _get(k, d) { return _db()?.get(k, d) ?? d; }
  function _set(k, v) { _db()?.set(k, v); }

  // window.hippo mavjudligini tekshirish
  function _hippo() { return window.hippo || null; }

  // IPC javobini tekshirish ({ ok, data, error })
  function _unwrap(res, fallback) {
    if (!res || !res.ok) return fallback;
    return res.data ?? fallback;
  }

  // ── Holat yuklash ─────────────────────────────────────────────────────────
  async function init() {
    _factoryId = _get('hippo_factory_id', null);
    // Hippo mavjudligini tekshiramiz (fon rejimida, xatolik muhim emas)
    checkOnline().catch(() => {});
    // Fiskalizatsiya bo'lmagan (422 / timeout) cheklarni har 5 daqiqada qayta sinxronlaymiz
    if (!_pendingTimer) _pendingTimer = setInterval(() => { retryPending().catch(() => {}); }, 5 * 60 * 1000);
  }

  function _isShiftOpen() { return !!_get('hippo_shift_open', false); }
  function _pendingCount() { return _get('fiscal_pending_count', 0) || 0; }
  function _notePending() { _set('fiscal_pending_count', _pendingCount() + 1); }
  function _looksShiftError(m) { return /smena|shift|z-?report|смен/i.test(String(m || '')); }
  function _looksAlreadyOpen(m) { return /already|allaqachon|ochiq|открыт|opened/i.test(String(m || '')); }
  // Kasr miqdorni (kg, litr) yo'qotmaymiz: 3 xonagacha aniqlik
  function _qty(v) { const q = Number(v); return q > 0 ? Math.round(q * 1000) / 1000 : 1; }

  // Hippo Communicator ishlab turganini tekshiradi
  async function checkOnline() {
    if (!_hippo()) { _hippoOnline = false; return false; }
    const res = await _hippo().health();
    _hippoOnline = res?.ok && res?.data?.status === 'ok';
    return _hippoOnline;
  }

  // ── FactoryID ─────────────────────────────────────────────────────────────
  // Fiskal qurilmadan FactoryID ni oladi va saqlaydi
  async function refreshFactoryId() {
    if (!_hippo()) return null;
    const res = await _hippo().getFactoryId();
    const id  = _unwrap(res, null);
    if (id) {
      _factoryId = id;
      _set('hippo_factory_id', id);
    }
    return id;
  }

  function getFactoryId() {
    return _factoryId || _get('hippo_factory_id', null);
  }

  // ── Fiskalizatsiya ────────────────────────────────────────────────────────
  /**
   * Sotuvdan keyin fiskalizatsiya qiladi.
   * - FactoryID yo'q bo'lsa, qurilmadan olib ko'radi.
   * - Smena yopiq bo'lsa, avtomatik ochadi.
   * - Hippo o'chiq bo'lsa — jimgina o'tkazib yuboradi.
   *
   * @param {object} saleData   - POS dan kelgan sotuv ma'lumotlari
   * @param {Array}  cartItems  - Savat elementlari (name, unit_price, quantity, ...)
   * @returns {{ success, fiscal_sign, qr_code_url, pending, skipped, error }}
   */

  // O'lchov birlik matnini OKEI raqamiga aylantirish (Hippo package_code uchun)
  const _OKEI = {
    'dona': '796', 'штук': '796', 'шт': '796', 'pcs': '796', 'piece': '796', 'штука': '796',
    'kg': '166', 'кг': '166', 'kilogram': '166', 'кг.': '166',
    'g': '163', 'gr': '163', 'gram': '163', 'gramm': '163', 'г': '163', 'грамм': '163',
    'litr': '112', 'l': '112', 'liter': '112', 'литр': '112', 'л': '112',
    'ml': '111', 'millilitr': '111', 'мл': '111',
    'metr': '55',  'm': '55',  'метр': '55', 'м': '55',
    'sm': '18',  'santimetr': '18',  'см': '18',
    'juft': '715', 'pair': '715', 'пара': '715',
    'quti': '778', 'box': '778', 'коробка': '778', 'кор': '778',
    'xalta': '557', 'packet': '557', 'пакет': '557',
    'sumka': '246',
  };
  function _resolvePackageCode(item) {
    if (item.package_code) return String(item.package_code);
    const unit = (item.unit || '').toLowerCase().trim().replace('.', '');
    return _OKEI[unit] || '796'; // default: dona = 796
  }

  async function fiscalizeSale(saleData, cartItems) {
    const enabled = _get('hippo_enabled', false);
    if (!enabled)  return { skipped: true, reason: 'disabled' };
    if (!_hippo()) return { skipped: true, reason: 'no_electron' };

    // ── Step 1: Har safar yangi FactoryID ni qurilmadan olamiz (yangi qurilma ulangan bo'lishi mumkin)
    let factoryId = await refreshFactoryId();
    if (!factoryId) factoryId = getFactoryId(); // Fallback

    if (!factoryId) {
      if (typeof Toast !== 'undefined') Toast.error('Fiskal qurilma (Factory ID) topilmadi.');
      return { skipped: true, reason: 'no_factory_id' };
    }

    // ── Step 2: Smena ochiqligini tekshiramiz, yopiq bo'lsa avtomatik ochamiz
    if (!_isShiftOpen()) {
      if (typeof Toast !== 'undefined') Toast.info('⏳ Fiskal smena ochilmoqda...');
      const shiftOpened = await openShift();
      if (!shiftOpened) {
        // Smena ochilmadi — lekin sotuvni to'xtatmaymiz (skipped)
        return { skipped: true, reason: 'shift_open_failed' };
      }
    }

    // ── Step 3: Chekni ro'yxatdan o'tkazamiz
    const receipt = {
      receivedCash:  Math.round(saleData.paid_cash || 0),
      received_card: Math.round((saleData.paid_card || 0) + (saleData.paid_uzcard || 0) +
                                (saleData.paid_humo || 0) + (saleData.paid_click || 0) +
                                (saleData.paid_payme || 0) + (saleData.paid_uzum || 0)),
      discount:      Math.round(saleData.discount_amount || 0),
      type:          0,  // Sale
      operation:     0,  // Sale
    };

    const items = cartItems.map(i => ({
      name:         i.name         || '',
      barcode:      i.barcode      || '',
      spic:         i.spic         || '',         // MXIK/IKPU kodi — mxik_code dan keladi
      package_code: _resolvePackageCode(i),          // O'lchov birlik OKEI kodi
      quantity:     _qty(i.quantity),
      price:        Math.round(i.unit_price || 0),
      discount:     Math.round(i.discount  || 0),
      vat_percent:  i.vat_percent !== null && i.vat_percent !== undefined
                      ? i.vat_percent
                      : _get('hippo_vat_percent', 12),
      labels:       Array.isArray(i.labels) ? i.labels : [],
    }));

    try {
      console.log('[FISCAL] items to Hippo:', JSON.stringify(items, null, 2));
      let res = await _hippo().fiscalize(factoryId, receipt, items);

      // Smena yopilgan/muddati tugagan bo'lsa (masalan 24 soat) — qayta ochib, bir marta urinamiz
      if (!res?.ok && _looksShiftError(res?.error)) {
        _set('hippo_shift_open', false);
        if (await openShift()) res = await _hippo().fiscalize(factoryId, receipt, items);
      }

      const data = res?.data || {};
      const httpStatus = data._httpStatus;

      if (!res?.ok) {
        // Vaqt tugagan bo'lsa natija noma'lum (Hippo chekni ro'yxatdan o'tkazgan bo'lishi mumkin) — sinxronlash aniqlaydi
        if (/vaqti tugadi|timeout/i.test(String(res?.error || ''))) {
          _notePending();
          return { success: false, pending: true, error: 'Hippo javob bermadi — chek keyinroq sinxronlanadi' };
        }
        return { success: false, error: res?.error || 'Hippo xatosi' };
      }

      if (httpStatus === 200) {
        // Muvaffaqiyatli fiskalizatsiya
        return {
          success:                 true,
          fiscal_sign:             data.fiscal_sign              || '',
          qr_code_url:             data.qr_code_url              || '',
          receipt_seq:             data.receipt_seq              || 0,
          transaction_id:          data.transaction_id           || 0,
          receipt_pdf_base64:      data.receipt_pdf_base64_content || '', // Hippo tomonidan yaratilgan PDF
        };
      }

      if (httpStatus === 422) {
        // Chek saqlandi, fiskalizatsiya bo'lmadi — retry kerak
        _notePending();
        return {
          success: false,
          pending: true,
          error:   data.fiscal_error || 'Fiskalizatsiya amalga oshmadi',
          transaction_id: data.transaction_id || 0,
        };
      }

      return { success: false, error: 'Noma\'lum holat' };
    } catch (e) {
      return { success: false, error: e.message || 'Hippo: ulanish xatosi' };
    }
  }

  /**
   * Qaytarishni fiskalizatsiya qiladi (operation=1, Refund).
   */
  async function fiscalizeRefund(refundData, items) {
    const enabled   = _get('hippo_enabled', false);
    let factoryId = await refreshFactoryId();
    if (!factoryId) factoryId = getFactoryId();

    if (!enabled || !factoryId || !_hippo()) return { skipped: true };

    const receipt = {
      receivedCash:  Math.round(refundData.paid_cash  || 0),
      received_card: Math.round(refundData.paid_card  || 0),
      discount:      0,
      type:          0,
      operation:     1,  // Refund
    };

    const fItems = items.map(i => ({
      name:        i.name        || '',
      barcode:     i.barcode     || '',
      spic:        i.spic        || '',
      package_code: i.package_code || '',
      quantity:    _qty(i.quantity),
      price:       Math.round(i.unit_price || 0),
      discount:    0,
      vat_percent: i.vat_percent ?? _get('hippo_vat_percent', 12),
      labels:      [],
    }));

    try {
      const res  = await _hippo().fiscalize(factoryId, receipt, fItems);
      const data = res?.data || {};
      if (!res?.ok) return { success: false, error: res?.error };
      if (data._httpStatus === 200) return { success: true, fiscal_sign: data.fiscal_sign };
      if (data._httpStatus === 422) return { success: false, pending: true };
      return { success: false };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  // ── Smena boshqaruvi ─────────────────────────────────────────────────────
  async function openShift() {
    let factoryId = await refreshFactoryId();
    if (!factoryId) factoryId = getFactoryId();
    if (!factoryId) {
      if (typeof Toast !== 'undefined') Toast.error('Fiskal qurilma topilmadi. Hippo Communicator ishlab turganini tekshiring.');
      return false;
    }
    const res = await _hippo().openShift(factoryId);
    if (res?.ok) {
      _set('hippo_shift_open', true);
      if (typeof Toast !== 'undefined') Toast.success('✅ Smena ochildi');
      return true;
    } else if (_looksAlreadyOpen(res?.error)) {
      _set('hippo_shift_open', true); // Hippo da smena allaqachon ochiq
      return true;
    } else {
      if (typeof Toast !== 'undefined') Toast.error('Smena ochishda xato: ' + (res?.error || ''));
      return false;
    }
  }

  async function closeShift() {
    let factoryId = await refreshFactoryId();
    if (!factoryId) factoryId = getFactoryId();
    if (!factoryId) { if (typeof Toast !== 'undefined') Toast.error('FactoryID topilmadi'); return false; }

    const res = await _hippo().closeShift(factoryId);
    if (res?.ok) {
      _set('hippo_shift_open', false);
      if (typeof Toast !== 'undefined') Toast.success('✅ Smena yopildi');
      return true;
    } else {
      if (typeof Toast !== 'undefined') Toast.error('Smena yopishda xato: ' + (res?.error || ''));
      return false;
    }
  }

  // Fiskalizatsiya bo'lmagan cheklarni sinxronlash
  async function syncPending(count = 50) {
    let factoryId = await refreshFactoryId();
    if (!factoryId) factoryId = getFactoryId();
    if (!factoryId || !_hippo()) return null;
    const res = await _hippo().syncReceipts(factoryId, count);
    return _unwrap(res, null);
  }

  // Kutilayotgan (fiskalizatsiya bo'lmagan) cheklarni Hippo orqali qayta yuborish
  async function retryPending() {
    if (!_get('hippo_enabled', false) || !_hippo() || _pendingCount() <= 0) return null;
    const d = await syncPending(50);
    if (d && typeof d.fails_count === 'number') _set('fiscal_pending_count', d.fails_count);
    return d;
  }

  // ── Public API ─────────────────────────────────────────────────────────────
  return {
    init,
    checkOnline,
    refreshFactoryId,
    getFactoryId,
    fiscalizeSale,
    fiscalizeRefund,
    openShift,
    closeShift,
    syncPending,
    retryPending,
    pendingCount: _pendingCount,
    isEnabled:   () => _get('hippo_enabled', false),
    isOnline:    () => _hippoOnline,
    isShiftOpen: _isShiftOpen,
  };
})();
