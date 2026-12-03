// ── Settings Module ────────────────────────────────────────────────────────
const Settings = (() => {
  let currentTab = 'api';

  function tab(name) {
    currentTab = name;
    document.querySelectorAll('.settings-nav-item').forEach(el => {
      const txt = el.textContent.toLowerCase();
      const match =
        (name === 'printer'  && txt.includes('printer')) ||
        (name === 'receipt'  && txt.includes('chek'))    ||
        (name === 'shift'    && txt.includes('smena'))   ||
        (name === 'fiscal'   && txt.includes('fiskal'))  ||
        (name === 'favorites'&& txt.includes('sevimli'))  ||
        (name === 'screen'   && txt.includes('ekran'))   ||
        (name === 'update'   && txt.includes('yangilanish'));
      el.classList.toggle('active', match);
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
    if (notify) Toast.info(`Ekran masshtabi: ${_pct(_zoom)}`);
  }

  // Bir qadam kattalashtirish (+1) yoki kichraytirish (-1): ro'yxatdagi keyingi qiymat
  function zoomStep(dir, notify) {
    const next = dir > 0
      ? ZOOM_STEPS.find(z => z > _zoom + 0.001)
      : [...ZOOM_STEPS].reverse().find(z => z < _zoom - 0.001);
    return setZoom(next != null ? next : _zoom, notify);
  }

  function screenPanel() {
    return `<h2>Ekran</h2>
      <div class="setting-group">
        <h3>Ekran masshtabi</h3>
        <div class="setting-row">
          <div>
            <div class="sr-label">Masshtab</div>
            <div class="sr-sub">Kassa oynasidagi matn va tugmalar o'lchami. Klaviaturada: Ctrl + "+" kattalashtirish, Ctrl + "−" kichraytirish, Ctrl + 0 asl o'lcham (100%)</div>
          </div>
          <div class="zoom-ctl">
            <button class="btn btn-secondary btn-sm" onclick="Settings.zoomStep(-1)" title="Kichraytirish" aria-label="Kichraytirish">−</button>
            <span id="s-zoom-val">${_pct(_zoom)}</span>
            <button class="btn btn-secondary btn-sm" onclick="Settings.zoomStep(1)" title="Kattalashtirish" aria-label="Kattalashtirish">+</button>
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
    return `<h2>🖨️ Printer sozlamalari</h2>
      <div class="setting-group">
        <h3>Printer tanlash</h3>
        <div class="setting-row">
          <div><div class="sr-label">Aktiv printer</div><div class="sr-sub">Termal printer ro'yxatdan tanlang</div></div>
          <select id="s-printer-name" onchange="Settings.savePrinterName(this.value)" style="max-width:260px">
            <option value="">— Standart (Windows) —</option>
          </select>
        </div>
      </div>
      <div class="setting-group">
        <h3>Chek o'lchami</h3>
        <div class="setting-row">
          <div><div class="sr-label">Printer kengligi</div><div class="sr-sub">58mm, 76mm yoki 80mm termal printer</div></div>
          <select id="s-printer-width" onchange="Settings.savePrinterWidth(this.value)" style="max-width:140px">
            <option value="58mm" ${width==='58mm'?'selected':''}>58mm</option>
            <option value="76mm" ${width==='76mm'?'selected':''}>76mm</option>
            <option value="80mm" ${width==='80mm'?'selected':''}>80mm</option>
          </select>
        </div>
        <div class="setting-row">
          <div><div class="sr-label">Avtomatik chek chiqarish</div><div class="sr-sub">Har sotuvdan keyin avtomatik chop etiladi</div></div>
          <div class="toggle ${autoPr?'on':''}" id="s-auto-print" onclick="Settings.toggleAutoPrint()"></div>
        </div>
      </div>
      <div class="setting-group">
        <h3>Test cheki</h3>
        <button class="btn btn-secondary btn-sm" onclick="Settings.printTest()">🖨️ Test cheki chop etish</button>
      </div>
      <div class="setting-group">
        <h3>⚙️ Sotuv sozlamalari</h3>
        <div class="setting-row">
          <div>
            <div class="sr-label">Qoldiq=0 mahsulotni sotish</div>
            <div class="sr-sub">Omborda tugagan tovarni ham savatga qo'shishga ruxsat berish</div>
          </div>
          <div class="toggle ${DB.get('allowSellZeroStock', true) ? 'on' : ''}" id="s-sell-zero-stock" onclick="Settings.toggleSellZeroStock()"></div>
        </div>
      </div>
      <div class="setting-group">
        <h3>Doimiy mijoz</h3>
        <div class="setting-row">
          <div>
            <div class="sr-label">Har doim tanlanib turadigan mijoz</div>
            <div class="sr-sub" id="def-cust-name">${DB.get('defaultCustomer',{}).name || 'Tanlanmagan'}</div>
          </div>
          <div style="display:flex;gap:8px">
            <button class="btn btn-sm btn-secondary" onclick="Settings.showDefCustSearch()">Tanlash</button>
            ${DB.get('defaultCustomerId') ? `<button class="btn btn-sm btn-danger" onclick="Settings.clearDefaultCust()">✕</button>` : ''}
          </div>
        </div>
        <div id="def-cust-search-wrap" style="display:none;margin-top:10px">
          <input type="text" id="def-cust-input" placeholder="Mijoz nomini kiriting..."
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
    return `<h2>🧾 Chek shabloni</h2>
      <div class="setting-group">
        <div class="form-row"><label>Chek logotipi</label>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <div id="s-r-logo-prev" style="min-width:120px;min-height:56px;padding:6px;border:1px solid var(--border);border-radius:8px;background:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;color:var(--text2)">
              ${logo ? `<img src="${logo}" alt="" style="max-width:180px;max-height:90px;object-fit:contain">` : "Logo yo'q"}</div>
            <label class="btn btn-secondary btn-sm" style="cursor:pointer">Rasm tanlash
              <input id="s-r-logo" type="file" accept="image/png,image/jpeg,image/webp,image/bmp" style="display:none" onchange="Settings.pickReceiptLogo(this)"></label>
            ${logo ? `<select id="s-r-logo-size" class="pf-input" style="width:auto" onchange="Settings.setReceiptLogoSize(this.value)">
              <option value="s" ${lsz === 's' ? 'selected' : ''}>Kichik</option>
              <option value="m" ${lsz === 'm' ? 'selected' : ''}>O'rta</option>
              <option value="l" ${lsz === 'l' ? 'selected' : ''}>Katta</option></select>
            <button class="btn btn-sm btn-danger" onclick="Settings.removeReceiptLogo()">O'chirish</button>` : ''}
          </div>
          <div style="font-size:12px;color:var(--text2);margin-top:4px">Chek tepasida chiqadi. Oq hoshiyasi kesiladi, chek printeri uchun kichraytirilib oq-qora qilinadi.</div>
        </div>
        <div class="form-row"><label>Korxona nomi (sarlavha)</label><input id="s-r-header" type="text" value="${t.header||''}" placeholder="E-Code Market"/></div>
        <div class="form-row"><label>Manzil</label><input id="s-r-address" type="text" value="${t.address||''}" placeholder="Toshkent sh."/></div>
        <div class="form-row"><label>Telefon</label><input id="s-r-phone" type="text" value="${t.phone||''}" placeholder="+998712345678"/></div>
        <div class="form-row"><label>Pastki qisim (footer)</label><input id="s-r-footer" type="text" value="${t.footer||''}" placeholder="Rahmat! Yana keling!"/></div>
        <div style="display:flex;gap:8px;margin-top:8px">
          <button class="btn btn-primary btn-sm" onclick="Settings.saveReceipt()">Saqlash</button>
          <button class="btn btn-secondary btn-sm" onclick="Settings.loadServerTemplate()">Serverdan yuklash</button>
        </div>
      </div>`;
  }

  // ── Shift Panel ───────────────────────────────────────────────────────
  function shiftPanel() {
    const shift = DB.get('currentShift', null);
    return `<h2>⏱️ Smena boshqaruvi</h2>
      <div class="setting-group">
        ${shift && shift.status === 'open' ? `
          <div style="background:rgba(34,197,94,.1);border:1px solid rgba(34,197,94,.3);border-radius:8px;padding:14px;margin-bottom:14px">
            <div style="font-weight:700;color:var(--green);margin-bottom:6px">✅ Smena ochiq</div>
            <div style="font-size:12px;color:var(--text2)">Kassir: ${esc(shift.cashier_name)}</div>
            <div style="font-size:12px;color:var(--text2)">Ochilgan: ${fmtDate(shift.opened_at)}</div>
            <div style="font-size:12px;color:var(--text2)">Boshlang'ich naqd: ${fmtNum(shift.opening_cash)} so'm</div>
          </div>
          <div class="form-row"><label>Yakuniy naqd (so'm)</label><input id="s-closing-cash" type="number" min="0" placeholder="0" style="width:200px"/></div>
          <label style="display:flex;align-items:center;gap:8px;margin:8px 0 2px;font-size:13px;cursor:pointer"><input id="s-close-kassa" type="checkbox" checked style="width:auto"/> Smena bilan birga kassani ham yopish</label>
          <button class="btn btn-danger btn-sm" onclick="Settings.closeShift()">Smenani yopish</button>` : `
          <div style="background:rgba(239,68,68,.1);border:1px solid rgba(239,68,68,.3);border-radius:8px;padding:14px;margin-bottom:14px">
            <div style="font-weight:700;color:var(--red)">❌ Smena yopiq</div>
          </div>
          <div class="form-row"><label>Boshlang'ich naqd (so'm)</label><input id="s-opening-cash" type="number" min="0" placeholder="0" style="width:200px"/></div>
          <button class="btn btn-success btn-sm" onclick="Settings.openShift()">Smena ochish</button>`}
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
    <h2>🧾 Fiskal qurilma (Hippo)</h2>

    <!-- Yoqish/O'chirish -->
    <div class="setting-group">
      <h3>Fiskalizatsiya</h3>
      <div class="setting-row">
        <div>
          <div class="sr-label">Fiskalizatsiyani yoqish</div>
          <div class="sr-sub">Sotuvlar Hippo Communicator orqali fiskalizatsiya qilinadi</div>
        </div>
        <div class="toggle ${enabled ? 'on' : ''}" id="hf-toggle" onclick="Settings.toggleFiscal()"></div>
      </div>
    </div>

    <!-- Token yashirildi -->
    <!-- Holat -->
    <div class="setting-group">
      <h3>Qurilma holati</h3>
      <div class="setting-row" style="flex-wrap:wrap;gap:10px">
        <div style="font-size:13px">
          <span style="color:var(--text2)">Hippo URL:</span>
          <code style="background:var(--bg3);padding:2px 8px;border-radius:4px;font-size:12px">http://127.0.0.1:8081</code>
        </div>
        <button class="btn btn-secondary btn-sm" onclick="Settings.checkHippoStatus()">🔄 Holatni tekshirish</button>
      </div>
      <div id="hf-status" style="margin-top:10px;font-size:13px;color:var(--text2)">Tekshirilmagan</div>
    </div>

    <!-- FactoryID -->
    <div class="setting-group">
      <h3>Fiskal qurilma ID (Factory ID)</h3>
      <div class="sr-sub" style="margin-bottom:10px">Yangi qurilma ulaganingizda adisini (Factory ID) yozing yoki izlang.</div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <input id="hf-factory-id-input" type="text"
          placeholder="Factory ID ni kiriting..."
          value="${factoryId !== '—' ? factoryId : ''}"
          style="flex:1;min-width:200px;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:13px;font-family:monospace;outline:none"
          onfocus="this.style.borderColor='var(--accent)'" onblur="this.style.borderColor='var(--border)'"
        />
        <button class="btn btn-primary btn-sm" onclick="Settings.saveFactoryIdInput()">💾 Saqlash</button>
        <button class="btn btn-secondary btn-sm" onclick="Settings.refreshFactoryId()">🔍 Qurilmani topish</button>
      </div>
    </div>

    <!-- Smena -->
    <div class="setting-group">
      <h3>Fiskal smena (Z-report)</h3>
      <div style="background:${shiftOpen ? 'rgba(34,197,94,.1)' : 'rgba(239,68,68,.08)'};border:1px solid ${shiftOpen ? 'rgba(34,197,94,.3)' : 'rgba(239,68,68,.2)'};border-radius:8px;padding:12px;margin-bottom:12px">
        <div style="font-weight:700;color:${shiftOpen ? 'var(--green)' : 'var(--red)'}">${shiftOpen ? '✅ Smena ochiq' : '❌ Smena yopiq'}</div>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn btn-success btn-sm" onclick="Settings.openFiscalShift()" ${shiftOpen ? 'disabled' : ''}>▶ Smena ochish</button>
        <button class="btn btn-danger  btn-sm" onclick="Settings.closeFiscalShift()" ${!shiftOpen ? 'disabled' : ''}>⏹ Smena yopish</button>
      </div>
    </div>

    <!-- QQS foizi -->
    <div class="setting-group">
      <h3>Standart QQS foizi</h3>
      <div class="setting-row">
        <div><div class="sr-label">QQS %</div><div class="sr-sub">Default QQS foizi (mahsulot uchun alohida belgilanmagan bo'lsa)</div></div>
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
      <h3>Sinxronizatsiya</h3>
      <div class="sr-sub" style="margin-bottom:10px">Fiskalizatsiya bo'lmagan cheklarni qayta sinxronlash</div>
      <button class="btn btn-secondary btn-sm" onclick="Settings.syncFiscalReceipts()">🔄 Cheklarni sinxronlash (oxirgi 50 ta)</button>
      <div id="hf-sync-result" style="margin-top:10px;font-size:12px;color:var(--text2)"></div>
    </div>

    <!-- Litsenziya -->
    <div class="setting-group">
      <h3>Litsenziya</h3>
      <div id="hf-license" style="font-size:13px;color:var(--text2);margin-bottom:10px">Yuklanmoqda...</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-secondary btn-sm" onclick="Settings.checkHippoLicense()">🔑 Litsenziyani tekshirish</button>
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
    Toast.info(!cur ? '✅ Fiskalizatsiya yoqildi' : '❌ Fiskalizatsiya o\'chirildi');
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
    if (el) { el.textContent = '⏳ Tekshirilmoqda...'; el.style.color = 'var(--text2)'; }
    if (!window.hippo) {
      if (el) { el.textContent = '❌ Electron muhiti topilmadi'; el.style.color = 'var(--red)'; }
      return;
    }
    const res = await window.hippo.health();
    if (res?.ok && res?.data?.status === 'ok') {
      if (el) { el.textContent = '✅ Hippo Communicator ishlayapti (http://127.0.0.1:8081)'; el.style.color = 'var(--green)'; }
      if (typeof Fiscal !== 'undefined') await Fiscal.refreshFactoryId(); // Yangilash
    } else {
      if (el) { el.textContent = '❌ Hippo Communicator topilmadi. Servisni ishga tushiring.'; el.style.color = 'var(--red)'; }
    }
  }

  async function refreshFactoryId() {
    if (!window.hippo) { Toast.error('Electron muhiti topilmadi'); return; }
    const btn = document.querySelector('[onclick="Settings.refreshFactoryId()"]');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Qidirilmoqda...'; }
    try {
      const res = await window.hippo.getFactoryId();
      if (res?.ok && res?.data) {
        DB.set('hippo_factory_id', res.data);
        const el = document.getElementById('hf-factory-id-input');
        if (el) el.value = res.data;
        Toast.success('✅ Fiskal qurilma topildi: ' + res.data);
      } else {
        Toast.error(res?.error || 'Fiskal qurilma topilmadi');
      }
    } catch (e) { Toast.error(e.message); }
    finally {
      if (btn) { btn.disabled = false; btn.textContent = '🔍 Qurilmani topish'; }
    }
  }

  function saveFactoryIdInput() {
    const el = document.getElementById('hf-factory-id-input');
    if (el) {
      const val = el.value.trim();
      if (!val) { Toast.error('Factory ID ni kiriting'); return; }
      DB.set('hippo_factory_id', val);
      Toast.success('✅ Qurilma (Factory ID) qo\'lda saqlandi');
    }
  }

  async function openFiscalShift() {
    if (typeof Fiscal !== 'undefined' && await Fiscal.checkOnline() && Fiscal.isUniversal()) {
      if (await Fiscal.openShift()) renderPanel();
      return;
    }
    if (!window.hippo) { Toast.error('Electron muhiti topilmadi'); return; }
    const factoryId = DB.get('hippo_factory_id', '');
    if (!factoryId || factoryId === '—') {
      Toast.error('Avval fiskal qurilmani toping'); return;
    }
    const btn = document.querySelector('[onclick="Settings.openFiscalShift()"]');
    if (btn) btn.disabled = true;
    const res = await window.hippo.openShift(factoryId);
    if (res?.ok) {
      DB.set('hippo_shift_open', true);
      Toast.success('✅ Fiskal smena ochildi');
      renderPanel();
    } else {
      Toast.error('Smena ochilmadi: ' + (res?.error || ''));
      if (btn) btn.disabled = false;
    }
  }

  async function closeFiscalShift() {
    if (typeof Fiscal !== 'undefined' && await Fiscal.checkOnline() && Fiscal.isUniversal()) {
      if (await Fiscal.closeShift()) renderPanel();
      return;
    }
    if (!window.hippo) { Toast.error('Electron muhiti topilmadi'); return; }
    const factoryId = DB.get('hippo_factory_id', '');
    if (!factoryId || factoryId === '—') { Toast.error('FactoryID topilmadi'); return; }
    const btn = document.querySelector('[onclick="Settings.closeFiscalShift()"]');
    if (btn) btn.disabled = true;
    const res = await window.hippo.closeShift(factoryId);
    if (res?.ok) {
      DB.set('hippo_shift_open', false);
      Toast.success('✅ Fiskal smena yopildi');
      renderPanel();
    } else {
      Toast.error('Smena yopilmadi: ' + (res?.error || ''));
      if (btn) btn.disabled = false;
    }
  }

  function saveVat(val) {
    DB.set('hippo_vat_percent', parseInt(val) || 12);
    Toast.success('QQS foizi saqlandi: ' + val + '%');
  }

  async function syncFiscalReceipts() {
    if (!window.hippo) { Toast.error('Electron muhiti topilmadi'); return; }
    const factoryId = DB.get('hippo_factory_id', '');
    if (!factoryId || factoryId === '—') { Toast.error('FactoryID topilmadi'); return; }
    const el  = document.getElementById('hf-sync-result');
    const btn = document.querySelector('[onclick="Settings.syncFiscalReceipts()"]');
    if (el)  el.textContent = '⏳ Sinxronlanmoqda...';
    if (btn) btn.disabled = true;
    const res = await window.hippo.syncReceipts(factoryId, 50);
    if (btn) btn.disabled = false;
    if (res?.ok && res?.data) {
      const d = res.data;
      if (el) el.textContent = `✅ Muvaffaqiyatli: ${d.successfuls_count} ta | ❌ Xato: ${d.fails_count} ta`;
      Toast.success(`Sinxronlash tugadi: ${d.successfuls_count} ta OK`);
    } else {
      if (el) el.textContent = '❌ Xato: ' + (res?.error || 'Noma\'lum xatolik');
    }
  }

  async function checkHippoLicense() {
    if (!window.hippo) return;
    const el = document.getElementById('hf-license');
    if (el) el.textContent = '⏳ Yuklanmoqda...';
    const res = await window.hippo.getLicense();
    if (!el) return;
    if (res?.ok && res?.data) {
      const d = res.data;
      const status = d.license_status || d.status || '—';
      const client = d.license_client || d.client || '—';
      const expiry = d.license_expiry || d.expiry || '—';
      const color  = status === 'active' ? 'var(--green)' : 'var(--red)';
      el.innerHTML = `<span style="color:${color};font-weight:700">${status.toUpperCase()}</span>` +
        `<br><span style="color:var(--text2)">Mijoz: ${client}</span>` +
        `<br><span style="color:var(--text2)">Amal qiladi: ${expiry}</span>`;
    } else {
      el.textContent = '❌ Litsenziya ma\'lumoti olинмadi: ' + (res?.error || '');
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

    document.getElementById('settings-panel').innerHTML = `<h2>⭐ Sevimli tovarlar</h2>
      <div class="setting-group">
        <h3>Tanlangan (${favs.length} ta)</h3>
        <div id="fav-list" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:20px">
          ${favs.map(p => `
            <div style="background:#fff;border:1px solid var(--border);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px">
              <div style="font-weight:700;font-size:13px;line-height:1.2">${esc(p.name)}</div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-top:auto">
                <span style="font-size:12px;color:var(--accent);font-weight:800">${fmtNum(p.sale_price||p.price||0)} so'm</span>
                <button onclick="Settings.removeFav(${p.id})" style="background:var(--red);color:#fff;border:none;border-radius:6px;width:24px;height:24px;cursor:pointer">✕</button>
              </div>
            </div>
          `).join('') || '<div style="color:var(--text3);font-size:13px;grid-column:1/-1">Hozircha sevimlilar yo\'q.</div>'}
        </div>
        <h3>Yangi qo'shish</h3>
        <div style="margin-bottom:12px">
          <input type="text" id="fav-search" placeholder="🔍  Tovar nomi yoki barkod..."
            oninput="Settings.searchFavProducts(this.value)"
            style="width:100%;padding:12px;border-radius:12px;border:1px solid var(--border);font-size:14px;outline:none"/>
        </div>
        <div id="fav-search-results" style="display:flex;flex-direction:column;gap:6px;max-height:320px;overflow-y:auto">
          ${otherProds.slice(0, 20).map(p => `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:var(--bg3);border-radius:8px;border:1px solid var(--border)">
              <div>
                <div style="font-weight:600;font-size:13px">${esc(p.name)}</div>
                <div style="font-size:11px;color:var(--text3)">${fmtNum(p.sale_price)} so'm | ${p.barcode||'—'}</div>
              </div>
              <button class="btn btn-primary btn-sm" onclick="Settings.addFavById(${p.id})">+ Qo'shish</button>
            </div>
          `).join('') || '<div style="color:var(--text3);padding:12px">Tovarlar topilmadi</div>'}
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
    Toast.success(name ? `Printer saqlandi: ${name}` : 'Standart Windows printer ishlatiladi');
  }

  function savePrinterWidth(w) { DB.set('printerWidth', w); Toast.success('Printer o\'lchami saqlandi'); }

  function toggleSellZeroStock() {
    const cur = DB.get('allowSellZeroStock', true);
    DB.set('allowSellZeroStock', !cur);
    const el = document.getElementById('s-sell-zero-stock');
    if (el) el.classList.toggle('on', !cur);
    Toast.info(!cur ? '✅ Qoldiq=0 tovarni sotish yoqildi' : '❌ Qoldiq=0 tovarni sotish o\'chirildi');
  }

  function toggleAutoPrint() {
    const cur = DB.get('autoPrint', false);
    DB.set('autoPrint', !cur);
    const el = document.getElementById('s-auto-print');
    if (el) el.classList.toggle('on', !cur);
    Toast.info(!cur ? 'Avtomatik chek yoqildi' : 'Avtomatik chek o\'chirildi');
  }

  function printTest() {
    const receipt = {
      receipt_number: 'TEST-0001', date: new Date().toISOString(), cashier: 'Admin',
      items: [{ name: 'Test Mahsulot', quantity: 1, price: 10000, total: 10000 }],
      total: 10000, discount: 0, paid: 10000, change: 0, payment_type: 'cash'
    };
    const tmpl        = DB.get('receiptTemplate', { header: 'E-Code Market', footer: 'Rahmat! Yana keling!' });
    const width       = DB.get('printerWidth', '76mm');
    const printerName = DB.get('printerName', '') || undefined;
    const html = POS.buildReceiptHtml(receipt, tmpl, width);
    if (window.electron) window.electron.print.receipt(html, width, printerName).then(res => {
      if (res && !res.success) Toast.error('Chek chiqarilmadi: ' + (res.failureReason || res.error || 'Printer xatosi'));
      else Toast.success('Test cheki yuborildi');
    }).catch(() => {});
    else { const w = window.open('', '_blank', 'width=420,height=620'); w.document.write(html); w.document.close(); w.print(); }
  }

  // Chek logotipi: oq hoshiya kesiladi, eni 576 px gacha (80 mm termoprinter), kulrang PNG — kompaniya bo'yicha saqlanadi
  function pickReceiptLogo(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    if (!/^image\//.test(file.type)) { Toast.error('Rasm faylini tanlang'); return; }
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
          if (x1 < 0) { Toast.error("Rasm bo'sh (faqat oq)"); return; }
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
          Toast.success('Chek logotipi saqlandi');
        } catch (e) { Toast.error('Rasmni o\'qib bo\'lmadi'); }
      };
      img.onerror = () => Toast.error('Rasmni o\'qib bo\'lmadi');
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function setReceiptLogoSize(v) {
    DB.set('receiptLogoSize', ['s', 'm', 'l'].includes(v) ? v : 'm');
    Toast.success("Logo o'lchami saqlandi");
  }

  function removeReceiptLogo() {
    DB.remove('receiptLogo');
    renderPanel();
    Toast.success("Chek logotipi o'chirildi");
  }

  function saveReceipt() {
    const t = {
      header:  document.getElementById('s-r-header').value,
      address: document.getElementById('s-r-address').value,
      phone:   document.getElementById('s-r-phone').value,
      footer:  document.getElementById('s-r-footer').value,
    };
    DB.set('receiptTemplate', t);
    Toast.success('Chek shabloni saqlandi');
  }

  async function loadServerTemplate() {
    try {
      const data = await API.settings.receiptTemplates();
      const t = data.receipt_templates?.r80 || data.receipt_templates?.r58 || {};
      DB.set('receiptTemplate', t);
      renderPanel();
      Toast.success('Shablon serverdan yuklandi');
    } catch (e) { Toast.error(e.message); }
  }

  async function openShift() {
    const cash = parseFloat(document.getElementById('s-opening-cash')?.value || 0);
    try {
      const shift = await API.shifts.open({ opening_cash: cash });
      DB.set('currentShift', shift);
      App.updateShiftUI(shift);
      renderPanel();
      Toast.success('Smena ochildi');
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
      Toast.success((shift && shift.kassa_message) || 'Smena yopildi');
      // Smena (va kassa) yopilgach sotuv oynasidan chiqiladi — kirish sahifasi (keyingi xodim o'z paroli bilan kiradi)
      if (typeof App !== 'undefined' && App.logoutNow) App.logoutNow();
    } catch (e) { Toast.error(e.message); }
  }

  function addFavById(id) {
    const cache = window._favCache || [];
    const p = cache.find(x => x.id === id);
    if (!p) { Toast.error('Tovar topilmadi'); return; }
    p.sale_price = p.sale_price ?? p.retail_price ?? p.price ?? 0;
    let favs = DB.get('favorites_full', []);
    if (!favs.find(f => f.id === p.id)) {
      favs.push(p);
      DB.set('favorites_full', favs);
      Toast.success(`⭐ ${p.name} — sevimlilarga qo'shildi`);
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
            <div style="font-size:11px;color:var(--text3)">${fmtNum(p.sale_price)} so'm | ${p.barcode||'—'}</div>
          </div>
          <button class="btn btn-primary btn-sm" onclick="Settings.addFavById(${p.id})">+ Qo'shish</button>
        </div>
      `).join('') : '<div style="color:var(--text3);padding:12px">Tovarlar topilmadi</div>';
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
    Toast.success(`✅ Doimiy mijoz: ${name}`);
    renderPanel();
  }

  function clearDefaultCust() {
    DB.remove('defaultCustomerId');
    DB.remove('defaultCustomer');
    Toast.info('Doimiy mijoz olib tashlandi');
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
    return `<h2>Yangilanish</h2>
      <div class="setting-group">
        <h3>Versiya</h3>
        <div class="setting-row"><div><div class="sr-label">Joriy versiya</div><div class="sr-sub" id="upd-version">—</div></div></div>
      </div>
      <div class="setting-group">
        <h3>Avtomatik yangilanish</h3>
        <div class="sr-sub" style="margin-bottom:14px">Yangilanishlar joylashgan server manzili (bo'sh qoldirilsa standart manzil ishlatiladi: https://savdo.e-code.uz/pos-updates/dorixona/). Dastur har 4 soatda yangi versiyani tekshiradi va yuklab qo'yadi; o'rnatish dasturdan chiqilganda yoki quyidagi tugma bilan bajariladi.</div>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <input id="upd-url" type="text" placeholder="https://.../e-code-pos-updates" style="flex:1;min-width:260px"/>
          <button class="btn btn-primary" onclick="Settings.saveUpdateUrl()">Saqlash</button>
          <button class="btn btn-secondary" onclick="Settings.checkUpdate()">Tekshirish</button>
        </div>
        <div id="upd-status" style="margin-top:14px;font-size:13px;color:var(--text2)">—</div>
        <button class="btn btn-success" id="upd-install" style="display:none;margin-top:12px" onclick="Settings.installUpdate()">Hozir o'rnatish va qayta ishga tushirish</button>
      </div>`;
  }

  function _updText(s) {
    if (!s) return '—';
    const m = { idle: 'Hali tekshirilmagan', disabled: "Yangilanish faqat o'rnatilgan dasturda ishlaydi (dev rejimda o'chiq)", checking: 'Tekshirilmoqda...',
      latest: `Eng so'nggi versiya o'rnatilgan${s.current ? ' (' + s.current + ')' : ''}`, downloading: `Yangi versiya ${s.version || ''} yuklanmoqda... ${s.percent || 0}%`,
      ready: `Yangi versiya ${s.version || ''} yuklandi — o'rnatishga tayyor`, error: 'Xato: ' + (s.error || '') };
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
    Toast.success(url ? 'Yangilanish manzili saqlandi' : 'Standart yangilanish manzili tiklandi');
  }
  async function checkUpdate() { _updRender({ status: 'checking' }); _updRender(await window.electron.updater.check()); }
  async function installUpdate() { await window.electron.updater.install(); }

  function init() { tab('printer'); zoomInit(); }

  return {
    init, tab, zoomInit, setZoom, zoomStep,
    saveApiUrl, testConnection,
    savePrinterName, savePrinterWidth, toggleAutoPrint, toggleSellZeroStock, printTest,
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
