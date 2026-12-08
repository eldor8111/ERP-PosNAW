import { RefreshCw, RotateCcw } from 'lucide-react';

const fmt = (v) => Number(v || 0).toLocaleString('uz-UZ', { maximumFractionDigits: 2 });

export default function UzumDiscrepancyTab({
  discrepancy,
  discrepancyLoading,
  busyAction,
  onRefresh,
  onRestockReturn,
}) {
  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-900">Yo&apos;qolgan, Brak va Kamomad Sverkasi</h3>
          <p className="text-xs text-slate-500">
            Uzum omboridagi brak, yo&apos;qolgan, fotostudiyadagi tovarlar, FBO/FBS kamomadlar va kechikkan buyurtmalar nazorati
          </p>
        </div>
        <button
          disabled={discrepancyLoading}
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${discrepancyLoading ? 'animate-spin' : ''}`} />
          Sverkani yangilash
        </button>
      </div>

      {discrepancy && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">Brak / Yo&apos;qolgan / Studiya</div>
              <div className="text-xl font-bold text-red-600 mt-1">
                {discrepancy.summary.defected_qty + discrepancy.summary.missing_qty + discrepancy.summary.photostudio_qty} dona
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Brak: {discrepancy.summary.defected_qty} • Yo&apos;q: {discrepancy.summary.missing_qty} • Studiya: {discrepancy.summary.photostudio_qty}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">FBO / FBS Kamomad</div>
              <div className="text-xl font-bold text-amber-600 mt-1">
                {discrepancy.summary.fbo_shortage_qty} dona / {discrepancy.summary.fbs_shortage_invoices} akt
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Yuborilgan va qabul o&apos;rtasidagi farq</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">Pullik saqlash / Blok</div>
              <div className="text-xl font-bold text-slate-900 mt-1">
                {fmt(discrepancy.summary.paid_storage_total)} so&apos;m
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Bloklangan SKU: {discrepancy.summary.blocked_skus} ta
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">Kirim qilinmagan vozvrat / Kechikish</div>
              <div className="text-xl font-bold text-indigo-700 mt-1">
                {discrepancy.summary.unrestocked_returns} / {discrepancy.summary.overdue_orders}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Omborga qaytmagan vozvrat va muddati o&apos;tgan</div>
            </div>
          </div>

          {/* SKU muammolari */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">SKU bo&apos;yicha muammoli qoldiqlar</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="py-2 pr-3">Tovar / SKU</th>
                    <th className="py-2 px-3 text-right">Faol</th>
                    <th className="py-2 px-3 text-right">Brak</th>
                    <th className="py-2 px-3 text-right">Yo&apos;qolgan</th>
                    <th className="py-2 px-3 text-right">Fotostudiya</th>
                    <th className="py-2 px-3 text-right">Pullik saqlash</th>
                    <th className="py-2 pl-3">Blok / Izoh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(discrepancy.sku_anomalies || []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-4 text-center text-slate-400">
                        Muammoli SKU topilmadi. Avval katalogni sinxronlang.
                      </td>
                    </tr>
                  ) : (
                    discrepancy.sku_anomalies.map((a) => (
                      <tr key={a.id}>
                        <td className="py-2 pr-3">
                          <div className="font-medium text-slate-900">{a.title}</div>
                          <div className="text-slate-400">SKU {a.uzum_sku_id} • {a.barcode || '—'}</div>
                        </td>
                        <td className="py-2 px-3 text-right">{a.qty_active}</td>
                        <td className="py-2 px-3 text-right font-bold text-amber-700">{a.qty_defected}</td>
                        <td className="py-2 px-3 text-right font-bold text-red-600">{a.qty_missing}</td>
                        <td className="py-2 px-3 text-right text-indigo-700">{a.qty_photostudio}</td>
                        <td className="py-2 px-3 text-right">{a.paid_storage_amount > 0 ? `${fmt(a.paid_storage_amount)} so'm` : '—'}</td>
                        <td className="py-2 pl-3">
                          {a.blocked ? (
                            <span className="px-2 py-0.5 rounded bg-red-100 text-red-700">
                              {a.blocking_reason || 'Bloklangan'}
                            </span>
                          ) : a.pstorage ? (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800">Pullik saqlashda</span>
                          ) : '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* FBO va FBS kamomadlari */}
          {(discrepancy.fbo_shortages?.length > 0 || discrepancy.fbs_shortages?.length > 0) && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">FBO / FBS Nakladnoy kamomadlari</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b border-slate-200">
                      <th className="py-2 pr-3">Tur / Nakladnoy</th>
                      <th className="py-2 px-3">Tovar / Holat</th>
                      <th className="py-2 px-3 text-right">Yuborilgan</th>
                      <th className="py-2 px-3 text-right">Qabul qilingan</th>
                      <th className="py-2 pl-3 text-right">Kamomad</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {discrepancy.fbo_shortages.map((f, idx) => (
                      <tr key={`fbo-${idx}`}>
                        <td className="py-2 pr-3 font-medium">FBO #{f.invoice_number}</td>
                        <td className="py-2 px-3">{f.title} ({f.barcode || f.sku_id})</td>
                        <td className="py-2 px-3 text-right">{f.sent_amount}</td>
                        <td className="py-2 px-3 text-right">{f.accepted_amount}</td>
                        <td className="py-2 pl-3 text-right font-bold text-red-600">-{f.shortage_qty} dona</td>
                      </tr>
                    ))}
                    {discrepancy.fbs_shortages.map((f, idx) => (
                      <tr key={`fbs-${idx}`}>
                        <td className="py-2 pr-3 font-medium">FBS #{f.invoice_number}</td>
                        <td className="py-2 px-3">Status: {f.status}</td>
                        <td className="py-2 px-3 text-right">{f.orders_count}</td>
                        <td className="py-2 px-3 text-right">{f.orders_accepted_count}</td>
                        <td className="py-2 pl-3 text-right font-bold text-red-600">-{f.shortage_orders} ta</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Omborga qaytmagan vozvratlar */}
          {(discrepancy.pending_returns || []).length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">Omborga qayta kirim qilinmagan vozvratlar</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b border-slate-200">
                      <th className="py-2 pr-3">Vozvrat #</th>
                      <th className="py-2 px-3">Do&apos;kon</th>
                      <th className="py-2 px-3">Holat</th>
                      <th className="py-2 px-3 text-right">Soni</th>
                      <th className="py-2 pl-3 text-right">Amal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {discrepancy.pending_returns.map((pr) => (
                      <tr key={pr.id}>
                        <td className="py-2 pr-3 font-medium">#{pr.uzum_return_id}</td>
                        <td className="py-2 px-3">{pr.shop_id}</td>
                        <td className="py-2 px-3">{pr.status}</td>
                        <td className="py-2 px-3 text-right">{pr.total_amount} dona</td>
                        <td className="py-2 pl-3 text-right">
                          <button
                            disabled={busyAction === `restock-${pr.id}`}
                            onClick={() => onRestockReturn(pr.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700"
                          >
                            <RotateCcw className="w-3 h-3" /> Omborga qayta kirim
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Muddati o'tgan buyurtmalar */}
          {(discrepancy.overdue_orders || []).length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">Topshirish muddati o&apos;tib ketgan buyurtmalar</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b border-slate-200">
                      <th className="py-2 pr-3">Buyurtma #</th>
                      <th className="py-2 px-3">Sxema / Do&apos;kon</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3">Muddat</th>
                      <th className="py-2 pl-3 text-right">Summa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {discrepancy.overdue_orders.map((oo) => (
                      <tr key={oo.id}>
                        <td className="py-2 pr-3 font-medium">#{oo.uzum_order_id}</td>
                        <td className="py-2 px-3">{oo.scheme} • {oo.shop_id}</td>
                        <td className="py-2 px-3 text-red-600 font-medium">{oo.status}</td>
                        <td className="py-2 px-3">{(oo.deliver_until || '').slice(0, 16)}</td>
                        <td className="py-2 pl-3 text-right font-medium">{fmt(oo.total_price)} so&apos;m</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
