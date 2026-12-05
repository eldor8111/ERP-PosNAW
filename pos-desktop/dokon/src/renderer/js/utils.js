// ── Utilities ──────────────────────────────────────────────────────────────
// HTML ga qo'yiladigan tashqi matnni (tovar/mijoz nomi va h.k.) ekranlash
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// Inline onclick="..." ichidagi JS satr argumenti uchun: JSON + HTML ekranlash
function jsArg(v) {
  return esc(JSON.stringify(v ?? ''));
}
// Mahsulotning qo'shimcha kod/barkod maydonlarini ro'yxatga aylantirish
function extractCodeList(raw) {
  if (!raw) return [];
  if (typeof raw === 'string') {
    const t = raw.trim();
    if (!t) return [];
    if (t.startsWith('[')) {
      try { return extractCodeList(JSON.parse(t)); } catch {}
    }
    return t.split(/[,;\n\r]+/).map(s => s.trim()).filter(Boolean);
  }
  if (Array.isArray(raw)) {
    const out = [];
    for (const item of raw) {
      if (item && typeof item === 'object') {
        const c = String(item.barcode ?? item.sku ?? item.code ?? '').trim();
        if (c) out.push(c);
      } else if (item != null) {
        const c = String(item).trim();
        if (c) out.push(c);
      }
    }
    return out;
  }
  return [];
}
// Mahsulotdagi barcha shtrix-kod va artikul/SKU kodlarini yig'ish
function collectProductCodes(p, opts) {
  if (!p) return [];
  const includeSku = !opts || opts.includeSku !== false;
  const includeUnits = !!(opts && opts.includeUnits);
  const seen = new Set();
  const add = (val) => {
    const s = val == null ? '' : String(val).trim();
    if (s) seen.add(s);
  };
  add(p.barcode);
  add(p.product_code);
  if (includeSku) add(p.sku);
  extractCodeList(p.barcodes).forEach(add);
  extractCodeList(p.extra_barcodes).forEach(add);
  extractCodeList(p.extra_product_codes).forEach(add);
  if (Array.isArray(p.variants)) {
    for (const v of p.variants) {
      if (!v) continue;
      add(v.barcode);
      if (includeSku) add(v.sku);
    }
  }
  if (includeUnits && Array.isArray(p.units)) {
    for (const u of p.units) {
      if (u && u.barcode) add(u.barcode);
    }
  }
  return Array.from(seen);
}
function buildProductSearchStr(p) {
  if (!p) return '';
  return `${p.name || ''} ${p.plu_code || ''} ${collectProductCodes(p).join(' ')}`.toLowerCase();
}
function _t(key, fallbackOrParams, params) {
  const fb = typeof fallbackOrParams === 'string' ? fallbackOrParams : key;
  const p = (fallbackOrParams && typeof fallbackOrParams === 'object') ? fallbackOrParams : params;
  let str = (typeof I18N !== 'undefined') ? I18N.t(key, p) : fb;
  if (str === key && typeof fallbackOrParams === 'string') str = fb;
  if (p && typeof p === 'object' && typeof I18N === 'undefined') {
    Object.keys(p).forEach(k => { str = str.replace(new RegExp('\\{' + k + '\\}', 'g'), p[k] ?? ''); });
  }
  return str;
}
function _cur() { return (typeof I18N !== 'undefined' && I18N.meta) ? I18N.meta().currency : "so'm"; }
function _loc() { return (typeof I18N !== 'undefined' && I18N.meta) ? I18N.meta().locale : 'uz-UZ'; }

function fmt(n) {
  if (n == null) return '0';
  return Number(n).toLocaleString(_loc()) + ' ' + _cur();
}
function fmtNum(n) {
  return Number(n || 0).toLocaleString(_loc());
}
function fmtDate(d) {
  if (!d) return '—';
  let ds = String(d);
  if (!ds.includes('T') && ds.includes(' ')) {
    ds = ds.replace(' ', 'T');
  }
  const dt = new Date(ds);
  return dt.toLocaleString(_loc(), { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' });
}
function fmtDateOnly(d) {
  if (!d) return '—';
  let ds = String(d);
  if (!ds.includes('T') && ds.includes(' ')) {
    ds = ds.replace(' ', 'T');
  }
  return new Date(ds).toLocaleDateString(_loc(), { day:'2-digit', month:'2-digit', year:'numeric' });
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
    cash:     _t('pay.cash', 'Naqd'),
    card:     _t('pay.card', 'Karta'),
    uzcard:   _t('pay.uzcard', 'UzCard'),
    humo:     _t('pay.humo', 'Humo'),
    debt:     _t('pay.debt', 'Qarz'),
    mixed:    _t('pay.mixed', 'Aralash'),
    click:    _t('pay.click', 'Click'),
    payme:    _t('pay.payme', 'Payme'),
    uzum:     _t('pay.uzum', 'Uzum'),
    cashback: _t('pay.cashback', 'Keshbek'),
  };
  return m[type] || type || '—';
}

// Status badge
function statusBadge(s) {
  if (s === 'completed') return `<span class="badge badge-green">${_t('status.completed', 'Bajarilgan')}</span>`;
  if (s === 'returned')  return `<span class="badge badge-red">${_t('status.returned', 'Qaytarilgan')}</span>`;
  if (s === 'pending')   return `<span class="badge badge-yellow">${_t('status.pending', 'Kutilmoqda')}</span>`;
  if (s === 'partial_refund') return `<span class="badge badge-yellow">${_t('status.partial_refund', 'Qisman qaytarilgan')}</span>`;
  if (s === 'refunded')  return `<span class="badge badge-red">${_t('status.returned', 'Qaytarilgan')}</span>`;
  if (s === 'cancelled') return `<span class="badge badge-gray">${_t('status.cancelled', 'Bekor qilingan')}</span>`;
  return `<span class="badge badge-gray">${esc(s)}</span>`;
}
