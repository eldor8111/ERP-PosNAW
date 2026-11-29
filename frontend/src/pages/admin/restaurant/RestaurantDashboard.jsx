import { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  AreaChart, Area, BarChart, Bar, ReferenceLine,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import { Banknote, TrendingUp, BadgeCheck, PackageMinus, Wallet, RefreshCw } from 'lucide-react';
import api from '../../../api/axios';
import { useLang } from '../../../context/LangContext';
import { useBranch } from '../../../context/BranchContext';
import { useAuth } from '../../../context/AuthContext';
import { ROLES } from '../../../constants/roles';
import { fmtQty } from '../../../utils/qty';

// Restoran bosh sahifasi: bitta joyda butun restoran.
//  1) Rangli ko'rsatkichlar (bugungi tushum, oy tushumi, foyda, kam qoldiq, qarz) va grafiklar:
//     GET /reports/dashboard (avval profil sahifasida edi; restoranda endi shu yerda), 5 daqiqada.
//  2) Hozirgi holat: ochiq cheklar, stollar, oshxona, kechikishlar, bronlar, stop-list:
//     GET /restaurant/reports/dashboard, 30 s da.
//  3) Bugungi to'lovlar, buyurtma turlari, ofitsiantlar: GET /restaurant/reports/summary, 5 daqiqada.

const LIVE_MS = 30000;
const SLOW_MS = 300000;
const SALES_ROLES = [ROLES.ADMIN, ROLES.DIRECTOR, ROLES.MANAGER];   // /reports/dashboard faqat shu rollarga

const money = v => (Number(v) || 0).toLocaleString('uz-UZ', { maximumFractionDigits: 0 });
const compact = v => {
  const n = Number(v) || 0;
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(1)} mlrd`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(1)} mln`;
  if (a >= 1e4) return `${(n / 1e3).toFixed(0)} ming`;
  return money(n);
};
// {UZS: 1000, USD: 5} -> "1 ming + 5 $"
const byCur = obj => {
  if (!obj || typeof obj !== 'object') return compact(obj);
  const parts = Object.entries(obj).filter(([, v]) => Number(v) > 0)
    .sort(([a], [b]) => (a === 'UZS' ? -1 : b === 'UZS' ? 1 : a.localeCompare(b)))
    .map(([c, v]) => (c === 'UZS' ? compact(v) : `${money(v)} ${c === 'USD' ? '$' : c}`));
  return parts.length ? parts.join(' + ') : '0';
};
const qtyFmt = v => (Number(v) || 0).toLocaleString('uz-UZ', { maximumFractionDigits: 3 });
const hhmm = iso => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

const C = { blue: '#2563eb', green: '#059669', violet: '#7c3aed', grid: '#eef2f7', axis: '#94a3b8' };

// Rangli ko'rsatkich kartasi: tekis rang (gradient va nursiz), oq yozuv
function KpiCard({ label, value, sub, badge, icon: Icon, tone, to }) {
  const body = (
    <div className={`rounded-xl px-4 py-3.5 text-white h-full ${tone} ${to ? 'hover:brightness-105' : ''}`}>
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="text-xs font-medium text-white/80">{label}</div>
          <div className="mt-1 text-2xl font-bold tabular-nums leading-tight break-words">{value}</div>
          {sub && <div className="mt-1 text-xs text-white/75">{sub}</div>}
        </div>
        <div className="flex flex-col items-end gap-2 shrink-0">
          <span className="w-9 h-9 rounded-lg bg-white/15 flex items-center justify-center"><Icon className="w-5 h-5" /></span>
          {badge != null && <span className="text-[11px] font-semibold tabular-nums bg-white/15 rounded px-1.5 py-0.5">{badge}</span>}
        </div>
      </div>
    </div>
  );
  return to ? <Link to={to} className="block">{body}</Link> : body;
}

