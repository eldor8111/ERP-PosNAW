import { useState, useEffect, useCallback, useMemo } from 'react';
import toast from 'react-hot-toast';
import { Printer, RefreshCw, ExternalLink } from 'lucide-react';
import qrcode from 'qrcode-generator';
import api from '../../../api/axios';
import { useLang } from '../../../context/LangContext';
import { useBranch } from '../../../context/BranchContext';

// R8.3: stol QR kodlari. Har stolga alohida havola (/m/{token}); chop etish varag'i (A4 da 3 ustun),
// QR menyu sozlamalari. Backend: app/routers/restaurant_qr.py.

const btn = 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold disabled:opacity-50';
const btnPrimary = `${btn} bg-blue-600 hover:bg-blue-700 text-white`;
const btnGhost = `${btn} border border-slate-200 bg-white hover:bg-slate-50 text-slate-700`;
const errMsg = (err, fb) => {
  const d = err?.response?.data?.detail;
  return typeof d === 'string' ? d : d?.message || fb;
};

function qrSvg(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

function QrCard({ url, title, sub, hint }) {
  const svg = useMemo(() => qrSvg(url), [url]);
  return (
    <div className="qr-card bg-white border border-slate-300 rounded-xl p-4 flex flex-col items-center text-center break-inside-avoid">
      <div className="text-lg font-bold text-slate-900">{title}</div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
      <div className="w-44 h-44 my-2 [&>svg]:w-full [&>svg]:h-full" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="text-xs text-slate-600">{hint}</div>
    </div>
  );
}

export default function RestaurantQr() {
  const { t } = useLang();
  const { branches, currentBranchId, assignedBranchId } = useBranch();
  const [branchId, setBranchId] = useState(null);
  const [data, setData] = useState(null);
  const [hall, setHall] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (branchId) return;
    const b = currentBranchId ?? assignedBranchId ?? branches?.[0]?.id ?? null;
    if (b) setBranchId(b);
  }, [branchId, currentBranchId, assignedBranchId, branches]);

  const load = useCallback(() => {
    if (!branchId) return;
    api.get('/restaurant/qr/tables', { params: { branch_id: branchId } })
      .then(r => setData(r.data)).catch(err => toast.error(errMsg(err, t('restQr.failed'))));
  }, [branchId, t]);
  useEffect(() => { load(); }, [load]);

  const origin = window.location.origin;
  const halls = useMemo(() => [...new Map((data?.tables || []).map(x => [x.hall_id, x.hall])).entries()], [data]);
  const tables = (data?.tables || []).filter(x => !hall || String(x.hall_id) === hall);
  const st = data?.settings || {};

  const setSetting = async (k, v) => {
    setBusy(true);
    try { await api.put('/restaurant/settings', { [k]: v }); load(); } catch (err) { toast.error(errMsg(err, t('restQr.failed'))); }
    setBusy(false);
  };
  const regenerate = async (x) => {
    if (!window.confirm(t('restQr.regenConfirm', { name: x.name }))) return;
    try { await api.post(`/restaurant/qr/tables/${x.table_id}/regenerate`); toast.success(t('restQr.regenDone')); load(); }
    catch (err) { toast.error(errMsg(err, t('restQr.failed'))); }
  };

  return (
    <div className="space-y-4 max-w-6xl">
      <style>{`@media print { body * { visibility: hidden !important; } #qr-sheet, #qr-sheet * { visibility: visible !important; } #qr-sheet { position: absolute; left: 0; top: 0; width: 100%; display: grid !important; grid-template-columns: repeat(3, 1fr); gap: 12px; } .qr-actions { display: none !important; } @page { margin: 10mm; } }`}</style>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800">{t('restQr.title')}</h1>
          <p className="text-sm text-slate-500">{t('restQr.desc')}</p>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          {branches.length > 1 && (
            <select className="px-2 py-2 border border-slate-200 rounded-lg text-sm" value={branchId ?? ''} onChange={e => setBranchId(Number(e.target.value))}>
              {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          {halls.length > 1 && (
            <select className="px-2 py-2 border border-slate-200 rounded-lg text-sm" value={hall} onChange={e => setHall(e.target.value)}>
              <option value="">{t('restQr.allHalls')}</option>
              {halls.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          )}
          <button className={btnPrimary} disabled={!tables.length} onClick={() => window.print()}><Printer className="w-4 h-4" />{t('restQr.print')}</button>
        </div>
      </div>

      {data && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-700">
          {[['qr_menu_enabled', 'setMenu'], ['qr_order_enabled', 'setOrder'], ['qr_auto_send_kitchen', 'setAuto'], ['qr_call_enabled', 'setCall']].map(([k, lbl]) => (
            <label key={k} className="flex items-center gap-2">
              <input type="checkbox" checked={!!st[k]} disabled={busy || (k === 'qr_auto_send_kitchen' && !st.qr_order_enabled)} onChange={e => setSetting(k, e.target.checked)} />
              {t(`restQr.${lbl}`)}
            </label>
          ))}
          <p className="w-full text-xs text-slate-500">{t('restQr.settingsHint')}</p>
        </div>
      )}

      {data && tables.length === 0 && <div className="text-sm text-slate-400 py-10 text-center">{t('restQr.noTables')}</div>}

      <div id="qr-sheet" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {tables.map(x => {
          const url = `${origin}/m/${x.token}`;
          return (
            <div key={x.table_id} className="flex flex-col gap-1.5">
              <QrCard url={url} title={`${t('restQr.table')} ${x.name}`} sub={x.hall} hint={t('restQr.scanHint')} />
              <div className="qr-actions flex gap-1.5">
                <a href={url} target="_blank" rel="noreferrer" className={`${btnGhost} flex-1 py-1.5`}><ExternalLink className="w-4 h-4" />{t('restQr.open')}</a>
                <button className={`${btnGhost} py-1.5`} title={t('restQr.regen')} onClick={() => regenerate(x)}><RefreshCw className="w-4 h-4" /></button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
