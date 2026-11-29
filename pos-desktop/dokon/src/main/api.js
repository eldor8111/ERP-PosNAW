const Store = require('electron-store');
const store = new Store();

function getBaseUrl() { return store.get('apiUrl', 'http://localhost:8000/api'); }
function getToken()   { return store.get('accessToken', ''); }

async function request(method, path, data = null, params = null) {
  const url = new URL(getBaseUrl() + path);
  if (params) Object.entries(params).forEach(([k, v]) => v != null && url.searchParams.set(k, v));

  const opts = {
    method,
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getToken()}` },
  };
  if (data) opts.body = JSON.stringify(data);

  const res = await fetch(url.toString(), opts);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.detail || `HTTP ${res.status}`);
  return json;
}

const api = {
  auth: {
    login:  (phone, password) => request('POST', '/auth/login', { phone, password }),
    refresh:(refresh_token)   => request('POST', '/auth/refresh', { refresh_token }),
    me:     ()                => request('GET',  '/auth/me'),
  },
  products: {
    posList: (search, warehouse_id) => request('GET', '/products/pos-list', null, { search, warehouse_id }),
    barcode: (barcode)              => request('GET', `/products/barcode/${barcode}`),
    list:    (params)               => request('GET', '/products/', null, params),
  },
  categories: {
    all: () => request('GET', '/categories/all'),
  },
  sales: {
    create:  (body)   => request('POST', '/sales/', body),
    list:    (params) => request('GET',  '/sales/', null, params),
    get:     (id)     => request('GET',  `/sales/${id}`),
    receipt: (id)     => request('GET',  `/sales/${id}/receipt`),
    update:  (id, b)  => request('PUT',  `/sales/${id}`, b),
    refund:  (id, b)  => request('POST', `/sales/${id}/refund`, b),
    return:  (body)   => request('POST', '/sales/return', body),
    delete:  (id)     => request('DELETE', `/sales/${id}`),
  },
  shifts: {
    current: ()        => request('GET',  '/shifts/current'),
    open:    (body)    => request('POST', '/shifts/open', body),
    close:   (body)    => request('POST', '/shifts/close', body),
    list:    ()        => request('GET',  '/shifts'),
  },
  customers: {
    list:    (params) => request('GET',  '/customers', null, params),
    create:  (body)   => request('POST', '/customers', body),
    stats:   (id)     => request('GET',  `/customers/${id}/stats`),
    payDebt: (id, b)  => request('POST', `/customers/${id}/pay-debt`, b),
    history: (id)     => request('GET',  `/customers/${id}/history`),
  },
  finance: {
    cashBalance: (p) => request('GET', '/finance/cash-balance', null, p),
    profitLoss:  (p) => request('GET', '/finance/profit-loss', null, p),
    expenses:    (p) => request('GET', '/finance/expenses', null, p),
    expenseCategories: () => request('GET', '/finance/expense-categories'),
    customerDebts: ()    => request('GET', '/finance/customer-debts'),
  },
  currencies: {
    active: () => request('GET', '/currencies/active'),
  },
  settings: {
    receiptTemplates: () => request('GET', '/companies/me/receipt_templates'),
  },
  inventory: {
    lowStockCount: () => request('GET', '/inventory/low-stock-count'),
    stock:         (p) => request('GET', '/inventory/stock', null, p),
  },
};

module.exports = api;