// Hozirgi holat plitkasi (oq, ixcham)
function Tile({ label, value, sub, alert, to }) {
  const body = (
    <div className={`bg-white border rounded-xl px-4 py-3 h-full ${alert ? 'border-rose-300' : 'border-slate-200'} ${to ? 'hover:bg-slate-50' : ''}`}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-xl font-semibold tabular-nums mt-0.5 ${alert ? 'text-rose-700' : 'text-slate-900'}`}>{value}</div>
      {sub && <div className="text-[11px] text-slate-500 mt-0.5">{sub}</div>}
    </div>
  );
  return to ? <Link to={to} className="block">{body}</Link> : body;
}

function Panel({ title, sub, to, linkLabel, children, className = '' }) {
  return (
    <div className={`bg-white border border-slate-200 rounded-xl overflow-hidden ${className}`}>
      <div className="px-4 py-2.5 border-b border-slate-100 flex items-center gap-2">
        <span className="text-sm font-bold text-slate-800">{title}</span>
        {sub && <span className="text-xs text-slate-400">{sub}</span>}
        {to && <Link to={to} className="ml-auto text-xs text-blue-700 hover:underline">{linkLabel}</Link>}
      </div>
      {children}
    </div>
  );
}

const Empty = ({ children }) => <div className="px-4 py-6 text-center text-sm text-slate-400">{children}</div>;

function ChartTip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs shadow-sm">
      <div className="text-slate-500">{label}</div>
      <div className="font-semibold tabular-nums text-slate-800">{money(payload[0].value)}</div>
    </div>
  );
}

// Ulush chizig'i: nom, summa va foiz chizig'i
function ShareRows({ rows, total }) {
  return (
    <div className="px-4 py-3 space-y-2.5">
      {rows.map(r => {
        const pct = total > 0 ? Math.round((r.value / total) * 100) : 0;
        return (
          <div key={r.key}>
            <div className="flex items-center text-sm">
              <span className="text-slate-700 flex-1">{r.label}{r.extra ? <span className="text-xs text-slate-400"> {r.extra}</span> : null}</span>
              <span className="tabular-nums font-semibold text-slate-800">{money(r.value)}</span>
              <span className="tabular-nums text-xs text-slate-400 w-10 text-right">{pct}%</span>
            </div>
            <div className="h-1.5 bg-slate-100 rounded mt-1"><div className="h-1.5 bg-blue-600 rounded" style={{ width: `${pct}%` }} /></div>
          </div>
        );
      })}
    </div>
  );
}

export default function RestaurantDashboard() {
  const { t } = useLang();
  const { user } = useAuth();
  const { branches } = useBranch();
  const canSales = SALES_ROLES.includes(user?.role);
  const [branchId, setBranchId] = useState('');
  const [live, setLive] = useState(null);
  const [sales, setSales] = useState(null);
  const [today, setToday] = useState(null);
  const [updated, setUpdated] = useState(null);
  const salesBlocked = useRef(false);   // 403 bo'lsa qayta so'ralmaydi

  const params = branchId ? { branch_id: branchId } : {};
  const loadLive = useCallback(() => {
    api.get('/restaurant/reports/dashboard', { params, _silent: true })
      .then(r => { setLive(r.data); setUpdated(new Date()); })
      .catch(err => toast.error(err.response?.data?.detail || t('restDash.failed'), { id: 'rest-dash' }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId, t]);
  const loadSlow = useCallback(() => {
    api.get('/restaurant/reports/summary', { params, _silent: true, _suppressToast: true })
      .then(r => setToday(r.data)).catch(() => setToday(null));
    if (canSales && !salesBlocked.current) {
      api.get('/reports/dashboard', { params, _silent: true, _suppressToast: true })
        .then(r => setSales(r.data))
        .catch(err => { if (err?.response?.status === 403) salesBlocked.current = true; setSales(null); });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId, canSales]);

  useEffect(() => {
    loadLive();
    const p = setInterval(() => { if (document.visibilityState === 'visible') loadLive(); }, LIVE_MS);
    return () => clearInterval(p);
  }, [loadLive]);
  useEffect(() => {
    loadSlow();
    const p = setInterval(() => { if (document.visibilityState === 'visible') loadSlow(); }, SLOW_MS);
    return () => clearInterval(p);
  }, [loadSlow]);

  const refresh = () => { loadLive(); loadSlow(); };
  const d = live;
  const s = sales;
  const change = s?.today?.change_pct;
  const payRows = today ? Object.entries(today.payments || {}).filter(([, v]) => Number(v) > 0)
    .map(([k, v]) => ({ key: k, label: t(`restOrd.pay.${k}`), value: Number(v) })).sort((a, b) => b.value - a.value) : [];
  const typeRows = today ? Object.entries(today.by_type || {}).filter(([, v]) => v.checks > 0)
    .map(([k, v]) => ({ key: k, label: t(`restOrd.type.${k}`), value: Number(v.revenue), extra: `${v.checks} ${t('restDash.checksShort')}` }))
    .sort((a, b) => b.value - a.value) : [];
  const waiters = (today?.waiters || []).slice().sort((a, b) => b.revenue - a.revenue).slice(0, 8);
  const monthAvg = s?.monthly_trend?.length ? s.monthly_trend.reduce((a, x) => a + x.amount, 0) / s.monthly_trend.length : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800">{t('restDash.title')}</h1>
          <p className="text-sm text-slate-500">
            {t('restDash.desc')}{updated ? ` ${t('restDash.updated')} ${hhmm(updated.toISOString())}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {branches.length > 1 && (
            <select className="px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white" value={branchId} onChange={e => setBranchId(e.target.value)}>
              <option value="">{t('restDash.allBranches')}</option>
              {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          <button type="button" onClick={refresh}
                  className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white text-slate-600 hover:text-blue-700 hover:border-blue-300">
            <RefreshCw className="w-4 h-4" />{t('common.refresh')}
          </button>
        </div>
      </div>

      {/* 1. Asosiy ko'rsatkichlar */}
      {d && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
          <KpiCard tone="bg-blue-600" icon={Banknote} to="/admin/restaurant/reports"
                   label={t('restDash.revenue')} value={compact(d.today.revenue)}
                   sub={`${t('restDash.checks')} ${d.today.checks}, ${t('restDash.avg')} ${money(d.today.avg_check)}`}
                   badge={change == null ? null : `${change > 0 ? '+' : ''}${change}%`} />
          {s && <>
            <KpiCard tone="bg-emerald-600" icon={TrendingUp} label={t('restDash.monthRevenue')} value={byCur(s.monthly?.sales)}
                     sub={`${s.monthly?.orders ?? 0} ${t('restDash.checksShort')}`} />
            <KpiCard tone="bg-violet-600" icon={BadgeCheck} label={t('restDash.monthProfit')} value={compact(s.monthly?.profit)}
                     sub={d.today.food_cost_pct == null ? t('restDash.thisMonth') : `${t('restDash.foodCostToday')} ${d.today.food_cost_pct}%`} />
            <KpiCard tone="bg-sky-700" icon={PackageMinus} to="/admin/restaurant/stop-list" label={t('restDash.lowCount')}
                     value={money(s.inventory?.low_stock_count)}
                     sub={`${t('restDash.outCount')}: ${money(s.inventory?.dead_stock_count)}`} />
            <KpiCard tone={s.debts?.overdue_count > 0 ? 'bg-rose-600' : 'bg-amber-600'} icon={Wallet} to="/admin/customers"
                     label={t('restDash.debt')} value={byCur(s.debts?.total_debt)}
                     sub={s.debts?.overdue_count > 0 ? `${t('restDash.overdue')}: ${s.debts.overdue_count}` : `${t('restDash.debtors')}: ${s.debts?.debtor_count ?? 0}`} />
          </>}
        </div>
      )}

      {/* 2. Hozirgi holat */}
      {d && (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <Tile label={t('restDash.openChecks')} value={money(d.open.checks)} to="/admin/restaurant/orders"
                sub={`${t('restDash.sum')} ${money(d.open.sum)}`} />
          <Tile label={t('restDash.busyTables')} value={`${d.open.busy_tables} / ${d.open.tables}`} to="/admin/restaurant/orders"
                sub={d.open.prechecked ? `${t('restDash.billRequested')} ${d.open.prechecked}` : null} />
          <Tile label={t('restDash.kitchenQueue')} value={money(d.kitchen.queue)} to="/admin/restaurant/kds"
                sub={d.kitchen.ready_waiting ? `${t('restDash.readyWaiting')} ${d.kitchen.ready_waiting}` : null} />
          <Tile label={t('restDash.late')} value={money(d.kitchen.late)} alert={d.kitchen.late > 0} to="/admin/restaurant/kds" />
          <Tile label={t('restDash.reservations')} value={money(d.reservations.count)} to="/admin/restaurant/reservations"
                sub={`${t('restDash.guests')} ${d.reservations.guests}${d.reservations.arrived ? `, ${t('restDash.arrived')} ${d.reservations.arrived}` : ''}`} />
          <Tile label={t('restDash.guestsToday')} value={money(d.today.guests)} to="/admin/restaurant/reports"
                sub={d.open.without_table ? `${t('restDash.withoutTable')}: ${d.open.without_table}` : null} />
        </div>
      )}

      {/* 3. Grafiklar */}
      {s && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <Panel title={t('restDash.weekTrend')} sub={t('restDash.last7')}>
            <div className="px-2 pt-3 pb-1">
              <ResponsiveContainer width="100%" height={220}>
                <AreaChart data={s.weekly_trend} margin={{ top: 4, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.grid} />
                  <XAxis dataKey="date" tick={{ fill: C.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={compact} tick={{ fill: C.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTip />} />
                  <Area type="monotone" dataKey="amount" stroke={C.blue} strokeWidth={2} fill={C.blue} fillOpacity={0.08}
                        dot={{ fill: C.blue, r: 3 }} activeDot={{ r: 5 }} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Panel>
          <Panel title={t('restDash.topDishes')} sub={t('restDash.thisMonth')} to="/admin/restaurant/reports" linkLabel={t('restDash.toReports')}>
            {s.top_products?.length ? (
              <div className="px-2 pt-3 pb-1">
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={s.top_products.slice(0, 7)} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={C.grid} horizontal={false} />
                    <XAxis type="number" tickFormatter={compact} tick={{ fill: C.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis dataKey="name" type="category" width={120} tick={{ fill: '#475569', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip content={<ChartTip />} />
                    <Bar dataKey="revenue" fill={C.green} radius={[0, 4, 4, 0]} maxBarSize={18} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : <Empty>{t('restDash.noData')}</Empty>}
          </Panel>
        </div>
      )}

      {/* 4. Oshxona va bronlar */}
      {d && (
        <div className="grid lg:grid-cols-2 gap-4">
          <Panel title={t('restDash.lateTitle')} to="/admin/restaurant/kds" linkLabel={t('restDash.toKds')}>
            {d.kitchen.late_items.length === 0 && <Empty>{t('restDash.noLate')}</Empty>}
            <div className="divide-y divide-slate-100">
              {d.kitchen.late_items.map((x, i) => (
                <div key={i} className="px-4 py-2 flex flex-wrap items-center gap-3 text-sm">
                  <span className="font-semibold text-slate-800 flex-1 min-w-[120px]">{x.name} <span className="font-normal text-slate-500">x{qtyFmt(x.quantity)}</span></span>
                  <span className="text-xs text-slate-600">{x.table ? `${t('restDash.table')} ${x.table}` : `#${x.daily_no}`}</span>
                  {x.station && <span className="text-xs text-slate-500">{x.station}</span>}
                  <span className="text-xs text-rose-700 font-semibold tabular-nums">{x.minutes} {t('restDash.min')} ({t('restDash.norm')} {x.norm})</span>
                </div>
              ))}
            </div>
            {d.kitchen.stations.length > 0 && (
              <div className="px-4 py-2 border-t border-slate-100 flex flex-wrap gap-3 text-xs text-slate-600">
                {d.kitchen.stations.map(st => (
                  <span key={st.station_id ?? 'none'}>{st.name}: {st.queue}{st.late ? <span className="text-rose-700"> ({t('restDash.lateShort')} {st.late})</span> : ''}</span>
                ))}
              </div>
            )}
          </Panel>

          <Panel title={t('restDash.resTitle')} to="/admin/restaurant/reservations" linkLabel={t('restDash.toReservations')}>
            {d.reservations.items.length === 0 && <Empty>{t('restDash.noRes')}</Empty>}
            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {d.reservations.items.map(r => (
                <div key={r.id} className="px-4 py-2 flex flex-wrap items-center gap-3 text-sm">
                  <span className="font-semibold tabular-nums w-12">{hhmm(r.starts_at)}</span>
                  <span className="flex-1 min-w-[120px] text-slate-800">{r.name}</span>
                  <span className="text-xs text-slate-600">{r.tables.join(', ')}</span>
                  <span className="text-xs text-slate-600">{r.guests} {t('restDash.ppl')}</span>
                  {r.deposit_held > 0 && <span className="text-xs text-slate-600">{t('restDash.deposit')} {money(r.deposit_held)}</span>}
                  <span className="text-[11px] text-slate-500">{t(`restRes.st.${r.status}`)}</span>
                </div>
              ))}
            </div>
          </Panel>
        </div>
      )}

      {/* 5. Bugungi savdo tafsiloti */}
      {d && (
        <div className="grid lg:grid-cols-3 gap-4">
          <Panel title={t('restDash.todayTitle')} to="/admin/restaurant/reports" linkLabel={t('restDash.toReports')}>
            <div className="px-4 py-3 grid grid-cols-2 gap-y-1.5 text-sm">
              <span className="text-slate-500">{t('restDash.guests')}</span><span className="text-right tabular-nums">{money(d.today.guests)}</span>
              <span className="text-slate-500">{t('restDash.avgCheck')}</span><span className="text-right tabular-nums">{money(d.today.avg_check)}</span>
              <span className="text-slate-500">{t('restDash.foodCost')}</span><span className="text-right tabular-nums">{d.today.food_cost_pct == null ? '-' : `${d.today.food_cost_pct}%`}</span>
              <span className="text-slate-500">{t('restDash.discounts')}</span><span className="text-right tabular-nums">{money(d.today.discounts)}</span>
              <span className="text-slate-500">{t('restDash.cancels')}</span><span className="text-right tabular-nums">{money(d.today.cancels)}</span>
              <span className="text-slate-500">{t('restDash.withoutTable')}</span><span className="text-right tabular-nums">{money(d.open.without_table)}</span>
            </div>
          </Panel>
          <Panel title={t('restDash.payTitle')}>
            {payRows.length ? <ShareRows rows={payRows} total={payRows.reduce((a, r) => a + r.value, 0)} /> : <Empty>{t('restDash.noSalesToday')}</Empty>}
          </Panel>
          <Panel title={t('restDash.typeTitle')}>
            {typeRows.length ? <ShareRows rows={typeRows} total={typeRows.reduce((a, r) => a + r.value, 0)} /> : <Empty>{t('restDash.noSalesToday')}</Empty>}
          </Panel>
        </div>
      )}

      {/* 6. 30 kunlik tushum */}
      {s && (
        <Panel title={t('restDash.monthTrend')} sub={t('restDash.monthTrendSub')}>
          {s.monthly_trend?.some(x => x.amount > 0) ? (
            <div className="px-2 pt-3 pb-1">
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={s.monthly_trend} margin={{ top: 4, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.grid} />
                  <XAxis dataKey="date" tick={{ fill: C.axis, fontSize: 10 }} axisLine={false} tickLine={false} interval={3} />
                  <YAxis tickFormatter={compact} tick={{ fill: C.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTip />} />
                  <ReferenceLine y={monthAvg} stroke="#a78bfa" strokeDasharray="4 3" />
                  <Bar dataKey="amount" fill={C.violet} fillOpacity={0.8} radius={[3, 3, 0, 0]} maxBarSize={22} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <Empty>{t('restDash.noData')}</Empty>}
        </Panel>
      )}

      {/* 7. Xodimlar */}
      {(today || s) && (
        <div className="grid lg:grid-cols-2 gap-4">
          <Panel title={t('restDash.waitersTitle')} to="/admin/restaurant/reports" linkLabel={t('restDash.toReports')}>
            {waiters.length ? (
              <table className="w-full text-sm">
                <thead><tr className="text-xs text-slate-500 bg-slate-50">
                  <th className="text-left font-medium px-4 py-2">{t('restDash.waiter')}</th>
                  <th className="text-right font-medium px-2 py-2">{t('restDash.checksShort')}</th>
                  <th className="text-right font-medium px-2 py-2">{t('restDash.guests')}</th>
                  <th className="text-right font-medium px-4 py-2">{t('restDash.revenueShort')}</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {waiters.map(w => (
                    <tr key={w.waiter_id ?? w.name}>
                      <td className="px-4 py-2 text-slate-800">{w.name}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{w.checks}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{w.guests}</td>
                      <td className="px-4 py-2 text-right tabular-nums font-semibold">{money(w.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <Empty>{t('restDash.noSalesToday')}</Empty>}
          </Panel>
          {s && (
            <Panel title={t('restDash.cashiersTitle')} sub={t('restDash.thisMonth')}>
              {s.cashier_performance?.length ? (
                <table className="w-full text-sm">
                  <thead><tr className="text-xs text-slate-500 bg-slate-50">
                    <th className="text-left font-medium px-4 py-2">{t('restDash.cashier')}</th>
                    <th className="text-right font-medium px-2 py-2">{t('restDash.checksShort')}</th>
                    <th className="text-right font-medium px-4 py-2">{t('restDash.revenueShort')}</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {s.cashier_performance.map(c => (
                      <tr key={c.cashier_id ?? c.name}>
                        <td className="px-4 py-2 text-slate-800">{c.name}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{c.count}</td>
                        <td className="px-4 py-2 text-right tabular-nums font-semibold">{byCur(c.totals)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <Empty>{t('restDash.noData')}</Empty>}
            </Panel>
          )}
        </div>
      )}

      {/* 8. Stop-list va kam qoldiq */}
      {d && (
        <div className="grid lg:grid-cols-2 gap-4">
          <Panel title={t('restDash.stopTitle')} to="/admin/restaurant/stop-list" linkLabel={t('restDash.toStop')}>
            <div className="px-4 py-3 space-y-2 text-sm">
              <div>
                <span className="text-xs text-slate-500">{t('restDash.stopped')}: </span>
                {d.stop_list.stopped.length ? <span className="text-rose-700">{d.stop_list.stopped.join(', ')}</span> : <span className="text-slate-400">{t('restDash.none')}</span>}
              </div>
              <div>
                <span className="text-xs text-slate-500">{t('restDash.lowStock')}: </span>
                {d.stop_list.low.length ? <span className="text-amber-800">{d.stop_list.low.join(', ')}</span> : <span className="text-slate-400">{t('restDash.none')}</span>}
              </div>
            </div>
          </Panel>
          {s && (
            <Panel title={t('restDash.lowTitle')} sub={s.low_stock?.length ? `${s.low_stock.length}` : null}>
              {s.low_stock?.length ? (
                <table className="w-full text-sm">
                  <thead><tr className="text-xs text-slate-500 bg-slate-50">
                    <th className="text-left font-medium px-4 py-2">{t('restDash.product')}</th>
                    <th className="text-right font-medium px-2 py-2">{t('restDash.stock')}</th>
                    <th className="text-right font-medium px-4 py-2">{t('restDash.minStock')}</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {s.low_stock.slice(0, 8).map(it => (
                      <tr key={it.product_id}>
                        <td className="px-4 py-2 text-slate-800">{it.name}</td>
                        <td className={`px-2 py-2 text-right tabular-nums font-semibold ${it.qty <= 0 ? 'text-rose-700' : 'text-amber-700'}`}>{fmtQty(it.qty)}</td>
                        <td className="px-4 py-2 text-right tabular-nums text-slate-500">{fmtQty(it.min_stock)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <Empty>{t('restDash.noLow')}</Empty>}
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}
