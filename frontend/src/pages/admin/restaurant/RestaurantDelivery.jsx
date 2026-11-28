import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { X, Plus, MapPin, Phone, ExternalLink } from 'lucide-react';
import api from '../../../api/axios';
import { useLang } from '../../../context/LangContext';
import { useBranch } from '../../../context/BranchContext';

// R8.2: yetkazish va olib ketish paneli. Telegram Mini App buyurtmalari: qabul qilish (oshxonaga), tayyor,
// kuryer biriktirish, yo'lda, yetkazildi; to'lov va bekor qilish chek ekranida. Zonalar: radius yoki poligon,
// narx, eng kam buyurtma, bepul chegarasi. Backend: app/routers/restaurant_delivery.py.

const inputCls = 'w-full px-3 py-2 border border-slate-200 rounded-lg bg-white text-sm text-slate-800 focus:outline-none focus:border-blue-500';
const btn = 'inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold disabled:opacity-50';
const btnPrimary = `${btn} bg-blue-600 hover:bg-blue-700 text-white`;
const btnGhost = `${btn} border border-slate-200 bg-white hover:bg-slate-50 text-slate-700`;
const btnDanger = `${btn} border border-rose-200 bg-white hover:bg-rose-50 text-rose-700`;
const STATUS_CLS = {
  new: 'bg-amber-50 text-amber-800 border-amber-200',
  accepted: 'bg-blue-50 text-blue-800 border-blue-200',
  ready: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  on_way: 'bg-orange-50 text-orange-800 border-orange-200',
  delivered: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

const money = v => Math.round(Number(v) || 0).toLocaleString('uz-UZ');
const errMsg = (err, fb) => {
  const d = err?.response?.data?.detail;
  return typeof d === 'string' ? d : d?.message || fb;
};
const hhmm = iso => { if (!iso) return ''; const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const minsAgo = iso => iso ? Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)) : 0;
const num = v => { const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };

function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-start justify-center overflow-y-auto p-4" onMouseDown={onClose}>
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-lg mt-10" onMouseDown={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100">
          <h3 className="text-base font-bold text-slate-800">{title}</h3>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5 space-y-3">{children}</div>
      </div>
    </div>
  );
}

function Field({ label, children, hint }) {
  return (
    <label className="block">
      <span className="block text-xs font-semibold text-slate-600 mb-1">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-slate-400 mt-0.5">{hint}</span>}
    </label>
  );
}

