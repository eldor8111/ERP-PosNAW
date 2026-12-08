import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  SlidersHorizontal,
  Package,
  MapPin,
  Truck,
  ShoppingCart,
  Factory,
  Zap,
  Pill,
  ShoppingBag,
  Award,
  ArrowRight,
  Check,
  AlertTriangle,
  Lock,
  ChevronDown,
  ChevronUp,
  Store,
} from 'lucide-react';
import api from '../../../api/axios';
import { useLang } from '../../../context/LangContext';
import useCompanyFeatures, { refreshCompanyFeatures } from '../../../hooks/useCompanyFeatures';
import { useBranches } from '../../../hooks/useBranches';

const REST_HIDDEN_MODULES = ['manufacturing', 'distribution', 'delivery_automation', 'pharmacy', 'uzum_market'];
const PHARMACY_ROUND_STEPS = [0, 1, 10, 50, 100, 500, 1000];

function ToggleSwitch({ checked, onChange, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!!checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? 'bg-indigo-600' : 'bg-slate-200 hover:bg-slate-300'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  );
}

function SectionCard({ icon: Icon, iconTone = 'bg-indigo-50 text-indigo-600', title, subtitle, action, children }) {
  return (
    <section className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
      <div className="px-5 py-3.5 bg-slate-50/70 border-b border-slate-100 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${iconTone}`}>
            <Icon className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 truncate">{title}</h3>
            {subtitle && <p className="text-xs text-slate-500 truncate">{subtitle}</p>}
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

function SettingToggleRow({ title, description, checked, onChange, disabled }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <p className="text-sm font-medium text-slate-800">{title}</p>
        {description && <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{description}</p>}
      </div>
      <div className="pt-0.5 shrink-0">
        <ToggleSwitch checked={checked} onChange={onChange} disabled={disabled} />
      </div>
    </div>
  );
}

function ModulesCard({ companyId }) {
  const { t } = useLang();
  const tf = (key, fallback) => {
    const s = t(key);
    return s === key ? fallback : s;
  };
  const navigate = useNavigate();
  const features = useCompanyFeatures();
  const [packages, setPackages] = useState([]);
  const [saving, setSaving] = useState(null);

  useEffect(() => {
    api
      .get('/billing/my-company/packages')
      .then((r) => setPackages(r.data || []))
      .catch(() => setPackages([]));
  }, []);

  const toggle = async (key, column, value) => {
    if (!companyId) return;
    setSaving(key);
    try {
      await api.put(`/companies/${companyId}`, { [column]: value });
      await refreshCompanyFeatures();
      toast.success(t('settings.general.settingSaved') || 'Sozlama saqlandi');
    } catch (e) {
      toast.error(e.response?.data?.detail || t('auth.errGeneral') || 'Xatolik yuz berdi');
    } finally {
      setSaving(null);
    }
  };

  const MODULES = [
    {
      key: 'manufacturing',
      column: 'manufacturing_enabled',
      name: t('features.manufacturing.title') || 'Ishlab chiqarish',
      desc: t('features.manufacturing.desc') || 'Retseptlar, xom-ashyo sarfi va ishlab chiqarish buyurtmalari',
      Icon: Factory,
      tone: 'bg-slate-100 text-slate-700',
    },
    {
      key: 'distribution',
      column: 'distribution_enabled',
      name: t('features.distribution.title') || 'Distribyutsiya va logistika',
      desc: t('features.distribution.desc') || "Savdo agentlari, kuryerlar, marshrutlar va do'konlar monitoringi",
      Icon: Truck,
      tone: 'bg-sky-50 text-sky-600',
    },
    {
      key: 'delivery_automation',
      column: 'orders_auto_create_sale',
      name: 'Yetkazib berish avtomatikasi',
      desc: 'Kuryer mijozga topshirganda avtomatik kassa cheki va sotuv shakllantirish',
      Icon: Zap,
      tone: 'bg-amber-50 text-amber-600',
    },
    {
      key: 'pharmacy',
      column: 'pharmacy_enabled',
      name: tf('features.pharmacy.title', 'Dorixona'),
      desc: tf(
        'features.pharmacy.desc',
        "Seriya va yaroqlilik muddati nazorati, muddati o'tgan dorini bloklash, retseptli sotuv va dorixona hisobotlari"
      ),
      Icon: Pill,
      tone: 'bg-emerald-50 text-emerald-600',
    },
    {
      key: 'uzum_market',
      column: 'uzum_market_enabled',
      name: tf('features.uzum_market.title', 'Uzum Market integratsiyasi'),
      desc: "Katalog bog'lash, real vaqtda qoldiq va narx sinxronizatsiyasi, stiker/nakladnoy qadoqlash, vozvrat va sof foyda",
      Icon: ShoppingBag,
      tone: 'bg-violet-50 text-violet-600',
    },
  ];

  return (
    <SectionCard
      icon={Package}
      iconTone="bg-violet-50 text-violet-600"
      title={t('features.cardTitle') || "Qo'shimcha modullar va paketlar"}
      subtitle={t('features.cardDesc') || "Biznesingiz ehtiyojiga qarab funksiyalarni yoqing yoki o'chiring"}
      action={
        <button
          type="button"
          onClick={() => navigate('/admin/tariflar?tab=paketlar')}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-lg transition-colors"
        >
          Paketlar <ArrowRight className="w-3.5 h-3.5" />
        </button>
      }
    >
      <div className="divide-y divide-slate-100">
        {MODULES.filter((m) => !(features?.restaurant && REST_HIDDEN_MODULES.includes(m.key))).map(
          ({ key, column, name, desc, Icon, tone }) => {
            const pkg = packages.find((p) => p.code === key);
            const canUse = pkg ? pkg.included_in_tariff || pkg.is_active_package : !!features?.[key];
            const on = !!features?.[key];

            return (
              <div key={key} className="py-3.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${tone}`}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-medium text-slate-900">{name}</p>
                      {pkg?.included_in_tariff ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <Check className="w-2.5 h-2.5" /> Tarifda
                        </span>
                      ) : pkg?.is_active_package ? (
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                            pkg.days_left <= 3
                              ? 'bg-amber-50 text-amber-700 border-amber-300'
                              : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                          }`}
                        >
                          {pkg.days_left <= 3 ? <AlertTriangle className="w-2.5 h-2.5" /> : <Check className="w-2.5 h-2.5" />}
                          {pkg.days_left <= 3 ? `${pkg.days_left} kun qoldi` : `${pkg.days_left} kun faol`}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                          <Lock className="w-2.5 h-2.5" /> Paket
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{desc}</p>
                    {!canUse && pkg && (
                      <div className="mt-1.5 flex items-center gap-3 text-xs">
                        <span className="font-semibold text-slate-700">
                          {Number(pkg.price_per_month || 0).toLocaleString('uz-UZ')} so&apos;m/oy
                        </span>
                        <button
                          type="button"
                          onClick={() => navigate('/admin/tariflar?tab=paketlar')}
                          className="font-semibold text-indigo-600 hover:underline inline-flex items-center gap-0.5"
                        >
                          Ulash <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <div className="shrink-0 pt-1">
                  {canUse ? (
                    <ToggleSwitch
                      checked={on}
                      disabled={features === null || saving === key}
                      onChange={(next) => toggle(key, column, next)}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => navigate('/admin/tariflar?tab=paketlar')}
                      title="Paketni ulash"
                      className="p-2 rounded-xl bg-slate-100 hover:bg-indigo-50 text-slate-400 hover:text-indigo-600 transition-colors"
                    >
                      <Lock className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          }
        )}
      </div>
    </SectionCard>
  );
}

const PHARMACY_NUM_KEYS = ['expiry_warn_days', 'min_shelf_life_pct', 'markup_pct', 'max_markup_pct'];

function PharmacySettingsCard({ companyId }) {
  const { t } = useLang();
  const tf = (key, fallback) => {
    const s = t(key);
    return s === key ? fallback : s;
  };
  const features = useCompanyFeatures();
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const saved = features?.pharmacy_settings;

  useEffect(() => {
    if (saved && typeof saved === 'object') setForm({ ...saved });
  }, [saved]);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  const save = async () => {
    if (!companyId) return;
    const body = {};
    PHARMACY_NUM_KEYS.forEach((k) => {
      if (form[k] !== '' && form[k] !== null && form[k] !== undefined) body[k] = Number(form[k]);
    });
    if (form.price_round !== '' && form.price_round !== null && form.price_round !== undefined) {
      body.price_round = Number(form.price_round);
    }
    setSaving(true);
    try {
      await api.put(`/companies/${companyId}`, { pharmacy_settings: body });
      await refreshCompanyFeatures();
      toast.success(tf('settings.pharmacy.saved', 'Dorixona sozlamalari saqlandi'));
    } catch (e) {
      const d = e.response?.data?.detail;
      const msg = Array.isArray(d) ? d.map((x) => x.msg || '').filter(Boolean).join('; ') : d;
      toast.error(msg || t('auth.errGeneral') || 'Xatolik yuz berdi');
    } finally {
      setSaving(false);
    }
  };

  const numField = (label, k, { max, hint } = {}) => (
    <div key={k}>
      <label className="block text-xs font-medium text-slate-700 mb-1">{label}</label>
      <input
        type="number"
        step="1"
        min="0"
        max={max}
        value={form[k] ?? ''}
        onChange={(e) => set(k, e.target.value)}
        className="w-full h-9 px-3 border border-slate-200 rounded-xl text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none"
      />
      {hint && <p className="text-[11px] text-slate-400 mt-1 leading-snug">{hint}</p>}
    </div>
  );

  return (
    <SectionCard
      icon={Pill}
      iconTone="bg-emerald-50 text-emerald-600"
      title={tf('settings.pharmacy.title', 'Dorixona sozlamalari')}
      subtitle={tf('settings.pharmacy.desc', 'Yaroqlilik muddati ogohlantirishi va kirimda narx hisoblash qoidalari')}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {numField(tf('settings.pharmacy.expiryWarnDays', 'Ogohlantirish (kun)'), 'expiry_warn_days', {
            max: '365',
            hint: tf('settings.pharmacy.expiryWarnDaysHint', 'Muddatiga shuncha kun qolganda kassada ogohlantiriladi'),
          })}
          {numField(tf('settings.pharmacy.minShelfLifePct', 'Minimal qolgan muddat (%)'), 'min_shelf_life_pct', {
            max: '100',
            hint: tf('settings.pharmacy.minShelfLifePctHint', "Kirimda qolgan muddat shundan kam bo'lsa ogohlantiradi"),
          })}
          {numField(tf('settings.pharmacy.markupPct', 'Standart ustama (%)'), 'markup_pct', {
            max: '1000',
            hint: tf('settings.pharmacy.markupPctHint', "Kirimda sotuv narxi shu ustama bilan hisoblanadi"),
          })}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {tf('settings.pharmacy.priceRound', "Narx yaxlitlash qadami (so'm)")}
            </label>
            <select
              value={form.price_round ?? 100}
              onChange={(e) => set('price_round', e.target.value)}
              className="w-full h-9 px-3 border border-slate-200 rounded-xl text-sm bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none"
            >
              {PHARMACY_ROUND_STEPS.map((s) => (
                <option key={s} value={s}>
                  {s === 0 ? tf('settings.pharmacy.roundOff', 'Yaxlitlamaslik') : s}
                </option>
              ))}
            </select>
          </div>
          {numField(tf('settings.pharmacy.maxMarkupPct', 'Maksimal ustama (%)'), 'max_markup_pct', {
            max: '1000',
            hint: tf('settings.pharmacy.maxMarkupPctHint', 'Shundan oshgan sotuv narxi saqlanmaydi (0 — cheklovsiz)'),
          })}
        </div>
        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl disabled:opacity-60 transition-colors"
          >
            {saving ? t('common.saving') || 'Saqlanmoqda...' : tf('settings.pharmacy.save', 'Saqlash')}
          </button>
        </div>
      </div>
    </SectionCard>
  );
}

function LoyaltyCard({ companyId }) {
  const { t } = useLang();
  const tf = (key, fallback) => {
    const s = t(key);
    return s === key ? fallback : s;
  };
  const features = useCompanyFeatures();
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [branches, setBranches] = useState([]);
  const [savingBranch, setSavingBranch] = useState(null);
  const [savingScope, setSavingScope] = useState(false);
  const [showBranches, setShowBranches] = useState(false);

  const errText = (e) => {
    const d = e.response?.data?.detail;
    if (Array.isArray(d)) return d.map((x) => x.msg || '').filter(Boolean).join('; ') || t('auth.errGeneral');
    return d || t('auth.errGeneral');
  };

  useEffect(() => {
    api
      .get('/loyalty/settings')
      .then((r) => setForm(r.data))
      .catch((e) => {
        if (e.response?.status !== 403) toast.error(errText(e));
      });
    api
      .get('/loyalty/branch-rules')
      .then((r) => setBranches(r.data || []))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!form) return null;

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  const save = async () => {
    setSaving(true);
    try {
      const body = {
        is_enabled: !!form.is_enabled,
        points_percent: Number(form.points_percent),
        point_value: Number(form.point_value),
        default_cashback_percent: Number(form.default_cashback_percent),
        max_redeem_percent: Number(form.max_redeem_percent),
        accrue_on_unpaid: !!form.accrue_on_unpaid,
        return_reverses_loyalty: !!form.return_reverses_loyalty,
        tier_bronze: parseInt(form.tier_bronze, 10),
        tier_silver: parseInt(form.tier_silver, 10),
        tier_gold: parseInt(form.tier_gold, 10),
      };
      const r = await api.put('/loyalty/settings', body);
      setForm(r.data);
      toast.success(tf('settings.loyalty.saved', 'Sodiqlik sozlamalari saqlandi'));
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setSaving(false);
    }
  };

  const saveScope = async (value) => {
    if (!companyId) return;
    setSavingScope(true);
    try {
      await api.put(`/companies/${companyId}`, { credit_limit_scope: value });
      await refreshCompanyFeatures();
      toast.success(t('settings.general.settingSaved'));
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setSavingScope(false);
    }
  };

  const saveBranch = async (row) => {
    setSavingBranch(row.branch_id);
    try {
      const ov = row.cashback_percent_override;
      const r = await api.put(`/loyalty/branch-rules/${row.branch_id}`, {
        is_enabled: !!row.is_enabled,
        cashback_percent_override: ov === '' || ov === null || ov === undefined ? null : Number(ov),
      });
      setBranches((prev) => prev.map((b) => (b.branch_id === row.branch_id ? r.data : b)));
      toast.success(tf('settings.loyalty.branchSaved', 'Filial qoidasi saqlandi'));
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setSavingBranch(null);
    }
  };

  const updateBranch = (id, patch) => setBranches((prev) => prev.map((b) => (b.branch_id === id ? { ...b, ...patch } : b)));

  const numField = (label, k, { step = '1', min = '0', max, hint } = {}) => (
    <div key={k}>
      <label className="block text-xs font-medium text-slate-700 mb-1">{label}</label>
      <input
        type="number"
        step={step}
        min={min}
        max={max}
        value={form[k] ?? ''}
        onChange={(e) => set(k, e.target.value)}
        className="w-full h-9 px-3 border border-slate-200 rounded-xl text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none"
      />
      {hint && <p className="text-[11px] text-slate-400 mt-1 leading-snug">{hint}</p>}
    </div>
  );

  const scope = features?.credit_limit_scope || 'distributor';

  return (
    <SectionCard
      icon={Award}
      iconTone="bg-amber-50 text-amber-600"
      title={tf('settings.loyalty.title', 'Sodiqlik dasturi')}
      subtitle={tf('settings.loyalty.desc', "Keshbek, ball stavkalari va mijoz kredit limiti qoidalari")}
      action={
        <span
          className={`text-[11px] font-semibold px-2.5 py-1 rounded-full ${
            form.is_enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
          }`}
        >
          {form.is_enabled ? 'Faol' : "O'chiq"}
        </span>
      }
    >
      <div className="space-y-4">
        <div className="divide-y divide-slate-100">
          <SettingToggleRow
            title={tf('settings.loyalty.enabled', 'Sodiqlik dasturi yoqilgan')}
            description={tf('settings.loyalty.enabledDesc', "O'chirilsa keshbek va ball yig'ilmaydi hamda sarflanmaydi")}
            checked={!!form.is_enabled}
            onChange={(v) => set('is_enabled', v)}
          />
          <SettingToggleRow
            title={tf('settings.loyalty.accrueOnUnpaid', "To'lanmagan (nasiya) qismga ham keshbek")}
            description={tf('settings.loyalty.accrueOnUnpaidDesc', "O'chirilsa keshbek va ball faqat to'langan qismga hisoblanadi")}
            checked={!!form.accrue_on_unpaid}
            onChange={(v) => set('accrue_on_unpaid', v)}
          />
          <SettingToggleRow
            title={tf('settings.loyalty.returnReverses', 'Qaytarishda keshbek/ball qaytariladi')}
            description={tf('settings.loyalty.returnReversesDesc', 'POS qaytarishda mijozning ball va jami xaridi kamayadi')}
            checked={!!form.return_reverses_loyalty}
            onChange={(v) => set('return_reverses_loyalty', v)}
          />
        </div>

        <div className="pt-2 border-t border-slate-100">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">Ball va keshbek stavkalari</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {numField(tf('settings.loyalty.pointsPercent', 'Ball stavkasi (% sotuvdan)'), 'points_percent', { step: '0.1', max: '100' })}
            {numField(tf('settings.loyalty.pointValue', "1 ball qiymati (so'm)"), 'point_value', { step: '0.01', min: '0.01' })}
            {numField(tf('settings.loyalty.maxRedeemPercent', "To'lashning maksimal ulushi (%)"), 'max_redeem_percent', {
              step: '1',
              max: '100',
              hint: tf('settings.loyalty.maxRedeemHint', "Chekning ko'pi bilan shuncha foizini ball bilan to'lash mumkin"),
            })}
            {numField(tf('settings.loyalty.defaultCashback', 'Yangi mijoz keshbeki (%)'), 'default_cashback_percent', { step: '0.1', max: '100' })}
          </div>
        </div>

        <div className="pt-2 border-t border-slate-100">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">Mijoz darajalari (ball)</p>
          <div className="grid grid-cols-3 gap-3">
            {numField(tf('settings.loyalty.tierBronze', 'Bronza'), 'tier_bronze')}
            {numField(tf('settings.loyalty.tierSilver', 'Kumush'), 'tier_silver')}
            {numField(tf('settings.loyalty.tierGold', 'Oltin'), 'tier_gold')}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex-1 min-w-[200px]">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {tf('settings.loyalty.creditScope', "Kredit limit qo'llanishi")}
            </label>
            <select
              value={scope}
              disabled={savingScope}
              onChange={(e) => saveScope(e.target.value)}
              className="w-full h-9 px-3 border border-slate-200 rounded-xl text-sm bg-white focus:border-indigo-500 outline-none"
            >
              <option value="distributor">{tf('settings.loyalty.creditScopeDistributor', 'Faqat distribyutorlar')}</option>
              <option value="all">{tf('settings.loyalty.creditScopeAll', 'Barcha mijozlar')}</option>
            </select>
          </div>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="self-end h-9 px-4 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl disabled:opacity-60 transition-colors"
          >
            {saving ? '...' : tf('settings.loyalty.save', 'Saqlash')}
          </button>
        </div>

        {branches.length > 0 && (
          <div className="pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setShowBranches((s) => !s)}
              className="w-full flex items-center justify-between text-xs font-semibold text-slate-700 hover:text-indigo-600 py-1"
            >
              <span>{tf('settings.loyalty.branchRules', `Filial qoidalari (${branches.length} ta)`)}</span>
              {showBranches ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            {showBranches && (
              <div className="mt-2.5 space-y-2">
                {branches.map((b) => (
                  <div
                    key={b.branch_id}
                    className="flex items-center gap-2.5 flex-wrap bg-slate-50/80 border border-slate-200/70 rounded-xl px-3 py-2"
                  >
                    <span className="flex-1 min-w-[110px] text-xs font-medium text-slate-800 truncate">{b.branch_name}</span>
                    <ToggleSwitch
                      checked={!!b.is_enabled}
                      onChange={() => updateBranch(b.branch_id, { is_enabled: !b.is_enabled })}
                    />
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.1"
                      value={b.cashback_percent_override ?? ''}
                      onChange={(e) => updateBranch(b.branch_id, { cashback_percent_override: e.target.value })}
                      placeholder={tf('settings.loyalty.branchCashback', 'Keshbek %')}
                      title={tf('settings.loyalty.branchCashbackHint', "Bo'sh — mijozning shaxsiy foizi ishlatiladi")}
                      className="w-24 h-8 px-2 border border-slate-200 rounded-lg text-xs bg-white focus:border-indigo-500 outline-none"
                    />
                    <button
                      type="button"
                      disabled={savingBranch === b.branch_id}
                      onClick={() => saveBranch(b)}
                      className="h-8 px-3 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg disabled:opacity-60"
                    >
                      {tf('settings.loyalty.save', 'Saqlash')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </SectionCard>
  );
}

export default function GeneralTab({ companyId }) {
  const { t } = useLang();
  const tf = (key, fallback) => {
    const s = t(key);
    return s === key ? fallback : s;
  };
  const features = useCompanyFeatures();
  const mpEnabled = !!features?.marketplace_agents;
  const { branches: mpBranchesAll } = useBranches();
  const mpBranches = mpBranchesAll.filter((b) => b.is_active !== false);

  const [section, setSection] = useState('all'); // all | sales | modules | delivery | loyalty | pharmacy
  const [posAllowNegative, setPosAllowNegative] = useState(true);
  const [savingSetting, setSavingSetting] = useState(false);
  const [deliveryFee, setDeliveryFee] = useState('');
  const [savingFee, setSavingFee] = useState(false);
  const [autoSale, setAutoSale] = useState(false);
  const [savingAutoSale, setSavingAutoSale] = useState(false);
  const [mpBranchId, setMpBranchId] = useState('');
  const [savingMpBranch, setSavingMpBranch] = useState(false);
  const [stockDeductStage, setStockDeductStage] = useState('order_confirmed');
  const [savingStage, setSavingStage] = useState(false);
  const [agentGeoCheck, setAgentGeoCheck] = useState(true);
  const [savingGeoCheck, setSavingGeoCheck] = useState(false);
  const [deliveryRadius, setDeliveryRadius] = useState('250');
  const [savingRadius, setSavingRadius] = useState(false);

  useEffect(() => {
    api
      .get('/companies')
      .then((r) => {
        if (r.data?.length > 0) {
          const c = r.data[0];
          setPosAllowNegative(c.pos_allow_negative_stock !== false);
          setDeliveryFee(String(c.delivery_fee ?? 0));
          setAutoSale(c.orders_auto_create_sale === true);
          setMpBranchId(c.marketplace_default_branch_id ? String(c.marketplace_default_branch_id) : '');
          setStockDeductStage(c.stock_deduct_stage || 'order_confirmed');
          setAgentGeoCheck(c.agent_order_geo_radius_check !== false);
          setDeliveryRadius(String(c.default_delivery_radius_m ?? 250));
        }
      })
      .catch((e) => toast.error(e.response?.data?.detail || e.message));
  }, []);

  const updateCompanyField = async (patch, setBusy, successMsg) => {
    if (!companyId) return false;
    setBusy(true);
    try {
      await api.put(`/companies/${companyId}`, patch);
      toast.success(successMsg || t('settings.general.settingSaved'));
      return true;
    } catch (e) {
      toast.error(e.response?.data?.detail || t('auth.errGeneral'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const togglePosNegative = async (checked) => {
    const prev = posAllowNegative;
    setPosAllowNegative(checked);
    const ok = await updateCompanyField({ pos_allow_negative_stock: checked }, setSavingSetting);
    if (!ok) setPosAllowNegative(prev);
  };

  const toggleAutoSale = async (checked) => {
    const prev = autoSale;
    setAutoSale(checked);
    const ok = await updateCompanyField({ orders_auto_create_sale: checked }, setSavingAutoSale);
    if (!ok) setAutoSale(prev);
  };

  const changeStockDeductStage = async (newStage) => {
    const prev = stockDeductStage;
    setStockDeductStage(newStage);
    const ok = await updateCompanyField({ stock_deduct_stage: newStage }, setSavingStage);
    if (!ok) setStockDeductStage(prev);
  };

  const toggleAgentGeoCheck = async (checked) => {
    const prev = agentGeoCheck;
    setAgentGeoCheck(checked);
    const ok = await updateCompanyField({ agent_order_geo_radius_check: checked }, setSavingGeoCheck);
    if (!ok) setAgentGeoCheck(prev);
  };

  const saveMpBranch = async (value) => {
    const prev = mpBranchId;
    setMpBranchId(value);
    const ok = await updateCompanyField({ marketplace_default_branch_id: value ? Number(value) : null }, setSavingMpBranch);
    if (!ok) setMpBranchId(prev);
  };

  const saveDeliveryFee = () =>
    updateCompanyField({ delivery_fee: Number(deliveryFee) || 0 }, setSavingFee, t('settings.general.deliveryFeeSaved'));

  const saveDeliveryRadius = () =>
    updateCompanyField({ default_delivery_radius_m: Number(deliveryRadius) || 250 }, setSavingRadius);

  const filterTabs = [
    { id: 'all', label: 'Barcha bo‘limlar' },
    { id: 'sales', label: 'Savdo va Ombor' },
    { id: 'modules', label: 'Modullar' },
    { id: 'delivery', label: 'Yetkazib berish va Geo' },
    { id: 'loyalty', label: 'Sodiqlik' },
    ...(features?.pharmacy ? [{ id: 'pharmacy', label: 'Dorixona' }] : []),
  ];

  const show = (id) => section === 'all' || section === id;

  const salesAndStockCard = (
    <SectionCard
      icon={ShoppingCart}
      iconTone="bg-indigo-50 text-indigo-600"
      title={t('settings.general.posSettings') || 'Savdo va Ombor qoidalari'}
      subtitle="Kassa qoldiq nazorati va ombordan mahsulot chiqish bosqichi"
    >
      <div className="space-y-5">
        <div className="divide-y divide-slate-100">
          <SettingToggleRow
            title={t('settings.general.allowNegativeStock') || "Minusga sotishga ruxsat berish"}
            description={t('settings.general.allowNegativeStockDesc') || "Omborda qoldiq 0 bo'lsa ham kassadan sotishga ruxsat beriladi"}
            checked={posAllowNegative}
            disabled={savingSetting}
            onChange={togglePosNegative}
          />
          <SettingToggleRow
            title={t('settings.general.autoCreateSale') || 'Yetkazishda avtomatik sotuv yaratish'}
            description={t('settings.general.autoCreateSaleDesc') || 'Buyurtma topshirilganda kassa cheki va sotuv avtomatik shakllanadi'}
            checked={autoSale}
            disabled={savingAutoSale}
            onChange={toggleAutoSale}
          />
        </div>

        <div className="pt-4 border-t border-slate-100">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
            {t('settings.distribution.stockDeductTitle') || "Mahsulot qoldig'iga ta'sir qilish bosqichi"}
          </p>
          <p className="text-xs text-slate-500 mb-3">
            {t('settings.distribution.stockDeductDesc') || 'Buyurtma va sotuvlarda ombor qoldig‘i qaysi bosqichda kamayishini tanlang.'}
          </p>
          <div className="space-y-2">
            {[
              {
                id: 'order_confirmed',
                num: 1,
                title: (t('settings.distribution.stageOrderConfirmed') || 'Operatsiya tasdiqlanganida (Darhol)').replace(/^(?:[0-9]\uFE0F?\u20E3|\s)+/, ''),
                desc: t('settings.distribution.stageOrderConfirmedDesc') || 'Buyurtma yaratilishi yoki tasdiqlanishi bilan qoldiq kamayadi.',
              },
              {
                id: 'loaded',
                num: 2,
                title: (t('settings.distribution.stageLoaded') || "Tovarlar yuklanganda / yo'lga chiqqanda").replace(/^(?:[0-9]\uFE0F?\u20E3|\s)+/, ''),
                desc: t('settings.distribution.stageLoadedDesc') || 'Omborchi tovarni kuryer mashinasiga yuklaganda ombordan chiqadi.',
              },
              {
                id: 'delivered',
                num: 3,
                title: (t('settings.distribution.stageDelivered') || 'Yetkazib berilganida (Mijozga topshirilganda)').replace(/^(?:[0-9]\uFE0F?\u20E3|\s)+/, ''),
                desc: t('settings.distribution.stageDeliveredDesc') || 'Faqat kuryer mijozga topshirganda ombordan yechiladi.',
              },
            ].map((opt) => {
              const active = stockDeductStage === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={savingStage}
                  onClick={() => changeStockDeductStage(opt.id)}
                  className={`w-full text-left flex items-start gap-3 p-3 rounded-xl border transition-all ${
                    active
                      ? 'border-indigo-500 bg-indigo-50/40 ring-1 ring-indigo-500/20'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <span
                    className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                      active ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {opt.num}
                  </span>
                  <div className="min-w-0">
                    <div className={`text-xs font-semibold ${active ? 'text-indigo-950' : 'text-slate-800'}`}>{opt.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">{opt.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </SectionCard>
  );

  const deliveryAndGeoCard = (
    <SectionCard
      icon={MapPin}
      iconTone="bg-sky-50 text-sky-600"
      title={t('settings.general.deliverySettings') || 'Yetkazib berish va Geo-nazorat'}
      subtitle="Yetkazish narxi, agent va kuryer radius cheklovlari"
    >
      <div className="space-y-4">
        <SettingToggleRow
          title={t('settings.distribution.agentGeoCheck') || "Agent radius cheklovi (Do'kondan tashqarida zakaz olmaslik)"}
          description={t('settings.distribution.agentGeoCheckDesc') || "Agent do'kon koordinatasidan uzoqda bo'lsa buyurtma berish bloklanadi."}
          checked={agentGeoCheck}
          disabled={savingGeoCheck}
          onChange={toggleAgentGeoCheck}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-100">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">{t('order.deliveryFee') || 'Yetkazib berish narxi'}</label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type="number"
                  min="0"
                  value={deliveryFee}
                  onChange={(e) => setDeliveryFee(e.target.value)}
                  className="w-full h-9 pl-3 pr-11 border border-slate-200 rounded-xl text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none"
                  placeholder="0"
                />
                <span className="absolute right-3 top-2 text-xs text-slate-400">so&apos;m</span>
              </div>
              <button
                type="button"
                onClick={saveDeliveryFee}
                disabled={savingFee}
                className="h-9 px-3.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold rounded-xl transition-colors"
              >
                {savingFee ? '...' : t('common.save') || 'Saqlash'}
              </button>
            </div>
            <p className="text-[11px] text-slate-400 mt-1 leading-snug">{t('settings.general.deliveryFeeDesc')}</p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('settings.distribution.courierRadius') || "Kuryer 'Topshirdim' radiusi"}
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type="number"
                  min="50"
                  max="2000"
                  value={deliveryRadius}
                  onChange={(e) => setDeliveryRadius(e.target.value)}
                  className="w-full h-9 pl-3 pr-8 border border-slate-200 rounded-xl text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none"
                  placeholder="250"
                />
                <span className="absolute right-3 top-2 text-xs text-slate-400">m</span>
              </div>
              <button
                type="button"
                onClick={saveDeliveryRadius}
                disabled={savingRadius}
                className="h-9 px-3.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold rounded-xl transition-colors"
              >
                {savingRadius ? '...' : t('common.save') || 'Saqlash'}
              </button>
            </div>
            <p className="text-[11px] text-slate-400 mt-1 leading-snug">
              {t('settings.distribution.courierRadiusDesc') || "Kuryer do'kondan ko'pi bilan shu masofada topshirishni tasdiqlaydi."}
            </p>
          </div>
        </div>

        {mpEnabled && (
          <div className="pt-3 border-t border-slate-100">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1">
              <Store className="w-3.5 h-3.5 text-slate-400" />
              {tf('settings.general.mpDefaultBranch', 'Marketplace buyurtmalari uchun asosiy filial')}
            </label>
            <select
              value={mpBranchId}
              disabled={savingMpBranch}
              onChange={(e) => saveMpBranch(e.target.value)}
              className="w-full h-9 px-3 border border-slate-200 rounded-xl text-sm bg-white focus:border-indigo-500 outline-none disabled:opacity-60"
            >
              <option value="">{tf('settings.general.mpDefaultBranchNone', 'Tanlanmagan (birinchi faol filial)')}</option>
              {mpBranches.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-400 mt-1">
              {tf(
                'settings.general.mpDefaultBranchDesc',
                "Mir-maza buyurtmalari mijozda filial bo'lmasa shu filialga tushadi."
              )}
            </p>
          </div>
        )}
      </div>
    </SectionCard>
  );

  return (
    <div className="p-5 md:p-6 space-y-5">
      {/* Yuqori sarlavha va toza bo'lim filtri */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Tizimning asosiy qoidalari</h2>
            <p className="text-xs text-slate-500">Savdo, modullar, yetkazib berish va sodiqlik sozlamalarini boshqaring</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          {filterTabs.map((ft) => (
            <button
              key={ft.id}
              type="button"
              onClick={() => setSection(ft.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-all ${
                section === ft.id
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              {ft.label}
            </button>
          ))}
        </div>
      </div>

      {/* 2 ustunli professional panjara */}
      {section === 'all' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-6 space-y-5">
            {salesAndStockCard}
            {deliveryAndGeoCard}
          </div>
          <div className="lg:col-span-6 space-y-5">
            <ModulesCard companyId={companyId} />
            <LoyaltyCard companyId={companyId} />
            {features?.pharmacy && <PharmacySettingsCard companyId={companyId} />}
          </div>
        </div>
      ) : (
        <div className="max-w-3xl space-y-5">
          {show('sales') && salesAndStockCard}
          {show('modules') && <ModulesCard companyId={companyId} />}
          {show('delivery') && deliveryAndGeoCard}
          {show('loyalty') && <LoyaltyCard companyId={companyId} />}
          {show('pharmacy') && features?.pharmacy && <PharmacySettingsCard companyId={companyId} />}
        </div>
      )}
    </div>
  );
}
