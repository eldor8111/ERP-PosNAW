// ── Hippo Communicator Client ──────────────────────────────────────────────
// Hippo Communicator lokal servis bilan gaplashadigan modul.
// Base URL: http://127.0.0.1:8081
// Barcha funksiyalar async bo'lib, xatolik yuz berganda exception throw qiladi.

const HIPPO_BASE       = 'http://127.0.0.1:8081';
const HIPPO_TIMEOUT_MS = 8000; // 8 soniya timeout
// Chekni fiskalizatsiya qilish qurilma imzosini kutadi — ancha sekin bo'lishi mumkin
const HIPPO_REGISTER_TIMEOUT_MS = 30000;

// ── Token boshqaruvi ─────────────────────────────────────────────────────────
// Token electron-store (DB) dan yuklanadi yoki tashqaridan o'rnatiladi.
let _hippoToken = null;

function setToken(token) {
  _hippoToken = token || null;
}

function getToken() {
  return _hippoToken;
}

// ── Ichki HTTP helper ─────────────────────────────────────────────────────
async function _req(method, path, body = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HIPPO_TIMEOUT_MS);

  try {
    const headers = { 'Content-Type': 'application/json' };
    // Token mavjud bo'lsa har bir so'rovga qo'shamiz
    if (_hippoToken) headers['Authorization'] = `Bearer ${_hippoToken}`;

    const opts = {
      method,
      headers,
      signal: controller.signal,
    };
    if (body !== null) opts.body = JSON.stringify(body);

    const res = await fetch(HIPPO_BASE + path, opts);
    let json = {};
    try { json = await res.json(); } catch {}

    if (!res.ok) {
      const msg = json.error || json.message || `HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      err.data   = json;
      throw err;
    }
    return json;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Hippo Communicator: So\'rov vaqti tugadi (timeout)');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ── Health ────────────────────────────────────────────────────────────────
// Hippo Communicator ishlab turganini tekshiradi.
// @returns {{ status: string }}
async function health() {
  return _req('GET', '/health');
}

// ── Fiskal Modul ──────────────────────────────────────────────────────────
// Ulangan fiskal qurilmalar ro'yxatini qaytaradi.
// @returns {Array<{ FactoryID, Description, AppletVersion, ... }>}
async function listDevices() {
  return _req('GET', '/api/fiscal-module/v1/fiscal-module');
}

// Birinchi ulangan fiskal qurilmaning FactoryID sini qaytaradi.
// @returns {string|null}
async function getFactoryId() {
  const devices = await listDevices();
  if (!Array.isArray(devices) || devices.length === 0) return null;
  return devices[0].FactoryID || null;
}

// Fiskal qurilma holatini sinxronlaydi.
// @param {string} factoryId
async function syncDevice(factoryId) {
  return _req('POST', '/api/fiscal-module/v1/fiscal-module/sync', { factory_id: factoryId });
}

// Fiskal qurilma batafsil ma'lumotlari.
// @param {string} factoryId
// @returns {FiscalDriveInfoDTO}
async function deviceInfo(factoryId) {
  return _req('GET', `/api/fiscal-module/v1/fiscal-module/info?factory_id=${encodeURIComponent(factoryId)}`);
}

// ── Litsenziya ────────────────────────────────────────────────────────────
// Litsenziya holatini qaytaradi.
async function getLicenseStatus() {
  return _req('GET', '/api/license/v1/status');
}

// Litsenziya tokenini telefon + tashkilot nomi orqali so'raydi.
// @param {string} phone
// @param {string} orgName
async function requestLicense(phone, orgName) {
  return _req('POST', '/api/license/v1/request', { phone, org_name: orgName });
}

// Litsenziya tokenini qo'lda kiritish.
// @param {string} token
async function activateLicense(token) {
  return _req('POST', '/api/license/v1/activate', { token });
}

// ── Smena (Z-Report) ──────────────────────────────────────────────────────
// Yangi smena ochadi.
// @param {string} factoryId
async function openShift(factoryId) {
  return _req('POST', '/api/report/v1/z-report/open', { factory_id: factoryId });
}

// Joriy smenani yopadi.
// @param {string} factoryId
async function closeShift(factoryId) {
  return _req('POST', '/api/report/v1/z-report/close', { factory_id: factoryId });
}

// Joriy Z-report ma'lumotlarini qaytaradi (index=0 = joriy/oxirgi).
// @param {string} factoryId
// @param {number} index
// @returns {ZReportDTO}
async function getZReport(factoryId, index = 0) {
  return _req('GET', `/api/report/v1/z-report/get?factory_id=${encodeURIComponent(factoryId)}&index=${index}`);
}

// ── Cheklar (Receipts) ────────────────────────────────────────────────────
/**
 * Yangi fiskal chekni ro'yxatdan o'tkazadi.
 *
 * @param {string} factoryId     - Fiskal qurilma ID si
 * @param {object} receiptData   - { receivedCash, received_card, discount, type, operation, items[] }
 * @param {Array}  items         - [{ name, barcode, spic, package_code, quantity, price, discount, vat_percent }]
 *
 * @returns {{ fiscal_status, transaction_id, receipt_seq, fiscal_sign, qr_code_url, receipt_pdf_base64_content }}
 *
 * HTTP 200 → muvaffaqiyatli fiskalizatsiya
 * HTTP 422 → chek saqlandi, fiskalizatsiya bo'lmadi (retry kerak)
 * Boshqa xatoliklar → exception throw qilinadi
 */
async function registerReceipt(factoryId, receiptData, items) {
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const timeStr = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ` +
                  `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

  const body = {
    factory_id: factoryId,
    receipt: {
      time:         timeStr,
      receivedCash: Math.round(receiptData.receivedCash  || 0),
      received_card: Math.round(receiptData.received_card || 0),
      discount:     Math.round(receiptData.discount      || 0),
      type:         receiptData.type      ?? 0,   // 0=Sale, 1=Advance, 2=Credit
      operation:    receiptData.operation ?? 0,   // 0=Sale, 1=Refund
      items: items.map(i => ({
        name:         i.name        || '',
        barcode:      i.barcode     || '',
        labels:       i.labels      || [],
        spic:         i.spic        || '',
        package_code: i.package_code || '',
        quantity:     (Number(i.quantity) > 0 ? Math.round(Number(i.quantity) * 1000) / 1000 : 1), // kasr miqdorni yo'qotmaymiz
        price:        Math.round(i.price     || 0),   // so'mda, butun son
        discount:     Math.round(i.discount  || 0),
        vat_percent:  i.vat_percent ?? 12,
      })),
    },
  };

  // 422 ni ham qo'lda boshqaramiz (receipt saved but not fiscalized)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HIPPO_REGISTER_TIMEOUT_MS);

  try {
    const headers = { 'Content-Type': 'application/json' };
    if (_hippoToken) headers['Authorization'] = `Bearer ${_hippoToken}`;

    const res = await fetch(HIPPO_BASE + '/api/fiscalization/v1/receipt/register', {
      method:  'POST',
      headers,
      body:    JSON.stringify(body),
      signal:  controller.signal,
    });

    let json = {};
    try { json = await res.json(); } catch {}

    if (res.status === 200) {
      json._httpStatus = 200;
      return json;
    }
    if (res.status === 422) {
      // Chek saqlandi lekin fiskalizatsiya bo'lmadi — normal holat
      json._httpStatus = 422;
      return json;
    }

    // Boshqa xatoliklar
    const msg = json.error || json.message || `HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.data   = json;
    throw err;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Hippo: Chek yuborish vaqti tugadi');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ── Sinxronizatsiya ───────────────────────────────────────────────────────
// Oxirgi N ta chekni sinxronlaydi.
// @param {string} factoryId
// @param {number} count
async function syncReceipts(factoryId, count = 50) {
  return _req('POST', '/api/sync/v1/receipts/full', {
    factory_id:  factoryId,
    items_count: count,
  });
}

// Oxirgi N ta Z-reportni sinxronlaydi.
// @param {string} factoryId
// @param {number} count
async function syncZReports(factoryId, count = 10) {
  return _req('POST', '/api/sync/v1/z-reports/full', {
    factory_id:  factoryId,
    items_count: count,
  });
}

// ── Sozlamalar ────────────────────────────────────────────────────────────
// Hippo sozlamalarini qaytaradi (org nomi, printer, litsenziya holati, ...).
async function getSettings() {
  return _req('GET', '/api/settings/v1/settings');
}

// ── Chekni qayta chop etish ───────────────────────────────────────────────
// Allaqachon ro'yxatdan o'tgan chekni transaction_id orqali qayta chiqaradi.
// @param {string} factoryId
// @param {string|number} transactionId
async function printReceipt(factoryId, transactionId) {
  return _req('POST', '/api/fiscalization/v1/receipt/print', {
    factory_id:     factoryId,
    transaction_id: String(transactionId),
  });
}

// ── Export ────────────────────────────────────────────────────────────────
module.exports = {
  setToken,
  getToken,
  health,
  listDevices,
  getFactoryId,
  syncDevice,
  deviceInfo,
  getLicenseStatus,
  requestLicense,
  activateLicense,
  openShift,
  closeShift,
  getZReport,
  registerReceipt,
  syncReceipts,
  syncZReports,
  getSettings,
  printReceipt,
};
