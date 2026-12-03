// ── Kassir smenasi ──────────────────────────────────────────────────────────
// Web "Sotuv" kabi: sotuv ekrani tepasida "Smenani yopish" (yopiq bo'lsa "Smena ochish"), kirganda smena
// yopiq bo'lsa ochish oynasi chiqadi va smena ochilmaguncha sotuv amalga oshmaydi.
// Holat noma'lum bo'lsa (server javob bermadi, oflayn) sotuv to'xtatilmaydi: dorixona oflayn ham sotadi.
const Shift = (() => {
  let _known = false;   // smena holati serverdan (yoki oflaynda oxirgi ma'lum javobdan) aniq

  const current = () => DB.get('currentShift', null);
  const isOpen = () => { const s = current(); return !!(s && s.status === 'open'); };
  const needsOpen = () => _known && !isOpen();

  function set(shift) {
    DB.set('currentShift', shift && shift.status === 'open' ? shift : null);
    _known = true;
    render();
  }

  function reset() { _known = false; render(); }

  // Server 6 soniyada javob bermasa — tarmoq xatosi kabi (kassa kutib qolmasin)
  function _quick(p, ms = 6000) {
    return Promise.race([p, new Promise((_, rej) => setTimeout(() => {
      const e = new Error(_t('shift.server_timeout', 'Server javob bermadi')); e.network = true; rej(e);
    }, ms))]);
  }

  // Kirishda: serverdan joriy smena. Tarmoq xatosida oxirgi ma'lum holat qoladi, u ham bo'lmasa — noma'lum
  async function load() {
    try {
      set(await _quick(API.shifts.current()));
    } catch (e) {
      const cached = current();
      if (e && (e.network || e.retryable) && cached) { _known = true; render(); }
      else { DB.remove('currentShift'); reset(); }
    }
    return isOpen();
  }

  function render() {
    const btn = document.getElementById('pos-shift-btn');
    if (!btn) return;
    btn.style.display = (_known || isOpen()) ? '' : 'none';
    btn.classList.toggle('is-open', isOpen());
    btn.querySelector('.psh-text').textContent = isOpen()
      ? _t('shift.close_btn', 'Smenani yopish')
      : _t('shift.open_btn', 'Smena ochish');
    btn.title = isOpen()
      ? _t('shift.opened_at_tip', 'Smena ochilgan: {date}', { date: fmtDate(current().opened_at) })
      : _t('shift.open_tip', 'Sotuvni boshlash uchun smenani oching');
  }

  // Sotuvdan oldin: smena yopiq bo'lsa (boshqa joyda ochilgan bo'lishi mumkin) serverdan qayta so'raladi,
  // baribir yopiq bo'lsa ochish oynasi chiqadi va sotuv to'xtaydi
  async function ensure() {
    if (!needsOpen()) return true;
    await load();
    if (!needsOpen()) return true;
    openDialog(true);
    return false;
  }

  function action() { if (isOpen()) closeDialog(); else openDialog(false); }

  function _err(id, msg) { const el = document.getElementById(id); if (el) { el.textContent = msg; el.style.display = msg ? 'block' : 'none'; } }

  function openDialog(fromSale) {
    Modal.show(_t('shift.open_title', 'Smena ochish'), `
      <p class="sh-hint">${fromSale ? _t('shift.need_open', 'Smena ochilmagan. Sotuv smena ochilgandan keyin amalga oshadi.') : _t('shift.open_hint_manual', 'Sotuvni boshlash uchun smenani oching.')}</p>
      <div class="form-row"><label>${_t('shift.opening_cash', "Kassadagi boshlang'ich naqd pul ({cur})", { cur: _cur() })}</label>
        <input id="sh-opening-cash" type="number" min="0" placeholder="0" style="width:100%"
          onkeydown="if(event.key==='Enter'){event.preventDefault();Shift.submitOpen();}"/></div>
      <div id="sh-open-err" class="sh-err" style="display:none"></div>`,
      [{ label: _t('shift.open_submit', 'Smenani ochish'), cls: 'btn-primary', fn: submitOpen },
       { label: _t('shift.later', 'Keyinroq'), cls: 'btn-secondary', fn: Modal.close }]);
    setTimeout(() => document.getElementById('sh-opening-cash')?.focus(), 50);
  }

  async function submitOpen() {
    const cash = parseFloat(document.getElementById('sh-opening-cash')?.value || 0) || 0;
    if (cash < 0) { _err('sh-open-err', _t('shift.bad_amount', "Summa manfiy bo'lmasin")); return; }
    try {
      const res = await API.shifts.open({ opening_cash: cash });
      set(res);
      Modal.close();
      // server smena bilan birga kassani ham ochadi (biriktirilgan yoki asosiy) va qaysi kassa ekanini aytadi
      Toast.success((res && res.kassa_message) || _t('shift.opened_ok', 'Smena ochildi'));
    } catch (e) {
      // Shu kassirning smenasi boshqa joyda (web) allaqachon ochilgan bo'lsa — o'shani olamiz
      if (await load()) { Modal.close(); Toast.success(_t('shift.already_open', 'Smena ochiq')); return; }
      _err('sh-open-err', e.message || _t('shift.open_fail', 'Smena ochilmadi'));
    }
  }

  const _uzs = (m) => { const n = Number(m && typeof m === 'object' ? m.UZS : m); return Number.isFinite(n) ? n : 0; };
  const NON_MONEY = ['cash', 'debt', 'cashback', 'mixed'];
  const _row = (label, val, cls) => `<div class="sh-row${cls ? ' ' + cls : ''}"><span>${label}</span><b>${val}</b></div>`;

  async function closeDialog() {
    let s = current();
    try {
      const fresh = await _quick(API.shifts.current());
      if (!fresh) { set(null); Toast.info(_t('shift.already_closed', 'Smena allaqachon yopilgan')); return; }
      s = fresh;
      DB.set('currentShift', fresh);
    } catch {}   // oflayn: oxirgi ma'lum ma'lumot bilan (yopish baribir serverda)
    if (!s) return;
    const bal = s.balances || {};
    const expected = Number(s.expected_cash) || 0;
    const cur = _cur();
    const other = Object.entries(bal).filter(([t]) => t !== 'cash' && _uzs(bal[t]) !== 0)
      .map(([t, m]) => _row(_t('shift.other_sales_lbl', '{pay} sotuv:', { pay: payLabel(t) }), `${fmtNum(_uzs(m))} ${cur}`)).join('');
    const terminal = Object.entries(bal).reduce((a, [t, m]) => NON_MONEY.includes(t) ? a : a + _uzs(m), 0);
    const wallets = Array.isArray(s.handover_wallets) ? s.handover_wallets : [];
    const opt = (list) => `<option value="">${_t('shift.handover_none', 'Topshirilmaydi')}</option>` + list.map(w =>
      `<option value="${w.id}">${esc(w.name)}${w.balance !== undefined ? ` (${_t('shift.wallet_bal', 'qoldiq: {val}', { val: `${fmtNum(w.balance)} ${cur}` })})` : ''}</option>`).join('');
    Modal.show(_t('shift.close_title', 'Smenani yopish'), `
      <div class="sh-sum">
        ${_row(_t('shift.opened_at_lbl', 'Ochilgan:'), esc(fmtDate(s.opened_at)))}
        ${_row(_t('shift.open_cash_lbl', "Boshlang'ich naqd:"), `${fmtNum(s.opening_cash)} ${cur}`)}
        ${_row(_t('shift.cash_sales_lbl', 'Naqd sotuv:'), `${fmtNum(_uzs(bal.cash))} ${cur}`, 'sh-plus')}
        ${other}
        ${_row(_t('shift.expected_cash_lbl', "Kassada bo'lishi kerak:"), `${fmtNum(expected)} ${cur}`, 'sh-total')}
        <div id="sh-diff" class="sh-row" style="display:none"></div>
      </div>
      <div class="form-row"><label>${_t('shift.counted_cash', 'Kassadagi haqiqiy naqd pul ({cur}) *', { cur })}</label>
        <input id="sh-closing-cash" type="number" min="0" placeholder="${_t('shift.counted_ph', 'Sanab kiriting')}" style="width:100%"
          oninput="Shift.diff(${expected})" onkeydown="if(event.key==='Enter'){event.preventDefault();Shift.submitClose();}"/></div>
      ${terminal ? `<div class="sh-note">${_t('shift.terminal_note', 'Terminal orqali: {val}', { val: `${fmtNum(terminal)} ${cur}` })}</div>` : ''}
      ${wallets.length ? `
        <div class="form-row"><label>${_t('shift.handover_cash', 'Naqd pulni topshirish')}</label>
          <select id="sh-wallet" style="width:100%">${opt(wallets.filter(w => !w.type || w.type === 'cash'))}</select></div>
        <div class="form-row"><label>${_t('shift.handover_card', 'Terminal pulini topshirish')}</label>
          <select id="sh-wallet-card" style="width:100%">${opt(wallets)}</select></div>` : ''}
      <label style="display:flex;align-items:center;gap:8px;margin:8px 0 2px;font-size:13px;cursor:pointer"><input id="sh-close-kassa" type="checkbox" checked style="width:auto"/> Smena bilan birga kassani ham yopish</label>
      <div id="sh-close-err" class="sh-err" style="display:none"></div>`,
      [{ label: _t('shift.close_submit', 'Smenani yopish'), cls: 'btn-danger', fn: submitClose },
       { label: _t('common.cancel', 'Bekor'), cls: 'btn-secondary', fn: Modal.close }]);
    setTimeout(() => document.getElementById('sh-closing-cash')?.focus(), 50);
  }

  function diff(expected) {
    const el = document.getElementById('sh-diff');
    const v = document.getElementById('sh-closing-cash')?.value;
    if (!el) return;
    if (v === '' || v == null) { el.style.display = 'none'; return; }
    const d = (Number(v) || 0) - expected;
    el.className = 'sh-row ' + (d < 0 ? 'sh-minus' : d > 0 ? 'sh-over' : 'sh-plus');
    const lbl = d < 0 ? _t('shift.diff_short', 'Kamomad:') : d > 0 ? _t('shift.diff_over', 'Ortiqcha:') : _t('shift.diff_lbl', 'Farq:');
    el.innerHTML = `<span>${lbl}</span><b>${d > 0 ? '+' : ''}${fmtNum(d)} ${_cur()}</b>`;
    el.style.display = '';
  }

  async function submitClose() {
    const raw = document.getElementById('sh-closing-cash')?.value;
    if (raw === '' || raw == null || Number(raw) < 0) { _err('sh-close-err', _t('shift.enter_actual', 'Kassadagi haqiqiy naqd pulni kiriting')); return; }
    const body = { closing_cash: Number(raw) };
    const w = document.getElementById('sh-wallet')?.value;
    const wc = document.getElementById('sh-wallet-card')?.value;
    if (w) body.wallet_id = Number(w);
    if (wc) body.wallet_card_id = Number(wc);
    body.close_kassa = document.getElementById('sh-close-kassa')?.checked !== false;   // kassani ham yopish (oynada belgi)
    try {
      const res = await API.shifts.close(body);
      set(null);
      Modal.close();
      // Toast bittadan ko'rsatadi: farq va ogohlantirishlar bitta xabarda
      const d = Number(res && res.difference);
      const dLbl = d < 0 ? _t('shift.diff_short', 'Kamomad:') : _t('shift.diff_over', 'Ortiqcha:');
      const extra = [Number.isFinite(d) && d !== 0 ? `${dLbl} ${fmtNum(Math.abs(d))} ${_cur()}` : '',
        ...((res && res.warnings) || [])].filter(Boolean);
      const closedMsg = (res && res.kassa_message) || _t('shift.closed_ok', 'Smena yopildi');
      if (extra.length) Toast.warning([closedMsg, ...extra].join('. '));
      else Toast.success(closedMsg);
      // Smena (va kassa) yopilgach sotuv oynasidan chiqiladi — kirish sahifasi (keyingi xodim o'z paroli bilan kiradi)
      if (typeof App !== 'undefined' && App.logoutNow) App.logoutNow();
    } catch (e) { _err('sh-close-err', e.message || _t('shift.close_fail', 'Smena yopilmadi')); }
  }

  return { current, isOpen, needsOpen, set, reset, load, render, ensure, action, openDialog, submitOpen, closeDialog, diff, submitClose };
})();
