// ── Main App Controller ────────────────────────────────────────────────────
const App = (() => {
  let syncInterval = null;

  // Ishga tushish paytida uzoq kutmaslik uchun (offline bo'lsa dastur qotib qolmasin)
  function _quick(promise, ms = 6000) {
    return Promise.race([
      promise,
      new Promise((_, rej) => setTimeout(() => {
        const err = new Error('Server javob bermadi');
        err.network = true;
        rej(err);
      }, ms)),
    ]);
  }

  async function boot() {
    // Show API URL on login screen
    if (!DB.get('apiUrl')) DB.set('apiUrl', 'https://savdo.e-code.uz/api');
    const apiUrl = DB.get('apiUrl');
    const el = document.getElementById('api-url-display');
    if (el) el.textContent = apiUrl;

    // Check saved token
    const token = DB.get('accessToken');
    if (token) {
      // Saqlangan user dan company ni tiklash
      const savedUser = DB.get('user', {});
      const companyId = savedUser.company_id || savedUser.branch_id || savedUser.id;
      if (companyId) DB.setCompany(companyId);

      // IndexedDB ni hozir ochamiz (company o'rnatilgandan so'ng)
      try { await DB.initDB(); } catch (e) { console.error('Baza xatosi', e); }

      try {
        // Internet yo'q yoki server sekin bo'lsa dastur offline ochilishi kerak — tokenni o'chirmaymiz
        if (navigator.onLine) await _quick(API.auth.me());
        showApp();
        return;
      } catch (e) {
        if (e && (e.status === 401 || e.authExpired)) {
          DB.remove('accessToken'); // token haqiqatan yaroqsiz (refresh ham o'tmadi)
        } else {
          showApp();
          return;
        }
      }
    }

    // Token yo'q — login ekranini ko'rsatish oldidan DB ni boshlash
    try { await DB.initDB(); } catch (e) { console.error('Baza xatosi', e); }
    document.getElementById('login-screen').style.display = 'flex';
    renderStaffPicker();
    setTimeout(_focusLogin, 300);
  }

  // ── Oflayn kirish ────────────────────────────────────────────────────────
  // Internet bilan muvaffaqiyatli kirilganda parol PBKDF2 xeshi (ochiq matnsiz) va sessiya shu qurilmada saqlanadi.
  // Keyin internet bo'lmasa shu hisob bilan kirish mumkin; cheklar internet kelganda avtomatik yuboriladi.
  const OFFLINE_KEY = 'ecode_offline_profiles';
  const ACTIVE_KEY  = 'ecode_active_phone';

  // ── Xodimlar ro'yxati bilan kirish ───────────────────────────────────────
  // Rahbar (admin/director) kirganda korxona xodimlari (ism, telefon, rol) shu kompyuterda saqlanadi.
  // Keyingi safar kirish oynasida ro'yxat chiqadi: xodim tanlanadi va faqat paroli teriladi.
  const STAFF_KEY = 'ecode_login_staff';
  const _STAFF_ROLES = { admin: 'Administrator', director: 'Rahbar', manager: 'Menejer', accountant: 'Buxgalter',
                         warehouse: 'Omborchi', cashier: 'Kassir' };
  let _staffOther = false;   // "Boshqa raqam bilan kirish" tanlangan

  function _staffList() {
    try { const d = JSON.parse(localStorage.getItem(STAFF_KEY)); return d && Array.isArray(d.users) ? d.users : []; }
    catch { return []; }
  }
  function _last9(p) { return String(p || '').replace(/\D/g, '').slice(-9); }

  const _rank = x => (x.role === 'director' || x.role === 'admin') ? 0 : 1;

  async function _refreshStaffList() {
    const u = DB.get('user', {}) || {};
    if (!['admin', 'director'].includes(u.role) || !navigator.onLine) return;
    try {
      const list = await API.users.list();
      // Kassa filiali (tanlangan ombor filiali): rahbarlar hamma kassada, boshqa xodimlar faqat o'z filiali kassasida
      const wid = DB.get('warehouseId');
      const wh = (DB.get('warehouses', []) || []).find(w => String(w.id) === String(wid));
      const kassaBranch = wh && wh.branch_id ? Number(wh.branch_id) : null;
      const inKassaBranch = (x) => {
        if (!kassaBranch || _rank(x) === 0) return true;
        const ids = (Array.isArray(x.branch_ids) && x.branch_ids.length ? x.branch_ids : (x.branch_id ? [x.branch_id] : [])).map(Number);
        return !ids.length || ids.includes(kassaBranch);
      };
      const users = (Array.isArray(list) ? list : [])
        .filter(x => x && x.phone && x.status === 'active' && _STAFF_ROLES[x.role] && inKassaBranch(x))
        .map(x => ({ phone: x.phone, name: x.name || x.phone, role: x.role }))
        .sort((a, b) => _rank(a) - _rank(b) || a.name.localeCompare(b.name));   // rahbarlar oldin, keyin ism bo'yicha
      if (users.length) localStorage.setItem(STAFF_KEY, JSON.stringify({ company_id: u.company_id || null, saved_at: Date.now(), users }));
    } catch (e) { console.warn('Xodimlar ro\'yxati olinmadi:', e && e.message); }
  }

  function renderStaffPicker() {
    const box = document.getElementById('login-staff');
    const listEl = document.getElementById('login-staff-list');
    const phoneGroup = document.getElementById('login-phone-group');
    if (!box || !listEl || !phoneGroup) return;
    const users = _staffList();
    if (!users.length || _staffOther) {
      box.style.display = 'none';
      phoneGroup.style.display = '';
      const back = document.getElementById('login-staff-back');
      if (back) back.style.display = users.length ? '' : 'none';
      return;
    }
    const cur = _last9(document.getElementById('l-phone')?.value);
    box.style.display = '';
    phoneGroup.style.display = 'none';
    listEl.innerHTML = users.map(x => {
      const p9 = _last9(x.phone);
      return `<button type="button" class="lc-staff${p9 === cur ? ' active' : ''}" onclick="App.pickStaff('${p9}')">
        <b>${esc(x.name)}</b><span>${esc(_STAFF_ROLES[x.role] || x.role)} · ${esc(p9.slice(0, 2))} *** ${esc(p9.slice(-2))}</span></button>`;
    }).join('');
  }

  function pickStaff(p9) {
    const ph = document.getElementById('l-phone');
    if (ph) ph.value = p9;
    document.getElementById('login-error').textContent = '';
    renderStaffPicker();
    setTimeout(() => document.getElementById('l-pass')?.focus(), 30);
  }

  function loginOtherPhone(on = true) {
    _staffOther = !!on;
    const ph = document.getElementById('l-phone');
    if (ph && on) ph.value = '';
    renderStaffPicker();
    setTimeout(() => document.getElementById(on ? 'l-phone' : 'l-pass')?.focus(), 30);
  }

  // Login oynasi ochilganda fokus: ro'yxatda xodim tanlangan bo'lsa parolga, aks holda telefonga
  function _focusLogin() {
    const staffShown = document.getElementById('login-staff')?.style.display !== 'none' && _staffList().length && !_staffOther;
    if (staffShown && !_last9(document.getElementById('l-phone')?.value)) return;   // avval xodim tanlanadi
    document.getElementById(staffShown ? 'l-pass' : 'l-phone')?.focus();
  }
  let _creds = null; // login jarayonida (OTP / korxona tanlash bosqichlari uchun)

  function _profiles() { try { return JSON.parse(localStorage.getItem(OFFLINE_KEY)) || {}; } catch { return {}; } }
  function _storeProfiles(p) { try { localStorage.setItem(OFFLINE_KEY, JSON.stringify(p)); } catch {} }
  const _b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));

  async function _hashPass(password, saltB64, iter) {
    const salt = Uint8Array.from(atob(saltB64), c => c.charCodeAt(0));
    const key  = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, key, 256);
    return _b64(bits);
  }

  async function _saveOfflineProfile(res, companyId) {
    if (!_creds) return;
    try {
      const salt = _b64(crypto.getRandomValues(new Uint8Array(16)));
      const iter = 120000;
      const profiles = _profiles();
      profiles[_creds.phone] = {
        salt, iter, hash: await _hashPass(_creds.password, salt, iter),
        user: res.user || {}, company_id: companyId,
        accessToken: DB.enc(res.access_token), refreshToken: DB.enc(res.refresh_token || ''), saved_at: Date.now(),
      };
      _storeProfiles(profiles);
      localStorage.setItem(ACTIVE_KEY, _creds.phone);
    } catch (e) { console.warn('Oflayn profil saqlanmadi:', e); }
    _creds = null;
  }

  // Chiqishdan oldin oxirgi (yangilangan) tokenlarni profilga yozib qo'yamiz
  function _snapshotTokens() {
    try {
      const phone = localStorage.getItem(ACTIVE_KEY);
      const profiles = _profiles();
      if (phone && profiles[phone]) {
        if (DB.get('accessToken'))  profiles[phone].accessToken  = DB.enc(DB.get('accessToken'));
        if (DB.get('refreshToken')) profiles[phone].refreshToken = DB.enc(DB.get('refreshToken'));
        _storeProfiles(profiles);
      }
    } catch {}
  }

  // 'ok' | 'no_profile' | 'bad_password'
  async function _offlineLogin(phone, password) {
    const prof = _profiles()[phone];
    if (!prof || !(window.crypto && crypto.subtle)) return 'no_profile';
    let h;
    try { h = await _hashPass(password, prof.salt, prof.iter); } catch { return 'no_profile'; }
    if (h !== prof.hash) return 'bad_password';

    DB.set('accessToken', DB.dec(prof.accessToken) || '');
    DB.set('refreshToken', DB.dec(prof.refreshToken) || '');
    DB.set('user', prof.user || {});
    DB.setCompany(prof.company_id);
    localStorage.setItem(ACTIVE_KEY, phone);
    await DB.initDB();
    showApp();
    Toast.info(_t('app.off_toast', "📴 Oflayn rejim: internet paydo bo'lganda cheklar avtomatik yuboriladi"));
    return 'ok';
  }

  async function login() {
    let rawPhone = document.getElementById('l-phone').value.trim();
    const password = document.getElementById('l-pass').value;
    const errEl    = document.getElementById('login-error');
    const btn      = document.getElementById('login-btn');

    // Bo'sh tekshiruv
    if (!rawPhone && _staffList().length && !_staffOther) { errEl.textContent = 'Xodimni tanlang'; return; }
    if (!rawPhone) { errEl.textContent = _t('app.need_phone', 'Telefon raqamini kiriting'); return; }
    if (!password) { errEl.textContent = _t('app.need_pass', 'Parolni kiriting'); return; }

    const digits = rawPhone.replace(/\D/g, '');
    const last9  = digits.slice(-9);

    // Faqat bitta format — +998XXXXXXXXX
    const phone = last9.length === 9 ? '+998' + last9 : digits;

    errEl.textContent = '';
    btn.textContent = _t('login.logging_in', 'Kirilmoqda...'); btn.disabled = true;
    _creds = { phone, password };

    try {
      const res = await API.auth.login(phone, password);

      // 1. To'g'ridan-to'g'ri login (admin/director)
      if (res.access_token) {
        DB.set('accessToken', res.access_token);
        DB.set('refreshToken', res.refresh_token || '');
        DB.set('user', res.user || {});
        const u = res.user || {};
        DB.setCompany(u.company_id || u.branch_id || u.id);
        await _saveOfflineProfile(res, u.company_id || u.branch_id || u.id);
        await DB.initDB();
        showApp();
        return;
      }

      // 2. Korxona tanlash kerak (multi-company)
      if (res.needs_company_selection && res.companies) {
        btn.textContent = _t('login.submit', 'Kirish'); btn.disabled = false;
        showCompanySelect(res.companies, res.temp_token, res.user);
        return;
      }

      // 3. OTP talab qilinmoqda (kassir/menejer)
      const detail = res.detail || {};
      if (detail.otp_required) {
        btn.textContent = _t('login.submit', 'Kirish'); btn.disabled = false;
        showOtpForm(phone, detail.otp_session);
        return;
      }

      errEl.textContent = _t('app.unknown_resp', "Noma'lum server javobi. Qayta urining.");

    } catch (e) {
      console.error('Login xatosi:', e.message, '| Tel:', phone);
      if (e.network || !navigator.onLine) {
        // Internet yo'q — shu qurilmada avval kirgan hisob bilan oflayn kiramiz
        const r = await _offlineLogin(phone, password);
        if (r === 'ok') { btn.textContent = _t('login.submit', 'Kirish'); btn.disabled = false; return; }
        errEl.textContent = r === 'bad_password'
          ? _t('app.off_bad_pass', "Parol noto'g'ri (oflayn rejim)")
          : _t('app.off_need_first', "Internet yo'q. Oflayn kirish uchun bu kompyuterda avval internet bilan bir marta kirgan bo'lishingiz kerak.");
      } else if (e.status === 429 || e.message.includes('429')) {
        errEl.textContent = _t('app.too_many', "Juda ko'p urinish. Bir necha daqiqa kuting.");
      } else if (!e.status && (e.name === 'UnknownError' || /Internal error|backing store/i.test(e.message || ''))) {
        // Mahalliy baza (IndexedDB) band — odatda dasturning boshqa (eski) oynasi ochiq qolgan
        errEl.textContent = _t('app.db_locked', 'Mahalliy baza band: E-Code POS boshqa oynada ochiq. Barcha E-Code POS oynalarini yopib, dasturni qayta oching.');
      } else {
        // Server qaytargan xatoni to'g'ridan-to'g'ri ko'rsatish
        errEl.textContent = e.message || _t('app.login_err', 'Login xatosi');
      }
    }

    btn.textContent = _t('login.submit', 'Kirish'); btn.disabled = false;
  }

  function showOtpForm(phone, otp_session) {
    document.getElementById('login-step-1').style.display = 'none';
    const step = document.getElementById('login-step-otp');
    step.style.display = 'block';
    step.dataset.phone = phone;
    step.dataset.otpSession = otp_session || '';
    document.getElementById('otp-input').value = '';
    document.getElementById('login-error').textContent = '';
    setTimeout(() => document.getElementById('otp-input').focus(), 100);
  }

  async function submitOtp() {
    const step = document.getElementById('login-step-otp');
    const phone = step.dataset.phone;
    const otp_session = step.dataset.otpSession;
    const otp = document.getElementById('otp-input').value.trim();
    const errEl = document.getElementById('login-error');
    errEl.textContent = '';
    if (!otp) { errEl.textContent = _t('app.need_otp', 'Kodni kiriting'); return; }
    try {
      const res = await API.auth.loginVerify(phone, otp, otp_session);
      if (res.access_token) {
        DB.set('accessToken', res.access_token);
        DB.set('refreshToken', res.refresh_token || '');
        DB.set('user', res.user || {});
        const u = res.user || {};
        DB.setCompany(u.company_id || u.branch_id || u.id);
        await _saveOfflineProfile(res, u.company_id || u.branch_id || u.id);
        await DB.initDB();
        showApp();
      }
    } catch (e) { errEl.textContent = e.message; }
  }

  function showCompanySelect(companies, temp_token, user) {
    document.getElementById('login-step-1').style.display = 'none';
    document.getElementById('login-step-company').style.display = 'block';
    document.getElementById('login-error').textContent = '';
    const list = document.getElementById('company-list');
    list.innerHTML = companies.map(c => `
      <button type="button" class="lc-co" onclick="App.submitCompanySelect(${c.company_id}, '${temp_token}')">
        <b>${esc(c.company_name)}</b><span>${esc(c.role || '')}</span>
      </button>
    `).join('');
  }

  async function submitCompanySelect(company_id, temp_token) {
    const errEl = document.getElementById('login-error');
    errEl.textContent = '';
    try {
      const res = await API.auth.selectCompany(temp_token, company_id);
      if (res.access_token) {
        DB.set('accessToken', res.access_token);
        DB.set('refreshToken', res.refresh_token || '');
        DB.set('user', res.user || {});
        DB.setCompany(company_id);
        await _saveOfflineProfile(res, company_id);
        await DB.initDB();
        showApp();
      }
    } catch (e) { errEl.textContent = e.message; }
  }

  function backToLogin() {
    document.getElementById('login-step-1').style.display = 'block';
    document.getElementById('login-step-otp').style.display = 'none';
    document.getElementById('login-step-company').style.display = 'none';
    document.getElementById('login-error').textContent = '';
  }


  async function showApp() {
    document.getElementById('login-screen').style.display = 'none';
    const topbar = document.getElementById('topbar');
    if (topbar) topbar.style.display = 'flex';
    document.getElementById('app').style.display = 'flex';

    const user = DB.get('user', {});
    _refreshStaffList();   // fon rejimida: rahbar kirsa xodimlar ro'yxati yangilanadi
    document.getElementById('user-name').textContent = user.name || _t('app.default_user', 'Foydalanuvchi');

    // Smena: offline — oxirgi ma'lum holat qoladi, u ham bo'lmasa noma'lum (sotuv to'xtamaydi)
    await Shift.load();

    // Init modules
    await POS.init();
    // Smena yopiq bo'lsa sotuv smena ochilgandan keyin boshlanadi (web "Sotuv" kabi)
    if (Shift.needsOpen()) Shift.openDialog(false);
    Settings.init();
    Reports.initDates();
    // Hippo Communicator holatini fon rejimida tekshiramiz
    if (typeof Fiscal !== 'undefined') Fiscal.init().catch(() => {});

    // Saqlangan Hippo tokeni bo'lsa — main processga yuboramiz
    if (window.hippo) {
      const hippoToken = DB.get('hippo_token', '');
      if (hippoToken) window.hippo.setToken(hippoToken).catch(() => {});
    }

    // Yangi versiya yuklanganda kassirga xabar (o'rnatish dasturdan chiqilganda yoki Sozlamalarda)
    if (window.electron && window.electron.updater && !App._updBound) {
      App._updBound = true;
      window.electron.updater.onState((s) => { if (s && s.status === 'ready') Toast.info(_t('app.upd_ready_toast', 'Yangi versiya {ver} yuklandi. Sozlamalar → Yangilanish dan o\'rnating', { ver: s.version })); });
    }

    // Set online status
    updateOnlineStatus(navigator.onLine);

    // Start advanced offline-first Sync Engine
    Sync.start();

    // Dastur ishga tushganda orqa fonda ma'lumotlarni yangilash
    setTimeout(() => {
      if (navigator.onLine) {
        Sync.downloadData(false);
      }
    }, 1500);
  }

  async function logout() {
    let pending = 0;
    try { pending = ((await DB.idbGetAll('offline_sales')) || []).length; } catch {}
    const pendingWarn = pending
      ? `<p style="margin-top:8px;font-size:13px;color:#dc2626;font-weight:600;">${_t('app.logout_pending', '⚠️ {n} ta chek serverga hali yuborilmagan. Ular o\'chirilmaydi, qayta kirganingizda (internet bilan) yuboriladi.', { n: pending })}</p>`
      : '';
    // window.confirm() o'rniga o'z modalimiz — native dialog fokusni o'g'irlab qo'yadi
    Modal.show(_t('app.logout_title', 'Tizimdan chiqish'), `
      <p style="margin-bottom:8px;font-size:15px;">${_t('nav.logout_confirm_msg', 'Tizimdan chiqmoqchimisiz?')}</p>
      <p style="font-size:12px;color:var(--text2);">${_t('app.logout_hint', "Tovarlar va mijozlar ma'lumoti oflayn ishlash uchun shu kompyuterda saqlanadi.")}</p>${pendingWarn}`,
      [
        { label: _t('app.logout_do', '🚪 Chiqish'), cls: 'btn-danger', fn: () => { Modal.close(); _doLogout(); } },
        { label: _t('common.cancel', 'Bekor'), cls: 'btn-secondary', fn: Modal.close },
      ]
    );
  }

  function _doLogout() {
    _snapshotTokens();
    // Stop background sync loop first
    if (window.Sync && Sync.stop) Sync.stop();

    // Delete any pending sale that was auto-saved during this session
    const autoPendingIds = DB.get('_autoPendingIds', []);
    autoPendingIds.forEach(id => API.sales.del(id).catch(() => {}));
    DB.remove('_autoPendingIds');
    DB.remove('_autoPendingId');

    // Reset POS edit state before clearing session
    if (window.POS && POS.cancelEdit) POS.cancelEdit();

    // Clear offline cache
    // Yuborilmagan cheklar va katalog (tovar/mijoz) O'CHIRILMAYDI — oflayn kirish va qayta yuborish uchun kerak

    DB.remove('accessToken');
    DB.remove('refreshToken');
    DB.remove('user');
    DB.remove('currentShift');
    Shift.reset();
    // Sevimlilar va asosiy mijoz o'chirilmaydi: ular kompaniya bo'yicha saqlanadi (c<id>_favorites_full,
    // c<id>_defaultCustomerId), qayta kirganda qaytadi, boshqa kompaniyaga aralashmaydi
    // Kompaniya ID ni ham tozalaymiz — yangi kirishda boshqa kompaniya aralashib ketmasin
    localStorage.removeItem('currentCompanyId');

    document.getElementById('app').style.display = 'none';
    document.getElementById('login-screen').style.display = 'flex';
    // Telefon va parol maydonlarini tozalash
    const phoneEl = document.getElementById('l-phone');
    if (phoneEl) phoneEl.value = '';
    _staffOther = false;
    renderStaffPicker();
    const passEl = document.getElementById('l-pass');
    if (passEl) passEl.value = '';
    const topbar = document.getElementById('topbar');
    if (topbar) topbar.style.display = 'none';

    // Reset login button
    const loginBtn = document.getElementById('login-btn');
    if (loginBtn) { loginBtn.textContent = _t('login.submit', 'Kirish'); loginBtn.disabled = false; }
    const loginErr = document.getElementById('login-error');
    if (loginErr) loginErr.textContent = '';
    // Show step 1 in case user was in OTP/company-select step
    const step1 = document.getElementById('login-step-1');
    if (step1) step1.style.display = 'block';
    const stepOtp = document.getElementById('login-step-otp');
    if (stepOtp) stepOtp.style.display = 'none';
    const stepCo = document.getElementById('login-step-company');
    if (stepCo) stepCo.style.display = 'none';

    // Barcode scanner capture input ni o'chirish
    const scanCap = document.getElementById('scan-cap');
    if (scanCap) scanCap.remove();

    // Reset _scanBound
    const posPage = document.getElementById('page-pos');
    if (posPage) posPage._scanBound = false;

    // Login inputiga fokus — modal yopilgandan keyin ishonchli ishlashi uchun kechiktiriladi
    setTimeout(() => {
      const ph = document.getElementById('l-phone');
      if (ph) { ph.removeAttribute('disabled'); ph.readOnly = false; }
      _focusLogin();
    }, 150);
  }

  function nav(page) {
    // Auto-save POS cart as pending when navigating away
    const activePage = document.querySelector('.page.active')?.id?.replace('page-', '');
    if (activePage === 'pos' && page !== 'pos' && !POS.cartIsEmpty()) {
      POS.savePending(true);
    }

    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    const pageEl = document.getElementById(`page-${page}`);
    const btnEl  = document.querySelector(`.nav-btn[data-page="${page}"]`);
    if (pageEl) pageEl.classList.add('active');
    if (btnEl)  btnEl.classList.add('active');

    // Lazy load data on navigation
    if (page === 'pos')       { POS.loadFromDB(); setTimeout(() => POS.focusScan(), 150); }
    if (page === 'sales')     Sales.load();
    if (page === 'returns')   Returns.load();
    if (page === 'products')  Products.load();
    if (page === 'customers') Customers.load();
    if (page === 'reports')   Reports.load();
  }

  // Sozlamalar -> Smena ham shu holatni yangilaydi (sotuv ekrani tepasidagi tugma, sotuvdan oldingi tekshiruv)
  function updateShiftUI(shift) { Shift.set(shift); }

  function toggleShift() { Shift.action(); }

  // ── Online/Offline status UI ───────────────────────────────────────────
  function updateOnlineStatus(online) {
    const el = document.getElementById('online-status');
    if (!el) return;
    if (online) {
      el.innerHTML = `<span class="online-dot" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--green)"></span> ${_t('nav.online', 'Online')}`;
    } else {
      el.innerHTML = `<span class="offline-dot" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--red)"></span> ${_t('nav.offline', 'Offline')}`;
    }
  }

  function stopSync() {
    // Sync.js manages its own interval now
  }

  // Keyboard shortcuts
  document.addEventListener('keydown', e => {
    // Ekran masshtabi: Ctrl + "+" / Ctrl + "-" / Ctrl + 0 (Sozlamalar -> Ekran bilan bir xil)
    if (e.ctrlKey && !e.altKey && window.Settings && Settings.zoomStep) {
      if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') { e.preventDefault(); Settings.zoomStep(1, true); return; }
      if (e.key === '-' || e.code === 'NumpadSubtract') { e.preventDefault(); Settings.zoomStep(-1, true); return; }
      if (e.key === '0' || e.code === 'Numpad0') { e.preventDefault(); Settings.setZoom(1, true); return; }
    }
    if (e.key === 'F1') { e.preventDefault(); nav('pos'); }
    if (e.key === 'F2') { e.preventDefault(); nav('sales'); }
    if (e.key === 'F3') {
      e.preventDefault();
      if (document.getElementById('page-pos')?.classList.contains('active')) {
        if (window.POS && POS.openSearchModal) POS.openSearchModal();
      } else {
        nav('products');
      }
    }
    if (e.key === 'F4') {
      e.preventDefault();
      if (document.getElementById('page-pos')?.classList.contains('active')) {
        if (!document.getElementById('modal-overlay')?.classList.contains('hidden')) return;
        const closeBtn = document.getElementById('plu-close-x');
        if (closeBtn) closeBtn.click();
        else if (window.POS && POS.openPluModal) POS.openPluModal();
      } else {
        nav('customers');
      }
    }
    if (e.key === 'F5') { e.preventDefault(); nav('reports'); }
    if (e.code === 'Space' || e.key === ' ') {
      const tag = e.target.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button') return;
      // Modal ochiq yoki savatda tovar bor bo'lsa — tasodifan ombor almashmasin
      if (!document.getElementById('modal-overlay')?.classList.contains('hidden')) return;
      if (window.POS && !POS.cartIsEmpty()) return;

      if (document.getElementById('page-pos')?.classList.contains('active')) {
        e.preventDefault();
        if (window.POS && POS.cycleWarehouse) POS.cycleWarehouse();
      }
    }
    if (e.key === 'Escape') Modal.dismiss();
    if (e.key === 'F12') { e.preventDefault(); nav('settings'); }
  });

  return { boot, login, logout, nav, updateShiftUI, toggleShift, updateOnlineStatus,
           submitOtp, submitCompanySelect, backToLogin, pickStaff, loginOtherPhone, logoutNow: _doLogout };
})();

// Start
window.addEventListener('DOMContentLoaded', () => App.boot());
