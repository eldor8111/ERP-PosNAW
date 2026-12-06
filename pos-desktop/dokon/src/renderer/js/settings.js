// ── Settings Module ────────────────────────────────────────────────────────
const Settings = (() => {
  let currentTab = 'api';

  function tab(name) {
    currentTab = name;
    document.querySelectorAll('.settings-nav-item').forEach(el => {
      el.classList.toggle('active', el.dataset.stab === name);
    });
    renderPanel();
  }

  function renderPanel() {
    const el = document.getElementById('settings-panel');
    if (currentTab === 'printer') {
      el.innerHTML = printerPanel();
      loadPrinters();
    }
    else if (currentTab === 'receipt')   el.innerHTML = receiptPanel();
    else if (currentTab === 'shift')     el.innerHTML = shiftPanel();
    else if (currentTab === 'fiscal')  { el.innerHTML = fiscalPanel(); _fiscalPanelLoad(); }
    else if (currentTab === 'update')    { el.innerHTML = updatePanel(); _updateInit(); }
    else if (currentTab === 'favorites') favoritesPanel(); // async, sets innerHTML itself
    else if (currentTab === 'screen')    el.innerHTML = screenPanel();
    else if (currentTab === 'price')     el.innerHTML = pricePanel();
    bindPanelEvents();
  }

  // API Panel removed

  // ── Ekran masshtabi ───────────────────────────────────────────────────
  // Kassa oynasi o'lchami (matn, tugmalar). Asosiy jarayon saqlaydi va har ochilishda qo'llaydi
  const ZOOM_STEPS = [0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.5];
  const ZOOM_PRESETS = [0.8, 0.9, 1, 1.1, 1.25];
  let _zoom = 1;
  const _zoomApi = () => (window.electron && window.electron.zoom) || null;
  const _pct = (z) => Math.round(z * 100) + '%';

  async function zoomInit() {
    const api = _zoomApi();
    if (api) { try { _zoom = Number(await api.get()) || 1; } catch { /* standart 100% */ } }
  }

  async function setZoom(f, notify) {
    const api = _zoomApi();
    if (!api) return;
    try { _zoom = Number(await api.set(f)) || 1; } catch { return; }
    const val = document.getElementById('s-zoom-val');
    if (val) val.textContent = _pct(_zoom);
    document.querySelectorAll('.zoom-presets button').forEach(b => b.classList.toggle('active', Number(b.dataset.z) === _zoom));
    if (notify) Toast.info(_t('set.screen_scale_set', `Ekran masshtabi: ${_pct(_zoom)}`, { pct: Math.round(_zoom * 100) }));
  }

  // Bir qadam kattalashtirish (+1) yoki kichraytirish (-1): ro'yxatdagi keyingi qiymat
  function zoomStep(dir, notify) {
    const next = dir > 0
      ? ZOOM_STEPS.find(z => z > _zoom + 0.001)
      : [...ZOOM_STEPS].reverse().find(z => z < _zoom - 0.001);
    return setZoom(next != null ? next : _zoom, notify);
  }

  // ── Narx turi: chakana yoki ulgurji narxda sotish ─────────────────────
  function pricePanel() {
    const mode = DB.get('priceMode', 'retail') === 'wholesale' ? 'wholesale' : 'retail';
    const opt = (m, title, sub) => `<button type="button" class="price-mode-opt${mode === m ? ' active' : ''}" onclick="Settings.setPriceMode('${m}')">
        <b>${title}</b><span>${sub}</span></button>`;
    return `<h2>${_t('set.tab_price', 'Narx turi')}</h2>
      <div class="setting-group">
        <h3>${_t('set.price_title', 'Kassada qaysi narxda sotiladi')}</h3>
        <div class="sr-sub">${_t('set.price_sub', "Tanlov shu kompyuterda saqlanadi. Ulgurji narxi kiritilmagan tovar chakana narxda sotiladi. Mijozning individual narxi bo'lsa, o'sha ustun.")}</div>
        <div class="price-mode-opts">
          ${opt('retail', _t('set.price_retail', 'Chakana narx'), _t('set.price_retail_sub', 'Oddiy xaridorlarga sotuv narxi'))}
          ${opt('wholesale', _t('set.price_wholesale', 'Ulgurji narx'), _t('set.price_wholesale_sub', 'Ulgurji xaridorlar uchun: tovarning ulgurji narxi'))}
        </div>
      </div>`;
  }

  function setPriceMode(m) {
    if (typeof POS !== 'undefined' && POS.setPriceMode) POS.setPriceMode(m);
    else DB.set('priceMode', m === 'wholesale' ? 'wholesale' : 'retail');
    renderPanel();
  }

  function screenPanel() {
    return `<h2>${_t('set.tab_screen', 'Ekran')}</h2>
      <div class="setting-group">
        <h3>${_t('set.screen_scale_title', 'Ekran masshtabi')}</h3>
        <div class="setting-row">
          <div>
            <div class="sr-label">${_t('set.screen_zoom_lbl', 'Masshtab')}</div>
            <div class="sr-sub">${_t('set.screen_zoom_sub', 'Kassa oynasidagi matn va tugmalar o\'lchami. Klaviaturada: Ctrl + "+" kattalashtirish, Ctrl + "−" kichraytirish, Ctrl + 0 asl o\'lcham (100%)')}</div>
          </div>
          <div class="zoom-ctl">
            <button class="btn btn-secondary btn-sm" onclick="Settings.zoomStep(-1)" title="${_t('set.zoom_out', 'Kichraytirish')}" aria-label="${_t('set.zoom_out', 'Kichraytirish')}">−</button>
            <span id="s-zoom-val">${_pct(_zoom)}</span>
            <button class="btn btn-secondary btn-sm" onclick="Settings.zoomStep(1)" title="${_t('set.zoom_in', 'Kattalashtirish')}" aria-label="${_t('set.zoom_in', 'Kattalashtirish')}">+</button>
          </div>
        </div>
        <div class="zoom-presets">
          ${ZOOM_PRESETS.map(z => `<button class="btn btn-secondary btn-sm${z === _zoom ? ' active' : ''}" data-z="${z}" onclick="Settings.setZoom(${z})">${_pct(z)}</button>`).join('')}
        </div>
      </div>`;
  }

  // ── Printer Panel ─────────────────────────────────────────────────────
  function printerPanel() {
    const width  = DB.get('printerWidth', '76mm');
    const autoPr = DB.get('autoPrint', false);
    return `<h2>${_t('set.printer_title', '🖨️ Printer sozlamalari')}</h2>
      <div class="setting-group">
        <h3>${_t('set.printer_pick_sec', 'Printer tanlash')}</h3>
        <div class="setting-row">
          <div><div class="sr-label">${_t('set.printer_active', 'Aktiv printer')}</div><div class="sr-sub">${_t('set.printer_active_sub', "Termal printer ro'yxatdan tanlang")}</div></div>
          <select id="s-printer-name" onchange="Settings.savePrinterName(this.value)" style="max-width:260px">
            <option value="">${_t('set.printer_win_def', '— Standart (Windows) —')}</option>
          </select>
        </div>
      </div>
      <div class="setting-group">
        <h3>${_t('set.receipt_size', "Chek o'lchami")}</h3>
        <div class="setting-row">
          <div><div class="sr-label">${_t('set.printer_width', 'Printer kengligi')}</div><div class="sr-sub">${_t('set.printer_width_sub', '58mm, 76mm yoki 80mm termal printer')}</div></div>
          <select id="s-printer-width" onchange="Settings.savePrinterWidth(this.value)" style="max-width:140px">
            <option value="58mm" ${width==='58mm'?'selected':''}>58mm</option>
            <option value="76mm" ${width==='76mm'?'selected':''}>76mm</option>
            <option value="80mm" ${width==='80mm'?'selected':''}>80mm</option>
          </select>
        </div>
        <div class="setting-row">
          <div><div class="sr-label">${_t('set.auto_print', 'Avtomatik chop etish')}</div><div class="sr-sub">${_t('set.auto_print_sub2', 'Har sotuvdan keyin avtomatik chop etiladi')}</div></div>
          <div class="toggle ${autoPr?'on':''}" id="s-auto-print" onclick="Settings.toggleAutoPrint()"></div>
        </div>
        <div class="setting-row">
          <div><div class="sr-label">${_t('set.print_cut', 'Chekni kesish')}</div><div class="sr-sub">${_t('set.print_cut_sub', "Printer chekni o'zi kesmasa yoqing: har chekdan keyin kesish buyrug'i yuboriladi")}</div></div>
          <div class="toggle ${localStorage.getItem('epos_print_cut') === '1' ? 'on' : ''}" id="s-print-cut" onclick="Settings.togglePrintCut()"></div>
        </div>
      </div>
      <div class="setting-group">
        <h3>${_t('set.test_sec', 'Test cheki')}</h3>
        <button class="btn btn-secondary btn-sm" onclick="Settings.printTest()">${_t('set.test_btn', '🖨️ Test cheki chop etish')}</button>
      </div>
      <div class="setting-group">
        <h3>${_t('set.sale_opts', '⚙️ Sotuv sozlamalari')}</h3>
        <div class="setting-row">
          <div>
            <div class="sr-label">${_t('set.zero_stock', 'Qoldiq=0 mahsulotni sotish')}</div>
            <div class="sr-sub">${_t('set.zero_stock_sub', "Omborda tugagan tovarni ham savatga qo'shishga ruxsat berish")}</div>
          </div>
          <div class="toggle ${DB.get('allowSellZeroStock', true) ? 'on' : ''}" id="s-sell-zero-stock" onclick="Settings.toggleSellZeroStock()"></div>
        </div>
      </div>
      <div class="setting-group">
        <h3>${_t('set.def_cust', 'Doimiy mijoz')}</h3>
        <div class="setting-row">
          <div>
            <div class="sr-label">${_t('set.def_cust_sub', 'Har doim tanlanib turadigan mijoz')}</div>
            <div class="sr-sub" id="def-cust-name">${DB.get('defaultCustomer',{}).name || _t('set.not_selected', 'Tanlanmagan')}</div>
          </div>
          <div style="display:flex;gap:8px">
            <button class="btn btn-sm btn-secondary" onclick="Settings.showDefCustSearch()">${_t('set.choose', 'Tanlash')}</button>
            ${DB.get('defaultCustomerId') ? `<button class="btn btn-sm btn-danger" onclick="Settings.clearDefaultCust()">✕</button>` : ''}
          </div>
        </div>
        <div id="def-cust-search-wrap" style="display:none;margin-top:10px">
          <input type="text" id="def-cust-input" placeholder="${_t('set.cust_ph', 'Mijoz nomini kiriting...')}"
            oninput="Settings.searchDefCust(this.value)"
            style="width:100%;padding:10px;border-radius:8px;border:1px solid var(--border);font-size:14px;outline:none;margin-bottom:6px"/>
          <div id="def-cust-results" style="max-height:200px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;display:none"></div>
        </div>
      </div>`;
  }

  // ── Receipt Panel ─────────────────────────────────────────────────────
  function receiptPanel() {
    const t = DB.get('receiptTemplate', {});
    const logo = DB.get('receiptLogo', '');
    const lsz = DB.get('receiptLogoSize', 'm');
    return `<h2>${_t('set.receipt_title', '🧾 Chek shabloni')}</h2>
      <div class="setting-group">
        <div class="form-row"><label>${_t('set.receipt_logo_lbl', 'Chek logotipi')}</label>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <div id="s-r-logo-prev" style="min-width:120px;min-height:56px;padding:6px;border:1px solid var(--border);border-radius:8px;background:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;color:var(--text2)">
              ${logo ? `<img src="${logo}" alt="" style="max-width:180px;max-height:90px;object-fit:contain">` : _t('set.receipt_no_logo_short', "Logo yo'q")}</div>
            <label class="btn btn-secondary btn-sm" style="cursor:pointer">${_t('set.receipt_pick_img_plain', 'Rasm tanlash')}
              <input id="s-r-logo" type="file" accept="image/png,image/jpeg,image/webp,image/bmp" style="display:none" onchange="Settings.pickReceiptLogo(this)"></label>
            ${logo ? `<select id="s-r-logo-size" class="pf-input" style="width:auto" onchange="Settings.setReceiptLogoSize(this.value)">
              <option value="s" ${lsz === 's' ? 'selected' : ''}>${_t('set.size_s', 'Kichik')}</option>
              <option value="m" ${lsz === 'm' ? 'selected' : ''}>${_t('set.size_m', "O'rta")}</option>
              <option value="l" ${lsz === 'l' ? 'selected' : ''}>${_t('set.size_l', 'Katta')}</option></select>
            <button class="btn btn-sm btn-danger" onclick="Settings.removeReceiptLogo()">${_t('common.cancel', "O'chirish")}</button>` : ''}
          </div>
          <div style="font-size:12px;color:var(--text2);margin-top:4px">${_t('set.logo_hint', 'Chek tepasida chiqadi. Oq hoshiyasi kesiladi, chek printeri uchun kichraytirilib oq-qora qilinadi.')}</div>
        </div>
        <div class="form-row"><label>${_t('set.shop_header', 'Korxona nomi (sarlavha)')}</label><input id="s-r-header" type="text" value="${t.header||''}" placeholder="E-Code Market"/></div>
        <div class="form-row"><label>${_t('set.receipt_address', 'Manzil')}</label><input id="s-r-address" type="text" value="${t.address||''}" placeholder="${_t('set.receipt_addr_ph', 'Toshkent sh.')}"/></div>
        <div class="form-row"><label>${_t('set.receipt_phone', 'Telefon')}</label><input id="s-r-phone" type="text" value="${t.phone||''}" placeholder="+998712345678"/></div>
        <div class="form-row"><label>${_t('set.receipt_footer_lbl', 'Pastki qisim (footer)')}</label><input id="s-r-footer" type="text" value="${t.footer||''}" placeholder="${_t('set.receipt_footer_ph', 'Rahmat! Yana keling!')}"/></div>
        <div style="display:flex;gap:8px;margin-top:8px">
          <button class="btn btn-primary btn-sm" onclick="Settings.saveReceipt()">${_t('common.save', 'Saqlash')}</button>
          <button class="btn btn-secondary btn-sm" onclick="Settings.loadServerTemplate()">${_t('set.load_server', 'Serverdan yuklash')}</button>
        </div>
      </div>`;
  }

  // ── Shift Panel ───────────────────────────────────────────────────────
  function shiftPanel() {
    const shift = DB.get('currentShift', null);
    return `<h2>${_t('set.shift_title', '⏱️ Smena boshqaruvi')}</h2>
      <div class="setting-group">
        ${shift && shift.status === 'open' ? `
          <div style="background:rgba(34,197,94,.1);border:1px solid rgba(34,197,94,.3);border-radius:8px;padding:14px;margin-bottom:14px">
            <div style="font-weight:700;color:var(--green);margin-bottom:6px">${_t('set.shift_open_badge', '✅ Smena ochiq')}</div>
            <div style="font-size:12px;color:var(--text2)">${_t('shift.cashier_lbl', 'Kassir:')} ${esc(shift.cashier_name)}</div>
            <div style="font-size:12px;color:var(--text2)">${_t('shift.opened_at_lbl', 'Ochilgan:')} ${fmtDate(shift.opened_at)}</div>
            <div style="font-size:12px;color:var(--text2)">${_t('shift.open_cash_lbl', "Boshlang'ich naqd:")} ${fmtNum(shift.opening_cash)} ${_cur()}</div>
          </div>
          <div class="form-row"><label>${_t('set.shift_closing_lbl', `Yakuniy naqd (${_cur()})`, { cur: _cur() })}</label><input id="s-closing-cash" type="number" min="0" placeholder="0" style="width:200px"/></div>
          <label style="display:flex;align-items:center;gap:8px;margin:8px 0 2px;font-size:13px;cursor:pointer"><input id="s-close-kassa" type="checkbox" checked style="width:auto"/> Smena bilan birga kassani ham yopish</label>
          <button class="btn btn-danger btn-sm" onclick="Settings.closeShift()">${_t('shift.close_btn', 'Smenani yopish')}</button>` : `
          <div style="background:rgba(239,68,68,.1);border:1px solid rgba(239,68,68,.3);border-radius:8px;padding:14px;margin-bottom:14px">
            <div style="font-weight:700;color:var(--red)">${_t('set.shift_closed_badge', '❌ Smena yopiq')}</div>
          </div>
          <div class="form-row"><label>${_t('set.shift_opening_lbl', `Boshlang'ich naqd (${_cur()})`, { cur: _cur() })}</label><input id="s-opening-cash" type="number" min="0" placeholder="0" style="width:200px"/></div>
          <button class="btn btn-success btn-sm" onclick="Settings.openShift()">${_t('shift.open_btn', 'Smena ochish')}</button>`}
      </div>`;
  }

  // ── Fiskal Qurilma Panel ────────────────────────────────────────────────
  function fiscalPanel() {
    const enabled    = DB.get('hippo_enabled', false);
    const factoryId  = DB.get('hippo_factory_id', '') || '—';
    const shiftOpen  = DB.get('hippo_shift_open', false);
    const vatPct     = DB.get('hippo_vat_percent', 12);
    const savedToken = DB.get('hippo_token', '') || '';

    return `
    <h2>${_t('set.fiscal_title_short', '🧾 Fiskal qurilma (Hippo)')}</h2>

    <!-- Yoqish/O'chirish -->
    <div class="setting-group">
      <h3>${_t('set.fiscal_grp', 'Fiskalizatsiya')}</h3>
      <div class="setting-row">
        <div>
          <div class="sr-label">${_t('set.fiscal_enable', 'Fiskalizatsiyani yoqish')}</div>
          <div class="sr-sub">${_t('set.fiscal_enable_sub2', 'Sotuvlar Hippo Communicator orqali fiskalizatsiya qilinadi')}</div>
        </div>
        <div class="toggle ${enabled ? 'on' : ''}" id="hf-toggle" onclick="Settings.toggleFiscal()"></div>
      </div>
    </div>

    <!-- Token yashirildi -->
    <!-- Holat -->
    <div class="setting-group">
      <h3>${_t('set.dev_status', 'Qurilma holati')}</h3>
      <div class="setting-row" style="flex-wrap:wrap;gap:10px">
        <div style="font-size:13px">
          <span style="color:var(--text2)">Hippo URL:</span>
          <code style="background:var(--bg3);padding:2px 8px;border-radius:4px;font-size:12px">http://127.0.0.1:8081</code>
        </div>
        <button class="btn btn-secondary btn-sm" onclick="Settings.checkHippoStatus()">${_t('set.check_btn', '🔄 Holatni tekshirish')}</button>
      </div>
      <div id="hf-status" style="margin-top:10px;font-size:13px;color:var(--text2)">${_t('set.fiscal_not_checked', 'Tekshirilmagan')}</div>
    </div>

    <!-- FactoryID -->
    <div class="setting-group">
      <h3>${_t('set.dev_id_sec', 'Fiskal qurilma ID (Factory ID)')}</h3>
      <div class="sr-sub" style="margin-bottom:10px">${_t('set.dev_id_hint', 'Yangi qurilma ulaganingizda ID sini (Factory ID) yozing yoki izlang.')}</div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <input id="hf-factory-id-input" type="text"
          placeholder="${_t('set.fiscal_id_ph', 'Factory ID ni kiriting...')}"
          value="${factoryId !== '—' ? factoryId : ''}"
          style="flex:1;min-width:200px;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:13px;font-family:monospace;outline:none"
          onfocus="this.style.borderColor='var(--accent)'" onblur="this.style.borderColor='var(--border)'"
        />
        <button class="btn btn-primary btn-sm" onclick="Settings.saveFactoryIdInput()">💾 ${_t('common.save', 'Saqlash')}</button>
        <button class="btn btn-secondary btn-sm" onclick="Settings.refreshFactoryId()">${_t('set.fiscal_find_dev', '🔍 Qurilmani topish')}</button>
      </div>
    </div>

    <!-- Smena -->
    <div class="setting-group">
      <h3>${_t('set.fiscal_shift_title', 'Fiskal smena (Z-report)')}</h3>
      <div style="background:${shiftOpen ? 'rgba(34,197,94,.1)' : 'rgba(239,68,68,.08)'};border:1px solid ${shiftOpen ? 'rgba(34,197,94,.3)' : 'rgba(239,68,68,.2)'};border-radius:8px;padding:12px;margin-bottom:12px">
        <div style="font-weight:700;color:${shiftOpen ? 'var(--green)' : 'var(--red)'}">${shiftOpen ? _t('set.fiscal_shift_open', '✅ Smena ochiq') : _t('set.fiscal_shift_closed', '❌ Smena yopiq')}</div>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn btn-success btn-sm" onclick="Settings.openFiscalShift()" ${shiftOpen ? 'disabled' : ''}>${_t('set.fiscal_open_btn', '▶ Smena ochish')}</button>
        <button class="btn btn-danger  btn-sm" onclick="Settings.closeFiscalShift()" ${!shiftOpen ? 'disabled' : ''}>${_t('set.fiscal_close_btn', '⏹ Smena yopish')}</button>
      </div>
    </div>

    <!-- QQS foizi -->
    <div class="setting-group">
      <h3>${_t('set.fiscal_vat_title', 'Standart QQS foizi')}</h3>
      <div class="setting-row">
        <div><div class="sr-label">${_t('set.fiscal_vat_title', 'QQS %')}</div><div class="sr-sub">${_t('set.fiscal_vat_sub', "Default QQS foizi (mahsulot uchun alohida belgilanmagan bo'lsa)")}</div></div>
        <select id="hf-vat" onchange="Settings.saveVat(this.value)" style="max-width:120px">
          <option value="0"  ${vatPct===0  ?'selected':''}>0%</option>
          <option value="12" ${vatPct===12 ?'selected':''}>12%</option>
          <option value="15" ${vatPct===15 ?'selected':''}>15%</option>
          <option value="20" ${vatPct===20 ?'selected':''}>20%</option>
        </select>
      </div>
    </div>

    <!-- Sinxronizatsiya -->
    <div class="setting-group">
      <h3>${_t('set.fiscal_sync_title', 'Sinxronizatsiya')}</h3>
      <div class="sr-sub" style="margin-bottom:10px">${_t('set.fiscal_sync_sub', "Fiskalizatsiya bo'lmagan cheklarni qayta sinxronlash")}</div>
      <button class="btn btn-secondary btn-sm" onclick="Settings.syncFiscalReceipts()">${_t('set.fiscal_sync_btn', '🔄 Cheklarni sinxronlash (oxirgi 50 ta)')}</button>
      <div id="hf-sync-result" style="margin-top:10px;font-size:12px;color:var(--text2)"></div>
    </div>

    <!-- Litsenziya -->
    <div class="setting-group">
      <h3>${_t('set.fiscal_lic_title', 'Litsenziya')}</h3>
      <div id="hf-license" style="font-size:13px;color:var(--text2);margin-bottom:10px">${_t('sync.downloading', 'Yuklanmoqda...')}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-secondary btn-sm" onclick="Settings.checkHippoLicense()">${_t('set.fiscal_lic_btn', '🔑 Litsenziyani tekshirish')}</button>
      </div>
    </div>`;
  }

  // Fiskal panel yuklanganda avtomatik holat tekshirish
  async function _fiscalPanelLoad() {
    // Saqlangan tokenni Hippo ga o'rnatamiz (agar bo'lsa)
    if (window.hippo) {
      const savedToken = DB.get('hippo_token', '');
      if (savedToken) await window.hippo.setToken(savedToken);

      // Qurilma ID ni ham yangilaymiz (agar o'zgargan bo'lsa)
      const res = await window.hippo.getFactoryId();
      if (res?.ok && res?.data) {
        DB.set('hippo_factory_id', res.data);
        const el = document.getElementById('hf-factory-id');
        if (el) el.textContent = res.data;
      }
      // Litsenziya holati
      checkHippoLicense();
    }
  }

  function toggleFiscal() {
    const cur = DB.get('hippo_enabled', false);
    DB.set('hippo_enabled', !cur);
    const el = document.getElementById('hf-toggle');
    if (el) el.classList.toggle('on', !cur);
    Toast.info(!cur ? _t('set.fiscal_on', '✅ Fiskalizatsiya yoqildi') : _t('set.fiscal_off', "❌ Fiskalizatsiya o'chirildi"));
  }

  async function checkHippoStatus() {
    const el = document.getElementById('hf-status');
    // Universal Communicator (Virtual kassa, 8347) javob bersa — o'sha ishlatiladi
    if (typeof Fiscal !== 'undefined' && await Fiscal.checkOnline() && Fiscal.isUniversal()) {
      const u = Fiscal.universalInfo() || {}; const o = u.org || {};
      if (el) {
        el.textContent = `Hippo Virtual kassa ishlayapti (127.0.0.1:8347)${u.version ? ', versiya ' + u.version : ''}` +
          `${o.name ? ' | ' + o.name : ''}${o.inn ? ', STIR ' + o.inn : ''}`;
        el.style.color = 'var(--green)';
      }
      return;
    }
    if (el) { el.textContent = _t('set.fiscal_checking', '⏳ Tekshirilmoqda...'); el.style.color = 'var(--text2)'; }
    if (!window.hippo) {
      if (el) { el.textContent = _t('set.fiscal_no_electron', '❌ Electron muhiti topilmadi'); el.style.color = 'var(--red)'; }
      return;
    }
    const res = await window.hippo.health();
    if (res?.ok && res?.data?.status === 'ok') {
      if (el) { el.textContent = _t('set.fiscal_ok', '✅ Hippo Communicator ishlayapti (http://127.0.0.1:8081)'); el.style.color = 'var(--green)'; }
      if (typeof Fiscal !== 'undefined') await Fiscal.refreshFactoryId(); // Yangilash
    } else {
      if (el) { el.textContent = _t('set.fiscal_fail', '❌ Hippo Communicator topilmadi. Servisni ishga tushiring.'); el.style.color = 'var(--red)'; }
    }
  }

  async function refreshFactoryId() {
    if (!window.hippo) { Toast.error(_t('set.fiscal_no_electron', 'Electron muhiti topilmadi')); return; }
    const btn = document.querySelector('[onclick="Settings.refreshFactoryId()"]');
    if (btn) { btn.disabled = true; btn.textContent = _t('set.fiscal_searching', '⏳ Qidirilmoqda...'); }
    try {
      const res = await window.hippo.getFactoryId();
      if (res?.ok && res?.data) {
        DB.set('hippo_factory_id', res.data);
        const el = document.getElementById('hf-factory-id-input');
        if (el) el.value = res.data;
        Toast.success(_t('set.fiscal_found', '✅ Fiskal qurilma topildi: ' + res.data, { id: res.data }));
      } else {
        Toast.error(res?.error || _t('set.fiscal_not_found', 'Fiskal qurilma topilmadi'));
      }
    } catch (e) { Toast.error(e.message); }
    finally {
      if (btn) { btn.disabled = false; btn.textContent = _t('set.fiscal_find_dev', '🔍 Qurilmani topish'); }
    }
  }

  function saveFactoryIdInput() {
    const el = document.getElementById('hf-factory-id-input');
    if (el) {
      const val = el.value.trim();
      if (!val) { Toast.error(_t('set.fiscal_enter_id', 'Factory ID ni kiriting')); return; }
      DB.set('hippo_factory_id', val);
      Toast.success(_t('set.fiscal_id_saved', "✅ Qurilma (Factory ID) qo'lda saqlandi"));
    }
  }

  async function openFiscalShift() {
    if (typeof Fiscal !== 'undefined' && await Fiscal.checkOnline() && Fiscal.isUniversal()) {
      if (await Fiscal.openShift()) renderPanel();
      return;
    }
    if (!window.hippo) { Toast.error(_t('set.fiscal_no_electron', 'Electron muhiti topilmadi')); return; }
    const factoryId = DB.get('hippo_factory_id', '');
    if (!factoryId || factoryId === '—') {
      Toast.error(_t('set.fiscal_find_first', 'Avval fiskal qurilmani toping')); return;
    }
    const btn = document.querySelector('[onclick="Settings.openFiscalShift()"]');
    if (btn) btn.disabled = true;
    const res = await window.hippo.openShift(factoryId);
    if (res?.ok) {
      DB.set('hippo_shift_open', true);
      Toast.success(_t('set.fiscal_opened', '✅ Fiskal smena ochildi'));
      renderPanel();
    } else {
      Toast.error(_t('shift.open_fail', 'Smena ochilmadi') + ': ' + (res?.error || ''));
      if (btn) btn.disabled = false;
    }
  }

  async function closeFiscalShift() {
    if (typeof Fiscal !== 'undefined' && await Fiscal.checkOnline() && Fiscal.isUniversal()) {
      if (await Fiscal.closeShift()) renderPanel();
      return;
    }
    if (!window.hippo) { Toast.error(_t('set.fiscal_no_electron', 'Electron muhiti topilmadi')); return; }
    const factoryId = DB.get('hippo_factory_id', '');
    if (!factoryId || factoryId === '—') { Toast.error(_t('set.fiscal_not_found', 'FactoryID topilmadi')); return; }
    const btn = document.querySelector('[onclick="Settings.closeFiscalShift()"]');
    if (btn) btn.disabled = true;
    const res = await window.hippo.closeShift(factoryId);
    if (res?.ok) {
      DB.set('hippo_shift_open', false);
      Toast.success(_t('set.fiscal_closed', '✅ Fiskal smena yopildi'));
      renderPanel();
    } else {
      Toast.error(_t('shift.close_fail', 'Smena yopilmadi') + ': ' + (res?.error || ''));
      if (btn) btn.disabled = false;
    }
  }

  function saveVat(val) {
    DB.set('hippo_vat_percent', parseInt(val) || 12);
    Toast.success(_t('set.fiscal_vat_saved', 'QQS foizi saqlandi: ' + val + '%', { v: val }));
  }

  async function syncFiscalReceipts() {
    if (!window.hippo) { Toast.error(_t('set.fiscal_no_electron', 'Electron muhiti topilmadi')); return; }
    const factoryId = DB.get('hippo_factory_id', '');
    if (!factoryId || factoryId === '—') { Toast.error(_t('set.fiscal_not_found', 'FactoryID topilmadi')); return; }
    const el  = document.getElementById('hf-sync-result');
    const btn = document.querySelector('[onclick="Settings.syncFiscalReceipts()"]');
    if (el)  el.textContent = _t('set.fiscal_syncing', '⏳ Sinxronlanmoqda...');
    if (btn) btn.disabled = true;
    const res = await window.hippo.syncReceipts(factoryId, 50);
    if (btn) btn.disabled = false;
    if (res?.ok && res?.data) {
      const d = res.data;
      if (el) el.textContent = _t('set.fiscal_sync_res', `✅ Muvaffaqiyatli: ${d.successfuls_count} ta | ❌ Xato: ${d.fails_count} ta`, { ok: d.successfuls_count, fail: d.fails_count });
      Toast.success(_t('set.fiscal_sync_toast', `Sinxronlash tugadi: ${d.successfuls_count} ta OK`, { ok: d.successfuls_count }));
    } else {
      if (el) el.textContent = _t('common.error_prefix', '❌ Xato: ') + (res?.error || '');
    }
  }

  async function checkHippoLicense() {
    if (!window.hippo) return;
    const el = document.getElementById('hf-license');
    if (el) el.textContent = _t('common.loading', '⏳ Yuklanmoqda...');
    const res = await window.hippo.getLicense();
    if (!el) return;
    if (res?.ok && res?.data) {
      const d = res.data;
      const status = d.license_status || d.status || '—';
      const client = d.license_client || d.client || '—';
      const expiry = d.license_expiry || d.expiry || '—';
      const color  = status === 'active' ? 'var(--green)' : 'var(--red)';
      el.innerHTML = `<span style="color:${color};font-weight:700">${status.toUpperCase()}</span>` +
        `<br><span style="color:var(--text2)">${_t('set.fiscal_lic_client', 'Mijoz:')} ${client}</span>` +
        `<br><span style="color:var(--text2)">${_t('set.fiscal_lic_exp', 'Amal qiladi:')} ${expiry}</span>`;
    } else {
      el.textContent = _t('set.fiscal_lic_err', "❌ Litsenziya ma'lumoti olinmadi: ") + (res?.error || '');
      el.style.color = 'var(--red)';
    }
  }

  // ── Favorites Panel ───────────────────────────────────────────────────
  async function favoritesPanel() {
    const favs = DB.get('favorites_full', []);

    let products = [];
    try {
      const raw = await API.products.posList('', null, 500);
      products = Array.isArray(raw) ? raw : (raw.items || raw.results || []);
      products.forEach(p => { if (p.sale_price == null) p.sale_price = p.retail_price ?? p.price ?? 0; });
    } catch {}

    const favIds = favs.map(f => f.id);
    const otherProds = products.filter(p => !favIds.includes(p.id));
    window._favCache = otherProds;

    document.getElementById('settings-panel').innerHTML = `<h2>${_t('set.fav_title', '⭐ Sevimli tovarlar')}</h2>
      <div class="setting-group">
        <h3>${_t('set.fav_selected', `Tanlangan (${favs.length} ta)`, { n: favs.length })}</h3>
        <div id="fav-list" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:20px">
          ${favs.map(p => `
            <div style="background:#fff;border:1px solid var(--border);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px">
              <div style="font-weight:700;font-size:13px;line-height:1.2">${esc(p.name)}</div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-top:auto">
                <span style="font-size:12px;color:var(--accent);font-weight:800">${fmtNum(p.sale_price||p.price||0)} ${_cur()}</span>
                <button onclick="Settings.removeFav(${p.id})" style="background:var(--red);color:#fff;border:none;border-radius:6px;width:24px;height:24px;cursor:pointer">✕</button>
              </div>
            </div>
          `).join('') || `<div style="color:var(--text3);font-size:13px;grid-column:1/-1">${_t('set.fav_empty', "Hozircha sevimlilar yo'q.")}</div>`}
        </div>
        <h3>${_t('set.fav_add_new', "Yangi qo'shish")}</h3>
        <div style="margin-bottom:12px">
          <input type="text" id="fav-search" placeholder="${_t('set.fav_search_ph', '🔍  Tovar nomi yoki barkod...')}"
            oninput="Settings.searchFavProducts(this.value)"
            style="width:100%;padding:12px;border-radius:12px;border:1px solid var(--border);font-size:14px;outline:none"/>
        </div>
        <div id="fav-search-results" style="display:flex;flex-direction:column;gap:6px;max-height:320px;overflow-y:auto">
          ${otherProds.slice(0, 20).map(p => `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:var(--bg3);border-radius:8px;border:1px solid var(--border)">
              <div>
                <div style="font-weight:600;font-size:13px">${esc(p.name)}</div>
                <div style="font-size:11px;color:var(--text3)">${fmtNum(p.sale_price)} ${_cur()} | ${p.barcode||'—'}</div>
              </div>
              <button class="btn btn-primary btn-sm" onclick="Settings.addFavById(${p.id})">+ ${_t('common.add', "Qo'shish")}</button>
            </div>
          `).join('') || `<div style="color:var(--text3);padding:12px">${_t('prod.empty', 'Tovarlar topilmadi')}</div>`}
        </div>
      </div>`;
  }

  // ── Events ─────────────────────────────────────────────────────────────
  function bindPanelEvents() {}

  function saveApiUrl() {
    const url = document.getElementById('s-api-url').value.trim();
    if (!url) { Toast.error('URL kiriting'); return; }
    DB.set('apiUrl', url);
    Toast.success('API URL saqlandi');
  }

  async function testConnection() {
    const status = document.getElementById('conn-status');
    if (!status) return;
    status.textContent = '⏳ Tekshirilmoqda...'; status.style.color = 'var(--text2)';
    try {
      await API.auth.me();
      status.textContent = '✅ Ulanish muvaffaqiyatli'; status.style.color = 'var(--green)';
    } catch (e) {
      status.textContent = '❌ Ulanib bo\'lmadi: ' + e.message; status.style.color = 'var(--red)';
    }
  }

  async function loadPrinters() {
    if (!window.electron) return;
    const select = document.getElementById('s-printer-name');
    if (!select) return;
    const saved = DB.get('printerName', '');
    try {
      const printers = await window.electron.print.getPrinters();
      printers.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.name;
        opt.textContent = p.name;
        if (p.name === saved) opt.selected = true;
        select.appendChild(opt);
      });
      if (saved) select.value = saved;
    } catch {}
  }

  function savePrinterName(name) {
    DB.set('printerName', name);
    Toast.success(name ? _t('set.printer_saved_toast', `Printer saqlandi: ${name}`, { name }) : _t('set.printer_win_toast', 'Standart Windows printer ishlatiladi'));
  }

  function savePrinterWidth(w) { DB.set('printerWidth', w); Toast.success(_t('set.width_saved', "Printer o'lchami saqlandi")); }

  function toggleSellZeroStock() {
    const cur = DB.get('allowSellZeroStock', true);
    DB.set('allowSellZeroStock', !cur);
    const el = document.getElementById('s-sell-zero-stock');
    if (el) el.classList.toggle('on', !cur);
    Toast.info(!cur ? _t('set.zero_on', '✅ Qoldiq=0 tovarni sotish yoqildi') : _t('set.zero_off', "❌ Qoldiq=0 tovarni sotish o'chirildi"));
  }

  function toggleAutoPrint() {
    const cur = DB.get('autoPrint', false);
    DB.set('autoPrint', !cur);
    const el = document.getElementById('s-auto-print');
    if (el) el.classList.toggle('on', !cur);
    Toast.info(!cur ? _t('set.auto_on', 'Avtomatik chek yoqildi') : _t('set.auto_off', "Avtomatik chek o'chirildi"));
  }

  // Qurilma sozlamasi (korxonaga bog'liq emas): preload har chop etishda o'qiydi
  function togglePrintCut() {
    const on = localStorage.getItem('epos_print_cut') !== '1';
    localStorage.setItem('epos_print_cut', on ? '1' : '0');
    const el = document.getElementById('s-print-cut');
    if (el) el.classList.toggle('on', on);
    Toast.info(on ? _t('set.print_cut_on', "Chekni kesish yoqildi. Test cheki bilan tekshiring") : _t('set.print_cut_off', "Chekni kesish o'chirildi"));
  }

  function printTest() {
    const receipt = {
      receipt_number: 'TEST-0001', date: new Date().toISOString(), cashier: 'Admin',
      items: [{ name: _t('set.test_prod', 'Test Mahsulot'), quantity: 1, price: 10000, total: 10000 }],
      total: 10000, discount: 0, paid: 10000, change: 0, payment_type: 'cash'
    };
    const tmpl        = DB.get('receiptTemplate', { header: 'E-Code Market', footer: _t('set.receipt_footer_ph', 'Rahmat! Yana keling!') });
    const width       = DB.get('printerWidth', '76mm');
    const printerName = DB.get('printerName', '') || undefined;
    const html = POS.buildReceiptHtml(receipt, tmpl, width);
    if (window.electron) window.electron.print.receipt(html, width, printerName).then(res => {
      if (res && !res.success) Toast.error(_t('pos.receipt_err', 'Chek chiqarilmadi: ' + (res.failureReason || res.error || _t('pos.printer_err', 'Printer xatosi')), { err: res.failureReason || res.error || _t('pos.printer_err', 'Printer xatosi') }));
      else Toast.success(_t('set.test_sent', 'Test cheki yuborildi'));
    }).catch(() => {});
    else { const w = window.open('', '_blank', 'width=420,height=620'); w.document.write(html); w.document.close(); w.print(); }
  }

  // Chek logotipi: oq hoshiya kesiladi, eni 576 px gacha (80 mm termoprinter), kulrang PNG — kompaniya bo'yicha saqlanadi
  function pickReceiptLogo(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    if (!/^image\//.test(file.type)) { Toast.error(_t('set.logo_pick_img_err', 'Rasm faylini tanlang')); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const src = document.createElement('canvas');
          src.width = img.naturalWidth; src.height = img.naturalHeight;
          const sx = src.getContext('2d');
          sx.fillStyle = '#fff'; sx.fillRect(0, 0, src.width, src.height);
          sx.drawImage(img, 0, 0);
          const d = sx.getImageData(0, 0, src.width, src.height).data;
          let x0 = src.width, y0 = src.height, x1 = -1, y1 = -1;
          for (let y = 0; y < src.height; y++) {
            for (let x = 0; x < src.width; x++) {
              const i = (y * src.width + x) * 4;
              if (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114 < 235) {
                if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
              }
            }
          }
          if (x1 < 0) { Toast.error(_t('set.logo_empty_err', "Rasm bo'sh (faqat oq)")); return; }
          const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.02);
          x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
          x1 = Math.min(src.width - 1, x1 + pad); y1 = Math.min(src.height - 1, y1 + pad);
          const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
          const k = Math.min(1, 576 / cw);
          const out = document.createElement('canvas');
          out.width = Math.max(1, Math.round(cw * k)); out.height = Math.max(1, Math.round(ch * k));
          const ox = out.getContext('2d');
          ox.imageSmoothingQuality = 'high';
          ox.drawImage(src, x0, y0, cw, ch, 0, 0, out.width, out.height);
          const px = ox.getImageData(0, 0, out.width, out.height);
          for (let i = 0; i < px.data.length; i += 4) {
            const g = Math.round(px.data[i] * 0.299 + px.data[i + 1] * 0.587 + px.data[i + 2] * 0.114);
            px.data[i] = px.data[i + 1] = px.data[i + 2] = g;
          }
          ox.putImageData(px, 0, 0);
          DB.set('receiptLogo', out.toDataURL('image/png'));
          renderPanel();
          Toast.success(_t('set.logo_saved', 'Chek logotipi saqlandi'));
        } catch (e) { Toast.error(_t('set.logo_read_err', "Rasmni o'qib bo'lmadi")); }
      };
      img.onerror = () => Toast.error(_t('set.logo_read_err', "Rasmni o'qib bo'lmadi"));
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function setReceiptLogoSize(v) {
    DB.set('receiptLogoSize', ['s', 'm', 'l'].includes(v) ? v : 'm');
    Toast.success(_t('set.logo_size_saved', "Logo o'lchami saqlandi"));
  }

  function removeReceiptLogo() {
    DB.remove('receiptLogo');
    renderPanel();
    Toast.success(_t('set.logo_deleted', "Chek logotipi o'chirildi"));
  }

  function saveReceipt() {
    const t = {
      header:  document.getElementById('s-r-header').value,
      address: document.getElementById('s-r-address').value,
      phone:   document.getElementById('s-r-phone').value,
      footer:  document.getElementById('s-r-footer').value,
    };
    DB.set('receiptTemplate', t);
    Toast.success(_t('set.receipt_saved', 'Chek shabloni saqlandi'));
  }

  async function loadServerTemplate() {
    try {
      const data = await API.settings.receiptTemplates();
      const t = data.receipt_templates?.r80 || data.receipt_templates?.r58 || {};
      DB.set('receiptTemplate', t);
      renderPanel();
      Toast.success(_t('set.tmpl_server_ok', 'Shablon serverdan yuklandi'));
    } catch (e) { Toast.error(e.message); }
  }

  async function openShift() {
    const cash = parseFloat(document.getElementById('s-opening-cash')?.value || 0);
    try {
      const shift = await API.shifts.open({ opening_cash: cash });
      DB.set('currentShift', shift);
      App.updateShiftUI(shift);
      renderPanel();
      Toast.success(_t('shift.opened_ok', 'Smena ochildi'));
    } catch (e) { Toast.error(e.message); }
  }

  async function closeShift() {
    const cash = parseFloat(document.getElementById('s-closing-cash')?.value || 0);
    try {
      const closeKassa = document.getElementById('s-close-kassa')?.checked !== false;
      const shift = await API.shifts.close({ closing_cash: cash, close_kassa: closeKassa });
      DB.set('currentShift', null);
      App.updateShiftUI(null);
      renderPanel();
      Toast.success((shift && shift.kassa_message) || _t('shift.closed_ok', 'Smena yopildi'));
      // Smena (va kassa) yopilgach sotuv oynasidan chiqiladi — kirish sahifasi (keyingi xodim o'z paroli bilan kiradi)
      if (typeof App !== 'undefined' && App.logoutNow) App.logoutNow();
    } catch (e) { Toast.error(e.message); }
  }

  function addFavById(id) {
    const cache = window._favCache || [];
    const p = cache.find(x => x.id === id);
    if (!p) { Toast.error(_t('prod.empty', 'Tovar topilmadi')); return; }
    p.sale_price = p.sale_price ?? p.retail_price ?? p.price ?? 0;
    let favs = DB.get('favorites_full', []);
    if (!favs.find(f => f.id === p.id)) {
      favs.push(p);
      DB.set('favorites_full', favs);
      Toast.success(_t('set.fav_added_item', `⭐ ${p.name} — sevimlilarga qo'shildi`, { name: p.name }));
    }
    window._favCache = cache.filter(x => x.id !== id);
    if (window.POS && POS.renderContent) POS.renderContent();
    favoritesPanel();
  }

  function removeFav(id) {
    let favs = DB.get('favorites_full', []);
    DB.set('favorites_full', favs.filter(f => f.id !== id));
    if (window.POS && POS.renderContent) POS.renderContent();
    favoritesPanel();
  }

  async function searchFavProducts(query) {
    const container = document.getElementById('fav-search-results');
    if (!container) return;
    try {
      const raw = await API.products.posList(query || null, null, 200);
      const arr = Array.isArray(raw) ? raw : (raw.items || raw.results || []);
      arr.forEach(p => { if (p.sale_price == null) p.sale_price = p.retail_price ?? p.price ?? 0; });
      const favIds = DB.get('favorites_full', []).map(f => f.id);
      const filtered = arr.filter(p => !favIds.includes(p.id)).slice(0, 20);
      window._favCache = (window._favCache || []).filter(x => !filtered.find(f => f.id === x.id)).concat(filtered);
      container.innerHTML = filtered.length ? filtered.map(p => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:var(--bg3);border-radius:8px;border:1px solid var(--border)">
          <div>
            <div style="font-weight:600;font-size:13px">${esc(p.name)}</div>
            <div style="font-size:11px;color:var(--text3)">${fmtNum(p.sale_price)} ${_cur()} | ${p.barcode||'—'}</div>
          </div>
          <button class="btn btn-primary btn-sm" onclick="Settings.addFavById(${p.id})">+ ${_t('common.add', "Qo'shish")}</button>
        </div>
      `).join('') : `<div style="color:var(--text3);padding:12px">${_t('prod.empty', 'Tovarlar topilmadi')}</div>`;
    } catch {}
  }

  function showDefCustSearch() {
    const wrap = document.getElementById('def-cust-search-wrap');
    if (wrap) { wrap.style.display = wrap.style.display === 'none' ? 'block' : 'none'; }
    setTimeout(() => document.getElementById('def-cust-input')?.focus(), 50);
  }

  async function searchDefCust(q) {
    const res = document.getElementById('def-cust-results');
    if (!res) return;
    if (!q) { res.style.display = 'none'; return; }
    try {
      const raw = await API.customers.list({ search: q, limit: 20 });
      const arr = Array.isArray(raw) ? raw : (raw.items || raw.results || []);
      res.style.display = arr.length ? 'block' : 'none';
      res.innerHTML = arr.map(c => `
        <div onclick="Settings.setDefaultCust(${c.id},${jsArg(c.name)},${c.phone ? jsArg(c.phone) : 'null'})"
          style="padding:10px 14px;cursor:pointer;border-bottom:1px solid var(--border);font-size:13px"
          onmouseover="this.style.background='var(--bg3)'" onmouseout="this.style.background=''">
          <strong>${esc(c.name)}</strong> <span style="color:var(--text3)">${esc(c.phone||'')}</span>
        </div>`).join('');
    } catch {}
  }

  function setDefaultCust(id, name, phone) {
    DB.set('defaultCustomerId', id);
    DB.set('defaultCustomer', { id, name, phone });
    Toast.success(_t('set.def_cust_saved', `✅ Doimiy mijoz: ${name}`, { name }));
    renderPanel();
  }

  function clearDefaultCust() {
    DB.remove('defaultCustomerId');
    DB.remove('defaultCustomer');
    Toast.info(_t('set.def_cust_cleared', 'Doimiy mijoz olib tashlandi'));
    renderPanel();
  }

  // ── Hippo Token saqlash ────────────────────────────────────────────────
  async function saveHippoToken() {
    if (!window.hippo) { Toast.error('Electron muhiti topilmadi'); return; }
    const inp = document.getElementById('hf-token-input');
    if (!inp) return;
    const token = inp.value.trim();
    if (!token) { Toast.warning('Token bo\'sh bo\'lishi mumkin emas'); return; }
    const res = await window.hippo.setToken(token);
    if (res?.ok) {
      DB.set('hippo_token', token);
      const st = document.getElementById('hf-token-status');
      if (st) { st.textContent = '✅ Token o\'rnatildi va saqlandi'; st.style.color = 'var(--green)'; }
      Toast.success('✅ Hippo token saqlandi');
    } else {
      Toast.error('Token saqlashda xatolik');
    }
  }

  async function clearHippoToken() {
    if (!window.hippo) { Toast.error('Electron muhiti topilmadi'); return; }
    await window.hippo.setToken('');
    DB.remove('hippo_token');
    const inp = document.getElementById('hf-token-input');
    if (inp) inp.value = '';
    const st = document.getElementById('hf-token-status');
    if (st) { st.textContent = '— Token o\'chirildi'; st.style.color = 'var(--text2)'; }
    Toast.info('Hippo token o\'chirildi');
  }

  // ── Yangilanish ──────────────────────────────────────────────────────────
  function updatePanel() {
    return `<h2>${_t('set.tab_update', 'Yangilanish')}</h2>
      <div class="setting-group">
        <h3>${_t('set.upd_ver_sec', 'Versiya')}</h3>
        <div class="setting-row"><div><div class="sr-label">${_t('set.upd_ver', 'Joriy versiya')}</div><div class="sr-sub" id="upd-version">—</div></div></div>
      </div>
      <div class="setting-group">
        <h3>${_t('set.upd_auto_sec', 'Avtomatik yangilanish')}</h3>
        <div class="sr-sub" style="margin-bottom:14px">${_t('set.upd_hint', "Yangilanishlar joylashgan server manzili (bo'sh qoldirilsa standart manzil ishlatiladi: https://savdo.e-code.uz/pos-updates/). Dastur har 4 soatda yangi versiyani tekshiradi va yuklab qo'yadi; o'rnatish dasturdan chiqilganda yoki quyidagi tugma bilan bajariladi.")}</div>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <input id="upd-url" type="text" placeholder="https://.../e-code-pos-updates" style="flex:1;min-width:260px"/>
          <button class="btn btn-primary" onclick="Settings.saveUpdateUrl()">${_t('common.save', 'Saqlash')}</button>
          <button class="btn btn-secondary" onclick="Settings.checkUpdate()">${_t('set.upd_check_simple', 'Tekshirish')}</button>
        </div>
        <div id="upd-status" style="margin-top:14px;font-size:13px;color:var(--text2)">—</div>
        <button class="btn btn-success" id="upd-install" style="display:none;margin-top:12px" onclick="Settings.installUpdate()">${_t('set.upd_install_now', "Hozir o'rnatish va qayta ishga tushirish")}</button>
      </div>`;
  }

  function _updText(s) {
    if (!s) return '—';
    const m = {
      idle: _t('set.upd_idle', 'Hali tekshirilmagan'),
      disabled: _t('set.upd_disabled', "Yangilanish faqat o'rnatilgan dasturda ishlaydi (dev rejimda o'chiq)"),
      checking: _t('set.upd_checking', 'Tekshirilmoqda...'),
      latest: _t('set.upd_latest', "Eng so'nggi versiya o'rnatilgan", { ver: s.current || '' }),
      downloading: _t('set.upd_downloading', `Yangi versiya ${s.version || ''} yuklanmoqda... ${s.percent || 0}%`, { pct: s.percent || 0, ver: s.version || '' }),
      ready: _t('set.upd_ready', `Yangi versiya ${s.version || ''} yuklandi — o'rnatishga tayyor`, { ver: s.version || '' }),
      error: _t('set.upd_err', 'Xato: ' + (s.error || ''), { err: s.error || '' })
    };
    return m[s.status] || s.status;
  }

  function _updRender(s) {
    const st = document.getElementById('upd-status'); if (st) st.textContent = _updText(s);
    const b = document.getElementById('upd-install'); if (b) b.style.display = (s && s.status === 'ready') ? 'inline-flex' : 'none';
  }

  async function _updateInit() {
    if (!window.electron) return;
    try {
      const v = await window.electron.appVersion(); const el = document.getElementById('upd-version'); if (el) el.textContent = v;
      const url = await window.electron.settings.get('updateUrl'); const inp = document.getElementById('upd-url'); if (inp) inp.value = url || '';
      _updRender(await window.electron.updater.state());
      if (!Settings._updBound) { Settings._updBound = true; window.electron.updater.onState(_updRender); }
    } catch {}
  }

  async function saveUpdateUrl() {
    const url = (document.getElementById('upd-url')?.value || '').trim();
    await window.electron.settings.set('updateUrl', url);
    Toast.success(url ? _t('set.upd_url_saved', 'Yangilanish manzili saqlandi') : _t('set.upd_url_reset', 'Standart yangilanish manzili tiklandi'));
  }
  async function checkUpdate() { _updRender({ status: 'checking' }); _updRender(await window.electron.updater.check()); }
  async function installUpdate() { await window.electron.updater.install(); }

  function init() { tab('printer'); zoomInit(); }

  return {
    init, tab, renderPanel, zoomInit, setZoom, zoomStep, setPriceMode,
    saveApiUrl, testConnection,
    savePrinterName, savePrinterWidth, toggleAutoPrint, togglePrintCut, toggleSellZeroStock, printTest,
    saveReceipt, loadServerTemplate,
    openShift, closeShift,
    // Hippo / Fiscal
    toggleFiscal, checkHippoStatus, refreshFactoryId, saveFactoryIdInput,
    openFiscalShift, closeFiscalShift, saveVat, syncFiscalReceipts, checkHippoLicense,
    saveHippoToken, clearHippoToken,
    saveUpdateUrl, checkUpdate, installUpdate,
    // Customers
    addFavById, removeFav, searchFavProducts, showDefCustSearch, searchDefCust, setDefaultCust, clearDefaultCust,
    pickReceiptLogo, setReceiptLogoSize, removeReceiptLogo,
  };
})();
