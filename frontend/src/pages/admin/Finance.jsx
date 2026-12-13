import { useState, useEffect, useCallback } from 'react';
import { loadXLSX, loadSaveAs } from '../../utils/excelLazy';
import api from '../../api/axios';
import { useLang } from '../../context/LangContext';
import { matchesSearch } from '../../utils/translit';
import BranchSelect from '../../components/BranchSelect';
import { useHeaderBranch } from '../../context/BranchContext';

const fmt = (v, t) => Number(v || 0).toLocaleString('uz-UZ') + " " + (t ? (t('common.sum') || "so'm") : "so'm");
const today = () => (new Date(Date.now() - new Date().getTimezoneOffset() * 60000)).toISOString().slice(0, 10);
const firstOfMonth = () => { const d = new Date(); d.setDate(1); return d.toISOString().slice(0, 10); };

// Xarajat formasining bo'sh holati (boshlang'ich va muvaffaqiyatli saqlashdan keyingi reset uchun yagona manba).
// wallet_id '' bo'lsa ham controlled qoladi; branch_id sahifa ochilganda joriy/birinchi filialga to'ldiriladi.
// eslint-disable-next-line react-refresh/only-export-components
export const BLANK_EXPENSE = { category_id: '', amount: '', description: '', branch_id: '', wallet_id: '', currency: 'UZS' };

// Xarajat so'rovi tanasi (sof funksiya): bo'sh satrlar yuborilmaydi — wallet_id '' emas, null.
// eslint-disable-next-line react-refresh/only-export-components
export const buildExpensePayload = (form) => ({
  category_id: Number(form.category_id),
  amount: Number(form.amount),
  branch_id: form.branch_id ? Number(form.branch_id) : undefined,
  wallet_id: form.wallet_id ? Number(form.wallet_id) : null,
  currency: form.currency || 'UZS',
  description: form.description || '',
});

// Joriy foydalanuvchining filiali (localStorage.user), bo'lmasa ro'yxatdagi birinchi filial
const defaultBranchId = (branches) => {
  let uid = null;
  try { uid = JSON.parse(localStorage.getItem('user') || '{}')?.branch_id ?? null; } catch { /* ignore */ }
  if (uid && (!branches.length || branches.some(b => b.id === uid))) return String(uid);
  return branches.length ? String(branches[0].id) : '';
};

// ─── Spinner ───────────────────────────────────────────────────────────────────
const Spinner = () => (
  <div className="flex justify-center py-16">
    <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
  </div>
);

