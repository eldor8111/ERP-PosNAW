import { useState, useEffect, useCallback, useRef } from 'react';
import { useLang } from '../../context/LangContext';
import { useAuth } from '../../context/AuthContext';
import { useBranch } from '../../context/BranchContext';
import { loadXLSX, loadSaveAs } from '../../utils/excelLazy';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import BranchSelect from '../../components/BranchSelect';
import { useReportScope } from '../../hooks/useReportScope';
import { useBranches } from '../../hooks/useBranches';
import useCompanyFeatures from '../../hooks/useCompanyFeatures';
import { exportFileName, sheetHeaderRows, periodText } from '../../utils/exportMeta';
import UzumReportsPanel from './uzum/UzumReportsPanel';

const fmt = (v) => Number(v || 0).toLocaleString('uz-UZ');
const fmtS = (v) => Number(v || 0).toLocaleString('uz-UZ') + " so'm";
const pct = (v) => `${Number(v || 0).toFixed(1)}%`;
const curLabel = (c) => (!c || c === 'UZS' ? "so'm" : c);
// Valyuta bo'yicha dict: {UZS: 1000, USD: 5} -> "1 000 so'm + 5 USD"
const fmtDebt = (v) => {
  if (!v) return "0 so'm";
  if (typeof v === 'object' && !Array.isArray(v)) {
    const parts = Object.entries(v).filter(([, amt]) => Math.abs(amt) > 0.001)
      .map(([c, amt]) => `${Number(Number(amt).toFixed(2)).toLocaleString('uz-UZ')} ${curLabel(c)}`);
    return parts.length ? parts.join(' + ') : "0 so'm";
  }
  return fmtS(v);
};
const fmtRowDebt = (amount, currency) => `${Number(amount || 0).toLocaleString('uz-UZ')} ${curLabel(currency)}`;
const sumBy = (list, key) => list.reduce((a, r) => a + Number(r[key] || 0), 0);
const errMsg = (err, fallback) => {
  const detail = err?.response?.data?.detail;
  return typeof detail === 'string' ? detail : (err?.message || fallback);
};

// ─── Kunlik sanalar (mahalliy vaqt bo'yicha) ──────────────────────────────────
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => ymd(new Date());
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };
const firstOfMonth = () => { const d = new Date(); d.setDate(1); return ymd(d); };
const firstOfLastMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return ymd(d); };
const endOfLastMonth = () => { const d = new Date(); d.setDate(0); return ymd(d); };

const MOV_LIMIT = 500;
const DEAD_MONTHS = [1, 3, 6, 12];
// Filial filtri qo'llanadigan tablar (qarzlar kompaniya bo'yicha)
// Backend branch_id=-1 (filialsiz guruh) ni qo'llab-quvvatlaydigan hisobotlar (T2.2)
const UNASSIGNED_TABS = new Set(['sales', 'profit', 'pl', 'pnl-compare', 'cashier', 'expenses']);
const BRANCH_TABS = new Set(['sales', 'profit', 'pl', 'pnl-compare', 'cashier', 'staff', 'deadstock', 'expenses', 'purchases', 'abc', 'batches', 'product-sales', 'movements', 'commissions']);
const EMPTY_SALES = { items: [], summary: null, total_count: 0, truncated: false };

// Harakat miqdori o'zgarishi: qoldiq farqidan, bo'lmasa turidan
const movementDelta = (m) => {
  const diff = Number(m.qty_after) - Number(m.qty_before);
  if (Number.isFinite(diff) && Math.abs(diff) > 1e-9) return diff;
  const q = Math.abs(Number(m.quantity) || 0);
  return ['OUT', 'TRANSFER_OUT', 'EXPIRED'].includes(m.type) ? -q : q;
};

// ─── PDF chop etish (window.print orqali) ─────────────────────────────────────
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

// metaLines — sarlavha ostida chiqadigan satrlar (T2.5: "Filial: ...", "Davr: ...")
function printTable(title, headers, rows, totalsRow = null, printLabel = 'Print', metaLines = []) {
  const headerHtml = headers.map(h => `<th style="border:1px solid #ddd;padding:8px;background:#f3f4f6;font-size:12px">${esc(h)}</th>`).join('');
  const rowsHtml = rows.map((row, i) =>
    `<tr style="background:${i % 2 ? '#f9fafb' : '#fff'}">${row.map(cell =>
      `<td style="border:1px solid #ddd;padding:7px 8px;font-size:12px">${cell === null || cell === undefined || cell === '' ? '—' : esc(cell)}</td>`
    ).join('')}</tr>`
  ).join('');
  const totalsHtml = totalsRow
    ? `<tr style="background:#e0f2fe;font-weight:bold">${totalsRow.map(cell =>
        `<td style="border:1px solid #ddd;padding:7px 8px;font-size:12px">${esc(cell)}</td>`
      ).join('')}</tr>`
    : '';

  const win = window.open('', '_blank');
  if (!win) return;
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
    <style>body{font-family:Arial,sans-serif;margin:20px}h2{color:#1e293b}table{border-collapse:collapse;width:100%}@media print{button{display:none}}</style>
    </head><body>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
      <h2>${esc(title)}</h2>
      <div style="font-size:12px;color:#64748b">${esc(new Date().toLocaleString('uz-UZ'))}</div>
    </div>
    ${metaLines.length ? `<div style="font-size:12px;color:#475569;margin:-8px 0 12px">${metaLines.map(esc).join(' &middot; ')}</div>` : ''}
    <table><thead><tr>${headerHtml}</tr></thead>
    <tbody>${rowsHtml}${totalsHtml}</tbody></table>
    <div style="margin-top:16px;text-align:center">
      <button onclick="window.print()" style="padding:8px 20px;background:#4f46e5;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:14px">${esc(printLabel)}</button>
    </div></body></html>`);
  win.document.close();
}

// headerRows — varaq boshidagi qatorlar (T2.5: sarlavha, filial, davr); jadval ulardan keyin boshlanadi
async function saveSheet(rows, sheetName, fileName, headerRows = []) {
  const [XLSX, saveAs] = await Promise.all([loadXLSX(), loadSaveAs()]);
  let ws;
  if (headerRows.length) {
    ws = XLSX.utils.aoa_to_sheet(headerRows);
    XLSX.utils.sheet_add_json(ws, rows, { origin: headerRows.length + 1 });
  } else {
    ws = XLSX.utils.json_to_sheet(rows);
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  saveAs(new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })]), fileName);
}

// ─── Umumiy Tab tugmasi (Akuratni underline uslubi) ─────────────────────────────
function TabBtn({ label, icon, active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative flex items-center gap-2 px-3.5 py-3 text-xs sm:text-[13px] font-semibold transition-colors whitespace-nowrap shrink-0 border-b-2 -mb-px ${
        active
          ? 'border-slate-900 text-slate-900'
          : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
      }`}
    >
      <svg className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d={icon} />
      </svg>
      <span>{label}</span>
    </button>
  );
}

