import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import axios from 'axios'
import { Search, Plus, Minus, Loader2, UtensilsCrossed, BellRing, Receipt, ClipboardList, CheckCircle2 } from 'lucide-react'
import { Sheet, DishSheet } from './RestaurantShop'

// R8.3: stol QR menyusi (ochiq sahifa /m/:token). Mehmon menyuni ko'radi, sozlama yoqiq bo'lsa buyurtma beradi,
// ofitsiantni yoki hisobni chaqiradi, stolning chekini kuzatadi. Backend: app/routers/restaurant_qr.py.

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8010/api'
const fmt = (v) => Number(v || 0).toLocaleString('uz-UZ')

const TXT = {
  uz: {
    table: 'Stol', search: 'Taom qidirish', all: 'Hammasi', soldOut: 'Tugagan', empty: 'Taom topilmadi',
    callWaiter: 'Ofitsiantni chaqirish', askBill: 'Hisobni so\'rash', called: 'Chaqirildi', billAsked: 'Hisob so\'raldi',
    myCheck: 'Mening chekim', cart: 'Savat', items: 'ta', order: 'Buyurtma berish', sending: 'Yuborilmoqda...',
    comment: 'Izoh (ixtiyoriy)', subtotal: 'Taomlar', service: 'Xizmat haqi', total: 'Jami', sum: "so'm",
    sent: 'Buyurtma ofitsiantga yuborildi', menuOnly: 'Buyurtma uchun ofitsiantni chaqiring',
    noOrder: 'Hozircha buyurtma yo\'q', failed: 'Xatolik yuz berdi', notFound: 'Menyu topilmadi',
    serviceNote: 'Xizmat haqi {p}% hisobga qo\'shiladi',
    st_waiting: 'ofitsiant tasdig\'ini kutmoqda', st_cooking: 'tayyorlanmoqda', st_ready: 'tayyor', st_served: 'berildi',
    dish: { required: 'majburiy', optional: 'ixtiyoriy', upTo: 'tagacha', comment: 'Izoh (ixtiyoriy)',
      commentPh: 'Masalan: piyozsiz', pick: 'dan tanlang', toCart: 'Savatga', sum: "so'm" },
  },
  ru: {
    table: 'Стол', search: 'Поиск блюда', all: 'Все', soldOut: 'Нет в наличии', empty: 'Блюдо не найдено',
    callWaiter: 'Позвать официанта', askBill: 'Попросить счет', called: 'Официант вызван', billAsked: 'Счет запрошен',
    myCheck: 'Мой счет', cart: 'Корзина', items: 'шт', order: 'Заказать', sending: 'Отправка...',
    comment: 'Комментарий (необязательно)', subtotal: 'Блюда', service: 'Обслуживание', total: 'Итого', sum: 'сум',
    sent: 'Заказ отправлен официанту', menuOnly: 'Для заказа позовите официанта',
    noOrder: 'Заказов пока нет', failed: 'Произошла ошибка', notFound: 'Меню не найдено',
    serviceNote: 'К счету добавляется обслуживание {p}%',
    st_waiting: 'ждет подтверждения официанта', st_cooking: 'готовится', st_ready: 'готово', st_served: 'подано',
    dish: { required: 'обязательно', optional: 'необязательно', upTo: 'макс.', comment: 'Комментарий (необязательно)',
      commentPh: 'Например: без лука', pick: ': выберите', toCart: 'В корзину', sum: 'сум' },
  },
}

const langKey = 'qr_menu_lang'
const readLang = () => { try { return localStorage.getItem(langKey) === 'ru' ? 'ru' : 'uz' } catch { return 'uz' } }
const errText = (err, fb) => {
  const d = err?.response?.data?.detail
  return typeof d === 'string' ? d : d?.message || fb
}
const lineKey = (pid, mods, comment) => `${pid}|${[...(mods || [])].sort((a, b) => a - b).join(',')}|${comment || ''}`

