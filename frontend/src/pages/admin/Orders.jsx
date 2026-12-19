import { useState, useEffect, useRef } from 'react';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { CheckCircle, Clock, Truck, AlertCircle, X, Package, Download } from 'lucide-react';
import { loadXLSX, loadSaveAs } from '../../utils/excelLazy';
import { useLang } from '../../context/LangContext';
import { useAuth } from '../../context/AuthContext';
import { canFilterBranch, tBranch } from '../../components/customer/customerProfile';
import { useHeaderBranch } from '../../context/BranchContext';

const fmt = (v) => Number(v || 0).toLocaleString('uz-UZ');
const PAGE_SIZE = 50; // backend GET /orders: guruhlar bo'yicha sahifalash

export default function Orders({ embedded = false }) {
  const { t, lang } = useLang();
  const tb = (key) => tBranch(t, lang, key);
  const tf = (key, fallback) => { const s = t(key); return s === key ? fallback : s; };
  const { user: authUser } = useAuth();
  const showBranchFilter = canFilterBranch(authUser?.role);
  const [groups, setGroups] = useState([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [branches, setBranches] = useState([]);
  const headerBranch = useHeaderBranch();
  const [branchFilter, setBranchFilter] = useState(headerBranch);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('pending');
  const [detailGroup, setDetailGroup] = useState(null);
  const [couriers, setCouriers] = useState([]);
  const [assignGroup, setAssignGroup] = useState(null); // kuryer biriktirish modali
  const [assignCourierId, setAssignCourierId] = useState('');
  const [assigning, setAssigning] = useState(false);

  const STATUS_COLORS = {
    pending: { bg: 'bg-yellow-50', text: 'text-yellow-700', icon: Clock, label: t('order.status.pending') },
    confirmed: { bg: 'bg-blue-50', text: 'text-blue-700', icon: CheckCircle, label: t('order.status.confirmed') },
    preparing: { bg: 'bg-indigo-50', text: 'text-indigo-700', icon: Package, label: t('order.status.preparing') },
    assigned: { bg: 'bg-purple-50', text: 'text-purple-700', icon: Truck, label: t('order.status.assigned') },
    on_way: { bg: 'bg-orange-50', text: 'text-orange-700', icon: Truck, label: t('order.status.on_way') },
    delivered: { bg: 'bg-green-50', text: 'text-green-700', icon: Truck, label: t('order.status.delivered') },
    cancelled: { bg: 'bg-red-50', text: 'text-red-700', icon: AlertCircle, label: t('order.status.cancelled') },
  };

  useEffect(() => {
    loadOrders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, branchFilter]);

  useEffect(() => {
    api.get('/couriers').then(r => setCouriers(r.data || [])).catch(() => {});
  }, []);

  // Yangi buyurtma tushganda (NewOrderAlerts) ro'yxat o'zi yangilanadi
  const reloadRef = useRef(null);
  reloadRef.current = () => loadOrders();
  useEffect(() => {
    const h = () => reloadRef.current?.();
    window.addEventListener('ecode:orders-new', h);
    return () => window.removeEventListener('ecode:orders-new', h);
  }, []);

  // Filial filtri faqat admin/director uchun
  useEffect(() => {
    if (!showBranchFilter) return;
    api.get('/branches').then(r => setBranches(Array.isArray(r.data) ? r.data : [])).catch(() => {});
  }, [showBranchFilter]);

  const assignCourier = async () => {
    if (!assignGroup || !assignCourierId) { toast.error(t('order.selectCourierFirst')); return; }
    setAssigning(true);
    try {
      const { data } = await api.put(`/orders/group/${assignGroup.group_id}/assign`, { courier_id: Number(assignCourierId) });
      toast.success(data?.message || t('order.assignCourier'));
      setAssignGroup(null);
      setAssignCourierId('');
      setDetailGroup(null);
      loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.detail || t('order.assignError'));
    } finally {
      setAssigning(false);
    }
  };

  // skip=0 — ro'yxatni qayta yuklaydi; skip>0 — "Yana yuklash" (mavjud ro'yxatga qo'shadi)
  const loadOrders = async (skip = 0) => {
    if (skip) setLoadingMore(true); else setLoading(true);
    try {
      const params = { status: filter, skip, limit: PAGE_SIZE };
      if (showBranchFilter && branchFilter) params.branch_id = branchFilter;
      // Ro'yxat har doim yangi (status tez o'zgaradi), shuning uchun kesh o'chirilgan
      const res = await api.get('/orders', { params, _noCache: true });
      const data = Array.isArray(res.data) ? res.data : [];
      setGroups(prev => (skip ? [...prev, ...data] : data));
      // X-Total-Count o'qilmasa (header ochilmagan) — oxirgi sahifa to'liq bo'lsa yana bor deb hisoblaymiz
      const hdr = Number(res.headers?.['x-total-count']);
      const known = Number.isFinite(hdr) && hdr > 0;
      setTotal(known ? hdr : skip + data.length);
      setHasMore(known ? skip + data.length < hdr : data.length >= PAGE_SIZE);
    } catch (err) {
      toast.error(t('order.loadError'));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  const updateStatus = async (groupId, newStatus) => {
    try {
      await api.put(`/orders/group/${groupId}/status`, { status: newStatus });
      toast.success(t('order.statusUpdated', { status: STATUS_COLORS[newStatus]?.label || newStatus }));
      setDetailGroup(null);
      loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.detail || t('order.updateError'));
    }
  };

  const statusOptions = [
    { value: 'pending', label: t('order.status.pending') },
    { value: 'confirmed', label: t('order.status.confirmed') },
    { value: 'preparing', label: t('order.status.preparing') },
    { value: 'on_way', label: t('order.status.on_way') },
    { value: 'delivered', label: t('order.status.delivered') },
  ];

  // Statusdan keyingi mumkin bo'lgan qadam(lar) — tugmalar shu oqimdan chiqadi
  const NEXT_STEPS = {
    pending: [{ to: 'confirmed', label: t('order.confirmBtn'), cls: 'bg-green-100 text-green-700 hover:bg-green-200' }],
    confirmed: [
      { to: 'preparing', label: t('order.prepareBtn'), cls: 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200' },
      { to: 'delivered', label: t('order.deliveredBtn'), cls: 'bg-blue-100 text-blue-700 hover:bg-blue-200' },
    ],
    preparing: [
      { to: 'on_way', label: t('order.onWayBtn'), cls: 'bg-orange-100 text-orange-700 hover:bg-orange-200' },
      { to: 'delivered', label: t('order.deliveredBtn'), cls: 'bg-blue-100 text-blue-700 hover:bg-blue-200' },
    ],
    assigned: [
      { to: 'on_way', label: t('order.onWayBtn'), cls: 'bg-orange-100 text-orange-700 hover:bg-orange-200' },
      { to: 'delivered', label: t('order.deliveredBtn'), cls: 'bg-blue-100 text-blue-700 hover:bg-blue-200' },
    ],
    on_way: [{ to: 'delivered', label: t('order.deliveredBtn'), cls: 'bg-blue-100 text-blue-700 hover:bg-blue-200' }],
  };

  const exportExcel = async () => {
    if (!groups.length) {
      toast.error(t('order.exportEmptyError'));
      return;
    }
    const [XLSX, saveAs] = await Promise.all([loadXLSX(), loadSaveAs()]);
    const rows = [];
    groups.forEach(group => {
      group.items.forEach(item => {
        rows.push({
          [t('order.table.customer')]: group.customer_name,
          [tb('order.table.branch')]: group.branch_name || '',
          [t('courier.phone')]: group.customer_phone,
          [t('order.table.products')]: item.product_name,
          [t('common.quantity')]: item.quantity,
          [t('common.price')]: Number(item.unit_price),
          [t('order.table.total')]: Number(item.total_amount),
          [t('order.table.status')]: STATUS_COLORS[group.status]?.label || group.status,
          [t('sale.paymentType')]: group.payment_type || '',
          [t('common.note')]: group.notes || '',
          [t('order.date')]: new Date(group.created_at).toLocaleString('uz-UZ'),
        });
      });
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, t('order.title'));
    const today = new Date().toISOString().slice(0, 10);
    saveAs(new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })]), `orders_${today}.xlsx`);
  };

  return (
    <div className={embedded ? '' : 'p-6 bg-slate-50 min-h-screen'}>
      <div className={embedded ? '' : 'max-w-7xl mx-auto'}>
        {/* Header */}
        {!embedded && (
          <div className="mb-6">
            <h1 className="text-3xl font-bold text-slate-800">{t('order.title')}</h1>
            <p className="text-slate-600 mt-1">{t('order.subtitle')}</p>
          </div>
        )}

        {/* Filial: admin/director uchun filtr, boshqalarga o'z filiali nomi */}
        {!showBranchFilter && groups[0]?.branch_name && (
          <p className="mb-3 text-sm font-medium text-slate-500">{tb('order.table.branch')}: {groups[0].branch_name}</p>
        )}

        {/* Filter */}
        <div className="mb-6 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex gap-2 flex-wrap">
            {statusOptions.map(opt => (
              <button
                key={opt.value}
                onClick={() => setFilter(opt.value)}
                className={`px-4 py-2 rounded-lg font-medium transition-colors ${
                  filter === opt.value
                    ? 'bg-blue-500 text-white'
                    : 'bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {showBranchFilter && (
            <select
              value={branchFilter}
              onChange={e => setBranchFilter(e.target.value)}
              aria-label={tb('order.filterBranch')}
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-700"
            >
              <option value="">{tb('customer.allBranches')}</option>
              {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          <button
            onClick={exportExcel}
            className="flex items-center gap-2 px-4 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-sm font-semibold rounded-lg border border-emerald-200 transition-colors"
          >
            <Download className="w-4 h-4" />
            {t('order.exportExcel')}
          </button>
        </div>

        {/* Orders Table */}
        <div className="bg-white rounded-xl shadow overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-slate-500">
              {t('order.loading')}
            </div>
          ) : groups.length === 0 ? (
            <div className="p-8 text-center text-slate-500">
              {t('order.notFound')}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-3 text-left text-sm font-semibold text-slate-700">{t('order.table.customer')}</th>
                    <th className="px-6 py-3 text-left text-sm font-semibold text-slate-700">{tb('order.table.branch')}</th>
                    <th className="px-6 py-3 text-left text-sm font-semibold text-slate-700">{t('order.table.products')}</th>
                    <th className="px-6 py-3 text-left text-sm font-semibold text-slate-700">{t('order.table.total')}</th>
                    <th className="px-6 py-3 text-left text-sm font-semibold text-slate-700">{t('order.table.status')}</th>
                    <th className="px-6 py-3 text-left text-sm font-semibold text-slate-700">{t('order.table.time')}</th>
                    <th className="px-6 py-3 text-left text-sm font-semibold text-slate-700">{t('order.table.action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {groups.map(group => {
                    const StatusIcon = STATUS_COLORS[group.status]?.icon || Clock;
                    const colors = STATUS_COLORS[group.status];
                    const itemsCount = group.items.length;
                    return (
                      <tr
                        key={group.group_id}
                        className="hover:bg-slate-50 transition-colors cursor-pointer"
                        onClick={() => setDetailGroup(group)}
                      >
                        <td className="px-6 py-4 text-sm">
                          <div className="font-medium text-slate-800">{group.customer_name}</div>
                          <div className="text-xs text-slate-500">{group.customer_phone}</div>
                          <div className="text-[11px] mt-0.5 font-medium text-slate-400">
                            {group.delivery_type === 'delivery' ? t('order.delivery') : t('order.pickup')}
                            {group.courier_name && <span className="ml-1.5 text-purple-500">· {group.courier_name}</span>}
                          </div>
                        </td>
                        <td className="px-6 py-4 text-sm text-slate-600">{group.branch_name || '—'}</td>
                        <td className="px-6 py-4 text-sm text-slate-800">
                          {itemsCount === 1 ? (
                            <span>{group.items[0].product_name} <span className="text-slate-400">× {fmt(group.items[0].quantity)}{group.items[0].unit && group.items[0].unit !== 'dona' ? ` ${group.items[0].unit}` : ''}</span></span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-blue-600 font-medium">
                              <Package className="w-3.5 h-3.5" /> {t('order.itemsCount', { count: itemsCount })}
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-sm font-medium text-slate-800">{fmt(group.total_amount)} so'm</td>
                        <td className="px-6 py-4">
                          <span className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-sm font-medium ${colors?.bg} ${colors?.text}`}>
                            <StatusIcon className="w-4 h-4" />
                            {colors?.label}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-sm text-slate-600">
                          {new Date(group.created_at).toLocaleDateString('uz-UZ')}
                        </td>
                        <td className="px-6 py-4" onClick={e => e.stopPropagation()}>
                          <div className="flex flex-wrap gap-1.5">
                            {group.delivery_type === 'delivery' && ['confirmed', 'preparing', 'assigned'].includes(group.status) && (
                              <button
                                onClick={() => { setAssignGroup(group); setAssignCourierId(String(group.courier_id || '')); }}
                                className="px-3 py-1 rounded text-sm bg-purple-100 text-purple-700 hover:bg-purple-200 transition-colors"
                              >
                                {group.courier_name ? t('order.reassignCourier') : t('order.assignCourier')}
                              </button>
                            )}
                            {(NEXT_STEPS[group.status] || []).map(step => (
                              <button
                                key={step.to}
                                onClick={() => updateStatus(group.group_id, step.to)}
                                className={`px-3 py-1 rounded text-sm transition-colors ${step.cls}`}
                              >
                                {step.label}
                              </button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {hasMore && (
                <div className="p-4 text-center border-t border-slate-100">
                  <button
                    onClick={() => loadOrders(groups.length)}
                    disabled={loadingMore}
                    className="px-5 py-2 rounded-lg text-sm font-medium bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-50"
                  >
                    {loadingMore ? t('order.loading') : `${tb('order.loadMore')} (${groups.length}${total > groups.length ? `/${total}` : ''})`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Stats */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
          <div className="bg-white p-4 rounded-lg shadow">
            <div className="text-sm text-slate-600 mb-1">{t('order.status.pending')}</div>
            <div className="text-2xl font-bold text-yellow-600">
              {groups.filter(g => g.status === 'pending').length}
            </div>
          </div>
          <div className="bg-white p-4 rounded-lg shadow">
            <div className="text-sm text-slate-600 mb-1">{t('order.status.confirmed')}</div>
            <div className="text-2xl font-bold text-blue-600">
              {groups.filter(g => g.status === 'confirmed').length}
            </div>
          </div>
          <div className="bg-white p-4 rounded-lg shadow">
            <div className="text-sm text-slate-600 mb-1">{t('order.status.delivered')}</div>
            <div className="text-2xl font-bold text-green-600">
              {groups.filter(g => g.status === 'delivered').length}
            </div>
          </div>
        </div>
      </div>

      {/* Detail modal */}
      {detailGroup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setDetailGroup(null)} />
          <div className="relative w-full max-w-lg bg-white rounded-2xl shadow-xl max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-slate-100">
              <div>
                <h2 className="text-lg font-bold text-slate-800">{detailGroup.customer_name}</h2>
                <p className="text-xs text-slate-500">{detailGroup.customer_phone}</p>
              </div>
              <button onClick={() => setDetailGroup(null)} className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-2">
              {detailGroup.items.map(item => (
                <div key={item.id} className="flex items-center justify-between border border-slate-100 rounded-xl px-4 py-3">
                  <div>
                    <p className="text-sm font-medium text-slate-800">{item.product_name}</p>
                    <p className="text-xs text-slate-400">{fmt(item.unit_price)} so'm × {fmt(item.quantity)}{item.unit && item.unit !== 'dona' ? ` ${item.unit}` : ''}</p>
                  </div>
                  <p className="text-sm font-semibold text-slate-800">{fmt(item.total_amount)} so'm</p>
                </div>
              ))}
            </div>

            <div className="px-6 py-4 border-t border-slate-100">
              {/* Yetkazib berish ma'lumotlari */}
              {detailGroup.branch_name && (
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm text-slate-500">{tb('order.table.branch')}</span>
                  <span className="text-sm font-medium text-slate-700">{detailGroup.branch_name}</span>
                </div>
              )}
              {/* T3.13: olib ketish buyurtmasida filial manzili */}
              {detailGroup.delivery_type !== 'delivery' && detailGroup.pickup_address && (
                <div className="flex items-start justify-between gap-3 mb-2">
                  <span className="text-sm text-slate-500 shrink-0">{tf('order.pickupAddress', 'Olib ketish manzili')}</span>
                  <span className="text-sm text-slate-700 text-right">{detailGroup.pickup_address}</span>
                </div>
              )}
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm text-slate-500">{t('order.deliveryType')}</span>
                <span className="text-sm font-medium text-slate-700">
                  {detailGroup.delivery_type === 'delivery' ? t('order.delivery') : t('order.pickup')}
                </span>
              </div>
              {detailGroup.delivery_type === 'delivery' && (
                <>
                  {detailGroup.delivery_address && (
                    <div className="flex items-start justify-between gap-3 mb-2">
                      <span className="text-sm text-slate-500 shrink-0">{t('order.address')}</span>
                      <span className="text-sm text-slate-700 text-right">
                        {detailGroup.delivery_address}
                        {detailGroup.delivery_lat && detailGroup.delivery_lng && (
                          <a
                            href={`https://maps.google.com/?q=${detailGroup.delivery_lat},${detailGroup.delivery_lng}`}
                            target="_blank" rel="noreferrer"
                            className="ml-2 text-blue-500 hover:underline whitespace-nowrap"
                          >{t('order.openInMap')}</a>
                        )}
                      </span>
                    </div>
                  )}
                  {detailGroup.contact_phone && (
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm text-slate-500">{t('order.contactPhone')}</span>
                      <a href={`tel:${detailGroup.contact_phone}`} className="text-sm text-blue-600 hover:underline">{detailGroup.contact_phone}</a>
                    </div>
                  )}
                  {Number(detailGroup.delivery_fee) > 0 && (
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm text-slate-500">{t('order.deliveryFee')}</span>
                      <span className="text-sm text-slate-700">+{fmt(detailGroup.delivery_fee)} so'm</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm text-slate-500">{t('order.courier')}</span>
                    {detailGroup.courier_name ? (
                      <span className="text-sm font-medium text-purple-600">{detailGroup.courier_name}
                        {detailGroup.courier_phone && <a href={`tel:${detailGroup.courier_phone}`} className="ml-1.5 text-blue-500 hover:underline">{detailGroup.courier_phone}</a>}
                      </span>
                    ) : (
                      ['confirmed', 'preparing', 'assigned'].includes(detailGroup.status) ? (
                        <button
                          onClick={() => { setAssignGroup(detailGroup); setAssignCourierId(''); }}
                          className="text-sm text-purple-600 font-semibold hover:underline"
                        >+ {t('order.assignCourier')}</button>
                      ) : <span className="text-sm text-slate-400">—</span>
                    )}
                  </div>
                </>
              )}
              <div className="flex items-center justify-between mb-3">
                <span className="text-sm text-slate-500">{t('order.total')}</span>
                <span className="text-lg font-bold text-slate-800">
                  {fmt(Number(detailGroup.total_amount) + (detailGroup.delivery_type === 'delivery' ? Number(detailGroup.delivery_fee || 0) : 0))} so'm
                </span>
              </div>
              <div className="flex items-center justify-between mb-4">
                <span className="text-sm text-slate-500">{t('order.date')}</span>
                <span className="text-sm text-slate-700">{new Date(detailGroup.created_at).toLocaleString('uz-UZ')}</span>
              </div>
              <div className="flex gap-2">
                {(NEXT_STEPS[detailGroup.status] || []).map(step => (
                  <button
                    key={step.to}
                    onClick={() => updateStatus(detailGroup.group_id, step.to)}
                    className={`flex-1 py-2.5 rounded-xl font-semibold text-sm transition-colors ${step.cls}`}
                  >
                    {step.label}
                  </button>
                ))}
                {(detailGroup.status === 'delivered' || detailGroup.status === 'cancelled') && (
                  <span className={`flex-1 py-2.5 text-center rounded-xl font-semibold text-sm ${STATUS_COLORS[detailGroup.status]?.bg} ${STATUS_COLORS[detailGroup.status]?.text}`}>
                    {STATUS_COLORS[detailGroup.status]?.label}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Kuryer biriktirish modali */}
      {assignGroup && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => !assigning && setAssignGroup(null)} />
          <div className="relative w-full max-w-sm bg-white rounded-2xl shadow-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-800">{t('order.assignCourierModalTitle')}</h3>
              <button onClick={() => !assigning && setAssignGroup(null)} className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              {assignGroup.customer_name} — {fmt(assignGroup.total_amount)} so'm
              {assignGroup.delivery_address && <span className="block mt-0.5">{assignGroup.delivery_address}</span>}
            </p>
            {couriers.length === 0 ? (
              <p className="text-sm text-slate-400 text-center py-4">
                {t('order.noActiveCouriers')}
              </p>
            ) : (
              <select
                value={assignCourierId}
                onChange={e => setAssignCourierId(e.target.value)}
                className="w-full h-11 px-3 border border-slate-200 rounded-xl text-sm bg-white focus:border-blue-500 outline-none"
              >
                <option value="">{t('order.selectCourier')}</option>
                {couriers.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.phone}){c.active_orders ? ` — ${c.active_orders}` : ''}
                  </option>
                ))}
              </select>
            )}
            <button
              onClick={assignCourier}
              disabled={assigning || !assignCourierId}
              className="w-full py-2.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-60 text-white rounded-xl font-semibold text-sm transition-colors"
            >
              {assigning ? t('order.assigning') : t('order.assign')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
