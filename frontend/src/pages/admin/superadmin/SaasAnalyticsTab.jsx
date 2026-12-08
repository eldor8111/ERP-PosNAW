import { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../../../api/axios';
import toast from 'react-hot-toast';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import {
  TrendingUp,
  TrendingDown,
  Calendar,
  Download,
  RefreshCw,
  CreditCard,
  Wallet,
  Users,
  Package,
  AlertCircle,
  RotateCcw,
  Search,
  ChevronRight,
  Layers,
  X,
  FlaskConical,
  BarChart3,
} from 'lucide-react';

const LOG_TYPE_META = {
  subscription: { label: 'Obuna to\'lovi', badge: 'bg-blue-50 text-blue-700 border-blue-200', color: '#2563eb' },
  ai_subscription: { label: 'E-Code AI obuna', badge: 'bg-violet-50 text-violet-700 border-violet-200', color: '#7c3aed' },
  top_up: { label: 'Balans to\'ldirish', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200', color: '#10b981' },
  trial: { label: 'Sinov muddati', badge: 'bg-sky-50 text-sky-700 border-sky-200', color: '#0284c7' },
  refund: { label: 'Qaytarish', badge: 'bg-rose-50 text-rose-700 border-rose-200', color: '#e11d48' },
};

const fmtCompactMoney = (val) => {
  const num = Number(val || 0);
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)} mlrd`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(1)} mln`;
  if (abs >= 1e3) return `${sign}${Math.round(abs / 1e3).toLocaleString('uz-UZ')} ming`;
  return `${Math.round(num).toLocaleString('uz-UZ')}`;
};

const fmtDateTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16);
  return `${d.toLocaleDateString('uz-UZ')} ${d.toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' })}`;
};

