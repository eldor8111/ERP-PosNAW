import { useEffect, useMemo, useState } from 'react';
import { Search, Trash2 } from 'lucide-react';
import api from '../../../api/axios';

// Restoran: taom va yarim tayyor mahsulot formasidagi "Tarkib (tex karta)". Ingredientlar shu yerda biriktiriladi;
// taom sotilganda (yoki oshxonaga yuborilganda, sozlamaga ko'ra) shu miqdorlar ombordan yechiladi.
// Holat ota komponentga stateRef orqali beriladi: { dirty, body, error } — mahsulot saqlangach
// PUT /restaurant/menu/items/{id}/card bilan yoziladi. Yo'qotish foizlari va netto oldingi kartadan saqlanadi.

const num = v => (v === '' || v === null || v === undefined ? null : Number(String(v).replace(',', '.')));
const money = v => Math.round(Number(v) || 0).toLocaleString('ru-RU').replace(/,/g, ' ');

export default function RecipeEditor({ productId, kind, unit, salePrice, stateRef, tf }) {
  const [components, setComponents] = useState(null);
  const [rows, setRows] = useState([]);
  const [outQty, setOutQty] = useState('1');
  const [head, setHead] = useState({});
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(!!productId);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    api.get('/restaurant/menu/items', { params: { kind: 'ingredient,semi,goods' }, _silent: true })
      .then(r => setComponents(r.data || [])).catch(() => setComponents([]));
  }, []);

  useEffect(() => {
    if (!productId) return undefined;
    let alive = true;
    api.get(`/restaurant/menu/items/${productId}/card`, { _silent: true }).then(r => {
      const c = r.data?.card;
      if (!alive || !c) return;
      setOutQty(String(c.output_qty ?? 1));
      setHead({ output_weight_g: c.output_weight_g ?? null, cooking_time_min: c.cooking_time_min ?? null, instructions: c.instructions || '' });
      setRows(c.items.map(x => ({ component_product_id: x.component_product_id, name: x.name, unit: x.unit, unit_cost: x.unit_cost,
        gross_qty: String(x.gross_qty), net_qty: x.net_qty, loss_cold_pct: x.loss_cold_pct, loss_hot_pct: x.loss_hot_pct })));
    }).catch(() => {}).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [productId]);

  const byId = useMemo(() => Object.fromEntries((components || []).map(c => [c.id, c])), [components]);
  const costOf = r => (byId[r.component_product_id]?.unit_cost ?? r.unit_cost ?? 0);
  const total = rows.reduce((s, r) => s + (num(r.gross_qty) || 0) * costOf(r), 0);
  const out = kind === 'semi' ? (num(outQty) || 1) : 1;
  const unitCost = total / out;
  const fc = kind === 'dish' && Number(salePrice) > 0 && rows.length ? (unitCost / Number(salePrice)) * 100 : null;

  // ota komponent saqlashda o'qiydi
  useEffect(() => {
    const bad = rows.find(r => !(num(r.gross_qty) > 0));
    stateRef.current = {
      dirty,
      error: bad ? `${tf('restRecipe.qtyNeeded', 'Miqdorini kiriting')}: ${bad.name}` : (kind === 'semi' && !(num(outQty) > 0) ? tf('restRecipe.outNeeded', 'Chiqish miqdorini kiriting') : null),
      body: {
        output_qty: kind === 'semi' ? num(outQty) : 1,
        output_weight_g: head.output_weight_g ?? null,
        cooking_time_min: head.cooking_time_min ?? null,
        instructions: head.instructions || '',
        items: rows.map(r => ({ component_product_id: r.component_product_id, gross_qty: num(r.gross_qty),
          net_qty: r.net_qty ?? null, loss_cold_pct: r.loss_cold_pct ?? null, loss_hot_pct: r.loss_hot_pct ?? null })),
      },
    };
  }, [rows, outQty, head, dirty, kind, stateRef, tf]);

  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = (components || []).filter(c => c.id !== productId && !rows.some(r => r.component_product_id === c.id));
    return (s ? list.filter(c => c.name.toLowerCase().includes(s)) : list).slice(0, 8);
  }, [components, q, rows, productId]);

  const add = c => {
    setRows(rs => [...rs, { component_product_id: c.id, name: c.name, unit: c.unit, unit_cost: c.unit_cost, gross_qty: '' }]);
    setDirty(true); setQ(''); setOpen(false);
  };
  const setQty = (i, v) => { setRows(rs => rs.map((r, j) => (j === i ? { ...r, gross_qty: v } : r))); setDirty(true); };
  const del = i => { setRows(rs => rs.filter((_, j) => j !== i)); setDirty(true); };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
      <div>
        <div className="text-sm font-bold text-slate-800">{tf('restRecipe.title', 'Tarkib (tex karta)')}</div>
        <p className="text-xs text-slate-500 mt-0.5">
          {kind === 'semi'
            ? tf('restRecipe.hintSemi', "Yarim tayyor mahsulot shu ingredientlardan tayyorlanadi; taomda ishlatilganda qoldig'i yetmasa tarkibi bo'yicha yechiladi.")
            : tf('restRecipe.hintDish', "Taom sotilganda shu ingredientlar qoldig'idan 1 porsiya uchun ko'rsatilgan miqdorda ayriladi.")}
        </p>
      </div>

      {kind === 'semi' && (
        <label className="flex items-center gap-3 text-sm text-slate-700">
          <span className="font-semibold">{tf('restRecipe.output', 'Chiqish miqdori')}</span>
          <input className="w-28 px-3 py-2 border border-slate-200 rounded-lg text-sm" inputMode="decimal" value={outQty}
                 onChange={e => { setOutQty(e.target.value); setDirty(true); }} />
          <span className="text-slate-500">{unit || ''}</span>
        </label>
      )}

      <div className="relative">
        <div className="flex items-center gap-2 px-3 py-2 border border-slate-200 rounded-lg bg-white focus-within:border-blue-500">
          <Search className="w-4 h-4 text-slate-400" />
          <input className="flex-1 min-w-0 text-sm outline-none" value={q} placeholder={tf('restRecipe.search', "Ingredient qidirish va qo'shish")}
                 onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
                 onChange={e => { setQ(e.target.value); setOpen(true); }}
                 onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (matches[0]) add(matches[0]); } }} />
        </div>
        {open && components && (
          <div className="absolute z-20 left-0 right-0 mt-1 max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg">
            {matches.length === 0 && (
              <div className="px-3 py-2 text-xs text-slate-500">
                {components.length ? tf('restRecipe.notFound', 'Topilmadi') : tf('restRecipe.noIngredients', "Avval ingredient qo'shing: Mahsulot qo'shish, turi Ingredient")}
              </div>
            )}
            {matches.map(c => (
              <button type="button" key={c.id} onMouseDown={e => { e.preventDefault(); add(c); }}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-blue-50">
                <span className="font-medium text-slate-800">{c.name}</span>
                <span className="text-xs text-slate-500 whitespace-nowrap">{c.unit}{Number(c.unit_cost) > 0 ? `, ${money(c.unit_cost)} so'm` : ''}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {loading ? <div className="text-xs text-slate-400">...</div> : rows.length > 0 && (
        <div className="border border-slate-100 rounded-lg divide-y divide-slate-100">
          {rows.map((r, i) => (
            <div key={r.component_product_id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="flex-1 min-w-0 truncate font-medium text-slate-800">{r.name}</span>
              <input className="w-24 px-2 py-1.5 border border-slate-200 rounded-md text-right" inputMode="decimal" placeholder="0"
                     value={r.gross_qty} onChange={e => setQty(i, e.target.value)} />
              <span className="w-14 text-xs text-slate-500">{r.unit}</span>
              <span className="w-24 text-right text-xs text-slate-500 tabular-nums">{money((num(r.gross_qty) || 0) * costOf(r))}</span>
              <button type="button" onClick={() => del(i)} className="p-1 text-slate-400 hover:text-rose-600" title={tf('restRecipe.remove', "O'chirish")}>
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-x-5 gap-y-1 text-sm">
          <span className="text-slate-500">{tf('restRecipe.cost', 'Tannarx')}{kind === 'semi' ? ` (1 ${unit || ''})` : ''}: <b className="text-slate-800 tabular-nums">{money(unitCost)} so'm</b></span>
          {fc != null && <span className="text-slate-500">Food cost: <b className={fc > 35 ? 'text-rose-600' : 'text-emerald-700'}>{fc.toFixed(1)}%</b></span>}
        </div>
      )}
    </div>
  );
}
