// ── Returns Module ─────────────────────────────────────────────────────────
// Qaytarish faqat ro'yxatdagi qilingan sotuvdan (webdagi "Qisman qaytarish" oynasi bilan bir xil):
// har qatorga miqdor, jonli summa, qaytarish turi, chek chop etish, Tasdiqlash -> POST /sales/{id}/return-items
const Returns = (() => {
  let allData = [];
  const RETURNABLE = ['completed', 'partial_refund'];
  const canReturnSale = (s) => !!s && RETURNABLE.includes(s.status);

  async function load() {
    const today = (new Date(Date.now() - new Date().getTimezoneOffset() * 60000)).toISOString().split('T')[0];
    const dfEl  = document.getElementById('ret-date-from');
    const dtEl  = document.getElementById('ret-date-to');
    if (!dfEl.value) dfEl.value = today;
    if (!dtEl.value) dtEl.value = today;

    const params = { page: 1, limit: 200 };
    if (dfEl.value) params.date_from = dfEl.value;
    if (dtEl.value) params.date_to   = dtEl.value;

    const tbody = document.getElementById('ret-tbody');
    tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;padding:20px;color:var(--text2)">${_t('common.loading_plain', 'Yuklanmoqda...')}</td></tr>`;

    try {
      allData = _arr(await API.sales.list(params));
      render(allData);
    } catch (e) {
      tbody.innerHTML = `<tr><td colspan="11" style="color:var(--red);padding:16px">${esc(e.message)}</td></tr>`;
    }
  }

  function _arr(resp) {
    if (Array.isArray(resp)) return resp;
    if (resp && Array.isArray(resp.items)) return resp.items;
    if (resp && Array.isArray(resp.results)) return resp.results;
    return [];
  }

  function filterLocal(q) {
    if (!q) { render(allData); return; }
    const lq = q.toLowerCase();
    render(allData.filter(s =>
      (s.number || '').toLowerCase().includes(lq) ||
      (s.cashier_name || '').toLowerCase().includes(lq) ||
      (s.customer_name || '').toLowerCase().includes(lq)
    ));
  }

  function render(list = allData) {
    const tbody = document.getElementById('ret-tbody');
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;padding:20px;color:var(--text2)">${_t('ret.none', "Sotuvlar yo'q")}</td></tr>`;
      document.getElementById('ret-total-badge').textContent = '';
      return;
    }

    const avail = list.filter(canReturnSale);
    document.getElementById('ret-total-badge').textContent =
      _t('ret.badge', '{total} ta sotuv | Qaytarishga {avail} ta mavjud', { total: list.length, avail: avail.length });

    tbody.innerHTML = list.map((s, i) => `
      <tr style="font-size:14px">
        <td style="padding:12px 8px">${i + 1}</td>
        <td class="td-mono" style="padding:12px 8px"><strong style="font-size:14px">${esc(s.number)}</strong></td>
        <td style="padding:12px 8px">${esc(s.cashier_name || '—')}</td>
        <td style="padding:12px 8px">${esc(s.customer_name || '—')}</td>
        <td style="padding:12px 8px"><strong style="font-size:15px">${fmtNum(s.total_amount)}</strong></td>
        <td style="padding:12px 8px;color:var(--green)">${fmtNum(s.paid_amount)}</td>
        <td style="padding:12px 8px;color:${s.debt > 0 ? 'var(--red)' : 'var(--text2)'}">${s.debt > 0 ? fmtNum(s.debt) : '—'}</td>
        <td style="padding:12px 8px">${payLabel(s.payment_type)}</td>
        <td style="padding:12px 8px">${statusBadge(s.status)}</td>
        <td style="padding:12px 8px;font-size:12px;color:var(--text2)">${fmtDate(s.created_at)}</td>
        <td style="padding:8px">
          ${canReturnSale(s)
            ? `<button class="btn btn-danger" onclick="Returns.openModal(${s.id})" style="height:40px;padding:0 14px;font-size:13px">${_t('ret.row_btn', 'Qaytarish')}</button>`
            : `<button class="btn btn-outline" onclick="Returns.openModal(${s.id})" style="height:40px;padding:0 14px;font-size:13px">${_t('ret.view_title', "Ko'rish")}</button>`}
        </td>
      </tr>`).join('');
  }

  // ── Qaytarish oynasi (web PartialReturnModal bilan bir xil) ──
  let _currentSale = null;
  let _needLot = false;   // dorixona: server asl partiyani topmasa — seriya va muddat so'raladi
  let _idemKey = null;    // bir urinish uchun bitta kalit: tarmoq uzilib qayta bosilsa dublikat bo'lmaydi

  const _sold    = (item) => Number(item.quantity) || 0;
  const _already = (item) => Number(item.returned_quantity ?? item.returned_qty ?? 0) || 0;
  const _maxQty  = (item) => Math.max(0, Math.round((_sold(item) - _already(item)) * 1000) / 1000);
  // Server bilan bir xil: qaytarish narxi = qator summasi / miqdor (chegirma hisobga olinadi)
  const _price   = (item) => {
    const sub = Number(item.subtotal);
    return item.subtotal != null && isFinite(sub) && _sold(item) > 0 ? sub / _sold(item) : (Number(item.unit_price) || 0);
  };
  const _name    = (item) => item.name || item.product_name || item.product?.name || _t('ret.unknown_item', "Noma'lum");

  async function openModal(id, keep) {
    let s;
    try {
      s = await API.sales.get(id);
    } catch (e) { Toast.error(e.message); return; }
    _currentSale = s;
    if (!keep) { _needLot = false; _idemKey = null; }

    const canReturn = canReturnSale(s);
    const cur = _cur();
    const defUnit = _t('common.unit_pcs', 'dona');
    const itemsHtml = (s.items || []).map((item, i) => {
      const sold    = _sold(item);
      const already = _already(item);
      const maxQty  = _maxQty(item);
      // Dorixona: quti/blister bilan sotilgan qator — "2 quti (60 dona)"; qaytarish miqdori asosiy birlikda
      const ui = item.unit_info && item.unit_info.unit_id ? item.unit_info : null;
      const soldTxt = ui ? `${fmtNum(ui.unit_qty)} ${esc(ui.unit_name)} (${fmtNum(sold)} ${esc(item.unit || defUnit)})` : `${fmtNum(sold)} ${esc(item.unit || '')}`;
      const keepVal = (k) => (keep && keep[i] && keep[i][k]) || '';
      return `
      <tr>
        <td style="font-weight:600">${esc(_name(item))}
          ${canReturn && _needLot && maxQty > 0 ? `<div style="display:flex;gap:6px;margin-top:6px">
            <input id="rlot-${i}" placeholder="${_t('ret.series_ph', 'Seriya')}" value="${esc(keepVal('lot'))}" style="width:120px;padding:4px 6px;border:1px solid var(--border);border-radius:6px;font-size:12px"/>
            <input id="rexp-${i}" type="date" title="${_t('ret.exp_title', 'Yaroqlilik muddati')}" value="${esc(keepVal('exp'))}" style="width:130px;padding:4px 6px;border:1px solid var(--border);border-radius:6px;font-size:12px"/></div>` : ''}
        </td>
        <td style="text-align:right">${soldTxt}${already > 0 ? `<div style="color:var(--red);font-size:11px;font-weight:600">${_t('ret.already_ret', 'qaytarilgan: {n}', { n: fmtNum(already) })}</div>` : ''}</td>
        <td style="text-align:right">${fmtNum(Math.round(_price(item)))} ${cur}</td>
        ${canReturn ? `
        <td style="text-align:right">
          <input id="rqty-${i}" type="number" min="0" max="${maxQty}" step="any" value="${keepVal('qty')}" placeholder="0" ${maxQty <= 0 ? 'disabled' : ''}
            oninput="Returns._recalc()"
            style="width:90px;padding:6px 8px;border:1px solid var(--border);border-radius:6px;text-align:right;font-size:14px"/>
          ${ui ? `<div style="font-size:10px;color:var(--text2)">${_t('ret.in_unit', '{unit}da', { unit: esc(item.unit || defUnit) })}</div>` : ''}
        </td>
        <td id="rsum-${i}" style="text-align:right;font-weight:700;color:var(--accent2)">0 ${cur}</td>` : `
        <td style="text-align:right;font-weight:700">${fmtNum(Math.round(_price(item) * sold))} ${cur}</td>`}
      </tr>`;
    }).join('');

    const infoGrid = `
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px 12px;margin-bottom:12px;font-size:13px;background:var(--bg2);padding:10px 12px;border-radius:8px">
        <div><span style="color:var(--text2)">${_t('ret.info_date', 'Sana:')}</span> ${fmtDate(s.created_at)}</div>
        <div><span style="color:var(--text2)">${_t('ret.info_cust', 'Mijoz:')}</span> ${esc(s.customer_name || '—')}</div>
        <div><span style="color:var(--text2)">${_t('ret.info_pay', "To'lov:")}</span> ${payLabel(s.payment_type)}</div>
        <div><span style="color:var(--text2)">${_t('ret.info_cashier', 'Kassir:')}</span> ${esc(s.cashier_name || '—')}</div>
        <div><span style="color:var(--text2)">${_t('ret.info_total', 'Jami:')}</span> <strong>${fmtNum(s.total_amount)} ${cur}</strong></div>
        <div>${statusBadge(s.status)}</div>
      </div>`;

    const head = canReturn
      ? `<th>${_t('common.product', 'Mahsulot')}</th><th style="text-align:right">${_t('ret.th_sold', 'Sotilgan')}</th><th style="text-align:right">${_t('common.price', 'Narx')}</th><th style="text-align:right">${_t('ret.th_ret_qty_full', 'Qaytarish miqdori')}</th><th style="text-align:right">${_t('ret.th_ret_sum', 'Qaytarish summasi')}</th>`
      : `<th>${_t('common.product', 'Mahsulot')}</th><th style="text-align:right">${_t('ret.th_sold', 'Sotilgan')}</th><th style="text-align:right">${_t('common.price', 'Narx')}</th><th style="text-align:right">${_t('common.amount', 'Summa')}</th>`;

    const payType = (keep && keep.payType) || 'cash';
    const doPrint = keep && 'print' in keep ? keep.print : true;
    const footer = canReturn ? `
      ${_needLot ? `<div style="margin-top:10px;padding:8px 10px;border-radius:8px;background:#fef2f2;color:#b91c1c;font-size:12px;font-weight:700">
        ${_t('ret.lot_warn', 'Asl sotuv partiyasi topilmadi. Qaytarilayotgan dori uchun seriya va yaroqlilik muddatini kiriting.')}</div>` : ''}
      <div style="margin-top:12px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;background:var(--bg2);border:1px solid var(--border);padding:12px 14px;border-radius:8px">
        <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
          <span style="font-size:13px;font-weight:700">${_t('ret.type_lbl', 'Qaytarish turi:')}</span>
          <select id="ret-paytype" style="padding:7px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;background:#fff">
            <option value="cash" ${payType === 'cash' ? 'selected' : ''}>${_t('ret.type_cash', 'Naqd pul qaytarish (Kassadan)')}</option>
            <option value="debt" ${payType === 'debt' ? 'selected' : ''}>${_t('ret.type_debt', 'Qarzdan chegirish (Mijoz balansi)')}</option>
          </select>
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:700;cursor:pointer;user-select:none">
            <input id="ret-print" type="checkbox" ${doPrint ? 'checked' : ''} style="width:16px;height:16px"/>
            ${_t('ret.print_lbl', 'Chek chop etish')}
          </label>
        </div>
        <div style="text-align:right">
          <div style="font-size:12px;color:var(--text2);font-weight:700;text-transform:uppercase">${_t('ret.total_lbl', 'Jami qaytarilmoqda')}</div>
          <div id="ret-total" style="font-size:22px;font-weight:800">0 ${cur}</div>
        </div>
      </div>` : '';

    const actions = [{ label: canReturn ? _t('ret.cancel_btn', 'Bekor qilish') : _t('common.close', 'Yopish'), cls: 'btn-secondary', fn: Modal.close }];
    if (canReturn) actions.push({ label: _t('ret.confirm', 'Tasdiqlash'), cls: 'btn-primary', fn: () => doReturn() });

    Modal.show(
      _t('ret.modal_title_partial', 'Qisman qaytarish — #{num}', { num: s.number }),
      `${infoGrid}
       <table class="data-table">
         <thead><tr>${head}</tr></thead>
         <tbody>${itemsHtml || `<tr><td colspan="5" style="text-align:center;color:var(--text2);padding:16px">${_t('ret.no_items', "Tovarlar yo'q")}</td></tr>`}</tbody>
       </table>${footer}`,
      actions,
      { wide: true }
    );
    if (canReturn) {
      const btn = document.getElementById('modal-actions')?.lastElementChild;
      if (btn) btn.id = 'ret-confirm';
      _recalc();
      setTimeout(() => document.querySelector('#modal-body input[id^="rqty-"]:not([disabled])')?.focus(), 50);
    }
  }

  // Jonli summa: miqdor [0, qolgan] oralig'ida, qator summasi va jami darhol yangilanadi
  function _recalc() {
    const sale = _currentSale;
    if (!sale) return 0;
    const cur = _cur();
    let total = 0;
    (sale.items || []).forEach((item, i) => {
      const el = document.getElementById(`rqty-${i}`);
      if (!el) return;
      let qty = parseFloat(el.value);
      const max = _maxQty(item);
      if (qty > max) { qty = max; el.value = String(max); }
      if (!(qty > 0)) qty = 0;
      const sum = _price(item) * qty;
      total += sum;
      const cell = document.getElementById(`rsum-${i}`);
      if (cell) cell.textContent = `${fmtNum(Math.round(sum))} ${cur}`;
    });
    const tEl = document.getElementById('ret-total');
    if (tEl) tEl.textContent = `${fmtNum(Math.round(total))} ${cur}`;
    const btn = document.getElementById('ret-confirm');
    if (btn && !_returning) btn.disabled = total <= 0;
    return total;
  }

  let _returning = false;
  async function doReturn() {
    const sale = _currentSale;
    if (!sale || _returning) return;
    const items = [];
    const rows = [];   // chek va fiskal uchun
    const keep = {
      payType: document.getElementById('ret-paytype')?.value || 'cash',
      print: !!document.getElementById('ret-print')?.checked,
    };
    let bad = null;
    (sale.items || []).forEach((item, i) => {
      const qty = parseFloat(document.getElementById(`rqty-${i}`)?.value || 0);
      const lot = (document.getElementById(`rlot-${i}`)?.value || '').trim();
      const exp = document.getElementById(`rexp-${i}`)?.value || '';
      keep[i] = { qty: qty > 0 ? qty : '', lot, exp };
      if (!(qty > 0) || bad) return;
      const max = _maxQty(item);
      if (qty > max + 1e-9) { bad = _t('ret.max_err', '"{name}": qaytariladigan miqdor {max} dan oshmasligi kerak', { name: _name(item), max }); return; }
      if (_needLot && !exp) { bad = _t('ret.need_exp', '"{name}": yaroqlilik muddatini kiriting', { name: _name(item) }); return; }
      // Server: sotuv qatori bo'yicha, miqdor asosiy birlikda; seriya/muddat — faqat server so'raganda
      items.push({
        sale_item_id: item.id,
        quantity:     qty,
        ...(_needLot && exp ? { lot_number: lot || `RET-${sale.number}`, expiry_date: exp } : {}),
      });
      rows.push({ item, qty, price: _price(item) });
    });

    if (bad) { Toast.error(bad); return; }
    if (!items.length) { Toast.error(_t('ret.no_item', 'Qaytariladigan tovar tanlanmadi')); return; }

    if (!_idemKey) _idemKey = Sync.newIdemKey();
    _returning = true;
    const btn = document.getElementById('ret-confirm');
    if (btn) btn.disabled = true;
    try {
      await API.sales.returnItems(sale.id, { items, payment_type: keep.payType }, _idemKey);
      _idemKey = null;
      Modal.close();
      Toast.success(_t('ret.success', '✅ {num}: qaytarish amalga oshirildi', { num: sale.number }));
      // Qaytgan tovar qoldig'i kassada darhol ko'rinsin (serverdagi yangi qoldiq olinadi)
      if (typeof Sync !== 'undefined' && Sync.refreshStock) Sync.refreshStock().catch(() => {});

      if (keep.print) {
        try { _printReturn(sale, rows); } catch { /* chek chiqmasa ham qaytarish bekor bo'lmaydi */ }
      }

      // Fiskal qaytarish cheki (Hippo yoqilgan bo'lsa)
      if (typeof Fiscal !== 'undefined' && Fiscal.isEnabled()) {
        const fiscalItems = rows.map(({ item, qty, price }) => ({
          name: _name(item), barcode: item.barcode || '',
          spic: item.spic || item.mxik_code || '', package_code: item.package_code || '',
          quantity: qty, unit_price: price, vat_percent: item.vat_percent ?? null,
        }));
        const sum = fiscalItems.reduce((t, i) => t + Math.round(i.unit_price * i.quantity), 0);
        const cardPay = /card|uzcard|humo|click|payme|uzum|terminal|transfer/i.test(String(sale.payment_type || ''));
        Fiscal.fiscalizeRefund({
          paid_cash: cardPay ? 0 : sum, paid_card: cardPay ? sum : 0,
          original_qr_url: sale.fiscal_qr_url || '', staff_name: DB.get('user')?.name || '',
        }, fiscalItems)
          .then(r => {
            if (r && r.success) Toast.success(_t('ret.fiscal_ok', '🧾 Qaytarish fiskalizatsiya qilindi'));
            else if (r && !r.skipped) Toast.warn(_t('ret.fiscal_warn', '⚠️ Qaytarish fiskalizatsiyasi: {err}', { err: r.error || _t('status.pending', 'kutilmoqda') }));
          }).catch(() => {});
      }
      if (document.getElementById('ret-tbody')) load();
    } catch (e) {
      // 4xx — hujjat yaratilmagan, keyingi urinishga yangi kalit; tarmoq xatosida kalit saqlanadi (dublikat bo'lmaydi)
      if (e.status >= 400 && e.status < 500) _idemKey = null;
      // Dorixona: asl partiya topilmadi — seriya va muddat maydonlari bilan oyna qayta ochiladi (kiritilganlar saqlanadi)
      if (!_needLot && /lot_number|seriya raqami/i.test(e.message || '')) {
        _needLot = true;
        _returning = false;
        Toast.warning(e.message);
        openModal(sale.id, keep);
        return;
      }
      Toast.error(_t('common.error_prefix', 'Xato: ') + e.message);
    } finally {
      _returning = false;
      if (document.getElementById('ret-confirm')) _recalc();
    }
  }

  function _printReturn(sale, rows) {
    if (typeof POS === 'undefined' || !POS.buildReceiptHtml) return;
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const items = rows.map(({ item, qty, price }) => ({
      name: _name(item), quantity: qty, unit_price: price, total: Math.round(price * qty), unit: item.unit,
    }));
    const total = items.reduce((t, i) => t + i.total, 0);
    const receipt = {
      receipt_number: `RET-${sale.number || ''}-${pad(now.getHours())}${pad(now.getMinutes())}`,
      date: now.toISOString(),
      cashier: DB.get('user')?.name || _t('nav.cashier_def', 'Kassir'),
      customer_name: sale.customer_name || '',
      items, total, discount: 0, paid: 0, paid_amount: 0,
      payment_type: 'return',
    };
    const width = DB.get('printerWidth', '76mm');
    const html  = POS.buildReceiptHtml(receipt, DB.get('receiptTemplate', {}), width, true);
    if (window.electron && window.electron.print && window.electron.print.receipt) {
      window.electron.print.receipt(html, width, DB.get('printerName', '') || undefined).then(res => {
        if (res && !res.success) Toast.error(_t('pos.receipt_err', 'Chek chiqarilmadi: {err}', { err: res.failureReason || res.error || _t('pos.printer_err', 'Printer xatosi') }));
      }).catch(() => {});
    }
  }

  return { load, render, filterLocal, openModal, doReturn, _recalc };
})();
