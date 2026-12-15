import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { ROLE_GROUPS } from '../constants/roles';

/**
 * Yangi buyurtma (bot / Telegram do'kon / marketplace) bildirishnomasi: har 20 soniyada
 * GET /orders/new-feed?since_id=<oxirgi ko'rilgan>. Yangi buyurtma tushsa: ovoz (WebAudio, fayl kerak emas),
 * ekranda xabar ("Ko'rish" — Mijozlar CRM > Buyurtmalar), brauzer bildirishnomasi (ruxsat berilgan bo'lsa,
 * boshqa oynada ishlayotganda ham) va `ecode:orders-new` hodisasi (Buyurtmalar ro'yxati o'zi yangilanadi).
 * Oxirgi ko'rilgan id localStorage da: sahifa yangilanganda eski buyurtmalar uchun ovoz chiqmaydi,
 * bir nechta oynada esa bitta buyurtma uchun bir marta chalinadi.
 * `onPending(n)` — kutilayotgan buyurtmalar soni (menyu belgisi uchun).
 */
const POLL_MS = 20000;
const OPEN_PATH = '/admin/customers?tab=buyurtmalar';

let audioCtx = null;
const NOTIFY_ASKED_KEY = 'ecode_notify_asked';

function unlockAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { /* ovozsiz brauzer */ }
}

// Uch pog'onali signal, ikki marta (jami ~1.6 s)
function playOrderSound() {
  unlockAudio();
  if (!audioCtx) return;
  const t0 = audioCtx.currentTime + 0.02;
  [0, 0.8].forEach((rep) => {
    [[0, 880], [0.2, 1100], [0.4, 1320]].forEach(([d, freq]) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'sine';
      o.frequency.value = freq;
      const s = t0 + rep + d;
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(0.4, s + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.18);
      o.connect(g).connect(audioCtx.destination);
      o.start(s);
      o.stop(s + 0.2);
    });
  });
}

const fmtSum = (v) => String(Math.round(Number(v) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

export default function NewOrderAlerts({ onPending }) {
  const { user } = useAuth();
  const { t } = useLang();
  const navigate = useNavigate();
  const tr = (k, fb) => { const s = t(k); return s === k ? fb : s; };
  const trRef = useRef(tr);
  const onPendingRef = useRef(onPending);
  useEffect(() => { trRef.current = tr; onPendingRef.current = onPending; });

  const enabled = !!user?.company_id && ROLE_GROUPS.SALES.includes(user?.role);
  const storeKey = `ecode_orders_last_id_${user?.company_id || 0}`;

  // Brauzer ovozni va bildirishnomani faqat foydalanuvchi harakatidan keyin ruxsat etadi: birinchi bosishda yoqiladi.
  // Ruxsat so'rovi faqat sichqoncha bosilganda va bir marta: har tugma bosilganda so'ralsa, Chrome oynasi chiqib
  // Ctrl+C / Ctrl+V tugmasini o'ziga oladi (nusxalab bo'lmay qolardi)
  useEffect(() => {
    if (!enabled) return undefined;
    const onKey = () => unlockAudio();
    const onPointer = () => {
      unlockAudio();
      try {
        if (!sessionStorage.getItem(NOTIFY_ASKED_KEY) && 'Notification' in window && Notification.permission === 'default') {
          sessionStorage.setItem(NOTIFY_ASKED_KEY, '1');
          Notification.requestPermission();
        }
      } catch { /* eski brauzer */ }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    let stopped = false;

    const announce = (list) => {
      const tr2 = trRef.current;
      playOrderSound();
      const first = list[list.length - 1];
      const kind = first.delivery_type === 'delivery' ? tr2('order.alertDelivery', 'Yetkazib berish') : tr2('order.alertPickup', 'Olib ketish');
      const title = list.length > 1
        ? `${tr2('order.alertNewMany', 'Yangi buyurtmalar')}: ${list.length}`
        : `${tr2('order.alertNew', 'Yangi buyurtma')} #${first.id}`;
      const body = [
        first.customer_name || first.contact_phone || '',
        `${first.items_count} ${tr2('order.alertItems', 'ta mahsulot')}, ${fmtSum(first.total)} ${tr2('common.sum', "so'm")}`,
        kind + (first.delivery_address ? `: ${first.delivery_address}` : ''),
        first.branch_name || '',
      ].filter(Boolean).join('\n');

      toast((tt) => (
        <div className="flex items-start gap-3">
          <div className="min-w-0">
            <div className="font-bold text-slate-900">{title}</div>
            <div className="text-xs text-slate-600 whitespace-pre-line mt-0.5">{body}</div>
          </div>
          <button
            type="button"
            onClick={() => { toast.dismiss(tt.id); navigate(OPEN_PATH); }}
            className="shrink-0 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
          >
            {tr2('order.alertOpen', "Ko'rish")}
          </button>
        </div>
      ), { id: `order-${first.id}`, duration: 20000 });

      try {
        if ('Notification' in window && Notification.permission === 'granted') {
          const n = new Notification(title, { body, tag: `ecode-order-${first.id}` });
          n.onclick = () => { window.focus(); navigate(OPEN_PATH); n.close(); };
        }
      } catch { /* bildirishnoma qo'llanmaydi */ }
      window.dispatchEvent(new CustomEvent('ecode:orders-new', { detail: list }));
    };

    const poll = async () => {
      const stored = Number(localStorage.getItem(storeKey)) || 0;
      try {
        const { data } = await api.get('/orders/new-feed', {
          params: { since_id: stored }, _silent: true, _suppressToast: true, _noCache: true,
        });
        if (stopped || !data) return;
        onPendingRef.current?.(Number(data.pending) || 0);
        const lastId = Number(data.last_id) || 0;
        // Boshqa oyna shu orada ko'rsatib ulgurgan bo'lsa qayta chalinmaydi
        const now = Number(localStorage.getItem(storeKey)) || 0;
        if (lastId > now) localStorage.setItem(storeKey, String(lastId));
        if (stored && now === stored && Array.isArray(data.new) && data.new.length) announce(data.new);
      } catch { /* tarmoq xatosi: keyingi safar */ }
    };

    poll();
    const id = setInterval(poll, POLL_MS);
    return () => { stopped = true; clearInterval(id); };
  }, [enabled, storeKey, navigate]);

  return null;
}
