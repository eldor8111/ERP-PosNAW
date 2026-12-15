// P.16: davlat referent narxlari (retseptli dorilarning eng yuqori chakana narxi, 1 qadoq uchun) ro'yxatini import qilish.
// Fayl brauzerda o'qiladi, moslashtirishni server qiladi (POST /pharmacy/reference-prices/match), foydalanuvchi
// natijani ko'rib belgilaganlari saqlanadi (POST /pharmacy/reference-prices/apply).
import { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../../api/axios';
import { loadXLSX } from '../../../utils/excelLazy';
import { useLang } from '../../../context/LangContext';

const low = (v) => String(v ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

// Sarlavha qatori va ustunlarni topish (ruscha/o'zbekcha portal fayllari)
export const detectColumns = (rows) => {
  for (let r = 0; r < Math.min(rows.length, 25); r++) {
    const cells = (rows[r] || []).map(low);
    const find = (test) => cells.findIndex(test);
    const name = find(c => /(препарат|наименован|торгов|dori|nomi|mahsulot|preparat)/.test(c) && !/(производ|ishlab|shakl|форма)/.test(c));
    const retailAll = cells.map((c, i) => [c, i]).filter(([c]) => /(розн|chakana)/.test(c));
    if (name < 0 || !retailAll.length) continue;
    const pick = retailAll.find(([c]) => /(ндс|qqs)/.test(c) && !/(без|siz)/.test(c))
      || retailAll.find(([c]) => !/(без|siz)/.test(c)) || retailAll[0];
    return {
      header: r,
      name,
      retail: pick[1],
      mfr: find(c => /(производ|ishlab chiqar)/.test(c)),
      reg: find(c => /(регистрац|ro.?yxat|рег\.)/.test(c)),
    };
  }
  return null;
};

export const parsePrice = (v) => {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/[\s ]/g, '').replace(/[^\d.,-]/g, '');
  if (!s) return NaN;
  // "12 345,67" / "12,345.67" / "12345.67"
  const norm = s.includes(',') && s.includes('.') ? s.replace(/,/g, '') : s.replace(',', '.');
  return Number(norm);
};

const money = (n) => (n == null ? '—' : Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 2 }));