export default function Finance() {
  const { t } = useLang();
  const tf = (key, fallback) => { const s = t(key); return s === key ? fallback : s; };
  const [activeTab, setActiveTab] = useState('expenses');
  const [expenses, setExpenses] = useState([]);
  const [categories, setCategories] = useState([]);
  const [wallets, setWallets] = useState([]);
  const [balance, setBalance] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [customerDebts, setCustomerDebts] = useState(null);
  const [debtSearch, setDebtSearch] = useState('');
  const [supplierDebts, setSupplierDebts] = useState(null);
  const [plData, setPlData] = useState(null);

  const [showAddExpense, setShowAddExpense] = useState(false);
  const [showAddCat, setShowAddCat] = useState(false);
  const [showAddWallet, setShowAddWallet] = useState(false);
  const [form, setForm] = useState(BLANK_EXPENSE);
  const [formError, setFormError] = useState('');
  const [branches, setBranches] = useState([]);
  const [currencies, setCurrencies] = useState([]); // T2.7: faol valyutalar (GET /currencies/active)
  const [filterBranches, setFilterBranches] = useState([]);
  const [catForm, setCatForm] = useState({ name: '', description: '' });
  const [walletForm, setWalletForm] = useState({ name: '', type: 'cash' });
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);

  // Sana filtrlari
  const [dateFrom, setDateFrom] = useState(firstOfMonth());
  const [dateTo, setDateTo] = useState(today());
  // Filial filtri: '' - barcha filiallar, '-1' - filialsiz guruh, aks holda filial id (T2.2)
  const headerBranch = useHeaderBranch();
  const [branchFilter, setBranchFilter] = useState(headerBranch);
  const branchQs = branchFilter ? `&branch_id=${branchFilter}` : '';

  // Qarz to'lash modal
  const [payModal, setPayModal] = useState(null); // {type: 'customer'|'supplier', id, name, balance}
  const [payAmount, setPayAmount] = useState('');
  const [payCurrency, setPayCurrency] = useState('UZS');
  const [payWallet, setPayWallet] = useState('');
  const [payType, setPayType] = useState('cash');
  const [paying, setPaying] = useState(false);

  // Payme to'lov (3 bosqich)
  const [paymeStep, setPaymeStep] = useState('search'); // 'search' | 'confirm' | 'done'
  const [paymeOrgCode, setPaymeOrgCode] = useState('');
  const [paymeAmount, setPaymeAmount] = useState('');
  const [paymeCompany, setPaymeCompany] = useState(null); // {id, name, org_code}
  const [paymeLoading, setPaymeLoading] = useState(false);
  const [paymeError, setPaymeError] = useState('');

  const loadBase = useCallback(async () => {
    const [cats, bal, wals, brs, allBrs, curs] = await Promise.all([
      api.get('/finance/expense-categories'),
      api.get(`/finance/cash-balance${branchFilter ? `?branch_id=${branchFilter}` : ''}`),
      // Sarlavhasiz: xarajat formasi kassalarni formadagi filial bo'yicha o'zi filtrlaydi (formWallets)
      api.get('/finance/wallets', { _noBranch: true }).catch(() => ({ data: [] })),
      api.get('/branches').catch(() => ({ data: [] })),
      // T2.5: filtr uchun yopilgan filiallar ham (xarajat formasida faqat faollari)
      api.get('/branches', { params: { include_inactive: true } }).catch(() => ({ data: [] })),
      api.get('/currencies/active', { _suppressToast: true }).catch(() => ({ data: [] })),
    ]);
    setCategories(cats.data);
    setBalance(bal.data);
    setWallets(wals.data || []);
    setBranches(Array.isArray(brs.data) ? brs.data : []);
    setFilterBranches(Array.isArray(allBrs.data) ? allBrs.data : []);
    setCurrencies(Array.isArray(curs.data) ? curs.data : []);
  }, [branchFilter]);

  const loadTab = useCallback(async () => {
    setLoading(true);
    try {
      if (activeTab === 'expenses') {
        const r = await api.get(`/finance/expenses?date_from=${dateFrom}&date_to=${dateTo}${branchQs}`);
        setExpenses(r.data);
      } else if (activeTab === 'transactions') {
        const r = await api.get(`/finance/transactions?date_from=${dateFrom}&date_to=${dateTo}${branchQs}`);
        setTransactions(r.data);
      } else if (activeTab === 'customer-debts') {
        const r = await api.get('/finance/customer-debts');
        setCustomerDebts(r.data);
      } else if (activeTab === 'supplier-debts') {
        const r = await api.get('/finance/supplier-debts');
        setSupplierDebts(r.data);
      } else if (activeTab === 'pl') {
        const r = await api.get(`/finance/profit-loss?date_from=${dateFrom}&date_to=${dateTo}${branchQs}`);
        setPlData(r.data);
      }
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  }, [activeTab, dateFrom, dateTo, branchQs]);

  // Forma ochilganda filial standart qiymati: joriy foydalanuvchi filiali yoki GET /branches ning birinchisi
  useEffect(() => {
    if (!branches.length) return;
    setForm(f => (f.branch_id ? f : { ...f, branch_id: defaultBranchId(branches) }));
  }, [branches, showAddExpense]);

  // Tanlangan filialga mos kassalar (filialsiz/umumiy kassalar ham)
  const formWallets = wallets.filter(w => !form.branch_id || w.branch_id == null || String(w.branch_id) === String(form.branch_id));

  useEffect(() => { loadBase(); }, [branchFilter]);
  useEffect(() => { loadTab(); }, [activeTab, branchFilter]);

  const addExpense = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.wallet_id) {
      // Kassa tanlanmagan — so'rov yuborilmaydi
      setFormError(tf('finance.selectWallet', 'Kassani tanlang'));
      return;
    }
    setSaving(true);
    try {
      await api.post('/finance/expenses', buildExpensePayload(form));
      setShowAddExpense(false);
      setForm({ ...BLANK_EXPENSE, branch_id: defaultBranchId(branches) });
      loadBase();
      loadTab();
    } catch (err) {
      const d = err.response?.data?.detail;
      setFormError(typeof d === 'string' ? d : (Array.isArray(d) && d[0]?.msg) || t('common.error') || 'Xatolik');
    } finally { setSaving(false); }
  };

  const addCategory = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post('/finance/expense-categories', catForm);
      setShowAddCat(false);
      setCatForm({ name: '', description: '' });
      loadBase();
    } catch (err) {
      // 409 - bunday nomli kategoriya mavjud (T2.2)
      const d = err.response?.data?.detail;
      setFormError(typeof d === 'string' ? d : t('common.error') || 'Xatolik');
    } finally { setSaving(false); }
  };

  const addWallet = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post('/finance/wallets', walletForm);
      setShowAddWallet(false);
      setWalletForm({ name: '', type: 'cash' });
      loadBase();
    } finally { setSaving(false); }
  };

  const deleteExpense = async (id) => {
    if (!confirm(t('confirm.delete'))) return;
    await api.delete(`/finance/expenses/${id}`);
    loadTab();
    loadBase();
  };

  const handlePay = async () => {
    if (!payModal || !payAmount) return;
    setPaying(true);
    try {
      const endpoint = payModal.type === 'customer'
        ? `/finance/customer-debts/${payModal.id}/pay`
        : `/finance/supplier-debts/${payModal.id}/pay`;
      // Mijoz va ta'minotchi to'lovi tanlangan kassa va to'lov turi bilan yoziladi
      const body = {
        amount: parseFloat(payAmount), currency: payCurrency,
        wallet_id: payWallet ? Number(payWallet) : null,
        payment_type: payType,
      };
      await api.post(endpoint, body);
      setPayModal(null);
      setPayAmount('');
      setPayCurrency('UZS');
      setPayWallet('');
      setPayType('cash');
      loadTab();
      loadBase();
    } finally { setPaying(false); }
  };

  const exportExpenses = async () => {
    const [XLSX, saveAs] = await Promise.all([loadXLSX(), loadSaveAs()]);
    const ws = XLSX.utils.json_to_sheet(expenses.map(e => ({
      [t('common.category')]: e.category_name, [tf('finance.branchColumn', 'Filial')]: e.branch_name || '', [t('common.amount')]: e.amount,
      [t('common.note')]: e.description, [t('common.date')]: new Date(e.created_at).toLocaleDateString('uz-UZ'),
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, t('finance.expenses'));
    saveAs(new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })]), `xarajatlar_${today()}.xlsx`);
  };

  // ── Payme: kompaniyani org_code bo'yicha tekshirish ──
  const handlePaymeLookup = async () => {
    const code = paymeOrgCode.trim();
    const amt  = parseFloat(paymeAmount);
    setPaymeError('');
    if (!code) { setPaymeError(t('finance.paymeEnterOrgCode')); return; }
    if (!amt || amt < 1000) { setPaymeError(t('finance.paymeMinAmount')); return; }
    setPaymeLoading(true);
    try {
      const r = await api.get(`/payme/company-lookup?org_code=${encodeURIComponent(code)}`);
      setPaymeCompany(r.data);
      setPaymeStep('confirm');
    } catch (e) {
      setPaymeError(e?.response?.data?.detail || t('finance.paymeCompanyNotFound'));
    } finally { setPaymeLoading(false); }
  };

  // ── Payme: checkout URL olish va ochish ──
  const handlePaymeCheckout = async () => {
    setPaymeLoading(true);
    setPaymeError('');
    try {
      const r = await api.post('/payme/checkout-url', {
        amount:   parseFloat(paymeAmount),
        org_code: paymeCompany.org_code,
      });
      window.open(r.data.checkout_url, '_blank', 'noopener,noreferrer');
      setPaymeStep('done');
    } catch (e) {
      setPaymeError(e?.response?.data?.detail || t('common.error'));
    } finally { setPaymeLoading(false); }
  };

  // ── Payme: qayta boshlash ──
  const resetPayme = () => {
    setPaymeStep('search');
    setPaymeOrgCode('');
    setPaymeAmount('');
    setPaymeCompany(null);
    setPaymeError('');
  };

  const tabs = [
    { key: 'expenses', label: t('finance.expense') },
    { key: 'transactions', label: t('finance.transaction') },
    { key: 'payme-payment', label: `💳 ${t('finance.paymePayment')}` },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-slate-800">{t('finance.title')}</h1>
        <p className="text-slate-500 text-sm mt-0.5">{t('finance.income')}, {t('finance.expense').toLowerCase()}, {t('common.debt').toLowerCase()}</p>
      </div>

      {/* KPI Cards */}
      {balance && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* KIRIM */}
          <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-5 flex items-start gap-4">
            <div className="w-12 h-12 rounded-xl bg-emerald-100 flex items-center justify-center shrink-0 mt-0.5">
              <svg className="w-6 h-6 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M7 11l5-5m0 0l5 5m-5-5v12" />
              </svg>
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">{t('finance.income')}</div>
              {balance.income_by_currency && Object.keys(balance.income_by_currency).length > 0
                ? Object.entries(balance.income_by_currency).map(([curr, amt]) => (
                  <div key={curr} className="text-xl font-bold text-emerald-600 leading-tight">
                    {Number(amt || 0).toLocaleString('uz-UZ')} <span className="text-base font-semibold">{curr === 'UZS' ? "so'm" : curr}</span>
                  </div>
                ))
                : <div className="text-xl font-bold text-emerald-600">{fmt(balance.total_income, t)}</div>
              }
            </div>
          </div>

          {/* CHIQIM */}
          <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-5 flex items-start gap-4">
            <div className="w-12 h-12 rounded-xl bg-red-100 flex items-center justify-center shrink-0 mt-0.5">
              <svg className="w-6 h-6 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 13l-5 5m0 0l-5-5m5 5V6" />
              </svg>
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">{t('finance.expense')}</div>
              {balance.expense_by_currency && Object.keys(balance.expense_by_currency).length > 0
                ? Object.entries(balance.expense_by_currency).map(([curr, amt]) => (
                  <div key={curr} className="text-xl font-bold text-red-500 leading-tight">
                    {Number(amt || 0).toLocaleString('uz-UZ')} <span className="text-base font-semibold">{curr === 'UZS' ? "so'm" : curr}</span>
                  </div>
                ))
                : <div className="text-xl font-bold text-red-500">{fmt(balance.total_expense, t)}</div>
              }
            </div>
          </div>

        </div>
      )}

      {/* Tabs + Content */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-100 overflow-hidden">
        {/* Tab Bar */}
        <div className="flex border-b border-slate-100 px-2 pt-2 gap-1 overflow-x-auto">
          {tabs.map(t => (
            <button key={t.key} onClick={() => setActiveTab(t.key)}
              className={`px-5 py-2.5 text-sm font-medium rounded-t-xl transition-all whitespace-nowrap ${
                activeTab === t.key
                  ? 'bg-blue-50 text-blue-600 border-b-2 border-blue-500'
                  : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50'
              }`}>
              {t.label}
            </button>
          ))}
        </div>


        {/* ── Expenses Tab ── */}
        {activeTab === 'expenses' && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-50">
              <span className="text-sm font-semibold text-slate-700">{t('finance.allExpenses') || 'Barcha xarajatlar'}</span>
              <div className="flex gap-2">
                <button onClick={exportExpenses}
                  className="inline-flex items-center gap-2 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-sm font-semibold rounded-xl transition-colors">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  Excel
                </button>
                <button onClick={() => setShowAddExpense(!showAddExpense)}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-colors">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
                  </svg>
                  {t('finance.addExpense')}
                </button>
              </div>
            </div>

            {/* Sana filtri */}
            <div className="flex flex-wrap items-end gap-3 px-6 py-3 bg-slate-50/50 border-b border-slate-100">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">{t('common.from')}</label>
                <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
                  className="px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">{t('common.to')}</label>
                <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
                  className="px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              {branches.length >= 2 && (
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">{t('finance.branch')}</label>
                  <BranchSelect value={branchFilter} onChange={setBranchFilter} branches={filterBranches.length ? filterBranches : branches} allowUnassigned allLabel={tf('finance.allBranches', 'Barcha filiallar')} />
                </div>
              )}
              <button onClick={loadTab}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-colors">
                {t('common.filter')}
              </button>
            </div>

            {showAddExpense && (
              <form onSubmit={addExpense} className="px-6 py-4 bg-slate-50 border-b border-slate-100 flex flex-wrap gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">{t('admin.dict.category') || 'Kategoriya'}</label>
                  <select required className="px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    onChange={e => setForm({ ...form, category_id: e.target.value })} value={form.category_id}>
                    <option value="">{t('admin.dict.select') || 'Tanlang...'}</option>
                    {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">{t('finance.amount') || 'Summa'} ({form.currency && form.currency !== 'UZS' ? form.currency : (t('common.sum') || "so'm")})</label>
                  <input type="number" required placeholder="100000"
                    className="px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    onChange={e => setForm({ ...form, amount: e.target.value })} value={form.amount} />
                </div>
                {/* T2.7: valyuta — korxonada bittadan ko'p faol valyuta bo'lsa; so'm ekvivalenti serverda kurs bo'yicha saqlanadi */}
                {currencies.length >= 2 && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">{t('common.currency') || 'Valyuta'}</label>
                    <select className="px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      onChange={e => setForm({ ...form, currency: e.target.value })} value={form.currency || 'UZS'}>
                      {currencies.map(c => <option key={c.code} value={c.code}>{c.code}</option>)}
                    </select>
                    {(() => {
                      const cur = currencies.find(c => c.code === form.currency);
                      const eq = form.currency && form.currency !== 'UZS' && Number(cur?.rate) > 0 && Number(form.amount) > 0
                        ? Math.round(Number(form.amount) * Number(cur.rate)) : null;
                      return eq !== null ? (
                        <p className="text-xs text-slate-500 mt-1 tabular-nums">{Number(form.amount).toLocaleString('uz-UZ')} {form.currency} &asymp; {fmt(eq, t)}</p>
                      ) : null;
                    })()}
                  </div>
                )}
                {branches.length >= 2 && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">{t('finance.branch')}</label>
                    <select required className="px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      onChange={e => {
                        const bid = e.target.value;
                        // Tanlangan kassa yangi filialga mos kelmasa tozalanadi
                        const w = wallets.find(x => String(x.id) === String(form.wallet_id));
                        const keep = w && (w.branch_id == null || String(w.branch_id) === String(bid));
                        setForm({ ...form, branch_id: bid, wallet_id: keep ? form.wallet_id : '' });
                      }} value={form.branch_id}>
                      {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">{t('finance.wallet') || 'Hamyon'}</label>
                  {formWallets.length === 0 ? (
                    <div className="px-3 py-2.5 text-sm text-amber-700 bg-amber-50 border border-amber-100 rounded-xl">
                      {tf('finance.createWalletFirst', 'Avval kassa yarating')}
                    </div>
                  ) : (
                    <select required className="px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      onChange={e => setForm({ ...form, wallet_id: e.target.value })} value={form.wallet_id}>
                      <option value="">{tf('finance.selectWallet', 'Kassani tanlang')}</option>
                      {formWallets.map(w => <option key={w.id} value={w.id}>{w.name}{w.balance !== undefined ? ` (${fmt(w.balance)})` : ''}</option>)}
                    </select>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">{t('admin.dict.comment') || 'Izoh'}</label>
                  <input type="text" placeholder={t('finance.expenseAbout') || "Xarajat haqida..."}
                    className="px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    onChange={e => setForm({ ...form, description: e.target.value })} value={form.description} />
                </div>
                <button type="submit" disabled={saving}
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors">
                  {saving ? t('common.saving') : t('common.save')}
                </button>
                <button type="button" onClick={() => { setShowAddExpense(false); setFormError(''); }}
                  className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 text-sm font-medium rounded-xl transition-colors">
                  {t('common.cancel')}
                </button>
                {formError && (
                  <div className="w-full text-sm text-red-600 bg-red-50 border border-red-100 rounded-xl px-3 py-2">{formError}</div>
                )}
              </form>
            )}

            {loading ? <Spinner /> : (
              <table className="min-w-full">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100">
                    {[t('common.category'), tf('finance.branchColumn', 'Filial'), t('common.amount'), t('common.note'), t('common.date'), ''].map((h, i) => (
                      <th key={i} className="px-6 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {expenses.map(e => (
                    <tr key={e.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-6 py-4">
                        <span className="inline-flex items-center px-2.5 py-1 bg-blue-50 text-blue-600 text-xs font-medium rounded-lg">{e.category_name}</span>
                      </td>
                      <td className="px-6 py-4 text-sm text-slate-500">{e.branch_name || '—'}</td>
                      <td className="px-6 py-4 text-sm font-semibold text-red-500">
                        {/* T2.7: UZS bo'lmasa asl summa + so'm ekvivalenti (amount_uzs), masalan "100 USD ≈ 1 250 000 so'm" */}
                        {e.currency && e.currency !== 'UZS'
                          ? (<>
                              {Number(e.amount).toLocaleString('uz-UZ')} {e.currency}
                              <span className="block text-xs font-normal text-slate-400">&asymp; {fmt(e.amount_uzs ?? e.amount, t)}</span>
                            </>)
                          : fmt(e.amount, t)}
                      </td>
                      <td className="px-6 py-4 text-sm text-slate-500">{e.description || '—'}</td>
                      <td className="px-6 py-4 text-sm text-slate-400">{new Date(e.created_at).toLocaleDateString('uz-UZ')}</td>
                      <td className="px-6 py-4">
                        <button onClick={() => deleteExpense(e.id)}
                          className="p-1.5 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors">
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      </td>
                    </tr>
                  ))}
                  {expenses.length === 0 && (
                    <tr><td colSpan={6} className="px-6 py-12 text-center text-sm text-slate-400">{t('finance.noExpenses') || "Xarajat yo'q"}</td></tr>
                  )}
                </tbody>
                {expenses.length > 0 && (
                  <tfoot>
                    <tr className="bg-red-50">
                      <td className="px-6 py-3 text-sm font-semibold text-slate-600">{t('admin.dict.th_total') || 'JAMI'}</td>
                      <td />
                      <td className="px-6 py-3 text-sm font-bold text-red-600">{fmt(expenses.reduce((a, e) => a + Number(e.amount_uzs ?? e.amount), 0), t)}</td>
                      <td colSpan={3} />
                    </tr>
                  </tfoot>
                )}
              </table>
            )}
          </div>
        )}



        {/* ── Transactions Tab ── */}
        {activeTab === 'transactions' && (
          <div>
            <div className="flex flex-wrap items-end gap-3 px-6 py-4 border-b border-slate-50">
              <span className="text-sm font-semibold text-slate-700 self-center mr-2">{t('finance.cashMovements') || 'Kassa harakatlari'}</span>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">{t('common.from') || 'Dan'}</label>
                <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
                  className="px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">{t('common.to') || 'Gacha'}</label>
                <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
                  className="px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              {branches.length >= 2 && (
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">{t('finance.branch')}</label>
                  <BranchSelect value={branchFilter} onChange={setBranchFilter} branches={filterBranches.length ? filterBranches : branches} allowUnassigned allLabel={tf('finance.allBranches', 'Barcha filiallar')} />
                </div>
              )}
              <button onClick={loadTab}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-colors">{t('admin.dict.filter') || 'Filtrlash'}</button>
            </div>
            {loading ? <Spinner /> : (
              <table className="min-w-full">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100">
                    {[t('common.type') || 'Tur', t('common.amount') || 'Summa', t('admin.dict.comment') || 'Izoh', t('finance.source') || 'Manba', t('common.date') || 'Sana'].map(h => (
                      <th key={h} className="px-6 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {transactions.map(tx => (
                    <tr key={tx.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-6 py-4">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
                          tx.type === 'income' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'
                        }`}>
                          {tx.type === 'income'
                            ? <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M7 11l5-5m0 0l5 5m-5-5v12" /></svg>
                            : <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 13l-5 5m0 0l-5-5m5 5V6" /></svg>}
                          {tx.type === 'income' ? (t('finance.income') || 'Kirim') : (t('finance.expense') || 'Chiqim')}
                        </span>
                      </td>
                      {(() => {
                        const desc = tx.description || '—';
                        let displayAmount = `${Number(tx.amount).toLocaleString('uz-UZ')} ${tx.currency_code || 'UZS'}`;
                        let displayDesc = desc;

                        const match = desc.match(/\(([\d.,]+)\s+([A-Z]{3})\)$/);
                        if (match) {
                            displayAmount = `${Number(match[1].replace(/,/g, '')).toLocaleString('uz-UZ')} ${match[2]}`;
                            displayDesc = desc.replace(match[0], '').trim() || '—';
                        }
                        
                        return (
                          <>
                            <td className={`px-6 py-4 text-sm font-semibold ${tx.type === 'income' ? 'text-emerald-600' : 'text-red-500'}`}>
                              {displayAmount}
                            </td>
                            <td className="px-6 py-4 text-sm text-slate-500">{displayDesc}</td>
                          </>
                        );
                      })()}
                      <td className="px-6 py-4 text-sm text-slate-400">{tx.reference_type || '—'}</td>
                      <td className="px-6 py-4 text-sm text-slate-400">{new Date(tx.created_at).toLocaleDateString('uz-UZ')}</td>
                    </tr>
                  ))}
                  {transactions.length === 0 && (
                    <tr><td colSpan={5} className="px-6 py-12 text-center text-sm text-slate-400">{t('finance.noTransactions') || 'Tranzaksiyalar topilmadi'}</td></tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* ── Customer Debts Tab ── */}
        {activeTab === 'customer-debts' && (
          <div>
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
              <span className="text-sm font-semibold text-slate-700">{t('finance.customerDebts') || 'Debitor qarzdorlik — Mijozlar'}</span>
              <div className="flex items-center gap-2">
                <input
                  value={debtSearch} onChange={e => setDebtSearch(e.target.value)}
                  placeholder={t('finance.searchDebt') || "Ism yoki telefon..."}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-300 w-52"
                />
                <button
                  onClick={async () => {
                    if (!customerDebts?.items) return;
                    const filtered = customerDebts.items.filter(c =>
                      !debtSearch || matchesSearch(c.name, debtSearch) || (c.phone||'').includes(debtSearch)
                    );
                    const [XLSX, saveAs] = await Promise.all([loadXLSX(), loadSaveAs()]);
                    const ws = XLSX.utils.json_to_sheet(filtered.map(c => ({
                      [t('admin.dict.customer') || 'Mijoz']: c.name,
                      [t('settings.phone') || 'Telefon']: c.phone || '',
                      [`${t('common.debt')||'Qarz'} (${t('common.sum')||"so'm"})`]: c.debt_balance,
                      [t('sale.dueDate') || 'Muddat']: c.earliest_due_date || '',
                      [t('common.status') || 'Holat']: c.overdue ? t('finance.overdue') : t('common.active'),
                    })));
                    const wb = XLSX.utils.book_new();
                    XLSX.utils.book_append_sheet(wb, ws, t('finance.customerDebts'));
                    saveAs(new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })]), `debitorlar_${today()}.xlsx`);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-sm font-semibold rounded-xl transition-colors">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  Excel
                </button>
              </div>
            </div>
            {loading ? <Spinner /> : customerDebts ? (
              <>
                {/* Summary bar */}
                <div className="px-6 py-3 border-b border-slate-100 bg-amber-50 flex flex-wrap gap-4 items-center">
                  <span className="text-sm text-slate-600">
                    {t('finance.totalDebt') || 'Jami qarz:'}
                    {customerDebts.total_debts && Object.keys(customerDebts.total_debts).length > 0 ? (
                      Object.entries(customerDebts.total_debts).map(([curr, amt]) => (
                        <strong key={curr} className="text-amber-700 ml-2">
                          {Number(amt || 0).toLocaleString('uz-UZ')} {curr === 'UZS' ? "so'm" : curr}
                        </strong>
                      ))
                    ) : (
                      <strong className="text-amber-700 ml-2">{fmt(customerDebts.total_debt, t)}</strong>
                    )}
                  </span>
                  <span className="text-sm text-slate-500">{customerDebts.count} {t('finance.customersUnit')}</span>
                  {customerDebts.overdue_count > 0 && (
                    <span className="text-sm font-semibold text-red-600 bg-red-50 px-2 py-0.5 rounded-lg">
                      ⚠ {customerDebts.overdue_count} {t('finance.overdueUnit')}
                    </span>
                  )}
                </div>
                <table className="min-w-full">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-100">
                      {[t('admin.dict.customer') || 'Mijoz', t('settings.phone') || 'Telefon', (t('common.debt')||'Qarz') + ' (' + (t('common.sum')||"so'm") + ')', t('sale.dueDate') || 'Muddat', t('common.status') || 'Holat', t('common.action') || 'Amal'].map(h => (
                        <th key={h} className="px-6 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {customerDebts.items
                      .filter(c => !debtSearch || matchesSearch(c.name, debtSearch) || (c.phone||'').includes(debtSearch))
                      .map(c => (
                        <tr key={c.id} className={`transition-colors ${c.overdue ? 'bg-red-50/50 hover:bg-red-50' : 'hover:bg-slate-50'}`}>
                          <td className="px-6 py-4 text-sm font-semibold text-slate-800">{c.name}</td>
                          <td className="px-6 py-4 text-sm text-slate-500">{c.phone || '—'}</td>
                          <td className="px-6 py-4 text-sm font-bold text-amber-600">
                            {c.debt_balances && Object.keys(c.debt_balances).length > 0
                              ? Object.entries(c.debt_balances).map(([curr, amt]) => `${Number(amt || 0).toLocaleString('uz-UZ')} ${curr === 'UZS' ? "so'm" : curr}`).join(' + ')
                              : fmt(c.debt_balance, t)}
                          </td>
                          <td className="px-6 py-4 text-sm text-slate-500">{c.earliest_due_date || '—'}</td>
                          <td className="px-6 py-4">
                            {c.overdue
                              ? <span className="text-xs font-semibold text-red-600 bg-red-100 px-2 py-1 rounded-lg">{t('finance.overdue')}</span>
                              : c.earliest_due_date
                                ? <span className="text-xs font-semibold text-amber-600 bg-amber-50 px-2 py-1 rounded-lg">{t('admin.dict.pending')}</span>
                                : <span className="text-xs text-slate-400">—</span>
                            }
                          </td>
                          <td className="px-6 py-4">
                            <button
                              onClick={() => {
                                setPayModal({ type: 'customer', id: c.id, name: c.name, balance: c.debt_balance, balances: c.debt_balances });
                                setPayCurrency(c.debt_balances && Object.keys(c.debt_balances)[0] ? Object.keys(c.debt_balances)[0] : 'UZS');
                              }}
                              className="px-3 py-1.5 text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg transition-colors">
                              {t('customer.payDebt')}
                            </button>
                          </td>
                        </tr>
                    ))}
                    {customerDebts.items.filter(c => !debtSearch || matchesSearch(c.name, debtSearch) || (c.phone||'').includes(debtSearch)).length === 0 && (
                      <tr><td colSpan={6} className="px-6 py-12 text-center text-sm text-slate-400">
                        {debtSearch ? (t('finance.noSearchResults') || 'Natija topilmadi') : (t('finance.noDebtors') || "Debitorlar yo'q!")}
                      </td></tr>
                    )}
                  </tbody>
                </table>
              </>
            ) : null}
          </div>
        )}

        {/* ── Supplier Debts Tab ── */}
        {activeTab === 'supplier-debts' && (
          <div>
            <div className="px-6 py-4 border-b border-slate-50">
              <span className="text-sm font-semibold text-slate-700">{t('finance.supplierDebts') || 'Kreditor qarzdorlik — Supplierlar'}</span>
            </div>
            {loading ? <Spinner /> : supplierDebts ? (
              <>
                <div className="px-6 py-3 border-b border-slate-100 bg-red-50 flex flex-wrap gap-4 items-center">
                  <span className="text-sm text-slate-600">
                    {t('finance.totalDebt') || 'Jami qarz:'} 
                    {supplierDebts.total_debts && Object.keys(supplierDebts.total_debts).length > 0 ? (
                      Object.entries(supplierDebts.total_debts).map(([curr, amt]) => (
                        <strong key={curr} className="text-red-600 ml-2">
                          {Number(amt || 0).toLocaleString('uz-UZ')} {curr === 'UZS' ? "so'm" : curr}
                        </strong>
                      ))
                    ) : (
                      <strong className="text-red-600 ml-2">{fmt(supplierDebts.total_debt, t)}</strong>
                    )}
                  </span>
                  <span className="text-sm text-slate-500">({supplierDebts.count} {t('finance.suppliersUnit')})</span>
                </div>
                <table className="min-w-full">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-100">
                      {[t('admin.dict.supplier') || 'Ta\'minotchi', t('settings.phone') || 'Telefon', t('finance.debtBalance') || 'Qarz balansi', t('finance.paymentTerms') || "To'lov muddati", t('common.action') || 'Amal'].map(h => (
                        <th key={h} className="px-6 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {supplierDebts.items.map(s => (
                      <tr key={s.id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-6 py-4 text-sm font-semibold text-slate-800">{s.name}</td>
                        <td className="px-6 py-4 text-sm text-slate-500">{s.phone || '—'}</td>
                        <td className="px-6 py-4 text-sm font-bold text-red-600">
                          {s.debt_balances && Object.keys(s.debt_balances).length > 0
                            ? Object.entries(s.debt_balances).map(([curr, amt]) => `${Number(amt || 0).toLocaleString('uz-UZ')} ${curr === 'UZS' ? "so'm" : curr}`).join(' + ')
                            : fmt(s.debt_balance, t)}
                        </td>
                        <td className="px-6 py-4 text-sm text-slate-500">{s.payment_terms} {t('finance.daysUnit')}</td>
                        <td className="px-6 py-4">
                          <button
                            onClick={() => {
                              setPayModal({ type: 'supplier', id: s.id, name: s.name, balance: s.debt_balance, balances: s.debt_balances });
                              setPayCurrency(s.debt_balances && Object.keys(s.debt_balances)[0] ? Object.keys(s.debt_balances)[0] : 'UZS');
                              setPayWallet(wallets[0] ? String(wallets[0].id) : '');
                            }}
                            className="px-3 py-1.5 text-xs font-semibold bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg transition-colors">
                            {t('customer.payDebt')}
                          </button>
                        </td>
                      </tr>
                    ))}
                    {supplierDebts.items.length === 0 && (
                      <tr><td colSpan={5} className="px-6 py-12 text-center text-sm text-emerald-600">{t('finance.noCreditors') || "Kreditorlar yo'q!"}</td></tr>
                    )}
                  </tbody>
                </table>
              </>
            ) : null}
          </div>
        )}

        {/* ── P&L Tab ── */}
        {activeTab === 'pl' && (
          <div>
            <div className="flex flex-wrap items-end gap-3 px-6 py-4 border-b border-slate-50">
              <span className="text-sm font-semibold text-slate-700 self-center mr-2">{t('finance.pl') || 'Foyda va Zarar (P&L)'}</span>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">{t('common.from') || 'Dan'}</label>
                <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
                  className="px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">{t('common.to') || 'Gacha'}</label>
                <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
                  className="px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              {branches.length >= 2 && (
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">{t('finance.branch')}</label>
                  <BranchSelect value={branchFilter} onChange={setBranchFilter} branches={filterBranches.length ? filterBranches : branches} allowUnassigned allLabel={tf('finance.allBranches', 'Barcha filiallar')} />
                </div>
              )}
              <button onClick={loadTab}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-colors">
                {t('finance.plCalc') || 'Hisoblash'}
              </button>
            </div>
            {loading ? <Spinner /> : plData ? (
              <div className="p-6 max-w-2xl">
                <p className="text-sm text-slate-500 mb-5">
                  {t('finance.period') || 'Davr:'} <strong>{plData.period?.from}</strong> — <strong>{plData.period?.to}</strong>
                </p>
                <div className="space-y-2">
                  {[
                    { label: t('finance.revenue') || 'Daromad (sotuv)', value: plData.revenue, cls: 'text-slate-800', pct: 100, bg: 'bg-slate-50' },
                    { label: t('finance.cogs') || 'Tannarx (COGS)', value: plData.cogs, neg: true, cls: 'text-red-500', pct: plData.revenue ? plData.cogs / plData.revenue * 100 : 0, bg: '' },
                    { label: t('finance.grossProfit') || 'Brutto foyda', value: plData.gross_profit, cls: 'font-bold text-blue-600', pct: plData.gross_margin_pct, bg: 'bg-blue-50' },
                    { label: tf('reports.pl.otherIncome', 'Boshqa kirim'), value: plData.other_income, cls: 'text-emerald-600', pct: plData.revenue ? (plData.other_income || 0) / plData.revenue * 100 : 0, bg: '' },
                    { label: t('finance.totalExpenses') || 'Jami xarajatlar', value: plData.expenses?.total, neg: true, cls: 'text-red-500', pct: plData.revenue ? plData.expenses?.total / plData.revenue * 100 : 0, bg: '' },
                    { label: t('finance.netProfit') || 'Net foyda', value: plData.net_profit, cls: `font-bold ${plData.net_profit >= 0 ? 'text-emerald-600' : 'text-red-600'}`, pct: plData.net_margin_pct, bg: plData.net_profit >= 0 ? 'bg-emerald-50' : 'bg-red-50' },
                  ].map(row => (
                    <div key={row.label} className={`flex items-center justify-between p-3 rounded-xl ${row.bg || 'border border-slate-100'}`}>
                      <span className={`text-sm ${row.cls}`}>{row.label}</span>
                      <div className="flex items-center gap-4">
                        <span className="text-xs text-slate-400">{Number(Math.abs(row.pct || 0)).toFixed(1)}%</span>
                        <span className={`text-sm font-semibold min-w-36 text-right ${row.cls}`}>
                          {row.neg && Number(row.value) > 0 ? '-' : ''}{fmt(Math.abs(Number(row.value) || 0), t)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
                {plData.expenses?.by_category?.length > 0 && (
                  <div className="mt-6">
                    <p className="text-sm font-semibold text-slate-600 mb-3">{t('finance.expenseByCategory') || "Xarajatlar kategoriya bo'yicha:"}</p>
                    <div className="space-y-1.5">
                      {plData.expenses.by_category.map(c => (
                        <div key={c.name} className="flex items-center justify-between text-sm px-3 py-2 rounded-lg bg-slate-50 border border-slate-100">
                          <span className="text-slate-600">{c.name}</span>
                          <span className="font-medium text-red-500">{fmt(c.total, t)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : <div className="py-12 text-center text-sm text-slate-400">{t('finance.selectPeriod') || 'Davr tanlang va hisoblang'}</div>}
          </div>
        )}
      </div>

      {/* ── Payme To'lov Tab ── */}
      {activeTab === 'payme-payment' && (
        <div className="p-6 flex justify-center">
          <div className="w-full max-w-md">

            {/* STEP 1: Qidirish */}
            {paymeStep === 'search' && (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="px-6 py-5 bg-gradient-to-r from-blue-600 to-violet-600">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                      <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
                      </svg>
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-white">{t('finance.paymeTitle')}</h3>
                      <p className="text-xs text-blue-200 mt-0.5">{t('finance.paymeSubtitle')}</p>
                    </div>
                  </div>
                </div>
                <div className="p-6 space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('finance.paymeOrgCodeLabel')}</label>
                    <input
                      type="text"
                      placeholder={t('finance.paymeOrgCodePlaceholder')}
                      value={paymeOrgCode}
                      onChange={e => { setPaymeOrgCode(e.target.value); setPaymeError(''); }}
                      onKeyDown={e => e.key === 'Enter' && handlePaymeLookup()}
                      className="w-full px-4 py-3 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('finance.paymeAmountLabel')}</label>
                    <input
                      type="number"
                      placeholder={t('finance.paymeAmountPlaceholder')}
                      value={paymeAmount}
                      onChange={e => { setPaymeAmount(e.target.value); setPaymeError(''); }}
                      onKeyDown={e => e.key === 'Enter' && handlePaymeLookup()}
                      className="w-full px-4 py-3 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    {paymeAmount && parseFloat(paymeAmount) >= 1000 && (
                      <p className="text-xs text-slate-400 mt-1 pl-1">
                        = {Number(paymeAmount).toLocaleString('uz-UZ')} {t('common.sum') || "so'm"}
                        &nbsp;/&nbsp;{(parseFloat(paymeAmount) * 100).toLocaleString()} {t('finance.tiyin')}
                      </p>
                    )}
                  </div>
                  {paymeError && (
                    <div className="flex items-center gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-xl">
                      <svg className="w-4 h-4 text-red-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <span className="text-xs font-medium text-red-600">{paymeError}</span>
                    </div>
                  )}
                  <button
                    onClick={handlePaymeLookup}
                    disabled={paymeLoading}
                    className="w-full py-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2"
                  >
                    {paymeLoading ? (
                      <><div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> {t('finance.checking')}</>
                    ) : (
                      <>{t('common.next')} <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7" /></svg></>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* STEP 2: Tasdiqlash */}
            {paymeStep === 'confirm' && paymeCompany && (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="px-6 py-5 bg-gradient-to-r from-emerald-500 to-blue-500">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                      <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-white">{t('finance.paymeCompanyFound')}</h3>
                      <p className="text-xs text-emerald-100 mt-0.5">{t('finance.paymeConfirmData')}</p>
                    </div>
                  </div>
                </div>
                <div className="p-6 space-y-4">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between py-3 px-4 bg-slate-50 rounded-xl">
                      <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('finance.paymeOrgName')}</span>
                      <span className="text-sm font-bold text-slate-800">{paymeCompany.name}</span>
                    </div>
                    <div className="flex items-center justify-between py-3 px-4 bg-slate-50 rounded-xl">
                      <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('finance.paymeOrgCode')}</span>
                      <span className="text-sm font-bold text-slate-800 font-mono">{paymeCompany.org_code}</span>
                    </div>
                    <div className="flex items-center justify-between py-3 px-4 bg-blue-50 rounded-xl border border-blue-100">
                      <span className="text-xs font-semibold text-blue-600 uppercase tracking-wider">{t('finance.paymeAmountLabel')}</span>
                      <span className="text-lg font-bold text-blue-700">{Number(paymeAmount).toLocaleString('uz-UZ')} {t('common.sum') || "so'm"}</span>
                    </div>
                  </div>
                  {paymeError && (
                    <div className="flex items-center gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-xl">
                      <svg className="w-4 h-4 text-red-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <span className="text-xs font-medium text-red-600">{paymeError}</span>
                    </div>
                  )}
                  <div className="flex gap-3">
                    <button
                      onClick={() => { setPaymeStep('search'); setPaymeError(''); }}
                      className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-medium rounded-xl transition-colors flex items-center justify-center gap-2"
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" /></svg>
                      {t('common.back')}
                    </button>
                    <button
                      onClick={handlePaymeCheckout}
                      disabled={paymeLoading}
                      className="flex-[2] py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2"
                    >
                      {paymeLoading ? (
                        <><div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> {t('finance.loadingEllipsis')}</>
                      ) : (
                        <><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" /></svg> {t('finance.payWithPayme')}</>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* STEP 3: To'lov boshlandi */}
            {paymeStep === 'done' && (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center">
                <div className="w-16 h-16 rounded-full bg-emerald-100 flex items-center justify-center mx-auto mb-4">
                  <svg className="w-8 h-8 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </div>
                <h3 className="text-base font-bold text-slate-800 mb-2">{t('finance.paymePageOpened')}</h3>
                <p className="text-sm text-slate-500 mb-6">
                  <strong>{paymeCompany?.name}</strong> {t('finance.paymePageOpenedDesc')}
                </p>
                <button
                  onClick={resetPayme}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-colors"
                >
                  {t('finance.newPayment')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Qarz to'lash modali ── */}
      {payModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="bg-white rounded-2xl shadow-2xl p-6 w-full max-w-sm mx-4">
            <h3 className="text-base font-bold text-slate-800 mb-1">{t('customer.payDebt')}</h3>
            <p className="text-sm text-slate-500 mb-4">
              {payModal.name} — {t('finance.currentDebt') || 'joriy qarz'}: <strong className="text-amber-600">
                {payModal.balances && Object.keys(payModal.balances).length > 0 
                  ? Object.entries(payModal.balances).map(([curr, amt]) => `${Number(amt || 0).toLocaleString('uz-UZ')} ${curr === 'UZS' ? "so'm" : curr}`).join(' + ')
                  : fmt(payModal.balance, t)}
              </strong>
            </p>
            <div className="mb-4">
              <label className="block text-xs font-medium text-slate-600 mb-1.5">{t('finance.paymentAmount') || "To'lov summasi"} ({payCurrency === 'UZS' ? t('common.sum') || "so'm" : payCurrency})</label>
              <div className="flex gap-2">
                <input type="number" placeholder="0" 
                  max={payModal.balances ? payModal.balances[payCurrency] : payModal.balance}
                  className="flex-1 px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  value={payAmount} onChange={e => setPayAmount(e.target.value)} />
                {payModal.balances && Object.keys(payModal.balances).length > 0 ? (
                  <select
                    value={payCurrency}
                    onChange={e => setPayCurrency(e.target.value)}
                    className="w-24 px-2 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                  >
                    {Object.keys(payModal.balances).map(curr => (
                      <option key={curr} value={curr}>{curr}</option>
                    ))}
                  </select>
                ) : null}
              </div>
            </div>
            {(payModal.type === 'supplier' || payModal.type === 'customer') && (
              <div className="mb-4 grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">{t('finance.wallet')}</label>
                  <select value={payWallet} onChange={e => setPayWallet(e.target.value)}
                    className="w-full px-2 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white">
                    <option value="">{tf('finance.selectWallet', 'Kassani tanlang')}</option>
                    {wallets.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">{t('sale.paymentType')}</label>
                  <select value={payType} onChange={e => setPayType(e.target.value)}
                    className="w-full px-2 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white">
                    <option value="cash">{t('pay.cash')}</option>
                    <option value="card">{t('pay.card')}</option>
                    <option value="transfer">{t('purchase.bankTransfer')}</option>
                    <option value="click">Click</option>
                    <option value="payme">Payme</option>
                  </select>
                </div>
              </div>
            )}
            <div className="flex gap-2">
              <button onClick={handlePay} disabled={paying || !payAmount}
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors">
                {paying ? t('common.saving') : t('customer.payDebt')}
              </button>
              <button onClick={() => { setPayModal(null); setPayAmount(''); setPayCurrency('UZS'); setPayWallet(''); setPayType('cash'); }}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-medium rounded-xl transition-colors">
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