// ─── Sana filtri komponenti ────────────────────────────────────────────────────
function DateFilter({ dateFrom, dateTo, setDateFrom, setDateTo, onSearch, loading }) {
  const { t } = useLang();
  const presets = [
    { label: t('reports.date.today'), from: today(), to: today() },
    { label: t('reports.date.thisWeek'), from: daysAgo(6), to: today() },
    { label: t('reports.date.thisMonth'), from: firstOfMonth(), to: today() },
    { label: t('reports.date.last30'), from: daysAgo(29), to: today() },
  ];
  return (
    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-slate-200/70 bg-slate-50/70">
      <div className="inline-flex items-center gap-0.5 bg-slate-200/60 p-1 rounded-xl w-full lg:w-fit overflow-x-auto">
        {presets.map(p => {
          const isCurrent = dateFrom === p.from && dateTo === p.to;
          return (
            <button
              key={p.label}
              type="button"
              onClick={() => { setDateFrom(p.from); setDateTo(p.to); }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 ${
                isCurrent
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>
      <div className="flex items-end gap-2 flex-wrap">
        <div className="flex-1 sm:flex-none min-w-[130px]">
          <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">{t('reports.date.from')}</label>
          <input type="date" value={dateFrom} max={dateTo || undefined} onChange={e => setDateFrom(e.target.value)}
            className="w-full h-9 px-3 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500" />
        </div>
        <div className="flex-1 sm:flex-none min-w-[130px]">
          <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">{t('reports.date.to')}</label>
          <input type="date" value={dateTo} min={dateFrom || undefined} onChange={e => setDateTo(e.target.value)}
            className="w-full h-9 px-3 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500" />
        </div>
        <button type="button" onClick={onSearch} disabled={loading}
          className="h-9 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors shadow-2xs shrink-0">
          {loading ? t('reports.loading') : t('reports.search')}
        </button>
      </div>
    </div>
  );
}

// ─── Excel va PDF tugmalari ────────────────────────────────────────────────────
function ExportBtns({ onExcel, onPdf, on1c }) {
  const { t } = useLang();
  const btnCls = 'inline-flex items-center gap-1.5 h-8 px-3 bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 text-slate-700 text-xs font-semibold rounded-lg transition-all shadow-2xs';
  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {onExcel && (
        <button type="button" onClick={onExcel} className={btnCls}>
          <svg className="w-3.5 h-3.5 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
          </svg>
          {t('reports.excel')}
        </button>
      )}
      {onPdf && (
        <button type="button" onClick={onPdf} className={btnCls}>
          <svg className="w-3.5 h-3.5 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
          </svg>
          {t('reports.pdf')}
        </button>
      )}
      {on1c && (
        <button type="button" onClick={on1c} className={btnCls}>
          <svg className="w-3.5 h-3.5 text-indigo-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
          {t('reports.export1c')}
        </button>
      )}
    </div>
  );
}

// ─── Spinner ───────────────────────────────────────────────────────────────────
const Spinner = () => (
  <div className="flex justify-center py-16">
    <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
  </div>
);

function MarginBar({ value, width = 'flex-1 min-w-12' }) {
  const v = Number(value || 0);
  const negative = v < 0;
  return (
    <div className="flex items-center gap-2">
      <div className={`${width} bg-slate-200 rounded-full h-1.5`}>
        <div className={`h-1.5 rounded-full transition-all ${negative ? 'bg-red-500' : 'bg-emerald-500'}`}
          style={{ width: `${Math.min(Math.abs(v), 100)}%` }} />
      </div>
      <span className={`text-xs font-bold ${negative ? 'text-red-600' : 'text-emerald-600'}`}>{pct(v)}</span>
    </div>
  );
}

// ─── Sotuvchi bonusi (T4.7): sof sotuv x foiz = komissiya (faqat hisobot) ───
const RATE_EDIT_ROLES = ['admin', 'director', 'super_admin'];

function CommissionsTab({ dateFrom, dateTo, branchId, dateFilter, tf }) {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [drafts, setDrafts] = useState({});   // { [user_id]: foiz matni }
  const canEdit = RATE_EDIT_ROLES.includes(user?.role);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = { date_from: dateFrom, date_to: dateTo };
      if (branchId) params.branch_id = branchId;
      const { data } = await api.get('/staff-reports/commissions', { params });
      setRows(data || []);
      setDrafts({});
    } catch (err) {
      toast.error(err.response?.data?.detail || tf('staff.commission.loadError', "Bonus hisobotini yuklab bo'lmadi"));
    } finally { setLoading(false); }
  }, [dateFrom, dateTo, branchId]);  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);

  const saveRate = async (r) => {
    const raw = drafts[r.user_id];
    if (raw === undefined || Number(raw) === r.percent) return;
    const v = Number(raw);
    if (raw === '' || !(v >= 0 && v <= 100)) {
      toast.error(tf('staff.commission.percentInvalid', "Foiz 0 dan 100 gacha bo'lishi kerak"));
      return;
    }
    try {
      await api.put(`/staff-reports/commission-rates/${r.user_id}`, { percent: v });
      toast.success(tf('staff.commission.saved', 'Foiz saqlandi'));
      load();
    } catch (err) {
      toast.error(err.response?.data?.detail || tf('staff.commission.saveError', "Foizni saqlab bo'lmadi"));
    }
  };

  const money = (map) => Object.entries(map || {}).map(([c, v]) => `${fmt(v.net_sales)} ${c}`).join(' · ') || '—';
  const bonus = (map) => Object.entries(map || {}).map(([c, v]) => `${fmt(v.commission)} ${c}`).join(' · ') || '—';
  const heads = [tf('reports.tab.cashier', 'Sotuvchi'), tf('staff.commission.netSales', 'Sof sotuv'),
    tf('staff.commission.percent', 'Foiz, %'), tf('staff.commission.bonus', 'Bonus')];
  return (
    <>
      <div className="px-6 py-4 border-b border-slate-100">
        <span className="text-sm font-semibold text-slate-700">{tf('staff.commission.title', 'Sotuvchi bonusi')}</span>
        <p className="text-xs text-slate-400 mt-0.5">{tf('staff.commission.note', "Sof sotuv qaytarishlar ayirilgan holda. Bu faqat hisobot: maosh yoki to'lov yozuvi yaratilmaydi.")}</p>
      </div>
      {dateFilter}
      {loading ? <Spinner /> : (
        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100">
                {heads.map(h => <th key={h} className="px-5 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {rows.map(r => (
                <tr key={r.user_id} className="hover:bg-slate-50 transition-colors">
                  <td className="px-5 py-3.5 text-sm font-semibold text-slate-800">{r.user_name}</td>
                  <td className="px-5 py-3.5 text-sm text-slate-700">{money(r.by_currency)}</td>
                  <td className="px-5 py-3.5 text-sm">
                    {canEdit ? (
                      <input type="number" min="0" max="100" step="0.01"
                        value={drafts[r.user_id] ?? r.percent}
                        onChange={e => setDrafts({ ...drafts, [r.user_id]: e.target.value })}
                        onBlur={() => saveRate(r)}
                        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                        className="w-24 px-2.5 py-1.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-400" />
                    ) : `${r.percent}%`}
                  </td>
                  <td className="px-5 py-3.5 text-sm font-bold text-emerald-600">{bonus(r.by_currency)}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={4} className="px-6 py-12 text-center text-sm text-slate-400">{tf('common.noData', "Ma'lumot yo'q")}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ─── Asosiy komponent ─────────────────────────────────────────────────────────
// Restoran xodimlari: davrdagi yopilgan cheklar, sotuv, xizmat haqi (chekka qo'yilgan foiz bo'yicha), choy puli,
// chegirma va bekor qilishlar. Oylik hisob-kitob uchun davrni "Bu oy" qilib tanlanadi.
function StaffTab({ rows, loading, dateFilter, tf, t, exportSheet, exportPdf }) {
  const sum = k => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
  const heads = [tf('restRep.waiter', 'Xodim'), tf('restRep.checks', 'Cheklar'), tf('restRep.guests', 'Mehmonlar'),
    tf('restRep.revenue', 'Sotuv'), tf('restRep.avgCheck', "O'rtacha chek"), tf('restRep.service', 'Xizmat haqi'),
    tf('restRep.tips', 'Choy puli'), tf('restRep.discounts', 'Chegirma'), tf('restRep.cancels', 'Bekorlar')];
  const cells = r => [r.name, r.checks, r.guests, fmt(r.revenue), fmt(r.avg_check), fmt(r.service), fmt(r.tips),
    fmt(r.discounts), r.cancels ? `${r.cancels} · ${fmt(r.cancel_amount)}` : '0'];
  const total = rows.length ? [tf('common.total', 'Jami'), sum('checks'), sum('guests'), fmt(sum('revenue')),
    sum('checks') ? fmt(sum('revenue') / sum('checks')) : '0', fmt(sum('service')), fmt(sum('tips')), fmt(sum('discounts')),
    `${sum('cancels')} · ${fmt(sum('cancel_amount'))}`] : null;
  const title = tf('reports.staffReportTitle', "Xodimlar hisoboti (xizmat haqi)");
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
        <span className="text-sm font-semibold text-slate-700">{title}</span>
        <ExportBtns
          onExcel={() => exportSheet(rows.map(r => Object.fromEntries(heads.map((h, i) => [h, i === 0 ? r.name : [r.checks, r.guests, r.revenue, r.avg_check, r.service, r.tips, r.discounts, r.cancels][i - 1]]))),
            title, 'xodimlar')}
          onPdf={() => exportPdf(title, heads, rows.map(cells), total, t('common.print'))}
        />
      </div>
      {dateFilter}
      {loading ? <Spinner /> : (
        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100">
                {heads.map((h, i) => (
                  <th key={h} className={`px-5 py-3.5 text-xs font-semibold text-slate-500 uppercase tracking-wider ${i ? 'text-right' : 'text-left'}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {rows.map(r => (
                <tr key={r.waiter_id ?? 'none'} className="hover:bg-slate-50">
                  {cells(r).map((c, i) => (
                    <td key={i} className={`px-5 py-3 text-sm ${i ? 'text-right text-slate-600' : 'text-left font-semibold text-slate-800'} ${i === 5 ? 'font-bold text-emerald-700' : ''}`}>{c}</td>
                  ))}
                </tr>
              ))}
              {total && (
                <tr className="bg-slate-50 font-semibold">
                  {total.map((c, i) => <td key={i} className={`px-5 py-3 text-sm ${i ? 'text-right' : 'text-left'} text-slate-800`}>{c}</td>)}
                </tr>
              )}
              {rows.length === 0 && <tr><td colSpan={heads.length} className="px-6 py-12 text-center text-sm text-slate-400">{t('common.noData')}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default function Reports() {
  const features = useCompanyFeatures();
  const { t } = useLang();
  const tf = (key, fallback) => { const v = t(key); return v === key ? fallback : v; };

  // URL orqali kelganda (masalan mahsulot kartochkasidan) — harakatlar tabi va filtrlar
  const [urlInit] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('tab') !== 'movements') return null;
    return {
      productId: params.get('product_id') || '',
      productName: params.get('product_name') || '',
      fromSell: params.get('from_sell') || '',
      ratio: params.get('ratio') || '',
    };
  });

  const [tab, setTab] = useState(urlInit ? 'movements' : 'sales');
  const [loading, setLoading] = useState(false);
  const [dateFrom, setDateFrom] = useState(today());
  const [dateTo, setDateTo] = useState(today());
  // T1.1: boshlang'ich filial — global joriy filial; header'da almashtirilsa sahifa ham ergashadi
  const { currentBranchId, version: branchVersion, canSelectAll } = useBranch();
  const [branchId, setBranchId] = useState(currentBranchId ? String(currentBranchId) : '');
  const { branches } = useBranches({ includeInactive: true });   // T3.8: yagona filial hooki
  // T2.1: o'z filiali bilan cheklangan foydalanuvchida boshlang'ich/doimiy qiymat — scope.branch_id
  const reportScope = useReportScope();
  useEffect(() => {
    if (reportScope.restricted && reportScope.branchId) setBranchId(String(reportScope.branchId));
    else setBranchId(currentBranchId ? String(currentBranchId) : '');
  }, [currentBranchId, branchVersion, reportScope.restricted, reportScope.branchId]);
  // "Filialsiz" tanlovi bo'lmagan hisobotga o'tilganda tanlov tozalanadi
  useEffect(() => {
    if (branchId === '-1' && !UNASSIGNED_TABS.has(tab)) setBranchId('');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // Ma'lumotlar
  const [salesData, setSalesData] = useState(EMPTY_SALES);
  const [salesIncludeReturns, setSalesIncludeReturns] = useState(false);
  const [expenseData, setExpenseData] = useState(null);
  const [profitData, setProfitData] = useState([]);
  const [cashierData, setCashierData] = useState([]);
  const [staffData, setStaffData] = useState([]);
  const [cashBalance, setCashBalance] = useState(null);
  const [deadStockData, setDeadStockData] = useState(null);
  const [deadMonths, setDeadMonths] = useState(6);
  const [purchasesData, setPurchasesData] = useState([]);
  const [customerDebts, setCustomerDebts] = useState(null);
  const [supplierDebts, setSupplierDebts] = useState(null);
  const [abcData, setAbcData] = useState([]);
  const [plData, setPlData] = useState(null);
  const [pnlCompareData, setPnlCompareData] = useState(null);
  const [pnlCompareError, setPnlCompareError] = useState(''); // T2.1/T2.2: 403/404 — sahifa ichidagi xabar (toast o'rniga)
  const [branchSummary, setBranchSummary] = useState(null);
  const [p1From, setP1From] = useState(firstOfLastMonth());
  const [p1To, setP1To] = useState(endOfLastMonth());
  const [p2From, setP2From] = useState(firstOfMonth());
  const [p2To, setP2To] = useState(today());
  const [pnlActiveTab, setPnlActiveTab] = useState('gross_revenue');
  const [accordionExpenses, setAccordionExpenses] = useState(true);
  const [batchData, setBatchData] = useState([]);
  const [productSalesData, setProductSalesData] = useState([]);
  const [movementsData, setMovementsData] = useState([]);
  const [movSearch, setMovSearch] = useState(urlInit?.productName || '');
  const [movRefType, setMovRefType] = useState('');
  const [movDateFrom, setMovDateFrom] = useState(urlInit ? daysAgo(29) : today());
  const [movDateTo, setMovDateTo] = useState(today());
  const [fromSellProduct, setFromSellProduct] = useState(urlInit?.fromSell || '');
  const [convRatio, setConvRatio] = useState(urlInit?.ratio || '');
  const [movProductId] = useState(urlInit?.productId || '');
  // T1.7: harakatlar ombor bo'yicha
  const [movWarehouseId, setMovWarehouseId] = useState('');
  const [warehouses, setWarehouses] = useState([]);

  const payLabel = (p) => {
    if (!p) return '—';
    const label = t(`pay.${p}`);
    return label === `pay.${p}` ? p : label;
  };

  // T2.5: eksport fayl nomi va sarlavhasi — tanlangan filial va davr bilan
  const exportInfo = () => {
    const companyWide = tf('reports.companyWide', "Butun korxona bo'yicha (filial filtri qo'llanmaydi)");
    let headerBranch = companyWide;
    let fileBranch = '';
    if (BRANCH_TABS.has(tab)) {
      if (!branchId) {
        headerBranch = t('common.allBranches');
      } else if (branchId === '-1') {
        headerBranch = fileBranch = tf('reports.unassignedBranch', 'Filialsiz');
      } else {
        const b = branches.find(x => String(x.id) === String(branchId));
        fileBranch = b ? b.name : `#${branchId}`;
        headerBranch = b && b.is_active === false ? `${b.name} ${tf('reports.closedSuffix', '(yopilgan)')}` : fileBranch;
      }
    }
    let from = dateFrom;
    let to = dateTo;
    let period = '';
    if (tab === 'movements') { from = movDateFrom; to = movDateTo; }
    else if (tab === 'pnl-compare') {
      from = p1From; to = p2To;
      period = `${p1From} — ${p1To} / ${p2From} — ${p2To}`;
    } else if (['customer-debts', 'supplier-debts', 'deadstock'].includes(tab)) { from = ''; to = ''; }
    return {
      headerBranch, fileBranch, dateFrom: from, dateTo: to,
      periodText: period || periodText(from, to), period,
      branchLabel: tf('reports.exportBranch', 'Filial'), periodLabel: tf('reports.exportPeriod', 'Davr'),
    };
  };
  const exportSheet = (rows, sheetName, prefix) => {
    const info = exportInfo();
    return saveSheet(
      rows, sheetName,
      exportFileName(prefix, { branchName: info.fileBranch, dateFrom: info.dateFrom, dateTo: info.dateTo, ext: 'xlsx' }),
      sheetHeaderRows({
        title: sheetName, branchName: info.headerBranch, dateFrom: info.dateFrom, dateTo: info.dateTo,
        period: info.period, branchLabel: info.branchLabel, periodLabel: info.periodLabel,
      }),
    );
  };
  const exportPdf = (title, headers, rows, totalsRow, printLabel) => {
    const info = exportInfo();
    const lines = [`${info.branchLabel}: ${info.headerBranch}`];
    if (info.periodText) lines.push(`${info.periodLabel}: ${info.periodText}`);
    printTable(title, headers, rows, totalsRow, printLabel, lines);
  };

  // Sotuvlar eksporti: ro'yxat kesilgan bo'lsa (limit=1000) to'liq (limit=5000) qayta so'raladi
  const SALES_EXPORT_LIMIT = 5000;
  const fetchAllSales = async () => {
    if (!salesData.truncated) return salesData.items || [];
    try {
      const p = new URLSearchParams({
        date_from: dateFrom, date_to: dateTo,
        include_returns: salesIncludeReturns ? 'true' : 'false', limit: String(SALES_EXPORT_LIMIT),
      });
      if (branchId) p.set('branch_id', branchId);
      const r = await api.get(`/reports/sales?${p}`);
      if (r.data.truncated || Number(r.data.total_count) > SALES_EXPORT_LIMIT) {
        toast.error(tf('reports.exportLimit', "Davrdagi sotuvlar soni {total} ta, eksport {limit} ta bilan cheklanadi. Davrni qisqartiring.")
          .replace('{total}', r.data.total_count).replace('{limit}', SALES_EXPORT_LIMIT));
      }
      return r.data.items || [];
    } catch (err) {
      toast.error(errMsg(err, t('reports.errorOccurred')));
      return null;
    }
  };

  // Load branches on mount
  useEffect(() => {
    api.get('/inventory/warehouses').then(r => setWarehouses(r.data || [])).catch(() => setWarehouses([]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Faqat oxirgi so'rov natijasi ekranga chiqadi (tab tez almashtirilganda eski javob ustiga yozmasin)
  const reqIdRef = useRef(0);

  const load = useCallback(async () => {
    const reqId = ++reqIdRef.current;
    const isCurrent = () => reqId === reqIdRef.current;
    const qs = (extra = {}) => {
      const p = new URLSearchParams({ date_from: dateFrom, date_to: dateTo, ...extra });
      if (branchId) p.set('branch_id', branchId);
      return '?' + p.toString();
    };
    if (tab === 'uzum-market') {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      if (tab === 'sales') {
        const r = await api.get(`/reports/sales${qs({ include_returns: salesIncludeReturns ? 'true' : 'false' })}`);
        if (isCurrent()) setSalesData({ ...EMPTY_SALES, ...r.data });
      } else if (tab === 'expenses') {
        const r = await api.get(`/reports/expenses${qs()}`);
        if (isCurrent()) setExpenseData(r.data);
      } else if (tab === 'profit') {
        const r = await api.get(`/reports/profit${qs()}`);
        if (isCurrent()) setProfitData(r.data);
      } else if (tab === 'cashier') {
        const [r, cb] = await Promise.all([
          api.get(`/reports/cashier-report${qs()}`),
          api.get(`/finance/cash-balance${qs()}`).catch(() => null),
        ]);
        if (isCurrent()) {
          setCashierData(r.data);
          setCashBalance(cb ? cb.data : null);
        }
      } else if (tab === 'staff') {
        const r = await api.get(`/restaurant/reports/summary${qs()}`);
        if (isCurrent()) setStaffData(r.data?.waiters || []);
      } else if (tab === 'deadstock') {
        const p = new URLSearchParams({ months: String(deadMonths) });
        if (branchId) p.set('branch_id', branchId);
        const r = await api.get(`/reports/dead-stock?${p}`);
        if (isCurrent()) setDeadStockData(r.data);
      } else if (tab === 'purchases') {
        const r = await api.get(`/reports/purchases${qs()}`);
        if (isCurrent()) setPurchasesData(r.data);
      } else if (tab === 'customer-debts') {
        const r = await api.get('/reports/customer-debts');
        if (isCurrent()) setCustomerDebts(r.data);
      } else if (tab === 'supplier-debts') {
        const r = await api.get('/reports/supplier-debts');
        if (isCurrent()) setSupplierDebts(r.data);
      } else if (tab === 'abc') {
        const r = await api.get(`/reports/abc-xyz${qs()}`);
        if (isCurrent()) setAbcData(r.data);
      } else if (tab === 'pl') {
        const r = await api.get(`/reports/profit-loss${qs()}`);
        if (isCurrent()) setPlData(r.data);
      } else if (tab === 'pnl-compare') {
        const p = new URLSearchParams({
          p1_from: p1From,
          p1_to: p1To,
          p2_from: p2From,
          p2_to: p2To,
        });
        if (branchId) p.set('branch_id', branchId);
        if (isCurrent()) setPnlCompareError('');
        try {
          // _suppressToast: 403/404 uchun global toast chiqmaydi — xabar sahifa ichida ko'rsatiladi
          const r = await api.get(`/reports/pnl-compare?${p}`, { _suppressToast: true });
          if (isCurrent()) setPnlCompareData(r.data);
        } catch (err) {
          // T2.5: tarifda yo'q — jadval o'rniga upgrade banneri (xato toast'i chiqmaydi)
          const d = err?.response?.data?.detail;
          const st = err?.response?.status;
          if (st === 403 && d && d.code === 'feature_not_in_tariff') {
            if (isCurrent()) setPnlCompareData({ has_access: false, rows: null });
          } else if (st === 403 || st === 404) {
            // huquq yo'q (403) yoki begona/mavjud bo'lmagan filial (404) — jimgina, sahifa ichida xabar
            if (isCurrent()) {
              setPnlCompareData(null);
              setPnlCompareError(st === 404
                ? tf('reports.pnlBranchNotFound', "Tanlangan filial topilmadi")
                : tf('reports.pnlNoAccess', "Bu hisobotni ko'rishga ruxsatingiz yo'q"));
            }
          } else {
            throw err;
          }
        }
      } else if (tab === 'branches') {
        const r = await api.get(`/reports/branch-summary?${new URLSearchParams({ date_from: dateFrom, date_to: dateTo })}`);
        if (isCurrent()) setBranchSummary(r.data);
      } else if (tab === 'batches') {
        const r = await api.get(`/reports/batches${qs()}`);
        if (isCurrent()) setBatchData(r.data);
      } else if (tab === 'product-sales') {
        const r = await api.get(`/reports/product-sales${qs()}`);
        if (isCurrent()) setProductSalesData(r.data);
      } else if (tab === 'movements') {
        const p = new URLSearchParams({ date_from: movDateFrom, date_to: movDateTo, limit: String(MOV_LIMIT) });
        if (movSearch) p.set('search', movSearch);
        if (movRefType) p.set('reference_type', movRefType);
        if (movProductId) p.set('product_id', movProductId);
        if (branchId) p.set('branch_id', branchId);
        if (movWarehouseId) p.set('warehouse_id', movWarehouseId);
        const r = await api.get(`/inventory/movements?${p}`);
        if (isCurrent()) setMovementsData(r.data);
      }
    } catch (err) {
      if (!isCurrent()) return;
      // T2.1: boshqa filial hisobotiga ruxsat yo'q (cheklangan menejer) — tushunarli xabar
      const noBranchAccess = err?.response?.status === 403 && /hisobotiga ruxsat/.test(String(err?.response?.data?.detail || ''));
      toast.error(noBranchAccess
        ? tf('reports.noAccessBranch', "Bu filial hisobotiga ruxsatingiz yo'q")
        : errMsg(err, t('reports.errorOccurred')));
      // Eski ma'lumot yangi filtr natijasidek ko'rinib qolmasin
      const reset = {
        sales: () => setSalesData(EMPTY_SALES),
        expenses: () => setExpenseData(null),
        profit: () => setProfitData([]),
        cashier: () => { setCashierData([]); setCashBalance(null); },
        staff: () => setStaffData([]),
        deadstock: () => setDeadStockData(null),
        purchases: () => setPurchasesData([]),
        'customer-debts': () => setCustomerDebts(null),
        'supplier-debts': () => setSupplierDebts(null),
        abc: () => setAbcData([]),
        pl: () => setPlData(null),
        'pnl-compare': () => setPnlCompareData(null),
        branches: () => setBranchSummary(null),
        batches: () => setBatchData([]),
        'product-sales': () => setProductSalesData([]),
        movements: () => setMovementsData([]),
      };
      reset[tab]?.();
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [tab, dateFrom, dateTo, branchId, salesIncludeReturns, deadMonths, movDateFrom, movDateTo, movSearch, movRefType, movProductId, movWarehouseId, p1From, p1To, p2From, p2To, t]);

  // Tab, filial va tab ichidagi tanlovlar o'zgarganda avtomatik yuklash;
  // sana va qidiruv filtrlari "Qidiruv" tugmasi bilan qo'llanadi.
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; }, [load]);
  useEffect(() => { loadRef.current(); }, [tab, branchId, salesIncludeReturns, deadMonths, movWarehouseId, p1From, p1To, p2From, p2To]);

  const allTabs = [
    { key: 'sales', group: 'finance', label: t('reports.tab.sales'), icon: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2' },
    { key: 'profit', group: 'finance', label: t('reports.tab.profit'), icon: 'M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138 3.42 3.42 0 00-.806-1.946 3.42 3.42 0 010-4.438 3.42 3.42 0 00.806-1.946 3.42 3.42 0 013.138-3.138z' },
    { key: 'pl', group: 'finance', label: t('reports.tab.pl'), icon: 'M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z' },
    { key: 'pnl-compare', group: 'finance', label: t('reports.tab.pnlCompare'), icon: 'M3 6l3 18h12l3-18H3zm15 4H6m9 4H9m7 4H8' },
    ...(canSelectAll ? [{ key: 'branches', group: 'finance', label: t('reports.tab.branches'), icon: 'M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4' }] : []),
    { key: 'expenses', group: 'finance', label: t('reports.tab.expenses'), icon: 'M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z' },
    { key: 'cashier', group: 'people', label: t('reports.tab.cashier'), icon: 'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z' },
    { key: 'staff', group: 'people', label: tf('reports.tab.staff', 'Xodimlar'), icon: 'M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z' },
    { key: 'commissions', group: 'people', label: tf('staff.commission.title', 'Sotuvchi bonusi'), icon: 'M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z' },
    { key: 'customer-debts', group: 'people', label: t('reports.tab.customerDebts'), icon: 'M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z' },
    { key: 'supplier-debts', group: 'people', label: t('reports.tab.supplierDebts'), icon: 'M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4' },
    { key: 'purchases', group: 'people', label: t('reports.tab.purchases'), icon: 'M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z' },
    { key: 'abc', group: 'inventory', label: t('reports.tab.abc'), icon: 'M7 12l3-3 3 3 4-4M8 21l4-4 4 4M3 4h18M4 4h16v12a1 1 0 01-1 1H5a1 1 0 01-1-1V4z' },
    { key: 'product-sales', group: 'inventory', label: t('reports.tab.productSales'), icon: 'M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z' },
    { key: 'batches', group: 'inventory', label: t('reports.tab.batches'), icon: 'M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4' },
    { key: 'deadstock', group: 'inventory', label: t('reports.tab.deadstock'), icon: 'M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z' },
    { key: 'movements', group: 'inventory', label: t('reports.tab.movements'), icon: 'M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4' },
    ...(features?.uzum_market
      ? [{ key: 'uzum-market', group: 'marketplace', label: tf('reports.tab.uzumMarket', 'Uzum Market'), icon: 'M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z' }]
      : []),
  ];
  // Restoranda: sotuvchi bonusi, ABC (o'rniga menyu muhandisligi), partiyalar va mahsulot sotuvlari (o'rniga taomlar
  // hisoboti) Restoran hisobotlarida
  // Xodimlar (xizmat haqi, cheklar, choy puli): restoran cheklari bo'yicha, shuning uchun faqat restoranda
  const tabs = features?.restaurant ? allTabs.filter(x => !['commissions', 'abc', 'batches', 'product-sales'].includes(x.key)) : allTabs.filter(x => x.key !== 'staff');
  const REPORT_GROUPS = [
    { key: 'finance', label: tf('reports.group.finance', 'Sotuv va Moliya') },
    { key: 'people', label: tf('reports.group.people', 'Xodimlar va Qarzlar') },
    { key: 'inventory', label: tf('reports.group.inventory', 'Ombor va Tovar') },
    { key: 'marketplace', label: tf('reports.group.marketplace', 'Marketpleys') },
  ].filter(g => tabs.some(tb => tb.group === g.key));
  const activeGroupKey = tabs.find(tb => tb.key === tab)?.group || REPORT_GROUPS[0]?.key || 'finance';
  const groupTabs = tabs.filter(tb => tb.group === activeGroupKey);

  const dateFilter = <DateFilter dateFrom={dateFrom} dateTo={dateTo} setDateFrom={setDateFrom} setDateTo={setDateTo} onSearch={load} loading={loading} />;
  const uzsNote = <p className="text-xs text-slate-400 mt-0.5">{t('reports.uzsNote')}</p>;

  return (
    <div className="reports-shell space-y-5">
      <style>{`
        .reports-shell table { font-variant-numeric: tabular-nums; }
        .reports-shell table thead th {
          background-color: #f8fafc;
          color: #64748b;
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 0.04em;
          border-bottom: 1px solid #e2e8f0;
          white-space: nowrap;
        }
        .reports-shell table tbody td {
          font-size: 13px;
          vertical-align: middle;
        }
      `}</style>

      {/* Executive Header + Scope Control */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">{t('reports.title')}</h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">{t('reports.subtitle')}</p>
        </div>

        {branches.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {reportScope.restricted && (
              <span className="text-[11px] font-semibold text-sky-700 bg-sky-50 border border-sky-200 px-2.5 py-1.5 rounded-xl">
                {tf('reports.scopeRestricted', "Faqat o'z filialingiz hisoboti")}
              </span>
            )}
            <div className={`inline-flex items-center gap-2 bg-white border rounded-xl px-3 py-1.5 shadow-2xs transition-colors ${
              BRANCH_TABS.has(tab) ? 'border-slate-200' : 'border-slate-200/70 bg-slate-50 opacity-85'
            }`}>
              <svg className="w-4 h-4 text-slate-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-2 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
              </svg>
              <span className="text-xs font-semibold text-slate-500">{t('reports.branchLabel')}</span>
              <BranchSelect
                value={branchId}
                onChange={setBranchId}
                branches={branches}
                allLabel={t('common.allBranches')}
                allowUnassigned={UNASSIGNED_TABS.has(tab)}
                disabled={!BRANCH_TABS.has(tab)}
                className="bg-transparent text-xs sm:text-sm font-semibold text-slate-800 focus:outline-none cursor-pointer pr-1 disabled:cursor-not-allowed"
              />
              {BRANCH_TABS.has(tab) ? (
                branchId && !reportScope.restricted && (
                  <button
                    type="button"
                    onClick={() => setBranchId('')}
                    className="text-[11px] font-semibold text-slate-400 hover:text-slate-700 pl-1.5 border-l border-slate-200"
                  >
                    {t('admin.dict.clear') || 'Tozalash'}
                  </button>
                )
              ) : (
                <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-md">
                  {tf('reports.companyWideShort', 'Butun korxona')}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Top Category Switcher */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="inline-flex items-center gap-1 bg-slate-200/60 p-1 rounded-xl w-full sm:w-fit overflow-x-auto">
          {REPORT_GROUPS.map(g => {
            const isActiveGroup = g.key === activeGroupKey;
            const gCount = tabs.filter(tb => tb.group === g.key).length;
            return (
              <button
                key={g.key}
                type="button"
                onClick={() => {
                  const firstTab = tabs.find(tb => tb.group === g.key);
                  if (firstTab && g.key !== activeGroupKey) setTab(firstTab.key);
                }}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-all ${
                  isActiveGroup
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{g.label}</span>
                <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded-md ${
                  isActiveGroup ? 'bg-slate-900 text-white' : 'bg-slate-300/60 text-slate-600'
                }`}>
                  {gCount}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Executive Workspace Card */}
      <div className="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">
        {/* Sub-report Underline Navigation */}
        <div className="px-4 sm:px-6 border-b border-slate-200/80 bg-white flex items-center gap-1 overflow-x-auto">
          {groupTabs.map(tb => (
            <TabBtn key={tb.key} label={tb.label} icon={tb.icon} active={tab === tb.key} onClick={() => setTab(tb.key)} />
          ))}
        </div>

        {/* ── Sotuvlar ── */}
        {tab === 'sales' && (() => {
          const items = salesData.items || [];
          const summary = salesData.summary || {};
          const hasReturns = Object.keys(summary.returns_by_currency || {}).length > 0;
          const STATUS_BADGE = {
            partial_refund: { label: t('reports.status.partialRefund'), cls: 'bg-amber-50 text-amber-700' },
            refunded: { label: t('reports.status.refunded'), cls: 'bg-slate-100 text-slate-600' },
          };
          const badgeFor = (s) => (s.type === 'return'
            ? { label: t('reports.status.return'), cls: 'bg-red-50 text-red-600' }
            : STATUS_BADGE[s.status]);
          return (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
              <span className="text-sm font-semibold text-slate-700">{t('reports.salesListTitle')}</span>
              <ExportBtns
                onExcel={async () => {
                  const all = await fetchAllSales();
                  if (!all) return;
                  exportSheet(all.map(s => ({
                  [t('reports.th.number')]: s.number,
                  [t('reports.th.type')]: badgeFor(s)?.label || '',
                  [t('reports.th.cashier')]: s.cashier_name,
                  [t('sale.customer')]: s.customer_name || '',
                  [t('reports.th.amount')]: s.total_amount,
                  [t('reports.th.currency')]: s.currency_code,
                  [t('reports.th.discount')]: s.discount_amount,
                  [t('reports.th.payment')]: payLabel(s.payment_type),
                  [t('reports.th.date')]: new Date(s.created_at).toLocaleString('uz-UZ'),
                })), t('reports.tab.sales'), 'sotuvlar');
                }}
                onPdf={async () => {
                  const all = await fetchAllSales();
                  if (!all) return;
                  exportPdf(t('reports.salesReportTitle'),
                  [t('reports.th.number'), t('reports.th.cashier'), t('reports.th.amount'), t('reports.th.payment'), t('reports.th.date')],
                  all.map(s => [s.number, s.cashier_name, fmtRowDebt(s.total_amount, s.currency_code), payLabel(s.payment_type), new Date(s.created_at).toLocaleDateString('uz-UZ')]),
                  ['', t('reports.total'), fmtDebt(summary.net_by_currency), '', ''],
                  t('common.print')
                  );
                }}
                on1c={async () => {
                  try {
                    const saveAs = await loadSaveAs();
                    const params = new URLSearchParams({ date_from: dateFrom, date_to: dateTo, format: 'csv', include_returns: 'true' });
                    if (branchId) params.set('branch_id', branchId);
                    const r = await api.get(`/reports/1c-export?${params}`, { responseType: 'blob' });
                    const info = exportInfo();
                    saveAs(r.data, exportFileName('1c_export', { branchName: info.fileBranch, dateFrom: info.dateFrom, dateTo: info.dateTo, ext: 'csv' }));
                  } catch (err) {
                    toast.error(errMsg(err, t('reports.errorOccurred')));
                  }
                }}
              />
            </div>
            {dateFilter}
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 border-b border-slate-100">
              <label className="inline-flex items-center gap-2 text-sm text-slate-600 cursor-pointer select-none">
                <input type="checkbox" checked={salesIncludeReturns} onChange={e => setSalesIncludeReturns(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500" />
                {t('reports.includeReturns')}
              </label>
              {salesData.truncated && (
                <span className="text-xs font-medium text-amber-700 bg-amber-50 px-3 py-1 rounded-lg">
                  {t('reports.truncatedWarning', { shown: items.length, total: salesData.total_count })}
                </span>
              )}
            </div>
            {loading ? <Spinner /> : (
              <>
                <div className="overflow-x-auto">
                  <table className="min-w-full">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-100">
                        {[t('reports.th.number'), t('reports.th.cashier'), t('reports.th.amount'), t('reports.th.discount'), t('reports.th.payment'), t('reports.th.date')].map(h => (
                          <th key={h} className="px-5 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {items.map(s => {
                        const isReturn = s.type === 'return';
                        const badge = badgeFor(s);
                        return (
                          <tr key={s.id} className={`transition-colors ${isReturn ? 'bg-red-50/30 hover:bg-red-50/60' : 'hover:bg-slate-50'}`}>
                            <td className="px-5 py-3.5 text-sm">
                              <span className="font-mono font-semibold text-blue-600">{s.number}</span>
                              {badge && <span className={`ml-2 inline-flex px-1.5 py-0.5 rounded text-[10px] font-bold ${badge.cls}`}>{badge.label}</span>}
                            </td>
                            <td className="px-5 py-3.5 text-sm text-slate-700">{s.cashier_name}</td>
                            <td className={`px-5 py-3.5 text-sm font-semibold ${isReturn ? 'text-red-600' : 'text-slate-800'}`}>{fmtRowDebt(s.total_amount, s.currency_code)}</td>
                            <td className="px-5 py-3.5 text-sm text-slate-500">{s.discount_amount > 0 ? fmtRowDebt(s.discount_amount, s.currency_code) : '—'}</td>
                            <td className="px-5 py-3.5">
                              <span className="inline-flex px-2 py-0.5 bg-blue-50 text-blue-600 text-xs font-medium rounded-lg">{payLabel(s.payment_type)}</span>
                            </td>
                            <td className="px-5 py-3.5 text-sm text-slate-400">{new Date(s.created_at).toLocaleString('uz-UZ')}</td>
                          </tr>
                        );
                      })}
                      {items.length === 0 && <tr><td colSpan={6} className="px-6 py-12 text-center text-sm text-slate-400">{t('common.noData')}</td></tr>}
                    </tbody>
                  </table>
                </div>
                {(items.length > 0 || hasReturns) && (
                  <div className="px-6 py-3 border-t border-slate-100 flex flex-wrap justify-between gap-x-6 gap-y-1 text-sm text-slate-500 bg-slate-50">
                    <span>{t('reports.totalSalesCount', { count: salesData.total_count ?? items.length })}</span>
                    <div className="flex flex-wrap gap-x-5 gap-y-1">
                      <span>{t('reports.summary.sales')}: <strong className="text-slate-700">{fmtDebt(summary.sales_by_currency)}</strong></span>
                      <span>{t('reports.summary.returns')}: <strong className="text-orange-600">{fmtDebt(summary.returns_by_currency)}</strong></span>
                      <span>{t('reports.summary.net')}: <strong className="text-emerald-600">{fmtDebt(summary.net_by_currency)}</strong></span>
                    </div>
                  </div>
                )}
              </>
            )}
          </>
          );
        })()}

        {/* ── Foyda (mahsulot bo'yicha) ── */}
        {tab === 'profit' && (() => {
          const totalRevenue = sumBy(profitData, 'revenue');
          const totalCost = sumBy(profitData, 'cost');
          const totalProfit = sumBy(profitData, 'profit');
          const totalMargin = totalRevenue > 0 ? totalProfit / totalRevenue * 100 : 0;
          return (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
              <div>
                <span className="text-sm font-semibold text-slate-700">{t('reports.profitByProductTitle')}</span>
                {uzsNote}
              </div>
              <ExportBtns
                onExcel={() => exportSheet(profitData.map(r => ({
                  [t('reports.th.product')]: r.product_name, 'SKU': r.sku, [t('reports.th.category')]: r.category_name,
                  [t('reports.th.sold')]: r.qty_sold, [t('reports.th.revenue')]: r.revenue, [t('reports.th.cost')]: r.cost,
                  [t('reports.th.profit')]: r.profit, [t('reports.th.marginPct')]: r.margin_pct,
                })), t('reports.th.profit'), 'foyda')}
                onPdf={() => exportPdf(t('reports.profitByProductTitle'),
                  [t('reports.th.product'), t('reports.th.category'), t('reports.th.sold'), t('reports.th.revenue'), t('reports.th.cost'), t('reports.th.profit'), t('reports.th.margin')],
                  profitData.map(r => [r.product_name, r.category_name, fmt(r.qty_sold), fmtS(r.revenue), fmtS(r.cost), fmtS(r.profit), pct(r.margin_pct)]),
                  [t('reports.total'), '', fmt(sumBy(profitData, 'qty_sold')), fmtS(totalRevenue), fmtS(totalCost), fmtS(totalProfit), pct(totalMargin)],
                  t('common.print')
                )}
              />
            </div>
            {dateFilter}
            {loading ? <Spinner /> : (
              <div className="overflow-x-auto">
                <table className="min-w-full">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-100">
                      {[t('reports.th.product'), t('reports.th.category'), t('reports.th.sold'), t('reports.th.revenue'), t('reports.th.cost'), t('reports.th.profit'), t('reports.th.margin')].map(h => (
                        <th key={h} className="px-5 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {profitData.map((r, i) => (
                      <tr key={r.product_id} className={i % 2 ? 'bg-slate-50/50 hover:bg-slate-100 transition-colors' : 'bg-white hover:bg-slate-50 transition-colors'}>
                        <td className="px-5 py-3.5 text-sm font-medium text-slate-800">{r.product_name}</td>
                        <td className="px-5 py-3.5"><span className="text-xs px-2 py-0.5 bg-blue-50 text-blue-600 rounded-lg">{r.category_name}</span></td>
                        <td className="px-5 py-3.5 text-sm text-slate-600">{fmt(r.qty_sold)}</td>
                        <td className="px-5 py-3.5 text-sm font-semibold text-slate-800">{fmtS(r.revenue)}</td>
                        <td className="px-5 py-3.5 text-sm text-slate-500">{fmtS(r.cost)}</td>
                        <td className={`px-5 py-3.5 text-sm font-semibold ${r.profit < 0 ? 'text-red-600' : 'text-emerald-600'}`}>{fmtS(r.profit)}</td>
                        <td className="px-5 py-3.5"><MarginBar value={r.margin_pct} /></td>
                      </tr>
                    ))}
                    {profitData.length === 0 && <tr><td colSpan={7} className="px-6 py-12 text-center text-sm text-slate-400">{t('common.noData')}</td></tr>}
                  </tbody>
                  {profitData.length > 0 && (
                    <tfoot>
                      <tr className="bg-blue-50 font-bold">
                        <td className="px-5 py-3 text-sm text-slate-700">{t('reports.total')}</td>
                        <td />
                        <td className="px-5 py-3 text-sm">{fmt(sumBy(profitData, 'qty_sold'))}</td>
                        <td className="px-5 py-3 text-sm">{fmtS(totalRevenue)}</td>
                        <td className="px-5 py-3 text-sm">{fmtS(totalCost)}</td>
                        <td className={`px-5 py-3 text-sm ${totalProfit < 0 ? 'text-red-600' : 'text-emerald-600'}`}>{fmtS(totalProfit)}</td>
                        <td className="px-5 py-3 text-sm">{pct(totalMargin)}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </>
          );
        })()}

        {/* ── Mahsulotlar (Sotuv) ── */}
        {tab === 'product-sales' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
              <div>
                <span className="text-sm font-semibold text-slate-700">{t('reports.productSalesReportTitle')}</span>
                {uzsNote}
              </div>
              <ExportBtns
                onExcel={() => exportSheet(productSalesData.map(r => ({
                  [t('reports.th.product')]: r.product_name, 'SKU': r.sku,
                  [t('reports.th.soldQty')]: r.sold_qty, [t('reports.th.returnedQty')]: r.returned_qty, [t('reports.th.netQty')]: r.total_qty,
                  [t('reports.th.revenue')]: r.total_revenue, [t('reports.th.profit')]: r.total_profit,
                })), t('reports.tab.productSales'), 'mahsulot_sotuv')}
              />
            </div>
            {dateFilter}
            {loading ? <Spinner /> : (
              <div className="overflow-x-auto">
                <table className="min-w-full">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-100">
                      {[t('reports.th.product'), 'SKU', t('reports.th.soldQty'), t('reports.th.returnedQty'), t('reports.th.netQty'), t('reports.th.revenue'), t('reports.th.profit')].map(h => (
                        <th key={h} className="px-5 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {productSalesData.map((r, i) => (
                      <tr key={r.product_id} className={i % 2 ? 'bg-slate-50/50 hover:bg-slate-100 transition-colors' : 'bg-white hover:bg-slate-50 transition-colors'}>
                        <td className="px-5 py-3.5 text-sm font-medium text-slate-800">{r.product_name}</td>
                        <td className="px-5 py-3.5 text-sm font-mono text-blue-600">{r.sku}</td>
                        <td className="px-5 py-3.5 text-sm text-slate-600">{fmt(r.sold_qty)}</td>
                        <td className="px-5 py-3.5 text-sm text-orange-600">{r.returned_qty > 0 ? fmt(r.returned_qty) : '—'}</td>
                        <td className="px-5 py-3.5 text-sm text-slate-700 font-bold">{fmt(r.total_qty)}</td>
                        <td className="px-5 py-3.5 text-sm font-semibold text-emerald-600">{fmtS(r.total_revenue)}</td>
                        <td className={`px-5 py-3.5 text-sm font-semibold ${r.total_profit < 0 ? 'text-red-600' : 'text-blue-600'}`}>{fmtS(r.total_profit)}</td>
                      </tr>
                    ))}
                    {productSalesData.length === 0 && <tr><td colSpan={7} className="px-6 py-12 text-center text-sm text-slate-400">{t('common.noData')}</td></tr>}
                  </tbody>
                  {productSalesData.length > 0 && (
                    <tfoot>
                      <tr className="bg-blue-50 font-bold">
                        <td className="px-5 py-3 text-sm text-slate-700">{t('reports.total')}</td>
                        <td />
                        <td className="px-5 py-3 text-sm">{fmt(sumBy(productSalesData, 'sold_qty'))}</td>
                        <td className="px-5 py-3 text-sm text-orange-600">{fmt(sumBy(productSalesData, 'returned_qty'))}</td>
                        <td className="px-5 py-3 text-sm">{fmt(sumBy(productSalesData, 'total_qty'))}</td>
                        <td className="px-5 py-3 text-sm text-emerald-600">{fmtS(sumBy(productSalesData, 'total_revenue'))}</td>
                        <td className="px-5 py-3 text-sm text-blue-600">{fmtS(sumBy(productSalesData, 'total_profit'))}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </>
        )}

        {/* ── Mahsulot harakatlari ── */}
        {tab === 'movements' && (() => {
          // Operatsiya nomi reference_type bo'yicha (bazadagi haqiqiy qiymatlar), yo'nalish — qoldiq o'zgarishidan
          const REF_LABELS = {
            purchase_order: t('reports.op.inPurchase'),
            manual_receive: t('reports.op.manualReceive'),
            return_from_customer: t('reports.op.returnCustomer'),
            customer_return: t('reports.op.returnCustomer'),
            sale_refund: t('reports.op.returnCustomer'),
            sale: t('reports.tab.sales'),
            chiqim: t('reports.op.expense'),
            chiqim_revert: t('reports.op.expenseRevert'),
            return_to_supplier: t('reports.op.returnSupplier'),
            return_revert: t('reports.op.returnRevert'),
            revision: t('warehouse.inventory'),
            inventory_count: t('warehouse.inventory'),
            adjustment: t('reports.op.adjustment'),
            batch_write_off: t('reports.op.writeOff'),
            auto_batch_write_off: t('reports.op.writeOff'),
          };
          const TRANSFER_REFS = new Set(['stock_transfer', 'transfer', 'transfer_in', 'transfer_out']);
          const getOp = (m) => {
            const rt = m.reference_type || '';
            const delta = movementDelta(m);
            const color = delta > 0
              ? { bg: 'bg-emerald-100', text: 'text-emerald-700' }
              : delta < 0 ? { bg: 'bg-orange-100', text: 'text-orange-700' } : { bg: 'bg-slate-100', text: 'text-slate-600' };
            let label;
            if (TRANSFER_REFS.has(rt) || m.type === 'TRANSFER_IN' || m.type === 'TRANSFER_OUT') {
              label = delta < 0 ? t('reports.op.transferOut') : t('reports.op.transferIn');
            } else if (REF_LABELS[rt]) {
              label = REF_LABELS[rt];
            } else if (m.type === 'ADJUST') {
              label = t('reports.op.adjustment');
            } else if (m.type === 'RETURN') {
              label = t('reports.op.returnGeneric');
            } else if (rt) {
              label = rt.replace(/_/g, ' ');
            } else {
              label = delta < 0 ? t('reports.op.expense') : t('reports.op.receive');
            }
            return { label, ...color };
          };

          const REF_TYPES = [
            { v: '', l: t('reports.op.allOperations') },
            { v: 'purchase_order', l: t('reports.op.inPurchase') },
            { v: 'sale', l: t('reports.tab.sales') },
            { v: 'chiqim', l: t('reports.op.expense') },
            { v: 'return_to_supplier', l: t('reports.op.returnSupplierFull') },
            { v: 'return_from_customer', l: t('reports.op.returnCustomer') },
            { v: 'adjustment', l: t('reports.op.adjustment') },
            { v: 'inventory_count', l: t('warehouse.inventory') },
            { v: 'transfer', l: t('reports.op.transfer') },
          ];
          const inCount = movementsData.filter(m => movementDelta(m) > 0).length;
          const outCount = movementsData.filter(m => movementDelta(m) < 0).length;
          return (
            <>
              {/* Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
                <span className="text-sm font-bold text-slate-700">{`📦 ${t('reports.movementsReportTitle')}`}</span>
                <button onClick={() => exportSheet(movementsData.map(m => ({
                    [t('reports.th.date')]: new Date(m.created_at).toLocaleString('uz-UZ'),
                    [t('reports.th.operation')]: getOp(m).label,
                    [t('reports.th.product')]: m.product_name,
                    'SKU': m.product_sku || '',
                    [t('reports.th.qtyBefore')]: Number(m.qty_before),
                    [t('reports.th.change')]: movementDelta(m),
                    [t('reports.th.qtyAfter')]: Number(m.qty_after),
                    [t('reports.th.contragent')]: m.contragent_name || '',
                    [t('movements.warehouse')]: m.warehouse_name || '',
                    [t('reports.th.unit')]: m.product_unit || t('reports.unitPiece'),
                    [t('reports.th.user')]: m.user_name || '',
                  })), t('reports.tab.movements'), 'mahsulot_harakatlar')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-sm font-semibold rounded-xl transition-colors">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                  {t('reports.excel')}
                </button>
              </div>

              {/* Tarkibi mahsulot banner */}
              {fromSellProduct && (
                <div className="mx-6 mt-4 mb-1 bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-amber-100 flex items-center justify-center shrink-0 mt-0.5">
                    <svg className="w-5 h-5 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <p className="font-bold text-amber-800 text-sm">
                      {t('reports.virtualProductBanner', { name: fromSellProduct })}
                    </p>
                    <p className="text-amber-700 text-sm mt-0.5">
                      {t('reports.virtualProductSoldFrom')} <strong>«{movSearch}»</strong>{t('reports.virtualProductDeducted')}
                      {t('reports.virtualProductBelow')} <strong>«{movSearch}»</strong>{t('reports.virtualProductAllMovements')}
                    </p>
                    <div className="flex items-center gap-2 mt-2">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-100 text-amber-700 text-xs font-bold rounded-lg">
                        {fromSellProduct}
                      </span>
                      <svg className="w-4 h-4 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 8l4 4m0 0l-4 4m4-4H3" />
                      </svg>
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-100 text-emerald-700 text-xs font-bold rounded-lg">
                        {movSearch}
                      </span>
                      {convRatio && (
                        <span className="text-xs text-amber-600 ml-1">
                          {t('reports.ratioLabel', { ratio: convRatio })}
                        </span>
                      )}
                    </div>
                  </div>
                  <button onClick={() => { setFromSellProduct(''); setConvRatio(''); }}
                    className="text-amber-400 hover:text-amber-600 p-1 rounded-lg hover:bg-amber-100 transition-colors shrink-0">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              )}

              {/* Filtrlar */}
              <div className="px-6 py-4 border-b border-slate-100 bg-slate-50/50 space-y-3">
                <div className="flex flex-wrap gap-2">
                  {[
                    { l: t('reports.date.today'), f: today(), to: today() },
                    { l: t('reports.date.thisWeek'), f: daysAgo(6), to: today() },
                    { l: t('reports.date.thisMonth'), f: firstOfMonth(), to: today() },
                    { l: t('reports.date.last30'), f: daysAgo(29), to: today() },
                  ].map(p => (
                    <button key={p.l} onClick={() => { setMovDateFrom(p.f); setMovDateTo(p.to); }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                        movDateFrom === p.f && movDateTo === p.to
                          ? 'bg-blue-100 text-blue-700' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}>{p.l}</button>
                  ))}
                </div>
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">{t('reports.dateFromLabel')}</label>
                    <input type="date" value={movDateFrom} max={movDateTo || undefined} onChange={e => setMovDateFrom(e.target.value)}
                      className="px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">{t('reports.dateToLabel')}</label>
                    <input type="date" value={movDateTo} min={movDateFrom || undefined} onChange={e => setMovDateTo(e.target.value)}
                      className="px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">{t('product.title')}</label>
                    <input value={movSearch} onChange={e => setMovSearch(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') load(); }}
                      placeholder={t('reports.namePlaceholder')}
                      className="px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 w-44" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">{t('reports.operationTypeLabel')}</label>
                    <select value={movRefType} onChange={e => setMovRefType(e.target.value)}
                      className="px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white">
                      {REF_TYPES.map(r => <option key={r.v} value={r.v}>{r.l}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">{t('movements.warehouse')}</label>
                    <select value={movWarehouseId} onChange={e => setMovWarehouseId(e.target.value)}
                      className="px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white">
                      <option value="">{t('movements.allWarehouses')}</option>
                      {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </select>
                  </div>
                  <button onClick={load} disabled={loading}
                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-bold rounded-xl transition-colors">
                    {loading ? t('reports.loading') : `🔍 ${t('reports.search')}`}
                  </button>
                </div>
              </div>

              {/* Summary */}
              {movementsData.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 px-4 sm:px-6 py-4 border-b border-slate-100 bg-slate-50/40">
                  {[
                    { l: t('reports.totalMovements'), v: `${movementsData.length} ${t('common.item')}`, cls: 'text-slate-600' },
                    { l: t('reports.inCount'), v: `${inCount} ${t('common.item')}`, cls: 'text-emerald-600' },
                    { l: t('reports.outCount'), v: `${outCount} ${t('common.item')}`, cls: 'text-red-600' },
                  ].map(c => (
                    <div key={c.l} className="bg-white rounded-xl border border-slate-100 p-4 flex items-center gap-3 shadow-sm">
                      <div>
                        <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{c.l}</div>
                        <div className={`text-xl font-black ${c.cls} mt-0.5`}>{c.v}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {movementsData.length >= MOV_LIMIT && (
                <div className="px-6 py-2 border-b border-slate-100 text-xs font-medium text-amber-700 bg-amber-50">
                  {t('reports.movementsTruncated', { limit: MOV_LIMIT })}
                </div>
              )}

              {/* Jadval */}
              {loading ? <Spinner /> : (
                <div className="overflow-x-auto">
                  <table className="min-w-full">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-100">
                        {['#', t('reports.th.date'), t('reports.th.operation'), t('reports.productNameLabel'), t('reports.th.qtyBefore'), t('reports.th.change'), t('reports.th.qtyAfter'), t('reports.th.contragent'), t('movements.warehouse'), t('reports.th.unit'), t('reports.whoLabel')].map(h => (
                          <th key={h} className="px-4 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {movementsData.map((m, i) => {
                        const op = getOp(m);
                        const delta = movementDelta(m);
                        const qAfter = Number(m.qty_after);
                        return (
                          <tr key={m.id} className="hover:bg-slate-50 transition-colors">
                            <td className="px-4 py-3 text-xs text-slate-400">{i + 1}</td>
                            <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                              {new Date(m.created_at).toLocaleString('uz-UZ')}
                            </td>
                            <td className="px-4 py-3">
                              <span className={`inline-flex px-2 py-0.5 rounded-lg text-xs font-bold ${op.bg} ${op.text}`}>
                                {op.label}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <div className="text-sm font-medium text-slate-800">{m.product_name}</div>
                              {m.product_sku && <div className="text-xs text-blue-500 font-mono">{m.product_sku}</div>}
                              {m.reason && (() => {
                                // "(Dumba → Butun qo'y x1.0000)" formatdan sell mahsulot nomini ajratib olamiz
                                const match = m.reason.match(/\(([^→→]+)[→→]/);
                                const sellName = match ? match[1].trim() : null;
                                return sellName ? (
                                  <div className="flex items-center gap-1 mt-0.5">
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-amber-50 border border-amber-200 text-amber-700 text-[10px] font-bold rounded">
                                      <span>⤷</span>
                                      <span>{sellName}</span>
                                    </span>
                                  </div>
                                ) : null;
                              })()}
                            </td>

                            <td className="px-4 py-3 text-sm text-slate-600 tabular-nums">{fmt(m.qty_before)}</td>
                            <td className="px-4 py-3">
                              <span className={`text-sm font-bold tabular-nums ${delta < 0 ? 'text-red-500' : delta > 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                                {delta > 0 ? '+' : delta < 0 ? '−' : ''}{fmt(Math.abs(delta))}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <span className={`text-sm font-bold tabular-nums ${qAfter < 0 ? 'text-red-600' : qAfter === 0 ? 'text-slate-400' : 'text-slate-800'}`}>
                                {fmt(qAfter)}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-sm text-slate-500 max-w-[140px] truncate">
                              {m.contragent_name || <span className="text-slate-300">—</span>}
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">{m.warehouse_name || <span className="text-slate-300">—</span>}</td>
                            <td className="px-4 py-3 text-xs text-slate-400">{m.product_unit || t('reports.unitPiece')}</td>
                            <td className="px-4 py-3 text-xs text-slate-400">{m.user_name || '—'}</td>
                          </tr>
                        );
                      })}
                      {movementsData.length === 0 && (
                        <tr><td colSpan={11} className="px-6 py-12 text-center text-sm text-slate-400">{t('reports.noDataChangeFilters')}</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          );
        })()}


        {tab === 'pl' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
              <div>
                <span className="text-sm font-semibold text-slate-700">{t('reports.plReportTitle')}</span>
                {uzsNote}
              </div>
              <ExportBtns
                onPdf={() => {
                  if (!plData) return;
                  exportPdf(t('reports.plTitleWithPeriod', { from: plData.period?.from, to: plData.period?.to }),
                    [t('reports.th.indicator'), t('reports.th.amount'), t('reports.th.percent')],
                    [
                      [t('reports.pl.grossRevenue'), fmtS(plData.gross_revenue), ''],
                      [t('reports.pl.returns'), fmtS(plData.returns), ''],
                      [t('reports.pl.netRevenue'), fmtS(plData.revenue), '100%'],
                      [t('reports.pl.cogsFifo'), fmtS(plData.cogs), pct(plData.revenue > 0 ? plData.cogs / plData.revenue * 100 : 0)],
                      [t('finance.grossProfit'), fmtS(plData.gross_profit), pct(plData.gross_margin_pct)],
                      [tf('reports.pl.otherIncome', 'Boshqa kirim'), fmtS(plData.other_income || 0), ''],
                      [t('reports.pl.expensesNegative'), fmtS(plData.expenses?.total), ''],
                      ...(plData.expenses?.by_category || []).map(c => [`  • ${c.name}`, fmtS(c.total), '']),
                      [t('finance.netProfit'), fmtS(plData.net_profit), pct(plData.net_margin_pct)],
                    ],
                    null,
                    t('common.print')
                  );
                }}
              />
            </div>
            {dateFilter}
            {loading ? <Spinner /> : plData ? (
              <div className="p-6 max-w-2xl">
                <p className="text-sm text-slate-500 mb-5">{t('finance.period')} <strong>{plData.period?.from}</strong> — <strong>{plData.period?.to}</strong></p>
                <div className="space-y-2">
                  {/* Ayiriladigan qatorlar (−) yorlig'i bilan musbat ko'rsatiladi; natija qatorlari o'z ishorasi bilan */}
                  {[
                    { label: t('reports.pl.grossRevenue'), value: plData.gross_revenue, cls: 'text-slate-800', pctV: null, bg: '' },
                    { label: t('reports.pl.returns'), value: plData.returns, cls: 'text-orange-500', pctV: plData.gross_revenue > 0 ? plData.returns / plData.gross_revenue * 100 : 0, bg: '' },
                    { label: t('reports.pl.netRevenue'), value: plData.revenue, signed: true, cls: 'font-semibold text-slate-800', pctV: 100, bg: 'bg-slate-50' },
                    { label: t('reports.pl.cogsFifo'), value: plData.cogs, cls: 'text-red-500', pctV: plData.revenue > 0 ? plData.cogs / plData.revenue * 100 : 0, bg: '' },
                    { label: t('finance.grossProfit'), value: plData.gross_profit, signed: true, cls: `font-bold ${plData.gross_profit >= 0 ? 'text-blue-600' : 'text-red-600'}`, pctV: plData.gross_margin_pct, bg: 'bg-blue-50' },
                    { label: tf('reports.pl.otherIncome', 'Boshqa kirim'), value: plData.other_income || 0, cls: 'text-emerald-600', pctV: plData.revenue > 0 ? (plData.other_income || 0) / plData.revenue * 100 : 0, bg: '' },
                    { label: t('reports.pl.expensesNegative'), value: plData.expenses?.total || 0, cls: 'text-red-500', pctV: plData.revenue > 0 ? (plData.expenses?.total || 0) / plData.revenue * 100 : 0, bg: '' },
                    { label: t('finance.netProfit'), value: plData.net_profit, signed: true, cls: `font-bold ${plData.net_profit >= 0 ? 'text-emerald-600' : 'text-red-600'}`, pctV: plData.net_margin_pct, bg: plData.net_profit >= 0 ? 'bg-emerald-50' : 'bg-red-50' },
                  ].map(row => (
                    <div key={row.label} className={`flex items-center justify-between p-3 rounded-xl ${row.bg || 'border border-slate-100'}`}>
                      <span className={`text-sm ${row.cls}`}>{row.label}</span>
                      <div className="flex items-center gap-4">
                        <span className="text-xs text-slate-400">{row.pctV != null ? pct(row.pctV) : ''}</span>
                        <span className={`text-sm font-semibold ${row.cls} min-w-32 text-right`}>
                          {row.signed && (row.value ?? 0) < 0 ? '−' : ''}{fmtS(Math.abs(row.value ?? 0))}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
                {plData.expenses?.by_category?.length > 0 && (
                  <div className="mt-6">
                    <p className="text-sm font-semibold text-slate-600 mb-3">{t('finance.expenseByCategory')}</p>
                    <div className="space-y-1.5">
                      {plData.expenses.by_category.map(c => (
                        <div key={c.name} className="flex items-center justify-between text-sm px-3 py-2 rounded-lg bg-slate-50">
                          <span className="text-slate-600">{c.name}</span>
                          <span className="font-medium text-red-500">{fmtS(c.total)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : <div className="py-12 text-center text-sm text-slate-400">{t('common.noData')}</div>}
          </>
        )}

        {/* ── Filiallar taqqoslash (konsolidatsiya) ── */}
        {tab === 'branches' && (() => {
          const d = branchSummary;
          const bsRows = d ? [...(d.rows || []), ...(d.unassigned ? [d.unassigned] : []), ...(d.total ? [d.total] : [])] : [];
          const isTotal = (r) => !!d && r === d.total;
          const nameOf = (r) => {
            if (isTotal(r)) return t('reports.total');
            if (r.branch_id === -1) return tf('reports.unassigned', 'Filialsiz');
            return r.is_active === false ? `${r.branch_name} ${tf('reports.closedSuffix', '(yopilgan)')}` : r.branch_name;
          };
          const cols = [
            [tf('reports.exportBranch', 'Filial'), null],
            [tf('reports.bs.revenue', 'Tushum'), 'gross_revenue'],
            [t('reports.th.salesCount'), 'check_count'],
            [t('reports.th.avgCheck'), 'avg_check'],
            [t('reports.th.returns'), 'returns'],
            [t('reports.grossProfit'), 'gross_profit'],
            [t('reports.tab.expenses'), 'expenses'],
            [t('reports.netProfit'), 'net_profit'],
          ];
          const bsTitle = tf('reports.bs.title', 'Filiallar taqqoslash (konsolidatsiya)');
          return (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
              <div>
                <span className="text-base font-bold text-slate-800">{bsTitle}</span>
                {uzsNote}
              </div>
              <ExportBtns
                onExcel={() => d && exportSheet(bsRows.map(r => Object.fromEntries(
                  cols.map(([h, k]) => [h, k ? r[k] : nameOf(r)]))), t('reports.tab.branches'), 'filiallar')}
                onPdf={() => d && exportPdf(bsTitle,
                  cols.map(([h]) => h),
                  bsRows.map(r => cols.map(([, k]) => (k ? fmt(r[k]) : nameOf(r)))),
                  null, t('common.print'))}
              />
            </div>
            {dateFilter}
            {d && d.reconciled === false && (
              <div className="mx-6 mt-4 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-medium text-amber-800">
                {tf('reports.reconcileWarning', "Diqqat: filiallar yig'indisi butun korxona natijasiga teng emas. Ba'zi yozuvlar hech bir guruhga bog'lanmagan.")}
              </div>
            )}
            {loading ? <Spinner /> : d ? (
              <>
                <div className="overflow-x-auto">
                  <table className="min-w-full">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-100">
                        {cols.map(([h], i) => (
                          <th key={h} className={`px-5 py-3.5 text-xs font-semibold text-slate-500 uppercase tracking-wider ${i === 0 ? 'text-left' : 'text-right'}`}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {bsRows.map(r => (
                        <tr key={isTotal(r) ? 'total' : r.branch_id}
                          className={isTotal(r) ? 'bg-sky-50 font-bold' : r.branch_id === -1 ? 'bg-slate-50/60 text-slate-500 italic' : 'hover:bg-slate-50'}>
                          {cols.map(([h, k], i) => (
                            <td key={h} className={`px-5 py-3.5 text-sm tabular-nums ${i === 0 ? 'text-left text-slate-800' : 'text-right'} ${k === 'net_profit' && Number(r[k]) < 0 ? 'text-red-600' : ''}`}>
                              {k ? fmt(r[k]) : nameOf(r)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="px-6 py-3 text-xs text-slate-400">{tf('reports.bs.debtNote', "Qarz ustuni hozircha qo'shilmagan: qarz modeli filial kesimida yuritilmaydi.")}</p>
              </>
            ) : <div className="py-12 text-center text-sm text-slate-400">{t('common.noData')}</div>}
          </>
          );
        })()}

        {/* ── P&L Solishtirish (Ikki davr tahlili) ── */}
        {tab === 'pnl-compare' && (
          <>
            {/* Header + Export */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
              <div>
                <span className="text-base font-bold text-slate-800">{`⚖️ ${t('reports.pnlCompareTitle')}`}</span>
                {uzsNote}
              </div>
              <ExportBtns
                onExcel={() => {
                  if (!pnlCompareData?.rows) return;
                  const d = pnlCompareData;
                  const rows = [
                    { [t('reports.th.indicator')]: t('reports.realization'), [t('reports.p1Label')]: d.rows.gross_revenue?.p1, [t('reports.p2Label')]: d.rows.gross_revenue?.p2, [t('reports.diffAmount')]: d.rows.gross_revenue?.diff, [t('reports.diffPercent')]: d.rows.gross_revenue?.diff_pct ? `${d.rows.gross_revenue.diff_pct}%` : '—' },
                    { [t('reports.th.indicator')]: t('reports.cogs'), [t('reports.p1Label')]: d.rows.cogs?.p1, [t('reports.p2Label')]: d.rows.cogs?.p2, [t('reports.diffAmount')]: d.rows.cogs?.diff, [t('reports.diffPercent')]: d.rows.cogs?.diff_pct ? `${d.rows.cogs.diff_pct}%` : '—' },
                    { [t('reports.th.indicator')]: t('reports.returns'), [t('reports.p1Label')]: d.rows.returns?.p1, [t('reports.p2Label')]: d.rows.returns?.p2, [t('reports.diffAmount')]: d.rows.returns?.diff, [t('reports.diffPercent')]: d.rows.returns?.diff_pct ? `${d.rows.returns.diff_pct}%` : '—' },
                    { [t('reports.th.indicator')]: t('reports.returnsCost'), [t('reports.p1Label')]: d.rows.returns_cost?.p1, [t('reports.p2Label')]: d.rows.returns_cost?.p2, [t('reports.diffAmount')]: d.rows.returns_cost?.diff, [t('reports.diffPercent')]: d.rows.returns_cost?.diff_pct ? `${d.rows.returns_cost.diff_pct}%` : '—' },
                    { [t('reports.th.indicator')]: t('reports.netRealization'), [t('reports.p1Label')]: d.rows.net_revenue?.p1, [t('reports.p2Label')]: d.rows.net_revenue?.p2, [t('reports.diffAmount')]: d.rows.net_revenue?.diff, [t('reports.diffPercent')]: d.rows.net_revenue?.diff_pct ? `${d.rows.net_revenue.diff_pct}%` : '—' },
                    { [t('reports.th.indicator')]: t('reports.grossProfit'), [t('reports.p1Label')]: d.rows.gross_profit?.p1, [t('reports.p2Label')]: d.rows.gross_profit?.p2, [t('reports.diffAmount')]: d.rows.gross_profit?.diff, [t('reports.diffPercent')]: d.rows.gross_profit?.diff_pct ? `${d.rows.gross_profit.diff_pct}%` : '—' },
                    { [t('reports.th.indicator')]: t('reports.grossMargin'), [t('reports.p1Label')]: `${d.rows.gross_margin_pct?.p1}%`, [t('reports.p2Label')]: `${d.rows.gross_margin_pct?.p2}%`, [t('reports.diffAmount')]: `${d.rows.gross_margin_pct?.diff}%`, [t('reports.diffPercent')]: '—' },
                    { [t('reports.th.indicator')]: t('reports.otherIncome'), [t('reports.p1Label')]: d.rows.other_income?.p1, [t('reports.p2Label')]: d.rows.other_income?.p2, [t('reports.diffAmount')]: d.rows.other_income?.diff, [t('reports.diffPercent')]: d.rows.other_income?.diff_pct ? `${d.rows.other_income.diff_pct}%` : '—' },
                    { [t('reports.th.indicator')]: t('reports.totalIndirectExpenses'), [t('reports.p1Label')]: d.rows.total_indirect_expenses?.p1, [t('reports.p2Label')]: d.rows.total_indirect_expenses?.p2, [t('reports.diffAmount')]: d.rows.total_indirect_expenses?.diff, [t('reports.diffPercent')]: d.rows.total_indirect_expenses?.diff_pct ? `${d.rows.total_indirect_expenses.diff_pct}%` : '—' },
                    ...(d.expense_categories || []).map(c => ({
                      [t('reports.th.indicator')]: `  • ${c.name}`, [t('reports.p1Label')]: c.p1, [t('reports.p2Label')]: c.p2, [t('reports.diffAmount')]: c.diff, [t('reports.diffPercent')]: c.diff_pct ? `${c.diff_pct}%` : '—'
                    })),
                    { [t('reports.th.indicator')]: t('reports.netProfit'), [t('reports.p1Label')]: d.rows.net_profit?.p1, [t('reports.p2Label')]: d.rows.net_profit?.p2, [t('reports.diffAmount')]: d.rows.net_profit?.diff, [t('reports.diffPercent')]: d.rows.net_profit?.diff_pct ? `${d.rows.net_profit.diff_pct}%` : '—' },
                    { [t('reports.th.indicator')]: t('reports.netMargin'), [t('reports.p1Label')]: `${d.rows.net_margin_pct?.p1}%`, [t('reports.p2Label')]: `${d.rows.net_margin_pct?.p2}%`, [t('reports.diffAmount')]: `${d.rows.net_margin_pct?.diff}%`, [t('reports.diffPercent')]: '—' },
                  ];
                  exportSheet(rows, 'P&L_Solishtirish', 'pnl_solishtirish');
                }}
                onPdf={() => {
                  if (!pnlCompareData?.rows) return;
                  const d = pnlCompareData;
                  const printRows = [
                    [t('reports.realization'), fmtS(d.rows.gross_revenue?.p1), fmtS(d.rows.gross_revenue?.p2), fmtS(d.rows.gross_revenue?.diff), d.rows.gross_revenue?.diff_pct ? `${d.rows.gross_revenue.diff_pct}%` : '—'],
                    [t('reports.cogs'), fmtS(d.rows.cogs?.p1), fmtS(d.rows.cogs?.p2), fmtS(d.rows.cogs?.diff), d.rows.cogs?.diff_pct ? `${d.rows.cogs.diff_pct}%` : '—'],
                    [t('reports.returns'), fmtS(d.rows.returns?.p1), fmtS(d.rows.returns?.p2), fmtS(d.rows.returns?.diff), d.rows.returns?.diff_pct ? `${d.rows.returns.diff_pct}%` : '—'],
                    [t('reports.returnsCost'), fmtS(d.rows.returns_cost?.p1), fmtS(d.rows.returns_cost?.p2), fmtS(d.rows.returns_cost?.diff), d.rows.returns_cost?.diff_pct ? `${d.rows.returns_cost.diff_pct}%` : '—'],
                    [t('reports.netRealization'), fmtS(d.rows.net_revenue?.p1), fmtS(d.rows.net_revenue?.p2), fmtS(d.rows.net_revenue?.diff), d.rows.net_revenue?.diff_pct ? `${d.rows.net_revenue.diff_pct}%` : '—'],
                    [t('reports.grossProfit'), fmtS(d.rows.gross_profit?.p1), fmtS(d.rows.gross_profit?.p2), fmtS(d.rows.gross_profit?.diff), d.rows.gross_profit?.diff_pct ? `${d.rows.gross_profit.diff_pct}%` : '—'],
                    [t('reports.grossMargin'), `${d.rows.gross_margin_pct?.p1}%`, `${d.rows.gross_margin_pct?.p2}%`, `${d.rows.gross_margin_pct?.diff}%`, '—'],
                    [t('reports.otherIncome'), fmtS(d.rows.other_income?.p1), fmtS(d.rows.other_income?.p2), fmtS(d.rows.other_income?.diff), d.rows.other_income?.diff_pct ? `${d.rows.other_income.diff_pct}%` : '—'],
                    [t('reports.totalIndirectExpenses'), fmtS(d.rows.total_indirect_expenses?.p1), fmtS(d.rows.total_indirect_expenses?.p2), fmtS(d.rows.total_indirect_expenses?.diff), d.rows.total_indirect_expenses?.diff_pct ? `${d.rows.total_indirect_expenses.diff_pct}%` : '—'],
                    [t('reports.netProfit'), fmtS(d.rows.net_profit?.p1), fmtS(d.rows.net_profit?.p2), fmtS(d.rows.net_profit?.diff), d.rows.net_profit?.diff_pct ? `${d.rows.net_profit.diff_pct}%` : '—'],
                    [t('reports.netMargin'), `${d.rows.net_margin_pct?.p1}%`, `${d.rows.net_margin_pct?.p2}%`, `${d.rows.net_margin_pct?.diff}%`, '—'],
                  ];
                  exportPdf(t('reports.pnlCompareTitle'),
                    [t('reports.th.indicator'), `${t('reports.p1Label')} (${p1From} — ${p1To})`, `${t('reports.p2Label')} (${p2From} — ${p2To})`, t('reports.diffAmount'), t('reports.diffPercent')],
                    printRows, null, t('common.print')
                  );
                }}
              />
            </div>

            {/* Presets and Date Controls */}
            <div className="px-6 py-4 border-b border-slate-100 bg-slate-50/60 space-y-3">
              <div className="flex flex-wrap gap-2 items-center">
                <span className="text-xs font-bold text-slate-400 uppercase tracking-wider mr-1">Shablonlar:</span>
                {[
                  {
                    l: t('reports.presetMonth'),
                    set: () => { setP1From(firstOfLastMonth()); setP1To(endOfLastMonth()); setP2From(firstOfMonth()); setP2To(today()); }
                  },
                  {
                    l: t('reports.preset30Days'),
                    set: () => { setP1From(daysAgo(59)); setP1To(daysAgo(30)); setP2From(daysAgo(29)); setP2To(today()); }
                  },
                  {
                    l: t('reports.presetYear'),
                    set: () => {
                      const y = new Date().getFullYear();
                      setP1From(`${y - 1}-01-01`); setP1To(`${y - 1}-12-31`);
                      setP2From(`${y}-01-01`); setP2To(today());
                    }
                  },
                ].map(p => (
                  <button key={p.l} onClick={p.set}
                    className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-700 transition-all shadow-xs cursor-pointer">
                    {p.l}
                  </button>
                ))}
              </div>

              {/* 2 Date Pickers side by side */}
              <div className="flex flex-wrap items-end gap-4 pt-1">
                {/* 1-davr */}
                <div className="flex items-center gap-2 bg-blue-50/60 border border-blue-200/80 rounded-2xl p-2 px-3">
                  <span className="text-xs font-bold text-blue-700 flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                    {t('reports.p1Label')}:
                  </span>
                  <input type="date" value={p1From} max={p1To || undefined} onChange={e => setP1From(e.target.value)}
                    className="px-2.5 py-1.5 bg-white border border-blue-200 rounded-xl text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-400" />
                  <span className="text-xs text-slate-400">—</span>
                  <input type="date" value={p1To} min={p1From || undefined} onChange={e => setP1To(e.target.value)}
                    className="px-2.5 py-1.5 bg-white border border-blue-200 rounded-xl text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-400" />
                </div>

                {/* 2-davr */}
                <div className="flex items-center gap-2 bg-indigo-50/60 border border-indigo-200/80 rounded-2xl p-2 px-3">
                  <span className="text-xs font-bold text-indigo-700 flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-indigo-500"></span>
                    {t('reports.p2Label')}:
                  </span>
                  <input type="date" value={p2From} max={p2To || undefined} onChange={e => setP2From(e.target.value)}
                    className="px-2.5 py-1.5 bg-white border border-indigo-200 rounded-xl text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-400" />
                  <span className="text-xs text-slate-400">—</span>
                  <input type="date" value={p2To} min={p2From || undefined} onChange={e => setP2To(e.target.value)}
                    className="px-2.5 py-1.5 bg-white border border-indigo-200 rounded-xl text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-400" />
                </div>

                <button onClick={load} disabled={loading}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold rounded-xl transition-all shadow-md shadow-blue-200 flex items-center gap-1.5 cursor-pointer">
                  {loading ? <Spinner /> : `🔍 ${t('reports.search')}`}
                </button>
              </div>
            </div>

            {/* Access upgrade promo note */}
            {pnlCompareData && pnlCompareData.has_access === false && (
              <div className="mx-6 mt-4 p-4 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="text-2xl">💡</span>
                  <div>
                    <h4 className="text-xs font-bold text-amber-900">{tf('reports.pnlNotInTariff', "Bu hisobot tarifingizda yo'q. Foydalanish uchun tarifni yangilang.")}</h4>
                  </div>
                </div>
                <a href="/admin/tariffs" className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl whitespace-nowrap shadow-xs">
                  Tariflarni ko'rish
                </a>
              </div>
            )}

            {/* T2.1/T2.2: 403/404 — sahifa ichidagi qisqa xabar */}
            {!loading && !pnlCompareData && pnlCompareError && (
              <div className="mx-6 mt-4 p-4 rounded-2xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">{pnlCompareError}</div>
            )}

            {loading ? <Spinner /> : pnlCompareData && pnlCompareData.has_access === false ? null : pnlCompareData ? (
              <div className="p-6 space-y-6">
                {/* 4 Top KPI Cards */}
                {pnlCompareData.tabs && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {[
                      { key: 'gross_revenue', label: t('reports.realization'), data: pnlCompareData.tabs.gross_revenue, icon: '💰', color: 'blue' },
                      { key: 'returns', label: t('reports.returns'), data: pnlCompareData.tabs.returns, icon: '↩️', color: 'orange' },
                      { key: 'net_revenue', label: t('reports.netRealization'), data: pnlCompareData.tabs.net_revenue, icon: '📈', color: 'emerald' },
                      { key: 'gross_profit', label: t('reports.grossProfit'), data: pnlCompareData.tabs.gross_profit, icon: '🏆', color: 'indigo' },
                    ].map(card => {
                      const isGood = card.data.status === 'good';
                      const isBad = card.data.status === 'bad';
                      return (
                        <div key={card.key}
                          className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm hover:border-blue-300 transition-all flex flex-col justify-between">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
                              <span>{card.icon}</span> {card.label}
                            </span>
                            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                              isGood ? 'bg-emerald-100 text-emerald-700' : isBad ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-500'
                            }`}>
                              {card.data.diff_pct !== null ? `${card.data.diff_pct > 0 ? '+' : ''}${card.data.diff_pct}%` : '—'}
                            </span>
                          </div>
                          <div className="mt-3">
                            <div className="text-xl font-black text-slate-800">{fmtS(card.data.p2)}</div>
                            <div className="flex items-center justify-between mt-1 text-[11px] text-slate-400">
                              <span>1-davr: {fmtS(card.data.p1)}</span>
                              <span className={`font-semibold ${isGood ? 'text-emerald-600' : isBad ? 'text-rose-600' : 'text-slate-500'}`}>
                                {card.data.diff > 0 ? '+' : ''}{fmtS(card.data.diff)}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Comparative Table */}
                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
                  <div className="overflow-x-auto">
                    <table className="min-w-full">
                      <thead>
                        <tr className="bg-slate-50/80 border-b border-slate-200">
                          <th className="px-5 py-3.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">{t('reports.th.indicator')}</th>
                          <th className="px-5 py-3.5 text-right text-xs font-bold text-blue-600 uppercase tracking-wider">{t('reports.p1Label')}</th>
                          <th className="px-5 py-3.5 text-right text-xs font-bold text-indigo-600 uppercase tracking-wider">{t('reports.p2Label')}</th>
                          <th className="px-5 py-3.5 text-right text-xs font-bold text-slate-700 uppercase tracking-wider">{t('reports.diffAmount')}</th>
                          <th className="px-5 py-3.5 text-right text-xs font-bold text-slate-700 uppercase tracking-wider">{t('reports.diffPercent')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(() => {
                          const r = pnlCompareData.rows;
                          const renderRow = (label, metric, opts = {}) => {
                            if (!metric) return null;
                            const isGood = metric.status === 'good';
                            const isBad = metric.status === 'bad';
                            const bgCls = opts.highlight === 'primary' ? 'bg-blue-50/50 font-bold' :
                                          opts.highlight === 'emerald' ? 'bg-emerald-50/60 font-black' :
                                          opts.highlight === 'sub' ? 'bg-slate-50/60 font-semibold' : 'hover:bg-slate-50/50';
                            return (
                              <tr key={label} className={`${bgCls} transition-colors`}>
                                <td className={`px-5 py-3.5 text-sm ${opts.indent ? 'pl-9 text-slate-600' : 'text-slate-800'}`}>
                                  {opts.indent && <span className="text-slate-300 mr-2">•</span>}
                                  {label}
                                </td>
                                <td className="px-5 py-3.5 text-sm text-right tabular-nums text-slate-600">
                                  {opts.isPct ? `${metric.p1}%` : fmtS(metric.p1)}
                                </td>
                                <td className="px-5 py-3.5 text-sm text-right tabular-nums text-slate-800 font-semibold">
                                  {opts.isPct ? `${metric.p2}%` : fmtS(metric.p2)}
                                </td>
                                <td className={`px-5 py-3.5 text-sm text-right tabular-nums font-bold ${
                                  isGood ? 'text-emerald-600' : isBad ? 'text-rose-600' : 'text-slate-500'
                                }`}>
                                  {metric.diff > 0 ? '+' : ''}{opts.isPct ? `${metric.diff}%` : fmtS(metric.diff)}
                                </td>
                                <td className="px-5 py-3.5 text-sm text-right">
                                  <span className={`inline-block px-2 py-0.5 text-xs font-bold rounded-lg tabular-nums ${
                                    isGood ? 'bg-emerald-100 text-emerald-700' : isBad ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-500'
                                  }`}>
                                    {metric.diff_pct !== null ? `${metric.diff_pct > 0 ? '+' : ''}${metric.diff_pct}%` : '—'}
                                  </span>
                                </td>
                              </tr>
                            );
                          };

                          return (
                            <>
                              {renderRow(t('reports.realization'), r.gross_revenue)}
                              {renderRow(`(−) ${t('reports.cogs')}`, r.cogs)}
                              {renderRow(`(−) ${t('reports.returns')}`, r.returns)}
                              {renderRow(`(+) ${t('reports.returnsCost')}`, r.returns_cost)}
                              {renderRow(t('reports.netRealization'), r.net_revenue, { highlight: 'sub' })}
                              {renderRow(t('reports.grossProfit'), r.gross_profit, { highlight: 'primary' })}
                              {renderRow(t('reports.grossMargin'), r.gross_margin_pct, { isPct: true })}
                              {renderRow(t('reports.otherIncome'), r.other_income)}

                              {/* Bilvosita Xarajatlar (Akkordeon Header) */}
                              <tr onClick={() => setAccordionExpenses(prev => !prev)}
                                className="bg-slate-100/70 hover:bg-slate-200/60 cursor-pointer transition-colors border-y border-slate-200">
                                <td colSpan={5} className="px-5 py-3 text-xs font-bold text-slate-700 flex items-center justify-between">
                                  <span className="flex items-center gap-2">
                                    <span className="text-sm">{accordionExpenses ? '▼' : '▶'}</span>
                                    <span>📁 {t('reports.indirectExpenses')}</span>
                                    <span className="text-slate-400 font-normal">({pnlCompareData.expense_categories?.length || 0} ta modda)</span>
                                  </span>
                                  <span className="text-slate-500 text-[11px] font-semibold underline">
                                    {accordionExpenses ? 'Yopish' : 'Tafsilotlarni ochish'}
                                  </span>
                                </td>
                              </tr>

                              {/* Expandable Expense Categories */}
                              {accordionExpenses && (pnlCompareData.expense_categories || []).map(cat => (
                                renderRow(cat.name, cat, { indent: true })
                              ))}

                              {/* Jami Bilvosita xarajatlar */}
                              {renderRow(`(−) ${t('reports.totalIndirectExpenses')}`, r.total_indirect_expenses, { highlight: 'sub' })}

                              {/* Sof Foyda */}
                              {renderRow(`🏆 ${t('reports.netProfit')}`, r.net_profit, { highlight: 'emerald' })}
                              {renderRow(`📊 ${t('reports.netMargin')}`, r.net_margin_pct, { isPct: true, highlight: 'emerald' })}
                            </>
                          );
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            ) : <div className="py-16 text-center text-sm text-slate-400">{t('common.noData')}</div>}
          </>
        )}

        {/* ── Kassir hisoboti ── */}
        {tab === 'cashier' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
              <span className="text-sm font-semibold text-slate-700">{t('reports.cashierReportTitle')}</span>
              <ExportBtns
                onExcel={() => exportSheet(cashierData.map(r => ({
                  [t('shift.cashier')]: r.cashier_name, [t('reports.th.salesCount')]: r.sales_count,
                  [t('reports.th.returns')]: r.returns_count, [`${t('reports.th.returns')} (${t('reports.th.amount')})`]: fmtDebt(r.returns_amount),
                  [t('reports.th.totalAmount')]: fmtDebt(r.total_amount), [t('reports.th.avgCheck')]: fmtDebt(r.avg_check), [t('reports.th.discount')]: fmtDebt(r.total_discount),
                })), t('shift.cashier'), 'kassir')}
                onPdf={() => exportPdf(t('reports.cashierReportTitle'),
                  [t('shift.cashier'), t('reports.th.salesCount'), t('reports.th.returns'), t('reports.th.totalAmount'), t('reports.th.avgCheck')],
                  cashierData.map(r => [r.cashier_name, r.sales_count, r.returns_count ? `${r.returns_count} (${fmtDebt(r.returns_amount)})` : '0', fmtDebt(r.total_amount), fmtDebt(r.avg_check)]),
                  null,
                  t('common.print')
                )}
              />
            </div>
            {cashBalance && (
              <div className="grid grid-cols-2 gap-4 px-6 py-4 border-b border-slate-100 bg-linear-to-r from-slate-50 to-blue-50/30">
                <div className="bg-white rounded-xl p-4 border border-emerald-100 shadow-sm">
                  <div className="text-xs font-bold text-emerald-600 uppercase tracking-widest mb-1">{t('reports.totalIncome')}</div>
                  <div className="text-2xl font-black text-emerald-600">{fmtDebt(cashBalance.income_by_currency || {})}</div>
                </div>
                <div className="bg-white rounded-xl p-4 border border-red-100 shadow-sm">
                  <div className="text-xs font-bold text-red-500 uppercase tracking-widest mb-1">{t('reports.totalExpense')}</div>
                  <div className="text-2xl font-black text-red-500">{fmtDebt(cashBalance.expense_by_currency || {})}</div>
                </div>
              </div>
            )}
            {dateFilter}
            {loading ? <Spinner /> : (
              <div className="overflow-x-auto">
                <table className="min-w-full">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-100">
                      {['#', t('shift.cashier'), t('reports.th.salesCount'), t('reports.th.returns'), t('reports.th.totalAmount'), t('reports.th.avgCheck'), t('reports.th.discount')].map(h => (
                        <th key={h} className="px-5 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {cashierData.map((r, i) => (
                      <tr key={r.cashier_id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-5 py-3.5">
                          <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                            i === 0 ? 'bg-amber-100 text-amber-700' : i === 1 ? 'bg-slate-100 text-slate-600' : 'bg-slate-50 text-slate-400'
                          }`}>{i + 1}</span>
                        </td>
                        <td className="px-5 py-3.5 text-sm font-semibold text-slate-800">{r.cashier_name}</td>
                        <td className="px-5 py-3.5 text-sm text-slate-600">{r.sales_count} {t('common.item')}</td>
                        <td className="px-5 py-3.5 text-sm text-orange-600">
                          {r.returns_count > 0 ? `${r.returns_count} ${t('common.item')} · ${fmtDebt(r.returns_amount)}` : '—'}
                        </td>
                        <td className="px-5 py-3.5 text-sm font-bold text-emerald-600">{fmtDebt(r.total_amount)}</td>
                        <td className="px-5 py-3.5 text-sm text-slate-500">{fmtDebt(r.avg_check)}</td>
                        <td className="px-5 py-3.5 text-sm text-slate-500">{fmtDebt(r.total_discount)}</td>
                      </tr>
                    ))}
                    {cashierData.length === 0 && <tr><td colSpan={7} className="px-6 py-12 text-center text-sm text-slate-400">{t('common.noData')}</td></tr>}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {tab === 'staff' && (
          <StaffTab rows={staffData} loading={loading} dateFilter={dateFilter} tf={tf} t={t} exportSheet={exportSheet} exportPdf={exportPdf} />
        )}

        {tab === 'commissions' && (
          <CommissionsTab dateFrom={dateFrom} dateTo={dateTo} branchId={branchId} dateFilter={dateFilter} tf={tf} />
        )}

        {/* ── O'lik stok ── */}
        {tab === 'deadstock' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
              <span className="text-sm font-semibold text-slate-700">{t('reports.deadStockTitle')}</span>
              <ExportBtns
                onExcel={() => {
                  if (!deadStockData) return;
                  exportSheet(deadStockData.items.map(i => ({
                    [t('reports.th.product')]: i.product_name, 'SKU': i.sku,
                    [t('reports.th.qty')]: i.quantity, [t('reports.th.cost')]: i.cost_price, [t('reports.th.value')]: i.value,
                    [t('reports.th.lastSold')]: i.last_sold_at ? new Date(i.last_sold_at).toLocaleDateString('uz-UZ') : t('reports.neverSold'),
                  })), t('reports.tab.deadstock'), 'olik_stok');
                }}
                onPdf={() => {
                  if (!deadStockData) return;
                  exportPdf(t('reports.deadStockReportTitle'),
                    [t('reports.th.product'), 'SKU', t('reports.th.qty'), t('reports.th.cost'), t('reports.th.value'), t('reports.th.lastSold')],
                    deadStockData.items.map(i => [i.product_name, i.sku, fmt(i.quantity), fmtS(i.cost_price), fmtS(i.value),
                      i.last_sold_at ? new Date(i.last_sold_at).toLocaleDateString('uz-UZ') : t('reports.neverSold')]),
                    [t('reports.total'), '', '', '', fmtS(deadStockData.total_value), ''],
                    t('common.print')
                  );
                }}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 px-6 py-4 border-b border-slate-100 bg-slate-50/50">
              <span className="text-xs font-medium text-slate-500 mr-1">{t('reports.termLabel')}:</span>
              {DEAD_MONTHS.map(n => (
                <button key={n} onClick={() => setDeadMonths(n)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                    deadMonths === n ? 'bg-blue-100 text-blue-700' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}>{n} {t('reports.monthsUnit')}</button>
              ))}
            </div>
            {loading ? <Spinner /> : deadStockData ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 sm:p-6 border-b border-slate-100 bg-slate-50/40">
                  <div className="bg-blue-50 rounded-xl p-4">
                    <div className="text-xs font-semibold text-blue-500 mb-1">{t('product.totalProducts')}</div>
                    <div className="text-2xl font-bold text-blue-700">{deadStockData.total_items} {t('common.item')}</div>
                  </div>
                  <div className="bg-amber-50 rounded-xl p-4">
                    <div className="text-xs font-semibold text-amber-600 mb-1">{t('reports.totalValue')}</div>
                    <div className="text-2xl font-bold text-amber-700">{fmtS(deadStockData.total_value)}</div>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-4">
                    <div className="text-xs font-semibold text-slate-500 mb-1">{t('reports.termLabel')}</div>
                    <div className="text-2xl font-bold text-slate-700">{deadStockData.months} {t('reports.monthsUnit')}</div>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-100">
                        {[t('reports.th.product'), 'SKU', t('reports.th.qty'), t('reports.th.cost'), t('reports.th.value'), t('reports.th.lastSold')].map(h => (
                          <th key={h} className="px-5 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {deadStockData.items.map((i) => (
                        <tr key={i.product_id} className="hover:bg-slate-50 transition-colors">
                          <td className="px-5 py-3.5 text-sm font-medium text-slate-800">{i.product_name}</td>
                          <td className="px-5 py-3.5 text-sm font-mono text-blue-600">{i.sku}</td>
                          <td className="px-5 py-3.5 text-sm text-slate-600">{fmt(i.quantity)}</td>
                          <td className="px-5 py-3.5 text-sm text-slate-500">{fmtS(i.cost_price)}</td>
                          <td className="px-5 py-3.5 text-sm font-semibold text-blue-600">{fmtS(i.value)}</td>
                          <td className="px-5 py-3.5 text-sm text-slate-400">
                            {i.last_sold_at ? new Date(i.last_sold_at).toLocaleDateString('uz-UZ') : t('reports.neverSold')}
                          </td>
                        </tr>
                      ))}
                      {deadStockData.items.length === 0 && (
                        <tr><td colSpan={6} className="px-6 py-12 text-center text-sm text-emerald-600">{t('reports.noDeadStock')}</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            ) : null}
          </>
        )}

        {/* ── Xarajatlar ── */}
        {tab === 'expenses' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
              <span className="text-sm font-semibold text-slate-700">{t('reports.expensesReportTitle')}</span>
              <ExportBtns
                onExcel={() => {
                  if (!expenseData) return;
                  exportSheet(expenseData.items.map(e => ({
                    [t('reports.th.category')]: e.category, [t('reports.th.amount')]: e.amount,
                    [t('reports.th.comment')]: e.description, [t('reports.th.date')]: new Date(e.created_at).toLocaleDateString('uz-UZ'),
                  })), t('reports.tab.expenses'), 'xarajatlar');
                }}
                onPdf={() => {
                  if (!expenseData) return;
                  exportPdf(t('reports.expensesReportTitle'),
                    [t('reports.th.category'), t('reports.th.amount'), t('reports.th.comment'), t('reports.th.date')],
                    expenseData.items.map(e => [e.category, fmtS(e.amount), e.description, new Date(e.created_at).toLocaleDateString('uz-UZ')]),
                    [t('reports.total'), fmtS(expenseData.total), '', ''],
                    t('common.print')
                  );
                }}
              />
            </div>
            {dateFilter}
            {loading ? <Spinner /> : expenseData ? (
              <>
                <div className="px-6 py-3 border-b border-slate-100 bg-red-50">
                  <span className="text-sm text-slate-600">{t('reports.totalExpenseLabel')} </span>
                  <strong className="text-red-600">{fmtS(expenseData.total)}</strong>
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-100">
                        {[t('reports.th.category'), t('reports.th.amount'), t('reports.th.comment'), t('reports.th.date')].map(h => (
                          <th key={h} className="px-5 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {expenseData.items.map((e, i) => (
                        <tr key={e.id} className={i % 2 ? 'bg-slate-50/50' : 'bg-white'}>
                          <td className="px-5 py-3.5"><span className="text-xs px-2 py-0.5 bg-blue-50 text-blue-600 rounded-lg">{e.category}</span></td>
                          <td className="px-5 py-3.5 text-sm font-semibold text-red-500">{fmtS(e.amount)}</td>
                          <td className="px-5 py-3.5 text-sm text-slate-500">{e.description || '—'}</td>
                          <td className="px-5 py-3.5 text-sm text-slate-400">{new Date(e.created_at).toLocaleDateString('uz-UZ')}</td>
                        </tr>
                      ))}
                      {expenseData.items.length === 0 && <tr><td colSpan={4} className="px-6 py-12 text-center text-sm text-slate-400">{t('finance.noExpenses')}</td></tr>}
                    </tbody>
                  </table>
                </div>
              </>
            ) : null}
          </>
        )}

        {/* ── Xaridlar ── */}
        {tab === 'purchases' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
              <div>
                <span className="text-sm font-semibold text-slate-700">{t('reports.purchasesBySupplierTitle')}</span>
                {uzsNote}
              </div>
              <ExportBtns
                onExcel={() => exportSheet(purchasesData.map(r => ({
                  [t('purchase.supplier')]: r.supplier_name, [t('common.phone')]: r.phone,
                  [t('reports.th.poCount')]: r.po_count, [t('reports.th.totalAmount')]: r.total_amount,
                })), t('reports.tab.purchases'), 'xaridlar')}
                onPdf={() => exportPdf(t('reports.purchasesReportTitle'),
                  [t('purchase.supplier'), t('common.phone'), t('reports.th.poCount'), t('reports.th.totalAmount')],
                  purchasesData.map(r => [r.supplier_name, r.phone, r.po_count, fmtS(r.total_amount)]),
                  [t('reports.total'), '', sumBy(purchasesData, 'po_count'), fmtS(sumBy(purchasesData, 'total_amount'))],
                  t('common.print')
                )}
              />
            </div>
            {dateFilter}
            {loading ? <Spinner /> : (
              <div className="overflow-x-auto">
                <table className="min-w-full">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-100">
                      {[t('purchase.supplier'), t('common.phone'), t('reports.th.poCount'), t('reports.th.totalAmount')].map(h => (
                        <th key={h} className="px-5 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {purchasesData.map((r, i) => (
                      <tr key={r.supplier_id} className={i % 2 ? 'bg-slate-50/50' : 'bg-white'}>
                        <td className="px-5 py-3.5 text-sm font-medium text-slate-800">{r.supplier_name}</td>
                        <td className="px-5 py-3.5 text-sm text-slate-500">{r.phone || '—'}</td>
                        <td className="px-5 py-3.5 text-sm text-slate-600">{r.po_count} {t('common.item')}</td>
                        <td className="px-5 py-3.5 text-sm font-bold text-blue-600">{fmtS(r.total_amount)}</td>
                      </tr>
                    ))}
                    {purchasesData.length === 0 && <tr><td colSpan={4} className="px-6 py-12 text-center text-sm text-slate-400">{t('common.noData')}</td></tr>}
                  </tbody>
                  {purchasesData.length > 0 && (
                    <tfoot>
                      <tr className="bg-blue-50 font-bold">
                        <td className="px-5 py-3 text-sm text-slate-700">{t('reports.total')}</td>
                        <td />
                        <td className="px-5 py-3 text-sm">{sumBy(purchasesData, 'po_count')} {t('common.item')}</td>
                        <td className="px-5 py-3 text-sm text-blue-600">{fmtS(sumBy(purchasesData, 'total_amount'))}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </>
        )}

        {/* ── Debitorlar ── */}
        {tab === 'customer-debts' && (
          <>
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center">
              <span className="text-sm font-semibold text-slate-700">{t('reports.customerDebtsTitle')}</span>
              <ExportBtns
                onExcel={() => {
                  if (!customerDebts) return;
                  const codes = Object.keys(customerDebts.total_debt || {});
                  exportSheet(customerDebts.items.map(c => ({
                    [t('sale.customer')]: c.customer_name, [t('common.phone')]: c.phone,
                    ...Object.fromEntries(codes.map(code => [`${t('reports.th.debt')} (${curLabel(code)})`, c.debts?.[code] || 0])),
                    [t('reports.th.limit')]: c.debt_limit, [t('reports.th.usagePct')]: c.usage_pct ?? '',
                  })), t('reports.tab.customerDebts'), 'debitorlar');
                }}
                onPdf={() => {
                  if (!customerDebts) return;
                  exportPdf(t('reports.customerDebtsTitle'),
                    [t('sale.customer'), t('common.phone'), t('reports.th.debt'), t('reports.th.limit'), t('reports.th.usage')],
                    customerDebts.items.map(c => [c.customer_name, c.phone, fmtDebt(c.debts), c.debt_limit > 0 ? fmtS(c.debt_limit) : '—', c.usage_pct == null ? '—' : pct(c.usage_pct)]),
                    [t('reports.total'), '', fmtDebt(customerDebts.total_debt), '', ''],
                    t('common.print')
                  );
                }}
              />
            </div>
            {loading ? <Spinner /> : customerDebts ? (
              <>
                <div className="px-6 py-3 border-b border-slate-100 bg-amber-50">
                  <span className="text-sm text-slate-600">{t('reports.totalDebtorDebtLabel')} </span>
                  <strong className="text-amber-700">{fmtDebt(customerDebts.total_debt)}</strong>
                  {Object.keys(customerDebts.total_debt || {}).some(c => c !== 'UZS') && (
                    <span className="ml-2 text-xs text-slate-500">{t('reports.debtUzsApprox', { amount: fmtS(customerDebts.total_debt_uzs) })}</span>
                  )}
                  <span className="ml-4 text-sm text-slate-500">({customerDebts.count} {t('customer.customers')})</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-100">
                        {[t('sale.customer'), t('common.phone'), t('reports.th.debt'), t('reports.th.limit'), t('reports.th.usage')].map(h => (
                          <th key={h} className="px-5 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {customerDebts.items.map((c, i) => (
                        <tr key={c.customer_id} className={i % 2 ? 'bg-slate-50/50' : 'bg-white'}>
                          <td className="px-5 py-3.5 text-sm font-semibold text-slate-800">{c.customer_name}</td>
                          <td className="px-5 py-3.5 text-sm text-slate-500">{c.phone || '—'}</td>
                          <td className="px-5 py-3.5 text-sm font-bold text-amber-600">{fmtDebt(c.debts)}</td>
                          <td className="px-5 py-3.5 text-sm text-slate-400">{c.debt_limit > 0 ? fmtS(c.debt_limit) : '—'}</td>
                          <td className="px-5 py-3.5">
                            {c.usage_pct == null ? <span className="text-sm text-slate-300">—</span> : (
                              <div className="flex items-center gap-2">
                                <div className="flex-1 bg-slate-200 rounded-full h-1.5 min-w-16">
                                  <div className={`h-1.5 rounded-full ${c.usage_pct >= 90 ? 'bg-red-500' : c.usage_pct >= 70 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                                    style={{ width: `${Math.min(c.usage_pct, 100)}%` }} />
                                </div>
                                <span className="text-xs font-bold text-slate-600">{pct(c.usage_pct)}</span>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                      {customerDebts.items.length === 0 && <tr><td colSpan={5} className="px-6 py-12 text-center text-sm text-emerald-600">{t('reports.noDebtors')}</td></tr>}
                    </tbody>
                  </table>
                </div>
              </>
            ) : null}
          </>
        )}

        {/* ── Kreditorlar ── */}
        {tab === 'supplier-debts' && (
          <>
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center">
              <span className="text-sm font-semibold text-slate-700">{t('reports.supplierDebtsTitle')}</span>
              <ExportBtns
                onExcel={() => {
                  if (!supplierDebts) return;
                  const codes = Object.keys(supplierDebts.total_debt || {});
                  exportSheet(supplierDebts.items.map(s => ({
                    [t('purchase.supplier')]: s.supplier_name, [t('common.phone')]: s.phone,
                    ...Object.fromEntries(codes.map(code => [`${t('reports.th.debt')} (${curLabel(code)})`, s.debts?.[code] || 0])),
                    [t('finance.paymentTerms')]: `${s.payment_terms ?? 0} ${t('reports.daysUnit')}`,
                  })), t('reports.tab.supplierDebts'), 'kreditorlar');
                }}
                onPdf={() => {
                  if (!supplierDebts) return;
                  exportPdf(t('reports.supplierDebtsTitle'),
                    [t('purchase.supplier'), t('common.phone'), t('reports.th.debt'), t('finance.paymentTerms')],
                    supplierDebts.items.map(s => [s.supplier_name, s.phone, fmtDebt(s.debts), `${s.payment_terms ?? 0} ${t('reports.daysUnit')}`]),
                    [t('reports.total'), '', fmtDebt(supplierDebts.total_debt), ''],
                    t('common.print')
                  );
                }}
              />
            </div>
            {loading ? <Spinner /> : supplierDebts ? (
              <>
                <div className="px-6 py-3 border-b border-slate-100 bg-red-50">
                  <span className="text-sm text-slate-600">{t('reports.totalCreditorDebtLabel')} </span>
                  <strong className="text-red-600">{fmtDebt(supplierDebts.total_debt)}</strong>
                  {Object.keys(supplierDebts.total_debt || {}).some(c => c !== 'UZS') && (
                    <span className="ml-2 text-xs text-slate-500">{t('reports.debtUzsApprox', { amount: fmtS(supplierDebts.total_debt_uzs) })}</span>
                  )}
                  <span className="ml-4 text-sm text-slate-500">({supplierDebts.count} {t('purchase.supplier')})</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-100">
                        {[t('purchase.supplier'), t('common.phone'), t('reports.th.debt'), t('finance.paymentTerms')].map(h => (
                          <th key={h} className="px-5 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {supplierDebts.items.map((s, i) => (
                        <tr key={s.supplier_id} className={i % 2 ? 'bg-slate-50/50' : 'bg-white'}>
                          <td className="px-5 py-3.5 text-sm font-semibold text-slate-800">{s.supplier_name}</td>
                          <td className="px-5 py-3.5 text-sm text-slate-500">{s.phone || '—'}</td>
                          <td className="px-5 py-3.5 text-sm font-bold text-red-600">{fmtDebt(s.debts)}</td>
                          <td className="px-5 py-3.5 text-sm text-slate-500">{s.payment_terms ?? 0} {t('reports.daysUnit')}</td>
                        </tr>
                      ))}
                      {supplierDebts.items.length === 0 && <tr><td colSpan={4} className="px-6 py-12 text-center text-sm text-emerald-600">{t('reports.noCreditors')}</td></tr>}
                    </tbody>
                  </table>
                </div>
              </>
            ) : null}
          </>
        )}

        {/* ── ABC/XYZ tahlil ── */}
        {tab === 'abc' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
              <div>
                <span className="text-sm font-semibold text-slate-700">{t('reports.abcXyzTitle')}</span>
                <p className="text-xs text-slate-400 mt-0.5">{t('reports.abcXyzLegend')}</p>
              </div>
              <ExportBtns
                onExcel={() => exportSheet(abcData.map(r => ({
                  [t('reports.th.product')]: r.product_name, 'SKU': r.sku,
                  [t('reports.th.revenue')]: r.revenue, [t('reports.th.frequency')]: r.frequency, [t('reports.th.qty')]: r.qty,
                  'ABC': r.abc, 'XYZ': r.xyz, [t('reports.th.group')]: r.group,
                })), 'ABC-XYZ', 'abc_xyz')}
                onPdf={() => exportPdf(t('reports.abcXyzTitle'),
                  [t('reports.th.product'), t('reports.th.revenue'), t('reports.th.frequency'), 'ABC', 'XYZ', t('reports.th.group')],
                  abcData.map(r => [r.product_name, fmtS(r.revenue), r.frequency, r.abc, r.xyz, r.group]),
                  null,
                  t('common.print')
                )}
              />
            </div>
            {dateFilter}
            {loading ? <Spinner /> : (
              <div className="overflow-x-auto">
                <table className="min-w-full">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-100">
                      {[t('reports.th.product'), t('reports.th.revenue'), t('reports.th.frequency'), t('reports.th.qty'), 'ABC', 'XYZ', t('reports.th.group')].map(h => (
                        <th key={h} className="px-5 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {abcData.map((r, i) => (
                      <tr key={r.product_id} className={i % 2 ? 'bg-slate-50/50' : 'bg-white'}>
                        <td className="px-5 py-3.5 text-sm font-medium text-slate-800">{r.product_name}</td>
                        <td className={`px-5 py-3.5 text-sm font-semibold ${r.revenue < 0 ? 'text-red-600' : 'text-emerald-600'}`}>{fmtS(r.revenue)}</td>
                        <td className="px-5 py-3.5 text-sm text-slate-500">{r.frequency}</td>
                        <td className="px-5 py-3.5 text-sm text-slate-500">{fmt(r.qty)}</td>
                        <td className="px-5 py-3.5">
                          <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                            r.abc === 'A' ? 'bg-emerald-100 text-emerald-700' : r.abc === 'B' ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-500'
                          }`}>{r.abc}</span>
                        </td>
                        <td className="px-5 py-3.5">
                          <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                            r.xyz === 'X' ? 'bg-blue-100 text-blue-700' : r.xyz === 'Y' ? 'bg-violet-100 text-violet-700' : 'bg-slate-100 text-slate-500'
                          }`}>{r.xyz}</span>
                        </td>
                        <td className="px-5 py-3.5">
                          <span className={`px-2 py-0.5 rounded-lg text-xs font-bold ${
                            r.group === 'AX' ? 'bg-emerald-100 text-emerald-700' :
                            r.group === 'AY' || r.group === 'BX' ? 'bg-blue-100 text-blue-700' :
                            r.group.startsWith('C') || r.group.endsWith('Z') ? 'bg-slate-100 text-slate-500' : 'bg-amber-100 text-amber-700'
                          }`}>{r.group}</span>
                        </td>
                      </tr>
                    ))}
                    {abcData.length === 0 && <tr><td colSpan={7} className="px-6 py-12 text-center text-sm text-slate-400">{t('common.noData')}</td></tr>}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {/* ── Partiyalar (FIFO) ── */}
        {tab === 'batches' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
              <div>
                <span className="text-sm font-semibold text-slate-700">{t('reports.batchesReportTitle')}</span>
                <p className="text-xs text-slate-400 mt-0.5">{t('reports.batchesDesc')}</p>
              </div>
              <ExportBtns
                onExcel={() => exportSheet(batchData.map(r => ({
                  [t('reports.th.product')]: r.product_name, Lot: r.lot_number,
                  [t('reports.th.cost')]: r.purchase_price, [t('reports.th.initialQty')]: r.initial_quantity,
                  [t('reports.th.remaining')]: r.remaining_quantity, [t('reports.th.sold')]: r.sold_qty,
                  [t('reports.th.revenue')]: r.revenue, [t('reports.th.profit')]: r.profit, [t('reports.th.marginPct')]: r.margin_pct,
                })), t('reports.tab.batches'), 'partiyalar')}
                onPdf={() => exportPdf(t('reports.batchesFifoTitle'),
                  [t('reports.th.product'), 'Lot', t('reports.th.cost'), t('reports.th.remaining'), t('reports.th.sold'), t('reports.th.revenue'), t('reports.th.profit')],
                  batchData.map(r => [r.product_name, r.lot_number, fmtS(r.purchase_price), fmt(r.remaining_quantity), fmt(r.sold_qty), fmtS(r.revenue), fmtS(r.profit)]),
                  [t('reports.total'), '', '', '', fmt(sumBy(batchData, 'sold_qty')), fmtS(sumBy(batchData, 'revenue')), fmtS(sumBy(batchData, 'profit'))],
                  t('common.print')
                )}
              />
            </div>
            {dateFilter}
            {!loading && batchData.length > 0 && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 px-4 sm:px-6 py-4 border-b border-slate-100 bg-slate-50/50">
                {[
                  { label: t('reports.totalBatches'), val: `${batchData.length} ${t('common.item')}`, cls: 'text-blue-600' },
                  { label: t('reports.totalSold'), val: `${fmt(sumBy(batchData, 'sold_qty'))} ${t('reports.unitPiece')}`, cls: 'text-slate-700' },
                  { label: t('reports.totalRevenueLabel'), val: fmtS(sumBy(batchData, 'revenue')), cls: 'text-emerald-600' },
                  { label: t('reports.totalProfitLabel'), val: fmtS(sumBy(batchData, 'profit')), cls: sumBy(batchData, 'profit') < 0 ? 'text-red-600' : 'text-emerald-700' },
                ].map(c => (
                  <div key={c.label} className="bg-white rounded-xl p-3 border border-slate-100 shadow-sm">
                    <div className="text-xs text-slate-400 mb-1">{c.label}</div>
                    <div className={`text-lg font-bold ${c.cls}`}>{c.val}</div>
                  </div>
                ))}
              </div>
            )}
            {loading ? <Spinner /> : (
              <div className="overflow-x-auto">
                <table className="min-w-full">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-100">
                      {[t('reports.productNameLabel'), 'Lot', t('reports.th.cost'), t('reports.th.initialQty'), t('reports.th.remaining'), t('reports.th.sold'), t('reports.th.revenue'), t('reports.th.profit'), t('reports.th.margin')].map(h => (
                        <th key={h} className="px-5 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {batchData.map(r => (
                      <tr key={r.batch_id} className={`hover:bg-slate-50 transition-colors${r.remaining_quantity === 0 ? ' opacity-50' : ''}`}>
                        <td className="px-5 py-3.5 text-sm font-medium text-slate-800">{r.product_name}</td>
                        <td className="px-5 py-3.5">
                          <span className="text-xs font-mono px-2 py-0.5 bg-slate-100 text-slate-600 rounded">{r.lot_number || '—'}</span>
                        </td>
                        <td className="px-5 py-3.5 text-sm font-bold text-blue-700">{fmtS(r.purchase_price)}</td>
                        <td className="px-5 py-3.5 text-sm text-slate-500">{fmt(r.initial_quantity)}</td>
                        <td className="px-5 py-3.5">
                          <span className={`text-sm font-bold ${r.remaining_quantity > 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                            {fmt(r.remaining_quantity)}{r.remaining_quantity === 0 ? ` (${t('reports.finished')})` : ''}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-sm text-slate-700">{fmt(r.sold_qty)}</td>
                        <td className="px-5 py-3.5 text-sm text-slate-700">{fmtS(r.revenue)}</td>
                        <td className={`px-5 py-3.5 text-sm font-semibold ${r.profit < 0 ? 'text-red-600' : 'text-emerald-600'}`}>{fmtS(r.profit)}</td>
                        <td className="px-5 py-3.5"><MarginBar value={r.margin_pct} width="w-12" /></td>
                      </tr>
                    ))}
                    {batchData.length === 0 && (
                      <tr><td colSpan={9} className="px-6 py-12 text-center text-sm text-slate-400">{t('common.noData')}</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {/* ── Uzum Market chuqur analitikasi (MARGN uslubida) ── */}
        {tab === 'uzum-market' && <UzumReportsPanel />}
      </div>
    </div>
  );
}
