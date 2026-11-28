import { useState, useEffect, useCallback, useMemo } from 'react';
import toast from 'react-hot-toast';
import { X, Plus, Trash2 } from 'lucide-react';
import api from '../../../api/axios';
import { useLang } from '../../../context/LangContext';
import { useBranch } from '../../../context/BranchContext';

// R1.6: vaqtga bog'liq menyu va narx. Davr (Nonushta 08:00-11:00, Happy hour) va uning qoidalari:
// "faqat shu vaqtda sotiladi", maxsus narx, foiz chegirma (taom yoki kategoriya). Narx filial narxidan hisoblanadi.
// Backend: app/routers/restaurant_menu_periods.py, app/services/restaurant_pricing.py.

const inputCls = 'w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-sm text-slate-800 focus:outline-none focus:border-blue-500';
const btn = 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold disabled:opacity-50';
const btnPrimary = `${btn} bg-blue-600 hover:bg-blue-700 text-white`;
const btnGhost = `${btn} border border-slate-200 bg-white hover:bg-slate-50 text-slate-700`;
const btnDanger = `${btn} border border-rose-200 bg-white hover:bg-rose-50 text-rose-700`;
const money = v => Math.round(Number(v) || 0).toLocaleString('uz-UZ');
const errMsg = (err, fb) => { const d = err?.response?.data?.detail; return typeof d === 'string' ? d : d?.message || fb; };
const DAYS = [1, 2, 3, 4, 5, 6, 7];
const pad = n => String(n).padStart(2, '0');
const nowLocal = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-start justify-center overflow-y-auto p-4" onMouseDown={onClose}>
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-2xl mt-8" onMouseDown={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100">
          <h3 className="text-base font-bold text-slate-800">{title}</h3>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5 space-y-3">{children}</div>
      </div>
    </div>
  );
}

