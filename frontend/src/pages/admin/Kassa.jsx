import { useState, useEffect, useCallback } from 'react';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { Banknote, CreditCard, Gem, HandCoins, Landmark, Layers, Trash2, Users } from 'lucide-react';
import { useLang } from '../../context/LangContext';
import { useAuth } from '../../context/AuthContext';
import { useHeaderBranch } from '../../context/BranchContext';
import { tOr } from '../../utils/shiftBalances'; // T4.6

const fmt = v => Number(v || 0).toLocaleString('uz-UZ');
const fmtDate = d => d ? new Date(d).toLocaleString('uz-UZ') : '—';
// t(key) topilmasa zaxira matn (yangi kalitlar i18n lug'atiga keyin qo'shiladi)
const tfOr = (t, key, fallback) => { const v = t(key); return v === key ? fallback : v; };

const PT_CONFIG = {
  cash: { labelKey: 'finance.cash', icon: <Banknote className='w-5 h-5 text-emerald-500' />, bg: 'bg-emerald-500/15', border: 'border-emerald-500/30', text: 'text-emerald-400', dot: 'bg-emerald-400' },
  card: { labelKey: 'kassa.ptCard', icon: <CreditCard className='w-5 h-5 text-blue-500' />, bg: 'bg-blue-500/15', border: 'border-blue-500/30', text: 'text-blue-400', dot: 'bg-blue-400' },
  uzcard: { labelKey: 'kassa.ptUzcard', icon: <CreditCard className='w-5 h-5 text-amber-500' />, bg: 'bg-amber-500/15', border: 'border-amber-500/30', text: 'text-amber-400', dot: 'bg-amber-400' },
  humo: { labelKey: 'kassa.ptHumo', icon: <CreditCard className='w-5 h-5 text-blue-500' />, bg: 'bg-blue-500/15', border: 'border-blue-500/30', text: 'text-blue-400', dot: 'bg-blue-400' },
  click: { labelKey: 'kassa.ptClick', icon: <CreditCard className='w-5 h-5 text-yellow-500' />, bg: 'bg-yellow-500/15', border: 'border-yellow-500/30', text: 'text-yellow-400', dot: 'bg-yellow-400' },
  payme: { labelKey: 'kassa.ptPayme', icon: <CreditCard className='w-5 h-5 text-red-500' />, bg: 'bg-red-500/15', border: 'border-red-500/30', text: 'text-red-400', dot: 'bg-red-400' },
  uzum: { labelKey: 'kassa.ptUzum', icon: <CreditCard className='w-5 h-5 text-orange-500' />, bg: 'bg-orange-500/15', border: 'border-orange-500/30', text: 'text-orange-400', dot: 'bg-orange-400' },
  bank: { labelKey: 'kassa.ptBank', icon: <Landmark className='w-5 h-5 text-indigo-500' />, bg: 'bg-indigo-500/15', border: 'border-indigo-500/30', text: 'text-indigo-400', dot: 'bg-indigo-400' },
  visa: { labelKey: 'kassa.ptVisa', icon: <CreditCard className='w-5 h-5 text-sky-500' />, bg: 'bg-sky-500/15', border: 'border-sky-500/30', text: 'text-sky-400', dot: 'bg-sky-400' },
  keshbek: { labelKey: 'kassa.ptKeshbek', icon: <HandCoins className='w-5 h-5 text-blue-500' />, bg: 'bg-blue-500/15', border: 'border-blue-500/30', text: 'text-blue-400', dot: 'bg-blue-400' },
};
const getBalanceValue = (val) => {
  if (!val) return 0;
  if (Array.isArray(val)) {
    return val.reduce((sum, item) => sum + Number(item?.value || 0), 0);
  }
  return Number(val || 0);
};

const PT_KEYS = Object.keys(PT_CONFIG);

const DIR_COLORS = { in: 'text-emerald-400', out: 'text-red-400' };
const REF_LABEL_KEYS = {
  sale: 'kassa.refSale', supplier_payment: 'kassa.refSupplierPayment',
  expense: 'kassa.refExpense', invest: 'kassa.refInvest',
  withdraw: 'kassa.refWithdraw', opening: 'kassa.refOpening',
  customer_payment: 'kassa.refCustomerPayment',
  closing_inkasso: 'kassa.refClosingInkasso',
  closing_adjustment: 'kassa.refClosingAdjustment',
  transfer_in: 'kassa.refTransferIn',
  transfer_out: 'kassa.refTransferOut',
  transfer_out_pending: 'kassa.refTransferOutPending',
  transfer_rejected: 'kassa.refTransferRejected'
};

const inp = 'w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white';
const btn = (color = 'indigo') => `px-4 py-2 text-sm font-semibold rounded-xl text-white bg-${color}-600 hover:bg-${color}-700 transition-colors`;

