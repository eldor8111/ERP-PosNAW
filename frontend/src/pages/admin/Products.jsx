import { useRef, useState, useEffect, useLayoutEffect, useCallback, useMemo, lazy, Suspense } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { loadXLSX, loadSaveAs } from '../../utils/excelLazy';
import api from '../../api/axios';
import BarcodePrintModal from '../../components/BarcodeTemplates';
import BranchSelect from '../../components/BranchSelect';
import { useLang } from '../../context/LangContext';
import { useAuth } from '../../context/AuthContext';
import toast from 'react-hot-toast';
import { Listbox, ListboxButton, ListboxOptions, ListboxOption } from '@headlessui/react';
import { ChevronsUpDown, CheckIcon, Search, Layers, ToggleLeft, Warehouse, ListOrdered, SearchIcon, Flame, CircleCheck, PencilRuler, TrendingUp, TrendingDown, Banknote, Wallet, BarChart3, Box, EllipsisVertical, ChevronsRight, ChevronsLeft, ChevronLeft, ChevronRight, ChevronDown, Binary, Trash2, Folder, FolderOpen, CornerDownRight, Plus } from 'lucide-react';

// ── Extracted modules ──────────────────────────────────────────
import {
  BASE_URL, fmtPrice, parsePrice, fmt,
  genBarcode, BARCODE_FORMATS, genBarcodeByFormat,
  statusMeta, movTypeMeta,
  emptyProduct, emptyBulkRow,
  normalizeApos, emptyCategory, emptyBinLoc,
  PRICE_FIELD_KEYS, inputCls, errCls,
} from './products/constants';
import {
  ProdSearch, RowMenu, StatusBadge,
  Modal, Field, ImageUploadZone, uploadProductImage,
  CurrencyDropdown, BulkStockEditModal,
} from './products/SharedComponents';
import SizeMatrixModal from './products/SizeMatrixModal';
import useCompanyFeatures from '../../hooks/useCompanyFeatures';
// Restoran: taomlar, yarim tayyor, ingredientlar, tex kartalar, qo'shimchalar va sexlar shu sahifadagi "Menyu" tabida
const RestaurantMenu = lazy(() => import('./restaurant/RestaurantMenu'));
import { ImagePick, imgSrc } from './restaurant/ImagePick';
import RecipeEditor from './products/RecipeEditor';
import PharmacyProductModal, { SubstancePicker, CONTROL_CLASSES, DOSAGE_FORMS, emptyPack, packLevels, packPrices, packToUnits, packSummary } from '../../components/PharmacyProductModal';
import {
  PHARMA_IMPORT_FIELDS, PHARMA_NUM_KEYS, cleanPharmaNum, pharmaMapHeader, pharmaImportPreview, downloadPharmacyTemplate,
  isoDateCells, PHARMA_EXPORT_HEADERS, pharmaExportRow, pharmaExportLines, pharmaChunks, pharmaLotRows, pharmaExportColMap,
} from './products/pharmacyImport';
import useBulkVoice from './products/useBulkVoice';
import { isScaleUnit } from '../../utils/scale';
import { buildShtrixM, buildTma, buildRongta } from '../../utils/scaleExport';

/* Saqlash joylarini o'zgartira oladigan rollar (backend BIN_WRITE_ROLES bilan bir xil) */
const BIN_WRITE_ROLES = ['super_admin', 'admin', 'director', 'warehouse', 'manager'];

/* MXIK sinxronizatsiya holati — rang va izoh */
const getMxikStatusMeta = (t) => ({
  unknown: { color: 'bg-slate-300', label: t('product.mxikStatusUnknown') },
  active: { color: 'bg-emerald-500', label: t('product.mxikStatusActive') },
  disabled: { color: 'bg-red-500', label: t('product.mxikStatusDisabled') },
  error: { color: 'bg-amber-500', label: t('product.mxikStatusError') },
});

