// ── Returns Module ─────────────────────────────────────────────────────────
const Returns = (() => {
  let allData = [];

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
      const resp = await API.sales.list(params);
      if (Array.isArray(resp))                      allData = resp;
      else if (resp && Array.isArray(resp.items))   allData = resp.items;
      else if (resp && Array.isArray(resp.results)) allData = resp.results;
      else                                          allData = [];
      render(allData);
    } catch (e) {
      tbody.innerHTML = `<tr><td colspan="11" style="color:var(--red);padding:16px">${e.message}</td></tr>`;
    }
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

    const completed = list.filter(s => s.status === 'completed');
    document.getElementById('ret-total-badge').textContent =
      _t('ret.badge', '{total} ta sotuv | Qaytarishga {avail} ta mavjud', { total: list.length, avail: completed.length });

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
          <div style="display:flex;gap:6px;align-items:center">
            <button onclick="Returns.openModal(${s.id})" title="${_t('ret.view_title', "Ko'rish")}"
              style="min-width:44px;height:44px;border:1px solid var(--border);border-radius:8px;background:var(--bg2);cursor:pointer;font-size:18px;display:flex;align-items:center;justify-content:center">👁</button>
            ${s.status === 'returned'
              ? `<span style="font-size:12px;color:var(--text2);padding:4px 8px;background:var(--bg2);border-radius:6px">${_t('status.returned', 'Qaytarilgan')}</span>`
              : ''}
          </div>
        </td>
      </tr>`).join('');
  }

  let _currentSale = null;
  let _needLot = false;   // dorixona: server asl partiyani topmasa — seriya va muddat so'raladi

  // Sotuvni ko'rish + shu sotuvdan qaytarish (sotilgan miqdordan oshmaydi)
  async function openModal(id, keep) {
    let s;
    try {
      s = await API.sales.get(id);
    } catch (e) { Toast.error(e.message); return; }
    _currentSale = s;
    if (!keep) _needLot = false;

    const canReturn = s.status === 'completed';
    const cur = _cur();
    const defUnit = _t('common.unit_pcs', 'dona');
    const itemsHtml = (s.items || []).map((item, i) => {
      const sold    = Number(item.quantity) || 0;
      const already = Number(item.returned_quantity ?? item.returned_qty ?? 0) || 0;
      const maxQty  = Math.max(0, Math.round((sold - already) * 1000) / 1000);
      // Dorixona: quti/blister bilan sotilgan qator — "2 quti (60 dona)"; qaytarish miqdori asosiy birlikda
      const ui = item.unit_info && item.unit_info.unit_id ? item.unit_info : null;
      const soldTxt = ui ? `${fmtNum(ui.unit_qty)} ${esc(ui.unit_name)} (${fmtNum(sold)} ${esc(item.unit || defUnit)})` : `${sold} ${esc(item.unit || '')}`;
      const keepVal = (k) => (keep && keep[i] && keep[i][k]) || '';
      return `
      <tr>
        <td>${esc(item.name || item.product_name || item.product?.name || _t('ret.unknown_item', "Noma'lum"))}</td>
        <td style="text-align:center">${soldTxt}${already > 0 ? ` <span style="color:var(--red);font-size:11px">(${_t('ret.already_ret', 'qaytarilgan: {n}', { n: already })})</span>` : ''}</td>
        <td style="text-align:right;color:var(--accent2)">${fmtNum(item.unit_price)} ${cur}</td>
        <td style="text-align:right;font-weight:700">${fmtNum(Math.round(item.unit_price * item.quantity))} ${cur}</td>
        ${canReturn ? `<td style="text-align:center"><input id="rqty-${i}" type="number" min="0" max="${maxQty}" step="any" value="${keepVal('qty') || 0}" ${maxQty <= 0 ? 'disabled' : ''}
            style="width:72px;padding:4px;border:1px solid var(--border);border-radius:6px;text-align:center"/>${ui ? `<div style="font-size:10px;color:var(--text2)">${_t('ret.in_unit', '{unit}da', { unit: esc(item.unit || defUnit) })}</div>` : ''}
            ${_needLot && maxQty > 0 ? `<div style="display:flex;flex-direction:column;gap:3px;margin-top:4px">
              <input id="rlot-${i}" placeholder="${_t('ret.series_ph', 'Seriya')}" value="${esc(keepVal('lot'))}" style="width:120px;padding:3px;border:1px solid var(--border);border-radius:6px;font-size:12px"/>
              <input id="rexp-${i}" type="date" title="${_t('ret.exp_title', 'Yaroqlilik muddati')}" value="${esc(keepVal('exp'))}" style="width:120px;padding:3px;border:1px solid var(--border);border-radius:6px;font-size:12px"/></div>` : ''}</td>` : ''}
      </tr>`;
    }).join('');

    const infoGrid = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;font-size:13px;background:#f9fafb;padding:12px;border-radius:10px">
        <div><span style="color:var(--text2)">${_t('ret.info_num', 'Raqam:')}</span> <strong>${esc(s.number)}</strong></div>
        <div><span style="color:var(--text2)">${_t('ret.info_date', 'Sana:')}</span> ${fmtDate(s.created_at)}</div>
        <div><span style="color:var(--text2)">${_t('ret.info_cashier', 'Kassir:')}</span> ${esc(s.cashier_name || '—')}</div>
        <div><span style="color:var(--text2)">${_t('ret.info_cust', 'Mijoz:')}</span> ${esc(s.customer_name || '—')}</div>
        <div><span style="color:var(--text2)">${_t('ret.info_total', 'Jami:')}</span> <strong style="color:var(--accent2)">${fmtNum(s.total_amount)} ${cur}</strong></div>
        <div><span style="color:var(--text2)">${_t('ret.info_pay', "To'lov:")}</span> ${payLabel(s.payment_type)}</div>
      </div>`;

    const reasonHtml = canReturn ? `
      ${_needLot ? `<div style="margin-top:10px;padding:8px 10px;border-radius:8px;background:#fef2f2;color:#b91c1c;font-size:12px;font-weight:700">
        ${_t('ret.lot_warn', 'Asl sotuv partiyasi topilmadi. Qaytarilayotgan dori uchun seriya va yaroqlilik muddatini kiriting.')}</div>` : ''}
      <div style="margin-top:12px">
        <label style="font-size:13px;color:var(--text2);font-weight:600">${_t('ret.reason_title', 'Qaytarish sababi')}</label>
        <input id="ret-reason" type="text" placeholder="${_t('ret.reason_opt_ph', 'Sabab (ixtiyoriy)')}" value="${esc((keep && keep.reason) || '')}" style="width:100%;padding:10px;border:1px solid var(--border);border-radius:8px;margin-top:4px"/>
        <div style="font-size:11px;color:var(--text2);margin-top:6px">${_t('ret.qty_hint', 'Qaytariladigan miqdorni "Qaytarish" ustunida kiriting.')}</div>
      </div>` : '';

    const actions = [];
    if (canReturn) actions.push({ label: _t('ret.modal_do_btn', '🔄 Qaytarish'), cls: 'btn-danger', fn: () => doReturn() });
    actions.push({ label: _t('common.close', 'Yopish'), cls: 'btn-secondary', fn: Modal.close });

    Modal.show(
      _t('ret.modal_sale_title', '📋 Sotuv: {num}', { num: s.number }),
      `${infoGrid}
       <table class="data-table">
         <thead><tr><th>${_t('common.product', 'Tovar')}</th><th style="text-align:center">${_t('common.qty', 'Miqdor')}</th><th style="text-align:right">${_t('common.price', 'Narx')}</th><th style="text-align:right">${_t('common.amount', 'Summa')}</th>${canReturn ? `<th style="text-align:center">${_t('ret.th_ret_qty', 'Qaytarish')}</th>` : ''}</tr></thead>
         <tbody>${itemsHtml}</tbody>
       </table>${reasonHtml}`,
      actions
    );
  }

  let _returning = false;
  async function doReturn() {
    const sale = _currentSale;
    if (!sale || _returning) return;
    const items = [];
    const fiscalItems = [];
    const keep = { reason: document.getElementById('ret-reason')?.value || '' };   // xato bo'lsa oynada qoladi
    let bad = null;
    (sale.items || []).forEach((item, i) => {
      const qty = parseFloat(document.getElementById(`rqty-${i}`)?.value || 0);
      const lot = (document.getElementById(`rlot-${i}`)?.value || '').trim();
      const exp = document.getElementById(`rexp-${i}`)?.value || '';
      keep[i] = { qty: qty > 0 ? qty : '', lot, exp };
      if (!(qty > 0)) return;
      const sold    = Number(item.quantity) || 0;
      const already = Number(item.returned_quantity ?? item.returned_qty ?? 0) || 0;
      if (qty > sold - already + 1e-9) { bad = _t('ret.max_err', '"{name}": qaytariladigan miqdor {max} dan oshmasligi kerak', { name: item.name || item.product_name, max: sold - already }); return; }
      if (_needLot && !exp) { bad = _t('ret.need_exp', '"{name}": yaroqlilik muddatini kiriting', { name: item.name || item.product_name }); return; }
      // Server: sotuv qatori bo'yicha, miqdor asosiy birlikda; seriya/muddat — faqat server so'raganda
      items.push({
        sale_item_id: item.id,
        quantity:     qty,
        ...(_needLot && exp ? { lot_number: lot || `RET-${sale.number}`, expiry_date: exp } : {}),
      });
      fiscalItems.push({
        name: item.name || item.product_name || '', barcode: item.barcode || '',
        spic: item.spic || item.mxik_code || '', package_code: item.package_code || '',
        quantity: qty, unit_price: item.unit_price, vat_percent: item.vat_percent ?? null,
      });
    });

    if (bad) { Toast.error(bad); return; }
    if (!items.length) { Toast.error(_t('ret.no_item', 'Qaytariladigan tovar tanlanmadi')); return; }

    const reason = document.getElementById('ret-reason')?.value || '';
    _returning = true;
    try {
      await API.sales.returnItems(sale.id, { items, note: reason || undefined }, Sync.newIdemKey());
      Modal.close();
      Toast.success(_t('ret.success', '✅ {num}: qaytarish amalga oshirildi', { num: sale.number }));

      // Fiskal qaytarish cheki (Hippo yoqilgan bo'lsa)
      if (typeof Fiscal !== 'undefined' && Fiscal.isEnabled()) {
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
      load();
    } catch (e) {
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
    }
  }

  // ── MANUAL RETURN CREATION ────────────────────────────────────────
  // Quyidagi o'zgaruvchilar eski helper funksiyalar uchun saqlab qolindi
  let _retItems  = [];   // { name, product_id, qty, unit_price }
  let _retCustId = null;

  async function openCreateModal() {
    // POS sahifasini qaytarish rejimida ochamiz
    App.nav('pos');
    // POS loadFromDB ga vaqt beramiz, so'ng return mode ga o'tamiz
    setTimeout(async () => {
      await POS.loadFromDB();
      POS.enterReturnMode();
    }, 200);
  }

  function buildCreateHtml() {
    const rows = _retItems.map((it, i) => `
      <tr>
        <td style="padding:6px 8px">${it.name}</td>
        <td style="padding:6px 8px;text-align:right">${fmtNum(it.unit_price)}</td>
        <td style="padding:6px 8px;text-align:center">
          <input type="number" min="0.001" step="any" value="${it.qty}"
            onchange="Returns._updateRetQty(${i},this.value)"
            style="width:70px;padding:4px;border:1px solid var(--border);border-radius:6px;text-align:center"/>
        </td>
        <td style="padding:6px 8px;text-align:right">${fmtNum(it.qty * it.unit_price)}</td>
        <td style="padding:6px 8px">
          <button onclick="Returns._removeRetItem(${i})" style="background:var(--red);color:#fff;border:none;border-radius:6px;padding:4px 8px;cursor:pointer">✕</button>
        </td>
      </tr>`).join('');

    const total = _retItems.reduce((s, it) => s + it.qty * it.unit_price, 0);

    return `
      <div style="display:flex;flex-direction:column;gap:14px">
        <div>
          <label style="font-size:13px;color:var(--text2);font-weight:600">Mijoz</label>
          <div style="position:relative;margin-top:4px">
            <input type="text" id="ret-cust-input" placeholder="Mijoz qidirish..."
              oninput="Returns._searchRetCust(this.value)"
              style="width:100%;padding:10px;border:1px solid var(--border);border-radius:8px;font-size:14px;outline:none"/>
            <div id="ret-cust-drop" style="display:none;position:absolute;top:100%;left:0;right:0;background:#fff;border:1px solid var(--border);border-radius:8px;z-index:10;max-height:160px;overflow-y:auto;box-shadow:0 4px 12px rgba(0,0,0,.1)"></div>
          </div>
        </div>
        <div>
          <label style="font-size:13px;color:var(--text2);font-weight:600">Tovar qidirish</label>
          <div style="display:flex;gap:8px;margin-top:4px">
            <input type="text" id="ret-prod-input" placeholder="Tovar nomi yoki barkod..."
              style="flex:1;padding:10px;border:1px solid var(--border);border-radius:8px;font-size:14px;outline:none"
              oninput="Returns._searchRetProd(this.value)"/>
          </div>
          <div id="ret-prod-drop" style="display:none;border:1px solid var(--border);border-radius:8px;margin-top:4px;max-height:160px;overflow-y:auto;background:#fff;box-shadow:0 4px 12px rgba(0,0,0,.1)"></div>
        </div>
        ${_retItems.length ? `
        <table style="width:100%;border-collapse:collapse;font-size:13px">
          <thead><tr style="background:var(--bg3)">
            <th style="padding:6px 8px;text-align:left">Tovar</th>
            <th style="padding:6px 8px;text-align:right">Narx</th>
            <th style="padding:6px 8px;text-align:center">Miqdor</th>
            <th style="padding:6px 8px;text-align:right">Summa</th>
            <th></th>
          </tr></thead>
          <tbody>${rows}</tbody>
          <tfoot><tr>
            <td colspan="3" style="padding:8px;font-weight:700;text-align:right">Jami:</td>
            <td style="padding:8px;font-weight:900;color:var(--red)">${fmtNum(total)} so'm</td>
            <td></td>
          </tr></tfoot>
        </table>` : `<div style="text-align:center;color:var(--text3);padding:16px;border:1px dashed var(--border);border-radius:8px">Qaytariladigan tovarlarni qo'shing</div>`}
        <div>
          <label style="font-size:13px;color:var(--text2);font-weight:600">Sabab (ixtiyoriy)</label>
          <input type="text" id="ret-manual-reason" placeholder="Qaytarish sababi..."
            style="width:100%;padding:10px;border:1px solid var(--border);border-radius:8px;font-size:14px;outline:none;margin-top:4px"/>
        </div>
      </div>`;
  }

  function _refreshCreateModal() {
    const body = document.querySelector('#modal-body');
    if (body) {
      body.innerHTML = buildCreateHtml();
      setTimeout(() => {
        document.getElementById('ret-prod-input')?.focus();
      }, 50);
    }
  }

  async function _searchRetCust(q) {
    const drop = document.getElementById('ret-cust-drop');
    if (!drop || !q) { if (drop) drop.style.display = 'none'; return; }
    try {
      const raw = await API.customers.list({ search: q, limit: 15 });
      const arr = Array.isArray(raw) ? raw : (raw.items || raw.results || []);
      drop.style.display = arr.length ? 'block' : 'none';
      drop.innerHTML = arr.map(c => `
        <div onclick="Returns._selectRetCust(${c.id},'${(c.name||'').replace(/'/g,"\\'")}')"
          style="padding:10px 14px;cursor:pointer;border-bottom:1px solid var(--border);font-size:13px"
          onmouseover="this.style.background='var(--bg3)'" onmouseout="this.style.background=''">
          <strong>${c.name}</strong> <span style="color:var(--text3)">${c.phone||''}</span>
        </div>`).join('');
    } catch {}
  }

  function _selectRetCust(id, name) {
    _retCustId = id;
    const inp = document.getElementById('ret-cust-input');
    if (inp) inp.value = name;
    const drop = document.getElementById('ret-cust-drop');
    if (drop) drop.style.display = 'none';
  }

  async function _searchRetProd(q) {
    const drop = document.getElementById('ret-prod-drop');
    if (!drop || !q) { if (drop) drop.style.display = 'none'; return; }
    try {
      const raw = await API.products.list({ search: q, limit: 15 });
      const arr = Array.isArray(raw) ? raw : (raw.items || raw.results || []);
      arr.forEach(p => { if (p.sale_price == null) p.sale_price = p.retail_price ?? p.price ?? 0; });
      drop.style.display = arr.length ? 'block' : 'none';
      drop.innerHTML = arr.map(p => `
        <div onclick="Returns._addRetProd(${p.id},'${(p.name||'').replace(/'/g,"\\'")}',${p.sale_price||0})"
          style="padding:10px 14px;cursor:pointer;border-bottom:1px solid var(--border);font-size:13px"
          onmouseover="this.style.background='var(--bg3)'" onmouseout="this.style.background=''">
          <strong>${p.name}</strong> <span style="color:var(--text3)">${fmtNum(p.sale_price)} so'm</span>
        </div>`).join('');
    } catch {}
  }

  function _addRetProd(id, name, price) {
    const ex = _retItems.find(x => x.product_id === id);
    if (ex) { ex.qty += 1; } else { _retItems.push({ product_id: id, name, unit_price: price, qty: 1 }); }
    const inp = document.getElementById('ret-prod-input');
    if (inp) inp.value = '';
    const drop = document.getElementById('ret-prod-drop');
    if (drop) drop.style.display = 'none';
    _refreshCreateModal();
  }

  function _updateRetQty(i, val) {
    const q = parseFloat(val);
    if (_retItems[i]) _retItems[i].qty = q > 0 ? q : 1;
  }

  function _removeRetItem(i) {
    _retItems.splice(i, 1);
    _refreshCreateModal();
  }

  async function submitManualReturn() {
    if (!_retItems.length) { Toast.error('Tovar qo\'shing'); return; }
    const reason = document.getElementById('ret-manual-reason')?.value || '';
    const body = {
      customer_id: _retCustId,
      reason,
      items: _retItems.map(it => ({
        product_id: it.product_id,
        quantity: it.qty,
        unit_price: it.unit_price,
      })),
    };
    try {
      await API.sales.return(body);
      Modal.close();
      Toast.success('✅ Qaytarish amalga oshirildi');
      load();
    } catch (e) { Toast.error('Xato: ' + e.message); }
  }

  return { load, render, filterLocal, openModal, doReturn, openCreateModal, _searchRetCust, _selectRetCust, _searchRetProd, _addRetProd, _updateRetQty, _removeRetItem };
})();
