import TelegramCampaignStudio from '../../components/TelegramCampaignStudio';
import useCompanyFeatures from '../../hooks/useCompanyFeatures';

export default function TgMarketing() {
  const features = useCompanyFeatures();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Telegram Reklama</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Sozlamalar → Telegram bo'limi bilan bog'langan tezkor reklama studiyasi
        </p>
      </div>
      <TelegramCampaignStudio ordersEnabled={features?.tg_orders_enabled !== false} />
    </div>
  );
}
