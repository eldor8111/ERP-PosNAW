import { useEffect, useId, useMemo, useState } from 'react';

function DetailedSnowflake({ size = 18, color = '#7EB6FA', glow = false }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      style={glow ? { filter: 'drop-shadow(0 0 5px rgba(255,255,255,0.95))' } : undefined}
    >
      <g stroke={color} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        <line x1="14" y1="2" x2="14" y2="26" />
        <line x1="3.6" y1="8" x2="24.4" y2="20" />
        <line x1="24.4" y1="8" x2="3.6" y2="20" />
        <polyline points="11 4.8 14 7.8 17 4.8" />
        <polyline points="11 23.2 14 20.2 17 23.2" />
        <polyline points="5.2 11.4 8.8 10.4 7.9 6.8" />
        <polyline points="20.1 21.2 19.2 17.6 22.8 16.6" />
        <polyline points="20.1 6.8 19.2 10.4 22.8 11.4" />
        <polyline points="5.2 16.6 8.8 17.6 7.9 21.2" />
        <polygon points="14,11 16.6,12.5 16.6,15.5 14,17 11.4,15.5 11.4,12.5" fill="rgba(255,255,255,0.7)" strokeWidth="1.05" />
      </g>
    </svg>
  );
}

/**
 * 3 qatlamli chuqurlik effekti (bokeh + kristall qor parchalari) bilan tabiiy ko'p qor yog'ishi.
 */
export function WinterSnowOverlay({ count = 64, subtle = false, className = '' }) {
  const flakes = useMemo(() => {
    return Array.from({ length: count }, (_, i) => {
      const left = ((i * 23 + (i % 9) * 13 + 3) % 97) + 1.5;
      const layer = i % 3; // 0 = orqa bokeh, 1 = o'rta kristall, 2 = old mayin parcha
      const dur = layer === 0 ? 15 + (i % 6) : layer === 1 ? 10.5 + (i % 6) : 8 + (i % 5);
      const delay = -((i * 1.45) % 16);
      const drift = (i % 2 === 0 ? 1 : -1) * (18 + ((i * 7) % 36));
      const isCrystal = subtle ? (i % 3 !== 0) : (i % 4 === 1 || i % 7 === 0);
      const size = isCrystal
        ? (layer === 2 ? 19 + (i % 9) : 12 + (i % 7))
        : (layer === 0 ? 5 + (i % 4) : layer === 1 ? 7 + (i % 5) : 9 + (i % 6));
      const baseOpacity = subtle ? 0.42 + ((i % 4) * 0.1) : 0.52 + ((i % 4) * 0.13);
      const blurPx = layer === 0 ? 1.5 : layer === 2 && !isCrystal ? 0.6 : 0;
      return { i, left, layer, dur, delay, drift, isCrystal, size, baseOpacity, blurPx };
    });
  }, [count, subtle]);

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 overflow-hidden select-none z-20 ${className}`}
    >
      {flakes.map((f) => (
        <div
          key={f.i}
          className="winter-flake absolute -top-10"
          style={{
            left: `${f.left}%`,
            '--flake-dur': `${f.dur}s`,
            '--flake-delay': `${f.delay}s`,
            '--flake-drift': `${f.drift}px`,
            '--flake-opacity': f.baseOpacity,
            filter: f.blurPx ? `blur(${f.blurPx}px)` : undefined,
          }}
        >
          {f.isCrystal ? (
            <DetailedSnowflake
              size={f.size}
              color={subtle ? (f.i % 2 === 0 ? '#60A5FA' : '#7DD3FC') : (f.i % 2 === 0 ? '#6BA8FA' : '#9CC9FF')}
              glow={f.layer === 2}
            />
          ) : (
            <span
              className="block rounded-full"
              style={{
                width: f.size,
                height: f.size,
                background: subtle
                  ? 'radial-gradient(circle at 35% 35%, #FFFFFF 0%, rgba(186,230,253,0.92) 58%, rgba(96,165,250,0.22) 100%)'
                  : 'radial-gradient(circle at 35% 35%, #FFFFFF 0%, rgba(235,245,255,0.95) 55%, rgba(191,219,254,0.18) 100%)',
                boxShadow: subtle ? '0 0 8px rgba(147,197,253,0.75)' : '0 0 10px rgba(255,255,255,0.9)',
              }}
            />
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Yuqori chetda mayin miltillovchi archa chiroqlari (shampan-oltin, muz-ko'k, marvarid-oq, yumshoq zumrad).
 */
export function FairyLightsGarland({ compact = false, className = '' }) {
  const uid = useId().replace(/:/g, '');
  const palette = [
    { core: '#FEF08A', glow: '#F59E0B' }, // warm champagne gold
    { core: '#E0F2FE', glow: '#38BDF8' }, // ice crystal blue
    { core: '#FFFFFF', glow: '#93C5FD' }, // pearl frost
    { core: '#A7F3D0', glow: '#10B981' }, // subtle pine emerald
  ];

  const count = compact ? 18 : 22;
  const width = 1440;
  const bulbs = useMemo(() => {
    return Array.from({ length: count }, (_, idx) => {
      const step = width / (count + 1);
      const x = Math.round(step * (idx + 1));
      // Yumshoq girlyanda to'lqini y koordinatasi
      const segment = (idx % 4) / 4;
      const sag = Math.sin(segment * Math.PI) * (compact ? 11 : 18);
      const y = (compact ? 6 : 10) + sag;
      const c = palette[idx % palette.length];
      const dur = 2.8 + (idx % 5) * 0.55;
      const delay = (idx % 6) * 0.45;
      return { idx, x, y, ...c, dur, delay };
    });
  }, [count, compact]);

  // Girlyanda ipi path
  const wirePath = useMemo(() => {
    const sw = width / 5;
    const baseY = compact ? 4 : 6;
    const dip = compact ? 16 : 26;
    return [0, 1, 2, 3, 4].map((i) => {
      const x1 = i * sw;
      const xm = x1 + sw / 2;
      const x2 = (i + 1) * sw;
      return i === 0
        ? `M ${x1} ${baseY} Q ${xm} ${baseY + dip} ${x2} ${baseY}`
        : `Q ${xm} ${baseY + dip} ${x2} ${baseY}`;
    }).join(' ');
  }, [compact]);

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none fixed top-0 inset-x-0 z-30 overflow-hidden select-none ${className}`}
    >
      <svg
        viewBox={`0 0 1440 ${compact ? 30 : 44}`}
        preserveAspectRatio="none"
        className={`w-full ${compact ? 'h-5 opacity-75' : 'h-8 sm:h-10 opacity-90'}`}
      >
        <defs>
          <filter id={`fairy-blur-${uid}`} x="-200%" y="-200%" width="500%" height="500%">
            <feGaussianBlur stdDeviation={compact ? '2.5' : '3.8'} />
          </filter>
        </defs>
        <path
          d={wirePath}
          fill="none"
          stroke="rgba(148, 163, 184, 0.32)"
          strokeWidth="1"
        />
        {bulbs.map((b) => (
          <g
            key={b.idx}
            className="fairy-bulb"
            style={{
              '--twinkle-dur': `${b.dur}s`,
              '--twinkle-delay': `${b.delay}s`,
            }}
          >
            <circle
              cx={b.x}
              cy={b.y}
              r={compact ? 6.5 : 9.5}
              fill={b.glow}
              opacity="0.32"
              filter={`url(#fairy-blur-${uid})`}
            />
            <circle
              cx={b.x}
              cy={b.y}
              r={compact ? 2.1 : 2.9}
              fill={b.core}
            />
            <circle
              cx={b.x - 0.6}
              cy={b.y - 0.7}
              r={compact ? 0.7 : 1}
              fill="#FFFFFF"
              opacity="0.95"
            />
          </g>
        ))}
      </svg>
    </div>
  );
}

