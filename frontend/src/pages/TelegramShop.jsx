import { useState, useEffect, useMemo, useCallback } from 'react'
import axios from 'axios'
import { ShoppingCart, Search, Plus, Minus, X, Package, CheckCircle2, Loader2, ClipboardList, Clock, Truck, AlertCircle, Wallet, CreditCard, Copy, Receipt, Menu, Store, ChevronRight, Download, Banknote, Flame, Sparkles, Tag, RotateCcw, Star, FileSpreadsheet } from 'lucide-react'
import { ECodeIconLight } from '../components/ECodeLogo'
import { loadXLSX } from '../utils/excelLazy'
import QtyAmountSheet from '../components/shop/QtyAmountSheet'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8010/api'
const API_ORIGIN = API_URL.replace(/\/api\/?$/, '')
const resolveMediaUrl = (url) => {
  if (!url) return null
  if (/^https?:\/\//i.test(url)) return url
  return `${API_ORIGIN}${url.startsWith('/') ? '' : '/'}${url}`
}
const fmt = (v) => Number(v || 0).toLocaleString('uz-UZ')
// Bitta valyuta: so'm yoki "12.5 USD"
const fmtCur = (amt, code) => (!code || code === 'UZS')
  ? `${fmt(amt)} so'm`
  : `${Number(amt || 0).toLocaleString('uz-UZ', { maximumFractionDigits: 2 })} ${code}`
// Valyutalar alohida: "120 USD + 30 000 so'm" (so'm oxirida)
const fmtMulti = (amounts) => {
  const e = Object.entries(amounts || {}).filter(([, v]) => Math.abs(Number(v)) > 0.005)
    .sort(([a], [b]) => (a === 'UZS') - (b === 'UZS') || a.localeCompare(b))
  return e.length ? e.map(([c, v]) => fmtCur(v, c)).join(' + ') : null
}
const fmtDate = (d) => d ? new Date(d).toLocaleString('uz-UZ', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

const ORDER_STATUS = {
  pending: { label: 'Kutilmoqda', icon: Clock, bg: 'bg-yellow-50', text: 'text-yellow-700' },
  confirmed: { label: 'Tasdiqlangan', icon: CheckCircle2, bg: 'bg-blue-50', text: 'text-blue-700' },
  preparing: { label: 'Tayyorlanmoqda', icon: Package, bg: 'bg-indigo-50', text: 'text-indigo-700' },
  assigned: { label: 'Kuryerda', icon: Truck, bg: 'bg-purple-50', text: 'text-purple-700' },
  on_way: { label: "Yo'lda", icon: Truck, bg: 'bg-orange-50', text: 'text-orange-700' },
  delivered: { label: 'Yetkazildi', icon: Truck, bg: 'bg-green-50', text: 'text-green-700' },
  cancelled: { label: 'Bekor qilindi', icon: AlertCircle, bg: 'bg-red-50', text: 'text-red-700' },
}

const MENU_ITEM_COLORS = {
  blue: 'bg-blue-50 text-blue-600',
  amber: 'bg-amber-50 text-amber-600',
  green: 'bg-green-50 text-green-600',
  violet: 'bg-violet-50 text-violet-600',
  rose: 'bg-rose-50 text-rose-600',
}

function MenuItem({ icon: Icon, color, label, sub, onClick }) {
  return (
    <button
      onClick={onClick}
      className="w-full flex items-center gap-3 px-3 py-3 rounded-2xl hover:bg-white active:scale-[0.98] transition-all group"
    >
      <div className={`w-10 h-10 rounded-xl ${MENU_ITEM_COLORS[color]} flex items-center justify-center shrink-0 group-active:scale-90 transition-transform`}>
        <Icon className="w-[18px] h-[18px]" />
      </div>
      <div className="flex-1 text-left min-w-0">
        <p className="text-sm font-semibold text-slate-700">{label}</p>
        {sub && <p className="text-[11px] text-slate-400 truncate">{sub}</p>}
      </div>
      <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-slate-400 group-hover:translate-x-0.5 transition-all shrink-0" />
    </button>
  )
}

function ShopProductCard({ product, qty, ordersEnabled, compact = false, isFav = false, onToggleFav, onOpenDetail, onOpenSize, onAdd, onRemove }) {
  const sized = (product.variants || []).length > 0
  const imgSrc = resolveMediaUrl(product.image_url)
  const hasDiscount = Number(product.original_price || 0) > Number(product.price || 0)
  const frac = !!product.fractional && !sized   // kg/metr: miqdor oynasi (onOpenDetail) orqali
  return (
    <div className={`${compact ? 'w-[148px] shrink-0' : ''} bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden flex flex-col`}>
      <div
        onClick={onOpenDetail}
        className="relative aspect-square bg-slate-50 flex items-center justify-center overflow-hidden cursor-pointer"
      >
        {imgSrc ? (
          <img src={imgSrc} alt={product.name} className="w-full h-full object-cover" />
        ) : (
          <Package className="w-8 h-8 text-slate-300" />
        )}
        <div className="absolute top-1.5 left-1.5 flex flex-wrap gap-1">
          {product.is_promo && product.promo_discount_label && (
            <span className="px-1.5 py-0.5 rounded-md bg-rose-500 text-white text-[10px] font-bold shadow-sm">
              {product.promo_discount_label}
            </span>
          )}
          {product.is_hit && (
            <span className="px-1.5 py-0.5 rounded-md bg-amber-500 text-white text-[10px] font-bold shadow-sm">
              Xit
            </span>
          )}
          {product.is_new && (
            <span className="px-1.5 py-0.5 rounded-md bg-emerald-500 text-white text-[10px] font-bold shadow-sm">
              Yangi
            </span>
          )}
        </div>
        {onToggleFav && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onToggleFav(product.id) }}
            className={`absolute top-1.5 right-1.5 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-sm transition-transform active:scale-90 ${
              isFav ? 'bg-amber-400 text-white shadow-sm' : 'bg-white/85 text-slate-400'
            }`}
            title="Sevimli"
          >
            <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
          </button>
        )}
      </div>
      <div className="p-2.5 flex-1 flex flex-col gap-1">
        <p onClick={onOpenDetail} className="text-xs font-medium text-slate-700 line-clamp-2 min-h-[32px] cursor-pointer">{product.name}</p>
        <div className="flex items-baseline gap-1.5 flex-wrap">
          <p className="text-sm font-bold text-blue-600 tabular-nums">
            {sized && new Set(product.variants.map(v => v.price)).size > 1 ? `${fmt(product.price)} so'mdan` : `${fmt(product.price)} so'm`}
            {frac ? <span className="text-[10px] font-medium text-slate-400"> / {product.unit}</span> : null}
          </p>
          {hasDiscount && (
            <span className="text-[10px] text-slate-400 line-through tabular-nums">{fmt(product.original_price)}</span>
          )}
        </div>
        {product.available > 0 ? (
          <p className="text-[10px] text-slate-400">
            Qoldiq: {fmt(product.available)} {frac ? product.unit : 'ta'}{sized ? ` · ${product.variants.length} o'lcham` : ''}
          </p>
        ) : (
          <p className="text-[10px] text-orange-500 font-medium">
            {ordersEnabled ? "Tugagan — buyurtma berish mumkin" : "Omborda tugagan"}
          </p>
        )}

        {ordersEnabled ? (
          sized ? (
            <button
              onClick={onOpenSize}
              className={`mt-auto pt-1.5 pb-1.5 w-full rounded-lg text-xs font-semibold flex items-center justify-center gap-1 active:scale-95 transition-transform ${qty > 0 ? 'bg-blue-50 text-blue-700' : 'bg-blue-500 hover:bg-blue-600 text-white'}`}
            >
              {qty > 0 ? `Savatda ${qty} ta · o'zgartirish` : "O'lchamni tanlash"}
            </button>
          ) : frac ? (
            <button
              onClick={onOpenDetail}
              className={`mt-auto w-full py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 active:scale-95 transition-transform ${qty > 0 ? 'bg-blue-50 text-blue-700' : 'bg-blue-500 hover:bg-blue-600 text-white'}`}
            >
              {qty > 0 ? `${fmt(qty)} ${product.unit} · o'zgartirish` : <><Plus className="w-3.5 h-3.5" /> Savatga</>}
            </button>
          ) : qty === 0 ? (
            <button
              onClick={onAdd}
              className="mt-auto w-full py-1.5 bg-blue-500 hover:bg-blue-600 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1 active:scale-95 transition-transform"
            >
              <Plus className="w-3.5 h-3.5" /> Savatga
            </button>
          ) : (
            <div className="mt-auto flex items-center justify-between bg-blue-50 rounded-lg px-1 py-1">
              <button onClick={onRemove} className="w-6 h-6 flex items-center justify-center text-blue-600 active:scale-90">
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="text-xs font-bold text-blue-700">{qty}</span>
              <button onClick={onAdd} className="w-6 h-6 flex items-center justify-center text-blue-600 active:scale-90">
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          )
        ) : (
          sized && (
            <button
              onClick={onOpenSize}
              className="mt-auto w-full py-1.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors"
            >
              O'lchamlar ({product.variants.length})
            </button>
          )
        )}
      </div>
    </div>
  )
}

// T3.13: tanlangan olib ketish filiali shu brauzerda eslab qolinadi (xato bo'lsa e'tiborsiz)
const branchStoreKey = (companyId) => `shop_branch_${companyId}`
function readStoredBranch(companyId) {
  try {
    const v = Number(window.localStorage.getItem(branchStoreKey(companyId)))
    return Number.isFinite(v) && v > 0 ? v : null
  } catch { return null }
}
function storeBranch(companyId, id) {
  try { window.localStorage.setItem(branchStoreKey(companyId), String(id)) } catch { /* ignore */ }
}