function PeriodForm({ init, branches, items, categories, onClose, onSaved, t }) {
  const [f, setF] = useState(() => ({
    name: init?.name || '', branch_id: init?.branch_id ?? '', start_time: init?.start_time || '08:00',
    end_time: init?.end_time || '11:00', weekdays: init?.weekdays || [], is_active: init?.is_active ?? true,
    rules: (init?.rules || []).map(r => ({ target: r.product_id ? 'p' : 'c', id: String(r.product_id || r.category_id || ''),
      mode: r.mode, price: r.price ?? '', pct: r.pct ?? '' })),
  }));
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const setRule = (i, k, v) => setF(x => ({ ...x, rules: x.rules.map((r, j) => (j === i ? { ...r, [k]: v } : r)) }));
  const toggleDay = d => set('weekdays', f.weekdays.includes(d) ? f.weekdays.filter(x => x !== d) : [...f.weekdays, d].sort());
  const save = async () => {
    const body = {
      name: f.name, branch_id: f.branch_id === '' ? null : Number(f.branch_id), start_time: f.start_time, end_time: f.end_time,
      weekdays: f.weekdays, is_active: f.is_active,
      rules: f.rules.filter(r => r.id).map(r => ({
        product_id: r.target === 'p' ? Number(r.id) : null, category_id: r.target === 'c' ? Number(r.id) : null, mode: r.mode,
        price: r.mode === 'price' ? Number(String(r.price).replace(/\s/g, '')) : null,
        pct: r.mode === 'pct' ? Number(String(r.pct).replace(',', '.')) : null,
      })),
    };
    setSaving(true);
    try {
      if (init?.id) await api.put(`/restaurant/menu-periods/${init.id}`, body);
      else await api.post('/restaurant/menu-periods', body);
      toast.success(t('restPer.saved'));
      onSaved();
    } catch (err) { toast.error(errMsg(err, t('restPer.failed'))); }
    setSaving(false);
  };
  return (
    <Modal title={init?.id ? t('restPer.edit') : t('restPer.new')} onClose={onClose}>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <label className="col-span-2 block"><span className="block text-xs font-semibold text-slate-600 mb-1">{t('restPer.name')}</span>
          <input className={inputCls} value={f.name} onChange={e => set('name', e.target.value)} placeholder={t('restPer.namePh')} /></label>
        <label className="block"><span className="block text-xs font-semibold text-slate-600 mb-1">{t('restPer.from')}</span>
          <input type="time" className={inputCls} value={f.start_time} onChange={e => set('start_time', e.target.value)} /></label>
        <label className="block"><span className="block text-xs font-semibold text-slate-600 mb-1">{t('restPer.to')}</span>
          <input type="time" className={inputCls} value={f.end_time} onChange={e => set('end_time', e.target.value)} /></label>
      </div>
      <p className="text-[11px] text-slate-500 -mt-1">{t('restPer.timeHint')}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {DAYS.map(d => (
          <button key={d} type="button" onClick={() => toggleDay(d)}
                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold ${f.weekdays.includes(d) ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-600'}`}>
            {t(`restPer.wd${d}`)}
          </button>
        ))}
        <span className="text-[11px] text-slate-500 ml-1">{f.weekdays.length === 0 ? t('restPer.everyDay') : ''}</span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {branches.length > 1 && (
          <label className="block"><span className="block text-xs font-semibold text-slate-600 mb-1">{t('restPer.branch')}</span>
            <select className={inputCls} value={f.branch_id} onChange={e => set('branch_id', e.target.value)}>
              <option value="">{t('restPer.allBranches')}</option>
              {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select></label>
        )}
        <label className="flex items-center gap-2 text-sm text-slate-700 mt-5">
          <input type="checkbox" checked={f.is_active} onChange={e => set('is_active', e.target.checked)} />{t('restPer.active')}
        </label>
      </div>

      <div className="border-t border-slate-100 pt-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-bold text-slate-800">{t('restPer.rules')}</span>
          <button className={btnGhost} onClick={() => set('rules', [...f.rules, { target: 'p', id: '', mode: 'pct', price: '', pct: '' }])}>
            <Plus className="w-4 h-4" />{t('restPer.addRule')}
          </button>
        </div>
        {f.rules.length === 0 && <p className="text-xs text-slate-500">{t('restPer.noRules')}</p>}
        {f.rules.map((r, i) => (
          <div key={i} className="grid grid-cols-[90px_1fr_150px_100px_32px] gap-2 items-center">
            <select className={inputCls} value={r.target} onChange={e => { setRule(i, 'target', e.target.value); setRule(i, 'id', ''); if (e.target.value === 'c' && r.mode === 'price') setRule(i, 'mode', 'pct'); }}>
              <option value="p">{t('restPer.dish')}</option>
              <option value="c">{t('restPer.category')}</option>
            </select>
            <select className={inputCls} value={r.id} onChange={e => setRule(i, 'id', e.target.value)}>
              <option value="">-</option>
              {(r.target === 'p' ? items : categories).map(x => <option key={x.id} value={x.id}>{x.name}{r.target === 'p' ? ` (${money(x.sale_price)})` : ''}</option>)}
            </select>
            <select className={inputCls} value={r.mode} onChange={e => setRule(i, 'mode', e.target.value)}>
              <option value="only">{t('restPer.modeOnly')}</option>
              <option value="pct">{t('restPer.modePct')}</option>
              {r.target === 'p' && <option value="price">{t('restPer.modePrice')}</option>}
            </select>
            {r.mode === 'only' ? <span /> : (
              <input className={inputCls} inputMode="decimal" value={r.mode === 'price' ? r.price : r.pct}
                     placeholder={r.mode === 'price' ? t('restPer.price') : '%'} onChange={e => setRule(i, r.mode === 'price' ? 'price' : 'pct', e.target.value)} />
            )}
            <button className="p-1.5 text-slate-400 hover:text-rose-600" onClick={() => set('rules', f.rules.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button>
          </div>
        ))}
        <p className="text-[11px] text-slate-500">{t('restPer.rulesHint')}</p>
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <button className={btnGhost} onClick={onClose}>{t('common.cancel')}</button>
        <button className={btnPrimary} disabled={saving || !f.name.trim()} onClick={save}>{t('restPer.save')}</button>
      </div>
    </Modal>
  );
}

export default function RestaurantMenuPeriods() {
  const { t } = useLang();
  const { branches, currentBranchId, assignedBranchId } = useBranch();
  const [data, setData] = useState(null);
  const [items, setItems] = useState([]);
  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState(null);
  const [at, setAt] = useState(nowLocal);
  const [previewBranch, setPreviewBranch] = useState(null);
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    if (previewBranch) return;
    const b = currentBranchId ?? assignedBranchId ?? branches?.[0]?.id ?? null;
    if (b) setPreviewBranch(b);
  }, [previewBranch, currentBranchId, assignedBranchId, branches]);

  const load = useCallback(() => {
    api.get('/restaurant/menu-periods').then(r => setData(r.data)).catch(err => toast.error(errMsg(err, t('restPer.failed'))));
  }, [t]);
  useEffect(() => {
    load();
    api.get('/restaurant/menu/items', { params: { kind: 'dish,goods' } }).then(r => setItems(r.data)).catch(() => {});
    api.get('/restaurant/menu/categories').then(r => setCategories(r.data)).catch(() => {});
  }, [load]);
  const loadPreview = useCallback(() => {
    if (!previewBranch) return;
    api.get('/restaurant/menu-periods/preview', { params: { branch_id: previewBranch, at }, _silent: true })
      .then(r => setPreview(r.data)).catch(() => setPreview(null));
  }, [previewBranch, at]);
  useEffect(() => { loadPreview(); }, [loadPreview, data]);

  const names = useMemo(() => ({
    p: Object.fromEntries(items.map(x => [x.id, x.name])), c: Object.fromEntries(categories.map(x => [x.id, x.name])),
  }), [items, categories]);
  const del = p => {
    if (!window.confirm(t('restPer.deleteConfirm', { name: p.name }))) return;
    api.delete(`/restaurant/menu-periods/${p.id}`).then(() => { toast.success(t('restPer.saved')); load(); })
      .catch(err => toast.error(errMsg(err, t('restPer.failed'))));
  };
  const ruleText = r => {
    const target = r.product_id ? names.p[r.product_id] || `#${r.product_id}` : `${t('restPer.category')}: ${names.c[r.category_id] || `#${r.category_id}`}`;
    if (r.mode === 'only') return `${target}: ${t('restPer.modeOnly').toLowerCase()}`;
    if (r.mode === 'price') return `${target}: ${money(r.price)}`;
    return `${target}: -${r.pct}%`;
  };

  return (
    <div className="space-y-4 max-w-6xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800">{t('restPer.title')}</h1>
          <p className="text-sm text-slate-500">{t('restPer.desc')}</p>
        </div>
        <button className={btnPrimary} onClick={() => setForm({ init: null })}><Plus className="w-4 h-4" />{t('restPer.new')}</button>
      </div>

      {data && data.periods.length === 0 && <div className="text-sm text-slate-400 py-8 text-center bg-white border border-slate-200 rounded-xl">{t('restPer.empty')}</div>}
      <div className="grid gap-3 md:grid-cols-2">
        {(data?.periods || []).map(p => (
          <div key={p.id} className={`bg-white border rounded-xl p-3 space-y-2 ${p.active_now ? 'border-emerald-400' : 'border-slate-200'} ${p.is_active ? '' : 'opacity-60'}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-bold text-slate-800">{p.name}
                  {p.active_now && <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[11px] font-semibold">{t('restPer.nowActive')}</span>}
                  {!p.is_active && <span className="ml-2 text-[11px] font-normal text-slate-500">{t('restPer.inactive')}</span>}
                </div>
                <div className="text-xs text-slate-500">
                  {p.start_time}-{p.end_time}, {p.weekdays.length ? p.weekdays.map(d => t(`restPer.wd${d}`)).join(' ') : t('restPer.everyDay')}
                  {p.branch_id ? `, ${branches.find(b => b.id === p.branch_id)?.name || ''}` : ''}
                </div>
              </div>
              <div className="flex gap-1.5 shrink-0">
                <button className={btnGhost} onClick={() => setForm({ init: p })}>{t('restPer.editShort')}</button>
                <button className={btnDanger} onClick={() => del(p)}><Trash2 className="w-4 h-4" /></button>
              </div>
            </div>
            {p.rules.length > 0 ? (
              <ul className="text-xs text-slate-600 space-y-0.5">{p.rules.map(r => <li key={r.id}>{ruleText(r)}</li>)}</ul>
            ) : <p className="text-xs text-slate-400">{t('restPer.noRules')}</p>}
          </div>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl">
        <div className="px-3 py-2 border-b border-slate-100 flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-slate-800 mr-auto">{t('restPer.preview')}</span>
          {branches.length > 1 && (
            <select className="px-2 py-1.5 border border-slate-200 rounded-lg text-sm" value={previewBranch ?? ''} onChange={e => setPreviewBranch(Number(e.target.value))}>
              {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          <input type="datetime-local" className="px-2 py-1.5 border border-slate-200 rounded-lg text-sm" value={at} onChange={e => e.target.value && setAt(e.target.value)} />
        </div>
        {preview && (
          <div className="p-3 space-y-2">
            <div className="text-xs text-slate-600">{t('restPer.activeAt')}: {preview.active_periods.length ? preview.active_periods.join(', ') : '-'}</div>
            {preview.items.length === 0 ? <div className="text-xs text-slate-400">{t('restPer.noChanges')}</div> : (
              <table className="w-full text-sm">
                <thead className="text-xs text-slate-500 bg-slate-50">
                  <tr><th className="text-left px-2 py-1.5">{t('restPer.dish')}</th><th className="text-right px-2 py-1.5">{t('restPer.base')}</th>
                    <th className="text-right px-2 py-1.5">{t('restPer.priceNow')}</th><th className="text-left px-2 py-1.5">{t('restPer.status')}</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.items.map(x => (
                    <tr key={x.product_id}>
                      <td className="px-2 py-1.5">{x.name}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-slate-500">{money(x.base)}{x.branch_price != null ? ` / ${money(x.branch_price)}` : ''}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums font-semibold">{money(x.price)}</td>
                      <td className="px-2 py-1.5 text-xs">{x.available ? (x.period || '') : <span className="text-rose-700">{t('restPer.badgeTimeOff')}: {x.reason}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="text-[11px] text-slate-500">{t('restPer.previewHint')}</p>
          </div>
        )}
      </div>

      {form && <PeriodForm init={form.init} branches={branches} items={items} categories={categories} t={t}
                           onClose={() => setForm(null)} onSaved={() => { setForm(null); load(); }} />}
    </div>
  );
}
