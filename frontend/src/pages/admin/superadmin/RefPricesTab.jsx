// P.16: davlat referent narxlari ro'yxati (Sog'liqni saqlash vazirligi, mpa.uz Excel). Super admin faylni tanlaydi,
// fayl brauzerda o'qiladi va butun ro'yxat serverda almashtiriladi (PUT /super-admin/pharma-ref-prices).
// Dorixonalar shu ro'yxat bilan o'z dorilarini solishtiradi (Mahsulotlar > Referent narxlar).
import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../../api/axios';
import { loadXLSX } from '../../../utils/excelLazy';

const low = (v) => String(v ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

export const parseNum = (v) => {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/[\s ]/g, '').replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

// Portal fayli ustunlari (ruscha sarlavhalar)
const COLS = {
  pharm_id: c => /pharm\s*id/.test(c),
  trade_name: c => /торгов/.test(c),
  inn: c => /^мнн/.test(c),
  manufacturer: c => /производ/.test(c),
  package: c => /^упаковка/.test(c),
  reg_number: c => /регистрац/.test(c),
  currency: c => /валют/.test(c),
  limit_price: c => /предельн/.test(c),
  wholesale_uzs: c => /оптов/.test(c),
  retail_uzs: c => /розничн/.test(c),
  package_id: c => /ид упаков/.test(c),
};

export const readRefRows = (rows) => {
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const cells = (rows[r] || []).map(low);
    const idx = Object.fromEntries(Object.entries(COLS).map(([k, test]) => [k, cells.findIndex(test)]));
    if (idx.trade_name < 0 || idx.retail_uzs < 0) continue;
    const txt = (row, k, n) => (idx[k] < 0 ? null : (String(row[idx[k]] ?? '').trim().slice(0, n) || null));
    const int = (row, k) => { const v = idx[k] < 0 ? null : parseNum(row[idx[k]]); return v == null ? null : Math.trunc(v); };
    const out = [];
    for (const row of rows.slice(r + 1)) {
      const trade = txt(row, 'trade_name', 300);
      const retail = parseNum(row[idx.retail_uzs]);
      if (!trade || !(retail > 0)) continue;
      out.push({
        package_id: int(row, 'package_id'), pharm_id: int(row, 'pharm_id'), trade_name: trade,
        inn: txt(row, 'inn', 300), manufacturer: txt(row, 'manufacturer', 300), package: txt(row, 'package', 600),
        reg_number: txt(row, 'reg_number', 100), currency: txt(row, 'currency', 50),
        limit_price: idx.limit_price < 0 ? null : parseNum(row[idx.limit_price]),
        wholesale_uzs: idx.wholesale_uzs < 0 ? null : parseNum(row[idx.wholesale_uzs]),
        retail_uzs: retail,
      });
    }
    return out;
  }
  return null;
};

export default function RefPricesTab() {
  const [info, setInfo] = useState(null);
  const [rows, setRows] = useState(null);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api.get('/super-admin/pharma-ref-prices').then(({ data }) => setInfo(data)).catch(() => {});
  useEffect(() => { load(); }, []);

  const readFile = async (file) => {
    if (!file) return;
    setFileName(file.name);
    setRows(null);
    try {
      const XLSX = await loadXLSX();
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const parsed = readRefRows(XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true }));
      if (!parsed) { toast.error("Faylda \"Торговая марка\" va \"Розничная цена\" ustunlari topilmadi"); return; }
      if (!parsed.length) { toast.error('Narxli qator topilmadi'); return; }
      setRows(parsed);
    } catch (e) {
      toast.error(`Faylni o'qib bo'lmadi: ${e.message}`);
    }
  };

  const upload = async () => {
    if (!rows?.length) return;
    setBusy(true);
    try {
      const { data } = await api.put('/super-admin/pharma-ref-prices', { rows }, { timeout: 300000 });
      toast.success(`Ro'yxat yangilandi: ${data.count.toLocaleString('ru-RU')} ta dori`);
      setRows(null);
      setFileName('');
      load();
    } catch (e) {
      toast.error(e?.response?.data?.detail?.[0]?.msg || e?.response?.data?.detail || e.message);
    } finally { setBusy(false); }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 max-w-3xl" data-testid="ref-prices-tab">
      <div>
        <h3 className="text-base font-bold text-slate-800">Davlat referent narxlari</h3>
        <p className="text-sm text-slate-600 mt-1">
          Sog'liqni saqlash vazirligi portalidan (mpa.uz) yuklab olingan referent narxlar Excel faylini tanlang. Butun ro'yxat
          almashtiriladi. Dorixonalar o'z dorilarini shu ro'yxat bilan solishtirib, tavsiya narxni ko'radi.
        </p>
      </div>
      <div className="text-sm text-slate-700" data-testid="ref-prices-info">
        {info
          ? (info.count
            ? `Bazada ${info.count.toLocaleString('ru-RU')} ta dori, yangilangan: ${info.updated_at ? new Date(info.updated_at).toLocaleString('ru-RU') : '-'}`
            : "Bazada ro'yxat yo'q")
          : '...'}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="cursor-pointer inline-flex items-center px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md text-sm font-semibold text-slate-700">
          Excel faylni tanlash
          <input type="file" accept=".xlsx,.xls" className="hidden" onChange={e => { readFile(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {fileName && <span className="text-sm text-slate-500">{fileName}{rows ? `: ${rows.length.toLocaleString('ru-RU')} ta narxli qator` : ''}</span>}
      </div>
      {rows && (
        <button type="button" onClick={upload} disabled={busy}
          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold rounded-md">
          {busy ? 'Yuklanmoqda...' : "Serverga yuklash (ro'yxatni almashtirish)"}
        </button>
      )}
    </div>
  );
}
