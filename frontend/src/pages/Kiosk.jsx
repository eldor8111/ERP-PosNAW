import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { Plus, Minus, Loader2, UtensilsCrossed, ShoppingBag, ArrowLeft, Trash2 } from 'lucide-react'
import { DishSheet } from './RestaurantShop'

// Fast-food: o'zi buyurtma berish kiosk (/kiosk?t=<token>). Token birinchi ochilishda saqlanadi.
// Oqim: boshlash -> shu yerda / olib ketish -> menyu va savat -> buyurtma -> raqam (to'lov kassada).
// Harakatsiz 90 soniyada boshlanish ekraniga qaytadi. Backend: app/routers/restaurant_kiosk.py.

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8010/api'
const TOKEN_KEY = 'kiosk_token'
const IDLE_MS = 90000
const DONE_MS = 15000
const fmt = (v) => Number(v || 0).toLocaleString('uz-UZ')

const TXT = {
  uz: {
    start: 'Buyurtma berish uchun bosing', dineIn: 'Shu yerda', takeaway: 'Olib ketish', where: 'Qayerda ovqatlanasiz?',
    all: 'Hammasi', soldOut: 'Tugagan', cart: 'Savat', empty: 'Savat bo\'sh', total: 'Jami', order: 'Buyurtma berish',
    sending: 'Yuborilmoqda...', yourNo: 'Buyurtmangiz raqami', payAtCashier: 'Kassaga borib to\'lang. Raqamingiz ekranda chiqadi.',
    preparing: 'Buyurtmangiz tayyorlanmoqda. Raqamingiz ekranda chiqadi.', newOrder: 'Yangi buyurtma', back: 'Orqaga',
    noDevice: 'Kiosk ulanmagan. Menejer Restoran, Planshetlar bo\'limida kiosk havolasini yaratadi.', failed: 'Xatolik yuz berdi',
    sum: "so'm", clear: 'Tozalash',
    dish: { required: 'majburiy', optional: 'ixtiyoriy', upTo: 'tagacha', comment: 'Izoh (ixtiyoriy)',
      commentPh: 'Masalan: piyozsiz', pick: 'dan tanlang', toCart: 'Savatga', sum: "so'm" },
  },
  ru: {
    start: 'Нажмите, чтобы сделать заказ', dineIn: 'Здесь', takeaway: 'С собой', where: 'Где будете есть?',
    all: 'Все', soldOut: 'Нет в наличии', cart: 'Корзина', empty: 'Корзина пуста', total: 'Итого', order: 'Заказать',
    sending: 'Отправка...', yourNo: 'Номер вашего заказа', payAtCashier: 'Оплатите на кассе. Ваш номер появится на экране.',
    preparing: 'Ваш заказ готовится. Номер появится на экране.', newOrder: 'Новый заказ', back: 'Назад',
    noDevice: 'Киоск не подключен. Менеджер создает ссылку в разделе Ресторан, Планшеты.', failed: 'Произошла ошибка',
    sum: 'сум', clear: 'Очистить',
    dish: { required: 'обязательно', optional: 'необязательно', upTo: 'макс.', comment: 'Комментарий (необязательно)',
      commentPh: 'Например: без лука', pick: ': выберите', toCart: 'В корзину', sum: 'сум' },
  },
}

function readToken() {
  const fromUrl = new URLSearchParams(window.location.search).get('t')
  if (fromUrl) {
    try { localStorage.setItem(TOKEN_KEY, fromUrl) } catch { /* saqlab bo'lmadi */ }
    window.history.replaceState(null, '', window.location.pathname)
    return fromUrl
  }
  try { return localStorage.getItem(TOKEN_KEY) || '' } catch { return '' }
}
const errText = (err, fb) => { const d = err?.response?.data?.detail; return typeof d === 'string' ? d : d?.message || fb }
const lineKey = (pid, mods, comment) => `${pid}|${[...(mods || [])].sort((a, b) => a - b).join(',')}|${comment || ''}`

