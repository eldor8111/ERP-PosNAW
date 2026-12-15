// Server va mahalliy baza o'rnidagi soxta obyektlar (tarmoqqa chiqilmaydi). spec.js Stub orqali boshqaradi.
const clone = (x) => JSON.parse(JSON.stringify(x));
const Stub = {
  store: {}, products: [], calls: {}, createImpl: null, analogsImpl: null, returnItemsImpl: null, saleGet: null, listImpl: null, barcodeImpl: null,
  shift: null, shiftErr: null, closeDiff: 0,
  reset(features, products, extra) {
    this.store = {
      features, warehouseId: 1, warehouses: [{ id: 1, name: 'Asosiy' }], allowSellZeroStock: false,
      activeCustId: 7, ...(extra || {}),
    };
    this.products = products;
    this.customers = (extra && extra._customers) || null;
    this.calls = { create: [], offlineCreate: [], ret: [], returnItems: [], analogs: [], productCreate: [], shiftOpen: [], shiftClose: [] };
    this.createImpl = null; this.analogsImpl = null; this.returnItemsImpl = null; this.saleGet = null; this.listImpl = null; this.barcodeImpl = null;
    this.shift = null; this.shiftErr = null; this.closeDiff = 0;
  },
};
function apiErr(status, detail) {
  const e = new Error(typeof detail === 'string' ? detail : (detail.message || 'xato'));
  e.status = status;
  e.detail = detail;
  return e;
}
const DB = {
  get(k, d) { return k in Stub.store ? Stub.store[k] : d; },
  set(k, v) { Stub.store[k] = v; },
  remove(k) { delete Stub.store[k]; },
  async idbGetAll(n) { return n === 'products' ? Stub.products : n === 'customers' ? (Stub.customers || [{ id: 7, name: 'Mijoz' }]) : []; },
  async idbPutMany() {},
  async idbReplaceAll() {},
};
const API = {
  sales: {
    create: async (b) => { Stub.calls.create.push(clone(b)); if (Stub.createImpl) return Stub.createImpl(b); return { id: 101, receipt_number: 'S-1' }; },
    return: async (b) => { Stub.calls.ret.push(clone(b)); return { id: 102 }; },
    returnItems: async (id, b) => { Stub.calls.returnItems.push(clone(b)); if (Stub.returnItemsImpl) return Stub.returnItemsImpl(b); return { id }; },
    get: async () => clone(Stub.saleGet),
    list: async () => [],
    receipt: async () => { throw new Error('yo\'q'); },
    update: async () => ({}),
  },
  products: {
    list: async (p) => (Stub.listImpl ? clone(Stub.listImpl(p)) : []),
    barcode: async (bc, wid) => (Stub.barcodeImpl ? clone(Stub.barcodeImpl(bc, wid)) : null),
    create: async (b) => { Stub.calls.productCreate.push(clone(b)); return { id: 900, ...b }; },
    analogs: async (id) => { Stub.calls.analogs.push(id); return Stub.analogsImpl ? Stub.analogsImpl(id) : []; },
  },
  categories: { all: async () => [], list: async () => [] },
  mxik: {
    byBarcode: async () => ({
      mxik_code: '03004001001000005', parent_code: '1',
      mxik_name: 'Ципрофлоксацин - J01MA02: ЦИПРОФЛОКСАЦИН-АДЖИО (Agio Pharmaceuticals), Таблеткалар 500 мг №100(10x10)',
      short_name: 'Ципрофлоксацин-Аджио 500 мг №100',
    }),
  },
  customers: { list: async () => [], cashback: async () => ({ balance: 0 }), stats: async () => ({}) },
  shifts: {
    current: async () => { if (Stub.shiftErr) throw Stub.shiftErr; return clone(Stub.shift); },
    open: async (b) => {
      Stub.calls.shiftOpen.push(clone(b));
      Stub.shift = { id: 5, status: 'open', opened_at: '2026-10-27T03:00:00', opening_cash: String(b.opening_cash),
        expected_cash: String(b.opening_cash), balances: { cash: {} }, handover_wallets: [] };
      return clone(Stub.shift);
    },
    close: async (b) => { Stub.calls.shiftClose.push(clone(b)); Stub.shift = null; return { difference: Stub.closeDiff, warnings: [] }; },
  },
};
const Sync = {
  newIdemKey: () => 'k' + Math.random(),
  saveSaleLocally: async (body, idem, meta) => { Stub.calls.offlineCreate.push(clone({ body, idem, meta })); return { local_id: 'L1' }; },
  downloadData() {},
  refreshStock: async () => { Stub.calls.refreshStock = (Stub.calls.refreshStock || 0) + 1; return 0; },
};
const Journal = { recordSale() {}, isNet: () => false, setDetail() {}, get: async () => null };
const App = { nav() {}, updateOnlineStatus() {} };
const Customers = { load() {} };
window.addEventListener('error', (e) => console.log('JS XATO: ' + e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno));
window.addEventListener('unhandledrejection', (e) => console.log('JS XATO (promise): ' + (e.reason && (e.reason.stack || e.reason.message) || e.reason)));
