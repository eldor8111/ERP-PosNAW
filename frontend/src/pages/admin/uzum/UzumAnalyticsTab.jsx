import { useState } from 'react';
import { RefreshCw, TrendingUp, TrendingDown, Search, Activity, X, AlertTriangle } from 'lucide-react';
import {
  AreaChart,
  Area,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import toast from 'react-hot-toast';
import api from '../../../api/axios';

const fmt = (v) => Number(v || 0).toLocaleString('uz-UZ', { maximumFractionDigits: 2 });

const CELL_STYLE = {
  AX: 'bg-emerald-50 border-emerald-200 text-emerald-900',
  AY: 'bg-emerald-50/60 border-emerald-200 text-emerald-800',
  AZ: 'bg-amber-50 border-amber-200 text-amber-900',
  BX: 'bg-indigo-50 border-indigo-200 text-indigo-900',
  BY: 'bg-sky-50 border-sky-200 text-sky-900',
  BZ: 'bg-amber-50/60 border-amber-200 text-amber-800',
  CX: 'bg-slate-50 border-slate-200 text-slate-800',
  CY: 'bg-slate-50 border-slate-200 text-slate-700',
  CZ: 'bg-rose-50/70 border-rose-200 text-rose-800',
};

const ABC_XYZ_DESC = {
  AX: 'Eng muhim tovarlar — barqaror talab, doim zaxirada tuting',
  AY: 'Yuqori tushum, lekin tebranuvchi talab — xavfsizlik zaxirasi kerak',
  AZ: 'Katta tushum, mavsumiy/tartibsiz sotuv — reklama va muddatni kuzating',
  BX: 'Barqaror o‘rtacha daromad — rejalashtirish oson',
  BY: 'O‘rtacha daromad va tebranuvchi talab',
  BZ: 'O‘rtacha daromad, beqaror sotuv',
  CX: 'Past daromad, barqaror — kam joy egallasa qoldiring',
  CY: 'Past daromad, tebranuvchi',
  CZ: 'Eng past samaradorlik — chegirma yoki tugatishga nomzod',
};

function DeltaBadge({ delta }) {
  if (delta === null || delta === undefined) return null;
  const up = delta >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[11px] font-semibold ${
        up ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
      }`}
    >
      {up ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
      {up ? `+${delta}%` : `${delta}%`}
    </span>
  );
}

export default function UzumAnalyticsTab({
  connId,
  daysBack,
  setDaysBack,
  analytics,
  busyAction,
  onSyncFinance,
}) {
  const [skuFilter, setSkuFilter] = useState('');
  const [matrixFilter, setMatrixFilter] = useState('');
  const [skuDetail, setSkuDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const openSkuDetail = async (uzumSkuId) => {
    if (!connId) return;
    setLoadingDetail(true);
    try {
      const { data } = await api.get(`/uzum-market/connections/${connId}/analytics/sku/${uzumSkuId}`, {
        params: { days_back: daysBack },
        _suppressToast: true,
      });
      setSkuDetail(data);
    } catch (err) {
      toast.error(err.response?.data?.detail || "SKU dinamikasini yuklab bo'lmadi");
    } finally {
      setLoadingDetail(false);
    }
  };

  const skus = (analytics?.top_skus || []).filter((s) => {
    if (matrixFilter && s.abc_xyz !== matrixFilter) return false;
    if (skuFilter.trim()) {
      const q = skuFilter.trim().toLowerCase();
      return (
        String(s.title || '').toLowerCase().includes(q) ||
        String(s.barcode || '').toLowerCase().includes(q) ||
        String(s.uzum_sku_id).includes(q)
      );
    }
    return true;
  });

  const matrix = analytics?.abc_xyz?.matrix || {};
  const abcSummary = analytics?.abc_xyz?.abc_summary || [];
  const xyzSummary = analytics?.abc_xyz?.xyz_summary || [];
  const expenseBreakdown = analytics?.expense_breakdown || [];
  const schemeBreakdown = analytics?.scheme_breakdown || [];

  return (
    <div className="space-y-5">
      {/* Yuqori filtr va yangilash paneli */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {[7, 30, 90].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDaysBack(d)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-xl transition-colors ${
                daysBack === d ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              Oxirgi {d} kun
            </button>
          ))}
          {schemeBreakdown.length > 0 && (
            <div className="hidden sm:flex items-center gap-1.5 ml-2 pl-3 border-l border-slate-200 text-xs text-slate-500">
              {schemeBreakdown.map((sc) => (
                <span key={sc.scheme} className="px-2 py-0.5 rounded-lg bg-slate-50 border border-slate-200">
                  {sc.scheme}: <b>{sc.orders}</b>
                </span>
              ))}
            </div>
          )}
        </div>
        <button
          disabled={!!busyAction}
          onClick={onSyncFinance}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'sync-finance' ? 'animate-spin' : ''}`} />
          Moliyani yangilash
        </button>
      </div>

      {analytics && (
        <>
          {/* 1. MARGN uslubidagi 4 ta asosiy KPI karta */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white border border-emerald-200/80 rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">Sof foyda · Marja · ROI</span>
                <DeltaBadge delta={analytics.profit_delta_pct} />
              </div>
              <div className="text-2xl font-bold text-emerald-700">{fmt(analytics.net_profit)} so&apos;m</div>
              <div className="flex items-center gap-3 text-xs pt-1 border-t border-slate-100">
                <span className="text-slate-600">
                  Marja: <b className="text-slate-900">{analytics.margin_pct ?? 0}%</b>
                </span>
                <span className="text-slate-600">
                  ROI: <b className="text-indigo-700">{analytics.roi_pct ?? 0}%</b>
                </span>
              </div>
            </div>

            <div className="bg-white border border-slate-200/90 rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">Umumiy tushum</span>
                <DeltaBadge delta={analytics.revenue_delta_pct} />
              </div>
              <div className="text-2xl font-bold text-slate-900">{fmt(analytics.gross_revenue)} so&apos;m</div>
              <div className="flex items-center gap-3 text-xs pt-1 border-t border-slate-100 text-slate-600">
                <span>Sotildi: <b className="text-slate-900">{analytics.sold_units} dona</b></span>
                <span>Vozvrat: <b className="text-rose-600">{analytics.returns_count}</b></span>
              </div>
            </div>

            <div className="bg-white border border-slate-200/90 rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">Jami xarajatlar</span>
                <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">
                  {analytics.gross_revenue > 0
                    ? `${((analytics.total_expenses / analytics.gross_revenue) * 100).toFixed(1)}%`
                    : '0%'}
                </span>
              </div>
              <div className="text-2xl font-bold text-slate-900">
                -{fmt(analytics.total_expenses ?? (analytics.total_commission + analytics.total_logistics + analytics.other_expenses + analytics.total_cogs))} so&apos;m
              </div>
              <div className="text-xs pt-1 border-t border-slate-100 text-slate-500">
                Tannarx: <b>{fmt(analytics.total_cogs)}</b> • Uzum: <b>{fmt(analytics.total_commission + analytics.total_logistics)}</b>
              </div>
            </div>

            <div className="bg-white border border-indigo-200/80 rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">Yechib olishga tayyor</span>
                {analytics.low_stock_skus > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800">
                    <AlertTriangle className="w-3 h-3" /> {analytics.low_stock_skus} kam qoldiq
                  </span>
                )}
              </div>
              <div className="text-2xl font-bold text-indigo-800">{fmt(analytics.to_withdraw)} so&apos;m</div>
              <div className="text-xs pt-1 border-t border-slate-100 text-slate-500">
                Jarayonda (Processing): <b>{fmt(analytics.processing_amount)} so&apos;m</b>
              </div>
            </div>
          </div>

          {/* 2. Moliya va Xarajatlar (Dual Panel) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-8 bg-white border border-slate-200/90 rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">Moliya va xarajatlar dinamikasi</h3>
                <div className="flex items-center gap-3 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-indigo-500" /> Tushum</span>
                  <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Sof foyda</span>
                  <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-rose-400" /> Xarajat</span>
                </div>
              </div>
              {(analytics.daily_series || []).length === 0 ? (
                <div className="h-56 flex items-center justify-center text-xs text-slate-400">
                  Grafik uchun ma&apos;lumot yo&apos;q — &quot;Moliyani yangilash&quot; tugmasini bosing
                </div>
              ) : (
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={analytics.daily_series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="uzumRevGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#6366f1" stopOpacity={0.18} />
                          <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="uzumProfitGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#10b981" stopOpacity={0.22} />
                          <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} width={68} tickFormatter={(v) => fmt(v)} />
                      <Tooltip
                        formatter={(val, name) => [
                          `${fmt(val)} so'm`,
                          name === 'revenue' ? 'Tushum' : name === 'net_profit' ? 'Sof foyda' : 'Xarajat',
                        ]}
                      />
                      <Area type="monotone" dataKey="revenue" stroke="#6366f1" strokeWidth={2} fill="url(#uzumRevGrad)" />
                      <Area type="monotone" dataKey="net_profit" stroke="#10b981" strokeWidth={2} fill="url(#uzumProfitGrad)" />
                      <Area type="monotone" dataKey="expenses" stroke="#fb7185" strokeWidth={1.5} fillOpacity={0} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="lg:col-span-4 bg-white border border-slate-200/90 rounded-2xl p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Xarajatlar tarkibi</h3>
              <div className="space-y-3">
                {expenseBreakdown.map((ex) => (
                  <div key={ex.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600">{ex.label}</span>
                      <span className="font-semibold text-slate-900">
                        {fmt(ex.amount)} <span className="text-slate-400 font-normal">({ex.share_pct}%)</span>
                      </span>
                    </div>
                    <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          ex.key === 'commission'
                            ? 'bg-amber-500'
                            : ex.key === 'logistics'
                            ? 'bg-sky-500'
                            : ex.key === 'cogs'
                            ? 'bg-slate-600'
                            : 'bg-rose-500'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(2, ex.share_pct))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                <span className="font-semibold text-emerald-700">Qolgan sof foyda</span>
                <span className="font-bold text-emerald-700">
                  {fmt(analytics.net_profit)} so&apos;m ({analytics.margin_pct ?? 0}%)
                </span>
              </div>
            </div>
          </div>

          {/* 3. ABC va XYZ Matritsa */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 bg-white border border-slate-200/90 rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">ABC × XYZ matritsa</h3>
                  <p className="text-[11px] text-slate-500">Katakni bosing — pastdagi SKU ro&apos;yxati shu guruhga filtrlanadi</p>
                </div>
                {matrixFilter && (
                  <button
                    type="button"
                    onClick={() => setMatrixFilter('')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-indigo-50 text-indigo-700 rounded-lg"
                  >
                    Filtr: {matrixFilter} <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {['A', 'B', 'C'].map((a) =>
                  ['X', 'Y', 'Z'].map((x) => {
                    const code = `${a}${x}`;
                    const cell = matrix[code] || { count: 0, revenue: 0 };
                    const selected = matrixFilter === code;
                    return (
                      <button
                        key={code}
                        type="button"
                        title={ABC_XYZ_DESC[code]}
                        onClick={() => setMatrixFilter((prev) => (prev === code ? '' : code))}
                        className={`text-left p-2.5 rounded-xl border transition-all ${CELL_STYLE[code]} ${
                          selected ? 'ring-2 ring-indigo-600 shadow-sm' : 'hover:opacity-90'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold">{code}</span>
                          <span className="text-xs font-semibold">{cell.count} SKU</span>
                        </div>
                        <div className="text-[11px] opacity-80 mt-1 truncate">{fmt(cell.revenue)} so&apos;m</div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div className="lg:col-span-5 bg-white border border-slate-200/90 rounded-2xl p-4 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900 mb-2">ABC ulushi (Tushum bo&apos;yicha)</h3>
                <div className="space-y-2">
                  {abcSummary.map((row) => (
                    <div key={row.grade} className="flex items-center gap-2 text-xs">
                      <span className="w-6 font-bold text-slate-800">{row.grade}</span>
                      <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            row.grade === 'A' ? 'bg-emerald-500' : row.grade === 'B' ? 'bg-indigo-500' : 'bg-slate-400'
                          }`}
                          style={{ width: `${Math.min(100, row.share_pct)}%` }}
                        />
                      </div>
                      <span className="w-24 text-right text-slate-600">
                        {row.count} SKU ({row.share_pct}%)
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="pt-3 border-t border-slate-100">
                <h3 className="text-sm font-bold text-slate-900 mb-2">XYZ barqarorlik (Talab tebranishi)</h3>
                <div className="space-y-2">
                  {xyzSummary.map((row) => (
                    <div key={row.grade} className="flex items-center gap-2 text-xs">
                      <span className="w-6 font-bold text-slate-800">{row.grade}</span>
                      <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            row.grade === 'X' ? 'bg-emerald-500' : row.grade === 'Y' ? 'bg-amber-500' : 'bg-rose-400'
                          }`}
                          style={{ width: `${Math.min(100, row.share_pct)}%` }}
                        />
                      </div>
                      <span className="w-24 text-right text-slate-600">
                        {row.count} SKU ({row.share_pct}%)
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 4. Tovarlar (SKU) reytingi + Marja / ROI / Tugash sanasi */}
          <div className="bg-white border border-slate-200/90 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">Mahsulotlar reytingi va foydalilik</h3>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={skuFilter}
                  onChange={(e) => setSkuFilter(e.target.value)}
                  placeholder="SKU, nomi, barkod..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-xl w-56"
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="py-2 pr-3">Tovar</th>
                    <th className="py-2 px-2 text-center">ABC-XYZ</th>
                    <th className="py-2 px-2 text-right">Sotildi</th>
                    <th className="py-2 px-2 text-right">Qoldiq / Tugash</th>
                    <th className="py-2 px-2 text-right">Tushum</th>
                    <th className="py-2 px-2 text-right">Sof Foyda</th>
                    <th className="py-2 px-2 text-right">Marja %</th>
                    <th className="py-2 px-2 text-right">ROI %</th>
                    <th className="py-2 px-2 text-right">Vozvrat</th>
                    <th className="py-2 pl-2 text-right">Dinamika</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {skus.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-6 text-center text-slate-400">
                        Ma&apos;lumot yo&apos;q. Tepadan &quot;Moliyani yangilash&quot; ni bosing.
                      </td>
                    </tr>
                  ) : (
                    skus.map((s) => (
                      <tr key={s.uzum_sku_id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-slate-900 max-w-xs truncate">{s.title}</div>
                          <div className="text-[11px] text-slate-400">SKU {s.uzum_sku_id} {s.barcode ? `• ${s.barcode}` : ''}</div>
                        </td>
                        <td className="py-2.5 px-2 text-center">
                          <span className={`px-2 py-0.5 rounded-md border font-bold text-[11px] ${CELL_STYLE[s.abc_xyz] || 'bg-slate-100 text-slate-700'}`}>
                            {s.abc_xyz || 'CZ'}
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-right font-medium">{s.qty}</td>
                        <td className="py-2.5 px-2 text-right">
                          <div className="font-medium text-slate-800">{s.current_stock ?? 0} dona</div>
                          {s.days_left !== null && s.days_left !== undefined && (
                            <div className={`text-[10px] ${s.days_left <= 7 ? 'text-rose-600 font-semibold' : 'text-slate-400'}`}>
                              {s.days_left === 0 ? 'Tugagan!' : `~${s.days_left} kun (${s.stockout_date})`}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right">{fmt(s.revenue)}</td>
                        <td className={`py-2.5 px-2 text-right font-bold ${s.net_profit >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                          {fmt(s.net_profit)}
                        </td>
                        <td className="py-2.5 px-2 text-right">{s.margin_pct ?? 0}%</td>
                        <td className="py-2.5 px-2 text-right text-indigo-700 font-medium">{s.roi_pct ?? 0}%</td>
                        <td className="py-2.5 px-2 text-right">{s.return_pct}%</td>
                        <td className="py-2.5 pl-2 text-right">
                          <button
                            type="button"
                            disabled={loadingDetail}
                            onClick={() => openSkuDetail(s.uzum_sku_id)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-indigo-600 hover:bg-indigo-50 rounded-lg"
                          >
                            <Activity className="w-3.5 h-3.5" /> Ko&apos;rish
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* 5. Qo'shimcha xarajatlar jadvali */}
          {(analytics.expenses || []).length > 0 && (
            <div className="bg-white border border-slate-200/90 rounded-2xl p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Uzum qo&apos;shimcha xarajatlari (Saqlash, Reklama)</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b border-slate-200">
                      <th className="py-2 pr-3">Xarajat nomi</th>
                      <th className="py-2 px-3">Manba</th>
                      <th className="py-2 px-3">Holat</th>
                      <th className="py-2 pl-3 text-right">Summa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analytics.expenses.map((ex) => (
                      <tr key={ex.id}>
                        <td className="py-2 pr-3">{ex.name}</td>
                        <td className="py-2 px-3 text-slate-500">{ex.source}</td>
                        <td className="py-2 px-3">{ex.status}</td>
                        <td className="py-2 pl-3 text-right font-medium text-rose-700">-{fmt(ex.amount)} so&apos;m</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* SKU Kartochka ko'rsatkichlari + Sotuv va qoldiq dinamikasi modali */}
      {skuDetail && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-900">{skuDetail.sku.title}</h3>
                <p className="text-xs text-slate-500">
                  SKU {skuDetail.sku.uzum_sku_id} • {skuDetail.sku.barcode || '—'} • Sinf: <b>{skuDetail.sku.abc_xyz}</b>
                </p>
              </div>
              <button onClick={() => setSkuDetail(null)} className="text-slate-400 hover:text-slate-700">✕</button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">Tushum</div>
                <div className="text-base font-bold text-slate-900 mt-0.5">{fmt(skuDetail.sku.revenue)}</div>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                <div className="text-[11px] text-emerald-700">Sof foyda · ROI</div>
                <div className="text-base font-bold text-emerald-800 mt-0.5">
                  {fmt(skuDetail.sku.net_profit)} ({skuDetail.sku.roi_pct}%)
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">Sotilgan / Qoldiq</div>
                <div className="text-base font-bold text-slate-900 mt-0.5">
                  {skuDetail.sku.qty} / {skuDetail.sku.current_stock} dona
                </div>
              </div>
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                <div className="text-[11px] text-amber-800">Qoldiq tugashi</div>
                <div className="text-base font-bold text-amber-900 mt-0.5">
                  {skuDetail.sku.stockout_date || 'Yetarli'}
                </div>
              </div>
            </div>

            <div className="bg-slate-50/70 border border-slate-200 rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-800">Sotuv va qoldiq dinamikasi</span>
                <span className="text-slate-500">Bar: kunlik sotuv • Chiziq: taxminiy qoldiq</span>
              </div>
              {(skuDetail.daily_series || []).length === 0 ? (
                <div className="h-44 flex items-center justify-center text-xs text-slate-400">
                  Tanlangan davrda ushbu SKU bo&apos;yicha sotuvlar topilmadi
                </div>
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={skuDetail.daily_series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                      <Tooltip />
                      <Bar dataKey="qty" name="Sotildi (dona)" fill="#6366f1" radius={[4, 4, 0, 0]} />
                      <Line type="monotone" dataKey="est_stock" name="Qoldiq (dona)" stroke="#f59e0b" strokeWidth={2} dot={{ r: 3 }} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
