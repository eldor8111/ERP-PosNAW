// E-code AI e'loni: umumiy bepul sinov davrida (server: AI_TRIAL_*) AI chatiga kira oladigan hamma xodimga
// sahifa tepasida chiqadi. "X" yoki "Sinab ko'rish" bosilgach shu sinov uchun boshqa ko'rinmaydi.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MessageSquare, X } from 'lucide-react';
import api from '../api/axios';
import { refreshCompanyFeatures } from '../hooks/useCompanyFeatures';
import { useLang } from '../context/LangContext';

const AI_ROLES = ['admin', 'director', 'manager', 'accountant', 'warehouse', 'cashier'];
const RECHECK_MS = 10 * 60 * 1000;   // sahifa ochiq qolsa: sinov boshlanganini 10 daqiqada sezadi

const T = {
  uz: {
    title: "Yangi bo'lim: E-code AI",
    text: (d, n) => `Savdo, qoldiq va qarzlar bo'yicha savol bering, nakladnoy rasmidan kirim tayyorlatib oling. ${d} gacha bepul: har bir xodimga kuniga ${n} ta so'rov.`,
    go: "Sinab ko'rish",
  },
  ru: {
    title: 'Новый раздел: E-code AI',
    text: (d, n) => `Спрашивайте о продажах, остатках и долгах, готовьте приход по фото накладной. Бесплатно до ${d}: каждому сотруднику ${n} запросов в день.`,
    go: 'Попробовать',
  },
  en: {
    title: 'New section: E-code AI',
    text: (d, n) => `Ask about sales, stock and debts, draft receiving from an invoice photo. Free until ${d}: ${n} requests per employee per day.`,
    go: 'Try it',
  },
};

const seenKey = (trial) => `ai_trial_banner_${trial?.starts_at || ''}`;

export default function AiTrialBanner({ user, features }) {
  const { lang } = useLang();
  const L = T[lang] || T.uz;
  const navigate = useNavigate();
  const [st, setSt] = useState(null);
  const [hidden, setHidden] = useState(false);
  const allowed = !!user?.company_id && AI_ROLES.includes(user?.role);

  useEffect(() => {
    if (!allowed) return undefined;
    const load = () => api.get('/ai/assistant/status', { _suppressToast: true, _silent: true })
      .then((r) => setSt(r.data)).catch(() => {});
    load();
    const id = setInterval(load, RECHECK_MS);
    return () => clearInterval(id);
  }, [allowed, user?.id]);

  const trial = st?.trial;
  // sinov boshlanganda menyudagi "E-code AI" ham chiqsin (features keshda eski bo'lishi mumkin)
  useEffect(() => {
    if (trial?.active && features && !features.ai_assistant) refreshCompanyFeatures();
  }, [trial?.active, features?.ai_assistant]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (!allowed || hidden || !trial?.active || !st?.can_chat) return null;
  try { if (localStorage.getItem(seenKey(trial))) return null; } catch { /* e'tiborsiz */ }

  const close = () => {
    try { localStorage.setItem(seenKey(trial), '1'); } catch { /* e'tiborsiz */ }
    setHidden(true);
  };
  const until = new Date(trial.ends_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  return (
    <div className="bg-blue-600 text-white px-4 py-2.5 flex items-center gap-3 shrink-0">
      <MessageSquare className="w-5 h-5 shrink-0" />
      <div className="flex-1 min-w-0 text-[13px] leading-snug">
        <span className="font-semibold mr-1.5">{L.title}.</span>
        <span className="opacity-95">{L.text(until, trial.daily_limit)}</span>
      </div>
      <button type="button" onClick={() => { close(); navigate('/admin/ai'); }}
        className="shrink-0 px-3 py-1.5 rounded-lg bg-white text-blue-700 text-[13px] font-semibold hover:bg-blue-50">{L.go}</button>
      <button type="button" onClick={close} aria-label="close" className="shrink-0 p-1 rounded-lg hover:bg-blue-500"><X className="w-4 h-4" /></button>
    </div>
  );
}