function ZoneModal({ branchId, init, onClose, onSaved, t }) {
  const [f, setF] = useState(() => ({
    name: init?.name || '', kind: init?.kind || 'radius',
    center_lat: init?.center_lat ?? '', center_lng: init?.center_lng ?? '', radius_km: init?.radius_km ?? '3',
    polygon: (init?.polygon || []).map(p => `${p[0]}, ${p[1]}`).join('\n'),
    fee: init?.fee ?? '', min_order: init?.min_order ?? '', free_from: init?.free_from ?? '', eta_min: init?.eta_min ?? '',
    sort_order: init?.sort_order ?? 0, is_active: init?.is_active ?? true,
  }));
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const save = async () => {
    const body = {
      branch_id: branchId, name: f.name, kind: f.kind, fee: num(f.fee) ?? 0, min_order: num(f.min_order) ?? 0,
      free_from: f.free_from === '' ? null : num(f.free_from), eta_min: f.eta_min === '' ? null : num(f.eta_min),
      sort_order: num(f.sort_order) ?? 0, is_active: f.is_active,
    };
    if (f.kind === 'radius') {
      Object.assign(body, { center_lat: num(f.center_lat), center_lng: num(f.center_lng), radius_km: num(f.radius_km) });
    } else {
      const pts = f.polygon.split('\n').map(s => s.trim()).filter(Boolean).map(s => s.split(/[,;\s]+/).map(num));
      if (pts.some(p => p.length !== 2 || p.some(v => v === null))) { toast.error(t('restDel.polygonFormat')); return; }
      body.polygon = pts;
    }
    setSaving(true);
    try {
      if (init?.id) await api.put(`/restaurant/delivery/zones/${init.id}`, body);
      else await api.post('/restaurant/delivery/zones', body);
      toast.success(t('restDel.saved'));
      onSaved();
    } catch (err) { toast.error(errMsg(err, t('restDel.failed'))); }
    setSaving(false);
  };
  const mapUrl = f.kind === 'radius' && num(f.center_lat) !== null && num(f.center_lng) !== null
    ? `https://www.google.com/maps?q=${num(f.center_lat)},${num(f.center_lng)}` : null;
  return (
    <Modal title={init?.id ? t('restDel.zoneEdit') : t('restDel.zoneNew')} onClose={onClose}>
      <Field label={t('restDel.zoneName')}><input className={inputCls} value={f.name} onChange={e => set('name', e.target.value)} /></Field>
      <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
        {['radius', 'polygon'].map(k => (
          <button key={k} type="button" onClick={() => set('kind', k)}
                  className={`py-1.5 rounded-md text-sm font-semibold ${f.kind === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>
            {k === 'radius' ? t('restDel.kindRadius') : t('restDel.kindPolygon')}
          </button>
        ))}
      </div>
      {f.kind === 'radius' ? (
        <>
          <div className="grid grid-cols-3 gap-3">
            <Field label={t('restDel.lat')}><input className={inputCls} value={f.center_lat} onChange={e => set('center_lat', e.target.value)} placeholder="41.311" /></Field>
            <Field label={t('restDel.lng')}><input className={inputCls} value={f.center_lng} onChange={e => set('center_lng', e.target.value)} placeholder="69.279" /></Field>
            <Field label={t('restDel.radius')}><input className={inputCls} value={f.radius_km} onChange={e => set('radius_km', e.target.value)} /></Field>
          </div>
          <p className="text-[11px] text-slate-500">{t('restDel.centerHint')}{mapUrl && <a href={mapUrl} target="_blank" rel="noreferrer" className="ml-1 text-blue-600 underline">{t('restDel.openMap')}</a>}</p>
        </>
      ) : (
        <Field label={t('restDel.polygon')} hint={t('restDel.polygonHint')}>
          <textarea className={`${inputCls} font-mono text-xs`} rows={6} value={f.polygon} onChange={e => set('polygon', e.target.value)} placeholder={'41.30, 69.20\n41.30, 69.30\n41.35, 69.30'} />
        </Field>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('restDel.fee')}><input className={inputCls} inputMode="numeric" value={f.fee} onChange={e => set('fee', e.target.value)} /></Field>
        <Field label={t('restDel.minOrder')}><input className={inputCls} inputMode="numeric" value={f.min_order} onChange={e => set('min_order', e.target.value)} /></Field>
        <Field label={t('restDel.freeFrom')} hint={t('restDel.freeFromHint')}><input className={inputCls} inputMode="numeric" value={f.free_from} onChange={e => set('free_from', e.target.value)} /></Field>
        <Field label={t('restDel.eta')}><input className={inputCls} inputMode="numeric" value={f.eta_min} onChange={e => set('eta_min', e.target.value)} /></Field>
        <Field label={t('restDel.sort')} hint={t('restDel.sortHint')}><input className={inputCls} inputMode="numeric" value={f.sort_order} onChange={e => set('sort_order', e.target.value)} /></Field>
        <label className="flex items-center gap-2 text-sm text-slate-700 mt-5">
          <input type="checkbox" checked={f.is_active} onChange={e => set('is_active', e.target.checked)} />{t('restDel.active')}
        </label>
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <button className={btnGhost} onClick={onClose}>{t('common.cancel')}</button>
        <button className={btnPrimary} disabled={saving || !f.name.trim()} onClick={save}>{t('restDel.save')}</button>
      </div>
    </Modal>
  );
}

function OrderCard({ o, couriers, onAction, onCourier, onOpen, busy, t }) {
  const items = (o.items || []).filter(i => i.status !== 'cancelled');
  const isDelivery = o.order_type === 'delivery';
  const ds = o.delivery_status;
  const map = o.delivery_lat != null && o.delivery_lng != null ? `https://www.google.com/maps?q=${o.delivery_lat},${o.delivery_lng}` : null;
  const late = ds === 'new' && minsAgo(o.opened_at) >= 5;
  return (
    <div className={`bg-white border rounded-xl p-3 flex flex-col gap-2 ${late ? 'border-amber-400' : 'border-slate-200'}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-bold text-slate-900">#{o.daily_no}</span>
          <span className="text-xs font-semibold text-slate-500">{isDelivery ? t('restDel.typeDelivery') : t('restDel.typeTakeaway')}</span>
          <span className="text-xs text-slate-400">{hhmm(o.opened_at)}, {minsAgo(o.opened_at)} {t('restDel.min')}</span>
        </div>
        <span className={`px-2 py-0.5 rounded-md border text-xs font-semibold whitespace-nowrap ${STATUS_CLS[ds] || 'bg-slate-50 text-slate-600 border-slate-200'}`}>
          {t(`restDel.st_${ds}`)}
        </span>
      </div>
      <div className="text-sm text-slate-700">
        <div className="font-semibold">{o.customer_name || '-'}</div>
        {o.contact_phone && <a href={`tel:${o.contact_phone}`} className="inline-flex items-center gap-1 text-xs text-blue-700"><Phone className="w-3 h-3" />{o.contact_phone}</a>}
        {isDelivery && o.delivery_address && (
          <div className="flex items-start gap-1 text-xs text-slate-600 mt-0.5">
            <MapPin className="w-3 h-3 mt-0.5 shrink-0" /><span>{o.delivery_address}</span>
            {map && <a href={map} target="_blank" rel="noreferrer" className="text-blue-700 inline-flex items-center gap-0.5 ml-1">{t('restDel.map')}<ExternalLink className="w-3 h-3" /></a>}
          </div>
        )}
      </div>
      <div className="text-xs text-slate-600 border-t border-slate-100 pt-2">
        {items.map(i => (
          <div key={i.id} className="flex justify-between gap-2">
            <span className="truncate">{i.name} x{i.quantity}{i.modifiers?.length ? ` (${i.modifiers.map(m => m.name).join(', ')})` : ''}{i.comment ? `, ${i.comment}` : ''}</span>
          </div>
        ))}
        {o.comment && <div className="text-amber-700 mt-1">{t('restDel.comment')}: {o.comment}</div>}
      </div>
      <div className="flex items-center justify-between text-sm">
        <span className="text-slate-500 text-xs">
          {o.pay_method === 'card' ? t('restDel.payCard') : t('restDel.payCash')}
          {o.status === 'paid' && <span className="ml-1.5 font-semibold text-emerald-700">{t('restDel.paid')}</span>}
          {o.delivery_fee > 0 && <span className="ml-1.5">{t('restDel.feeShort')}: {money(o.delivery_fee)}</span>}
        </span>
        <span className="font-bold text-slate-900">{money(o.total)}</span>
      </div>
      {isDelivery && ds !== 'delivered' && (
        <select className={`${inputCls} py-1.5`} value={o.courier_id || ''} disabled={busy} onChange={e => onCourier(o, e.target.value ? Number(e.target.value) : null)}>
          <option value="">{t('restDel.noCourier')}</option>
          {couriers.map(c => <option key={c.id} value={c.id}>{c.name}{c.bot_linked ? '' : ` (${t('restDel.noBot')})`}</option>)}
        </select>
      )}
      <div className="flex flex-wrap gap-1.5">
        {ds === 'new' && <button className={btnPrimary} disabled={busy} onClick={() => onAction(o, 'accept')}>{t('restDel.accept')}</button>}
        {ds === 'accepted' && <button className={btnGhost} disabled={busy} onClick={() => onAction(o, 'ready')}>{t('restDel.markReady')}</button>}
        {isDelivery && (ds === 'accepted' || ds === 'ready') && <button className={btnGhost} disabled={busy} onClick={() => onAction(o, 'on_way')}>{t('restDel.markOnWay')}</button>}
        {(ds === 'on_way' || (!isDelivery && ds === 'ready')) && (
          <button className={btnGhost} disabled={busy} onClick={() => onAction(o, 'delivered')}>{isDelivery ? t('restDel.markDelivered') : t('restDel.markHanded')}</button>
        )}
        <button className={`${btnGhost} ml-auto`} onClick={() => onOpen(o)}>{o.status === 'paid' ? t('restDel.open') : t('restDel.openPay')}</button>
      </div>
    </div>
  );
}

export default function RestaurantDelivery() {
  const { t } = useLang();
  const navigate = useNavigate();
  const { branches, currentBranchId, assignedBranchId } = useBranch();
  const [branchId, setBranchId] = useState(null);
  const [tab, setTab] = useState('active');
  const [data, setData] = useState(null);
  const [zones, setZones] = useState([]);
  const [zoneForm, setZoneForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const newIds = useRef(null);

  useEffect(() => {
    if (branchId) return;
    const b = currentBranchId ?? assignedBranchId ?? branches?.[0]?.id ?? null;
    if (b) setBranchId(b);
  }, [branchId, currentBranchId, assignedBranchId, branches]);

  const load = useCallback(() => {
    if (!branchId) return;
    api.get('/restaurant/delivery', { params: { branch_id: branchId, done: tab === 'done' }, _silent: true })
      .then(r => {
        setData(r.data);
        if (tab === 'active') {
          const ids = new Set(r.data.orders.filter(o => o.delivery_status === 'new').map(o => o.id));
          if (newIds.current) {
            const fresh = [...ids].filter(id => !newIds.current.has(id));
            if (fresh.length) toast(t('restDel.newArrived', { n: fresh.length }), { duration: 6000 });
          }
          newIds.current = ids;
        }
      })
      .catch(err => toast.error(errMsg(err, t('restDel.failed'))));
  }, [branchId, tab, t]);
  const loadZones = useCallback(() => {
    if (!branchId) return;
    api.get('/restaurant/delivery/zones', { params: { branch_id: branchId } }).then(r => setZones(r.data)).catch(() => setZones([]));
  }, [branchId]);
  useEffect(() => {
    if (tab === 'zones') { loadZones(); return undefined; }
    load();
    const p = setInterval(load, 15000);
    return () => clearInterval(p);
  }, [tab, load, loadZones]);
  useEffect(() => { newIds.current = null; }, [branchId]);

  const run = async (fn, ok) => {
    setBusy(true);
    try { await fn(); if (ok) toast.success(ok); load(); } catch (err) { toast.error(errMsg(err, t('restDel.failed'))); }
    setBusy(false);
  };
  const onAction = (o, a) => run(() => (a === 'accept'
    ? api.post(`/restaurant/delivery/${o.id}/accept`)
    : api.post(`/restaurant/delivery/${o.id}/status`, { status: a })));
  const onCourier = (o, id) => run(() => api.post(`/restaurant/delivery/${o.id}/courier`, { courier_id: id }), id ? t('restDel.courierSet') : null);
  const setSetting = (k, v) => run(() => api.put('/restaurant/settings', { [k]: v }));
  const delZone = z => {
    if (!window.confirm(t('restDel.zoneDeleteConfirm', { name: z.name }))) return;
    api.delete(`/restaurant/delivery/zones/${z.id}`).then(() => { toast.success(t('restDel.saved')); loadZones(); })
      .catch(err => toast.error(errMsg(err, t('restDel.failed'))));
  };

  const orders = data?.orders || [];
  const counts = orders.reduce((m, o) => ({ ...m, [o.delivery_status]: (m[o.delivery_status] || 0) + 1 }), {});
  const st = data?.settings || {};

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800">{t('restDel.title')}</h1>
          <p className="text-sm text-slate-500">{t('restDel.desc')}</p>
        </div>
        {branches.length > 1 && (
          <select className="px-2 py-2 border border-slate-200 rounded-lg text-sm" value={branchId ?? ''} onChange={e => setBranchId(Number(e.target.value))}>
            {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {['active', 'done', 'zones'].map(k => (
          <button key={k} onClick={() => setTab(k)} className={tab === k ? `${btn} bg-slate-800 text-white` : btnGhost}>
            {t(`restDel.tab_${k}`)}{k === 'active' && counts.new ? ` (${counts.new})` : ''}
          </button>
        ))}
        {data && tab !== 'zones' && (
          <div className="flex flex-wrap items-center gap-3 ml-auto text-xs text-slate-600">
            {[['delivery_enabled', 'setDelivery'], ['takeaway_enabled', 'setTakeaway'], ['delivery_auto_send_kitchen', 'setAuto']].map(([k, lbl]) => (
              <label key={k} className="flex items-center gap-1.5">
                <input type="checkbox" checked={!!st[k]} disabled={busy} onChange={e => setSetting(k, e.target.checked)} />{t(`restDel.${lbl}`)}
              </label>
            ))}
          </div>
        )}
      </div>

      {data && tab !== 'zones' && (!data.bot_connected || (data.couriers.length > 0 && !data.courier_bot_connected) || !data.zones) && (
        <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 space-y-0.5">
          {!data.bot_connected && <div className="text-amber-800">{t('restDel.noShopBot')}</div>}
          {data.couriers.length > 0 && !data.courier_bot_connected && <div>{t('restDel.noCourierBot')}</div>}
          {!data.zones && <div>{t('restDel.noZones', { fee: money(data.flat_fee) })}</div>}
        </div>
      )}

      {tab !== 'zones' && (
        <>
          {data && orders.length === 0 && <div className="text-sm text-slate-400 py-10 text-center">{tab === 'active' ? t('restDel.emptyActive') : t('restDel.emptyDone')}</div>}
          {tab === 'active' ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {orders.map(o => (
                <OrderCard key={o.id} o={o} couriers={data.couriers} busy={busy} t={t} onAction={onAction} onCourier={onCourier}
                           onOpen={x => navigate(`/admin/restaurant/orders?order=${x.id}`)} />
              ))}
            </div>
          ) : orders.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-slate-500 bg-slate-50">
                  <tr>
                    <th className="text-left px-3 py-2">#</th><th className="text-left px-3 py-2">{t('restDel.colType')}</th>
                    <th className="text-left px-3 py-2">{t('restDel.colCustomer')}</th><th className="text-left px-3 py-2">{t('restDel.colCourier')}</th>
                    <th className="text-left px-3 py-2">{t('restDel.colResult')}</th><th className="text-right px-3 py-2">{t('restDel.colTotal')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {orders.map(o => (
                    <tr key={o.id} className="hover:bg-slate-50 cursor-pointer" onClick={() => navigate(`/admin/restaurant/orders?order=${o.id}`)}>
                      <td className="px-3 py-2 font-semibold">#{o.daily_no} <span className="text-xs text-slate-400">{hhmm(o.opened_at)}</span></td>
                      <td className="px-3 py-2">{o.order_type === 'delivery' ? t('restDel.typeDelivery') : t('restDel.typeTakeaway')}</td>
                      <td className="px-3 py-2">{o.customer_name || '-'} <span className="text-xs text-slate-400">{o.contact_phone}</span></td>
                      <td className="px-3 py-2">{o.courier_name || '-'}</td>
                      <td className="px-3 py-2">{o.status === 'cancelled' ? <span className="text-rose-700">{t('restDel.cancelled')}</span> : <span className="text-emerald-700">{t('restDel.paid')}</span>}</td>
                      <td className="px-3 py-2 text-right font-semibold">{money(o.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === 'zones' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-slate-500">{t('restDel.zonesDesc')}</p>
            <button className={btnPrimary} onClick={() => setZoneForm({ init: null })}><Plus className="w-4 h-4" />{t('restDel.zoneNew')}</button>
          </div>
          {zones.length === 0 ? <div className="text-sm text-slate-400 py-8 text-center">{t('restDel.zonesEmpty')}</div> : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-slate-500 bg-slate-50">
                  <tr>
                    <th className="text-left px-3 py-2">{t('restDel.zoneName')}</th><th className="text-left px-3 py-2">{t('restDel.colArea')}</th>
                    <th className="text-right px-3 py-2">{t('restDel.fee')}</th><th className="text-right px-3 py-2">{t('restDel.minOrder')}</th>
                    <th className="text-right px-3 py-2">{t('restDel.freeFrom')}</th><th className="text-right px-3 py-2">{t('restDel.eta')}</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {zones.map(z => (
                    <tr key={z.id} className={z.is_active ? '' : 'text-slate-400'}>
                      <td className="px-3 py-2 font-semibold">{z.name}{!z.is_active && <span className="ml-1 text-xs font-normal">({t('restDel.inactive')})</span>}</td>
                      <td className="px-3 py-2 text-xs">{z.kind === 'radius' ? `${t('restDel.kindRadius')}: ${z.radius_km} km` : `${t('restDel.kindPolygon')}: ${(z.polygon || []).length} ${t('restDel.points')}`}</td>
                      <td className="px-3 py-2 text-right">{money(z.fee)}</td>
                      <td className="px-3 py-2 text-right">{money(z.min_order)}</td>
                      <td className="px-3 py-2 text-right">{z.free_from != null ? money(z.free_from) : '-'}</td>
                      <td className="px-3 py-2 text-right">{z.eta_min != null ? `${z.eta_min} ${t('restDel.min')}` : '-'}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <button className={btnGhost} onClick={() => setZoneForm({ init: z })}>{t('restDel.edit')}</button>
                        <button className={`${btnDanger} ml-1.5`} onClick={() => delZone(z)}>{t('restDel.delete')}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {zoneForm && <ZoneModal branchId={branchId} init={zoneForm.init} t={t} onClose={() => setZoneForm(null)}
                              onSaved={() => { setZoneForm(null); loadZones(); }} />}
    </div>
  );
}