export default function Kiosk() {
  const [token] = useState(readToken)
  const api = useMemo(() => axios.create({ baseURL: API_URL, timeout: 15000, headers: { 'X-Terminal-Token': token } }), [token])
  const [lang, setLang] = useState('uz')
  const T = TXT[lang]
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [step, setStep] = useState('start')       // start | where | menu | done
  const [orderType, setOrderType] = useState('takeaway')
  const [cat, setCat] = useState(null)
  const [cart, setCart] = useState([])
  const [dish, setDish] = useState(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)
  const [orderError, setOrderError] = useState('')
  const idle = useRef(null)

  const load = useCallback(() => {
    if (!token) { setError(TXT.uz.noDevice); return }
    api.get('/restaurant/kiosk/menu').then(r => { setData(r.data); setError('') })
      .catch(err => setError(err?.response?.status === 401 ? TXT.uz.noDevice : errText(err, TXT.uz.failed)))
  }, [api, token])
  useEffect(() => { load(); const p = setInterval(load, 60000); return () => clearInterval(p) }, [load])

  const reset = useCallback(() => {
    setStep('start'); setCart([]); setCat(null); setDish(null); setDone(null); setOrderError(''); setLang('uz')
  }, [])
  const touch = useCallback(() => {
    clearTimeout(idle.current)
    if (step === 'start') return
    idle.current = setTimeout(reset, step === 'done' ? DONE_MS : IDLE_MS)
  }, [step, reset])
  useEffect(() => { touch(); return () => clearTimeout(idle.current) }, [touch, cart, step])

  const options = data?.options || { dine_in: true, takeaway: true }
  const begin = () => {
    const both = options.dine_in && options.takeaway
    if (both) { setStep('where'); return }
    setOrderType(options.dine_in ? 'dine_in' : 'takeaway')
    setStep('menu')
  }
  const menu = data?.menu
  const groupsById = useMemo(() => Object.fromEntries((menu?.modifier_groups || []).map(g => [g.id, g])), [menu])
  const items = useMemo(() => (menu?.items || []).filter(i => !cat || i.category_id === cat), [menu, cat])
  const total = cart.reduce((s, l) => s + l.unit * l.qty, 0)
  const count = cart.reduce((s, l) => s + l.qty, 0)
  const addLine = (line) => {
    const key = lineKey(line.product_id, line.modifiers, line.comment)
    setCart(prev => {
      const ex = prev.find(l => l.key === key)
      if (ex) return prev.map(l => l.key === key ? { ...l, qty: Math.min(30, l.qty + line.qty) } : l)
      return [...prev, { ...line, key, qty: Math.min(30, line.qty) }]
    })
    setDish(null)
  }
  const pick = (it) => {
    if (!it.available) return
    const groups = (it.modifier_group_ids || []).map(id => groupsById[id]).filter(Boolean)
    if (groups.length) { setDish({ it, groups }); return }
    addLine({ product_id: it.id, modifiers: [], qty: 1, comment: '', unit: it.price, name: it.name, modNames: [] })
  }
  const setQty = (key, d) => setCart(prev => prev.flatMap(l => {
    if (l.key !== key) return [l]
    const n = l.qty + d
    return n <= 0 ? [] : [{ ...l, qty: Math.min(30, n) }]
  }))
  const submit = async () => {
    if (!cart.length || busy) return
    setBusy(true); setOrderError('')
    try {
      const { data: o } = await api.post('/restaurant/kiosk/order', {
        order_type: orderType,
        items: cart.map(l => ({ product_id: l.product_id, quantity: l.qty, modifiers: l.modifiers, comment: l.comment || null })),
      })
      setDone(o); setStep('done'); setCart([])
    } catch (err) { setOrderError(errText(err, T.failed)); load() }
    setBusy(false)
  }

  if (error && !data) {
    return <div className="h-screen flex items-center justify-center p-10 text-center text-lg text-slate-500 bg-white">{error}</div>
  }
  if (!data) return <div className="h-screen flex items-center justify-center bg-white"><Loader2 className="w-10 h-10 text-blue-500 animate-spin" /></div>

  const LangSwitch = (
    <div className="flex rounded-xl border border-slate-200 overflow-hidden text-base font-semibold">
      {['uz', 'ru'].map(l => <button key={l} onClick={() => setLang(l)} className={`px-4 py-2 ${lang === l ? 'bg-slate-800 text-white' : 'text-slate-600 bg-white'}`}>{l.toUpperCase()}</button>)}
    </div>
  )

  if (step === 'start') {
    return (
      <button onClick={begin} className="h-screen w-full flex flex-col items-center justify-center gap-6 bg-white select-none">
        <UtensilsCrossed className="w-20 h-20 text-blue-600" />
        <div className="text-4xl font-bold text-slate-900">{data.company.name}</div>
        <div className="text-2xl text-slate-600">{TXT.uz.start}</div>
        <div className="text-xl text-slate-400">{TXT.ru.start}</div>
      </button>
    )
  }
  if (step === 'where') {
    return (
      <div className="h-screen flex flex-col items-center justify-center gap-10 bg-white select-none p-8" onPointerDown={touch}>
        <div className="absolute top-6 right-6">{LangSwitch}</div>
        <div className="text-3xl font-bold text-slate-900">{T.where}</div>
        <div className="grid grid-cols-2 gap-6 w-full max-w-3xl">
          {[['dine_in', T.dineIn, UtensilsCrossed], ['takeaway', T.takeaway, ShoppingBag]].map(([v, label, Icon]) => (
            <button key={v} onClick={() => { setOrderType(v); setStep('menu') }}
                    className="h-64 rounded-3xl border-2 border-slate-200 hover:border-blue-500 flex flex-col items-center justify-center gap-4 text-3xl font-bold text-slate-800">
              <Icon className="w-16 h-16 text-blue-600" />{label}
            </button>
          ))}
        </div>
        <button onClick={reset} className="text-lg text-slate-500 flex items-center gap-2"><ArrowLeft className="w-5 h-5" />{T.back}</button>
      </div>
    )
  }
  if (step === 'done' && done) {
    return (
      <button onClick={reset} className="h-screen w-full flex flex-col items-center justify-center gap-5 bg-white select-none p-8 text-center">
        <div className="text-2xl text-slate-600">{T.yourNo}</div>
        <div className="text-[10rem] leading-none font-black text-slate-900 tabular-nums">{done.daily_no}</div>
        <div className="text-2xl text-slate-700 max-w-2xl">{done.sent ? T.preparing : T.payAtCashier}</div>
        <div className="text-3xl font-bold text-slate-900">{T.total}: {fmt(done.total)} {T.sum}</div>
        <div className="mt-6 px-8 py-4 rounded-2xl bg-blue-600 text-white text-2xl font-semibold">{T.newOrder}</div>
      </button>
    )
  }

  return (
    <div className="h-screen flex bg-slate-50 select-none" onPointerDown={touch}>
      <div className="w-56 shrink-0 bg-white border-r border-slate-200 flex flex-col">
        <button onClick={reset} className="m-3 px-3 py-3 rounded-xl border border-slate-200 text-base font-semibold text-slate-600 flex items-center gap-2"><ArrowLeft className="w-5 h-5" />{T.back}</button>
        <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-2">
          <button onClick={() => setCat(null)} className={`w-full text-left px-4 py-4 rounded-xl text-lg font-semibold ${!cat ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-700'}`}>{T.all}</button>
          {(menu.categories || []).map(c => (
            <button key={c.id} onClick={() => setCat(c.id)} className={`w-full text-left px-4 py-4 rounded-xl text-lg font-semibold ${cat === c.id ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-700'}`}>{c.name}</button>
          ))}
        </div>
      </div>
      <div className="flex-1 flex flex-col min-w-0">
        <div className="flex items-center justify-between px-5 py-3 bg-white border-b border-slate-200">
          <div className="text-xl font-bold text-slate-900">{data.company.name} <span className="ml-2 text-base font-semibold text-blue-700">{orderType === 'dine_in' ? T.dineIn : T.takeaway}</span></div>
          {LangSwitch}
        </div>
        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 content-start">
          {items.map(it => (
            <button key={it.id} onClick={() => pick(it)} disabled={!it.available}
                    className={`text-left bg-white rounded-2xl border-2 border-slate-200 overflow-hidden flex flex-col active:border-blue-500 ${!it.available ? 'opacity-50' : ''}`}>
              <div className="aspect-[4/3] bg-slate-100 flex items-center justify-center">
                {it.image_url ? <img src={it.image_url} alt={it.name} className="w-full h-full object-cover" /> : <UtensilsCrossed className="w-12 h-12 text-slate-300" />}
              </div>
              <div className="p-3">
                <div className="text-lg font-semibold text-slate-800 leading-tight">{it.name}</div>
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mt-2">
                  <span className="text-xl font-bold text-slate-900">{fmt(it.price)}</span>
                  {!it.available ? <span className="text-sm font-semibold text-red-600">{T.soldOut}</span>
                    : <span className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center"><Plus className="w-6 h-6" /></span>}
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
      <div className="w-96 shrink-0 bg-white border-l border-slate-200 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <span className="text-xl font-bold text-slate-900">{T.cart} {count > 0 ? `(${count})` : ''}</span>
          {cart.length > 0 && <button onClick={() => setCart([])} className="text-sm text-slate-500 flex items-center gap-1"><Trash2 className="w-4 h-4" />{T.clear}</button>}
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {cart.length === 0 && <div className="p-6 text-center text-lg text-slate-400">{T.empty}</div>}
          {cart.map(l => (
            <div key={l.key} className="px-5 py-3 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-base font-semibold text-slate-800">{l.name}</div>
                {(l.modNames.length > 0 || l.comment) && <div className="text-sm text-slate-500">{[...l.modNames, l.comment].filter(Boolean).join(', ')}</div>}
                <div className="text-sm text-slate-600">{fmt(l.unit * l.qty)}</div>
              </div>
              <div className="flex items-center border border-slate-200 rounded-xl">
                <button onClick={() => setQty(l.key, -1)} className="p-3"><Minus className="w-5 h-5" /></button>
                <span className="w-8 text-center text-lg font-bold">{l.qty}</span>
                <button onClick={() => setQty(l.key, 1)} className="p-3"><Plus className="w-5 h-5" /></button>
              </div>
            </div>
          ))}
        </div>
        <div className="p-5 border-t border-slate-200 space-y-3">
          <div className="flex justify-between text-2xl font-bold text-slate-900"><span>{T.total}</span><span>{fmt(total)}</span></div>
          {orderError && <div className="text-base text-red-600">{orderError}</div>}
          <button onClick={submit} disabled={!cart.length || busy} className="w-full py-5 rounded-2xl bg-blue-600 disabled:bg-slate-300 text-white text-2xl font-bold">
            {busy ? T.sending : T.order}
          </button>
        </div>
      </div>
      {dish && <DishSheet dish={dish.it} groups={dish.groups} L={T.dish} onClose={() => setDish(null)} onAdd={addLine} />}
    </div>
  )
}