export default function QrMenu() {
  const { token } = useParams()
  const [lang, setLang] = useState(readLang)
  const T = TXT[lang]
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [cat, setCat] = useState(null)
  const [q, setQ] = useState('')
  const [dish, setDish] = useState(null)
  const [cart, setCart] = useState([])
  const [showCart, setShowCart] = useState(false)
  const [showCheck, setShowCheck] = useState(false)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [orderError, setOrderError] = useState('')

  const load = useCallback(() => axios.get(`${API_URL}/public/qr/${token}`)
    .then(r => { setData(r.data); setError('') })
    .catch(err => setError(errText(err, TXT.uz.notFound))), [token])

  useEffect(() => { load(); const p = setInterval(load, 20000); return () => clearInterval(p) }, [load])
  useEffect(() => { try { localStorage.setItem(langKey, lang) } catch { /* ignore */ } }, [lang])
  useEffect(() => { if (!notice) return undefined; const h = setTimeout(() => setNotice(''), 4000); return () => clearTimeout(h) }, [notice])

  const menu = data?.menu
  const canOrder = !!data?.features?.order
  const groupsById = useMemo(() => Object.fromEntries((menu?.modifier_groups || []).map(g => [g.id, g])), [menu])
  const items = useMemo(() => {
    let list = menu?.items || []
    if (cat) list = list.filter(i => i.category_id === cat)
    if (q.trim()) { const s = q.trim().toLowerCase(); list = list.filter(i => i.name.toLowerCase().includes(s)) }
    return list
  }, [menu, cat, q])
  const subtotal = cart.reduce((s, l) => s + l.unit * l.qty, 0)
  const count = cart.reduce((s, l) => s + l.qty, 0)

  const addLine = (line) => {
    const key = lineKey(line.product_id, line.modifiers, line.comment)
    setCart(prev => {
      const ex = prev.find(l => l.key === key)
      if (ex) return prev.map(l => l.key === key ? { ...l, qty: Math.min(20, l.qty + line.qty) } : l)
      return [...prev, { ...line, key, qty: Math.min(20, line.qty) }]
    })
    setDish(null)
  }
  const pick = (it) => {
    if (!canOrder || !it.available) return
    const groups = (it.modifier_group_ids || []).map(id => groupsById[id]).filter(Boolean)
    if (groups.length) { setDish({ it, groups }); return }
    addLine({ product_id: it.id, modifiers: [], qty: 1, comment: '', unit: it.price, name: it.name, modNames: [] })
  }
  const setQty = (key, d) => setCart(prev => prev.flatMap(l => {
    if (l.key !== key) return [l]
    const n = l.qty + d
    return n <= 0 ? [] : [{ ...l, qty: Math.min(20, n) }]
  }))
  const qtyOf = (pid) => cart.filter(l => l.product_id === pid).reduce((s, l) => s + l.qty, 0)

  const submit = async () => {
    if (!cart.length || busy) return
    setBusy(true); setOrderError('')
    try {
      await axios.post(`${API_URL}/public/qr/${token}/order`, {
        items: cart.map(l => ({ product_id: l.product_id, quantity: l.qty, modifiers: l.modifiers, comment: l.comment || null })),
        comment: comment.trim() || null,
      })
      setCart([]); setComment(''); setShowCart(false); setNotice(T.sent)
      load()
    } catch (err) { setOrderError(errText(err, T.failed)) }
    setBusy(false)
  }
  const call = async (kind) => {
    try {
      await axios.post(`${API_URL}/public/qr/${token}/call`, { kind })
      setNotice(kind === 'bill' ? T.billAsked : T.called)
      load()
    } catch (err) { setNotice(errText(err, T.failed)) }
  }

  if (error && !data) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 px-6 text-center bg-white">
        <UtensilsCrossed className="w-12 h-12 text-slate-300" />
        <p className="text-sm text-slate-500">{error}</p>
      </div>
    )
  }
  if (!data) return <div className="min-h-screen flex items-center justify-center bg-white"><Loader2 className="w-8 h-8 text-blue-500 animate-spin" /></div>

  const pending = data.pending_calls || []
  const order = data.order

  return (
    <div className="min-h-screen bg-slate-50 pb-28">
      <div className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 pt-3 pb-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="font-bold text-slate-800 truncate">{data.company.name}</h1>
            <p className="text-xs text-slate-500 truncate">{T.table} {data.table.name}{data.table.hall ? `, ${data.table.hall}` : ''}</p>
          </div>
          <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs font-semibold shrink-0">
            {['uz', 'ru'].map(l => (
              <button key={l} onClick={() => setLang(l)} className={`px-2.5 py-1.5 ${lang === l ? 'bg-slate-800 text-white' : 'text-slate-600'}`}>{l.toUpperCase()}</button>
            ))}
          </div>
        </div>
        {(data.features.call || order) && (
          <div className="flex gap-1.5 mt-2">
            {data.features.call && (
              <button onClick={() => call('waiter')} className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg border text-xs font-semibold ${pending.includes('waiter') ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-slate-200 text-slate-700'}`}>
                <BellRing className="w-4 h-4" />{pending.includes('waiter') ? T.called : T.callWaiter}
              </button>
            )}
            {data.features.call && order && (
              <button onClick={() => call('bill')} className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg border text-xs font-semibold ${pending.includes('bill') ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-slate-200 text-slate-700'}`}>
                <Receipt className="w-4 h-4" />{pending.includes('bill') ? T.billAsked : T.askBill}
              </button>
            )}
            {order && (
              <button onClick={() => setShowCheck(true)} className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700">
                <ClipboardList className="w-4 h-4" />{T.myCheck}
              </button>
            )}
          </div>
        )}
        <div className="relative mt-2">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={T.search} className="w-full pl-9 pr-3 py-2 bg-slate-100 rounded-lg text-sm focus:outline-none" />
        </div>
        {menu.categories.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto mt-2 -mx-1 px-1 pb-0.5">
            <button onClick={() => setCat(null)} className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap ${!cat ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600'}`}>{T.all}</button>
            {menu.categories.map(c => (
              <button key={c.id} onClick={() => setCat(c.id)} className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap ${cat === c.id ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600'}`}>{c.name}</button>
            ))}
          </div>
        )}
      </div>

      {notice && (
        <div className="mx-3 mt-3 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />{notice}
        </div>
      )}
      {!canOrder && <p className="mx-3 mt-3 text-xs text-slate-500">{T.menuOnly}</p>}
      {items.length === 0 && <p className="text-center text-sm text-slate-400 py-10">{T.empty}</p>}

      <div className="px-3 pt-3 grid grid-cols-2 gap-2.5">
        {items.map(it => {
          const n = qtyOf(it.id)
          return (
            <button key={it.id} onClick={() => pick(it)} disabled={!it.available || !canOrder}
                    className={`text-left bg-white rounded-xl border overflow-hidden flex flex-col ${n ? 'border-blue-400' : 'border-slate-200'} ${!it.available ? 'opacity-60' : ''}`}>
              <div className="aspect-[4/3] bg-slate-100 flex items-center justify-center">
                {it.image_url ? <img src={it.image_url} alt={it.name} className="w-full h-full object-cover" /> : <UtensilsCrossed className="w-8 h-8 text-slate-300" />}
              </div>
              <div className="p-2.5 flex-1 flex flex-col">
                <span className="text-sm font-semibold text-slate-800 leading-tight line-clamp-2">{it.name}</span>
                <div className="mt-auto pt-1.5 flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900">{fmt(it.price)}</span>
                  {!it.available ? <span className="text-[11px] font-semibold text-red-600">{T.soldOut}</span>
                    : !canOrder ? null
                      : n > 0 ? <span className="text-xs font-bold text-blue-700">x{n}</span>
                        : <span className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center"><Plus className="w-4 h-4" /></span>}
                </div>
              </div>
            </button>
          )
        })}
      </div>

      {count > 0 && !showCart && (
        <div className="fixed bottom-0 inset-x-0 p-3 bg-white border-t border-slate-200 z-30">
          <button onClick={() => { setShowCart(true); setOrderError('') }} className="w-full py-3 rounded-xl bg-blue-600 text-white font-semibold text-sm">
            {T.cart}: {count} {T.items}, {fmt(subtotal)} {T.sum}
          </button>
        </div>
      )}

      {dish && <DishSheet dish={dish.it} groups={dish.groups} L={T.dish} onClose={() => setDish(null)} onAdd={addLine} />}

      {showCart && (
        <Sheet title={T.cart} onClose={() => setShowCart(false)} footer={(
          <div className="space-y-2">
            <div className="flex justify-between font-bold text-slate-900"><span>{T.subtotal}</span><span>{fmt(subtotal)} {T.sum}</span></div>
            {data.service_pct > 0 && <p className="text-xs text-slate-500">{T.serviceNote.replace('{p}', data.service_pct)}</p>}
            {orderError && <p className="text-xs text-red-600">{orderError}</p>}
            <button onClick={submit} disabled={busy} className="w-full py-3 rounded-xl bg-blue-600 disabled:bg-slate-300 text-white font-semibold text-sm">{busy ? T.sending : T.order}</button>
          </div>
        )}>
          <div className="divide-y divide-slate-100 mb-3">
            {cart.map(l => (
              <div key={l.key} className="py-2 flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-slate-800 truncate">{l.name}</div>
                  {(l.modNames.length > 0 || l.comment) && <div className="text-xs text-slate-500 truncate">{[...l.modNames, l.comment].filter(Boolean).join(', ')}</div>}
                  <div className="text-xs text-slate-500">{fmt(l.unit)} {T.sum}</div>
                </div>
                <div className="flex items-center border border-slate-200 rounded-lg">
                  <button onClick={() => setQty(l.key, -1)} className="p-1.5 text-slate-600"><Minus className="w-3.5 h-3.5" /></button>
                  <span className="w-6 text-center text-sm font-bold">{l.qty}</span>
                  <button onClick={() => setQty(l.key, 1)} className="p-1.5 text-slate-600"><Plus className="w-3.5 h-3.5" /></button>
                </div>
              </div>
            ))}
          </div>
          <input value={comment} onChange={e => setComment(e.target.value)} maxLength={200} placeholder={T.comment}
                 className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-blue-500" />
        </Sheet>
      )}

      {showCheck && (
        <Sheet title={T.myCheck} onClose={() => setShowCheck(false)}>
          {!order ? <p className="text-center text-sm text-slate-400 py-8">{T.noOrder}</p> : (
            <>
              <div className="divide-y divide-slate-100">
                {order.items.map((i, idx) => (
                  <div key={idx} className="py-2 flex justify-between gap-2 text-sm">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800">{i.name} x{i.quantity}</div>
                      {i.modifiers.length > 0 && <div className="text-xs text-slate-500">{i.modifiers.join(', ')}</div>}
                      <div className="text-xs text-slate-500">{T[`st_${i.status}`] || i.status}</div>
                    </div>
                    <span className="whitespace-nowrap text-slate-700">{fmt(i.amount)}</span>
                  </div>
                ))}
              </div>
              <div className="border-t border-slate-200 mt-2 pt-2 space-y-1 text-sm">
                {order.service_amount > 0 && <div className="flex justify-between text-slate-600"><span>{T.service} {order.service_pct}%</span><span>{fmt(order.service_amount)}</span></div>}
                <div className="flex justify-between font-bold text-slate-900"><span>{T.total}</span><span>{fmt(order.total)} {T.sum}</span></div>
              </div>
            </>
          )}
        </Sheet>
      )}
    </div>
  )
}