export default function ReferencePricesModal({ onClose, onSaved }) {
  const { t } = useLang();
  const tf = (key, fallback, params) => {
    const v = t(key);
    let s = v === key ? fallback : v;
    if (params) Object.entries(params).forEach(([k, val]) => { s = s.split(`{${k}}`).join(String(val)); });
    return s;
  };
  const [sheet, setSheet] = useState(null);       // { rows, header }
  const [cols, setCols] = useState(null);         // { name, retail, mfr, reg }
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);     // match javobi
  const [checked, setChecked] = useState({});     // product_id -> bool
  const [onlyOver, setOnlyOver] = useState(false);

  const headerCells = sheet ? (sheet.rows[sheet.header] || []).map(c => String(c ?? '').trim()) : [];

  const readFile = async (file) => {
    if (!file) return;
    setFileName(file.name);
    setResult(null);
    const XLSX = await loadXLSX();
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
    const d = detectColumns(rows);
    if (!d) { setSheet({ rows, header: 0 }); setCols({ name: -1, retail: -1, mfr: -1, reg: -1 }); toast.error(tf('refPrices.noCols', "Faylda nom va chakana narx ustunlari topilmadi — ustunlarni qo'lda tanlang")); return; }
    setSheet({ rows, header: d.header });
    setCols({ name: d.name, retail: d.retail, mfr: d.mfr, reg: d.reg });
  };

  const refRows = useMemo(() => {
    if (!sheet || !cols || cols.name < 0 || cols.retail < 0) return [];
    const out = [];
    for (const row of sheet.rows.slice(sheet.header + 1)) {
      const name = String(row[cols.name] ?? '').trim();
      const retail = parsePrice(row[cols.retail]);
      if (!name || !(retail > 0)) continue;
      out.push({
        name: name.slice(0, 500),
        retail,
        manufacturer: cols.mfr >= 0 ? String(row[cols.mfr] ?? '').trim().slice(0, 300) || null : null,
        reg_number: cols.reg >= 0 ? String(row[cols.reg] ?? '').trim().slice(0, 100) || null : null,
      });
    }
    return out;
  }, [sheet, cols]);

  const runMatch = async () => {
    if (!refRows.length) { toast.error(tf('refPrices.noRows', "Narxli qator topilmadi")); return; }
    setBusy(true);
    try {
      const { data } = await api.post('/pharmacy/reference-prices/match', { rows: refRows });
      setResult(data);
      setChecked(Object.fromEntries(data.items.map(i => [i.product_id, !!i.confident])));
      if (!data.items.length) toast(tf('refPrices.noMatch', 'Mos dori topilmadi'));
    } catch (e) {
      toast.error(e?.response?.data?.detail || e.message);
    } finally { setBusy(false); }
  };

  const items = result ? result.items.filter(i => !onlyOver || i.over) : [];
  const selected = result ? result.items.filter(i => checked[i.product_id]) : [];
  const overCount = result ? result.items.filter(i => i.over).length : 0;

  const save = async () => {
    if (!selected.length) return;
    setBusy(true);
    try {
      const { data } = await api.post('/pharmacy/reference-prices/apply', {
        items: selected.map(i => ({ product_id: i.product_id, max_pack_price: i.ref_retail, reg_number: i.ref_reg_number || null })),
      });
      toast.success(tf('refPrices.saved', '{n} ta dori uchun chegara narx saqlandi', { n: data.updated }));
      onSaved?.();
      onClose();
    } catch (e) {
      toast.error(e?.response?.data?.detail || e.message);
    } finally { setBusy(false); }
  };

  const colSelect = (key, label) => (
    <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">
      {label}
      <select value={cols?.[key] ?? -1} onChange={e => { setCols(c => ({ ...c, [key]: Number(e.target.value) })); setResult(null); }}
        className="border border-slate-300 rounded-md px-2 py-1.5 text-sm font-normal text-slate-800 bg-white">
        <option value={-1}>{tf('refPrices.none', "— yo'q —")}</option>
        {headerCells.map((h, i) => <option key={i} value={i}>{h || `#${i + 1}`}</option>)}
      </select>
    </label>
  );

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-3" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="bg-white rounded-lg shadow-xl w-full max-w-6xl max-h-[92vh] flex flex-col" data-testid="ref-prices-modal">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200">
          <h2 className="text-lg font-bold text-slate-800">{tf('refPrices.title', 'Davlat referent narxlari')}</h2>
          <button type="button" onClick={onClose} disabled={busy} className="text-slate-400 hover:text-slate-700 text-2xl leading-none px-2">×</button>
        </div>

        <div className="px-5 py-3 space-y-3 overflow-y-auto">
          <p className="text-sm text-slate-600">
            {tf('refPrices.hint', "Sog'liqni saqlash vazirligi portalidan (mpa.uz) retseptli dorilarning referent narxlari ro'yxatini Excel qilib yuklab oling va shu yerda tanlang. Narx 1 qadoq (quti) uchun. Mos kelgan dorilarni ko'rib chiqib saqlaysiz; sotuv narxi o'zgarmaydi, faqat chegara narx yoziladi.")}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <label className="cursor-pointer inline-flex items-center px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md text-sm font-semibold text-slate-700">
              {tf('refPrices.pickFile', 'Excel faylni tanlash')}
              <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={e => { readFile(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            {fileName && <span className="text-sm text-slate-500">{fileName}{sheet ? ` · ${tf('refPrices.rowsRead', "{n} ta narxli qator", { n: refRows.length })}` : ''}</span>}
          </div>

          {sheet && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {colSelect('name', tf('refPrices.colName', 'Dori nomi'))}
              {colSelect('retail', tf('refPrices.colRetail', 'Eng yuqori chakana narx'))}
              {colSelect('mfr', tf('refPrices.colMfr', 'Ishlab chiqaruvchi'))}
              {colSelect('reg', tf('refPrices.colReg', "Ro'yxat raqami"))}
            </div>
          )}

          {sheet && !result && (
            <button type="button" onClick={runMatch} disabled={busy || !refRows.length}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold rounded-md">
              {busy ? '...' : tf('refPrices.match', 'Dorilarga moslashtirish')}
            </button>
          )}

          {result && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm text-slate-700" data-testid="ref-prices-summary">
                  {tf('refPrices.summary', "{m} ta dori mos keldi, {o} tasining narxi chegaradan yuqori. Belgilangan: {s}", { m: result.matched, o: overCount, s: selected.length })}
                </span>
                <label className="flex items-center gap-2 text-sm text-slate-700 select-none cursor-pointer">
                  <input type="checkbox" checked={onlyOver} onChange={e => setOnlyOver(e.target.checked)} className="w-4 h-4" />
                  {tf('refPrices.onlyOver', 'Faqat chegaradan yuqorilar')}
                </label>
              </div>
              <div className="border border-slate-200 rounded-md overflow-auto max-h-[52vh]">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 sticky top-0">
                    <tr className="text-left text-xs text-slate-500">
                      <th className="p-2 w-8">
                        <input type="checkbox" className="w-4 h-4"
                          checked={items.length > 0 && items.every(i => checked[i.product_id])}
                          onChange={e => setChecked(c => ({ ...c, ...Object.fromEntries(items.map(i => [i.product_id, e.target.checked])) }))} />
                      </th>
                      <th className="p-2">{tf('refPrices.thProduct', 'Bizdagi dori')}</th>
                      <th className="p-2">{tf('refPrices.thRef', "Ro'yxatdagi dori")}</th>
                      <th className="p-2 text-right whitespace-nowrap">{tf('refPrices.thOur', 'Bizdagi qadoq narxi')}</th>
                      <th className="p-2 text-right whitespace-nowrap">{tf('refPrices.thMax', 'Chegara (qadoq)')}</th>
                      <th className="p-2">{tf('refPrices.thStatus', 'Holat')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map(i => (
                      <tr key={i.product_id} className="border-t border-slate-100 align-top">
                        <td className="p-2">
                          <input type="checkbox" className="w-4 h-4" checked={!!checked[i.product_id]}
                            onChange={e => setChecked(c => ({ ...c, [i.product_id]: e.target.checked }))} />
                        </td>
                        <td className="p-2 text-slate-800">
                          {i.product_name}
                          {i.pack_ratio > 1 && <div className="text-xs text-slate-400">{tf('refPrices.pack', '1 qadoq = {r} dona', { r: i.pack_ratio })}</div>}
                        </td>
                        <td className="p-2 text-slate-600">
                          {i.ref_name}
                          {i.ref_manufacturer && <div className="text-xs text-slate-400">{i.ref_manufacturer}</div>}
                        </td>
                        <td className="p-2 text-right whitespace-nowrap">{money(i.pack_price)}</td>
                        <td className="p-2 text-right whitespace-nowrap font-semibold">{money(i.ref_retail)}</td>
                        <td className="p-2 whitespace-nowrap">
                          {i.over
                            ? <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-xs font-bold">{tf('refPrices.over', 'Oshgan')}</span>
                            : <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-xs font-bold">{tf('refPrices.ok', "Me'yorda")}</span>}
                          {!i.confident && <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-xs font-bold">{tf('refPrices.check', 'Tekshiring')}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-slate-200">
          <button type="button" onClick={onClose} disabled={busy} className="px-4 py-2 border border-slate-300 rounded-md text-sm font-semibold text-slate-700 hover:bg-slate-50">
            {tf('common.cancel', 'Bekor qilish')}
          </button>
          {result && (
            <button type="button" onClick={save} disabled={busy || !selected.length}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold rounded-md">
              {tf('refPrices.save', 'Saqlash ({n})', { n: selected.length })}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
