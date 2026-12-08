import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import { useLang } from '../../context/LangContext';
import {
  CreditCard,
  Wallet,
  Store,
  Zap,
  Sparkles,
  Crown,
  Package,
  Warehouse,
  Users,
  Bike,
  Truck,
  BarChart3,
  Factory,
  Share2,
  Check,
  X,
  AlertTriangle,
  Pill,
  MessageSquare,
} from 'lucide-react';
import PaymeLogo, { PaymeIcon } from '../../components/PaymeLogo';

// R9.1: restoran tarifi imkoniyatlari (tarifda ro'yxat bo'lmasa hammasi kiradi)
const RESTAURANT_FEATURE_CODES = ['kds', 'reservations', 'delivery', 'aggregators', 'qr_menu', 'kiosk'];
import UzumLogo, { UzumIcon } from '../../components/UzumLogo';
import paymeOfficialImg from '../../assets/images/payme_official.png';
import uzumOfficialImg from '../../assets/images/uzum_official.png';

const fmtMoney = (n) => Number(n || 0).toLocaleString('uz-UZ');

const getTariffTheme = (name = '') => {
  const n = (name || '').toLowerCase();
  if (n.includes('mini')) {
    return {
      type: 'mini',
      badge: "Kichik Do'kon",
      badgeCls: 'bg-emerald-600 text-white shadow-xs',
      borderCls: 'border-emerald-200 hover:border-emerald-400 hover:shadow-xl hover:shadow-emerald-500/10',
      bgCls: 'bg-white',
      priceColor: 'text-emerald-700',
      iconBg: 'bg-emerald-50 text-emerald-600 border border-emerald-200',
      btnGradient: 'from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 shadow-emerald-500/20',
      accentBar: 'from-emerald-500 via-teal-500 to-emerald-600',
      icon: Store,
    };
  }
  if (n.includes('pro')) {
    return {
      type: 'pro',
      badge: 'VIP Korxona',
      badgeCls: 'bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-xs',
      borderCls: 'border-violet-200 hover:border-violet-400 hover:shadow-xl hover:shadow-violet-500/10',
      bgCls: 'bg-white',
      priceColor: 'text-violet-700',
      iconBg: 'bg-violet-50 text-violet-600 border border-violet-200',
      btnGradient: 'from-violet-600 to-purple-600 hover:from-violet-700 hover:to-purple-700 shadow-violet-500/20',
      accentBar: 'from-violet-600 via-purple-600 to-indigo-600',
      icon: Crown,
    };
  }
  if (n.includes('standart')) {
    return {
      type: 'standart',
      badge: 'Eng Ommabop',
      badgeCls: 'bg-blue-600 text-white shadow-md shadow-blue-500/30',
      borderCls: 'border-blue-400 ring-2 ring-blue-500/30 hover:border-blue-600 hover:shadow-xl hover:shadow-blue-500/15',
      bgCls: 'bg-gradient-to-br from-blue-50/40 via-white to-indigo-50/30',
      priceColor: 'text-blue-700',
      iconBg: 'bg-blue-50 text-blue-600 border border-blue-200',
      btnGradient: 'from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 shadow-blue-500/25',
      accentBar: 'from-blue-600 via-indigo-600 to-blue-500',
      isPopular: true,
      icon: Sparkles,
    };
  }
  return {
    type: 'start',
    badge: 'Distribyutsiya Start',
    badgeCls: 'bg-sky-600 text-white shadow-xs',
    borderCls: 'border-sky-200 hover:border-sky-400 hover:shadow-xl hover:shadow-sky-500/10',
    bgCls: 'bg-white',
    priceColor: 'text-sky-700',
    iconBg: 'bg-sky-50 text-sky-600 border border-sky-200',
    btnGradient: 'from-sky-600 to-blue-600 hover:from-sky-700 hover:to-blue-700 shadow-sky-500/20',
    accentBar: 'from-sky-500 via-blue-500 to-sky-600',
    icon: Zap,
  };
};