/* ── Modal wrapper ── */
function Modal({ title, onClose, children, wide }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div className={`bg-white rounded-2xl shadow-2xl w-full ${wide ? 'max-w-7xl' : 'max-w-md'} max-h-[90vh] flex flex-col`} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <h3 className="text-lg font-bold text-slate-800">{title}</h3>
          <button onClick={onClose} className="p-2 hover:bg-slate-100 rounded-xl text-slate-400">✕</button>
        </div>
        <div className="p-6 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}

// T2.7: valyuta tanlagichi (xarajat / kirim / chiqim). Korxonada faqat bitta valyuta bo'lsa ko'rinmaydi.
// Backend (`/kassa/do-expense`, `/invest`, `/withdraw`) `currency` ni qabul qiladi va kurs bo'yicha so'm
// ekvivalentini (`amount_uzs`) o'zi saqlaydi; bu yerda faqat taxminiy ekvivalent ko'rsatiladi.
function CurrencyField({ currencies, value, amount, onChange, t, selectClass }) {
  if (!Array.isArray(currencies) || currencies.length < 2) return null;
  const cur = currencies.find(c => c.code === value);
  const rate = Number(cur?.rate) || 0;
  const eq = value !== 'UZS' && rate > 0 && Number(amount) > 0 ? Math.round(Number(amount) * rate) : null;
  return (
    <div>
      <label className="text-xs font-medium text-slate-600 block mb-1.5">{t('common.currency')}</label>
      <select className={selectClass} value={value} onChange={e => onChange(e.target.value)}>
        {currencies.map(c => <option key={c.code} value={c.code}>{c.code}</option>)}
      </select>
      {eq !== null && (
        <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
          {Number(amount).toLocaleString('uz-UZ')} {value} &asymp; {eq.toLocaleString('uz-UZ')} {t('common.sum')}
        </p>
      )}
    </div>
  );
}

function KassaCard({ kassa, onRefresh, allKassalar = [], branches = [], canManage = false }) {
  const { t } = useLang();
  const [modal, setModal] = useState(null);
  const [history, setHistory] = useState(null);
  const [categories, setCategories] = useState([]);
  const [currencies, setCurrencies] = useState([]); // T2.7: faol valyutalar (GET /currencies/active)
  const [saving, setSaving] = useState(false);
  const [directionFilter, setDirectionFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState();
  const [closeResult, setCloseResult] = useState(null); // Z-report farqi
  const [pendingTransfers, setPendingTransfers] = useState([]);
  const [editExpense, setEditExpense] = useState(null);
  const [pendingExpenses, setPendingExpenses] = useState([]); // T4.6: tasdiq kutayotgan xarajatlar
  const [editForm, setEditForm] = useState({ name: '', branch_id: '' }); // T1.10: kassani tahrirlash (nom + filial)
  const [usersData, setUsersData] = useState(null);
  const [selectedUserIds, setSelectedUserIds] = useState([]);
  const [userSearch, setUserSearch] = useState('');

  const filteredHistory = (history?.items && Array.isArray(history.items) ? history.items : []).filter(it => {
    if (directionFilter !== 'all' && it.direction !== directionFilter) return false;
    if (dateFilter && it.created_at.substring(0, 10) < dateFilter) return false;
    return true;
  });

  // Form states
  const [form, setForm] = useState({
    amount: '', payment_type: 'cash', currency: 'UZS', description: '',
    category_id: '', opening_balance: '', actual: {}, note: '',
    receiver_wallet_id: ''
  });

  const balances = kassa.balances || {};
  // total is now an array of {currency, value} objects from backend
  const totalArr = Array.isArray(balances.total) ? balances.total : [];
  const isOpen = kassa.is_open;

  const loadHistory = useCallback(async () => {
    const r = await api.get(`/kassa/${kassa.id}/history`, { params: { limit: 30 } });
    setHistory(r.data);
    // T4.6: tasdiq kutayotgan xarajatlarda kassa harakati yo'q — alohida ro'yxat ("Kutilmoqda")
    try {
      const pr = await api.get(`/kassa/${kassa.id}/expenses`, { params: { status: 'pending', limit: 20 }, _silent: true, _suppressToast: true });
      setPendingExpenses(Array.isArray(pr.data?.items) ? pr.data.items : []);
    } catch { setPendingExpenses([]); }
  }, [kassa.id]);

  const loadCategories = useCallback(async () => {
    const r = await api.get('/kassa/categories');
    setCategories(r.data);
  }, []);

  const loadPendingTransfers = useCallback(async () => {
    try {
      const r = await api.get(`/kassa/${kassa.id}/transfers/pending`);
      setPendingTransfers(r.data || []);
    } catch { setPendingTransfers([]); }
  }, [kassa.id]);

  useEffect(() => { loadPendingTransfers(); }, [loadPendingTransfers]);

  const decideTransfer = async (tr, accept) => {
    try {
      await api.post(accept ? '/kassa/transfer/in' : '/kassa/transfer/reject', { transfer_id: tr.id });
      toast.success(accept ? t('kassa.transferAccepted') : t('kassa.transferRejected'));
      loadPendingTransfers(); onRefresh?.();
    } catch (e) { toast.error(e.response?.data?.detail || t('common.error')); }
  };

  const openModal = async (type) => {
    setForm({ amount: '', payment_type: 'cash', currency: 'UZS', description: '', category_id: '', opening_balance: '', actual: {}, note: '', receiver_wallet_id: '' });
    setCloseResult(null);
    if (type === 'history') await loadHistory();
    if (type === 'expense') await loadCategories();
    if (type === 'users') {
      setUserSearch('');
      setUsersData(null);
      setModal('users');
      try {
        const r = await api.get(`/kassa/${kassa.id}/users`);
        setUsersData(r.data);
        setSelectedUserIds(Array.isArray(r.data?.assigned_user_ids) ? r.data.assigned_user_ids : []);
      } catch (e) {
        toast.error(e.response?.data?.detail || t('common.error'));
        setModal(null);
      }
      return;
    }
    if (['open', 'expense', 'invest', 'withdraw'].includes(type)) {
      try {
        const r = await api.get('/currencies/active', { _suppressToast: true });
        setCurrencies(Array.isArray(r.data) ? r.data : []);
      } catch { setCurrencies([]); }
    }
    setModal(type);
  };

  const handleSaveUsers = async () => {
    setSaving(true);
    try {
      await api.put(`/kassa/${kassa.id}/users`, { user_ids: selectedUserIds, exclusive: true });
      toast.success(tfOr(t, 'kassa.usersSaved', 'Kassa xodimlari saqlandi'));
      setModal(null);
      onRefresh();
    } catch (e) {
      toast.error(e.response?.data?.detail || t('common.error'));
    } finally { setSaving(false); }
  };

  const handleDeleteKassa = async () => {
    setSaving(true);
    try {
      await api.delete(`/kassa/${kassa.id}`);
      toast.success(tfOr(t, 'kassa.kassaDeleted', "Kassa o'chirildi"));
      setModal(null);
      onRefresh();
    } catch (e) {
      toast.error(e.response?.data?.detail || t('common.error'));
    } finally { setSaving(false); }
  };

  const save = async (action) => {
    setSaving(true);
    try {
      if (action === 'open') {
        await api.post(`/kassa/${kassa.id}/open`, { opening_balance: Number(form.opening_balance) || 0, currency: form.currency ?? 'UZS', note: form.note });
        toast.success(t('kassa.opened'));
      } else if (action === 'close') {
        // Blind Close: kassir kiritgan summani yuborish, hisoblanganni ko'rsatmasdan
        const actual_amounts = {};
        PT_KEYS.forEach(k => {
          if (form.actual[k]) {
            Object.entries(form.actual[k]).forEach(([curr, val]) => {
              if (val !== undefined && val !== '') {
                if (!actual_amounts[k]) actual_amounts[k] = {};
                actual_amounts[k][curr] = Number(val);
              }
            });
          }
        });
        const res = await api.post(`/kassa/${kassa.id}/close`, { actual_amounts, note: form.note });
        const diff = res.data?.difference || {};
        setCloseResult(diff);
        // Farq bo'lsa natijani ko'rsat, yo'q bo'lsa modalni yopamiz
        if (Object.keys(diff).length === 0) {
          toast.success(t('kassa.closedNoDifference'));
          setModal(null);
        } else {
          toast.success(t('kassa.closedCheckDifference'));
          // modal ochiq qoladi, faqat natija ko'rsatiladi
        }
      } else if (action === 'invest') {
        await api.post(`/kassa/${kassa.id}/invest`, { amount: Number(form.amount), payment_type: form.payment_type, currency: form.currency || 'UZS', description: form.description });
        toast.success(t('kassa.investAdded'));
      } else if (action === 'withdraw') {
        await api.post(`/kassa/${kassa.id}/withdraw`, { amount: Number(form.amount), payment_type: form.payment_type, currency: form.currency || 'UZS', description: form.description });
        toast.success(t('kassa.withdrawn'));
      } else if (action === 'expense') {
        const exRes = await api.post('/kassa/do-expense', { wallet_id: kassa.id, category_id: Number(form.category_id), amount: Number(form.amount), payment_type: form.payment_type, currency: form.currency || 'UZS', description: form.description }, { _suppressToast: true });
        // T4.6: limitdan katta xarajat 202 + status=pending — balans o'zgarmaydi, menejer tasdig'i kutiladi
        if (exRes.status === 202 || exRes.data?.status === 'pending') toast.success(tOr(t, 'approvals.kassa.sentForApproval', 'Tasdiqlashga yuborildi'));
        else toast.success(t('kassa.expenseDone'));
      } else if (action === 'transfer') {
        if (!form.receiver_wallet_id) { toast.error(t('kassa.enterReceiverKassa')); return; }
        
        const lines = [];
        PT_KEYS.forEach(ptype => {
          if (form.transfer_amounts?.[ptype]) {
            Object.entries(form.transfer_amounts[ptype]).forEach(([curr, amount]) => {
              const numAmount = Number(amount);
              if (numAmount > 0) {
                lines.push({ payment_type: ptype, currency: curr, amount: numAmount });
              }
            });
          }
        });

        if (lines.length === 0) {
          toast.error(t('kassa.enterAtLeastOneAmount'));
          return;
        }

        // T0.35: hamma qatorlar bitta atomar so'rovda; o'tkazma qabul qilinguncha "pending"
        await api.post(`/kassa/${kassa.id}/transfer/out-batch`, {
          receiver_wallet_id: Number(form.receiver_wallet_id),
          note: form.note,
          lines,
        });
        toast.success(t('kassa.transferPending'));
      }
      if (action !== 'close') setModal(null);
      onRefresh();
    } catch (e) {
      // T4.6: detail obyekt bo'lishi mumkin ({code: 'limit_exceeded', message, ...})
      const d = e.response?.data?.detail;
      toast.error((d && typeof d === 'object' && !Array.isArray(d) ? d.message : d) || t('common.error'));
    } finally { setSaving(false); }
  };

  const handleDeleteExpense = async (expenseId) => {
    if (!window.confirm(t('kassa.confirmDeleteExpense'))) return;
    try {
      await api.delete(`/kassa/expense/${expenseId}`);
      toast.success(t('kassa.expenseDeleted'));
      loadHistory();
      onRefresh();
    } catch (e) { toast.error(e.response?.data?.detail || t('common.error')); }
  };

  const handleSaveEditExpense = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.put(`/kassa/expense/${editExpense.id}`, {
        amount: Number(editExpense.amount),
        description: editExpense.description,
        category_id: Number(editExpense.category_id) || undefined
      });
      toast.success(t('kassa.expenseUpdated'));
      setEditExpense(null);
      loadHistory();
      onRefresh();
    } catch (ex) { toast.error(ex.response?.data?.detail || t('common.error')); } finally { setSaving(false); }
  };

  // Local style tokens — plain Tailwind palette only
  const field = "w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 cursor-pointer focus:ring-violet-500/30 focus:border-violet-500 transition-colors";
  const ghostBtn = "inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-green-300 text-slate-700 hover:bg-green-50 hover:border-green-300 cursor-pointer transition-colors";
  const cancelBtn = "flex-1 py-2.5 border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors cursor-pointer";
  const primaryBtn = "inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer";

  const typeIcon = {
    cash: <HandCoins className="w-4 h-4" />,
    card: <CreditCard className="w-4 h-4" />,
    bank: <Banknote className="w-4 h-4" />,
  };

  return (
    <div className="rounded-2xl overflow-hidden border border-green-600/30 bg-white shadow-sm hover:shadow-md shadow-green-500/30 transition-shadow duration-200">
      {/* Header */}
      <div className="px-5 py-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-slate-50 border border-green-300 text-green-700">
              {typeIcon[kassa.type] || <HandCoins className="w-4 h-4" />}
            </span>

            <h3 className="text-[16px] leading-none font-semibold text-slate-900 tracking-tight">{kassa.name}</h3>

            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
              <span className={`w-1.5 h-1.5 rounded-full ${isOpen ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'}`} />
              <span className='leading-none'>{isOpen ? t('kassa.statusOpen') : t('kassa.statusClosed')}</span>
            </span>

            {/* T1.10: filial belgisi (ko'p filialli korxonada) va shaxsiy kassa belgisi */}
            {kassa.is_personal ? (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-violet-50 text-violet-700 border border-violet-200">{t('kassa.personal')}</span>
            ) : (
              (branches.length > 1 || kassa.branch_id) && (
                <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${kassa.branch_id ? 'bg-sky-50 text-sky-700 border-sky-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                  {kassa.branch_id ? (kassa.branch_name || `${t('kassa.branch')} #${kassa.branch_id}`) : t('kassa.branchUnset')}
                </span>
              )
            )}
            {kassa.is_default && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">{tfOr(t, 'kassa.defaultForMe', 'Standart kassa')}</span>
            )}
            {!kassa.is_personal && canManage && (
              <>
                <button type="button" onClick={() => { setEditForm({ name: kassa.name, branch_id: kassa.branch_id ?? '' }); setModal('edit'); }}
                  className="text-[11px] font-semibold text-slate-400 hover:text-blue-600 cursor-pointer">✎ {t('kassa.editKassa')}</button>
                <button type="button" onClick={() => openModal('users')}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 transition-colors cursor-pointer">
                  <Users className="w-3 h-3" />
                  {tfOr(t, 'kassa.assignUsers', 'Xodimlar')} ({(kassa.assigned_users || []).length})
                </button>
                <button type="button" onClick={() => setModal('delete')}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-rose-50 text-rose-600 border border-rose-200 hover:bg-rose-100 transition-colors cursor-pointer"
                  title={tfOr(t, 'kassa.deleteKassa', "Kassani o'chirish")}>
                  <Trash2 className="w-3 h-3" />
                  {t('common.delete')}
                </button>
              </>
            )}
          </div>

          <div className="text-right">
            {totalArr.length === 0 ? (
              <div className="text-2xl font-bold text-slate-900 tabular-nums leading-none">0 {t('common.sum')}</div>
            ) : (
              totalArr.map(item => (
                <div key={item.currency} className="text-xl font-bold text-slate-900 tabular-nums leading-tight">
                  {Number(item.value).toLocaleString('uz-UZ')} <span className="text-base font-semibold text-slate-500">{item.currency === 'UZS' ? t('common.sum') : item.currency}</span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Biriktirilgan xodimlar */}
        {!kassa.is_personal && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-400 mr-0.5 flex items-center gap-1">
              <Users className="w-3 h-3" />
              {tfOr(t, 'kassa.assignedUsersLabel', 'Biriktirilgan xodimlar')}:
            </span>
            {Array.isArray(kassa.assigned_users) && kassa.assigned_users.length > 0 ? (
              kassa.assigned_users.map(u => (
                <span key={u.id} className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                  {u.name}
                </span>
              ))
            ) : (
              <span className="text-[11px] text-slate-400 italic">{tfOr(t, 'kassa.noAssignedUsers', 'Biriktirilmagan')}</span>
            )}
          </div>
        )}
      </div>

      {/* Kutilayotgan o'tkazmalar (masalan kuryer/agent topshirgan naqd pul) */}
      {pendingTransfers.length > 0 && (
        <div className="px-5 py-3 border-t border-amber-200 bg-amber-50 space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">{t('kassa.pendingTransfers')}</div>
          {pendingTransfers.map(tr => (
            <div key={tr.id} className="flex items-center justify-between gap-3 text-sm">
              <div className="min-w-0">
                <span className="font-semibold text-slate-900 tabular-nums">{Number(tr.amount).toLocaleString('uz-UZ')} {tr.currency === 'UZS' ? t('common.sum') : tr.currency}</span>
                <span className="text-slate-500"> — {tr.sender_name}{tr.note ? ` · ${tr.note}` : ''}</span>
                {(tr.sent_at || tr.created_at) && (
                  <span className="block text-[11px] text-slate-400" title={tfOr(t, 'kassa.sentAt', 'Yuborilgan')}>{fmtDate(tr.sent_at || tr.created_at)}</span>
                )}
              </div>
              <div className="flex gap-1.5 shrink-0">
                <button onClick={() => decideTransfer(tr, true)} className="px-3 py-1 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700">{t('kassa.accept')}</button>
                <button onClick={() => decideTransfer(tr, false)} className="px-3 py-1 text-xs font-semibold rounded-lg border border-slate-300 text-slate-600 hover:bg-white">{t('kassa.reject')}</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Payment type balances */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-y-4 gap-x-4 px-5 py-4 border-t border-green-100 bg-green-50/60">
        {PT_KEYS.map(k => {
          const cfg = PT_CONFIG[k];
          const val = balances[k] || 0;
          return (
            <div key={k}>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-green-700 mb-1">{t(cfg.labelKey)}</div>
              <div className={`text-[15px] font-semibold tabular-nums ${val < 0 ? 'text-blue-600' : 'text-slate-900'}`}>
                {val && Array.isArray(val) ? (
                  val.map((item) => (
                    <span key={item.currency} className='flex flex-col'>
                      {fmt(item.value)} {item.currency}
                    </span>
                  ))
                ) : (
                  <span>{fmt(val)}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Actions */}
      <div className="px-5 py-4 border-t border-slate-100 flex flex-wrap gap-2">
        {!isOpen ? (
          <button onClick={() => openModal('open')} className={primaryBtn}>
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 3l14 9-14 9V3z" /></svg>
            {t('kassa.open')}
          </button>
        ) : (
          <button onClick={() => openModal('close')} className={primaryBtn}>
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
            {t('common.close')}
          </button>
        )}
        <button onClick={() => openModal('invest')} className={ghostBtn}>
          <svg className="w-4 h-4 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 14l-7 7m0 0l-7-7m7 7V3" /></svg>
          {t('kassa.income')}
        </button>
        <button onClick={() => openModal('withdraw')} className={ghostBtn}>
          <svg className="w-4 h-4 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 10l7-7m0 0l7 7m-7-7v18" /></svg>
          {t('kassa.outcome')}
        </button>
        <button onClick={() => openModal('expense')} className={ghostBtn}>
          <svg className="w-4 h-4 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" /></svg>
          {t('kassa.expense')}
        </button>
        {isOpen && allKassalar.filter(k => k.id !== kassa.id).length > 0 && (
          <button onClick={() => openModal('transfer')} className={`${ghostBtn} border-violet-300 text-violet-700 hover:bg-violet-50 hover:border-violet-400`}>
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" /></svg>
            {t('kassa.transfer')}
          </button>
        )}
        <button onClick={() => openModal('history')} className={`${ghostBtn} ml-auto`}>
          <svg className="w-4 h-4 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>
          {t('kassa.history')}
        </button>
      </div>

      {/* Open modal */}
      {modal === 'open' && (
        <Modal title={t('kassa.openKassaTitle')} onClose={() => setModal(null)}>
          <div className="space-y-4">
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1.5">{t('kassa.initialCashBalance')}</label>
              <input type="number" className={field} value={form.opening_balance} onChange={e => setForm({ ...form, opening_balance: e.target.value })} placeholder="0" />
            </div>
            <CurrencyField currencies={currencies} value={form.currency || 'UZS'} amount={form.opening_balance}
              onChange={v => setForm({ ...form, currency: v })} t={t} selectClass={field} />
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1.5">{t('common.note')}</label>
              <input className={field} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} placeholder={t('common.optional')} />
            </div>
            <div className="flex gap-3 pt-2">
              <button onClick={() => setModal(null)} className={cancelBtn}>{t('common.cancel')}</button>
              <button onClick={() => save('open')} disabled={saving} className="flex-1 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-sm font-medium disabled:opacity-50 transition-colors">{saving ? '...' : t('kassa.open')}</button>
            </div>
          </div>
        </Modal>
      )}

      {/* Close modal — BLIND CLOSE (kassir hisoblanganni ko'rmaydi) */}
      {modal === 'close' && (() => {
        return (
          <Modal title={t('kassa.closeKassaBlindTitle')} onClose={() => { setModal(null); setCloseResult(null); }} wide>
            <div className="space-y-5">
              {/* Farq natijasi (faqat yopishdan keyin chiqadi) */}
              {closeResult && (
                <div className="rounded-xl border p-4 bg-amber-50 border-amber-200">
                  <p className="text-sm font-bold text-amber-800 mb-3">⚖️ {t('kassa.zReportClosedDifference')}</p>
                  {Object.entries(closeResult).length === 0 ? (
                    <p className="text-emerald-700 font-semibold">✅ {t('kassa.noDifferenceAllCorrect')}</p>
                  ) : (
                    <div className="space-y-1">
                      {Object.entries(closeResult).map(([ptype, currs]) =>
                        Object.entries(currs).map(([curr, diff]) => (
                          <div key={`${ptype}-${curr}`} className="flex justify-between text-sm">
                            <span className="text-amber-700 font-medium">{PT_CONFIG[ptype] ? t(PT_CONFIG[ptype].labelKey) : ptype} ({curr})</span>
                            <span className={`font-bold ${diff > 0 ? 'text-blue-600' : 'text-emerald-600'}`}>
                              {diff > 0 ? `−${fmt(diff)} (${t('kassa.shortage')})` : `+${fmt(Math.abs(diff))} (${t('kassa.surplus')})`}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                  <button onClick={() => { setModal(null); setCloseResult(null); onRefresh(); }}
                    className="mt-3 w-full py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold rounded-lg transition-colors">
                    {t('common.close')} ✓
                  </button>
                </div>
              )}

              {!closeResult && (
                <>
                  {/* Ogohlantirish */}
                  <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-700">
                    ℹ️ <strong>{t('kassa.blindCheckLabel')}</strong> {t('kassa.blindCheckDesc')}
                  </div>

                  <p className="text-sm text-slate-600 font-medium">{t('kassa.enterCountedAmountHint')}</p>
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200">
                          <th className="text-left px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{t('kassa.paymentType')}</th>
                          <th className="text-center px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{t('common.currency')}</th>
                          <th className="text-right px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{t('kassa.yourCountedAmount')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {PT_KEYS.map(k => {
                          const cfg = PT_CONFIG[k];
                          const bVal = balances[k];
                          // Agar bVal massiv bo'lsa, undagi barcha valyutalarni olamiz.
                          // Agar bo'sh bo'lsa yoki undefined bo'lsa, faqat UZS ko'rsatamiz.
                          let currencies = ['UZS'];
                          if (Array.isArray(bVal) && bVal.length > 0) {
                            currencies = bVal.map(item => item.currency);
                          }
                          
                          return currencies.map((curr, idx) => (
                            <tr key={`${k}-${curr}`} className="hover:bg-slate-50/50">
                              {idx === 0 ? (
                                <td rowSpan={currencies.length} className="px-3 py-2.5 text-slate-900 font-medium align-top bg-white/50">
                                  <div className="flex items-center gap-2">
                                    {cfg.icon}
                                    <span>{cfg.label}</span>
                                  </div>
                                </td>
                              ) : null}
                              <td className="px-3 py-2.5 text-center font-medium text-slate-600">
                                {curr}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                <input
                                  type="number"
                                  min="0"
                                  className="w-40 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-sm text-right focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
                                  value={form.actual[k]?.[curr] !== undefined ? form.actual[k][curr] : ''}
                                  onChange={e => setForm({ 
                                    ...form, 
                                    actual: { 
                                      ...form.actual, 
                                      [k]: { ...(form.actual[k] || {}), [curr]: e.target.value } 
                                    } 
                                  })}
                                  placeholder={`0 ${curr}`}
                                />
                              </td>
                            </tr>
                          ));
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-600 block mb-1.5">{t('common.note')}</label>
                    <textarea rows={2} className={field} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} placeholder={t('common.optional')} />
                  </div>
                  <div className="flex gap-3 pt-2">
                    <button onClick={() => setModal(null)} className={cancelBtn}>{t('common.cancel')}</button>
                    <button onClick={() => save('close')} disabled={saving} className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-bold disabled:opacity-50 transition-colors">
                      {saving ? t('kassa.closing') : `🔒 ${t('kassa.closeKassa')}`}
                    </button>
                  </div>
                </>
              )}
            </div>
          </Modal>
        );
      })()}

      {/* Transfer modal */}
      {modal === 'transfer' && (() => {
        // Compute totals per payment type
        const computeTotal = (k) => {
          const rows = form.transfer_amounts?.[k] || {};
          return Object.values(rows).reduce((s, v) => s + (Number(v) || 0), 0);
        };
        const grandTotal = PT_KEYS.reduce((s, k) => s + computeTotal(k), 0);

        const fillAll = () => {
          const newAmounts = {};
          PT_KEYS.forEach(k => {
            const bVal = balances[k];
            if (Array.isArray(bVal)) {
              bVal.forEach(item => {
                if (item.value > 0) {
                  if (!newAmounts[k]) newAmounts[k] = {};
                  newAmounts[k][item.currency] = item.value;
                }
              });
            } else if (bVal > 0) {
              if (!newAmounts[k]) newAmounts[k] = {};
              newAmounts[k]['UZS'] = bVal;
            }
          });
          setForm({ ...form, transfer_amounts: newAmounts });
        };

        return (
          <Modal title={`💸 ${t('kassa.transferTitle')}`} onClose={() => setModal(null)} wide>
            <div className="flex flex-col gap-5">

              {/* Top bar */}
              <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-end">
                <div className="flex-1 min-w-0">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-500 block mb-2">{t('kassa.receiverKassa')}</label>
                  <select
                    className="w-full px-4 py-3 bg-white border-2 border-slate-200 rounded-xl text-[15px] font-semibold text-slate-800 focus:outline-none focus:border-violet-500 transition-colors"
                    value={form.receiver_wallet_id}
                    onChange={e => setForm({ ...form, receiver_wallet_id: e.target.value })}
                  >
                    <option value="">{t('kassa.selectKassa')}</option>
                    {allKassalar.filter(k => k.id !== kassa.id).map(k => (
                      <option key={k.id} value={k.id}>{k.name}{k.branch_name ? ` · ${k.branch_name}` : ''} {!k.is_open ? `(${t('kassa.statusClosed')})` : ''}</option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col items-end gap-2 shrink-0">
                  <button
                    onClick={fillAll}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold transition-all shadow-sm shadow-violet-200 active:scale-95"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                    {t('kassa.fillAll')}
                  </button>
                  {grandTotal > 0 && (
                    <span className="text-[13px] font-bold text-violet-700 bg-violet-50 border border-violet-200 px-3 py-1 rounded-lg">
                      {t('common.total')}: {fmt(grandTotal)} UZS
                    </span>
                  )}
                </div>
              </div>

              {/* Payment type cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {PT_KEYS.map(k => {
                  const cfg = PT_CONFIG[k];
                  const bVal = balances[k];
                  let currencies = [{ currency: 'UZS', value: 0 }];
                  if (Array.isArray(bVal) && bVal.length > 0) {
                    currencies = bVal;
                  }
                  const total = computeTotal(k);
                  const hasBalance = currencies.some(c => c.value > 0);

                  return (
                    <div key={k} className={`rounded-2xl border-2 transition-all ${total > 0 ? 'border-violet-300 bg-violet-50/40 shadow-sm shadow-violet-100' : 'border-slate-200 bg-white'}`}>
                      {/* Card header */}
                      <div className="flex items-center justify-between px-4 pt-4 pb-3">
                        <div className="flex items-center gap-3">
                          <div className={`p-2 rounded-xl ${cfg.bg} ${cfg.border} border`}>{cfg.icon}</div>
                          <div>
                            <p className="text-[15px] font-bold text-slate-800">{t(cfg.labelKey)}</p>
                            {!hasBalance && <p className="text-[11px] text-slate-400 font-medium">{t('kassa.noBalanceInKassa')}</p>}
                          </div>
                        </div>
                        {total > 0 && (
                          <span className={`text-[13px] font-extrabold tabular-nums ${cfg.text} bg-white border ${cfg.border} px-2.5 py-1 rounded-lg`}>
                            {fmt(total)}
                          </span>
                        )}
                      </div>
                      {/* Currency rows */}
                      <div className="px-4 pb-4 flex flex-col gap-2.5">
                        {currencies.map(({ currency: curr, value: maxBal }) => (
                          <div key={curr} className="flex items-center gap-3">
                            <div className="flex flex-col min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="text-[12px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded">{curr}</span>
                                <span className="text-[11px] text-slate-400 font-medium truncate">{t('kassa.inKassa')}: {fmt(maxBal)}</span>
                              </div>
                            </div>
                            <div className="relative">
                              <input
                                type="number"
                                min="0"
                                className={`w-36 px-3 py-2 pr-12 text-right text-sm font-bold rounded-xl border-2 focus:outline-none transition-all
                                  ${(Number(form.transfer_amounts?.[k]?.[curr]) || 0) > 0
                                    ? `${cfg.border} ${cfg.text} bg-white focus:ring-2 focus:ring-violet-500/20`
                                    : 'border-slate-200 text-slate-700 bg-slate-50 focus:border-violet-400'
                                  }`}
                                value={form.transfer_amounts?.[k]?.[curr] || ''}
                                onChange={e => setForm({
                                  ...form,
                                  transfer_amounts: {
                                    ...form.transfer_amounts,
                                    [k]: { ...(form.transfer_amounts?.[k] || {}), [curr]: e.target.value }
                                  }
                                })}
                                placeholder="0"
                              />
                              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400 pointer-events-none">{curr}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Note + actions */}
              <div className="flex flex-col sm:flex-row gap-4 items-end pt-1 border-t border-slate-100">
                <div className="flex-1">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-500 block mb-2">{t('common.note')}</label>
                  <input
                    className="w-full px-4 py-3 bg-white border-2 border-slate-200 rounded-xl text-sm text-slate-700 placeholder-slate-400 focus:outline-none focus:border-violet-500 transition-colors"
                    value={form.note}
                    onChange={e => setForm({ ...form, note: e.target.value })}
                    placeholder={t('kassa.optionalNote')}
                  />
                </div>
                <div className="flex gap-3 shrink-0">
                  <button onClick={() => setModal(null)} className="px-6 py-3 border-2 border-slate-200 text-slate-700 rounded-xl text-sm font-bold hover:bg-slate-50 transition-colors">
                    {t('common.cancel')}
                  </button>
                  <button
                    onClick={() => save('transfer')}
                    disabled={saving || !form.receiver_wallet_id}
                    className="px-8 py-3 bg-gradient-to-r from-violet-600 to-blue-600 hover:from-violet-700 hover:to-blue-700 text-white rounded-xl text-sm font-bold disabled:opacity-50 transition-all shadow-md shadow-violet-200 active:scale-95 flex items-center gap-2"
                  >
                    {saving ? (
                      <><span className="animate-spin inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full"></span> {t('kassa.sending')}</>
                    ) : (
                      <><span>📤</span> {t('kassa.send')}</>
                    )}
                  </button>
                </div>
              </div>

            </div>
          </Modal>
        );
      })()}

      {/* Invest / Withdraw modal */}
      {(modal === 'invest' || modal === 'withdraw') && (
        <Modal title={modal === 'invest' ? t('kassa.invest') : t('kassa.withdraw')} onClose={() => setModal(null)}>
          <div className="space-y-4">
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1.5">{t('kassa.paymentType')}</label>
              <select className={field} value={form.payment_type} onChange={e => setForm({ ...form, payment_type: e.target.value })}>
                {PT_KEYS.map(k => <option key={k} value={k}>{t(PT_CONFIG[k].labelKey)}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1.5">{t('common.amount')} *</label>
              <input type="number" min="1" className={field} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} placeholder="0" />
            </div>
            <CurrencyField currencies={currencies} value={form.currency || 'UZS'} amount={form.amount}
              onChange={v => setForm({ ...form, currency: v })} t={t} selectClass={field} />
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1.5">{t('common.note')}</label>
              <input className={field} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder={t('common.optional')} />
            </div>
            <div className="flex gap-3 pt-2">
              <button onClick={() => setModal(null)} className={cancelBtn}>{t('common.cancel')}</button>
              <button onClick={() => save(modal)} disabled={saving || !form.amount} className="flex-1 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-sm font-medium disabled:opacity-50 transition-colors">{saving ? '...' : t('common.confirm')}</button>
            </div>
          </div>
        </Modal>
      )}

      {/* Expense modal */}
      {modal === 'expense' && (
        <Modal title={t('kassa.makeExpense')} onClose={() => setModal(null)}>
          <div className="space-y-4">
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1.5">{t('kassa.expenseType')} *</label>
              <select className={field} value={form.category_id} onChange={e => setForm({ ...form, category_id: e.target.value })}>
                <option value="">{t('kassa.selectPlaceholder')}</option>
                {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1.5">{t('kassa.paymentType')}</label>
              <div className="flex flex-wrap gap-2">
                {PT_KEYS.map(k => (
                  <button key={k} type="button" onClick={() => setForm({ ...form, payment_type: k })}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${form.payment_type === k ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'}`}>
                    {t(PT_CONFIG[k].labelKey)}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1.5">{t('common.amount')} *</label>
              <input type="number" min="1" className={field} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} placeholder="0" />
            </div>
            <CurrencyField currencies={currencies} value={form.currency || 'UZS'} amount={form.amount}
              onChange={v => setForm({ ...form, currency: v })} t={t} selectClass={field} />
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1.5">{t('common.note')}</label>
              <input className={field} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder={t('common.optional')} />
            </div>
            <div className="flex gap-3 pt-2">
              <button onClick={() => setModal(null)} className={cancelBtn}>{t('common.cancel')}</button>
              <button onClick={() => save('expense')} disabled={saving || !form.amount || !form.category_id} className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium disabled:opacity-50 transition-colors">{saving ? '...' : t('common.confirm')}</button>
            </div>
          </div>
        </Modal>
      )}

      {/* History modal */}
      {modal === 'edit' && (
        <Modal title={t('kassa.editKassa')} onClose={() => setModal(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault(); setSaving(true);
            try {
              // branch_id: '' -> null (umumiy kassa); PATCH faqat yuborilgan maydonlarni o'zgartiradi
              await api.patch(`/kassa/${kassa.id}`, { name: editForm.name, branch_id: editForm.branch_id === '' ? null : Number(editForm.branch_id) });
              toast.success(t('kassa.kassaUpdated')); setModal(null); onRefresh();
            } catch (ex) { toast.error(ex.response?.data?.detail || t('common.error')); } finally { setSaving(false); }
          }} className="space-y-4">
            <div><label className="text-xs font-semibold text-slate-600 block mb-1">{t('kassa.kassaName')} *</label>
              <input required className={field} value={editForm.name} onChange={e => setEditForm({ ...editForm, name: e.target.value })} /></div>
            <div><label className="text-xs font-semibold text-slate-600 block mb-1">{t('kassa.branch')}</label>
              <select className={field} value={editForm.branch_id} onChange={e => setEditForm({ ...editForm, branch_id: e.target.value })}>
                <option value="">{t('kassa.branchUnset')}</option>
                {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select></div>
            <div className="flex gap-3 pt-2">
              <button type="button" onClick={() => setModal(null)} className={cancelBtn}>{t('common.cancel')}</button>
              <button type="submit" disabled={saving} className="flex-1 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-semibold disabled:opacity-50">{saving ? '...' : t('common.save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {/* Assign users to kassa modal */}
      {modal === 'users' && (
        <Modal title={`${kassa.name} — ${tfOr(t, 'kassa.assignUsers', 'Xodimlar biriktirish')}`} onClose={() => setModal(null)}>
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-700 leading-relaxed">
              {tfOr(
                t,
                'kassa.assignUsersHint',
                "Biriktirilgan xodimlarning barcha sotuvlari va to'lovlari faqat shu kassaga tushadi va boshqa kassa xodimlari sotuvlari bilan aralashmaydi."
              )}
            </div>
            <input
              type="text"
              className={field}
              value={userSearch}
              onChange={e => setUserSearch(e.target.value)}
              placeholder={tfOr(t, 'kassa.searchUser', 'Xodim ismini qidiring...')}
            />
            {!usersData ? (
              <div className="py-8 text-center text-sm text-slate-400">{t('common.loading')}</div>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {(usersData.users || [])
                  .filter(u => !userSearch.trim() || String(u.name || '').toLowerCase().includes(userSearch.trim().toLowerCase()))
                  .map(u => {
                    const checked = selectedUserIds.includes(u.id);
                    const onOtherKassa = u.current_wallet_id && u.current_wallet_id !== kassa.id;
                    return (
                      <label key={u.id} className={`flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${checked ? 'bg-blue-50/60' : 'hover:bg-slate-50'}`}>
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={e => {
                              if (e.target.checked) setSelectedUserIds(prev => [...prev, u.id]);
                              else setSelectedUserIds(prev => prev.filter(id => id !== u.id));
                            }}
                            className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-800 truncate">{u.name}</div>
                            <div className="text-[11px] text-slate-400 flex items-center gap-1.5 flex-wrap">
                              <span className="uppercase font-semibold">{u.role}</span>
                              {onOtherKassa && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 font-semibold">
                                  {tfOr(t, 'kassa.currentlyOn', 'Hozir')}: {u.current_wallet_name}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        {checked && (
                          <span className="text-[11px] font-bold text-blue-600 shrink-0">✓</span>
                        )}
                      </label>
                    );
                  })}
                {(usersData.users || []).length === 0 && (
                  <div className="py-6 text-center text-sm text-slate-400">{t('common.noData')}</div>
                )}
              </div>
            )}
            <div className="flex gap-3 pt-2">
              <button type="button" onClick={() => setModal(null)} className={cancelBtn}>{t('common.cancel')}</button>
              <button type="button" onClick={handleSaveUsers} disabled={saving || !usersData}
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-semibold disabled:opacity-50 transition-colors cursor-pointer">
                {saving ? t('common.saving') : `${t('common.save')} (${selectedUserIds.length})`}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Delete kassa confirmation modal */}
      {modal === 'delete' && (
        <Modal title={tfOr(t, 'kassa.deleteKassa', "Kassani o'chirish")} onClose={() => setModal(null)}>
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-700">
              <p className="font-bold mb-1">"{kassa.name}" {tfOr(t, 'kassa.confirmDeleteTitle', "kassasini o'chirishga ishonchingiz komilmi?")}</p>
              <p className="text-xs text-rose-600">
                {tfOr(
                  t,
                  'kassa.confirmDeleteHint',
                  "Kassa faol ro'yxatdan olib tashlanadi va unga biriktirilgan xodimlar uziladi. Ochiq sessiya, kutilayotgan o'tkazma yoki qoldiq bo'lsa, avval kassani yoping va qoldiqni nolga tushiring."
                )}
              </p>
            </div>
            <div className="flex gap-3 pt-1">
              <button type="button" onClick={() => setModal(null)} className={cancelBtn}>{t('common.cancel')}</button>
              <button type="button" onClick={handleDeleteKassa} disabled={saving}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-sm font-bold disabled:opacity-50 transition-colors cursor-pointer">
                {saving ? '...' : t('common.delete')}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {modal === 'history' && filteredHistory && (
        <Modal title={t('kassa.kassaHistory')} onClose={() => setModal(null)} wide>
          <div className="space-y-6">

            {/* Header / Summary / Filters */}
            <div className="flex flex-col md:flex-row gap-5 items-start md:items-center justify-between bg-slate-50 p-4 rounded-2xl border border-slate-200">

              <div className="flex gap-4 items-center flex-1">
                <div className="relative">
                  <select className="pl-4 pr-9 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 appearance-none focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 shadow-sm transition-all" value={directionFilter} onChange={(e) => setDirectionFilter(e.target.value)}>
                    <option value="all">🔄 {t('common.all')}</option>
                    <option value="in">↓ {t('kassa.incomes')}</option>
                    <option value="out">↑ {t('kassa.outcomes')}</option>
                  </select>
                  <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                  </div>
                </div>

                <div className="relative">
                  <input type="date" className="pl-4 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 transition-all" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} />
                </div>
                {dateFilter && (
                  <button onClick={() => setDateFilter('')} className="text-xs font-bold text-blue-500 hover:text-blue-600 px-3 py-1.5 rounded-lg hover:bg-blue-100 transition-colors">{t('kassa.clear')}</button>
                )}
              </div>

              {/* Balans tahlili (Summary) */}
              <div className="flex gap-4 md:gap-8 bg-white px-5 py-3 rounded-xl shadow-sm border border-slate-100 items-center justify-end w-full md:w-auto">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{t('kassa.totalIncome')}</p>
                  <p className="text-sm font-bold text-emerald-600 mt-0.5 tabular-nums">+{fmt(history.summary.total_in)}</p>
                </div>
                <div className="w-px h-8 bg-slate-200"></div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{t('kassa.totalOutcome')}</p>
                  <p className="text-sm font-bold text-blue-600 mt-0.5 tabular-nums">−{fmt(history.summary.total_out)}</p>
                </div>
                <div className="w-px h-8 bg-slate-200"></div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{t('common.balance')}</p>
                  <p className="text-sm font-extrabold text-slate-800 mt-0.5 tabular-nums">{fmt(history.summary.balance)}</p>
                </div>
                {/* T2.8: jami UZS da; boshqa valyutalar alohida (turli valyutalar qo'shilmaydi) */}
                {Object.entries(history.summary || {}).filter(([cur, v]) => cur !== 'UZS' && v && typeof v === 'object').map(([cur, v]) => (
                  <div key={cur} className="text-[11px] font-semibold text-slate-500 tabular-nums">
                    {cur}: +{fmt(v.total_in)} / −{fmt(v.total_out)} = {fmt(v.balance)}
                  </div>
                ))}
              </div>

            </div>

            {/* T4.6: tasdiq kutayotgan xarajatlar (kassa balansiga hali kirmagan) */}
            {pendingExpenses.length > 0 && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-amber-700 mb-3">
                  {tOr(t, 'approvals.kassa.pendingTitle', 'Tasdiq kutilayotgan xarajatlar')}
                </p>
                <div className="space-y-2">
                  {pendingExpenses.map(pe => (
                    <div key={pe.id} className="flex items-center justify-between gap-3 bg-white rounded-xl border border-amber-100 px-4 py-2.5">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-700 truncate">{pe.category || '—'}{pe.description ? ` · ${pe.description}` : ''}</p>
                        <p className="text-[12px] text-slate-400">{fmtDate(pe.created_at)}</p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-black tabular-nums text-slate-800">{fmt(pe.amount)} {pe.currency || 'UZS'}</span>
                        <span className="px-2.5 py-1 rounded-full text-[12px] font-bold bg-amber-100 text-amber-700">
                          {tOr(t, 'approvals.kassa.pendingBadge', 'Kutilmoqda')}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Table */}
            <div className="overflow-x-auto rounded-2xl border border-slate-200 shadow-sm bg-white">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500">
                    <th className="px-5 py-4 font-bold text-[13px] uppercase tracking-wider">{t('kassa.transaction')}</th>
                    <th className="px-5 py-4 font-bold text-[13px] uppercase tracking-wider text-right">{t('common.amount')}</th>
                    <th className="px-5 py-4 font-bold text-[13px] uppercase tracking-wider">{t('kassa.detailsCol')}</th>
                    <th className="px-5 py-4 font-bold text-[13px] uppercase tracking-wider text-right">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredHistory.map(m => {
                    const isIn = m.direction === 'in';
                    const Icon = isIn ? (
                      <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 14l-7 7m0 0l-7-7m7 7V3" /></svg>
                    ) : (
                      <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 10l7-7m0 0l7 7m-7-7v18" /></svg>
                    );
                    
                    return (
                      <tr key={m.id} className="hover:bg-slate-50/50 transition-colors group">
                        
                        <td className="px-5 py-4 align-top w-[20%] min-w-[170px]">
                          <div className="flex items-start gap-4">
                            <div className={`mt-0.5 p-2 rounded-xl flex-shrink-0 ${isIn ? 'bg-emerald-100/50 text-emerald-600' : 'bg-blue-100/50 text-blue-600'}`}>
                              {Icon}
                            </div>
                            <div>
                              <p className={`font-bold text-[16px] leading-tight ${isIn ? 'text-emerald-700' : 'text-blue-700'}`}>
                                {isIn ? t('kassa.income') : t('kassa.outcome')}
                              </p>
                              <p className="text-[13px] text-slate-500 font-semibold mt-1.5 uppercase tracking-widest flex items-center gap-1.5">
                                {PT_CONFIG[m.payment_type]?.icon}
                                <span>{PT_CONFIG[m.payment_type] ? t(PT_CONFIG[m.payment_type].labelKey) : m.payment_type}</span>
                              </p>
                            </div>
                          </div>
                        </td>

                        <td className="px-5 py-4 align-top text-right w-[20%] min-w-[170px]">
                          <div className="flex flex-col items-end">
                            <p className={`font-black tabular-nums text-[18px] tracking-tight ${isIn ? 'text-emerald-600' : 'text-blue-600'}`}>
                              {isIn ? '+' : '−'}{fmt(m.amount)}
                            </p>
                            <span className="inline-flex items-center justify-center mt-1.5 px-2.5 py-1 rounded text-[12px] font-bold bg-slate-100 text-slate-500">
                              {m.currency || 'UZS'}
                            </span>
                          </div>
                        </td>

                        <td className="px-5 py-4 align-top w-[60%]">
                          <div className="flex flex-col gap-2">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-md bg-blue-50 border border-blue-100 text-[13px] font-bold text-blue-700 uppercase tracking-wide">
                                {REF_LABEL_KEYS[m.reference_type] ? t(REF_LABEL_KEYS[m.reference_type]) : m.reference_type}
                              </span>
                              <span className="text-[13px] font-semibold text-slate-400 flex items-center gap-1.5">
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                {fmtDate(m.created_at)}
                              </span>
                            </div>
                            
                            {m.description && (
                              <p className="text-[15px] font-medium text-slate-600 leading-snug mt-0.5 line-clamp-2">
                                {m.description}
                              </p>
                            )}
                          </div>
                        </td>

                        <td className="px-5 py-4 align-middle text-right">
                          {m.reference_type === 'expense' && m.reference_id && (
                            <div className="flex items-center justify-end gap-2 transition-opacity">
                              <button onClick={() => {
                                setEditExpense({
                                  id: m.reference_id,
                                  amount: m.amount,
                                  description: m.description || '',
                                  category_id: '' // Odatda backend qaytarmaydi KassaMovement orqali, modalda kategoriyani qayta kiritishi mumkin yoki ixtiyoriy.
                                });
                                if (categories.length === 0) loadCategories();
                              }} className="p-1.5 text-blue-500 hover:bg-blue-50 rounded-lg transition-colors" title={t('common.edit')}>
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
                              </button>
                              <button onClick={() => handleDeleteExpense(m.reference_id)} className="p-1.5 text-blue-500 hover:bg-blue-50 rounded-lg transition-colors" title={t('common.delete')}>
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                              </button>
                            </div>
                          )}
                        </td>
                        
                      </tr>
                    );
                  })}

                  {filteredHistory.length === 0 && (
                    <tr>
                      <td colSpan={3} className="px-5 py-16 text-center">
                        <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-slate-50 border border-slate-100 text-slate-300 mb-4 shadow-sm">
                          <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" /></svg>
                        </div>
                        <h4 className="text-[15px] font-bold text-slate-700">{t('common.noData')}</h4>
                        <p className="text-sm font-medium text-slate-400 mt-1">{t('kassa.noTransactionsForFilter')}</p>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

          </div>
        </Modal>
      )}

      {/* Edit Expense modal */}
      {editExpense && (
        <Modal title={t('kassa.editExpense')} onClose={() => setEditExpense(null)}>
          <form onSubmit={handleSaveEditExpense} className="space-y-4">
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1.5">{t('common.amount')} *</label>
              <input required type="number" min="1" className={field} value={editExpense.amount} onChange={e => setEditExpense({ ...editExpense, amount: e.target.value })} />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1.5">{t('common.category')}</label>
              <select className={field} value={editExpense.category_id} onChange={e => setEditExpense({ ...editExpense, category_id: e.target.value })}>
                <option value="">{t('kassa.keepUnchanged')}</option>
                {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1.5">{t('common.note')}</label>
              <input className={field} value={editExpense.description} onChange={e => setEditExpense({ ...editExpense, description: e.target.value })} />
            </div>
            <div className="flex gap-3 pt-2">
              <button type="button" onClick={() => setEditExpense(null)} className={cancelBtn}>{t('common.cancel')}</button>
              <button type="submit" disabled={saving || !editExpense.amount} className={primaryBtn}>{saving ? t('common.saving') : t('common.save')}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

/* ── ExpenseCategories Tab ── */
function ExpenseCategoriesTab() {
  const { t } = useLang();
  const [list, setList] = useState([]);
  const [form, setForm] = useState({ name: '', description: '' });
  const [saving, setSaving] = useState(false);
  const [showAddCat, setShowAddCat] = useState(false);

  // T2.2: xarajat oynasi bilan bitta manba - /kassa/categories (Moliya bilan bir xil korxona ro'yxati)
  const load = () => api.get('/kassa/categories').then(r => setList(r.data)).catch(() => { });
  useEffect(() => { load(); }, []);

  const save = async (e) => {
    e.preventDefault(); setSaving(true);
    try {
      await api.post('/kassa/categories', form);
      setForm({ name: '', description: '' });
      setShowAddCat(false);
      load();
      toast.success(t('kassa.categoryAdded'));
    } catch (ex) { toast.error(ex.response?.data?.detail || t('common.error')); } finally { setSaving(false); }
  };

  return (
    <div>
      <div className="flex items-center justify-between px-6 py-4 border-b border-slate-50">
        <span className="text-sm font-semibold text-slate-700">{t('finance.expenseCategories')}</span>
        <button onClick={() => setShowAddCat(!showAddCat)}
          className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-colors">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
          </svg>
          {t('common.category')} +
        </button>
      </div>
      {showAddCat && (
        <form onSubmit={save} className="px-6 py-4 bg-slate-50 border-b border-slate-100 flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">{t('common.name')}</label>
            <input required placeholder={t('finance.categoryName')}
              className="px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 w-64"
              onChange={e => setForm({ ...form, name: e.target.value })} value={form.name} />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">{t('common.description')}</label>
            <input placeholder={t('kassa.shortDescriptionOptional')}
              className="px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 w-64"
              onChange={e => setForm({ ...form, description: e.target.value })} value={form.description} />
          </div>
          <button type="submit" disabled={saving}
            className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors">{saving ? t('common.saving') : t('common.save')}</button>
          <button type="button" onClick={() => setShowAddCat(false)}
            className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 text-sm font-medium rounded-xl transition-colors">{t('common.cancel')}</button>
        </form>
      )}
      <div className="p-6 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
        {list.map(c => (
          <div key={c.id} className="bg-slate-50 border border-slate-100 rounded-xl p-4 hover:border-blue-200 hover:bg-blue-50 transition-colors">
            <div className="flex items-center gap-2 mb-1">
              <div className="w-2 h-2 rounded-full bg-blue-500" />
              <div className="text-sm font-semibold text-slate-800">{c.name}</div>
            </div>
            {c.description && <div className="text-xs text-slate-400 ml-4">{c.description}</div>}
          </div>
        ))}
        {list.length === 0 && (
          <div className="col-span-4 text-center py-10 text-sm text-slate-400">{t('finance.noCategories')}</div>
        )}
      </div>
    </div>
  );
}

/* ── Kunlik yopilishlar (T1.11): GET /kassa/sessions — filial va sana bo'yicha Z-jamlama ── */
function SessionsTab({ branches }) {
  const { t } = useLang();
  // i18n kaliti hali qo'shilmagan bo'lsa (t() kalitni qaytaradi) — o'zbekcha zaxira matn
  const tf = (key, fallback) => { const s = t(key); return s === key ? fallback : s; };
  const [rows, setRows] = useState([]);
  const [totals, setTotals] = useState({});
  const [total, setTotal] = useState(0);
  const headerBranch = useHeaderBranch();
  const [branchId, setBranchId] = useState(headerBranch);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loading, setLoading] = useState(false);
  const PAGE = 50;

  const params = (skip) => {
    const p = new URLSearchParams({ skip: String(skip), limit: String(PAGE) });
    if (branchId) p.set('branch_id', branchId);
    if (dateFrom) p.set('date_from', dateFrom);
    if (dateTo) p.set('date_to', dateTo);
    return p.toString();
  };

  const load = useCallback(async (append = false) => {
    setLoading(true);
    try {
      const r = await api.get(`/kassa/sessions?${params(append ? rows.length : 0)}`);
      setRows(prev => (append ? [...prev, ...(r.data.items || [])] : (r.data.items || [])));
      setTotals(r.data.totals?.difference || {});
      setTotal(r.data.total || 0);
    } catch (e) {
      toast.error(e.response?.data?.detail || t('auth.errGeneral'));
    } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId, dateFrom, dateTo, rows.length]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(false); }, [branchId, dateFrom, dateTo]);

  // {ptype: {cur: v}} -> qatorlar; kamomad (>0) qizil, ortiqcha (<0) ko'k
  const diffLines = (map) => Object.entries(map || {}).flatMap(([ptype, cm]) =>
    Object.entries(cm || {}).map(([cur, v]) => ({ key: `${ptype}-${cur}`, ptype, cur, v: Number(v) || 0 })));

  const renderDiff = (map) => {
    const lines = diffLines(map).filter(l => l.v !== 0);
    if (lines.length === 0) return <span className="text-slate-400">—</span>;
    return lines.map(l => (
      <div key={l.key} className={l.v > 0 ? 'text-red-600 font-semibold' : 'text-blue-600 font-semibold'}>
        {l.ptype} {l.cur}: {l.v > 0 ? '-' : '+'}{fmt(Math.abs(l.v))}
      </div>
    ));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {branches.length > 1 && (
          <select className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-sm" value={branchId} onChange={e => setBranchId(e.target.value)}>
            <option value="">{t('kassa.allBranches')}</option>
            {branches.map(b => <option key={b.id} value={String(b.id)}>{b.name}</option>)}
          </select>
        )}
        <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-sm" />
        <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-sm" />
      </div>

      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4">
        <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">{tf('kassa.totalDifference', 'Umumiy farq')}</div>
        <div className="text-sm">{renderDiff(totals)}</div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-100 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">
              <th className="px-4 py-3">{tf('kassa.kassa', 'Kassa')}</th>
              <th className="px-4 py-3">{t('kassa.branch')}</th>
              <th className="px-4 py-3">{tf('kassa.sessionOpened', 'Ochilgan')}</th>
              <th className="px-4 py-3">{tf('kassa.sessionClosed', 'Yopilgan')}</th>
              <th className="px-4 py-3">{tf('kassa.sessionDifference', 'Farq')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {rows.map(r => (
              <tr key={r.id}>
                <td className="px-4 py-3 font-medium text-slate-800">{r.wallet_name || `#${r.wallet_id}`}</td>
                <td className="px-4 py-3 text-slate-500">{branches.find(b => b.id === r.branch_id)?.name || (r.branch_id ? `#${r.branch_id}` : '—')}</td>
                <td className="px-4 py-3 text-slate-600">{fmtDate(r.opened_at)}</td>
                <td className="px-4 py-3 text-slate-600">{r.status === 'closed' ? fmtDate(r.closed_at) : '—'}</td>
                <td className="px-4 py-3">{r.status === 'closed' ? renderDiff(r.difference_summary) : <span className="text-slate-400">—</span>}</td>
              </tr>
            ))}
            {rows.length === 0 && !loading && (
              <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">—</td></tr>
            )}
          </tbody>
        </table>
        {rows.length < total && (
          <div className="p-3 text-center border-t border-slate-100">
            <button onClick={() => load(true)} disabled={loading} className="px-4 py-2 text-sm font-medium text-slate-600 border border-slate-200 rounded-xl hover:bg-slate-50 disabled:opacity-60">
              {loading ? '...' : `${tf('common.loadMore', 'Yana yuklash')} (${rows.length}/${total})`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Umumiy Kassa Card (barcha kassalar jamlanmasi + umumiy tarix) ── */
function UmumiyKassaCard({ kassalar = [], branchFilter = '' }) {
  const { t } = useLang();
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState(null);
  const [loadingHist, setLoadingHist] = useState(false);
  const [histWallet, setHistWallet] = useState('');
  const [histDir, setHistDir] = useState('all');
  const [histDate, setHistDate] = useState('');

  // Barcha ko'rinadigan kassalar bo'yicha to'lov turlari va valyutalar yig'indisi
  const combinedByPt = {};
  const combinedTotal = {};
  PT_KEYS.forEach(pt => { combinedByPt[pt] = {}; });

  kassalar.forEach(k => {
    const b = k.balances || {};
    PT_KEYS.forEach(pt => {
      const arr = Array.isArray(b[pt]) ? b[pt] : [];
      arr.forEach(({ currency, value }) => {
        const cur = currency || 'UZS';
        combinedByPt[pt][cur] = (combinedByPt[pt][cur] || 0) + Number(value || 0);
      });
    });
    const tArr = Array.isArray(b.total) ? b.total : [];
    tArr.forEach(({ currency, value }) => {
      const cur = currency || 'UZS';
      combinedTotal[cur] = (combinedTotal[cur] || 0) + Number(value || 0);
    });
  });

  const totalEntries = Object.entries(combinedTotal).filter(([, v]) => Math.abs(v) >= 0.005);

  const loadAllHistory = useCallback(async (wId = histWallet, dir = histDir, dt = histDate) => {
    setLoadingHist(true);
    try {
      const params = { limit: 100 };
      if (wId) params.wallet_id = Number(wId);
      if (branchFilter) params.branch_id = Number(branchFilter);
      if (dir && dir !== 'all') params.direction = dir;
      if (dt) { params.date_from = dt; params.date_to = dt; }
      const r = await api.get('/kassa/all-history', { params });
      setHistory(r.data);
    } catch (e) {
      toast.error(e.response?.data?.detail || t('common.error'));
    } finally {
      setLoadingHist(false);
    }
  }, [branchFilter, histWallet, histDir, histDate, t]);

  const openAllHistory = () => {
    setShowHistory(true);
    loadAllHistory(histWallet, histDir, histDate);
  };

  return (
    <div className="rounded-2xl overflow-hidden border-2 border-blue-500/40 bg-white shadow-md shadow-blue-500/10">
      {/* Header */}
      <div className="px-5 py-4 bg-gradient-to-r from-blue-600 via-blue-600 to-indigo-600 text-white">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-white/15 border border-white/25 text-white">
              <Layers className="w-5 h-5" />
            </span>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-[17px] font-black tracking-tight">
                  {tfOr(t, 'kassa.overallKassa', 'UMUMIY KASSA')}
                </h3>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/20 text-white">
                  {kassalar.length} {tfOr(t, 'kassa.kassasCombined', 'ta kassa birgalikda')}
                </span>
              </div>
              <div className="text-xs text-blue-100 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                {kassalar.map((k, idx) => {
                  const kTot = Array.isArray(k.balances?.total) && k.balances.total.length > 0
                    ? k.balances.total.map(x => `${fmt(x.value)} ${x.currency === 'UZS' ? t('common.sum') : x.currency}`).join(' + ')
                    : `0 ${t('common.sum')}`;
                  return (
                    <span key={k.id} className="inline-flex items-center gap-1">
                      {idx > 0 && <span className="opacity-50">·</span>}
                      <span className="font-semibold">{k.name}:</span>
                      <span className="opacity-90 tabular-nums">{kTot}</span>
                    </span>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="text-right ml-auto">
            {totalEntries.length === 0 ? (
              <div className="text-2xl font-black tabular-nums leading-none">0 {t('common.sum')}</div>
            ) : (
              totalEntries.map(([curr, val]) => (
                <div key={curr} className="text-xl font-black tabular-nums leading-tight">
                  {Number(val).toLocaleString('uz-UZ')}{' '}
                  <span className="text-sm font-semibold text-blue-100">{curr === 'UZS' ? t('common.sum') : curr}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Combined Payment Type Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-y-4 gap-x-4 px-5 py-4 bg-blue-50/40 border-b border-blue-100">
        {PT_KEYS.map(pt => {
          const cfg = PT_CONFIG[pt];
          const entries = Object.entries(combinedByPt[pt] || {}).filter(([, v]) => Math.abs(v) >= 0.005);
          return (
            <div key={pt}>
              <div className="text-[11px] font-bold uppercase tracking-wide text-blue-700 mb-1">{t(cfg.labelKey)}</div>
              <div className="text-[15px] font-bold tabular-nums text-slate-900">
                {entries.length > 0 ? (
                  entries.map(([curr, val]) => (
                    <span key={curr} className={`flex flex-col ${val < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                      {fmt(val)} {curr}
                    </span>
                  ))
                ) : (
                  <span className="text-slate-300">0</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer Action */}
      <div className="px-5 py-3 flex items-center justify-between gap-3 bg-white">
        <span className="text-xs text-slate-500 font-medium">
          {tfOr(t, 'kassa.overallHint', "Barcha faol kassalardagi jami tushum va qoldiqlar avtomatik jamlanadi")}
        </span>
        <button
          type="button"
          onClick={openAllHistory}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-lg border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 transition-colors cursor-pointer"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>
          {tfOr(t, 'kassa.overallHistory', 'Umumiy tarix')}
        </button>
      </div>

      {showHistory && (
        <Modal title={tfOr(t, 'kassa.overallHistoryTitle', 'Umumiy kassa tarixi (barcha kassalar)')} onClose={() => setShowHistory(false)} wide>
          <div className="space-y-5">
            <div className="flex flex-wrap gap-3 items-center justify-between bg-slate-50 p-4 rounded-2xl border border-slate-200">
              <div className="flex flex-wrap gap-3 items-center">
                <select
                  className="px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-700"
                  value={histWallet}
                  onChange={e => { setHistWallet(e.target.value); loadAllHistory(e.target.value, histDir, histDate); }}
                >
                  <option value="">{tfOr(t, 'kassa.allKassas', 'Barcha kassalar')}</option>
                  {kassalar.map(k => <option key={k.id} value={String(k.id)}>{k.name}</option>)}
                </select>
                <select
                  className="px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-700"
                  value={histDir}
                  onChange={e => { setHistDir(e.target.value); loadAllHistory(histWallet, e.target.value, histDate); }}
                >
                  <option value="all">🔄 {t('common.all')}</option>
                  <option value="in">↓ {t('kassa.incomes')}</option>
                  <option value="out">↑ {t('kassa.outcomes')}</option>
                </select>
                <input
                  type="date"
                  className="px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-700"
                  value={histDate}
                  onChange={e => { setHistDate(e.target.value); loadAllHistory(histWallet, histDir, e.target.value); }}
                />
                {histDate && (
                  <button type="button" onClick={() => { setHistDate(''); loadAllHistory(histWallet, histDir, ''); }}
                    className="text-xs font-bold text-blue-600 px-2.5 py-1.5 rounded-lg hover:bg-blue-100">
                    {t('kassa.clear')}
                  </button>
                )}
              </div>

              {history?.summary && (
                <div className="flex flex-wrap gap-4 bg-white px-4 py-2.5 rounded-xl border border-slate-100 items-center">
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">{t('kassa.totalIncome')}</p>
                    <p className="text-sm font-bold text-emerald-600 tabular-nums">+{fmt(history.summary.total_in)}</p>
                  </div>
                  <div className="w-px h-7 bg-slate-200" />
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">{t('kassa.totalOutcome')}</p>
                    <p className="text-sm font-bold text-blue-600 tabular-nums">−{fmt(history.summary.total_out)}</p>
                  </div>
                  <div className="w-px h-7 bg-slate-200" />
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">{t('common.balance')}</p>
                    <p className="text-sm font-extrabold text-slate-800 tabular-nums">{fmt(history.summary.balance)}</p>
                  </div>
                </div>
              )}
            </div>

            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
              {loadingHist ? (
                <div className="py-12 text-center text-sm text-slate-400">{t('common.loading')}</div>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <th className="px-4 py-3 font-bold text-xs uppercase">{tfOr(t, 'kassa.kassa', 'Kassa')}</th>
                      <th className="px-4 py-3 font-bold text-xs uppercase">{t('kassa.transaction')}</th>
                      <th className="px-4 py-3 font-bold text-xs uppercase text-right">{t('common.amount')}</th>
                      <th className="px-4 py-3 font-bold text-xs uppercase">{t('kassa.detailsCol')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(history?.items || []).map(m => {
                      const isIn = m.direction === 'in';
                      return (
                        <tr key={m.id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                              {m.wallet_name || `#${m.wallet_id}`}
                            </span>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className={`font-bold text-xs ${isIn ? 'text-emerald-700' : 'text-blue-700'}`}>
                              {isIn ? t('kassa.income') : t('kassa.outcome')}
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5 uppercase font-semibold">
                              {PT_CONFIG[m.payment_type] ? t(PT_CONFIG[m.payment_type].labelKey) : m.payment_type}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <span className={`font-black tabular-nums text-base ${isIn ? 'text-emerald-600' : 'text-blue-600'}`}>
                              {isIn ? '+' : '−'}{fmt(m.amount)}
                            </span>{' '}
                            <span className="text-xs font-bold text-slate-400">{m.currency || 'UZS'}</span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 text-xs font-bold uppercase">
                                {REF_LABEL_KEYS[m.reference_type] ? t(REF_LABEL_KEYS[m.reference_type]) : m.reference_type}
                              </span>
                              <span className="text-xs text-slate-400">{fmtDate(m.created_at)}</span>
                            </div>
                            {m.description && <p className="text-xs text-slate-600 mt-1">{m.description}</p>}
                          </td>
                        </tr>
                      );
                    })}
                    {(history?.items || []).length === 0 && (
                      <tr><td colSpan={4} className="py-12 text-center text-slate-400">{t('common.noData')}</td></tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ── Main Page ── */
const TABS = [
  { id: 'kassalar', labelKey: 'kassa.tabKassalar' },
  { id: 'sessions', labelKey: 'kassa.tabSessions', fallback: 'Kunlik yopilishlar' },
  { id: 'categories', labelKey: 'finance.expenseCategories' },
];

export default function Kassa() {
  const { t } = useLang();
  const { user } = useAuth();
  const canManage = ['super_admin', 'admin', 'director'].includes(user?.role);
  const [tab, setTab] = useState('kassalar');
  const [kassalar, setKassalar] = useState([]);
  const [showNew, setShowNew] = useState(false);
  const [newForm, setNewForm] = useState({ name: '', type: 'cash', opening_balance: '', branch_id: '' });
  const [saving, setSaving] = useState(false);
  const [branches, setBranches] = useState([]);       // T1.10: kassa filiali tanlovi (GET /branches)
  const headerBranch = useHeaderBranch();
  const [branchFilter, setBranchFilter] = useState(headerBranch); // '' = barcha filiallar

  const load = async () => {
    await api.get('/kassa').then(r => setKassalar(r.data)).catch(() => { });
  };

  useEffect(() => { load(); }, []);
  useEffect(() => {
    api.get('/branches', { _suppressToast: true }).then(r => setBranches(Array.isArray(r.data) ? r.data : [])).catch(() => { });
  }, []);

  const createKassa = async (e) => {
    e.preventDefault(); setSaving(true);
    try {
      await api.post('/kassa', {
        name: newForm.name, type: newForm.type, opening_balance: Number(newForm.opening_balance) || 0,
        branch_id: newForm.branch_id === '' ? null : Number(newForm.branch_id),
      });
      setShowNew(false); setNewForm({ name: '', type: 'cash', opening_balance: '', branch_id: '' }); load(); toast.success(t('kassa.kassaCreated'));
    } catch (ex) { toast.error(ex.response?.data?.detail || t('common.error')); } finally { setSaving(false); }
  };

  // Merge all wallets' totalArr into a single per-currency sum
  const totalBalance = kassalar.reduce((acc, k) => {
    const arr = Array.isArray(k.balances?.total) ? k.balances.total : [];
    arr.forEach(({ currency, value }) => {
      acc[currency] = (acc[currency] || 0) + value;
    });
    return acc;
  }, {});
  const totalBalanceLabel = Object.entries(totalBalance).length === 0
    ? `0 ${t('common.sum')}`
    : Object.entries(totalBalance).map(([c, v]) => `${Number(v).toLocaleString('uz-UZ')} ${c === 'UZS' ? t('common.sum') : c}`).join(' + ');
  const totalOpen = kassalar.filter(k => k.is_open).length;
  const filteredKassalar = branchFilter === '' ? kassalar : kassalar.filter(k => String(k.branch_id ?? '') === branchFilter);
  // T2.8: foydalanuvchining standart (is_default) kassasi ro'yxat boshida — hech narsa "data[0]" deb tanlanmaydi
  const shownKassalar = [...filteredKassalar].sort((a, b) => Number(!!b.is_default) - Number(!!a.is_default));

  return (
    <div className="space-y-6">
      {/* Premium Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            {t('kassa.kassaManagement')}
          </h1>
          <p className="text-slate-400 text-sm">{t('kassa.allKassalarAndPaymentTypes')}</p>
        </div>
        {tab === 'kassalar' && (
          <button onClick={() => setShowNew(true)} className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 text-white text-sm font-bold rounded-lg shadow-md hover:shadow-blue-200 transition-all">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
            {t('kassa.newKassa')}
          </button>
        )}
      </div>

      {/* Summary Cards */}
      {tab === 'kassalar' && kassalar.length > 0 && (
        <div className="grid grid-cols-3 gap-4">
          {[
            { label: t('kassa.totalBalance'), value: totalBalanceLabel, icon: <Banknote className='w-5 h-5 text-blue-600' />, bg: 'bg-blue-50', border: 'border-blue-100', text: 'text-blue-600' },
            { label: t('kassa.openKassalar'), value: totalOpen + ' ' + t('common.piece'), icon: <Gem className='w-5 h-5 text-emerald-600' />, bg: 'bg-emerald-50', border: 'border-emerald-100', text: 'text-emerald-600' },
            { label: t('kassa.totalKassalar'), value: kassalar.length + ' ' + t('common.piece'), icon: <Landmark className='w-5 h-5 text-slate-600' />, bg: 'bg-slate-50', border: 'border-slate-200', text: 'text-slate-700' },
          ].map(c => (
            <div key={c.label} className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 flex items-center gap-4 hover:shadow-md transition-shadow">
              <div className={`w-11 h-11 rounded-xl ${c.bg} border ${c.border} flex items-center justify-center text-xl`}>{c.icon}</div>
              <div>
                <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-0.5">{c.label}</div>
                <div className={`text-lg font-black ${c.text}`}>{c.value}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 bg-slate-100 p-1 rounded-xl w-fit">
        {TABS.map(tabItem => (
          <button key={tabItem.id} onClick={() => setTab(tabItem.id)}
            className={`px-5 py-2 text-sm cursor-pointer font-bold rounded-lg transition-all ${tab === tabItem.id ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
            {t(tabItem.labelKey) === tabItem.labelKey && tabItem.fallback ? tabItem.fallback : t(tabItem.labelKey)}
          </button>
        ))}
      </div>

      {tab === 'kassalar' && (
        <div className="grid grid-cols-1 gap-5">
          {branches.length > 1 && (
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-500">{t('kassa.branch')}:</span>
              <select className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-sm" value={branchFilter} onChange={e => setBranchFilter(e.target.value)}>
                <option value="">{t('kassa.allBranches')}</option>
                {branches.map(b => <option key={b.id} value={String(b.id)}>{b.name}</option>)}
              </select>
            </div>
          )}
          {shownKassalar.length > 0 && (
            <UmumiyKassaCard kassalar={shownKassalar} branchFilter={branchFilter} />
          )}
          {shownKassalar.map(k => <KassaCard key={k.id} kassa={k} onRefresh={load} allKassalar={kassalar} branches={branches} canManage={canManage} />)}
          {kassalar.length === 0 && (
            <div className="bg-white rounded-2xl border-2 border-dashed border-slate-200 p-16 text-center">
              <div className="w-16 h-16 bg-blue-50 rounded-2xl flex items-center justify-center text-3xl mx-auto mb-4">💰</div>
              <p className="font-bold text-slate-600">{t('kassa.noKassaYet')}</p>
              <p className="text-sm text-slate-400 mt-1">{t('kassa.clickNewKassaHint')}</p>
            </div>
          )}
        </div>
      )}

      {tab === 'sessions' && <SessionsTab branches={branches} />}

      {tab === 'categories' && <ExpenseCategoriesTab />}

      {/* New kassa modal */}
      {showNew && (
        <Modal title={t('kassa.createNewKassa')} onClose={() => setShowNew(false)}>
          <form onSubmit={createKassa} className="space-y-4">
            <div><label className="text-xs font-semibold text-slate-600 block mb-1">{t('kassa.kassaName')} *</label>
              <input required className={inp} value={newForm.name} onChange={e => setNewForm({ ...newForm, name: e.target.value })} placeholder={t('kassa.kassaNamePlaceholder')} /></div>
            <div><label className="text-xs font-semibold text-slate-600 block mb-1">{t('common.type')}</label>
              <select className={inp} value={newForm.type} onChange={e => setNewForm({ ...newForm, type: e.target.value })}>
                <option value="cash">{t('kassa.cashKassa')}</option>
                <option value="card">{t('kassa.terminal')}</option>
                <option value="bank">{t('kassa.bankAccount')}</option>
              </select></div>
            <div><label className="text-xs font-semibold text-slate-600 block mb-1">{t('kassa.branch')}</label>
              <select className={inp} value={newForm.branch_id} onChange={e => setNewForm({ ...newForm, branch_id: e.target.value })}>
                <option value="">{t('kassa.branchUnset')}</option>
                {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select></div>
            <div><label className="text-xs font-semibold text-slate-600 block mb-1">{t('kassa.initialBalanceSum')}</label>
              <input type="number" min="0" className={inp} value={newForm.opening_balance} onChange={e => setNewForm({ ...newForm, opening_balance: e.target.value })} placeholder="0" /></div>
            <div className="flex gap-3 pt-2">
              <button type="button" onClick={() => setShowNew(false)} className="flex-1 py-2.5 border border-slate-200 rounded-xl text-sm">{t('common.cancel')}</button>
              <button type="submit" disabled={saving} className="flex-1 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-semibold disabled:opacity-50">{saving ? '...' : t('common.create')}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
