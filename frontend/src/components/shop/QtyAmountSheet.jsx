import { useState } from 'react'
import { X, Package } from 'lucide-react'

// kg / metr / litr tovar: mijoz miqdorni (0,5 kg) yoki summani (20 000 so'm) yozib buyurtma qiladi.
const fmt = (v) => Number(v || 0).toLocaleString('uz-UZ', { maximumFractionDigits: 3 })
const round3 = (v) => Math.round(v * 1000) / 1000
const parseNum = (s) => {
  const n = Number(String(s || '').replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}

const QTY_CHIPS = {
  kg: [0.25, 0.5, 1, 2], litr: [0.5, 1, 1.5, 2], metr: [0.5, 1, 2, 5],
}
const SUM_CHIPS = [10000, 20000, 50000, 100000]

function chipsFor(unit) {
  const u = String(unit || '').toLowerCase()
  if (['kg', 'кг', 'килограмм', 'g', 'gr', 'gramm', 'г'].includes(u)) return QTY_CHIPS.kg
  if (['l', 'litr', 'л', 'литр', 'ml', 'мл'].includes(u)) return QTY_CHIPS.litr
  return QTY_CHIPS.metr
}

export default function QtyAmountSheet({ product, initialQty = 0, maxQty = null, onSave, onClose }) {
  const price = Number(product.price || 0)
  const unit = product.unit || 'kg'
  const [mode, setMode] = useState('qty')            // 'qty' | 'sum'
  const [text, setText] = useState(initialQty > 0 ? String(initialQty).replace('.', ',') : '')

  const typed = parseNum(text)
  const qty = mode === 'qty' ? round3(typed) : (price > 0 ? round3(typed / price) : 0)
  const total = Math.round(price * qty)
  const tooMuch = maxQty != null && qty > maxQty
  const valid = qty > 0 && !tooMuch

  const switchMode = (m) => {
    if (m === mode) return
    // kiritilgan qiymat yangi rejimga o'giriladi: 0,4 kg <-> 20 000 so'm
    if (typed > 0) setText(m === 'sum' ? String(total) : String(qty).replace('.', ','))
    setMode(m)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative w-full bg-white rounded-t-3xl flex flex-col animate-[slideUp_0.25s_ease-out]">
        <div className="flex items-center gap-3 px-5 pt-5 pb-3 border-b border-slate-100">
          <div className="w-12 h-12 rounded-xl bg-slate-50 flex items-center justify-center shrink-0 overflow-hidden">
            {product.image_url ? <img src={product.image_url} alt="" className="w-full h-full object-cover" /> : <Package className="w-5 h-5 text-slate-300" />}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-slate-800 line-clamp-2">{product.name}</h2>
            <p className="text-xs text-slate-500">{fmt(price)} so'm / 1 {unit}</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-100 shrink-0">
            <X className="w-4 h-4 text-slate-500" />
          </button>
        </div>

        <div className="px-5 pt-4 pb-5 space-y-3">
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
            {[['qty', `Miqdor (${unit})`], ['sum', "Summa (so'm)"]].map(([m, label]) => (
              <button key={m} onClick={() => switchMode(m)}
                className={`py-2 rounded-lg text-xs font-semibold ${mode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 border border-slate-200 rounded-xl px-4 focus-within:border-blue-500">
            <input
              autoFocus inputMode="decimal" value={text}
              onChange={e => setText(e.target.value.replace(/[^\d.,\s]/g, ''))}
              placeholder={mode === 'qty' ? '0,5' : '20 000'}
              className="flex-1 py-3 text-xl font-bold text-slate-900 outline-none bg-transparent min-w-0"
            />
            <span className="text-sm font-semibold text-slate-400">{mode === 'qty' ? unit : "so'm"}</span>
          </div>

          <div className="flex gap-2 flex-wrap">
            {(mode === 'qty' ? chipsFor(unit) : SUM_CHIPS).map(v => (
              <button key={v} onClick={() => setText(String(v).replace('.', ','))}
                className="px-3 py-1.5 rounded-lg bg-slate-100 text-xs font-semibold text-slate-700 active:scale-95">
                {mode === 'qty' ? `${fmt(v)} ${unit}` : `${fmt(v)} so'm`}
              </button>
            ))}
          </div>

          <p className={`text-sm ${tooMuch ? 'text-red-500' : 'text-slate-600'}`}>
            {tooMuch
              ? `Qoldiqda ${fmt(maxQty)} ${unit} bor`
              : qty > 0 ? <>{fmt(qty)} {unit} = <b className="text-slate-900">{fmt(total)} so'm</b></> : 'Miqdor yoki summani yozing'}
          </p>

          <div className="flex gap-2">
            {initialQty > 0 && (
              <button onClick={() => onSave(0)} className="px-4 py-3 rounded-xl border border-slate-200 text-sm font-semibold text-red-500">
                O'chirish
              </button>
            )}
            <button disabled={!valid} onClick={() => onSave(qty)}
              className="flex-1 py-3 rounded-xl bg-blue-500 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-bold active:scale-[0.98]">
              {initialQty > 0 ? 'Saqlash' : "Savatga qo'shish"}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
