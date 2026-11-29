// ── Utilities ──────────────────────────────────────────────────────────────
// HTML ga qo'yiladigan tashqi matnni (tovar/mijoz nomi va h.k.) ekranlash
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// Inline onclick="..." ichidagi JS satr argumenti uchun: JSON + HTML ekranlash
function jsArg(v) {
  return esc(JSON.stringify(v ?? ''));
}
function fmt(n) {
  if (n == null) return '0';
  return Number(n).toLocaleString('uz-UZ') + " so'm";
}
function fmtNum(n) {
  return Number(n || 0).toLocaleString('uz-UZ');
}
function fmtDate(d) {
  if (!d) return '—';
  let ds = String(d);
  if (!ds.includes('T') && ds.includes(' ')) {
    ds = ds.replace(' ', 'T');
  }
  const dt = new Date(ds);
  return dt.toLocaleString('uz-UZ', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' });
}
function fmtDateOnly(d) {
  if (!d) return '—';
  let ds = String(d);
  if (!ds.includes('T') && ds.includes(' ')) {
    ds = ds.replace(' ', 'T');
  }
  return new Date(ds).toLocaleDateString('uz-UZ', { day:'2-digit', month:'2-digit', year:'numeric' });
}

// Toast notifications — bir vaqtda faqat bitta toast ko'rinadi
const Toast = (() => {
  let _current = null;   // Joriy toast elementi
  let _timer   = null;   // Joriy avtomatik o'chirish timeri

  // Kassada o'ng tepada to'lov paneli (jami summa) turadi: xabar savat oynasining pastida, o'rtada chiqadi.
  // Oyna ochiq bo'lsa (to'lov, F3 qidiruv, retsept, birlik tanlash...) — odatdagi joyida, oyna tugmalarini yopmasin
  function _place(c) {
    const page = document.getElementById('page-pos');
    const cartEl = page && page.classList.contains('active') && page.querySelector('.soft-cart-card');
    const search = document.getElementById('search-modal');
    const covered = document.querySelector('[id$="-overlay"]:not(.hidden)') || (search && search.style.display && search.style.display !== 'none');
    const r = cartEl && !covered ? cartEl.getBoundingClientRect() : null;
    if (!r || !r.width) { c.classList.remove('at-cart'); c.style.left = c.style.bottom = ''; return; }
    c.classList.add('at-cart');
    c.style.left = Math.round(r.left + r.width / 2) + 'px';
    c.style.bottom = Math.round(window.innerHeight - r.bottom + 14) + 'px';
  }

  function show(msg, type = 'info', duration = 3000) {
    // Eski toastni darhol olib tashlaymiz
    if (_timer) { clearTimeout(_timer); _timer = null; }
    if (_current) {
      _current.remove();
      _current = null;
    }

    const c = document.getElementById('toast-container');
    _place(c);
    const t = document.createElement('div');
    t.className = `toast ${type}`;
    t.textContent = msg;
    c.appendChild(t);
    _current = t;

    _timer = setTimeout(() => {
      if (_current === t) {
        t.style.opacity = '0';
        t.style.transition = 'opacity .3s';
        setTimeout(() => { if (_current === t) { t.remove(); _current = null; } }, 300);
      }
      _timer = null;
    }, duration);
  }

  return {
    show,
    success: (msg) => show(msg, 'success'),
    error:   (msg) => show(msg, 'error', 4000),
    info:    (msg) => show(msg, 'info'),
    warning: (msg) => show(msg, 'warning', 4000),
    warn:    (msg) => show(msg, 'warning', 4000),
  };
})();


// Modal
const Modal = {
  _persistent: false,
  // opts.persistent = true: Esc yoki fon bosilganda yopilmaydi (faqat tugmalar orqali)
  show(title, body, actions = [], opts = {}) {
    Modal._persistent = !!opts.persistent;
    const box = document.getElementById('modal-box');
    if (box) box.classList.toggle('modal-wide', !!opts.wide);
    const x = document.getElementById('modal-x');
    if (x) x.style.display = opts.persistent ? 'none' : 'flex';
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = body;
    const ac = document.getElementById('modal-actions');
    ac.innerHTML = '';
    actions.forEach(a => {
      const b = document.createElement('button');
      b.className = `btn ${a.cls || 'btn-secondary'}`;
      b.textContent = a.label;
      b.onclick = a.fn;
      ac.appendChild(b);
    });
    document.getElementById('modal-overlay').classList.remove('hidden');
  },
  close() { Modal._persistent = false; document.getElementById('modal-overlay').classList.add('hidden'); },
  dismiss() { if (!Modal._persistent) Modal.close(); },
  closeOnBg(e) { if (e.target === document.getElementById('modal-overlay')) Modal.dismiss(); },
};

// Payment type label
function payLabel(type) {
  const m = {
    cash:'Naqd', card:'Karta', uzcard:'UzCard', humo:'Humo',
    debt:'Qarz', mixed:'Aralash', click:'Click', payme:'Payme',
    uzum:'Uzum', cashback:'Keshbek'
  };
  return m[type] || type || '—';
}

// Status badge
function statusBadge(s) {
  if (s === 'completed') return '<span class="badge badge-green">Bajarilgan</span>';
  if (s === 'returned')  return '<span class="badge badge-red">Qaytarilgan</span>';
  if (s === 'pending')   return '<span class="badge badge-yellow">Tasdiqlash kutulmoqda</span>';
  return `<span class="badge badge-gray">${esc(s)}</span>`;
}
