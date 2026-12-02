// ── Journal: oflayn ishlash uchun sotuvlar jurnali (IndexedDB 'sales_cache') ─────────────
// Serverdan kelgan sotuvlar ro'yxati, ko'rilgan tafsilotlar va shu kassada qilingan sotuvlar shu yerda saqlanadi.
// Internet bo'lmaganda Sotuvlar sahifasi, "Ko'rish", chek chop etish va hisobotlar shu jurnaldan ishlaydi.
const Journal = (() => {
  const STORE = 'sales_cache';
  const MAX_ROWS = 3000;

  const isNet = (e) => !!(e && (e.network || e.retryable)) || !navigator.onLine;
  const dayOf = (v) => String(v || '').slice(0, 10);
  const tsOf  = (v) => { const t = new Date(String(v || '').replace(' ', 'T')).getTime(); return isNaN(t) ? 0 : t; };

  function nowLocalIso() {
    return new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19);
  }
  function toLocalIso(v) {
    const t = new Date(v);
    if (isNaN(t.getTime())) return nowLocalIso();
    return new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
  }

  async function all() {
    try { return (await DB.idbGetAll(STORE)) || []; } catch { return []; }
  }

  async function get(id) {
    if (id == null) return null;
    try {
      const n = Number(id);
      const key = (String(id).trim() !== '' && !isNaN(n)) ? n : id;
      return (await DB.idbGet(STORE, key)) || (await DB.idbGet(STORE, String(id))) || null;
    } catch { return null; }
  }

  async function prune(rows) {
    if (rows.length <= MAX_ROWS) return;
    const sorted = rows.slice().sort((a, b) => tsOf(a.created_at) - tsOf(b.created_at));
    for (const r of sorted.slice(0, rows.length - MAX_ROWS + 300)) { try { await DB.idbDelete(STORE, r.id); } catch {} }
  }

  // Serverdan kelgan ro'yxat qatorlarini saqlash (oldin saqlangan tafsilot/chek yo'qolmaydi)
  async function upsertMany(rows) {
    if (!rows || !rows.length) return;
    try {
      const existing = await all();
      const old = new Map(existing.map(r => [String(r.id), r]));
      const merged = rows
        .filter(r => r && r.id != null && !String(r.id).startsWith('local_'))
        .map(r => {
          const prev = old.get(String(r.id)) || {};
          return { ...prev, ...r, _detail: prev._detail, _receipt: prev._receipt, _cached_at: Date.now() };
        });
      if (!merged.length) return;
      await DB.idbPutMany(STORE, merged);
      await prune(existing.length + merged.length > MAX_ROWS ? await all() : existing);
    } catch (e) { console.warn('[Journal] upsert:', e.message); }
  }

  async function put(row) {
    try {
      const prev = (await get(row.id)) || {};
      await DB.idbPut(STORE, { ...prev, ...row, _cached_at: Date.now() });
    } catch (e) { console.warn('[Journal] put:', e.message); }
  }

  async function setDetail(id, detail) {
    if (!detail || id == null) return;
    const prev = await get(id);
    await put({ ...(prev || detail), id: prev ? prev.id : (isNaN(Number(id)) ? id : Number(id)), _detail: detail });
  }

  // Sana oralig'i va holat bo'yicha (yangi -> eski)
  async function query({ from, to, status } = {}) {
    const rows = await all();
    return rows
      .filter(r => {
        const d = dayOf(r.created_at);
        return (!from || d >= from) && (!to || d <= to) && (!status || r.status === status);
      })
      .sort((a, b) => tsOf(b.created_at) - tsOf(a.created_at));
  }

  // Sotuv tafsilotidan chek uchun ma'lumot
  function receiptFromSale(s) {
    const items = (s.items || []).map(i => {
      const q = Number(i.quantity ?? i.qty ?? 0);
      const p = Number(i.unit_price ?? i.price ?? 0);
      return {
        name: i.name || i.product_name || i.item_name || i.product?.name || '—',
        quantity: q, unit_price: p, unit: i.unit || '',
        total: i.total ?? i.subtotal ?? Math.round(q * p),
      };
    });
    const total = Number(s.total_amount ?? s.total ?? 0);
    const paid  = Number(s.paid_amount ?? s.paid ?? 0);
    const debt  = Number(s.debt ?? s.debt_amount ?? Math.max(0, total - paid));
    return {
      receipt_number: s.receipt_number || s.number, number: s.number || s.receipt_number,
      date: s.created_at || s.date, cashier: s.cashier_name || s.cashier?.name || s.cashier || '',
      customer_name: s.customer_name || s.customer?.name || '',
      items, total, discount: Number(s.discount_amount ?? s.discount ?? 0),
      paid, paid_amount: paid, debt, debt_amount: debt, change: Number(s.change ?? s.change_amount ?? 0),
      payment_type: s.payment_type,
      paid_cash: s.paid_cash, paid_card: s.paid_card, paid_uzcard: s.paid_uzcard, paid_humo: s.paid_humo,
      paid_click: s.paid_click, paid_payme: s.paid_payme, paid_uzum: s.paid_uzum, paid_cashback: s.paid_cashback,
      note: s.note,
    };
  }

  function rowFromReceipt(id, r) {
    return {
      id, number: r.number || r.receipt_number, cashier_name: r.cashier || '', customer_name: r.customer_name || '',
      total_amount: r.total, paid_amount: r.paid_amount ?? r.paid ?? 0, debt: r.debt_amount ?? r.debt ?? 0,
      debt_amount: r.debt_amount ?? r.debt ?? 0, payment_type: r.payment_type, status: 'completed',
      created_at: toLocalIso(r.date),
    };
  }

  // Shu kassada qilingan sotuvni (server ID si bilan) jurnalga yozish
  async function recordSale(id, receipt) {
    if (id == null || !receipt) return;
    const row = rowFromReceipt(id, receipt);
    await put({
      ...row, _receipt: receipt,
      _detail: {
        ...row, items: receipt.items || [], discount_amount: receipt.discount || 0,
        paid_cash: receipt.paid_cash, paid_card: receipt.paid_card, paid_uzcard: receipt.paid_uzcard, paid_humo: receipt.paid_humo,
        paid_click: receipt.paid_click, paid_payme: receipt.paid_payme, paid_uzum: receipt.paid_uzum, paid_cashback: receipt.paid_cashback,
      },
    });
  }

  // ── Fiskal ma'lumotni serverga yuborish navbati (PATCH /sales/{id}/fiscal) ──
  function fiscalPayload(r) {
    if (!r || !r.fiscal_sign) return null;
    const o = {
      fiscal_sign: String(r.fiscal_sign),
      fiscal_qr_url: r.qr_code_url || r.fiscal_qr_url || null,
      fiscal_receipt_seq: r.fiscal_receipt_seq != null && r.fiscal_receipt_seq !== '' ? Number(r.fiscal_receipt_seq) : null,
      fiscal_transaction_id: r.fiscal_transaction_id != null && r.fiscal_transaction_id !== '' ? String(r.fiscal_transaction_id) : null,
      fiscal_at: r.fiscal_at || new Date().toISOString(),
      ...(r.fiscal_factory_id ? { fiscal_factory_id: String(r.fiscal_factory_id) } : {}),
    };
    Object.keys(o).forEach(k => { if (o[k] == null || (typeof o[k] === 'number' && isNaN(o[k]))) delete o[k]; });
    return o;
  }
  async function setFiscalPending(id, data) {
    if (id == null || !data) return;
    const prev = await get(id);
    await put({ ...(prev || {}), id: prev ? prev.id : (isNaN(Number(id)) ? id : Number(id)), _fiscal_pending: data });
  }
  async function fiscalPending() { return (await all()).filter(r => r._fiscal_pending); }
  async function clearFiscalPending(id) {
    const prev = await get(id);
    if (prev) { try { await DB.idbPut(STORE, { ...prev, _fiscal_pending: null }); } catch {} }
  }

  return { fiscalPayload, setFiscalPending, fiscalPending, clearFiscalPending, isNet, nowLocalIso, toLocalIso, all, get, put, upsertMany, setDetail, query, receiptFromSale, recordSale };
})();
