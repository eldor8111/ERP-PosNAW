import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, ShoppingBag } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../../api/axios';
import UzumAnalyticsTab from './UzumAnalyticsTab';

export default function UzumReportsPanel() {
  const [connections, setConnections] = useState([]);
  const [connId, setConnId] = useState(null);
  const [daysBack, setDaysBack] = useState(30);
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState('');

  useEffect(() => {
    setLoading(true);
    api
      .get('/uzum-market/connections', { _suppressToast: true })
      .then((res) => {
        const items = res.data?.items || [];
        setConnections(items);
        if (items.length > 0) setConnId(items[0].id);
      })
      .catch(() => setConnections([]))
      .finally(() => setLoading(false));
  }, []);

  const loadAnalytics = useCallback(async () => {
    if (!connId) return;
    try {
      const { data } = await api.get(`/uzum-market/connections/${connId}/analytics`, {
        params: { days_back: daysBack },
        _suppressToast: true,
      });
      setAnalytics(data);
    } catch {
      setAnalytics(null);
    }
  }, [connId, daysBack]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const handleSyncFinance = async () => {
    if (!connId) return;
    setBusyAction('sync-finance');
    try {
      const { data } = await api.post(
        `/uzum-market/connections/${connId}/sync-finance`,
        { days_back: daysBack },
        { _suppressToast: true }
      );
      toast.success(`Moliya yangilandi: ${data.finance_orders} ta sotuv, ${data.expenses} ta xarajat`);
      await loadAnalytics();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Uzum moliyasini yangilab bo'lmadi");
    } finally {
      setBusyAction('');
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-sm text-slate-400">Uzum Market hisobotlari yuklanmoqda...</div>;
  }

  if (connections.length === 0) {
    return (
      <div className="p-8 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto">
          <ShoppingBag className="w-6 h-6" />
        </div>
        <h3 className="text-sm font-bold text-slate-900">Uzum Market ulanishi topilmadi</h3>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          Uzum do&apos;koningiz tahlillarini shu yerda ko&apos;rish uchun avval Uzum Market bo&apos;limida API kalit yoki Sandbox ulanishini qo&apos;shing.
        </p>
        <Link
          to="/admin/uzum-market"
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl"
        >
          Uzum Market bo&apos;limiga o&apos;tish <ExternalLink className="w-3.5 h-3.5" />
        </Link>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 space-y-4 bg-slate-50/40">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="text-xs font-semibold text-slate-500">Do&apos;kon / Ulanish:</span>
          <select
            value={connId || ''}
            onChange={(e) => setConnId(Number(e.target.value))}
            className="px-3 py-1.5 text-sm font-medium bg-white border border-slate-200 rounded-xl"
          >
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} {c.is_sandbox ? '(Sandbox)' : ''}
              </option>
            ))}
          </select>
        </div>
        <Link
          to="/admin/uzum-market"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-xl"
        >
          Uzum Market boshqaruvi <ExternalLink className="w-3.5 h-3.5" />
        </Link>
      </div>

      <UzumAnalyticsTab
        connId={connId}
        daysBack={daysBack}
        setDaysBack={setDaysBack}
        analytics={analytics}
        busyAction={busyAction}
        onSyncFinance={handleSyncFinance}
      />
    </div>
  );
}