/* ═══════════════════════════════════════════════════ */
// T4.3: mahsulot kartochkasida filial narxlari (korxona narxini filial bo'yicha ustidan yozish)
const BRANCH_PRICE_ROLES = ['admin', 'director', 'manager', 'super_admin'];
function BranchPricesSection({ productId }) {
  const { t } = useLang();
  const tf = (key, fallback) => { const v = t(key); return v === key ? fallback : v; };
  const [rows, setRows] = useState([]);   // [{ branch, item, sale, wholesale, busy }]
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const br = await api.get('/branches', { _suppressToast: true });
      const branches = Array.isArray(br.data) ? br.data : [];
      const out = await Promise.all(branches.map(async (b) => {
        try {
          const r = await api.get('/branch-prices', { params: { branch_id: b.id, product_id: productId, limit: 1 }, _suppressToast: true });
          const item = r.data?.items?.[0] || null;
          return {
            branch: b, item,
            sale: item?.branch_sale_price != null ? String(Number(item.branch_sale_price)) : '',
            wholesale: item?.branch_wholesale_price != null ? String(Number(item.branch_wholesale_price)) : '',
          };
        } catch { return { branch: b, item: null, sale: '', wholesale: '', denied: true }; }
      }));
      setRows(out);
    } catch { setRows([]); }
    setLoading(false);
  }, [productId]);

  useEffect(() => { load(); }, [load]);

  const setField = (id, field, val) => setRows(rs => rs.map(r => (r.branch.id === id ? { ...r, [field]: val } : r)));

  const save = async (r) => {
    const num = (v) => (v === '' ? null : Number(v));
    setField(r.branch.id, 'busy', true);
    try {
      await api.put(`/branch-prices/${r.branch.id}/${productId}`, { sale_price: num(r.sale), wholesale_price: num(r.wholesale) });
      toast.success(tf('branchPrices.saved', 'Filial narxi saqlandi'));
      await load();
    } catch (e) {
      toast.error(e?.response?.data?.detail || tf('branchPrices.saveFailed', "Saqlab bo'lmadi"));
      setField(r.branch.id, 'busy', false);
    }
  };

  const remove = async (r) => {
    setField(r.branch.id, 'busy', true);
    try {
      await api.delete(`/branch-prices/${r.branch.id}/${productId}`);
      toast.success(tf('branchPrices.removed', 'Korxona narxiga qaytarildi'));
      await load();
    } catch (e) {
      toast.error(e?.response?.data?.detail || tf('branchPrices.saveFailed', "Saqlab bo'lmadi"));
      setField(r.branch.id, 'busy', false);
    }
  };

  if (loading) return null;
  if (rows.length === 0) return null;
  const co = rows.find(r => r.item)?.item || null;
  return (
    <div className="border border-slate-200 rounded-xl p-4 bg-white">
      <div className="font-bold text-slate-700 mb-1">{tf('branchPrices.title', 'Filial narxlari')}</div>
      <p className="text-xs text-slate-500 mb-3">{tf('branchPrices.hint', "Bo'sh qoldirilsa korxona narxi qo'llanadi")}</p>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-500">
            <th className="py-1 pr-2">{tf('branchPrices.branch', 'Filial')}</th>
            <th className="py-1 pr-2">{tf('branchPrices.retail', 'Chakana')}{co ? ` (${Number(co.sale_price).toLocaleString()})` : ''}</th>
            <th className="py-1 pr-2">{tf('branchPrices.wholesale', 'Ulgurji')}{co && co.wholesale_price != null ? ` (${Number(co.wholesale_price).toLocaleString()})` : ''}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.branch.id} className="border-t border-slate-100">
              <td className="py-1.5 pr-2 text-slate-700">{r.branch.name}</td>
              <td className="py-1.5 pr-2">
                <input type="number" min="0" disabled={r.denied} className="w-28 px-2 py-1 border border-slate-200 rounded-lg"
                  value={r.sale} onChange={e => setField(r.branch.id, 'sale', e.target.value)} />
              </td>
              <td className="py-1.5 pr-2">
                <input type="number" min="0" disabled={r.denied} className="w-28 px-2 py-1 border border-slate-200 rounded-lg"
                  value={r.wholesale} onChange={e => setField(r.branch.id, 'wholesale', e.target.value)} />
              </td>
              <td className="py-1.5 text-right whitespace-nowrap">
                <button type="button" disabled={r.busy || r.denied || (r.sale === '' && r.wholesale === '')} onClick={() => save(r)}
                  className="px-2.5 py-1 text-xs font-semibold text-white bg-blue-600 rounded-lg disabled:opacity-40">{tf('common.save', 'Saqlash')}</button>
                {r.item?.has_override && (
                  <button type="button" disabled={r.busy} onClick={() => remove(r)}
                    className="ml-2 px-2.5 py-1 text-xs font-semibold text-red-600 bg-red-50 rounded-lg disabled:opacity-40">{tf('branchPrices.reset', 'Korxona narxiga qaytarish')}</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Restoran: mahsulot turlari (backend restaurant_menu.ITEM_KINDS) va birliklar (UNITS)
const REST_KINDS = ['dish', 'goods', 'ingredient', 'semi', 'modifier'];
const REST_UNITS = ['porsiya', 'dona', 'kg', 'g', 'l', 'ml'];
const REST_DEFAULT_UNIT = { dish: 'porsiya', goods: 'dona', ingredient: 'kg', semi: 'kg' };
const REST_KIND_CLS = {
  dish: 'bg-blue-50 text-blue-700', goods: 'bg-slate-100 text-slate-700', ingredient: 'bg-amber-50 text-amber-800',
  semi: 'bg-violet-50 text-violet-700', modifier: 'bg-emerald-50 text-emerald-700',
};

export default function Products() {
  const { t } = useLang();
  const { user: authUser } = useAuth();
  const canEditBin = BIN_WRITE_ROLES.includes(String(authUser?.role?.value ?? authUser?.role ?? ''));
  const MXIK_STATUS_META = getMxikStatusMeta(t);
  const [printProduct, setPrintProduct] = useState(null);
  const [printProducts, setPrintProducts] = useState(null);   // ommaviy shtrix-kod chop etish
  const [printLoading, setPrintLoading] = useState(false);
  const location = useLocation();
  // ?tab=menu (eski /admin/restaurant/menu havolasi shu yerga yo'naltiriladi)
  const [activeTab, setActiveTab] = useState(() => {
    const q = new URLSearchParams(location.search).get('tab');
    return ['products', 'menu', 'categories', 'binloc', 'marketplace'].includes(q) ? q : 'products';
  });

  /* products state */
  const [products, setProducts] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [limit, setLimit] = useState(() => Number(localStorage.getItem('products_limit') || 50));
  const [page, setPage] = useState(1);
  const [totalRecords, setTotalRecords] = useState(0);
  const [totalActive, setTotalActive] = useState(0);
  const [outOfStock, setOutOfStock] = useState(0);
  const [saleValues, setSaleValues] = useState({});
  const [wholesaleValues, setWholesaleValues] = useState({});
  const [costValues, setCostValues] = useState({});
  const [deleteProgress, setDeleteProgress] = useState(null);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterWarehouse, setFilterWarehouse] = useState('');
  // T2.3: filial filtri (ombor ro'yxatini ham shu filial omborlari bilan toraytiradi)
  const [filterBranch, setFilterBranch] = useState('');
  const [branchList, setBranchList] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [measure, setMeasure] = useState("Barcha birlik");
  const [paginated, setPaginated] = useState([]);
  const [filterMeasure, setFilterMeasure] = useState("");
  const [filterStock, setFilterStock] = useState("");
  // Saralash: sortBy = 'sale_price' | 'wholesale_price' | 'cost_price' | 'profit' | ''
  // sortOrder = 'asc' | 'desc' | ''
  const [sortBy, setSortBy] = useState('');
  const [sortOrder, setSortOrder] = useState('');

  /* currencies + bin locations */
  const [currencies, setCurrencies] = useState([]);
  const [binLocations, setBinLocations] = useState([]);
  const [barcodeLimit, setBarcodeLimit] = useState(null);

  const loadBarcodeLimit = useCallback(() => {
    api.get('/products/barcode-limit')
      .then(r => setBarcodeLimit(r.data))
      .catch(() => { });
  }, []);

  /* product modal */
  const [modal, setModal] = useState(null);
  const [selected, setSelected] = useState(null);
  const [form, setForm] = useState(emptyProduct);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [imgUploading, setImgUploading] = useState(0); // bir vaqtda yuklanayotgan rasmlar soni

  /* history modal */
  const [histProduct, setHistProduct] = useState(null);
  const [history, setHistory] = useState([]);
  const [histLoading, setHistLoading] = useState(false);

  /* category state */
  const [catModal, setCatModal] = useState(null);
  const [catSelected, setCatSelected] = useState(null);
  const [catForm, setCatForm] = useState(emptyCategory);
  const [catSaving, setCatSaving] = useState(false);
  const [catError, setCatError] = useState('');
  const [selectedCatIds, setSelectedCatIds] = useState([]);
  const [bulkCatDeleting, setBulkCatDeleting] = useState(false);

  /* category search, filter, collapse state */
  const [catSearch, setCatSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all'); // 'all' | 'roots' | 'children'
  const [collapsedCatIds, setCollapsedCatIds] = useState(new Set());

  const toggleCollapseCat = (catId) => {
    setCollapsedCatIds(prev => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  };

  const expandAllCats = () => setCollapsedCatIds(new Set());
  const collapseAllCats = () => {
    const parentIds = categories
      .filter(c => categories.some(ch => ch.parent_id === c.id))
      .map(c => c.id);
    setCollapsedCatIds(new Set(parentIds));
  };

  const openAddSubCat = (parentCat) => {
    setCatForm({ ...emptyCategory, parent_id: parentCat.id });
    setCatError('');
    setCatModal('add');
  };

  // Build hierarchical category tree
  const hierarchicalCategories = useMemo(() => {
    const byId = new Map();
    const childrenMap = new Map();

    categories.forEach(c => {
      byId.set(c.id, c);
      if (c.parent_id) {
        if (!childrenMap.has(c.parent_id)) childrenMap.set(c.parent_id, []);
        childrenMap.get(c.parent_id).push(c);
      }
    });

    childrenMap.forEach(list => {
      list.sort((a, b) => (a.sort_order - b.sort_order) || a.name.localeCompare(b.name));
    });

    const roots = categories.filter(c => !c.parent_id || !byId.has(c.parent_id));
    roots.sort((a, b) => (a.sort_order - b.sort_order) || a.name.localeCompare(b.name));

    const result = [];
    const traverse = (node, depth, parentName) => {
      const children = childrenMap.get(node.id) || [];
      result.push({
        ...node,
        _depth: depth,
        _hasChildren: children.length > 0,
        _childrenCount: children.length,
        _parentName: parentName,
      });

      if (!collapsedCatIds.has(node.id)) {
        children.forEach(child => {
          traverse(child, depth + 1, node.name);
        });
      }
    };

    roots.forEach(root => traverse(root, 0, null));
    return result;
  }, [categories, collapsedCatIds]);

  const displayedCategories = useMemo(() => {
    let list = hierarchicalCategories;
    if (catFilter === 'roots') {
      list = list.filter(c => c._depth === 0);
    } else if (catFilter === 'children') {
      list = list.filter(c => c._depth > 0);
    }
    if (catSearch.trim()) {
      const q = catSearch.toLowerCase().trim();
      list = list.filter(c =>
        c.name.toLowerCase().includes(q) ||
        (c._parentName && c._parentName.toLowerCase().includes(q))
      );
    }
    return list;
  }, [hierarchicalCategories, catFilter, catSearch]);

  const totalRootsCount = useMemo(() => {
    const byId = new Map(categories.map(c => [c.id, c]));
    return categories.filter(c => !c.parent_id || !byId.has(c.parent_id)).length;
  }, [categories]);

  const totalChildrenCount = categories.length - totalRootsCount;

  /* bin location state */
  const [blModal, setBlModal] = useState(null);
  const [blSelected, setBlSelected] = useState(null);
  const [blForm, setBlForm] = useState({ ...emptyBinLoc, warehouse_id: '' });
  const [blSaving, setBlSaving] = useState(false);
  const [blError, setBlError] = useState('');

  const [showMxik, setShowMxik] = useState(false);
  const [mxikCode, setMxikCode] = useState();
  const [barcode_input, setBarcodeInput] = useState();

  /* D2.2: dorixona rejimi — "Dori ma'lumotlari" formasi va ro'yxat filtrlari (oddiy korxonada ishlatilmaydi) */
  const features = useCompanyFeatures();
  const pharmacyOn = !!features?.pharmacy;
  // Restoran korxonasi: mahsulot turi (taom, yarim tayyor, ingredient, tovar), sex; do'konga xos qismlar yashiriladi
  const restOn = !!features?.restaurant;
  const [filterKind, setFilterKind] = useState('');
  const [stations, setStations] = useState([]);
  useEffect(() => {
    if (!restOn) return;
    api.get('/restaurant/stations', { _silent: true }).then(r => setStations(r.data || [])).catch(() => setStations([]));
  }, [restOn]);
  // P.2: "Dori qo'shish" / "Dorini tahrirlash" alohida oynasi: null | { product: null | {...} }
  const [pharmModal, setPharmModal] = useState(null);
  // Narxni yaxlitlash qadami (masalan 100 so'm) — faqat dorixona sozlamasi. Server pharmacy_settings ni oddiy do'konga
  // ham standart (price_round=100) bilan qaytaradi: do'konda 36 000 / 50 = 720 bo'lishi kerak, 800 emas.
  const packRound = pharmacyOn ? (Number(features?.pharmacy_settings?.price_round) || 0) : 0;
  const [filterSubstance, setFilterSubstance] = useState(null);   // {id, name_uz}
  const [filterManufacturer, setFilterManufacturer] = useState('');
  const [manufacturerInput, setManufacturerInput] = useState('');
  const [filterRx, setFilterRx] = useState('');                   // '' | 'true' | 'false'
  const [filterControl, setFilterControl] = useState('');         // '' | CONTROL_CLASSES kaliti
  useEffect(() => {
    const id = setTimeout(() => setFilterManufacturer(manufacturerInput.trim()), 400);
    return () => clearTimeout(id);
  }, [manufacturerInput]);

  /* MXIK bulk sync + tarozi export modal */
  const [mxikSyncing, setMxikSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState({ current: 0, total: 0, percent: 0, active: 0, disabled: 0 });
  const [scaleModalOpen, setScaleModalOpen] = useState(false);
  const [scaleBranch, setScaleBranch] = useState(''); // T3.12: tarozi fayli filiali ('' = barcha filiallar)

  /* size matrix modal */
  const [sizeMatrix, setSizeMatrix] = useState(false);

  const [apiData, setApiData] = useState([]);

  // function handleMxikCodeChange(e) {
  //   api.get(`/tasnif-api/mxik/get-by-mxik?mxikCode=${e}`).then(r => setMxikData(r.data)).catch((err) => { toast.error(err.response?.data?.detail || err.message || "Xatolik yuz berdi") });
  // }

  /* ── loaders ────────────────────────────────────── */

  const loadCategories = useCallback(() => {
    api.get('/categories/all').then(r => setCategories(r.data)).catch((err) => { toast.error(err.response?.data?.detail || err.message || "Xatolik yuz berdi") });
  }, []);

  const [seeding, setSeeding] = useState(false);
  const seedClothingCategories = async () => {
    try {
      // restoranda kiyim-kechak emas, menyu bo'limlari (Salatlar, Gril, Ichimliklar ...)
      if (!window.confirm(t(restOn ? 'product.confirmSeedRestaurant' : 'product.confirmSeedClothing'))) return;
      setSeeding(true);
      const { data } = await api.post(restOn ? '/categories/seed-restaurant' : '/categories/seed-clothing');
      toast.success(data.message);
      loadCategories();
    } catch (e) {
      toast.error(e.response?.data?.detail || e.message);
    } finally {
      setSeeding(false);
    }
  };

  const [syncingMirmaza, setSyncingMirmaza] = useState(false);
  const syncMirmazaCategories = async () => {
    try {
      setSyncingMirmaza(true);
      const { data } = await api.post('/categories/sync-mirmaza');
      toast.success(data.message);
      loadCategories();
    } catch (e) {
      toast.error(e.response?.data?.detail || e.message);
    } finally {
      setSyncingMirmaza(false);
    }
  };

  const [marketplaceProducts, setMarketplaceProducts] = useState([]);
  const [mpLoading, setMpLoading] = useState(false);
  const [mpStatus, setMpStatus] = useState('');
  const [rejectModal, setRejectModal] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  const loadMarketplaceProducts = useCallback(async () => {
    try {
      setMpLoading(true);
      const url = mpStatus ? `/marketplace-agents/products?status=${mpStatus}` : '/marketplace-agents/products';
      const { data } = await api.get(url, { _suppressToast: true });
      setMarketplaceProducts(data.items || []);
    } catch {
      setMarketplaceProducts([]);
    } finally {
      setMpLoading(false);
    }
  }, [mpStatus]);

  // T3.17: tasdiqlash — kirim qilinadigan omborni tanlash modali (yangi matnlar: i18n kaliti yoki zaxira)
  const tf = (key, fallback) => { const v = t(key); return v === key ? fallback : v; };
  const [approveModal, setApproveModal] = useState(null); // { product, mode: 'approve' | 'receive' }
  const [approveWh, setApproveWh] = useState('');
  const [approveReceive, setApproveReceive] = useState(true);
  const [approving, setApproving] = useState(false);
  const [approveError, setApproveError] = useState('');

  const openApproveModal = (product, mode = 'approve') => {
    const active = warehouses.filter(w => w.is_active !== false);
    const pref = active.find(w => String(w.id) === String(product.preferred_warehouse_id));
    setApproveWh(pref ? String(pref.id) : (active.length === 1 ? String(active[0].id) : ''));
    setApproveReceive(true);
    setApproveError('');
    setApproveModal({ product, mode });
  };

  const handleApproveMpProduct = async () => {
    if (!approveModal || approving) return;
    const { product, mode } = approveModal;
    if (mode === 'receive' && !approveWh) {
      setApproveError(tf('mpApprove.pickWarehouse', "Qabul qilinadigan omborni tanlang"));
      return;
    }
    setApproving(true);
    setApproveError('');
    try {
      if (mode === 'receive') {
        await api.post(`/marketplace-agents/products/${product.id}/receive`, { warehouse_id: Number(approveWh) }, { _suppressToast: true });
        toast.success(tf('mpApprove.received', "Mahsulot omborga kirim qilindi"));
      } else {
        const body = { receive_stock: approveReceive };
        if (approveWh) body.warehouse_id = Number(approveWh);
        await api.post(`/marketplace-agents/products/${product.id}/approve`, body, { _suppressToast: true });
        toast.success("Mahsulot tasdiqlandi va Mir-maza ga yuborildi!");
      }
      setApproveModal(null);
      loadMarketplaceProducts();
      loadProducts();
    } catch (e) {
      // 409 "ombor tanlang" va boshqa server xabarlari modal ichida ko'rsatiladi
      setApproveError(e.response?.data?.detail || "Tasdiqlashda xatolik");
    } finally {
      setApproving(false);
    }
  };

  const handleRejectMpProduct = async () => {
    if (!rejectModal || !rejectReason.trim()) return;
    try {
      await api.post(`/marketplace-agents/products/${rejectModal.id}/reject`, { reason: rejectReason.trim() });
      toast.success("Mahsulot rad etildi");
      setRejectModal(null);
      setRejectReason('');
      loadMarketplaceProducts();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Rad etishda xatolik");
    }
  };

  const loadBinLocations = useCallback(() => {
    api.get('/bin-locations').then(r => setBinLocations(r.data)).catch((err) => { toast.error(err.response?.data?.detail || err.message || "Xatolik yuz berdi") });
  }, []);

  // api.get('/mxik/barcode/4780068020047').then(r => console.log(r.data)).catch((err) => { toast.error(err.response?.data?.detail || err.message || "Xatolik yuz berdi") });

  const loadSeq = useRef(0);
  const searchMounted = useRef(false);
  const loadProducts = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (search) params.append('search', search);
    if (filterCat) params.append('category_id', filterCat);
    if (filterStatus) params.append('status', filterStatus);
    if (filterWarehouse) params.append('warehouse_id', filterWarehouse);
    if (filterBranch) params.append('branch_id', filterBranch);
    if (filterMeasure) params.append('unit', filterMeasure); // o'lchov birligi filter
    if (filterStock) params.append('stock_status', filterStock); // ombor holati filter
    if (restOn && filterKind) params.append('item_kind', filterKind); // restoran: mahsulot turi
    if (sortBy && sortOrder) {
      params.append('sort_by', sortBy);       // 'sale_price' | 'wholesale_price' | 'cost_price' | 'profit'
      params.append('sort_order', sortOrder); // 'asc' | 'desc'
    }
    // D2.2: dori filtrlari — faqat dorixona rejimida yuboriladi
    if (pharmacyOn) {
      if (filterSubstance?.id) params.append('substance_id', String(filterSubstance.id));
      if (filterManufacturer) params.append('manufacturer', filterManufacturer);
      if (filterRx) params.append('is_rx', filterRx);
      if (filterControl) params.append('control_class', filterControl);
    }
    params.append('limit', String(limit));
    params.append('skip', String((page - 1) * limit));
    const seq = ++loadSeq.current;   // eski (sekin) javob yangisining ustiga yozilmasin
    api.get('/products/paginated?' + params.toString())
      .then(r => {
        if (seq !== loadSeq.current) return;
        setProducts(r.data.items);
        setTotalRecords(r.data.total);
        setTotalActive(r.data.total_active || 0);
        setOutOfStock(r.data.out_of_stock || 0);
        setSaleValues(r.data.sale_values || {});
        setWholesaleValues(r.data.wholesale_values || {});
        setCostValues(r.data.cost_values || {});
        setSelectedIds([]);
        loadBarcodeLimit();
      })
      .catch((err) => { if (seq === loadSeq.current) toast.error(err.response?.data?.detail || err.message || "Xatolik yuz berdi") })
      .finally(() => { if (seq === loadSeq.current) setLoading(false); });
  }, [search, filterCat, filterStatus, filterWarehouse, filterBranch, filterMeasure, filterStock, sortBy, sortOrder, limit, page, loadBarcodeLimit, pharmacyOn, filterSubstance, filterManufacturer, filterRx, filterControl, restOn, filterKind]);

  // Filter yoki saralash o'zgarganda 1-sahifaga qaytish
  useEffect(() => { setPage(1); }, [search, filterCat, filterStatus, filterWarehouse, filterBranch, filterMeasure, filterStock, sortBy, sortOrder, limit, filterSubstance, filterManufacturer, filterRx, filterControl]);

  useEffect(() => {
    loadCategories();
    loadBinLocations();
    loadBarcodeLimit();

    api.get('/currencies/').then(r => setCurrencies(r.data)).catch((err) => { toast.error(err.response?.data?.detail || err.message || "Xatolik yuz berdi") });
    api.get('/inventory/warehouses').then(r => setWarehouses(r.data)).catch((err) => { toast.error(err.response?.data?.detail || err.message || "Xatolik yuz berdi") });
    api.get('/branches', { _silent: true }).then(r => setBranchList(r.data || [])).catch(() => setBranchList([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (activeTab === 'products') loadProducts();
    if (activeTab === 'categories') { loadCategories(); loadBinLocations(); }
    if (activeTab === 'marketplace') loadMarketplaceProducts();
    // esliet-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, page, filterCat, filterStatus, filterWarehouse, filterBranch, filterMeasure, filterStock, sortBy, sortOrder, limit, loadMarketplaceProducts, pharmacyOn, filterSubstance, filterManufacturer, filterRx, filterControl, filterKind]);

  useEffect(() => {
    // birinchi ochilishda ro'yxatni yuqoridagi effekt yuklaydi (aks holda sahifa ikki marta yuklanardi)
    if (!searchMounted.current) { searchMounted.current = true; return; }
    if (activeTab !== 'products') return;
    const t = setTimeout(() => loadProducts(), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  /* ── product CRUD ───────────────────────────────── */
  const fillFormFromProduct = (p) => ({
    name: p.name, sku: p.sku, plu_code: p.plu_code ? String(p.plu_code) : '', product_code: p.product_code || '',
    extra_product_codes: Array.isArray(p.extra_product_codes) ? p.extra_product_codes : [],
    barcode: p.barcode,
    barcode_format: 'ean8',
    extra_barcodes: Array.isArray(p.extra_barcodes) ? p.extra_barcodes : [],
    brand: p.brand || '',
    category_id: p.category_id || '', unit: p.unit,
    cost_price: p.cost_price ? String(Number(p.cost_price)) : '',
    wholesale_price: (p.wholesale_price !== null && p.wholesale_price !== undefined) ? String(Number(p.wholesale_price)) : '',
    sale_price: p.sale_price ? String(Number(p.sale_price)) : '',
    cost_price_cur: getCurrencyIdByCode(p.cost_currency),
    wholesale_price_cur: getCurrencyIdByCode(p.wholesale_currency || p.sale_currency),
    sale_price_cur: getCurrencyIdByCode(p.sale_currency),
    price_currency_id: getCurrencyIdByCode(p.sale_currency),
    // Tahrirda qoldiq yuborilmaydi (STOCK-01): faqat yangi mahsulotda to'ldiriladi
    initial_stock: '',
    initial_warehouse_id: '',
    min_stock: (p.min_stock !== null && p.min_stock !== undefined) ? String(p.min_stock) : '',
    max_stock: (p.max_stock !== null && p.max_stock !== undefined) ? String(p.max_stock) : '',
    bin_location: p.bin_location || '',
    images: Array.isArray(p.images) ? p.images : (p.image_url ? [p.image_url] : []),
    weight: p.weight !== undefined ? String(Number(p.weight)) : '',
    dimensions: p.dimensions || '',
    status: p.status,
    requires_marking: !!p.requires_marking,
    product_type: (p.conversion || p.product_type === 'sell') ? 'sell' : (p.product_type || 'stock'),
    // O'lchamlar (variantlar): avval formaga yuklanmasdi — tahrirlashda ro'yxat bo'sh ko'rinardi.
    // "Qoldiq" maydoni: qoldiq bitta omborda bo'lsa tahrirlanadi (server qoldiqni tuzatish yozadi),
    // bir nechta omborda bo'lsa faqat ko'rsatiladi (Inventarizatsiyada o'zgartiriladi)
    variants: (p.variants || []).map((v, _i, _all, _multi = new Set((p.warehouse_stocks || []).filter(w => w.variant_id).map(w => w.warehouse_id)).size > 1) => ({
      id: v.id, size: v.size || '', color: v.color || '', sku: v.sku || '', barcode: v.barcode || '',
      cost_price: v.cost_price != null ? String(Number(v.cost_price)) : '',
      wholesale_price: v.wholesale_price != null ? String(Number(v.wholesale_price)) : '',
      sale_price: v.sale_price != null ? String(Number(v.sale_price)) : '',
      _stock: v.stock_quantity != null ? Number(v.stock_quantity) : null,   // faqat ko'rsatish uchun
      _multiWh: _multi,
      image_url: v.image_url || '',
      quantity: _multi ? '' : String(Number(v.stock_quantity ?? 0)),
      _qty0: _multi ? '' : String(Number(v.stock_quantity ?? 0)),
    })),
    conversion_source_id: p.conversion?.source_product_id || '',
    conversion_source_name: p.conversion?.source_product_name || '',
    conversion_ratio: p.conversion?.ratio ?? 1,
    item_kind: p.item_kind || 'goods',
    station_id: p.station_id ? String(p.station_id) : '',
  });

  const emptyBoxCalc = { open: false, cost_price: '', sale_price: '', big_qty: '', mid_qty: '', stock_big: '' };
  const [boxCalc, setBoxCalc] = useState(emptyBoxCalc);

  const buildBoxConfigAttr = ({ sale_price, cost_price, big_qty, mid_qty }, baseSalePrice, baseCostPrice) => {
    const packObj = { ...emptyPack, big_name: 'quti', mid_name: 'ichki quti', big_qty: big_qty ?? '', mid_qty: mid_qty ?? '' };
    const L = packLevels(packObj);
    if (!L.top || L.topRatio <= 1) return null;
    const baseSale = Number(baseSalePrice) || 0;
    const baseCost = Number(baseCostPrice) || 0;
    const rawBoxSale = Number(String(sale_price || '').replace(/\s/g, '')) || 0;
    const rawBoxCost = Number(String(cost_price || '').replace(/\s/g, '')) || 0;
    const boxSale = rawBoxSale > 0 ? rawBoxSale : Math.round(baseSale * L.topRatio * 100) / 100;
    const boxCost = rawBoxCost > 0 ? rawBoxCost : Math.round(baseCost * L.topRatio * 100) / 100;
    const P = packPrices(packObj, String(boxSale), packRound);
    const units = [];
    if (L.hasBig && L.hasMid) {
      const innerPrice = P.mid != null ? Number(P.mid) : Math.round(baseSale * L.midQty * 100) / 100;
      units.push({
        id: 'ichki_quti',
        name: 'ichki quti',
        ratio: L.midQty,
        sale_price: innerPrice,
        price: innerPrice,
      });
    }
    units.push({
      id: 'quti',
      name: 'quti',
      ratio: L.topRatio,
      sale_price: boxSale,
      price: boxSale,
    });
    return {
      key: 'pack_config',
      sale_price: boxSale,
      cost_price: boxCost,
      big_qty: String(big_qty ?? ''),
      mid_qty: String(mid_qty ?? ''),
      pack_ratio: L.topRatio,
      units,
    };
  };

  const updateBoxCalc = (field, value) => {
    setBoxCalc(prev => {
      const next = { ...prev, [field]: value };
      const packObj = { ...emptyPack, big_qty: next.big_qty ?? '', mid_qty: next.mid_qty ?? '' };
      const L = packLevels(packObj);
      if (L.top && (next.sale_price || next.cost_price) && (next.stock_big === '' || next.stock_big == null) && field !== 'stock_big') {
        next.stock_big = '1';
      }
      setForm(f => {
        const patch = {};
        if (L.top && ['sale_price', 'big_qty', 'mid_qty'].includes(field) && next.sale_price) {
          const u = packPrices(packObj, next.sale_price, packRound).unit;
          if (u != null) patch.sale_price = String(u);
        }
        if (L.top && ['cost_price', 'big_qty', 'mid_qty'].includes(field) && next.cost_price) {
          const cu = packPrices(packObj, next.cost_price, packRound).unit;
          if (cu != null) patch.cost_price = String(cu);
        }
        if (L.top && ['stock_big', 'big_qty', 'mid_qty', 'sale_price', 'cost_price'].includes(field) && next.stock_big !== '' && next.stock_big != null) {
          patch.initial_stock = String(Number(next.stock_big) * L.topRatio);
        }
        return Object.keys(patch).length ? { ...f, ...patch } : f;
      });
      return next;
    });
  };

  const openAdd = () => {
    setForm({ ...emptyProduct, barcode: genBarcodeByFormat('ean8'),
      ...(restOn ? { item_kind: 'dish', unit: 'porsiya', station_id: '' } : {}) });
    setBoxCalc(emptyBoxCalc);
    setMxikCode('');
    setBarcodeInput('');
    setError('');
    setModal('add');
  };

  const openAddComponent = (parentProduct) => {
    if (!parentProduct || parentProduct.product_type === 'sell') return;
    setSelected(null);
    setBoxCalc(emptyBoxCalc);
    setForm({
      ...emptyProduct,
      barcode: genBarcodeByFormat('ean8'),
      product_type: 'sell',
      conversion_source_id: parentProduct.id,
      conversion_source_name: parentProduct.name,
      conversion_ratio: 1,
      category_id: parentProduct.category_id || '',
      unit: parentProduct.unit || 'dona',
    });
    setError('');
    setModal('add');
  };

  const openEdit = async (p) => {
    setError('');
    setBoxCalc(emptyBoxCalc);
    try {
      const { data: full } = await api.get(`/products/${p.id}`);
      // Ro'yxatdan kelgan qiymatlarni fallback sifatida ishlatamiz
      // (batafsil endpoint ba'zan bo'sh qaytaradi)
      if (!full.warehouse_stocks?.length && p.warehouse_stocks?.length) {
        full.warehouse_stocks = p.warehouse_stocks;
      }
      if ((!full.min_stock || full.min_stock === 0) && p.min_stock) {
        full.min_stock = p.min_stock;
      }
      if ((!full.max_stock || full.max_stock === 0) && p.max_stock) {
        full.max_stock = p.max_stock;
      }
      // P.2: dorixonada dori kartochkasi (pharma) bo'lsa — alohida "Dorini tahrirlash" oynasi
      if (pharmacyOn && full.pharma) { setSelected(null); setPharmModal({ product: full }); return; }
      setSelected(full);
      setForm(fillFormFromProduct(full));
      const packAttr = Array.isArray(full.attributes) ? full.attributes.find(a => a && a.key === 'pack_config') : null;
      setBoxCalc(packAttr ? {
        open: true,
        sale_price: packAttr.sale_price != null ? String(packAttr.sale_price) : '',
        cost_price: packAttr.cost_price != null ? String(packAttr.cost_price) : '',
        big_qty: packAttr.big_qty != null ? String(packAttr.big_qty) : '',
        mid_qty: packAttr.mid_qty != null ? String(packAttr.mid_qty) : '',
        stock_big: '',
      } : emptyBoxCalc);
      setMxikCode(full.mxik_code || '');
      setBarcodeInput(full.parent_code || '');
      setModal('edit');
    } catch (err) {
      toast.error(err.response?.data?.detail || err.message || t('product.loadProductError'));
    }
  };
  const closeModal = () => { setModal(null); setSelected(null); setError(''); };

  /* ── image upload ─────────────────────────────── */
  const handleImageFile = async (file, { removeBg = false } = {}) => {
    setImgUploading(n => n + 1);
    try {
      const data = await uploadProductImage(file, removeBg);
      setForm(prev => ({ ...prev, images: [...prev.images, data.url] }));
      if (data.bg_error) toast.error(t('product.bgRemoveFailed', { reason: data.bg_error }));
    } catch (e) {
      alert(e.response?.data?.detail || t('product.imageUploadError'));
    } finally {
      setImgUploading(n => n - 1);
    }
  };

  // Fon olib tashlangan / asliga qaytarilgan rasm o'rniga qo'yiladi (tartib saqlanadi)
  const replaceImage = (oldUrl, newUrl) => {
    setForm(prev => ({ ...prev, images: prev.images.map(u => (u === oldUrl ? newUrl : u)) }));
  };

  const removeImage = (idx) => {
    setForm(prev => ({ ...prev, images: prev.images.filter((_, i) => i !== idx) }));
  };

  const navigate = useNavigate();
  const openHistory = (p) => {
    // Tarkibi (sell) mahsulot bo'lsa → manba mahsulot (Butun qo'y) tarixiga yo'naltiramiz
    if ((p.product_type === 'sell' || p.conversion) && p.conversion?.source_product_id) {
      navigate(
        `/admin/reports?tab=movements` +
        `&product_id=${p.conversion.source_product_id}` +
        `&product_name=${encodeURIComponent(p.conversion.source_product_name || '')}` +
        `&from_sell=${encodeURIComponent(p.name)}` +
        `&ratio=${p.conversion.ratio || 1}`
      );
    } else {
      navigate(`/admin/reports?tab=movements&product_id=${p.id}&product_name=${encodeURIComponent(p.name)}`);
    }
  };
  const closeHistory = () => { setHistProduct(null); setHistory([]); };

  /* ── save ────────────────────────────────────────── */
  const parseError = (err) => {
    const detail = err.response?.data?.detail;
    const data = err.response?.data;
    const status = err.response?.status;
    if (!err.response) return t('product.connectionError', { message: err.message });
    if (!detail && data) return t('product.errorWithStatus', { status, data: typeof data === 'string' ? data : JSON.stringify(data) });
    if (!detail) return t('product.serverErrorStatus', { status });
    if (Array.isArray(detail)) return detail.map(d => d.msg || JSON.stringify(d)).join(' | ');
    return String(detail);
  };

  // restoran: taom / yarim tayyor tarkibi (tex karta) shu formada; mahsulot saqlangach yoziladi
  const recipeRef = useRef(null);

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.name?.trim()) { setError(t('product.enterNameError')); return; }
    const recipe = restOn && ['dish', 'semi'].includes(form.item_kind) ? recipeRef.current : null;
    if (recipe?.dirty && recipe.error) { setError(recipe.error); return; }
    const restNoSale = restOn && ['ingredient', 'semi'].includes(form.item_kind);   // sotilmaydi
    if (!form.barcode?.trim() && !restOn) { setError(t('product.enterBarcodeError')); return; }
    if (!restNoSale && (form.sale_price === '' || form.sale_price === null || form.sale_price === undefined)) {
      setError(t('product.enterSalePriceError')); return;
    }
    // D2.2: dorixona rejimida MXIK kodi majburiy (oddiy korxonada tekshirilmaydi)
    if (pharmacyOn && !(mxikCode || '').trim()) { setError(tf('pharmaProduct.mxikRequired', "Dorixona rejimida MXIK kodi majburiy")); return; }
    const hasConversion = Boolean(form.conversion_source_id && Number(form.conversion_source_id) > 0);
    const effectiveType = hasConversion ? 'sell' : form.product_type;
    if (effectiveType === 'sell') {
      if (!hasConversion) { setError(t('product.selectSourceProductError')); return; }
      if (!form.conversion_ratio || Number(form.conversion_ratio) <= 0) { setError(t('product.enterValidRatioError')); return; }
    }

    setSaving(true); setError('');
    try {
      const payload = {
        name: form.name.trim(),
        sku: form.sku?.trim() || undefined,
        plu_code: isScaleUnit(form.unit) && form.plu_code ? Number(form.plu_code) : undefined,
        product_code: form.product_code?.trim() || null,
        extra_product_codes: (form.extra_product_codes || []).filter(c => c.trim()),
        mxik_code: mxikCode?.trim() || null,
        parent_code: barcode_input && !isNaN(Number(barcode_input)) ? Number(barcode_input) : null,
        barcode: form.barcode.trim(),
        extra_barcodes: (form.extra_barcodes || []).filter(b => b.trim()),
        brand: form.brand?.trim() || null,
        category_id: form.category_id ? Number(form.category_id) : null,
        unit: form.unit,
        cost_price: Number(form.cost_price) || 0,
        cost_currency: getPureCode(form.cost_price_cur),
        wholesale_price: form.wholesale_price !== '' ? Number(form.wholesale_price) : null,
        wholesale_currency: getPureCode(form.wholesale_price_cur),
        sale_price: Number(form.sale_price) || 0,
        sale_currency: getPureCode(form.sale_price_cur),
        min_stock: Number(form.min_stock) || 0,
        max_stock: form.max_stock ? Number(form.max_stock) : null,
        bin_location: form.bin_location?.trim() || null,
        images: form.images.length ? form.images : null,
        image_url: form.images[0] || null,
        weight: form.weight !== '' ? Number(form.weight) : null,
        dimensions: form.dimensions?.trim() || null,
        status: form.status,
        requires_marking: !!form.requires_marking,
        product_type: effectiveType,
        price_currency_id: form.sale_price_cur ? Number(form.sale_price_cur) : null,
        ...(restOn ? {
          item_kind: form.item_kind || 'goods',
          station_id: ['dish', 'goods'].includes(form.item_kind) && form.station_id ? Number(form.station_id) : null,
        } : {}),
        variants: (form.product_type === 'variant' || form.product_type === 'parent' || (form.variants && form.variants.length > 0)) ? (form.variants || []).filter(v => v.size || v.color).map(v => ({
          ...v,
          cost_price: v.cost_price !== '' ? Number(v.cost_price) : null,
          wholesale_price: v.wholesale_price !== '' ? Number(v.wholesale_price) : null,
          sale_price: v.sale_price !== '' ? Number(v.sale_price) : null,
          sku: v.sku?.trim() || null,
          barcode: v.barcode?.trim() || null,
          image_url: v.image_url || '',   // o'lcham rasmi ('' — asosiy rasm)
          // Qoldiq: qo'shishda boshlang'ich qoldiq; tahrirlashda faqat o'zgargan bo'lsa (server tuzatish yozadi)
          quantity: (v.quantity === '' || v.quantity == null || v._multiWh || (modal === 'edit' && v.id && String(v.quantity) === String(v._qty0)))
            ? null : Number(v.quantity),
          _stock: undefined, _multiWh: undefined, _qty0: undefined,
        })) : undefined,
      };
      if (restOn) {
        // restoranda ulgurji narx, joylashuv, vazn va o'lcham ishlatilmaydi; sotilmaydigan turga narx 0
        Object.assign(payload, { wholesale_price: null, bin_location: null, weight: null, dimensions: null, max_stock: null, brand: null,
          product_type: 'stock', variants: undefined });
        if (restNoSale) payload.sale_price = 0;
        if (form.item_kind === 'dish') payload.cost_price = 0;
      }
      const otherAttrs = Array.isArray(selected?.attributes)
        ? selected.attributes.filter(a => !a || a.key !== 'pack_config')
        : [];
      const boxAttr = buildBoxConfigAttr(boxCalc, payload.sale_price, payload.cost_price);
      payload.attributes = boxAttr ? [...otherAttrs, boxAttr] : otherAttrs;
      if (effectiveType === 'sell') {
        payload.conversion = {
          source_product_id: Number(form.conversion_source_id),
          ratio: Number(form.conversion_ratio),
        };
      } else if (modal === 'edit' && selected?.conversion) {
        payload.conversion = null;
      }
      if (effectiveType !== 'sell' && modal === 'add') {
        payload.initial_stock = form.initial_stock !== '' ? Number(form.initial_stock) : 0;
        payload.initial_warehouse_id = form.initial_warehouse_id ? Number(form.initial_warehouse_id) : undefined;
      }
      let savedRes;
      if (modal === 'add') {
        savedRes = await api.post('/products', payload);
      } else {
        savedRes = await api.put(`/products/${selected.id}`, payload);
      }
      // tex karta: ingredientlar taomga biriktiriladi (sotilganda qoldig'idan ayriladi)
      const savedId = savedRes?.data?.id || selected?.id;
      if (recipe?.dirty && recipe.body.items.length && savedId) {
        try {
          await api.put(`/restaurant/menu/items/${savedId}/card`, recipe.body);
          toast.success(tf('restRecipe.saved', 'Tarkib saqlandi'));
        } catch (err) {
          toast.error(`${tf('restRecipe.saveFailed', 'Tarkib saqlanmadi')}: ${err.response?.data?.detail || err.message}`);
        }
      }
      if (effectiveType === 'sell') {
        toast.success(t('product.componentSavedMsg', { name: form.conversion_source_name }));
      }
      closeModal();
      loadProducts();
    } catch (err) {
      console.error('Product save error:', err.response?.status, err.response?.data);
      setError(parseError(err));
    } finally { setSaving(false); }
  };

  const handleDelete = async (id) => {
    if (!confirm(t('product.deleteConfirm'))) return;
    await api.delete(`/products/${id}`).catch((err) => { toast.error(err.response?.data?.detail || err.message || "Xatolik yuz berdi") });
    loadProducts();
  };

  const handleSelectAll = async (e) => {
    if (e.target.checked) {
      if (!confirm(t('product.selectAllPagesConfirm', { count: totalRecords }))) return;
      try {
        const params = new URLSearchParams();
        if (search) params.append('search', search);
        if (filterCat) params.append('category_id', filterCat);
        if (filterStatus) params.append('status', filterStatus);
        if (filterWarehouse) params.append('warehouse_id', filterWarehouse);
        const r = await api.get('/products/ids?' + params.toString());
        setSelectedIds(r.data);
      } catch {
        alert(t('product.serverWorkError'));
      }
    } else {
      setSelectedIds([]);
    }
  };

  /* Belgilangan tovarlar uchun shtrix-kod chop etish ("hammasini tanlash" boshqa sahifalarni ham qamraydi) */
  const openBulkBarcodePrint = async () => {
    setMassActionsOpen(false);
    if (selectedIds.length > 5000) { toast.error(t('product.bulkPrintTooMany')); return; }
    setPrintLoading(true);
    try {
      const { data } = await api.post('/products/by-ids', { product_ids: selectedIds }, { timeout: 60000 });
      if (!data?.length) { toast.error(t('product.serverWorkError')); return; }
      setPrintProducts(data);
    } catch (err) {
      toast.error(err.response?.data?.detail || err.message || t('product.serverWorkError'));
    } finally {
      setPrintLoading(false);
    }
  };

  const [deletePercent, setDeletePercent] = useState(0);
  const [bulkDeleteModal, setBulkDeleteModal] = useState(null); // { code, entered }
  const [bulkStockModal, setBulkStockModal] = useState(false);
  const [massActionsOpen, setMassActionsOpen] = useState(false);

  const handleBulkDelete = () => {
    if (!selectedIds.length) return;
    const code = Math.floor(1000 + Math.random() * 9000);
    setBulkDeleteModal({ code, entered: '' });
  };

  const confirmBulkDelete = async () => {
    if (!bulkDeleteModal || bulkDeleteModal.entered !== String(bulkDeleteModal.code)) return;
    setBulkDeleteModal(null);
    try {
      const CHUNK_SIZE = 200;
      const total = selectedIds.length;
      let deleted = 0;
      setDeletePercent(0);
      setDeleteProgress('deleting');

      for (let i = 0; i < total; i += CHUNK_SIZE) {
        const chunk = selectedIds.slice(i, i + CHUNK_SIZE);
        await api.post('/products/bulk-delete', { product_ids: chunk }, { timeout: 120000 });
        deleted += chunk.length;
        setDeletePercent(Math.round((deleted / total) * 100));
        setDeleteProgress('deleting');
        await new Promise(r => setTimeout(r, 30));
      }

      setDeleteProgress(null);
      setDeletePercent(0);
      setSelectedIds([]);
      loadProducts();
    } catch (err) {
      setDeleteProgress(null);
      setDeletePercent(0);
      const errDetail = err.response?.data?.detail;
      const msg = typeof errDetail === 'string' ? errDetail :
        (Array.isArray(errDetail) ? errDetail.map(e => e.msg).join(', ') : err.message);
      alert(t('product.deleteFailedMsg', { message: msg || t('common.error') }));
    }
  };

  /* ── category CRUD ──────────────────────────────── */
  const openAddCat = () => { setCatForm(emptyCategory); setCatError(''); setCatModal('add'); };
  const openEditCat = (c) => {
    setCatSelected(c);
    setCatForm({ name: c.name, parent_id: c.parent_id || '', sort_order: c.sort_order, is_perishable: c.is_perishable || false, image_url: c.image_url || '' });
    setCatError('');
    setCatModal('edit');
  };
  const closeCatModal = () => { setCatModal(null); setCatSelected(null); setCatError(''); };

  const handleSaveCat = async (e) => {
    e.preventDefault();
    setCatSaving(true); setCatError('');
    try {
      const payload = {
        name: catForm.name,
        parent_id: catForm.parent_id ? Number(catForm.parent_id) : null,
        sort_order: Number(catForm.sort_order),
        is_perishable: catForm.is_perishable || false,
      };
      if (restOn && (catModal === 'edit' || catForm.image_url)) payload.image_url = catForm.image_url || '';
      if (catModal === 'add') await api.post('/categories', payload);
      else await api.put(`/categories/${catSelected.id}`, payload);
      closeCatModal();
      loadCategories();
    } catch (err) {
      setCatError(err.response?.data?.detail || t('common.error'));
    } finally { setCatSaving(false); }
  };

  const handleDeleteCat = async (id) => {
    if (!confirm(t('confirm.delete') || "Kategoriyani o'chirishni tasdiqlaysizmi?")) return;
    try {
      await api.delete(`/categories/${id}`);
      toast.success("Kategoriya o'chirildi");
      setSelectedCatIds(prev => prev.filter(x => x !== id));
      loadCategories();
    } catch (err) {
      toast.error(err.response?.data?.detail || t('common.error'));
    }
  };

  const handleToggleCat = (id) => {
    setSelectedCatIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const handleToggleAllCats = () => {
    if (categories.length > 0 && selectedCatIds.length === categories.length) {
      setSelectedCatIds([]);
    } else {
      setSelectedCatIds(categories.map(c => c.id));
    }
  };

  const handleBulkDeleteCats = async () => {
    if (selectedCatIds.length === 0) return;
    if (!confirm(`Haqiqatan ham tanlangan ${selectedCatIds.length} ta kategoriyani o'chirmoqchimisiz?`)) return;
    setBulkCatDeleting(true);
    try {
      const { data } = await api.post('/categories/bulk-delete', { category_ids: selectedCatIds });
      toast.success(data?.message || `${selectedCatIds.length} ta kategoriya o'chirildi`);
      setSelectedCatIds([]);
      loadCategories();
    } catch (err) {
      toast.error(err.response?.data?.detail || t('common.error'));
    } finally {
      setBulkCatDeleting(false);
    }
  };

  const handleDeleteAllCats = async () => {
    if (categories.length === 0) return;
    if (!confirm(`DIQQAT: Barcha ${categories.length} ta kategoriyani o'chirishni tasdiqlaysizmi?`)) return;
    setBulkCatDeleting(true);
    try {
      const { data } = await api.post('/categories/bulk-delete', { delete_all: true });
      toast.success(data?.message || "Barcha kategoriyalar o'chirildi");
      setSelectedCatIds([]);
      loadCategories();
    } catch (err) {
      toast.error(err.response?.data?.detail || t('common.error'));
    } finally {
      setBulkCatDeleting(false);
    }
  };

  /* ── bin location CRUD ──────────────────────────── */
  const openAddBl = () => { setBlForm({ ...emptyBinLoc, warehouse_id: '' }); setBlError(''); setBlModal('add'); };
  const openEditBl = (b) => {
    setBlSelected(b);
    setBlForm({ code: b.code, label: b.label || '', warehouse_id: b.warehouse_id ? String(b.warehouse_id) : '' });
    setBlError('');
    setBlModal('edit');
  };
  const closeBlModal = () => { setBlModal(null); setBlSelected(null); setBlError(''); };

  const handleSaveBl = async (e) => {
    e.preventDefault();
    setBlSaving(true); setBlError('');
    try {
      const payload = { code: blForm.code.trim(), label: blForm.label?.trim() || null, warehouse_id: blForm.warehouse_id ? Number(blForm.warehouse_id) : null };
      if (blModal === 'add') await api.post('/bin-locations', payload);
      else await api.put(`/bin-locations/${blSelected.id}`, payload);
      closeBlModal();
      loadBinLocations();
    } catch (err) {
      setBlError(err.response?.data?.detail || t('common.error'));
    } finally { setBlSaving(false); }
  };

  const handleDeleteBl = async (id) => {
    if (!confirm(t('confirm.delete'))) return;
    try {
      await api.delete(`/bin-locations/${id}`);
      loadBinLocations();
    } catch (err) {
      alert(err.response?.data?.detail || t('common.error'));
    }
  };

  /* ── derived ─────────────────────────────────────── */
  const catName = (id, prodCatName = null) => {
    if (!id) return <span className="text-slate-300">—</span>;
    const cat = categories.find(c => Number(c.id) === Number(id));
    if (cat) return cat.name;
    if (prodCatName) return prodCatName;
    return <span className="text-slate-300">—</span>;
  };

  // Price currency helpers
  const getRate = (curId) => {
    if (!curId) return 1;
    const c = currencies.find(c => String(c.id) === String(curId));
    return c ? Number(c.rate) : 1;
  };
  const getCode = (curId) => {
    if (!curId) return "so'm";
    const c = currencies.find(c => String(c.id) === String(curId));
    return c ? (c.code === 'UZS' ? "so'm" : c.code) : "so'm";
  };
  const getPureCode = (curId) => {
    if (!curId) return "UZS";
    const c = currencies.find(c => String(c.id) === String(curId));
    return c ? c.code : "UZS";
  };
  const getCurrencyIdByCode = (code) => {
    if (!code) return '';
    const c = currencies.find(curr => curr.code === code);
    return c ? String(c.id) : '';
  };

  /* ────────────────────── Excel Import (Advanced) ─────────────────────── */
  // P.4: dorixona rejimida dorilar uchun alohida ustunlar ro'yxati (pharmacyImport.js); oddiy korxonada avvalgi ro'yxat
  const IMPORT_FIELDS = pharmacyOn ? [
    { key: '', label: t('product.selectOption') },
    ...PHARMA_IMPORT_FIELDS.map(([key, tkey, fallback]) => ({ key, label: tf(tkey, fallback) })),
    { key: '__SKIP__', label: t('product.importFieldSkip') },
  ] : [
    { key: '', label: t('product.selectOption') },
    { key: 'Nomi', label: t('product.importFieldName') },
    { key: 'Barkod', label: t('product.importFieldBarcode') },
    { key: 'SKU', label: t('product.importFieldSku') },
    { key: 'Kod', label: t('product.importFieldCode') },
    { key: "O'lchov", label: t('product.importFieldUnit') },
    { key: 'Tan narxi', label: t('product.importFieldCostPrice') },
    { key: 'Chakana narxi', label: t('product.importFieldRetailPrice') },
    { key: 'Ulgurji narxi', label: t('product.importFieldWholesalePrice') },
    { key: 'Qoldiq', label: t('product.importFieldStock') },
    { key: 'Min. qoldiq', label: t('product.importFieldMinStock') },
    { key: 'Holat', label: t('product.importFieldStatus') },
    { key: 'Brand', label: t('product.importFieldBrand') },
    { key: 'Kategoriya', label: t('product.importFieldCategoryName') },
    { key: 'Ombor', label: t('product.importFieldWarehouse') },   // T4.5: qator bo'yicha ombor (nom)
    { key: '__SKIP__', label: t('product.importFieldSkip') },
  ];

  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState([]);
  const [importFile, setImportFile] = useState(null);
  const [importLoading, setImportLoading] = useState(false);
  const [importProgress, setImportProgress] = useState(0);
  const [importResult, setImportResult] = useState(null);
  const [importError, setImportError] = useState('');
  const [colMap, setColMap] = useState({});
  const [skipRows, setSkipRows] = useState(1);
  const [searchBySku, setSearchBySku] = useState(false);
  const [allowUpdate, setAllowUpdate] = useState(false);
  const [importPage, setImportPage] = useState(1);
  const [precheck, setPrecheck] = useState(null);
  const [importWarehouseId, setImportWarehouseId] = useState('');
  // Narx ustunlari uchun valyuta tanlov: { 'Chakana narxi': currencyId, 'Ulgurji narxi': currencyId, 'Tan narxi': currencyId }
  const [importPriceCurrencies, setImportPriceCurrencies] = useState({ 'Chakana narxi': '', 'Ulgurji narxi': '', 'Tan narxi': '' });
  const IMPORT_LIMIT = 10;

  const excelCols = importRows.length > 0 ? Object.keys(importRows[0]) : [];
  // P.12: dorixonada yuqoridagi dorining partiya qatorlari (bir xil nomli qatorlar bitta doriga birlashadi)
  const importLotRows = pharmacyOn && importRows.length ? pharmaLotRows(importRows, colMap, skipRows) : null;

  // Narx ustunlari uchun valyuta yordamchi (PRICE_FIELD_KEYS - module darajasida)
  const getPriceFieldCurrencyCode = (fieldKey) => {
    const curId = importPriceCurrencies[fieldKey];
    if (!curId) return 'UZS';
    const cur = currencies.find(c => String(c.id) === String(curId));
    return cur ? cur.code : 'UZS';
  };

  // Build payload from colMap
  const buildPayload = () => {
    const actualRows = skipRows > 0 ? importRows.slice(skipRows - 1) : importRows;
    return actualRows.map((row, idx) => {
      const obj = {};
      Object.entries(colMap).forEach(([excelCol, fieldKey]) => {
        if (fieldKey && fieldKey !== '__SKIP__') {
          let val = row[excelCol];
          // Narx ustunlari bo'lsa - tozalab yuboramiz (P.4: dorixonada barcha sonli ustunlar, "100,000" ham)
          if (pharmacyOn && PHARMA_NUM_KEYS.includes(fieldKey)) {
            val = cleanPharmaNum(val);
          } else if (PRICE_FIELD_KEYS.includes(fieldKey)) {
            val = String(val || "").replace(/\s/g, '').replace(',', '.').replace(/[^0-9.]/g, '');
          }
          obj[fieldKey] = val;
        }
      });
      // Narx valyuta kodlarini payload ga qo'shish — colMap entry lari orqali
      // (faqat obj da qiymati bor narx fieldlar uchun, har biri bir marta)
      const addedCurFields = new Set();
      Object.entries(colMap).forEach(([, fieldKey]) => {
        if (PRICE_FIELD_KEYS.includes(fieldKey) && !addedCurFields.has(fieldKey)) {
          if (obj[fieldKey] !== undefined && obj[fieldKey] !== '') {
            obj[`__cur_${fieldKey}`] = getPriceFieldCurrencyCode(fieldKey);
            addedCurFields.add(fieldKey);
          }
        }
      });

      // Identifikatsiya maydonlarini string formatiga va tozalangan holatga keltiramiz
      if (obj['Nomi']) obj['Nomi'] = String(obj['Nomi']).trim();
      if (obj['Barkod']) obj['Barkod'] = String(obj['Barkod']).trim();
      if (obj['SKU']) obj['SKU'] = String(obj['SKU']).trim();

      obj.__row_index = (skipRows > 0 ? skipRows - 1 : 0) + idx + 2;
      return obj;
    }).filter(r => r['Nomi'] || r['Barkod'] || r['SKU']);
  };


  useEffect(() => {
    const payload = buildPayload();
    if (!payload.length || !importOpen) {
      setPrecheck(null);
      return;
    }
    const check = async () => {
      try {
        const whQ = importWarehouseId ? `&warehouse_id=${importWarehouseId}` : '';
        const { data } = await api.post(`/products/bulk-check?search_by_sku=${searchBySku}${whQ}`, payload);
        setPrecheck(data);
      } catch (err) { }
    };
    const t = setTimeout(check, 400);
    return () => clearTimeout(t);
  }, [colMap, skipRows, importRows, searchBySku, allowUpdate, importOpen, importWarehouseId]);

  // Auto-map columns by matching excel header to known field label/key
  const autoMap = (rows) => {
    if (!rows.length) return;
    const cols = Object.keys(rows[0]);
    const map = {};
    if (pharmacyOn) {
      // P.14: o'zimizning eksport fayli — ustunlar tartibi bo'yicha (interfeys tili qanday bo'lsa ham)
      const own = pharmaExportColMap(cols, IMPORT_FIELDS);
      if (own) { setColMap(own); return; }
      // P.4: dorixonada sarlavhalar o'zbekcha/ruscha taxalluslar bo'yicha aniq tanildi; noaniqlari bo'sh (o'zi tanlaydi)
      const used = new Set();
      cols.forEach(col => {
        const key = pharmaMapHeader(col, IMPORT_FIELDS);
        map[col] = key && !used.has(key) ? key : '';
        if (key) used.add(key);
      });
      setColMap(map);
      return;
    }
    cols.forEach(col => {
      const lc = col.trim().toLowerCase();
      const found = IMPORT_FIELDS.find(f => f.label.toLowerCase().includes(lc) || f.key.toLowerCase() === lc || lc.includes(f.key.toLowerCase() || '__NEVER__'));
      map[col] = found?.key && found.key !== '__SKIP__' ? found.key : '';
    });
    setColMap(map);
  };

  const parseExcel = async (file) => {
    setImportFile(file); setImportResult(null); setImportError(''); setImportPage(1);
    const XLSX = await loadXLSX();
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        // P.4: dorixonada sanalar (yaroqlilik muddati) YYYY-MM-DD ko'rinishida o'qiladi
        const dateOpt = pharmacyOn ? { dateNF: 'yyyy-mm-dd' } : {};
        const wb = XLSX.read(e.target.result, { type: 'array', ...dateOpt, ...(pharmacyOn ? { cellNF: true } : {}) });
        const ws = wb.Sheets[wb.SheetNames[0]];
        if (pharmacyOn) isoDateCells(XLSX, ws);   // P.6: sana yacheykalari formatidan qat'i nazar YYYY-MM-DD
        const rows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false, ...dateOpt });
        // P.14: o'zimizning eksport faylining 2-sarlavha qatori ("№", "Mahsulot nomi", ...) tovar emas
        if (rows.length && String(rows[0]['№'] ?? '').trim() === '№') rows.shift();
        setImportRows(rows);
        autoMap(rows);
      } catch {
        setImportError(t('product.excelReadError'));
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const downloadTemplate = async () => {
    const [XLSX, saveAs] = await Promise.all([loadXLSX(), loadSaveAs()]);
    // P.4: dorixonada — dorilar shabloni (namunalar + yo'riqnoma varag'i)
    if (pharmacyOn) { downloadPharmacyTemplate(XLSX, saveAs); return; }
    const ws = XLSX.utils.json_to_sheet([{
      'Nomi': 'Coca-Cola 0.5L', 'SKU': '', 'Kod': 'CL-001', 'Barkod': '12345678',
      "O'lchov": 'dona', 'Tan narxi': 5000, 'Chakana narxi': 8000,
      'Ulgurji narxi': 7000, 'Qoldiq': 100, 'Min. qoldiq': 10, 'Holat': 'Faol',
      'Ombor': ''   // T4.5: ixtiyoriy - ombor nomi (bo'sh bo'lsa tanlangan ombor)
    }]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Mahsulotlar');
    saveAs(new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })]), 'mahsulot_shablon.xlsx');
  };

  const handleImport = async () => {
    const payload = buildPayload();
    if (!payload.length) return;
    setImportLoading(true); setImportResult(null); setImportError('');
    try {
      let totC = 0, totU = 0, totS = 0;
      let errs = [];
      let warns = [];
      let whName = null;
      const CHUNK_SIZE = 500;
      const whParam = (importWarehouseId ? `&warehouse_id=${importWarehouseId}` : '') + (restOn ? `&item_kind=${restBulkKind}` : '');
      // P.12: dorixonada bitta dorining partiya qatorlari bitta so'rovga tushadi (bo'lak guruh chegarasida kesiladi)
      const chunks = pharmacyOn ? pharmaChunks(payload, CHUNK_SIZE) : [];
      if (!pharmacyOn) for (let i = 0; i < payload.length; i += CHUNK_SIZE) chunks.push(payload.slice(i, i + CHUNK_SIZE));
      let sent = 0;

      for (const chunk of chunks) {
        const { data } = await api.post(`/products/bulk-import?allow_update=${allowUpdate ? 'true' : 'false'}&search_by_sku=${searchBySku ? 'true' : 'false'}${whParam}`, chunk);
        totC += data.created || 0;
        totU += data.updated || 0;
        totS += data.skipped || 0;
        if (data.errors?.length && errs.length < 300) {
          errs = [...errs, ...data.errors].slice(0, 300);
        }
        if (data.warnings?.length && warns.length < 300) {
          warns = [...warns, ...data.warnings].slice(0, 300);
        }
        if (data.warehouse_name) whName = data.warehouse_name;
        sent += chunk.length;
        setImportProgress(Math.round((sent / payload.length) * 100));
      }

      setImportResult({ created: totC, updated: totU, skipped: totS, errors: errs, warnings: warns, warehouse_name: whName });
      if (totC > 0 || totU > 0) {
        loadProducts();
        loadCategories();
      }
    } catch (err) {
      setImportError(err.response?.data?.detail || t('product.serverError'));
    } finally { setImportLoading(false); }
  };

  const resetImport = () => {
    setImportOpen(false); setImportRows([]); setImportFile(null);
    setImportResult(null); setImportError(''); setColMap({}); setImportPage(1);
    setSkipRows(1); setSearchBySku(false); setAllowUpdate(false); setImportProgress(0);
    setImportWarehouseId('');
    setImportPriceCurrencies({ 'Chakana narxi': '', 'Ulgurji narxi': '', 'Tan narxi': '' });
  };
  const openImport = () => {
    resetImport();
    setImportWarehouseId(warehouses.length === 1 ? String(warehouses[0].id) : '');
    setImportOpen(true);
  };

  /* ════ BULK ADD (donalab qo'shish) ════ */
  const [bulkAddOpen, setBulkAddOpen] = useState(false);
  const [bulkRows, setBulkRows] = useState([emptyBulkRow()]);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkResult, setBulkResult] = useState(null);
  const [bulkError, setBulkError] = useState('');
  const [bulkWarehouseId, setBulkWarehouseId] = useState('');
  const [restBulkKind, setRestBulkKind] = useState('ingredient');   // restoran: ommaviy qo'shish va import turi
  // Ovoz bilan kiritish: har bir katak alohida aytiladi, keyingisiga o'zi o'tadi
  const bulkVoice = useBulkVoice({
    enabled: bulkAddOpen, rows: bulkRows, setRows: setBulkRows,
    emptyRow: emptyBulkRow, categories, currencies, t,
  });

  const openBulkAdd = () => {
    setBulkRows([emptyBulkRow()]);
    setBulkResult(null);
    setBulkError('');
    setBulkWarehouseId(warehouses.length === 1 ?
      String(warehouses[0].id) : '');
    setBulkAddOpen(true);
  };

  // Bulk add: global scanner — tezlik asosida aniqlash (< 60ms = scanner, >= 60ms = qo'l)
  const bulkScanBufferRef = useRef('');
  const bulkScanLastKeyRef = useRef(0);
  // checkBulkBarcode va setBulkRows ni ref orqali ushlash (closure muammosini hal qiladi)
  const checkBulkBarcodeRef = useRef(null);
  const setBulkRowsRef = useRef(null);
  const bulkBarcodeTimersRef = useRef(new Map()); // key -> timerId

  // P.2: dorixona rejimida qator qadoq maydonlari (pk_*): katta qadoq narxi, katta qadoqdagi o'rta soni, o'rtadagi dona soni,
  // seriya, muddat, katta qadoq soni (P.5: + dori shakli pk_form, ishlab chiqarilgan sana pk_mfg). Nomlar standart: quti / blister.
  // Maydonlar emptyBulkRow da yo'q — faqat dorixonada qo'shiladi.
  const bulkRowPack = (row) => ({ ...emptyPack, big_qty: row.pk_big_qty ?? '', mid_qty: row.pk_mid_qty ?? '' });
  const updatePkField = (key, field, value) =>
    setBulkRows(rows => rows.map(r => {
      if (r._key !== key) return r;
      const nr = { ...r, [field]: value };
      const L = packLevels(bulkRowPack(nr));
      if (L.top && ['pk_price', 'pk_big_qty', 'pk_mid_qty'].includes(field)) {
        const u = packPrices(bulkRowPack(nr), nr.pk_price, packRound).unit;
        if (u != null) nr.sale_price = String(u);
      }
      if (L.top && ['pk_cost_price', 'pk_big_qty', 'pk_mid_qty'].includes(field) && nr.pk_cost_price) {
        const cu = packPrices(bulkRowPack(nr), nr.pk_cost_price, packRound).unit;
        if (cu != null) nr.cost_price = String(cu);
      }
      if (L.top && (nr.pk_price || nr.pk_cost_price) && (nr.pk_stock_big === undefined || nr.pk_stock_big === '') && field !== 'pk_stock_big') {
        nr.pk_stock_big = '1';
      }
      if (L.top && ['pk_stock_big', 'pk_big_qty', 'pk_mid_qty', 'pk_price', 'pk_cost_price'].includes(field) && nr.pk_stock_big) {
        nr.initial_stock = String(Number(nr.pk_stock_big) * L.topRatio);
      }
      return nr;
    }));
  const updateBulkRow = (key, field, value) =>
    setBulkRows(rows => rows.map(r => r._key === key ? { ...r, [field]: value } : r));

  const checkBulkBarcode = async (key, barcode) => {
    if (!barcode?.trim()) return;
    setBulkRows(rows => rows.map(r => r._key === key ? { ...r, barcode_status: 'checking', barcode_product: null } : r));
    try {
      const res = await api.get(`/products/barcode/${barcode.trim()}`);
      setBulkRows(rows => rows.map(r =>
        r._key === key ? { ...r, barcode_status: 'exists', barcode_product: res.data } : r
      ));
    } catch {
      setBulkRows(rows => rows.map(r =>
        r._key === key ? { ...r, barcode_status: 'new', barcode_product: null } : r
      ));
      // Mahsulot topilmasa MXIK bazasidan nom va mxik_code ni olamiz
      try {
        const mxikRes = await api.get(`/mxik/barcode/${barcode.trim()}`);
        if (mxikRes.data && mxikRes.data.mxik_name) {
          setBulkRows(rows => rows.map(r =>
            r._key === key
              ? {
                ...r,
                name: r.name?.trim() ? r.name : mxikRes.data.mxik_name,
                mxik_code: mxikRes.data.mxik_code || r.mxik_code || '',
                barcode_input: mxikRes.data.parent_code || r.barcode_input || '',
              }
              : r
          ));
        }
      } catch {
        // MXIK topilmasa — e'tiborsiz qoldiramiz
      }
    }
  };

  // Ref larni har render da yangilab turish (stale closure muammosidan qochish)
  checkBulkBarcodeRef.current = checkBulkBarcode;
  setBulkRowsRef.current = setBulkRows;

  // Global scanner listener
  useEffect(() => {
    if (!bulkAddOpen) { bulkScanBufferRef.current = ''; return; }
    const handleKey = (e) => {
      const now = Date.now();
      const gap = now - bulkScanLastKeyRef.current;
      bulkScanLastKeyRef.current = now;
      // Barcode inputi focused bo'lsa — o'sha input o'zi hal qiladi
      const ae = document.activeElement;
      if (ae && ae.dataset && ae.dataset.bulkBarcodeInput === 'true') return;
      if (e.key === 'Enter') {
        const code = bulkScanBufferRef.current.trim();
        bulkScanBufferRef.current = '';
        if (code.length >= 4) {
          e.preventDefault();
          let targetKey = null;
          setBulkRowsRef.current(prev => {
            const last = prev[prev.length - 1];
            if (last && !last.name.trim() && !last.barcode_scanned) {
              targetKey = last._key;
              return prev.map((r, i) => i === prev.length - 1
                ? { ...r, barcodes: [code], barcode_status: null, barcode_product: null, barcode_scanned: true }
                : r
              );
            } else {
              const newRow = emptyBulkRow();
              newRow.barcodes = [code];
              newRow.barcode_scanned = true;
              targetKey = newRow._key;
              return [...prev, newRow];
            }
          });
          setTimeout(() => { if (targetKey) checkBulkBarcodeRef.current(targetKey, code); }, 0);
        }
      } else if (e.key.length === 1) {
        if (gap < 60) {
          bulkScanBufferRef.current += e.key;
        } else {
          bulkScanBufferRef.current = e.key;
        }
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [bulkAddOpen]);

  const addBulkBarcode = (key) =>
    setBulkRows(rows => rows.map(r =>
      r._key === key ? { ...r, barcodes: [...r.barcodes, genBarcodeByFormat('ean8')] } : r
    ));

  const removeBulkBarcode = (key, idx) =>
    setBulkRows(rows => rows.map(r =>
      r._key === key ? { ...r, barcodes: r.barcodes.filter((_, i) => i !== idx) } : r
    ));

  const updateBulkBarcode = (key, idx, val) =>
    setBulkRows(rows => rows.map(r =>
      r._key === key ? { ...r, barcodes: r.barcodes.map((b, i) => i === idx ? val : b) } : r
    ));

  const removeBulkRow = (key) =>
    setBulkRows(rows => rows.length > 1 ? rows.filter(r => r._key !== key) : rows);

  const handleBulkAddSave = async () => {
    const validRows = bulkRows.filter(r => r.name.trim() && String(r.sale_price).trim());
    if (!validRows.length) { setBulkError(t('product.bulkAddMinRequired')); return; }
    const hasStock = validRows.some(r => Number(r.initial_stock) > 0);
    if (hasStock && !bulkWarehouseId) { setBulkError(t('product.bulkAddWarehouseRequired')); return; }
    setBulkSaving(true); setBulkError(''); setBulkResult(null);
    let created = 0, errors = [];
    for (const row of validRows) {
      try {
        const [primary, ...extras] = row.barcodes.filter(b => b.trim());
        // P.15: dorixonada yaroqlilik muddati ham ixtiyoriy (muddati yo'q tovarlar ham bor; P.5: seriya va ishlab chiqarilgan
        // sana ixtiyoriy) — faqat ikkala sana berilsa tartibi tekshiriladi; qadoq tuzilmasi `units` bilan yuboriladi
        const rowPk = bulkRowPack(row);
        const rowL = packLevels(rowPk);
        if (pharmacyOn && Number(row.initial_stock) > 0 && row.pk_expiry && row.pk_mfg && row.pk_mfg >= row.pk_expiry) {
          errors.push({ name: row.name, error: tf('drugForm.batchMfgBeforeExpiry', "Ishlab chiqarilgan sana yaroqlilik muddatidan oldin bo'lishi kerak") });
          continue;
        }
        const rowUnitPrice = rowL?.top && row.pk_price ? packPrices(rowPk, row.pk_price, packRound).unit : null;
        const rowEffectiveSale = rowUnitPrice != null ? rowUnitPrice : (Number(row.sale_price) || 0);
        const rowBoxAttr = buildBoxConfigAttr(
          { sale_price: row.pk_price, cost_price: row.pk_cost_price, big_qty: row.pk_big_qty, mid_qty: row.pk_mid_qty },
          rowEffectiveSale,
          Number(row.cost_price) || 0,
        );
        await api.post('/products', {
          name: row.name.trim(),
          sku: row.sku?.trim() || undefined,
          product_code: (row.extra_product_codes || []).filter(c => c.trim())[0] || null,
          extra_product_codes: (row.extra_product_codes || []).filter(c => c.trim()).slice(1),
          mxik_code: row.mxik_code?.trim() || null,
          parent_code: row.barcode_input && !isNaN(Number(row.barcode_input)) ? Number(row.barcode_input) : null,
          barcode: primary || genBarcodeByFormat('ean8'),
          extra_barcodes: extras,
          cost_price: Number(row.cost_price) || 0,
          cost_currency: getPureCode(row.cost_price_cur),
          wholesale_price: row.wholesale_price !== '' ? Number(row.wholesale_price) : null,
          wholesale_currency: getPureCode(row.wholesale_price_cur),
          sale_price: rowEffectiveSale,
          sale_currency: getPureCode(row.sale_price_cur),
          unit: row.unit || 'dona',
          category_id: row.category_id ? Number(row.category_id) : null,
          product_type: 'stock',
          ...(restOn ? { item_kind: restBulkKind } : {}),
          initial_stock: Number(row.initial_stock) || 0,
          initial_warehouse_id: Number(row.initial_stock) > 0 && bulkWarehouseId ? Number(bulkWarehouseId) : undefined,
          min_stock: Number(row.min_stock) || 0,
          status: row.status || 'active',
          price_currency_id: row.sale_price_cur ? Number(row.sale_price_cur) : null,
          ...(rowBoxAttr ? { attributes: [rowBoxAttr] } : {}),
          ...(pharmacyOn && rowUnitPrice != null ? { units: packToUnits(rowPk, row.pk_price, packRound, 1) } : {}),
          ...(pharmacyOn && Number(row.initial_stock) > 0 ? {
            ...(row.pk_expiry ? { initial_expiry_date: row.pk_expiry } : {}),   // P.15: ixtiyoriy
            ...((row.pk_lot || '').trim() ? { initial_lot_number: row.pk_lot.trim() } : {}),
            ...(row.pk_mfg ? { initial_manufacture_date: row.pk_mfg } : {}),
          } : {}),
          ...(pharmacyOn && row.pk_form ? { pharma: { dosage_form: row.pk_form } } : {}),   // P.5: dori shakli
        });
        created++;
      } catch (err) {
        const detail = err.response?.data?.detail;
        errors.push({ name: row.name, error: typeof detail === 'string' ? detail : JSON.stringify(detail) });
      }
    }
    setBulkResult({ created, errors });
    setBulkSaving(false);
    if (created > 0) loadProducts();
  };

  // T3.12: tarozi fayllari — butun katalogdan (sahifalashsiz), ixtiyoriy filial kesimida; PLU = plu_code
  const downloadScaleFile = (content, fileName, win1251) => {
    let blob;
    if (win1251) {
      const encoder = new window.TextEncoder('windows-1251', { NONSTANDARD_allowLegacyEncoding: true });
      blob = new Blob([encoder.encode(content)], { type: 'text/plain;charset=windows-1251' });
    } else {
      blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    }
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', fileName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

  const runScaleExport = async (type) => {
    setScaleModalOpen(false);
    try {
      const { data } = await api.get('/products/export/scale', {
        params: scaleBranch ? { branch_id: scaleBranch } : {},
      });
      const items = Array.isArray(data) ? data : [];
      if (items.length === 0) {
        toast.warning(t('product.noScaleProducts'));
        return;
      }
      let fileName;
      if (type === 'shtrix-m') {
        fileName = 'Shtrix-M.txt';
        downloadScaleFile(buildShtrixM(items), fileName, true);
      } else if (type === 'tma') {
        fileName = 'TMA_import.tms';
        downloadScaleFile(buildTma(items), fileName, false);
      } else {
        fileName = 'RONGTA.txt';
        downloadScaleFile(buildRongta(items), fileName, true);
      }
      toast.success(t('product.exportSuccessCount', { count: items.length, file: fileName }));
    } catch (error) {
      toast.error(error?.response?.data?.detail || t('product.exportError'));
    }
  };

  const syncMxikCodes = async () => {
    setMxikSyncing(true);
    setSyncProgress({ current: 0, total: 0, percent: 0, active: 0, disabled: 0 });
    let offset = 0;
    const BATCH_SIZE = 50;
    let hasMore = true;
    let totalProcessed = 0;
    let totalCount = 0;
    let accActive = 0;
    let accDisabled = 0;
    let accError = 0;
    let renamed = 0;

    try {
      while (hasMore) {
        const { data } = await api.post('/products/mxik-sync-bulk', null, {
          params: { offset, limit: BATCH_SIZE },
          timeout: 60000,
        });

        totalCount = data.total || 0;
        const processed = data.processed || 0;
        totalProcessed += processed;
        accActive += data.active || 0;
        accDisabled += data.disabled || 0;
        accError += data.error || 0;
        if (data.renamed) renamed += data.renamed;

        offset += processed;
        hasMore = Boolean(data.has_more && processed > 0);

        const pct = totalCount > 0 ? Math.min(100, Math.round((totalProcessed / totalCount) * 100)) : 100;
        setSyncProgress({
          current: totalProcessed,
          total: totalCount,
          percent: pct,
          active: accActive,
          disabled: accDisabled,
        });

        if (!hasMore || totalProcessed >= totalCount || processed === 0) break;
      }

      toast.success(
        `MXIK sinxronizatsiya yakunlandi: ${totalProcessed} ta mahsulot tekshirildi (${accActive} faol, ${accDisabled} markirovkasiz/topilmadi).` +
        (renamed ? ` ${renamed} ta dori nomi qisqartirildi.` : '')
      );
      loadProducts();
    } catch (error) {
      toast.error(error?.response?.data?.detail || "Sinxronizatsiya jarayonida xatolik yuz berdi");
    } finally {
      setMxikSyncing(false);
    }
  };

  /* ════════════════════════════════════════════════ */
  return (
    <div className="space-y-6">

      {/* P.2: "Dori qo'shish" / "Dorini tahrirlash" oynasi (faqat dorixona rejimida) */}
      {pharmacyOn && pharmModal && (
        <PharmacyProductModal
          product={pharmModal.product}
          warehouses={warehouses}
          onClose={() => setPharmModal(null)}
          onSaved={() => loadProducts()}
        />
      )}

      {bulkStockModal && (
        <BulkStockEditModal
          selectedIds={selectedIds}
          products={products}
          warehouses={warehouses}
          onClose={() => setBulkStockModal(false)}
          onSuccess={() => {
            setBulkStockModal(false);
            setSelectedIds([]);
            loadProducts();
          }}
        />
      )}

      {/* Tarozi fayli — qaysi tarozi formatini yuklab olishni tanlash */}
      {scaleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" onClick={() => setScaleModalOpen(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
            <h3 className="text-slate-800 font-bold text-lg mb-1">{t('product.scaleFileTitle')}</h3>
            <p className="text-slate-500 text-sm mb-4">{t('product.scaleFileSubtitle')}</p>
            {branchList.length > 0 && (
              <div className="mb-4">
                <label className="block text-xs font-semibold text-slate-500 mb-1">{tf('product.scaleBranch', 'Filial')}</label>
                <BranchSelect
                  value={scaleBranch}
                  onChange={setScaleBranch}
                  branches={branchList}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                />
              </div>
            )}
            <div className="space-y-2">
              <button onClick={() => runScaleExport('shtrix-m')}
                className="w-full cursor-pointer flex items-center gap-2 px-4 py-2.5 bg-mist-50 hover:bg-mist-100 text-mist-700 font-semibold rounded-lg border border-mist-200 transition-colors">
                <Binary className="w-5 h-5" /> {t('product.scaleForShtrixM')}
              </button>
              <button onClick={() => runScaleExport('tma')}
                className="w-full cursor-pointer flex items-center gap-2 px-4 py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold rounded-lg border border-blue-200 transition-colors">
                <Binary className="w-5 h-5" /> {t('product.scaleForTma')}
              </button>
              <button onClick={() => runScaleExport('rongta')}
                className="w-full cursor-pointer flex items-center gap-2 px-4 py-2.5 bg-orange-50 hover:bg-orange-100 text-orange-700 font-semibold rounded-lg border border-orange-200 transition-colors">
                <Binary className="w-5 h-5" /> {t('product.scaleForRongta')}
              </button>
            </div>
            <button onClick={() => setScaleModalOpen(false)}
              className="w-full cursor-pointer mt-4 px-4 py-2 text-slate-500 hover:text-slate-700 font-medium text-sm">
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {bulkDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 border border-red-100">
            <div className="w-12 h-12 bg-red-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <svg className="w-6 h-6 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </div>
            <h3 className="text-slate-800 font-bold text-lg text-center mb-1">{t('product.deleteProductsTitle')}</h3>
            <p className="text-slate-500 text-sm text-center mb-4">
              <span className="font-bold text-red-600">{selectedIds.length} {t('common.item')}</span> {t('product.archiveConfirmMsg')}
            </p>
            <div className="bg-slate-50 border border-slate-200 rounded-xl py-3 text-center mb-4">
              <span className="text-3xl font-black tracking-[0.3em] text-slate-800">{bulkDeleteModal.code}</span>
            </div>
            <input
              type="text"
              maxLength={4}
              placeholder={t('product.enterCodePlaceholder')}
              value={bulkDeleteModal.entered}
              onChange={e => setBulkDeleteModal(m => ({ ...m, entered: e.target.value }))}
              className="w-full px-4 py-3 border border-slate-200 rounded-xl text-center text-lg font-bold tracking-widest
                focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent mb-4"
              autoFocus
              onKeyDown={e => e.key === 'Enter' && confirmBulkDelete()}
            />
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setBulkDeleteModal(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 text-sm font-semibold transition-colors"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={confirmBulkDelete}
                disabled={bulkDeleteModal.entered !== String(bulkDeleteModal.code)}
                className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors"
              >
                {t('common.delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}

      <div className="flex flex-wrap w-full justify-between gap-2">
        <div className='flex flex-col mx-auto sm:mx-0 mb-2 text-center sm:text-left'>
          <h1 className="text-[20px] xl:text-[22px] leading-none font-bold text-slate-800">{t('product.title')}</h1>
          <p className="text-slate-500 text-[12px] xl:text-[14px] mt-0.5">{t('product.title')} {t('common.list').toLowerCase()}</p>
        </div>

        <div className='flex flex-col ml-auto items-center sm:items-end gap-2 xl:gap-3'>
          <div className='flex gap-2 flex-wrap'>
            {activeTab === 'menu' ? null : pharmacyOn && activeTab === 'products' ? (
              <>
                {/* P.2: dorixona rejimida — asosiy tugma "Dori qo'shish", oddiy forma "Boshqa mahsulot" (kosmetika, gigiyena va h.k.) */}
                <button
                  onClick={() => setPharmModal({ product: null })}
                  className="inline-flex leading-none cursor-pointer items-center gap-1 sm:gap-2 px-2 xl:px-4 py-1 xl:py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] xl:text-[15px] font-semibold rounded-md xl:rounded-lg shadow-sm transition-colors"
                >
                  <svg className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
                  </svg>
                  {tf('pharmacyModal.addDrug', "Dori qo'shish")}
                </button>
                <button
                  onClick={openAdd}
                  className="inline-flex leading-none cursor-pointer items-center gap-1 sm:gap-2 px-2 xl:px-4 py-1 xl:py-2 bg-blue-600 hover:bg-blue-700 text-white text-[12px] xl:text-[15px] font-semibold rounded-md xl:rounded-lg shadow-sm transition-colors"
                >
                  <svg className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
                  </svg>
                  {tf('pharmacyModal.addOther', 'Boshqa mahsulot')}
                </button>
              </>
            ) : (
              <button
                onClick={activeTab === 'products' ? openAdd : activeTab === 'categories' ? openAddCat : openAddBl}
                className="inline-flex leading-none cursor-pointer items-center gap-1 sm:gap-2 px-2 xl:px-4 py-1 xl:py-2 bg-blue-600 hover:bg-blue-700 text-white text-[12px] xl:text-[15px] font-semibold rounded-md xl:rounded-lg shadow-sm transition-colors"
              >
                <svg className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
                </svg>
                {activeTab === 'products' ? t('product.addProduct') : activeTab === 'categories' ? t('product.addCategory') : t('product.addLocation')}
              </button>
            )}

            {activeTab === 'products' && (
              <>
                <button
                  onClick={openBulkAdd}
                  className="cursor-pointer leading-none inline-flex items-center gap-1 sm:gap-2 px-2 xl:px-4 py-1 xl:py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] xl:text-[15px] font-semibold rounded-md xl:rounded-lg transition-colors shadow-sm"
                >
                  <svg className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                  </svg>
                  {t('product.bulkAddProduct')}
                </button>
                <button
                  onClick={openImport}
                  className="cursor-pointer leading-none inline-flex items-center gap-1 sm:gap-2 px-2 xl:px-4 py-1 xl:py-2 bg-violet-50 hover:bg-violet-100 text-violet-700 text-[12px] xl:text-[15px] font-semibold rounded-md xl:rounded-lg transition-colors border border-violet-200"
                >
                  <svg className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                  </svg>
                  {pharmacyOn ? tf('pharmacyImport.button', 'Dori import') : t('product.import')}
                </button>
                <button
                  onClick={async () => {
                    // Fetch ALL products (ignore pagination) with current filters
                    let allProducts = [];
                    try {
                      const params = new URLSearchParams();
                      if (search) params.append('search', search);
                      if (filterCat) params.append('category_id', filterCat);
                      if (filterStatus) params.append('status', filterStatus);
                      if (filterWarehouse) params.append('warehouse_id', filterWarehouse);
                      if (filterBranch) params.append('branch_id', filterBranch);
                      if (pharmacyOn) params.append('with_batches', 'true');   // P.12: har partiya alohida qator
                      params.append('limit', '9999');
                      params.append('skip', '0');
                      const res = await api.get('/products/paginated?' + params.toString());
                      allProducts = res.data.items || [];
                    } catch (e) {
                      toast.error(t('product.loadProductsError'));
                      return;
                    }

                    // ── Professional multi‑header Excel export ──────────────
                    const [XLSX, saveAs] = await Promise.all([loadXLSX(), loadSaveAs()]);
                    const wb = XLSX.utils.book_new();
                    const ws = {};

                    // Helper to set a cell value + style
                    const cell = (addr, v, s) => { ws[addr] = { v, t: typeof v === 'number' ? 'n' : 's', s }; };

                    // Styles
                    const hdr1 = { font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 10 }, fill: { fgColor: { rgb: '4F46E5' } }, alignment: { horizontal: 'center', vertical: 'center', wrapText: true }, border: { bottom: { style: 'thin', color: { rgb: 'E2E8F0' } } } };
                    const hdr2 = { font: { bold: true, sz: 9 }, fill: { fgColor: { rgb: 'EEF2FF' } }, alignment: { horizontal: 'center', vertical: 'center' }, border: { bottom: { style: 'thin', color: { rgb: 'C7D2FE' } } } };
                    const numCell = { alignment: { horizontal: 'right' } };
                    const ctrCell = { alignment: { horizontal: 'center' } };

                    // Row 1 — group headers
                    // Columns: A=№, B=Nomi, C=Qoldiq, D=Jami, E-G=Chakana, H-J=Ulgurji, K-M=Tan narxi, N=Birlik, O=Kategoriya, P=Barcha barkodlar, Q=Artikul, R=Brand, S=Min.qoldiq, T=Holat, U=ID
                    cell('A1', '№', hdr1); cell('B1', t('product.xlsProductName'), hdr1);
                    cell('C1', t('product.xlsWarehouseStock'), hdr1); cell('D1', t('product.xlsTotalStock'), hdr1);
                    cell('E1', t('product.retailPriceLabel'), hdr1); cell('F1', '', hdr1); cell('G1', '', hdr1);
                    cell('H1', t('product.wholesalePriceLabel'), hdr1); cell('I1', '', hdr1); cell('J1', '', hdr1);
                    cell('K1', t('product.costPriceLabel'), hdr1); cell('L1', '', hdr1); cell('M1', '', hdr1);
                    cell('N1', t('product.unit'), hdr1); cell('O1', t('product.category'), hdr1);
                    cell('P1', t('product.xlsAllBarcodes'), hdr1);
                    cell('Q1', t('product.xlsArticle'), hdr1); cell('R1', t('product.brandLabel'), hdr1);
                    cell('S1', t('product.minStockLabel'), hdr1); cell('T1', t('common.status'), hdr1); cell('U1', 'ID', hdr1);

                    // Row 2 — sub-headers
                    cell('A2', '№', hdr2); cell('B2', t('product.productName'), hdr2);
                    cell('C2', t('product.xlsWarehouse'), hdr2); cell('D2', t('product.xlsTotal'), hdr2);
                    cell('E2', t('product.xlsPrice'), hdr2); cell('F2', t('product.xlsCurrency'), hdr2); cell('G2', t('product.xlsAmount'), hdr2);
                    cell('H2', t('product.xlsPrice'), hdr2); cell('I2', t('product.xlsCurrency'), hdr2); cell('J2', t('product.xlsAmount'), hdr2);
                    cell('K2', t('product.xlsPrice'), hdr2); cell('L2', t('product.xlsCurrency'), hdr2); cell('M2', t('product.xlsAmount'), hdr2);
                    cell('N2', t('product.unit'), hdr2); cell('O2', t('product.category'), hdr2);
                    cell('P2', t('product.xlsBarcodes'), hdr2);
                    cell('Q2', 'SKU', hdr2); cell('R2', t('product.brandLabel'), hdr2);
                    cell('S2', t('product.xlsMin'), hdr2); cell('T2', t('common.status'), hdr2); cell('U2', 'ID', hdr2);

                    // Merges for row 1 group headers
                    ws['!merges'] = [
                      { s: { r: 0, c: 4 }, e: { r: 0, c: 6 } },   // E1:G1 Chakana
                      { s: { r: 0, c: 7 }, e: { r: 0, c: 9 } },   // H1:J1 Ulgurji
                      { s: { r: 0, c: 10 }, e: { r: 0, c: 12 } }, // K1:M1 Tan narxi
                    ];

                    // Data rows starting at row 3
                    const cols = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U'];
                    // P.12: dorixonada 2+ partiyali dori — har partiya alohida qator; keyingi qatorlarda faqat nomi
                    // (importda bir xil nomli qatorlar bitta doriga birlashadi) va partiya ustunlari
                    const lines = [];
                    allProducts.forEach((p, i) => (pharmacyOn ? pharmaExportLines(p) : [{ b: null, lotOnly: false }])
                      .forEach(l => lines.push({ p, i, ...l })));
                    lines.forEach(({ p, i, lotOnly }, k) => {
                      const r = k + 3;
                      const qty = Number(p.stock_quantity || 0);
                      const saleP = Number(p.sale_price || 0);
                      const whoP = Number(p.wholesale_price || 0);
                      const costP = Number(p.cost_price || 0);
                      const status = p.status === 'active' ? t('product.active') : p.status === 'inactive' ? t('product.inactive') : t('product.archived');
                      const rowBg = i % 2 === 0 ? { fill: { fgColor: { rgb: 'FAFBFF' } } } : {};
                      // Combine primary + extra barcodes into one cell
                      const ebRaw = p.extra_barcodes;
                      const ebArr = Array.isArray(ebRaw) ? ebRaw : (typeof ebRaw === 'string' && ebRaw ? (() => { try { return JSON.parse(ebRaw); } catch { return ebRaw.split(','); } })() : []);
                      const allBarcodes = [p.barcode, ...ebArr].filter(Boolean).join(', ');
                      const vals = lotOnly ? cols.map((_, j) => (j === 1 ? p.name : '')) : [
                        i + 1, p.name,
                        qty, qty,
                        saleP, "UZS", saleP * qty,
                        whoP, "UZS", whoP * qty,
                        costP, "UZS", costP * qty,
                        // P.14: kategoriyasiz tovarda bo'sh (catName JSX qaytaradi — Excel'da "[object Object]" bo'lardi)
                        p.unit, categories.find(c => Number(c.id) === Number(p.category_id))?.name || '',
                        allBarcodes,
                        p.sku || '', p.brand || '—',
                        Number(p.min_stock || 0), status, p.id,
                      ];
                      vals.forEach((v, j) => {
                        const isNum = typeof v === 'number';
                        ws[`${cols[j]}${r}`] = { v, t: isNum ? 'n' : 's', s: { ...rowBg, ...(isNum ? numCell : j === 0 || j === 20 ? ctrCell : {}) } };
                      });
                    });

                    // P.6/P.8: dorixonada oxiriga MXIK, qadoq, seriya va sanalar (V..AD), sarlavhalar import shablonidagidek
                    // P.12: AE — partiya ombori (2+ partiyali dori qatorlarida); P.14: AF..AO — dori kartochkasi
                    let lastCol = 'U';
                    if (pharmacyOn) {
                      const pCols = ['V', 'W', 'X', 'Y', 'Z', 'AA', 'AB', 'AC', 'AD', 'AE',
                        'AF', 'AG', 'AH', 'AI', 'AJ', 'AK', 'AL', 'AM', 'AN', 'AO'];
                      const formLabel = (k) => (DOSAGE_FORMS.find(([key]) => key === k) || [k, k])[1];
                      PHARMA_EXPORT_HEADERS.forEach((h, j) => { cell(`${pCols[j]}1`, h, hdr1); cell(`${pCols[j]}2`, h, hdr2); });
                      lines.forEach(({ p, i, b, lotOnly }, k) => {
                        const rowBg = i % 2 === 0 ? { fill: { fgColor: { rgb: 'FAFBFF' } } } : {};
                        pharmaExportRow(p, formLabel, b, lotOnly).forEach((v, j) => {
                          const isNum = typeof v === 'number';
                          // MXIK — matn (Excel 17 xonali kodni buzmasin)
                          ws[`${pCols[j]}${k + 3}`] = { v, t: isNum ? 'n' : 's', s: { ...rowBg, ...(isNum ? numCell : {}) } };
                        });
                      });
                      lastCol = 'AO';
                    }

                    // Set sheet range
                    ws['!ref'] = `A1:${lastCol}${lines.length + 2}`;

                    // Column widths
                    ws['!cols'] = [
                      { wch: 4 }, { wch: 28 }, { wch: 8 }, { wch: 8 },
                      { wch: 10 }, { wch: 7 }, { wch: 12 },
                      { wch: 10 }, { wch: 7 }, { wch: 12 },
                      { wch: 10 }, { wch: 7 }, { wch: 12 },
                      { wch: 7 }, { wch: 14 }, { wch: 36 }, { wch: 12 }, { wch: 12 }, { wch: 8 }, { wch: 8 }, { wch: 5 },
                      ...(pharmacyOn ? [{ wch: 20 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 14 },
                      { wch: 22 }, { wch: 12 }, { wch: 18 }, { wch: 10 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 10 }, { wch: 12 }, { wch: 12 }] : []),
                    ];
                    // Freeze top 2 rows
                    ws['!freeze'] = { xSplit: 2, ySplit: 2, topLeftCell: 'C3', activeCell: 'C3', sqref: 'C3' };

                    XLSX.utils.book_append_sheet(wb, ws, 'Mahsulotlar');
                    saveAs(new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx', cellStyles: true })]), `mahsulotlar_${new Date().toISOString().slice(0, 10)}.xlsx`);
                  }}
                  className="leading-none cursor-pointer inline-flex items-center gap-1 sm:gap-2 px-2 xl:px-4 py-1 xl:py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[12px] xl:text-[15px] font-semibold rounded-md xl:rounded-lg transition-colors border border-emerald-200"
                >
                  <svg className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  {t('product.excelExport')}
                </button>

                {restOn && (
                  <button type="button" onClick={() => setActiveTab('menu')}
                    className="cursor-pointer leading-none inline-flex items-center gap-1 sm:gap-2 px-2 xl:px-4 py-1 xl:py-2 bg-white hover:bg-slate-50 text-slate-700 text-[12px] xl:text-[15px] font-semibold rounded-md xl:rounded-lg transition-colors border border-slate-200">
                    {tf('restProd.techCards', 'Tex kartalar')}
                  </button>
                )}
                {!restOn && <button
                  onClick={() => setScaleModalOpen(true)}
                  className="cursor-pointer leading-none inline-flex items-center gap-1 sm:gap-2 px-2 xl:px-4 py-1 xl:py-2 bg-orange-600 hover:bg-orange-500 text-white text-[12px] xl:text-[15px] font-semibold rounded-md xl:rounded-lg transition-colors border border-orange-200"
                >
                  <Binary className='w-5 h-5' /> {t('product.scaleFileTitle')}
                </button>}

                {/* Shtrix-kodlar limiti ko'rsatkichi */}
                {barcodeLimit && barcodeLimit.limit && (
                  <div
                    title={`Shtrix-kodlar limiti: ${barcodeLimit.used} / ${barcodeLimit.limit}`}
                    className={`inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1 xl:py-2 rounded-md xl:rounded-lg border text-[11px] xl:text-[13px] font-semibold transition-colors ${barcodeLimit.is_exceeded
                        ? 'bg-red-50 border-red-300 text-red-700'
                        : barcodeLimit.is_warning
                          ? 'bg-amber-50 border-amber-300 text-amber-800'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                  >
                    <Binary className={`w-3.5 h-3.5 xl:w-4 xl:h-4 ${barcodeLimit.is_exceeded ? 'text-red-600' : barcodeLimit.is_warning ? 'text-amber-600' : 'text-slate-500'
                      }`} />
                    <span>
                      {barcodeLimit.is_exceeded ? '🚫 Limit:' : barcodeLimit.is_warning ? '⚠️ Shtrix-kod:' : 'Shtrix-kod:'}{' '}
                      <span className="font-bold">{barcodeLimit.used}</span> / {barcodeLimit.limit}
                      {barcodeLimit.percent != null && (
                        <span className="text-[10px] xl:text-[11px] text-slate-400 font-normal ml-0.5">({barcodeLimit.percent}%)</span>
                      )}
                    </span>
                  </div>
                )}

                <div className="flex items-center gap-1.5 px-2 xl:px-3 py-1 xl:py-2 bg-slate-50 border border-slate-200 rounded-md xl:rounded-lg">
                  {Object.entries(MXIK_STATUS_META).map(([key, meta]) => (
                    <span key={key} className={`w-2.5 h-2.5 rounded-full ${meta.color} cursor-help`} title={meta.label} />
                  ))}
                  <span className="text-[11px] xl:text-[13px] font-semibold text-slate-500 ml-0.5">MXIK</span>
                </div>
                <button
                  onClick={syncMxikCodes}
                  disabled={mxikSyncing}
                  className="cursor-pointer leading-none inline-flex items-center gap-1 sm:gap-2 px-2 xl:px-4 py-1 xl:py-2 bg-violet-600 hover:bg-violet-500 disabled:opacity-60 disabled:cursor-not-allowed text-white text-[12px] xl:text-[15px] font-semibold rounded-md xl:rounded-lg transition-colors border border-violet-200"
                >
                  <svg className={`w-4 h-4 xl:w-5 xl:h-5 ${mxikSyncing ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                  {mxikSyncing
                    ? (syncProgress.total > 0
                        ? `Sinxronlanmoqda: ${syncProgress.current}/${syncProgress.total} (${syncProgress.percent}%)`
                        : t('product.syncing'))
                    : t('product.syncMxikCodes')}
                </button>
              </>
            )}
          </div>

          {/* MXIK sinxronizatsiya modal oynasi / progress bar */}
          {mxikSyncing && (
            <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
              <div className="bg-white rounded-2xl p-6 sm:p-8 max-w-md w-full shadow-2xl border border-slate-100 text-center animate-in fade-in zoom-in-95 duration-200">
                <div className="w-12 h-12 mx-auto mb-4 border-4 border-violet-600 border-t-transparent rounded-full animate-spin" />
                <h3 className="text-lg font-bold text-slate-800 mb-1">MXIK va O'lchov kodlarini sinxronlash</h3>
                <p className="text-sm text-slate-500 mb-4">
                  {syncProgress.total > 0
                    ? `${syncProgress.current} / ${syncProgress.total} ta mahsulot yakunlandi (${syncProgress.percent}%)`
                    : "Mahsulotlar ro'yxati tayyorlanmoqda..."}
                </p>
                <div className="w-full bg-slate-100 rounded-full h-3 p-0.5 overflow-hidden mb-3">
                  <div
                    className="bg-gradient-to-r from-violet-600 to-indigo-600 h-full rounded-full transition-all duration-300"
                    style={{ width: `${Math.max(5, syncProgress.percent)}%` }}
                  />
                </div>
                <div className="flex justify-between items-center text-xs text-slate-500 font-medium px-1">
                  <span>Faol: <b className="text-emerald-600 font-bold">{syncProgress.active}</b></span>
                  <span>Markirovkasiz: <b className="text-slate-600 font-bold">{syncProgress.disabled}</b></span>
                  <span className="font-bold text-violet-600">{syncProgress.percent}%</span>
                </div>
                <p className="text-xs text-slate-400 mt-4">
                  Iltimos kuting, xavfsiz bo'laklarda sinxronlanmoqda...
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center">
            <div className="flex bg-slate-100 rounded-xl p-1 gap-1">
              {(restOn ? [['products', t('product.title')], ['menu', tf('nav.restaurantMenu', 'Menyu va tex kartalar')], ['categories', t('product.categories')]]
                : [['products', t('product.title')], ['categories', t('product.categories')], ['binloc', t('product.locations')], ['marketplace', 'Agentlar tovarlari']]).map(([key, label]) => (
                <button key={key} onClick={() => setActiveTab(key)}
                  className={`px-2 md:px-4 leadingno cursor-pointer xl:py-1.5 py-1 rounded-lg text-[13px] xl:text-[15px] font-medium transition-all ${activeTab === key ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div
        onClick={(e) => {
          const main = e.currentTarget.closest('main');
          if (main) main.scrollTo({ top: main.scrollHeight, behavior: 'smooth' });
        }}
        className='fixed bottom-5 group -right-12 flex justify-left items-center z-30 hover:-right-5 transition-all w-18 h-11 text-white'
      >
        <div className='flex bg-blue-600 items-center pl-0 group-hover:pl-2.5 transition-all w-11 h-11 rounded-lg shadow-md cursor-pointer'>
          <ChevronDown className='size-6 rotate-90 group-hover:rotate-0 transition-all' />
        </div>
      </div>

      {/* ── RESTORAN MENYUSI: taomlar, tex kartalar, qo'shimchalar, sexlar ── */}
      {activeTab === 'menu' && restOn && (
        <Suspense fallback={<div className="py-10 text-center text-slate-400 text-sm">...</div>}>
          <RestaurantMenu embedded />
        </Suspense>
      )}

      {/* ── PRODUCTS TAB ─────────────────────────────── */}
      {activeTab === 'products' && (
        <>
          <div className="flex flex-wrap items-center gap-1 xl:gap-2 w-full">
            {/* 1. QIDIRUV INPUTI */}

            <div className="flex items-center gap-1.5 xl:gap-2 px-2 py-1 w-max min-w-full sm:min-w-[300px] lg:min-w-[560px] flex-1 xl:py-2.5 border border-slate-200 rounded-lg shadow-xs">
              <Search className="size-5 shrink-0 text-slate-400 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder={t('product.searchPlaceholder')}
                className="w-full pr-2 text-[14px] xl:text-[16px] text-slate-900 outline-none focus:border-blue-500 transition-colors"
              />
            </div>

            {restOn && (
              <select value={filterKind} onChange={e => { setFilterKind(e.target.value); setPage(1); }}
                className="w-full sm:w-auto min-w-[170px] px-2 py-1 xl:px-3 xl:py-2.5 rounded-lg border border-slate-200 text-[14px] xl:text-[16px] bg-white text-slate-900 outline-none focus:border-blue-500 shadow-xs">
                <option value="">{tf('restProd.allKinds', 'Barcha turlar')}</option>
                {REST_KINDS.map(k => <option key={k} value={k}>{tf(`restProd.kind_${k}`, k)}</option>)}
              </select>
            )}

            {/* 2. KATEGORIYALAR LISTBOX */}
            <div className="w-full sm:w-auto min-w-[180px] flex-1 sm:flex-none">
              <Listbox value={filterCat} onChange={(val) => setFilterCat(val)}>
                <div className="relative">
                  <ListboxButton className="w-full cursor-pointer flex items-center px-2 py-1 xl:px-3 xl:py-2.5 justify-between rounded-lg border border-slate-200 text-[14px] xl:text-[16px] bg-white text-slate-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors shadow-xs text-left">
                    <span className="flex mr-0.5 sm:mr-2 items-center gap-2 sm:gap-3">
                      <Layers className="size-4 xl:size-5 shrink-0 text-slate-400" />
                      <span className="block truncate">
                        {categories.find(c => String(c.id) === String(filterCat))?.name || t('product.allCategories')}
                      </span>
                    </span>
                    <ChevronsUpDown aria-hidden="true" className="shrink-0 size-4 xl:size-5 text-gray-400" />
                  </ListboxButton>
                  <ListboxOptions transition className="absolute z-30 mt-1 max-h-56 w-full overflow-auto rounded-md outline-0 bg-white text-base border border-slate-200 transition duration-100 ease-in data-[closed]:opacity-0 sm:text-sm shadow-lg">
                    <ListboxOption value="" className="group relative py-1.5 xl:py-2.5 pr-7 xl:pr-9 pl-2 xl:pl-3 select-none cursor-pointer text-slate-800 data-[focus]:bg-blue-600 data-[focus]:text-white outline-hidden">
                      <div className="flex items-center gap-2 xl:gap-3">
                        <CircleCheck className="size-4 xl:size-5 shrink-0 text-gray-400 group-data-[focus]:text-white" />
                        <span className="block truncate font-normal group-data-[selected]:font-semibold">{t('product.allCategories')}</span>
                      </div>
                      <span className="absolute inset-y-0 right-0 flex items-center pr-2 text-blue-600 group-not-data-[selected]:hidden group-data-[focus]:text-white">
                        <CheckIcon aria-hidden="true" className="size-4 xl:size-5" />
                      </span>
                    </ListboxOption>
                    {categories.filter(c => !c.is_deleted).map((c) => (
                      <ListboxOption key={c.id} value={c.id} className="group relative py-1.5 xl:py-2.5 pr-7 xl:pr-9 pl-2 xl:pl-3 select-none cursor-pointer text-slate-800 data-[focus]:bg-blue-600 data-[focus]:text-white outline-hidden">
                        <div className="flex items-center gap-2 xl:gap-3">
                          <CircleCheck className="size-4 xl:size-5 shrink-0 text-gray-400 group-data-[focus]:text-white" />
                          <span className="block truncate font-normal group-data-[selected]:font-semibold">{c.name}</span>
                        </div>
                        <span className="absolute inset-y-0 right-0 flex items-center pr-2 text-blue-600 group-not-data-[selected]:hidden group-data-[focus]:text-white">
                          <CheckIcon aria-hidden="true" className="size-4 xl:size-5" />
                        </span>
                      </ListboxOption>
                    ))}
                  </ListboxOptions>
                </div>
              </Listbox>
            </div>

            {/* 3. STATUS LISTBOX */}
            <div className="w-full sm:w-auto min-w-[160px] flex-1 sm:flex-none">
              <Listbox value={filterStatus} onChange={(val) => setFilterStatus(val)}>
                <div className="relative">
                  <ListboxButton className="w-full cursor-pointer flex items-center px-2 py-1 xl:px-3 xl:py-2.5 justify-between rounded-lg border border-slate-200 text-[14px] xl:text-[16px] bg-white text-slate-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors shadow-xs text-left">
                    <span className="flex mr-0.5 sm:mr-2 items-center gap-2 sm:gap-3">
                      <Flame className="size-4 xl:size-5 shrink-0 text-slate-400" />
                      <span className="block truncate">
                        {filterStatus === 'active' ? (t('admin.dict.active') || 'Faol') :
                          filterStatus === 'inactive' ? (t('admin.dict.inactive') || 'Nofaol') :
                            filterStatus === 'archived' ? t('product.archived') : t('product.allStatus')}
                      </span>
                    </span>
                    <ChevronsUpDown aria-hidden="true" className="size-4 xl:size-5 text-gray-400" />
                  </ListboxButton>
                  <ListboxOptions transition className="absolute z-30 mt-1 max-h-56 w-full overflow-auto rounded-md outline-0 bg-white text-base border border-slate-200 transition duration-100 ease-in data-[closed]:opacity-0 sm:text-sm shadow-lg">
                    {[
                      { value: "", label: t('product.allStatus') },
                      { value: "active", label: t('admin.dict.active') || 'Faol' },
                      { value: "inactive", label: t('admin.dict.inactive') || 'Nofaol' },
                      { value: "archived", label: t('product.archived') }
                    ].map((item) => (
                      <ListboxOption key={item.value} value={item.value} className="group relative py-1.5 xl:py-2.5 pr-7 xl:pr-9 pl-2 xl:pl-3 select-none cursor-pointer text-slate-800 data-[focus]:bg-blue-600 data-[focus]:text-white outline-hidden">
                        <div className="flex items-center gap-2">
                          <CircleCheck className="size-4 xl:size-5 shrink-0 text-gray-400 group-data-[focus]:text-white" />
                          <span className="block truncate font-normal group-data-[selected]:font-semibold">{item.label}</span>
                        </div>
                        <span className="absolute inset-y-0 right-0 flex items-center pr-2 text-blue-600 group-not-data-[selected]:hidden group-data-[focus]:text-white">
                          <CheckIcon aria-hidden="true" className="size-4 xl:size-5" />
                        </span>
                      </ListboxOption>
                    ))}
                  </ListboxOptions>
                </div>
              </Listbox>
            </div>

            {/* 3.5 FILIAL (T2.3): ombor ro'yxati va qoldiq shu filial doirasida */}
            {branchList.length > 1 && (
              <div className="w-full sm:w-auto min-w-[160px] flex-1 sm:flex-none">
                <BranchSelect
                  value={filterBranch}
                  onChange={(v) => {
                    setFilterBranch(v);
                    // tanlangan ombor yangi filialga tegishli bo'lmasa tozalanadi
                    const wh = warehouses.find(w => String(w.id) === String(filterWarehouse));
                    if (v && wh && String(wh.branch_id) !== String(v)) setFilterWarehouse('');
                  }}
                  branches={branchList}
                  className="w-full px-2 py-1 xl:px-3 xl:py-2.5 rounded-lg border border-slate-200 text-[14px] xl:text-[16px] bg-white text-slate-900 outline-none focus:ring-1 focus:ring-blue-500 shadow-xs"
                />
              </div>
            )}

            {/* 4. OMBORLAR (WAREHOUSES) LISTBOX */}
            {warehouses.length > 0 && (
              <div className="w-full sm:w-auto min-w-[180px] flex-1 sm:flex-none">
                <Listbox value={filterWarehouse} onChange={(val) => setFilterWarehouse(val)}>
                  <div className="relative">
                    <ListboxButton className={`w-full cursor-pointer flex items-center px-2 py-1 xl:px-3 xl:py-2.5 justify-between rounded-lg border text-[14px] xl:text-[16px] bg-white outline-none focus:ring-1 focus:ring-blue-500 transition-colors shadow-xs text-left ${filterWarehouse ? 'border-blue-400 text-blue-700 font-semibold bg-blue-50/10' : 'border-slate-200 text-slate-900'
                      }`}>
                      <span className="flex mr-0.5 sm:mr-2 items-center gap-2 sm:gap-3">
                        <Warehouse className={`size-4 xl:size-5 shrink-0 ${filterWarehouse ? 'text-blue-500' : 'text-slate-400'}`} />
                        <span className="block truncate">
                          {warehouses.find(w => String(w.id) === String(filterWarehouse))?.name || t('common.allWarehouses')}
                        </span>
                      </span>
                      <ChevronsUpDown aria-hidden="true" className="size-4 xl:size-5 text-gray-400" />
                    </ListboxButton>
                    <ListboxOptions transition className="absolute z-30 mt-1 max-h-56 w-full overflow-auto rounded-md outline-0 bg-white text-base border border-slate-200 transition duration-100 ease-in data-[closed]:opacity-0 sm:text-sm shadow-lg">
                      <ListboxOption value="" className="group relative py-1.5 xl:py-2.5 pr-7 xl:pr-9 pl-2 xl:pl-3 select-none cursor-pointer text-slate-800 data-[focus]:bg-blue-600 data-[focus]:text-white outline-hidden">
                        <div className="flex items-center gap-2">
                          <CircleCheck className="size-4 xl:size-5 shrink-0 text-gray-400 group-data-[focus]:text-white" />
                          <span className="block truncate font-normal group-data-[selected]:font-semibold">{t('common.allWarehouses')}</span>
                        </div>
                        <span className="absolute inset-y-0 right-0 flex items-center pr-2 text-blue-600 group-not-data-[selected]:hidden group-data-[focus]:text-white">
                          <CheckIcon aria-hidden="true" className="size-4 xl:size-5" />
                        </span>
                      </ListboxOption>
                      {warehouses.filter(w => !filterBranch || String(w.branch_id) === String(filterBranch)).map((w) => (
                        <ListboxOption key={w.id} value={w.id} className="group relative py-1.5 xl:py-2.5 pr-7 xl:pr-9 pl-2 xl:pl-3 select-none cursor-pointer text-slate-800 data-[focus]:bg-blue-600 data-[focus]:text-white outline-hidden">
                          <div className="flex items-center gap-2">
                            <CircleCheck className="size-4 xl:size-5 shrink-0 text-gray-400 group-data-[focus]:text-white" />
                            <span className="block truncate font-normal group-data-[selected]:font-semibold">{w.name}</span>
                          </div>
                          <span className="absolute inset-y-0 right-0 flex items-center pr-2 text-blue-600 group-not-data-[selected]:hidden group-data-[focus]:text-white">
                            <CheckIcon aria-hidden="true" className="size-4 xl:size-5" />
                          </span>
                        </ListboxOption>
                      ))}
                    </ListboxOptions>
                  </div>
                </Listbox>
              </div>
            )}

            <div className="w-full sm:w-auto min-w-[160px] flex-1 sm:flex-none">
              <Listbox value={filterMeasure} onChange={(val) => setFilterMeasure(val)}>
                <div className="relative">
                  <ListboxButton className="w-full cursor-pointer flex items-center px-2 py-1 xl:px-3 xl:py-2.5 justify-between rounded-lg border border-slate-200 text-[14px] xl:text-[16px] bg-white text-slate-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors shadow-xs text-left">
                    <span className="flex mr-0.5 sm:mr-2 items-center gap-2 sm:gap-3">
                      <PencilRuler className="size-4 xl:size-5 shrink-0 text-slate-400" />
                      <span className="block truncate">
                        {filterMeasure === 'dona' ? t('product.unitDona') :
                          filterMeasure === 'kg' ? t('product.unitKg') :
                            filterMeasure === 'litr' ? t('product.unitLitr') :
                              filterMeasure === 'metr' ? t('product.unitMetr') : t('product.allUnits')}
                      </span>
                    </span>
                    <ChevronsUpDown aria-hidden="true" className="size-4 xl:size-5 text-gray-400" />
                  </ListboxButton>
                  <ListboxOptions transition className="absolute z-30 mt-1 max-h-56 w-full overflow-auto rounded-md outline-0 bg-white text-base border border-slate-200 transition duration-100 ease-in data-[closed]:opacity-0 sm:text-sm shadow-lg">
                    {[
                      { value: "", label: t('product.allUnits') },
                      { value: "dona", label: t('product.unitDona') },
                      { value: "kg", label: t('product.unitKg') },
                      { value: "litr", label: t('product.unitLitr') },
                      { value: "metr", label: t('product.unitMetr') }
                    ].map((item) => (
                      <ListboxOption key={item.value} value={item.value} className="group relative py-1.5 xl:py-2.5 pr-7 xl:pr-9 pl-2 xl:pl-3 select-none cursor-pointer text-slate-800 data-[focus]:bg-blue-600 data-[focus]:text-white outline-hidden">
                        <div className="flex items-center gap-2">
                          <CircleCheck className="size-4 xl:size-5 shrink-0 text-gray-400 group-data-[focus]:text-white" />
                          <span className="block truncate font-normal group-data-[selected]:font-semibold">{item.label}</span>
                        </div>
                        <span className="absolute inset-y-0 right-0 flex items-center pr-2 text-blue-600 group-not-data-[selected]:hidden group-data-[focus]:text-white">
                          <CheckIcon aria-hidden="true" className="size-4 xl:size-5" />
                        </span>
                      </ListboxOption>
                    ))}
                  </ListboxOptions>
                </div>
              </Listbox>
            </div>

            <div className="w-full sm:w-auto min-w-[160px] flex-1 sm:flex-none">
              <Listbox value={filterStock} onChange={(val) => setFilterStock(val)}>
                <div className="relative">
                  <ListboxButton className="w-full cursor-pointer flex items-center px-2 py-1 xl:px-3 xl:py-2.5 justify-between rounded-lg border border-slate-200 text-[14px] xl:text-[16px] bg-white text-slate-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors shadow-xs text-left">
                    <span className="flex mr-0.5 sm:mr-2 items-center gap-2 sm:gap-3">
                      <Box className="size-4 xl:size-5 shrink-0 text-slate-400" />
                      <span className="block truncate">
                        {filterStock === 'qolmagan' ? t('product.stockOut') :
                          filterStock === 'kam-qolgan' ? t('product.stockLow') :
                            filterStock === 'minusda' ? t('product.stockNegative') : t('product.stockInWarehouse')}
                      </span>
                    </span>
                    <ChevronsUpDown aria-hidden="true" className="size-4 xl:size-5 text-gray-400" />
                  </ListboxButton>
                  <ListboxOptions transition className="absolute z-30 mt-1 max-h-56 w-full overflow-auto rounded-md outline-0 bg-white text-base border border-slate-200 transition duration-100 ease-in data-[closed]:opacity-0 sm:text-sm shadow-lg">
                    {[
                      { value: "", label: t('product.stockInWarehouse') },
                      { value: "qolmagan", label: t('product.stockOut') },
                      { value: "kam-qolgan", label: t('product.stockLow') },
                      { value: "minusda", label: t('product.stockNegative') },
                    ].map((item) => (
                      <ListboxOption key={item.value} value={item.value} className="group relative py-1.5 xl:py-2.5 pr-7 xl:pr-9 pl-2 xl:pl-3 select-none cursor-pointer text-slate-800 data-[focus]:bg-blue-600 data-[focus]:text-white outline-hidden">
                        <div className="flex items-center gap-2">
                          <CircleCheck className="size-4 xl:size-5 shrink-0 text-gray-400 group-data-[focus]:text-white" />
                          <span className="block truncate font-normal group-data-[selected]:font-semibold">{item.label}</span>
                        </div>
                        <span className="absolute inset-y-0 right-0 flex items-center pr-2 text-blue-600 group-not-data-[selected]:hidden group-data-[focus]:text-white">
                          <CheckIcon aria-hidden="true" className="size-4 xl:size-5" />
                        </span>
                      </ListboxOption>
                    ))}
                  </ListboxOptions>
                </div>
              </Listbox>
            </div>

            {/* D2.2: dori filtrlari (faqat dorixona rejimida) */}
            {pharmacyOn && (
              <>
                <div className="w-full sm:w-auto min-w-[220px] flex-1 sm:flex-none">
                  <SubstancePicker allowCreate={false} tf={tf}
                    value={filterSubstance ? [filterSubstance] : []}
                    onChange={(list) => setFilterSubstance(list.length ? list[list.length - 1] : null)} />
                </div>
                <div className="w-full sm:w-auto min-w-[160px] flex-1 sm:flex-none">
                  <input className="w-full px-3 py-2 xl:py-2.5 rounded-lg border border-slate-200 text-[14px] xl:text-[16px] bg-white text-slate-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 shadow-xs"
                    value={manufacturerInput} onChange={e => setManufacturerInput(e.target.value)}
                    placeholder={tf('pharmaProduct.filterManufacturer', 'Ishlab chiqaruvchi')} />
                </div>
                <div className="w-full sm:w-auto min-w-[140px] flex-1 sm:flex-none">
                  <select className="w-full px-3 py-2 xl:py-2.5 rounded-lg border border-slate-200 text-[14px] xl:text-[16px] bg-white text-slate-900 outline-none focus:border-blue-500 shadow-xs"
                    value={filterRx} onChange={e => setFilterRx(e.target.value)}>
                    <option value="">{tf('pharmaProduct.filterRxAll', 'Retsept: hammasi')}</option>
                    <option value="true">{tf('pharmaProduct.filterRxYes', 'Retseptli')}</option>
                    <option value="false">{tf('pharmaProduct.filterRxNo', 'Retseptsiz')}</option>
                  </select>
                </div>
                <div className="w-full sm:w-auto min-w-[160px] flex-1 sm:flex-none">
                  <select className="w-full px-3 py-2 xl:py-2.5 rounded-lg border border-slate-200 text-[14px] xl:text-[16px] bg-white text-slate-900 outline-none focus:border-blue-500 shadow-xs"
                    value={filterControl} onChange={e => setFilterControl(e.target.value)}>
                    <option value="">{tf('pharmaProduct.filterControlAll', 'Nazorat: hammasi')}</option>
                    {CONTROL_CLASSES.filter(([k]) => k !== 'none').map(([k, label]) => (
                      <option key={k} value={k}>{tf(`pharmaProduct.control.${k}`, label)}</option>
                    ))}
                  </select>
                </div>
              </>
            )}

            {/* ── Birlashgan Saralash ── */}
            <div className="w-full sm:w-auto min-w-[200px] flex-1 sm:flex-none">
              <Listbox
                value={sortBy ? `${sortBy}|${sortOrder}` : ''}
                onChange={(val) => {
                  if (!val) {
                    setSortBy('');
                    setSortOrder('');
                  } else {
                    const [b, o] = val.split('|');
                    setSortBy(b);
                    setSortOrder(o);
                  }
                  setPage(1);
                }}
              >
                <div className="relative">
                  <ListboxButton className="w-full cursor-pointer flex items-center px-2 py-1 xl:px-3 xl:py-2.5 justify-between rounded-lg border border-slate-200 text-[14px] xl:text-[16px] bg-white text-slate-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors shadow-xs text-left">
                    <span className="flex mr-0.5 sm:mr-2 items-center gap-2 sm:gap-3">
                      <BarChart3 className={`size-4 xl:size-5 shrink-0 ${sortBy ? 'text-blue-600' : 'text-slate-400'}`} />
                      <span className="block truncate">
                        {(() => {
                          if (!sortBy) return t('product.sortLabel');
                          const labels = {
                            'sale_price|asc': `${t('product.retailShortLabel')} ↑`,
                            'sale_price|desc': `${t('product.retailShortLabel')} ↓`,
                            'wholesale_price|asc': `${t('product.wholesaleShortLabel')} ↑`,
                            'wholesale_price|desc': `${t('product.wholesaleShortLabel')} ↓`,
                            'cost_price|asc': `${t('product.xlsPrice')} ↑`,
                            'cost_price|desc': `${t('product.xlsPrice')} ↓`,
                            'profit|asc': `${t('product.profitLabel')} ↑`,
                            'profit|desc': `${t('product.profitLabel')} ↓`,
                          };
                          return labels[`${sortBy}|${sortOrder}`] || t('product.sortLabel');
                        })()}
                      </span>
                    </span>
                    <ChevronsUpDown aria-hidden="true" className="size-4 xl:size-5 text-gray-400" />
                  </ListboxButton>
                  <ListboxOptions transition className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-md outline-0 bg-white text-base border border-slate-200 transition duration-100 ease-in data-[closed]:opacity-0 sm:text-sm shadow-xl">
                    {[
                      { value: '', label: t('product.sortLabel'), icon: <Layers className="size-4" /> },
                      { value: 'sale_price|asc', label: `${t('product.retailPriceLabel')} ↑` },
                      { value: 'sale_price|desc', label: `${t('product.retailPriceLabel')} ↓` },
                      { value: 'wholesale_price|asc', label: `${t('product.wholesalePriceLabel')} ↑` },
                      { value: 'wholesale_price|desc', label: `${t('product.wholesalePriceLabel')} ↓` },
                      { value: 'cost_price|asc', label: `${t('product.costPriceLabel')} ↑` },
                      { value: 'cost_price|desc', label: `${t('product.costPriceLabel')} ↓` },
                      { value: 'profit|asc', label: `${t('product.profitMarginLabel')} ↑` },
                      { value: 'profit|desc', label: `${t('product.profitMarginLabel')} ↓` },
                    ].map((item) => (
                      <ListboxOption key={item.value} value={item.value} className="group relative py-2 pr-7 xl:pr-9 pl-2 xl:pl-3 select-none cursor-pointer text-slate-800 data-[focus]:bg-blue-600 data-[focus]:text-white outline-hidden border-b border-slate-50 last:border-0">
                        <div className="flex items-center gap-2">
                          <span className="block truncate font-normal group-data-[selected]:font-semibold text-[13px] xl:text-[15px]">{item.label}</span>
                        </div>
                        <span className="absolute inset-y-0 right-0 flex items-center pr-2 text-blue-600 group-not-data-[selected]:hidden group-data-[focus]:text-white">
                          <CheckIcon aria-hidden="true" className="size-4" />
                        </span>
                      </ListboxOption>
                    ))}
                  </ListboxOptions>
                </div>
              </Listbox>
            </div>
          </div>


          {/* 6. DINAMIK PROGRESS YOKI OMMAVIY AMALLAR PANELI */}
          {deleteProgress === 'deleting' ? (
            <div className="flex items-center gap-2 xl:gap-3 px-4 py-2.5 bg-red-50 border border-red-200 rounded-lg min-w-[220px] shadow-xs">
              <div className="flex-1">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-semibold text-red-600">{t('product.deleting')}</span>
                  <span className="text-xs font-bold text-red-700">{deletePercent}%</span>
                </div>
                <div className="w-full bg-red-200 rounded-full h-2 overflow-hidden">
                  <div className="bg-red-500 h-2 rounded-full transition-all duration-200" style={{ width: `${deletePercent}%` }} />
                </div>
              </div>
            </div>
          ) : selectedIds.length > 0 && (
            <div className="relative w-full sm:w-auto">
              <button
                onClick={() => setMassActionsOpen(o => !o)}
                className="w-full sm:w-auto px-5 py-3 bg-blue-50 hover:bg-blue-100 text-blue-700 text-sm font-semibold rounded-lg transition-colors inline-flex items-center justify-between sm:justify-start gap-2 shrink-0 border border-blue-100 cursor-pointer"
              >
                <span>{t('product.massActions')} ({selectedIds.length})</span>
                <svg className={`w-4 h-4 transition-transform ${massActionsOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {massActionsOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMassActionsOpen(false)} />
                  <div className="absolute top-full mt-2 left-0 w-60 bg-white rounded-lg shadow-xl border border-slate-200/80 z-20 py-1.5 overflow-hidden animate-in fade-in slide-in-from-top-1 duration-100">
                    <button
                      onClick={() => {
                        const selProds = products.filter(p => selectedIds.includes(p.id));
                        if (selProds.some(p => p.product_type === 'sell')) {
                          toast.error(t('product.bulkEditComponentError'));
                          return;
                        }
                        setMassActionsOpen(false); setBulkStockModal(true);
                      }}
                      className="w-full text-left px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 hover:text-blue-600 transition-colors flex items-center gap-2.5 cursor-pointer"
                    >
                      <svg className="w-4 h-4 text-blue-500" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
                      {t('product.editStock')}
                    </button>
                    <button
                      onClick={openBulkBarcodePrint}
                      disabled={printLoading}
                      className="w-full text-left px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 hover:text-blue-600 transition-colors flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
                    >
                      <svg className="w-4 h-4 text-blue-500" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M4 6v12M7 6v12M10 6v12M14 6v12M17 6v12M20 6v12" /></svg>
                      {t('product.printBarcodes')}
                    </button>
                    <div className="border-t border-slate-100 my-1" />
                    <button
                      onClick={() => { setMassActionsOpen(false); handleBulkDelete(); }}
                      className="w-full text-left px-4 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50 transition-colors flex items-center gap-2.5 cursor-pointer"
                    >
                      <svg className="w-4 h-4 text-red-500" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                      {t('common.delete')}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Products Table */}
          <div className="bg-white rounded-2xl shadow-sm border border-slate-100 flex flex-col overflow-hidden">
            {loading ? (
              <div className="flex justify-center py-20">
                <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
              </div>
            ) : (
              <div className="flex flex-col h-full">
                <div className="overflow-x-auto scrollbar-thin scrollbar-thumb-slate-200">
                  <table className={`w-full table-fixed ${pharmacyOn ? 'min-w-[1450px]' : 'min-w-[1100px]'}`}>
                    <colgroup>
                      <col style={{ width: '44px' }} />
                      <col style={{ width: '46px' }} />
                      <col style={{ width: '52px' }} />
                      <col style={{ width: 'auto' }} />
                      {pharmacyOn && <col style={{ width: '150px' }} />}
                      {pharmacyOn && <col style={{ width: '140px' }} />}
                      <col style={{ width: '100px' }} />
                      <col style={{ width: '60px' }} />
                      <col style={{ width: '90px' }} />
                      <col style={{ width: '90px' }} />
                      <col style={{ width: '110px' }} />
                      <col style={{ width: '110px' }} />
                      <col style={{ width: '70px' }} />
                      <col style={{ width: '44px' }} />
                    </colgroup>
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200">
                        <th className="px-3 py-3 w-10">
                          <input type="checkbox"
                            checked={totalRecords > 0 && selectedIds.length === totalRecords}
                            onChange={handleSelectAll}
                            className="w-3 h-3 xl:w-4 xl:h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
                          />
                        </th>
                        {(restOn
                          ? [t('product.thRowNum'), t('product.thImage'), t('product.thProduct'), tf('restProd.thKind', 'Turi'), t('product.category'), t('product.thUnit'), t('product.thCost'), tf('restProd.thPrice', 'Sotuv narxi'), t('product.stock'), t('common.status'), '']
                          : [t('product.thRowNum'), t('product.thImage'), t('product.thProduct'), ...(pharmacyOn ? [tf('pharmaProduct.colSubstance', 'Modda'), tf('pharmaProduct.colManufacturer', 'Ishlab chiqaruvchi')] : []), t('product.category'), t('product.thUnit'), t('product.thCost'), t('product.thWholesale'), t('product.thRetail'), t('product.stock'), t('common.status'), '']).map(h => (
                          <th key={h} className="py-3 text-left text-[10px] xl:text-[12px] font-bold text-slate-500 uppercase tracking-wider whitespace-nowrap overflow-hidden">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {products.map((p, idx) => {
                        const thumb = (Array.isArray(p.images) && p.images[0]) || p.image_url;
                        const rowNumber = (page - 1) * limit + (idx + 1);
                        return (
                          <tr key={p.id} className={`hover:bg-blue-50/30 transition-colors ${selectedIds.includes(p.id) ? 'bg-blue-50/50' : ''}`}>

                            <td className="px-3 py-3">
                              <input type="checkbox"
                                checked={selectedIds.includes(p.id)}
                                onChange={e => {
                                  if (e.target.checked) setSelectedIds(s => [...s, p.id]);
                                  else setSelectedIds(s => s.filter(id => id !== p.id));
                                }}
                                className="w-3 h-3 xl:w-4 xl:h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
                              />
                            </td>

                            <td className="text-left px-2 py-3 text-[12px] lg:text-[14px] text-slate-500 font-medium">{rowNumber}</td>

                            <td className="py-3">
                              {thumb ? (
                                <img src={thumb.startsWith('/static') ? BASE_URL + thumb : thumb}
                                  alt="" className="w-8 h-8 xl:w-10 xl:h-10 object-cover rounded-lg border border-slate-200 shadow-sm" />
                              ) : (
                                <div className="w-9 h-9 xl:w-10 xl:h-10 rounded-lg bg-linear-to-br from-slate-100 to-slate-200 flex items-center justify-center">
                                  <svg className="w-5 h-5 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01" />
                                  </svg>
                                </div>
                              )}
                            </td>
                            <td className="md:table-cell px-1 py-3 min-w-50">
                              <button onClick={() => openHistory(p)}
                                className="text-sm font-bold text-blue-600 hover:text-blue-800 hover:underline text-left w-full block">
                                <span className="truncate block min-w-50 text-[14px] lg:text-[16px]">{p.name}</span>
                                {p.product_type === 'sell' && p.conversion && (
                                  <span className="text-xs text-blue-400 font-medium block truncate no-underline">
                                    ({t('product.componentOf', { name: p.conversion.source_product_name })})
                                  </span>
                                )}
                                {p.product_type === 'sell' && !p.conversion && (
                                  <span className="text-xs text-red-500 font-medium block truncate no-underline">
                                    ⚠ {t('product.sourceNotLinked')}
                                  </span>
                                )}
                              </button>
                              {p.brand && <div className="text-[14px] font-semibold text-amber-600 mt-0.5 uppercase tracking-wide truncate">{p.brand}</div>}
                              <div className='flex gap-1 items-center'>
                                <span
                                  className={`inline-block w-2 h-2 rounded-full shrink-0 cursor-help ${MXIK_STATUS_META[p.mxik_sync_status || 'unknown']?.color || MXIK_STATUS_META.unknown.color}`}
                                  title={MXIK_STATUS_META[p.mxik_sync_status || 'unknown']?.label || MXIK_STATUS_META.unknown.label}
                                />
                                <span className="text-[9px] xl:text-[10px] font-mono font-bold text-slate-800 truncate">{p.barcode}</span>
                                {Array.isArray(p.extra_barcodes) && p.extra_barcodes.length > 0 && (
                                  <div className="flex flex-col gap-0.5 mt-0.5">
                                    {p.extra_barcodes.slice(0, 2).map((b, i) => (
                                      <div key={i} className="text-[10px] font-mono text-slate-500 truncate">+ {b}</div>
                                    ))}
                                    {p.extra_barcodes.length > 2 && (
                                      <div className="text-[10px] text-blue-400">+{p.extra_barcodes.length - 2} {t('common.item')}</div>
                                    )}
                                  </div>
                                )}
                                <span className="text-[8px] xl:text-[9px] text-blue-500 truncate">{p.sku}</span>
                                {p.mxik_code && (
                                  <span className="text-[8px] xl:text-[9px] font-mono text-violet-600 truncate" title={t('product.mxikCodeTitle')}>
                                    #{p.mxik_code}
                                  </span>
                                )}
                              </div>
                              {pharmacyOn && Array.isArray(p.units) && p.units.length > 0 && (
                                <div className="text-[11px] text-emerald-700 font-semibold mt-0.5 truncate" title={packSummary(p.units, p.unit)}>{packSummary(p.units, p.unit)}</div>
                              )}
                              {p.bin_location && <div className="text-xs text-slate-400 mt-0.5 truncate">📍 {p.bin_location}</div>}
                            </td>
                            {pharmacyOn && (
                              <td className="px-2 py-3 text-xs text-slate-600 font-medium">
                                {(p.pharma?.substances?.length > 0)
                                  ? <span className="line-clamp-2" title={p.pharma.substances.map(x => x.name_uz).join(', ')}>{p.pharma.substances.map(x => x.name_uz).join(', ')}</span>
                                  : <span className="text-slate-300">—</span>}
                                {p.pharma?.is_rx && <span className="mt-0.5 inline-block px-1.5 py-0.5 bg-red-50 text-red-600 text-[10px] font-bold rounded">Rx</span>}
                              </td>
                            )}
                            {pharmacyOn && (
                              <td className="px-2 py-3 text-xs text-slate-600 font-medium truncate" title={p.pharma?.manufacturer || ''}>
                                {p.pharma?.manufacturer || <span className="text-slate-300">—</span>}
                              </td>
                            )}
                            {restOn && (
                              <td className="px-2 py-3">
                                <span className={`inline-flex px-2 py-1 text-[11px] font-semibold rounded-md ${REST_KIND_CLS[p.item_kind] || 'bg-slate-100 text-slate-600'}`}>
                                  {tf(`restProd.kind_${p.item_kind || 'goods'}`, p.item_kind || 'goods')}
                                </span>
                              </td>
                            )}
                            <td className="px-2 py-3 text-xs text-slate-600 font-medium truncate">{catName(p.category_id, p.category_name)}</td>
                            <td className="py-3">
                              <span className="inline-flex px-2 py-1 bg-slate-100 text-slate-700 text-xs font-semibold rounded-md">{p.unit}</span>
                            </td>
                            <td className="px-2 py-3 text-xs text-slate-500 font-medium">
                              {restOn && (p.item_kind === 'dish' || p.item_kind === 'semi') ? (
                                p.has_card ? (
                                  <>
                                    <div>{fmt(p.unit_cost)} so'm</div>
                                    {p.food_cost_pct != null && <div className={`text-[11px] font-semibold ${p.food_cost_pct > (features?.restaurant_settings?.food_cost_alert_pct ?? 35) ? 'text-rose-600' : 'text-emerald-600'}`}>{tf('restProd.foodCost', 'Food cost')} {p.food_cost_pct}%</div>}
                                  </>
                                ) : <button type="button" onClick={() => setActiveTab('menu')} className="text-[11px] font-semibold text-amber-700 underline">{tf('restProd.noCard', "Tex karta yo'q")}</button>
                              ) : (
                                <>{fmt(p.cost_price)} {p.cost_currency === 'UZS' ? "so'm" : p.cost_currency === "USD" ? "$" : (p.cost_currency || "so'm")}</>
                              )}
                            </td>
                            {!restOn && <td className="px-2 py-3 text-xs text-slate-500">
                              {p.wholesale_price ? (
                                <>
                                  {fmt(p.wholesale_price)} {p.wholesale_currency === 'UZS' ? "so'm" : p.wholesale_currency === "USD" ? "$" : (p.wholesale_currency || p.sale_currency || "so'm")}
                                </>
                              ) : <span className="text-slate-300">—</span>}
                            </td>}
                            <td className="py-3">
                              <span className="text-[12px] xl:text-[14px] font-black text-slate-900">
                                {fmt(p.sale_price)}
                              </span>
                              <span className="text-xs text-slate-400 ml-0.5">{p.sale_currency === 'UZS' ? "so'm" : p.sale_currency === "USD" ? "$" : (p.sale_currency || "so'm")}</span>
                            </td>
                            <td className="px-2 py-3">
                              {restOn && (p.item_kind === 'dish' || p.item_kind === 'modifier') ? (
                                <span className="text-[11px] text-slate-400">{tf('restProd.noStock', "qoldiqsiz (tex karta)")}</span>
                              ) : (
                              <div className="flex flex-col gap-1">
                                {/* Jami qoldiq */}
                                <span className={`text-[12px] xl:text-[14px] font-black ${Number(p.stock_quantity) <= 0 ? 'text-red-500' :
                                  Number(p.stock_quantity) <= Number(p.min_stock) ? 'text-amber-500' : 'text-emerald-600'
                                  }`}>
                                  {fmt(p.stock_quantity)}
                                  {filterWarehouse && <span className="ml-1 text-[10px] font-normal text-slate-400">{p.unit}</span>}
                                </span>
                                {/* Per-ombor breakdown */}
                                {!filterWarehouse && p.warehouse_stocks?.length > 0 && (
                                  <div className="flex flex-col gap-0.5 mt-0.5">
                                    {p.warehouse_stocks.map((ws, idx) => {
                                      const colors = [
                                        'bg-blue-50 text-blue-700 border-blue-100',
                                        'bg-emerald-50 text-emerald-700 border-emerald-100',
                                        'bg-violet-50 text-violet-700 border-violet-100',
                                        'bg-amber-50 text-amber-700 border-amber-100',
                                      ];
                                      const cls = colors[idx % colors.length];
                                      const qty = Number(ws.quantity);
                                      return (
                                        <div key={ws.warehouse_id}
                                          title={ws.warehouse_name}
                                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[9px] xl:text-[10px] font-semibold ${cls} ${qty <= 0 ? 'opacity-55' : ''}`}>
                                          <svg className="w-2.5 h-2.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                                          </svg>
                                          <span className="truncate max-w-[90px]">{ws.warehouse_name}</span>
                                          <span className="font-black ml-0.5 text-[10px] xl:text-[12px] shrink-0">{fmt(ws.quantity)}</span>
                                        </div>
                                      );

                                    })}
                                  </div>
                                )}
                              </div>
                              )}
                            </td>

                            <td className="py-3 text-[12px]"><StatusBadge status={p.status} /></td>
                            <td className="py-3">
                              <RowMenu
                                product={p}
                                onEdit={() => openEdit(p)}
                                onDelete={() => handleDelete(p.id)}
                                onPrint={() => setPrintProduct(p)}
                              />
                            </td>
                          </tr>
                        );
                      })}
                      {products.length === 0 && (
                        <tr>
                          <td colSpan={pharmacyOn ? 13 : 11} className="px-6 py-20 text-center">
                            <div className="flex flex-col items-center gap-3 text-slate-400">
                              <svg className="w-12 h-12" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                              </svg>
                              <span className="text-sm font-medium">{t('product.noProducts')}</span>
                            </div>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {products.length > 0 && (
                  <div className="px-4 sm:px-6 py-3 border-t border-slate-100 flex items-center justify-between gap-1 sm:gap-4 text-[12px] xl:text-[14px] text-slate-500 bg-slate-50/50">
                    <div className="flex flex-wrap gap-x-4">
                      <span>{t('common.total')} <strong className="text-slate-700 leading-none">{totalRecords}</strong> {t('common.item')} {t('product.title').toLowerCase()}</span>
                      <span className='hidden sm:block'>{t('product.currentPage')} <strong className="text-slate-700 leading-none">{products.length}</strong></span>
                    </div>

                    <div className="flex items-center flex-nowrap gap-0 sm:gap-1">
                      <button disabled={page === 1} onClick={() => setPage(1)}
                        className={`rounded-lg ${page === 1 ? 'text-slate-300' : 'text-slate-700 hover:bg-white bg-slate-50 cursor-pointer'} transition-colors`}>
                        <ChevronsLeft className='size-4 sm:size-5' />
                      </button>
                      <button disabled={page === 1} onClick={() => setPage(p => p - 1)}
                        className={`rounded-lg ${page === 1 ? 'text-slate-300' : 'text-slate-700 hover:bg-white bg-slate-50 cursor-pointer'} transition-colors`}>
                        <ChevronLeft className='size-4 sm:size-5' />
                      </button>
                      <span className="px-2 sm:px-3 text-[12px] xl:text-[14px] whitespace-nowrap font-semibold text-slate-700">{page} / {Math.ceil(totalRecords / limit) || 1}</span>
                      <button disabled={page >= (Math.ceil(totalRecords / limit) || 1)} onClick={() => setPage(p => p + 1)}
                        className={`rounded-lg ${page >= (Math.ceil(totalRecords / limit) || 1) ? 'text-slate-300' : 'text-slate-700 hover:bg-white bg-slate-50 cursor-pointer'} transition-colors`}>
                        <ChevronRight className='size-4 sm:size-5' />
                      </button>
                      <button disabled={page === (Math.ceil(totalRecords / limit) || 1)} onClick={() => setPage(Math.ceil(totalRecords / limit) || 1)}
                        className={`rounded-lg ${page === (Math.ceil(totalRecords / limit) || 1) ? 'text-slate-300' : 'text-slate-700 hover:bg-white bg-slate-50 cursor-pointer'} transition-colors`}>
                        <ChevronsRight className='size-4 sm:size-5' />
                      </button>
                    </div>

                    <div className="flex items-center flex-wrap gap-x-3 gap-y-1 sm:ml-0">
                      <span className="hidden sm:inline-flex ml-auto flex-wrap gap-x-2 items-center text-slate-400">
                        <span>{t('product.active')}: <strong className="text-emerald-600 ml-1 leading-none whitespace-nowrap">{totalActive}</strong></span>
                        <span>{t('product.stockOut')}: <strong className="text-red-500 ml-1 leading-none whitespace-nowrap">{outOfStock}</strong></span>
                      </span>

                      {/* 5. LIMIT (PAGINATION) LISTBOX */}
                      <div className="z-30 ml-auto">
                        <Listbox
                          value={limit}
                          onChange={(val) => {
                            const v = Number(val);
                            localStorage.setItem('products_limit', v);
                            setLimit(v);
                            setPage(1); // Limit o'zgarganda 1-sahifaga qaytish
                          }}
                        >
                          <div className="relative min-w-[90px] sm:min-w-[120px]">
                            <ListboxButton className="w-full cursor-pointer flex items-center py-1 px-2 xl:px-3 xl:py-1.5 justify-between rounded-lg border border-slate-200 text-[13px] xl:text-[14px] bg-white text-slate-900 outline-none hover:border-blue-400 focus:border-blue-500 transition-colors shadow-sm text-left">
                              <span className="flex items-center gap-2">
                                <ListOrdered className="size-4 shrink-0 text-slate-400" />
                                <span>{limit} {t('common.item')}</span>
                              </span>
                              <ChevronsUpDown aria-hidden="true" className="size-4 text-gray-400" />
                            </ListboxButton>
                            <ListboxOptions
                              anchor="top end"
                              className="z-50 min-w-[120px] mb-1 overflow-auto rounded-xl bg-white border border-slate-200 p-1 shadow-2xl focus:outline-none [--anchor-gap:4px]"
                            >
                              {[5, 10, 20, 50, 100, 500].map((n) => (
                                <ListboxOption key={n} value={n} className="group flex cursor-pointer items-center gap-2 rounded-lg py-2 px-3 select-none data-[focus]:bg-blue-50">
                                  <CheckIcon className="size-4 text-blue-600 group-not-data-[selected]:invisible" />
                                  <div className="text-[13px] font-medium text-slate-700 group-data-[selected]:text-blue-700">{n} {t('common.item')}</div>
                                </ListboxOption>
                              ))}
                            </ListboxOptions>
                          </div>
                        </Listbox>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 📊 Value Stats Grid - Premium Design */}
          <div className={`grid grid-cols-1 ${restOn ? 'sm:grid-cols-2' : 'sm:grid-cols-3'} gap-3 md:gap-5 my-4 md:my-8`}>

            {/* Chakana Narxi Stats */}
            <div className="relative group overflow-hidden bg-white rounded-2xl border border-slate-200 p-3 md:p-5 shadow-sm hover:shadow-md transition-all duration-300">
              <div className="absolute top-0 right-0 p-4 opacity-10 group-hover:opacity-20 transition-opacity">
                <Banknote size={80} className="text-blue-600 scale-55 md:scale-70 xl:scale-100 rotate-12" />
              </div>
              <div className="flex flex-col h-full justify-between relative z-10">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-8 h-8 md:w-10 md:h-10 rounded-xl bg-blue-50 flex items-center justify-center text-blue-600 shadow-xs border border-blue-100">
                    <Banknote size={22} className='scale-70' />
                  </div>
                  <span className="text-[10px] md:text-[13px] xl:text-[14px] font-bold text-slate-500 uppercase tracking-tight">{t('product.retailValueLabel')}</span>
                </div>
                <div>
                  {Object.entries(saleValues).length > 0 ? (
                    Object.entries(saleValues).map(([cur, val]) => (
                      <div key={cur} className="flex items-baseline gap-1.5 mb-1 last:mb-0">
                        <span className="text-[1rem] md:text-[1.35rem] xl:text-[1.75rem] font-black text-slate-800 leading-none">{val < 0 ? 0 : fmt(val)}</span>
                        <span className="text-xs xl:text-sm font-bold text-slate-400">{cur === 'USD' ? '$' : cur}</span>
                      </div>
                    ))
                  ) : (
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-[1rem] md:text-[1.35rem] xl:text-[1.75rem] font-black text-slate-800 leading-none">0</span>
                      <span className="text-xs xl:text-sm font-bold text-slate-400">UZS</span>
                    </div>
                  )}
                </div>
              </div>
              <div className="absolute bottom-0 left-0 w-full h-0.5 md:h-1 bg-blue-500/20  group-hover:h-1 md:group-hover:h-1.5 transition-all" />
            </div>

            {/* Ulgurji Narxi Stats */}
            {!restOn && <div className="relative group overflow-hidden bg-white rounded-2xl border border-slate-200 p-3 md:p-5 shadow-sm hover:shadow-md transition-all duration-300">
              <div className="absolute top-0 right-0 p-4 opacity-10 group-hover:opacity-20 transition-opacity">
                <BarChart3 size={80} className="text-emerald-60 scale-55 md:scale-70 xl:scale-100 rotate-12" />
              </div>
              <div className="flex flex-col h-full justify-between relative z-10">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-8 h-8 md:w-10 md:h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600 shadow-xs border border-emerald-100">
                    <BarChart3 size={22} className='scale-70' />
                  </div>
                  <span className="text-[10px] md:text-[13px] xl:text-[14px] font-bold text-slate-500 uppercase tracking-tight">{t('product.wholesaleValueLabel')}</span>
                </div>
                <div>
                  {Object.entries(wholesaleValues).length > 0 ? (
                    Object.entries(wholesaleValues).map(([cur, val]) => (
                      <div key={cur} className="flex items-baseline gap-1.5 mb-1 last:mb-0">
                        <span className="text-[1rem] md:text-[1.35rem] xl:text-[1.75rem] font-black text-slate-800 leading-none">{val < 0 ? 0 : fmt(val)}</span>
                        <span className="text-xs xl:text-sm font-bold text-slate-400">{cur === 'USD' ? '$' : cur}</span>
                      </div>
                    ))
                  ) : (
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-[1rem] md:text-[1.35rem] xl:text-[1.75rem] font-black text-slate-800 leading-none">0</span>
                      <span className="text-xs xl:text-sm font-bold text-slate-400">UZS</span>
                    </div>
                  )}
                </div>
              </div>
              <div className="absolute bottom-0 left-0 w-full h-0.5 md:h-1 bg-emerald-500/20 group-hover:h-1 md:group-hover:h-1.5 transition-all" />
            </div>}

            {/* Kirim Narxi Stats */}
            <div className="relative group overflow-hidden bg-white rounded-2xl border border-slate-200 p-3 md:p-5 shadow-sm hover:shadow-md transition-all duration-300">
              <div className="absolute top-0 right-0 p-4 opacity-10 group-hover:opacity-20 transition-opacity">
                <Wallet size={80} className="text-amber-600 scale-55 md:scale-70 xl:scale-100 rotate-12" />
              </div>
              <div className="flex flex-col h-full justify-between relative z-10">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-8 h-8 md:w-10 md:h-10 rounded-xl bg-amber-50 flex items-center justify-center text-amber-600 shadow-xs border border-amber-100">
                    <Wallet size={22} className='scale-70' />
                  </div>
                  <span className="text-[10px] md:text-[13px] xl:text-[14px] font-bold text-slate-500 uppercase tracking-tight">{t('product.costValueLabel')}</span>
                </div>
                <div>
                  {Object.entries(costValues).length > 0 ? (
                    Object.entries(costValues).map(([cur, val]) => (
                      <div key={cur} className="flex items-baseline gap-1.5 mb-1 last:mb-0">
                        <span className="text-[1rem] md:text-[1.35rem] xl:text-[1.75rem] font-black text-slate-800 leading-none">{val < 0 ? 0 : fmt(val)}</span>
                        <span className="text-xs xl:text-sm font-bold text-slate-400">{cur === 'USD' ? '$' : cur}</span>
                      </div>
                    ))
                  ) : (
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-[1rem] md:text-[1.35rem] xl:text-[1.75rem] font-black text-slate-800 leading-none">0</span>
                      <span className="text-xs xl:text-sm font-bold text-slate-400">UZS</span>
                    </div>
                  )}
                </div>
              </div>
              <div className="absolute bottom-0 left-0 w-full h-0.5 md:h-1 bg-amber-500/20 g group-hover:h-1 md:oup-hover:h-1.5 transition-all" />
            </div>
          </div>
        </>
      )}

      {/* ── CATEGORIES TAB ───────────────────────────── */}
      {activeTab === 'categories' && (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-100 overflow-hidden flex flex-col">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:p-6 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 flex items-center justify-center text-blue-600 shadow-xs border border-blue-100">
                <Layers size={21} />
              </div>
              <div>
                <h3 className="text-[15px] sm:text-base font-bold text-slate-800">{t('product.allCategoriesLabel')}</h3>
                <p className="text-[11px] sm:text-xs text-slate-400 font-medium">
                  Jami: {categories.length} ta kategoriya ({totalRootsCount} ta asosiy ota, {totalChildrenCount} ta quyi kategoriya)
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              {selectedCatIds.length > 0 && (
                <button
                  onClick={handleBulkDeleteCats}
                  disabled={bulkCatDeleting}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white text-[13px] sm:text-sm font-bold rounded-xl transition-all shadow-sm active:scale-[0.98] disabled:opacity-50"
                  title="Tanlangan kategoriyalarni o'chirish"
                >
                  <Trash2 size={16} />
                  Tanlanganlarni o'chirish ({selectedCatIds.length})
                </button>
              )}
              {categories.length > 0 && (
                <button
                  onClick={handleDeleteAllCats}
                  disabled={bulkCatDeleting}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-[13px] sm:text-sm font-bold rounded-xl transition-all shadow-sm active:scale-[0.98] disabled:opacity-50"
                  title="Barcha kategoriyalarni o'chirish"
                >
                  <Trash2 size={16} />
                  Barchasini o'chirish ({categories.length})
                </button>
              )}
              {/* Mir-maza marketplace kategoriyalari faqat agentlar integratsiyasi yoqilgan do'konda (restoranda kerak emas) */}
              {features?.marketplace_agents && !restOn && <button
                onClick={syncMirmazaCategories}
                disabled={syncingMirmaza}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[13px] sm:text-sm font-bold rounded-xl transition-all shadow-sm active:scale-[0.98] disabled:opacity-50"
                title="Mir-maza.uz dan joriy kategoriyalarni ota-bola bog'lanishi bilan yuklash"
              >
                <Layers size={18} />
                {syncingMirmaza ? t('product.syncing') : (t('product.syncMirmazaCategories') || 'Mir-maza kategoriyalarini yuklash')}
              </button>}
              <button
                onClick={seedClothingCategories}
                disabled={seeding}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[13px] sm:text-sm font-bold rounded-xl transition-all shadow-sm active:scale-[0.98] disabled:opacity-50"
              >
                <Layers size={18} />
                {seeding ? t('product.syncing') : t(restOn ? 'product.loadRestaurantCategories' : 'product.loadDefaultCategories')}
              </button>
              <button onClick={openAddCat}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-[13px] sm:text-sm font-bold rounded-xl transition-all shadow-sm active:scale-[0.98]">
                <Plus size={18} />
                {t('product.addCategory')}
              </button>
            </div>
          </div>

          {/* Search, Filter & Tree Controls */}
          <div className="p-4 bg-slate-50/60 border-b border-slate-100 flex flex-col md:flex-row items-center justify-between gap-3">
            <div className="relative w-full md:w-80">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={catSearch}
                onChange={e => setCatSearch(e.target.value)}
                placeholder="Kategoriyani qidirish..."
                className="w-full pl-9 pr-3.5 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all placeholder:text-slate-400"
              />
              {catSearch && (
                <button
                  onClick={() => setCatSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-600"
                >
                  ✕
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
              <div className="inline-flex p-1 bg-slate-200/60 rounded-xl text-xs font-semibold text-slate-600">
                {[
                  { key: 'all', label: `Barchasi (${categories.length})` },
                  { key: 'roots', label: `Ota (${totalRootsCount})` },
                  { key: 'children', label: `Quyi (${totalChildrenCount})` },
                ].map(f => (
                  <button
                    key={f.key}
                    onClick={() => setCatFilter(f.key)}
                    className={`px-3 py-1 rounded-lg transition-all ${catFilter === f.key
                        ? 'bg-white text-blue-600 shadow-xs'
                        : 'hover:text-slate-800'
                      }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {totalChildrenCount > 0 && (
                <div className="flex items-center gap-1.5 ml-auto md:ml-0">
                  <button
                    onClick={expandAllCats}
                    className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-blue-600 bg-white hover:bg-blue-50 border border-slate-200 rounded-lg transition-all"
                  >
                    Barchasini ochish
                  </button>
                  <button
                    onClick={collapseAllCats}
                    className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-blue-600 bg-white hover:bg-blue-50 border border-slate-200 rounded-lg transition-all"
                  >
                    Yig'ish
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="overflow-x-auto scrollbar-thin scrollbar-thumb-slate-200">
            <table className="w-full min-w-[800px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100">
                  <th className="px-4 py-4 w-12 text-center">
                    <input
                      type="checkbox"
                      checked={categories.length > 0 && selectedCatIds.length === categories.length}
                      onChange={handleToggleAllCats}
                      className="w-4 h-4 rounded text-blue-600 border-slate-300 focus:ring-blue-500 cursor-pointer"
                      title="Barchasini tanlash"
                    />
                  </th>
                  {['#', t('common.name'), t('product.parentCategory'), t('product.sortOrder'), 'FEFO', t('common.created'), t('product.productsCount'), ''].map(h => (
                    <th key={h} className="px-6 py-4 text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedCategories.map(c => {
                  const isChecked = selectedCatIds.includes(c.id);
                  const isRoot = c._depth === 0;
                  const isCollapsed = collapsedCatIds.has(c.id);

                  return (
                    <tr
                      key={c.id}
                      className={`transition-colors group ${isChecked
                          ? 'bg-blue-50/50'
                          : isRoot
                            ? 'bg-slate-50/30 hover:bg-blue-50/20'
                            : 'hover:bg-blue-50/20'
                        }`}
                    >
                      <td className="px-4 py-4 text-center">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleCat(c.id)}
                          className="w-4 h-4 rounded text-blue-600 border-slate-300 focus:ring-blue-500 cursor-pointer"
                        />
                      </td>
                      <td className="px-6 py-4 text-xs text-slate-400 font-mono">#{c.id}</td>
                      <td className="px-6 py-4">
                        <div
                          className="flex items-center gap-2"
                          style={{ paddingLeft: `${c._depth * 24}px` }}
                        >
                          {isRoot ? (
                            <>
                              {c._hasChildren ? (
                                <button
                                  onClick={() => toggleCollapseCat(c.id)}
                                  className="p-1 -ml-1 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors"
                                  title={isCollapsed ? "Quyi kategoriyalarni ko'rsatish" : "Yig'ish"}
                                >
                                  {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                                </button>
                              ) : (
                                <div className="w-5" />
                              )}
                              {restOn && c.image_url
                                ? <img src={imgSrc(c.image_url)} alt="" className="w-8 h-8 rounded-lg object-cover shrink-0" loading="lazy" />
                                : <FolderOpen size={17} className="text-blue-600 shrink-0" />}
                              <span className="text-[13px] sm:text-sm font-bold text-slate-800">{c.name}</span>
                              {c._childrenCount > 0 && (
                                <span className="ml-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-100">
                                  {c._childrenCount} ta quyi
                                </span>
                              )}
                            </>
                          ) : (
                            <>
                              <span className="text-slate-300 font-mono text-xs select-none pl-1">└─</span>
                              <CornerDownRight size={13} className="text-blue-400 shrink-0" />
                              <span className="text-[13px] font-semibold text-slate-700">{c.name}</span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-[13px]">
                        {isRoot ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                            Asosiy (Ota)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-100">
                            <Folder size={12} className="text-blue-500 shrink-0" />
                            {c._parentName || catName(c.parent_id)}
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-[13px] text-slate-500">{c.sort_order}</td>
                      <td className="px-6 py-4 text-xs">
                        {c.is_perishable ? <span className="px-2 py-1 bg-amber-100 text-amber-700 rounded text-[10px] font-bold uppercase tracking-wider">{t('product.enabledLabel')}</span> : <span className="text-slate-300">—</span>}
                      </td>
                      <td className="px-6 py-4 text-xs text-slate-400">
                        {new Date(c.created_at).toLocaleDateString('uz-UZ')}
                      </td>
                      <td className="px-6 py-4">
                        <span className={`inline-flex items-center px-3 py-1 rounded-full text-[11px] font-bold ${(c.products_count || 0) > 0 ? 'bg-blue-50 text-blue-600' : 'bg-slate-100 text-slate-400'}`}>
                          {c.products_count || 0} {t('common.item')}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => openAddSubCat(c)}
                            className="p-2 cursor-pointer text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors"
                            title="Quyi kategoriya qo'shish"
                          >
                            <Plus size={16} />
                          </button>
                          <button onClick={() => openEditCat(c)} className="p-2 cursor-pointer text-blue-500 hover:bg-blue-50 rounded-lg transition-colors" title={t('common.edit')}>
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                            </svg>
                          </button>
                          <button onClick={() => handleDeleteCat(c.id)} className="p-2 cursor-pointer text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors" title={t('common.delete')}>
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {displayedCategories.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-6 py-20 text-center">
                      <div className="flex flex-col items-center gap-3 text-slate-400">
                        <Layers size={40} className="opacity-20" />
                        <span className="text-sm font-medium">
                          {catSearch ? "Qidiruv bo'yicha kategoriya topilmadi" : t('product.noCategories')}
                        </span>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── BIN LOCATIONS TAB ─────────────────────────── */}
      {activeTab === 'binloc' && (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-100 overflow-hidden flex flex-col">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:p-6 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600 shadow-xs border border-emerald-100">
                <Warehouse size={21} />
              </div>
              <div>
                <h3 className="text-[15px] sm:text-base font-bold text-slate-800">{t('product.locations')}</h3>
                <p className="text-[11px] sm:text-xs text-slate-400 font-medium">{t('product.totalLocationsCount', { count: binLocations.length })}</p>
              </div>
            </div>
            {canEditBin && <button onClick={openAddBl}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-[13px] sm:text-sm font-bold rounded-xl transition-all shadow-sm active:scale-[0.98]">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
              </svg>
              {t('product.newBinLocation')}
            </button>}
          </div>

          <div className="overflow-x-auto scrollbar-thin scrollbar-thumb-slate-200">
            <table className="w-full min-w-[600px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100">
                  {[t('product.binCode'), t('product.binDescLabel'), t('product.warehouse'), ''].map(h => (
                    <th key={h} className="px-6 py-4 text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {binLocations.map(b => (
                  <tr key={b.id} className="hover:bg-emerald-50/20 transition-colors group">
                    <td className="px-6 py-4">
                      <span className="inline-flex px-3 py-1 bg-blue-50 text-blue-700 text-[13px] font-mono font-bold rounded-lg border border-blue-100">{b.code}</span>
                    </td>
                    <td className="px-6 py-4 text-[13px] text-slate-600 font-medium">{b.label || <span className="text-slate-300 italic">{t('product.noDescription')}</span>}</td>
                    <td className="px-6 py-4 text-[13px] text-slate-600 font-medium">{b.warehouse_name || <span className="text-slate-300 italic">{t('common.allWarehouses')}</span>}</td>
                    <td className="px-6 py-4">
                      {canEditBin && <div className="flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button onClick={() => openEditBl(b)} className="p-2 text-blue-500 hover:bg-blue-50 rounded-lg transition-colors" title={t('common.edit')}>
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                          </svg>
                        </button>
                        <button onClick={() => handleDeleteBl(b.id)} className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors" title={t('common.delete')}>
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      </div>}
                    </td>
                  </tr>
                ))}
                {binLocations.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-6 py-20 text-center">
                      <div className="flex flex-col items-center gap-3 text-slate-400">
                        <Warehouse size={40} className="opacity-20" />
                        <span className="text-sm font-medium">{t('product.noLocations')}</span>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── MARKETPLACE AGENTS PRODUCTS TAB ───────────────── */}
      {activeTab === 'marketplace' && (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-100 overflow-hidden flex flex-col">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:p-6 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center text-indigo-600 shadow-xs border border-indigo-100">
                <Box size={21} />
              </div>
              <div>
                <h3 className="text-[15px] sm:text-base font-bold text-slate-800">Agentlar tovarlari (Moderatsiya)</h3>
                <p className="text-[11px] sm:text-xs text-slate-400 font-medium">
                  Mobil ilovadan agentlar yuklagan tovarlar — jami {marketplaceProducts.length} ta
                </p>
              </div>
            </div>

            {/* Filter pills */}
            <div className="flex flex-wrap items-center gap-2">
              {[
                { key: '', label: 'Barchasi' },
                { key: 'review', label: 'Tekshiruvda' },
                { key: 'approved', label: 'Tasdiqlangan' },
                { key: 'rejected', label: 'Rad etilgan' },
              ].map(f => (
                <button
                  key={f.key}
                  onClick={() => setMpStatus(f.key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${mpStatus === f.key
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto scrollbar-thin scrollbar-thumb-slate-200">
            {mpLoading ? (
              <div className="p-12 text-center text-slate-400 font-medium">Yuklanmoqda...</div>
            ) : marketplaceProducts.length === 0 ? (
              <div className="p-16 text-center text-slate-400">
                <Box size={44} className="mx-auto mb-3 opacity-30 text-indigo-600" />
                <p className="text-base font-semibold text-slate-700">Hozircha agentlar tovar yuklamagan</p>
                <p className="text-xs text-slate-400 mt-1">Mobil ilovadan agent mahsulot qo'shganda, bu yerda tekshiruv uchun chiqadi.</p>
              </div>
            ) : (
              <table className="w-full min-w-[800px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100">
                    {['#', 'Rasm', 'Mahsulot nomi', 'Agent', 'Kategoriya', 'Narx', 'Soni', 'Holat', 'Amallar'].map(h => (
                      <th key={h} className="px-5 py-4 text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {marketplaceProducts.map(p => (
                    <tr key={p.id} className="hover:bg-indigo-50/20 transition-colors">
                      <td className="px-5 py-4 text-xs font-mono text-slate-400">#{p.id}</td>
                      <td className="px-5 py-4">
                        {p.images && p.images.length > 0 ? (
                          <img src={p.images[0]} alt={p.name} className="w-12 h-12 object-cover rounded-lg border border-slate-200" />
                        ) : (
                          <div className="w-12 h-12 rounded-lg bg-slate-100 flex items-center justify-center text-slate-400 text-xs">Rasm yo'q</div>
                        )}
                      </td>
                      <td className="px-5 py-4">
                        <span className="font-semibold text-slate-800 text-sm block">{p.name}</span>
                        {p.description && <span className="text-xs text-slate-400 line-clamp-1">{p.description}</span>}
                        {p.barcode && <span className="text-[11px] font-mono text-slate-400">Barkod: {p.barcode}</span>}
                      </td>
                      <td className="px-5 py-4 text-sm font-medium text-slate-700">
                        {p.agent_name || `Agent #${p.agent_id}`}
                      </td>
                      <td className="px-5 py-4 text-sm text-slate-600">
                        {p.category_name || `Kategoriya #${p.category_id}`}
                      </td>
                      <td className="px-5 py-4 text-sm font-bold text-slate-800">
                        {fmt(p.price)} so'm
                      </td>
                      <td className="px-5 py-4 text-sm font-semibold text-slate-700">
                        {fmt(p.qty)}
                      </td>
                      <td className="px-5 py-4">
                        {p.status === 'review' && (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">
                            Tekshiruvda
                          </span>
                        )}
                        {p.status === 'approved' && (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">
                            Tasdiqlangan
                          </span>
                        )}
                        {p.status === 'rejected' && (
                          <div>
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-red-100 text-red-800">
                              Rad etilgan
                            </span>
                            {p.reject_reason && <p className="text-[11px] text-red-600 mt-1 max-w-[150px]">{p.reject_reason}</p>}
                          </div>
                        )}
                        {p.status === 'draft' && (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-600">
                            Qoralama
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-2">
                          {p.status === 'review' && (
                            <>
                              <button
                                onClick={() => openApproveModal(p)}
                                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-xs transition-all active:scale-95"
                              >
                                Tasdiqlash
                              </button>
                              <button
                                onClick={() => { setRejectModal(p); setRejectReason(''); }}
                                className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold rounded-lg transition-all active:scale-95"
                              >
                                Rad etish
                              </button>
                            </>
                          )}
                          {p.status === 'approved' && (
                            <div className="flex flex-col gap-1">
                              <span className="text-xs text-emerald-600 font-semibold flex items-center gap-1">
                                ✓ Mir-maza da faol
                              </span>
                              {p.warehouse_name && (
                                <span className="text-[11px] text-slate-500">
                                  {tf('mpApprove.receivedTo', 'Qabul qilindi')}: {p.warehouse_name}
                                </span>
                              )}
                              {!p.purchase_order_id && Number(p.qty) > 0 && (
                                <button
                                  onClick={() => openApproveModal(p, 'receive')}
                                  className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold rounded-lg transition-all active:scale-95"
                                >
                                  {tf('mpApprove.receiveNow', 'Omborga kirim qilish')}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* T3.17: Tasdiqlash / kirim qilish — ombor tanlash modali */}
      {approveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-slate-800 mb-1">
              {approveModal.mode === 'receive'
                ? tf('mpApprove.receiveTitle', 'Mahsulotni omborga kirim qilish')
                : tf('mpApprove.title', 'Mahsulotni tasdiqlash')}
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              {approveModal.product.name} — {fmt(approveModal.product.qty)} × {fmt(approveModal.product.price)} so'm
            </p>

            {approveError && (
              <div className="px-3 py-2 mb-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl">{approveError}</div>
            )}

            {(approveModal.mode === 'receive' || approveReceive) && Number(approveModal.product.qty) > 0 && (
              <label className="block mb-4">
                <span className="block text-xs font-semibold text-slate-600 mb-1">
                  {tf('mpApprove.warehouse', 'Qabul qilinadigan ombor')}
                </span>
                <select
                  value={approveWh}
                  onChange={(e) => setApproveWh(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  {approveModal.mode !== 'receive' && (
                    <option value="">{tf('mpApprove.defaultWarehouse', 'Standart ombor (server tanlaydi)')}</option>
                  )}
                  {warehouses.filter(w => w.is_active !== false).map(w => (
                    <option key={w.id} value={w.id}>{w.name}{w.branch_name ? ` — ${w.branch_name}` : ''}</option>
                  ))}
                </select>
              </label>
            )}

            {approveModal.mode !== 'receive' && Number(approveModal.product.qty) > 0 && (
              <label className="flex items-center gap-2 mb-4 text-sm text-slate-700">
                <input type="checkbox" checked={approveReceive} onChange={(e) => setApproveReceive(e.target.checked)} />
                {tf('mpApprove.receiveStock', "Tovarni omborga kirim qilish (xarid va ta'minotchi qarzi yoziladi)")}
              </label>
            )}

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setApproveModal(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold rounded-xl"
              >
                {tf('mpApprove.cancel', 'Bekor qilish')}
              </button>
              <button
                onClick={handleApproveMpProduct}
                disabled={approving}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-xl disabled:opacity-50"
              >
                {approveModal.mode === 'receive'
                  ? tf('mpApprove.receiveConfirm', 'Kirim qilish')
                  : tf('mpApprove.confirm', 'Tasdiqlash')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Modal */}
      {rejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-slate-800 mb-2">Mahsulotni rad etish</h3>
            <p className="text-xs text-slate-500 mb-4">{rejectModal.name} mahsulotini nima sababdan rad etayotganingizni yozing (agent ilovasida ko'rinadi):</p>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Masalan: Rasm sifati past yoki narx noto'g'ri..."
              className="w-full h-24 p-3 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-rose-500 mb-4"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setRejectModal(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold rounded-xl"
              >
                Bekor qilish
              </button>
              <button
                onClick={handleRejectMpProduct}
                disabled={!rejectReason.trim()}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold rounded-xl disabled:opacity-50"
              >
                Rad etish
              </button>
            </div>
          </div>
        </div>
      )}
      {modal && (
        <Modal
          title={modal === 'add' ? t('product.addNewProduct') : t('product.editProduct')}
          onClose={closeModal}
          size="xl"
        >
          <form onSubmit={handleSave} className="p-4 md:p-7">

            {/* Error banner */}
            {error && (
              <div className="flex items-start gap-2.5 px-4 py-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-xl mb-6">
                <svg className="w-4 h-4 mt-0.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                <span>{error}</span>
              </div>
            )}

            {/* 2-column grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 md:gap-6">

              {/* ── LEFT: main info (2/3) ── */}
              <div className="md:col-span-2 space-y-5">

                {/* --- RESTORAN: MAHSULOT TURI --- */}
                {restOn && (
                  <div className="space-y-2">
                    <div className="bg-slate-50 p-1.5 lg:p-2 rounded-lg border border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {['dish', 'goods', 'ingredient', 'semi'].map(k => (
                        <button key={k} type="button"
                          onClick={() => setForm(f => ({ ...f, item_kind: k, unit: REST_DEFAULT_UNIT[k] && modal === 'add' ? REST_DEFAULT_UNIT[k] : f.unit }))}
                          className={`px-3 py-2 lg:py-3 rounded-lg text-xs md:text-sm font-bold transition-all ${form.item_kind === k
                            ? 'bg-white text-blue-700 shadow-sm border border-slate-200/60 ring-1 ring-blue-500/10'
                            : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 border border-transparent'}`}>
                          {tf(`restProd.kind_${k}`, k)}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-slate-500">{tf(`restProd.kindHint_${form.item_kind || 'goods'}`, '')}</p>
                  </div>
                )}

                {/* --- PRODUCT TYPE TOGGLE --- */}
                {!restOn && <div className="bg-slate-50 p-1.5 lg:p-2 rounded-lg border border-slate-200 flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (form.product_type === 'stock') return;
                      const msg = t('product.confirmSwitchSimpleType');
                      if (!confirm(msg)) return;
                      setForm(f => ({ ...f, product_type: 'stock', conversion_source_id: '', conversion_source_name: '', conversion_ratio: 1 }));
                    }}
                    className={`flex-1 px-4 py-2 lg:py-3 rounded-lg text-xs md:text-sm font-bold flex items-center justify-center gap-2 transition-all ${form.product_type === 'stock'
                      ? 'bg-white text-blue-700 shadow-sm border border-slate-200/60 ring-1 ring-blue-500/10'
                      : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 border border-transparent'
                      }`}
                  >
                    <svg className="w-5 h-5 opacity-80" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
                    {t('product.typeSimple')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm(f => ({ ...f, product_type: 'sell' }))}
                    className={`flex-1 px-4 py-2 lg:py-3 rounded-lg text-xs md:text-sm font-bold flex items-center justify-center gap-2 transition-all ${form.product_type === 'sell'
                      ? 'bg-white text-orange-600 shadow-sm border border-slate-200/60 ring-1 ring-orange-500/10'
                      : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 border border-transparent'
                      }`}
                  >
                    <svg className="w-5 h-5 opacity-80" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" /></svg>
                    {t('product.typeComponent')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (form.product_type === 'variant') return;
                      const msg = t('product.confirmSwitchVariantType');
                      if (!confirm(msg)) return;
                      setForm(f => ({ ...f, product_type: 'variant', conversion_source_id: '', conversion_source_name: '', conversion_ratio: 1, variants: f.variants || [] }));
                    }}
                    className={`flex-1 px-4 py-2 lg:py-3 rounded-lg text-xs md:text-sm font-bold flex items-center justify-center gap-2 transition-all ${form.product_type === 'variant' || form.product_type === 'parent'
                      ? 'bg-white text-emerald-600 shadow-sm border border-slate-200/60 ring-1 ring-emerald-500/10'
                      : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 border border-transparent'
                      }`}
                  >
                    <svg className="w-5 h-5 opacity-80" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 002-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>
                    {t('product.typeVariant')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (form.product_type === 'raw_material') return;
                      setForm(f => ({ ...f, product_type: 'raw_material', conversion_source_id: '', conversion_source_name: '', conversion_ratio: 1 }));
                    }}
                    className={`flex-1 px-4 py-2 lg:py-3 rounded-lg text-xs md:text-sm font-bold flex items-center justify-center gap-2 transition-all ${form.product_type === 'raw_material'
                      ? 'bg-white text-amber-700 shadow-sm border border-slate-200/60 ring-1 ring-amber-500/10'
                      : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700 border border-transparent'
                      }`}
                  >
                    <svg className="w-5 h-5 opacity-80" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M20.25 14.25v2.25a2.25 2.25 0 01-2.25 2.25h-12a2.25 2.25 0 01-2.25-2.25v-2.25M16.5 9.75l-4.5-4.5m0 0L7.5 9.75m4.5-4.5v13.5" /></svg>
                    {t('product.typeRawMaterial')}
                  </button>
                </div>}

                {/* Tarkibiy mahsulot (Virtual) UI */}
                {form.product_type === 'sell' && (
                  <div className="bg-orange-50/50 p-5 rounded-2xl border border-orange-100 space-y-4 animate-fadeIn">
                    <div>
                      <h4 className="text-sm font-bold text-orange-900 mb-1">{t('product.componentSettingsTitle')}</h4>
                      <p className="text-xs text-orange-700/80 leading-relaxed">
                        {t('product.componentSettingsDesc')}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-orange-200/60">
                      <Field label={t('product.deductFromWhichLabel')} required>
                        <ProdSearch
                          value={{ id: form.conversion_source_id, name: form.conversion_source_name }}
                          onChange={v => setForm(f => ({ ...f, conversion_source_id: v.id, conversion_source_name: v.name }))}
                          excludeId={selected?.id}
                        />
                      </Field>
                      <Field label={t('product.deductionRatioLabel')} required hint={t('product.deductionRatioHint')}>
                        <input
                          type="text" inputMode="decimal"
                          className={inputCls}
                          value={form.conversion_ratio}
                          onChange={e => setForm(f => ({ ...f, conversion_ratio: e.target.value.replace(/[^0-9.]/g, '') }))}
                          placeholder={t('product.egRatioPlaceholder')}
                        />
                      </Field>
                    </div>
                  </div>
                )}

                {/* Variantli mahsulot UI */}
                {(form.product_type === 'variant' || form.product_type === 'parent') && (
                  <div className="bg-emerald-50/50 p-5 rounded-2xl border border-emerald-100 space-y-4 animate-fadeIn">
                    <div className="flex justify-between items-center flex-wrap gap-2">
                      <div>
                        <h4 className="text-sm font-bold text-emerald-900 mb-1">{t('product.variantsTitle')}</h4>
                        <p className="text-xs text-emerald-700/80 leading-relaxed">
                          {t('product.variantsDesc')}
                        </p>
                        {modal === 'edit' && selected && !['variant', 'parent'].includes(selected.product_type) && !(selected.variants || []).length && (
                          <p className="mt-1.5 text-xs font-semibold text-amber-700 leading-relaxed">{t('product.variantConvertNote')}</p>
                        )}
                      </div>
                      <div className="flex gap-2">
                        {/* ── RAZMER MATRITSASI tugmasi ── */}
                        <button type="button"
                          onClick={() => setSizeMatrix(true)}
                          className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg transition-colors flex items-center gap-1.5 shadow-sm shadow-blue-200">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" /></svg>
                          {t('product.sizeMatrix')}
                        </button>
                        <button type="button"
                          onClick={() => setForm(f => ({ ...f, variants: [...(f.variants || []), { size: '', color: '', sku: '', barcode: '', cost_price: '', wholesale_price: '', sale_price: '' }] }))}
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors flex items-center gap-1.5 shadow-sm">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                          {t('product.addVariant')}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-3">
                      {(form.variants || []).map((v, idx) => (
                        <div key={idx} className="bg-white p-3 rounded-xl border border-emerald-100 flex flex-wrap gap-3 items-end relative shadow-sm">
                          <button type="button" onClick={() => setForm(f => ({ ...f, variants: f.variants.filter((_, i) => i !== idx) }))} className="absolute -top-2 -right-2 bg-red-100 hover:bg-red-200 text-red-600 p-1.5 rounded-full shadow-sm z-10"><svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" /></svg></button>

                          <div className="flex-1 min-w-[100px]">
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">{t('product.variantSizeLabel')}</label>
                            <input className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm outline-none focus:border-blue-500 focus:bg-white transition-colors" value={v.size || ''} onChange={e => { const nv = [...form.variants]; nv[idx].size = e.target.value; setForm({ ...form, variants: nv }); }} placeholder={t('product.variantSizePlaceholder')} />
                          </div>
                          <div className="flex-1 min-w-[100px]">
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">{t('product.variantColorLabel')}</label>
                            <input className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm outline-none focus:border-blue-500 focus:bg-white transition-colors" value={v.color || ''} onChange={e => { const nv = [...form.variants]; nv[idx].color = e.target.value; setForm({ ...form, variants: nv }); }} placeholder={t('product.variantColorPlaceholder')} />
                          </div>

                          <div className="flex-1 min-w-[100px]">
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">{t('product.costPriceLabel')}</label>
                            <input type="text" inputMode="decimal" className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm outline-none focus:border-blue-500 focus:bg-white transition-colors" value={v.cost_price || ''} onChange={e => { const nv = [...form.variants]; nv[idx].cost_price = e.target.value.replace(/[^0-9.]/g, ''); setForm({ ...form, variants: nv }); }} placeholder={t('product.mainPriceTakenPlaceholder')} />
                          </div>
                          <div className="flex-1 min-w-[100px]">
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">{t('product.salePriceLabel')}</label>
                            <input type="text" inputMode="decimal" className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm outline-none focus:border-blue-500 focus:bg-white transition-colors" value={v.sale_price || ''} onChange={e => { const nv = [...form.variants]; nv[idx].sale_price = e.target.value.replace(/[^0-9.]/g, ''); setForm({ ...form, variants: nv }); }} placeholder={t('product.mainPriceTakenPlaceholder')} />
                          </div>
                          <div className="flex-1 min-w-[100px] hidden sm:block">
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">{t('product.variantBarcodeLabel')}</label>
                            <input className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm outline-none focus:border-blue-500 focus:bg-white transition-colors" value={v.barcode || ''} onChange={e => { const nv = [...form.variants]; nv[idx].barcode = e.target.value; setForm({ ...form, variants: nv }); }} placeholder={t('product.autoPlaceholder')} />
                          </div>
                          <div className="w-[64px]">
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">{t('product.variantImageLabel')}</label>
                            {v.image_url ? (
                              <div className="relative w-[44px] h-[34px]">
                                <img src={imgSrc(v.image_url)} alt="" className="w-[44px] h-[34px] rounded-lg object-cover border border-slate-200" />
                                <button type="button" title={t('product.variantImageRemove')}
                                  onClick={() => { const nv = [...form.variants]; nv[idx] = { ...nv[idx], image_url: '' }; setForm({ ...form, variants: nv }); }}
                                  className="absolute -top-1.5 -right-2 bg-white border border-slate-200 text-slate-500 hover:text-red-600 rounded-full w-4 h-4 text-[10px] leading-none flex items-center justify-center">×</button>
                              </div>
                            ) : (
                              <label title={t('product.variantImageAdd')} className="w-[44px] h-[34px] rounded-lg border border-dashed border-slate-300 bg-slate-50 hover:border-blue-500 text-slate-400 hover:text-blue-600 flex items-center justify-center cursor-pointer">
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={async e => {
                                  const f = e.target.files?.[0]; e.target.value = '';
                                  if (!f) return;
                                  try {
                                    const data = await uploadProductImage(f, false);
                                    setForm(prev => { const nv = [...prev.variants]; nv[idx] = { ...nv[idx], image_url: data.url }; return { ...prev, variants: nv }; });
                                  } catch (err) { toast.error(err.response?.data?.detail || t('product.imageUploadError')); }
                                }} />
                              </label>
                            )}
                          </div>
                          <div className="w-[96px]">
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">{t('product.variantStockLabel')}</label>
                            <input type="text" inputMode="decimal" disabled={!!v._multiWh}
                              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm outline-none focus:border-blue-500 focus:bg-white transition-colors disabled:text-slate-400"
                              value={v._multiWh ? fmt(v._stock || 0) : (v.quantity ?? '')}
                              onChange={e => { const nv = [...form.variants]; nv[idx] = { ...nv[idx], quantity: e.target.value.replace(/[^0-9.]/g, '') }; setForm({ ...form, variants: nv }); }}
                              placeholder="0" />
                          </div>
                          {v._multiWh && (
                            <div className="w-full text-xs text-slate-500 -mt-1">{t('product.variantStockHint')}</div>
                          )}
                          {modal === 'edit' && v.id && !v._multiWh && v.quantity !== '' && String(v.quantity) !== String(v._qty0) && (
                            <div className="w-full text-xs font-semibold text-amber-700 -mt-1">{t('product.variantStockChanged', { from: fmt(Number(v._qty0 || 0)), to: fmt(Number(v.quantity || 0)) })}</div>
                          )}
                        </div>
                      ))}
                      {(!form.variants || form.variants.length === 0) && (
                        <div className="text-center py-6 border-2 border-dashed border-emerald-200 rounded-xl text-emerald-600/70 text-sm font-medium">
                          {t('product.noVariantsYet')}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {selected?.sell_conversions?.length > 0 && form.product_type === 'stock' && (
                  <div className="bg-blue-50/50 p-4 rounded-xl border border-blue-100 mb-2 animate-fadeIn">
                    <h4 className="text-sm font-bold text-blue-900 mb-2">{t('product.componentPartsTitle')}</h4>
                    <div className="flex flex-col gap-1.5">
                      {selected.sell_conversions.map(c => (
                        <div key={c.id} className="text-sm text-blue-700 flex justify-between items-center bg-white px-3 py-1.5 rounded-lg shadow-sm border border-blue-50">
                          <span className="font-medium">{c.sell_product_name}</span>
                          <span className="text-xs font-bold px-2 py-0.5 bg-blue-100 rounded-md">{t('product.ratioLabel')}: {c.ratio}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Name */}
                <Field label={t('product.productName')} required>
                  <input
                    className={`${inputCls} text-base ${!form.name?.trim() && error ? errCls : ''}`}
                    value={form.name}
                    onChange={e => setForm({ ...form, name: e.target.value })}
                    placeholder={t('product.productNamePlaceholder')}
                  />
                </Field>

                {/* ── PRICES BLOCK (Moved from below) ── */}
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-5 shadow-sm space-y-4">
                  <div className="border-b border-slate-200 pb-3 flex items-center justify-between gap-2 flex-wrap">
                    <h4 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                      <svg className="w-5 h-5 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                      {t('product.pricesAndProfitTitle')}
                    </h4>
                    {form.product_type !== 'sell' && !restOn && (
                      <button
                        type="button"
                        onClick={() => setBoxCalc(b => ({ ...b, open: !b.open }))}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${boxCalc.open
                            ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                          }`}
                      >
                        <Box className="w-3.5 h-3.5" />
                        {boxCalc.open
                          ? tf('boxCalc.hideBtn', "Quti hisobini yopish")
                          : tf('boxCalc.openBtn', "Quti (karobka) bo'yicha hisoblash")}
                      </button>
                    )}
                  </div>

                  {/* Quti / karobka bo'yicha hisoblash (faqat tugma bosilganda ochiladi) */}
                  {form.product_type !== 'sell' && !restOn && boxCalc.open && (() => {
                    const bpk = { ...emptyPack, big_qty: boxCalc.big_qty ?? '', mid_qty: boxCalc.mid_qty ?? '' };
                    const bL = packLevels(bpk);
                    const bPr = bL.top && boxCalc.sale_price ? packPrices(bpk, boxCalc.sale_price, packRound) : null;
                    const bCostUnit = bL.top && boxCalc.cost_price ? packPrices(bpk, boxCalc.cost_price, packRound).unit : null;
                    const hasInnerBox = Number(boxCalc.big_qty) > 1;
                    const bxInp = "h-10 px-3 border border-emerald-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 w-full bg-white";
                    const bxLbl = "block text-[11px] font-bold text-emerald-800 mb-1 truncate";
                    return (
                      <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-xs font-bold text-emerald-800">
                            {tf('boxCalc.title', "Quti (karobka) bo'yicha hisoblash — ixtiyoriy")}
                          </span>
                          <span className="text-[11px] text-emerald-700">
                            {tf('boxCalc.hint', "1 quti narxi va ichidagi dona sonini kiritsangiz, 1 dona narxi va jami qoldiq avto to'ldiriladi")}
                          </span>
                        </div>
                        <div className={`grid grid-cols-2 ${modal === 'add' ? 'sm:grid-cols-5' : 'sm:grid-cols-4'} gap-2.5`}>
                          <div>
                            <label className={bxLbl}>{tf('boxCalc.boxSalePrice', '1 quti sotuv narxi')}</label>
                            <input type="text" inputMode="decimal" className={bxInp}
                              value={fmtPrice(boxCalc.sale_price)}
                              onChange={e => updateBoxCalc('sale_price', parsePrice(e.target.value))}
                              placeholder="100 000" />
                          </div>
                          <div>
                            <label className={bxLbl}>{tf('boxCalc.boxCostPrice', '1 quti tan narxi')}</label>
                            <input type="text" inputMode="decimal" className={bxInp}
                              value={fmtPrice(boxCalc.cost_price)}
                              onChange={e => updateBoxCalc('cost_price', parsePrice(e.target.value))}
                              placeholder="0" />
                          </div>
                          <div>
                            <label className={bxLbl}>{tf('boxCalc.innerBoxCount', 'Quti ichidagi quti soni')}</label>
                            <input type="text" inputMode="numeric" className={bxInp}
                              value={boxCalc.big_qty}
                              onChange={e => updateBoxCalc('big_qty', e.target.value.replace(/[^0-9]/g, ''))}
                              placeholder={tf('boxCalc.optional', 'Ixtiyoriy (masalan: 5)')} />
                          </div>
                          <div>
                            <label className={bxLbl}>
                              {hasInnerBox
                                ? tf('boxCalc.piecesPerInnerBox', 'Ichki qutidagi dona soni')
                                : tf('boxCalc.piecesPerBox', 'Quti ichidagi dona soni')}
                            </label>
                            <input type="text" inputMode="numeric" className={bxInp}
                              value={boxCalc.mid_qty}
                              onChange={e => updateBoxCalc('mid_qty', e.target.value.replace(/[^0-9]/g, ''))}
                              placeholder="10" />
                          </div>
                          {modal === 'add' && (
                            <div>
                              <label className={bxLbl}>{tf('boxCalc.boxStockCount', 'Quti soni (qoldiq)')}</label>
                              <input type="text" inputMode="numeric" className={bxInp}
                                value={boxCalc.stock_big}
                                onChange={e => updateBoxCalc('stock_big', e.target.value.replace(/[^0-9]/g, ''))}
                                placeholder="1" />
                            </div>
                          )}
                        </div>
                        {bL.top && (
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs font-semibold text-emerald-900">
                            <span>
                              {bL.bigQty && bL.midQty
                                ? `1 quti = ${bL.bigQty} ichki quti = ${bL.topRatio} ${form.unit || 'dona'}`
                                : `1 quti = ${bL.topRatio} ${form.unit || 'dona'}`}
                            </span>
                            {bPr?.mid != null && (
                              <span>· {tf('boxCalc.innerBoxPrice', '1 ichki quti')}: <strong>{fmt(bPr.mid)}</strong></span>
                            )}
                            {bPr?.unit != null && (
                              <span>· {tf('boxCalc.unitSalePrice', '1 dona sotuv')}: <strong>{fmt(bPr.unit)}</strong></span>
                            )}
                            {bCostUnit != null && (
                              <span>· {tf('boxCalc.unitCostPrice', '1 dona tan narx')}: <strong>{fmt(bCostUnit)}</strong></span>
                            )}
                            {modal === 'add' && Number(form.initial_stock) > 0 && (
                              <span>· {tf('boxCalc.totalStock', 'Jami qoldiq')}: <strong>{fmt(form.initial_stock)} {form.unit || 'dona'}</strong></span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                  {/* Prices — each field has its own currency dropdown */}
                  <div className="space-y-4">
                    {/* Row 1: Tan + Ulgurji */}
                    {restOn && form.item_kind === 'dish' && (
                      <p className="text-xs text-slate-600 bg-white border border-slate-200 rounded-lg px-3 py-2">
                        {tf('restProd.dishCostHint2', "Taom tannarxi tarkibidan hisoblanadi: quyidagi Tarkib bo'limida ingredientlarni biriktiring.")}
                      </p>
                    )}
                    <div className={`grid grid-cols-1 ${restOn ? '' : 'sm:grid-cols-2'} gap-4`}>
                      {/* Tan narxi */}
                      {!(restOn && form.item_kind === 'dish') && <div>
                        <label className="block text-sm font-semibold text-slate-600 mb-1.5">{t('product.costPriceLabel')}</label>
                        <div className="flex rounded-lg border border-slate-200 focus-within:ring-2 focus-within:ring-blue-500 bg-white shadow-sm">
                          <input type="text" inputMode="decimal"
                            className="flex-1 min-w-0 px-3 py-3 text-base font-medium focus:outline-none bg-transparent rounded-l-lg"
                            value={fmtPrice(form.cost_price)}
                            onChange={e => setForm({ ...form, cost_price: parsePrice(e.target.value) })}
                            placeholder="0" />
                          <CurrencyDropdown
                            value={form.cost_price_cur}
                            onChange={v => setForm({ ...form, cost_price_cur: v })}
                            currencies={currencies}
                          />
                        </div>
                        {form.cost_price_cur && (() => {
                          const cur = currencies.find(c => String(c.id) === form.cost_price_cur);
                          return cur && form.cost_price ? (
                            <p className="text-xs text-amber-600 mt-1.5 font-medium">≈ {fmt(Math.round(Number(form.cost_price) * Number(cur.rate)))} {t('common.sum')}</p>
                          ) : null;
                        })()}
                      </div>}

                      {/* Ulgurji narxi */}
                      {!restOn && <div>
                        <label className="block text-sm font-semibold text-slate-600 mb-1.5">{t('product.wholesalePriceLabel')}</label>
                        <div className="flex rounded-lg border border-slate-200 focus-within:ring-2 focus-within:ring-blue-500 bg-white shadow-sm">
                          <input type="text" inputMode="decimal"
                            className="flex-1 min-w-0 px-3 py-3 text-base font-medium focus:outline-none bg-transparent rounded-l-lg"
                            value={fmtPrice(form.wholesale_price)}
                            onChange={e => setForm({ ...form, wholesale_price: parsePrice(e.target.value) })}
                            placeholder="—" />
                          <CurrencyDropdown
                            value={form.wholesale_price_cur}
                            onChange={v => setForm({ ...form, wholesale_price_cur: v })}
                            currencies={currencies}
                          />
                        </div>
                        {form.wholesale_price_cur && (() => {
                          const cur = currencies.find(c => String(c.id) === form.wholesale_price_cur);
                          return cur && form.wholesale_price ? (
                            <p className="text-xs text-amber-600 mt-1.5 font-medium">≈ {fmt(Math.round(Number(form.wholesale_price) * Number(cur.rate)))} {t('common.sum')}</p>
                          ) : null;
                        })()}
                      </div>}
                    </div>

                    {/* Row 2: Chakana (full width — most important price) */}
                    {!(restOn && ['ingredient', 'semi'].includes(form.item_kind)) && <div>
                      <label className="block text-sm font-semibold text-slate-600 mb-1.5">
                        {restOn ? tf('restProd.salePrice', 'Sotuv narxi (menyu narxi)') : t('product.retailPriceLabel')} <span className="text-red-500">*</span>
                        {!restOn && <span className="ml-2 text-xs font-normal text-slate-400">{t('product.mainSalePrice')}</span>}
                      </label>
                      <div className={`flex rounded-lg border focus-within:ring-2 focus-within:ring-blue-500 bg-white shadow-sm ${(form.sale_price === '' || form.sale_price === null) && error ? 'border-red-400 ring-1 ring-red-400' : 'border-slate-300'
                        }`}>
                        <input type="text" inputMode="decimal"
                          className="flex-1 min-w-0 px-3 py-3 text-base font-medium text-slate-800 focus:outline-none bg-transparent rounded-l-lg"
                          value={fmtPrice(form.sale_price)}
                          onChange={e => setForm({ ...form, sale_price: parsePrice(e.target.value) })}
                          placeholder="0" />
                        <CurrencyDropdown
                          value={form.sale_price_cur}
                          onChange={v => setForm({ ...form, sale_price_cur: v })}
                          currencies={currencies}
                        />
                      </div>
                      {form.sale_price_cur && (() => {
                        const cur = currencies.find(c => String(c.id) === form.sale_price_cur);
                        return cur && form.sale_price ? (
                          <p className="text-sm text-blue-600 mt-2 font-bold">≈ {fmt(Math.round(Number(form.sale_price) * Number(cur.rate)))} {t('common.sum')}</p>
                        ) : null;
                      })()}
                    </div>}
                  </div>

                  {/* UZS preview & Margin hint combined */}
                  {((form.cost_price_cur || form.sale_price_cur || form.wholesale_price_cur) && (form.cost_price || form.sale_price || form.wholesale_price)) && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-blue-50/50 p-4 rounded-xl border border-blue-100">
                      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-blue-900">
                        <span className="font-bold flex items-center gap-1.5">
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" /></svg>
                          {t('product.uzsPreview')}
                        </span>
                        {form.cost_price && <span>{t('product.costShort')} <strong>{fmt(Math.round(Number(form.cost_price) * getRate(form.cost_price_cur)))}</strong></span>}
                        {form.wholesale_price && <span>{t('product.wholesaleShort')} <strong>{fmt(Math.round(Number(form.wholesale_price) * getRate(form.wholesale_price_cur)))}</strong></span>}
                        {form.sale_price && <span>{t('product.retailShort')} <strong>{fmt(Math.round(Number(form.sale_price) * getRate(form.sale_price_cur)))}</strong></span>}
                      </div>
                      {form.cost_price && form.sale_price && Number(form.sale_price) > 0 && (() => {
                        const costUZS = Number(form.cost_price) * getRate(form.cost_price_cur);
                        const saleUZS = Number(form.sale_price) * getRate(form.sale_price_cur);
                        return (
                          <div className="shrink-0 text-sm bg-white px-3 py-1.5 rounded-lg border border-blue-100 shadow-sm text-blue-700 font-medium">
                            {t('product.marginLabel')}: <strong>{(((saleUZS - costUZS) / saleUZS) * 100).toFixed(1)}%</strong>
                            &nbsp;|&nbsp; {t('product.profitLabel')}: <strong>{fmt(Math.round(saleUZS - costUZS))} {t('common.sum')}</strong>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>

                {/* Restoran: taom / yarim tayyor tarkibi (yangi va tahrirlanayotgan mahsulotda) */}
                {restOn && ['dish', 'semi'].includes(form.item_kind) && (
                  <RecipeEditor key={modal === 'edit' ? `e${selected?.id}` : 'new'} productId={modal === 'edit' ? selected?.id : null}
                    kind={form.item_kind} unit={form.unit} salePrice={form.sale_price} stateRef={recipeRef} tf={tf} />
                )}

                {/* T4.3: filial narxlari (faqat tahrirda, rahbariyat uchun) */}
                {modal === 'edit' && selected?.id && form.product_type !== 'sell' && BRANCH_PRICE_ROLES.includes(String(authUser?.role?.value ?? authUser?.role ?? '')) && (
                  <BranchPricesSection productId={selected.id} />
                )}

                {/* Stock (Yuqoriga ko'chirildi) */}
                {form.product_type !== 'sell' && !(restOn && ['dish', 'modifier'].includes(form.item_kind)) && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                    {modal === 'add' && (
                      <>
                        <Field label={t('product.initialStock')}>
                          <input type="text" inputMode="decimal" className={`${inputCls} text-base`}
                            value={form.initial_stock}
                            onChange={e => setForm({ ...form, initial_stock: e.target.value.replace(/[^0-9.]/g, '') })}
                            placeholder="0" />
                        </Field>
                        <Field label={t('product.whichWarehouseLabel')} required={Number(form.initial_stock) > 0}>
                          <select
                            className={`${inputCls} ${Number(form.initial_stock) > 0 && !form.initial_warehouse_id ? errCls : ''}`}
                            value={form.initial_warehouse_id}
                            onChange={e => setForm({ ...form, initial_warehouse_id: e.target.value })}
                          >
                            <option value="">{t('product.selectWarehouseOption')}</option>
                            {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                          </select>
                          {Number(form.initial_stock) > 0 && !form.initial_warehouse_id && (
                            <p className="text-xs text-red-500 mt-1">⚠ {t('product.warehouseRequiredHint')}</p>
                          )}
                        </Field>
                      </>
                    )}
                    {modal === 'edit' && (
                      /* Tahrirda qoldiq faqat o'qish uchun — omborlar kesimida (STOCK-01) */
                      <div className="col-span-2 sm:col-span-3">
                        <Field label={t('product.stockByWarehouse')}>
                          <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
                            <table className="w-full text-sm">
                              <tbody>
                                {(selected?.warehouse_stocks || []).map((ws, idx) => (
                                  <tr key={`${ws.warehouse_id ?? idx}-${ws.variant_id ?? 0}`} className="border-b border-slate-100 bg-white">
                                    <td className="px-3 py-1.5 text-slate-600">{ws.warehouse_name}{ws.variant_name ? <span className="font-semibold text-slate-800"> · {ws.variant_name}</span> : null}</td>
                                    <td className="px-3 py-1.5 text-right font-semibold text-slate-800">{fmt(ws.quantity)} {form.unit}</td>
                                  </tr>
                                ))}
                                <tr>
                                  <td className="px-3 py-1.5 font-semibold text-slate-700">{t('product.currentStockLabel')}</td>
                                  <td className="px-3 py-1.5 text-right font-black text-slate-900">{fmt(selected?.stock_quantity || 0)} {form.unit}</td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                          <p className="text-xs text-slate-500 mt-1">{t('product.stockEditHint')}</p>
                        </Field>
                      </div>
                    )}
                    <Field label={t('product.minStockLabel')}>
                      <input type="text" inputMode="decimal" className={`${inputCls} text-base`}
                        value={form.min_stock}
                        onChange={e => setForm({ ...form, min_stock: e.target.value.replace(/[^0-9.]/g, '') })}
                        placeholder="0" />
                    </Field>
                    {!restOn && <Field label={t('product.maxStock')}>
                      <input type="text" inputMode="decimal" className={`${inputCls} text-base`}
                        value={form.max_stock}
                        onChange={e => setForm({ ...form, max_stock: e.target.value.replace(/[^0-9.]/g, '') })}
                        placeholder={t('product.maxStockPlaceholder')} />
                    </Field>}
                    {modal !== 'add' && <div />}
                  </div>
                )}

                {/* Brand */}
                {!restOn && <Field label={t('product.brandLabel')} hint={t('product.brandHint')}>
                  <input
                    className={inputCls}
                    value={form.brand}
                    onChange={e => setForm({ ...form, brand: e.target.value })}
                    placeholder={t('product.brandPlaceholder')}
                  />
                </Field>}

                {/* Barcode + SKU + Kod */}
                <div className="space-y-3">
                  <div className="flex w-full flex-col xl:flex-row gap-4">
                    <div className="flex w-full gap-4">
                      <div className="w-full">
                        <Field label={t('product.skuLabel')} hint={t('product.skuHint')}>
                          <input className={inputCls} value={form.sku}
                            onChange={e => setForm({ ...form, sku: e.target.value })} placeholder={t('product.skuPlaceholder')} />
                        </Field>
                      </div>
                      <div className="w-full">
                        <Field label={t('product.primaryCustomCodeLabel')} hint={t('product.customCodeHint')}>
                          <input className={inputCls} value={form.product_code}
                            onChange={e => setForm({ ...form, product_code: e.target.value })} placeholder={t('product.optionalPlaceholder')} />
                        </Field>
                      </div>
                    </div>

                    {isScaleUnit(form.unit) && !restOn && (
                      <div className="w-full">
                        <Field label={tf('product.pluCode', 'PLU kodi (1-99999)')} hint={tf('product.pluHint', "Tarozi kodi; bo'sh qoldirilsa avtomatik beriladi")}>
                          <input className={`${inputCls} font-mono`} type="number" inputMode="numeric" min={1} max={99999}
                            value={form.plu_code ?? ''}
                            onChange={e => setForm({ ...form, plu_code: e.target.value })} placeholder="1-99999" />
                        </Field>
                      </div>
                    )}

                    <div className="sm:col-span-6 w-full">
                      <Field label={t('product.primaryBarcodeLabel')} required={!restOn}>
                        <div className="flex gap-2">
                          <select
                            className="px-2 py-3 border border-slate-200 rounded-lg text-xs font-semibold bg-wxhite focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-700 shrink-0"
                            value={form.barcode_format}
                            onChange={e => setForm({ ...form, barcode_format: e.target.value, barcode: genBarcodeByFormat(e.target.value) })}
                          >
                            {BARCODE_FORMATS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                          </select>
                          <input
                            className={`${inputCls} flex-1 font-mono text-base ${!form.barcode?.trim() && error ? errCls : ''}`}
                            value={form.barcode}
                            type='text'
                            inputMode='numeric'
                            onChange={async e => {
                              const val = e.target.value.replace(/[^0-9]/g, '');
                              setForm(f => ({ ...f, barcode: val }));
                              if (val && val.length >= 8) { // To'g'ri bo'yi yetarli bo'lganda so'rov
                                try {
                                  const { data } = await api.get(`/mxik/barcode/${val}`);
                                  if (data && data.mxik_name) {
                                    setForm(f => ({ ...f, barcode: val, name: data.mxik_name }));
                                    setMxikCode(data.mxik_code)
                                    if (data.parent_code) {
                                      setBarcodeInput(data.parent_code);
                                    }
                                    toast.success(t('product.dataLoadedMsg'), { position: "top-right" })
                                  }
                                } catch {
                                  // e'tiborga olinmaydi
                                }
                              }
                            }}
                            placeholder="12345678"
                          />
                          <button type="button" onClick={() => setForm({ ...form, barcode: genBarcodeByFormat(form.barcode_format) })}
                            title={t('product.newBarcodeTitle')}
                            className="px-4 py-3 bg-blue-50 hover:bg-blue-100 text-blue-600 rounded-lg transition-colors shrink-0">
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                            </svg>
                          </button>
                        </div>
                      </Field>
                    </div>
                  </div>

                  {/* Extra barcodes */}
                  <div className="border border-slate-200 rounded-lg p-4 space-y-2">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm font-semibold text-slate-600">{t('product.extraBarcodesLabel')}</span>
                      <button
                        type="button"
                        onClick={() => setForm(f => ({ ...f, extra_barcodes: [...(f.extra_barcodes || []), ''] }))}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-600 text-xs font-semibold rounded-lg transition-colors"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                        {t('product.addBarcodeAction')}
                      </button>
                    </div>
                    {(form.extra_barcodes || []).length === 0 ? (
                      <p className="text-xs text-slate-400 py-1">{t('product.noExtraBarcodesYet')}</p>
                    ) : (
                      (form.extra_barcodes || []).map((bc, idx) => (
                        <div key={idx} className="flex gap-2 items-center">
                          <span className="text-xs text-slate-400 font-mono w-5 shrink-0">{idx + 2}.</span>
                          <input
                            id={`extra-bc-${idx}`}
                            className="flex-1 px-3 py-2 border border-slate-200 rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                            value={bc}
                            autoFocus={idx === (form.extra_barcodes || []).length - 1 && bc === ''}
                            onChange={e => {
                              const updated = [...(form.extra_barcodes || [])];
                              updated[idx] = e.target.value;
                              setForm(f => ({ ...f, extra_barcodes: updated }));
                            }}
                            onKeyDown={e => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                e.stopPropagation();
                                // Scanner Enter — add new empty row and focus it
                                if (bc.trim()) {
                                  setForm(f => {
                                    const next = [...(f.extra_barcodes || [])];
                                    if (idx === next.length - 1) next.push('');
                                    return { ...f, extra_barcodes: next };
                                  });
                                  setTimeout(() => {
                                    document.getElementById(`extra-bc-${idx + 1}`)?.focus();
                                  }, 30);
                                }
                              }
                            }}
                            placeholder={t('product.scanBarcodePlaceholder')}
                          />
                          <button
                            type="button"
                            onClick={() => setForm(f => ({ ...f, extra_barcodes: f.extra_barcodes.filter((_, i) => i !== idx) }))}
                            className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors shrink-0"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </button>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Extra product codes */}
                  <div className="border border-blue-100 rounded-lg p-4 space-y-2 bg-blue-50/30">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm font-semibold text-slate-600">{t('product.extraCodesLabel')}</span>
                      <button
                        type="button"
                        onClick={() => setForm(f => ({ ...f, extra_product_codes: [...(f.extra_product_codes || []), ''] }))}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-600 text-xs font-semibold rounded-lg transition-colors border border-blue-200"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                        {t('product.addCodeAction')}
                      </button>
                    </div>
                    {(form.extra_product_codes || []).length === 0 ? (
                      <p className="text-xs text-slate-400 py-1">{t('product.noExtraCodesYet')}</p>
                    ) : (
                      (form.extra_product_codes || []).map((pc, idx) => (
                        <div key={idx} className="flex gap-2 items-center">
                          <span className="text-xs text-slate-400 font-mono w-5 shrink-0">{idx + 1}.</span>
                          <input
                            id={`extra-pc-${idx}`}
                            className="flex-1 px-3 py-2 border border-blue-200 rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                            value={pc}
                            autoFocus={idx === (form.extra_product_codes || []).length - 1 && pc === ''}
                            onChange={e => {
                              const updated = [...(form.extra_product_codes || [])];
                              updated[idx] = e.target.value;
                              setForm(f => ({ ...f, extra_product_codes: updated }));
                            }}
                            onKeyDown={e => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                e.stopPropagation();
                                if (pc.trim()) {
                                  setForm(f => {
                                    const next = [...(f.extra_product_codes || [])];
                                    if (idx === next.length - 1) next.push('');
                                    return { ...f, extra_product_codes: next };
                                  });
                                  setTimeout(() => document.getElementById(`extra-pc-${idx + 1}`)?.focus(), 30);
                                }
                              }
                            }}
                            placeholder={t('product.enterCustomCodePlaceholder')}
                          />
                          <button
                            type="button"
                            onClick={() => setForm(f => ({ ...f, extra_product_codes: f.extra_product_codes.filter((_, i) => i !== idx) }))}
                            className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors shrink-0"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="flex gap-4 w-full">
                  <div className="sm:col-span-6 relative w-full">
                    <Field label={t('product.mxikCodeLabel')} required={pharmacyOn}>
                      <input type="text" inputMode="numeric" value={mxikCode} onChange={(e) => setMxikCode(e.target.value.replace(/[^0-9]/g, ''))} className={inputCls} placeholder={t('product.mxikCodePlaceholder')} />
                    </Field>
                  </div>
                  <div className="sm:col-span-6 w-full">
                    <Field label={t('product.parentCodeLabel')}>
                      <input type="text" inputMode="numeric" value={barcode_input} onChange={(e) => setBarcodeInput(e.target.value.replace(/[^0-9]/g, ''))} className={inputCls} placeholder={t('product.mxikCodePlaceholder')} />
                    </Field>
                  </div>
                </div>

                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={!!form.requires_marking}
                    onChange={(e) => setForm({ ...form, requires_marking: e.target.checked })}
                    className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
                  />
                  <span className="text-sm font-medium text-slate-700">{t('product.requiresMarkingLabel')}</span>
                  <span className="text-xs text-slate-400">{t('product.requiresMarkingHint')}</span>
                </label>
              </div>

              {/* ── RIGHT: details (1/3) ── */}
              <div className="md:col-span-1 space-y-5">

                {/* Images */}
                <Field label={t('product.images')}>
                  <ImageUploadZone
                    images={form.images}
                    onAdd={handleImageFile}
                    onRemove={removeImage}
                    onReplace={replaceImage}
                    uploading={imgUploading > 0}
                  />
                </Field>

                {/* Restoran: sex (oshxona tiketi va KDS shu sexga) */}
                {restOn && ['dish', 'goods'].includes(form.item_kind) && (
                  <Field label={tf('restProd.station', 'Sex')} hint={tf('restProd.stationHint', "Bo'sh: kategoriya sexi. Oshxona tiketi va oshxona ekrani shu sexga chiqadi")}>
                    <select className={inputCls} value={form.station_id || ''} onChange={e => setForm({ ...form, station_id: e.target.value })}>
                      <option value="">{tf('restProd.stationAuto', 'Kategoriya bo\'yicha')}</option>
                      {stations.filter(st => st.is_active !== false).map(st => <option key={st.id} value={st.id}>{st.name}</option>)}
                    </select>
                  </Field>
                )}

                {/* Bin location */}
                {!restOn && <Field label={t('product.binLocationLabel')} hint={t('product.binLocationHint')}>
                  <div className="flex gap-2">
                    <select className={`${inputCls} flex-1`} value={form.bin_location}
                      onChange={e => setForm({ ...form, bin_location: e.target.value })}>
                      <option value="">{t('product.selectOption')}</option>
                      {binLocations.map(b => (
                        <option key={b.id} value={b.code}>{b.code}{b.label ? ` — ${b.label}` : ''}</option>
                      ))}
                    </select>
                    <button type="button" onClick={openAddBl}
                      title={t('product.addBinTitle')}
                      className="px-3 py-3 bg-slate-100 hover:bg-blue-100 text-slate-600 hover:text-blue-600 rounded-xl transition-colors shrink-0">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
                      </svg>
                    </button>
                  </div>
                </Field>}

                {/* Weight + Dimensions */}
                {!restOn && <div className="grid grid-cols-2 gap-3">
                  <Field label={t('product.weight')}>
                    <input type="text" inputMode="decimal" className={inputCls}
                      value={form.weight}
                      onChange={e => setForm({ ...form, weight: e.target.value.replace(/[^0-9.]/g, '') })}
                      placeholder="0.000" />
                  </Field>
                  <Field label={t('product.dimensions')}>
                    <input className={inputCls} value={form.dimensions}
                      onChange={e => setForm({ ...form, dimensions: e.target.value })} placeholder="UxBxH" />
                  </Field>
                </div>}

                {/* Status */}
                <Field label={t('admin.dict.status') || 'Holat'}>
                  <select className={inputCls} value={form.status}
                    onChange={e => setForm({ ...form, status: e.target.value })}>
                    <option value="active">{t('admin.dict.active') || 'Faol'}</option>
                    <option value="inactive">{t('admin.dict.inactive') || 'Nofaol'}</option>
                    <option value="archived">{t('product.archived')}</option>
                  </select>
                </Field>

                {/* Category + Unit (Yuqoriga ko'chirildi) */}
                <div className="flex flex-col gap-4">
                  <Field label={t('admin.dict.category') || 'Kategoriya'}>
                    <div className="flex gap-2">
                      <select className={`${inputCls} flex-1`} value={form.category_id}
                        onChange={e => setForm({ ...form, category_id: e.target.value })}>
                        <option value="">{t('product.noCategory')}</option>
                        {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                      <button
                        type="button"
                        title={t('product.addCategoryTitle')}
                        onClick={() => { openAddCat(); }}
                        className="shrink-0 cursor-pointer w-11 h-11 flex items-center justify-center bg-blue-50 hover:bg-blue-100 text-blue-600 font-bold text-xl rounded-xl border-2 border-blue-100 hover:border-blue-300 transition-all"
                      >+</button>
                    </div>
                  </Field>
                  <Field label={t('product.unit')}>
                    <select className={inputCls} value={form.unit}
                      onChange={e => setForm({ ...form, unit: e.target.value })}>
                      {(restOn ? REST_UNITS : ['dona', 'kg', 'litr', 'metr']).map(u => (
                        <option key={u} value={u}>{u}</option>
                      ))}
                      {restOn && form.unit && !REST_UNITS.includes(form.unit) && <option value={form.unit}>{form.unit}</option>}
                    </select>
                  </Field>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="flex gap-3 mt-8 pt-6 border-t border-slate-100">
              <button type="button" onClick={closeModal}
                className="flex-1 py-3 border cursor-pointer border-slate-200 text-slate-600 font-semibold text-base rounded-xl hover:bg-slate-50 transition-colors">
                {t('product.cancelAction')}
              </button>
              <button type="submit" disabled={saving}
                className="flex-1 py-3 bg-blue-600 cursor-pointer hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-base rounded-xl transition-colors">
                {saving ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ════ CATEGORY MODAL ════ */}
      {catModal && (
        <Modal title={catModal === 'add' ? t('product.newCategory') : t('product.editCategory')} onClose={closeCatModal} size="sm" z="z-60">
          <form onSubmit={handleSaveCat} className="p-6 space-y-4">
            {restOn && (
              <Field label={t('restMenu.categoryImage')}>
                <ImagePick value={catForm.image_url || ''} onChange={v => setCatForm(f => ({ ...f, image_url: v }))} t={t} />
              </Field>
            )}
            <Field label={t('product.categoryName')} required>
              <input required className={inputCls} value={catForm.name}
                onChange={e => setCatForm({ ...catForm, name: e.target.value })} placeholder={t('product.categoryNamePlaceholder')} />
            </Field>
            <Field label={t('product.parentCategoryOpt')}>
              <select className={inputCls} value={catForm.parent_id}
                onChange={e => setCatForm({ ...catForm, parent_id: e.target.value })}>
                <option value="">{t('product.noParentCategory')}</option>
                {categories.filter(c => !catSelected || c.id !== catSelected.id).map(c => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </Field>
            <Field label={t('product.sortNumber')}>
              <input type="text" inputMode="numeric" className={inputCls} value={catForm.sort_order}
                onChange={e => setCatForm({ ...catForm, sort_order: e.target.value.replace(/[^0-9]/g, '') })} />
            </Field>

            <label className="flex items-center gap-3 p-3 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer hover:bg-slate-100 transition-colors">
              <input type="checkbox" className="w-5 h-5 text-blue-600 rounded border-slate-300 focus:ring-blue-600 focus:ring-2"
                checked={catForm.is_perishable || false}
                onChange={e => setCatForm({ ...catForm, is_perishable: e.target.checked })} />
              <div className="flex flex-col">
                <span className="text-sm font-semibold text-slate-800">{t('product.expiryRequiredLabel')}</span>
                <span className="text-xs text-slate-500">{t('product.expiryRequiredHint')}</span>
              </div>
            </label>

            {catError && <div className="px-4 py-3 bg-red-50 border border-red-200 text-red-600 text-sm rounded-xl">{catError}</div>}
            <div className="flex gap-3 pt-1">
              <button type="button" onClick={closeCatModal}
                className="flex-1 py-2.5 border border-slate-200 text-slate-600 font-medium text-sm rounded-xl hover:bg-slate-50 transition-colors">{t('common.cancel')}</button>
              <button type="submit" disabled={catSaving}
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-semibold text-sm rounded-xl transition-colors">
                {catSaving ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ════ BIN LOCATION MODAL ════ */}
      {blModal && (
        <Modal title={blModal === 'add' ? t('product.newBinLocation') : t('product.editBinLocation')} onClose={closeBlModal} size="sm" z="z-60">
          <form onSubmit={handleSaveBl} className="p-6 space-y-4">
            <Field label={t('product.binCode')} required hint={t('product.binCodeHint')}>
              <input required className={inputCls} value={blForm.code}
                onChange={e => setBlForm({ ...blForm, code: e.target.value.toUpperCase() })}
                placeholder="A-01" />
            </Field>
            <Field label={t('product.warehouse')}>
              <select className={inputCls} value={blForm.warehouse_id || ''}
                onChange={e => setBlForm({ ...blForm, warehouse_id: e.target.value })}>
                <option value="">{t('common.allWarehouses')}</option>
                {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </Field>
            <Field label={t('product.binDescLabel')}>
              <input className={inputCls} value={blForm.label}
                onChange={e => setBlForm({ ...blForm, label: e.target.value })}
                placeholder={t('product.binDescPlaceholder')} />
            </Field>
            {blError && <div className="px-4 py-3 bg-red-50 border border-red-200 text-red-600 text-sm rounded-xl">{blError}</div>}
            <div className="flex gap-3 pt-1">
              <button type="button" onClick={closeBlModal}
                className="flex-1 py-2.5 border border-slate-200 text-slate-600 font-medium text-sm rounded-xl hover:bg-slate-50 transition-colors">{t('common.cancel')}</button>
              <button type="submit" disabled={blSaving}
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-semibold text-sm rounded-xl transition-colors">
                {blSaving ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ════ HISTORY MODAL ════ */}
      {histProduct && (
        <Modal title={`${t('product.historyTitle')} ${histProduct.name}`} onClose={closeHistory} size="lg">
          <div className="p-6">
            <div className="flex items-center gap-4 p-4 bg-slate-50 rounded-xl mb-5">
              {((Array.isArray(histProduct.images) && histProduct.images[0]) || histProduct.image_url) ? (
                <img
                  src={(histProduct.images?.[0] || histProduct.image_url).startsWith('/static')
                    ? BASE_URL + (histProduct.images?.[0] || histProduct.image_url)
                    : (histProduct.images?.[0] || histProduct.image_url)}
                  alt="" className="w-14 h-14 rounded-xl object-cover shrink-0 border border-slate-200" />
              ) : (
                <div className="w-14 h-14 rounded-xl bg-blue-100 flex items-center justify-center shrink-0">
                  <svg className="w-7 h-7 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                  </svg>
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-slate-800 truncate">{histProduct.name}</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {t('product.barcodeLabel')}: <span className="font-mono">{histProduct.barcode}</span>
                  &nbsp;·&nbsp; SKU: {histProduct.sku}
                  {histProduct.bin_location && <>&nbsp;·&nbsp; {t('product.binLocationLabel')}: <span className="font-medium">{histProduct.bin_location}</span></>}
                  &nbsp;·&nbsp; {t('product.stock')}: <span className="font-bold text-blue-600">{fmt(histProduct.stock_quantity)} {histProduct.unit}</span>
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-xs text-slate-400">{t('product.retailShortLabel')}</div>
                <div className="text-lg font-bold text-slate-800">{fmt(histProduct.sale_price)} {t('common.sum')}</div>
              </div>
            </div>

            {histLoading ? (
              <div className="flex justify-center py-10">
                <div className="w-7 h-7 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
              </div>
            ) : history.length === 0 ? (
              <div className="text-center py-10 text-slate-400 text-sm">{t('common.noData')}</div>
            ) : (
              <div>
                <div className="flex items-center justify-between mb-3">
                  <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    {t('product.historyMovement')} {history.length} {t('product.historyOperations')}
                  </div>
                  <div className="text-xs text-slate-400 font-semibold">
                    {t('product.currentStock')} <span className="text-blue-600 font-bold">{fmt(histProduct.stock_quantity)} {histProduct.unit}</span>
                  </div>
                </div>
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="min-w-full text-sm">
                    <thead className="bg-slate-50">
                      <tr>
                        {[t('product.thDateTime'), t('product.thOperation'), t('product.thPrevStock'), t('product.thChange'), t('product.thNewStock'), t('product.thReasonInfo')].map(h => (
                          <th key={h} className="px-3 py-2.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {history.map((m, i) => {
                        const meta = movTypeMeta[m.type] || { label: m.type, cls: 'bg-slate-100 text-slate-600' };
                        const delta = Number(m.qty_after) - Number(m.qty_before);
                        const isPos = delta >= 0;

                        // Human-readable reference label
                        const refLabels = {
                          sale: t('product.refSale'),
                          sale_refund: t('product.refSaleRefund'),
                          purchase: t('product.refPurchase'),
                          manual_receive: t('product.refManualReceive'),
                          transfer: t('product.refTransfer'),
                          inventory_count: t('product.refInventoryCount'),
                          adjustment: t('product.refAdjustment'),
                          revision: t('product.refRevision'),
                        };
                        const refLabel = refLabels[m.reference_type] || m.reference_type || '';

                        return (
                          <tr key={m.id || i} className={`transition-colors ${isPos ? 'hover:bg-emerald-50/30' : 'hover:bg-red-50/30'}`}>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <div className="text-xs font-semibold text-slate-700">{new Date(m.created_at).toLocaleDateString('uz-UZ')}</div>
                              <div className="text-xs text-slate-400">{new Date(m.created_at).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</div>
                            </td>
                            <td className="px-3 py-2.5">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${meta.cls}`}>{meta.label}</span>
                            </td>
                            <td className="px-3 py-2.5 font-mono text-sm text-slate-600 text-right whitespace-nowrap">
                              {Number(m.qty_before)} {histProduct.unit}
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              <span className={`text-sm font-bold font-mono ${isPos ? 'text-emerald-600' : 'text-red-500'}`}>
                                {isPos ? '+' : ''}{delta} {histProduct.unit}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 font-mono text-sm font-bold text-slate-800 text-right whitespace-nowrap">
                              {Number(m.qty_after)} {histProduct.unit}
                            </td>
                            <td className="px-3 py-2.5 text-xs text-slate-500 max-w-xs">
                              {refLabel && <span className="font-medium text-slate-600 mr-1">[{refLabel}]</span>}
                              {m.reason || '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}
      {/* BARCODE PRINT MODAL */}
      {printProduct && (
        <BarcodePrintModal product={printProduct} onClose={() => setPrintProduct(null)} />
      )}
      {printProducts && (
        <BarcodePrintModal products={printProducts} onClose={() => setPrintProducts(null)} />
      )}

      {/* ════ BULK ADD MODAL ════ */}
      {bulkAddOpen && (
        <div className="fixed inset-0 z-[60] bg-white flex flex-col">
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-3 border-b border-slate-200 bg-white shadow-sm shrink-0">
            <div className="flex items-center gap-4 xl:gap-3">
              <button onClick={() => setBulkAddOpen(false)} className="p-1.5 cursor-pointer hover:bg-slate-100 rounded-lg text-slate-500">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
              <div>
                <h2 className="text-sm md:text-lg xl:text-2xl font-bold text-slate-800">{t('product.bulkAddProduct')}</h2>
                <p className="text-xs xl:text-sm hidden lg:block text-slate-400 mt-0.5">{t('product.bulkAddDesc')}</p>
              </div>
            </div>
            <div className="flex items-center flex-wrap justify-end gap-y-1 gap-x-2 xl:gap-3">
              {bulkVoice.button}
              <span className="text-[13px] xl:text-base text-slate-500 leading-none font-semibold">{bulkRows.length} {t('product.rowsCount')}</span>
              {restOn && (
                <select value={restBulkKind} onChange={e => setRestBulkKind(e.target.value)} title={tf('restProd.bulkKind', 'Turi')}
                  className="h-9 xl:h-10 px-3 cursor-pointer border border-slate-200 rounded-lg xl:rounded-xl text-sm font-semibold bg-white text-slate-700">
                  {['ingredient', 'goods', 'dish', 'semi'].map(k => <option key={k} value={k}>{tf('restProd.bulkKind', 'Turi')}: {tf(`restProd.kind_${k}`, k)}</option>)}
                </select>
              )}
              {warehouses.length > 0 && (
                <div className="flex items-center gap-2">
                  <label className="text-sm hidden md:block font-semibold text-slate-500 whitespace-nowrap">{t('product.warehouseLabel')}:</label>
                  <select
                    value={bulkWarehouseId}
                    onChange={e => setBulkWarehouseId(e.target.value)}
                    className={`h-9 xl:h-10 px-3 cursor-pointer border rounded-lg xl:rounded-xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white min-w-[160px] ${bulkRows.some(r => Number(r.initial_stock) > 0) && !bulkWarehouseId
                      ? 'border-red-400 ring-1 ring-red-400 text-red-600'
                      : 'border-slate-200 text-slate-700'
                      }`}
                  >
                    <option value="">{t('product.selectWarehouseOption')}</option>
                    {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </div>
              )}
              <button
                onClick={handleBulkAddSave}
                disabled={bulkSaving}
                className="inline-flex items-center gap-2 px-4 xl:px-6 py-1.5 xl:py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-base font-bold rounded-lg xl:rounded-xl transition-colors shadow-md"
              >
                {bulkSaving ? (
                  <><div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />{t('common.saving')}</>
                ) : (
                  <><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>{t('common.save')}</>
                )}
              </button>
            </div>
          </div>

          {bulkVoice.bar}

          {/* Error / Result */}
          {bulkError && (
            <div className="mx-6 mt-3 px-4 py-3 bg-red-50 border border-red-200 text-red-700 text-base font-medium rounded-xl shrink-0">{bulkError}</div>
          )}
          {bulkResult && (
            <div className="mx-6 mt-3 px-4 py-3 bg-emerald-50 border border-emerald-200 text-base rounded-xl shrink-0 flex items-center gap-6">
              <span className="font-bold text-emerald-700 text-lg">{t('product.bulkAddSavedCount', { count: bulkResult.created })}</span>
              {bulkResult.errors.length > 0 && (
                <div className="text-red-600">
                  {bulkResult.errors.slice(0, 3).map((e, i) => (
                    <div key={i}><strong>{e.name}</strong>: {e.error}</div>
                  ))}
                  {bulkResult.errors.length > 3 && <div>+{bulkResult.errors.length - 3} {t('product.moreErrorsSuffix')}</div>}
                </div>
              )}
            </div>
          )}

          {/* Table */}
          <div className="flex-1 p-5">
            <div className="pb-4 overflow-x-clip">
              <div style={{ minWidth: '700px', overflowX: 'auto', paddingBottom: '18px' }}>
                {/* Rows */}
                <div className="xl:space-y-3 max-h-[calc(100vh-200px)] overflow-y-auto">
                  {/* Column headers */}
                  <div className="grid gap-3 mb-1 text-xs xl:text-sm font-extrabold text-slate-600 uppercase tracking-wide px-3"
                    style={{ gridTemplateColumns: '38px 200px 110px 180px 180px 205px 250px 80px 155px 105px 105px 160px 160px 160px' }}>
                    <span>#</span>
                    <span>{t('product.bulkColName')}</span>
                    <span className="text-blue-600">{t('product.bulkColCode')}</span>
                    <span>{t('product.bulkColRetail')}</span>
                    <span>{t('product.wholesalePriceLabel')}</span>
                    <span>{t('product.costPriceLabel')}</span>
                    <span>{t('product.bulkColBarcodes')}</span>
                    <span>{t('product.unit')}</span>
                    <span>{t('product.category')}</span>
                    <span>{t('product.currentStock')}</span>
                    <span>{t('product.bulkColMinStock')}</span>
                    <span>{`Sku (Artikul)`}</span>
                    <span>{t('product.mxikCodeLabel')}</span>
                    <span>{t('product.parentCodeLabel')}</span>
                    <span></span>
                  </div>

                  {bulkRows.map((row, rowIdx) => (
                    <div key={row._key} className="px-4 py-1 pb-5" data-voice-row={row._key}>
                      <div className="grid gap-2 lg:gap-3 items-start"
                        style={{ gridTemplateColumns: '34px 1fr 110px 180px 180px 180px 270px 80px 160px 105px 105px 160px 160px 160px 90px' }}>
                        {/* # */}
                        <div className="flex items-center justify-start h-8 lg:h-10 xl:h-12 text-base font-bold text-slate-400">{rowIdx + 1}</div>

                        {/* Name */}
                        <div>
                          <input
                            data-voice-cell={`${row._key}:name`}
                            className="h-8 lg:h-10 xl:h-12 px-3 border border-slate-200 rounded-lg min-w-50 text-base font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500 w-full"
                            value={row.name}
                            onChange={e => updateBulkRow(row._key, 'name', e.target.value)}
                            placeholder={t('product.bulkNamePlaceholder')}
                          />
                          {bulkVoice.nameWarning(row) && (
                            <p className="w-0 min-w-full text-[11px] text-amber-600 font-semibold mt-0.5 truncate">⚠ {bulkVoice.nameWarning(row)}</p>
                          )}
                        </div>

                        {/* Kod (multiple) */}
                        <div className="space-y-1.5">
                          {(row.extra_product_codes || ['']).map((pc, pcIdx) => (
                            <div key={pcIdx} className="flex gap-1 items-center">
                              <input
                                id={`bulk-pc-${row._key}-${pcIdx}`}
                                className="flex-1 h-8 lg:h-10 xl:h-12 px-2 border border-blue-200 rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 bg-blue-50/40 placeholder-slate-400 min-w-0"
                                value={pc}
                                onChange={e => {
                                  const updated = [...(row.extra_product_codes || [''])];
                                  updated[pcIdx] = e.target.value;
                                  updateBulkRow(row._key, 'extra_product_codes', updated);
                                }}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    if (pc.trim()) {
                                      const updated = [...(row.extra_product_codes || [''])];
                                      if (pcIdx === updated.length - 1) updated.push('');
                                      updateBulkRow(row._key, 'extra_product_codes', updated);
                                      setTimeout(() => document.getElementById(`bulk-pc-${row._key}-${pcIdx + 1}`)?.focus(), 30);
                                    }
                                  }
                                }}
                                placeholder={pcIdx === 0 ? t('product.codePlaceholder') : t('product.additionalPlaceholder')}
                              />
                              {pcIdx > 0 && (
                                <button type="button"
                                  onClick={() => {
                                    const updated = (row.extra_product_codes || ['']).filter((_, i) => i !== pcIdx);
                                    updateBulkRow(row._key, 'extra_product_codes', updated.length ? updated : ['']);
                                  }}
                                  className="p-1 text-slate-300 hover:text-red-400 shrink-0">
                                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                  </svg>
                                </button>
                              )}
                            </div>
                          ))}
                          <button type="button"
                            onClick={() => {
                              const updated = [...(row.extra_product_codes || ['']), ''];
                              updateBulkRow(row._key, 'extra_product_codes', updated);
                            }}
                            className="text-[12px] leading-10 cursor-pointer text-blue-400 hover:text-blue-600 font-medium flex items-center gap-0.5 transition-colors">
                            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                            </svg>
                            {t('product.addCodeAction')}
                          </button>
                        </div>

                        {/* Sale price (Chakana) — birinchi */}
                        <div className="flex flex-col">
                          <div data-voice-cell={`${row._key}:sale_price`} className="flex rounded-lg border border-emerald-300 focus-within:ring-2 focus-within:ring-emerald-500 bg-emerald-50">
                            <input
                              className="flex-1 min-w-0 h-8 lg:h-10 xl:h-12 px-2 text-base font-semibold focus:outline-none bg-transparent"
                              value={fmtPrice(row.sale_price)}
                              onChange={e => updateBulkRow(row._key, 'sale_price', parsePrice(e.target.value))}
                              placeholder="0"
                              inputMode="decimal"
                            />
                            <CurrencyDropdown
                              value={row.sale_price_cur}
                              onChange={v => updateBulkRow(row._key, 'sale_price_cur', v)}
                              currencies={currencies}
                            />
                          </div>
                          {row.sale_price_cur && (() => {
                            const cur = currencies.find(c => String(c.id) === row.sale_price_cur);
                            return cur && row.sale_price ? (
                              <p className="text-[10px] text-emerald-600 mt-0.5 font-bold truncate">≈ {fmt(Math.round(Number(row.sale_price) * Number(cur.rate)))}</p>
                            ) : null;
                          })()}
                        </div>

                        {/* Wholesale (Ulgurji) — ikkinchi */}
                        <div className="flex flex-col">
                          <div data-voice-cell={`${row._key}:wholesale_price`} className="flex rounded-lg border border-slate-200 focus-within:ring-2 focus-within:ring-emerald-500 bg-white">
                            <input
                              className="flex-1 min-w-0 h-8 lg:h-10 xl:h-12 px-2 text-base focus:outline-none bg-transparent"
                              value={fmtPrice(row.wholesale_price)}
                              onChange={e => updateBulkRow(row._key, 'wholesale_price', parsePrice(e.target.value))}
                              placeholder="—"
                              inputMode="decimal"
                            />
                            <CurrencyDropdown
                              value={row.wholesale_price_cur}
                              onChange={v => updateBulkRow(row._key, 'wholesale_price_cur', v)}
                              currencies={currencies}
                            />
                          </div>
                          {row.wholesale_price_cur && (() => {
                            const cur = currencies.find(c => String(c.id) === row.wholesale_price_cur);
                            return cur && row.wholesale_price ? (
                              <p className="text-[10px] text-slate-500 mt-0.5 font-bold truncate">≈ {fmt(Math.round(Number(row.wholesale_price) * Number(cur.rate)))}</p>
                            ) : null;
                          })()}
                        </div>

                        {/* Cost price (Tan narxi) — uchinchi */}
                        <div className="flex flex-col">
                          <div data-voice-cell={`${row._key}:cost_price`} className="flex rounded-lg border border-slate-200 focus-within:ring-2 focus-within:ring-emerald-500 bg-white">
                            <input
                              className="flex-1 min-w-0 h-8 lg:h-10 xl:h-12 px-2 text-base focus:outline-none bg-transparent"
                              value={fmtPrice(row.cost_price)}
                              onChange={e => updateBulkRow(row._key, 'cost_price', parsePrice(e.target.value))}
                              placeholder="0"
                              inputMode="decimal"
                            />
                            <CurrencyDropdown
                              value={row.cost_price_cur}
                              onChange={v => updateBulkRow(row._key, 'cost_price_cur', v)}
                              currencies={currencies}
                            />
                          </div>
                          {row.cost_price_cur && (() => {
                            const cur = currencies.find(c => String(c.id) === row.cost_price_cur);
                            return cur && row.cost_price ? (
                              <p className="text-[10px] text-slate-500 mt-0.5 font-bold truncate">≈ {fmt(Math.round(Number(row.cost_price) * Number(cur.rate)))}</p>
                            ) : null;
                          })()}
                        </div>

                        {/* Barcodes */}
                        <div className="space-y-2">
                          {row.barcodes.map((bc, bcIdx) => (
                            <div key={bcIdx} className="flex gap-1.5 items-center">
                              <span className={`text-xs lg:text-sm font-bold px-1.5 py-1 rounded shrink-0 ${bcIdx === 0 ? 'text-blue-600 bg-blue-50' : 'text-slate-400 bg-slate-100'
                                }`}>{bcIdx + 1}</span>
                              <input
                                data-bulk-barcode-input="true"
                                className={`flex-1 h-8 lg:h-10 xl:h-12 px-3 border rounded-lg text-sm font-mono focus:outline-none focus:ring-2 ${bcIdx === 0
                                  ? row.barcode_status === 'exists'
                                    ? 'border-red-300 bg-red-50/50 focus:ring-red-400'
                                    : row.barcode_status === 'new'
                                      ? 'border-emerald-300 bg-emerald-50/50 focus:ring-emerald-400'
                                      : 'border-blue-200 bg-blue-50/50 focus:ring-blue-500'
                                  : 'border-slate-200 focus:ring-blue-500'
                                  }`}
                                value={bc}
                                onChange={e => {
                                  const val = e.target.value;
                                  updateBulkBarcode(row._key, bcIdx, val);
                                  if (bcIdx === 0) {
                                    updateBulkRow(row._key, 'barcode_status', null);
                                    // add modal-dagi kabi: 8+ raqam bo'lganda darhol tekshir
                                    if (val.trim().length >= 8) {
                                      clearTimeout(bulkBarcodeTimersRef.current.get(row._key));
                                      bulkBarcodeTimersRef.current.set(
                                        row._key,
                                        setTimeout(() => {
                                          checkBulkBarcodeRef.current(row._key, val.trim());
                                        }, 400)
                                      );
                                    }
                                  }
                                }}
                                onKeyDown={e => {
                                  if (e.key === 'Enter' && bcIdx === 0) {
                                    e.preventDefault();
                                    clearTimeout(bulkBarcodeTimersRef.current.get(row._key));
                                    checkBulkBarcode(row._key, bc);
                                  }
                                }}
                                onBlur={() => bcIdx === 0 && bc.trim() && checkBulkBarcode(row._key, bc)}
                                placeholder={bcIdx === 0 ? t('product.scanOrEnterPlaceholder') : "Barcode..."}
                              />
                              <button type="button"
                                onClick={() => {
                                  const nb = genBarcodeByFormat('ean8');
                                  updateBulkBarcode(row._key, bcIdx, nb);
                                  if (bcIdx === 0) updateBulkRow(row._key, 'barcode_status', null);
                                }}
                                className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors shrink-0"
                                title={t('product.newBarcodeTitle')}>
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                                </svg>
                              </button>
                              {bcIdx > 0 && (
                                <button type="button"
                                  onClick={() => removeBulkBarcode(row._key, bcIdx)}
                                  className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors shrink-0">
                                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                  </svg>
                                </button>
                              )}
                            </div>
                          ))}

                          {/* Barcode check status */}
                          {row.barcode_status === 'checking' && (
                            <div className="flex items-center gap-1.5 text-sm text-slate-400">
                              <div className="w-3.5 h-3.5 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" />
                              {t('product.checkingStatus')}
                            </div>
                          )}
                          {row.barcode_status === 'exists' && row.barcode_product && (
                            <div className="flex items-center gap-2 px-3 py-1.5 bg-red-50 border border-red-200 rounded-lg">
                              <svg className="w-4 h-4 text-red-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                              </svg>
                              <span className="text-sm font-semibold text-red-600">{t('product.alreadyExistsStatus')}:</span>
                              <span className="text-sm text-red-700 font-bold truncate">{row.barcode_product.name}</span>
                            </div>
                          )}
                          {row.barcode_status === 'new' && (
                            <div className="flex items-center gap-1.5 text-sm text-emerald-600 font-medium">
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                              </svg>
                              {t('product.newProductWillBeAdded')}
                            </div>
                          )}

                          <button type="button"
                            onClick={() => addBulkBarcode(row._key)}
                            className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-500 hover:text-blue-700 transition-colors mt-1">
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                            </svg>
                            {t('product.addBarcodeAction')}
                          </button>
                        </div>

                        {/* Unit */}
                        <select
                          data-voice-cell={`${row._key}:unit`}
                          className="h-8 lg:h-10 xl:h-12 px-2 border border-slate-200 rounded-lg text-base focus:outline-none focus:ring-2 focus:ring-emerald-500 w-full"
                          value={row.unit}
                          onChange={e => updateBulkRow(row._key, 'unit', e.target.value)}
                        >
                          {['dona', 'kg', 'litr', 'metr'].map(u => (
                            <option key={u} value={u}>{u}</option>
                          ))}
                        </select>

                        {/* Category */}
                        <select
                          data-voice-cell={`${row._key}:category_id`}
                          className="h-8 lg:h-10 xl:h-12 px-2 border border-slate-200 rounded-lg text-base focus:outline-none focus:ring-2 focus:ring-emerald-500 w-full"
                          value={row.category_id}
                          onChange={e => updateBulkRow(row._key, 'category_id', e.target.value)}
                        >
                          <option value="">{t('product.category')}</option>
                          {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>

                        {/* Initial stock */}
                        <div className="space-y-1">
                          <input type="text" inputMode="decimal"
                            data-voice-cell={`${row._key}:initial_stock`}
                            className={`h-8 lg:h-10 xl:h-12 px-3 border rounded-lg text-base focus:outline-none focus:ring-2 focus:ring-emerald-500 w-full ${Number(row.initial_stock) > 0 && !bulkWarehouseId
                              ? 'border-amber-400 bg-amber-50'
                              : 'border-slate-200'
                              }`}
                            value={row.initial_stock}
                            onChange={e => updateBulkRow(row._key, 'initial_stock', e.target.value.replace(/[^0-9.]/g, ''))}
                            placeholder="0"
                          />
                          {Number(row.initial_stock) > 0 && !bulkWarehouseId && (
                            <p className="text-[10px] text-amber-600 font-semibold leading-tight">⚠ {t('product.warehouseNotSelected')}</p>
                          )}
                          {Number(row.initial_stock) > 0 && bulkWarehouseId && (
                            <p className="text-[10px] text-emerald-600 font-semibold leading-tight">✓ {warehouses.find(w => String(w.id) === String(bulkWarehouseId))?.name}</p>
                          )}
                        </div>

                        <div className="space-y-1">
                          <input type="text" inputMode="decimal"
                            className="h-8 lg:h-10 xl:h-12 px-3 border border-slate-200 rounded-lg text-base focus:outline-none focus:ring-2 focus:ring-emerald-500 w-full"
                            value={row.min_stock}
                            onChange={e => updateBulkRow(row._key, 'min_stock', e.target.value.replace(/[^0-9.]/g, ''))}
                            placeholder="0"
                          />
                        </div>

                        <input type="text" inputMode="numeric" value={row.sku} onChange={(e) => updateBulkRow(row._key, 'sku', e.target.value.replace(/[^0-9]/g, ''))} className={inputCls} placeholder={t('product.optionalPlaceholder').toLowerCase()} />

                        <input type="text" inputMode="numeric" value={row.mxik_code} onChange={(e) => updateBulkRow(row._key, 'mxik_code', e.target.value.replace(/[^0-9]/g, ''))} className={inputCls} placeholder={t('product.mxikCodePlaceholder')} />

                        <input type="text" inputMode="numeric" value={row.barcode_input} onChange={(e) => updateBulkRow(row._key, 'barcode_input', e.target.value.replace(/[^0-9]/g, ''))} className={inputCls} placeholder="..." />

                        {/* Remove row */}
                        <button type="button"
                          onClick={() => removeBulkRow(row._key)}
                          className="lg:h-10 h-8 xl:h-12 cursor-pointer w-10 flex items-center justify-center text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                          title={t('product.deleteRowTitle')}>
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      </div>
                      {/* P.2: qadoq tuzilmasi va qoldiq seriyasi (faqat dorixona rejimida); P.5: + dori shakli, ishlab chiqarilgan sana */}
                      {pharmacyOn && (() => {
                        const rpk = bulkRowPack(row);
                        const rL = packLevels(rpk);
                        const rPr = rL.top && row.pk_price ? packPrices(rpk, row.pk_price, packRound) : null;
                        const pkInp = "h-8 lg:h-10 px-2 border border-emerald-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 w-full bg-white";
                        const lbl = "block text-[10px] font-bold text-emerald-700 uppercase mb-0.5 truncate";
                        return (
                          <div className="mt-2 ml-[34px] grid grid-cols-2 md:grid-cols-4 xl:grid-cols-9 gap-2 bg-emerald-50/60 border border-emerald-200 rounded-lg p-2">
                            <div>
                              <label className={lbl}>{tf('packStruct.bulkBigPrice', '1 quti narxi')}</label>
                              <input type="text" inputMode="decimal" className={pkInp} value={fmtPrice(row.pk_price ?? '')}
                                onChange={e => updatePkField(row._key, 'pk_price', parsePrice(e.target.value))} placeholder="100 000" />
                            </div>
                            <div>
                              <label className={lbl}>{tf('packStruct.bulkMidCount', "Qutidagi blister soni")}</label>
                              <input type="text" inputMode="numeric" className={pkInp} value={row.pk_big_qty ?? ''}
                                onChange={e => updatePkField(row._key, 'pk_big_qty', e.target.value.replace(/[^0-9]/g, ''))} placeholder="5" />
                            </div>
                            <div>
                              <label className={lbl}>{tf('packStruct.bulkUnitCount', "Blisterdagi dona soni")}</label>
                              <input type="text" inputMode="numeric" className={pkInp} value={row.pk_mid_qty ?? ''}
                                onChange={e => updatePkField(row._key, 'pk_mid_qty', e.target.value.replace(/[^0-9]/g, ''))} placeholder="10" />
                            </div>
                            <div>
                              <label className={lbl}>{tf('packStruct.bulkStockBig', "Quti soni (qoldiq)")}</label>
                              <input type="text" inputMode="numeric" className={pkInp} value={row.pk_stock_big ?? ''}
                                onChange={e => updatePkField(row._key, 'pk_stock_big', e.target.value.replace(/[^0-9]/g, ''))} placeholder="0" />
                            </div>
                            <div>
                              <label className={lbl}>{tf('packStruct.lot', 'Seriya raqami')}</label>
                              <input className={pkInp} value={row.pk_lot ?? ''}
                                onChange={e => updatePkField(row._key, 'pk_lot', e.target.value)} />
                            </div>
                            <div>
                              <label className={lbl}>{tf('packStruct.expiry', 'Yaroqlilik muddati')}</label>
                              <input type="date" className={pkInp} value={row.pk_expiry ?? ''}
                                onChange={e => updatePkField(row._key, 'pk_expiry', e.target.value)} />
                            </div>
                            <div>
                              <label className={lbl}>{tf('pharmaProduct.dosageForm', 'Dori shakli')}</label>
                              <select className={pkInp} value={row.pk_form ?? ''} onChange={e => updatePkField(row._key, 'pk_form', e.target.value)}>
                                <option value="">—</option>
                                {DOSAGE_FORMS.map(([k, label]) => <option key={k} value={k}>{tf(`pharmaProduct.form.${k}`, label)}</option>)}
                              </select>
                            </div>
                            <div>
                              <label className={lbl}>{tf('drugForm.mfgOptional', 'Ishlab chiqarilgan sana (ixtiyoriy)')}</label>
                              <input type="date" className={pkInp} value={row.pk_mfg ?? ''}
                                onChange={e => updatePkField(row._key, 'pk_mfg', e.target.value)} />
                            </div>
                            <div className="text-[11px] text-emerald-800 font-semibold self-end pb-1.5">
                              {rPr ? (
                                <>
                                  {rPr.mid != null && <div>blister: {fmt(rPr.mid)}</div>}
                                  <div>{tf('packStruct.unitPriceShort', 'dona')}: {fmt(rPr.unit)}</div>
                                  {Number(row.initial_stock) > 0 && <div>{tf('packStruct.total', 'jami')}: {Number(row.initial_stock)} {row.unit || 'dona'}</div>}
                                </>
                              ) : null}
                            </div>
                          </div>
                        );
                      })()}
                      {!pharmacyOn && (!row.pk_open ? (
                        <div className="mt-1.5 ml-[34px]">
                          <button
                            type="button"
                            onClick={() => updateBulkRow(row._key, 'pk_open', true)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 transition-colors cursor-pointer"
                          >
                            <Box className="w-3.5 h-3.5" />
                            {tf('boxCalc.openBtn', "Quti (karobka) bo'yicha hisoblash")}
                          </button>
                        </div>
                      ) : (() => {
                        const rpk = bulkRowPack(row);
                        const rL = packLevels(rpk);
                        const rPr = rL.top && row.pk_price ? packPrices(rpk, row.pk_price, packRound) : null;
                        const rCostUnit = rL.top && row.pk_cost_price ? packPrices(rpk, row.pk_cost_price, packRound).unit : null;
                        const hasInner = Number(row.pk_big_qty) > 1;
                        const pkInp = "h-8 lg:h-10 px-2 border border-emerald-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 w-full bg-white";
                        const lbl = "block text-[10px] font-bold text-emerald-700 uppercase mb-0.5 truncate";
                        return (
                          <div className="mt-2 ml-[34px] relative grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2 bg-emerald-50/60 border border-emerald-200 rounded-lg p-2 pr-8">
                            <button
                              type="button"
                              onClick={() => updateBulkRow(row._key, 'pk_open', false)}
                              title={t('common.close')}
                              className="absolute top-1.5 right-1.5 w-6 h-6 flex items-center justify-center rounded-md text-emerald-700 hover:bg-emerald-200/60 transition-colors cursor-pointer"
                            >
                              ×
                            </button>
                            <div>
                              <label className={lbl}>{tf('boxCalc.boxSalePrice', '1 quti sotuv narxi')}</label>
                              <input type="text" inputMode="decimal" className={pkInp} value={fmtPrice(row.pk_price ?? '')}
                                onChange={e => updatePkField(row._key, 'pk_price', parsePrice(e.target.value))} placeholder="100 000" />
                            </div>
                            <div>
                              <label className={lbl}>{tf('boxCalc.boxCostPrice', '1 quti tan narxi')}</label>
                              <input type="text" inputMode="decimal" className={pkInp} value={fmtPrice(row.pk_cost_price ?? '')}
                                onChange={e => updatePkField(row._key, 'pk_cost_price', parsePrice(e.target.value))} placeholder="0" />
                            </div>
                            <div>
                              <label className={lbl}>{tf('boxCalc.innerBoxCount', 'Quti ichidagi quti soni')}</label>
                              <input type="text" inputMode="numeric" className={pkInp} value={row.pk_big_qty ?? ''}
                                onChange={e => updatePkField(row._key, 'pk_big_qty', e.target.value.replace(/[^0-9]/g, ''))} placeholder="5" />
                            </div>
                            <div>
                              <label className={lbl}>
                                {hasInner
                                  ? tf('boxCalc.piecesPerInnerBox', 'Ichki qutidagi dona soni')
                                  : tf('boxCalc.piecesPerBox', 'Quti ichidagi dona soni')}
                              </label>
                              <input type="text" inputMode="numeric" className={pkInp} value={row.pk_mid_qty ?? ''}
                                onChange={e => updatePkField(row._key, 'pk_mid_qty', e.target.value.replace(/[^0-9]/g, ''))} placeholder="10" />
                            </div>
                            <div>
                              <label className={lbl}>{tf('boxCalc.boxStockCount', 'Quti soni (qoldiq)')}</label>
                              <input type="text" inputMode="numeric" className={pkInp} value={row.pk_stock_big ?? ''}
                                onChange={e => updatePkField(row._key, 'pk_stock_big', e.target.value.replace(/[^0-9]/g, ''))} placeholder="1" />
                            </div>
                            <div className="text-[11px] text-emerald-800 font-semibold self-end pb-1">
                              {rL.top ? (
                                <>
                                  <div>
                                    {rL.bigQty && rL.midQty
                                      ? `1 quti = ${rL.bigQty} ichki quti = ${rL.topRatio} ${row.unit || 'dona'}`
                                      : `1 quti = ${rL.topRatio} ${row.unit || 'dona'}`}
                                  </div>
                                  {rPr?.mid != null && <div>{tf('boxCalc.innerBoxShort', 'ichki quti')}: {fmt(rPr.mid)}</div>}
                                  {rPr?.unit != null && <div>{tf('boxCalc.unitShort', '1 dona')}: {fmt(rPr.unit)}</div>}
                                  {rCostUnit != null && <div>{tf('boxCalc.costShort', 'tan narx')}: {fmt(rCostUnit)}</div>}
                                  {Number(row.initial_stock) > 0 && <div>{tf('boxCalc.totalShort', 'jami')}: {Number(row.initial_stock)} {row.unit || 'dona'}</div>}
                                </>
                              ) : null}
                            </div>
                          </div>
                        );
                      })())}
                    </div>
                  ))}
                </div>

                {/* Manual add */}
                <div className="mt-5 sticky left-0 bottom-0 flex items-center gap-2 xl:gap-3">
                  <button
                    type="button"
                    onClick={() => setBulkRows(rows => [...rows, emptyBulkRow()])}
                    className="h-9 md:h-11 px-3 md:px-5 border-2 border-dashed border-blue-200 hover:border-blue-400 hover:bg-blue-50/30 cursor-pointer text-slate-400 hover:text-blue-600 text-xs md:text-sm font-semibold rounded-xl transition-all flex items-center gap-2"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                    </svg>
                    {t('product.addManually')}
                  </button>
                  <span className="text-xs text-slate-400 flex items-center gap-1.5">
                    <svg className="w-3.5 h-3.5 text-emerald-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v1m0 14v1m8-8h-1M5 12H4m13.657-6.343l-.707.707M7.05 16.95l-.707.707m9.9 0l-.707-.707M7.757 7.757l-.707-.707" /><circle cx="12" cy="12" r="3" /></svg>
                    {t('product.scanEmptySpaceHint')}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ════ ADVANCED EXCEL IMPORT FULLSCREEN ════ */}
      {importOpen && (
        <div className="fixed inset-0 z-[60] bg-white flex flex-col">
          {/* Top Bar */}
          <div className="flex items-center justify-between px-6 py-3 border-b border-slate-200 bg-white shadow-sm shrink-0">
            <div className="flex items-center gap-2 xl:gap-3">
              <button onClick={() => resetImport()} className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 transition-colors">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
              <h2 className="text-xl font-bold text-slate-800">{pharmacyOn ? tf('pharmacyImport.title', 'Dorilarni Exceldan import qilish') : t('product.importFromExcelTitle')}</h2>
              {importFile && <span className="text-sm text-slate-400 font-medium">{importFile.name}</span>}
            </div>
            <div className="flex items-center gap-2 xl:gap-3">
              <button onClick={downloadTemplate} className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 text-slate-600 text-sm font-semibold rounded-lg border border-slate-200">
                {t('product.templateLabel')}
              </button>
              <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 text-slate-600 text-sm font-semibold rounded-lg border border-slate-200 cursor-pointer">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                {t('product.chooseFileLabel')}
                <input type="file" accept=".xlsx,.xls" className="hidden" onChange={e => { if (e.target.files[0]) parseExcel(e.target.files[0]); }} />
              </label>
              <button
                onClick={handleImport}
                disabled={!buildPayload().length || importLoading || !(Object.values(colMap).includes('Nomi') || (allowUpdate && (Object.values(colMap).includes('Barkod') || Object.values(colMap).includes('SKU'))))}
                className="inline-flex items-center gap-2 px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-bold rounded-lg transition-colors"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" /></svg>
                {importLoading ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>

          {/* Content */}
          <div className="flex-1 overflow-auto flex flex-col">
            {/* Stats & options row */}
            <div className="px-6 py-4 bg-slate-50 border-b border-slate-100 shrink-0">
              <div className="flex flex-wrap items-center gap-4">
                {/* Stats */}
                <div className="flex items-center gap-2 xl:gap-3 flex-wrap">
                  <div className="px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm">
                    <span className="text-slate-500 text-sm">{t('product.totalUploadingRows')}:</span>
                    <span className="font-bold text-blue-600 ml-2 text-base">{buildPayload().length} {t('common.item')}</span>
                  </div>
                  {importResult ? (
                    <>
                      <div className="px-4 py-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-sm">
                        <span className="text-slate-500 text-sm">✅ {t('product.newlyAddedLabel')}:</span>
                        <span className="font-bold text-emerald-600 ml-2 text-base">{importResult.created} {t('common.item')}</span>
                      </div>
                      {importResult.updated > 0 && (
                        <div className="px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-xl text-sm">
                          <span className="text-slate-500 text-sm">🔄 {t('product.updatedLabel')}:</span>
                          <span className="font-bold text-blue-600 ml-2 text-base">{importResult.updated} {t('common.item')}</span>
                        </div>
                      )}
                      <div className="px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-xl text-sm">
                        <span className="text-slate-500 text-sm">⚠️ {t('product.skippedLabel')}:</span>
                        <span className="font-bold text-amber-600 ml-2 text-base">{importResult.skipped} {t('common.item')}</span>
                      </div>
                    </>
                  ) : precheck ? (
                    <>
                      <div className="px-4 py-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-sm">
                        <span className="text-slate-500 text-sm">{t('product.willBeAddedLabel')}:</span>
                        <span className="font-bold text-emerald-600 ml-2 text-base">{precheck.new_count} {t('common.item')}</span>
                      </div>
                      <div className="px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-xl text-sm">
                        <span className="text-slate-500 text-sm">{t('product.existsInDbLabel')}:</span>
                        <span className="font-bold text-amber-600 ml-2 text-base">{precheck.found_count} {t('common.item')}</span>
                      </div>
                      {precheck.stock_will_change > 0 && (
                        <div className="px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-xl text-sm">
                          <span className="text-slate-500 text-sm">{t('product.importStockWillChange')}:</span>
                          <span className="font-bold text-blue-600 ml-2 text-base">{fmt(precheck.stock_will_change)} {t('common.item')}</span>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-400">
                      {t('product.pressSaveHint')}
                    </div>
                  )}
                </div>

                {/* Ombor tanlash + Skip rows counter */}
                <div className="ml-auto flex items-center gap-2 xl:gap-3">
                  {restOn && (
                    <select value={restBulkKind} onChange={e => setRestBulkKind(e.target.value)}
                      className="h-9 px-3 border border-slate-200 rounded-xl text-sm font-semibold bg-white text-slate-700">
                      {['ingredient', 'goods', 'dish', 'semi'].map(k => <option key={k} value={k}>{tf('restProd.bulkKind', 'Turi')}: {tf(`restProd.kind_${k}`, k)}</option>)}
                    </select>
                  )}
                  {warehouses.length > 0 && (
                    <div className="flex items-center gap-2">
                      <svg className="w-4 h-4 text-blue-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-2 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" /></svg>
                      <label className="text-sm font-semibold text-slate-500 whitespace-nowrap">{t('product.stockWarehouseLabel')}:</label>
                      <select
                        value={importWarehouseId}
                        onChange={e => setImportWarehouseId(e.target.value)}
                        className="h-9 px-3 border border-slate-200 rounded-xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white min-w-[150px] text-slate-700"
                      >
                        <option value="">{t('product.firstWarehouseOption')}</option>
                        {/* T4.5: omborlar filial bo'yicha guruhlangan */}
                        {[...new Set(warehouses.map(w => w.branch_name || ''))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b))).map(bn => (
                          <optgroup key={bn || '__none'} label={bn || t('product.importNoBranch')}>
                            {warehouses.filter(w => (w.branch_name || '') === bn).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                          </optgroup>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="flex items-center gap-2 border border-slate-200 bg-white rounded-xl px-3 py-2">
                    <span className="text-sm text-slate-500 font-medium">{t('product.skipMarkedRowsLabel')}</span>
                    <button onClick={() => setSkipRows(s => Math.max(0, s - 1))} className="w-7 h-7 flex items-center justify-center text-xl text-slate-500 hover:text-red-500 transition-colors">−</button>
                    <span className="w-9 text-center text-base font-bold text-slate-700">{skipRows}</span>
                    <button onClick={() => setSkipRows(s => s + 1)} className="w-7 h-7 flex items-center justify-center text-xl text-slate-500 hover:text-blue-500 transition-colors">+</button>
                  </div>
                </div>
              </div>

              {/* Toggles */}
              <div className="flex items-center gap-8 mt-3">
                <label className="flex items-center gap-2 xl:gap-3 cursor-pointer group">
                  <input type="checkbox" className="hidden" checked={searchBySku} onChange={() => setSearchBySku(!searchBySku)} />
                  <div className={`relative inline-flex h-5 w-10 items-center rounded-full transition-colors ${searchBySku ? 'bg-blue-600' : 'bg-slate-300'}`}>
                    <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${searchBySku ? 'translate-x-5' : 'translate-x-1'}`} />
                  </div>
                  <span className="text-base text-slate-700 font-medium group-hover:text-blue-600 transition-colors">{t('product.searchBySkuLabel')}</span>
                </label>
                <label className="flex items-center gap-2 xl:gap-3 cursor-pointer group">
                  <input type="checkbox" className="hidden" checked={allowUpdate} onChange={() => setAllowUpdate(!allowUpdate)} />
                  <div className={`relative inline-flex h-5 w-10 items-center rounded-full transition-colors ${allowUpdate ? 'bg-blue-600' : 'bg-slate-300'}`}>
                    <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${allowUpdate ? 'translate-x-5' : 'translate-x-1'}`} />
                  </div>
                  <span className="text-base text-slate-700 font-medium group-hover:text-blue-600 transition-colors">{t('product.allowUpdateLabel')}</span>
                </label>
              </div>
              {/* P.4: dorixonada qisqa yo'riqnoma */}
              {pharmacyOn && (
                <div className="mt-3 px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-900 space-y-0.5">
                  <p className="font-bold">{tf('pharmacyImport.hintTitle', "Dorilar importi qanday ishlaydi")}</p>
                  <p>• {tf('pharmacyImport.hint1', "Narx, tan narxi va qoldiq — 1 quti bo'yicha. Blister va dona narxi o'zi hisoblanadi.")}</p>
                  <p>• {tf('pharmacyImport.hint2', "Qadoqsiz dori (sirop) uchun blister va dona sonini bo'sh qoldiring — narx 1 dona uchun bo'ladi.")}</p>
                  <p>• {tf('pharmacyImport.hint3', "Yaroqlilik muddati, seriya va MXIK ixtiyoriy. MXIK bo'sh bo'lsa shtrix-kod bo'yicha katalogdan olinadi.")}</p>
                  <p>• {tf('pharmacyImport.hint4', "\"Shablon\" tugmasi — namunali fayl va yo'riqnoma. Ruscha sarlavhalar ham tanildi (Наименование, Штрихкод, ИКПУ, Серия...).")}</p>
                  <p>• {tf('pharmacyImport.hint5', "Bir nechta partiya: har biri alohida qatorda, nomi bir xil (seriya, muddat, quti soni o'ziniki). Bir nechta shtrix-kod: bitta katakda vergul bilan.")}</p>
                </div>
              )}
              {/* T4.5: qoldiq faqat tanlangan (yoki "Ombor" ustunidagi) omborga yoziladi */}
              {Object.values(colMap).includes('Qoldiq') && (
                <p className="mt-2 text-xs font-semibold text-blue-600">
                  {Object.values(colMap).includes('Ombor')
                    ? t('product.importStockToColumnWarehouse')
                    : t('product.importStockToSelectedWarehouse')}
                </p>
              )}
            </div>

            {!importFile ? (
              /* Upload zone */
              <div className="flex-1 flex flex-col items-center justify-center p-12">
                <label
                  onDragOver={e => e.preventDefault()}
                  onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) parseExcel(f); }}
                  className="flex flex-col items-center justify-center w-full max-w-lg h-56 border-2 border-dashed border-slate-300 rounded-2xl cursor-pointer hover:border-violet-400 hover:bg-violet-50/20 transition-all group"
                >
                  <svg className="w-16 h-16 text-slate-200 group-hover:text-violet-300 mb-4 transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                  </svg>
                  <p className="text-slate-500 text-base font-medium group-hover:text-violet-600">{t('product.dropExcelHint')}</p>
                  <p className="text-slate-300 text-sm mt-1">{t('product.xlsxFormatHint')}</p>
                  <input type="file" accept=".xlsx,.xls" className="hidden" onChange={e => { if (e.target.files[0]) parseExcel(e.target.files[0]); }} />
                </label>
              </div>
            ) : (
              /* Data table */
              <div className="flex-1 flex flex-col overflow-hidden">
                {/* Table header info */}
                <div className="px-6 py-2.5 flex items-center justify-between border-b border-slate-100 shrink-0">
                  <span className="text-sm text-slate-600 font-medium">
                    {t('product.uploadingProductsCount')}: <strong>{buildPayload().length}</strong>
                  </span>
                  {!(Object.values(colMap).includes('Nomi') || (allowUpdate && (Object.values(colMap).includes('Barkod') || Object.values(colMap).includes('SKU')))) && (
                    <span className="text-sm font-semibold text-red-500">
                      * {t('product.columnSelectionRequired', { field: allowUpdate ? t('product.nameBarcodeOrSkuRequired') : t('product.nameColumnRequired') })}
                    </span>
                  )}
                </div>

                {/* Scrollable table */}
                <div className="flex-1 overflow-auto">
                  <table className="min-w-full text-sm border-collapse">
                    {/* Row 1: Column mapping dropdowns */}
                    <thead>
                      <tr className="bg-slate-100">
                        <th className="px-3 py-2.5 text-left font-bold text-slate-500 border-b border-slate-200 w-12 text-sm">#</th>
                        {pharmacyOn && (
                          <th className="px-3 py-2.5 text-left font-bold text-emerald-700 border-b border-slate-200 min-w-[260px] text-sm">
                            {tf('pharmacyImport.previewCol', 'Hisob (tekshiring)')}
                          </th>
                        )}
                        {excelCols.map(col => {
                          const mappedField = colMap[col] || '';
                          const isPriceField = PRICE_FIELD_KEYS.includes(mappedField);
                          const selCurId = isPriceField ? (importPriceCurrencies[mappedField] || '') : '';
                          return (
                            <th key={col} className="px-2 py-2 border-b border-slate-200 min-w-[180px]">
                              <select
                                value={mappedField}
                                onChange={e => {
                                  const oldField = colMap[col] || '';
                                  const newField = e.target.value;
                                  // Agar oldingi ustun narx maydoni bo'lsa va o'zgarsa — valyutasini tozalab ketamiz
                                  if (PRICE_FIELD_KEYS.includes(oldField) && oldField !== newField) {
                                    setImportPriceCurrencies(prev => ({ ...prev, [oldField]: '' }));
                                  }
                                  setColMap(m => ({ ...m, [col]: newField }));
                                }}
                                className={`w-full px-2 py-2 text-sm font-semibold rounded-lg border outline-none cursor-pointer ${mappedField && mappedField !== '__SKIP__'
                                  ? 'border-blue-300 bg-blue-50 text-blue-700'
                                  : 'border-slate-200 bg-white text-slate-500'
                                  }`}
                              >
                                {IMPORT_FIELDS.map(f => (
                                  <option key={f.key} value={f.key}>{f.label}</option>
                                ))}
                              </select>
                              {isPriceField && (
                                <div className="mt-1.5">
                                  <select
                                    value={selCurId}
                                    onChange={e => setImportPriceCurrencies(prev => ({ ...prev, [mappedField]: e.target.value }))}
                                    className={`w-full px-2 py-1.5 text-xs font-bold rounded-lg border outline-none cursor-pointer transition-colors ${selCurId
                                      ? 'border-emerald-400 bg-emerald-500 text-white'
                                      : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                                      }`}
                                  >
                                    <option value="">UZS | 1</option>
                                    {currencies.filter(c => !c.is_default).map(c => (
                                      <option key={c.id} value={String(c.id)}>
                                        {c.code} | {fmt(c.rate)}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            </th>
                          );
                        })}
                      </tr>
                      {/* Row 2: Excel column names (original headers) */}
                      <tr className="bg-slate-700 text-white">
                        <th className="px-3 py-2.5 text-left text-sm font-bold">№</th>
                        {pharmacyOn && <th className="px-3 py-2.5" />}
                        {excelCols.map(col => (
                          <th key={col} className="px-3 py-2.5 text-left text-sm font-semibold whitespace-nowrap">{col}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {importRows
                        .slice((importPage - 1) * IMPORT_LIMIT, importPage * IMPORT_LIMIT)
                        .map((row, i) => {
                          const absIdx = (importPage - 1) * IMPORT_LIMIT + i;
                          const isSkip = absIdx < skipRows - 1;
                          return (
                            <tr key={absIdx} className={`${isSkip ? 'opacity-40 bg-slate-50' : 'bg-white'} hover:bg-blue-50/50 transition-colors group`}>
                              <td className="px-3 py-2 text-slate-400 font-mono text-sm relative">
                                {absIdx + 1}
                                <button
                                  onClick={() => {
                                    const newRows = [...importRows];
                                    newRows.splice(absIdx, 1);
                                    setImportRows(newRows);
                                  }}
                                  className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 hidden group-hover:flex w-7 h-7 bg-red-100 text-red-600 rounded-full items-center justify-center hover:bg-red-500 hover:text-white transition-all cursor-pointer shadow-sm z-10"
                                  title={t('common.delete')}
                                >
                                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                                </button>
                              </td>
                              {/* P.4: dorixonada qator hisobi (ko'rinish uchun; asl hisob serverda) */}
                              {pharmacyOn && (() => {
                                const m = {};
                                Object.entries(colMap).forEach(([c, k]) => { if (k && k !== '__SKIP__') m[k] = row[c]; });
                                const pv = pharmaImportPreview(m, Number(features?.pharmacy_settings?.price_round) || 0, fmt,
                                  !!importLotRows?.has(absIdx));
                                const W = {
                                  qty: tf('pharmacyImport.wQty', "son noto'g'ri"),
                                  price: tf('pharmacyImport.wPrice', "narx yo'q"),
                                  lot: tf('pharmacyImport.wLot', 'yaroqlilik muddati kerak'),
                                  mxik: tf('pharmacyImport.wMxik', "MXIK yo'q (katalogdan qidiriladi)"),
                                };
                                return (
                                  <td className="px-3 py-2 text-xs align-top min-w-[260px]">
                                    {pv.lotRow && <div className="text-slate-500">{tf('pharmacyImport.lotRow', 'Yuqoridagi dorining partiyasi')}</div>}
                                    {pv.line && <div className="font-semibold text-emerald-800">{pv.line}</div>}
                                    {pv.warnings.map(w => (
                                      <div key={w} className={w === 'mxik' ? 'text-slate-400' : 'text-amber-600 font-semibold'}>⚠ {W[w]}</div>
                                    ))}
                                  </td>
                                );
                              })()}
                              {excelCols.map(col => (
                                <td key={col} className={`p-0 border-x border-slate-50 min-w-[150px] ${!allowUpdate ? 'bg-slate-50/30' : ''}`}>
                                  <input
                                    type="text"
                                    value={String(row[col] ?? '')}
                                    readOnly={!allowUpdate}
                                    onChange={(e) => {
                                      if (!allowUpdate) return;
                                      const newRows = [...importRows];
                                      newRows[absIdx] = { ...newRows[absIdx], [col]: e.target.value };
                                      setImportRows(newRows);
                                    }}
                                    className={`w-full px-3 py-2.5 text-sm outline-none transition-all font-medium ${allowUpdate
                                      ? 'text-slate-700 bg-transparent focus:bg-white focus:ring-1 focus:ring-blue-400 cursor-text'
                                      : 'text-slate-500 bg-transparent cursor-not-allowed'
                                      }`}
                                  />
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                <div className="px-6 py-3 border-t border-slate-100 flex items-center justify-between bg-white shrink-0">
                  <span className="text-sm text-slate-500">
                    {t('product.showingRangeOfTotal', { from: Math.min((importPage - 1) * IMPORT_LIMIT + 1, importRows.length), to: Math.min(importPage * IMPORT_LIMIT, importRows.length), total: importRows.length })}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setImportPage(p => Math.max(1, p - 1))}
                      disabled={importPage === 1}
                      className="px-3 py-1.5 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40 transition-colors"
                    >{t('admin.dict.prev')}</button>
                    {Array.from({ length: Math.ceil(importRows.length / IMPORT_LIMIT) }, (_, i) => i + 1).slice(
                      Math.max(0, importPage - 3), Math.min(Math.ceil(importRows.length / IMPORT_LIMIT), importPage + 2)
                    ).map(p => (
                      <button key={p} onClick={() => setImportPage(p)}
                        className={`w-9 h-9 rounded-lg text-sm font-semibold transition-colors ${p === importPage ? 'bg-blue-600 text-white' : 'border border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}>{p}</button>
                    ))}
                    <button
                      onClick={() => setImportPage(p => Math.min(Math.ceil(importRows.length / IMPORT_LIMIT), p + 1))}
                      disabled={importPage >= Math.ceil(importRows.length / IMPORT_LIMIT)}
                      className="px-3 py-1.5 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40 transition-colors"
                    >{t('admin.dict.next')}</button>
                    <span className="text-sm text-slate-400 ml-2">{t('admin.dict.limit')}</span>
                    <span className="px-2 py-1 border border-slate-200 rounded-lg text-sm font-bold text-slate-600">{IMPORT_LIMIT}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Progress bar */}
            {importLoading && (
              <div className="px-6 py-4 border-t border-slate-100 bg-white shrink-0">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-slate-600">{t('product.uploading')}</span>
                  <span className="text-sm font-bold text-blue-600">{importProgress}%</span>
                </div>
                <div className="w-full bg-slate-200 rounded-full h-3 overflow-hidden">
                  <div
                    className="bg-blue-500 h-3 rounded-full transition-all duration-300"
                    style={{ width: `${importProgress}%` }}
                  />
                </div>
                <p className="text-xs text-slate-400 mt-1.5">
                  {Math.round(buildPayload().length * importProgress / 100).toLocaleString()} / {buildPayload().length.toLocaleString()} {t('common.item')}
                </p>
              </div>
            )}

            {/* Result panel */}
            {importResult && (
              <div className="px-6 py-4 bg-white border-t border-slate-100">
                <div className="flex items-center gap-4 flex-wrap">
                  <div className="px-5 py-3 bg-emerald-50 rounded-xl text-center min-w-[120px]">
                    <div className="text-3xl font-black text-emerald-600">{importResult.created}</div>
                    <div className="text-sm font-semibold text-emerald-500">{t('product.newlyAddedLabel')}</div>
                  </div>
                  {importResult.updated > 0 && (
                    <div className="px-5 py-3 bg-blue-50 rounded-xl text-center min-w-[120px]">
                      <div className="text-3xl font-black text-blue-600">{importResult.updated}</div>
                      <div className="text-sm font-semibold text-blue-500">{t('product.updatedLabel')}</div>
                    </div>
                  )}
                  <div className={`px-5 py-3 rounded-xl text-center min-w-[120px] ${importResult.skipped > 0 ? 'bg-amber-50' : 'bg-slate-50'}`}>
                    <div className={`text-3xl font-black ${importResult.skipped > 0 ? 'text-amber-600' : 'text-slate-400'}`}>{importResult.skipped}</div>
                    <div className={`text-sm font-semibold ${importResult.skipped > 0 ? 'text-amber-500' : 'text-slate-400'}`}>{t('product.skippedLabel')}</div>
                  </div>
                  <div className="flex-1 min-w-0">
                    {importResult.warehouse_name && (
                      <div className="text-xs text-slate-500 mb-1">
                        {t('product.importWarehouseUsed')}: <span className="font-semibold text-slate-700">{importResult.warehouse_name}</span>
                      </div>
                    )}
                    {(importResult.errors?.length > 0 || importResult.warnings?.length > 0) && (
                      <div className="space-y-1 max-h-32 overflow-y-auto">
                        {importResult.errors?.map((e, i) => (
                          <div key={`e${i}`} className="flex items-start gap-2 px-3 py-2 bg-amber-50 border border-amber-100 rounded-lg text-sm">
                            <span className="font-bold text-amber-600 shrink-0">#{e.row}</span>
                            <span className="text-amber-700">{e.name && <span className="font-semibold">{e.name}: </span>}{e.error}</span>
                          </div>
                        ))}
                        {importResult.warnings?.map((w, i) => (
                          <div key={`w${i}`} className="flex items-start gap-2 px-3 py-2 bg-sky-50 border border-sky-100 rounded-lg text-sm">
                            <span className="font-bold text-sky-600 shrink-0">#{w.row}</span>
                            <span className="text-sky-700">{w.name && <span className="font-semibold">{w.name}: </span>}{w.warning}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
            {importError && (
              <div className="mx-6 mb-4 px-4 py-3 bg-red-50 border border-red-200 text-red-600 text-sm rounded-xl">{importError}</div>
            )}
          </div>
        </div>
      )}

      {/* ── SIZE MATRIX MODAL ── */}
      {sizeMatrix && (
        <SizeMatrixModal
          product={form}
          existingVariants={form.variants || []}
          onClose={() => setSizeMatrix(false)}
          onSave={(matrixVariants) => {
            // Matritsa variantlarini form.variants formatiga o'tkazish
            const newVariants = matrixVariants.map(mv => ({
              size: mv.size,
              color: mv.color,
              colorHex: mv.colorHex,
              name: mv.name,
              sku: '',
              barcode: '',
              cost_price: '',
              wholesale_price: mv.wholesale_price ? String(mv.wholesale_price) : '',
              sale_price: mv.sale_price ? String(mv.sale_price) : '',
              quantity: mv.quantity,
            }));
            setForm(f => ({ ...f, variants: newVariants }));
            setSizeMatrix(false);
            toast.success(t('product.variantsAddedViaMatrix', { count: newVariants.length }));
          }}
        />
      )}
    </div>
  );
}