function TariflarTab({ hasBhm, billing, settings, tariffs, bgAccent, btnColor, priceColor, handleBuyTariff, handlePayme, handleUzum, handleOpenTopUp, trialLoading, isCurrent, hasActiveSub, canBuy = true, usage = null, onSwitchToPackages }) {
  const { t } = useLang();
  const tf = (key, fallback) => { const v = t(key); return v === key ? fallback : v; };
  const unitTxt = tf('tariffs.unit', 'ta');
  const unlimitedTxt = tf('tariffs.limitUnlimited', 'Cheksiz');
  // Cheksiz qoidasi backend bilan bir xil: NULL yoki >= 9999
  const isUnl = (v) => v == null || v >= 9999;
  // i18n kaliti qo'shilguncha (kalit topilmasa t() kalitning o'zini qaytaradi) zaxira matn
  const ownerOnlyText = t('tariff.ownerOnly') === 'tariff.ownerOnly' ? 'Tarifni faqat korxona egasi yoki direktor sotib oladi' : t('tariff.ownerOnly');
  const [selectedMonths, setSelectedMonths] = useState(1);

  return (
    <div className="max-w-7xl mx-auto px-2 sm:px-4 py-8">
      {/* ── Header + BHM noti + Balans to'ldirish ── */}
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight leading-tight">{t('nav.tariffs')}</h1>
          <p className="text-sm text-slate-500 mt-1">{t('tariffs.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap">
          {hasBhm && (
            <div className="flex items-center gap-2 px-3.5 py-2 bg-blue-50 border border-blue-200 rounded-2xl shadow-xs">
              <svg className="w-4 h-4 text-blue-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span className="text-xs text-blue-700 font-bold">
                {t('tariff.bhmNotice')}
              </span>
            </div>
          )}

          {/* Balansni to'ldirish tugmasi */}
          <button
            type="button"
            onClick={() => handleOpenTopUp && handleOpenTopUp()}
            className="flex items-center gap-2 px-4 py-2.5 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:from-emerald-700 hover:to-teal-800 active:scale-95 text-white font-black text-xs sm:text-sm rounded-2xl shadow-md shadow-emerald-600/20 transition-all cursor-pointer group"
          >
            <Wallet className="w-4 h-4 text-emerald-200 group-hover:scale-110 transition-transform" />
            <span>Balansni to'ldirish</span>
            <span className="bg-white/20 backdrop-blur-xs px-2.5 py-0.5 rounded-full text-xs font-black">
              {fmtMoney(billing?.balance || 0)} so'm
            </span>
          </button>
        </div>
      </div>

      {/* ── Joriy obuna holati ── */}
      {billing && (
        <div className={`mb-4 rounded-3xl p-5 border-2 shadow-sm flex items-center gap-4 ${
          billing.subscription_active ? 'bg-emerald-50/80 border-emerald-300' : 'bg-red-50/80 border-red-300'
        }`}>
          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center text-xl font-black shadow-xs ${
            billing.subscription_active ? 'bg-emerald-500 text-white' : 'bg-red-500 text-white'
          }`}>
            {billing.subscription_active ? '✓' : '✕'}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">{t('tariffs.currentStatus')}</div>
            {billing.subscription_active ? (
              <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                <span className="text-base font-black text-slate-900">{billing.tariff_name || t('tariff.unknownTariff')}</span>
                {billing.is_trial && (
                  <span className="px-2.5 py-0.5 bg-amber-100 text-amber-800 rounded-full text-xs font-black uppercase tracking-wider">
                    {t('tariffs.trial')}
                  </span>
                )}
                <span className={`text-sm font-semibold ${billing.days_left <= 3 ? 'text-red-600' : 'text-emerald-700'}`}>
                  — {billing.days_left} {t('tariffs.daysLeft')}
                </span>
              </div>
            ) : (
              <span className="text-sm text-red-600 font-bold">{t('tariffs.expired')}</span>
            )}
          </div>
          {billing.subscription_active && billing.subscription_ends_at && (
            <div className="text-right text-xs text-slate-500 shrink-0">
              <div>{t('tariffs.expiresOn')}</div>
              <div className="text-sm font-black text-slate-800">{new Date(billing.subscription_ends_at).toLocaleDateString('uz-UZ')}</div>
            </div>
          )}
        </div>
      )}

      {/* ── Joriy foydalanish: ishlatilgan / limit (T3.9) ── */}
      {usage && usage.usage && (
        <div className="mb-8 rounded-3xl p-5 border border-slate-200 bg-white shadow-sm">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
            {tf('tariffs.currentUsage', 'Joriy foydalanish')}
          </div>
          <div className="flex flex-wrap gap-2.5">
            {[
              ['branches', tf('tariffs.usage.branches', 'Filiallar')],
              ['warehouses', tf('tariffs.usage.warehouses', 'Omborlar')],
              ['users', tf('tariffs.usage.users', 'Xodimlar')],
              ['products', tf('tariffs.usage.products', 'Tovarlar')],
              ['agents', tf('tariffs.usage.agents', 'Agentlar')],
              ['couriers', tf('tariffs.usage.couriers', 'Kuryerlar')],
            ]
              .filter(([key]) => {
                const u = usage.usage[key];
                if (!u) return false;
                // agent/kuryer faqat ishlatilayotgan yoki limiti bor bo'lsa ko'rsatiladi
                return !['agents', 'couriers'].includes(key) || u.used > 0 || (u.limit != null && u.limit > 0);
              })
              .map(([key, label]) => {
                const u = usage.usage[key];
                const near = u.limit != null && u.limit > 0 && u.used / u.limit >= 0.8;
                const cls = u.over
                  ? 'bg-red-50 border-red-300 text-red-700'
                  : (u.full || near)
                    ? 'bg-amber-50 border-amber-300 text-amber-800'
                    : 'bg-slate-50 border-slate-200 text-slate-700';
                return (
                  <div
                    key={key}
                    title={u.over ? tf('tariffs.usageOver', 'Limitdan oshgan') : undefined}
                    className={`px-3.5 py-2 rounded-2xl border text-sm font-bold flex items-center gap-2 ${cls}`}
                  >
                    <span className="font-semibold">{label}</span>
                    <span className="font-black">{u.limit == null ? `${u.used} / ∞` : `${u.used} / ${u.limit}`}</span>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* ── Muddat tugashiga yaqin ogohlantirish ── */}
      {billing?.subscription_active && billing.days_left <= 3 && (
        <div className="mb-6 rounded-2xl bg-amber-50 border-2 border-amber-300 px-5 py-4 flex items-start gap-3 shadow-sm">
          <div className="w-8 h-8 rounded-xl bg-amber-400 text-white flex items-center justify-center shrink-0 mt-0.5">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          </div>
          <div className="flex-1">
            <div className="font-black text-amber-800 text-sm">
              {billing.days_left === 0
                ? "⚡ Bugun obunangiz tugaydi!"
                : `⚡ Obunangiz ${billing.days_left} kundan so'ng tugaydi!`}
            </div>
            <div className="text-xs text-amber-700 mt-1">
              Xizmatlar uzilishini oldini olish uchun quyidagi tariflardan birini hoziroq yangilang. Balans: <strong>{Number(billing.balance || 0).toLocaleString('uz-UZ')} so'm</strong>
            </div>
          </div>
        </div>
      )}

      {/* ── Paket muddati tanlash (1 oy | 3 oy | 6 oy -10% | 1 yil -20%) ── */}
      <div className="flex flex-col items-center justify-center mb-8">
        <div className="inline-flex p-1.5 bg-slate-100 rounded-2xl border border-slate-200/90 shadow-inner gap-1 flex-wrap justify-center">
          {[
            { m: 1, label: t('tariffs.package1m') },
            { m: 3, label: t('tariffs.package3m') },
            { m: 6, label: t('tariffs.package6m'), badge: '-10%' },
            { m: 12, label: t('tariffs.package12m'), badge: '-20%' },
          ].map(opt => {
            const active = selectedMonths === opt.m;
            return (
              <button
                key={opt.m}
                onClick={() => setSelectedMonths(opt.m)}
                className={`relative px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer flex items-center gap-2 ${
                  active
                    ? 'bg-white text-blue-700 shadow-md ring-1 ring-slate-200'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                }`}
              >
                <span>{opt.label}</span>
                {opt.badge && (
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-black ${
                    active ? 'bg-blue-600 text-white' : 'bg-emerald-100 text-emerald-700'
                  }`}>
                    {opt.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-slate-500 font-medium mt-2.5">
          Paket muddatini tanlang: 6 oyga <span className="font-bold text-emerald-600">-10%</span>, 1 yilga <span className="font-bold text-emerald-600">-20%</span> chegirma
        </p>
      </div>

      {/* ── Keng, aniq va muvozanatli tarif kartalar (2 ustunli keng dizayn) ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-7 items-stretch">
        {tariffs.map(tariff => {
          const theme = getTariffTheme(tariff.name);
          const IconComp = theme.icon;
          const isMini = theme.type === 'mini';
          const minMonths = tariff.min_duration_months || 1;
          const isUnderMin = selectedMonths < minMonths;
          const effMonths = Math.max(selectedMonths, minMonths);

          let discountRate = 0;
          if (effMonths >= 12) discountRate = 0.20;
          else if (effMonths >= 6) discountRate = 0.10;

          const baseMonthly = tariff.price_per_month || 0;
          const discountedMonthly = Math.round(baseMonthly * (1 - discountRate));
          const totalPackagePrice = Math.round(discountedMonthly * effMonths);
          const savedAmount = Math.max(0, (baseMonthly * effMonths) - totalPackagePrice);

          return (
            <div
              key={tariff.id}
              className={`relative rounded-3xl border-2 overflow-hidden flex flex-col justify-between transition-all duration-300 shadow-sm ${
                theme.bgCls
              } ${theme.borderCls} ${
                isCurrent(tariff) ? 'ring-2 ring-offset-2 ring-blue-500' : ''
              }`}
            >
              {/* Yuqori accent chiziq */}
              <div className={`h-1.5 w-full bg-gradient-to-r ${theme.accentBar}`} />

              <div className="p-6 sm:p-7 flex-1 flex flex-col justify-between">
                <div>
                  {/* ── Top Header & Price Row ── */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-100">
                    <div className="flex items-start gap-3.5">
                      <div className={`w-12 h-12 rounded-2xl ${theme.iconBg} flex items-center justify-center shadow-xs shrink-0`}>
                        <IconComp size={24} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-black text-slate-900 text-xl tracking-tight">{tariff.name}</h3>
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${theme.badgeCls}`}>
                            {theme.badge}
                          </span>
                          {isCurrent(tariff) && (
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-blue-600 text-white">
                              ✓ {t('tariffs.currentPlan')}
                            </span>
                          )}
                        </div>
                        {tariff.description && (
                          <p className="text-xs text-slate-500 mt-1 leading-relaxed max-w-sm">{tariff.description}</p>
                        )}
                      </div>
                    </div>

                    {/* Price Block */}
                    <div className="sm:text-right shrink-0 bg-slate-50/80 sm:bg-transparent p-3 sm:p-0 rounded-2xl">
                      {tariff.price_per_month > 0 ? (
                        <div>
                          <div className="flex items-baseline sm:justify-end gap-1">
                            <span className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                              {fmtMoney(discountedMonthly)}
                            </span>
                            <span className="text-xs font-bold text-slate-400">so'm/oy</span>
                          </div>
                          {effMonths > 1 && (
                            <div className="text-xs text-slate-600 font-semibold mt-0.5">
                              {effMonths} oylik: <span className={`font-black ${theme.priceColor}`}>{fmtMoney(totalPackagePrice)} s</span>
                            </div>
                          )}
                          {savedAmount > 0 && (
                            <div className="mt-1">
                              <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                                ✓ Tejaladi: {fmtMoney(savedAmount)} s (-{Math.round(discountRate * 100)}%)
                              </span>
                            </div>
                          )}
                          {isUnderMin && (
                            <div className="mt-1.5 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-1 rounded-lg flex items-center sm:justify-end gap-1">
                              <AlertTriangle size={12} className="shrink-0 text-amber-600" />
                              <span>Kamida {minMonths} oylik paket talab etiladi</span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="text-2xl font-black text-emerald-600">{t('tariffs.trial')}</div>
                      )}
                    </div>
                  </div>

                  {/* ── 2-Ustunli Kvotalar & Imkoniyatlar Paneli (Keng va aniq) ── */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 my-5">
                    {/* Chap ustun: Kvotalar va Resurslar */}
                    <div className="bg-slate-50/70 border border-slate-100 rounded-2xl p-3.5 space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                        {tf('tariffs.resourceLimits', 'Resurs limitlari')}
                      </div>

                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-2 text-slate-600 font-medium">
                          <Package size={15} className="text-amber-600 shrink-0" />
                          {tf('tariffs.productLimit', 'Tovar limiti:')}
                        </span>
                        <span className={`font-black ${tariff.max_products > 0 ? (isMini ? 'text-amber-700' : 'text-slate-900') : 'text-emerald-600'}`}>
                          {tariff.max_products > 0 ? `${tariff.max_products.toLocaleString('uz-UZ')} ${unitTxt}` : unlimitedTxt}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-2 text-slate-600 font-medium">
                          <Store size={15} className="text-emerald-600 shrink-0" />
                          {tf('tariffs.branchLimit', 'Filiallar:')}
                        </span>
                        <span className="font-black text-slate-900">
                          {isUnl(tariff.max_branches) ? unlimitedTxt : `${tariff.max_branches} ${unitTxt}`}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-2 text-slate-600 font-medium">
                          <Warehouse size={15} className="text-blue-600 shrink-0" />
                          {tf('tariffs.warehouseLimit', 'Omborlar:')}
                        </span>
                        <span className="font-black text-slate-900">
                          {tariff.max_warehouses && tariff.max_warehouses < 9999 ? `${tariff.max_warehouses} ${unitTxt}` : unlimitedTxt}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-2 text-slate-600 font-medium">
                          <Users size={15} className="text-indigo-600 shrink-0" />
                          {tf('tariffs.userLimit', 'Xodimlar:')}
                        </span>
                        <span className="font-black text-slate-900">
                          {isUnl(tariff.max_users) ? unlimitedTxt : `${tariff.max_users} ${unitTxt}`}
                        </span>
                      </div>

                      {tariff.business_type === 'restaurant' ? (
                        <>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-600 font-medium">{t('restTar.waiterDevices')}</span>
                            <span className="font-black text-slate-900">
                              {tariff.max_waiter_devices == null ? unlimitedTxt : `${tariff.max_waiter_devices} ${unitTxt}`}
                            </span>
                          </div>
                          <div className="text-xs text-slate-600">
                            {(tariff.restaurant_features == null ? RESTAURANT_FEATURE_CODES : tariff.restaurant_features)
                              .map(f => t(`restTar.f.${f}`)).join(', ') || t('restTar.noFeatures')}
                          </div>
                        </>
                      ) : (<>
                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-2 text-slate-600 font-medium">
                          <Bike size={15} className="text-violet-600 shrink-0" />
                          {tf('tariffs.agentLimit', 'Savdo agentlari:')}
                        </span>
                        <span className={`font-black ${(tariff.max_agents > 0 || (tariff.max_agents == null && tariff.has_distribution)) ? 'text-blue-700' : 'text-slate-400'}`}>
                          {tariff.max_agents > 0 ? `${tariff.max_agents} ${unitTxt}` : (tariff.max_agents == null && tariff.has_distribution ? unlimitedTxt : '—')}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-2 text-slate-600 font-medium">
                          <Truck size={15} className="text-sky-600 shrink-0" />
                          {tf('tariffs.courierLimit', 'Kuryerlar:')}
                        </span>
                        <span className={`font-black ${(tariff.max_couriers > 0 || (tariff.max_couriers == null && tariff.has_distribution)) ? 'text-blue-700' : 'text-slate-400'}`}>
                          {tariff.max_couriers > 0 ? `${tariff.max_couriers} ${unitTxt}` : (tariff.max_couriers == null && tariff.has_distribution ? unlimitedTxt : '—')}
                        </span>
                      </div>
                      </>)}
                    </div>

                    {/* O'ng ustun: Modullar & Funksiyalar */}
                    <div className="bg-slate-50/70 border border-slate-100 rounded-2xl p-3.5 space-y-2 flex flex-col justify-between">
                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                          {tf('tariffs.systemModules', 'Tizim modullari')}
                        </div>

                        <div className="flex items-center justify-between text-xs py-1">
                          <span className="flex items-center gap-2 text-slate-600 font-medium">
                            <BarChart3 size={15} className="text-blue-600 shrink-0" />
                            {tf('tariffs.module.pnlCompare', 'P&L 2 davr solishtirish:')}
                          </span>
                          <span className={`font-black text-[11px] px-2 py-0.5 rounded-full flex items-center gap-1 ${
                            tariff.has_pnl_compare ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-400'
                          }`}>
                            {tariff.has_pnl_compare ? <><Check size={12} /> {tf('tariffs.has', 'Bor')}</> : <><X size={12} /> {tf('tariffs.hasNot', "Yo'q")}</>}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-xs py-1">
                          <span className="flex items-center gap-2 text-slate-600 font-medium">
                            <Factory size={15} className="text-amber-600 shrink-0" />
                            {tf('tariffs.module.manufacturing', 'Ishlab chiqarish:')}
                          </span>
                          <span className={`font-black text-[11px] px-2 py-0.5 rounded-full flex items-center gap-1 ${
                            tariff.has_manufacturing ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-400'
                          }`}>
                            {tariff.has_manufacturing ? <><Check size={12} /> {tf('tariffs.has', 'Bor')}</> : <><X size={12} /> {tf('tariffs.hasNot', "Yo'q")}</>}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-xs py-1">
                          <span className="flex items-center gap-2 text-slate-600 font-medium">
                            <Share2 size={15} className="text-purple-600 shrink-0" />
                            {tf('tariffs.module.distribution', 'Distribyutsiya:')}
                          </span>
                          <span className={`font-black text-[11px] px-2 py-0.5 rounded-full flex items-center gap-1 ${
                            tariff.has_distribution ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-400'
                          }`}>
                            {tariff.has_distribution ? <><Check size={12} /> {tf('tariffs.has', 'Bor')}</> : <><X size={12} /> {tf('tariffs.hasNot', "Yo'q")}</>}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-xs py-1">
                          <span className="flex items-center gap-2 text-slate-600 font-medium">
                            <Zap size={15} className="text-indigo-600 shrink-0" />
                            {tf('tariffs.module.uzum_market', 'Uzum Market:')}
                          </span>
                          <span className={`font-black text-[11px] px-2 py-0.5 rounded-full flex items-center gap-1 ${
                            tariff.has_uzum_market ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-400'
                          }`}>
                            {tariff.has_uzum_market ? <><Check size={12} /> {tf('tariffs.has', 'Bor')}</> : <><X size={12} /> {tf('tariffs.hasNot', "Yo'q")}</>}
                          </span>
                        </div>
                      </div>

                      {tariff.bhm_percent != null && tariff.price_per_month > 0 && (
                        <div className="pt-2 border-t border-dashed border-slate-200">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-blue-50 border border-blue-100 rounded-lg text-[11px] text-blue-700 font-semibold">
                            BHM ulushi: <span className="font-black">{tariff.bhm_percent}%</span>
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* ── Tugmalar qatori (Payme, Uzum va Balans) ── */}
                <div className="pt-4 border-t border-slate-100">
                  {isCurrent(tariff) ? (
                    <div className="w-full py-3 text-center font-black rounded-xl text-sm bg-emerald-50 text-emerald-800 border border-emerald-300 flex items-center justify-center gap-2">
                      <Check size={16} /> {t('tariff.active')}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {/* Tezkor to'lov tizimlari: Payme & Uzum */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => handlePayme(tariff, effMonths, totalPackagePrice)}
                          disabled={trialLoading || !canBuy}
                          className="h-12 px-3 bg-white hover:bg-[#00CCCC]/10 active:scale-[0.98] border-2 border-[#00CCCC]/40 hover:border-[#00CCCC] rounded-2xl font-black text-xs sm:text-sm text-slate-800 transition-all shadow-xs hover:shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 group"
                          title="Payme orqali to'lash"
                        >
                          <img
                            src={paymeOfficialImg}
                            alt="Payme"
                            className="h-6 w-auto object-contain rounded-xs group-hover:scale-105 transition-transform shrink-0"
                          />
                          <span className="font-extrabold text-xs sm:text-sm text-[#006666]">orqali</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleUzum(tariff, effMonths, totalPackagePrice)}
                          disabled={trialLoading || !canBuy}
                          className="h-12 px-3 bg-white hover:bg-purple-50 active:scale-[0.98] border-2 border-[#7000FF]/40 hover:border-[#7000FF] rounded-2xl font-black text-xs sm:text-sm text-slate-800 transition-all shadow-xs hover:shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 group"
                          title="Uzum Bank orqali to'lash"
                        >
                          <img
                            src={uzumOfficialImg}
                            alt="Uzum"
                            className="h-5.5 w-auto object-contain group-hover:scale-105 transition-transform shrink-0"
                          />
                          <span className="font-extrabold text-xs sm:text-sm text-[#6200E0]">orqali</span>
                        </button>
                      </div>

                      {/* Balansdan sotib olish tugmasi */}
                      <button
                        type="button"
                        onClick={() => handleBuyTariff(tariff, effMonths, totalPackagePrice)}
                        disabled={trialLoading || !canBuy || (hasActiveSub && !isCurrent(tariff))}
                        className={`w-full h-12 px-4 bg-gradient-to-r ${theme.btnGradient} text-white font-black rounded-2xl text-sm transition-all shadow-md hover:shadow-lg active:scale-[0.99] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60`}
                      >
                        {trialLoading ? t('tariff.waiting') : (
                          <>
                            <Wallet size={17} className="shrink-0" />
                            <span>Balansdan sotib olish</span>
                          </>
                        )}
                      </button>

                      {!canBuy && (
                        <p className="text-center text-xs text-slate-500">{ownerOnlyText}</p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Alohida pullik paketlar taklifi banneri ── */}
      {onSwitchToPackages && (
        <div className="mt-8 p-6 rounded-3xl bg-gradient-to-r from-blue-600 to-indigo-700 text-white shadow-lg shadow-blue-500/15 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="space-y-1 text-center md:text-left">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/20 text-xs font-bold uppercase tracking-wider backdrop-blur-sm">
              <span>✨</span> Qo'shimcha modullar
            </div>
            <h3 className="text-xl font-black">Alohida modullar va paketlar kerakmi?</h3>
            <p className="text-sm text-blue-100 max-w-xl">
              Ishlab chiqarish (BOM), Distribyutorlar va kuryerlar, Yetkazib berish avtomatikasini tarifni o'zgartirmasdan ham oylik paket sifatida faollashtirishingiz mumkin.
            </p>
          </div>
          <button
            onClick={onSwitchToPackages}
            className="shrink-0 px-6 py-3.5 bg-white text-blue-700 hover:bg-blue-50 active:scale-95 font-black text-sm rounded-2xl shadow-md transition-all cursor-pointer flex items-center gap-2"
          >
            <span>Paketlar do'koni</span>
            <span className="text-lg">→</span>
          </button>
        </div>
      )}
    </div>
  );
}

function SubscriptionHistoryTab({ logs }) {
  const { t } = useLang();
  return (
    <div className="mt-10 mb-8">
      <h2 className="text-2xl font-bold text-gray-900 mb-6 tracking-tight">{t('tariff.subscriptionHistory')}</h2>

      <div className="overflow-hidden bg-white rounded-2xl border border-gray-200 shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm whitespace-nowrap">
            <thead className="bg-gray-50/80 border-b border-gray-200">
              <tr>
                <th scope="col" className="pl-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">#</th>
                <th scope="col" className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">{t('tariff.startDate')}</th>
                <th scope="col" className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">{t('tariff.endDate')}</th>
                <th scope="col" className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">{t('tariff.amount')}</th>
                <th scope="col" className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">{t('nav.tariffs')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {logs && logs.length > 0 ? (
                logs.filter(item => item.log_type === 'subscription' || item.log_type === 'ai_subscription').map((item, index) => (
                  <tr
                    key={item.id}
                    className="group hover:bg-violet-50/40 transition-all duration-300"
                  >
                    <td className="pl-6 py-4 font-medium text-gray-400 group-hover:text-violet-600 transition-colors">
                      {(index + 1).toString().padStart(2, '0')}
                    </td>
                    <td className="px-4 py-4 text-gray-600 font-medium">
                      {new Date(item.created_at).toLocaleDateString('uz-UZ', {
                        day: 'numeric',
                        month: 'numeric',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </td>
                    <td className="px-3 py-4 text-gray-600 font-medium">
                      {new Date(item.subscription_ends_at).toLocaleDateString('uz-UZ', {
                        day: 'numeric',
                        month: 'numeric',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </td>
                    <td className="px-6 py-4">
                      <span className="font-bold text-gray-900 group-hover:text-violet-700 transition-colors">
                        {Number(item.amount).toLocaleString()} UZS
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <span className="inline-flex items-center px-2.5 py-1 rounded-md text-sm font-medium bg-gray-100 text-gray-600 group-hover:bg-violet-100 group-hover:text-violet-700 transition-colors">
                        {item.note}
                      </span>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={4} className="px-6 py-14 text-center">
                    <div className="flex flex-col items-center justify-center space-y-3">
                      <div className="w-12 h-12 bg-gray-50 rounded-full flex items-center justify-center">
                        {/* Bo'sh holat uchun hujjat ikonkasi */}
                        <svg className="w-6 h-6 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"></path>
                        </svg>
                      </div>
                      <p className="text-gray-500 font-medium text-sm">{t('tariff.noSubscriptionHistory')}</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function BillingHistoryTab({ logs }) {
  const { t } = useLang();
  return (
    <div className="mt-10 mb-8">
      <h2 className="text-2xl font-bold text-gray-900 mb-6 tracking-tight">{t('tariff.balanceHistory')}</h2>

      <div className="overflow-hidden bg-white rounded-2xl border border-gray-200 shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm whitespace-nowrap">
            <thead className="bg-gray-50/80 border-b border-gray-200">
              <tr>
                <th scope="col" className="pl-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">#</th>
                <th scope="col" className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">{t('tariff.date')}</th>
                <th scope="col" className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">{t('tariff.amount')}</th>
                <th scope="col" className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">{t('tariff.via')}</th>
                <th scope="col" className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">{t('tariff.note')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {logs && logs.length > 0 ? (
                logs.filter(item => item.log_type === 'top_up').map((item, index) => (
                  <tr
                    key={item?.id}
                    className="group hover:bg-violet-50/40 transition-all duration-300"
                  >
                    <td className="pl-6 py-4 font-medium text-gray-400 group-hover:text-violet-600 transition-colors">
                      {(index + 1).toString().padStart(2, '0')}
                    </td>
                    <td className="px-6 py-4 text-gray-600 font-medium">
                      {new Date(item?.created_at).toLocaleDateString('uz-UZ', {
                        day: 'numeric',
                        month: 'numeric',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </td>
                    <td className="px-6 py-4">
                      <span className="font-bold text-gray-900 group-hover:text-violet-700 transition-colors">
                        {Number(item?.amount).toLocaleString()} UZS
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <span className="font-bold text-gray-900 group-hover:text-violet-700 transition-colors">
                        {item?.created_by}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <span className="font-bold text-gray-900 group-hover:text-violet-700 transition-colors">
                        {item?.note}
                      </span>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={4} className="px-6 py-14 text-center">
                    <div className="flex flex-col items-center justify-center space-y-3">
                      <div className="w-12 h-12 bg-gray-50 rounded-full flex items-center justify-center">
                        {/* Bo'sh holat uchun hujjat ikonkasi */}
                        <svg className="w-6 h-6 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"></path>
                        </svg>
                      </div>
                      <p className="text-gray-500 font-medium text-sm">{t('tariff.noBalanceHistory')}</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// E-code AI darajalari (kodi "ai_assistant" bilan boshlanadi): alohida bo'limda
const isAiPkg = (code) => String(code || '').startsWith('ai_assistant');

// mode: 'modules' — qo'shimcha modullar, 'ai' — E-code AI paketlari. onTopUp(summa, provayder) — balansni to'ldirish oynasi
function PaketlarTab({ billing, refreshBilling, setToast, mode = 'modules', onTopUp }) {
  const { t } = useLang();
  const [packages, setPackages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedMonths, setSelectedMonths] = useState({});
  const [subscribing, setSubscribing] = useState(null);
  const [aiStatus, setAiStatus] = useState(null);

  useEffect(() => {
    api.get('/ai/assistant/status', { _suppressToast: true }).then((r) => setAiStatus(r.data)).catch(() => {});
  }, []);

  const loadPackages = async () => {
    try {
      setLoading(true);
      const res = await api.get('/billing/my-company/packages');
      setPackages(res.data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPackages();
  }, []);

  const handleSubscribe = async (pkg) => {
    const months = selectedMonths[pkg.code] || 1;
    const price = (pkg.price_per_month || 0) * months;
    const balance = billing?.balance || 0;

    if (balance < price) {
      setToast({ msg: `Balans yetarli emas. Kerak: ${fmtMoney(price)} so'm, Balans: ${fmtMoney(balance)} so'm`, ok: false });
      if (onTopUp) onTopUp(price - balance);   // yetmagan summa bilan to'ldirish oynasi
      return;
    }

    if (!window.confirm(`'${pkg.name}' paketini ${months} oyga (${fmtMoney(price)} so'm) faollashtirasizmi?`)) {
      return;
    }

    setSubscribing(pkg.code);
    try {
      const res = await api.post('/billing/my-company/packages/subscribe', {
        package_code: pkg.code,
        months: months
      });
      setToast({ msg: res.data.message || "Paket muvaffaqiyatli faollashtirildi", ok: true });
      loadPackages();
      if (refreshBilling) refreshBilling();
    } catch (e) {
      setToast({ msg: e.response?.data?.detail || "Xatolik yuz berdi", ok: false });
    } finally {
      setSubscribing(null);
    }
  };

  const getPackageIcon = (code) => {
    if (code === 'manufacturing') return Factory;
    if (code === 'distribution') return Truck;
    if (code === 'pharmacy') return Pill;
    if (isAiPkg(code)) return MessageSquare;
    return Zap;
  };

  const aiPkgs = packages.filter((p) => isAiPkg(p.code));
  const otherPkgs = packages.filter((p) => !isAiPkg(p.code));
  const renderCard = (pkg) => {
            const Icon = getPackageIcon(pkg.code);
            const months = selectedMonths[pkg.code] || 1;
            const totalPrice = (pkg.price_per_month || 0) * months;
            const isActive = pkg.is_active_package;

            return (
              <div key={pkg.code} className={`rounded-3xl p-6 border-2 flex flex-col justify-between transition-all bg-white shadow-sm ${
                isActive ? 'border-emerald-300 ring-2 ring-emerald-500/20' : 'border-slate-200 hover:border-blue-300'
              }`}>
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600">
                      <Icon className="w-6 h-6" />
                    </div>
                    {isActive ? (
                      <span className={`px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1 ${
                        pkg.days_left <= 3
                          ? 'bg-amber-100 text-amber-800 animate-pulse'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}>
                        {pkg.days_left <= 3
                          ? <AlertTriangle className="w-3.5 h-3.5" />
                          : <Check className="w-3.5 h-3.5" />}
                        {pkg.days_left <= 3
                          ? `${pkg.days_left} kun qoldi!`
                          : `Faol (${pkg.days_left} kun)`}
                      </span>
                    ) : (
                      <span className="px-3 py-1 bg-slate-100 text-slate-600 rounded-full text-xs font-semibold">
                        Nofaol
                      </span>
                    )}
                  </div>

                  <h3 className="text-lg font-bold text-slate-900 mb-1">{pkg.name}</h3>
                  <p className="text-xs text-slate-500 mb-4 min-h-[36px]">{pkg.description}</p>

                  <div className="bg-slate-50 rounded-2xl p-4 border border-slate-100 mb-5">
                    <div className="text-xs text-slate-500 font-medium">Oylik obuna narxi:</div>
                    <div className="text-2xl font-black text-slate-900 mt-0.5">
                      {fmtMoney(pkg.price_per_month)} <span className="text-sm font-semibold text-slate-500">so'm / oy</span>
                    </div>
                    {isAiPkg(pkg.code) && (
                      <div className="text-[13px] text-blue-700 font-bold mt-1">
                        {pkg.ai_monthly_limit ? `${fmtMoney(pkg.ai_monthly_limit)} ta so'rov / oy` : "Cheklanmagan so'rov"}
                      </div>
                    )}
                    {pkg.bhm_percent && (
                      <div className="text-[11px] text-blue-600 font-semibold mt-0.5">
                        BHMning {pkg.bhm_percent}% i
                      </div>
                    )}
                  </div>

                  {isAiPkg(pkg.code) && (
                    <ul className="mb-4 space-y-1 text-xs text-slate-600">
                      <li>Kim uchun: <b className="text-slate-900">faqat rahbar (egasi, direktor)</b></li>
                      <li>Nakladnoy rasmidan kirim: <b className="text-slate-900">{pkg.ai_allow_vision === false ? "yo'q" : 'bor'}</b></li>
                      <li>Tasdiqli amallar: <b className="text-slate-900">{pkg.ai_allow_actions === false ? "yo'q" : 'bor'}</b></li>
                    </ul>
                  )}
                  {/* Oylar tanlash */}
                  <div className="mb-4">
                    <label className="text-xs font-bold text-slate-600 block mb-1.5">Muddati:</label>
                    <div className="grid grid-cols-4 gap-1.5 bg-slate-100 p-1 rounded-xl">
                      {[1, 3, 6, 12].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setSelectedMonths(prev => ({ ...prev, [pkg.code]: m }))}
                          className={`py-1.5 text-xs font-bold rounded-lg transition-all ${
                            months === m ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {m} oy
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-600 mb-3 px-1">
                    <span>Jami to'lov:</span>
                    <span className="font-bold text-slate-900 text-sm">{fmtMoney(totalPrice)} so'm</span>
                  </div>

                  <button
                    type="button"
                    disabled={subscribing === pkg.code}
                    onClick={() => handleSubscribe(pkg)}
                    className={`w-full py-3 rounded-xl font-bold text-sm transition-all shadow-sm ${
                      isActive
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-blue-600 hover:bg-blue-700 text-white'
                    } disabled:opacity-50`}
                  >
                    {subscribing === pkg.code ? 'Bajarilmoqda...' : isActive ? "Muddatni uzaytirish" : "Faollashtirish"}
                  </button>
                </div>
              </div>
            );
  };

  const isAi = mode === 'ai';
  const list = isAi ? aiPkgs : otherPkgs;
  const balance = billing?.balance || 0;

  return (
    <div className="max-w-7xl mx-auto px-2 sm:px-4 py-8">
      <div className="mb-6">
        {isAi ? (
          <>
            <h1 className="text-3xl font-black text-slate-900 tracking-tight leading-tight">E-code AI paketlari</h1>
            <p className="text-sm text-slate-500 mt-1">
              Sun'iy intellekt yordamchisi: savdo, qoldiq, qarz va foyda bo'yicha savollarga javob beradi, nakladnoy rasmidan
              kirim tayyorlaydi. Faqat korxona rahbari (egasi, direktor) uchun. Narx oylik so'rovlar soniga qarab. Bir vaqtda bitta AI paketi faol bo'ladi.
            </p>
            {aiStatus?.trial?.active && (
              <div className="mt-3 inline-block rounded-xl bg-blue-50 border border-blue-200 px-3.5 py-2 text-[13px] text-blue-900">
                Hozir bepul sinov: {new Date(aiStatus.trial.ends_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} gacha,
                kuniga {aiStatus.trial.daily_limit} ta so'rov.
              </div>
            )}
          </>
        ) : (
          <>
            <h1 className="text-3xl font-black text-slate-900 tracking-tight leading-tight">Qo'shimcha pullik paketlar</h1>
            <p className="text-sm text-slate-500 mt-1">
              Istalgan tarifingizga kerakli modullarni alohida ulab oling. Narxlar BHM (bazaviy hisoblash miqdori) asosida hisoblanadi.
            </p>
          </>
        )}
      </div>

      {loading ? (
        <div className="flex items-center justify-center h-48">
          <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : list.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
          {isAi ? "E-code AI paketlari hozircha sotuvda yo'q." : "Korxonangiz uchun qo'shimcha pullik paketlar hozircha yo'q. Kerakli imkoniyatlar tarifingizga kiradi."}
        </div>
      ) : (
        <div className={isAi ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4' : 'grid grid-cols-1 md:grid-cols-3 gap-6'}>
          {list.map(renderCard)}
        </div>
      )}

      {/* Hisobni to'ldirish: paketlar korxona balansidan olinadi */}
      {onTopUp && (
        <div className="mt-8 bg-white border border-slate-200 rounded-2xl p-5 flex flex-col md:flex-row md:items-center gap-4">
          <div className="flex-1">
            <div className="text-lg font-bold text-slate-900">Hisobni to'ldirish</div>
            <div className="text-sm text-slate-500 mt-0.5">
              Paketlar korxona balansidan to'lanadi. Hozirgi balans: <b className="text-slate-900">{fmtMoney(balance)} so'm</b>
            </div>
          </div>
          <div className="flex gap-3 flex-wrap">
            <button type="button" onClick={() => onTopUp(0, 'payme')}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border-2 border-slate-200 hover:border-emerald-400 bg-white font-bold text-sm text-slate-800">
              <img src={paymeOfficialImg} alt="Payme" className="h-6 w-auto object-contain rounded-xs" />
              Payme orqali
            </button>
            <button type="button" onClick={() => onTopUp(0, 'uzum')}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border-2 border-slate-200 hover:border-purple-400 bg-white font-bold text-sm text-slate-800">
              <span className="w-6 h-6 rounded-md bg-[#7000FF] text-white text-[11px] font-black flex items-center justify-center">U</span>
              Uzum orqali
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Tariflar() {
  const { user } = useAuth();
  const { t } = useLang();
  // Tarif sotib olish faqat korxona egasi/direktor/super admin uchun (backend ham tekshiradi)
  const canBuy = ['admin', 'director', 'super_admin'].includes(user?.role);
  const [tariffs, setTariffs] = useState([]);
  const [billing, setBilling] = useState(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [trialLoading, setTrialLoading] = useState(false);
  const [toast, setToast] = useState(null);
  const [logs, setLogs] = useState([]);
  const [usage, setUsage] = useState(null);   // T3.9: ishlatilgan / limit
  const [topUpModalOpen, setTopUpModalOpen] = useState(false);
  const [topUpAmount, setTopUpAmount] = useState(100000);
  const [selectedProvider, setSelectedProvider] = useState('uzum');
  const tf = (key, fallback) => { const v = t(key); return v === key ? fallback : v; };
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const [tabs, setTabs] = useState(
    tabParam === 'paketlar' || tabParam === 'packages' ? 'paketlar' :
    tabParam === 'ai' ? 'ai' :
    tabParam === 'billing' ? 'billing' :
    tabParam === 'subscription' ? 'subscription' : 'tariflar'
  );

  useEffect(() => {
    if (tabParam === 'paketlar' || tabParam === 'packages') {
      setTabs('paketlar');
    } else if (tabParam === 'ai') {
      setTabs('ai');
    } else if (tabParam === 'tariflar') {
      setTabs('tariflar');
    }
  }, [tabParam]);

  const switchTab = (tabName) => {
    setTabs(tabName);
    setSearchParams({ tab: tabName });
  };

  // Balansni to'ldirish oynasi: summa (yetmagan qism, 1000 ga yaxlitlab) va provayder oldindan tanlanadi
  const openTopUp = (amount, provider) => {
    if (amount > 0) setTopUpAmount(Math.max(1000, Math.ceil(amount / 1000) * 1000));
    if (provider) setSelectedProvider(provider);
    setTopUpModalOpen(true);
  };

  // API dan keladigan sozlamalar
  const [settings, setSettings] = useState({
    card_number: '— — — —',
    card_owner: '...',
    tg_username: '@JavokhirUbaydullayev',
    phone: '...',
    phone_raw: '',
  });

  useEffect(() => {
    const fetchData = async () => {
      try {
        // R9.1: korxona turiga mos tariflar (restoran va do'kon tariflari aralashmaydi)
        const feat = await api.get('/companies/me/features').catch(() => null);
        const businessType = feat?.data?.business_type || 'retail';
        const [t, s, l] = await Promise.all([
          api.get('/billing/tariffs', { params: { business_type: businessType } }).catch(err => {
            console.error("Failed to load tariffs:", err);
            return { data: [] };
          }),
          api.get('/billing/settings').catch(err => {
            console.error("Failed to load billing settings:", err);
            return { data: null };
          }),
          api.get(`/billing/companies/${user.company_id}/logs`).catch(err => {
            console.error("Failed to load logs:", err);
            return { data: [] };
          }),
        ]);
        if (t?.data) setTariffs(t.data);
        if (s?.data) setSettings(prev => ({ ...prev, ...s.data }));
        if (l?.data) setLogs(l.data);
        try {
          const b = await api.get('/billing/my-company');
          setBilling(b.data);
        } catch (e) {
          console.error("Failed to load my-company billing:", e);
        }
        try {
          const u = await api.get('/billing/my-company/usage');
          setUsage(u.data);
        } catch (e) {
          console.error("Failed to load my-company usage:", e);
        }
      } catch (e) {
        console.error("Global fetchData error:", e);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [user]);

  const handlePayme = async (directTariff = null, customMonths = 1, customAmount = null) => {
    if (!canBuy) return;
    setTrialLoading(true);
    try {
      let amount = customAmount != null ? Math.round(customAmount) : null;
      if (amount == null && directTariff) {
        const payMonths = customMonths || 1;
        amount = Math.round((directTariff.price_per_month || 0) * payMonths);
      }
      if (!amount || amount <= 0) return;

      const res = await api.post('/payme/checkout-url', { amount });

      // Popup oynani markazda ochish
      const w = 600, h = 700;
      const left = Math.round(window.innerWidth / 2 - w / 2);
      const top = Math.round(window.innerHeight / 2 - h / 2);
      const popup = window.open(
        res.data.checkout_url,
        'payme_checkout',
        `width=${w},height=${h},top=${top},left=${left}`
      );

      const initialBal = billing?.balance || 0;
      const timer = setInterval(async () => {
        try {
          const b = await api.get('/billing/my-company');
          if (b?.data && b.data.balance !== initialBal) {
            setBilling(b.data);
            clearInterval(timer);
            setToast({ msg: t('tariff.balanceUpdated') || "Balans muvaffaqiyatli to'ldirildi!", ok: true });
          }
          if (popup && popup.closed) {
            clearInterval(timer);
          }
        } catch { /* ignore */ }
      }, 2000);
      setTimeout(() => clearInterval(timer), 180000);
    } catch (e) {
      setToast({ msg: e.response?.data?.detail || t('auth.errGeneral'), ok: false });
    } finally {
      setTrialLoading(false);
      setTimeout(() => setToast(null), 4000);
    }
  };

  const handleUzum = async (directTariff = null, customMonths = 1, customAmount = null) => {
    if (!canBuy) return;
    setTrialLoading(true);
    try {
      let amount = customAmount != null ? Math.round(customAmount) : null;
      if (amount == null && directTariff) {
        const payMonths = customMonths || 1;
        amount = Math.round((directTariff.price_per_month || 0) * payMonths);
      }
      if (!amount || amount <= 0) {
        setToast({ msg: "To'lov summasi noto'g'ri", ok: false });
        return;
      }

      let checkoutUrl = '';
      try {
        const res = await api.post('/uzum/checkout-url', { amount });
        checkoutUrl = res.data?.checkout_url;
      } catch {
        const orgCode = billing?.org_code || user?.company_code || user?.company?.org_code || user?.company_id || '';
        const amountTiyin = amount * 100;
        checkoutUrl = `https://uzumbank.uz/open-service?serviceId=498659320&order_id=${encodeURIComponent(orgCode)}&amount=${amountTiyin}`;
      }

      if (checkoutUrl) {
        const w = 600, h = 700;
        const left = Math.round(window.innerWidth / 2 - w / 2);
        const top = Math.round(window.innerHeight / 2 - h / 2);
        const popup = window.open(
          checkoutUrl,
          'uzum_checkout',
          `width=${w},height=${h},top=${top},left=${left}`
        );

        setToast({ msg: "Uzum Bank to'lov oynasi ochildi. To'lov tasdiqlangach balans yangilanadi.", ok: true });

        const initialBal = billing?.balance || 0;
        const timer = setInterval(async () => {
          try {
            const b = await api.get('/billing/my-company');
            if (b?.data && b.data.balance !== initialBal) {
              setBilling(b.data);
              clearInterval(timer);
              setToast({ msg: t('tariff.balanceUpdated') || "Balans muvaffaqiyatli to'ldirildi!", ok: true });
            }
            if (popup && popup.closed) {
              clearInterval(timer);
            }
          } catch { /* ignore */ }
        }, 2000);
        setTimeout(() => clearInterval(timer), 180000);
      }
    } catch (e) {
      setToast({ msg: e.response?.data?.detail || t('auth.errGeneral'), ok: false });
    } finally {
      setTrialLoading(false);
      setTimeout(() => setToast(null), 4000);
    }
  };

  const copyCard = () => {
    navigator.clipboard.writeText((settings.card_number || '').replace(/\s/g, '')).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleBuyTariff = async (tariff, customMonths = 1, customPrice = null) => {
    if (!canBuy) return;
    setTrialLoading(true);
    try {
      // 1. Fetch latest company billing to ensure balance is up-to-date
      const bRes = await api.get('/billing/my-company');
      const latestBilling = bRes.data;
      setBilling(latestBilling);

      const balance = latestBilling.balance || 0;
      const months = customMonths || 1;
      const price = customPrice != null ? customPrice : ((tariff.price_per_month || 0) * months);

      // 2. Perform balance checks
      if (latestBilling.subscription_active && !latestBilling.is_trial && latestBilling.tariff_id !== tariff.id) {
        setToast({ msg: t('tariff.alreadyActiveTariff'), ok: false });
        return;
      }
      if (balance <= 0) {
        setToast({ msg: t('tariff.noBalance'), ok: false });
        return;
      }
      if (balance < price) {
        setToast({ msg: t('tariff.insufficientBalance'), ok: false });
        return;
      }

      // 3. Prompt for confirmation
      const confirmed = window.confirm(
        t('tariff.confirmActivate', { name: `${tariff.name} (${months} ${t('superAdmin.month') || 'oy'})`, amount: fmtMoney(price) })
      );
      if (!confirmed) return;

      // 4. Activate subscription (T3.9: joriy foydalanish yangi tarifdan oshsa 409 over_limit -> tasdiq)
      const subscribe = (confirmOverLimit) => api.post('/billing/my-company/subscribe', {
        tariff_id: tariff.id,
        months: months,
        confirm_over_limit: confirmOverLimit,
      }, { _suppressToast: true });
      let res;
      try {
        res = await subscribe(false);
      } catch (err) {
        const d = err.response?.data?.detail;
        if (err.response?.status === 409 && d && d.code === 'over_limit') {
          const names = {
            branches: tf('tariffs.usage.branches', 'Filiallar'),
            warehouses: tf('tariffs.usage.warehouses', 'Omborlar'),
            users: tf('tariffs.usage.users', 'Xodimlar'),
            products: tf('tariffs.usage.products', 'Tovarlar'),
            agents: tf('tariffs.usage.agents', 'Agentlar'),
            couriers: tf('tariffs.usage.couriers', 'Kuryerlar'),
          };
          const items = (d.items || []).map(i => `${names[i.resource] || i.resource}: ${i.used}/${i.limit}`).join(', ');
          const msg = t('tariffs.overLimitConfirm', { items });
          const ok = window.confirm(msg === 'tariffs.overLimitConfirm'
            ? `Joriy foydalanish yangi tarifdan oshadi: ${items}. Mavjud yozuvlar o'chirilmaydi, lekin yangisini qo'shib bo'lmaydi. Davom etasizmi?`
            : msg);
          if (!ok) return;
          res = await subscribe(true);
        } else {
          throw err;
        }
      }
      setToast({ msg: res.data.message || t('tariff.subscriptionActivated'), ok: true });

      // Refresh billing info
      const updatedBilling = await api.get('/billing/my-company');
      setBilling(updatedBilling.data);
      api.get('/billing/my-company/usage').then(u => setUsage(u.data)).catch(() => {});
    } catch (e) {
      setToast({ msg: e.response?.data?.detail || t('auth.errGeneral'), ok: false });
    } finally {
      setTrialLoading(false);
      setTimeout(() => setToast(null), 4000);
    }
  };


  const activateTrial = async () => {
    if (!canBuy) return;
    setTrialLoading(true);
    try {
      const res = await api.post('/billing/activate-my-trial');
      setToast({ msg: res.data.message || t('common.success'), ok: true });
      // billing holatini yangilaymiz
      const b = await api.get('/billing/my-company');
      setBilling(b.data);
    } catch (e) {
      setToast({ msg: e.response?.data?.detail || t('common.error'), ok: false });
    } finally {
      setTrialLoading(false);
      setTimeout(() => setToast(null), 4000);
    }
  };


  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-10 h-10 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const priceColor = (price) => {
    if (!price) return 'text-emerald-600';
    if (price <= 150000) return 'text-blue-600';
    if (price <= 300000) return 'text-blue-600';
    return 'text-blue-600';
  };

  const bgAccent = (price) => {
    if (!price) return 'from-emerald-50 to-blue-50 border-emerald-200';
    if (price <= 150000) return 'from-blue-50 to-sky-50 border-blue-200';
    if (price <= 300000) return 'from-blue-50 to-violet-50 border-blue-200';
    return 'from-blue-50 to-pink-50 border-blue-200';
  };

  const btnColor = (price) => {
    if (price <= 150000) return 'bg-blue-600 hover:bg-blue-700 shadow-blue-200';
    if (price <= 300000) return 'bg-blue-600 hover:bg-blue-700 shadow-blue-200';
    return 'bg-blue-600 hover:bg-blue-700 shadow-blue-200';
  };

  // isCurrent: tarif ham mos, ham obuna FAOL bo'lishi kerak
  const isCurrent = (tariff) => billing?.tariff_id == tariff.id && billing?.subscription_active;
  const hasActiveSub = billing?.subscription_active && !billing?.is_trial;

  const hasBhm = tariffs.some(tr => tr.bhm_percent != null && tr.price_per_month > 0);

  return (
    <div className="max-w-7xl mx-auto">
      {/* ── Tabs Bar ── */}
      <div className="flex flex-wrap items-center gap-2 p-1.5 bg-slate-100/90 rounded-2xl border border-slate-200/80 mb-6 w-full sm:w-auto shadow-inner">
        <button
          onClick={() => switchTab('tariflar')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl font-bold text-sm transition-all cursor-pointer ${
            tabs === 'tariflar'
              ? 'bg-white text-blue-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
          }`}
        >
          <Crown className="w-4 h-4" />
          <span>{t('nav.tariffs') || 'Tariflar'}</span>
        </button>

        <button
          onClick={() => switchTab('paketlar')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl font-bold text-sm transition-all cursor-pointer relative ${
            tabs === 'paketlar'
              ? 'bg-white text-blue-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
          }`}
        >
          <Package className="w-4 h-4" />
          <span>Pullik paketlar</span>
        </button>

        <button
          onClick={() => switchTab('ai')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl font-bold text-sm transition-all cursor-pointer relative ${
            tabs === 'ai'
              ? 'bg-white text-blue-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          <span>AI paketlar</span>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-600 text-white tracking-wide">
            YANGI
          </span>
        </button>

        <button
          onClick={() => switchTab('subscription')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl font-bold text-sm transition-all cursor-pointer ${
            tabs === 'subscription'
              ? 'bg-white text-blue-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
          }`}
        >
          <span>{t('tariff.subscriptionHistory') || 'Obuna tarixi'}</span>
        </button>

        <button
          onClick={() => switchTab('billing')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl font-bold text-sm transition-all cursor-pointer ${
            tabs === 'billing'
              ? 'bg-white text-blue-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
          }`}
        >
          <Wallet className="w-4 h-4" />
          <span>{t('tariff.balanceHistory') || 'Balans tarixi'}</span>
        </button>
      </div>

      {
        tabs === 'tariflar' && (
          <TariflarTab
            hasBhm={hasBhm}
            billing={billing}
            settings={settings}
            tariffs={tariffs}
            bgAccent={bgAccent}
            btnColor={btnColor}
            priceColor={priceColor}
            handleBuyTariff={handleBuyTariff}
            handlePayme={handlePayme}
            handleUzum={handleUzum}
            handleOpenTopUp={() => setTopUpModalOpen(true)}
            trialLoading={trialLoading}
            isCurrent={isCurrent}
            hasActiveSub={hasActiveSub}
            canBuy={canBuy}
            usage={usage}
            onSwitchToPackages={() => switchTab('paketlar')}
          />
        )
      }
      {
        (tabs === 'paketlar' || tabs === 'ai') && (
          <PaketlarTab
            key={tabs}
            mode={tabs === 'ai' ? 'ai' : 'modules'}
            billing={billing}
            refreshBilling={async () => { const b = await api.get('/billing/my-company'); setBilling(b.data); }}
            setToast={setToast}
            onTopUp={canBuy ? openTopUp : undefined}
          />
        )
      }
      {
        tabs === 'subscription' && <SubscriptionHistoryTab logs={logs} />
      }
      {
        tabs === 'billing' && <BillingHistoryTab logs={logs} />
      }

      {/* ── Balansni to'ldirish Modali (Payme & Uzum) ── */}
      {topUpModalOpen && (
        <div className="fixed inset-0 z-[300] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-100 relative">
            <button
              onClick={() => setTopUpModalOpen(false)}
              className="absolute top-5 right-5 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center cursor-pointer transition-colors"
            >
              <X size={18} />
            </button>

            <div className="flex items-center gap-3 mb-5">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-500 text-white flex items-center justify-center shadow-md shadow-emerald-500/20">
                <Wallet size={22} />
              </div>
              <div>
                <h3 className="text-lg font-black text-slate-900 tracking-tight">Balansni to'ldirish</h3>
                <p className="text-xs text-slate-500">
                  Joriy balans: <span className="font-extrabold text-emerald-600">{fmtMoney(billing?.balance || 0)} so'm</span>
                </p>
              </div>
            </div>

            {/* Summa kiritish */}
            <div className="space-y-2 mb-5">
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider">
                To'ldirish summasi (so'm)
              </label>
              <div className="relative">
                <input
                  type="number"
                  min="1000"
                  step="1000"
                  value={topUpAmount}
                  onChange={(e) => setTopUpAmount(Number(e.target.value))}
                  placeholder="Summani kiriting..."
                  className="w-full py-3.5 pl-4 pr-16 bg-slate-50 border border-slate-200 focus:border-blue-500 focus:bg-white rounded-2xl font-black text-lg text-slate-900 transition-all outline-hidden"
                />
                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                  SO'M
                </span>
              </div>

              {/* Tezkor summalar */}
              <div className="flex flex-wrap gap-2 pt-1">
                {[50000, 100000, 200000, 500000, 1000000].map(amt => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setTopUpAmount(amt)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      topUpAmount === amt
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                    }`}
                  >
                    +{fmtMoney(amt)}
                  </button>
                ))}
              </div>
            </div>

            {/* To'lov usulini tanlash */}
            <div className="space-y-2 mb-6">
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider">
                To'lov tizimini tanlang
              </label>
              <div className="grid grid-cols-2 gap-3">
                {/* Uzum Bank */}
                <button
                  type="button"
                  onClick={() => setSelectedProvider('uzum')}
                  className={`p-3.5 rounded-2xl border-2 flex flex-col items-center justify-center gap-2 cursor-pointer transition-all ${
                    selectedProvider === 'uzum'
                      ? 'border-[#7000FF] bg-purple-50/60 shadow-md shadow-purple-500/10 ring-2 ring-purple-500/20'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <img src={uzumOfficialImg} alt="Uzum" className="h-6 w-auto object-contain" />
                  <span className="text-xs font-bold text-slate-700">Uzum Bank</span>
                </button>

                {/* Payme */}
                <button
                  type="button"
                  onClick={() => setSelectedProvider('payme')}
                  className={`p-3.5 rounded-2xl border-2 flex flex-col items-center justify-center gap-2 cursor-pointer transition-all ${
                    selectedProvider === 'payme'
                      ? 'border-[#00CCCC] bg-cyan-50/60 shadow-md shadow-cyan-500/10 ring-2 ring-cyan-500/20'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <img src={paymeOfficialImg} alt="Payme" className="h-6 w-auto object-contain rounded-xs" />
                  <span className="text-xs font-bold text-slate-700">Payme</span>
                </button>
              </div>
            </div>

            {/* Tasdiqlash tugmasi */}
            <button
              type="button"
              disabled={trialLoading || !topUpAmount || topUpAmount < 1000}
              onClick={() => {
                setTopUpModalOpen(false);
                if (selectedProvider === 'uzum') {
                  handleUzum(null, 1, topUpAmount);
                } else {
                  handlePayme(null, 1, topUpAmount);
                }
              }}
              className={`w-full py-3.5 px-4 rounded-2xl font-black text-sm text-white shadow-lg transition-all active:scale-[0.99] cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50 ${
                selectedProvider === 'uzum'
                  ? 'bg-gradient-to-r from-[#7000FF] to-[#8B24FF] shadow-purple-600/25 hover:from-[#6200E0] hover:to-[#781FE0]'
                  : 'bg-gradient-to-r from-emerald-600 to-teal-600 shadow-emerald-600/25 hover:from-emerald-700 hover:to-teal-700'
              }`}
            >
              <span>{fmtMoney(topUpAmount)} so'm to'lash</span>
              <span className="text-base">→</span>
            </button>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className={`fixed bottom-4 right-4 px-6 py-3 rounded-xl shadow-lg text-white font-bold transition-all z-[400] ${toast.ok ? 'bg-emerald-600' : 'bg-red-600'}`}>
          {toast.msg}
        </div>
      )}
    </div>
  );
}