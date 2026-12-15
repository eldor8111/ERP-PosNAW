// ── Hippo Universal Communicator: fastSale / refund so'rovini tuzish (sof funksiyalar) ──────────
// Qo'llanma qoidalari:
//  1) pul — TIYINDA butun son (so'm x 100);       2) amount — minglik ulushda (1 dona = 1000);
//  3) items[].price — qatorning JAMI summasi (narx x miqdor), discount ham qator uchun jami;
//  4) vat = round(max(0, price - discount) * p / (100 + p));
//  5) receivedCash + receivedCard === SUM(price - discount - other); karta/Click/Payme/Uzum -> receivedCard,
//     qaytim ayirilgan sof summa; umumiy chegirma qatorlarga proporsional taqsimlanadi (oxirgisi qoldiq);
//  6) markirovkali tovarning HAR BIR donasi alohida item (amount 1000, label);
//  7) packageCode bo'lmasa (yoki standart "796") — getICPCPackage dan chakana o'ram kodi; bo'sh barcode -> "0".
(function (root) {
  const tiyin = (v) => Math.round((Number(v) || 0) * 100);

  function vatOf(price, discount, percent) {
    const p = Number(percent) || 0;
    if (!p) return 0;
    return Math.round(Math.max(0, price - discount) * p / (100 + p));
  }

  // Ulgurji o'ramlar (paket tanlashda chakana dona afzal)
  const WHOLESALE = /(паллет|палет|блок|короб|ящик|упаковк|pallet|blok|quti|yashik|karobka|qadoq)/i;

  /** getICPCPackage javobidan chakana o'ram kodi. */
  function pickRetailPackage(packages) {
    const list = (Array.isArray(packages) ? packages : []).filter((p) => p && p.code != null);
    if (!list.length) return null;
    // asosiy birlik (dona) — kassa miqdorni donada yuboradi; "10 dona (tabletka)" kabi qadoq olinmasin
    const unit = list.find((p) => String(p.isUnitPackage) === '1');
    if (unit) return String(unit.code);
    const retail = list.find((p) => !WHOLESALE.test(String(p.nameLat || p.name || p.nameRu || '')));
    return String((retail || list[0]).code);
  }

  /** O'ram kodini serverdan olish kerakmi (yo'q yoki umumiy OKEI "796"). */
  function needsPackageLookup(code) {
    const c = String(code == null ? '' : code).trim();
    return !c || c === '796' || c === '0';
  }

  /**
   * Savat -> items[] (tiyinda). cart: [{ name, unit_price, quantity, _ratio, discount, barcode, spic, package_code,
   * pack_code (to'liq quti qadoq kodi, dorixona), vat_percent, labels }]. opts: { vatDefault, cartDiscount (so'm), packageFor(classCode, item) -> kod }.
   * Qaytaradi { items, errors } — errors: MXIK kodi yo'q tovarlar nomi.
   */
  function buildItems(cart, opts = {}) {
    const vatDefault = opts.vatDefault == null ? 12 : Number(opts.vatDefault);
    const packageFor = opts.packageFor || ((cls, item) => String(item.package_code || ''));
    const items = [];
    const errors = [];
    for (const it of cart || []) {
      const classCode = String(it.spic || it.mxik_code || '').trim();
      if (!classCode) { errors.push(it.name || 'Tovar'); continue; }
      const ratio = Number(it._ratio) || 1;
      const baseQty = (Number(it.quantity) || 0) * ratio;
      if (baseQty <= 0) continue;
      const lineTotal = tiyin((Number(it.unit_price) || 0) * (Number(it.quantity) || 0));
      const lineDisc = Math.min(lineTotal, tiyin(it.discount || 0));
      const vatPercent = it.vat_percent == null || it.vat_percent === '' ? vatDefault : Number(it.vat_percent);
      const common = {
        name: String(it.name || 'Tovar'),
        barcode: String(it.barcode || '').trim() || '0',
        classCode,
        packageCode: String(packageFor(classCode, it) || it.package_code || ''),
        vatPercent,
        other: 0,
        ownerType: 0,
      };
      const labels = (Array.isArray(it.labels) ? it.labels : []).map((l) => String(l || '').trim()).filter(Boolean);
      const marked = Math.min(labels.length, Math.floor(baseQty + 1e-9));
      const packs = Number(it.quantity) || 0;
      const packMarked = it.pack_code && ratio > 1 ? Math.min(labels.length, Math.floor(packs + 1e-9)) : 0;
      const parts = [];
      if (packMarked > 0) {
        // dorixona: markirovka kodi qutida — har bir kod = 1 quti, qadoq kodi bilan alohida qator (amount 1000);
        // kodi skanerlanmagan qutilar donada (asosiy o'ram kodi bilan)
        const packPrice = Math.round(lineTotal / packs);
        for (let k = 0; k < packMarked; k++) {
          parts.push({ amount: 1000, price: packPrice, label: labels[k], packageCode: String(it.pack_code) });
        }
        const restQty = (packs - packMarked) * ratio;
        if (restQty > 1e-9) parts.push({ amount: Math.round(restQty * 1000), price: 0 });
        const used = parts.slice(0, -1).reduce((s, p) => s + p.price, 0);
        parts[parts.length - 1].price = lineTotal - used;
      } else if (marked > 0) {
        // har bir markirovkali dona — alohida qator; summalar tiyinigacha jamiga teng bo'lishi uchun oxirgisi qoldiq
        const unitPrice = Math.round(lineTotal / baseQty);
        const restQty = baseQty - marked;
        for (let k = 0; k < marked; k++) parts.push({ amount: 1000, price: unitPrice, label: labels[k] });
        if (restQty > 1e-9) parts.push({ amount: Math.round(restQty * 1000), price: 0 });
        const used = parts.slice(0, -1).reduce((s, p) => s + p.price, 0);
        parts[parts.length - 1].price = lineTotal - used;
      } else {
        parts.push({ amount: Math.round(baseQty * 1000), price: lineTotal });
      }
      // qator chegirmasi qismlarga proporsional
      _spread(parts, lineDisc);
      for (const p of parts) items.push({ ...common, ...p });
    }
    // umumiy (chek) chegirmasi — qatorlarga proporsional, oxirgisi qoldiq
    const cartDisc = tiyin(opts.cartDiscount || 0);
    if (cartDisc > 0 && items.length) {
      const extra = items.map((x) => ({ price: x.price - (x.discount || 0) }));
      _spread(extra, cartDisc);
      items.forEach((x, i) => { x.discount = (x.discount || 0) + extra[i].discount; });
    }
    for (const x of items) {
      x.discount = Math.max(0, Math.min(x.price, x.discount || 0));
      x.vat = vatOf(x.price, x.discount, x.vatPercent);
      if (!x.label) delete x.label;
    }
    return { items, errors };
  }

  /** `total` (tiyin) ni qismlar narxiga proporsional taqsimlab `discount` ga yozadi; oxirgisi qoldiqni oladi. */
  function _spread(parts, total) {
    const base = parts.reduce((s, p) => s + Math.max(0, p.price), 0);
    let left = Math.min(total, base);
    parts.forEach((p, i) => {
      if (i === parts.length - 1) { p.discount = left; return; }
      const d = base > 0 ? Math.min(left, Math.round(total * Math.max(0, p.price) / base)) : 0;
      p.discount = d;
      left -= d;
    });
  }

  const netOf = (items) => items.reduce((s, x) => s + x.price - (x.discount || 0) - (x.other || 0), 0);

  /**
   * To'liq fastSale tanasi. sale: { cart, cardPaid (so'm, qaytimsiz), discount (so'm), company: {name, inn, address},
   * staffName, printerSize, vatDefault, packageFor }. receivedCash = jami - karta (tenglik tiyinigacha).
   */
  function buildSale(sale) {
    const { items, errors } = buildItems(sale.cart, {
      vatDefault: sale.vatDefault, cartDiscount: sale.discount, packageFor: sale.packageFor,
    });
    const net = netOf(items);
    const card = Math.max(0, Math.min(net, tiyin(sale.cardPaid || 0)));
    const cash = net - card;
    const c = sale.company || {};
    const body = {
      companyName: String(c.name || ''),
      companyINN: String(c.inn || ''),
      companyAddress: String(c.address || ''),
      staffName: String(sale.staffName || ''),
      printerSize: Number(sale.printerSize) === 58 ? 58 : 80,
      params: { items, receivedCash: cash, receivedCard: card },
      extraInfo: card > 0 ? { cardType: 2 } : {},
    };
    return { body, errors, net };
  }

  /** OFD QR havolasidan qaytarish uchun asl chek: ?t=terminal&r=seq&c=YYYYMMDDHHmmss&s=fiskal_belgi */
  function refundInfoFromQr(url) {
    if (!url) return null;
    let q;
    try { q = new URL(String(url)).searchParams; } catch { return null; }
    const info = { terminalId: q.get('t'), receiptSeq: q.get('r'), dateTime: q.get('c'), fiscalSign: q.get('s') };
    return info.terminalId && info.receiptSeq && info.dateTime && info.fiscalSign ? info : null;
  }

  /** "20261201195500" -> "2026-12-01 19:55:00" (boshqa ko'rinish o'zgarmaydi). */
  function fmtDateTime(v) {
    const s = String(v || '');
    return /^\d{14}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)} ${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}` : s;
  }

  /** Servis javobi: { error:false, message:{...} } yoki eski { info:{...} } — yagona ko'rinish. */
  function parseResult(json) {
    if (!json || json.error) {
      const m = json && (typeof json.message === 'string' ? json.message : JSON.stringify(json.message || ''));
      return { ok: false, error: m || 'Hippo xatosi' };
    }
    const info = (json.message && typeof json.message === 'object' ? json.message : null) || json.info || {};
    return {
      ok: true,
      terminal_id: info.terminalId || '',
      receipt_seq: info.receiptSeq != null ? String(info.receiptSeq) : '',
      date_time: fmtDateTime(info.dateTime),
      fiscal_sign: info.fiscalSign || '',
      qr_code_url: info.qrCodeUrl || info.qrCodeURL || '',
    };
  }

  const isZNotOpen = (msg) => /ZREPORT_IS_NOT_OPEN|Z ?отч[её]т не открыт/i.test(String(msg || ''));
  const isZAlreadyOpen = (msg) => /ZREPORT_IS_ALREADY_OPEN|already/i.test(String(msg || ''));

  const api = {
    tiyin, vatOf, pickRetailPackage, needsPackageLookup, buildItems, buildSale, netOf,
    refundInfoFromQr, fmtDateTime, parseResult, isZNotOpen, isZAlreadyOpen,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.UzposBuild = api;
})(typeof window !== 'undefined' ? window : globalThis);
