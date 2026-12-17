// Qarz toifalari sozlamalari: chegaralar (kun, summa) va bot xabarlari + toifalar bo'yicha joriy holat.
import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../api/axios';
import { useLang } from '../context/LangContext';
import { DEBT_RISK_DOT } from './DebtRiskBadge';

const fmt = (v) => Number(v || 0).toLocaleString('ru-RU').replace(/,/g, ' ');

export default function DebtRiskSettingsModal({ onClose, onSaved }) {
  const { t } = useLang();
  const [form, setForm] = useState(null);
  const [summary, setSummary] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get('/customers/debt-risk/settings').then(r => setForm(r.data)).catch(() => setForm(null));
    api.get('/customers/debt-risk/summary').then(r => setSummary(r.data)).catch(() => {});
  }, []);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const save = async () => {
    setSaving(true);
    try {
      const r = await api.put('/customers/debt-risk/settings', {
        min_amount: Number(form.min_amount) || 0,
        yellow_days: Number(form.yellow_days) || 7,
        red_days: Number(form.red_days) || 30,
        notify_admin: !!form.notify_admin,
        notify_customer: !!form.notify_customer,
        customer_every_days: Number(form.customer_every_days) || 7,
      });
      setForm(r.data);
      toast.success(t('debtRisk.saved'));
      onSaved?.();
      onClose();
    } catch (e) {
      const d = e?.response?.data?.detail;
      toast.error(typeof d === 'string' ? d : (e.message || 'Xato'));
    } finally {
      setSaving(false);
    }
  };

  const num = (k, props = {}) => (
    <input type="number" min="0" value={form?.[k] ?? ''} onChange={e => set(k, e.target.value)}
      className="w-28 px-3 py-1.5 rounded-lg border border-slate-300 text-sm text-right outline-none focus:ring-2 focus:ring-blue-500" {...props} />
  );
  const check = (k, label) => (
    <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
      <input type="checkbox" checked={!!form?.[k]} onChange={e => set(k, e.target.checked)} className="size-4" />
      {label}
    </label>
  );

  return (
    <div className="fixed inset-0 z-70 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-xl w-full max-w-lg shadow-lg" onClick={e => e.stopPropagation()}>
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-800">{t('debtRisk.settings')}</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 text-xl leading-none">×</button>
        </div>
        {!form ? (
          <div className="p-6 text-sm text-slate-400">...</div>
        ) : (
          <div className="p-5 flex flex-col gap-4">
            {summary && (
              <div className="grid grid-cols-3 gap-2">
                {['green', 'yellow', 'red'].map(k => (
                  <div key={k} className="rounded-lg border border-slate-200 px-3 py-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                      <span className={`size-2 rounded-full ${DEBT_RISK_DOT[k]}`} />{t(`debtRisk.${k}`)}
                    </div>
                    <div className="text-sm font-bold text-slate-800 mt-0.5">
                      {t('debtRisk.summary', { n: summary[k]?.count || 0, sum: fmt(summary[k]?.debt) })}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="text-xs text-slate-500">
              {t('debtRisk.rules', { y: form.yellow_days, y1: Number(form.yellow_days) + 1, r: form.red_days })}
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-slate-700">{t('debtRisk.minAmount')}</span>{num('min_amount', { className: 'w-36 px-3 py-1.5 rounded-lg border border-slate-300 text-sm text-right outline-none focus:ring-2 focus:ring-blue-500' })}
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-slate-700">{t('debtRisk.yellowDays')}</span>{num('yellow_days')}
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-slate-700">{t('debtRisk.redDays')}</span>{num('red_days')}
            </div>
            <div className="border-t border-slate-200 pt-3 flex flex-col gap-2">
              {check('notify_admin', t('debtRisk.notifyAdmin'))}
              {check('notify_customer', t('debtRisk.notifyCustomer'))}
              {form.notify_customer && (
                <div className="flex items-center justify-between gap-3 pl-6">
                  <span className="text-sm text-slate-700">{t('debtRisk.everyDays')}</span>{num('customer_every_days', { max: 30 })}
                </div>
              )}
            </div>
          </div>
        )}
        <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-300 text-sm text-slate-700">{t('common.cancel')}</button>
          <button type="button" onClick={save} disabled={!form || saving}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold">{t('common.save')}</button>
        </div>
      </div>
    </div>
  );
}
