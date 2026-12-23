import { lazy, Suspense, useEffect } from 'react'
import { BrowserRouter, HashRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { AuthProvider } from './context/AuthContext'
import { BranchProvider } from './context/BranchContext'
import PrivateRoute from './components/PrivateRoute'
import { ROLE_GROUPS, ROLES } from './constants/roles'
import Toast from './components/Toast'
import { Toaster } from 'react-hot-toast'
import Login from './pages/Login'
import AdminLayout from './components/AdminLayout'
import FeatureGate from './components/FeatureGate'
import useCompanyFeatures from './hooks/useCompanyFeatures'

// Lazy-loaded pages — faqat kerak bo'lganda yuklanadi
const Products        = lazy(() => import('./pages/admin/Products'))
const Purchases       = lazy(() => import('./pages/admin/Purchases'))
const Warehouse       = lazy(() => import('./pages/admin/Warehouse'))
const Alerts          = lazy(() => import('./pages/admin/Alerts'))
const InventoryCounts = lazy(() => import('./pages/admin/InventoryCounts'))
const Finance         = lazy(() => import('./pages/admin/Finance'))
const Reports         = lazy(() => import('./pages/admin/Reports'))
const Customers       = lazy(() => import('./pages/admin/Customers'))
const Promotions      = lazy(() => import('./pages/admin/Promotions'))
const CustomerDetail  = lazy(() => import('./pages/admin/CustomerDetail'))
const SupplierDetail  = lazy(() => import('./pages/admin/SupplierDetail'))
// const SotuvMijozlar   = lazy(() => import('./pages/admin/SotuvMijozlar'))
const UlgurjiSotuv   = lazy(() => import('./pages/admin/UlgurjiSotuv'))
const PosKassa        = lazy(() => import('./pages/admin/PosKassa'))
const PosReturn       = lazy(() => import('./pages/admin/PosReturn'))
const Operations      = lazy(() => import('./pages/admin/Operations'))
const Settings        = lazy(() => import('./pages/admin/Settings'))
const KirimTolovlar   = lazy(() => import('./pages/admin/KirimTolovlar'))
const ChiqimTolovlar  = lazy(() => import('./pages/admin/ChiqimTolovlar'))
const Kassa           = lazy(() => import('./pages/admin/Kassa'))
const MobileDashboard = lazy(() => import('./pages/admin/MobileDashboard'))
const Employees       = lazy(() => import('./pages/admin/Users'))
const Shifts          = lazy(() => import('./pages/admin/Shifts'))
const SuperAdmin      = lazy(() => import('./pages/admin/SuperAdmin'))
const AgentsPage      = lazy(() => import('./pages/admin/SuperAdmin').then(m => ({ default: m.AgentsPage })))
const Ombor           = lazy(() => import('./pages/admin/Ombor'))
const Production      = lazy(() => import('./pages/admin/Production'))
const AuditLogs       = lazy(() => import('./pages/admin/AuditLogs'))
const Logistics       = lazy(() => import('./pages/admin/Logistics'))
const FieldStaff      = lazy(() => import('./pages/admin/FieldStaff'))
const SFA             = lazy(() => import('./pages/admin/SFA'))
const Filiallar       = lazy(() => import('./pages/admin/Filiallar'))
const BranchPlans     = lazy(() => import('./pages/admin/BranchPlans'))  // T4.7
const Approvals       = lazy(() => import('./pages/admin/Approvals'))  // T4.6
const PaymentReconciliation = lazy(() => import('./pages/admin/PaymentReconciliation'))  // T3.18
const PharmacyHub     = lazy(() => import('./pages/admin/PharmacyHub'))  // D4.6
// R1: menyu Mahsulotlar sahifasining "Menyu va tex kartalar" tabida; eski manzil yo'naltiriladi (bo'lim hash'i saqlanadi)
function MenuToProducts() {
  const loc = useLocation()
  return <Navigate to={`/admin/products?tab=menu${loc.hash || ''}`} replace />
}
const RestaurantFloor = lazy(() => import('./pages/admin/restaurant/RestaurantFloor'))  // R2
const RestaurantOrders = lazy(() => import('./pages/admin/restaurant/RestaurantOrders'))  // R3
const RestaurantReports = lazy(() => import('./pages/admin/restaurant/RestaurantReports'))  // 12-bo'lim
const RestaurantKds = lazy(() => import('./pages/admin/restaurant/RestaurantKds'))  // R4.2
const RestaurantPrintStation = lazy(() => import('./pages/admin/restaurant/RestaurantPrintStation'))  // R4.1
const RestaurantStopList = lazy(() => import('./pages/admin/restaurant/RestaurantStopList'))  // R1.5
const RestaurantProduction = lazy(() => import('./pages/admin/restaurant/RestaurantProduction'))  // R7.2
const RestaurantFoodCost = lazy(() => import('./pages/admin/restaurant/RestaurantFoodCost'))  // R7.5
const RestaurantReservations = lazy(() => import('./pages/admin/restaurant/RestaurantReservations'))  // R8.1
const RestaurantDashboard = lazy(() => import('./pages/admin/restaurant/RestaurantDashboard'))  // bosh sahifa
const RestaurantTerminals = lazy(() => import('./pages/admin/restaurant/RestaurantTerminals'))  // R6.1
const RestaurantDelivery = lazy(() => import('./pages/admin/restaurant/RestaurantDelivery'))  // R8.2
const RestaurantQr = lazy(() => import('./pages/admin/restaurant/RestaurantQr'))  // R8.3
const RestaurantMenuPeriods = lazy(() => import('./pages/admin/restaurant/RestaurantMenuPeriods'))  // R1.6
const QrMenu = lazy(() => import('./pages/QrMenu'))  // R8.3: stol QR menyusi (ochiq)
const Kiosk = lazy(() => import('./pages/Kiosk'))  // fast-food: o'zi buyurtma berish kiosk
const OrderBoard = lazy(() => import('./pages/OrderBoard'))  // fast-food: buyurtma raqami ekrani
const WaiterApp = lazy(() => import('./pages/waiter/WaiterApp'))  // R6.1: ofitsiant plansheti (PIN bilan)
const Tariflar        = lazy(() => import('./pages/admin/Tariflar'))
const MarketplaceAgents = lazy(() => import('./pages/admin/MarketplaceAgents'))
const UzumMarket        = lazy(() => import('./pages/admin/UzumMarket'))
const AICopilot       = lazy(() => import('./pages/admin/EcodeAI'))
const TgMarketing     = lazy(() => import('./pages/admin/TgMarketing'))
const Register        = lazy(() => import('./pages/Register'))
// Tezlik: kam ochiladigan sahifalar asosiy bundle'dan chiqarildi
const PosLogin        = lazy(() => import('./pages/PosLogin'))
const RegisterCompany = lazy(() => import('./pages/RegisterCompany'))
const Landing         = lazy(() => import('./pages/Landing'))
const VebSaytlar      = lazy(() => import('./pages/VebSaytlar'))
const TelegramBotlar  = lazy(() => import('./pages/TelegramBotlar'))
const NoyobDasturlar  = lazy(() => import('./pages/NoyobDasturlar'))
const ChaqqonPro      = lazy(() => import('./pages/ChaqqonPro'))
const Integratsiyalar  = lazy(() => import('./pages/Integratsiyalar'))
const Aloqa           = lazy(() => import('./pages/Aloqa'))
const BizHaqimizda    = lazy(() => import('./pages/BizHaqimizda'))
const Yangiliklar     = lazy(() => import('./pages/Yangiliklar'))
const Profile         = lazy(() => import('./pages/admin/Profile'))
const NotFound        = lazy(() => import('./pages/NotFound'))
const TelegramShop    = lazy(() => import('./pages/TelegramShop'))
const CourierApp      = lazy(() => import('./pages/CourierApp'))
const Privacy         = lazy(() => import('./pages/Privacy'))
const Oferta          = lazy(() => import('./pages/Oferta'))

// Moliya/kassa sahifalari: backend (kassa.py, finance.py) bilan mos — FINANCE_ACCESS + super_admin
const FINANCE_ROUTE_ROLES = [...ROLE_GROUPS.FINANCE_ACCESS, ROLES.SUPER_ADMIN]
// T3.1: Sozlamalar va Filiallar — faqat yuqori boshqaruv (kassir/menejer URL ochsa /admin ga qaytadi)
const MANAGEMENT_ROUTE_ROLES = [...ROLE_GROUPS.MANAGEMENT, ROLES.SUPER_ADMIN]
// D4.6: Dorixona markazi — backend pharmacy_* routerlari bilan mos (admin/direktor/menejer/buxgalter/omborchi)
const PHARMACY_ROUTE_ROLES = [...ROLE_GROUPS.OPS_ACCESS, ROLES.SUPER_ADMIN]
// R1: restoran sahifalari (backend: restaurant_menu READ_ROLES)
const RESTAURANT_ROUTE_ROLES = [...ROLE_GROUPS.WAREHOUSE_ACCESS, ROLES.ACCOUNTANT, ROLES.SUPER_ADMIN]

// Sahifa almashinayotganda ko'rinadigan loading spinner
function PageLoader() {
  return (
    <div className="flex items-center justify-center h-64">
      <div className="relative">
        <div className="w-10 h-10 border-4 border-blue-100 rounded-full" />
        <div className="absolute inset-0 w-10 h-10 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
      </div>
    </div>
  )
}

function AdminIndex() {
  // R0.4/R3: restoran korxonasi bosh sahifasi zal buyurtmalari (ulgurji sotuv ekrani restoranda yo'q)
  const features = useCompanyFeatures()
  if (features === null) return <PageLoader />
  return <Navigate to={features.restaurant ? "restaurant/orders" : "sotuv"} replace />
}

// R0.4: savdoga xos sahifa restoran korxonasida ochilmaydi (eski havola yoki /admin/sotuv ga yo'naltirish bo'lsa)
function RetailOnly({ children }) {
  const features = useCompanyFeatures()
  if (features === null) return <PageLoader />
  if (features.restaurant) return <Navigate to="/admin/restaurant/orders" replace />
  return children
}

function DocsRedirect() {
  useEffect(() => {
    window.location.replace('/api/docs')
  }, [])
  return (
    <div className="flex items-center justify-center min-h-screen bg-slate-900 text-white">
      <div className="text-center">
        <div className="w-10 h-10 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
        <p className="text-slate-300">API Hujjatlariga yo'naltirilmoqda...</p>
      </div>
    </div>
  )
}

export default function App() {
  const Router = window.location.protocol === 'file:' ? HashRouter : BrowserRouter

  return (
    <Router>
      <Toaster position="top-right" toastOptions={{ duration: 4000 }} />
      <Toast />
      <AuthProvider>
        <BranchProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/waiter" element={<Suspense fallback={<PageLoader />}><WaiterApp /></Suspense>} />
          <Route path="/pos-login" element={<Suspense fallback={<PageLoader />}><PosLogin /></Suspense>} />
          <Route path="/register" element={<Suspense fallback={<PageLoader />}><RegisterCompany /></Suspense>} />
          <Route path="/shop" element={<Suspense fallback={<PageLoader />}><TelegramShop /></Suspense>} />
          <Route path="/m/:token" element={<Suspense fallback={<PageLoader />}><QrMenu /></Suspense>} />
          <Route path="/kiosk" element={<Suspense fallback={<PageLoader />}><Kiosk /></Suspense>} />
          <Route path="/board" element={<Suspense fallback={<PageLoader />}><OrderBoard /></Suspense>} />
          <Route path="/courier-app" element={<Suspense fallback={<PageLoader />}><CourierApp /></Suspense>} />

          <Route path="/admin" element={
            <PrivateRoute roles={ROLE_GROUPS.ALL_STAFF}>
              <AdminLayout />
            </PrivateRoute>
          }>
            <Route index element={<AdminIndex />} />
            <Route path="products" element={<Suspense fallback={<PageLoader />}><Products /></Suspense>} />
            <Route path="profile" element={<Suspense fallback={<PageLoader />}><Profile /></Suspense>} />
            <Route path="purchases" element={<Suspense fallback={<PageLoader />}><Purchases /></Suspense>} />
            <Route path="warehouse" element={<Suspense fallback={<PageLoader />}><Warehouse /></Suspense>} />
            <Route path="alerts" element={<Suspense fallback={<PageLoader />}><Alerts /></Suspense>} />
            <Route path="inventory-counts" element={<Suspense fallback={<PageLoader />}><InventoryCounts /></Suspense>} />
            <Route path="finance" element={<PrivateRoute roles={FINANCE_ROUTE_ROLES}><Suspense fallback={<PageLoader />}><Finance /></Suspense></PrivateRoute>} />
            <Route path="kirim-tolovlar" element={<PrivateRoute roles={FINANCE_ROUTE_ROLES}><Suspense fallback={<PageLoader />}><KirimTolovlar /></Suspense></PrivateRoute>} />
            <Route path="chiqim-tolovlar" element={<PrivateRoute roles={FINANCE_ROUTE_ROLES}><Suspense fallback={<PageLoader />}><ChiqimTolovlar /></Suspense></PrivateRoute>} />
            <Route path="kassa" element={<PrivateRoute roles={FINANCE_ROUTE_ROLES}><Suspense fallback={<PageLoader />}><Kassa /></Suspense></PrivateRoute>} />
            <Route path="reports" element={<Suspense fallback={<PageLoader />}><Reports /></Suspense>} />
            <Route path="customers/:customerId" element={<Suspense fallback={<PageLoader />}><CustomerDetail /></Suspense>} />
            <Route path="suppliers/:supplierId" element={<Suspense fallback={<PageLoader />}><SupplierDetail /></Suspense>} />
            <Route path="customers" element={<Suspense fallback={<PageLoader />}><Customers /></Suspense>} />
            <Route path="distributors" element={<RetailOnly><FeatureGate feature="distribution"><Suspense fallback={<PageLoader />}><Customers key="distributors" initialTab="distributors" /></Suspense></FeatureGate></RetailOnly>} />
            <Route path="orders" element={<Navigate to="/admin/customers" replace />} />
            <Route path="promotions" element={<RetailOnly><Suspense fallback={<PageLoader />}><Promotions /></Suspense></RetailOnly>} />
            <Route path="tg-marketing" element={<PrivateRoute roles={MANAGEMENT_ROUTE_ROLES}><RetailOnly><Suspense fallback={<PageLoader />}><TgMarketing /></Suspense></RetailOnly></PrivateRoute>} />
            <Route path="sotuv" element={<RetailOnly><Suspense fallback={<PageLoader />}><UlgurjiSotuv /></Suspense></RetailOnly>} />
            <Route path="pos-kassa" element={<RetailOnly><Suspense fallback={<PageLoader />}><PosKassa /></Suspense></RetailOnly>} />
            <Route path="pos-return" element={<Suspense fallback={<PageLoader />}><PosReturn /></Suspense>} />
            <Route path="operations" element={<Suspense fallback={<PageLoader />}><Operations /></Suspense>} />
            <Route path="settings" element={<PrivateRoute roles={MANAGEMENT_ROUTE_ROLES}><Suspense fallback={<PageLoader />}><Settings /></Suspense></PrivateRoute>} />
            <Route path="mobile" element={<Suspense fallback={<PageLoader />}><MobileDashboard /></Suspense>} />
            <Route path="employees" element={<Suspense fallback={<PageLoader />}><Employees /></Suspense>} />
            <Route path="shifts" element={<Suspense fallback={<PageLoader />}><Shifts /></Suspense>} />
            <Route path="super-admin" element={<Suspense fallback={<PageLoader />}><SuperAdmin /></Suspense>} />
            <Route path="agents" element={<Suspense fallback={<PageLoader />}><AgentsPage /></Suspense>} />
            <Route path="ombor" element={<Suspense fallback={<PageLoader />}><Ombor /></Suspense>} />
            {/* D4.6: Dorixona markazi — faqat pharmacy moduli yoqilgan korxonada */}
            <Route path="restaurant/terminals" element={<PrivateRoute roles={ROLE_GROUPS.POS_ACCESS}><FeatureGate feature="restaurant"><Suspense fallback={<PageLoader />}><RestaurantTerminals /></Suspense></FeatureGate></PrivateRoute>} />
            <Route path="restaurant/stop-list" element={<PrivateRoute roles={RESTAURANT_ROUTE_ROLES}><FeatureGate feature="restaurant"><Suspense fallback={<PageLoader />}><RestaurantStopList /></Suspense></FeatureGate></PrivateRoute>} />
            <Route path="restaurant/production" element={<PrivateRoute roles={RESTAURANT_ROUTE_ROLES}><FeatureGate feature="restaurant"><Suspense fallback={<PageLoader />}><RestaurantProduction /></Suspense></FeatureGate></PrivateRoute>} />
            <Route path="restaurant/food-cost" element={<PrivateRoute roles={RESTAURANT_ROUTE_ROLES}><FeatureGate feature="restaurant"><Suspense fallback={<PageLoader />}><RestaurantFoodCost /></Suspense></FeatureGate></PrivateRoute>} />
            <Route path="restaurant/menu-periods" element={<PrivateRoute roles={RESTAURANT_ROUTE_ROLES}><FeatureGate feature="restaurant"><Suspense fallback={<PageLoader />}><RestaurantMenuPeriods /></Suspense></FeatureGate></PrivateRoute>} />
            <Route path="restaurant/qr" element={<PrivateRoute roles={RESTAURANT_ROUTE_ROLES}><FeatureGate feature="restaurant"><Suspense fallback={<PageLoader />}><RestaurantQr /></Suspense></FeatureGate></PrivateRoute>} />
            <Route path="restaurant/delivery" element={<PrivateRoute roles={RESTAURANT_ROUTE_ROLES}><FeatureGate feature="restaurant"><Suspense fallback={<PageLoader />}><RestaurantDelivery /></Suspense></FeatureGate></PrivateRoute>} />
            <Route path="restaurant/reservations" element={<PrivateRoute roles={RESTAURANT_ROUTE_ROLES}><FeatureGate feature="restaurant"><Suspense fallback={<PageLoader />}><RestaurantReservations /></Suspense></FeatureGate></PrivateRoute>} />
            <Route path="restaurant/dashboard" element={<PrivateRoute roles={RESTAURANT_ROUTE_ROLES}><FeatureGate feature="restaurant"><Suspense fallback={<PageLoader />}><RestaurantDashboard /></Suspense></FeatureGate></PrivateRoute>} />
            <Route path="restaurant/print" element={<PrivateRoute roles={RESTAURANT_ROUTE_ROLES}><FeatureGate feature="restaurant"><Suspense fallback={<PageLoader />}><RestaurantPrintStation /></Suspense></FeatureGate></PrivateRoute>} />
            <Route path="restaurant/kds" element={<PrivateRoute roles={RESTAURANT_ROUTE_ROLES}><FeatureGate feature="restaurant"><Suspense fallback={<PageLoader />}><RestaurantKds /></Suspense></FeatureGate></PrivateRoute>} />
            <Route path="restaurant/reports" element={<PrivateRoute roles={[...ROLE_GROUPS.REPORTS_ACCESS, ROLES.SUPER_ADMIN]}><FeatureGate feature="restaurant"><Suspense fallback={<PageLoader />}><RestaurantReports /></Suspense></FeatureGate></PrivateRoute>} />
            <Route path="restaurant/orders" element={<PrivateRoute roles={RESTAURANT_ROUTE_ROLES}><FeatureGate feature="restaurant"><Suspense fallback={<PageLoader />}><RestaurantOrders /></Suspense></FeatureGate></PrivateRoute>} />
            <Route path="restaurant/floor" element={<PrivateRoute roles={RESTAURANT_ROUTE_ROLES}><FeatureGate feature="restaurant"><Suspense fallback={<PageLoader />}><RestaurantFloor /></Suspense></FeatureGate></PrivateRoute>} />
            {/* Menyu va tex kartalar endi Mahsulotlar sahifasida (bitta joy): eski havola u yerga olib boradi */}
            <Route path="restaurant/menu" element={<MenuToProducts />} />
            <Route path="pharmacy" element={<PrivateRoute roles={PHARMACY_ROUTE_ROLES}><RetailOnly><FeatureGate feature="pharmacy"><Suspense fallback={<PageLoader />}><PharmacyHub /></Suspense></FeatureGate></RetailOnly></PrivateRoute>} />
            <Route path="production" element={<RetailOnly><FeatureGate feature="manufacturing"><Suspense fallback={<PageLoader />}><Production /></Suspense></FeatureGate></RetailOnly>} />
            {/* T1.19: audit jurnali — faqat admin/director (+ super_admin) */}
            <Route path="audit-logs" element={<PrivateRoute roles={[...ROLE_GROUPS.MANAGEMENT, ROLES.SUPER_ADMIN]}><Suspense fallback={<PageLoader />}><AuditLogs /></Suspense></PrivateRoute>} />
            <Route path="logistics" element={<RetailOnly><FeatureGate feature="distribution"><Suspense fallback={<PageLoader />}><Logistics /></Suspense></FeatureGate></RetailOnly>} />
            <Route path="sfa" element={<RetailOnly><FeatureGate feature="distribution"><Suspense fallback={<PageLoader />}><SFA /></Suspense></FeatureGate></RetailOnly>} />
            <Route path="field-staff" element={<FeatureGate feature="distribution"><Suspense fallback={<PageLoader />}><SFA /></Suspense></FeatureGate>} />
            <Route path="filiallar" element={<PrivateRoute roles={MANAGEMENT_ROUTE_ROLES}><Suspense fallback={<PageLoader />}><Filiallar /></Suspense></PrivateRoute>} />
            {/* T4.7: filial savdo rejasi va reyting — hisobot rollari (backend: REPORT_ROLES) */}
            {/* T4.6: tasdiqlash so'rovlari va qoidalari — admin/director/menejer (kassir faqat o'z so'rovlarini ko'radi) */}
            <Route path="approvals" element={<PrivateRoute roles={[...ROLE_GROUPS.POS_ACCESS, ROLES.ACCOUNTANT, ROLES.CASHIER, ROLES.SUPER_ADMIN]}><Suspense fallback={<PageLoader />}><Approvals /></Suspense></PrivateRoute>} />
            <Route path="branch-plans" element={<PrivateRoute roles={[...ROLE_GROUPS.REPORTS_ACCESS, ROLES.SUPER_ADMIN]}><Suspense fallback={<PageLoader />}><BranchPlans /></Suspense></PrivateRoute>} />
            {/* T3.18: to'lovlarni provayder ko'chirmasi bilan solishtirish — alohida sahifa (backend: RECON_ROLES) */}
            <Route path="payment-reconciliation" element={<PrivateRoute roles={[...ROLE_GROUPS.REPORTS_ACCESS, ROLES.SUPER_ADMIN]}><Suspense fallback={<PageLoader />}><div className="bg-white border border-slate-200 rounded-2xl shadow-sm m-4"><PaymentReconciliation /></div></Suspense></PrivateRoute>} />
            <Route path="tariflar" element={<Suspense fallback={<PageLoader />}><Tariflar /></Suspense>} />
            <Route path="marketplace-agents" element={<PrivateRoute roles={ROLE_GROUPS.MANAGEMENT}><RetailOnly><FeatureGate feature="marketplace_agents"><Suspense fallback={<PageLoader />}><MarketplaceAgents /></Suspense></FeatureGate></RetailOnly></PrivateRoute>} />
            <Route path="uzum-market" element={<PrivateRoute roles={MANAGEMENT_ROUTE_ROLES}><RetailOnly><FeatureGate feature="uzum_market"><Suspense fallback={<PageLoader />}><UzumMarket /></Suspense></FeatureGate></RetailOnly></PrivateRoute>} />
            <Route path="ai-copilot" element={<Suspense fallback={<PageLoader />}><AICopilot /></Suspense>} />
            <Route path="ecode-ai" element={<Suspense fallback={<PageLoader />}><AICopilot /></Suspense>} />
            <Route path="ai" element={<Suspense fallback={<PageLoader />}><AICopilot /></Suspense>} />
            <Route path="employees/create" element={
              <PrivateRoute roles={MANAGEMENT_ROUTE_ROLES}>
                <Suspense fallback={<PageLoader />}><Register /></Suspense>
              </PrivateRoute>
            } />
          </Route>
          
          <Route path="/" element={
            window.location.hostname.startsWith('savdo.') || window.location.hostname.includes('biznes') || window.location.hostname.includes('localhost') 
            ? <Navigate to={localStorage.getItem('access_token') ? "/admin/sotuv" : "/login"} replace /> 
            : <Suspense fallback={<PageLoader />}><Landing /></Suspense>
          } />
          <Route path="/veb-saytlar" element={<Suspense fallback={<PageLoader />}><VebSaytlar /></Suspense>} />
          <Route path="/erp-tizim" element={<Suspense fallback={<PageLoader />}><Landing /></Suspense>} />
          <Route path="/telegram-botlar" element={<Suspense fallback={<PageLoader />}><TelegramBotlar /></Suspense>} />
          <Route path="/noyob-dasturlar" element={<Suspense fallback={<PageLoader />}><NoyobDasturlar /></Suspense>} />
          <Route path="/chaqqon-pro" element={<Suspense fallback={<PageLoader />}><ChaqqonPro /></Suspense>} />
          <Route path="/integratsiyalar" element={<Suspense fallback={<PageLoader />}><Integratsiyalar /></Suspense>} />
          <Route path="/biz-haqimizda" element={<Suspense fallback={<PageLoader />}><BizHaqimizda /></Suspense>} />
          <Route path="/yangiliklar" element={<Suspense fallback={<PageLoader />}><Yangiliklar /></Suspense>} />
          <Route path="/aloqa" element={<Suspense fallback={<PageLoader />}><Aloqa /></Suspense>} />
          <Route path="/maxfiylik-siyosati" element={<Suspense fallback={<PageLoader />}><Privacy /></Suspense>} />
          <Route path="/oferta" element={<Suspense fallback={<PageLoader />}><Oferta /></Suspense>} />
          <Route path="/docs" element={<DocsRedirect />} />
          <Route path="/api/docs" element={<DocsRedirect />} />
          <Route path="/redoc" element={<DocsRedirect />} />
          <Route path="/api/redoc" element={<DocsRedirect />} />
          <Route path="*" element={<Suspense fallback={<PageLoader />}><NotFound /></Suspense>} />
        </Routes>
        </BranchProvider>
      </AuthProvider>
    </Router>
  )
}