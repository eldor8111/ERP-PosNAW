import { useState, useEffect, useCallback, useRef } from 'react';
import toast from 'react-hot-toast';
import {
  RefreshCw,
  Link2,
  Package,
  ShoppingBag,
  Settings,
  FileText,
  CheckCircle2,
  XCircle,
  Send,
  Plus,
  Trash2,
  Search,
  Printer,
  RotateCcw,
  TrendingUp,
  HelpCircle,
  Truck,
  Sparkles,
  Copy,
  Warehouse,
  QrCode,
  AlertTriangle,
  KeyRound,
  Clock,
  Eye,
  ListChecks,
  Download,
  ExternalLink,
  Target,
  GraduationCap,
} from 'lucide-react';
import api from '../../api/axios';
import { useLang } from '../../context/LangContext';
import UzumAnalyticsTab from './uzum/UzumAnalyticsTab';
import UzumDiscrepancyTab from './uzum/UzumDiscrepancyTab';
import UzumAcademyTab from './uzum/UzumAcademyTab';

const fmt = (v) => Number(v || 0).toLocaleString('uz-UZ', { maximumFractionDigits: 2 });

const ORDER_STATUS_STYLE = {
  CREATED: 'bg-blue-100 text-blue-800',
  PACKING: 'bg-amber-100 text-amber-800',
  PENDING_DELIVERY: 'bg-indigo-100 text-indigo-800',
  DELIVERING: 'bg-purple-100 text-purple-800',
  DELIVERED: 'bg-emerald-100 text-emerald-800',
  COMPLETED: 'bg-emerald-100 text-emerald-800',
  CANCELED: 'bg-red-100 text-red-800',
  RETURNED: 'bg-rose-100 text-rose-800',
};

