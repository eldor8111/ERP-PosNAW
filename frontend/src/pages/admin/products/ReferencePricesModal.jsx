// P.16: davlat referent narxlari. Ro'yxat serverda saqlanadi (super admin yuklaydi), dorixona fayl tanlamaydi:
// oyna ochilganda server dorilarni ro'yxat bilan solishtiradi (GET /pharmacy/reference-prices/match) va tavsiya
// (chegara) narxni ko'rsatadi. Egasi yangi qadoq narxini kiritib saqlaydi (POST /pharmacy/reference-prices/apply):
// chegara har doim yoziladi, sotuv narxi faqat o'zgartirilgan qatorlarda.
import { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../../api/axios';
import { useLang } from '../../../context/LangContext';

const money = (n) => (n == null ? '-' : Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 2 }));
const num = (s) => Number(String(s ?? '').replace(/[\s ]/g, '').replace(',', '.'));
const same = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

export default function ReferencePricesModal({ onClose, onSaved }) {
  const { t } = useLang();
  const tf = (key, fallback, params) => {
    const v = t(key);
    let s = v === key ? fallback : v;
    if (params) Object.entries(params).forEach(([k, val]) => { s = s.split(`{${k}}`).join(String(val)); });
    return s;
  };
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);     // match javobi
  const [checked, setChecked] = useState({});     // product_id -> bool
  const [prices, setPrices] = useState({});       // product_id -> yangi qadoq narxi (matn)
  const [onlyOver, setOnlyOver] = useState(false);
  const [q, setQ] = useState('');

  useEffect(() => {
    let alive = true;
    api.get('/pharmacy/reference-prices/match')
      .then(({ data }) => {
        if (!alive) return;
        setResult(data);
        setChecked(Object.fromEntries(data.items.map(i => [i.product_id, !!(i.over && i.confident)])));
        setPrices(Object.fromEntries(data.items.map(i => [i.product_id, String(i.over ? i.ref_retail : (i.pack_price ?? ''))])));
      })
      .catch(e => toast.error(e?.response?.data?.detail || e.message))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, []);

  const all = result?.items || [];
  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    return all.filter(i => (!onlyOver || i.over)
      && (!s || `${i.product_name} ${i.ref_trade_name}`.toLowerCase().includes(s)));
  }, [all, onlyOver, q]);
  const selected = all.filter(i => checked[i.product_id]);
  const overCount = all.filter(i => i.over).length;
  const newPrice = (i) => num(prices[i.product_id]);
  const invalid = selected.filter(i => !(newPrice(i) > 0));

  const setPrice = (i, v) => {
    setPrices(p => ({ ...p, [i.product_id]: v }));
    setChecked(c => ({ ...c, [i.product_id]: true }));
  };

  const save = async () => {
    if (!selected.length) return;
    if (invalid.length) { toast.error(tf('refPrices.badPrice', "Narxni to'g'ri kiriting: {name}", { name: invalid[0].product_name })); return; }
    setBusy(true);
    try {
      const { data } = await api.post('/pharmacy/reference-prices/apply', {
        items: selected.map(i => {
          const p = newPrice(i);
          return { product_id: i.product_id, ref_id: i.ref_id, ...(same(p, i.pack_price) ? {} : { new_pack_price: p }) };
        }),
      });
      toast.success(tf('refPrices.saved', '{n} ta dori uchun chegara saqlandi, {p} tasining narxi o\'zgardi', { n: data.updated, p: data.prices_changed }));
      onSaved?.();
      onClose();
    } catch (e) {
      toast.error(e?.response?.data?.detail || e.message);
    } finally { setBusy(false); }
  };

  const updated = result?.ref_updated_at ? new Date(result.ref_updated_at).toLocaleDateString('ru-RU') : null;

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-3" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="bg-white rounded-lg shadow-xl w-full max-w-7xl max-h-[92vh] flex flex-col" data-testid="ref-prices-modal">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200">
          <h2 className="text-lg font-bold text-slate-800">{tf('refPrices.title', 'Davlat referent narxlari')}</h2>
          <button type="button" onClick={onClose} disabled={busy} className="text-slate-400 hover:text-slate-700 text-2xl leading-none px-2">×</button>
        </div>

        <div className="px-5 py-3 space-y-3 overflow-y-auto">
          <p className="text-sm text-slate-600">
            {tf('refPrices.hint', "Dorilaringiz Sog'liqni saqlash vazirligining referent narxlar ro'yxati bilan solishtirildi. Tavsiya narx 1 qadoq (quti) uchun eng yuqori chakana narx. Yangi narxni kiriting yoki tavsiyani qo'ying va saqlang: belgilangan dorilarga chegara yoziladi, narxi o'zgartirilganlarning sotuv narxi yangilanadi (dona narxi qadoqdan hisoblanadi).")}
          </p>
          {result && (
            <div className="text-xs text-slate-500" data-testid="ref-prices-base">
              {tf('refPrices.base', "Ro'yxatda {n} ta dori", { n: result.ref_count.toLocaleString('ru-RU') })}{updated ? `, ${tf('refPrices.updated', 'yangilangan: {d}', { d: updated })}` : ''}
            </div>
          )}

          {loading && <div className="py-10 text-center text-sm text-slate-500">{tf('refPrices.loading', 'Solishtirilmoqda...')}</div>}

          {result && !result.ref_count && (
            <div className="py-6 text-center text-sm text-slate-500">{tf('refPrices.empty', "Referent narxlar ro'yxati hali yuklanmagan")}</div>
          )}
          {result && result.ref_count > 0 && !all.length && (
            <div className="py-6 text-center text-sm text-slate-500">{tf('refPrices.noMatch', 'Mos dori topilmadi')}</div>
          )}

          {all.length > 0 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm text-slate-700" data-testid="ref-prices-summary">
                  {tf('refPrices.summary', "{m} ta dori mos keldi, {o} tasining narxi chegaradan yuqori. Belgilangan: {s}", { m: result.matched, o: overCount, s: selected.length })}
                </span>
                <div className="flex items-center gap-3">
                  <input value={q} onChange={e => setQ(e.target.value)} placeholder={tf('refPrices.search', 'Qidirish')}
                    className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-56" />
                  <label className="flex items-center gap-2 text-sm text-slate-700 select-none cursor-pointer">
                    <input type="checkbox" checked={onlyOver} onChange={e => setOnlyOver(e.target.checked)} className="w-4 h-4" />
                    {tf('refPrices.onlyOver', 'Faqat chegaradan yuqorilar')}
                  </label>
                </div>
              </div>
              <div className="border border-slate-200 rounded-md overflow-auto max-h-[56vh]">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 sticky top-0 z-10">
                    <tr className="text-left text-xs text-slate-500">
                      <th className="p-2 w-8">
                        <input type="checkbox" className="w-4 h-4"
                          checked={items.length > 0 && items.every(i => checked[i.product_id])}
                          onChange={e => setChecked(c => ({ ...c, ...Object.fromEntries(items.map(i => [i.product_id, e.target.checked])) }))} />
                      </th>
                      <th className="p-2">{tf('refPrices.thProduct', 'Bizdagi dori')}</th>
                      <th className="p-2">{tf('refPrices.thRef', "Ro'yxatdagi dori")}</th>
                      <th className="p-2 text-right whitespace-nowrap">{tf('refPrices.thOur', 'Bizdagi qadoq narxi')}</th>
                      <th className="p-2 text-right whitespace-nowrap">{tf('refPrices.thRecommended', 'Tavsiya narx')}</th>
                      <th className="p-2 whitespace-nowrap">{tf('refPrices.thNew', 'Yangi qadoq narxi')}</th>
                      <th className="p-2">{tf('refPrices.thStatus', 'Holat')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map(i => {
                      const np = newPrice(i);
                      const changed = np > 0 && !same(np, i.pack_price);
                      const stillOver = np > i.ref_retail + 0.009;
                      return (
                        <tr key={i.product_id} className="border-t border-slate-100 align-top" data-testid="ref-row">
                          <td className="p-2">
                            <input type="checkbox" className="w-4 h-4" checked={!!checked[i.product_id]}
                              onChange={e => setChecked(c => ({ ...c, [i.product_id]: e.target.checked }))} />
                          </td>
                          <td className="p-2 text-slate-800">
                            {i.product_name}
                            {i.pack_ratio > 1 && <div className="text-xs text-slate-400">{tf('refPrices.pack', '1 qadoq ({u}) = {r} dona', { u: i.pack_name || '', r: i.pack_ratio })}</div>}
                          </td>
                          <td className="p-2 text-slate-600">
                            {i.ref_package || i.ref_trade_name}
                            {i.ref_manufacturer && <div className="text-xs text-slate-400">{i.ref_manufacturer}</div>}
                            {i.by_mxik && <div className="text-xs text-blue-600" title={tf('refPrices.byMxikTitle', "Mahsulotning MXIK (tasnif) to'liq nomi bo'yicha topildi")}>{tf('refPrices.byMxik', 'MXIK nomi bo\'yicha')}</div>}
                          </td>
                          <td className="p-2 text-right whitespace-nowrap">{money(i.pack_price)}</td>
                          <td className="p-2 text-right whitespace-nowrap font-semibold">{money(i.ref_retail)}</td>
                          <td className="p-2 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              <input value={prices[i.product_id] ?? ''} onChange={e => setPrice(i, e.target.value)} inputMode="decimal"
                                className={`w-28 border rounded-md px-2 py-1 text-right text-sm ${changed ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300'}`}
                                data-testid="ref-new-price" />
                              <button type="button" onClick={() => setPrice(i, String(i.ref_retail))}
                                title={tf('refPrices.useRecommended', "Tavsiya narxni qo'yish")}
                                className="px-2 py-1 border border-slate-300 rounded-md text-xs font-semibold text-slate-600 hover:bg-slate-100">=</button>
                            </div>
                          </td>
                          <td className="p-2 whitespace-nowrap">
                            {/* Holat — HOZIRGI narx bo'yicha; ostida yangi narx nima qilishi */}
                            {i.over
                              ? <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-xs font-bold" data-testid="ref-status-over">{tf('refPrices.over', 'Oshgan')}</span>
                              : <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-xs font-bold">{tf('refPrices.ok', "Me'yorda")}</span>}
                            {!i.confident && <span className="ml-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-xs font-bold">{tf('refPrices.check', 'Tekshiring')}</span>}
                            {changed && (stillOver
                              ? <div className="mt-1 text-xs font-semibold text-red-700">{tf('refPrices.newStillOver', 'Yangi narx ham chegaradan yuqori')}</div>
                              : i.over && <div className="mt-1 text-xs font-semibold text-emerald-700">{tf('refPrices.willFix', "Saqlansa me'yorga tushadi")}</div>)}
                          </td>
                        </tr>
                      );
                    })}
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
          {all.length > 0 && (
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
