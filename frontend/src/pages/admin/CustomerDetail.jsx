import { useLang } from '../../context/LangContext';
import { useState, useEffect, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import api from '../../api/axios'
import { Listbox, ListboxButton, ListboxOptions, ListboxOption } from '@headlessui/react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, ListOrdered, ChevronsUpDown, CheckIcon, X, RotateCcw } from 'lucide-react';
import PartialReturnModal from './PartialReturnModal';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { useBranches } from '../../hooks/useBranches';
import useCompanyFeatures from '../../hooks/useCompanyFeatures';
import { canAssignBranch, tBranch } from '../../components/customer/customerProfile';

const fmt = (v) => Number(v || 0).toLocaleString('uz-UZ')
// Ko'p valyuta: har bir valyuta alohida ("120 $ + 300 000 so'm"), so'm oxirida
const curLabel = (c) => (!c || c === 'UZS') ? "so'm" : c === 'USD' ? '$' : c
const curEntries = (m) => Object.entries(m || {}).filter(([, v]) => Math.abs(Number(v)) > 0.005)
  .sort(([a], [b]) => (a === 'UZS') - (b === 'UZS') || a.localeCompare(b))
const fmtMulti = (m, empty = "0 so'm") => {
  const e = curEntries(m)
  return e.length ? e.map(([c, v]) => `${fmt(v)} ${curLabel(c)}`).join(' + ') : empty
}
const sumInto = (acc, m) => {
  for (const [c, v] of Object.entries(m || {})) acc[c] = (acc[c] || 0) + Number(v || 0)
  return acc
}
// Mijozning barcha sotuvlari: server bir so'rovda ko'pi bilan 200 ta beradi, qolgan sahifalar parallel olinadi
const SALES_PAGE = 200
const fetchAllSales = async (customerId, params = {}) => {
  const page = (skip) => api.get('/sales/', { params: { ...params, customer_id: customerId, skip, limit: SALES_PAGE, with_total: true } }).then(r => r.data)
  const first = await page(0)
  const skips = []
  for (let skip = SALES_PAGE; skip < first.total; skip += SALES_PAGE) skips.push(skip)
  const rest = await Promise.all(skips.map(page))
  // Yuklash paytida yangi sotuv kirsa sahifalar suriladi: takror qatorlar id bo'yicha tushib qoladi
  return [...new Map([first, ...rest].flatMap(p => p.items).map(s => [s.id, s])).values()]
}
const fmtDate = (d) => d ? new Date(d).toLocaleString('uz-UZ', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'

const TIER_STYLES = {
  Gold: 'bg-amber-100 text-amber-700',
  Silver: 'bg-slate-200 text-slate-700',
  Bronze: 'bg-orange-100 text-orange-700',
  Standard: 'bg-slate-100 text-slate-500',
}

const STATUS_STYLES = {
  completed: 'bg-emerald-100 text-emerald-700',
  refunded: 'bg-red-100 text-red-700',
  partial_refund: 'bg-amber-100 text-amber-700',
  cancelled: 'bg-slate-100 text-slate-500',
}
const STATUS_LABEL_KEYS = {
  completed: 'sale.statusCompleted', refunded: 'sale.statusRefunded',
  partial_refund: 'sale.statusPartialRefund', cancelled: 'sale.statusCancelled',
}

const PAY_LABEL_KEYS = { cash: 'sale.payByCash', card: 'sale.payByCard', debt: 'common.debt', mixed: 'sale.payByMixed' }
const PAY_STYLES = {
  cash: 'bg-emerald-100 text-emerald-700',
  card: 'bg-blue-100 text-blue-700',
  debt: 'bg-red-100 text-red-700',
  mixed: 'bg-violet-100 text-violet-700',
}

const TAB_DEFS = [
  { id: 'umumiy', labelKey: 'customerDetail.tabGeneral' },
  { id: 'sotuvlar', labelKey: 'customerDetail.tabSales' },
  { id: 'qaytarishlar', labelKey: 'customerDetail.tabReturns' },
  { id: 'buyurtmalar', labelKey: 'order.title' },
  { id: 'operatsiyalar', labelKey: 'customerDetail.tabOperations' },
  { id: 'akt', labelKey: 'customerDetail.tabAktSverka' },
  { id: 'kirim_tolovlar', labelKey: 'customerDetail.tabIncomePayments' },
]

// CD.2: dorixona rejimida sotuv tafsiloti — qatorda seriya/muddat/birlik va retseptlar bloki.
// Modul o'chiq korxonada null qaytaradi (oddiy do'konda tafsilot avvalgidek).
const pharmaTf = (t, key, fallback) => { const v = t(key); return v === key ? fallback : v; };
const pharmaDay = (d) => (d ? new Date(d).toLocaleDateString('uz-UZ') : '—');

function PharmaItemMeta({ item }) {
  const { t } = useLang();
  const features = useCompanyFeatures();
  if (!features?.pharmacy || !item) return null;
  const batches = Array.isArray(item.batches) ? item.batches : [];
  const u = item.unit && typeof item.unit === 'object' ? item.unit : (item.unit_info || null);
  const unitName = u?.unit_name ?? item.unit_name;
  const unitQty = u?.unit_qty ?? item.unit_qty;
  if (!batches.length && !unitName) return null;
  return (
    <div className="mt-0.5 space-y-0.5 text-[11px] font-normal text-slate-500">
      {unitName && (
        <div>{pharmaTf(t, 'pharmaSale.unit', 'Birlik')}: {unitName}{unitQty != null ? ` × ${Number(unitQty)}` : ''}</div>
      )}
      {batches.map((b, i) => (
        <div key={b.batch_id ?? i}>
          {pharmaTf(t, 'pharmaSale.batch', 'Seriya')}: <span className="font-mono">{b.lot_number ?? b.batch?.lot_number ?? '—'}</span>
          {' · '}{pharmaTf(t, 'pharmaSale.expiry', 'Muddat')}: {pharmaDay(b.expiry_date ?? b.batch?.expiry_date)}
          {b.quantity != null ? ` · ${Number(b.quantity)}` : ''}
        </div>
      ))}
    </div>
  );
}

function PharmaPrescriptions({ sale }) {
  const { t } = useLang();
  const features = useCompanyFeatures();
  const list = Array.isArray(sale?.prescriptions) ? sale.prescriptions : [];
  if (!features?.pharmacy || !list.length) return null;
  const blank = (bt) => (bt ? pharmaTf(t, `pharmaSale.blank.${bt}`, bt) : '—');
  return (
    <div className="space-y-3">
      <h4 className="text-sm font-bold text-slate-800 uppercase tracking-wider">{pharmaTf(t, 'pharmaSale.prescriptions', 'Retseptlar')}</h4>
      <div className="border border-slate-100 rounded-xl overflow-x-auto shadow-xs">
        <table className="min-w-full divide-y divide-slate-100 text-sm">
          <thead className="bg-slate-50">
            <tr>
              {[['rxNumber', 'Retsept raqami'], ['rxDate', 'Sana'], ['rxDoctor', 'Shifokor'], ['rxClinic', 'Muassasa'], ['rxBlank', 'Blank turi'], ['rxReason', 'Retseptsiz sotish sababi']].map(([k, f]) => (
                <th key={k} className="px-3 py-2 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{pharmaTf(t, `pharmaSale.${k}`, f)}</th>
              ))}
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-slate-100 text-slate-700">
            {list.map((p, i) => (
              <tr key={p.id ?? i}>
                <td className="px-3 py-2 font-mono">{p.number || '—'}</td>
                <td className="px-3 py-2 whitespace-nowrap">{pharmaDay(p.issued_at)}</td>
                <td className="px-3 py-2">{p.doctor || '—'}</td>
                <td className="px-3 py-2">{p.clinic || '—'}</td>
                <td className="px-3 py-2">{blank(p.blank_type)}</td>
                <td className="px-3 py-2">{p.reason_without_rx || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function StatCard({ icon, label, value, sub, color = 'indigo' }) {
  const { t } = useLang();
  const colors = {
    indigo: 'bg-blue-50 text-blue-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    red: 'bg-red-50 text-red-500',
    amber: 'bg-amber-50 text-amber-600',
    violet: 'bg-violet-50 text-violet-600',
  }
  return (
    <div className="group relative bg-gradient-to-br from-slate-50/90 via-white to-slate-100/60 rounded-2xl border border-slate-200/60 shadow-[0_4px_20px_-4px_rgba(0,0,0,0.05)] p-2 sm:p-5 cursor-pointer flex items-center gap-4 overflow-hidden transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_12px_24px_-6px_rgba(0,0,0,0.08)] hover:border-slate-300/70">

      <div className="absolute inset-0 -translate-x-full group-hover:translate-x-full bg-gradient-to-r from-transparent via-white/50 to-transparent -skew-x-12 transition-transform duration-1000 ease-out pointer-events-none z-10" />

      <div className="absolute -inset-px bg-gradient-to-br from-white/40 via-transparent to-slate-200/20 rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none" />

      {/* Ikonka Konteyneri */}
      <div className={`w-13 h-13 rounded-xl flex items-center justify-center shrink-0 shadow-sm border border-black/5 transition-all duration-300 group-hover:scale-105 group-hover:shadow ${colors[color]}`}>
        {icon}
      </div>

      {/* Matnlar qismi */}
      <div className="min-w-0 z-10">
        <div className="text-[10px] sm:text-[11px] font-bold text-slate-400 uppercase tracking-widest">
          {label}
        </div>
        <div className="text-lg sm:text-2xl font-extrabold text-slate-800 sm:mt-0.5 tracking-tight truncate">
          {value}
        </div>
        {sub && (
          <div className="text-[11px] sm:text-xs text-slate-500 font-medium sm:mt-1 flex items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
            {sub}
          </div>
        )}
      </div>
    </div>
  )
}

export default function CustomerDetail() {
  const { t, lang } = useLang();
  const tb = (key) => tBranch(t, lang, key)
  const { user: authUser } = useAuth()
  const { customerId } = useParams()
  const navigate = useNavigate()
  const { branches } = useBranches()   // T3.8: yagona hook (kesh)
  const [branchSaving, setBranchSaving] = useState(false)

  const [tab, setTab] = useState('umumiy')
  const [stats, setStats] = useState(null)
  const [sales, setSales] = useState([])
  const [returns, setReturns] = useState([])
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadingTab, setLoadingTab] = useState(false)
  const [loadingSales, setLoadingSales] = useState(false)
  const [salesData, setSalesData] = useState([])
  const [currencies, setCurrencies] = useState([])
  const [income, setIncome] = useState([])

  const [debtSales, setDebtSales] = useState([]);
  const [returnModal, setReturnModal] = useState(false);
  const [warehouses, setWarehouses] = useState([]);
  const [wallets, setWallets] = useState([]);

  useEffect(() => {
    api.get(`/customers/${customerId}/stats`, { _suppressToast: true })
      .then(r => setStats(r.data))
      .catch(() => navigate('/admin/customers'))
      .finally(() => setLoading(false))

    // T3.8: mijoz bo'yicha filtr serverda (butun korxona ro'yxatini yuklab klientda filtrlash o'rniga)
    api.get('/finance/payments/income', { params: { customer_id: customerId }, _suppressToast: true })
      .then(r => setIncome(r.data.items))
      .catch(() => setIncome([]))
    api.get('/currencies', { _suppressToast: true }).then(r => setCurrencies(r.data)).catch(() => { })
    api.get('/inventory/warehouses', { _suppressToast: true }).then(r => setWarehouses(r.data)).catch(() => { })
    api.get('/finance/wallets', { _suppressToast: true }).then(r => setWallets(r.data)).catch(() => { })
  }, [customerId, navigate])

  // Mijoz filialini biriktirish/ajratish (admin/director/manager); bo'sh qiymat — ajratadi
  const assignBranch = async (value) => {
    setBranchSaving(true)
    try {
      await api.put(`/customers/${customerId}/assign-branch`, null, { params: value ? { branch_id: value } : {} })
      setStats(s => ({ ...s, branch_id: value ? Number(value) : null }))
      toast.success(tb('customer.branchSaved'))
    } catch (err) {
      toast.error(err.response?.data?.detail || tb('customer.branchError'))
    } finally {
      setBranchSaving(false)
    }
  }

  const loadSales = useCallback(async () => {
    setLoadingSales(true)
    try {
      const data = await fetchAllSales(customerId)
      setSalesData(data)
      setSales(data.filter(s => s.status !== 'refunded' && s.status !== 'cancelled'))
      setReturns(data.filter(s => s.status === 'refunded' || s.status === 'partial_refund'))
    } catch { /* xato xabarini axios ko'rsatadi */ } finally {
      setLoadingSales(false)
    }
  }, [customerId])

  const loadHistory = useCallback(async () => {
    setLoadingTab(true)
    try {
      const { data } = await api.get(`/customers/${customerId}/history`, { _suppressToast: true })
      setHistory(data)
    } finally {
      setLoadingTab(false)
    }
  }, [customerId])

  const reloadAll = useCallback(() => {
    api.get(`/customers/${customerId}/stats`, { _suppressToast: true }).then(r => setStats(r.data))
    loadSales()
    loadHistory()
  }, [customerId, loadSales, loadHistory])

  useEffect(() => {
    if (tab === 'sotuvlar' || tab === 'qaytarishlar' || tab === 'akt') loadSales()
    if (tab === 'operatsiyalar' || tab === 'akt') loadHistory()
  }, [tab, loadSales, loadHistory])

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (!stats) return null

  const dynamicBalance = (() => {
    if (stats.debt_balances && Object.keys(stats.debt_balances).length > 0) {
      let uzs = 0;
      Object.entries(stats.debt_balances).forEach(([curr, amt]) => {
        const rate = curr === 'UZS' ? 1 : (currencies.find(c => c.code === curr)?.rate || 1);
        uzs += (Number(amt) || 0) * rate;
      });
      return uzs;
    }
    return Number(stats.debt_balance || 0);
  })();

  const customerName = stats.name
  const initial = customerName?.charAt(0)?.toUpperCase()
  const avatarColors = ['bg-blue-100 text-blue-600', 'bg-emerald-100 text-emerald-600', 'bg-violet-100 text-violet-600', 'bg-blue-100 text-blue-600', 'bg-amber-100 text-amber-600']
  const avatarColor = avatarColors[(customerName?.charCodeAt(0) || 0) % avatarColors.length]

  return (
    <div className="space-y-6">
      {/* Back button + Header */}
      <div className="flex items-center sm:gap-4">
        <button
          onClick={() => navigate('/admin/customers')}
          className="mt-1 p-2 rounded-xl cursor-pointer hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <div className="flex items-center gap-4 flex-1">
          <div className={`w-10 h-10 sm:w-14 sm:h-14 rounded-lg sm:rounded-2xl flex items-center justify-center text-xl font-bold shrink-0 ${avatarColor}`}>
            {initial}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-md sm:text-2xl font-bold text-slate-800">{stats.name}</h1>
              <span className={`px-2 py-0.5 rounded-lg sm:rounded-full text-xs font-semibold ${TIER_STYLES[stats.tier]}`}>
                {stats.tier}
              </span>
            </div>
            <div className="flex items-center gap-3 mt-1 text-xs sm:text-sm text-slate-500">
              {stats.phone && (
                <span className="flex items-center gap-1">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
                  </svg>
                  {stats.phone}
                </span>
              )}
              <span className="flex items-center gap-1 whitespace-nowrap">
                {tb('customer.branch')}:{' '}
                {canAssignBranch(authUser?.role) ? (
                  <select
                    value={stats.branch_id ?? ''}
                    onChange={e => assignBranch(e.target.value)}
                    disabled={branchSaving}
                    title={tb('customer.assignBranch')}
                    aria-label={tb('customer.assignBranch')}
                    className="border border-slate-200 rounded-lg px-1.5 py-0.5 text-xs bg-white text-slate-700"
                  >
                    <option value="">{tb('customer.noBranch')}</option>
                    {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                ) : (
                  <span className="font-medium text-slate-700">
                    {branches.find(b => b.id === stats.branch_id)?.name || tb('customer.noBranch')}
                  </span>
                )}
              </span>
              <span className="flex items-center gap-1">
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
                </svg>
                {fmt(stats.loyalty_points)} ball
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        <div className="flex border-b overflow-x-auto overflow-y-hidden border-slate-100">
          {TAB_DEFS.map(tabDef => (
            <button
              key={tabDef.id}
              onClick={() => setTab(tabDef.id)}
              className={`px-2 md:px-5 py-3.5 text-[12px] sm:text-sm cursor-pointer font-semibold whitespace-nowrap transition-colors border-b-2 -mb-px
                ${tab === tabDef.id
                  ? 'border-blue-600 text-blue-600'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
                }`}
            >
              {t(tabDef.labelKey)}
            </button>
          ))}
        </div>

        <div className="p-2 sm:p-4 md:p-6">
          {/* UMUMIY TAB */}
          {tab === 'umumiy' && (
            <div className="space-y-6">
              <div className='flex gap-6 flex-col xl:flex-row'>
                <div className='w-full xl:w-max bg-linear-to-t py-4 sm:p-10 xl:p-0 mx-auto from-white  xl:via-white xl:to-white md:via-blue-00 md:to-blue-600 shadow-inner shadow-white rounded-3xl'>
                  {/* Virtual Card */}
                  {stats.card_number && (
                    <div className="bg-linear-to-tr mx-auto from-blue-900 via-blue-800 to-blue-600 rounded-3xl p-4 sm:p-6 md:p-8 text-white shadow-xl shadow-blue-900/20 relative overflow-hidden flex flex-col justify-between sm:h-[280px] w-max border-2 border-blue-500">
                      {/* Background decoration */}
                      <div className="absolute -right-10 -top-10 w-40 h-40 bg-white/10 rounded-full blur-2xl"></div>
                      <div className="absolute -left-10 -bottom-10 w-32 h-32 bg-blue-400/20 rounded-full blur-xl"></div>

                      <div className="relative z-10 flex justify-between items-start">
                        <div>
                          <div className="text-blue-200 text-[9px] sm:text-[11px] uppercase tracking-widest font-semibold sm:mb-1">{t('customerDetail.customerCard')}</div>
                          <div className="text-lg sm:text-xl font-bold drop-shadow-sm">{stats.name}</div>
                        </div>
                        <div className="bg-white/20 backdrop-blur-md border border-white/10 px-2 sm:px-3 py-1 sm:py-1.5 rounded-full text-xs sm:text-sm font-semibold flex items-center gap-1.5 shadow-sm">
                          <svg className="w-4 h-4 text-amber-300" fill="currentColor" viewBox="0 0 20 20">
                            <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                          </svg>
                          {stats.cashback_percent > 0 ? `${stats.cashback_percent}% ${t('customer.cashback')}` : t('customerDetail.standardCard')}
                        </div>
                      </div>

                      <div className="relative z-10 mt-4 sm:mt-8 space-y-2 sm:space-y-5">
                        <div className="text-[23px] sm:text-[30px] font-mono sm:tracking-[4px] text-white/90 drop-shadow-md">
                          {stats.card_number}
                        </div>
                        <div className="flex items-center justify-between border-t border-white/10 pt-4">
                          <div>
                            <div className="text-blue-200 text-[10px] uppercase font-bold tracking-wider mb-0.5">{t('customer.bonusBalance')}</div>
                            <div className="font-bold text-[14px] sm:text-lg text-emerald-300">{fmt(stats.bonus_balance)} <span className="text-xs font-medium opacity-80">{stats.debt_currency === 'USD' ? '$' : "so'm"}</span></div>
                          </div>
                          <div className="text-right">
                            <div className="text-blue-200 text-[10px] uppercase font-bold tracking-wider mb-0.5">{t('customer.totalSpent')}</div>
                            <div className="font-bold text-[14px] sm:text-base text-white">{fmt(stats.total_spent)} <span className="text-xs font-medium opacity-80">{stats.debt_currency === 'USD' ? '$' : "so'm"}</span></div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 flex-1 w-full gap-1 sm:gap-4">
                  <StatCard
                    color="indigo"
                    label={t('customerDetail.totalSales')}
                    value={`${fmt(stats.total_sales_count)} ${t('common.item')}`}
                    sub={stats.sales_by_currency ? fmtMulti(stats.sales_by_currency) : `${fmt(stats.total_sales_amount)} so'm`}
                    icon={<svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" /></svg>}
                  />
                  <StatCard
                    color="emerald"
                    label={t('customerDetail.paidLabel')}
                    value={stats.paid_by_currency ? fmtMulti(stats.paid_by_currency) : `${fmt(stats.total_paid_amount)} so'm`}
                    sub={`${fmt(stats.total_sales_count)} ${t('customerDetail.fromSalesCount')}`}
                    icon={<svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>}
                  />
                  <StatCard
                    color="red"
                    label={t('customer.debtBalance')}
                    value={curEntries(stats.debt_balances).length > 0 ? fmtMulti(stats.debt_balances) : `${fmt(dynamicBalance)} so'm`}
                    sub={
                      curEntries(stats.debt_balances).some(([c]) => c !== 'UZS') ? (
                        `≈ ${fmt(dynamicBalance)} so'm`
                      ) : (
                        stats.debt_limit > 0 ? `${t('customer.creditLimit')}: ${fmt(stats.debt_limit)} so'm` : t('customerDetail.limitNotSet')
                      )
                    }
                    icon={<svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>}
                  />
                  <StatCard
                    color="amber"
                    label={t('customerDetail.tabReturns')}
                    value={`${fmt(stats.total_returns_count)} ${t('common.item')}`}
                    sub={stats.returns_by_currency ? fmtMulti(stats.returns_by_currency) : `${fmt(stats.total_returns_amount)} so'm`}
                    icon={<svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" /></svg>}
                  />
                </div>
              </div>

              {/* Loyalty progress */}
              <div className="bg-slate-50 rounded-xl p-5">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-sm font-semibold text-slate-600">{t('customerDetail.loyaltyProgram')}</span>
                  <span className={`px-3 py-1 rounded-full text-xs font-semibold ${TIER_STYLES[stats.tier]}`}>{stats.tier}</span>
                </div>
                <div className="flex items-center gap-3">
                  {['Standard', 'Bronze', 'Silver', 'Gold'].map((tier, i) => (
                    <div key={tier} className="flex-1 text-center">
                      <div className={`h-2 rounded-full mb-1.5 ${['Standard', 'Bronze', 'Silver', 'Gold'].indexOf(stats.tier) >= i ? 'bg-blue-500' : 'bg-slate-200'}`} />
                      <span className="text-xs text-slate-400">{tier}</span>
                    </div>
                  ))}
                </div>
                <div className="text-xs text-slate-400 mt-2">
                  {stats.tier === 'Standard' && t('customerDetail.pointsNeededFor', { count: fmt(1000 - stats.loyalty_points), tier: 'Bronze' })}
                  {stats.tier === 'Bronze' && t('customerDetail.pointsNeededFor', { count: fmt(5000 - stats.loyalty_points), tier: 'Silver' })}
                  {stats.tier === 'Silver' && t('customerDetail.pointsNeededFor', { count: fmt(10000 - stats.loyalty_points), tier: 'Gold' })}
                  {stats.tier === 'Gold' && t('customerDetail.maxTierReached')}
                </div>
              </div>
            </div>
          )}

          {/* SOTUVLAR TAB */}
          {tab === 'sotuvlar' && (
            <SalesTable rows={sales} customerId={customerId} salesData={salesData} loading={loadingSales} onRefresh={reloadAll} />
          )}

          {/* QAYTARISHLAR TAB */}
          {tab === 'qaytarishlar' && (
            <div>
              <div className="flex justify-end mb-4">
                <button
                  onClick={() => setReturnModal(true)}
                  className="flex items-center gap-2 px-4 py-2 bg-red-500 hover:bg-red-600 text-white rounded-xl font-semibold text-sm shadow-sm transition-all active:scale-95"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" />
                  </svg>
                  {t('customerDetail.newReturn')}
                </button>
              </div>
              <ReturnsTable rows={returns} loading={loadingSales} />
              {returnModal && (
                <CustomerReturnModal
                  customerId={customerId}
                  warehouses={warehouses}
                  wallets={wallets}
                  onClose={() => setReturnModal(false)}
                  onSuccess={() => { setReturnModal(false); reloadAll(); }}
                />
              )}
            </div>
          )}

          {/* BUYURTMALAR TAB */}
          {tab === 'buyurtmalar' && (
            <CustomerOrders customerId={customerId} loading={loadingTab} />
          )}

          {/* OPERATSIYALAR TAB */}
          {tab === 'operatsiyalar' && (
            <OperationsTable rows={history} loading={loadingTab} />
          )}

          {/* AKT SVERKA TAB */}
          {tab === 'akt' && (
            <AktSverka stats={{ ...stats, debt_balance: dynamicBalance }} sales={sales} history={history} loading={loadingTab || loadingSales} onRefresh={reloadAll} />
          )}

          {tab === 'kirim_tolovlar' && (
            <KirimTolovlar stats={stats} income={income} loading={loadingTab} />
          )}
        </div>
      </div>
    </div>
  )
}
function SalesTable({ rows, customerId, salesData, loading, onRefresh, emptyText }) {
  const { t } = useLang();

  // 1. BARCHA HOOKLAR ENG TEPADA BO'LISHI SHART
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [selectedEmployee, setSelectedEmployee] = useState('all');
  const [credit, setCredit] = useState('');   // '' | 'sold' (qarzga sotilgan) | 'unpaid' (yopilmagan qarz)

  // salesData: mijozning barcha sotuvlari. Qarz filtri serverda (to'lanmagan qoldiq valyuta kursi bilan hisoblanadi)
  const [creditResult, setCreditResult] = useState(null);
  useEffect(() => {
    if (!credit) return undefined;
    let stale = false;
    fetchAllSales(customerId, { credit })
      .then(all => { if (!stale) setCreditResult({ credit, salesData, all }); })
      .catch(() => { /* xato xabarini axios ko'rsatadi */ });
    return () => { stale = true; };
  }, [credit, customerId, salesData]);
  // Natija faqat o'zi so'ralgan filtr va ro'yxat uchun yaroqli
  const found = credit && creditResult?.credit === credit && creditResult.salesData === salesData ? creditResult.all : null;
  const searching = !!credit && !found;

  const [openSaleDetailModal, setOpenSaleDetailModal] = useState(false);
  const [saleDetailData, setSaleDetailData] = useState(null);

  async function openSaleDetail(id) {
    try {
      const response = await api.get(`/sales/${id}`);
      setSaleDetailData(response.data);
      setOpenSaleDetailModal(true);
    } catch (error) {
      console.error(error);
    }
  }

  const [openPartialReturnModal, setOpenPartialReturnModal] = useState(false);

  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(() => Number(localStorage.getItem('sales_limit')) || 10);

  // Filtrlar o'zgarganda 1-sahifaga qaytish
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPage(1);
  }, [fromDate, toDate, selectedEmployee, credit, limit]);

  // 2. HOOKLARDAN KEYINGI ERTA QAYTISHLAR (Early returns)
  if (loading) return <LoadingSpinner />
  if (!rows.length) return <Empty text={emptyText || t('customerDetail.noSales')} />

  // 3. ASOSIY MANTIQ
  const filteredByEmployee = [];

  // Sana bo'yicha filtrlash
  const filtered_sales = (found || salesData).filter(i => {
    if (fromDate || toDate) {
      const itemDate = new Date(i.created_at);

      if (fromDate) {
        const from = new Date(fromDate);
        from.setHours(0, 0, 0, 0);
        if (itemDate < from) return false;
      }

      if (toDate) {
        const to = new Date(toDate);
        to.setHours(23, 59, 59, 999);
        if (itemDate > to) return false;
      }
    }
    return true;
  });

  // Xodimlarni yig'ish
  filtered_sales.forEach(item => {
    if (filteredByEmployee.includes(item.cashier_name)) return;
    filteredByEmployee.push(item.cashier_name);
  });

  // Xodim bo'yicha filtrlash
  const filteredByEmployeeSales = filtered_sales.filter(item => {
    if (selectedEmployee === 'all') return true;
    return item.cashier_name === selectedEmployee;
  });

  // Sahifalash (Pagination Logic)
  const totalRecords = filteredByEmployeeSales.length;
  const totalPages = Math.ceil(totalRecords / limit) || 1;
  const paginatedSales = filteredByEmployeeSales.slice((page - 1) * limit, page * limit);

  return (
    <div>
      <div className="flex justify-end mb-4 gap-1 flex-wrap xl:gap-3 sm:-mt-2">
        {/* Qarz filtri */}
        <div className="flex items-center border px-3 border-slate-200 rounded-md gap-2 bg-white">
          <label htmlFor="credit" className='text-sm xl:text-md text-slate-600'>{t('admin.dict.debt')}</label>
          <select
            id="credit"
            value={credit}
            onChange={(e) => setCredit(e.target.value)}
            className='cursor-pointer py-1.5 xl:py-2 border-l border-slate-200 pl-2 outline-none bg-transparent'
          >
            <option value="">{t('customerDetail.all')}</option>
            <option value="sold">{t('customerDetail.creditSold')}</option>
            <option value="unpaid">{t('customerDetail.creditUnpaid')}</option>
          </select>
        </div>

        {/* Xodim filtrlari */}
        <div className="flex items-center border px-3 border-slate-200 rounded-md gap-2 bg-white">
          <label htmlFor="employee" className='text-sm xl:text-md text-slate-600'>{t('admin.dict.employee')}</label>
          <select
            id="employee"
            value={selectedEmployee}
            onChange={(e) => setSelectedEmployee(e.target.value)}
            className='cursor-pointer py-1.5 xl:py-2 border-l border-slate-200 pl-2 outline-none bg-transparent'
          >
            <option value="all">{t('customerDetail.all')}</option>
            {filteredByEmployee.map(employee => (
              <option key={employee} className='' value={employee}>{employee}</option>
            ))}
          </select>
        </div>

        {/* Sana filtrlari */}
        <div className='flex gap-1 xl:gap-3 flex-wrap justify-end'>
          <div className='flex items-center border px-3 border-slate-200 rounded-md gap-2 bg-white'>
            <label htmlFor="from" className='text-sm xl:text-md text-slate-600'>{t('customerDetail.fromLabel')}</label>
            <input
              type="date"
              id='from'
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className='cursor-pointer text-sm xl:text-md py-1.5 xl:py-2 border-l border-slate-200 pl-2 outline-none bg-transparent'
            />
          </div>
          <div className='flex items-center border px-3 border-slate-200 rounded-md gap-2 bg-white'>
            <label htmlFor="to" className='text-sm xl:text-md text-slate-600'>{t('customerDetail.toLabel')}</label>
            <input
              type="date"
              id='to'
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className='cursor-pointer text-sm xl:text-md py-1.5 xl:py-2 border-l border-slate-200 pl-2 outline-none bg-transparent'
            />
          </div>
          {/* Filterni tozalash tugmasi */}
          {(fromDate || toDate) && (
            <button
              onClick={() => { setFromDate(''); setToDate(''); }}
              className="text-sm cursor-pointer text-red-500 hover:text-red-700 underline px-2"
            >
              {t('admin.dict.clear')}
            </button>
          )}
        </div>
      </div>

      {/* Table Konteyneri */}
      <div aria-busy={searching} className={`flex bg-white rounded-2xl flex-col h-full border border-slate-100 shadow-sm transition-opacity ${searching ? 'opacity-40 pointer-events-none' : ''}`}>
        <div className="w-full overflow-x-auto table-fixed scrollbar-thin scrollbar-thumb-slate-200 rounded-t-2xl overflow-hidden">
          <table className="min-w-[1200px] w-full text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100">
                <th className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('admin.dict.number')}</th>
                <th className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('admin.dict.employee')}</th>
                <th className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('sale.paymentType')}</th>
                <th className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('admin.dict.total')}</th>
                <th className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('customerDetail.paidLabel')}</th>
                <th className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('admin.dict.debt')}</th>
                <th className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('admin.dict.date')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {paginatedSales.length > 0 ? (
                paginatedSales.map(s => {
                  const debt = Number(s.total_amount) - Number(s.paid_amount)
                  
                  // Har bir valyuta uchun to'g'ri ko'rsatish
                  let debtStr = '—';
                  if (s.debt_amounts && Object.keys(s.debt_amounts).length > 0) {
                    const validDebts = Object.entries(s.debt_amounts).filter(([, v]) => Math.abs(v) > 0.001);
                    if (validDebts.length > 0) {
                      debtStr = validDebts.map(([k, v]) => `${fmt(v)} ${k === 'USD' ? '$' : k}`).join(', ');
                    }
                  } else if (debt > 0.01) {
                    debtStr = `${fmt(debt)} ${s.currency_code === 'USD' ? '$' : "so'm"}`;
                  }
                  
                  const curr = s.currency_code || s.currency || 'UZS';
                  const currSign = curr === 'USD' ? '$' : "so'm";
                  // valyutalar bo'yicha alohida (USD tovar $ da, so'mlik so'mda); qarz — hozirgi qoldiq
                  const cb = s.currency_breakdown;
                  if (cb) debtStr = curEntries(cb.debt).length ? fmtMulti(cb.debt) : '—';
                  return (
                    <tr key={s.id} onClick={() => openSaleDetail(s.id)} className="hover:bg-slate-50 transition-colors cursor-pointer">
                      <td className="px-4 py-4 font-mono text-xs text-slate-600">{s.number}</td>
                      <td className="px-4 py-4">
                        <code className="py-0.5 rounded-full text-xs">
                          {s.cashier_name}
                        </code>
                      </td>
                      <td className="px-4 py-4">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${PAY_STYLES[s.payment_type] || ''}`}>
                          {PAY_LABEL_KEYS[s.payment_type] ? t(PAY_LABEL_KEYS[s.payment_type]) : s.payment_type}
                        </span>
                        {/* payment_type faqat to'langan qism turini saqlaydi; qarzga berilgan qismi alohida belgi */}
                        {s.payment_type !== 'debt' && curEntries(s.debt_amounts).length > 0 && (
                          <span className={`ml-1 px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${PAY_STYLES.debt}`}>{t('common.debt')}: {fmtMulti(s.debt_amounts)}</span>
                        )}
                      </td>
                      <td className="px-4 py-4 text-left font-semibold text-slate-800">{cb ? fmtMulti(cb.sold) : `${fmt(s.total_amount)} ${currSign}`}</td>
                      <td className="px-4 py-4 text-left text-emerald-600 font-medium">{cb ? fmtMulti(cb.paid) : `${fmt(s.paid_amount)} ${currSign}`}</td>
                      <td className={`px-4 py-4 text-left font-medium ${debtStr !== '—' ? 'text-red-500' : 'text-slate-400'}`}>
                        {debtStr}
                      </td>
                      <td className="px-4 py-4 text-slate-500 whitespace-nowrap">{fmtDate(s.created_at)}</td>
                    </tr>
                  )
                })
              ) : (
                <tr>
                  <td colSpan="7" className="text-center py-16 text-slate-500">
                    <div className="flex flex-col items-center gap-2 text-slate-400">
                      <svg className="w-10 h-10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                      </svg>
                      <span className="text-sm">{t('customerDetail.noDataForStatus')}</span>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
            {/* Tfoot: Umumiy yig'indilar */}
            {filteredByEmployeeSales.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-slate-50/50">
                  <td colSpan={3} className="px-4 py-4 text-xs font-semibold text-slate-400 uppercase">{t('admin.dict.total')}</td>
                  {['sold', 'paid', 'debt'].map((k, i) => {
                    // jamilar valyutalar bo'yicha alohida; eski (breakdown'siz) qator so'mda qo'shiladi
                    const tot = filteredByEmployeeSales.reduce((acc, r) => r.currency_breakdown
                      ? sumInto(acc, r.currency_breakdown[k])
                      : sumInto(acc, { UZS: k === 'sold' ? Number(r.total_amount) : k === 'paid' ? Number(r.paid_amount)
                        : Math.max(0, Number(r.total_amount) - Number(r.paid_amount)) }), {})
                    return (
                      <td key={k} className={`px-4 py-4 text-left font-bold ${['text-slate-800', 'text-emerald-600', 'text-red-500'][i]}`}>
                        {curEntries(tot).length ? curEntries(tot).map(([c, v]) => <div key={c} className="whitespace-nowrap">{fmt(v)} {curLabel(c)}</div>) : "0 so'm"}
                      </td>
                    )
                  })}
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Sahifalash (Pagination) qismi */}
        {filteredByEmployeeSales.length > 0 && (
          <div className="px-6 py-3 border-t border-slate-100 flex items-center justify-between text-xs md:text-sm text-slate-500 bg-slate-50 rounded-b-2xl">
            <span>{t('admin.dict.total')} <strong className="text-slate-700">{totalRecords}</strong> {t('customerDetail.saleCountSuffix')}</span>

            <div className="flex items-center flex-nowrap gap-0 sm:gap-1">
              <button disabled={page === 1} onClick={() => setPage(1)}
                className={`rounded-lg ${page === 1 ? 'text-slate-300' : 'text-slate-700 hover:bg-white bg-slate-50 cursor-pointer'} transition-colors`}>
                <ChevronsLeft className='size-4 sm:size-5' />
              </button>
              <button disabled={page === 1} onClick={() => setPage(p => p - 1)}
                className={`rounded-lg ${page === 1 ? 'text-slate-300' : 'text-slate-700 hover:bg-white bg-slate-50 cursor-pointer'} transition-colors`}>
                <ChevronLeft className='size-4 sm:size-5' />
              </button>
              <span className="px-2 sm:px-3 text-[12px] xl:text-[14px] whitespace-nowrap font-semibold text-slate-700">{page} / {totalPages}</span>
              <button disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}
                className={`rounded-lg ${page >= totalPages ? 'text-slate-300' : 'text-slate-700 hover:bg-white bg-slate-50 cursor-pointer'} transition-colors`}>
                <ChevronRight className='size-4 sm:size-5' />
              </button>
              <button disabled={page === totalPages} onClick={() => setPage(totalPages)}
                className={`rounded-lg ${page === totalPages ? 'text-slate-300' : 'text-slate-700 hover:bg-white bg-slate-50 cursor-pointer'} transition-colors`}>
                <ChevronsRight className='size-4 sm:size-5' />
              </button>
            </div>

            <div className='flex gap-1 md:gap-3 text-right md:text-left items-center flex-col md:flex-row'>
              <div className="z-30 ml-auto md:ml-0">
                <Listbox
                  value={limit}
                  onChange={(val) => {
                    const v = Number(val);
                    localStorage.setItem('sales_limit', v);
                    setLimit(v);
                  }}
                >
                  <div className="relative min-w-[90px] sm:min-w-[120px]">
                    <ListboxButton className="w-full cursor-pointer flex items-center py-1 px-2 xl:px-3 xl:py-1.5 justify-between rounded-lg border border-slate-200 text-[13px] xl:text-[14px] bg-white text-slate-900 outline-none hover:border-blue-400 focus:border-blue-500 transition-colors shadow-sm text-left">
                      <span className="flex items-center gap-2">
                        <ListOrdered className="size-4 shrink-0 text-slate-400" />
                        <span>{limit} {t('common.item') || 'ta'}</span>
                      </span>
                      <ChevronsUpDown aria-hidden="true" className="size-4 text-gray-400" />
                    </ListboxButton>
                    <ListboxOptions
                      anchor="top end"
                      className="z-50 min-w-[120px] mb-1 overflow-auto rounded-xl bg-white border border-slate-200 p-1 shadow-2xl focus:outline-none [--anchor-gap:4px]"
                    >
                      {[5, 10, 20, 50, 100, 500].map((n) => (
                        <ListboxOption key={n} value={n} className="group flex cursor-pointer items-center gap-2 rounded-lg py-2 px-3 select-none data-[focus]:bg-blue-50">
                          <CheckIcon className="size-4 text-blue-600 group-not-data-[selected]:invisible" />
                          <div className="text-[13px] font-medium text-slate-700 group-data-[selected]:text-blue-700">{n} {t('common.item') || 'ta'}</div>
                        </ListboxOption>
                      ))}
                    </ListboxOptions>
                  </div>
                </Listbox>
              </div>
            </div>
          </div>
        )}
      </div>

      {openSaleDetailModal && (
        <div className="fixed inset-0 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm z-50 p-4 transition-opacity">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">

            {/* Header */}
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-white shrink-0">
              <div className="flex items-center gap-4">
                <h3 className="text-xl font-bold text-slate-800">{t('customerDetail.saleDetails')}</h3>
                {saleDetailData?.status !== 'refunded' && saleDetailData?.status !== 'cancelled' && (
                  <button
                    onClick={() => {
                      setOpenPartialReturnModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-red-50 text-red-600 hover:bg-red-100 rounded-lg transition-colors border border-red-100/50"
                  >
                    <RotateCcw size={14} />
                    {t('customerDetail.makeReturn')}
                  </button>
                )}
              </div>
              <button
                onClick={() => setOpenSaleDetailModal(false)}
                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors duration-150 cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="p-6 overflow-y-auto space-y-6">

              {/* Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* Umumiy Summa */}
                <div className="bg-slate-50/80 p-4 rounded-xl border border-slate-100">
                  <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">{t('customerDetail.totalAmount')}</p>
                  <p className="text-lg font-bold text-slate-900 mt-1">
                    {fmt(saleDetailData?.total_amount)} <span className="text-xs text-slate-500 font-normal">{saleDetailData?.currency_code || saleDetailData?.currency}</span>
                  </p>
                </div>

                {/* To'langan */}
                <div className="bg-emerald-50/50 p-4 rounded-xl border border-emerald-100/60">
                  <p className="text-xs font-medium text-emerald-600 uppercase tracking-wider">{t('customerDetail.paidLabel')}</p>
                  <p className="text-lg font-bold text-emerald-700 mt-1">
                    {fmt(saleDetailData?.paid_amount)} <span className="text-xs text-emerald-600 font-normal">{saleDetailData?.currency_code || saleDetailData?.currency}</span>
                  </p>
                </div>

                {/* Qarzga qolgan */}
                {(() => {
                  const remainDebt = Math.max(0, Number(saleDetailData?.total_amount || 0) - Number(saleDetailData?.paid_amount || 0));
                  return (
                    <div className={`p-4 rounded-xl border ${remainDebt > 0 ? 'bg-amber-50/50 border-amber-100/60' : 'bg-slate-50/80 border-slate-100'}`}>
                      <p className={`text-xs font-medium uppercase tracking-wider ${remainDebt > 0 ? 'text-amber-600' : 'text-slate-500'}`}>
                        {t('customerDetail.remainingDebt')}
                      </p>
                      <p className={`text-lg font-bold mt-1 ${remainDebt > 0 ? 'text-amber-700' : 'text-slate-700'}`}>
                        {fmt(remainDebt)} <span className="text-xs font-normal opacity-75">{saleDetailData?.currency_code || saleDetailData?.currency}</span>
                      </p>
                    </div>
                  );
                })()}
              </div>

              {/* Items Table */}
              <div className="space-y-3">
                <h4 className="text-sm font-bold text-slate-800 uppercase tracking-wider">{t('customerDetail.products')}</h4>
                <div className="border border-slate-100 rounded-xl overflow-hidden shadow-xs">
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-100">
                      <thead className="bg-slate-50">
                        <tr>
                          <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('customerDetail.product')}</th>
                          <th className="px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('common.quantity')}</th>
                          <th className="px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('common.price')}</th>
                          <th className="px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('admin.dict.total')}</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white divide-y divide-slate-100 text-sm text-slate-700">
                        {saleDetailData?.items?.map((item, index) => {
                          const itemCurrency = item.currency_code || saleDetailData?.currency_code || saleDetailData?.currency || 'UZS';
                          const currLabel = itemCurrency === 'USD' ? '$' : "so'm";
                          return (
                          <tr key={index} className="hover:bg-slate-50/60 transition-colors">
                            <td className="px-4 py-3 font-medium text-slate-900">{item.product_name}<PharmaItemMeta item={item} /></td>
                            <td className="px-4 py-3 text-right font-mono text-slate-600">{Number(item.quantity).toFixed(2).replace(/\.00$/, '')} {item.unit}</td>
                            <td className="px-4 py-3 text-right font-mono text-slate-600 whitespace-nowrap">{fmt(item.unit_price)} {currLabel}</td>
                            <td className="px-4 py-3 text-right font-semibold text-slate-900 whitespace-nowrap">{fmt(item.subtotal)} {currLabel}</td>
                          </tr>
                        )})}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
              <PharmaPrescriptions sale={saleDetailData} />
            </div>

            {/* Footer */}
            <div className="px-6 py-3 border-t border-slate-100 flex justify-end bg-slate-50/50 shrink-0">
              <button
                onClick={() => setOpenSaleDetailModal(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white text-sm font-semibold rounded-xl shadow-sm transition-colors cursor-pointer"
              >
                {t('common.close')}
              </button>
            </div>

          </div>
        </div>
      )}

      {openPartialReturnModal && (
        <PartialReturnModal
          sale={saleDetailData}
          onClose={() => setOpenPartialReturnModal(false)}
          onSuccess={() => {
            setOpenPartialReturnModal(false);
            setOpenSaleDetailModal(false);
            if (onRefresh) onRefresh();
          }}
        />
      )}
    </div>
  )
}
// ────────────────────────────────────────────────────────────
// Har bir operatsiya turi uchun rang va belgilar
// ────────────────────────────────────────────────────────────
const OP_ICON = {
  sale: (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
    </svg>
  ),
  payment: (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  ),
  debt_edit: (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
    </svg>
  ),
}
const OP_COLOR = {
  sale: 'bg-blue-100 text-blue-600',
  payment: 'bg-emerald-100 text-emerald-600',
  debt_edit: 'bg-amber-100 text-amber-600',
}
const OP_LABEL_KEYS = {
  sale: 'customerDetail.opSale',
  payment: 'customerDetail.opDebtPayment',
  debt_edit: 'customerDetail.opDebtEdit',
}

function OperationsTable({ rows, loading }) {
  const { t, lang } = useLang();
  const tb = (key) => tBranch(t, lang, key)
  if (loading) return <LoadingSpinner />
  if (!rows.length) return <Empty text={t('customerDetail.noOperations')} />

  const getCurrencyCode = (c) => {
    if (!c) return 'UZS'
    if (typeof c === 'object') return c.code || 'UZS'
    return c
  }

  return (
    <div className="space-y-2">
      {rows.map((r, i) => {
        const opType = r.op_type || r.type || 'sale'
        const currCode = getCurrencyCode(r.currency)
        const curr = currCode === 'USD' ? '$' : (currCode || "so'm")
        return (
          <div key={i} className="flex items-start gap-3 p-3 rounded-xl border border-slate-100 hover:bg-slate-50 transition-colors">
            {/* Ikon */}
            <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${OP_COLOR[opType] || 'bg-slate-100 text-slate-500'}`}>
              {OP_ICON[opType] || OP_ICON.sale}
            </div>

            {/* Matn */}
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-slate-700">
                {OP_LABEL_KEYS[opType] ? t(OP_LABEL_KEYS[opType]) : opType}
                {r.sale_number ? <span className="ml-1 text-xs text-slate-400">#{r.sale_number}</span> : null}
              </div>
              <div className="text-xs text-slate-400 mt-0.5">{fmtDate(r.date)}</div>
              {(r.cashier || r.warehouse_name || r.branch_name) && (
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {r.cashier ? <span>{tb('customer.cashier')}: {r.cashier}</span> : null}
                  {(r.warehouse_name || r.branch_name) ? (
                    <span className={r.cashier ? 'ml-2' : ''}>
                      {[r.warehouse_name, r.branch_name].filter(Boolean).join(' / ')}
                    </span>
                  ) : null}
                </div>
              )}
            </div>

            {/* Raqamlar */}
            <div className="text-right shrink-0">
              {opType === 'sale' && (
                <div className="text-sm font-bold text-blue-600">
                  {fmt(r.amount)} {curr}
                </div>
              )}
              {opType === 'payment' && (
                <div className="text-sm font-bold text-emerald-600">
                  +{fmt(r.amount)} {curr}
                </div>
              )}
              {opType === 'debt_edit' && (
                <div className="text-sm font-bold text-amber-600">
                  {fmt(r.amount)} {curr}
                </div>
              )}
              {opType === 'sale' && (
                <div className="flex gap-2 mt-0.5 justify-end">
                  <span className="text-[11px] text-emerald-600">{t('customerDetail.paidColon')} {fmt(r.paid)} {curr}</span>
                  {(r.debt > 0) && (
                    <span className="text-[11px] text-red-500">{t('common.debt')}: {fmt(r.debt)} {curr}</span>
                  )}
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function AktSverka({ stats, sales, loading, history, onRefresh }) {
  const { t } = useLang();
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [sortOrder, setSortOrder] = useState('desc')
  const [operationType, setOperationType] = useState('all')
  const [selectedCashier, setSelectedCashier] = useState('all')
  const [openSaleDetailModal, setOpenSaleDetailModal] = useState(false)
  const [saleDetailData, setSaleDetailData] = useState(null)
  const [openPartialReturnModal, setOpenPartialReturnModal] = useState(false)

  async function openSaleDetail(id) {
    try {
      const response = await api.get(`/sales/${id}`)
      setSaleDetailData(response.data)
      setOpenSaleDetailModal(true)
    } catch (error) {
      console.error(error)
    }
  }

  if (loading) return <LoadingSpinner />

  const fmtDate2 = (dateString) => {
    if (!dateString) return '—'
    const date = new Date(dateString)
    const p = (n) => String(n).padStart(2, '0')
    return `${p(date.getDate())}.${p(date.getMonth() + 1)}.${date.getFullYear()} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`
  }

  const mappedBalances = Object.entries(stats.debt_balances || {}).map(([currency, amount]) => ({ currency, amount }))

  // ── Birlashtirilgan timeline yasash ──────────────────────────────────────────
  // (1) Sotuvlar
  const saleEvents = sales.map(s => ({
    id: s.id,
    key: `sale-${s.id}`,
    date: s.created_at,
    label: t('customerDetail.opSale'),
    sublabel: s.payment_type ? (PAY_LABEL_KEYS[s.payment_type] ? t(PAY_LABEL_KEYS[s.payment_type]) : s.payment_type) : '',
    amount: Number(s.total_amount || 0),
    paid: (s.debt_amounts && Object.keys(s.debt_amounts).length > 0) ? Math.max(0, Number(s.total_amount || 0) - Object.values(s.debt_amounts).reduce((a, v) => a + Number(v || 0), 0)) : Number(s.paid_amount || 0),
    // Qarzga sotuv: to'lanmagan qism qarz bo'ladi
    debtChange: (s.debt_amounts && Object.keys(s.debt_amounts).length > 0) ? Object.values(s.debt_amounts).reduce((a, v) => a + Number(v || 0), 0) : Math.max(0, Number(s.total_amount || 0) - Number(s.paid_amount || 0)),
    cashier: s.cashier_name || '',
    currency: (s.debt_amounts && Object.keys(s.debt_amounts).length === 1) ? Object.keys(s.debt_amounts)[0] : (s.currency || 'UZS'),
    rowType: 'sale',
    saleNumber: s.number || '',
  }))

  // (2) Qarz to'lovlari (history ichidan payment turlar)
  const paymentEvents = (history || []).filter(h => h.op_type === 'payment' || h.type === 'payment').map(h => ({
    id: h.id || null,
    key: `pay-${h.date}`,
    date: h.date,
    label: t('customerDetail.opDebtPayment'),
    sublabel: h.payment_type || '',
    amount: Number(h.amount || 0),
    paid: Number(h.amount || 0),
    // To'lov qarzni kamaytiradi
    debtChange: -Number(h.amount || 0),
    cashier: h.cashier || '',
    currency: h.currency || 'UZS',
    rowType: 'payment',
    description: h.description || '',
  }))

  // (3) Qaytarishlar (history ichidan refund turlar)
  const refundEvents = (history || []).filter(h => h.op_type === 'refund' || h.type === 'refund').map(h => ({
    id: h.id || null,
    key: `refund-${h.id || h.date}`,
    date: h.date,
    label: t('customerDetail.opReturn'),
    sublabel: h.payment_type || '',
    amount: Number(h.amount || 0),
    paid: Number(h.paid || 0),
    // Qaytarish qarzni kamaytirishi mumkin (manfiy debtChange)
    debtChange: Number(h.debt || 0),
    cashier: h.cashier || '',
    currency: h.currency || 'UZS',
    rowType: 'refund',
    description: h.description || '',
  }))

  // (4) Qarz tahrirlari
  const editEvents = (history || []).filter(h => h.op_type === 'debt_edit' || h.type === 'debt_edit').map(h => ({
    id: h.id || null,
    key: `edit-${h.date}`,
    date: h.date,
    label: t('customerDetail.opDebtEdit'),
    sublabel: '',
    amount: Number(h.amount || 0),
    paid: 0,
    debtChange: Number(h.debt || 0),  // musbat: qarz ortdi, manfiy: qarz kamaydi
    cashier: h.cashier || '',
    currency: h.currency || 'UZS',
    rowType: 'debt_edit',
    description: h.description || '',
  }))

  // Eski tartib (eng eski birinchi)
  const allEvents = [...saleEvents, ...paymentEvents, ...refundEvents, ...editEvents]
    .sort((a, b) => new Date(a.date) - new Date(b.date))

  // Kassirlarni dinamik yig'ish (faqat mavjud kassirlar)
  const cashiers = Array.from(new Set(allEvents.map(e => e.cashier).filter(Boolean)))

  // ── Running balance hisoblash ─────────────────────────────────────────────
  // Joriy qarz allaqachon barcha operatsiyalarni o'z ichiga oladi.
  // Boshlang'ich qarz = joriy qarz − barcha operatsiyalar yig'indisi.
  // Har valyuta uchun alohida: so'm va dollar qarzlari bir-biriga qo'shilmaydi.
  const currentDebtByCur = {}
  mappedBalances.forEach(b => {
    const c = String(b.currency || 'UZS').toUpperCase()
    currentDebtByCur[c] = (currentDebtByCur[c] || 0) + Number(b.amount || 0)
  })
  const currentDebt = Object.values(currentDebtByCur).reduce((sum, v) => sum + v, 0)
  const evCur = (ev) => String(ev.currency || 'UZS').toUpperCase()
  const changeByCur = {}
  allEvents.forEach(ev => { changeByCur[evCur(ev)] = (changeByCur[evCur(ev)] || 0) + ev.debtChange })
  const runningByCur = {}
  Object.keys({ ...currentDebtByCur, ...changeByCur }).forEach(c => {
    runningByCur[c] = (currentDebtByCur[c] || 0) - (changeByCur[c] || 0)
  })

  const allEventsWithBalance = allEvents.reduce((acc, ev) => {
    const c = evCur(ev)
    const prevDebt = runningByCur[c]
    const finalDebt = prevDebt + ev.debtChange
    runningByCur[c] = finalDebt
    acc.push({ ...ev, prevDebt, finalDebt })
    return acc
  }, [])


  // Filtrlar
  const filteredRows = allEventsWithBalance.filter(ev => {
    // 1. Sana bo'yicha filter
    if (fromDate || toDate) {
      const itemDate = new Date(ev.date)
      if (fromDate) {
        const from = new Date(fromDate)
        from.setHours(0, 0, 0, 0)
        if (itemDate < from) return false
      }
      if (toDate) {
        const to = new Date(toDate)
        to.setHours(23, 59, 59, 999)
        if (itemDate > to) return false
      }
    }

    // 2. Operatsiya turi bo'yicha filter
    if (operationType !== 'all') {
      if (ev.rowType !== operationType) return false
    }

    // 3. Kassir bo'yicha filter
    if (selectedCashier !== 'all') {
      if (ev.cashier !== selectedCashier) return false
    }

    return true
  })

  // Tartib bo'yicha saralash
  const displayRows = [...filteredRows].sort((a, b) => {
    const dateA = new Date(a.date).getTime()
    const dateB = new Date(b.date).getTime()
    if (sortOrder === 'desc') {
      return dateB - dateA
    } else {
      return dateA - dateB
    }
  })

  const finalBalance = allEventsWithBalance.length > 0 ? allEventsWithBalance[allEventsWithBalance.length - 1].finalDebt : currentDebt
  const totalPaid = saleEvents.reduce((s, e) => s + e.paid, 0)
  const totalPayments = paymentEvents.reduce((s, e) => s + e.amount, 0)

  const rowBg = {
    sale: '',
    payment: 'bg-emerald-50',
    debt_edit: 'bg-amber-50',
    refund: 'bg-red-50',
  }
  const rowLabel = {
    sale: 'text-blue-700',
    payment: 'text-emerald-700',
    debt_edit: 'text-amber-700',
    refund: 'text-red-700',
  }

  return (
    <div className="space-y-3">
      {/* Sarlavha */}
      <div className='flex flex-wrap items-center gap-3'>
        <h3 className="text-sm font-semibold text-slate-700">{t('customerDetail.tabAktSverka')} — {stats.name}</h3>
        {mappedBalances.length > 0 && (
          <div className='text-sm border border-slate-200 px-3 py-1 rounded flex gap-3 font-medium text-slate-600'>
            {t('customer.debtBalance')}:
            {mappedBalances.map((item) => (
              <span key={item.currency}>
                <span className='text-red-600'>{fmt(item.amount)}</span>{' '}
                <span className='text-blue-500 text-xs'>{item.currency}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="flex gap-2 border-b flex-wrap border-slate-200 pb-3">
        <div className="border border-slate-200 flex items-center gap-2 px-3 min-w-50 rounded">
          <span className='text-slate-700'>{t('customerDetail.fromLabel')}:</span>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className='outline-0 border-l border-slate-200 pl-2 py-1'
          />
        </div>

        <div className="border border-slate-200 flex items-center gap-2 px-3 min-w-50 rounded">
          <span className='text-slate-700'>{t('customerDetail.toLabel')}:</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className='outline-0 border-l border-slate-200 pl-2 py-1'
          />
        </div>

        <div className="border border-slate-200 flex items-center gap-2 px-3 min-w-55 rounded">
          <span className='text-slate-700'>{t('customerDetail.orderLabel')}:</span>
          <select
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value)}
            className='outline-0 w-full cursor-pointer border-l border-slate-200 pl-2 py-1'
          >
            <option value="asc">{t('customerDetail.oldestFirst')}</option>
            <option value="desc">{t('customerDetail.newestFirst')}</option>
          </select>
        </div>

        <div className="border border-slate-200 flex items-center gap-2 px-3 min-w-60 rounded">
          <span className='text-slate-700'>{t('customerDetail.operationLabel')}:</span>
          <select
            value={operationType}
            onChange={(e) => setOperationType(e.target.value)}
            className='outline-0 w-full cursor-pointer border-l border-slate-200 pl-2 py-1'
          >
            <option value="all">{t('customerDetail.all')}</option>
            <option value="sale">{t('customerDetail.opSale')}</option>
            <option value="refund">{t('customerDetail.opReturn')}</option>
            <option value="payment">{t('customerDetail.opDebtPayment')}</option>
            <option value="debt_edit">{t('customerDetail.opDebtEdit')}</option>
          </select>
        </div>

        <div className="border border-slate-200 flex items-center gap-2 px-3 min-w-50 rounded">
          <span className='text-slate-700'>{t('admin.dict.cashier')}:</span>
          <select
            value={selectedCashier}
            onChange={(e) => setSelectedCashier(e.target.value)}
            className='outline-0 w-full cursor-pointer border-l border-slate-200 pl-2 py-1'
          >
            <option value="all">{t('customerDetail.all')}</option>
            {cashiers.map((cashierName) => (
              <option key={cashierName} value={cashierName}>{cashierName}</option>
            ))}
          </select>
        </div>

        <button
          onClick={() => {
            setFromDate('')
            setToDate('')
            setSortOrder('asc')
            setOperationType('all')
            setSelectedCashier('all')
          }}
          className='border ml-auto border-slate-200 text-slate-700 px-3 py-1 flex gap-1.5 items-center rounded cursor-pointer'
        >
          <RotateCcw size={18} />
          <span>{t('customerDetail.clearFilter')}</span>
        </button>
      </div>

      {/* Jadval */}
      {displayRows.length === 0 ? (
        <Empty text={t('customerDetail.noOperations')} />
      ) : (
        <div className='overflow-x-auto'>
          <table className='w-full min-w-[980px] text-sm'>
            <thead>
              <tr>
                {['#', t('customerDetail.operationLabel'), t('sale.paymentType'), t('customerDetail.prevDebt'), t('customerDetail.debtIncrease'), t('customerDetail.debtDecrease'), t('customerDetail.finalDebt'), t('customerDetail.paidLabel'), t('admin.dict.cashier'), t('admin.dict.date')].map((h, i) => (
                  <th key={i} className='font-semibold uppercase text-slate-700 p-2 border border-slate-200'>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className='divide-y divide-slate-100'>
              {displayRows.map((row, i) => {
                const curr = row.currency === 'USD' ? '$' : (row.currency || "so'm")
                const debtIncrease = row.debtChange > 0 ? row.debtChange : 0
                const debtDecrease = row.debtChange < 0 ? Math.abs(row.debtChange) : 0

                return (
                  <tr key={row.key} className={`text-center text-slate-700 ${rowBg[row.rowType] || ''} hover:bg-slate-100 transition-all cursor-pointer`} onClick={() => openSaleDetail(row.id)}>
                    <td className='p-2 border border-slate-200'>{i + 1}</td>
                    <td className={`p-2 border border-slate-200 font-medium ${rowLabel[row.rowType] || ''}`}>
                      {row.label}
                    </td>
                    <td className='p-2 border capitalize border-slate-200'>
                      {row.sublabel || '—'}
                    </td>
                    {/* Oldingi qarz */}
                    <td className='p-2 border border-slate-200'>
                      {fmt(row.prevDebt)} {curr}
                    </td>
                    {/* Qarzning oshishi (qizil) */}
                    <td className='p-2 border border-slate-200'>
                      {debtIncrease > 0
                        ? <span className=''>{fmt(debtIncrease)} {curr}</span>
                        : ""}
                    </td>
                    {/* Qarzning kamayishi (yashil) */}
                    <td className='p-2 border border-slate-200'>
                      {debtDecrease > 0
                        ? <span className=''>{fmt(debtDecrease)} {curr}</span>
                        : ""}
                    </td>
                    {/* Yakuniy qarz */}
                    <td className='p-2 border border-slate-200'>
                      <span>
                        {fmt(row.finalDebt)} {curr}
                      </span>
                    </td>
                    {/* To'langan */}
                    <td className='p-2 border border-slate-200'>
                      {row.paid > 0 ? `${fmt(row.paid)} ${curr}` : ""}
                    </td>
                    <td className='p-2 border border-slate-200 text-slate-500'>{row.cashier || ''}</td>
                    <td className='p-2 border border-slate-200 text-slate-500 whitespace-nowrap'>{fmtDate2(row.date)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* modal */}

      {openSaleDetailModal && (
        <div className="fixed inset-0 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm z-50 p-4 transition-opacity">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">

            {/* Header */}
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-white shrink-0">
              <div className="flex items-center gap-4">
                <h3 className="text-xl font-bold text-slate-800">{t('customerDetail.saleDetails')}</h3>
                {saleDetailData?.status !== 'refunded' && saleDetailData?.status !== 'cancelled' && (
                  <button
                    onClick={() => {
                      setOpenPartialReturnModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-red-50 text-red-600 hover:bg-red-100 rounded-lg transition-colors border border-red-100/50"
                  >
                    <RotateCcw size={14} />
                    {t('customerDetail.makeReturn')}
                  </button>
                )}
              </div>
              <button
                onClick={() => setOpenSaleDetailModal(false)}
                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors duration-150 cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="p-6 overflow-y-auto space-y-6">

              {/* Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* Umumiy Summa */}
                <div className="bg-slate-50/80 p-4 rounded-xl border border-slate-100">
                  <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">{t('customerDetail.totalAmount')}</p>
                  <p className="text-lg font-bold text-slate-900 mt-1">
                    {fmt(saleDetailData?.total_amount)} <span className="text-xs text-slate-500 font-normal">{saleDetailData?.currency}</span>
                  </p>
                </div>

                {/* To'langan */}
                <div className="bg-emerald-50/50 p-4 rounded-xl border border-emerald-100/60">
                  <p className="text-xs font-medium text-emerald-600 uppercase tracking-wider">{t('customerDetail.paidLabel')}</p>
                  <p className="text-lg font-bold text-emerald-700 mt-1">
                    {fmt(saleDetailData?.paid_amount)} <span className="text-xs text-emerald-600 font-normal">{saleDetailData?.currency}</span>
                  </p>
                </div>

                {/* Qarzga qolgan */}
                {(() => {
                  const remainDebt2 = Math.max(0, Number(saleDetailData?.total_amount || 0) - Number(saleDetailData?.paid_amount || 0));
                  return (
                    <div className={`p-4 rounded-xl border ${remainDebt2 > 0 ? 'bg-amber-50/50 border-amber-100/60' : 'bg-slate-50/80 border-slate-100'}`}>
                      <p className={`text-xs font-medium uppercase tracking-wider ${remainDebt2 > 0 ? 'text-amber-600' : 'text-slate-500'}`}>
                        {t('customerDetail.remainingDebt')}
                      </p>
                      <p className={`text-lg font-bold mt-1 ${remainDebt2 > 0 ? 'text-amber-700' : 'text-slate-700'}`}>
                        {fmt(remainDebt2)} <span className="text-xs font-normal opacity-75">{saleDetailData?.currency}</span>
                      </p>
                    </div>
                  );
                })()}
              </div>

              {/* Items Table */}
              <div className="space-y-3">
                <h4 className="text-sm font-bold text-slate-800 uppercase tracking-wider">{t('customerDetail.products')}</h4>
                <div className="border border-slate-100 rounded-xl overflow-hidden shadow-xs">
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-100">
                      <thead className="bg-slate-50">
                        <tr>
                          <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('customerDetail.product')}</th>
                          <th className="px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('common.quantity')}</th>
                          <th className="px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('common.price')}</th>
                          <th className="px-4 py-3 text-right text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('admin.dict.total')}</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white divide-y divide-slate-100 text-sm text-slate-700">
                        {saleDetailData?.items?.map((item, index) => (
                          <tr key={index} className="hover:bg-slate-50/60 transition-colors">
                            <td className="px-4 py-3 font-medium text-slate-900">{item.product_name}<PharmaItemMeta item={item} /></td>
                            <td className="px-4 py-3 text-right font-mono text-slate-600">{Number(item.quantity).toFixed(0)} {item.unit}</td>
                            <td className="px-4 py-3 text-right font-mono text-slate-600">{fmt(item.unit_price)}</td>
                            <td className="px-4 py-3 text-right font-semibold text-slate-900">{fmt(item.subtotal)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
              <PharmaPrescriptions sale={saleDetailData} />
            </div>

            {/* Footer */}
            <div className="px-6 py-3 border-t border-slate-100 flex justify-end bg-slate-50/50 shrink-0">
              <button
                onClick={() => setOpenSaleDetailModal(false)}
                className="bg-slate-900 text-white hover:bg-slate-800 px-5 py-2.5 rounded-xl font-medium text-sm transition-all duration-150 shadow-sm active:scale-98 cursor-pointer"
              >
                {t('common.close')}
              </button>
            </div>

          </div>
        </div>
      )}

      {openPartialReturnModal && (
        <PartialReturnModal
          sale={saleDetailData}
          onClose={() => setOpenPartialReturnModal(false)}
          onSuccess={() => {
            setOpenPartialReturnModal(false);
            setOpenSaleDetailModal(false);
            if (onRefresh) onRefresh();
          }}
        />
      )}
    </div>
  )
}

function KirimTolovlar({ stats, income, loading, openEdit, handleDelete }) {
  const { t } = useLang();
  // Pullarni chiroyli formatda chiqarish uchun yordamchi funksiya (Masalan: 1 250 000)
  const fmt = (num) => {
    return num ? Number(num).toLocaleString('uz-UZ') : '0';
  };

  // T3.8: ro'yxat serverda shu mijoz bo'yicha filtrlangan (GET /finance/payments/income?customer_id=)
  const correct_income = income && stats ? income : [];

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-100 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="min-w-full">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-100">
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500">#</th>
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500">{t('customerDetail.contragent')}</th>
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500">{t('customerDetail.typeLabel')}</th>
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500">{t('customer.payment')}</th>
              <th className="px-4 py-3 text-center text-xs font-semibold text-slate-500" colSpan="6">{t('customerDetail.paymentTypes')}</th>
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500">{t('customerDetail.incomeSource')}</th>
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500">{t('customerDetail.cashbox')}</th>
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500">{t('common.note')}</th>
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500">{t('admin.dict.date')}</th>
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500">{t('common.actions')}</th>
            </tr>
            <tr className="bg-slate-50 border-b border-slate-100">
              <th colSpan="4"></th>
              <th className="px-2 py-2 text-center text-[10px] font-semibold text-slate-500 border-x border-slate-200">{t('finance.cash')}</th>
              <th className="px-2 py-2 text-center text-[10px] font-semibold text-slate-500 border-x border-slate-200">UZCARD/HUMO</th>
              <th className="px-2 py-2 text-center text-[10px] font-semibold text-slate-500 border-x border-slate-200">{t('customerDetail.bankTransfer')}</th>
              <th className="px-2 py-2 text-center text-[10px] font-semibold text-slate-500 border-x border-slate-200">CLICK</th>
              <th className="px-2 py-2 text-center text-[10px] font-semibold text-slate-500 border-x border-slate-200">PAYME</th>
              <th className="px-2 py-2 text-center text-[10px] font-semibold text-slate-500 border-x border-slate-200">UZUM</th>
              <th colSpan="5"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {loading ? (
              <tr>
                <td colSpan="15" className="text-center py-8 text-slate-500">
                  {t('common.loading')}
                </td>
              </tr>
            ) : correct_income.length > 0 ? (
              correct_income.map((i, idx) => (
                <tr key={i.id || idx} className="hover:bg-slate-50 text-sm">
                  <td className="px-4 py-3 text-slate-500">{idx + 1}</td>
                  <td className="px-4 py-3 font-semibold text-blue-600">{i.contragent}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-1 rounded-md text-xs font-medium ${i.turi === 'Mijoz' ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'}`}>
                      {i.turi || t('admin.dict.customer')}
                    </span>
                  </td>
                  {/* Agar obyektingizda 'amount' o'rniga 'value' bo'lsa, i.value deb o'zgartiring */}
                  <td className="px-4 py-3 font-bold text-emerald-600 whitespace-nowrap">{fmt(i.amount || i.value)} {curLabel(i.currency_code)}</td>

                  {/* To'lov turlari bo'yicha filterlar */}
                  <td className="px-2 py-3 text-center border-x border-slate-50">{['cash', 'naqd'].includes(i.payment_type) ? `${fmt(i.amount || i.value)}${i.currency_code && i.currency_code !== 'UZS' ? ' ' + curLabel(i.currency_code) : ''}` : 0}</td>
                  <td className="px-2 py-3 text-center border-x border-slate-50">{['card', 'plastik', 'uzcard', 'humo'].includes(i.payment_type) ? `${fmt(i.amount || i.value)}${i.currency_code && i.currency_code !== 'UZS' ? ' ' + curLabel(i.currency_code) : ''}` : 0}</td>
                  <td className="px-2 py-3 text-center border-x border-slate-50">{['bank', 'bank_transfer'].includes(i.payment_type) ? `${fmt(i.amount || i.value)}${i.currency_code && i.currency_code !== 'UZS' ? ' ' + curLabel(i.currency_code) : ''}` : 0}</td>
                  <td className="px-2 py-3 text-center border-x border-slate-50">{i.payment_type === 'click' ? `${fmt(i.amount || i.value)}${i.currency_code && i.currency_code !== 'UZS' ? ' ' + curLabel(i.currency_code) : ''}` : 0}</td>
                  <td className="px-2 py-3 text-center border-x border-slate-50">{i.payment_type === 'payme' ? `${fmt(i.amount || i.value)}${i.currency_code && i.currency_code !== 'UZS' ? ' ' + curLabel(i.currency_code) : ''}` : 0}</td>
                  <td className="px-2 py-3 text-center border-x border-slate-50">{i.payment_type === 'uzum' ? `${fmt(i.amount || i.value)}${i.currency_code && i.currency_code !== 'UZS' ? ' ' + curLabel(i.currency_code) : ''}` : 0}</td>

                  <td className="px-4 py-3">
                    <span className="px-2 py-1 rounded-md text-xs bg-blue-50 text-blue-600 border border-blue-100">
                      {i.reference_type === 'customer_payment' ? t('customerDetail.debtClosing') : i.reference_type === 'sale' ? t('customerDetail.opSale') : t('customerDetail.supplierReturn')}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600 text-xs">{i.wallet || i.name || '—'}</td>
                  <td className="px-4 py-3 text-slate-500 text-xs">{i.description || '—'}</td>
                  <td className="px-4 py-3 text-slate-500 text-xs whitespace-nowrap">
                    {i.created_at ? new Date(i.created_at).toLocaleString('uz-UZ') : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      {i.reference_type !== 'sale' ? (
                        <>
                          <button
                            onClick={() => openEdit && openEdit(i)}
                            className="px-2 py-1 text-xs font-semibold bg-blue-50 text-blue-600 hover:bg-blue-100 rounded-lg transition-colors"
                          >
                            {t('common.edit')}
                          </button>
                          <button
                            onClick={() => handleDelete && handleDelete(i)}
                            className="px-2 py-1 text-xs font-semibold bg-red-50 text-red-500 hover:bg-red-100 rounded-lg transition-colors"
                          >
                            {t('common.delete')}
                          </button>
                        </>
                      ) : (
                        <span className="text-xs text-slate-400 italic">{t('customerDetail.fromSalesModule')}</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan="15" className="text-center py-8 text-slate-500">
                  {t('common.noData')}
                </td>
              </tr>
            )}
          </tbody>
          {/* Jami kirim valyutalar bo'yicha alohida */}
          {correct_income.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-slate-200 bg-slate-50/50">
                <td colSpan={3} className="px-4 py-3 text-xs font-semibold text-slate-400 uppercase">{t('admin.dict.total')}</td>
                <td className="px-4 py-3 font-bold text-emerald-600">
                  {curEntries(correct_income.reduce((acc, i) => sumInto(acc, { [i.currency_code || 'UZS']: Number(i.amount || i.value || 0) }), {}))
                    .map(([c, v]) => <div key={c} className="whitespace-nowrap">{fmt(v)} {curLabel(c)}</div>)}
                </td>
                <td colSpan={11} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// Qaytarishlar jadvali (CustomerDetail qaytarishlar tab)
// ────────────────────────────────────────────────────────────
function ReturnsTable({ rows, loading }) {
  const { t } = useLang();
  if (loading) return <LoadingSpinner />
  if (!rows.length) return (
    <div className="flex flex-col items-center justify-center h-48 text-slate-400 gap-2">
      <svg className="w-12 h-12 opacity-30" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" />
      </svg>
      <p className="text-sm">{t('customerDetail.noReturnsFromCustomer')}</p>
    </div>
  )

  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
      <div className="overflow-x-auto">
        <table className="min-w-[700px] w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-100">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase">{t('admin.dict.number')}</th>
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase">{t('sale.paymentType')}</th>
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase">{t('admin.dict.total')}</th>
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase">{t('customerDetail.returned')}</th>
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase">{t('admin.dict.date')}</th>
              <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase">{t('admin.dict.status')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {rows.map(s => (
              <tr key={s.id} className="hover:bg-slate-50 transition-colors">
                <td className="px-4 py-3 font-mono text-xs text-slate-600">{s.number}</td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${PAY_STYLES[s.payment_type] || 'bg-slate-100 text-slate-600'}`}>
                    {PAY_LABEL_KEYS[s.payment_type] ? t(PAY_LABEL_KEYS[s.payment_type]) : s.payment_type}
                  </span>
                </td>
                <td className="px-4 py-3 font-semibold text-slate-800">{s.currency_breakdown ? fmtMulti(s.currency_breakdown.sold) : `${fmt(s.total_amount)} so'm`}</td>
                <td className="px-4 py-3 text-emerald-600 font-medium">{s.currency_breakdown ? fmtMulti(s.currency_breakdown.paid) : `${fmt(s.paid_amount)} so'm`}</td>
                <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{fmtDate(s.created_at)}</td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${STATUS_STYLES[s.status] || ''}`}>
                    {STATUS_LABEL_KEYS[s.status] ? t(STATUS_LABEL_KEYS[s.status]) : s.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
          {/* Jamilar valyutalar bo'yicha alohida */}
          <tfoot>
            <tr className="border-t-2 border-slate-200 bg-slate-50/50">
              <td colSpan={2} className="px-4 py-3 text-xs font-semibold text-slate-400 uppercase">{t('admin.dict.total')}</td>
              {['sold', 'paid'].map((k, i) => {
                const tot = rows.reduce((acc, r) => sumInto(acc, r.currency_breakdown
                  ? r.currency_breakdown[k] : { UZS: Number(k === 'sold' ? r.total_amount : r.paid_amount) }), {})
                return (
                  <td key={k} className={`px-4 py-3 font-bold ${i ? 'text-emerald-600' : 'text-slate-800'}`}>
                    {curEntries(tot).length ? curEntries(tot).map(([c, v]) => <div key={c} className="whitespace-nowrap">{fmt(v)} {curLabel(c)}</div>) : "0 so'm"}
                  </td>
                )
              })}
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}

// ────────────────────────────────────────────────────────────
// Mijozdan qaytarish modali
// ────────────────────────────────────────────────────────────
function CustomerReturnModal({ customerId, warehouses, wallets, onClose, onSuccess }) {
  const { t } = useLang();
  const [products, setProducts] = useState([])
  const [prodSearch, setProdSearch] = useState('')
  const [selProd, setSelProd] = useState(null)
  const [qty, setQty] = useState('1')
  const [price, setPrice] = useState('')
  const [items, setItems] = useState([])
  const [warehouseId, setWarehouseId] = useState('')
  const [paymentType, setPaymentType] = useState('debt')
  const [walletId, setWalletId] = useState('')
  const [paidCash, setPaidCash] = useState('')
  const [paidCard, setPaidCard] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  // Mahsulotlarni yuklash
  useEffect(() => {
    api.get('/products/', { params: { limit: 5000 } })
      .then(r => setProducts(Array.isArray(r.data) ? r.data : (r.data.items || [])))
      .catch(() => { })
  }, [])

  const filtered = prodSearch.length >= 1
    ? products.filter(p =>
      p.name.toLowerCase().includes(prodSearch.toLowerCase()) ||
      (p.sku && p.sku.toLowerCase().includes(prodSearch.toLowerCase()))
    ).slice(0, 20)
    : []

  const selectProduct = (p) => {
    setSelProd(p)
    setPrice(p.sale_price ? String(p.sale_price) : '')
    setProdSearch('')
  }

  const addItem = () => {
    if (!selProd) { setErr(t('customerDetail.selectProduct')); return }
    if (!qty || Number(qty) <= 0) { setErr(t('customerDetail.enterQuantity')); return }
    if (!price || Number(price) < 0) { setErr(t('customerDetail.enterPrice')); return }
    setItems(prev => {
      const ex = prev.find(i => i.product_id === selProd.id && i.price === Number(price))
      if (ex) return prev.map(i => i.product_id === selProd.id && i.price === Number(price) ? { ...i, qty: i.qty + Number(qty) } : i)
      return [...prev, { product_id: selProd.id, name: selProd.name, unit: selProd.unit || 'dona', qty: Number(qty), price: Number(price) }]
    })
    setSelProd(null); setQty('1'); setPrice(''); setErr('')
  }

  const totalAmount = items.reduce((s, i) => s + i.qty * i.price, 0)

  const save = async () => {
    if (!items.length) { setErr(t('customerDetail.addProduct')); return }
    if (!warehouseId) { setErr(t('customerDetail.selectWarehouse')); return }
    if (paymentType !== 'debt' && !walletId) { setErr(t('customerDetail.selectCashbox')); return }

    let paidAmount = 0
    let pCash = 0
    let pCard = 0
    if (paymentType === 'cash') { paidAmount = totalAmount; pCash = totalAmount }
    else if (paymentType === 'card') { paidAmount = totalAmount; pCard = totalAmount }
    else if (paymentType === 'mixed') {
      pCash = Number(paidCash) || 0
      pCard = Number(paidCard) || 0
      paidAmount = pCash + pCard
      if (paidAmount > totalAmount) { setErr(t('customerDetail.returnedExceedsTotal')); return }
    }

    setSaving(true); setErr('')
    try {
      await api.post('/sales/return', {
        items: items.map(i => ({ product_id: i.product_id, quantity: i.qty, unit_price: i.price, discount: 0 })),
        payment_type: paymentType,
        paid_amount: paidAmount,
        paid_cash: pCash,
        paid_card: pCard,
        discount_amount: 0,
        customer_id: Number(customerId),
        warehouse_id: Number(warehouseId),
        wallet_id: walletId ? Number(walletId) : null,
        note: note,
      })
      onSuccess()
    } catch (e) {
      setErr(e.response?.data?.detail || t('auth.errGeneral'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-bold text-slate-800">{t('customerDetail.returnFromCustomer')}</h2>
            <p className="text-xs text-slate-400 mt-0.5">{t('customerDetail.returnModalHint')}</p>
          </div>
          <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-colors">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {/* Ombor tanlash */}
          <div>
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1.5">{t('customerDetail.warehouseRequired')}</label>
            <select value={warehouseId} onChange={e => setWarehouseId(e.target.value)}
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300 bg-white">
              <option value="">{t('customerDetail.selectWarehouseEllipsis')}</option>
              {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>

          {/* Mahsulot qidirish */}
          <div className="relative">
            <label className="block text-xs font-semibold text-slate-500 uppercase mb-1.5">{t('customerDetail.searchProduct')}</label>
            <input
              type="text"
              value={prodSearch}
              onChange={e => setProdSearch(e.target.value)}
              placeholder={t('customerDetail.searchByNameOrSku')}
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300"
            />
            {filtered.length > 0 && (
              <div className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                {filtered.map(p => (
                  <button key={p.id} onClick={() => selectProduct(p)}
                    className="w-full text-left px-4 py-2.5 text-sm hover:bg-blue-50 flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-800">{p.name}</span>
                    <span className="text-xs text-slate-400 shrink-0">{fmt(p.sale_price)} so'm</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {selProd && (
            <div className="bg-blue-50 border border-blue-100 rounded-xl p-3 flex items-end gap-3">
              <div className="flex-1">
                <div className="text-sm font-semibold text-slate-700">{selProd.name}</div>
                <div className="text-xs text-slate-400 mt-0.5">{t('customerDetail.currentStock')}: {fmt(selProd.stock_quantity || 0)} {selProd.unit || t('customerDetail.pieceUnit')}</div>
              </div>
              <div className="flex gap-2 items-end">
                <div>
                  <label className="text-xs text-slate-500 block mb-1">{t('common.quantity')}</label>
                  <input type="number" min="0.001" step="any" value={qty} onChange={e => setQty(e.target.value)}
                    className="w-20 border border-slate-200 rounded-lg px-2 py-1.5 text-sm text-center focus:outline-none focus:ring-2 focus:ring-blue-300" />
                </div>
                <div>
                  <label className="text-xs text-slate-500 block mb-1">{t('customerDetail.priceInSom')}</label>
                  <input type="number" min="0" step="any" value={price} onChange={e => setPrice(e.target.value)}
                    className="w-32 border border-slate-200 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300" />
                </div>
                <button onClick={addItem}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-lg transition-colors">
                  {t('customerDetail.addShort')}
                </button>
              </div>
            </div>
          )}

          {/* Items jadvali */}
          {items.length > 0 && (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left text-xs text-slate-500">{t('customerDetail.product')}</th>
                    <th className="px-3 py-2 text-center text-xs text-slate-500">{t('customerDetail.countLabel')}</th>
                    <th className="px-3 py-2 text-right text-xs text-slate-500">{t('common.price')}</th>
                    <th className="px-3 py-2 text-right text-xs text-slate-500">{t('admin.dict.total')}</th>
                    <th className="w-8"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((it, i) => (
                    <tr key={i}>
                      <td className="px-3 py-2 font-medium">{it.name}</td>
                      <td className="px-3 py-2 text-center">{it.qty} {it.unit}</td>
                      <td className="px-3 py-2 text-right">{fmt(it.price)}</td>
                      <td className="px-3 py-2 text-right font-bold text-blue-700">{fmt(it.qty * it.price)}</td>
                      <td className="px-2 py-2">
                        <button onClick={() => setItems(p => p.filter((_, idx) => idx !== i))}
                          className="text-slate-300 hover:text-red-500 transition-colors">✕</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50">
                  <tr>
                    <td colSpan={3} className="px-3 py-2 text-xs text-slate-500 font-semibold">{t('customerDetail.totalReturning')}:</td>
                    <td className="px-3 py-2 text-right font-bold text-blue-700">{fmt(totalAmount)} so'm</td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {/* Qaytarish turi */}
          {items.length > 0 && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1.5">{t('customerDetail.returnType')}</label>
                <select value={paymentType} onChange={e => setPaymentType(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300 bg-white">
                  <option value="debt">{t('customerDetail.deductFromDebt')}</option>
                  <option value="cash">{t('customerDetail.returnCash')}</option>
                  <option value="card">{t('customerDetail.returnToCard')}</option>
                  <option value="mixed">{t('customerDetail.returnMixed')}</option>
                </select>
              </div>

              {paymentType === 'mixed' && (
                <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{t('sale.payByCash')}</label>
                    <input type="number" min="0" value={paidCash} onChange={e => setPaidCash(e.target.value)}
                      className="w-full border border-slate-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300" placeholder="0" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{t('sale.payByCard')}</label>
                    <input type="number" min="0" value={paidCard} onChange={e => setPaidCard(e.target.value)}
                      className="w-full border border-slate-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300" placeholder="0" />
                  </div>
                </div>
              )}

              {paymentType !== 'debt' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase mb-1.5">{t('customerDetail.walletOutflowRequired')}</label>
                  <select value={walletId} onChange={e => setWalletId(e.target.value)}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300 bg-white">
                    <option value="">{t('customerDetail.selectCashboxEllipsis')}</option>
                    {wallets.map(w => <option key={w.id} value={w.id}>{w.name}{w.balance !== undefined ? ` (${fmt(w.balance)} so'm)` : ''}</option>)}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase mb-1.5">{t('common.note')} ({t('common.optional')})</label>
                <input type="text" value={note} onChange={e => setNote(e.target.value)}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300"
                  placeholder={t('customerDetail.returnReasonPlaceholder')} />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 rounded-b-2xl flex items-center justify-between">
          <div>
            {err && <span className="text-red-500 text-sm font-medium">{err}</span>}
          </div>
          <div className="flex gap-3">
            <button onClick={onClose}
              className="px-4 py-2 text-sm font-semibold text-slate-600 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors">
              {t('admin.dict.cancel')}
            </button>
            <button onClick={save} disabled={saving || !items.length}
              className="px-5 py-2 bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white text-sm font-bold rounded-xl transition-all active:scale-95 flex items-center gap-2">
              {saving ? (
                <><span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin inline-block" /> {t('customerDetail.saving')}</>
              ) : (
                <>
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" />
                  </svg>
                  {t('customerDetail.saveReturn')}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function LoadingSpinner() {
  const { t } = useLang();
  return (
    <div className="flex items-center justify-center h-32">
      <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
    </div>
  )
}

function Empty({ text }) {
  const { t } = useLang();
  return (
    <div className="flex flex-col items-center justify-center h-32 text-slate-400">
      <svg className="w-10 h-10 mb-2 opacity-40" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
      </svg>
      <p className="text-sm">{text}</p>
    </div>
  )
}

function CustomerOrders({ customerId, loading }) {
  const { t } = useLang();
  const [orders, setOrders] = useState([])
  const [ordersLoading, setOrdersLoading] = useState(false)

  useEffect(() => {
    if (customerId) loadOrders()
  }, [customerId])

  const loadOrders = async () => {
    setOrdersLoading(true)
    try {
      // Mijoz bo'yicha filtr serverda (T1.15); GET /orders sahifalangan (max 200 guruh)
      const { data } = await api.get('/orders', { params: { customer_id: customerId, limit: 200 } })
      setOrders(Array.isArray(data) ? data : [])
    } catch (err) {
      console.error(err)
    } finally {
      setOrdersLoading(false)
    }
  }

  if (ordersLoading || loading) return <LoadingSpinner />
  if (!orders.length) return <Empty text={t('order.notFound')} />

  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead className="bg-slate-50 border-b border-slate-200">
          <tr>
            <th className="px-4 py-3 text-left text-sm font-semibold text-slate-700">{t('order.table.products')}</th>
            <th className="px-4 py-3 text-left text-sm font-semibold text-slate-700">{t('admin.dict.total')}</th>
            <th className="px-4 py-3 text-left text-sm font-semibold text-slate-700">{t('order.table.status')}</th>
            <th className="px-4 py-3 text-left text-sm font-semibold text-slate-700">{t('order.table.time')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {orders.map(group => (
            <tr key={group.group_id} className="hover:bg-slate-50 transition-colors">
              <td className="px-4 py-3 text-sm">
                {group.items.length === 1
                  ? <span>{group.items[0].product_name} <span className="text-slate-400">× {fmt(group.items[0].quantity)}</span></span>
                  : <span className="text-slate-700">{group.items.map(i => `${i.product_name} ×${fmt(i.quantity)}`).join(', ')}</span>}
              </td>
              <td className="px-4 py-3 text-sm font-semibold">{fmt(group.total_amount)} so'm</td>
              <td className="px-4 py-3 text-sm">
                <span className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-medium ${
                  group.status === 'pending' ? 'bg-yellow-100 text-yellow-700' :
                  group.status === 'confirmed' ? 'bg-blue-100 text-blue-700' :
                  group.status === 'delivered' ? 'bg-green-100 text-green-700' :
                  'bg-slate-100 text-slate-700'
                }`}>
                  {group.status === 'pending' ? `⏳ ${t('order.status.pending')}` :
                   group.status === 'confirmed' ? `✅ ${t('order.status.confirmed')}` :
                   group.status === 'delivered' ? `🚚 ${t('order.status.delivered')}` :
                   group.status}
                </span>
              </td>
              <td className="px-4 py-3 text-sm text-slate-500">{fmtDate(group.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}