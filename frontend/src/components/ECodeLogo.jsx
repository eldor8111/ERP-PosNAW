import React from 'react';

/**
 * E-code Logo Component with continuous rhythmic wave animation on the 3 U-bars,
 * soft frosted winter snow caps and bold premium typography.
 */

const BLUE_LIGHT = '#60a5fa';
const BLUE_DARK = '#2563eb';
const DARK_TEXT = '#0f172a';

const LogoWaveStyle = () => (
  <style>{`
    @keyframes logoWave {
      0%, 100% {
        transform: translateY(0px);
      }
      50% {
        transform: translateY(-4px);
      }
    }
    .animate-logo-bar1 {
      animation: logoWave 1.6s ease-in-out infinite;
      animation-delay: 0ms;
    }
    .animate-logo-bar2 {
      animation: logoWave 1.6s ease-in-out infinite;
      animation-delay: 250ms;
    }
    .animate-logo-bar3 {
      animation: logoWave 1.6s ease-in-out infinite;
      animation-delay: 500ms;
    }
  `}</style>
);

function shouldShowSnowCaps(festive) {
  if (festive === false) return false;
  if (festive === true) return true;
  try {
    if (localStorage.getItem('ecode_winter_fx') === 'off') return false;
  } catch {
    // ignore
  }
  return true;
}

function LogoSvg({ size, light = false, festive }) {
  const showSnow = shouldShowSnowCaps(festive);
  const leftStroke = light ? 'white' : DARK_TEXT;
  const rightStroke = light ? BLUE_LIGHT : BLUE_DARK;

  return (
    <svg width={size} height={size} viewBox="0 0 60 60" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ flexShrink: 0, overflow: 'visible' }}>
      <defs>
        <linearGradient id="logo-snow-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="65%" stopColor="#F1F7FF" />
          <stop offset="100%" stopColor="#DBEAFE" />
        </linearGradient>
        <filter id="logo-snow-shadow" x="-25%" y="-25%" width="150%" height="165%">
          <feDropShadow dx="0" dy="1.2" stdDeviation="1.1" floodColor="#3B82F6" floodOpacity="0.22" />
        </filter>
      </defs>
      {/* Shape 1: Left U */}
      <g className="animate-logo-bar1">
        <path d="M 13 12 L 13 38 A 4 4 0 0 0 21 38 L 21 12" stroke={leftStroke} strokeWidth="5.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        {showSnow && (
          <path
            d="M 9.5 11.4 C 9.5 8 12.2 6.2 14.8 7.3 C 16 6 18.6 6 19.6 7.6 C 21.8 7 24.5 8.5 24.5 11.4 C 24.5 12.8 22.8 13.3 20.6 12.6 C 18.6 13.7 15.8 13.7 13.6 12.6 C 11.4 13.4 9.5 12.9 9.5 11.4 Z"
            fill="url(#logo-snow-grad)"
            stroke="rgba(147,197,253,0.75)"
            strokeWidth="0.9"
            strokeLinejoin="round"
            filter="url(#logo-snow-shadow)"
          />
        )}
      </g>

      {/* Shape 2: Middle U */}
      <g className="animate-logo-bar2">
        <path d="M 26 20 L 26 46 A 4 4 0 0 0 34 46 L 34 20" stroke={rightStroke} strokeWidth="5.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        {showSnow && (
          <path
            d="M 22.5 19.4 C 22.5 16 25.2 14.2 27.8 15.3 C 29 14 31.6 14 32.6 15.6 C 34.8 15 37.5 16.5 37.5 19.4 C 37.5 20.8 35.8 21.3 33.6 20.6 C 31.6 21.7 28.8 21.7 26.6 20.6 C 24.4 21.4 22.5 20.9 22.5 19.4 Z"
            fill="url(#logo-snow-grad)"
            stroke="rgba(147,197,253,0.75)"
            strokeWidth="0.9"
            strokeLinejoin="round"
            filter="url(#logo-snow-shadow)"
          />
        )}
      </g>

      {/* Shape 3: Right U */}
      <g className="animate-logo-bar3">
        <path d="M 39 12 L 39 38 A 4 4 0 0 0 47 38 L 47 12" stroke={rightStroke} strokeWidth="5.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        {showSnow && (
          <path
            d="M 35.5 11.4 C 35.5 8 38.2 6.2 40.8 7.3 C 42 6 44.6 6 45.6 7.6 C 47.8 7 50.5 8.5 50.5 11.4 C 50.5 12.8 48.8 13.3 46.6 12.6 C 44.6 13.7 41.8 13.7 39.6 12.6 C 37.4 13.4 35.5 12.9 35.5 11.4 Z"
            fill="url(#logo-snow-grad)"
            stroke="rgba(147,197,253,0.75)"
            strokeWidth="0.9"
            strokeLinejoin="round"
            filter="url(#logo-snow-shadow)"
          />
        )}
      </g>

      {/* Bayramona mayin yulduzcha */}
      {showSnow && (
        <path
          d="M 52 5 L 53.1 7.6 L 55.7 8.7 L 53.1 9.8 L 52 12.4 L 50.9 9.8 L 48.3 8.7 L 50.9 7.6 Z"
          fill="#FBBF24"
          opacity="0.9"
        />
      )}
    </svg>
  );
}

function BrandWordmark({ light = false, textClassName = '' }) {
  return (
    <span className={`inline-flex items-center gap-1.5 font-black tracking-tight leading-none font-sans ${textClassName || 'text-xl xl:text-[22px]'}`}>
      <span className={light ? 'text-white' : 'text-slate-900'}>E-Code</span>
      <span
        className={
          light
            ? 'px-1.5 py-0.5 rounded-md bg-white/15 text-sky-200 text-[0.72em] font-extrabold tracking-wider'
            : 'px-1.5 py-0.5 rounded-md bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-[0.68em] font-extrabold tracking-wider shadow-2xs'
        }
      >
        ERP
      </span>
    </span>
  );
}

export default function ECodeLogo({
  size = 48,
  showText = true,
  className = '',
  textClassName = '',
  festive,
}) {
  if (showText) {
    return (
      <div className={`flex items-center gap-2 ${className}`} style={{ width: 'fit-content' }}>
        <LogoWaveStyle />
        <LogoSvg size={size} light={false} festive={festive} />
        <BrandWordmark textClassName={textClassName} />
      </div>
    );
  }

  return (
    <div className={className} style={{ display: 'inline-flex' }}>
      <LogoWaveStyle />
      <LogoSvg size={size} light={false} festive={festive} />
    </div>
  );
}

export function ECodeIcon({ size = 32, className = '', festive }) {
  return (
    <div className={className} style={{ display: 'inline-flex' }}>
      <LogoWaveStyle />
      <LogoSvg size={size} light={false} festive={festive} />
    </div>
  );
}

export function ECodeLogoPrimary({ size = 48, className = '', textClassName = '', festive }) {
  return (
    <div className={`flex items-center gap-2 ${className}`} style={{ width: 'fit-content' }}>
      <LogoWaveStyle />
      <LogoSvg size={size} light={true} festive={festive} />
      <BrandWordmark light textClassName={textClassName} />
    </div>
  );
}

export function ECodeIconLight({ size = 48, className = '', festive }) {
  return (
    <div className={className} style={{ display: 'inline-flex' }}>
      <LogoWaveStyle />
      <LogoSvg size={size} light={true} festive={festive} />
    </div>
  );
}
