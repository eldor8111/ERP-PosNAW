// ── Sales List Module ──────────────────────────────────────────────────────
const Sales = (() => {
  let data = [];
  let displayData = [];
  
  let currentPage = 1;
  let totalPages = 1;
  let totalItems = 0;
  const PAGE_LIMIT = 50;
  let _offline = false; // oflayn (saqlangan) ma'lumot ko'rsatilyaptimi

  // Mahalliy (yuborilmagan) sotuvlar — oflayn qilingan cheklar
  async function _localPending() {
    try {
      const rows = await DB.idbGetAll('offline_sales');
      return (rows || []).map(s => {
        const b = s.body || {}, m = s.meta || {};
        const itemsTotal = (b.items || []).reduce((sum, i) => sum + ((i.unit_price || 0) * (i.quantity || 0)), 0);
        return {
          id: 'local_' + s.local_id,
          _isLocal: true,
          _failed: !!s.failed,
          _state: s.failed ? 'failed' : (s.waitShift ? 'shift' : (s.retries ? 'retry' : 'pending')),
          _retries: s.retries || 0,
          _error: s.error || null,
          number: m.number || m.receipt_number || 'OFLAYN',
          cashier_name: m.cashier || (DB.get('user') || {}).name || '—',
          customer_name: m.customer_name || b.customer_name || '—',
          total_amount: m.total ?? (itemsTotal || b.paid_amount || 0),
          paid_amount: m.paid_amount ?? b.paid_amount ?? 0,
          debt_amount: m.debt_amount ?? b.debt_amount ?? 0,
          payment_type: b.payment_type,
          status: 'syncing',
          created_at: s.created_at,
        };
      });
    } catch { return []; }
  }

  // Bir mijozga, shu summada, 2 daqiqa ichida qilingan sotuvlarni "takror bo'lishi mumkin" deb belgilaymiz (faqat ogohlantirish)
  function _flagDuplicates(items) {
    const arr = items.filter(s => s.status === 'completed');
    const ts = (v) => new Date(String(v || '').replace(' ', 'T')).getTime();
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        const a = arr[i], b = arr[j];
        if (a.customer_name === b.customer_name && Number(a.total_amount) === Number(b.total_amount) && a.payment_type === b.payment_type
            && Math.abs(ts(a.created_at) - ts(b.created_at)) <= 120000) {
          a._dup = true; b._dup = true;
        }
      }
    }
  }

  // Internet bor paytda oxirgi sotuvlarning tafsilotini fonda saqlaymiz (oflayn "Ko'rish" va chek uchun)
  let _prefetching = false;
  async function _prefetchDetails(items) {
    if (_prefetching) return;
    _prefetching = true;
    try {
      const cached = new Map((await Journal.all()).map(r => [String(r.id), r]));
      const todo = items.filter(s => s.id != null && !(cached.get(String(s.id)) || {})._detail).slice(0, 30);
      for (const s of todo) {
        if (!navigator.onLine) break;
        try { await Journal.setDetail(s.id, await API.sales.get(s.id)); }
        catch (e) { if (Journal.isNet(e)) break; }
        await new Promise(r => setTimeout(r, 120));
      }
    } finally { _prefetching = false; }
  }

  async function load(eOrPage) {
    if (typeof eOrPage === 'number') {
      currentPage = eOrPage;
    } else {
      currentPage = 1; // filter o'zgarganda yoki oddiy yangilanganda 1-sahifaga qaytish
    }

    const today = (new Date(Date.now() - new Date().getTimezoneOffset() * 60000)).toISOString().split('T')[0];
    const dfEl  = document.getElementById('sales-date-from');
    const dtEl  = document.getElementById('sales-date-to');
    if (!dfEl.value) dfEl.value = today;
    if (!dtEl.value) dtEl.value = today;

    const df = dfEl.value;
    const dt = dtEl.value;
    const st = document.getElementById('sales-status-filter').value;

    const params = { page: currentPage, limit: PAGE_LIMIT, with_total: true };
    if (df) params.date_from = df;
    if (dt) params.date_to   = dt;
    if (st) params.status    = st;

    const tbody = document.getElementById('sales-tbody');
    tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;padding:20px;color:var(--text2)">${_t('common.loading_plain', 'Yuklanmoqda...')}</td></tr>`;

    try {
      const [resp, localRows] = await Promise.all([
        API.sales.list(params),
        _localPending(),
      ]);

      let items = [];
      if (Array.isArray(resp)) {
        items = resp;
        totalItems = resp.length;
      } else if (resp && Array.isArray(resp.items)) {
        items = resp.items;
        totalItems = resp.total || resp.count || items.length;
      } else if (resp && Array.isArray(resp.results)) {
        items = resp.results;
        totalItems = resp.count || items.length;
      } else {
        items = [];
        totalItems = 0;
      }

      totalPages = Math.ceil(totalItems / PAGE_LIMIT) || 1;
      _offline = false;
      _flagDuplicates(items);
      Journal.upsertMany(items).then(() => _prefetchDetails(items));

      // Mahalliy sotuvlarni faqat 1-sahifada (va holat filtri yo'q bo'lsa) ko'rsatamiz
      const _local = (currentPage === 1 && !st) ? localRows : [];
      const _srv = [...items];

      displayData = [..._local, ..._mergeSplitSales(_srv)];
      data = [..._local, ..._srv];
      render();
    } catch (e) {
      const localRows = await _localPending();
      if (Journal.isNet(e)) {
        // Internet yo'q — saqlangan jurnal + yuborilmagan (oflayn) sotuvlar
        const cached = await Journal.query({ from: df, to: dt, status: st });
        totalItems = cached.length;
        totalPages = Math.ceil(cached.length / PAGE_LIMIT) || 1;
        const pageRows = cached.slice((currentPage - 1) * PAGE_LIMIT, currentPage * PAGE_LIMIT);
        const _local = (currentPage === 1 && !st) ? localRows : [];
        _offline = true;
        displayData = [..._local, ...pageRows];
        data = displayData;
        render();
        return;
      }
      data = localRows;
      displayData = localRows;
      if (localRows.length) render();
      else tbody.innerHTML = `<tr><td colspan="11" style="color:var(--red);padding:16px">${esc(e.message)}</td></tr>`;
    }
  }

  function _debt(s) {
    const explicit = s.debt || s.debt_amount || s.remaining_amount || s.balance || 0;
    if (explicit > 0) return explicit;
    return Math.max(0, (s.total_amount || 0) - (s.paid_amount || 0));
  }

  // Sotuvlarni birlashtirish O'CHIRILDI — har bir sotuv alohida ko'rinishi kerak
  // (birlashtirilgan chek noto'g'ri summa va 2 mahsulotni bitta chekda ko'rsatib yuborgan)
  function _mergeSplitSales(arr) {
    return arr;
  }

  function render() {
    const tbody = document.getElementById('sales-tbody');
    const pagination = document.getElementById('sales-pagination');
    const pageInfo = document.getElementById('sales-page-info');
    
    if (pagination) {
      if (totalPages > 1) {
        pagination.style.display = 'flex';
        if (pageInfo) pageInfo.textContent = _t('sales.page_x', `Sahifa: ${currentPage} / ${totalPages}`, { cur: currentPage, total: totalPages });
        document.getElementById('sales-prev-btn').disabled = (currentPage === 1);
        document.getElementById('sales-next-btn').disabled = (currentPage === totalPages);
      } else {
        pagination.style.display = 'none';
      }
    }

    if (!displayData.length) {
      tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;padding:20px;color:var(--text2)">${_t('sales.empty', "Sotuvlar yo'q")}</td></tr>`;
      document.getElementById('sales-total-badge').textContent = '';
      return;
    }
    const total = displayData.reduce((s, x) => s + (x.status === 'completed' ? (Number(x.total_amount)||0) : 0), 0);

    let badgeText = (_offline ? _t('sales.badge_off', "Oflayn rejim: saqlangan ma'lumotlar | ") : '')
      + _t('sales.badge_main', `Jami: ${fmt(total)} | ${displayData.length} ta sotuv`, { total: fmt(total), n: displayData.length });
    if (totalItems > displayData.length) badgeText += _t('sales.badge_all', ` (barchasi ${totalItems} ta)`, { total: totalItems });
    const _unsent = displayData.filter(x => x._isLocal);
    if (_unsent.length) {
      const unsentSum = fmt(_unsent.reduce((s, x) => s + (Number(x.total_amount) || 0), 0));
      badgeText += _t('sales.badge_unsent', ` | Yuborilmagan: ${_unsent.length} ta (${unsentSum})`, { n: _unsent.length, sum: unsentSum });
    }
    document.getElementById('sales-total-badge').textContent = badgeText;

    tbody.innerHTML = displayData.map((s, i) => {
      const displayIndex = (currentPage - 1) * PAGE_LIMIT + i + 1;
      const isPending = s.status === 'pending';
      const isSyncing = s._isLocal === true;
      const isMerged  = s._isMerged === true;
      const rowBg = s._failed 
        ? ';background:rgba(239,68,68,.08);border-left:3px solid #ef4444' 
        : isSyncing
        ? ';background:rgba(59,130,246,.04);border-left:3px solid #3b82f6'
        : isPending ? ';background:rgba(245,158,11,.04)' : '';

      const numCell = isMerged
        ? `<strong style="font-size:14px">${esc(s.number)}</strong><span title="${_t('sales.merged_hint', 'Birlashtirilgan chek', { n: 2 })}" style="margin-left:4px;font-size:11px;color:var(--accent)">🔗</span>`
        : `<strong style="font-size:14px">${esc(s.number)}</strong>`;

      let actionBtns;
      const _btn = 'min-width:44px;height:44px;border:1px solid var(--border);border-radius:8px;background:var(--bg2);cursor:pointer;font-size:18px;display:flex;align-items:center;justify-content:center';
      if (isSyncing) {
        const retryBtn = s._failed ? `
            <button onclick="Sales.retryOfflineSale(${s.id.replace('local_', '')})" title="${_t('sales.retry_btn', 'Qayta urinish')}"
              style="min-width:44px;height:44px;border:1.5px solid var(--red);border-radius:8px;background:rgba(239,68,68,.08);cursor:pointer;font-size:18px;display:flex;align-items:center;justify-content:center;color:var(--red)">🔄</button>` : '';
        actionBtns = `${retryBtn}
            <button onclick="Sales.viewDetail('${s.id}')" title="${_t('sales.view_btn', "Ko'rish")}" style="${_btn}">👁</button>
            <button onclick="Sales.printReceipt('${s.id}')" title="${_t('sales.receipt_btn', 'Chek')}" style="${_btn}">🖨</button>`;
      } else if (isMerged) {
        actionBtns = `
          <button onclick="Sales.viewMergedDetail(${s._ids[0]},${s._ids[1]})" title="${_t('sales.view_btn', "Ko'rish")}"
            style="min-width:44px;height:44px;border:1px solid var(--border);border-radius:8px;background:var(--bg2);cursor:pointer;font-size:18px;display:flex;align-items:center;justify-content:center">👁</button>
          <button onclick="Sales.printMergedReceipt(${s._ids[0]},${s._ids[1]})" title="${_t('sales.receipt_btn', 'Chek')}"
            style="min-width:44px;height:44px;border:1px solid var(--border);border-radius:8px;background:var(--bg2);cursor:pointer;font-size:18px;display:flex;align-items:center;justify-content:center">🖨</button>`;
      } else {
        const confirmBtn = isPending ? `
          <button onclick="Sales.editPending(${s.id})" title="${_t('sales.edit_pos_btn', 'Tahrirlash')}"
            style="min-width:44px;height:44px;border:1.5px solid var(--orange);border-radius:8px;background:rgba(245,158,11,.08);cursor:pointer;font-size:18px;display:flex;align-items:center;justify-content:center;color:var(--orange)">✏️</button>` : '';
        actionBtns = `
          ${confirmBtn}
          <button onclick="Sales.viewDetail('${s.id}')" title="${_t('sales.view_btn', "Ko'rish")}"
            style="min-width:44px;height:44px;border:1px solid var(--border);border-radius:8px;background:var(--bg2);cursor:pointer;font-size:18px;display:flex;align-items:center;justify-content:center">👁</button>
          <button onclick="Sales.printReceipt('${s.id}')" title="${_t('sales.receipt_btn', 'Chek')}"
            style="min-width:44px;height:44px;border:1px solid var(--border);border-radius:8px;background:var(--bg2);cursor:pointer;font-size:18px;display:flex;align-items:center;justify-content:center">🖨</button>`;
      }

      const statusCell = isSyncing
        ? _localBadge(s)
        : statusBadge(s.status) + (s._dup ? ` <span class="badge badge-yellow" title="${_t('sales.dup_tip', "Shu mijoz, shu summa, 2 daqiqa ichida — takror bo'lishi mumkin")}">${_t('sales.dup_badge', 'Takror?')}</span>` : '');

      return `
      <tr style="font-size:14px${rowBg}">
        <td style="padding:12px 8px">${isSyncing ? '—' : displayIndex}</td>
        <td class="td-mono" style="padding:12px 8px">${numCell}</td>
        <td style="padding:12px 8px;font-size:14px">${esc(s.cashier_name||'—')}</td>
        <td style="padding:12px 8px;font-size:14px">${esc(s.customer_name||'—')}</td>
        <td style="padding:12px 8px"><strong style="font-size:15px">${fmtNum(s.total_amount)}</strong></td>
        <td style="padding:12px 8px;color:var(--green);font-size:14px">${fmtNum(s.paid_amount)}</td>
        <td style="padding:12px 8px;font-size:14px;color:${_debt(s)>0?'var(--red)':'var(--text2)'}">${_debt(s)>0?fmtNum(_debt(s)):'—'}</td>
        <td style="padding:12px 8px;font-size:14px">${payLabel(s.payment_type)}</td>
        <td style="padding:12px 8px">${statusCell}</td>
        <td style="padding:12px 8px;font-size:12px;color:var(--text2)">${fmtDate(s.created_at)}</td>
        <td style="padding:8px"><div style="display:flex;gap:6px">${actionBtns}</div></td>
      </tr>`;
    }).join('');
  }

  // Birlashtirilgan (merged) sotuvni ko'rish
  async function viewMergedDetail(id1, id2) {
    try {
      const [s1, s2] = await Promise.all([API.sales.get(id1), API.sales.get(id2)]);
      const l1 = data.find(x => x.id === id1);
      if (!s1.customer_name && l1?.customer_name) s1.customer_name = l1.customer_name;
      if (!s1.cashier_name  && l1?.cashier_name)  s1.cashier_name  = l1.cashier_name;

      const allItems   = [...(s1.items||[]), ...(s2.items||[])];
      const totalAmt   = (Number(s1.total_amount)||0) + (Number(s2.total_amount)||0);
      const paidAmt    = (Number(s1.paid_amount) ||0) + (Number(s2.paid_amount) ||0);
      const debtAmt    = _debt(s1) + _debt(s2);
      const discAmt    = (Number(s1.discount_amount)||0) + (Number(s2.discount_amount)||0);
      const custName   = s1.customer_name || s1.customer?.name || '—';
      const cashier    = s1.cashier_name  || s1.cashier?.name  || '—';

      const itemsHtml = allItems.map(i => {
        const qty   = i.quantity ?? i.qty ?? 0;
        const price = i.unit_price ?? i.price ?? 0;
        const sum   = i.total ?? (qty * price);
        return `<tr><td>${i.name||'—'}</td><td style="text-align:center">${qty} ${i.unit||''}</td><td style="text-align:right">${fmtNum(price)}</td><td style="text-align:right">${fmtNum(sum)}</td></tr>`;
      }).join('');

      Modal.show(_t('sales.merged_view_title', `📋 Sotuv (birlashtirilgan)`), `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;font-size:12px">
          <div><span style="color:var(--text2)">${_t('common.cashier', 'Kassir')}:</span> ${cashier}</div>
          <div><span style="color:var(--text2)">${_t('common.customer', 'Mijoz')}:</span> ${custName}</div>
          <div><span style="color:var(--text2)">${_t('common.date', 'Sana')}:</span> ${fmtDate(s1.created_at)}</div>
          <div><span style="color:var(--text2)">${_t('sales.th_pay', "To'lov")}:</span> ${payLabel(s1.payment_type)}</div>
        </div>
        <table style="margin-bottom:10px">
          <thead><tr><th>${_t('common.product', 'Tovar')}</th><th>${_t('common.qty', 'Miqdor')}</th><th style="text-align:right">${_t('common.price', 'Narx')}</th><th style="text-align:right">${_t('common.amount', 'Summa')}</th></tr></thead>
          <tbody>${itemsHtml}</tbody>
        </table>
        <div style="border-top:1px solid var(--border);padding-top:8px;display:flex;flex-direction:column;gap:4px;font-size:13px">
          ${discAmt>0?`<div style="display:flex;justify-content:space-between"><span style="color:var(--text2)">${_t('sales.discount', 'Chegirma')}:</span><span style="color:var(--orange)">-${fmt(discAmt)}</span></div>`:''}
          <div style="display:flex;justify-content:space-between"><span style="color:var(--text2)">${_t('common.total', 'Jami')}:</span><strong>${fmt(totalAmt)}</strong></div>
          <div style="display:flex;justify-content:space-between"><span style="color:var(--text2)">${_t('sales.paid', "To'langan")}:</span><span style="color:var(--green)">${fmt(paidAmt)}</span></div>
          ${debtAmt>0?`<div style="display:flex;justify-content:space-between"><span style="color:var(--text2)">${_t('common.debt', 'Qarz')}:</span><span style="color:var(--red)">${fmt(debtAmt)}</span></div>`:''}
        </div>`,
        [
          { label: _t('sales.receipt_btn', '🖨 Chek'), cls: 'btn-primary', fn: () => { printMergedReceipt(id1, id2); Modal.close(); } },
          { label: _t('common.close', 'Yopish'), cls: 'btn-secondary', fn: Modal.close },
        ]
      );
    } catch(e) { Toast.error(e.message); }
  }

  // Birlashtirilgan sotuvni chop etish
  async function printMergedReceipt(id1, id2) {
    try {
      const [r1, r2] = await Promise.all([API.sales.receipt(id1), API.sales.receipt(id2)]);
      const l1 = data.find(x => x.id === id1);
      const combined = {
        ...r1,
        items:        [...(r1.items||[]), ...(r2.items||[])],
        total_amount: (Number(r1.total_amount)||0) + (Number(r2.total_amount)||0),
        total:        (Number(r1.total||r1.total_amount)||0) + (Number(r2.total||r2.total_amount)||0),
        paid_amount:  (Number(r1.paid_amount)||0)  + (Number(r2.paid_amount)||0),
        paid:         (Number(r1.paid||r1.paid_amount)||0) + (Number(r2.paid||r2.paid_amount)||0),
        debt_amount:  (_debt(r1) + _debt(r2)),
        debt:         (_debt(r1) + _debt(r2)),
        discount_amount: (Number(r1.discount_amount)||0) + (Number(r2.discount_amount)||0),
        discount:     (Number(r1.discount||r1.discount_amount)||0) + (Number(r2.discount||r2.discount_amount)||0),
        customer_name: r1.customer_name || l1?.customer_name,
        cashier:       r1.cashier || l1?.cashier_name,
        paid_cash:    (Number(r1.paid_cash)||0)    + (Number(r2.paid_cash)||0),
        paid_card:    (Number(r1.paid_card)||0)    + (Number(r2.paid_card)||0),
        paid_uzcard:  (Number(r1.paid_uzcard)||0)  + (Number(r2.paid_uzcard)||0),
        paid_humo:    (Number(r1.paid_humo)||0)    + (Number(r2.paid_humo)||0),
        paid_click:   (Number(r1.paid_click)||0)   + (Number(r2.paid_click)||0),
      };
      const tmpl  = DB.get('receiptTemplate', {});
      const width = DB.get('printerWidth', '76mm');
      const pName = DB.get('printerName', '') || undefined;
      const html  = POS.buildReceiptHtml(combined, tmpl, width);
      if (window.electron) {
        window.electron.print.receipt(html, width, pName)
          .then(res => { if (res && !res.success) Toast.error(_t('pos.receipt_err', 'Chek chiqarilmadi: ' + (res.failureReason || ''), { err: res.failureReason || '' })); })
          .catch(() => {});
      } else {
        const px = width === '58mm' ? 240 : 320;
        const w = window.open('', '_blank', `width=${px},height=700,menubar=no,toolbar=no`);
        if (!w) { Toast.error(_t('common.popup_blocked', 'Pop-up bloklangan')); return; }
        w.document.open(); w.document.write(html); w.document.close();
        setTimeout(() => { w.focus(); w.print(); }, 400);
      }
    } catch(e) { Toast.error(_t('common.error_prefix', 'Xato: ') + e.message); }
  }

  // Yuborilmagan (oflayn) sotuv holati belgisi
  function _localBadge(s) {
    const t = s._error ? ` title="${esc(s._error)}"` : '';
    if (s._state === 'failed') return `<span class="badge badge-red"${t}>${_t('sales.local_failed', 'Yuborilmadi')}</span>`;
    if (s._state === 'shift')  return `<span class="badge badge-yellow"${t}>${_t('sales.local_shift', 'Smena kutilmoqda')}</span>`;
    if (s._state === 'retry')  return `<span class="badge badge-yellow"${t}>${_t('sales.local_retry', `Qayta urinish ${s._retries}`, { n: s._retries })}</span>`;
    return `<span class="badge badge-blue">${_t('sales.local_pending', 'Oflayn · yuborilmagan')}</span>`;
  }

  async function _localSale(id) {
    const localId = Number(String(id).replace('local_', ''));
    const rows = await DB.idbGetAll('offline_sales');
    const ls = (rows || []).find(x => x.local_id === localId);
    if (!ls) return null;
    const b = ls.body || {}, m = ls.meta || {};
    const row = (await _localPending()).find(x => x.id === 'local_' + localId) || {};
    return {
      ...b,
      _local: true, _state: row._state, _retries: row._retries, _error: row._error,
      status: 'syncing',
      number: m.number || m.receipt_number || 'OFLAYN',
      created_at: ls.created_at,
      customer_name: m.customer_name || b.customer_name || '—',
      cashier_name: m.cashier || (DB.get('user') || {}).name || '—',
      total_amount: m.total ?? row.total_amount,
      paid_amount: m.paid_amount ?? b.paid_amount,
      debt_amount: m.debt_amount ?? b.debt_amount,
      discount_amount: m.discount ?? b.discount_amount,
      items: (m.items && m.items.length) ? m.items : (b.items || []),
      _meta: m,
    };
  }

  async function viewDetail(id) {
    try {
      let s;
      let offlineNote = '';
      let cachedRow = null;
      if (String(id).startsWith('local_')) {
        s = await _localSale(id);
        if (!s) { Toast.error(_t('sales.not_found', "Sotuv topilmadi")); return; }
        offlineNote = s._state === 'failed'
          ? _t('sales.off_failed', `Serverga yuborilmadi: ${esc(s._error || "noma'lum xato")}`, { err: esc(s._error || _t('ret.unknown_item', "noma'lum")) })
          : (s._state === 'shift' ? _t('sales.off_shift', `Server smena ochilishini kutyapti: ${esc(s._error || '')}`, { err: esc(s._error || '') }) : _t('sales.off_pending', 'Bu sotuv oflayn qilingan va internet paydo bo\'lganda serverga yuboriladi.'));
      } else {
        try {
          s = await API.sales.get(id);
          Journal.setDetail(id, s);
        } catch (e) {
          if (!Journal.isNet(e)) throw e;
          cachedRow = await Journal.get(id);
          if (!cachedRow) throw e;
          s = cachedRow._detail || { ...cachedRow, items: [] };
          offlineNote = _t('sales.off_cached', "Oflayn rejim: saqlangan ma'lumot") + ((s.items || []).length ? '' : _t('sales.off_no_items', " (tovarlar ro'yxati hali yuklanmagan — internet bilan bir marta oching)"));
        }
      }

      const listItem = data.find(x => String(x.id) === String(id)); // list da customer_name bor
      // Detail API mijoz nomini qaytarmasligi mumkin — ro'yxatdan olamiz
      if (!s.customer_name && listItem?.customer_name) s.customer_name = listItem.customer_name;
      if (!s.cashier_name  && listItem?.cashier_name)  s.cashier_name  = listItem.cashier_name;

      const isPending = s.status === 'pending' && !s._local;
      // Qaytarilgan tovarlar: "Qaytarildi" ustuni (to'liq qaytgani chizilgan) va pastda qaytarish hujjatlari
      const anyRet = (s.items || []).some(i => Number(i.returned_quantity) > 0);
      const itemsHtml = (s.items || []).map(i => {
        const name  = i.name || i.product_name || i.item_name || i.title || (_t('common.product', 'Tovar') + ' #' + (i.product_id ?? ''));
        const qty   = i.quantity ?? i.qty ?? 0;
        const price = i.unit_price ?? i.price ?? 0;
        const sum   = i.total ?? i.subtotal ?? Math.round(qty * price);
        const rq    = Number(i.returned_quantity) || 0;
        const full  = rq > 0 && rq >= Number(qty);
        const retTd = anyRet ? `<td style="text-align:center;font-weight:700;color:var(--orange)">${rq > 0 ? fmtNum(rq) : '—'}</td>` : '';
        return `<tr${full ? ' style="background:rgba(249,115,22,.08)"' : ''}><td${full ? ' style="text-decoration:line-through;color:var(--text3)"' : ''}>${esc(name)}</td><td style="text-align:center">${fmtNum(Number(qty))}</td>${retTd}<td style="text-align:right">${fmtNum(price)}</td><td style="text-align:right">${fmtNum(sum)}</td></tr>`;
      }).join('');
      const returnsHtml = (Array.isArray(s.returns) ? s.returns : []).map(r => {
        const debtPart = Number(r.total_amount) - Number(r.paid_amount);
        const meta = [fmtDate(r.created_at), r.cashier_name ? esc(r.cashier_name) : '',
          Number(r.paid_amount) > 0 ? `${payLabel(r.payment_type)} ${fmt(r.paid_amount)}` : '',
          debtPart > 0.01 ? `${_t('sales.ret_from_debt', 'Qarzdan')} -${fmt(debtPart)}` : ''].filter(Boolean).join(' · ');
        const what = (r.items || []).map(x => `${esc(x.product_name)}: ${fmtNum(Number(x.quantity))}`).join(', ');
        return `<div style="padding:8px 12px;border-top:1px solid rgba(249,115,22,.25);font-size:12px">
            <div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(r.number || '')}</b><b style="color:var(--orange)">-${fmt(r.total_amount)}</b></div>
            <div style="color:var(--text2);margin-top:2px">${meta}</div>
            <div style="margin-top:3px">${what}</div></div>`;
      }).join('');
      const custName = s.customer_name || (s.customer && s.customer.name) ||
                       s.client_name || s.buyer_name || s.buyer || '—';
      const cashierName = s.cashier_name || (s.cashier && s.cashier.name) || s.seller_name || '—';
      const fiscalSign = s.fiscal_sign || (cachedRow && cachedRow._receipt && cachedRow._receipt.fiscal_sign) || (s._meta && s._meta.fiscal_sign) || '';

      const actions = [];
      if (isPending) {
        actions.push({ label: _t('sales.confirm_btn', '✅ Tasdiqlash'), cls: 'btn-success', fn: () => { Modal.close(); confirmPending(id); } });
      }
      actions.push({ label: _t('sales.receipt_btn', '🖨 Chek'), cls: 'btn-primary', fn: () => { printReceipt(id); Modal.close(); } });
      actions.push({ label: _t('common.close', 'Yopish'), cls: 'btn-secondary', fn: Modal.close });

      const holat = s._local ? _localBadge({ _state: s._state, _retries: s._retries, _error: s._error }) : statusBadge(s.status);

      Modal.show(`📋 ${_t('sales.sale_prefix', 'Sotuv:')} ${s.number}`, `
        ${isPending ? `<div style="background:rgba(245,158,11,.12);border:1px solid #f59e0b;border-radius:8px;padding:10px 14px;margin-bottom:12px;font-size:12px;color:#92400e;font-weight:700">${_t('sales.pending_warn', '⏳ Bu sotuv tasdiqlash kutmoqda')}</div>` : ''}
        ${offlineNote ? `<div style="background:#eaf1ff;border:1px solid #cfdcf3;border-radius:10px;padding:10px 14px;margin-bottom:12px;font-size:13px;color:#0450d6;font-weight:600">${offlineNote}</div>` : ''}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;font-size:12px">
          <div><span style="color:var(--text2)">${_t('common.cashier', 'Kassir')}:</span> ${esc(cashierName)}</div>
          <div><span style="color:var(--text2)">${_t('common.customer', 'Mijoz')}:</span> ${esc(custName)}</div>
          <div><span style="color:var(--text2)">${_t('common.date', 'Sana')}:</span> ${fmtDate(s.created_at)}</div>
          <div><span style="color:var(--text2)">${_t('sales.th_pay', "To'lov")}:</span> ${payLabel(s.payment_type)}</div>
          <div><span style="color:var(--text2)">${_t('common.status', 'Holat')}:</span> ${holat}</div>
          ${fiscalSign ? `<div><span style="color:var(--text2)">${_t('sales.fiscal_sign', 'Fiskal belgi:')}</span> ${esc(fiscalSign)}</div>` : ''}
          ${s.note && !s._local ? `<div><span style="color:var(--text2)">${_t('sales.note_lbl', 'Izoh:')}</span> ${esc(s.note)}</div>` : ''}
        </div>
        <table style="margin-bottom:10px">
          <thead><tr><th>${_t('common.product', 'Tovar')}</th><th>${_t('common.qty', 'Miqdor')}</th>${anyRet ? `<th style="text-align:center;color:var(--orange)">${_t('sales.returned_col', 'Qaytarildi')}</th>` : ''}<th style="text-align:right">${_t('common.price', 'Narx')}</th><th style="text-align:right">${_t('common.amount', 'Summa')}</th></tr></thead>
          <tbody>${itemsHtml || `<tr><td colspan="${anyRet ? 5 : 4}" style="text-align:center;color:var(--text3);padding:14px">${_t('sales.no_items_row', "Tovarlar ro'yxati mavjud emas")}</td></tr>`}</tbody>
        </table>
        <div style="border-top:1px solid var(--border);padding-top:8px;display:flex;flex-direction:column;gap:4px;font-size:13px">
          ${s.discount_amount > 0 ? `<div style="display:flex;justify-content:space-between"><span style="color:var(--text2)">${_t('sales.discount', 'Chegirma')}:</span><span style="color:var(--orange)">-${fmt(s.discount_amount)}</span></div>` : ''}
          <div style="display:flex;justify-content:space-between"><span style="color:var(--text2)">${_t('common.total', 'Jami')}:</span><strong>${fmt(s.total_amount)}</strong></div>
          <div style="display:flex;justify-content:space-between"><span style="color:var(--text2)">${_t('sales.paid', "To'langan")}:</span><span style="color:var(--green)">${fmt(s.paid_amount)}</span></div>
          ${_debt(s) > 0 ? `<div style="display:flex;justify-content:space-between"><span style="color:var(--text2)">${_t('common.debt', 'Qarz')}:</span><span style="color:var(--red)">${fmt(_debt(s))}</span></div>` : ''}
        </div>
        ${returnsHtml ? `<div id="sale-returns" style="margin-top:12px;border:1px solid rgba(249,115,22,.35);border-radius:10px;overflow:hidden">
          <div style="background:rgba(249,115,22,.1);padding:6px 12px;font-size:11px;font-weight:800;color:var(--orange);text-transform:uppercase">${_t('sales.returns_title', 'Qaytarishlar')} (${s.returns.length})</div>${returnsHtml}</div>` : ''}`,
        actions
      );
    } catch (e) { Toast.error(e.message); }
  }

  // ── CONFIRM PENDING SALE ──────────────────────────────────────────────────
  async function confirmPending(id) {
    const s = data.find(x => x.id === id) || await API.sales.get(id).catch(() => null);
    if (!s) { Toast.error(_t('sales.not_found', 'Sotuv topilmadi')); return; }
    const total = s.total_amount || 0;

    Modal.show(_t('sales.confirm_title', '✅ Sotuvni tasdiqlash'), _buildConfirmHtml(s, total), [
      { label: _t('sales.confirm_btn', '✅ Tasdiqlash'), cls: 'btn-success', fn: () => _doConfirm(id, total) },
      { label: _t('common.cancel', 'Bekor'), cls: 'btn-secondary', fn: Modal.close }
    ]);

    setTimeout(() => {
      const el = document.getElementById('cf-cash');
      if (el) { el.value = total; _cfCalc(total); el.focus(); el.select(); }
    }, 50);
  }

  function _buildConfirmHtml(s, total) {
    return `
      <div style="background:var(--bg3);border-radius:8px;padding:12px 14px;margin-bottom:14px;font-size:13px">
        <div style="display:flex;justify-content:space-between;margin-bottom:5px">
          <span style="color:var(--text2)">${_t('sales.sale_prefix', 'Sotuv:')}</span><strong>${esc(s.number || '—')}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;margin-bottom:5px">
          <span style="color:var(--text2)">${_t('common.customer', 'Mijoz')}:</span><strong>${esc(s.customer_name || '—')}</strong>
        </div>
        <div style="display:flex;justify-content:space-between">
          <span style="color:var(--text2)">${_t('sales.subtotal', 'Jami summa')}:</span>
          <strong style="color:var(--accent);font-size:16px">${fmt(total)}</strong>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        <div class="cf-pay-row">
          <label>${_t('pay.cash', 'Naqd')}</label>
          <input type="number" id="cf-cash" placeholder="0" oninput="Sales._cfCalc(${total})"/>
        </div>
        <div class="cf-pay-row">
          <label>${_t('pay.card', 'Karta')}</label>
          <input type="number" id="cf-card" placeholder="0" oninput="Sales._cfCalc(${total})"/>
        </div>
        <div class="cf-pay-row">
          <label>Click/Payme</label>
          <input type="number" id="cf-online" placeholder="0" oninput="Sales._cfCalc(${total})"/>
        </div>
        <div class="cf-pay-row">
          <label>${_t('common.debt', 'Qarz')}</label>
          <input type="number" id="cf-debt" placeholder="0" oninput="Sales._cfCalc(${total})"/>
        </div>
        <div style="display:flex;justify-content:space-between;padding:10px 12px;background:var(--bg3);border-radius:6px;margin-top:4px;border:1px solid var(--border)">
          <span style="font-size:12px;font-weight:700;color:var(--text2)">${_t('sales.remaining_lbl', 'Qoldi:')}</span>
          <span id="cf-remaining" style="font-weight:800;color:var(--red)">${fmt(total)}</span>
        </div>
      </div>`;
  }

  function _cfCalc(total) {
    const cash   = parseFloat(document.getElementById('cf-cash')?.value)   || 0;
    const card   = parseFloat(document.getElementById('cf-card')?.value)   || 0;
    const online = parseFloat(document.getElementById('cf-online')?.value) || 0;
    const debt   = parseFloat(document.getElementById('cf-debt')?.value)   || 0;
    const remaining = Math.max(0, total - cash - card - online - debt);
    const el = document.getElementById('cf-remaining');
    if (el) {
      el.textContent = fmt(remaining);
      el.style.color = remaining > 0 ? 'var(--red)' : 'var(--green)';
    }
  }

  async function _doConfirm(id, total) {
    const cash   = parseFloat(document.getElementById('cf-cash')?.value)   || 0;
    const card   = parseFloat(document.getElementById('cf-card')?.value)   || 0;
    const online = parseFloat(document.getElementById('cf-online')?.value) || 0;
    const debt   = parseFloat(document.getElementById('cf-debt')?.value)   || 0;
    const paid   = cash + card + online;

    if (paid === 0 && debt === 0) {
      Toast.error(_t('sales.enter_pay_err', "To'lov yoki qarz miqdorini kiriting"));
      return;
    }
    if (paid + debt < total) {
      Toast.error(_t('sales.short_pay_err', `Summa yetarli emas: ${fmt(total - paid - debt)} qoldi`, { rem: fmt(total - paid - debt) }));
      return;
    }

    const filledTypes = [];
    if (cash > 0)   filledTypes.push('cash');
    if (card > 0)   filledTypes.push('card');
    if (online > 0) filledTypes.push('click');

    let paymentType = 'cash';
    if (filledTypes.length > 1) paymentType = 'mixed';
    else if (filledTypes.length === 1) paymentType = filledTypes[0];
    else if (debt > 0) paymentType = 'debt';

    try {
      await API.sales.update(id, {
        status:          'completed',
        payment_type:    paymentType,
        paid_amount:     paid,
        debt_amount:     debt,
        paid_cash:       cash,
        paid_card:       card,
        paid_click:      online,
      });
      Modal.close();
      Toast.success(_t('pos.sale_confirmed', '✅ Sotuv tasdiqlandi!'));
      load();
    } catch (e) { Toast.error(_t('common.error_prefix', 'Xato: ') + e.message); }
  }

  // Chekni chop etish: internet bo'lsa serverdan, bo'lmasa saqlangan ma'lumotdan (oflayn ham ishlaydi)
  async function printReceipt(id) {
    try {
      let receipt = null;

      if (String(id).startsWith('local_')) {
        const ls = await _localSale(id);
        if (!ls) { Toast.error(_t('sales.not_found', 'Sotuv topilmadi')); return; }
        receipt = { ...Journal.receiptFromSale(ls), ...(ls._meta || {}) };
        if (!(receipt.items || []).length) { Toast.error(_t('sales.off_no_items_print', "Bu chek uchun tovar ma'lumotlari saqlanmagan")); return; }
      } else {
        try {
          receipt = await API.sales.receipt(id);

          // Fetch full sale to retrieve note field if it exists
          const fullSale = await API.sales.get(id).catch(() => null);
          if (fullSale) {
            if (fullSale.note) receipt.note = fullSale.note;
            if (fullSale.fiscal_sign && !receipt.fiscal_sign) { receipt.fiscal_sign = fullSale.fiscal_sign; receipt.qr_code_url = fullSale.fiscal_qr_url || receipt.qr_code_url; }
            Journal.setDetail(id, fullSale);
          }

          // API may not return all fields — merge from list data
          const listItem = data.find(x => String(x.id) === String(id));
          if (listItem) {
            if (!receipt.customer_name) receipt.customer_name = listItem.customer_name;
            if (!receipt.cashier && !receipt.cashier_name) receipt.cashier = listItem.cashier_name;
            if (!receipt.note && listItem.note) receipt.note = listItem.note; // fallback
            // Debt: API often returns 0 or missing — calculate from list totals
            if (!(receipt.debt > 0) && !(receipt.debt_amount > 0)) {
              receipt.debt = _debt(listItem);
              receipt.debt_amount = receipt.debt;
            }
            // Ensure paid_amount is correct for payment row display
            if (!receipt.paid && !receipt.paid_amount) {
              receipt.paid = listItem.paid_amount || 0;
              receipt.paid_amount = receipt.paid;
            }
          }
        } catch (e) {
          if (!Journal.isNet(e)) throw e;
          const c = await Journal.get(id);
          const src = c && (c._receipt || (c._detail && Journal.receiptFromSale(c._detail)));
          if (!src || !(src.items || []).length) {
            Toast.error(_t('sales.off_need_net_print', "Oflayn rejimda bu chekning tovarlari saqlanmagan — internet bilan bir marta oching"));
            return;
          }
          receipt = src;
          Toast.info(_t('sales.off_printing', "Oflayn: saqlangan ma'lumotdan chop etilmoqda"));
        }
      }

      const tmpl        = DB.get('receiptTemplate', {});
      const width       = DB.get('printerWidth', '76mm');
      const printerName = DB.get('printerName', '') || undefined;
      const html = POS.buildReceiptHtml(receipt, tmpl, width);
      if (window.electron) window.electron.print.receipt(html, width, printerName).then(res => {
        if (res && !res.success) Toast.error(_t('pos.receipt_err', 'Chek chiqarilmadi: ' + (res.failureReason || res.error || _t('pos.printer_err', 'Printer xatosi')), { err: res.failureReason || res.error || _t('pos.printer_err', 'Printer xatosi') }));
      }).catch(() => {});
      else {
        const px = width === '58mm' ? 240 : 320;
        const w = window.open('', '_blank', `width=${px},height=700,menubar=no,toolbar=no`);
        if (!w) { Toast.error(_t('common.popup_blocked', 'Pop-up bloklangan')); return; }
        w.document.open(); w.document.write(html); w.document.close();
        setTimeout(() => { w.focus(); w.print(); }, 400);
      }
    } catch (e) { Toast.error(_t('common.error_prefix', 'Xato: ') + e.message); }
  }

  async function editPending(id) {
    try {
      const s = await API.sales.get(id);
      if (!s) { Toast.error(_t('sales.not_found', 'Sotuv topilmadi')); return; }
      
      const listItem = data.find(x => x.id === id);
      if (!s.customer_name && listItem?.customer_name) s.customer_name = listItem.customer_name;
      if (!s.customer_id && listItem?.customer_id) s.customer_id = listItem.customer_id;
      
      App.nav('pos');
      // Give POS page a moment to load before filling the cart
      setTimeout(async () => {
        await POS.loadFromDB();
        await POS.loadPendingSale(s);
      }, 200);
    } catch (e) { Toast.error(e.message); }
  }

  function deleteConfirm(id) {
    const s = data.find(x => x.id === id || x.local_id === id);
    Modal.show(_t('sales.delete_title', "Sotuvni o'chirish"), `<p>${_t('sales.delete_msg', `Sotuv <b>#${s?.number || s?.local_id}</b> ni bekor qilmoqchimisiz?`, { num: s?.number || s?.local_id })}</p>`,
      [{ label: _t('sales.delete_yes', "Ha, o'chirish"), cls: 'btn-danger', fn: async () => { try { await API.sales.del(id); Modal.close(); Toast.success(_t('sales.deleted_ok', "O'chirildi")); load(); } catch (e) { Toast.error(e.message); } } },
       { label: _t('common.cancel_full', 'Bekor qilish'), cls: 'btn-secondary', fn: Modal.close }]
    );
  }

  async function retryOfflineSale(localId) {
    try {
      const offlineSales = await DB.idbGetAll('offline_sales');
      const s = offlineSales.find(x => x.local_id === localId);
      if (s) {
        s.failed = false;
        s.retries = 0;
        await DB.idbPut('offline_sales', s);
        Toast.info(_t('sales.retry_started', 'Qayta yuborish boshlandi...'));
        if (window.Sync && window.Sync.uploadSales) {
          Sync.uploadSales();
        }
        setTimeout(() => load(currentPage), 1000);
      }
    } catch(e) {
      Toast.error(_t('common.error_prefix', 'Xato: ') + e.message);
    }
  }

  return { load, render, viewDetail, printReceipt, deleteConfirm, confirmPending, editPending, _cfCalc, viewMergedDetail, printMergedReceipt,
    prevPage: () => { if (currentPage > 1) load(currentPage - 1); },
    nextPage: () => { if (currentPage < totalPages) load(currentPage + 1); },
    retryOfflineSale
  };
})();
