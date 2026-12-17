// Qarz toifasi belgisi: yashil (tez to'laydi), sariq (2-3 hafta), qizil (1 oydan ortiq to'lamaydi).
// Server `debt_risk` (green | yellow | red) va `debt_days` beradi; qarzsiz mijozda belgi chiqmaydi.
import { useLang } from '../context/LangContext';

export const DEBT_RISK_STYLE = {
  green: 'bg-emerald-50 text-emerald-700 border-emerald-300',
  yellow: 'bg-amber-50 text-amber-800 border-amber-400',
  red: 'bg-red-50 text-red-700 border-red-400',
};
export const DEBT_RISK_DOT = { green: 'bg-emerald-500', yellow: 'bg-amber-400', red: 'bg-red-600' };

export default function DebtRiskBadge({ risk, days, className = '' }) {
  const { t } = useLang();
  if (!risk || !DEBT_RISK_STYLE[risk]) return null;
  const n = Number(days) || 0;
  return (
    <span
      title={t('debtRisk.hint', { n })}
      data-testid="debt-risk-badge"
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-semibold w-fit ${DEBT_RISK_STYLE[risk]} ${className}`}
    >
      <span className={`inline-block size-2 rounded-full ${DEBT_RISK_DOT[risk]}`} />
      {t(`debtRisk.${risk}`)} · {t('debtRisk.days', { n })}
    </span>
  );
}