/**
 * Karta tepasidagi realistik 3D soyali qor uyumi va mayda muzchalar.
 */
export function SnowCapBanner({ className = '' }) {
  const uid = useId().replace(/:/g, '');
  const gradId = `snow-cap-grad-${uid}`;
  const rimId = `snow-cap-rim-${uid}`;
  const shadowId = `snow-cap-shadow-${uid}`;

  return (
    <div aria-hidden="true" className={`pointer-events-none absolute -top-4 inset-x-1 z-20 overflow-visible ${className}`}>
      <svg viewBox="0 0 440 48" preserveAspectRatio="none" className="w-full h-9">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="60%" stopColor="#F4F8FF" />
            <stop offset="100%" stopColor="#DBEAFE" />
          </linearGradient>
          <linearGradient id={rimId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="rgba(191,219,254,0.6)" />
            <stop offset="50%" stopColor="rgba(255,255,255,0.98)" />
            <stop offset="100%" stopColor="rgba(147,197,253,0.7)" />
          </linearGradient>
          <filter id={shadowId} x="-5%" y="-10%" width="110%" height="145%">
            <feDropShadow dx="0" dy="3" stdDeviation="2.8" floodColor="#60A5FA" floodOpacity="0.22" />
          </filter>
        </defs>
        <g filter={`url(#${shadowId})`}>
          <path
            d="M 10 22 C 28 7, 74 10, 110 15 C 146 20, 178 3, 232 9 C 284 14, 326 5, 374 13 C 402 18, 422 9, 434 21 C 436 27, 428 32, 412 29 C 398 27, 394 40, 389 40 C 384 40, 383 28, 366 27 C 330 24, 304 34, 266 27 C 242 23, 236 37, 231 37 C 226 37, 224 25, 198 26 C 154 28, 126 36, 88 28 C 66 24, 58 38, 53 38 C 48 38, 46 26, 26 28 C 12 29, 6 26, 10 22 Z"
            fill={`url(#${gradId})`}
            stroke={`url(#${rimId})`}
            strokeWidth="1.1"
            strokeLinejoin="round"
          />
          <path
            d="M 24 18 C 68 10, 118 17, 176 11 C 232 6, 294 14, 356 11 C 386 10, 410 14, 424 19"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="2.2"
            strokeLinecap="round"
            opacity="0.92"
          />
        </g>
      </svg>
    </div>
  );
}

/**
 * Sahifa pastidagi 3 qatlamli yumshoq qishki qor tepaliklari.
 */
export function SnowHillsFooter({ className = '' }) {
  const uid = useId().replace(/:/g, '');
  const backGrad = `hill-back-${uid}`;
  const midGrad = `hill-mid-${uid}`;
  const frontGrad = `hill-front-${uid}`;

  return (
    <div aria-hidden="true" className={`pointer-events-none fixed bottom-0 inset-x-0 z-0 overflow-hidden leading-none ${className}`}>
      <svg viewBox="0 0 1440 150" preserveAspectRatio="none" className="w-full h-24 sm:h-32">
        <defs>
          <linearGradient id={backGrad} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#DDEAFF" stopOpacity="0.58" />
            <stop offset="100%" stopColor="#F5F9FF" stopOpacity="0.92" />
          </linearGradient>
          <linearGradient id={midGrad} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#F1F7FF" />
            <stop offset="55%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#E9F2FF" />
          </linearGradient>
          <linearGradient id={frontGrad} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#F6FAFF" />
          </linearGradient>
        </defs>
        <path
          d="M0,56 C220,16 520,104 820,62 C1090,24 1270,88 1440,48 L1440,150 L0,150 Z"
          fill={`url(#${backGrad})`}
        />
        <path
          d="M0,92 C280,126 560,44 920,86 C1160,114 1320,64 1440,86 L1440,150 L0,150 Z"
          fill={`url(#${midGrad})`}
        />
        <path
          d="M0,118 C360,84 680,136 1060,102 C1250,86 1360,116 1440,108 L1440,150 L0,150 Z"
          fill={`url(#${frontGrad})`}
        />
      </svg>
    </div>
  );
}

/**
 * Premium Muz-Shisha (Frosted Glass) yon menyu ikonka kapsulasi va tepasida mayin qirov effekti.
 */
export function SnowyNavIcon({ children, active = false }) {
  return (
    <span
      className={`relative inline-flex items-center justify-center w-8 h-8 rounded-xl overflow-hidden transition-all ${
        active
          ? 'bg-white/20 text-white shadow-[inset_0_1px_1px_rgba(255,255,255,0.45)] ring-1 ring-white/30'
          : 'bg-gradient-to-br from-slate-50 via-blue-50/75 to-sky-100/65 text-slate-600 group-hover:text-blue-600 group-hover:from-blue-50 group-hover:to-indigo-50 border border-slate-200/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]'
      }`}
    >
      {/* Tepasida mayin qirov (frost shimmer) */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute top-0 inset-x-0 h-[5px] ${
          active
            ? 'bg-gradient-to-b from-white/55 to-transparent'
            : 'bg-gradient-to-b from-white via-white/80 to-transparent'
        }`}
      />
      <span className="relative z-10 inline-flex items-center justify-center [&>svg]:w-[17px] [&>svg]:h-[17px] [&>svg]:stroke-[2.1]">
        {children}
      </span>
    </span>
  );
}

/**
 * Chap menyu bo'limlari tepasida yumshoq mayin qor uyumi chizig'i (hover/active da ham chiroyli ko'rinadi).
 */
export function SidebarItemSnowTrim({ active = false }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 220 14"
      preserveAspectRatio="none"
      className={`pointer-events-none absolute -top-[4px] left-2 right-2 w-[calc(100%-16px)] h-[10px] transition-opacity duration-200 ${
        active ? 'opacity-95' : 'opacity-70 group-hover:opacity-95'
      }`}
    >
      <defs>
        <linearGradient id="sb-snow-trim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="70%" stopColor="#F0F7FF" />
          <stop offset="100%" stopColor="#DBEAFE" />
        </linearGradient>
      </defs>
      <path
        d="M 4 7 C 18 1.5, 42 3, 66 5.5 C 94 8, 124 1, 156 4.5 C 180 7, 202 2, 216 6.8 C 217 9, 210 10.2, 194 9.2 C 170 7.8, 148 11, 120 9 C 92 7, 68 10.8, 40 9 C 20 7.8, 6 10, 4 7 Z"
        fill="url(#sb-snow-trim)"
        stroke={active ? 'rgba(255,255,255,0.85)' : 'rgba(147,197,253,0.45)'}
        strokeWidth="0.7"
      />
    </svg>
  );
}

/**
 * Vektor archa daraxti va yulduzcha (topbarda emoji o'rniga premium bezak).
 */
export function FestivePineIcon({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M12 2.5L13.1 4.6L15.4 4.9L13.7 6.5L14.1 8.8L12 7.7L9.9 8.8L10.3 6.5L8.6 4.9L10.9 4.6L12 2.5Z" fill="#F59E0B" />
      <path d="M12 6.5L16.8 12.2H14.5L18.2 16.8H15.6L19 20.5H5L8.4 16.8H5.8L9.5 12.2H7.2L12 6.5Z" fill="url(#pineGrad)" />
      <defs>
        <linearGradient id="pineGrad" x1="12" y1="6.5" x2="12" y2="20.5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#10B981" />
          <stop offset="100%" stopColor="#047857" />
        </linearGradient>
      </defs>
      <circle cx="10.2" cy="14" r="0.9" fill="#FEF08A" />
      <circle cx="14.2" cy="17.6" r="0.9" fill="#BAE6FD" />
    </svg>
  );
}

/**
 * Vektor ob-havo ikonkalari (topbarda emoji o'rniga).
 */
export function WeatherVectorIcon({ code, className = 'w-4 h-4' }) {
  const c = Number(code ?? -1);
  if (c === 0) {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle cx="12" cy="12" r="4.5" fill="#F59E0B" />
        <g stroke="#F59E0B" strokeWidth="1.8" strokeLinecap="round">
          <line x1="12" y1="2.5" x2="12" y2="4.5" />
          <line x1="12" y1="19.5" x2="12" y2="21.5" />
          <line x1="2.5" y1="12" x2="4.5" y2="12" />
          <line x1="19.5" y1="12" x2="21.5" y2="12" />
          <line x1="5.3" y1="5.3" x2="6.7" y2="6.7" />
          <line x1="17.3" y1="17.3" x2="18.7" y2="18.7" />
          <line x1="18.7" y1="5.3" x2="17.3" y2="6.7" />
          <line x1="6.7" y1="17.3" x2="5.3" y2="18.7" />
        </g>
      </svg>
    );
  }
  if (c >= 71 && c <= 86) {
    return <DetailedSnowflake size={16} color="#3B82F6" />;
  }
  if (c >= 51 && c <= 67) {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path d="M7 15h10a3.5 3.5 0 0 0 .5-6.96A5 5 0 0 0 7.7 7.2 3.8 3.8 0 0 0 7 15z" fill="#CBD5E1" />
        <line x1="9" y1="17.5" x2="8" y2="20.5" stroke="#3B82F6" strokeWidth="1.7" strokeLinecap="round" />
        <line x1="14" y1="17.5" x2="13" y2="20.5" stroke="#3B82F6" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="9.5" cy="9" r="3.2" fill="#FBBF24" />
      <path d="M7.5 18h10a3.5 3.5 0 0 0 .4-6.98A4.8 4.8 0 0 0 8.6 10.4 3.5 3.5 0 0 0 7.5 18z" fill="#94A3B8" fillOpacity="0.4" stroke="#64748B" strokeWidth="1.3" />
    </svg>
  );
}

/**
 * Sana asosida dinamik Yangi yil tabrigi:
 * - Dekabrda: "Kirib kelayotgan Yangi yil muborak!"
 * - 1-yanvardan (masalan 2027-yilda): "Yangi 2027 yil muborak!"
 */
export function getNewYearGreeting(lang = 'uz', now = new Date()) {
  const year = now.getFullYear();
  if (now.getMonth() === 11) {
    if (lang === 'ru') return 'С наступающим Новым годом!';
    if (lang === 'en') return 'Happy Upcoming New Year!';
    return 'Kirib kelayotgan Yangi yil muborak!';
  }
  if (lang === 'ru') return `С Новым ${year} годом!`;
  if (lang === 'en') return `Happy New Year ${year}!`;
  return `Yangi ${year} yil muborak!`;
}

export function NewYearGreetingText({ lang = 'uz' }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60 * 1000);
    return () => clearInterval(id);
  }, []);
  return <>{getNewYearGreeting(lang, now)}</>;
}