export default function UzumMarket() {
  const { t } = useLang();
  const [tab, setTab] = useState('catalog'); // catalog | orders | returns | fbo | discrepancy | analytics | settings | logs
  const [connections, setConnections] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [activeConnId, setActiveConnId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState('');
  const [confirmDialog, setConfirmDialog] = useState(null); // { title, message, confirmLabel, onConfirm }

  // Modals
  const [showCreate, setShowCreate] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: 'Uzum Market',
    api_token: '',
    is_sandbox: false,
    default_warehouse_id: '',
    price_source: 'sale_price',
    auto_sync_stocks: true,
    auto_pull_orders: true,
  });

  // Catalog / SKU maps
  const [skuMaps, setSkuMaps] = useState([]);
  const [skuPage, setSkuPage] = useState(1);
  const [skuTotal, setSkuTotal] = useState(0);
  const [skuSearch, setSkuSearch] = useState('');
  const [mappedFilter, setMappedFilter] = useState('all');
  const [skuLoading, setSkuLoading] = useState(false);
  const [selectedSkuIds, setSelectedSkuIds] = useState([]);
  const [showBarcodeModal, setShowBarcodeModal] = useState(false);
  const [barcodeTypes, setBarcodeTypes] = useState([]);
  const [selectedBarcodeTypeId, setSelectedBarcodeTypeId] = useState('');
  const [barcodeAmounts, setBarcodeAmounts] = useState({});

  // Identifier / Markirovka modal
  const [identifierOrder, setIdentifierOrder] = useState(null);
  const [identifierValues, setIdentifierValues] = useState({});

  // Sverka / Discrepancy report
  const [discrepancy, setDiscrepancy] = useState(null);
  const [discrepancyLoading, setDiscrepancyLoading] = useState(false);

  // Manual product link modal
  const [linkTarget, setLinkTarget] = useState(null);
  const [prodQuery, setProdQuery] = useState('');
  const [prodResults, setProdResults] = useState([]);

  // Orders & Packaging (Invoices + Labels)
  const [orders, setOrders] = useState([]);
  const [orderPage, setOrderPage] = useState(1);
  const [orderTotal, setOrderTotal] = useState(0);
  const [ordersCount, setOrdersCount] = useState(null);
  const [orderStatusFilter, setOrderStatusFilter] = useState('');
  const [selectedOrderIds, setSelectedOrderIds] = useState([]); // uzum_order_id list
  const [invoices, setInvoices] = useState([]);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [dopPoints, setDopPoints] = useState([]);
  const [selectedDopUuid, setSelectedDopUuid] = useState('');
  const [timeSlots, setTimeSlots] = useState([]);
  const [selectedSlotIdx, setSelectedSlotIdx] = useState(0);

  // Cancel reason, Order detail, Invoice orders & Time-slot modals
  const [cancelTarget, setCancelTarget] = useState(null);
  const [returnReasons, setReturnReasons] = useState([]);
  const [cancelReason, setCancelReason] = useState('');
  const [orderDetailModal, setOrderDetailModal] = useState(null);
  const [invoiceOrdersModal, setInvoiceOrdersModal] = useState(null); // { invoice, items }
  const [timeSlotModal, setTimeSlotModal] = useState(null);
  const [timeSlotDops, setTimeSlotDops] = useState([]);
  const [timeSlotDopUuid, setTimeSlotDopUuid] = useState('');
  const [timeSlotList, setTimeSlotList] = useState([]);
  const [timeSlotIdx, setTimeSlotIdx] = useState(0);

  // Returns
  const [returnsList, setReturnsList] = useState([]);

  // FBO Invoices
  const [fboInvoices, setFboInvoices] = useState([]);
  const [fboDetail, setFboDetail] = useState(null); // { invoice, items }

  // Card Prep Helper
  const [showCardPrep, setShowCardPrep] = useState(false);
  const [cardQuery, setCardQuery] = useState('');
  const [cardProducts, setCardProducts] = useState([]);
  const [cardPrepData, setCardPrepData] = useState(null);

  // Analytics & P&L
  const [daysBack, setDaysBack] = useState(30);
  const [analytics, setAnalytics] = useState(null);

  // Logs
  const [logs, setLogs] = useState([]);

  // PDF ko'rish va Chop etish modali
  const [pdfPreview, setPdfPreview] = useState(null); // { url, filename, title }
  const pdfIframeRef = useRef(null);

  const activeConn = connections.find((c) => c.id === activeConnId) || null;

  const closePdfPreview = () => {
    if (pdfPreview?.url) URL.revokeObjectURL(pdfPreview.url);
    setPdfPreview(null);
  };

  const triggerDirectPrint = (blobUrl) => {
    try {
      if (pdfIframeRef.current?.contentWindow) {
        pdfIframeRef.current.contentWindow.focus();
        pdfIframeRef.current.contentWindow.print();
        return;
      }
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.src = blobUrl;
      iframe.onload = () => {
        setTimeout(() => {
          try {
            iframe.contentWindow?.focus();
            iframe.contentWindow?.print();
          } catch {
            window.open(blobUrl, '_blank');
          }
        }, 200);
      };
      document.body.appendChild(iframe);
      setTimeout(() => iframe.remove(), 120000);
    } catch {
      window.open(blobUrl, '_blank');
    }
  };

  const showPdfResponse = (blobData, filename, { directPrint = false, title = 'Hujjat (PDF)' } = {}) => {
    const blob = new Blob([blobData], { type: 'application/pdf' });
    const objUrl = URL.createObjectURL(blob);
    if (directPrint) {
      triggerDirectPrint(objUrl);
    }
    setPdfPreview((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return { url: objUrl, filename, title };
    });
  };

  const openPdfBlob = async (url, filename) => {
    setBusyAction(`pdf-${filename}`);
    try {
      const res = await api.get(url, { responseType: 'blob', _suppressToast: true });
      showPdfResponse(res.data, filename);
    } catch (err) {
      toast.error(err.response?.data?.detail || "PDF ni yuklab bo'lmadi");
    } finally {
      setBusyAction('');
    }
  };

  const loadConnections = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/uzum-market/connections', { _suppressToast: true });
      const items = data.items || [];
      setConnections(items);
      setWarehouses(data.warehouses || []);
      if (items.length > 0) {
        setActiveConnId((prev) => (prev && items.some((x) => x.id === prev) ? prev : items[0].id));
      } else {
        setActiveConnId(null);
      }
    } catch (e) {
      toast.error(e.response?.data?.detail || "Uzum ulanishlarini yuklab bo'lmadi");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConnections();
  }, [loadConnections]);

  const loadSkuMaps = useCallback(async () => {
    if (!activeConnId) return;
    setSkuLoading(true);
    try {
      const params = { page: skuPage, page_size: 50 };
      if (skuSearch.trim()) params.q = skuSearch.trim();
      if (mappedFilter === 'mapped') params.mapped = true;
      if (mappedFilter === 'unmapped') params.mapped = false;
      const { data } = await api.get(`/uzum-market/connections/${activeConnId}/sku-maps`, {
        params,
        _suppressToast: true,
      });
      setSkuMaps(data.items || []);
      setSkuTotal(Number(data.total || 0));
    } catch (e) {
      toast.error(e.response?.data?.detail || "SKU ro'yxatini yuklab bo'lmadi");
    } finally {
      setSkuLoading(false);
    }
  }, [activeConnId, skuPage, skuSearch, mappedFilter]);

  const loadOrders = useCallback(async () => {
    if (!activeConnId) return;
    try {
      const params = { page: orderPage, page_size: 50 };
      if (orderStatusFilter) params.status = orderStatusFilter;
      const countParams = orderStatusFilter ? { status: orderStatusFilter } : {};
      const [ordRes, invRes, cntRes] = await Promise.all([
        api.get(`/uzum-market/connections/${activeConnId}/orders`, { params, _suppressToast: true }),
        api.get(`/uzum-market/connections/${activeConnId}/invoices`, { _suppressToast: true }),
        api
          .get(`/uzum-market/connections/${activeConnId}/orders-count`, { params: countParams, _suppressToast: true })
          .catch(() => ({ data: { count: null } })),
      ]);
      setOrders(ordRes.data.items || []);
      setOrderTotal(Number(ordRes.data.total || 0));
      setInvoices(invRes.data.items || []);
      setOrdersCount(cntRes?.data?.count ?? null);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Buyurtmalarni yuklab bo'lmadi");
    }
  }, [activeConnId, orderPage, orderStatusFilter]);

  const loadReturns = useCallback(async () => {
    if (!activeConnId) return;
    try {
      const { data } = await api.get(`/uzum-market/connections/${activeConnId}/returns`, { _suppressToast: true });
      setReturnsList(data.items || []);
    } catch {
      setReturnsList([]);
    }
  }, [activeConnId]);

  const loadAnalytics = useCallback(async () => {
    if (!activeConnId) return;
    try {
      const { data } = await api.get(`/uzum-market/connections/${activeConnId}/analytics`, {
        params: { days_back: daysBack },
        _suppressToast: true,
      });
      setAnalytics(data);
    } catch {
      setAnalytics(null);
    }
  }, [activeConnId, daysBack]);

  const loadLogs = useCallback(async () => {
    if (!activeConnId) return;
    try {
      const { data } = await api.get(`/uzum-market/connections/${activeConnId}/logs`, {
        params: { limit: 60 },
        _suppressToast: true,
      });
      setLogs(data.items || []);
    } catch {
      setLogs([]);
    }
  }, [activeConnId]);

  const loadFboInvoices = useCallback(async () => {
    if (!activeConnId) return;
    try {
      const { data } = await api.get(`/uzum-market/connections/${activeConnId}/fbo-invoices`, { _suppressToast: true });
      setFboInvoices(data.items || []);
    } catch {
      setFboInvoices([]);
    }
  }, [activeConnId]);

  const loadDiscrepancy = useCallback(async () => {
    if (!activeConnId) return;
    setDiscrepancyLoading(true);
    try {
      const { data } = await api.get(`/uzum-market/connections/${activeConnId}/discrepancies`, { _suppressToast: true });
      setDiscrepancy(data);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Sverka hisobotini yuklab bo'lmadi");
    } finally {
      setDiscrepancyLoading(false);
    }
  }, [activeConnId]);

  useEffect(() => {
    if (!activeConnId) return;
    if (tab === 'catalog') loadSkuMaps();
    if (tab === 'orders') loadOrders();
    if (tab === 'returns') loadReturns();
    if (tab === 'fbo') loadFboInvoices();
    if (tab === 'discrepancy') loadDiscrepancy();
    if (tab === 'analytics') loadAnalytics();
    if (tab === 'logs') loadLogs();
  }, [activeConnId, tab, loadSkuMaps, loadOrders, loadReturns, loadFboInvoices, loadDiscrepancy, loadAnalytics, loadLogs]);

  useEffect(() => {
    if (!showCardPrep) return;
    const id = setTimeout(async () => {
      try {
        const { data } = await api.get('/uzum-market/products-search', {
          params: { q: cardQuery },
          _suppressToast: true,
        });
        setCardProducts(data.items || []);
      } catch {
        setCardProducts([]);
      }
    }, 200);
    return () => clearTimeout(id);
  }, [showCardPrep, cardQuery]);

  useEffect(() => {
    if (!linkTarget) return;
    const id = setTimeout(async () => {
      try {
        const { data } = await api.get('/uzum-market/products-search', {
          params: { q: prodQuery },
          _suppressToast: true,
        });
        setProdResults(data.items || []);
      } catch {
        setProdResults([]);
      }
    }, 200);
    return () => clearTimeout(id);
  }, [linkTarget, prodQuery]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setBusyAction('create');
    try {
      const payload = {
        ...createForm,
        api_token: createForm.is_sandbox && !createForm.api_token.trim() ? 'sandbox-demo-token' : createForm.api_token,
        default_warehouse_id: createForm.default_warehouse_id ? Number(createForm.default_warehouse_id) : null,
      };
      const { data } = await api.post('/uzum-market/connections', payload, { _suppressToast: true });
      toast.success('Uzum Market ulanishi yaratildi');
      setShowCreate(false);
      setCreateForm({
        name: 'Uzum Market',
        api_token: '',
        is_sandbox: false,
        default_warehouse_id: '',
        price_source: 'sale_price',
        auto_sync_stocks: true,
        auto_pull_orders: true,
      });
      await loadConnections();
      setActiveConnId(data.id);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Ulanishda xato yuz berdi');
    } finally {
      setBusyAction('');
    }
  };

  const runConnAction = async (action, label, afterFn, body = {}) => {
    if (!activeConnId) return;
    setBusyAction(action);
    try {
      const { data } = await api.post(`/uzum-market/connections/${activeConnId}/${action}`, body, { _suppressToast: true });
      toast.success(label(data));
      await loadConnections();
      if (afterFn) await afterFn();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Amal bajarilmadi');
    } finally {
      setBusyAction('');
    }
  };

  const handleUpdateConn = async (patch) => {
    if (!activeConnId) return;
    setBusyAction('save');
    try {
      await api.patch(`/uzum-market/connections/${activeConnId}`, patch, { _suppressToast: true });
      toast.success('Sozlamalar saqlandi');
      await loadConnections();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Saqlab bo'lmadi");
    } finally {
      setBusyAction('');
    }
  };

  const handleDeleteConn = () => {
    if (!activeConnId) return;
    setConfirmDialog({
      title: "Ulanishni o'chirish",
      message: "Ushbu Uzum Market ulanishini o'chirmoqchimisiz?",
      confirmLabel: "O'chirish",
      danger: true,
      onConfirm: async () => {
        setBusyAction('delete');
        try {
          await api.delete(`/uzum-market/connections/${activeConnId}`, { _suppressToast: true });
          toast.success("Ulanish o'chirildi");
          await loadConnections();
        } catch (err) {
          toast.error(err.response?.data?.detail || "O'chirib bo'lmadi");
        } finally {
          setBusyAction('');
        }
      },
    });
  };

  const handleLinkProduct = async (productId) => {
    if (!linkTarget) return;
    try {
      await api.patch(`/uzum-market/sku-maps/${linkTarget.id}`, { product_id: productId }, { _suppressToast: true });
      toast.success(productId ? "Tovar bog'landi" : "Bog'lanish uzildi");
      setLinkTarget(null);
      await loadSkuMaps();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Xato');
    }
  };

  const handleOrderAction = async (orderId, action) => {
    setBusyAction(`order-${orderId}`);
    try {
      await api.post(`/uzum-market/orders/${orderId}/${action}`, null, { _suppressToast: true });
      toast.success(action === 'confirm' ? 'Buyurtma tasdiqlandi' : 'Buyurtma bekor qilindi');
      await loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Buyurtma holatini yangilab bo'lmadi");
    } finally {
      setBusyAction('');
    }
  };

  const openInvoiceWizard = async () => {
    if (!activeConnId || selectedOrderIds.length === 0) return;
    setBusyAction('dop');
    try {
      const { data } = await api.post(
        `/uzum-market/connections/${activeConnId}/dop-points`,
        { order_ids: selectedOrderIds },
        { _suppressToast: true }
      );
      const dops = data.items || [];
      setDopPoints(dops);
      setShowInvoiceModal(true);
      if (dops.length > 0) {
        const firstUuid = dops[0].uuid;
        setSelectedDopUuid(firstUuid);
        const tsRes = await api.post(
          `/uzum-market/connections/${activeConnId}/time-slots`,
          { dop_uuid: firstUuid, order_ids: selectedOrderIds },
          { _suppressToast: true }
        );
        setTimeSlots(tsRes.data.items || []);
        setSelectedSlotIdx(0);
      } else {
        setSelectedDopUuid('');
        setTimeSlots([]);
      }
    } catch (err) {
      toast.error(err.response?.data?.detail || "Topshirish punktlarini yuklab bo'lmadi");
    } finally {
      setBusyAction('');
    }
  };

  const handleChangeDop = async (uuid) => {
    setSelectedDopUuid(uuid);
    if (!uuid || !activeConnId) return;
    try {
      const tsRes = await api.post(
        `/uzum-market/connections/${activeConnId}/time-slots`,
        { dop_uuid: uuid, order_ids: selectedOrderIds },
        { _suppressToast: true }
      );
      setTimeSlots(tsRes.data.items || []);
      setSelectedSlotIdx(0);
    } catch {
      setTimeSlots([]);
    }
  };

  const handleCreateInvoice = async () => {
    if (!activeConnId || selectedOrderIds.length === 0) return;
    setBusyAction('create-invoice');
    try {
      const dop = dopPoints.find((d) => d.uuid === selectedDopUuid);
      const slot = timeSlots[selectedSlotIdx];
      const { data } = await api.post(
        `/uzum-market/connections/${activeConnId}/invoices`,
        {
          uzum_order_ids: selectedOrderIds,
          drop_off_uuid: dop?.uuid || null,
          drop_off_address: dop?.address || null,
          time_slot_uuid: slot?.uuid || null,
          time_from: slot?.timeFrom || null,
          time_to: slot?.timeTo || null,
        },
        { _suppressToast: true }
      );
      toast.success(`Nakladnoy #${data.invoice_number} yaratildi`);
      setShowInvoiceModal(false);
      setSelectedOrderIds([]);
      await loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Nakladnoy yaratib bo'lmadi");
    } finally {
      setBusyAction('');
    }
  };

  const handleRestockReturn = async (retId) => {
    setBusyAction(`restock-${retId}`);
    try {
      const { data } = await api.post(`/uzum-market/returns/${retId}/restock`, {}, { _suppressToast: true });
      toast.success(`${data.restocked_items} ta SKU E-Code omboriga qayta kirim qilindi`);
      await loadReturns();
      if (tab === 'discrepancy') await loadDiscrepancy();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Omborga kirim qilib bo'lmadi");
    } finally {
      setBusyAction('');
    }
  };

  const openFboProducts = async (inv) => {
    if (!activeConnId) return;
    try {
      const { data } = await api.get(
        `/uzum-market/connections/${activeConnId}/fbo-invoices/${inv.id}/products`,
        { params: { shop_id: inv.shop_id }, _suppressToast: true }
      );
      setFboDetail({ invoice: inv, items: data.items || [] });
    } catch (err) {
      toast.error(err.response?.data?.detail || "FBO tarkibini yuklab bo'lmadi");
    }
  };

  const toggleSkuSelection = (mapId) => {
    setSelectedSkuIds((prev) =>
      prev.includes(mapId) ? prev.filter((x) => x !== mapId) : [...prev, mapId]
    );
  };

  const openSkuBarcodeWizard = async () => {
    if (!activeConnId || selectedSkuIds.length === 0) return;
    setBusyAction('barcode-types');
    try {
      const { data } = await api.get(`/uzum-market/connections/${activeConnId}/barcode-types`, { _suppressToast: true });
      const types = data.items || [];
      setBarcodeTypes(types);
      if (types.length > 0 && !selectedBarcodeTypeId) {
        setSelectedBarcodeTypeId(String(types[0].id));
      }
      const nextAmt = {};
      selectedSkuIds.forEach((id) => {
        nextAmt[id] = barcodeAmounts[id] || 1;
      });
      setBarcodeAmounts(nextAmt);
      setShowBarcodeModal(true);
    } catch (err) {
      toast.error(err.response?.data?.detail || "Stiker formatlarini yuklab bo'lmadi");
    } finally {
      setBusyAction('');
    }
  };

  const handlePrintSkuBarcodes = async ({ directPrint = false } = {}) => {
    if (!activeConnId || !selectedBarcodeTypeId || selectedSkuIds.length === 0) return;
    const chosen = skuMaps.filter((m) => selectedSkuIds.includes(m.id));
    if (chosen.length === 0) return;
    const byShop = {};
    chosen.forEach((m) => {
      if (!byShop[m.shop_id]) byShop[m.shop_id] = [];
      byShop[m.shop_id].push({
        sku_id: m.uzum_sku_id,
        amount: Math.max(1, Math.min(100, Number(barcodeAmounts[m.id] || 1))),
        barcode_type_id: Number(selectedBarcodeTypeId),
      });
    });
    setBusyAction('print-barcodes');
    try {
      for (const [sid, items] of Object.entries(byShop)) {
        const res = await api.post(
          `/uzum-market/connections/${activeConnId}/print-barcodes`,
          { shop_id: Number(sid), items },
          { responseType: 'blob', _suppressToast: true }
        );
        showPdfResponse(res.data, `uzum-sku-barcodes-${sid}.pdf`, {
          directPrint,
          title: 'Qadoqlash QR / Shtrixkod Stikerlari',
        });
      }
      toast.success(directPrint ? 'Chop etish oynasi ochildi' : 'Qadoqlash shtrixkod/QR PDF tayyor');
      setShowBarcodeModal(false);
    } catch (err) {
      toast.error(err.response?.data?.detail || "Stiker PDF yaratib bo'lmadi");
    } finally {
      setBusyAction('');
    }
  };

  const handleSyncInvoices = async () => {
    if (!activeConnId) return;
    setBusyAction('sync-invoices');
    try {
      const { data } = await api.post(`/uzum-market/connections/${activeConnId}/sync-invoices`, {}, { _suppressToast: true });
      toast.success(`${data.fetched} ta FBS nakladnoy yangilandi`);
      await loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Nakladnoylarni sinxronlab bo'lmadi");
    } finally {
      setBusyAction('');
    }
  };

  const handleCancelInvoice = (invId) => {
    setConfirmDialog({
      title: 'Nakladnoyni bekor qilish',
      message: 'Ushbu FBS nakladnoyni bekor qilmoqchimisiz?',
      confirmLabel: 'Bekor qilish',
      danger: true,
      onConfirm: async () => {
        setBusyAction(`cancel-inv-${invId}`);
        try {
          await api.post(`/uzum-market/invoices/${invId}/cancel`, {}, { _suppressToast: true });
          toast.success('Nakladnoy bekor qilindi');
          await loadOrders();
        } catch (err) {
          toast.error(err.response?.data?.detail || "Bekor qilib bo'lmadi");
        } finally {
          setBusyAction('');
        }
      },
    });
  };

  const handleDbsAction = async (orderId, action) => {
    setBusyAction(`dbs-${orderId}`);
    try {
      const { data } = await api.post(`/uzum-market/orders/${orderId}/dbs/${action}`, {}, { _suppressToast: true });
      toast.success(`DBS buyurtma -> ${data.status}`);
      await loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.detail || "DBS amali bajarilmadi");
    } finally {
      setBusyAction('');
    }
  };

  const openIdentifierModal = (order) => {
    const init = {};
    (order.items || []).forEach((it, idx) => {
      const key = it.orderItemId || it.id || idx + 1;
      const existing = (order.identifiers || []).find((x) => x.orderItemId === key);
      init[key] = existing ? (existing.values || []).join(', ') : '';
    });
    setIdentifierValues(init);
    setIdentifierOrder(order);
  };

  const handleSaveIdentifiers = async () => {
    if (!identifierOrder) return;
    const items = Object.entries(identifierValues)
      .map(([k, v]) => ({
        order_item_id: Number(k),
        values: String(v || '').split(',').map((s) => s.trim()).filter(Boolean),
      }))
      .filter((x) => x.values.length > 0);
    if (items.length === 0) {
      toast.error("Kamida 1 ta IMEI / Markirovka kodini kiriting");
      return;
    }
    setBusyAction(`ident-${identifierOrder.id}`);
    try {
      await api.post(`/uzum-market/orders/${identifierOrder.id}/identifier`, { items }, { _suppressToast: true });
      toast.success('Markirovka / IMEI saqlandi');
      setIdentifierOrder(null);
      await loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Markirovka saqlanmadi");
    } finally {
      setBusyAction('');
    }
  };

  const openCancelModal = async (order) => {
    setCancelTarget(order);
    setCancelReason('');
    if (returnReasons.length === 0 && activeConnId) {
      try {
        const { data } = await api.get(`/uzum-market/connections/${activeConnId}/return-reasons`, { _suppressToast: true });
        const list = data.items || [];
        setReturnReasons(list);
        if (list.length > 0) setCancelReason(list[0].reason || '');
      } catch {
        setReturnReasons([]);
      }
    } else if (returnReasons.length > 0) {
      setCancelReason(returnReasons[0].reason || '');
    }
  };

  const submitCancelWithReason = async () => {
    if (!cancelTarget) return;
    setBusyAction(`order-${cancelTarget.id}`);
    try {
      await api.post(
        `/uzum-market/orders/${cancelTarget.id}/cancel`,
        null,
        { params: cancelReason ? { reason: cancelReason } : {}, _suppressToast: true }
      );
      toast.success('Buyurtma bekor qilindi');
      setCancelTarget(null);
      await loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Bekor qilib bo'lmadi");
    } finally {
      setBusyAction('');
    }
  };

  const openOrderDetail = async (orderId) => {
    setBusyAction(`detail-${orderId}`);
    try {
      const { data } = await api.get(`/uzum-market/orders/${orderId}/detail`, { _suppressToast: true });
      setOrderDetailModal(data);
      await loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Buyurtma tafsiloti yuklanmadi");
    } finally {
      setBusyAction('');
    }
  };

  const openInvoiceOrdersModal = async (inv) => {
    setBusyAction(`inv-orders-${inv.id}`);
    try {
      const { data } = await api.get(`/uzum-market/invoices/${inv.id}/orders`, { _suppressToast: true });
      setInvoiceOrdersModal({ invoice: inv, items: data.items || [] });
    } catch (err) {
      toast.error(err.response?.data?.detail || "Nakladnoy buyurtmalari yuklanmadi");
    } finally {
      setBusyAction('');
    }
  };

  const removeInvoiceOrder = (invId, customerOrderId) => {
    setConfirmDialog({
      title: 'Nakladnoy tarkibini tahrirlash',
      message: `#${customerOrderId} buyurtmani nakladnoydan chiqarishni tasdiqlaysizmi?`,
      confirmLabel: 'Chiqarish',
      danger: true,
      onConfirm: async () => {
        setBusyAction(`upd-inv-${invId}`);
        try {
          await api.post(
            `/uzum-market/invoices/${invId}/update-content`,
            { seller_id: activeConn?.shops_cache?.[0]?.id || 1, customer_order_id: Number(customerOrderId) },
            { _suppressToast: true }
          );
          toast.success('Nakladnoy tarkibi yangilandi');
          setInvoiceOrdersModal(null);
          await loadOrders();
        } catch (err) {
          toast.error(err.response?.data?.detail || "Nakladnoy tarkibini yangilab bo'lmadi");
        } finally {
          setBusyAction('');
        }
      },
    });
  };

  const openTimeSlotModal = async (inv) => {
    if (!activeConnId || !(inv.order_ids || []).length) {
      toast.error("Nakladnoyda buyurtma ID lari mavjud emas");
      return;
    }
    setBusyAction(`ts-${inv.id}`);
    try {
      const { data } = await api.post(
        `/uzum-market/connections/${activeConnId}/dop-points`,
        { order_ids: inv.order_ids },
        { _suppressToast: true }
      );
      const dops = data.items || [];
      setTimeSlotDops(dops);
      setTimeSlotModal(inv);
      const firstDop = inv.drop_off_uuid || dops[0]?.uuid || '';
      setTimeSlotDopUuid(firstDop);
      if (firstDop) {
        const tsRes = await api.post(
          `/uzum-market/connections/${activeConnId}/time-slots`,
          { dop_uuid: firstDop, order_ids: inv.order_ids },
          { _suppressToast: true }
        );
        setTimeSlotList(tsRes.data.items || []);
        setTimeSlotIdx(0);
      } else {
        setTimeSlotList([]);
      }
    } catch (err) {
      toast.error(err.response?.data?.detail || "Vaqt oynalari yuklanmadi");
    } finally {
      setBusyAction('');
    }
  };

  const handleTimeSlotDopChange = async (uuid) => {
    setTimeSlotDopUuid(uuid);
    if (!uuid || !activeConnId || !timeSlotModal) return;
    try {
      const tsRes = await api.post(
        `/uzum-market/connections/${activeConnId}/time-slots`,
        { dop_uuid: uuid, order_ids: timeSlotModal.order_ids || [] },
        { _suppressToast: true }
      );
      setTimeSlotList(tsRes.data.items || []);
      setTimeSlotIdx(0);
    } catch {
      setTimeSlotList([]);
    }
  };

  const submitTimeSlotUpdate = async () => {
    if (!timeSlotModal || !timeSlotDopUuid) return;
    const slot = timeSlotList[timeSlotIdx];
    setBusyAction(`save-ts-${timeSlotModal.id}`);
    try {
      await api.post(
        `/uzum-market/invoices/${timeSlotModal.id}/time-slot`,
        {
          uzum_order_ids: timeSlotModal.order_ids || [],
          drop_off_uuid: timeSlotDopUuid,
          time_slot_uuid: slot?.uuid || null,
          time_from: slot?.timeFrom || null,
          time_to: slot?.timeTo || null,
        },
        { _suppressToast: true }
      );
      toast.success('Topshirish punkti va vaqt oynasi yangilandi');
      setTimeSlotModal(null);
      await loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Vaqt oynasi yangilanmadi");
    } finally {
      setBusyAction('');
    }
  };

  const handleToggleAutoSlot = async (inv) => {
    const nextEnabled = !inv.auto_earlier_slot;
    setBusyAction(`auto-ts-${inv.id}`);
    try {
      await api.post(
        `/uzum-market/invoices/${inv.id}/auto-slot`,
        { enabled: nextEnabled },
        { _suppressToast: true }
      );
      toast.success(
        nextEnabled
          ? `#${inv.invoice_number} uchun Avto-Slot ovchisi yoqildi`
          : `#${inv.invoice_number} uchun Avto-Slot to'xtatildi`
      );
      await loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Avto-Slot sozlanmadi");
    } finally {
      setBusyAction('');
    }
  };

  const handleHuntTimeslots = async () => {
    if (!activeConnId) return;
    setBusyAction('hunt-timeslots');
    try {
      const { data } = await api.post(
        `/uzum-market/connections/${activeConnId}/hunt-timeslots`,
        {},
        { _suppressToast: true }
      );
      if (data.moved > 0) {
        toast.success(`${data.moved} ta nakladnoy oldinroq taym-slotga ko'chirildi!`);
      } else if (data.checked === 0) {
        toast("Avto-Slot kuzatuvida faol nakladnoy yo'q");
      } else {
        toast(`${data.checked} ta nakladnoy tekshirildi, hozircha ertaroq slot ochilmagan`);
      }
      await loadOrders();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Taym-slot tekshiruvda xatolik");
    } finally {
      setBusyAction('');
    }
  };

  const loadCardPrep = async (productId) => {
    try {
      const { data } = await api.get(`/uzum-market/products/${productId}/card-prep`, { _suppressToast: true });
      setCardPrepData(data);
    } catch (err) {
      toast.error(err.response?.data?.detail || "Ma'lumot yuklanmadi");
    }
  };

  const copyText = (text, label) => {
    navigator.clipboard?.writeText(String(text || ''));
    toast.success(`${label} nusxalandi`);
  };

  const toggleOrderSelection = (uzumOrderId) => {
    setSelectedOrderIds((prev) =>
      prev.includes(uzumOrderId) ? prev.filter((id) => id !== uzumOrderId) : [...prev, uzumOrderId]
    );
  };

  return (
    <div className="p-4 md:p-6 space-y-5 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-slate-900">
            {t('uzum.title') || 'Uzum Market integratsiyasi'}
          </h1>
          <p className="text-sm text-slate-500">
            {t('uzum.subtitle') || 'Katalog, qoldiq/narx sinxronizatsiyasi, qadoqlash (stiker + nakladnoy), sverka va sof foyda (P&L)'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowGuide(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl"
          >
            <HelpCircle className="w-4 h-4 text-indigo-600" />
            {t('uzum.guideBtn') || "API kalit qo'llanmasi"}
          </button>
          {connections.length > 0 && (
            <select
              value={activeConnId || ''}
              onChange={(e) => {
                setActiveConnId(Number(e.target.value));
                setSkuPage(1);
                setOrderPage(1);
              }}
              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl"
            >
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.is_sandbox ? '(Sandbox)' : ''}
                </option>
              ))}
            </select>
          )}
          <button
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl"
          >
            <Plus className="w-4 h-4" />
            {t('uzum.addConn') || "Ulanish qo'shish"}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-slate-500">Yuklanmoqda...</div>
      ) : !activeConn ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <p className="text-slate-700 font-medium">Hali Uzum Market ulanishi yaratilmagan</p>
          <p className="text-sm text-slate-500 max-w-xl mx-auto">
            Har bir YaTT yoki MChJ o&apos;zining <b>seller.uzum.uz</b> kabinetidan API-kalit olib ulaydi.
            Lokal sinov uchun esa <b>Sandbox</b> rejimidan foydalanishingiz mumkin.
          </p>
          <div className="flex justify-center gap-2 pt-2">
            <button
              onClick={() => setShowGuide(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium border border-slate-300 rounded-xl hover:bg-slate-50"
            >
              <HelpCircle className="w-4 h-4 text-indigo-600" /> Kalit olish qo&apos;llanmasi
            </button>
            <button
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl"
            >
              <Plus className="w-4 h-4" /> Birinchi ulanishni qo&apos;shish
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Holat kartasi */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium ${
                  activeConn.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {activeConn.is_active ? 'Faol' : "O'chiq"}
              </span>
              {activeConn.is_sandbox && (
                <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-amber-100 text-amber-800">
                  Sandbox (Lokal test)
                </span>
              )}
              <span className="text-slate-500">
                Token: <code className="text-slate-700">{activeConn.token_hint || '***'}</code>
              </span>
              <span className="text-slate-500">
                Do&apos;konlar: <b>{(activeConn.selected_shop_ids || []).length}</b> / {(activeConn.shops_cache || []).length}
              </span>
              {activeConn.last_error && (
                <span className="text-xs text-red-600 truncate max-w-md" title={activeConn.last_error}>
                  Oxirgi xato: {activeConn.last_error}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => {
                  setCardPrepData(null);
                  setCardQuery('');
                  setShowCardPrep(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Kartochka tayyorlash
              </button>
              <button
                disabled={!!busyAction}
                onClick={() => runConnAction('test', (d) => `Ulanish OK (${(d.shops || []).length} ta do'kon)`)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'test' ? 'animate-spin' : ''}`} />
                Tekshirish
              </button>
              <button
                disabled={!!busyAction}
                onClick={() =>
                  runConnAction(
                    'sync-catalog',
                    (d) => `${d.fetched} ta SKU yuklandi, ${d.auto_mapped} tasi avto-bog'landi`,
                    loadSkuMaps
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
              >
                <Link2 className="w-3.5 h-3.5" />
                Katalogni sinxronlash
              </button>
            </div>
          </div>

          {/* Tablar — 1 qatorda gorizontal skroll */}
          <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200 pb-2">
            {[
              { id: 'catalog', label: t('uzum.tab.catalog') || 'Tovarlar va Qoldiq/Narx', icon: Package },
              { id: 'orders', label: t('uzum.tab.orders') || 'Buyurtmalar va Qadoqlash', icon: ShoppingBag },
              { id: 'returns', label: t('uzum.tab.returns') || 'Vozvratlar', icon: RotateCcw },
              { id: 'fbo', label: t('uzum.tab.fbo') || 'FBO Nakladnoylar', icon: Warehouse },
              { id: 'discrepancy', label: t('uzum.tab.discrepancy') || "Yo'qolish va Sverka", icon: AlertTriangle },
              { id: 'analytics', label: t('uzum.tab.analytics') || 'Analitika va Sof Foyda', icon: TrendingUp },
              { id: 'academy', label: t('uzum.tab.academy') || 'Darsliklar (7)', icon: GraduationCap },
              { id: 'settings', label: t('uzum.tab.settings') || 'Sozlamalar', icon: Settings },
              { id: 'logs', label: t('uzum.tab.logs') || 'Jurnal', icon: FileText },
            ].map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs md:text-sm font-medium rounded-xl whitespace-nowrap shrink-0 transition ${
                    active ? 'bg-indigo-600 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* TAB 1: KATALOG */}
          {tab === 'catalog' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      value={skuSearch}
                      onChange={(e) => {
                        setSkuSearch(e.target.value);
                        setSkuPage(1);
                      }}
                      placeholder="Nomi, barkod, artikul..."
                      className="pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-xl w-64"
                    />
                  </div>
                  <select
                    value={mappedFilter}
                    onChange={(e) => {
                      setMappedFilter(e.target.value);
                      setSkuPage(1);
                    }}
                    className="px-3 py-1.5 text-sm border border-slate-300 rounded-xl"
                  >
                    <option value="all">Hammasi</option>
                    <option value="mapped">Bog&apos;langan</option>
                    <option value="unmapped">Bog&apos;lanmagan</option>
                  </select>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedSkuIds.length > 0 && (
                    <button
                      disabled={!!busyAction}
                      onClick={openSkuBarcodeWizard}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      QR / Stiker chop etish ({selectedSkuIds.length})
                    </button>
                  )}
                  <button
                    disabled={!!busyAction}
                    onClick={() =>
                      runConnAction('push-stocks', (d) => `${d.pushed} ta SKU qoldig'i yuborildi`, loadSkuMaps)
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Qoldiqlarni Uzum&apos;ga yuborish
                  </button>
                  <button
                    disabled={!!busyAction}
                    onClick={() =>
                      runConnAction('push-prices', (d) => `${d.pushed} ta SKU narxi yuborildi`, loadSkuMaps)
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Narxlarni Uzum&apos;ga yuborish
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                      <th className="py-2 pr-2 w-8">
                        <input
                          type="checkbox"
                          checked={skuMaps.length > 0 && selectedSkuIds.length === skuMaps.length}
                          onChange={(e) =>
                            setSelectedSkuIds(e.target.checked ? skuMaps.map((m) => m.id) : [])
                          }
                        />
                      </th>
                      <th className="py-2 pr-3">Uzum SKU / Tovar</th>
                      <th className="py-2 px-3">Barkod / Artikul</th>
                      <th className="py-2 px-3">EcodeWeb Tovar</th>
                      <th className="py-2 px-3 text-right">Ombor qoldig&apos;i</th>
                      <th className="py-2 px-3 text-right">Uzum qoldig&apos;i</th>
                      <th className="py-2 px-3 text-right">Narx (so&apos;m)</th>
                      <th className="py-2 pl-3 text-right">Amal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {skuLoading ? (
                      <tr>
                        <td colSpan={8} className="py-6 text-center text-slate-400">Yuklanmoqda...</td>
                      </tr>
                    ) : skuMaps.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-6 text-center text-slate-400">
                          SKU topilmadi. Avval &quot;Katalogni sinxronlash&quot; tugmasini bosing.
                        </td>
                      </tr>
                    ) : (
                      skuMaps.map((m) => (
                        <tr key={m.id} className="hover:bg-slate-50">
                          <td className="py-2.5 pr-2">
                            <input
                              type="checkbox"
                              checked={selectedSkuIds.includes(m.id)}
                              onChange={() => toggleSkuSelection(m.id)}
                            />
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-slate-900">{m.uzum_product_title || m.uzum_sku_title}</div>
                            <div className="text-xs text-slate-500">
                              SKU ID: {m.uzum_sku_id} • Do&apos;kon: {m.shop_id}
                            </div>
                            {(m.uzum_qty_defected > 0 || m.uzum_qty_missing > 0 || m.uzum_blocked) && (
                              <div className="flex flex-wrap gap-1 mt-1">
                                {m.uzum_qty_defected > 0 && (
                                  <span className="px-1.5 py-0.5 text-[10px] rounded bg-amber-100 text-amber-800">
                                    Brak: {m.uzum_qty_defected}
                                  </span>
                                )}
                                {m.uzum_qty_missing > 0 && (
                                  <span className="px-1.5 py-0.5 text-[10px] rounded bg-red-100 text-red-800">
                                    Yo&apos;qolgan: {m.uzum_qty_missing}
                                  </span>
                                )}
                                {m.uzum_blocked && (
                                  <span className="px-1.5 py-0.5 text-[10px] rounded bg-red-100 text-red-800">
                                    Bloklangan
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-xs text-slate-600">
                            <div>{m.uzum_barcode || '—'}</div>
                            <div className="text-slate-400">{m.uzum_article || '—'}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            {m.product_id ? (
                              <div>
                                <div className="font-medium text-emerald-700">{m.product_name}</div>
                                <div className="text-xs text-slate-400">{m.product_barcode || m.product_sku}</div>
                              </div>
                            ) : (
                              <span className="text-xs px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                                Bog&apos;lanmagan
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-medium">
                            {m.ecode_available_stock !== null ? m.ecode_available_stock : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right">{m.uzum_stock_fbs}</td>
                          <td className="py-2.5 px-3 text-right">
                            <div>{m.uzum_price != null ? fmt(m.uzum_price) : '—'}</div>
                            {m.product_sale_price != null && (
                              <div className="text-xs text-slate-400">ERP: {fmt(m.product_sale_price)}</div>
                            )}
                          </td>
                          <td className="py-2.5 pl-3 text-right">
                            <button
                              onClick={() => {
                                setLinkTarget(m);
                                setProdQuery(m.uzum_barcode || m.uzum_article || '');
                              }}
                              className="px-2.5 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50 rounded-lg"
                            >
                              {m.product_id ? "O'zgartirish" : "Bog'lash"}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Mobil kartochkalar (Katalog) */}
              <div className="md:hidden space-y-2">
                {skuMaps.map((m) => (
                  <div key={`mob-sku-${m.id}`} className="border border-slate-200 rounded-xl p-3 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex items-start gap-2 font-medium text-slate-900">
                        <input
                          type="checkbox"
                          checked={selectedSkuIds.includes(m.id)}
                          onChange={() => toggleSkuSelection(m.id)}
                          className="mt-0.5"
                        />
                        <span>{m.uzum_product_title || m.uzum_sku_title}</span>
                      </label>
                      <button
                        onClick={() => {
                          setLinkTarget(m);
                          setProdQuery(m.uzum_barcode || m.uzum_article || '');
                        }}
                        className="text-indigo-600 font-medium shrink-0"
                      >
                        {m.product_id ? "O'zgartirish" : "Bog'lash"}
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-slate-600 bg-slate-50 rounded-lg p-2">
                      <div>Ombor: <b>{m.ecode_available_stock ?? '—'}</b></div>
                      <div>Uzum: <b>{m.uzum_stock_fbs}</b></div>
                      <div>Narx: <b>{m.uzum_price != null ? fmt(m.uzum_price) : '—'}</b></div>
                    </div>
                  </div>
                ))}
              </div>

              {skuTotal > 50 && (
                <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs text-slate-600">
                  <span>Jami: {skuTotal} ta • Sahifa {skuPage} / {Math.ceil(skuTotal / 50)}</span>
                  <div className="flex gap-2">
                    <button
                      disabled={skuPage <= 1}
                      onClick={() => setSkuPage((p) => Math.max(1, p - 1))}
                      className="px-3 py-1 border border-slate-300 rounded-lg disabled:opacity-40 hover:bg-slate-50"
                    >
                      {t('uzum.prev') || 'Oldingi'}
                    </button>
                    <button
                      disabled={skuPage * 50 >= skuTotal}
                      onClick={() => setSkuPage((p) => p + 1)}
                      className="px-3 py-1 border border-slate-300 rounded-lg disabled:opacity-40 hover:bg-slate-50"
                    >
                      {t('uzum.next') || 'Keyingi'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: BUYURTMALAR VA QADOQLASH */}
          {tab === 'orders' && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={orderStatusFilter}
                      onChange={(e) => {
                        setOrderStatusFilter(e.target.value);
                        setOrderPage(1);
                      }}
                      className="px-3 py-1.5 text-sm border border-slate-300 rounded-xl"
                    >
                      <option value="">Barcha statuslar</option>
                      <option value="CREATED">CREATED (Yangi)</option>
                      <option value="PACKING">PACKING (Qadoqlanmoqda)</option>
                      <option value="PENDING_DELIVERY">PENDING_DELIVERY (Topshirishga tayyor)</option>
                      <option value="DELIVERING">DELIVERING</option>
                      <option value="COMPLETED">COMPLETED</option>
                      <option value="CANCELED">CANCELED</option>
                    </select>
                    {ordersCount !== null && (
                      <span className="px-2.5 py-1 text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-full">
                        Uzum&apos;da jami: {ordersCount} ta
                      </span>
                    )}
                    {selectedOrderIds.length > 0 && (
                      <button
                        disabled={!!busyAction}
                        onClick={openInvoiceWizard}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                      >
                        <Truck className="w-3.5 h-3.5" />
                        Nakladnoy yaratish ({selectedOrderIds.length})
                      </button>
                    )}
                  </div>
                  <button
                    disabled={!!busyAction}
                    onClick={() =>
                      runConnAction(
                        'pull-orders',
                        (d) => `${d.fetched} ta buyurtma olindi (yangi: ${d.created})`,
                        loadOrders
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'pull-orders' ? 'animate-spin' : ''}`} />
                    Buyurtmalarni tortish
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                        <th className="py-2 pr-2 w-8"></th>
                        <th className="py-2 pr-3">Buyurtma ID</th>
                        <th className="py-2 px-3">Sxema / Do&apos;kon</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3">Tarkibi</th>
                        <th className="py-2 px-3 text-right">Summa</th>
                        <th className="py-2 pl-3 text-right">Qadoqlash / Amal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {orders.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-6 text-center text-slate-400">Buyurtmalar topilmadi</td>
                        </tr>
                      ) : (
                        orders.map((o) => {
                          const canInvoice = o.scheme === 'FBS' && ['CREATED', 'PACKING'].includes(o.status);
                          return (
                            <tr key={o.id} className="hover:bg-slate-50">
                              <td className="py-2.5 pr-2">
                                {canInvoice && (
                                  <input
                                    type="checkbox"
                                    checked={selectedOrderIds.includes(o.uzum_order_id)}
                                    onChange={() => toggleOrderSelection(o.uzum_order_id)}
                                  />
                                )}
                              </td>
                              <td className="py-2.5 pr-3 font-medium">#{o.uzum_order_id}</td>
                              <td className="py-2.5 px-3 text-xs text-slate-600">
                                {o.scheme} • {o.shop_id}
                              </td>
                              <td className="py-2.5 px-3">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                                    ORDER_STATUS_STYLE[o.status] || 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {o.status}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-xs text-slate-600">
                                {(o.items || []).map((it, idx) => (
                                  <div key={idx}>
                                    {it.title || `SKU ${it.skuId}`} × {it.amount || it.quantity || 1}
                                  </div>
                                ))}
                              </td>
                              <td className="py-2.5 px-3 text-right font-medium">{fmt(o.total_price)} so&apos;m</td>
                              <td className="py-2.5 pl-3 text-right space-x-1 whitespace-nowrap">
                                {o.status === 'CREATED' && (
                                  <>
                                    <button
                                      disabled={busyAction === `order-${o.id}`}
                                      onClick={() => handleOrderAction(o.id, 'confirm')}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" /> Tasdiqlash
                                    </button>
                                    <button
                                      disabled={busyAction === `order-${o.id}`}
                                      onClick={() => openCancelModal(o)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-red-600 text-white rounded-lg hover:bg-red-700"
                                    >
                                      <XCircle className="w-3.5 h-3.5" /> Bekor
                                    </button>
                                  </>
                                )}
                                <button
                                  disabled={!!busyAction}
                                  onClick={() => openOrderDetail(o.id)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-100"
                                  title="Buyurtma tafsiloti va yangilash"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                {o.scheme === 'FBS' && !['CANCELED', 'RETURNED'].includes(o.status) && (
                                  <button
                                    disabled={!!busyAction}
                                    onClick={() =>
                                      openPdfBlob(
                                        `/uzum-market/orders/${o.id}/label?size=LARGE`,
                                        `uzum-label-${o.uzum_order_id}.pdf`
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
                                  >
                                    <Printer className="w-3.5 h-3.5" /> Stiker (PDF)
                                  </button>
                                )}
                                {o.identifier_required && !['CANCELED', 'RETURNED'].includes(o.status) && (
                                  <button
                                    disabled={!!busyAction}
                                    onClick={() => openIdentifierModal(o)}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg ${
                                      (o.identifiers || []).length > 0
                                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                        : 'bg-amber-50 text-amber-800 border border-amber-300'
                                    }`}
                                  >
                                    <KeyRound className="w-3.5 h-3.5" /> IMEI / Kod
                                  </button>
                                )}
                                {o.scheme === 'DBS' && ['CREATED', 'PACKING'].includes(o.status) && (
                                  <button
                                    disabled={!!busyAction}
                                    onClick={() => handleDbsAction(o.id, 'delivering')}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
                                  >
                                    <Truck className="w-3.5 h-3.5" /> Yetkazishda
                                  </button>
                                )}
                                {o.scheme === 'DBS' && ['DELIVERING', 'PACKING'].includes(o.status) && (
                                  <>
                                    <button
                                      disabled={!!busyAction}
                                      onClick={() => handleDbsAction(o.id, 'completed')}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700"
                                    >
                                      Topshirildi
                                    </button>
                                    <button
                                      disabled={!!busyAction}
                                      onClick={() => handleDbsAction(o.id, 'refund')}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-rose-600 text-white rounded-lg hover:bg-rose-700"
                                    >
                                      Vozvrat
                                    </button>
                                  </>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {orderTotal > 50 && (
                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs text-slate-600">
                    <span>Jami: {orderTotal} ta • Sahifa {orderPage} / {Math.ceil(orderTotal / 50)}</span>
                    <div className="flex gap-2">
                      <button
                        disabled={orderPage <= 1}
                        onClick={() => setOrderPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1 border border-slate-300 rounded-lg disabled:opacity-40 hover:bg-slate-50"
                      >
                        {t('uzum.prev') || 'Oldingi'}
                      </button>
                      <button
                        disabled={orderPage * 50 >= orderTotal}
                        onClick={() => setOrderPage((p) => p + 1)}
                        className="px-3 py-1 border border-slate-300 rounded-lg disabled:opacity-40 hover:bg-slate-50"
                      >
                        {t('uzum.next') || 'Keyingi'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Yaratilgan FBS Nakladnoylar */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Topshirish nakladnoylari (FBS Aktlar)</h3>
                    <p className="text-[11px] text-slate-500">
                      Avto-Slot yoqilgan nakladnoylar uchun tizim har 3 daqiqada ertaroq bo&apos;sh vaqt qidiradi
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      disabled={!!busyAction}
                      onClick={handleHuntTimeslots}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Target className={`w-3.5 h-3.5 ${busyAction === 'hunt-timeslots' ? 'animate-pulse' : ''}`} />
                      Avto-Slot tekshirish
                    </button>
                    <button
                      disabled={!!busyAction}
                      onClick={handleSyncInvoices}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'sync-invoices' ? 'animate-spin' : ''}`} />
                      Nakladnoylarni sinxronlash
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                        <th className="py-2 pr-3">Nakladnoy #</th>
                        <th className="py-2 px-3">Topshirish punkti / Vaqt</th>
                        <th className="py-2 px-3">Buyurtmalar (Qabul / Jami)</th>
                        <th className="py-2 px-3">Holat</th>
                        <th className="py-2 pl-3 text-right">Hujjat / Amal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {invoices.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-4 text-center text-xs text-slate-400">
                            Hali nakladnoy yaratilmagan. Yuqoridan FBS buyurtmalarni belgilab &quot;Nakladnoy yaratish&quot; ni bosing.
                          </td>
                        </tr>
                      ) : (
                        invoices.map((inv) => {
                          const hasShortage =
                            inv.orders_accepted_count != null && inv.orders_accepted_count < inv.orders_count;
                          return (
                            <tr key={inv.id}>
                              <td className="py-2.5 pr-3 font-medium">#{inv.invoice_number}</td>
                              <td className="py-2.5 px-3 text-xs text-slate-600">
                                <div>{inv.drop_off_address || '—'}</div>
                                {inv.time_from && (
                                  <div className="text-slate-400">
                                    {inv.time_from.slice(0, 16)} → {(inv.time_to || '').slice(11, 16)}
                                  </div>
                                )}
                                {inv.auto_earlier_slot && (
                                  <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-emerald-50 text-emerald-700 font-medium">
                                    <Target className="w-3 h-3" />
                                    {inv.slot_watch_status === 'moved' && inv.slot_moved_from
                                      ? `Ko'chirildi (${inv.slot_moved_from} →)`
                                      : 'Ertaroq vaqt qidirilmoqda'}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-xs">
                                {inv.orders_accepted_count != null ? (
                                  <span className={hasShortage ? 'font-bold text-red-600' : 'text-emerald-700 font-medium'}>
                                    {inv.orders_accepted_count} / {inv.orders_count} ta
                                    {hasShortage ? ' (Kamomad!)' : ''}
                                  </span>
                                ) : (
                                  <span>{inv.orders_count} ta</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-xs ${
                                    inv.status === 'CANCELED'
                                      ? 'bg-red-100 text-red-800'
                                      : 'bg-indigo-100 text-indigo-800'
                                  }`}
                                >
                                  {inv.status}
                                </span>
                              </td>
                              <td className="py-2.5 pl-3 text-right space-x-1 whitespace-nowrap">
                                <button
                                  disabled={!!busyAction}
                                  onClick={() =>
                                    openPdfBlob(
                                      `/uzum-market/invoices/${inv.id}/print`,
                                      `uzum-invoice-${inv.invoice_number}.pdf`
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
                                >
                                  <Printer className="w-3.5 h-3.5" /> Akt (PDF)
                                </button>
                                <button
                                  disabled={!!busyAction}
                                  onClick={() =>
                                    openPdfBlob(
                                      `/uzum-market/invoices/${inv.id}/closing-documents`,
                                      `uzum-closing-${inv.invoice_number}.pdf`
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
                                >
                                  <FileText className="w-3.5 h-3.5" /> Qabul akti
                                </button>
                                <button
                                  disabled={!!busyAction}
                                  onClick={() => openInvoiceOrdersModal(inv)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
                                >
                                  <ListChecks className="w-3.5 h-3.5" /> Buyurtmalar
                                </button>
                                {inv.status !== 'CANCELED' && (
                                  <>
                                    {(inv.order_ids || []).length > 0 && (
                                      <>
                                        <button
                                          disabled={!!busyAction}
                                          onClick={() => openTimeSlotModal(inv)}
                                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium border border-indigo-200 text-indigo-700 hover:bg-indigo-50 rounded-lg"
                                        >
                                          <Clock className="w-3.5 h-3.5" /> Vaqt
                                        </button>
                                        {inv.status !== 'ACCEPTED' && (
                                          <button
                                            disabled={!!busyAction}
                                            onClick={() => handleToggleAutoSlot(inv)}
                                            title="Hozirgidan ertaroq bo'sh taym-slot chiqsa avtomatik ko'chirish"
                                            className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-lg border ${
                                              inv.auto_earlier_slot
                                                ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                                            }`}
                                          >
                                            <Target className="w-3.5 h-3.5" />
                                            {inv.auto_earlier_slot ? 'Avto: Yoqilgan' : 'Avto-Slot'}
                                          </button>
                                        )}
                                      </>
                                    )}
                                    <button
                                      disabled={!!busyAction}
                                      onClick={() => handleCancelInvoice(inv.id)}
                                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg"
                                    >
                                      Bekor
                                    </button>
                                  </>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: VOZVRATLAR */}
          {tab === 'returns' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-slate-900">Vozvratlar (Qaytarilgan tovarlar)</h3>
                  <p className="text-xs text-slate-500">
                    Qaytgan tovarlarni Uzum&apos;dan yuklab, bir bosishda E-Code omboriga qayta kirim qiling
                  </p>
                </div>
                <button
                  disabled={!!busyAction}
                  onClick={() =>
                    runConnAction('sync-returns', (d) => `${d.fetched} ta vozvrat olindi`, loadReturns)
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'sync-returns' ? 'animate-spin' : ''}`} />
                  Vozvratlarni tortish
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                      <th className="py-2 pr-3">Vozvrat #</th>
                      <th className="py-2 px-3">Turi / Status</th>
                      <th className="py-2 px-3">Tovarlar</th>
                      <th className="py-2 px-3">Ombor holati</th>
                      <th className="py-2 pl-3 text-right">Amal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {returnsList.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-400">
                          Vozvratlar topilmadi. &quot;Vozvratlarni tortish&quot; tugmasini bosing.
                        </td>
                      </tr>
                    ) : (
                      returnsList.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2.5 pr-3 font-medium">
                            <div>{r.external_number || `#${r.uzum_return_id}`}</div>
                            <div className="text-xs text-slate-400">Do&apos;kon: {r.shop_id}</div>
                          </td>
                          <td className="py-2.5 px-3 text-xs">
                            <div>{r.return_type}</div>
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">{r.status}</span>
                          </td>
                          <td className="py-2.5 px-3 text-xs text-slate-600">
                            {(r.items || []).map((it, idx) => (
                              <div key={idx}>
                                {it.productTitle || it.skuTitle || `SKU ${it.skuId}`} × {it.packedAmount || it.amount}
                              </div>
                            ))}
                          </td>
                          <td className="py-2.5 px-3 text-xs">
                            {r.restocked_at ? (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                                Omborga kirim qilingan
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                                Kutilmoqda
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 pl-3 text-right">
                            {!r.restocked_at && (
                              <button
                                disabled={busyAction === `restock-${r.id}`}
                                onClick={() => handleRestockReturn(r.id)}
                                className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50"
                              >
                                <RotateCcw className="w-3.5 h-3.5" /> Omborga qayta kirim
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3B: FBO NAKLADNOYLAR */}
          {tab === 'fbo' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-slate-900">FBO yetkazib berish nakladnoylari</h3>
                  <p className="text-xs text-slate-500">
                    Uzum omboriga (FBO) topshirilgan tovar partiyalari va qabul qilingan soni
                  </p>
                </div>
                <button
                  disabled={!!busyAction}
                  onClick={loadFboInvoices}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Yangilash
                </button>
              </div>
              <div className="bg-amber-50/70 border border-amber-200 rounded-xl px-3.5 py-2.5 text-xs text-amber-900">
                <b>Eslatma:</b> Uzum Seller OpenAPI orqali FBO nakladnoy qoldig&apos;i va qabul kamomadi avtomatik kuzatiladi (brak/kamomad chiqsa Telegramga xabar boradi). Avtomatik taym-slot ko&apos;chirish esa rasmiy OpenAPI orqali hozircha <b>Buyurtmalar → FBS Aktlar</b> bo&apos;limida ishlaydi.
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                      <th className="py-2 pr-3">Nakladnoy #</th>
                      <th className="py-2 px-3">Ombor / Do&apos;kon</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3 text-right">Soni</th>
                      <th className="py-2 pl-3 text-right">Tarkibi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {fboInvoices.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-400">
                          FBO nakladnoylari topilmadi
                        </td>
                      </tr>
                    ) : (
                      fboInvoices.map((inv) => (
                        <tr key={`${inv.shop_id}-${inv.id}`}>
                          <td className="py-2.5 pr-3 font-medium">{inv.invoice_number}</td>
                          <td className="py-2.5 px-3 text-xs text-slate-600">
                            <div>{inv.stock || 'Uzum ombori'}</div>
                            <div className="text-slate-400">Do&apos;kon: {inv.shop_id}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="px-2 py-0.5 rounded-full text-xs bg-emerald-100 text-emerald-800">
                              {inv.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right">{inv.total_amount} dona</td>
                          <td className="py-2.5 pl-3 text-right">
                            <button
                              onClick={() => openFboProducts(inv)}
                              className="px-2.5 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50 rounded-lg"
                            >
                              Tovarlarni ko&apos;rish
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3.8: YO'QOLISH VA SVERKA */}
          {tab === 'discrepancy' && (
            <UzumDiscrepancyTab
              discrepancy={discrepancy}
              discrepancyLoading={discrepancyLoading}
              busyAction={busyAction}
              onRefresh={loadDiscrepancy}
              onRestockReturn={handleRestockReturn}
            />
          )}

          {/* TAB 4: ANALITIKA VA SOF FOYDA (P&L) */}
          {tab === 'analytics' && (
            <UzumAnalyticsTab
              connId={activeConnId}
              daysBack={daysBack}
              setDaysBack={setDaysBack}
              analytics={analytics}
              busyAction={busyAction}
              onSyncFinance={() =>
                runConnAction(
                  'sync-finance',
                  (d) => `Moliya yangilandi: ${d.finance_orders} ta sotuv, ${d.expenses} ta xarajat`,
                  loadAnalytics,
                  { days_back: daysBack }
                )
              }
            />
          )}

          {/* TAB 4B: UZUM DARSLIKLAR */}
          {tab === 'academy' && (
            <UzumAcademyTab connId={activeConnId} onNavigateTab={setTab} />
          )}

          {/* TAB 5: SOZLAMALAR */}
          {tab === 'settings' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 max-w-2xl">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Asosiy ombor (FBS qoldiq uchun)</label>
                  <select
                    value={activeConn.default_warehouse_id || ''}
                    onChange={(e) =>
                      handleUpdateConn({ default_warehouse_id: e.target.value ? Number(e.target.value) : null })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  >
                    <option value="">Barcha omborlar yig&apos;indisi</option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>{w.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Narx manbai</label>
                  <select
                    value={activeConn.price_source}
                    onChange={(e) => handleUpdateConn({ price_source: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  >
                    <option value="sale_price">Chakana narx (sale_price)</option>
                    <option value="wholesale_price">Ulgurji narx (wholesale_price)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={activeConn.auto_sync_stocks}
                    onChange={(e) => handleUpdateConn({ auto_sync_stocks: e.target.checked })}
                  />
                  Avtomatik qoldiq sinxronizatsiyasi (har 3 daqiqada)
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={activeConn.auto_pull_orders}
                    onChange={(e) => handleUpdateConn({ auto_pull_orders: e.target.checked })}
                  />
                  Avtomatik buyurtma tortish (har 3 daqiqada)
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={Boolean(activeConn.auto_confirm_orders)}
                    onChange={(e) => handleUpdateConn({ auto_confirm_orders: e.target.checked })}
                  />
                  Yangi buyurtmalarni avtomatik tasdiqlash (CREATED → PACKING)
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={Boolean(activeConn.auto_create_sale)}
                    onChange={(e) => handleUpdateConn({ auto_create_sale: e.target.checked })}
                  />
                  Buyurtma COMPLETED bo&apos;lganda E-Code&apos;da avtomatik sotuv (Sale) yaratish
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={activeConn.notify_tg_orders !== false}
                    onChange={(e) => handleUpdateConn({ notify_tg_orders: e.target.checked })}
                  />
                  Yangi buyurtma tushganda Telegram botdan tezkor xabar yuborish
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={activeConn.notify_tg_defects !== false}
                    onChange={(e) => handleUpdateConn({ notify_tg_defects: e.target.checked })}
                  />
                  Brak, yo&apos;qolish yoki yangi vozvrat chiqsa Admin Telegramga ogohlantirish yuborish
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={activeConn.auto_hunt_timeslots !== false}
                    onChange={(e) => handleUpdateConn({ auto_hunt_timeslots: e.target.checked })}
                  />
                  Avto-Taym-Slot ovchisi (har 3 daqiqada ertaroq FBS taym-slot qidirish)
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={activeConn.is_sandbox}
                    onChange={(e) => handleUpdateConn({ is_sandbox: e.target.checked })}
                  />
                  Sandbox (lokal simulyatsiya rejimi)
                </label>
              </div>

              {(activeConn.shops_cache || []).length > 0 && (
                <div className="pt-2">
                  <div className="text-xs font-medium text-slate-600 mb-2">Tanlangan Uzum do&apos;konlari</div>
                  <div className="flex flex-wrap gap-2">
                    {activeConn.shops_cache.map((s) => {
                      const selected = (activeConn.selected_shop_ids || []).includes(s.id);
                      return (
                        <button
                          key={s.id}
                          onClick={() => {
                            const cur = activeConn.selected_shop_ids || [];
                            const next = selected ? cur.filter((x) => x !== s.id) : [...cur, s.id];
                            handleUpdateConn({ selected_shop_ids: next });
                          }}
                          className={`px-3 py-1.5 text-xs rounded-xl border ${
                            selected
                              ? 'bg-indigo-50 border-indigo-400 text-indigo-700 font-medium'
                              : 'bg-white border-slate-200 text-slate-600'
                          }`}
                        >
                          {s.name} (#{s.id})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="pt-4 border-t border-slate-200 flex justify-end">
                <button
                  onClick={handleDeleteConn}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg"
                >
                  <Trash2 className="w-4 h-4" /> Ulanishni o&apos;chirish
                </button>
              </div>
            </div>
          )}

          {/* TAB 6: LOGLAR */}
          {tab === 'logs' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                    <th className="py-2 pr-3">Vaqt</th>
                    <th className="py-2 px-3">Amal</th>
                    <th className="py-2 px-3">Holat</th>
                    <th className="py-2 px-3">Soni</th>
                    <th className="py-2 px-3">Xabar</th>
                    <th className="py-2 pl-3">X-Request-Id</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 pr-3 text-xs text-slate-500 whitespace-nowrap">
                        {l.created_at ? new Date(l.created_at).toLocaleString('uz-UZ') : '—'}
                      </td>
                      <td className="py-2 px-3 font-medium text-xs">{l.action}</td>
                      <td className="py-2 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs ${
                            l.status === 'ok' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {l.status} {l.http_status ? `(${l.http_status})` : ''}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-xs">{l.items_count}</td>
                      <td className="py-2 px-3 text-xs text-slate-600">{l.message || '—'}</td>
                      <td className="py-2 pl-3 text-xs text-slate-400 font-mono">{l.request_id || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* Yangi ulanish modali */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form onSubmit={handleCreate} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <h2 className="text-lg font-bold text-slate-900">Uzum Market ulanishi</h2>
            <div className="text-xs bg-slate-50 border border-slate-200 rounded-xl p-3 text-slate-600 space-y-1">
              <div className="font-semibold text-slate-800">API kalitni qayerdan olasiz?</div>
              <div>1. <b>seller.uzum.uz</b> kabinetiga kiring → yuqori o&apos;ngda <b>Мой профиль → Ключи API</b></div>
              <div>2. <b>Создать ключ</b> → do&apos;konlarni belgilang, tahrirlash huquqi va <b>Неограниченный</b> muddat tanlang</div>
              <div>3. Kalitni nusxalab shu yerga joylang (har bir YaTT/MChJ o&apos;z kalitini kiritadi)</div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Nomi</label>
              <input
                required
                value={createForm.name}
                onChange={(e) => setCreateForm((s) => ({ ...s, name: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700 bg-amber-50 border border-amber-200 p-2.5 rounded-xl">
              <input
                type="checkbox"
                checked={createForm.is_sandbox}
                onChange={(e) => setCreateForm((s) => ({ ...s, is_sandbox: e.target.checked }))}
              />
              Lokal Sandbox (tokensiz testlash rejimi)
            </label>
            {!createForm.is_sandbox && (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Uzum Seller API Token (&laquo;Ключи API&raquo; dan)
                </label>
                <input
                  required
                  type="password"
                  value={createForm.api_token}
                  onChange={(e) => setCreateForm((s) => ({ ...s, api_token: e.target.value }))}
                  placeholder="Authorization tokenni kiriting..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Ombor</label>
              <select
                value={createForm.default_warehouse_id}
                onChange={(e) => setCreateForm((s) => ({ ...s, default_warehouse_id: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
              >
                <option value="">Barcha omborlar yig&apos;indisi</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                Bekor
              </button>
              <button
                disabled={busyAction === 'create'}
                type="submit"
                className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl disabled:opacity-50"
              >
                {busyAction === 'create' ? 'Tekshirilmoqda...' : 'Ulash'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Nakladnoy yaratish modali */}
      {showInvoiceModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">FBS Nakladnoy (Topshirish akti)</h3>
              <button onClick={() => setShowInvoiceModal(false)} className="text-slate-400 hover:text-slate-700">✕</button>
            </div>
            <div className="text-xs text-slate-600">
              Tanlangan buyurtmalar: <b>{selectedOrderIds.map((id) => `#${id}`).join(', ')}</b>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Topshirish punkti (DOP / PVZ)</label>
              <select
                value={selectedDopUuid}
                onChange={(e) => handleChangeDop(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
              >
                {dopPoints.map((d) => (
                  <option key={d.uuid} value={d.uuid}>
                    [{d.type}] {d.address}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Qulay vaqt (Taym-slot)</label>
              <select
                value={selectedSlotIdx}
                onChange={(e) => setSelectedSlotIdx(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
              >
                {timeSlots.map((s, idx) => (
                  <option key={idx} value={idx}>
                    {(s.timeFrom || '').slice(0, 16)} → {(s.timeTo || '').slice(11, 16)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowInvoiceModal(false)}
                className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                Bekor
              </button>
              <button
                disabled={busyAction === 'create-invoice'}
                onClick={handleCreateInvoice}
                className="px-4 py-2 text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl disabled:opacity-50"
              >
                {busyAction === 'create-invoice' ? 'Yaratilmoqda...' : 'Nakladnoy yaratish'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Qo'llanma modali */}
      {showGuide && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Uzum Market API ulash qo&apos;llanmasi</h3>
              <button onClick={() => setShowGuide(false)} className="text-slate-400 hover:text-slate-700">✕</button>
            </div>
            <div className="space-y-3 text-sm text-slate-700">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <b>1-qadam. API kalit olish (har bir YaTT/MChJ uchun alohida):</b>
                <p className="text-xs text-slate-600 mt-1">
                  <b>seller.uzum.uz</b> kabinetiga kiring → o&apos;ng yuqoridan <b>Мой профиль → Ключи API → Создать ключ</b>.
                  Barcha do&apos;konlarni belgilang, tahrirlash ruxsatini va <b>Неограниченный</b> muddatni tanlang.
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <b>2-qadam. Tovar kartochkalari:</b>
                <p className="text-xs text-slate-600 mt-1">
                  Uzum API qoidalari bo&apos;yicha yangi kartochka 1 marta <b>seller.uzum.uz</b> da ochiladi (xuddi MoySklad/1C kabi).
                  So&apos;ng E-Code da <b>&laquo;Katalogni sinxronlash&raquo;</b> bosilganda barkod/artikul orqali omboringiz bilan avtomatik bog&apos;lanadi.
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <b>3-qadam. Kundalik ish (100% E-Code ichida):</b>
                <p className="text-xs text-slate-600 mt-1">
                  Qoldiq va narx boshqaruvi, buyurtmani tasdiqlash, <b>PDF stiker</b> va <b>nakladnoy</b> chiqarish,
                  <b>vozvratlarni</b> omborga qaytarish hamda komissiya + tannarx bo&apos;yicha <b>sof foyda (P&amp;L)</b> hisobotlari shu sahifada yuradi.
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                onClick={() => setShowGuide(false)}
                className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-xl"
              >
                Tushunarli
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Kartochka tayyorlash modali */}
      {showCardPrep && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-5 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Uzum kartochkasini tayyorlash</h3>
              <button onClick={() => setShowCardPrep(false)} className="text-slate-400 hover:text-slate-700">✕</button>
            </div>
            <p className="text-xs text-slate-500">
              Uzum Seller kabinetida yangi kartochka ochish uchun E-Code tovaridan UZ/RU nom, tavsif, barkod va MXIK tayyorlab beradi.
            </p>
            <input
              value={cardQuery}
              onChange={(e) => setCardQuery(e.target.value)}
              placeholder="E-Code tovarini qidiring..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
            />
            {!cardPrepData ? (
              <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {cardProducts.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => loadCardPrep(p.id)}
                    className="w-full text-left px-3 py-2 hover:bg-indigo-50 flex items-center justify-between text-sm"
                  >
                    <div>
                      <div className="font-medium text-slate-900">{p.name}</div>
                      <div className="text-xs text-slate-500">Barkod: {p.barcode} • SKU: {p.sku}</div>
                    </div>
                    <span className="text-xs text-indigo-600 font-medium">Tayyorlash →</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-3">
                <button onClick={() => setCardPrepData(null)} className="text-xs text-indigo-600 hover:underline">
                  ← Boshqa tovar tanlash
                </button>
                <div className="grid grid-cols-2 gap-2">
                  {cardPrepData.checklist.map((chk, idx) => (
                    <div
                      key={idx}
                      className={`px-3 py-2 rounded-xl text-xs border ${
                        chk.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-amber-50 border-amber-200 text-amber-800'
                      }`}
                    >
                      {chk.ok ? '✓' : '!'} {chk.label}
                    </div>
                  ))}
                </div>
                <div className="space-y-2 text-xs">
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="flex justify-between items-center mb-1">
                      <b>Nomi (UZ) / Barkod / MXIK</b>
                      <button
                        onClick={() => copyText(`${cardPrepData.title_uz}\nBarkod: ${cardPrepData.barcode}\nMXIK: ${cardPrepData.mxik_code}`, 'Nomi')}
                        className="inline-flex items-center gap-1 text-indigo-600"
                      >
                        <Copy className="w-3.5 h-3.5" /> Nusxalash
                      </button>
                    </div>
                    <div>{cardPrepData.title_uz}</div>
                    <div className="text-slate-500 mt-1">Barkod: {cardPrepData.barcode} • MXIK: {cardPrepData.mxik_code || 'kiritilmagan'}</div>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="flex justify-between items-center mb-1">
                      <b>Tavsif (O&apos;zbekcha)</b>
                      <button onClick={() => copyText(cardPrepData.description_uz, 'UZ tavsif')} className="inline-flex items-center gap-1 text-indigo-600">
                        <Copy className="w-3.5 h-3.5" /> Nusxalash
                      </button>
                    </div>
                    <pre className="whitespace-pre-wrap font-sans text-slate-700">{cardPrepData.description_uz}</pre>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="flex justify-between items-center mb-1">
                      <b>Описание (Русский)</b>
                      <button onClick={() => copyText(cardPrepData.description_ru, 'RU tavsif')} className="inline-flex items-center gap-1 text-indigo-600">
                        <Copy className="w-3.5 h-3.5" /> Nusxalash
                      </button>
                    </div>
                    <pre className="whitespace-pre-wrap font-sans text-slate-700">{cardPrepData.description_ru}</pre>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* FBO tarkibi modali */}
      {fboDetail && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-3 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">FBO Nakladnoy {fboDetail.invoice.invoice_number}</h3>
              <button onClick={() => setFboDetail(null)} className="text-slate-400 hover:text-slate-700">✕</button>
            </div>
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {fboDetail.items.map((it, idx) => (
                <div key={idx} className="px-3 py-2 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-medium text-slate-900">{it.skuTitle || `SKU ${it.skuId}`}</div>
                    <div className="text-slate-400">{it.barcode}</div>
                  </div>
                  <div className="font-medium text-emerald-700">
                    {it.acceptedAmount ?? it.amount} / {it.amount} dona
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SKU Qadoqlash QR/Shtrixkod modali */}
      {showBarcodeModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Qadoqlash uchun QR / Shtrixkod Stikerlar (PDF)</h3>
              <button onClick={() => setShowBarcodeModal(false)} className="text-slate-400 hover:text-slate-700">✕</button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Stiker o&apos;lchami / formati</label>
              <select
                value={selectedBarcodeTypeId}
                onChange={(e) => setSelectedBarcodeTypeId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
              >
                {barcodeTypes.map((bt) => (
                  <option key={bt.id} value={bt.id}>
                    {String(bt.title || '').includes('mm')
                      ? bt.title
                      : `${bt.title} (${bt.length}×${bt.width} mm)`}
                  </option>
                ))}
              </select>
            </div>
            {activeConn?.is_sandbox && (
              <div className="text-[11px] bg-amber-50 text-amber-800 border border-amber-200 rounded-xl px-3 py-2">
                Hozir <b>Sandbox (lokal test)</b> yoqilgan — stiker namunaviy PDF ko&apos;rinishida chiqadi. Haqiqiy Uzum Seller API tokenini ulasangiz, Uzum&apos;ning rasmiy shtrixkod/QR PDF hujjati keladi.
              </div>
            )}
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-60 overflow-y-auto">
              {skuMaps
                .filter((m) => selectedSkuIds.includes(m.id))
                .map((m) => (
                  <div key={m.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{m.uzum_product_title || m.uzum_sku_title}</div>
                      <div className="text-slate-400">SKU {m.uzum_sku_id} • {m.uzum_barcode || '—'}</div>
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={barcodeAmounts[m.id] || 1}
                      onChange={(e) =>
                        setBarcodeAmounts((prev) => ({ ...prev, [m.id]: Number(e.target.value) || 1 }))
                      }
                      className="w-20 px-2 py-1 border border-slate-300 rounded-lg text-right"
                    />
                  </div>
                ))}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                onClick={() => setShowBarcodeModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Bekor
              </button>
              <button
                disabled={busyAction === 'print-barcodes' || !selectedBarcodeTypeId}
                onClick={() => handlePrintSkuBarcodes({ directPrint: false })}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                <Eye className="w-3.5 h-3.5" /> Ko&apos;rish / PDF
              </button>
              <button
                disabled={busyAction === 'print-barcodes' || !selectedBarcodeTypeId}
                onClick={() => handlePrintSkuBarcodes({ directPrint: true })}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5" /> Chop etish
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Buyurtma Markirovka / IMEI modali */}
      {identifierOrder && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">IMEI / Asl Belgisi markirovka (#{identifierOrder.uzum_order_id})</h3>
              <button onClick={() => setIdentifierOrder(null)} className="text-slate-400 hover:text-slate-700">✕</button>
            </div>
            <p className="text-xs text-slate-500">
              Har bir pozitsiya uchun majburiy IMEI yoki DataMatrix markirovka kodini kiriting (bir nechta bo&apos;lsa vergul bilan ajrating).
            </p>
            <div className="space-y-3">
              {(identifierOrder.items || []).map((it, idx) => {
                const key = it.orderItemId || it.id || idx + 1;
                return (
                  <div key={key} className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700">
                      {it.title || `SKU ${it.skuId}`} (Item #{key} • {it.amount || 1} dona)
                    </label>
                    <input
                      value={identifierValues[key] || ''}
                      onChange={(e) => setIdentifierValues((prev) => ({ ...prev, [key]: e.target.value }))}
                      placeholder="Masalan: 356938035643809"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                    />
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setIdentifierOrder(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Bekor
              </button>
              <button
                disabled={!!busyAction}
                onClick={handleSaveIdentifiers}
                className="px-4 py-2 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50"
              >
                Uzum&apos;ga yuborish
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Buyurtmani sabab bilan bekor qilish modali */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Buyurtmani bekor qilish (#{cancelTarget.uzum_order_id})</h3>
              <button onClick={() => setCancelTarget(null)} className="text-slate-400 hover:text-slate-700">✕</button>
            </div>
            {returnReasons.length > 0 ? (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Bekor qilish sababi (Uzum)</label>
                <select
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                >
                  {returnReasons.map((r, idx) => (
                    <option key={idx} value={r.reason}>{r.reason}</option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Sabab (ixtiyoriy)</label>
                <input
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Masalan: OUT_OF_STOCK"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button onClick={() => setCancelTarget(null)} className="px-4 py-2 text-xs text-slate-600 hover:bg-slate-100 rounded-lg">
                Orqaga
              </button>
              <button
                disabled={!!busyAction}
                onClick={submitCancelWithReason}
                className="px-4 py-2 text-xs font-medium bg-red-600 text-white rounded-lg hover:bg-red-700"
              >
                Bekor qilishni tasdiqlash
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Buyurtma tafsiloti modali */}
      {orderDetailModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-3 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Buyurtma #{orderDetailModal.uzum_order_id} tafsiloti</h3>
              <button onClick={() => setOrderDetailModal(null)} className="text-slate-400 hover:text-slate-700">✕</button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded-xl">
              <div>Sxema: <b>{orderDetailModal.scheme}</b></div>
              <div>Status: <b>{orderDetailModal.status}</b></div>
              <div>Summa: <b>{fmt(orderDetailModal.total_price)} so&apos;m</b></div>
              <div>Do&apos;kon: <b>{orderDetailModal.shop_id}</b></div>
            </div>
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {(orderDetailModal.items || []).map((it, idx) => (
                <div key={idx} className="px-3 py-2 flex justify-between text-xs">
                  <span>{it.title || `SKU ${it.skuId}`}</span>
                  <b>× {it.amount || it.quantity || 1}</b>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* FBS Nakladnoy buyurtmalari va tarkibni o'zgartirish modali */}
      {invoiceOrdersModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-3 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Nakladnoy #{invoiceOrdersModal.invoice.invoice_number} buyurtmalari</h3>
              <button onClick={() => setInvoiceOrdersModal(null)} className="text-slate-400 hover:text-slate-700">✕</button>
            </div>
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {invoiceOrdersModal.items.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-400">Buyurtmalar ro&apos;yxati bo&apos;sh</div>
              ) : (
                invoiceOrdersModal.items.map((it, idx) => {
                  const oid = it.orderId || it.id;
                  return (
                    <div key={idx} className="px-3 py-2 flex items-center justify-between text-xs gap-2">
                      <div>
                        <div className="font-medium text-slate-900">Buyurtma #{oid}</div>
                        <div className="text-slate-400">{it.status || '—'} • {fmt(it.price || 0)} so&apos;m</div>
                      </div>
                      {invoiceOrdersModal.invoice.status !== 'CANCELED' && oid && (
                        <button
                          disabled={!!busyAction}
                          onClick={() => removeInvoiceOrder(invoiceOrdersModal.invoice.id, oid)}
                          className="px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 rounded"
                        >
                          Nakladnoydan chiqarish
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* FBS Nakladnoy vaqt oynasini almashtirish modali */}
      {timeSlotModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Vaqt oynasini o&apos;zgartirish (#{timeSlotModal.invoice_number})</h3>
              <button onClick={() => setTimeSlotModal(null)} className="text-slate-400 hover:text-slate-700">✕</button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Topshirish punkti (DOP)</label>
              <select
                value={timeSlotDopUuid}
                onChange={(e) => handleTimeSlotDopChange(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
              >
                {timeSlotDops.map((d) => (
                  <option key={d.uuid} value={d.uuid}>{d.address}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Yangi vaqt oynasi</label>
              <select
                value={timeSlotIdx}
                onChange={(e) => setTimeSlotIdx(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
              >
                {timeSlotList.map((s, idx) => (
                  <option key={idx} value={idx}>
                    {String(s.timeFrom || '').slice(0, 16)} → {String(s.timeTo || '').slice(11, 16)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setTimeSlotModal(null)} className="px-4 py-2 text-xs text-slate-600 hover:bg-slate-100 rounded-lg">
                Bekor
              </button>
              <button
                disabled={!!busyAction || !timeSlotDopUuid}
                onClick={submitTimeSlotUpdate}
                className="px-4 py-2 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
              >
                Saqlash
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tovar bog'lash modali */}
      {linkTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-3 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">EcodeWeb tovariga bog&apos;lash</h3>
              <button onClick={() => setLinkTarget(null)} className="text-slate-400 hover:text-slate-700">✕</button>
            </div>
            <div className="text-xs text-slate-500">
              Uzum: <b>{linkTarget.uzum_product_title}</b> (SKU {linkTarget.uzum_sku_id})
            </div>
            <input
              value={prodQuery}
              onChange={(e) => setProdQuery(e.target.value)}
              placeholder="EcodeWeb tovar nomi, barkodi yoki SKU qidiring..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
            />
            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {prodResults.map((p) => (
                <button
                  key={p.id}
                  onClick={() => handleLinkProduct(p.id)}
                  className="w-full text-left px-3 py-2 hover:bg-indigo-50 flex items-center justify-between text-sm"
                >
                  <div>
                    <div className="font-medium text-slate-900">{p.name}</div>
                    <div className="text-xs text-slate-500">Barkod: {p.barcode} • SKU: {p.sku}</div>
                  </div>
                  <span className="text-xs font-medium text-slate-600">{fmt(p.sale_price)}</span>
                </button>
              ))}
              {prodResults.length === 0 && (
                <div className="p-4 text-center text-xs text-slate-400">Mos tovar topilmadi</div>
              )}
            </div>
            {linkTarget.product_id && (
              <button onClick={() => handleLinkProduct(null)} className="text-xs text-red-600 hover:underline">
                Bog&apos;lanishni uzish
              </button>
            )}
          </div>
        </div>
      )}

      {/* PDF Ko'rish va Chop etish modali */}
      {pdfPreview && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-4xl w-full h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-slate-900 text-sm">{pdfPreview.title}</div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => triggerDirectPrint(pdfPreview.url)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
                >
                  <Printer className="w-3.5 h-3.5" /> Chop etish
                </button>
                <a
                  href={pdfPreview.url}
                  download={pdfPreview.filename}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" /> Yuklab olish
                </a>
                <a
                  href={pdfPreview.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Yangi oyna
                </a>
                <button
                  onClick={closePdfPreview}
                  className="px-2.5 py-1 text-slate-500 hover:text-slate-800 font-bold"
                >
                  ✕
                </button>
              </div>
            </div>
            <iframe
              ref={pdfIframeRef}
              src={pdfPreview.url}
              title={pdfPreview.filename}
              className="w-full flex-1 bg-slate-100"
            />
          </div>
        </div>
      )}

      {/* Yagona tasdiqlash modali */}
      {confirmDialog && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-2xl">
            <h3 className="font-bold text-slate-900">{confirmDialog.title}</h3>
            <p className="text-sm text-slate-600">{confirmDialog.message}</p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmDialog(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {t('uzum.confirmCancel') || 'Bekor qilish'}
              </button>
              <button
                onClick={async () => {
                  const fn = confirmDialog.onConfirm;
                  setConfirmDialog(null);
                  if (fn) await fn();
                }}
                className={`px-4 py-2 text-xs font-medium text-white rounded-lg ${
                  confirmDialog.danger ? 'bg-red-600 hover:bg-red-700' : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                {confirmDialog.confirmLabel || t('uzum.confirmOk') || 'Tasdiqlash'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