export default function SaasAnalyticsTab({
  overview,
  companies = [],
  onOpenCompany,
  fmtMoney,
}) {
  const [months, setMonths] = useState(12); // 3 | 6 | 12 | 0 (all-time)
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [tariffId, setTariffId] = useState('');
  const [logType, setLogType] = useState('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [includeTest, setIncludeTest] = useState(false);
  const [showTopupLine, setShowTopupLine] = useState(true);
  const [detailPanel, setDetailPanel] = useState('months'); // 'months' | 'companies' | 'transactions'
  const [drillMonthLabel, setDrillMonthLabel] = useState('');

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const fetchAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const params = {
        months,
        include_test: includeTest,
      };
      if (dateFrom) params.date_from = dateFrom;
      if (dateTo) params.date_to = dateTo;
      if (tariffId) params.tariff_id = Number(tariffId);
      if (logType && logType !== 'all') params.log_type = logType;
      if (debouncedSearch) params.search = debouncedSearch;

      const res = await api.get('/super-admin/saas-analytics', { params });
      setData(res.data);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'SaaS tahlil ma\'lumotlarini yuklashda xatolik');
    } finally {
      setLoading(false);
    }
  }, [months, dateFrom, dateTo, tariffId, logType, debouncedSearch, includeTest]);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  const handleSelectMonthsPreset = (m) => {
    setDateFrom('');
    setDateTo('');
    setDrillMonthLabel('');
    setMonths(m);
  };

  const handleDrillMonth = (row) => {
    if (!row?.date_from || !row?.date_to) return;
    setDateFrom(row.date_from);
    setDateTo(row.date_to);
    setDrillMonthLabel(row.month);
    setDetailPanel('transactions');
  };

  const handleResetFilters = () => {
    setMonths(12);
    setDateFrom('');
    setDateTo('');
    setTariffId('');
    setLogType('all');
    setSearch('');
    setDebouncedSearch('');
    setIncludeTest(false);
    setDrillMonthLabel('');
  };

  const hasActiveFilters = Boolean(dateFrom || dateTo || tariffId || logType !== 'all' || debouncedSearch || includeTest || months !== 12);

  const summary = data?.period_summary || {};
  const monthlySeries = data?.monthly_series || [];
  const tariffBreakdown = data?.tariff_breakdown || [];
  const typeBreakdown = data?.payment_type_breakdown || [];
  const topCompanies = data?.top_companies || [];
  const recentTx = data?.recent_transactions || [];

  const atRiskList = useMemo(
    () =>
      companies
        .filter((c) => (includeTest || !c.is_test) && (c.subscription_status === 'expiring_soon' || c.subscription_status === 'expired'))
        .sort((a, b) => (a.days_left ?? -999) - (b.days_left ?? -999)),
    [companies, includeTest]
  );

  const exportAnalyticsCSV = () => {
    if (!monthlySeries.length && !recentTx.length) {
      toast.error('Eksport uchun ma\'lumot topilmadi');
      return;
    }
    const rows = [
      ['OYLIK SAAS HISOBOTI', `${data?.filters?.date_from || ''} .. ${data?.filters?.date_to || ''}`],
      ['Oy', 'Obuna tushumi (so\'m)', 'E-Code AI (so\'m)', 'Jami SaaS tushum (so\'m)', 'Balans to\'ldirish (so\'m)', 'To\'lovchi korxona', 'Operatsiyalar'],
      ...monthlySeries.map((m) => [
        m.month,
        m.subscription_revenue,
        m.ai_revenue,
        m.earned_revenue,
        m.topup_revenue,
        m.paying_companies,
        m.tx_count,
      ]),
      [],
      ['OPERATSIYALAR JURNALI'],
      ['Sana', 'Korxona', 'Kod', 'Tarif', 'Turi', 'Summa (so\'m)', 'Izoh'],
      ...recentTx.map((tx) => [
        fmtDateTime(tx.created_at),
        `"${(tx.company_name || '').replace(/"/g, '""')}"`,
        tx.company_code || '',
        `"${(tx.tariff_name || '').replace(/"/g, '""')}"`,
        LOG_TYPE_META[tx.log_type]?.label || tx.log_type,
        tx.amount,
        `"${(tx.note || '').replace(/"/g, '""')}"`,
      ]),
    ];
    const csv = '\uFEFF' + rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `E-Code_SaaS_Tahlil_${data?.filters?.date_from || 'all'}_${data?.filters?.date_to || 'now'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* ── CHUQUROQ FILTR PANELI ── */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Quick month presets */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1 inline-flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-blue-500" />
              Davr:
            </span>
            {[
              { value: 3, label: '3 oy' },
              { value: 6, label: '6 oy' },
              { value: 12, label: '12 oy' },
              { value: 0, label: 'Barcha oylar' },
            ].map((p) => {
              const active = !dateFrom && !dateTo && months === p.value;
              return (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => handleSelectMonthsPreset(p.value)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${
                    active
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
            {data?.available_range?.earliest_date && (
              <span className="text-[11px] text-slate-400 font-medium ml-1 hidden sm:inline">
                Baza: {data.available_range.earliest_date} → {data.available_range.latest_date}
              </span>
            )}
          </div>

          {/* Right controls: Test toggle + Refresh + Export */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setIncludeTest((v) => !v)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all inline-flex items-center gap-1.5 ${
                includeTest
                  ? 'bg-purple-50 text-purple-700 border-purple-200'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5" />
              {includeTest ? 'Test hisoblar yoqilgan' : 'Faqat real mijozlar'}
            </button>

            <button
              type="button"
              onClick={fetchAnalytics}
              disabled={loading}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 inline-flex items-center gap-1.5 transition-all"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-blue-600' : ''}`} />
              Yangilash
            </button>

            <button
              type="button"
              onClick={exportAnalyticsCSV}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1.5 transition-all"
            >
              <Download className="w-3.5 h-3.5" />
              Excel (CSV)
            </button>
          </div>
        </div>

        {/* Custom dates, Tariff, Log Type, Search */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Dan sana</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => { setDateFrom(e.target.value); setDrillMonthLabel(''); }}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-400"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Gacha sana</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => { setDateTo(e.target.value); setDrillMonthLabel(''); }}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-400"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Tarif bo'yicha</label>
            <select
              value={tariffId}
              onChange={(e) => setTariffId(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-400"
            >
              <option value="">Barcha tariflar</option>
              {(data?.tariffs || overview?.tariff_stats || []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({fmtMoney(t.price)} s)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">To'lov turi</label>
            <select
              value={logType}
              onChange={(e) => setLogType(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-400"
            >
              <option value="all">Barcha operatsiyalar</option>
              <option value="subscription">Obuna to'lovlari</option>
              <option value="ai_subscription">E-Code AI obuna</option>
              <option value="top_up">Balans to'ldirish (Payme/Uzum/Admin)</option>
              <option value="trial">Sinov muddati</option>
              <option value="refund">Qaytarish (Refund)</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Korxona / izoh</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Nom, kod yoki telefon..."
                className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-7 py-1.5 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-400"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Active filter / drill-down chip bar */}
        {(hasActiveFilters || drillMonthLabel) && (
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap text-xs">
              <span className="text-slate-500 font-semibold">
                Tanlangan oraliq: <strong className="text-slate-800">{data?.filters?.date_from} → {data?.filters?.date_to}</strong> ({monthlySeries.length} oy)
              </span>
              {drillMonthLabel && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-bold text-[11px]">
                  Oy tanlandi: {drillMonthLabel}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 border border-rose-200/70 transition-all"
            >
              <RotateCcw className="w-3 h-3" />
              Filtrlarni tozalash
            </button>
          </div>
        )}
      </div>

      {/* ── 5 CHUQUR KPI KARTALAR ── */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {/* 1: Davr SaaS tushumi */}
        <div className="col-span-2 lg:col-span-1 bg-gradient-to-br from-blue-600 to-indigo-700 text-white rounded-3xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-blue-100 mb-1.5">
            <span>Davr SaaS Tushumi</span>
            <CreditCard className="w-4 h-4 text-blue-200" />
          </div>
          <div className="text-xl font-black leading-tight truncate" title={`${fmtMoney(summary.total_earned_revenue)} so'm`}>
            {fmtMoney(summary.total_earned_revenue)} <span className="text-xs font-semibold text-blue-200">so'm</span>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
            <span className="text-blue-100 truncate">
              Obuna: {fmtCompactMoney(summary.subscription_revenue)} · AI: {fmtCompactMoney(summary.ai_revenue)}
            </span>
            {summary.delta_pct != null && (
              <span className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md font-black shrink-0 ${
                summary.delta_pct >= 0 ? 'bg-emerald-400/20 text-emerald-100' : 'bg-rose-400/20 text-rose-100'
              }`}>
                {summary.delta_pct >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                {summary.delta_pct > 0 ? '+' : ''}{summary.delta_pct}%
              </span>
            )}
          </div>
        </div>

        {/* 2: Balans to'ldirishlar */}
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 shadow-xs">
          <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-emerald-700 mb-1.5">
            <span>Balans to'ldirish</span>
            <Wallet className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-lg sm:text-xl font-black text-slate-900 leading-tight truncate" title={`${fmtMoney(summary.topup_revenue)} so'm`}>
            {fmtMoney(summary.topup_revenue)} <span className="text-xs font-semibold text-slate-400">s</span>
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500 font-medium truncate">
            Payme, Uzum va Admin kirim
          </div>
        </div>

        {/* 3: Active MRR / ARR */}
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 shadow-xs">
          <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-indigo-700 mb-1.5">
            <span>Kutilayotgan MRR</span>
            <TrendingUp className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="text-lg sm:text-xl font-black text-slate-900 leading-tight truncate">
            {fmtMoney(summary.active_mrr)} <span className="text-xs font-semibold text-slate-400">s</span>
          </div>
          <div className="mt-1.5 text-[11px] text-indigo-600 font-semibold truncate">
            ARR: {fmtCompactMoney(summary.arr)} so'm
          </div>
        </div>

        {/* 4: Paying companies & ARPU */}
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 shadow-xs">
          <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-violet-700 mb-1.5">
            <span>To'lovchi & ARPU</span>
            <Users className="w-4 h-4 text-violet-600" />
          </div>
          <div className="text-lg sm:text-xl font-black text-slate-900 leading-tight">
            {summary.paying_companies ?? 0} <span className="text-xs font-semibold text-slate-400">korxona</span>
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500 font-semibold truncate">
            O'rtacha (ARPU): {fmtMoney(summary.arpu)} s
          </div>
        </div>

        {/* 5: Operatsiyalar */}
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 shadow-xs">
          <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1.5">
            <span>Tranzaksiyalar</span>
            <Layers className="w-4 h-4 text-slate-500" />
          </div>
          <div className="text-lg sm:text-xl font-black text-slate-900 leading-tight">
            {summary.transactions_count ?? 0} <span className="text-xs font-semibold text-slate-400">ta</span>
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500 font-medium truncate">
            {summary.refund_amount > 0 ? `Qaytarish: ${fmtMoney(summary.refund_amount)} s` : `Sof hisob davri`}
          </div>
        </div>
      </div>

      {/* ── ROW 1: INTERACTIVE RECHARTS GRAFIK & TARIFLAR TAQSIMOTI ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Monthly SaaS Revenue Chart (2 col) */}
        <div className="lg:col-span-2 bg-white rounded-3xl border border-slate-200/80 shadow-xs p-4 sm:p-5 flex flex-col justify-between">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-black text-slate-800 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-blue-600" />
                Oylik SaaS Tushumlari Dinamikasi ({monthlySeries.length} oy)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Har bir oy ustiga bosing — o'sha oy tranzaksiyalarini chuqur ko'rish uchun
              </p>
            </div>
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showTopupLine}
                onChange={(e) => setShowTopupLine(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              Balans to'ldirish chizig'i
            </label>
          </div>

          {loading ? (
            <div className="h-72 flex items-center justify-center">
              <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
            </div>
          ) : monthlySeries.length === 0 ? (
            <div className="h-72 flex items-center justify-center text-sm text-slate-400">
              Tanlangan filtr bo'yicha ma'lumot topilmadi
            </div>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={monthlySeries}
                  margin={{ top: 10, right: 10, left: 0, bottom: 5 }}
                  onClick={(state) => {
                    const payload = state?.activePayload?.[0]?.payload;
                    if (payload) handleDrillMonth(payload);
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis
                    dataKey="month"
                    tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }}
                    axisLine={{ stroke: '#e2e8f0' }}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v) => fmtCompactMoney(v)}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                    width={64}
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (!active || !payload?.length) return null;
                      const row = payload[0]?.payload;
                      return (
                        <div className="bg-slate-900 text-white rounded-2xl p-3 shadow-xl text-xs space-y-1.5 border border-slate-700 min-w-[210px]">
                          <div className="font-black text-sm border-b border-slate-700 pb-1 flex items-center justify-between">
                            <span>{label}</span>
                            <span className="text-[10px] font-semibold text-slate-400">{row.paying_companies} korxona</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-blue-300">Obuna tushumi:</span>
                            <span className="font-bold font-mono">{fmtMoney(row.subscription_revenue)} s</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-violet-300">E-Code AI:</span>
                            <span className="font-bold font-mono">{fmtMoney(row.ai_revenue)} s</span>
                          </div>
                          <div className="flex justify-between gap-4 border-t border-slate-700 pt-1">
                            <span className="text-white font-bold">Jami SaaS:</span>
                            <span className="font-black font-mono text-amber-300">{fmtMoney(row.earned_revenue)} s</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-emerald-300">Balans to'ldirish:</span>
                            <span className="font-bold font-mono">{fmtMoney(row.topup_revenue)} s</span>
                          </div>
                          <div className="text-[10px] text-slate-400 pt-0.5">
                            {row.tx_count} ta operatsiya · Bosib ichini oching
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                  <Bar
                    dataKey="subscription_revenue"
                    name="Obuna tushumi"
                    stackId="saas"
                    fill="#3b82f6"
                    radius={[0, 0, 0, 0]}
                    maxBarSize={42}
                    className="cursor-pointer"
                  />
                  <Bar
                    dataKey="ai_revenue"
                    name="E-Code AI"
                    stackId="saas"
                    fill="#8b5cf6"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={42}
                    className="cursor-pointer"
                  />
                  {showTopupLine && (
                    <Line
                      type="monotone"
                      dataKey="topup_revenue"
                      name="Balans to'ldirish"
                      stroke="#10b981"
                      strokeWidth={2.5}
                      dot={{ r: 3, fill: '#10b981' }}
                      activeDot={{ r: 5 }}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Tariflar Taqsimoti & To'lov turlari (1 col) */}
        <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div>
            <h3 className="text-sm font-black text-slate-800">Tariflar Taqsimoti</h3>
            <p className="text-xs text-slate-400 mt-0.5 mb-3">
              Tarif ustiga bosib filtrlash mumkin (faol · sinov · muddati o'tgan)
            </p>
            <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
              {tariffBreakdown.map((t) => {
                const isSelected = String(tariffId) === String(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTariffId(isSelected ? '' : String(t.id))}
                    className={`w-full text-left p-2.5 rounded-2xl border transition-all ${
                      isSelected
                        ? 'bg-blue-50/70 border-blue-300 shadow-2xs'
                        : 'bg-slate-50/60 border-slate-100 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-bold text-slate-800">
                        {t.name}{' '}
                        <span className="text-[11px] font-normal text-slate-400">({fmtMoney(t.price)} s)</span>
                      </span>
                      <span className="font-black text-slate-900">
                        {t.total_companies} ta <span className="text-slate-400 font-semibold">({t.share_pct}%)</span>
                      </span>
                    </div>
                    <div className="h-1.5 bg-slate-200/80 rounded-full overflow-hidden mb-1.5">
                      <div
                        className="h-full bg-gradient-to-r from-blue-500 to-indigo-600 rounded-full"
                        style={{ width: `${Math.min(100, t.share_pct)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-semibold text-slate-500">
                      <span>
                        <span className="text-emerald-600">{t.active_paid} faol</span> ·{' '}
                        <span className="text-sky-600">{t.trial} sinov</span> ·{' '}
                        <span className="text-rose-500">{t.expired} tugagan</span>
                      </span>
                      <span className="font-mono text-slate-700 font-bold">
                        {fmtCompactMoney(t.period_collected)} s
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="text-[11px] font-black uppercase tracking-wider text-slate-400">To'lov turlari kesimida</div>
            <div className="space-y-1.5">
              {typeBreakdown.length === 0 ? (
                <div className="text-xs text-slate-400">Operatsiya yo'q</div>
              ) : (
                typeBreakdown.map((pt) => {
                  const meta = LOG_TYPE_META[pt.log_type] || { label: pt.log_type, badge: 'bg-slate-100 text-slate-700 border-slate-200' };
                  return (
                    <div key={pt.log_type} className="flex items-center justify-between text-xs">
                      <span className={`px-2 py-0.5 rounded-lg border text-[11px] font-bold ${meta.badge}`}>
                        {meta.label} ({pt.count})
                      </span>
                      <span className="font-mono font-bold text-slate-800">{fmtMoney(pt.total_amount)} s</span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── ROW 2: CHUQUR HISOBOTLAR SWITCHER (OYLAR / KORXONALAR / TRANZAKSIYALAR) ── */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl w-full sm:w-fit overflow-x-auto">
            {[
              { id: 'months', label: `Oylar kesimi (${monthlySeries.length})` },
              { id: 'companies', label: `Top korxonalar (${topCompanies.length})` },
              { id: 'transactions', label: `Tranzaksiyalar (${recentTx.length})` },
            ].map((tabItem) => (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => setDetailPanel(tabItem.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-all ${
                  detailPanel === tabItem.id ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tabItem.label}
              </button>
            ))}
          </div>

          <div className="text-xs text-slate-400 font-medium">
            {detailPanel === 'months' && 'Har bir oy bo\'yicha aniq tushumlar va operatsiyalar'}
            {detailPanel === 'companies' && 'Eng ko\'p SaaS to\'lov va balans to\'ldirgan korxonalar'}
            {detailPanel === 'transactions' && 'Filtrlangan balans va obuna operatsiyalari (oxirgi 150 ta)'}
          </div>
        </div>

        {/* PANEL A: OYLAR KESIMIDA BATAFSIL */}
        {detailPanel === 'months' && (
          <>
            {/* Mobile cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {[...monthlySeries].reverse().map((m) => (
                <div
                  key={m.month_key}
                  onClick={() => handleDrillMonth(m)}
                  className="p-4 hover:bg-blue-50/30 active:bg-blue-50 cursor-pointer space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-black text-slate-800 text-sm">{m.month}</span>
                    <span className="font-mono font-black text-blue-700 text-sm">
                      {fmtMoney(m.earned_revenue)} s
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600">
                    <div>Obuna: <strong className="text-slate-800">{fmtMoney(m.subscription_revenue)} s</strong></div>
                    <div>AI: <strong className="text-violet-700">{fmtMoney(m.ai_revenue)} s</strong></div>
                    <div>To'ldirish: <strong className="text-emerald-700">{fmtMoney(m.topup_revenue)} s</strong></div>
                    <div>{m.paying_companies} korxona · {m.tx_count} ta op.</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-xs">
                <thead>
                  <tr className="bg-slate-50/80 text-slate-500 text-[10px] font-black uppercase tracking-wider text-left">
                    <th className="px-4 py-3">Oy</th>
                    <th className="px-4 py-3 text-right">Obuna tushumi</th>
                    <th className="px-4 py-3 text-right">E-Code AI</th>
                    <th className="px-4 py-3 text-right">Jami SaaS Tushum</th>
                    <th className="px-4 py-3 text-right">Balans to'ldirish</th>
                    <th className="px-4 py-3 text-center">To'lovchi korxona</th>
                    <th className="px-4 py-3 text-center">Operatsiyalar</th>
                    <th className="px-4 py-3 text-right">Tahlil</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {[...monthlySeries].reverse().map((m) => (
                    <tr
                      key={m.month_key}
                      onClick={() => handleDrillMonth(m)}
                      className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3 font-bold text-slate-800">{m.month}</td>
                      <td className="px-4 py-3 text-right font-mono text-slate-700">{fmtMoney(m.subscription_revenue)} s</td>
                      <td className="px-4 py-3 text-right font-mono text-violet-700">{fmtMoney(m.ai_revenue)} s</td>
                      <td className="px-4 py-3 text-right font-mono font-black text-blue-700">{fmtMoney(m.earned_revenue)} s</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700">{fmtMoney(m.topup_revenue)} s</td>
                      <td className="px-4 py-3 text-center font-bold text-slate-700">{m.paying_companies} ta</td>
                      <td className="px-4 py-3 text-center text-slate-500">{m.tx_count} ta</td>
                      <td className="px-4 py-3 text-right">
                        <span className="inline-flex items-center gap-1 text-blue-600 font-bold text-[11px]">
                          Ko'rish <ChevronRight className="w-3.5 h-3.5" />
                        </span>
                      </td>
                    </tr>
                  ))}
                  {monthlySeries.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400">Ma'lumot topilmadi</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* PANEL B: TOP TO'LOVCHI KORXONALAR */}
        {detailPanel === 'companies' && (
          <>
            <div className="md:hidden divide-y divide-slate-100">
              {topCompanies.map((c, idx) => (
                <div
                  key={c.id}
                  onClick={() => onOpenCompany?.(c, 'branches')}
                  className="p-4 hover:bg-slate-50 cursor-pointer space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-slate-900 text-sm truncate">
                      {idx + 1}. {c.name}
                    </div>
                    <span className="font-mono font-black text-blue-700 text-xs shrink-0">
                      {fmtMoney(c.earned_amount)} s
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>{c.code} · {c.tariff_name}</span>
                    <span>To'ldirdi: {fmtMoney(c.topup_amount)} s</span>
                  </div>
                </div>
              ))}
              {topCompanies.length === 0 && (
                <div className="p-8 text-center text-slate-400 text-xs">Tanlangan davrda to'lovchi korxonalar yo'q</div>
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-xs">
                <thead>
                  <tr className="bg-slate-50/80 text-slate-500 text-[10px] font-black uppercase tracking-wider text-left">
                    <th className="px-4 py-3">#</th>
                    <th className="px-4 py-3">Korxona</th>
                    <th className="px-4 py-3">Tarif</th>
                    <th className="px-4 py-3 text-right">SaaS to'lov (Obuna + AI)</th>
                    <th className="px-4 py-3 text-right">Balans to'ldirish</th>
                    <th className="px-4 py-3 text-right">Joriy balans</th>
                    <th className="px-4 py-3 text-center">Operatsiya</th>
                    <th className="px-4 py-3 text-right">Oxirgi amal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {topCompanies.map((c, idx) => (
                    <tr
                      key={c.id}
                      onClick={() => onOpenCompany?.(c, 'branches')}
                      className="hover:bg-blue-50/40 cursor-pointer"
                    >
                      <td className="px-4 py-3 text-slate-400 font-mono">{idx + 1}</td>
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-800">{c.name}</div>
                        <div className="text-[10px] font-mono text-blue-600">{c.code}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 font-bold text-[11px]">
                          {c.tariff_name}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-black text-blue-700">{fmtMoney(c.earned_amount)} s</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700">{fmtMoney(c.topup_amount)} s</td>
                      <td className="px-4 py-3 text-right font-mono text-slate-600">{fmtMoney(c.balance)} s</td>
                      <td className="px-4 py-3 text-center font-semibold text-slate-600">{c.tx_count} ta</td>
                      <td className="px-4 py-3 text-right text-slate-500">{fmtDateTime(c.last_paid_at)}</td>
                    </tr>
                  ))}
                  {topCompanies.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400">To'lovchi korxonalar topilmadi</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* PANEL C: TRANZAKSIYALAR JURNALI */}
        {detailPanel === 'transactions' && (
          <>
            <div className="md:hidden divide-y divide-slate-100">
              {recentTx.map((tx) => {
                const meta = LOG_TYPE_META[tx.log_type] || { label: tx.log_type, badge: 'bg-slate-100 text-slate-700 border-slate-200' };
                return (
                  <div key={tx.id} className="p-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-800 text-sm truncate">{tx.company_name}</span>
                      <span className={`font-mono font-black text-xs shrink-0 ${tx.amount >= 0 ? 'text-emerald-700' : 'text-blue-700'}`}>
                        {tx.amount > 0 ? '+' : ''}{fmtMoney(tx.amount)} s
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className={`px-2 py-0.5 rounded-md border font-bold ${meta.badge}`}>{meta.label}</span>
                      <span className="text-slate-400">{fmtDateTime(tx.created_at)}</span>
                    </div>
                    {tx.note && <div className="text-[11px] text-slate-500">{tx.note}</div>}
                  </div>
                );
              })}
              {recentTx.length === 0 && (
                <div className="p-8 text-center text-slate-400 text-xs">Operatsiyalar topilmadi</div>
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-xs">
                <thead>
                  <tr className="bg-slate-50/80 text-slate-500 text-[10px] font-black uppercase tracking-wider text-left">
                    <th className="px-4 py-3">Sana va vaqt</th>
                    <th className="px-4 py-3">Korxona</th>
                    <th className="px-4 py-3">Tarif</th>
                    <th className="px-4 py-3">Turi</th>
                    <th className="px-4 py-3 text-right">Summa</th>
                    <th className="px-4 py-3">Izoh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {recentTx.map((tx) => {
                    const meta = LOG_TYPE_META[tx.log_type] || { label: tx.log_type, badge: 'bg-slate-100 text-slate-700 border-slate-200' };
                    return (
                      <tr key={tx.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{fmtDateTime(tx.created_at)}</td>
                        <td className="px-4 py-2.5">
                          <span className="font-bold text-slate-800">{tx.company_name}</span>{' '}
                          <span className="text-[10px] font-mono text-blue-600">{tx.company_code}</span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{tx.tariff_name}</td>
                        <td className="px-4 py-2.5">
                          <span className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${meta.badge}`}>
                            {meta.label}
                          </span>
                        </td>
                        <td className={`px-4 py-2.5 text-right font-mono font-bold whitespace-nowrap ${
                          tx.amount >= 0 ? 'text-emerald-700' : 'text-blue-700'
                        }`}>
                          {tx.amount > 0 ? '+' : ''}{fmtMoney(tx.amount)} s
                        </td>
                        <td className="px-4 py-2.5 text-slate-500 max-w-xs truncate" title={tx.note}>{tx.note || '—'}</td>
                      </tr>
                    );
                  })}
                  {recentTx.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">Operatsiyalar topilmadi</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* ── ROW 3: PULLIK PAKETLAR & XAVF GURUHIDAGI KORXONALAR ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs p-5">
          <h3 className="text-sm font-black text-slate-800">Qo'shimcha Modullar</h3>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">Pullik paketlar faolligi</p>
          <div className="space-y-3">
            {overview?.package_stats?.map((p) => (
              <div key={p.code} className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-100">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-indigo-600 shadow-2xs">
                    <Package className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-800">{p.name}</div>
                    <div className="text-[10px] text-slate-400">{fmtMoney(p.price)} s/oy</div>
                  </div>
                </div>
                <span className="text-sm font-black text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-xl border border-indigo-100">
                  {p.count} ta
                </span>
              </div>
            ))}
            {(!overview?.package_stats || overview.package_stats.length === 0) && (
              <div className="py-8 text-center text-slate-400 text-xs">Paketlar topilmadi</div>
            )}
          </div>
        </div>

        {/* At-Risk Companies (Mobile Cards + Desktop Table) */}
        <div className="lg:col-span-2 bg-white rounded-3xl border border-slate-200/80 shadow-xs p-5">
          <div className="flex items-center justify-between mb-3 gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-800">Xavf Guruhidagi Korxonalar</h3>
              <p className="text-xs text-slate-400 mt-0.5">Obunasi 7 kun ichida tugaydigan yoki muddati o'tganlar</p>
            </div>
            <span className="px-2.5 py-1 rounded-xl bg-rose-50 text-rose-700 font-bold text-xs border border-rose-200 shrink-0">
              {atRiskList.length} ta
            </span>
          </div>

          {atRiskList.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-xs">
              Hozirda xavf guruhidagi korxonalar yo'q. Barcha obunalar faol!
            </div>
          ) : (
            <>
              {/* Mobile Cards */}
              <div className="md:hidden space-y-2.5 max-h-96 overflow-y-auto">
                {atRiskList.map((c) => (
                  <div key={c.id} className="p-3 rounded-2xl border border-slate-200/80 bg-slate-50/50 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 text-xs truncate">{c.name}</div>
                        <div className="text-[11px] text-slate-500">{c.phone || c.code} · {c.tariff_name || 'Tarifsiz'}</div>
                      </div>
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        c.subscription_status === 'expiring_soon'
                          ? 'bg-amber-50 text-amber-800 border border-amber-200'
                          : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}>
                        <AlertCircle className="w-3 h-3" />
                        {c.days_left != null ? (c.days_left < 0 ? `${Math.abs(c.days_left)} k o'tgan` : `${c.days_left} k qoldi`) : 'Tugagan'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="font-mono text-xs font-bold text-slate-700">Balans: {fmtMoney(c.balance)} s</span>
                      <button
                        type="button"
                        onClick={() => onOpenCompany?.(c, 'packages')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white text-blue-700 border border-blue-200 font-bold text-[11px]"
                      >
                        <RefreshCw className="w-3 h-3" /> Uzaytirish
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto max-h-96 overflow-y-auto">
                <table className="min-w-full divide-y divide-slate-100 text-xs">
                  <thead>
                    <tr className="text-left text-[10px] font-black uppercase text-slate-400">
                      <th className="py-2">Korxona</th>
                      <th className="py-2">Telefon</th>
                      <th className="py-2">Tarif</th>
                      <th className="py-2">Holat</th>
                      <th className="py-2">Balans</th>
                      <th className="py-2 text-right">Harakat</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {atRiskList.slice(0, 20).map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 font-bold text-slate-800">{c.name}</td>
                        <td className="py-2.5 text-slate-500">{c.phone || '—'}</td>
                        <td className="py-2.5 font-semibold text-indigo-700">{c.tariff_name || 'Tarifsiz'}</td>
                        <td className="py-2.5">
                          <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            c.subscription_status === 'expiring_soon'
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}>
                            <AlertCircle className="w-3 h-3" />
                            {c.days_left != null ? (c.days_left < 0 ? `${Math.abs(c.days_left)} kun o'tgan` : `${c.days_left} kun qoldi`) : "Muddati o'tgan"}
                          </span>
                        </td>
                        <td className="py-2.5 font-mono font-bold text-slate-700">{fmtMoney(c.balance)} s</td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onOpenCompany?.(c, 'packages')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200/60 hover:border-blue-200 font-bold text-[10px] transition-all"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Uzaytirish
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
