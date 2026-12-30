// ── Reports Module ─────────────────────────────────────────────────────────
const Reports = (() => {
  const SVG = {
    revenue:  `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>`,
    cash:     `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/></svg>`,
    card:     `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>`,
    cart:     `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>`,
    profit:   `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>`,
    debt:     `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
    transfer: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`,
    people:   `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  };

  const COLORS = {
    green:  { bg: 'rgba(16,185,129,.12)',  icon: '#10b981', val: 'var(--green)'  },
    blue:   { bg: 'rgba(5,96,255,.12)',  icon: '#0560ff', val: 'var(--accent)' },
    purple: { bg: 'rgba(124,58,237,.12)',  icon: '#7c3aed', val: '#7c3aed'       },
    orange: { bg: 'rgba(249,115,22,.12)',  icon: '#f97316', val: 'var(--orange)' },
    red:    { bg: 'rgba(239,68,68,.12)',   icon: '#ef4444', val: 'var(--red)'    },
    teal:   { bg: 'rgba(47,128,255,.12)',  icon: '#2f80ff', val: '#2f80ff'       },
  };

  function isCashier() {
    const role = (DB.get('user', {}).role || '').toLowerCase();
    return ['cashier', 'kassir', 'seller', 'sotuvchi'].includes(role);
  }

  function kpi(svgKey, label, value, colorKey, sub) {
    const c = COLORS[colorKey] || COLORS.blue;
    return `<div class="rep-kpi-card">
      <div class="rep-kpi-ic" style="background:${c.bg};color:${c.icon}">${SVG[svgKey]}</div>
      <div class="rep-kpi-body">
        <div class="rep-kpi-lbl">${label}</div>
        <div class="rep-kpi-val" style="color:${c.val}">${value}</div>
        ${sub ? `<div class="rep-kpi-sub">${sub}</div>` : ''}
      </div>
    </div>`;
  }

  function bigKpi(svgKey, label, value, colorKey, sub) {
    const c = COLORS[colorKey] || COLORS.green;
    return `<div class="rep-kpi-card rep-kpi-big">
      <div class="rep-kpi-ic rep-kpi-ic-big" style="background:${c.bg};color:${c.icon}">${SVG[svgKey]}</div>
      <div class="rep-kpi-body">
        <div class="rep-kpi-lbl">${label}</div>
        <div class="rep-kpi-val rep-kpi-val-big" style="color:${c.val}">${value}</div>
        ${sub ? `<div class="rep-kpi-sub">${sub}</div>` : ''}
      </div>
    </div>`;
  }

  // Barcha sahifalarni yuklaydi (server sukut bo'yicha faqat birinchi sahifani qaytaradi)
  async function fetchAllSales(from, to) {
    const LIMIT = 200;
    const all = [];
    const seen = new Set();
    for (let page = 1; page <= 50; page++) {
      const resp = await API.sales.list({ date_from: from, date_to: to, page, limit: LIMIT });
      const chunk = Array.isArray(resp) ? resp : (resp.items || resp.results || []);
      const fresh = chunk.filter(s => !seen.has(s.id));
      fresh.forEach(s => seen.add(s.id));
      all.push(...fresh);
      if (fresh.length === 0 || chunk.length < LIMIT) break;
    }
    return all;
  }

  // Internet bo'lmasa: saqlangan jurnal + hali yuborilmagan (oflayn) sotuvlardan hisoblaymiz
  let _repOffline = false;
  async function _offlineSales(from, to) {
    const cached = await Journal.query({ from, to });
    const pending = ((await DB.idbGetAll('offline_sales')) || []).map(s => {
      const b = s.body || {}, m = s.meta || {};
      return {
        id: 'local_' + s.local_id, number: m.number || 'OFLAYN', status: 'completed',
        total_amount: m.total ?? 0, payment_type: b.payment_type, paid_amount: b.paid_amount,
        paid_cash: b.paid_cash, paid_card: b.paid_card, paid_uzcard: b.paid_uzcard, paid_humo: b.paid_humo,
        paid_click: b.paid_click, paid_payme: b.paid_payme, paid_uzum: b.paid_uzum,
        debt_amount: b.debt_amount, created_at: Journal.toLocalIso(s.created_at),
      };
    }).filter(r => { const d = r.created_at.slice(0, 10); return (!from || d >= from) && (!to || d <= to); });
    return [...pending, ...cached];
  }

  async function getSales(from, to) {
    try {
      const s = await fetchAllSales(from, to);
      _repOffline = false;
      Journal.upsertMany(s);
      return s;
    } catch (e) {
      if (!Journal.isNet(e)) throw e;
      _repOffline = true;
      return _offlineSales(from, to);
    }
  }

  function _offlineNotice() {
    const el = document.getElementById('report-stats');
    if (_repOffline && el) {
      el.insertAdjacentHTML('afterbegin', `<div class="rep-offline">${_t('rep.offline_note', "Oflayn rejim — saqlangan ma'lumotlar asosida (sof foyda va serverdagi qarzlar ko'rsatilmaydi)")}</div>`);
    }
  }

  // Sotuvdagi to'lov summasi: alohida maydonlar bo'yicha, bo'lmasa to'lov turi bo'yicha
  function paidOf(x, fields, types) {
    const v = fields.reduce((s, k) => s + (Number(x[k]) || 0), 0);
    if (v > 0) return v;
    return types.includes(x.payment_type) ? (Number(x.paid_amount) || 0) : 0;
  }
  const CASH_F = ['paid_cash'], CASH_T = ['cash'];
  const CARD_F = ['paid_card', 'paid_uzcard', 'paid_humo'], CARD_T = ['card', 'uzcard', 'humo'];
  const ONLINE_F = ['paid_click', 'paid_payme', 'paid_uzum'], ONLINE_T = ['click', 'payme', 'uzum'];

  // Hisobotga kiradigan sotuvlar: yakunlangan va qisman qaytarilgan. Qisman qaytarilganda summa va to'lovlar
  // serverdagi sof summaga (qaytarilgani ayirilgan) moslab kamaytiriladi
  function countable(sales) {
    return sales.filter(s => s.status === 'completed' || s.status === 'partial_refund').map(s => {
      const total = Number(s.total_amount) || 0;
      const net = s.status === 'partial_refund' && s.currency_breakdown && s.currency_breakdown.sold
        ? Number(s.currency_breakdown.sold[s.currency_code || 'UZS']) : NaN;
      if (!(net >= 0) || !(total > 0)) return s;
      const k = net / total, r = { ...s, total_amount: net, paid_amount: (Number(s.paid_amount) || 0) * k };
      [...CASH_F, ...CARD_F, ...ONLINE_F].forEach(f => { if (s[f] != null) r[f] = (Number(s[f]) || 0) * k; });
      return r;
    });
  }

  async function load() {
    const today = (new Date(Date.now() - new Date().getTimezoneOffset() * 60000)).toISOString().split('T')[0];
    const from  = document.getElementById('rep-from')?.value || today;
    const to    = document.getElementById('rep-to')?.value   || today;

    const statsEl = document.getElementById('report-stats');
    if (statsEl) statsEl.innerHTML = `<div class="rep-loading">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="animation:spin .8s linear infinite"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
      ${_t('common.loading_plain', 'Yuklanmoqda...')}
    </div>`;

    isCashier() ? await loadCashierView(from, to) : await loadAdminView(from, to);
    _offlineNotice();
  }

  async function loadCashierView(from, to) {
    const debtSection = document.getElementById('report-debts-section');
    if (debtSection) debtSection.style.display = 'none';

    try {
      const sales = await getSales(from, to);
      const done  = countable(sales);
      const total = done.reduce((s, x) => s + (x.total_amount || 0), 0);
      const cash  = done.reduce((s, x) => s + paidOf(x, CASH_F, CASH_T), 0);
      const card  = done.reduce((s, x) => s + paidOf(x, CARD_F, CARD_T), 0);
      const other = done.reduce((s, x) => s + paidOf(x, ONLINE_F, ONLINE_T), 0);
      const debt  = done.reduce((s, x) => s + (x.debt || x.debt_amount || 0), 0);
      const cur   = _cur();

      document.getElementById('report-stats').innerHTML =
        bigKpi('revenue', _t('rep.total_revenue', 'Jami tushum'), fmtNum(total) + ' ' + cur, 'green', _t('rep.sales_sub', '{n} ta sotuv', { n: done.length })) +
        kpi('cart',     _t('rep.sales_count', 'Sotuvlar soni'), _t('rep.count_pcs', '{n} ta', { n: done.length }), 'blue') +
        kpi('cash',     _t('pay.cash', 'Naqd'),          fmtNum(cash)  + ' ' + cur,   'teal') +
        kpi('card',     _t('pay.card', 'Karta'),         fmtNum(card)  + ' ' + cur,   'purple') +
        (other > 0 ? kpi('transfer', _t('nav.online', 'Online'), fmtNum(other) + ' ' + cur, 'orange') : '') +
        (debt  > 0 ? kpi('debt',     _t('common.debt', 'Qarz'),  fmtNum(debt)  + ' ' + cur, 'red')    : '');

      _renderSalesTable(done);
    } catch (e) {
      document.getElementById('report-stats').innerHTML = '';
      Toast.error(_t('rep.load_err', 'Hisobot yuklanmadi: ') + e.message);
    }
  }

  async function loadAdminView(from, to) {
    const debtSection = document.getElementById('report-debts-section');
    if (debtSection) debtSection.style.display = '';

    try {
      const [cashBal, pl, debtResult, resp] = await Promise.all([
        API.finance.cashBalance({ date_from: from, date_to: to }).catch(() => ({})),
        API.finance.profitLoss({ date_from: from, date_to: to }).catch(() => ({})),
        API.finance.customerDebts().catch(() => null),
        getSales(from, to),
      ]);

      // Fallback to local IndexedDB customers if the finance endpoint returns empty or fails
      let debts = debtResult;
      if (!debts) {   // faqat so'rov xato bo'lsa (oflayn); bo'sh javob = filialda qarzdor yo'q
        const localCusts = await DB.idbGetAll('customers').catch(() => []) || [];
        const debtors = localCusts.filter(c => (c.debt_balance || 0) > 0);
        debts = {
          total_debt: debtors.reduce((s, c) => s + (c.debt_balance || 0), 0),
          count:      debtors.length,
          items:      debtors.map(c => ({ name: c.name, phone: c.phone || '', debt: c.debt_balance || 0 })),
        };
      }

      const sales = resp;
      const done  = countable(sales);
      const total = done.reduce((s, x) => s + (x.total_amount || 0), 0);
      const cash  = done.reduce((s, x) => s + paidOf(x, CASH_F, CASH_T), 0);
      const card  = done.reduce((s, x) => s + paidOf(x, CARD_F, CARD_T), 0);
      const debt  = done.reduce((s, x) => s + (x.debt || x.debt_amount || 0), 0);
      const netProfit = pl.net_profit || 0;
      const cur   = _cur();

      document.getElementById('report-stats').innerHTML =
        bigKpi('revenue', _t('rep.total_revenue', 'Jami tushum'),    fmtNum(cashBal.total_income || total) + ' ' + cur, 'green', _t('rep.sales_sub', '{n} ta sotuv', { n: done.length })) +
        (_repOffline ? '' : kpi('profit',   _t('rep.net_profit', 'Sof foyda'), fmtNum(netProfit) + ' ' + cur, netProfit >= 0 ? 'teal' : 'red')) +
        kpi('cart',     _t('rep.sales_count', 'Sotuvlar soni'), _t('rep.count_pcs', '{n} ta', { n: done.length }), 'blue') +
        kpi('cash',     _t('pay.cash', 'Naqd'),             fmtNum(cash) + ' ' + cur, 'teal') +
        kpi('card',     _t('pay.card', 'Karta'),            fmtNum(card) + ' ' + cur, 'purple') +
        (debt > 0         ? kpi('debt',   _t('rep.new_debt', 'Yangi qarz'),    fmtNum(debt) + ' ' + cur, 'red') : '') +
        (debts.total_debt ? kpi('people', _t('rep.total_debt', 'Umumiy qarz'), fmtNum(debts.total_debt) + ' ' + cur, 'red', _t('rep.cust_count', '{n} ta mijoz', { n: debts.count || 0 })) : '');

      _renderSalesTable(done);
      _renderDebtsTable(debts.items || []);
    } catch (e) {
      document.getElementById('report-stats').innerHTML = '';
      Toast.error(_t('rep.load_err', 'Hisobot yuklanmadi: ') + e.message);
    }
  }

  function _renderSalesTable(rows) {
    const tbody = document.getElementById('report-sales-tbody');
    if (!tbody) return;
    tbody.innerHTML = rows.length
      ? rows.map(s => `<tr>
          <td class="td-mono" style="font-size:12px">${esc(s.number)}</td>
          <td><strong>${fmtNum(s.total_amount)}</strong></td>
          <td style="color:var(--text2)">${payLabel(s.payment_type)}</td>
          <td style="font-size:11px;color:var(--text3)">${fmtDate(s.created_at)}</td>
        </tr>`).join('')
      : `<tr><td colspan="4" style="text-align:center;color:var(--text3);padding:16px">${_t('rep.no_sales_row', "Sotuv yo'q")}</td></tr>`;
  }

  function _renderDebtsTable(rows) {
    const tbody = document.getElementById('report-debts-tbody');
    if (!tbody) return;
    const cur = _cur();
    // Server qatorda `debt_balance` yuboradi (oflayn zaxira — `debt`); kattasi tepada
    const amt = d => Number(d.debt ?? d.debt_balance ?? 0) || 0;
    rows = rows.map(d => ({ ...d, debt: amt(d) })).sort((a, b) => b.debt - a.debt);
    tbody.innerHTML = rows.length
      ? rows.map(d => `<tr>
          <td><strong>${esc(d.name)}</strong><br><span style="font-size:11px;color:var(--text3)">${esc(d.phone || '')}</span></td>
          <td style="color:var(--red);font-weight:700">${fmtNum(d.debt)} ${cur}</td>
        </tr>`).join('')
      : `<tr><td colspan="2" style="text-align:center;color:var(--text3);padding:16px">${_t('rep.no_debtors_row', "Qarzdor mijoz yo'q")}</td></tr>`;
  }

  function initDates() {
    const today = (new Date(Date.now() - new Date().getTimezoneOffset() * 60000)).toISOString().split('T')[0];
    const el1 = document.getElementById('rep-from');
    const el2 = document.getElementById('rep-to');
    if (el1) el1.value = today;
    if (el2) el2.value = today;
  }

  return { countable, load, initDates };
})();
