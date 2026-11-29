import { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { Plus, Copy, Trash2, Tablet, ImagePlus } from 'lucide-react';
import api from '../../../api/axios';
import { useLang } from '../../../context/LangContext';
import { useBranch } from '../../../context/BranchContext';

// R6.1: ofitsiant planshetlari. Menejer planshetni ulaydi: maxfiy havola bir marta ko'rsatiladi, planshetda
// ochilgach saqlanadi. Keyin xodimlar shu planshetda ismini tanlab PIN bilan kiradi. Backend: restaurant_terminal.py.

const inputCls = 'w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-sm text-slate-800 focus:outline-none focus:border-blue-500';
const btnPrimary = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50';
const btnGhost = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold';

const timeFmt = iso => (iso ? new Date(iso).toLocaleString('uz-UZ', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');

// Kassaga (E-Code POS Restoran) va planshetga kod bilan kirish: xodimga 1-6 raqamli kod. Korxona ichida noyob;
// kassa qurilmasi bitta restoran va filialga ulangani uchun boshqa restorandagi xuddi shu kod bilan to'qnashmaydi.
function StaffCodes({ t }) {
  const [rows, setRows] = useState(null);
  const [edit, setEdit] = useState(null);     // {user_id, name}
  const [code, setCode] = useState('');
  const [saving, setSaving] = useState(false);
  const load = useCallback(() => {
    api.get('/restaurant/terminals/staff-codes').then(r => setRows(r.data)).catch(() => setRows([]));
  }, []);
  useEffect(() => { load(); }, [load]);
  const save = async () => {
    setSaving(true);
    try {
      await api.put(`/restaurant/terminals/staff-codes/${edit.user_id}`, { code });
      toast.success(t('restTerm.codeSaved'));
      setEdit(null); setCode(''); load();
    } catch (err) {
      const d = err.response?.data?.detail;
      toast.error((typeof d === 'object' ? d?.message : d) || t('restTerm.failed'));
    }
    setSaving(false);
  };
  const remove = async row => {
    if (!window.confirm(t('restTerm.codeRemoveConfirm', { name: row.name }))) return;
    try { await api.delete(`/restaurant/terminals/staff-codes/${row.user_id}`); load(); }
    catch (err) { toast.error(err.response?.data?.detail || t('restTerm.failed')); }
  };
  if (rows === null) return null;
  return (
    <div className="bg-white border border-slate-200 rounded-xl">
      <div className="px-4 py-2.5 border-b border-slate-100">
        <div className="text-sm font-bold text-slate-800">{t('restTerm.codesTitle')}</div>
        <p className="text-xs text-slate-500 mt-0.5">{t('restTerm.codesHint')}</p>
      </div>
      <div className="divide-y divide-slate-100">
        {rows.length === 0 && <div className="px-4 py-6 text-center text-sm text-slate-400">{t('restTerm.codesNone')}</div>}
        {rows.map(row => (
          <div key={row.user_id} className="px-4 py-2.5 flex items-center gap-3 text-sm">
            <span className="font-semibold text-slate-800">{row.name}</span>
            <span className="text-xs text-slate-500">{row.role}</span>
            <span className={`ml-auto font-mono text-sm ${row.has_code ? 'text-slate-800' : 'text-slate-400'}`}>
              {row.has_code ? '•'.repeat(row.code_len || 4) : t('restTerm.codeNo')}
            </span>
            {edit?.user_id === row.user_id ? (
              <div className="flex items-center gap-1.5">
                <input autoFocus inputMode="numeric" maxLength={6} value={code}
                       onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                       onKeyDown={e => { if (e.key === 'Enter' && code) save(); if (e.key === 'Escape') setEdit(null); }}
                       className="w-24 px-2 py-1.5 border border-slate-300 rounded-lg text-sm font-mono tracking-widest" placeholder="1234" />
                <button className={btnPrimary} disabled={saving || !code} onClick={save}>{t('restTerm.codeSave')}</button>
                <button className={btnGhost} onClick={() => setEdit(null)}>{t('common.cancel')}</button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5">
                <button className={btnGhost} onClick={() => { setEdit(row); setCode(''); }}>{row.has_code ? t('restTerm.codeChange') : t('restTerm.codeGive')}</button>
                {row.has_code && <button className="p-1.5 text-slate-400 hover:text-rose-600" title={t('restTerm.codeRemove')} onClick={() => remove(row)}><Trash2 className="w-4 h-4" /></button>}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// Kassa qulf ekrani: chap tomonda restoran banneri va logotipi (kassa ularni /restaurant/terminal/info dan oladi
// va diskda keshlaydi, internet uzilganda ham ko'rinadi). Rasm /uploads/product-image orqali siqib saqlanadi.
function LockScreenImages({ t, st, saveSetting }) {
  const [busy, setBusy] = useState('');
  const pick = async (key, file) => {
    if (!file) return;
    setBusy(key);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const { data } = await api.post('/uploads/product-image', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      await saveSetting({ [key]: data.url });
    } catch (err) {
      const d = err.response?.data?.detail;
      toast.error((typeof d === 'object' ? d?.message : d) || t('restTerm.failed'));
    }
    setBusy('');
  };
  const slot = (key, box, hint) => (
    <div className="space-y-1.5">
      <div className="text-xs font-semibold text-slate-600">{t(`restTerm.${key}`)}</div>
      <div className={`${box} relative border border-slate-200 rounded-lg bg-slate-50 overflow-hidden flex items-center justify-center`}>
        {st[key]
          ? <img src={st[key]} alt="" className={`w-full h-full ${key === 'pos_logo' ? 'object-contain p-2 bg-white' : 'object-cover'}`} />
          : <ImagePlus className="w-6 h-6 text-slate-300" />}
      </div>
      <div className="flex items-center gap-1.5">
        <label className={`${btnGhost} cursor-pointer ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
          <ImagePlus className="w-4 h-4" />{busy === key ? t('restTerm.uploading') : st[key] ? t('restTerm.imgChange') : t('restTerm.imgUpload')}
          <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
                 onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; pick(key, f); }} />
        </label>
        {st[key] && <button className="p-1.5 text-slate-400 hover:text-rose-600" title={t('restTerm.imgRemove')}
                            onClick={() => saveSetting({ [key]: '' })}><Trash2 className="w-4 h-4" /></button>}
      </div>
      <p className="text-xs text-slate-500">{hint}</p>
    </div>
  );
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
      <div>
        <div className="text-sm font-bold text-slate-800">{t('restTerm.lockTitle')}</div>
        <p className="text-xs text-slate-500 mt-0.5">{t('restTerm.lockHint')}</p>
      </div>
      <div className="flex flex-wrap gap-6">
        {slot('pos_banner', 'w-40 h-48', t('restTerm.bannerHint'))}
        {slot('pos_logo', 'w-28 h-28', t('restTerm.logoHint'))}
      </div>
    </div>
  );
}

export default function RestaurantTerminals() {
  const { t } = useLang();
  const { branches, currentBranchId, assignedBranchId } = useBranch();
  const [rows, setRows] = useState([]);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('waiter');      // waiter | kiosk | board
  const [branchId, setBranchId] = useState(null);
  const [created, setCreated] = useState(null);   // {name, link}
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (branchId) return;
    const b = currentBranchId ?? assignedBranchId ?? branches?.[0]?.id ?? null;
    if (b) setBranchId(b);
  }, [branchId, currentBranchId, assignedBranchId, branches]);

  // fast-food: kiosk va raqam ekrani sozlamalari
  const [st, setSt] = useState(null);
  useEffect(() => { api.get('/restaurant/settings', { _silent: true }).then(r => setSt(r.data)).catch(() => {}); }, []);
  const saveSetting = async patch => {
    try { const r = await api.put('/restaurant/settings', patch); setSt(r.data); toast.success(t('restTerm.saved')); }
    catch (err) { const d = err.response?.data?.detail; toast.error((typeof d === 'object' ? d?.message : d) || t('restTerm.failed')); }
  };

  const load = useCallback(() => {
    api.get('/restaurant/terminals').then(r => setRows(r.data))
      .catch(err => toast.error(err.response?.data?.detail || t('restTerm.failed')));
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const r = await api.post('/restaurant/terminals', { name: name.trim(), branch_id: branchId, kind });
      const path = { waiter: '/waiter?t=', kiosk: '/kiosk?t=', board: '/board?t=' }[r.data.kind || 'waiter'];
      setCreated({ name: r.data.name, kind: r.data.kind, link: `${window.location.origin}${path}${encodeURIComponent(r.data.token)}` });
      setName('');
      load();
    } catch (err) { const d = err.response?.data?.detail; toast.error((typeof d === 'object' ? d?.message : d) || t('restTerm.failed')); }
    finally { setBusy(false); }
  };
  const revoke = async row => {
    if (!window.confirm(`${t('restTerm.confirmRevoke')}: ${row.name}?`)) return;
    try {
      await api.delete(`/restaurant/terminals/${row.id}`);
      toast.success(t('restTerm.revoked'));
      load();
    } catch (err) { toast.error(err.response?.data?.detail || t('restTerm.failed')); }
  };
  const copy = async text => {
    try { await navigator.clipboard.writeText(text); toast.success(t('restTerm.copied')); }
    catch { toast.error(t('restTerm.copyFailed')); }
  };

  return (
    <div className="space-y-4 max-w-4xl">
      <div>
        <h1 className="text-xl font-bold text-slate-800">{t('restTerm.title')}</h1>
        <p className="text-sm text-slate-500">{t('restTerm.desc')}</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="text-sm font-bold text-slate-800">{t('restTerm.add')}</div>
        <div className="flex flex-wrap gap-1.5">
          {['waiter', 'kiosk', 'board'].map(k => (
            <button key={k} onClick={() => setKind(k)}
                    className={`px-3 py-1.5 rounded-lg border text-sm font-semibold ${kind === k ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-600'}`}>
              {t(`restTerm.kind_${k}`)}
            </button>
          ))}
        </div>
        <p className="text-xs text-slate-500">{t(`restTerm.kindHint_${kind}`)}</p>
        <div className="flex flex-wrap gap-2">
          <input className={`${inputCls} flex-1 min-w-[200px]`} value={name} maxLength={100} placeholder={t('restTerm.namePh')}
                 onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') create(); }} />
          {branches.length > 1 && (
            <select className="px-2 py-2 border border-slate-200 rounded-lg text-sm" value={branchId ?? ''} onChange={e => setBranchId(Number(e.target.value))}>
              {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          <button className={btnPrimary} disabled={busy || !name.trim()} onClick={create}><Plus className="w-4 h-4" />{t('restTerm.create')}</button>
        </div>
        {created && (
          <div className="border border-amber-300 bg-amber-50 rounded-lg p-3 space-y-2">
            <div className="text-sm font-semibold text-amber-900">{t('restTerm.linkTitle')}: {created.name}</div>
            <p className="text-xs text-amber-900">{t('restTerm.linkHint')}</p>
            <div className="flex gap-2">
              <code className="flex-1 text-xs bg-white border border-amber-200 rounded p-2 break-all">{created.link}</code>
              <button className={btnGhost} onClick={() => copy(created.link)}><Copy className="w-4 h-4" />{t('restTerm.copy')}</button>
            </div>
          </div>
        )}
        <p className="text-xs text-slate-500">{t('restTerm.pinHint')}</p>
      </div>

      <StaffCodes t={t} />

      {st && <LockScreenImages t={t} st={st} saveSetting={saveSetting} />}

      {st && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="text-sm font-bold text-slate-800">{t('restTerm.kioskSettings')}</div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-700">
            <label className="flex items-center gap-2"><input type="checkbox" checked={!!st.order_number_screen} onChange={e => saveSetting({ order_number_screen: e.target.checked })} />{t('restTerm.setBoard')}</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={st.kiosk_dine_in !== false} onChange={e => saveSetting({ kiosk_dine_in: e.target.checked })} />{t('restTerm.setDineIn')}</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={st.kiosk_takeaway !== false} onChange={e => saveSetting({ kiosk_takeaway: e.target.checked })} />{t('restTerm.setTakeaway')}</label>
            <label className="flex items-center gap-2">{t('restTerm.setKitchen')}
              <select className="px-2 py-1 border border-slate-200 rounded-lg text-sm" value={st.kiosk_kitchen_on || 'paid'} onChange={e => saveSetting({ kiosk_kitchen_on: e.target.value })}>
                <option value="paid">{t('restTerm.kitchenPaid')}</option>
                <option value="order">{t('restTerm.kitchenOrder')}</option>
              </select>
            </label>
          </div>
          <p className="text-xs text-slate-500">{t('restTerm.kioskHint')}</p>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl">
        <div className="px-4 py-2.5 border-b border-slate-100 text-sm font-bold text-slate-800">{t('restTerm.list')}</div>
        <div className="divide-y divide-slate-100">
          {rows.length === 0 && <div className="px-4 py-6 text-center text-sm text-slate-400">{t('restTerm.none')}</div>}
          {rows.map(row => (
            <div key={row.id} className="px-4 py-2.5 flex items-center gap-3 text-sm">
              <Tablet className="w-4 h-4 text-slate-400" />
              <span className="font-semibold text-slate-800">{row.name}</span>
              <span className="text-xs px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{t(`restTerm.kind_${row.kind || 'waiter'}`)}</span>
              <span className="text-slate-500">{row.branch_name}</span>
              <span className="ml-auto text-xs text-slate-400">
                {row.last_used_at ? `${t('restTerm.lastUsed')}: ${timeFmt(row.last_used_at)}` : t('restTerm.notUsed')}
              </span>
              <button className="p-1.5 text-slate-400 hover:text-rose-600" title={t('restTerm.revoke')} onClick={() => revoke(row)}>
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