function getTg() {
  return typeof window !== 'undefined' ? window.Telegram?.WebApp : null
}

// Telegram Desktop/Web'da ba'zi WebApp metodlari (showAlert, HapticFeedback)
// qo'llab-quvvatlanmasligi yoki xato tashlashi mumkin — hech qachon asosiy
// oqimni to'xtatib qo'ymasligi uchun har doim try/catch bilan chaqiramiz.
function safeTg(fn) {
  try {
    fn(getTg())
  } catch { /* Telegram metodi mavjud emas yoki ishlamadi — e'tiborsiz qoldiramiz */ }
}

function getInitData() {
  const tg = getTg()
  if (tg?.initData) return tg.initData
  // Fallback: Telegram ba'zan initData'ni URL hash orqali ham beradi
  const hash = window.location.hash?.replace(/^#/, '') || ''
  const hashParams = new URLSearchParams(hash)
  const fromHash = hashParams.get('tgWebAppData')
  if (fromHash) return fromHash
  return ''
}

function shopApi(initData, u, t) {
  const instance = axios.create({
    baseURL: API_URL,
    headers: { 'X-Init-Data': initData || '' },
    timeout: 15000,
  })
  // Reply-keyboard web_app tugmasi ba'zi Telegram klientlarida initData'ni
  // bo'sh qaytaradi — shu sabab bot shaxsiy imzolangan havola (u, t) ham beradi
  instance.interceptors.request.use(config => {
    if (u && t) config.params = { ...config.params, u, t }
    return config
  })
  return instance
}

export default function TelegramShop() {
  const params = new URLSearchParams(window.location.search)
  const companyId = params.get('c')
  const urlUser = params.get('u')
  const urlToken = params.get('t')
  const urlCampaignId = params.get('camp') ? Number(params.get('camp')) : null
  const hasUrlAuth = !!(urlUser && urlToken)

  const [tgReady, setTgReady] = useState(false)
  const [initData, setInitData] = useState('')

  // Telegram WebApp skripti async yuklanishi mumkin — bir necha marta poll qilamiz.
  // Agar bot shaxsiy havola (u, t) bergan bo'lsa, initData'ni kutish shart emas.
  useEffect(() => {
    let attempts = 0
    let cancelled = false

    const tryInit = () => {
      if (cancelled) return
      const tg = getTg()
      const data = getInitData()
      if (tg) {
        try {
          tg.ready()
          tg.expand()
          tg.setHeaderColor?.('secondary_bg_color')
        } catch { /* ignore */ }
      }
      if (data) {
        setInitData(data)
        setTgReady(true)
        return
      }
      if (hasUrlAuth) {
        setTgReady(true)
        return
      }
      attempts += 1
      if (attempts < 20) {
        setTimeout(tryInit, 150)
      } else {
        setTgReady(true) // to'xtatamiz, xato holatini ko'rsatamiz
      }
    }

    tryInit()
    return () => { cancelled = true }
  }, [hasUrlAuth])

  const hasAuth = !!initData || hasUrlAuth

  const [shopName, setShopName] = useState('')
  const [showMenu, setShowMenu] = useState(false)
  const [products, setProducts] = useState([])
  const [categories, setCategories] = useState([])
  const [activeCategory, setActiveCategory] = useState(null)
  const [search, setSearch] = useState('')
  const [cart, setCart] = useState({})   // kalit: "tovarId" yoki o'lchamli tovarda "tovarId:o'lchamId"
  const [sizeProduct, setSizeProduct] = useState(null)   // o'lcham tanlash oynasi
  const [qtyProduct, setQtyProduct] = useState(null)     // kg/metr tovar: miqdor yoki summa oynasi
  const [showCart, setShowCart] = useState(false)
  const [showOrders, setShowOrders] = useState(false)
  const [myOrders, setMyOrders] = useState([])
  const [ordersLoading, setOrdersLoading] = useState(false)
  const [showBalance, setShowBalance] = useState(false)
  const [meData, setMeData] = useState(null)
  const [balanceLoading, setBalanceLoading] = useState(false)
  const [showPurchases, setShowPurchases] = useState(false)
  const [purchases, setPurchases] = useState([])
  const [purchasesLoading, setPurchasesLoading] = useState(false)
  const [showCard, setShowCard] = useState(false)
  const [showDebts, setShowDebts] = useState(false)
  const [debts, setDebts] = useState(null)
  const [debtsLoading, setDebtsLoading] = useState(false)
  const [copied, setCopied] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [success, setSuccess] = useState(false)
  const [orderError, setOrderError] = useState(null)
  // Yetkazib berish
  const [deliveryType, setDeliveryType] = useState('pickup')
  const [deliveryAddress, setDeliveryAddress] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [geoLoc, setGeoLoc] = useState(null) // {lat, lng}
  const [geoBusy, setGeoBusy] = useState(false)
  const [deliveryFee, setDeliveryFee] = useState(0)
  // CRM sozlamasi: qoldiqsiz mahsulotlarga buyurtma va umumiy buyurtma ruxsati
  const [allowOutOfStock, setAllowOutOfStock] = useState(true)
  const [ordersEnabled, setOrdersEnabled] = useState(true)
  const [wholesaleMode, setWholesaleMode] = useState(false)
  const [activeShowcase, setActiveShowcase] = useState('all')
  const [detailProduct, setDetailProduct] = useState(null)
  const [detailQty, setDetailQty] = useState('1')
  const [favorites, setFavorites] = useState(() => {
    try {
      const raw = window.localStorage.getItem(`shop_fav_${companyId}`)
      const arr = raw ? JSON.parse(raw) : []
      return Array.isArray(arr) ? arr : []
    } catch { return [] }
  })
  // T3.13: olib ketish filiallari (faqat bir nechta bo'lsa tanlov ko'rsatiladi) va tanlangani
  const [branches, setBranches] = useState([])
  const [branchId, setBranchId] = useState(null)
  const [productsLoading, setProductsLoading] = useState(false)
  const multiBranch = branches.length > 1
  const selectedBranch = branches.find(b => b.id === branchId) || branches[0] || null

  const api = useMemo(() => shopApi(initData, urlUser, urlToken), [initData, urlUser, urlToken])

  useEffect(() => {
    if (!tgReady) return // Telegram WebApp SDK hali tekshirilmoqda

    if (!companyId) {
      setError('Do\'kon aniqlanmadi. Botdan qayta urinib ko\'ring.')
      setLoading(false)
      return
    }
    if (!hasAuth) {
      setError('Telegram orqali ochilmagan. Botdan "Dokon" tugmasini bosing.')
      setLoading(false)
      return
    }

    let cancelled = false
    setLoading(true)
    Promise.all([
      axios.get(`${API_URL}/shop/${companyId}/info`).then(r => r.data).catch(() => null),
      api.get(`/shop/${companyId}/me`).then(r => r.data).catch(() => null),
      api.get(`/shop/${companyId}/categories`).then(r => r.data).catch(() => []),
      api.get(`/shop/${companyId}/my-orders`).then(r => r.data).catch(() => []),
    ]).then(([info, me, cats, pastOrders]) => {
      if (cancelled) return undefined
      if (Array.isArray(pastOrders)) setMyOrders(pastOrders)
      // T3.13: filial tanlovi — saqlangan tanlov -> mijoz filiali -> korxona standart filiali
      const list = Array.isArray(info?.branches) ? info.branches : []
      const valid = (id) => list.some(b => b.id === id)
      const stored = readStoredBranch(companyId)
      const picked = [stored, me?.branch_id, info?.default_branch_id].find(id => id && valid(id)) || list[0]?.id || null
      setBranches(list)
      setBranchId(picked)
      if (me) setMeData(me)
      setShopName(info?.name || 'Do\'kon')
      setDeliveryFee(Number(info?.delivery_fee || 0))
      setAllowOutOfStock(info?.allow_out_of_stock !== false)
      setOrdersEnabled(info?.orders_enabled !== false)
      setWholesaleMode(Boolean(info?.wholesale_mode))
      setCategories(cats || [])
      // Bir filialli korxonada branch_id yuborilmaydi — hech narsa o'zgarmaydi
      const productParams = {}
      if (list.length > 1 && picked) productParams.branch_id = picked
      if (urlCampaignId) productParams.camp = urlCampaignId
      return api.get(`/shop/${companyId}/products`, { params: Object.keys(productParams).length ? productParams : undefined }).then(r => r.data).catch(() => null)
    }).then((prods) => {
      if (cancelled || prods === undefined) return
      if (!prods) {
        setError('Mahsulotlarni yuklab bo\'lmadi. Qayta urinib ko\'ring.')
      } else {
        setProducts(prods)
      }
      setLoading(false)
    })

    return () => { cancelled = true }
  }, [tgReady, companyId, hasAuth, api])

  // T3.13: filial almashtirilganda qoldiq shu filial bo'yicha qayta yuklanadi
  const changeBranch = useCallback((id) => {
    if (!id || id === branchId) return
    setBranchId(id)
    storeBranch(companyId, id)
    setProductsLoading(true)
    api.get(`/shop/${companyId}/products`, { params: { branch_id: id } })
      .then(r => setProducts(r.data || []))
      .catch(() => {})
      .finally(() => setProductsLoading(false))
  }, [api, companyId, branchId])

  const toggleFavorite = useCallback((pid) => {
    safeTg(tg => tg?.HapticFeedback?.impactOccurred?.('light'))
    setFavorites(prev => {
      const next = prev.includes(pid) ? prev.filter(id => id !== pid) : [...prev, pid]
      try { window.localStorage.setItem(`shop_fav_${companyId}`, JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }, [companyId])

  const openDetail = useCallback((product) => {
    if ((product.variants || []).length > 0) {
      setSizeProduct(product)
      return
    }
    if (product.fractional) {
      // kg/metr: butun son emas, miqdor yoki summa oynasi
      setQtyProduct({ ...product, key: String(product.id) })
      return
    }
    const cur = cart[String(product.id)] || 1
    setDetailQty(String(cur))
    setDetailProduct(product)
  }, [cart])

  const setProductExactQty = useCallback((product, rawQty) => {
    const qty = Math.max(0, Math.min(allowOutOfStock ? 9999 : Number(product.available || 0), parseInt(rawQty, 10) || 0))
    const key = String(product.id)
    safeTg(tg => tg?.HapticFeedback?.impactOccurred?.('medium'))
    setCart(prev => {
      if (qty <= 0) {
        const { [key]: _, ...rest } = prev
        return rest
      }
      return { ...prev, [key]: qty }
    })
    setDetailProduct(null)
  }, [allowOutOfStock])

  const showcaseGroups = useMemo(() => ({
    promos: products.filter(p => p.is_promo),
    hits: products.filter(p => p.is_hit).sort((a, b) => (b.sold_qty_30d || 0) - (a.sold_qty_30d || 0)),
    news: products.filter(p => p.is_new),
    favs: products.filter(p => favorites.includes(p.id)),
  }), [products, favorites])

  const filteredProducts = useMemo(() => {
    let list = products
    if (activeShowcase === 'promo') list = list.filter(p => p.is_promo)
    else if (activeShowcase === 'hit') list = [...list.filter(p => p.is_hit)].sort((a, b) => (b.sold_qty_30d || 0) - (a.sold_qty_30d || 0))
    else if (activeShowcase === 'new') list = list.filter(p => p.is_new)
    else if (activeShowcase === 'fav') list = list.filter(p => favorites.includes(p.id))
    if (activeCategory) list = list.filter(p => p.category === activeCategory)
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      list = list.filter(p => p.name.toLowerCase().includes(q))
    }
    return list
  }, [products, activeCategory, search, activeShowcase, favorites])

  const cartItems = useMemo(() => {
    return Object.entries(cart)
      .filter(([, qty]) => qty > 0)
      .map(([key, qty]) => {
        const [pid, vid] = key.split(':').map(Number)
        const product = products.find(p => p.id === pid)
        if (!product) return null
        if (!vid) return { ...product, key, qty }
        const v = (product.variants || []).find(x => x.id === vid)
        if (!v) return null
        return {
          ...product, key, qty, variant_id: v.id, name: `${product.name} · ${v.name}`,
          price: v.price, available: v.available, image_url: v.image_url || product.image_url,
        }
      })
      .filter(Boolean)
  }, [cart, products])

  const cartTotal = useMemo(() => cartItems.reduce((sum, i) => sum + Math.round(i.price * i.qty * 100) / 100, 0), [cartItems])
  // kg/metr qatori (0,4 kg) bitta tovar deb sanaladi
  const cartCount = useMemo(() => cartItems.reduce((sum, i) => sum + (i.fractional ? 1 : i.qty), 0), [cartItems])

  // item: tovar ({id, available}) yoki savat/o'lcham qatori ({key, available})
  const addToCart = useCallback((item, delta = 1) => {
    safeTg(tg => tg?.HapticFeedback?.impactOccurred?.('light'))
    const key = item.key ?? String(item.id)
    setCart(prev => {
      const current = prev[key] || 0
      // Qoldiqsiz buyurtma ruxsat etilgan bo'lsa qoldiq bilan cheklamaymiz —
      // do'kon xodimi keyin tasdiqlaydi/rad etadi (CRM sozlamasi).
      const cap = allowOutOfStock ? 9999 : item.available
      const next = Math.min(current + delta, cap)
      return next > 0 ? { ...prev, [key]: next } : prev
    })
  }, [allowOutOfStock])

  // kg/metr tovar: aniq miqdor (0 — savatdan olib tashlash)
  const setCartQty = useCallback((key, qty) => {
    key = String(key)
    setCart(prev => {
      if (!(qty > 0)) {
        const { [key]: _, ...rest } = prev
        return rest
      }
      return { ...prev, [key]: qty }
    })
  }, [])

  // Oxirgi guruh buyurtmani 1 bosishda savatga tiklash ("Takroriy buyurtma")
  const lastOrderGroup = useMemo(() => {
    if (!ordersEnabled || !myOrders.length || !products.length) return null
    const prodMap = new Map(products.map(p => [p.id, p]))
    const firstValid = myOrders.find(o => o.status !== 'cancelled' && prodMap.has(o.product_id))
    if (!firstValid) return null
    const grpKey = firstValid.order_group_id || `single-${firstValid.id}`
    const rows = myOrders.filter(o => (o.order_group_id || `single-${o.id}`) === grpKey && prodMap.has(o.product_id))
    if (!rows.length) return null
    const total = rows.reduce((s, r) => s + Number(r.total_amount || 0), 0)
    return { key: grpKey, rows, total }
  }, [ordersEnabled, myOrders, products])

  const repeatOrderRows = useCallback((rows) => {
    const prodMap = new Map(products.map(p => [p.id, p]))
    const nextCart = {}
    rows.forEach(r => {
      const p = prodMap.get(r.product_id)
      if (!p) return
      const key = r.variant_id ? `${p.id}:${r.variant_id}` : String(p.id)
      const cap = allowOutOfStock ? 9999 : Number(p.available || 0)
      const qty = Math.min(Number(r.quantity || 1), cap)
      if (qty > 0) nextCart[key] = (nextCart[key] || 0) + qty
    })
    if (Object.keys(nextCart).length > 0) {
      safeTg(tg => tg?.HapticFeedback?.notificationOccurred?.('success'))
      setCart(nextCart)
      setShowOrders(false)
      setShowCart(true)
    }
  }, [products, allowOutOfStock])

  const removeFromCart = useCallback((key) => {
    key = String(key)
    safeTg(tg => tg?.HapticFeedback?.impactOccurred?.('light'))
    setCart(prev => {
      const current = prev[key] || 0
      if (current <= 1) {
        const { [key]: _, ...rest } = prev
        return rest
      }
      return { ...prev, [key]: current - 1 }
    })
  }, [])

  const sizedQty = (product) => Object.entries(cart)
    .filter(([k]) => k.startsWith(`${product.id}:`)).reduce((s, [, q]) => s + q, 0)

  useEffect(() => {
    const tg = getTg()
    if (!tg?.MainButton) return
    const onClick = () => setShowCart(true)
    try {
      if (cartCount > 0 && !showCart) {
        tg.MainButton.setText(`🛒 Savat — ${fmt(cartTotal)} so'm`)
        tg.MainButton.show()
        tg.MainButton.onClick(onClick)
      } else {
        tg.MainButton.hide()
      }
    } catch { /* Desktop/Web'da MainButton to'liq qo'llab-quvvatlanmasligi mumkin */ }
    return () => { try { tg.MainButton.offClick?.(onClick) } catch { /* ignore */ } }
  }, [cartCount, cartTotal, showCart])

  const openMyOrders = useCallback(() => {
    setShowMenu(false)
    setShowOrders(true)
    setOrdersLoading(true)
    api.get(`/shop/${companyId}/my-orders`)
      .then(r => setMyOrders(r.data || []))
      .catch(() => setMyOrders([]))
      .finally(() => setOrdersLoading(false))
  }, [api, companyId])

  const loadMe = useCallback(() => {
    setBalanceLoading(true)
    return api.get(`/shop/${companyId}/me`)
      .then(r => { setMeData(r.data); return r.data })
      .catch(() => { setMeData(null); return null })
      .finally(() => setBalanceLoading(false))
  }, [api, companyId])

  const openBalance = useCallback(() => {
    setShowMenu(false)
    setShowBalance(true)
    loadMe()
  }, [loadMe])

  // Qarzlarim: bot dagi "💰 Qarzlarim" bilan bir xil (umumiy qarz, boshlang'ich qarz, to'lanmagan xaridlar)
  const openDebts = useCallback(() => {
    setShowMenu(false)
    setShowDebts(true)
    setDebtsLoading(true)
    api.get(`/shop/${companyId}/debts`)
      .then(r => setDebts(r.data))
      .catch(() => setDebts(null))
      .finally(() => setDebtsLoading(false))
  }, [api, companyId])

  const openCard = useCallback(() => {
    setShowMenu(false)
    setShowCard(true)
    if (!meData) loadMe()
  }, [meData, loadMe])

  const openPurchases = useCallback(() => {
    setShowMenu(false)
    setShowPurchases(true)
    setPurchasesLoading(true)
    api.get(`/shop/${companyId}/purchases`)
      .then(r => setPurchases(r.data || []))
      .catch(() => setPurchases([]))
      .finally(() => setPurchasesLoading(false))
  }, [api, companyId])

  const exportPurchasesExcel = useCallback(async () => {
    if (!purchases.length) return
    // Telegram webview (ayniqsa iOS) blob yuklab olishni qo'llamaydi -
    // faylni base64 qilib backendga yuboramiz, u bot chatiga jo'natadi.
    const XLSX = await loadXLSX()
    // har bir valyuta alohida ustun: "Summa (UZS)", "Summa (USD)" ...
    const codes = [...new Set(purchases.flatMap(p => Object.keys(p.amounts || {})))]
      .sort((a, b) => (a === 'UZS') - (b === 'UZS') || a.localeCompare(b))
    const rows = purchases.map(p => ({
      'Sana': fmtDate(p.created_at),
      ...(codes.length
        ? Object.fromEntries(codes.map(c => [`Summa (${c})`, Number(p.amounts?.[c] || 0)]))
        : { 'Summa': Number(p.total_amount) }),
      ...Object.fromEntries(codes.map(c => [`Qarz (${c})`, Number(p.debts?.[c] || 0)])),
      "To'lov turi": p.payment_type || '',
      'Status': p.status || '',
      'Qarz muddati': p.debt_due_date ? new Date(p.debt_due_date).toLocaleDateString('uz-UZ') : '',
    }))
    const ws = XLSX.utils.json_to_sheet(rows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Xaridlarim')
    const today = new Date().toISOString().slice(0, 10)
    const b64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' })
    try {
      await api.post(`/shop/${companyId}/send-file`, {
        filename: `xaridlarim_${today}.xlsx`,
        content_base64: b64,
      })
      safeTg(tg => tg?.HapticFeedback?.notificationOccurred?.('success'))
      safeTg(tg => tg?.showAlert?.('📄 Excel fayl botdagi chatingizga yuborildi!'))
    } catch (err) {
      safeTg(tg => tg?.HapticFeedback?.notificationOccurred?.('error'))
      safeTg(tg => tg?.showAlert?.(err.response?.data?.detail || 'Faylni yuborishda xatolik'))
    }
  }, [purchases, api, companyId])

  const exportPriceListExcel = useCallback(async () => {
    if (!products.length) return
    setShowMenu(false)
    const XLSX = await loadXLSX()
    const rows = products.map((p, idx) => ({
      '№': idx + 1,
      'Mahsulot': p.name,
      'Kategoriya': p.category || '',
      'Narx (so\'m)': Number(p.price || 0),
      'Eski narx': p.original_price ? Number(p.original_price) : '',
      'Aksiya': p.promo_discount_label || '',
      'Qoldiq': Number(p.available || 0),
      'Birlik': p.unit || 'dona',
    }))
    const ws = XLSX.utils.json_to_sheet(rows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Prays-list')
    const today = new Date().toISOString().slice(0, 10)
    const fname = `prays_list_${today}.xlsx`
    if (getTg()?.initData) {
      try {
        const b64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' })
        await api.post(`/shop/${companyId}/send-file`, { filename: fname, content_base64: b64 })
        safeTg(tg => tg?.HapticFeedback?.notificationOccurred?.('success'))
        safeTg(tg => tg?.showAlert?.('📄 Prays-list Excel fayli bot chatiga yuborildi!'))
        return
      } catch { /* fallback browser download */ }
    }
    XLSX.writeFile(wb, fname)
  }, [products, api, companyId])

  const copyCardNumber = useCallback(() => {
    if (!meData?.card_number) return
    navigator.clipboard?.writeText(meData.card_number).then(() => {
      setCopied(true)
      safeTg(tg => tg?.HapticFeedback?.impactOccurred?.('light'))
      setTimeout(() => setCopied(false), 1500)
    }).catch(() => {})
  }, [meData])

  const requestGeo = () => {
    if (!navigator.geolocation || geoBusy) return
    setGeoBusy(true)
    navigator.geolocation.getCurrentPosition(
      pos => {
        setGeoLoc({ lat: pos.coords.latitude, lng: pos.coords.longitude })
        setGeoBusy(false)
        safeTg(tg => tg?.HapticFeedback?.impactOccurred?.('light'))
      },
      () => setGeoBusy(false),
      { enableHighAccuracy: true, timeout: 8000 },
    )
  }

  const submitOrder = async () => {
    if (!cartItems.length || submitting) return
    if (deliveryType === 'delivery' && !deliveryAddress.trim()) {
      setOrderError('Yetkazib berish uchun manzilni kiriting')
      return
    }
    setSubmitting(true)
    setOrderError(null)
    try {
      await api.post(`/shop/${companyId}/order`, {
        items: cartItems.map(i => ({ product_id: i.id, variant_id: i.variant_id || null, quantity: i.qty })),
        payment_type: 'cash',
        delivery_type: deliveryType,
        delivery_address: deliveryType === 'delivery' ? deliveryAddress.trim() : null,
        contact_phone: contactPhone.trim() || null,
        delivery_lat: deliveryType === 'delivery' ? (geoLoc?.lat ?? null) : null,
        delivery_lng: deliveryType === 'delivery' ? (geoLoc?.lng ?? null) : null,
        branch_id: multiBranch ? branchId : null,
        campaign_id: urlCampaignId || null,
      })
      safeTg(tg => tg?.HapticFeedback?.notificationOccurred?.('success'))
      setSuccess(true)
      setCart({})
      setTimeout(() => {
        setShowCart(false)
        setSuccess(false)
        safeTg(tg => tg?.close?.())
      }, 2000)
    } catch (err) {
      safeTg(tg => tg?.HapticFeedback?.notificationOccurred?.('error'))
      const msg = err.response?.data?.detail || err.message || 'Buyurtma berishda xatolik yuz berdi'
      setOrderError(msg)
      safeTg(tg => tg?.showAlert?.(String(msg)))
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--tg-theme-bg-color,#f8fafc)]">
        <Loader2 className="w-8 h-8 text-blue-500 animate-spin" />
      </div>
    )
  }


  if (error) {
    const tg = getTg()
    const debug = {
      hasWindowTelegram: typeof window !== 'undefined' && !!window.Telegram,
      hasWebApp: !!tg,
      initDataLength: tg?.initData?.length || 0,
      initDataUnsafeKeys: tg?.initDataUnsafe ? Object.keys(tg.initDataUnsafe) : [],
      platform: tg?.platform || 'n/a',
      version: tg?.version || 'n/a',
      href: window.location.href,
      search: window.location.search,
      hash: window.location.hash,
    }
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 px-6 text-center bg-[var(--tg-theme-bg-color,#f8fafc)]">
        <Package className="w-12 h-12 text-slate-300" />
        <p className="text-slate-500 text-sm">{error}</p>
        <pre className="mt-4 text-left text-[10px] text-slate-400 bg-slate-50 rounded-lg p-3 max-w-full overflow-x-auto whitespace-pre-wrap break-all">
          {JSON.stringify(debug, null, 2)}
        </pre>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-6" style={{ background: 'var(--tg-theme-bg-color, #f8fafc)' }}>
      {/* Header */}
      <div className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200 px-4 pt-4 pb-3 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setShowMenu(true)}
              className="w-9 h-9 shrink-0 rounded-xl bg-slate-100 flex items-center justify-center active:scale-95 transition-transform"
              title="Menyu"
            >
              <Menu className="w-[18px] h-[18px] text-slate-700" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-slate-800 truncate">{shopName}</h1>
              <p className="text-[11px] text-slate-400">{products.length} ta mahsulot</p>
            </div>
          </div>
          {ordersEnabled ? (
            <button
              onClick={() => setShowCart(true)}
              className="relative w-9 h-9 shrink-0 rounded-xl bg-blue-500 flex items-center justify-center active:scale-95 transition-transform shadow-sm shadow-blue-200"
              title="Savat"
            >
              <ShoppingCart className="w-4 h-4 text-white" />
              {cartCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white">
                  {cartCount}
                </span>
              )}
            </button>
          ) : (
            <span className="shrink-0 px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 text-[11px] font-semibold">
              Katalog
            </span>
          )}
        </div>

        {!ordersEnabled && (
          <div className="mb-3 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200/70 text-[11px] text-amber-800 leading-snug">
            Hozirda buyurtma qabul qilish vaqtincha to'xtatilgan. Yangi katalog va narxlar bilan tanishishingiz mumkin.
          </div>
        )}

        {/* T3.13: olib ketish filiali (faqat bir nechta filial bo'lsa) */}
        {multiBranch && (
          <div className="mb-3 flex items-center gap-2">
            <span className="text-xs text-slate-500 shrink-0">📍 Filial:</span>
            <select
              value={branchId || ''}
              onChange={e => changeBranch(Number(e.target.value))}
              className="flex-1 min-w-0 px-3 py-2 bg-slate-100 rounded-xl text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-400"
            >
              {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
        )}

        {/* Search */}
        <div className="relative mb-3">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Mahsulot qidirish..."
            className="w-full pl-9 pr-3 py-2.5 bg-slate-100 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
          />
        </div>

        {/* Vitrine filter pills */}
        {(showcaseGroups.promos.length > 0 || showcaseGroups.hits.length > 0 || showcaseGroups.news.length > 0 || showcaseGroups.favs.length > 0) && (
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1 mb-2.5">
            {[
              { id: 'all', label: 'Katalog', count: products.length },
              ...(showcaseGroups.favs.length > 0 ? [{ id: 'fav', label: 'Sevimlilar', count: showcaseGroups.favs.length, Icon: Star, cls: 'bg-amber-50 text-amber-700 border-amber-200' }] : []),
              ...(showcaseGroups.promos.length > 0 ? [{ id: 'promo', label: 'Aksiyada', count: showcaseGroups.promos.length, Icon: Tag, cls: 'bg-rose-50 text-rose-700 border-rose-200' }] : []),
              ...(showcaseGroups.hits.length > 0 ? [{ id: 'hit', label: 'Xadavoy', count: showcaseGroups.hits.length, Icon: Flame, cls: 'bg-amber-50 text-amber-700 border-amber-200' }] : []),
              ...(showcaseGroups.news.length > 0 ? [{ id: 'new', label: 'Yangi kelgan', count: showcaseGroups.news.length, Icon: Sparkles, cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }] : []),
            ].map(tab => {
              const active = activeShowcase === tab.id
              const IconComp = tab.Icon
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveShowcase(tab.id)}
                  className={`shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : (tab.cls || 'bg-slate-100 text-slate-600 border-transparent')
                  }`}
                >
                  {IconComp && <IconComp className="w-3 h-3" />}
                  <span>{tab.label}</span>
                  <span className={`text-[10px] ${active ? 'text-slate-300' : 'opacity-70'}`}>{tab.count}</span>
                </button>
              )
            })}
          </div>
        )}

        {/* Categories */}
        {categories.length > 0 && (
          <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1">
            <button
              onClick={() => setActiveCategory(null)}
              className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                !activeCategory ? 'bg-blue-500 text-white' : 'bg-slate-100 text-slate-600'
              }`}
            >
              Barchasi
            </button>
            {categories.map(c => (
              <button
                key={c.id}
                onClick={() => setActiveCategory(c.name)}
                className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                  activeCategory === c.name ? 'bg-blue-500 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {c.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Repeat Last Order Quick Card (Wholesale convenience) */}
      {ordersEnabled && lastOrderGroup && cartCount === 0 && !search.trim() && (
        <div className="px-4 pt-3">
          <div className="bg-white rounded-xl border border-blue-200/80 shadow-sm p-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-800 truncate">Oxirgi buyurtmani takrorlash</p>
              <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                {lastOrderGroup.rows.length} xil mahsulot · {fmt(lastOrderGroup.total)} so'm
              </p>
            </div>
            <button
              onClick={() => repeatOrderRows(lastOrderGroup.rows)}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold active:scale-95 transition-transform"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Qayta savatga
            </button>
          </div>
        </div>
      )}

      {/* Showcase horizontal strips on main catalog view */}
      {activeShowcase === 'all' && !activeCategory && !search.trim() && (
        <div className="space-y-4 pt-3">
          {[
            { id: 'promo', title: 'Aksiyadagi tovarlar', Icon: Tag, badgeCls: 'text-rose-600 bg-rose-50', items: showcaseGroups.promos },
            { id: 'hit', title: 'Xadavoy tovarlar', Icon: Flame, badgeCls: 'text-amber-600 bg-amber-50', items: showcaseGroups.hits },
            { id: 'new', title: 'Yangi kelganlar', Icon: Sparkles, badgeCls: 'text-emerald-600 bg-emerald-50', items: showcaseGroups.news },
          ].filter(sec => sec.items.length > 0).map(sec => {
            const SecIcon = sec.Icon
            return (
              <section key={sec.id}>
                <div className="px-4 flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5">
                    <span className={`w-6 h-6 rounded-lg flex items-center justify-center ${sec.badgeCls}`}>
                      <SecIcon className="w-3.5 h-3.5" />
                    </span>
                    <h2 className="text-sm font-bold text-slate-800">{sec.title}</h2>
                  </div>
                  <button
                    onClick={() => setActiveShowcase(sec.id)}
                    className="text-xs font-semibold text-blue-600 flex items-center gap-0.5"
                  >
                    Barchasi <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex gap-2.5 overflow-x-auto no-scrollbar px-4 pb-1">
                  {sec.items.slice(0, 8).map(product => (
                    <ShopProductCard
                      key={`${sec.id}-${product.id}`}
                      product={product}
                      compact
                      qty={(product.variants || []).length > 0 ? sizedQty(product) : (cart[String(product.id)] || 0)}
                      ordersEnabled={ordersEnabled}
                      isFav={favorites.includes(product.id)}
                      onToggleFav={toggleFavorite}
                      onOpenDetail={() => openDetail(product)}
                      onOpenSize={() => setSizeProduct(product)}
                      onAdd={() => addToCart(product)}
                      onRemove={() => removeFromCart(String(product.id))}
                    />
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}

      {/* Products grid */}
      <div className={`px-4 pt-4 transition-opacity ${productsLoading ? 'opacity-50 pointer-events-none' : ''}`}>
        {activeShowcase === 'all' && !activeCategory && !search.trim() && filteredProducts.length > 0 && (
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-sm font-bold text-slate-800">{wholesaleMode ? 'Ulgurji katalog' : 'Yangi katalog'}</h2>
            <span className="text-[11px] text-slate-400">{filteredProducts.length} ta</span>
          </div>
        )}
        {filteredProducts.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-slate-400">
            <Package className="w-10 h-10" />
            <p className="text-sm">Mahsulot topilmadi</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {filteredProducts.map(product => (
              <ShopProductCard
                key={product.id}
                product={product}
                qty={(product.variants || []).length > 0 ? sizedQty(product) : (cart[String(product.id)] || 0)}
                ordersEnabled={ordersEnabled}
                isFav={favorites.includes(product.id)}
                onToggleFav={toggleFavorite}
                onOpenDetail={() => openDetail(product)}
                onOpenSize={() => setSizeProduct(product)}
                onAdd={() => addToCart(product)}
                onRemove={() => removeFromCart(String(product.id))}
              />
            ))}
          </div>
        )}
      </div>

      {/* Side menu */}
      {showMenu && (
        <div className="fixed inset-0 z-[60] flex">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" onClick={() => setShowMenu(false)} />
          <div className="relative w-[85%] max-w-[340px] h-full bg-slate-50 flex flex-col animate-[slideInLeft_0.25s_cubic-bezier(0.16,1,0.3,1)] shadow-2xl">
            {/* Premium header — mesh gradient */}
            <div className="relative px-5 pt-6 pb-9 overflow-hidden shrink-0">
              <div className="absolute inset-0 bg-gradient-to-br from-blue-600 via-indigo-600 to-violet-700" />
              <div className="absolute -top-10 -right-10 w-36 h-36 rounded-full bg-white/10 blur-2xl pointer-events-none" />
              <div className="absolute -bottom-16 -left-8 w-36 h-36 rounded-full bg-blue-400/20 blur-2xl pointer-events-none" />

              <div className="relative flex items-center justify-between mb-5">
                <div className="w-11 h-11 rounded-2xl bg-white/15 backdrop-blur flex items-center justify-center ring-1 ring-white/20">
                  <ECodeIconLight size={24} />
                </div>
                <button onClick={() => setShowMenu(false)} className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center active:scale-90 transition-all">
                  <X className="w-4 h-4 text-white" />
                </button>
              </div>

              <div className="relative">
                <p className="text-[11px] text-blue-200/80 font-semibold uppercase tracking-wide mb-0.5">{shopName}</p>
                <p className="text-lg font-bold text-white truncate">{meData?.name || 'Mijoz'}</p>
                {meData?.card_number && (
                  <div className="flex items-center gap-2 mt-2.5 flex-wrap">
                    <div className="flex items-center gap-1.5 bg-white/10 backdrop-blur rounded-lg px-2.5 py-1 ring-1 ring-white/10">
                      <CreditCard className="w-3 h-3 text-blue-200" />
                      <span className="text-xs font-mono text-white tracking-wider">•••• {meData.card_number.slice(-4)}</span>
                    </div>
                    {meData.cashback_percent > 0 && (
                      <div className="bg-amber-400/20 rounded-lg px-2 py-1">
                        <span className="text-[11px] font-bold text-amber-200">🔄 {meData.cashback_percent}%</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Floating quick-stats card */}
            {meData && (
              <div className="px-4 -mt-5 relative z-10 shrink-0">
                <div className="bg-white rounded-2xl shadow-lg shadow-slate-200/70 p-3.5 flex items-center divide-x divide-slate-100">
                  <div className="flex-1 text-center px-1">
                    <p className={`text-sm font-extrabold truncate ${meData.debt_balance > 0 ? 'text-red-600' : 'text-emerald-600'}`}>{fmt(meData.debt_balance)}</p>
                    <p className="text-[10px] text-slate-400 mt-0.5">Qarz (so'm)</p>
                  </div>
                  <div className="flex-1 text-center px-1">
                    <p className="text-sm font-extrabold text-amber-600 truncate">{fmt(meData.bonus_balance)}</p>
                    <p className="text-[10px] text-slate-400 mt-0.5">Bonus</p>
                  </div>
                  <div className="flex-1 text-center px-1">
                    <p className="text-sm font-extrabold text-blue-600 truncate">{meData.tier || '—'}</p>
                    <p className="text-[10px] text-slate-400 mt-0.5">Daraja</p>
                  </div>
                </div>
              </div>
            )}

            {/* Menu — grouped sections */}
            <div className="flex-1 overflow-y-auto px-3 pt-4 pb-2">
              <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider px-3 mb-1.5">Xarid qilish</p>
              <div className="space-y-0.5 mb-4">
                <MenuItem icon={Store} color="blue" label="Katalog" sub="Barcha mahsulotlar" onClick={() => setShowMenu(false)} />
                <MenuItem icon={FileSpreadsheet} color="green" label="Prays-list (Excel)" sub="Aktual narxlar jadvali" onClick={exportPriceListExcel} />
                <MenuItem icon={ClipboardList} color="amber" label="Buyurtmalarim" sub="Holat va tafsilotlar" onClick={openMyOrders} />
                <MenuItem icon={Receipt} color="rose" label="Xaridlar tarixi" sub="Oldingi to'lovlar" onClick={openPurchases} />
              </div>

              <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider px-3 mb-1.5">Hisobim</p>
              <div className="space-y-0.5">
                <MenuItem icon={Banknote} color="rose" label="Qarzlarim" sub="To'lanmagan xaridlar va muddatlar" onClick={openDebts} />
                <MenuItem icon={Wallet} color="green" label="Balansim" sub="Qarz, bonus, muddatlar" onClick={openBalance} />
                <MenuItem icon={CreditCard} color="violet" label="Loyallik kartam" sub="Shtrix kod va keshbek" onClick={openCard} />
              </div>
            </div>

            <div className="px-5 py-4 border-t border-slate-100 bg-white shrink-0">
              <p className="text-[11px] text-slate-300 text-center font-medium">E-Code orqali ishga tushirilgan</p>
            </div>
          </div>
        </div>
      )}

      {qtyProduct && (
        <QtyAmountSheet
          product={qtyProduct}
          initialQty={cart[qtyProduct.key] || 0}
          maxQty={allowOutOfStock ? null : Number(qtyProduct.available || 0)}
          onClose={() => setQtyProduct(null)}
          onSave={(q) => { setCartQty(qtyProduct.key, q); setQtyProduct(null) }}
        />
      )}

      {/* Mahsulot tafsiloti + qo'lda son kiritish oynasi */}
      {detailProduct && (
        <div className="fixed inset-0 z-50 flex items-end">
          <div className="absolute inset-0 bg-black/40" onClick={() => setDetailProduct(null)} />
          <div className="relative w-full bg-white rounded-t-3xl max-h-[88vh] flex flex-col animate-[slideUp_0.25s_ease-out] overflow-hidden">
            <div className="relative h-56 bg-slate-100 flex items-center justify-center shrink-0">
              {detailProduct.image_url ? (
                <img src={resolveMediaUrl(detailProduct.image_url)} alt={detailProduct.name} className="w-full h-full object-cover" />
              ) : (
                <Package className="w-12 h-12 text-slate-300" />
              )}
              <button
                onClick={() => toggleFavorite(detailProduct.id)}
                className={`absolute top-3 left-3 px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1 shadow-sm ${
                  favorites.includes(detailProduct.id) ? 'bg-amber-400 text-white' : 'bg-white/90 text-slate-700'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${favorites.includes(detailProduct.id) ? 'fill-current' : ''}`} />
                {favorites.includes(detailProduct.id) ? 'Sevimlida' : 'Sevimliga'}
              </button>
              <button
                onClick={() => setDetailProduct(null)}
                className="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/90 flex items-center justify-center shadow-sm"
              >
                <X className="w-4 h-4 text-slate-600" />
              </button>
            </div>

            <div className="p-5 space-y-3 overflow-y-auto">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  {detailProduct.category && (
                    <span className="text-[11px] font-semibold text-blue-600 uppercase tracking-wide">{detailProduct.category}</span>
                  )}
                  <h2 className="text-base font-bold text-slate-800">{detailProduct.name}</h2>
                  {detailProduct.barcode && (
                    <p className="text-[11px] text-slate-400 font-mono mt-0.5">{detailProduct.barcode}</p>
                  )}
                </div>
              </div>

              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="text-xl font-extrabold text-blue-600 tabular-nums">{fmt(detailProduct.price)} so'm</span>
                {Number(detailProduct.original_price || 0) > Number(detailProduct.price || 0) && (
                  <span className="text-sm text-slate-400 line-through tabular-nums">{fmt(detailProduct.original_price)} so'm</span>
                )}
                {detailProduct.promo_discount_label && (
                  <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-600 text-xs font-bold">{detailProduct.promo_discount_label}</span>
                )}
              </div>

              <p className="text-xs text-slate-500">
                Omborda: <strong>{fmt(detailProduct.available)} {detailProduct.unit || 'dona'}</strong>
              </p>

              {ordersEnabled && (
                <div className="pt-2 space-y-3 border-t border-slate-100">
                  {Array.isArray(detailProduct.units) && detailProduct.units.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {detailProduct.units.map(u => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => setDetailQty(String((parseInt(detailQty, 10) || 0) + Number(u.ratio || 1)))}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 text-xs font-semibold"
                        >
                          +{u.name} ({u.ratio} {detailProduct.unit || 'dona'})
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDetailQty(String(Math.max(0, (parseInt(detailQty, 10) || 0) - 1)))}
                      className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center text-slate-700 active:scale-95"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <input
                      type="number"
                      min={0}
                      max={allowOutOfStock ? 9999 : detailProduct.available}
                      value={detailQty}
                      onChange={e => setDetailQty(e.target.value)}
                      className="flex-1 h-10 px-3 rounded-xl border border-slate-200 text-center text-base font-bold text-slate-900 tabular-nums focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => setDetailQty(String((parseInt(detailQty, 10) || 0) + 1))}
                      className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center text-slate-700 active:scale-95"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {[5, 10, 20, 50].map(step => (
                      <button
                        key={step}
                        type="button"
                        onClick={() => setDetailQty(String((parseInt(detailQty, 10) || 0) + step))}
                        className="flex-1 py-1.5 rounded-lg bg-blue-50 text-blue-700 text-xs font-bold active:scale-95"
                      >
                        +{step}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setProductExactQty(detailProduct, detailQty)}
                    className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold flex items-center justify-between px-4 active:scale-[0.98]"
                  >
                    <span>Savatga saqlash</span>
                    <span className="tabular-nums">{fmt((parseInt(detailQty, 10) || 0) * Number(detailProduct.price || 0))} so'm</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* O'lcham tanlash: har o'lcham narxi, qoldig'i va savatdagi soni */}
      {sizeProduct && (
        <div className="fixed inset-0 z-50 flex items-end">
          <div className="absolute inset-0 bg-black/40" onClick={() => setSizeProduct(null)} />
          <div className="relative w-full bg-white rounded-t-3xl max-h-[80vh] flex flex-col animate-[slideUp_0.25s_ease-out]">
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-slate-100">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-800 truncate">{sizeProduct.name}</h2>
                <p className="text-xs text-slate-400">O'lchamni tanlang</p>
              </div>
              <button onClick={() => setSizeProduct(null)} className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-100 shrink-0">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-2">
              {sizeProduct.variants.map(v => {
                const key = `${sizeProduct.id}:${v.id}`
                const q = cart[key] || 0
                const canAdd = allowOutOfStock || q < v.available
                return (
                  <div key={v.id} className="flex items-center gap-3 py-3 border-b border-slate-50 last:border-0">
                    <div className="w-12 h-12 rounded-xl bg-slate-50 flex items-center justify-center shrink-0 overflow-hidden">
                      {(v.image_url || sizeProduct.image_url) ? (
                        <img src={resolveMediaUrl(v.image_url || sizeProduct.image_url)} alt={v.name} className="w-full h-full object-cover" />
                      ) : (
                        <Package className="w-5 h-5 text-slate-300" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-slate-800">{v.name}</p>
                      <p className="text-xs text-slate-500">{fmt(v.price)} so'm</p>
                      <p className={`text-[10px] ${v.available > 0 ? 'text-slate-400' : 'text-orange-500 font-medium'}`}>
                        {v.available > 0 ? `Qoldiq: ${fmt(v.available)} ta` : 'Tugagan'}
                      </p>
                    </div>
                    {ordersEnabled && (q === 0 ? (
                      <button
                        disabled={!canAdd}
                        onClick={() => addToCart({ key, available: v.available })}
                        className="px-3 py-1.5 bg-blue-500 disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-lg text-xs font-semibold flex items-center gap-1 active:scale-95"
                      >
                        <Plus className="w-3.5 h-3.5" /> Savatga
                      </button>
                    ) : (
                      <div className="flex items-center gap-2 bg-blue-50 rounded-lg px-1.5 py-1">
                        <button onClick={() => removeFromCart(key)} className="w-6 h-6 flex items-center justify-center text-blue-600 active:scale-90">
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-xs font-bold w-4 text-center text-blue-700">{q}</span>
                        <button disabled={!canAdd} onClick={() => addToCart({ key, available: v.available })} className="w-6 h-6 flex items-center justify-center text-blue-600 disabled:text-slate-300 active:scale-90">
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )
              })}
            </div>
            <div className="px-5 py-4 border-t border-slate-100">
              <button onClick={() => setSizeProduct(null)} className="w-full py-3 bg-blue-600 text-white rounded-xl text-sm font-bold active:scale-[0.98]">
                Tayyor
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cart drawer */}
      {showCart && (
        <div className="fixed inset-0 z-50 flex items-end">
          <div className="absolute inset-0 bg-black/40" onClick={() => !submitting && setShowCart(false)} />
          <div className="relative w-full bg-white rounded-t-3xl max-h-[85vh] flex flex-col animate-[slideUp_0.25s_ease-out]">
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-800">🛒 Savat</h2>
              <button onClick={() => !submitting && setShowCart(false)} className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            {success ? (
              <div className="flex flex-col items-center justify-center gap-3 py-16 px-6">
                <CheckCircle2 className="w-14 h-14 text-green-500" />
                <p className="text-base font-semibold text-slate-800">Buyurtma qabul qilindi!</p>
                <p className="text-sm text-slate-500 text-center">Do'kon xodimlari tez orada siz bilan bog'lanadi</p>
              </div>
            ) : cartItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-16 text-slate-400">
                <ShoppingCart className="w-10 h-10" />
                <p className="text-sm">Savat bo'sh</p>
              </div>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto px-5 py-3 space-y-3">
                  {cartItems.map(item => (
                    <div key={item.key} className="flex items-center gap-3 py-2 border-b border-slate-50 last:border-0">
                      <div className="w-12 h-12 rounded-xl bg-slate-50 flex items-center justify-center shrink-0 overflow-hidden">
                        {item.image_url ? (
                          <img src={resolveMediaUrl(item.image_url)} alt={item.name} className="w-full h-full object-cover" />
                        ) : (
                          <Package className="w-5 h-5 text-slate-300" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-slate-700 truncate">{item.name}</p>
                        <p className="text-xs text-slate-400">{fmt(item.price)} so'm × {fmt(item.qty)}{item.fractional ? ` ${item.unit}` : ''}{item.fractional ? ` = ${fmt(Math.round(item.price * item.qty))} so'm` : ''}</p>
                      </div>
                      {item.fractional ? (
                        <button onClick={() => setQtyProduct(item)} className="px-2.5 py-1.5 bg-slate-100 rounded-lg text-xs font-bold text-slate-700 active:scale-95">
                          {fmt(item.qty)} {item.unit}
                        </button>
                      ) : (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {wholesaleMode && (
                          <>
                            <button
                              onClick={() => addToCart(item, 5)}
                              className="px-2 py-1 rounded-md bg-blue-50 text-blue-700 text-[11px] font-bold active:scale-95"
                            >
                              +5
                            </button>
                            <button
                              onClick={() => addToCart(item, 10)}
                              className="px-2 py-1 rounded-md bg-blue-50 text-blue-700 text-[11px] font-bold active:scale-95"
                            >
                              +10
                            </button>
                          </>
                        )}
                        <div className="flex items-center gap-2 bg-slate-100 rounded-lg px-1.5 py-1">
                          <button onClick={() => removeFromCart(item.key)} className="w-6 h-6 flex items-center justify-center text-slate-600 active:scale-90">
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="text-xs font-bold w-6 text-center tabular-nums">{item.qty}</span>
                          <button onClick={() => addToCart(item)} className="w-6 h-6 flex items-center justify-center text-slate-600 active:scale-90">
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      )}
                    </div>
                  ))}
                </div>

                <div className="px-5 py-4 border-t border-slate-100 bg-white">
                  {/* Yetkazish / olib ketish tanlovi */}
                  <div className="flex gap-2 mb-3">
                    <button
                      onClick={() => setDeliveryType('pickup')}
                      className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-colors ${deliveryType === 'pickup' ? 'bg-blue-500 text-white border-blue-500' : 'bg-white text-slate-600 border-slate-200'}`}
                    >
                      🏬 Olib ketish
                    </button>
                    <button
                      onClick={() => setDeliveryType('delivery')}
                      className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-colors ${deliveryType === 'delivery' ? 'bg-blue-500 text-white border-blue-500' : 'bg-white text-slate-600 border-slate-200'}`}
                    >
                      🚚 Yetkazib berish
                    </button>
                  </div>

                  {/* T3.13: olib ketish filiali — bir nechta bo'lsa tanlov, bittada faqat manzil */}
                  {deliveryType === 'pickup' && multiBranch && (
                    <div className="mb-3 space-y-2">
                      {branches.map(b => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => changeBranch(b.id)}
                          className={`w-full text-left px-3 py-2 rounded-xl border text-xs transition-colors ${b.id === branchId ? 'border-blue-500 bg-blue-50' : 'border-slate-200 bg-white'}`}
                        >
                          <span className="font-semibold text-slate-800">{b.name}</span>
                          {b.address && <span className="block text-slate-500 mt-0.5">{b.address}</span>}
                          {b.phone && <span className="block text-slate-400 mt-0.5">{b.phone}</span>}
                        </button>
                      ))}
                    </div>
                  )}
                  {deliveryType === 'pickup' && !multiBranch && selectedBranch?.address && (
                    <div className="mb-3 px-3 py-2 rounded-xl bg-slate-50 text-xs text-slate-600">
                      📍 {selectedBranch.address}
                      {selectedBranch.phone && <span className="block text-slate-400 mt-0.5">{selectedBranch.phone}</span>}
                    </div>
                  )}

                  {deliveryType === 'delivery' && (
                    <div className="mb-3 space-y-2">
                      <textarea
                        value={deliveryAddress}
                        onChange={e => setDeliveryAddress(e.target.value)}
                        placeholder="Yetkazish manzili (ko'cha, uy, mo'ljal)..."
                        rows={2}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl outline-none focus:border-blue-400 resize-none"
                      />
                      <div className="flex gap-2">
                        <input
                          value={contactPhone}
                          onChange={e => setContactPhone(e.target.value)}
                          placeholder="Telefon raqam"
                          inputMode="tel"
                          className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-xl outline-none focus:border-blue-400"
                        />
                        <button
                          onClick={requestGeo}
                          disabled={geoBusy}
                          className={`px-3 py-2 rounded-xl text-xs font-semibold border whitespace-nowrap ${geoLoc ? 'bg-green-50 text-green-600 border-green-200' : 'bg-slate-50 text-slate-600 border-slate-200'}`}
                        >
                          {geoBusy ? '...' : geoLoc ? '📍 Biriktirildi ✓' : '📍 Joylashuv'}
                        </button>
                      </div>
                    </div>
                  )}

                  {orderError && (
                    <div className="mb-3 px-3 py-2 rounded-lg bg-red-50 text-red-600 text-xs">
                      {orderError}
                    </div>
                  )}
                  {deliveryType === 'delivery' && deliveryFee > 0 && (
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs text-slate-400">Yetkazib berish</span>
                      <span className="text-xs font-semibold text-slate-600">+{fmt(deliveryFee)} so'm</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-sm text-slate-500">Jami</span>
                    <span className="text-lg font-bold text-slate-800">{fmt(cartTotal + (deliveryType === 'delivery' ? deliveryFee : 0))} so'm</span>
                  </div>
                  <button
                    onClick={submitOrder}
                    disabled={submitting}
                    className="w-full py-3 bg-blue-500 hover:bg-blue-600 disabled:opacity-60 text-white rounded-xl font-semibold text-sm flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
                  >
                    {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                    {submitting ? 'Yuborilmoqda...' : 'Buyurtma berish'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Buyurtmalarim drawer */}
      {showOrders && (
        <div className="fixed inset-0 z-50 flex items-end">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowOrders(false)} />
          <div className="relative w-full bg-white rounded-t-3xl max-h-[85vh] flex flex-col animate-[slideUp_0.25s_ease-out]">
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-800">📋 Buyurtmalarim</h2>
              <button onClick={() => setShowOrders(false)} className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            {ordersLoading ? (
              <div className="flex items-center justify-center py-16">
                <Loader2 className="w-6 h-6 text-blue-500 animate-spin" />
              </div>
            ) : myOrders.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-16 text-slate-400">
                <ClipboardList className="w-10 h-10" />
                <p className="text-sm">Hali buyurtma yo'q</p>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto px-5 py-3 space-y-2 pb-6">
                {myOrders.map(order => {
                  const st = ORDER_STATUS[order.status] || ORDER_STATUS.pending
                  const StIcon = st.icon
                  return (
                    <div key={order.id} className="border border-slate-100 rounded-xl p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-800 truncate">{order.product_name}</p>
                          <p className="text-xs text-slate-400 mt-0.5">
                            {fmt(order.quantity)} {order.unit && order.unit !== 'dona' ? order.unit : 'ta'} × {fmt(order.unit_price)} so'm
                          </p>
                          <p className="text-[11px] text-slate-400 mt-1">{fmtDate(order.created_at)}</p>
                          {ordersEnabled && order.product_id && (
                            <button
                              onClick={() => repeatOrderRows([order])}
                              className="mt-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-50 text-blue-700 text-[11px] font-semibold active:scale-95"
                            >
                              <RotateCcw className="w-3 h-3" /> Qayta buyurtma
                            </button>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-sm font-bold text-slate-800">{fmt(order.total_amount)} so'm</p>
                          <span className={`mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${st.bg} ${st.text}`}>
                            <StIcon className="w-3 h-3" /> {st.label}
                          </span>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Qarzlarim drawer */}
      {showDebts && (
        <div className="fixed inset-0 z-50 flex items-end">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowDebts(false)} />
          <div className="relative w-full bg-white rounded-t-3xl max-h-[85vh] flex flex-col animate-[slideUp_0.25s_ease-out]">
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-800">Qarzlarim</h2>
              <button onClick={() => setShowDebts(false)} className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            {debtsLoading ? (
              <div className="flex items-center justify-center py-16">
                <Loader2 className="w-6 h-6 text-blue-500 animate-spin" />
              </div>
            ) : !debts ? (
              <div className="flex flex-col items-center justify-center gap-2 py-16 text-slate-400">
                <Banknote className="w-10 h-10" />
                <p className="text-sm">Ma'lumot topilmadi</p>
              </div>
            ) : !debts.has_debt ? (
              <div className="flex flex-col items-center justify-center gap-2 py-16 text-emerald-600">
                <CheckCircle2 className="w-10 h-10" />
                <p className="text-sm font-semibold">Sizda qarz yo'q</p>
                {debts.total < 0 && (
                  <p className="text-xs text-slate-500">Oldindan to'lov: {fmt(-debts.total)} so'm</p>
                )}
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 pb-6">
                <div className="rounded-2xl p-4 bg-red-50">
                  <p className="text-xs text-slate-500 mb-1">Umumiy qarz</p>
                  {Object.keys(debts.by_currency || {}).length > 0 ? (
                    Object.entries(debts.by_currency).map(([code, amt]) => (
                      <p key={code} className="text-xl font-extrabold text-red-600">
                        {fmtCur(amt, code)}
                      </p>
                    ))
                  ) : (
                    <p className="text-2xl font-extrabold text-red-600">{fmt(debts.total)} so'm</p>
                  )}
                  {debts.debt_limit > 0 && (
                    <p className="text-xs text-slate-400 mt-1">Limit: {fmt(debts.debt_limit)} so'm</p>
                  )}
                </div>

                {debts.unlinked > 0 && (
                  <div className="flex items-center justify-between text-sm bg-slate-50 rounded-xl px-3 py-3">
                    <span className="text-slate-600">Boshlang'ich / qo'lda kiritilgan qarz</span>
                    <span className="font-bold text-slate-800 shrink-0 ml-2">{fmt(debts.unlinked)} so'm</span>
                  </div>
                )}

                {debts.sales?.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-slate-500 mb-2">To'lanmagan xaridlar</p>
                    <div className="space-y-1.5">
                      {debts.sales.map(d => {
                        const overdue = d.days_left !== null && d.days_left < 0
                        const today = d.days_left === 0
                        const soon = d.days_left > 0 && d.days_left <= 3
                        const dueCls = overdue ? 'text-red-600' : today ? 'text-orange-600' : soon ? 'text-amber-600' : 'text-emerald-600'
                        return (
                          <div key={d.id} className="bg-slate-50 rounded-xl px-3 py-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs text-slate-500 truncate">
                                {d.created_at ? new Date(d.created_at).toLocaleDateString('uz-UZ') : ''} · №{d.number}
                              </span>
                              <span className="text-sm font-bold text-slate-800 shrink-0">
                                {fmtMulti(d.amounts) || fmtCur(d.amount, d.currency)}
                              </span>
                            </div>
                            {d.due_date && (
                              <p className={`text-[11px] mt-0.5 font-medium ${dueCls}`}>
                                Muddat {new Date(d.due_date).toLocaleDateString('uz-UZ')}
                                {overdue ? `: ${Math.abs(d.days_left)} kun o'tdi` : today ? ': bugun' : `: ${d.days_left} kun qoldi`}
                              </p>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Balans drawer */}
      {showBalance && (
        <div className="fixed inset-0 z-50 flex items-end">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowBalance(false)} />
          <div className="relative w-full bg-white rounded-t-3xl max-h-[85vh] flex flex-col animate-[slideUp_0.25s_ease-out]">
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-800">💰 Balansim</h2>
              <button onClick={() => setShowBalance(false)} className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            {balanceLoading ? (
              <div className="flex items-center justify-center py-16">
                <Loader2 className="w-6 h-6 text-blue-500 animate-spin" />
              </div>
            ) : !meData ? (
              <div className="flex flex-col items-center justify-center gap-2 py-16 text-slate-400">
                <Wallet className="w-10 h-10" />
                <p className="text-sm">Ma'lumot topilmadi</p>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 pb-6">
                <div className={`rounded-2xl p-4 ${meData.debt_balance > 0 ? 'bg-red-50' : 'bg-green-50'}`}>
                  <p className="text-xs text-slate-500 mb-1">Joriy qarz</p>
                  <p className={`text-2xl font-extrabold ${meData.debt_balance > 0 ? 'text-red-600' : 'text-green-600'}`}>
                    {fmt(meData.debt_balance)} so'm
                  </p>
                  {meData.debt_limit > 0 && (
                    <p className="text-xs text-slate-400 mt-1">Limit: {fmt(meData.debt_limit)} so'm</p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-amber-50 rounded-xl p-3">
                    <p className="text-[11px] text-amber-700 mb-1">⭐ Bonus</p>
                    <p className="text-base font-bold text-amber-700">{fmt(meData.bonus_balance)} so'm</p>
                  </div>
                  <div className="bg-blue-50 rounded-xl p-3">
                    <p className="text-[11px] text-blue-700 mb-1">🏆 Daraja</p>
                    <p className="text-base font-bold text-blue-700">{meData.tier || '—'}</p>
                  </div>
                  {meData.discount_percent > 0 && (
                    <div className="bg-violet-50 rounded-xl p-3">
                      <p className="text-[11px] text-violet-700 mb-1">🏷 Chegirma</p>
                      <p className="text-base font-bold text-violet-700">{meData.discount_percent}%</p>
                    </div>
                  )}
                  {meData.cashback_percent > 0 && (
                    <div className="bg-emerald-50 rounded-xl p-3">
                      <p className="text-[11px] text-emerald-700 mb-1">🔄 Keshbek</p>
                      <p className="text-base font-bold text-emerald-700">{meData.cashback_percent}%</p>
                    </div>
                  )}
                </div>

                {meData.debt_schedule?.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-slate-500 mb-2">📅 Qarz muddatlari</p>
                    <div className="space-y-1.5">
                      {meData.debt_schedule.map((d, i) => {
                        const overdue = d.days_left < 0
                        const today = d.days_left === 0
                        const soon = d.days_left > 0 && d.days_left <= 3
                        const dot = overdue ? '🔴' : today ? '🟠' : soon ? '🟡' : '🟢'
                        return (
                          <div key={i} className="flex items-center justify-between text-xs bg-slate-50 rounded-lg px-3 py-2">
                            <span>{dot} {new Date(d.due_date).toLocaleDateString('uz-UZ')}</span>
                            <span className="font-semibold">{fmt(d.amount)} so'm</span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}

                <button
                  onClick={openPurchases}
                  className="w-full py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <Receipt className="w-4 h-4" /> Oxirgi xaridlarim
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Kartam drawer */}
      {showCard && (
        <div className="fixed inset-0 z-50 flex items-end">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowCard(false)} />
          <div className="relative w-full bg-white rounded-t-3xl max-h-[85vh] flex flex-col animate-[slideUp_0.25s_ease-out]">
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-800">🎫 Mening kartam</h2>
              <button onClick={() => setShowCard(false)} className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            {!meData ? (
              <div className="flex items-center justify-center py-16">
                <Loader2 className="w-6 h-6 text-blue-500 animate-spin" />
              </div>
            ) : (
              <div className="px-5 py-5 pb-8">
                <div className="rounded-2xl p-5 bg-gradient-to-br from-blue-600 to-indigo-700 text-white shadow-lg">
                  <p className="text-xs text-blue-100 mb-4">{shopName}</p>
                  <p className="text-xl font-mono tracking-widest mb-1">
                    {(meData.card_number || '').replace(/(\d{4})(?=\d)/g, '$1 ')}
                  </p>
                  <div className="flex items-center justify-between mt-4">
                    <p className="text-sm font-medium">{meData.name}</p>
                    {meData.cashback_percent > 0 && (
                      <p className="text-xs bg-white/20 rounded-full px-2 py-1">🔄 {meData.cashback_percent}%</p>
                    )}
                  </div>
                </div>

                <button
                  onClick={copyCardNumber}
                  className="w-full mt-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <Copy className="w-4 h-4" /> {copied ? 'Nusxalandi!' : 'Raqamni nusxalash'}
                </button>
                <p className="text-xs text-slate-400 text-center mt-3">
                  Kassirga shu karta raqamini ko'rsating — naqd pul yig'asiz
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Xaridlar tarixi drawer */}
      {showPurchases && (
        <div className="fixed inset-0 z-50 flex items-end">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowPurchases(false)} />
          <div className="relative w-full bg-white rounded-t-3xl max-h-[85vh] flex flex-col animate-[slideUp_0.25s_ease-out]">
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-800">🧾 Xaridlarim</h2>
              <div className="flex items-center gap-2">
                {purchases.length > 0 && (
                  <button
                    onClick={exportPurchasesExcel}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold rounded-lg transition-colors"
                    title="Excelga yuklab olish"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Excel
                  </button>
                )}
                <button onClick={() => setShowPurchases(false)} className="w-8 h-8 shrink-0 flex items-center justify-center rounded-full bg-slate-100">
                  <X className="w-4 h-4 text-slate-500" />
                </button>
              </div>
            </div>

            {purchasesLoading ? (
              <div className="flex items-center justify-center py-16">
                <Loader2 className="w-6 h-6 text-blue-500 animate-spin" />
              </div>
            ) : purchases.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-16 text-slate-400">
                <Receipt className="w-10 h-10" />
                <p className="text-sm">Xarid tarixi yo'q</p>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto px-5 py-3 space-y-2 pb-6">
                {purchases.map(p => (
                  <div key={p.id} className="flex items-center justify-between border border-slate-100 rounded-xl px-3 py-2.5">
                    <div>
                      <p className="text-sm font-semibold text-slate-800">{fmtMulti(p.amounts) || `${fmt(p.total_amount)} so'm`}</p>
                      {fmtMulti(p.debts) && <p className="text-[11px] text-red-500 mt-0.5">Qarz: {fmtMulti(p.debts)}</p>}
                      <p className="text-[11px] text-slate-400 mt-0.5">{fmtDate(p.created_at)}</p>
                      {p.debt_due_date && (
                        <p className="text-[11px] text-red-500 mt-0.5">Muddat: {new Date(p.debt_due_date).toLocaleDateString('uz-UZ')}</p>
                      )}
                    </div>
                    <span className="text-[11px] px-2 py-1 rounded-full bg-slate-100 text-slate-600 font-medium">
                      {p.payment_type}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <style>{`
        @keyframes slideUp { from { transform: translateY(100%); } to { transform: translateY(0); } }
        @keyframes slideInLeft { from { transform: translateX(-100%); } to { transform: translateX(0); } }
        .no-scrollbar::-webkit-scrollbar { display: none; }
        .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>
    </div>
  )
}
