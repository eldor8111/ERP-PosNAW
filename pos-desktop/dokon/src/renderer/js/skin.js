// ── Skin: emoji-belgilarni izchil SVG ikonalarga almashtiradi ───────────────
// Interfeys matnlaridagi funksional emoji (👁 🖨 ✏ ...) chiziqli SVG ikonaga aylanadi,
// bezak emoji (✅ ❌ ⚠ ⏳ ...) olib tashlanadi. Statik va dinamik (innerHTML, textContent) matnlar uchun ishlaydi.
(function () {
  const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    eye:       svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>'),
    printer:   svg('<path d="M6 9V3h12v6"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="7" rx="1"/>'),
    edit:      svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
    search:    svg('<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>'),
    building:  svg('<path d="M4 9l1.6-5h12.8L20 9"/><path d="M5 9v11h14V9"/><path d="M9 20v-6h6v6"/>'),
    user:      svg('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
    plus:      svg('<path d="M12 5v14M5 12h14"/>'),
    receipt:   svg('<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z"/><path d="M9 8h6M9 12h6"/>'),
    cart:      svg('<path d="M3 4h2l2.4 10.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 1.9-1.4L21 8H6"/><circle cx="10" cy="20" r="1.3"/><circle cx="18" cy="20" r="1.3"/>'),
    star:      svg('<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>'),
    refresh:   svg('<path d="M21 12a9 9 0 0 1-15.5 6.2M3 12a9 9 0 0 1 15.5-6.2"/><path d="M21 4v5h-5M3 20v-5h5"/>'),
    save:      svg('<path d="M5 3h11l4 4v14H5z"/><path d="M8 3v5h8V3M8 21v-7h8v7"/>'),
    chart:     svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
    wallet:    svg('<path d="M3 7a2 2 0 0 1 2-2h13v4"/><path d="M3 7v11a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2z"/><circle cx="16.5" cy="14.5" r="1.2"/>'),
    gear:      svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
    clock:     svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    key:       svg('<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/>'),
    play:      svg('<path d="M7 4v16l13-8z"/>'),
    stop:      svg('<rect x="6" y="6" width="12" height="12" rx="1.5"/>'),
    logout:    svg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>'),
    clipboard: svg('<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>'),
    link:      svg('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>'),
    scale:     svg('<path d="M12 3v18M5 21h14M5 7h14"/><path d="M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z"/>'),
    box:       svg('<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>'),
    monitor:   svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
    tag:       svg('<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>'),
  };
  // Funksional emoji -> ikona
  const MAP = {
    '👁': 'eye', '🖨': 'printer', '✏': 'edit', '🔍': 'search', '🏢': 'building', '👤': 'user', '➕': 'plus',
    '🧾': 'receipt', '🛒': 'cart', '⭐': 'star', '🔄': 'refresh', '⟳': 'refresh', '💾': 'save', '📊': 'chart',
    '💰': 'wallet', '⚙': 'gear', '⏱': 'clock', '🔑': 'key', '▶': 'play', '⏹': 'stop', '🚪': 'logout',
    '📋': 'clipboard', '🔗': 'link', '⚖': 'scale', '📦': 'box', '🖥': 'monitor', '🏷': 'tag',
  };
  const DOTS = { '🔴': 'dot-red', '🟣': 'dot-purple', '🟢': 'dot-green' };

  const PICT_G = /[\p{Extended_Pictographic}⟳▶️‍]/u;
  const PICT_ONE = /\p{Extended_Pictographic}/u;
  const SKIP_PARENT = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'TITLE', 'OPTION', 'SELECT']);

  function iconEl(name) {
    const s = document.createElement('span');
    s.className = 'ic';
    s.innerHTML = ICONS[name];
    return s;
  }

  function stripOnly(t) {
    return t.replace(/[\p{Extended_Pictographic}️‍]+\s*/gu, '').replace(/\s{2,}/g, ' ');
  }

  function processText(node) {
    const t = node.nodeValue;
    if (!t || !PICT_G.test(t)) return;
    const parent = node.parentNode;
    if (!parent) return;
    if (parent.nodeType === 1 && (SKIP_PARENT.has(parent.tagName) || parent.closest('select'))) {
      node.nodeValue = stripOnly(t).replace(/^\s+/, '');
      return;
    }
    const frag = document.createDocumentFragment();
    let buf = '';
    let skipSpace = false;
    const flush = () => { if (buf) { frag.appendChild(document.createTextNode(buf)); buf = ''; } };
    for (const ch of t) {
      if (ch === '️' || ch === '‍') continue;
      if (MAP[ch]) { flush(); frag.appendChild(iconEl(MAP[ch])); skipSpace = false; continue; }
      if (DOTS[ch]) {
        flush();
        const d = document.createElement('span'); d.className = 'dot ' + DOTS[ch]; frag.appendChild(d);
        skipSpace = false; continue;
      }
      if (PICT_ONE.test(ch)) { skipSpace = true; continue; } // bezak emoji — olib tashlaymiz
      if (skipSpace && /\s/.test(ch)) continue;
      skipSpace = false;
      buf += ch;
    }
    flush();
    node.replaceWith(frag);
  }

  function stripAttrs(root) {
    const els = root.nodeType === 1 ? [root, ...root.querySelectorAll('[placeholder],[title]')] : [];
    for (const el of els) {
      for (const a of ['placeholder', 'title']) {
        const v = el.getAttribute && el.getAttribute(a);
        if (v && PICT_G.test(v)) el.setAttribute(a, stripOnly(v).trim());
      }
    }
  }

  function walk(n) {
    if (n.nodeType === 3) { processText(n); return; }
    if (n.nodeType !== 1 || SKIP_PARENT.has(n.tagName)) return;
    if (!PICT_G.test(n.textContent || '') && !n.querySelector('[placeholder],[title]') && !n.hasAttribute('title') && !n.hasAttribute('placeholder')) return;
    stripAttrs(n);
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
    const list = [];
    while (w.nextNode()) list.push(w.currentNode);
    list.forEach(processText);
  }

  // ── Maxsus ochiladigan menyu: <select> ning OS oynasi o'rniga ──────────────
  const CHEV  = '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>';
  const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  let openMenu = null;

  function closeMenu() {
    if (!openMenu) return;
    openMenu.el.remove();
    openMenu.btn.classList.remove('open');
    openMenu = null;
  }

  function positionMenu(m) {
    const r = m.btn.getBoundingClientRect();
    const w = Math.max(r.width, 190);
    m.el.style.minWidth = w + 'px';
    const h = m.el.offsetHeight;
    let top = r.bottom + 6;
    if (top + h > window.innerHeight - 8 && r.top - h - 6 > 8) top = r.top - h - 6;
    let left = r.left;
    if (left + w > window.innerWidth - 8) left = Math.max(8, window.innerWidth - w - 8);
    m.el.style.left = left + 'px';
    m.el.style.top = top + 'px';
  }

  function highlight(m, idx) {
    const items = m.el.querySelectorAll('.dd-item');
    if (!items.length) return;
    m.idx = (idx + items.length) % items.length;
    items.forEach((it, i) => it.classList.toggle('hl', i === m.idx));
    items[m.idx].scrollIntoView({ block: 'nearest' });
  }

  function choose(m, opt) {
    const sel = m.sel;
    closeMenu();
    if (opt.disabled) return;
    if (sel.value !== opt.value) {
      sel.value = opt.value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    m.btn.focus();
  }

  function openList(sel, btn) {
    closeMenu();
    const el = document.createElement('div');
    el.className = 'dd-menu';
    el.setAttribute('role', 'listbox');
    const opts = Array.from(sel.options);
    opts.forEach((o, i) => {
      const it = document.createElement('div');
      it.className = 'dd-item' + (i === sel.selectedIndex ? ' sel' : '') + (o.disabled ? ' dis' : '');
      it.setAttribute('role', 'option');
      it.innerHTML = '<span class="dd-text"></span><span class="dd-check">' + CHECK + '</span>';
      it.firstChild.textContent = o.textContent;
      it.addEventListener('mousedown', (e) => { e.preventDefault(); choose(openMenu, o); });
      el.appendChild(it);
    });
    document.body.appendChild(el);
    btn.classList.add('open');
    openMenu = { el, btn, sel, idx: Math.max(0, sel.selectedIndex) };
    positionMenu(openMenu);
    highlight(openMenu, openMenu.idx);
  }

  // w — oldindan o'lchangan kenglik (enhanceAll): DOM o'zgarishidan oldin o'qiladi
  function enhanceSelect(sel, w) {
    const wrap = document.createElement('span');
    wrap.className = 'dd';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dd-btn';
    btn.innerHTML = '<span class="dd-label"></span><span class="dd-chev">' + CHEV + '</span>';
    if (w > 60) btn.style.minWidth = w + 'px';
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(btn);
    wrap.appendChild(sel);
    sel.classList.add('dd-native');
    sel.tabIndex = -1;

    const refresh = () => {
      const o = sel.options[sel.selectedIndex];
      btn.querySelector('.dd-label').textContent = o ? o.textContent : '';
      btn.disabled = sel.disabled;
    };
    const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    Object.defineProperty(sel, 'value', {
      configurable: true,
      get() { return desc.get.call(this); },
      set(v) { desc.set.call(this, v); refresh(); },
    });
    new MutationObserver(refresh).observe(sel, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['selected', 'disabled'] });
    sel.addEventListener('change', refresh);
    sel.__dd = { refresh };
    refresh();

    btn.addEventListener('click', () => { if (openMenu && openMenu.btn === btn) closeMenu(); else openList(sel, btn); });
    btn.addEventListener('keydown', (e) => {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key) && !openMenu) { e.preventDefault(); openList(sel, btn); }
    });
  }

  function collectSelects(n, out) {
    if (n.nodeType !== 1) return;
    if (n.tagName === 'SELECT') out.push(n);
    else if (n.querySelector) n.querySelectorAll('select').forEach((s) => out.push(s));
  }

  // Avval hamma select o'lchanadi (bitta layout), keyin DOM o'zgaradi. Har select uchun o'qish-yozish
  // navbatlashsa brauzer har safar sahifani qayta joylashtirardi (savatda 15 qator = 15 marta)
  function enhanceAll(list) {
    const todo = list.filter((sel) => !sel.__dd && !sel.multiple && !sel.hasAttribute('data-native') && sel.parentNode);
    // data-dd-fluid: doim ko'rinadigan, kengligi CSS da (savat qatori) — o'lchanmaydi, layout umuman bo'lmaydi
    const meas = todo.map((sel) => (sel.hasAttribute('data-dd-fluid') ? [sel, true, 0]
      : [sel, getComputedStyle(sel).display !== 'none', sel.offsetWidth]));
    meas.forEach(([sel, visible, w]) => { if (visible && !sel.__dd) enhanceSelect(sel, w); });
  }

  document.addEventListener('keydown', (e) => {
    if (!openMenu) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const b = openMenu.btn; closeMenu(); b.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); highlight(openMenu, openMenu.idx + 1); }
    else if (e.key === 'ArrowUp')   { e.preventDefault(); e.stopPropagation(); highlight(openMenu, openMenu.idx - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); choose(openMenu, openMenu.sel.options[openMenu.idx]); }
    else if (e.key === 'Tab') closeMenu();
  }, true);
  document.addEventListener('mousedown', (e) => {
    if (openMenu && !openMenu.el.contains(e.target) && !openMenu.btn.contains(e.target)) closeMenu();
  }, true);
  window.addEventListener('resize', closeMenu);
  document.addEventListener('scroll', (e) => { if (openMenu && !openMenu.el.contains(e.target)) closeMenu(); }, true);

  const obs = new MutationObserver((muts) => {
    const sels = [];
    for (const m of muts) {
      if (m.type === 'characterData') processText(m.target);
      else m.addedNodes.forEach((n) => collectSelects(n, sels));
    }
    if (sels.length) enhanceAll(sels);
    for (const m of muts) if (m.type !== 'characterData') m.addedNodes.forEach(walk);
  });

  function start() {
    const sels = [];
    collectSelects(document.body, sels);
    enhanceAll(sels);
    walk(document.body);
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);

  window.Skin = { icon: (name) => `<span class="ic">${ICONS[name] || ''}</span>`, walk };
})();
