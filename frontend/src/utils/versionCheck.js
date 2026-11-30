// Yangi deploydan keyin ochiq qolgan tab eski JS bilan ishlashda davom etadi (eski menyu, eski sahifalar).
// index.html (no-cache) dagi asosiy skript nomi joriy sahifanikidan farq qilsa, pastda "Yangilash" tugmasi chiqadi.
// Avtomatik qayta yuklanmaydi: kiritilayotgan forma yo'qolmasin.

const SCRIPT_RE = /\/assets\/index-[\w-]+\.js/;
const EVERY_MS = 5 * 60 * 1000;

function currentScript() {
  const el = document.querySelector('script[type="module"][src*="/assets/index-"]');
  const m = el && el.getAttribute('src').match(SCRIPT_RE);
  return m ? m[0] : null;
}

function showBanner() {
  if (document.getElementById('new-version-banner')) return;
  const bar = document.createElement('div');
  bar.id = 'new-version-banner';
  bar.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:9999;display:flex;align-items:center;gap:12px;'
    + 'padding:10px 12px 10px 16px;background:#1E293B;color:#fff;border-radius:12px;font:500 14px system-ui,sans-serif;'
    + 'box-shadow:0 4px 16px rgba(15,23,42,.25);max-width:calc(100vw - 32px)';
  const text = document.createElement('span');
  text.textContent = "Tizimning yangi versiyasi chiqdi";
  const btn = document.createElement('button');
  btn.textContent = 'Yangilash';
  btn.style.cssText = 'background:#2563EB;color:#fff;border:0;border-radius:8px;padding:6px 14px;font:600 14px system-ui,sans-serif;cursor:pointer';
  btn.onclick = () => window.location.reload();
  bar.append(text, btn);
  document.body.appendChild(bar);
}

export function startVersionCheck() {
  const mine = currentScript();
  if (!mine) return; // dev rejim yoki mobil build

  let found = false;
  const check = async () => {
    if (found || document.visibilityState !== 'visible') return;
    try {
      const html = await (await fetch('/', { cache: 'no-store' })).text();
      const m = html.match(SCRIPT_RE);
      if (m && m[0] !== mine) {
        found = true;
        showBanner();
      }
    } catch {
      // tarmoq yo'q: keyingi safar
    }
  };

  setInterval(check, EVERY_MS);
  document.addEventListener('visibilitychange', check);
  // eski chunk serverda topilmasa (lazy sahifa yuklanmadi): yangi versiyani yuklash, 30 s ichida bir martadan ko'p emas
  window.addEventListener('vite:preloadError', () => {
    try {
      const last = Number(sessionStorage.getItem('preload-reload') || 0);
      if (Date.now() - last < 30000) return;
      sessionStorage.setItem('preload-reload', String(Date.now()));
    } catch {
      // storage yopiq: baribir bir marta yuklaymiz
    }
    window.location.reload();
  });
}
