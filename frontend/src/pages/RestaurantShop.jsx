import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Search, Plus, Minus, X, Loader2, ClipboardList, MapPin, CheckCircle2, UtensilsCrossed } from 'lucide-react'

// R8.2: restoran korxonasi uchun Telegram Mini App (TelegramShop `info.restaurant` bo'lsa shu ekranni ko'rsatadi).
// Menyu, qo'shimchalar, stop-list, yetkazish yoki olib ketish, zona bo'yicha yetkazish narxi, buyurtmalarim.

const fmt = (v) => Number(v || 0).toLocaleString('uz-UZ')
const fmtDate = (d) => d ? new Date(d).toLocaleString('uz-UZ', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

const STATUS = {
  new: { label: 'Qabul qilindi', cls: 'bg-amber-50 text-amber-700' },
  accepted: { label: 'Tayyorlanmoqda', cls: 'bg-blue-50 text-blue-700' },
  ready: { label: 'Tayyor', cls: 'bg-indigo-50 text-indigo-700' },
  on_way: { label: "Yo'lda", cls: 'bg-orange-50 text-orange-700' },
  delivered: { label: 'Yetkazildi', cls: 'bg-emerald-50 text-emerald-700' },
  paid: { label: 'Yakunlandi', cls: 'bg-emerald-50 text-emerald-700' },
  cancelled: { label: 'Bekor qilindi', cls: 'bg-red-50 text-red-700' },
}

function tgHaptic(kind) {
  try {
    const h = window.Telegram?.WebApp?.HapticFeedback
    if (kind === 'ok') h?.notificationOccurred?.('success')
    else if (kind === 'err') h?.notificationOccurred?.('error')
    else h?.impactOccurred?.('light')
  } catch { /* ignore */ }
}

const errText = (err, fallback) => {
  const d = err?.response?.data?.detail
  if (typeof d === 'string') return d
  if (d?.message) return d.message
  return fallback
}

const lineKey = (pid, mods, comment) => `${pid}|${[...(mods || [])].sort((a, b) => a - b).join(',')}|${comment || ''}`

export function Sheet({ title, onClose, children, footer }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/40" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-md max-h-[92vh] rounded-t-2xl sm:rounded-2xl flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
          <h3 className="font-bold text-slate-800 truncate">{title}</h3>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400"><X className="w-5 h-5" /></button>
        </div>
        <div className="overflow-y-auto px-4 py-3 flex-1">{children}</div>
        {footer && <div className="px-4 py-3 border-t border-slate-100">{footer}</div>}
      </div>
    </div>
  )
}

// R8.3: QR menyu ham ishlatadi (L — til yorliqlari)
export const DISH_UZ = { required: 'majburiy', optional: 'ixtiyoriy', upTo: 'tagacha', comment: 'Izoh (ixtiyoriy)',
  commentPh: 'Masalan: piyozsiz', pick: 'dan tanlang', toCart: 'Savatga', sum: "so'm" }

