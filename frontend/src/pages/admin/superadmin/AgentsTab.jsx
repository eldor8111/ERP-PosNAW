import { useState, useEffect, useCallback, useMemo } from 'react';
import { useLang } from '../../../context/LangContext';
import api from '../../../api/axios';
import toast from 'react-hot-toast';
import {
  Users,
  Building2,
  Wallet,
  Gift,
  Plus,
  Search,
  RefreshCw,
  Pencil,
  Trash2,
  X,
  Check,
  ArrowUpRight,
  ArrowDownRight,
  Calendar,
  Clock,
  ChevronRight,
  Phone,
  Percent,
  CheckCircle2,
} from 'lucide-react';

const fmtDate = (d) => {
  if (!d) return '—';
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? String(d).slice(0, 10) : dt.toLocaleDateString('uz-UZ');
};

const fmtDateTime = (d) => {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d).slice(0, 16);
  return `${dt.toLocaleDateString('uz-UZ')} ${dt.toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' })}`;
};

const fmtMoney = (v) => Number(v || 0).toLocaleString('uz-UZ');

const SUB_STATUS_META = {
  active: { label: 'Faol', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  expiring_soon: { label: 'Tugash arafasida', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  trial: { label: 'Sinov (Trial)', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  expired: { label: 'Muddati o\'tgan', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  none: { label: 'Obunasiz', cls: 'bg-slate-100 text-slate-500 border-slate-200' },
};

const BONUS_LOG_META = {
  accrual: { label: 'Obuna komissiyasi', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  manual_bonus: { label: 'Qo\'lda bonus', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  payout: { label: 'To\'lab berildi', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  adjustment: { label: 'Tuzatish', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
};

function AgentDetailDrawer({ agentId, onClose, onUpdated }) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [drawerTab, setDrawerTab] = useState('companies'); // 'companies' | 'bonuses'
  const [bonusMode, setBonusMode] = useState(null); // null | 'manual_bonus' | 'payout'
  const [bonusForm, setBonusForm] = useState({ amount: '', note: '', company_id: '' });
  const [submitting, setSubmitting] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get(`/agents/${agentId}/detail`);
      setDetail(res.data);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Agent ma\'lumotlarini yuklashda xatolik');
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const handleBonusSubmit = async (e) => {
    e.preventDefault();
    const amt = parseFloat(bonusForm.amount);
    if (!amt || amt <= 0) {
      toast.error('Summani to\'g\'ri kiriting');
      return;
    }
    setSubmitting(true);
    try {
      await api.post(`/agents/${agentId}/bonus`, {
        action_type: bonusMode,
        amount: amt,
        note: bonusForm.note.trim() || null,
        company_id: bonusForm.company_id ? Number(bonusForm.company_id) : null,
      });
      toast.success(bonusMode === 'payout' ? 'Bonus to\'lovi qayd etildi' : 'Bonus qo\'shildi');
      setBonusMode(null);
      setBonusForm({ amount: '', note: '', company_id: '' });
      await loadDetail();
      onUpdated?.();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Amalni bajarishda xatolik');
    } finally {
      setSubmitting(false);
    }
  };

  const agent = detail?.agent;
  const companies = detail?.companies || [];
  const bonusLogs = detail?.bonus_logs || [];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-xs" onClick={onClose}>
      <div
        className="w-full max-w-4xl bg-white h-full flex flex-col shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3 bg-gradient-to-r from-slate-50 to-blue-50/40 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center font-black text-base shrink-0 shadow-sm">
              {agent?.name?.[0]?.toUpperCase() || 'A'}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-black text-slate-900 text-base truncate">{agent?.name || 'Yuklanmoqda...'}</h3>
                {agent?.code && (
                  <span className="font-mono font-black text-xs px-2.5 py-0.5 rounded-lg bg-blue-100 text-blue-700 border border-blue-200">
                    {agent.code}
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-500 flex items-center gap-2 flex-wrap mt-0.5">
                {agent?.phone && <span>{agent.phone}</span>}
                {agent && (
                  <>
                    <span>·</span>
                    <span className="font-semibold text-indigo-700">
                      Komissiya: {agent.commission_percent}% ({agent.commission_mode === 'first' ? '1-to\'lovdan' : 'har to\'lovdan'})
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl hover:bg-slate-200/70 text-slate-500 flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading && !detail ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
            {/* 4 Agent KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-2xl p-3.5 bg-blue-50/70 border border-blue-100">
                <div className="text-[10px] font-black uppercase text-blue-700">Jalb qilgan korxona</div>
                <div className="text-xl font-black text-slate-900 mt-1">{agent?.companies_count ?? 0} ta</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  <span className="text-emerald-700 font-bold">{agent?.active_companies_count ?? 0} faol</span> ·{' '}
                  <span className="text-sky-700 font-bold">{agent?.trial_companies_count ?? 0} sinov</span>
                </div>
              </div>

              <div className="rounded-2xl p-3.5 bg-indigo-50/70 border border-indigo-100">
                <div className="text-[10px] font-black uppercase text-indigo-700">Keltirgan SaaS tushum</div>
                <div className="text-lg font-black text-slate-900 mt-1 truncate">{fmtMoney(agent?.total_subscription_revenue)} s</div>
                <div className="text-[11px] text-slate-500 mt-0.5">Obuna va AI to'lovlari</div>
              </div>

              <div className="rounded-2xl p-3.5 bg-emerald-50/80 border border-emerald-200">
                <div className="text-[10px] font-black uppercase text-emerald-700">Bonus balansi (Qoldiq)</div>
                <div className="text-lg font-black text-emerald-800 mt-1 truncate">{fmtMoney(agent?.bonus_balance)} s</div>
                <div className="text-[11px] text-emerald-700 mt-0.5">To'lash uchun tayyor</div>
              </div>

              <div className="rounded-2xl p-3.5 bg-amber-50/70 border border-amber-200">
                <div className="text-[10px] font-black uppercase text-amber-800">Jami to'langan / Yig'ilgan</div>
                <div className="text-lg font-black text-slate-900 mt-1 truncate">{fmtMoney(agent?.total_paid_bonus)} s</div>
                <div className="text-[11px] text-slate-500 mt-0.5">Jami topgan: {fmtMoney(agent?.total_earned_bonus)} s</div>
              </div>
            </div>

            {/* Bonus / Payout Actions Bar */}
            <div className="bg-slate-50 rounded-2xl border border-slate-200/80 p-3.5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-black text-slate-800">Bonus berish va Hisob-kitob (Payout)</div>
                  <div className="text-[11px] text-slate-500">Qo'lda mukofot yozish yoki yig'ilgan bonusni agentga to'lab yopish</div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      setBonusMode((m) => (m === 'manual_bonus' ? null : 'manual_bonus'));
                      setBonusForm({ amount: '', note: '', company_id: '' });
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all inline-flex items-center gap-1.5 ${
                      bonusMode === 'manual_bonus'
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-blue-700 border-blue-200 hover:bg-blue-50'
                    }`}
                  >
                    <Gift className="w-3.5 h-3.5" />
                    Bonus berish
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBonusMode((m) => (m === 'payout' ? null : 'payout'));
                      setBonusForm({
                        amount: agent?.bonus_balance > 0 ? String(Math.floor(agent.bonus_balance)) : '',
                        note: '',
                        company_id: '',
                      });
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all inline-flex items-center gap-1.5 ${
                      bonusMode === 'payout'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                    }`}
                  >
                    <Wallet className="w-3.5 h-3.5" />
                    To'lov qilish (Payout)
                  </button>
                </div>
              </div>

              {bonusMode && (
                <form onSubmit={handleBonusSubmit} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-200/80">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Summa (so'm) *
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="100"
                      value={bonusForm.amount}
                      onChange={(e) => setBonusForm((f) => ({ ...f, amount: e.target.value }))}
                      placeholder="100000"
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-blue-400"
                      autoFocus
                    />
                  </div>
                  {bonusMode === 'manual_bonus' && (
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                        Korxona (ixtiyoriy)
                      </label>
                      <select
                        value={bonusForm.company_id}
                        onChange={(e) => setBonusForm((f) => ({ ...f, company_id: e.target.value }))}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-400"
                      >
                        <option value="">Umumiy mukofot</option>
                        {companies.map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className={bonusMode === 'manual_bonus' ? 'sm:col-span-1' : 'sm:col-span-2'}>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Izoh
                    </label>
                    <input
                      type="text"
                      value={bonusForm.note}
                      onChange={(e) => setBonusForm((f) => ({ ...f, note: e.target.value }))}
                      placeholder={bonusMode === 'payout' ? 'Masalan: karta orqali to\'landi' : 'Masalan: 10 ta mijoz bonusi'}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-400"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <button
                      type="submit"
                      disabled={submitting}
                      className={`flex-1 py-1.5 px-3 rounded-xl text-xs font-bold text-white transition-all disabled:opacity-50 ${
                        bonusMode === 'payout' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-blue-600 hover:bg-blue-700'
                      }`}
                    >
                      {submitting ? 'Saqlanmoqda...' : 'Tasdiqlash'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setBonusMode(null)}
                      className="py-1.5 px-2.5 rounded-xl text-xs font-bold text-slate-500 bg-white border border-slate-200 hover:bg-slate-100"
                    >
                      Bekor
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Sub-tabs: Korxonalari | Bonus tarixi */}
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl w-full sm:w-fit overflow-x-auto">
              <button
                type="button"
                onClick={() => setDrawerTab('companies')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-all ${
                  drawerTab === 'companies' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Ro'yxatdan o'tkazgan korxonalari ({companies.length})
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab('bonuses')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-all ${
                  drawerTab === 'bonuses' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Bonus va to'lovlar jurnali ({bonusLogs.length})
              </button>
            </div>

            {drawerTab === 'companies' ? (
              companies.length === 0 ? (
                <div className="py-12 text-center text-slate-400 text-xs border border-dashed border-slate-200 rounded-2xl">
                  Bu agent kodi bilan hali hech qanday korxona ro'yxatdan o'tmagan
                </div>
              ) : (
                <>
                  {/* Mobile cards */}
                  <div className="md:hidden space-y-2.5">
                    {companies.map((c) => {
                      const st = SUB_STATUS_META[c.subscription_status] || SUB_STATUS_META.none;
                      return (
                        <div key={c.id} className="p-3.5 rounded-2xl border border-slate-200 bg-white space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 text-sm truncate">{c.name}</div>
                              <div className="text-[11px] text-slate-500 font-mono">
                                {c.org_code} · {c.phone || '—'} {c.region ? `· ${c.region}` : ''}
                              </div>
                            </div>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${st.cls}`}>
                              {st.label}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5 text-[11px] text-slate-600 pt-1 border-t border-slate-100">
                            <div>Ro'yxatdan: <strong className="text-slate-800">{fmtDate(c.created_at)}</strong></div>
                            <div>Faol: <strong className="text-indigo-700">{c.active_days} kun</strong> ({fmtDate(c.active_since)} dan)</div>
                            <div>Tushum: <strong className="text-slate-900">{fmtMoney(c.total_paid_revenue)} s</strong></div>
                            <div>Agent bonusi: <strong className="text-emerald-700">+{fmtMoney(c.agent_bonus_generated)} s</strong></div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop table */}
                  <div className="hidden md:block overflow-x-auto border border-slate-200/80 rounded-2xl">
                    <table className="min-w-full divide-y divide-slate-100 text-xs">
                      <thead>
                        <tr className="bg-slate-50 text-slate-500 text-[10px] font-black uppercase text-left">
                          <th className="px-3.5 py-2.5">Korxona</th>
                          <th className="px-3.5 py-2.5">Ro'yxatdan o'tgan</th>
                          <th className="px-3.5 py-2.5">Qachondan beri faol</th>
                          <th className="px-3.5 py-2.5">Tarif & Holat</th>
                          <th className="px-3.5 py-2.5 text-right">Obuna tushumi</th>
                          <th className="px-3.5 py-2.5 text-right">Agent bonusi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-50">
                        {companies.map((c) => {
                          const st = SUB_STATUS_META[c.subscription_status] || SUB_STATUS_META.none;
                          return (
                            <tr key={c.id} className="hover:bg-slate-50/70">
                              <td className="px-3.5 py-2.5">
                                <div className="font-bold text-slate-800">{c.name}</div>
                                <div className="text-[10px] text-slate-400 font-mono">
                                  {c.org_code} {c.phone ? `· ${c.phone}` : ''}
                                </div>
                              </td>
                              <td className="px-3.5 py-2.5 text-slate-600 whitespace-nowrap">
                                <div>{fmtDate(c.created_at)}</div>
                                <div className="text-[10px] text-slate-400">
                                  {c.last_sale_at ? `Oxirgi savdo: ${fmtDate(c.last_sale_at)}` : 'Savdo yo\'q'}
                                </div>
                              </td>
                              <td className="px-3.5 py-2.5 whitespace-nowrap">
                                <div className="font-bold text-indigo-700">{c.active_days} kun faol</div>
                                <div className="text-[10px] text-slate-400">
                                  {fmtDate(c.active_since)} dan
                                  {c.first_paid_at && ` · 1-to'lov: ${fmtDate(c.first_paid_at)}`}
                                </div>
                              </td>
                              <td className="px-3.5 py-2.5">
                                <div className="font-semibold text-slate-700 mb-0.5">{c.tariff_name || 'Tarifsiz'}</div>
                                <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${st.cls}`}>
                                  {st.label}{c.days_left != null && c.days_left >= 0 ? ` (${c.days_left} k)` : ''}
                                </span>
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono font-bold text-slate-800 whitespace-nowrap">
                                {fmtMoney(c.total_paid_revenue)} s
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono font-black text-emerald-700 whitespace-nowrap">
                                +{fmtMoney(c.agent_bonus_generated)} s
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )
            ) : bonusLogs.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-xs border border-dashed border-slate-200 rounded-2xl">
                Hali bonus yoki to'lov operatsiyalari yo'q
              </div>
            ) : (
              <>
                <div className="md:hidden space-y-2">
                  {bonusLogs.map((lg) => {
                    const meta = BONUS_LOG_META[lg.log_type] || BONUS_LOG_META.accrual;
                    return (
                      <div key={lg.id} className="p-3 rounded-2xl border border-slate-200 bg-white space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${meta.cls}`}>{meta.label}</span>
                          <span className={`font-mono font-black text-xs ${lg.amount >= 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                            {lg.amount > 0 ? '+' : ''}{fmtMoney(lg.amount)} s
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-slate-800">{lg.company_name || 'Umumiy'}</div>
                        <div className="text-[11px] text-slate-500">{lg.note}</div>
                        <div className="text-[10px] text-slate-400">{fmtDateTime(lg.created_at)}</div>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden md:block overflow-x-auto border border-slate-200/80 rounded-2xl">
                  <table className="min-w-full divide-y divide-slate-100 text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-slate-500 text-[10px] font-black uppercase text-left">
                        <th className="px-3.5 py-2.5">Sana</th>
                        <th className="px-3.5 py-2.5">Turi</th>
                        <th className="px-3.5 py-2.5">Korxona</th>
                        <th className="px-3.5 py-2.5 text-right">Asos</th>
                        <th className="px-3.5 py-2.5 text-right">Bonus</th>
                        <th className="px-3.5 py-2.5">Izoh</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {bonusLogs.map((lg) => {
                        const meta = BONUS_LOG_META[lg.log_type] || BONUS_LOG_META.accrual;
                        return (
                          <tr key={lg.id} className="hover:bg-slate-50/70">
                            <td className="px-3.5 py-2.5 text-slate-500 whitespace-nowrap">{fmtDateTime(lg.created_at)}</td>
                            <td className="px-3.5 py-2.5">
                              <span className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border ${meta.cls}`}>{meta.label}</span>
                            </td>
                            <td className="px-3.5 py-2.5 font-semibold text-slate-700">
                              {lg.company_name || '—'}
                              {lg.company_code && <span className="ml-1 font-mono text-[10px] text-blue-600">{lg.company_code}</span>}
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-mono text-slate-500 whitespace-nowrap">
                              {lg.rate_percent > 0 ? `${fmtMoney(lg.base_amount)} × ${lg.rate_percent}%` : `${fmtMoney(lg.base_amount)} s`}
                            </td>
                            <td className={`px-3.5 py-2.5 text-right font-mono font-black whitespace-nowrap ${
                              lg.amount >= 0 ? 'text-emerald-700' : 'text-amber-700'
                            }`}>
                              {lg.amount > 0 ? '+' : ''}{fmtMoney(lg.amount)} s
                            </td>
                            <td className="px-3.5 py-2.5 text-slate-500 max-w-xs truncate" title={lg.note}>{lg.note || '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function AgentsTab() {
  const { t } = useLang();
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedAgentId, setSelectedAgentId] = useState(null);

  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', code: '', commission_percent: '10', commission_mode: 'all' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [newAgent, setNewAgent] = useState(null);

  const [editAgent, setEditAgent] = useState(null);
  const [editForm, setEditForm] = useState({ name: '', phone: '', commission_percent: '10', commission_mode: 'all' });
  const [editError, setEditError] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [pinValue, setPinValue] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinDeleting, setPinDeleting] = useState(false);
  const [deletePin, setDeletePin] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    api
      .get('/agents/')
      .then((r) => setAgents(r.data || []))
      .catch((err) => {
        toast.error(err.response?.data?.detail || err.message || t('superAdmin.errorOccurred'));
      })
      .finally(() => setLoading(false));
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const filteredAgents = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return agents;
    return agents.filter(
      (a) =>
        (a.name || '').toLowerCase().includes(q) ||
        (a.code || '').toLowerCase().includes(q) ||
        (a.phone || '').toLowerCase().includes(q)
    );
  }, [agents, search]);

  const totals = useMemo(() => {
    return agents.reduce(
      (acc, a) => {
        acc.totalAgents += 1;
        if (a.is_active) acc.activeAgents += 1;
        acc.companies += Number(a.companies_count || 0);
        acc.activeCompanies += Number(a.active_companies_count || 0);
        acc.trialCompanies += Number(a.trial_companies_count || 0);
        acc.bonusBalance += Number(a.bonus_balance || 0);
        acc.paidBonus += Number(a.total_paid_bonus || 0);
        acc.subRev += Number(a.total_subscription_revenue || 0);
        return acc;
      },
      { totalAgents: 0, activeAgents: 0, companies: 0, activeCompanies: 0, trialCompanies: 0, bonusBalance: 0, paidBonus: 0, subRev: 0 }
    );
  }, [agents]);

  const openModal = () => {
    setForm({ name: '', phone: '', code: '', commission_percent: '10', commission_mode: 'all' });
    setError('');
    setNewAgent(null);
    setShowModal(true);
  };
  const closeModal = () => {
    setShowModal(false);
    setError('');
  };

  const handleCreate = async () => {
    if (!form.name.trim() || !form.phone.trim()) {
      setError(t('superAdmin.nameAndPhoneRequired'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: form.name.trim(),
        phone: form.phone.trim(),
        commission_percent: parseFloat(form.commission_percent || '10') || 0,
        commission_mode: form.commission_mode || 'all',
      };
      if (form.code.trim()) payload.code = form.code.trim().toUpperCase();
      const res = await api.post('/agents/', payload);
      setNewAgent(res.data);
      setShowModal(false);
      load();
    } catch (e) {
      setError(e?.response?.data?.detail || t('superAdmin.errorOccurred'));
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (agent) => {
    try {
      await api.patch(`/agents/${agent.id}`, { is_active: !agent.is_active });
      load();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Holatni o\'zgartirishda xatolik');
    }
  };

  const openEdit = (agent) => {
    setEditAgent(agent);
    setEditForm({
      name: agent.name || '',
      phone: agent.phone || '',
      commission_percent: String(agent.commission_percent ?? 10),
      commission_mode: agent.commission_mode || 'all',
    });
    setEditError('');
  };
  const closeEdit = () => {
    setEditAgent(null);
    setEditError('');
  };

  const handleEdit = async () => {
    if (!editForm.name.trim() || !editForm.phone.trim()) {
      setEditError(t('superAdmin.nameAndPhoneRequired'));
      return;
    }
    setEditSaving(true);
    setEditError('');
    try {
      await api.patch(`/agents/${editAgent.id}`, {
        name: editForm.name.trim(),
        phone: editForm.phone.trim(),
        commission_percent: parseFloat(editForm.commission_percent || '0') || 0,
        commission_mode: editForm.commission_mode || 'all',
      });
      closeEdit();
      load();
    } catch (e) {
      setEditError(e?.response?.data?.detail || t('superAdmin.errorOccurred'));
    } finally {
      setEditSaving(false);
    }
  };

  const openDelete = (agent) => {
    const pin = String(Math.floor(1000 + Math.random() * 9000));
    setDeletePin(pin);
    setDeleteTarget(agent);
    setPinValue('');
    setPinError('');
  };
  const closeDelete = () => {
    setDeleteTarget(null);
    setPinValue('');
    setPinError('');
  };
  const confirmDelete = async () => {
    if (pinValue !== deletePin) {
      setPinError(t('superAdmin.pinIncorrect'));
      setPinValue('');
      return;
    }
    setPinDeleting(true);
    try {
      await api.delete(`/agents/${deleteTarget.id}`);
      closeDelete();
      load();
    } catch {
      setPinError(t('superAdmin.deleteError'));
    } finally {
      setPinDeleting(false);
    }
  };

  const modalInput = 'w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300 focus:border-blue-300 transition-all';

  return (
    <div className="space-y-4">
      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 shadow-xs">
          <div className="flex items-center justify-between text-[10px] font-black uppercase text-blue-700 mb-1">
            <span>Hamkor Agentlar</span>
            <Users className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-xl font-black text-slate-900">{totals.totalAgents} <span className="text-xs font-semibold text-slate-400">ta</span></div>
          <div className="text-[11px] text-emerald-700 font-semibold mt-1">{totals.activeAgents} ta faol</div>
        </div>

        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 shadow-xs">
          <div className="flex items-center justify-between text-[10px] font-black uppercase text-indigo-700 mb-1">
            <span>Jalb qilingan korxona</span>
            <Building2 className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="text-xl font-black text-slate-900">{totals.companies} <span className="text-xs font-semibold text-slate-400">ta</span></div>
          <div className="text-[11px] text-slate-500 mt-1">
            <span className="text-emerald-700 font-bold">{totals.activeCompanies} faol</span> ·{' '}
            <span className="text-sky-700 font-bold">{totals.trialCompanies} sinov</span>
          </div>
        </div>

        <div className="bg-white rounded-3xl border border-emerald-200 p-4 shadow-xs">
          <div className="flex items-center justify-between text-[10px] font-black uppercase text-emerald-700 mb-1">
            <span>To'lanmagan bonus</span>
            <Gift className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-lg sm:text-xl font-black text-emerald-800 truncate">{fmtMoney(totals.bonusBalance)} <span className="text-xs font-semibold">s</span></div>
          <div className="text-[11px] text-slate-500 mt-1 truncate">Obuna tushumi: {fmtMoney(totals.subRev)} s</div>
        </div>

        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 shadow-xs">
          <div className="flex items-center justify-between text-[10px] font-black uppercase text-amber-700 mb-1">
            <span>To'langan bonuslar</span>
            <Wallet className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-lg sm:text-xl font-black text-slate-900 truncate">{fmtMoney(totals.paidBonus)} <span className="text-xs font-semibold text-slate-400">s</span></div>
          <div className="text-[11px] text-slate-500 mt-1">Jami chiqarilgan</div>
        </div>
      </div>

      {/* Header + Search + Add */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="font-black text-slate-800 text-sm sm:text-base">{t('superAdmin.agentsList')}</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Agent kodi bilan ro'yxatdan o'tgan korxonalar, faollik muddati va avtomatik bonus hisobi
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Agent nomi, kodi, tel..."
              className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-2 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-400"
            />
          </div>
          <button
            type="button"
            onClick={openModal}
            className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-bold rounded-xl shadow-xs transition-all shrink-0"
          >
            <Plus className="w-4 h-4" />
            {t('superAdmin.addAgent')}
          </button>
        </div>
      </div>

      {newAgent && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center gap-4 flex-wrap">
          <div className="w-10 h-10 rounded-xl bg-emerald-500 text-white flex items-center justify-center font-black shrink-0">
            <Check className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-bold text-emerald-800">{t('superAdmin.agentAddedSuccess')}</div>
            <div className="text-xs text-emerald-600 mt-0.5">
              {newAgent.name} — {t('superAdmin.uniqueCode')} ({newAgent.commission_percent}% bonus):
            </div>
          </div>
          <div className="text-xl font-black text-emerald-700 bg-white px-4 py-1.5 rounded-xl border border-emerald-200 tracking-widest">
            {newAgent.code}
          </div>
          <button type="button" onClick={() => setNewAgent(null)} className="text-emerald-400 hover:text-emerald-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* List (Mobile Cards + Desktop Table) */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <span className="text-xs font-bold text-slate-700">
            Agentlar ({filteredAgents.length})
          </span>
          <button
            type="button"
            onClick={load}
            className="text-xs px-3 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 rounded-xl font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {t('common.refresh')}
          </button>
        </div>

        {loading ? (
          <div className="py-16 flex justify-center">
            <div className="w-7 h-7 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : filteredAgents.length === 0 ? (
          <div className="px-5 py-14 text-center text-slate-400 text-sm">
            {t('superAdmin.agentsNotFound')}
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredAgents.map((a) => (
                <div
                  key={a.id}
                  onClick={() => setSelectedAgentId(a.id)}
                  className="p-4 space-y-2.5 active:bg-blue-50/40 cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center text-sm font-black shrink-0">
                        {a.name?.[0]?.toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 text-sm truncate">{a.name}</div>
                        <div className="flex items-center gap-1.5 text-[11px] mt-0.5">
                          <span className="font-mono font-black text-blue-700 bg-blue-50 px-1.5 py-0.2 rounded border border-blue-100">{a.code}</span>
                          <span className="text-slate-500">{a.phone}</span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); toggleActive(a); }}
                      className={`px-2 py-0.5 text-[10px] font-bold rounded-full shrink-0 ${
                        a.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'
                      }`}
                    >
                      {a.is_active ? t('common.active') : t('common.inactive')}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 rounded-2xl p-2.5 border border-slate-100">
                    <div>
                      <div className="text-[10px] text-slate-400">Korxonalar ({a.commission_percent}%)</div>
                      <div className="font-bold text-slate-800">
                        {a.companies_count} ta <span className="text-emerald-700">({a.active_companies_count} faol)</span>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] text-slate-400">Bonus balansi</div>
                      <div className="font-mono font-black text-emerald-700">{fmtMoney(a.bonus_balance)} s</div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => setSelectedAgentId(a.id)}
                      className="px-3 py-1.5 bg-blue-50 text-blue-700 rounded-xl text-xs font-bold inline-flex items-center gap-1"
                    >
                      Korxonalar & Bonus <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button type="button" onClick={() => openEdit(a)} className="p-1.5 bg-amber-50 text-amber-600 rounded-xl border border-amber-100">
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => openDelete(a)} className="p-1.5 bg-rose-50 text-rose-500 rounded-xl border border-rose-100">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-xs">
                <thead>
                  <tr className="bg-slate-50/80 text-slate-500 text-[10px] font-black uppercase tracking-wider text-left">
                    <th className="px-4 py-3">#</th>
                    <th className="px-4 py-3">Kod</th>
                    <th className="px-4 py-3">Agent</th>
                    <th className="px-4 py-3">Komissiya</th>
                    <th className="px-4 py-3">Korxonalar</th>
                    <th className="px-4 py-3 text-right">Obuna tushumi</th>
                    <th className="px-4 py-3 text-right">Bonus balansi</th>
                    <th className="px-4 py-3">Holat</th>
                    <th className="px-4 py-3 text-right">Amallar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {filteredAgents.map((a, i) => (
                    <tr
                      key={a.id}
                      onClick={() => setSelectedAgentId(a.id)}
                      className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3 text-slate-400 font-mono">{i + 1}</td>
                      <td className="px-4 py-3">
                        <span className="font-mono font-black text-blue-700 bg-blue-50 px-2.5 py-1 rounded-lg tracking-widest border border-blue-100">
                          {a.code}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center text-xs font-black shrink-0">
                            {a.name?.[0]?.toUpperCase()}
                          </div>
                          <div>
                            <div className="font-bold text-slate-800">{a.name}</div>
                            <div className="text-[11px] text-slate-400">{a.phone}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-bold text-indigo-700">{a.commission_percent}%</span>
                        <div className="text-[10px] text-slate-400">
                          {a.commission_mode === 'first' ? '1-to\'lovdan' : 'Har to\'lovdan'}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 text-blue-700 font-bold rounded-lg border border-blue-100">
                          {a.companies_count || 0} ta
                        </span>
                        <div className="text-[10px] text-slate-500 mt-1">
                          <span className="text-emerald-700 font-semibold">{a.active_companies_count || 0} faol</span> ·{' '}
                          <span className="text-sky-700">{a.trial_companies_count || 0} sinov</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-slate-700">
                        {fmtMoney(a.total_subscription_revenue)} s
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="font-mono font-black text-emerald-700">{fmtMoney(a.bonus_balance)} s</div>
                        <div className="text-[10px] text-slate-400">To'langan: {fmtMoney(a.total_paid_bonus)} s</div>
                      </td>
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => toggleActive(a)}
                          className={`px-2.5 py-1 text-[11px] font-bold rounded-full cursor-pointer transition-all ${
                            a.is_active ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200' : 'bg-red-100 text-red-600 hover:bg-red-200'
                          }`}
                        >
                          {a.is_active ? t('common.active') : t('common.inactive')}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedAgentId(a.id)}
                            className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-xl font-bold inline-flex items-center gap-1 border border-blue-100"
                          >
                            <Gift className="w-3.5 h-3.5" />
                            Tafsilot / Bonus
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(a)}
                            className="p-1.5 bg-amber-50 hover:bg-amber-100 text-amber-600 rounded-xl border border-amber-100"
                            title={t('common.edit')}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openDelete(a)}
                            className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-500 rounded-xl border border-rose-100"
                            title={t('common.delete')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Create Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <h4 className="font-bold text-slate-800">{t('superAdmin.addNewAgent')}</h4>
              <button type="button" onClick={closeModal} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="px-6 py-5 space-y-3.5">
              <div>
                <label className="text-xs font-semibold text-slate-600 mb-1 block">{t('superAdmin.nameLabel')} *</label>
                <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder={t('superAdmin.namePlaceholder')} autoFocus className={modalInput} />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600 mb-1 block">{t('superAdmin.phoneLabel')} *</label>
                <input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder="+998901234567" className={modalInput} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-600 mb-1 block">Komissiya (%)</label>
                  <input type="number" min="0" max="100" step="0.5" value={form.commission_percent} onChange={(e) => setForm((f) => ({ ...f, commission_percent: e.target.value }))} className={modalInput} />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600 mb-1 block">Bonus rejimi</label>
                  <select value={form.commission_mode} onChange={(e) => setForm((f) => ({ ...f, commission_mode: e.target.value }))} className={modalInput}>
                    <option value="all">Har to'lovdan</option>
                    <option value="first">Faqat 1-to'lovdan</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600 mb-1 block">
                  {t('superAdmin.codeLabel')} <span className="font-normal text-slate-400">({t('superAdmin.codeAutoHint')})</span>
                </label>
                <input value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} placeholder={t('superAdmin.codePlaceholder')} maxLength={10} className={`${modalInput} font-mono tracking-widest uppercase`} />
              </div>
              {error && <div className="text-xs text-red-600 bg-red-50 px-4 py-2.5 rounded-xl border border-red-100">{error}</div>}
            </div>
            <div className="px-6 py-4 border-t border-slate-100 flex gap-2 justify-end">
              <button type="button" onClick={closeModal} className="px-5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 text-sm font-semibold rounded-xl">{t('common.cancel')}</button>
              <button type="button" onClick={handleCreate} disabled={saving} className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl disabled:opacity-50">
                {saving ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editAgent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <div>
                <h4 className="font-bold text-slate-800">{t('superAdmin.editAgent')}</h4>
                <p className="text-xs text-slate-400">Kod: <span className="font-mono font-bold text-blue-600">{editAgent.code}</span></p>
              </div>
              <button type="button" onClick={closeEdit} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="px-6 py-5 space-y-3.5">
              <div>
                <label className="text-xs font-semibold text-slate-600 mb-1 block">{t('superAdmin.nameLabel')} *</label>
                <input value={editForm.name} onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))} autoFocus className={modalInput} />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600 mb-1 block">{t('superAdmin.phoneLabel')} *</label>
                <input value={editForm.phone} onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))} className={modalInput} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-600 mb-1 block">Komissiya (%)</label>
                  <input type="number" min="0" max="100" step="0.5" value={editForm.commission_percent} onChange={(e) => setEditForm((f) => ({ ...f, commission_percent: e.target.value }))} className={modalInput} />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600 mb-1 block">Bonus rejimi</label>
                  <select value={editForm.commission_mode} onChange={(e) => setEditForm((f) => ({ ...f, commission_mode: e.target.value }))} className={modalInput}>
                    <option value="all">Har to'lovdan</option>
                    <option value="first">Faqat 1-to'lovdan</option>
                  </select>
                </div>
              </div>
              {editError && <div className="text-xs text-red-600 bg-red-50 px-4 py-2.5 rounded-xl border border-red-100">{editError}</div>}
            </div>
            <div className="px-6 py-4 border-t border-slate-100 flex gap-2 justify-end">
              <button type="button" onClick={closeEdit} className="px-5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 text-sm font-semibold rounded-xl">{t('common.cancel')}</button>
              <button type="button" onClick={handleEdit} disabled={editSaving} className="px-5 py-2 bg-amber-500 hover:bg-amber-600 text-white text-sm font-semibold rounded-xl disabled:opacity-50">
                {editSaving ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PIN Delete Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm">
            <div className="px-6 py-6 text-center">
              <h4 className="font-black text-slate-800 text-lg mb-1">{t('superAdmin.deleteAgent')}</h4>
              <p className="text-sm text-slate-500 mb-1"><span className="font-semibold text-slate-700">{deleteTarget.name}</span> {t('superAdmin.beingDeleted')}</p>
              <p className="text-xs text-slate-400 mb-4">
                {t('superAdmin.enterCodeToConfirm')} <span className="font-black text-red-500 text-base tracking-widest">{deletePin}</span>
              </p>
              <input
                value={pinValue}
                onChange={(e) => { setPinValue(e.target.value.replace(/\D/g, '').slice(0, 4)); setPinError(''); }}
                onKeyDown={(e) => e.key === 'Enter' && confirmDelete()}
                placeholder="• • • •"
                maxLength={4}
                autoFocus
                className="w-full border-2 border-slate-200 rounded-xl px-4 py-3 text-center text-2xl font-black tracking-[0.4em] focus:outline-none focus:border-red-400 mb-3"
              />
              {pinError && <div className="text-xs text-red-600 bg-red-50 px-3 py-2 rounded-lg mb-3">{pinError}</div>}
            </div>
            <div className="px-6 pb-5 flex gap-2">
              <button type="button" onClick={closeDelete} className="flex-1 py-2.5 bg-slate-100 text-slate-600 text-sm font-semibold rounded-xl">{t('common.cancel')}</button>
              <button type="button" onClick={confirmDelete} disabled={pinDeleting || pinValue.length < 4} className="flex-1 py-2.5 bg-red-500 text-white text-sm font-semibold rounded-xl disabled:opacity-40">
                {pinDeleting ? t('superAdmin.deleting') : t('common.delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Agent Detail & Bonus Drawer */}
      {selectedAgentId && (
        <AgentDetailDrawer
          agentId={selectedAgentId}
          onClose={() => setSelectedAgentId(null)}
          onUpdated={load}
        />
      )}
    </div>
  );
}
