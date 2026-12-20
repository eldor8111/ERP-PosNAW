// ── Chek shabloni: saytdagi "Sozlamalar -> Chek sozlamalari" bilan bir xil ─────────────────────
// Manba: GET /companies/me/receipt_templates ({r58, r80, nak}) + filial shabloni (GET /branches/{id}/receipt_templates).
// Kassada o'zgartirilsa PUT bilan saytga ham yoziladi (admin/direktor). Oflaynda oxirgi nusxa ishlatiladi.
const ReceiptCfg = (() => {
  // Saytdagi defaultReceiptCfg bilan bir xil (frontend/src/pages/admin/Settings.jsx)
  const DEFAULTS = {
    company: '', address: '', phone: '', inn: '', logo: '', logo_size: 40,
    header: '', footer: 'Xaridingiz uchun rahmat!',
    show_number: true, show_date: true, show_status: false,
    show_branch: true, show_customer: true, show_employee: true,
    show_ordering_number: false, show_unit: false, show_warehouse: false,
    show_package: false, show_price_per_unit: true, show_discount: true,
    show_price_with_discount: false, show_currency: false,
    show_total: true, show_net_price: false, show_total_quantity: false,
    show_total_national: false, show_payment_type: true,
    show_debt: true, show_before_debt: false, show_last_payment: false,
    show_note: false, show_contractor_contact: false,
    show_cashier: true, show_barcode: false, show_qr: false,
    copies: '1',
  };
  // Saytda bitta shablonda o'zgartirilsa hammasiga ko'chiriladigan korxona maydonlari
  const COMPANY_FIELDS = ['company', 'address', 'phone', 'inn', 'logo', 'logo_size', 'footer'];
  const LEGACY_LOGO_PX = { s: 28, m: 40, l: 60 };

  const keyFor = (width) => (String(width || DB.get('printerWidth', '76mm')) === '58mm' ? 'r58' : 'r80');

  // Eski kassa shabloni ({header, address, phone, footer} + receiptLogo) -> sayt formati
  function _legacy() {
    const t = DB.get('receiptTemplate', null) || {};
    const logo = String(DB.get('receiptLogo', '') || '');
    const out = {};
    if (t.header) out.company = t.header;
    if (t.address) out.address = t.address;
    if (t.phone) out.phone = t.phone;
    if (t.footer) out.footer = t.footer;
    if (logo) { out.logo = logo; out.logo_size = LEGACY_LOGO_PX[DB.get('receiptLogoSize', 'm')] || 40; }
    return out;
  }

  // Korxona shablonlari (lokal nusxa). Serverdan hali olinmagan bo'lsa — eski kassa shablonidan
  function templates() {
    const s = DB.get('receiptTemplates', null);
    if (s && typeof s === 'object' && (s.r58 || s.r80)) return s;
    const l = _legacy();
    return { r58: { ...l }, r80: { ...l } };
  }

  function branchInfo() { return DB.get('receiptBranch', null) || {}; }

  // Chop etish uchun yakuniy sozlama: standart <- korxona <- filial shabloni; rekvizitlar filialdan (saytdagi kabi)
  // draft — Sozlamalardagi saqlanmagan tahrir (jonli ko'rinish uchun)
  function forWidth(width, draft) {
    const k = keyFor(width);
    const tpl = draft || templates()[k] || {};
    const b = branchInfo();
    const bt = (b.receipt_templates && b.receipt_templates[k]) || {};
    const c = { ...DEFAULTS, ...tpl, ...bt };
    // Eski saqlangan shablonlarda show_account_name filial va mijozni boshqargan
    if (tpl.show_account_name !== undefined) {
      if (tpl.show_branch === undefined && bt.show_branch === undefined) c.show_branch = tpl.show_account_name;
      if (tpl.show_customer === undefined && bt.show_customer === undefined) c.show_customer = tpl.show_account_name;
    }
    // Saytda logo yo'q, kassada avval qo'yilgan bo'lsa — kassadagisi
    if (!c.logo) { const l = _legacy(); if (l.logo) { c.logo = l.logo; c.logo_size = l.logo_size; } }
    c._branch_name = b.name || '';
    c._company = b.legal_name || c.company || '';
    c._address = b.address || c.address || '';
    c._phone = b.phone || c.phone || '';
    c._inn = b.stir || c.inn || '';
    c._copies = Math.min(3, Math.max(1, parseInt(c.copies, 10) || 1));
    return c;
  }

  function _branchId() {
    try {
      const wid = DB.get('warehouseId');
      const wh = (DB.get('warehouses', []) || []).find(w => String(w.id) === String(wid));
      if (wh && wh.branch_id) return wh.branch_id;
      const u = DB.get('user', {}) || {};
      return u.branch_id || null;
    } catch { return null; }
  }

  // Serverdan yangilash (login, sinxronlash, "Serverdan yuklash"). Xato bo'lsa lokal nusxa qoladi.
  async function pull() {
    const data = await API.settings.receiptTemplates();
    const d = (data && data.receipt_templates) || {};
    if (d.r58 || d.r80 || d.nak) DB.set('receiptTemplates', { r58: d.r58 || {}, r80: d.r80 || {}, nak: d.nak || {} });
    const bid = _branchId();
    if (bid) {
      try {
        const r = await API.settings.branchReceiptTemplates(bid);
        DB.set('receiptBranch', { id: bid, ...((r && r.branch) || {}), receipt_templates: (r && r.receipt_templates) || {} });
      } catch (e) { if (e && e.status === 404) DB.remove('receiptBranch'); }
    } else {
      DB.remove('receiptBranch');
    }
    return templates();
  }

  // Kassada o'zgartirilgan shablonni saqlash: korxona maydonlari ikkala chekka (va nakladnoyga) ham yoziladi
  async function save(key, cfg) {
    const all = templates();
    const cur = { ...(all[key] || {}), ...cfg };
    const out = { r58: { ...(all.r58 || {}) }, r80: { ...(all.r80 || {}) } };
    out[key] = cur;
    for (const f of COMPANY_FIELDS) {
      if (cur[f] !== undefined) { out.r58[f] = cur[f]; out.r80[f] = cur[f]; }
    }
    const nak = { ...(all.nak || {}) };
    for (const f of COMPANY_FIELDS) { if (cur[f] !== undefined) nak[f] = cur[f]; }
    const full = { ...out, nak };
    DB.set('receiptTemplates', full);
    try {
      await API.settings.saveReceiptTemplates({ receipt_templates: full });
      return { server: true };
    } catch (e) {
      return { server: false, error: e };
    }
  }

  // ── Chop etish yordamchilari ──────────────────────────────────────────
  // Rasm manzili xavfsizmi (saytdagi safeUrl bilan bir xil): data:image/... base64 yoki https://
  function safeImg(u) {
    const v = String(u == null ? '' : u).trim();
    if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(v) || /^https:\/\/[^\s"'<>]+$/i.test(v)) return v;
    return '';
  }

  // CODE128 (B to'plami) shtrix-kod SVG — internetsiz
  const C128 = ['212222','222122','222221','121223','121322','131222','122213','122312','132212','221213','221312','231212','112232','122132','122231','113222','123122','123221','223211','221132','221231','213212','223112','312131','311222','321122','321221','312212','322112','322211','212123','212321','232121','111323','131123','131321','112313','132113','132311','211313','231113','231311','112133','112331','132131','113123','113321','133121','313121','211331','231131','213113','213311','213131','311123','311321','331121','312113','312311','332111','314111','221411','431111','111224','111422','121124','121421','141122','141221','112214','112412','122114','122411','142112','142211','241211','221114','413111','241112','134111','111242','121142','121241','114212','124112','124211','411212','421112','421211','212141','214121','412121','111143','111341','131141','114113','114311','411113','411311','113141','114131','311141','411131','211412','211214','211232','2331112'];
  function barcodeSvg(text, height) {
    const s = String(text || '').replace(/[^\x20-\x7e]/g, '');
    if (!s) return '';
    const codes = [104];
    for (const ch of s) codes.push(ch.charCodeAt(0) - 32);
    let sum = 104;
    for (let i = 1; i < codes.length; i++) sum += codes[i] * i;
    codes.push(sum % 103, 106);
    let x = 10, bars = '';
    for (const c of codes) {
      const pat = C128[c];
      for (let i = 0; i < pat.length; i++) {
        const w = Number(pat[i]);
        if (i % 2 === 0) bars += `<rect x="${x}" y="0" width="${w}" height="${height}"/>`;
        x += w;
      }
    }
    const W = x + 10;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${height}" preserveAspectRatio="none" style="width:100%;max-width:${Math.min(W * 2, 260)}px;height:${height}px" fill="#000">${bars}</svg>`;
  }

  function qrSvg(text, px) {
    if (typeof qrcode !== 'function' || !text) return '';
    try {
      const q = qrcode(0, 'M'); q.addData(String(text)); q.make();
      return q.createSvgTag({ cellSize: 3, margin: 0, scalable: true }).replace('<svg ', `<svg style="width:${px}px;height:${px}px;" `);
    } catch { return ''; }
  }

  return { DEFAULTS, COMPANY_FIELDS, keyFor, templates, branchInfo, forWidth, pull, save, safeImg, barcodeSvg, qrSvg };
})();