export function DishSheet({ dish, groups, onClose, onAdd, L = DISH_UZ }) {
  const [picked, setPicked] = useState([])
  const [qty, setQty] = useState(1)
  const [comment, setComment] = useState('')
  const toggle = (g, m) => {
    setPicked(prev => {
      const inGroup = prev.filter(id => g.modifiers.some(x => x.id === id))
      if (prev.includes(m.id)) return prev.filter(id => id !== m.id)
      if (g.max_select === 1) return [...prev.filter(id => !inGroup.includes(id)), m.id]
      if (g.max_select && inGroup.length >= g.max_select) return prev
      return [...prev, m.id]
    })
  }
  const missing = groups.find(g => g.modifiers.filter(m => picked.includes(m.id)).length < (g.min_select || 0))
  const modsPrice = groups.flatMap(g => g.modifiers).filter(m => picked.includes(m.id)).reduce((s, m) => s + m.price, 0)
  const unit = dish.price + modsPrice
  return (
    <Sheet
      title={dish.name}
      onClose={onClose}
      footer={(
        <div className="flex items-center gap-3">
          <div className="flex items-center border border-slate-200 rounded-xl">
            <button onClick={() => setQty(q => Math.max(1, q - 1))} className="p-2.5 text-slate-600"><Minus className="w-4 h-4" /></button>
            <span className="w-8 text-center font-bold">{qty}</span>
            <button onClick={() => setQty(q => Math.min(50, q + 1))} className="p-2.5 text-slate-600"><Plus className="w-4 h-4" /></button>
          </div>
          <button
            disabled={!!missing}
            onClick={() => onAdd({ product_id: dish.id, modifiers: picked, qty, comment: comment.trim(), unit, name: dish.name,
              modNames: groups.flatMap(g => g.modifiers).filter(m => picked.includes(m.id)).map(m => m.name) })}
            className="flex-1 py-3 rounded-xl bg-blue-600 disabled:bg-slate-300 text-white font-semibold text-sm"
          >
            {L.toCart}, {fmt(unit * qty)} {L.sum}
          </button>
        </div>
      )}
    >
      {dish.image_url && <img src={dish.image_url} alt={dish.name} className="w-full h-44 object-cover rounded-xl mb-3" />}
      {groups.map(g => (
        <div key={g.id} className="mb-4">
          <div className="flex items-baseline justify-between mb-1.5">
            <span className="text-sm font-semibold text-slate-700">{g.name}</span>
            <span className="text-xs text-slate-400">
              {g.min_select > 0 ? L.required : L.optional}{g.max_select > 1 ? `, ${g.max_select} ${L.upTo}` : ''}
            </span>
          </div>
          <div className="space-y-1.5">
            {g.modifiers.map(m => {
              const on = picked.includes(m.id)
              return (
                <button key={m.id} onClick={() => toggle(g, m)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl border text-sm ${on ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-700'}`}>
                  <span>{m.name}</span>
                  <span className="text-xs">{m.price > 0 ? `+${fmt(m.price)}` : ''}</span>
                </button>
              )
            })}
          </div>
        </div>
      ))}
      <label className="block text-xs font-semibold text-slate-500 mb-1">{L.comment}</label>
      <input value={comment} onChange={e => setComment(e.target.value)} maxLength={200} placeholder={L.commentPh}
        className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-blue-500" />
      {missing && <p className="text-xs text-amber-700 mt-2">"{missing.name}" {L.pick}</p>}
    </Sheet>
  )
}

export default function RestaurantShop({ api, companyId, info, me }) {
  const branches = info.restaurant_branches || []
  const [branchId, setBranchId] = useState(() => {
    const ids = branches.map(b => b.id)
    return [me?.branch_id, info.default_branch_id].find(id => id && ids.includes(id)) || ids[0] || null
  })
  const [menu, setMenu] = useState(null)
  const [menuError, setMenuError] = useState('')
  const [cat, setCat] = useState(null)
  const [q, setQ] = useState('')
  const [dish, setDish] = useState(null)
  const [cart, setCart] = useState([])      // [{key, product_id, modifiers, qty, comment, unit, name, modNames}]
  const [showCart, setShowCart] = useState(false)
  const types = [info.delivery_enabled && 'delivery', info.takeaway_enabled && 'takeaway'].filter(Boolean)
  const [orderType, setOrderType] = useState(types[0] || 'delivery')
  const [address, setAddress] = useState('')
  const [phone, setPhone] = useState(me?.phone || '')
  const [payMethod, setPayMethod] = useState('cash')
  const [comment, setComment] = useState('')
  const [geo, setGeo] = useState(null)
  const [geoBusy, setGeoBusy] = useState(false)
  const [quote, setQuote] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [orderError, setOrderError] = useState('')
  const [done, setDone] = useState(null)
  const [orders, setOrders] = useState(null)

  const loadMenu = useCallback((bid) => {
    setMenu(null); setMenuError('')
    api.get(`/shop/${companyId}/restaurant/menu`, { params: bid ? { branch_id: bid } : undefined })
      .then(r => setMenu(r.data))
      .catch(err => setMenuError(errText(err, "Menyuni yuklab bo'lmadi")))
  }, [api, companyId])

  useEffect(() => { loadMenu(branchId) }, [loadMenu, branchId])

  const groupsById = useMemo(() => Object.fromEntries((menu?.modifier_groups || []).map(g => [g.id, g])), [menu])
  const items = useMemo(() => {
    let list = menu?.items || []
    if (cat) list = list.filter(i => i.category_id === cat)
    if (q.trim()) {
      const s = q.trim().toLowerCase()
      list = list.filter(i => i.name.toLowerCase().includes(s))
    }
    return list
  }, [menu, cat, q])

  const subtotal = cart.reduce((s, l) => s + l.unit * l.qty, 0)
  const count = cart.reduce((s, l) => s + l.qty, 0)

  const addLine = (line) => {
    tgHaptic()
    const key = lineKey(line.product_id, line.modifiers, line.comment)
    setCart(prev => {
      const ex = prev.find(l => l.key === key)
      if (ex) return prev.map(l => l.key === key ? { ...l, qty: Math.min(50, l.qty + line.qty) } : l)
      return [...prev, { ...line, key }]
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
    return n <= 0 ? [] : [{ ...l, qty: Math.min(50, n) }]
  }))
  const qtyOf = (pid) => cart.filter(l => l.product_id === pid).reduce((s, l) => s + l.qty, 0)

  // narx (zona bo'yicha) — savat, tur yoki joylashuv o'zgarganda
  const quoteSeq = useRef(0)
  useEffect(() => {
    if (!showCart || !cart.length) return
    const seq = ++quoteSeq.current
    const timer = setTimeout(() => {
      api.post(`/shop/${companyId}/restaurant/quote`, {
        order_type: orderType, branch_id: branchId, lat: geo?.lat ?? null, lng: geo?.lng ?? null, subtotal,
      }).then(r => { if (seq === quoteSeq.current) setQuote(r.data) })
        .catch(() => { if (seq === quoteSeq.current) setQuote(null) })
    }, 300)
    return () => clearTimeout(timer)
  }, [api, companyId, showCart, orderType, branchId, geo, subtotal, cart.length])

  const requestGeo = () => {
    if (!navigator.geolocation || geoBusy) return
    setGeoBusy(true)
    navigator.geolocation.getCurrentPosition(
      pos => { setGeo({ lat: pos.coords.latitude, lng: pos.coords.longitude }); setGeoBusy(false); tgHaptic() },
      () => { setGeoBusy(false); setOrderError("Joylashuvni olib bo'lmadi. Telefon sozlamalarida ruxsat bering.") },
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }

  const fee = orderType === 'delivery' && quote?.ok ? Number(quote.fee || 0) : 0
  const canSubmit = cart.length > 0 && !submitting && (quote ? quote.ok : true)
    && (orderType !== 'delivery' || address.trim()) && phone.trim()

  const submit = async () => {
    if (!canSubmit) return
    setSubmitting(true); setOrderError('')
    try {
      const { data } = await api.post(`/shop/${companyId}/restaurant/order`, {
        order_type: orderType, branch_id: branchId,
        items: cart.map(l => ({ product_id: l.product_id, quantity: l.qty, modifiers: l.modifiers, comment: l.comment || null })),
        address: orderType === 'delivery' ? address.trim() : null,
        lat: orderType === 'delivery' ? (geo?.lat ?? null) : null,
        lng: orderType === 'delivery' ? (geo?.lng ?? null) : null,
        phone: phone.trim(), pay_method: payMethod, comment: comment.trim() || null,
      })
      tgHaptic('ok')
      setDone(data); setCart([]); setShowCart(false); setQuote(null)
    } catch (err) {
      tgHaptic('err')
      setOrderError(errText(err, 'Buyurtma berishda xatolik'))
    } finally { setSubmitting(false) }
  }

  const openOrders = () => {
    setOrders('loading')
    api.get(`/shop/${companyId}/restaurant/orders`).then(r => setOrders(r.data || [])).catch(() => setOrders([]))
  }

  if (done) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 px-6 text-center bg-white">
        <CheckCircle2 className="w-14 h-14 text-emerald-500" />
        <h2 className="text-lg font-bold text-slate-800">Buyurtma #{done.daily_no} qabul qilindi</h2>
        <p className="text-sm text-slate-500">Holati haqida bot orqali xabar beramiz.</p>
        <p className="text-sm text-slate-700">Jami: <b>{fmt(done.total)} so'm</b></p>
        <div className="flex gap-2 mt-2">
          <button onClick={() => { setDone(null); openOrders() }} className="px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700">Buyurtmalarim</button>
          <button onClick={() => setDone(null)} className="px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold">Menyuga qaytish</button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      <div className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 pt-3 pb-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <UtensilsCrossed className="w-5 h-5 text-blue-600 shrink-0" />
            <h1 className="font-bold text-slate-800 truncate">{info.name}</h1>
          </div>
          <button onClick={openOrders} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600">
            <ClipboardList className="w-4 h-4" /> Buyurtmalarim
          </button>
        </div>
        {branches.length > 1 && (
          <select value={branchId || ''} onChange={e => { setBranchId(Number(e.target.value)); setCart([]) }}
            className="mt-2 w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white">
            {branches.map(b => <option key={b.id} value={b.id}>{b.name}{b.address ? `, ${b.address}` : ''}</option>)}
          </select>
        )}
        <div className="relative mt-2">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Taom qidirish"
            className="w-full pl-9 pr-3 py-2 bg-slate-100 rounded-lg text-sm focus:outline-none" />
        </div>
        {menu?.categories?.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto mt-2 -mx-1 px-1 pb-0.5">
            <button onClick={() => setCat(null)} className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap ${!cat ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600'}`}>Hammasi</button>
            {menu.categories.map(c => (
              <button key={c.id} onClick={() => setCat(c.id)} className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap ${cat === c.id ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600'}`}>{c.name}</button>
            ))}
          </div>
        )}
      </div>

      {!menu && !menuError && <div className="flex justify-center py-16"><Loader2 className="w-7 h-7 text-blue-500 animate-spin" /></div>}
      {menuError && <p className="text-center text-sm text-red-600 py-10 px-6">{menuError}</p>}
      {menu && items.length === 0 && <p className="text-center text-sm text-slate-400 py-10">Taom topilmadi</p>}

      <div className="px-3 pt-3 grid grid-cols-2 gap-2.5">
        {items.map(it => {
          const n = qtyOf(it.id)
          return (
            <button key={it.id} onClick={() => pick(it)} disabled={!it.available}
              className={`text-left bg-white rounded-xl border overflow-hidden flex flex-col ${n ? 'border-blue-400' : 'border-slate-200'} ${!it.available ? 'opacity-60' : ''}`}>
              <div className="aspect-[4/3] bg-slate-100 flex items-center justify-center">
                {it.image_url ? <img src={it.image_url} alt={it.name} className="w-full h-full object-cover" />
                  : <UtensilsCrossed className="w-8 h-8 text-slate-300" />}
              </div>
              <div className="p-2.5 flex-1 flex flex-col">
                <span className="text-sm font-semibold text-slate-800 leading-tight line-clamp-2">{it.name}</span>
                <div className="mt-auto pt-1.5 flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900">{fmt(it.price)}</span>
                  {!it.available ? <span className="text-[11px] font-semibold text-red-600">Tugagan</span>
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
            Savat: {count} ta, {fmt(subtotal)} so'm
          </button>
        </div>
      )}

      {dish && <DishSheet dish={dish.it} groups={dish.groups} onClose={() => setDish(null)} onAdd={addLine} />}

      {showCart && (
        <Sheet
          title="Savat"
          onClose={() => setShowCart(false)}
          footer={(
            <div className="space-y-2">
              <div className="flex justify-between text-sm text-slate-600"><span>Taomlar</span><span>{fmt(subtotal)} so'm</span></div>
              {orderType === 'delivery' && (
                <div className="flex justify-between text-sm text-slate-600">
                  <span>Yetkazish{quote?.zone_name ? ` (${quote.zone_name})` : ''}</span>
                  <span>{quote?.ok ? (fee > 0 ? `${fmt(fee)} so'm` : 'bepul') : '-'}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-slate-900"><span>Jami</span><span>{fmt(subtotal + fee)} so'm</span></div>
              {quote && !quote.ok && <p className="text-xs text-amber-700">{quote.reason}</p>}
              {quote?.ok && quote.free_from && fee > 0 && <p className="text-xs text-slate-500">{fmt(quote.free_from)} so'mdan oshsa yetkazish bepul</p>}
              {orderError && <p className="text-xs text-red-600">{orderError}</p>}
              <button onClick={submit} disabled={!canSubmit} className="w-full py-3 rounded-xl bg-blue-600 disabled:bg-slate-300 text-white font-semibold text-sm">
                {submitting ? 'Yuborilmoqda...' : 'Buyurtma berish'}
              </button>
            </div>
          )}
        >
          <div className="divide-y divide-slate-100 mb-3">
            {cart.map(l => (
              <div key={l.key} className="py-2 flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-slate-800 truncate">{l.name}</div>
                  {(l.modNames.length > 0 || l.comment) && (
                    <div className="text-xs text-slate-500 truncate">{[...l.modNames, l.comment].filter(Boolean).join(', ')}</div>
                  )}
                  <div className="text-xs text-slate-500">{fmt(l.unit)} so'm</div>
                </div>
                <div className="flex items-center border border-slate-200 rounded-lg">
                  <button onClick={() => setQty(l.key, -1)} className="p-1.5 text-slate-600"><Minus className="w-3.5 h-3.5" /></button>
                  <span className="w-6 text-center text-sm font-bold">{l.qty}</span>
                  <button onClick={() => setQty(l.key, 1)} className="p-1.5 text-slate-600"><Plus className="w-3.5 h-3.5" /></button>
                </div>
              </div>
            ))}
          </div>

          {types.length > 1 && (
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl mb-3">
              {types.map(tp => (
                <button key={tp} onClick={() => setOrderType(tp)}
                  className={`py-2 rounded-lg text-sm font-semibold ${orderType === tp ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>
                  {tp === 'delivery' ? 'Yetkazib berish' : 'Olib ketish'}
                </button>
              ))}
            </div>
          )}
          {types.length === 0 && <p className="text-sm text-amber-700 mb-3">Hozircha onlayn buyurtma qabul qilinmaydi.</p>}

          {orderType === 'delivery' ? (
            <div className="space-y-2 mb-3">
              <input value={address} onChange={e => setAddress(e.target.value)} maxLength={300} placeholder="Manzil: ko'cha, uy, xonadon, mo'ljal"
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-blue-500" />
              <button onClick={requestGeo} className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border text-sm font-semibold ${geo ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-slate-200 text-slate-700'}`}>
                {geoBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <MapPin className="w-4 h-4" />}
                {geo ? 'Joylashuv olindi' : 'Joylashuvni yuborish'}
              </button>
            </div>
          ) : (
            (() => {
              const b = branches.find(x => x.id === branchId)
              return b ? <p className="text-sm text-slate-600 mb-3">Olib ketish manzili: <b>{b.name}</b>{b.address ? `, ${b.address}` : ''}</p> : null
            })()
          )}
          <input value={phone} onChange={e => setPhone(e.target.value)} maxLength={20} placeholder="Telefon raqami" inputMode="tel"
            className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm mb-2 focus:outline-none focus:border-blue-500" />
          <div className="grid grid-cols-2 gap-1.5 mb-2">
            {[['cash', 'Naqd'], ['card', 'Karta']].map(([v, label]) => (
              <button key={v} onClick={() => setPayMethod(v)}
                className={`py-2 rounded-xl border text-sm font-semibold ${payMethod === v ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-600'}`}>
                {label}
              </button>
            ))}
          </div>
          <input value={comment} onChange={e => setComment(e.target.value)} maxLength={300} placeholder="Izoh (ixtiyoriy)"
            className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-blue-500" />
        </Sheet>
      )}

      {orders && (
        <Sheet title="Buyurtmalarim" onClose={() => setOrders(null)}>
          {orders === 'loading' && <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 text-blue-500 animate-spin" /></div>}
          {Array.isArray(orders) && orders.length === 0 && <p className="text-center text-sm text-slate-400 py-8">Buyurtmalar yo'q</p>}
          {Array.isArray(orders) && orders.map(o => {
            const s = STATUS[o.status] || STATUS.new
            return (
              <div key={o.id} className="py-3 border-b border-slate-100 last:border-0">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">#{o.daily_no} <span className="text-xs font-medium text-slate-400">{o.order_type === 'delivery' ? 'yetkazish' : 'olib ketish'}</span></span>
                  <span className={`px-2 py-0.5 rounded-md text-xs font-semibold ${s.cls}`}>
                    {o.order_type === 'takeaway' && o.status === 'ready' ? 'Tayyor, olib keting' : s.label}
                  </span>
                </div>
                <div className="text-xs text-slate-500 mt-0.5">{fmtDate(o.created_at)}</div>
                <div className="text-sm text-slate-600 mt-1">{o.items.map(i => `${i.name} x${i.quantity}`).join(', ')}</div>
                <div className="text-sm font-semibold text-slate-800 mt-0.5">{fmt(o.total)} so'm</div>
              </div>
            )
          })}
        </Sheet>
      )}
    </div>
  )
}
