import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../../api/axios';

// R8.4: restoran hisobotlarining "Mijozlar" bo'limi: tanilgan mijozlar ulushi, o'rtacha chek (tanilgan va
// anonim), qaytgan mijozlar, eng faol mijozlar, yaqin 7 kundagi tug'ilgan kunlar va sodiqlik sozlamalari.
// Backend: GET /restaurant/reports/customers, PUT /restaurant/settings.

const money = v => (Number(v) || 0).toLocaleString('uz-UZ', { maximumFractionDigits: 0 });
const day = s => (s ? new Date(s).toLocaleDateString('uz-UZ', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '-');
const inputCls = 'px-2 py-1.5 border border-slate-200 rounded-lg bg-white text-sm text-slate-800 focus:outline-none focus:border-blue-500';

function Tile({ label, value, sub }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-xl font-bold text-slate-800 tabular-nums">{value}</div>
      {sub && <div className="text-[11px] text-slate-500 mt-0.5">{sub}</div>}
    </div>
  );
}

function LoyaltySettings({ t }) {
  const [st, setSt] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { api.get('/restaurant/settings', { _silent: true }).then(r => setSt(r.data)).catch(() => {}); }, []);
  if (!st) return null;
  const save = async (patch) => {
    setSaving(true);
    try { const r = await api.put('/restaurant/settings', patch); setSt(r.data && typeof r.data === 'object' ? r.data : { ...st, ...patch }); toast.success(t('restCust.saved')); }
    catch (err) { const d = err.response?.data?.detail; toast.error((typeof d === 'object' ? d?.message : d) || t('restOrd.failed')); }
    setSaving(false);
  };
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-end gap-4 text-sm text-slate-700">
      <label className="block">
        <span className="block text-xs font-semibold text-slate-600 mb-1">{t('restCust.setBirthdayPct')}</span>
        <input className={`${inputCls} w-24`} inputMode="numeric" defaultValue={st.birthday_discount_pct ?? 0} disabled={saving}
               onBlur={e => { const v = Number(e.target.value) || 0; if (v !== Number(st.birthday_discount_pct || 0)) save({ birthday_discount_pct: v }); }} />
      </label>
      <label className="block">
        <span className="block text-xs font-semibold text-slate-600 mb-1">{t('restCust.setBirthdayDays')}</span>
        <input className={`${inputCls} w-24`} inputMode="numeric" defaultValue={st.birthday_window_days ?? 3} disabled={saving}
               onBlur={e => { const v = Number(e.target.value) || 0; if (v !== Number(st.birthday_window_days || 0)) save({ birthday_window_days: v }); }} />
      </label>
      <label className="flex items-center gap-2 pb-1.5">
        <input type="checkbox" checked={st.customer_discount_auto !== false} disabled={saving}
               onChange={e => save({ customer_discount_auto: e.target.checked })} />
        {t('restCust.setAutoDiscount')}
      </label>
      <p className="w-full text-xs text-slate-500">{t('restCust.settingsHint')}</p>
    </div>
  );
}

export default function RestaurantCustomersReport({ data, t }) {
  return (
    <div className="space-y-3">
      <LoyaltySettings t={t} />
      {data && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <Tile label={t('restCust.identifiedShare')} value={`${data.identified_share}%`}
                  sub={`${money(data.identified_orders)} / ${money(data.orders)} ${t('restCust.checks')}`} />
            <Tile label={t('restCust.customers')} value={money(data.customers)} sub={`${t('restCust.repeat')}: ${money(data.repeat_customers)}`} />
            <Tile label={t('restCust.avgIdentified')} value={money(data.avg_check_identified)} />
            <Tile label={t('restCust.avgAnonymous')} value={money(data.avg_check_anonymous)} />
            <Tile label={t('restCust.identifiedRevenue')} value={money(data.identified_revenue)} />
            <Tile label={t('restCust.birthdayDiscounts')} value={money(data.birthday_discounts)} sub={money(data.birthday_discount_total)} />
          </div>
          <div className="grid lg:grid-cols-[1fr_300px] gap-3 items-start">
            <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
              <div className="px-3 py-2 border-b border-slate-100 text-sm font-bold text-slate-800">{t('restCust.top')}</div>
              {data.top.length === 0 ? <div className="px-3 py-6 text-sm text-slate-400 text-center">{t('restCust.noData')}</div> : (
                <table className="w-full text-sm">
                  <thead className="text-xs text-slate-500 bg-slate-50">
                    <tr>
                      <th className="text-left px-3 py-2">{t('restCust.name')}</th>
                      <th className="text-right px-3 py-2">{t('restCust.visits')}</th>
                      <th className="text-right px-3 py-2">{t('restCust.spent')}</th>
                      <th className="text-right px-3 py-2">{t('restCust.avgCheck')}</th>
                      <th className="text-right px-3 py-2">{t('restCust.bonus')}</th>
                      <th className="text-right px-3 py-2">{t('restCust.lastVisit')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.top.map(r => (
                      <tr key={r.id}>
                        <td className="px-3 py-2"><div className="font-semibold text-slate-800">{r.name}</div><div className="text-xs text-slate-500">{r.phone}</div></td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.visits}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(r.spent)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(r.avg_check)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(r.bonus_balance)}</td>
                        <td className="px-3 py-2 text-right text-xs text-slate-500">{day(r.last_visit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="bg-white border border-slate-200 rounded-xl">
              <div className="px-3 py-2 border-b border-slate-100 text-sm font-bold text-slate-800">{t('restCust.upcoming')}</div>
              {data.upcoming_birthdays.length === 0 ? <div className="px-3 py-4 text-xs text-slate-400">{t('restCust.noUpcoming')}</div> : (
                <div className="divide-y divide-slate-100">
                  {data.upcoming_birthdays.map(b => (
                    <div key={b.id} className="px-3 py-2 flex justify-between gap-2 text-sm">
                      <div className="min-w-0"><div className="font-semibold text-slate-800 truncate">{b.name}</div><div className="text-xs text-slate-500">{b.phone}</div></div>
                      <span className="text-xs font-semibold text-violet-700 whitespace-nowrap">{b.days === 0 ? t('restCust.birthdayToday') : t('restCust.birthdayIn', { n: b.days })}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
