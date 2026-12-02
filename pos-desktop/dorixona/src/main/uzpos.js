// ── Hippo Universal Communicator (Virtual kassa) ───────────────────────────
// Lokal servis: http://127.0.0.1:8347. Barcha fiskal amallar: POST /uzpos { token, method, ... }.
// So'rov main jarayondan yuboriladi (renderer'da CORS cheklovi bo'lmasin).
// Qo'llanma: "sale" emas, "fastSale" (chop etmasdan) — chekni POS o'zi chop etadi, servis qotmaydi.

const UZPOS_BASE = 'http://127.0.0.1:8347';
const UZPOS_TOKEN = 'DXJFX32CN1296678504F2';      // servisning o'zgarmas API tokeni (hujjatdagi qiymat)

// Faqat shu metodlar chaqiriladi (renderer ixtiyoriy metod yubora olmasin)
const METHODS = new Set([
  'fastSale', 'refund', 'openZreport', 'closeZreport', 'getZReportsStatus', 'getICPCPackage',
  'getVersion', 'checkStatus',
]);
const UI_PATHS = new Set(['/api/ui/v1/system/version', '/api/ui/v1/organization', '/api/ui/v1/fiscal-module']);

const TIMEOUT_DEFAULT = 4000;   // openZreport, closeZreport, getZReportsStatus, getICPCPackage
const TIMEOUT_SALE = 18000;     // fastSale (markirovka onlayn tekshiruvi)
const TIMEOUT_REFUND = 40000;   // refund servisning o'zida chop etiladi — sekinroq

function _timeoutFor(method) {
  if (method === 'fastSale') return TIMEOUT_SALE;
  if (method === 'refund') return TIMEOUT_REFUND;
  return TIMEOUT_DEFAULT;
}

async function _fetchJson(url, opts, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    let json = null;
    try { json = await res.json(); } catch { /* bo'sh javob */ }
    if (!res.ok) {
      const err = new Error((json && (json.message || json.error)) || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return json || {};
  } catch (e) {
    if (e.name === 'AbortError') {
      const err = new Error('Hippo Virtual kassa javob bermadi (vaqt tugadi)');
      err.timeout = true;
      throw err;
    }
    if (e.cause && /ECONNREFUSED/.test(String(e.cause.code || e.cause.message || ''))) {
      throw new Error('Hippo Virtual kassa ishlamayapti (127.0.0.1:8347)');
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** POST /uzpos — { error, message } javobi qaytadi (xato bo'lsa ham HTTP 200, error:true). */
async function call(method, body = {}, timeoutMs) {
  if (!METHODS.has(method)) throw new Error(`Ruxsat etilmagan metod: ${method}`);
  const payload = { ...(body || {}), token: UZPOS_TOKEN, method };
  return _fetchJson(`${UZPOS_BASE}/uzpos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, timeoutMs || _timeoutFor(method));
}

/** Token talab qilmaydigan UI-API (versiya, tashkilot, fiskal modul). */
async function ui(path, timeoutMs = 2500) {
  if (!UI_PATHS.has(path)) throw new Error(`Ruxsat etilmagan yo'l: ${path}`);
  return _fetchJson(`${UZPOS_BASE}${path}`, { method: 'GET' }, timeoutMs);
}

module.exports = { call, ui, UZPOS_BASE };
