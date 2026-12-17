import { useState, useEffect, useCallback, useRef, useLayoutEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { matchesSearch } from '../../utils/translit';
import { loadXLSX, loadSaveAs } from '../../utils/excelLazy';
import api from '../../api/axios';
import { getDebtEntries, hasAnyDebt } from '../../utils/debt';
import { useLang } from '../../context/LangContext';
import { useAuth } from '../../context/AuthContext';
import toast from 'react-hot-toast';
import { ChevronDown, CreditCard, Users, ListOrdered, ChevronsUpDown, CheckIcon, AlertTriangle, ChevronsLeft, ChevronLeft, ChevronRight, ChevronsRight, EllipsisVertical, History, Star, Banknote, Layers, CircleCheck, Plus, Minus, Package, Truck } from 'lucide-react';
import { Listbox, ListboxButton, ListboxOptions, ListboxOption } from '@headlessui/react';
import Orders from './Orders';
import Couriers from './Couriers';
import DistributorsReport from './Distributors';
import useCompanyFeatures from '../../hooks/useCompanyFeatures';
import CustomerProfileSection from '../../components/customer/CustomerProfileSection';
import CustomerPricesSection from '../../components/customer/CustomerPricesSection';
import { emptyProfile, profileFromCustomer, profilePayload, uploadPendingFiles, canAssignBranch, tBranch } from '../../components/customer/customerProfile';
import CustomerBarcodePrintModal from '../../components/CustomerBarcodeTemplates';
import DebtRiskBadge from '../../components/DebtRiskBadge';
import DebtRiskSettingsModal from '../../components/DebtRiskSettingsModal';
import { useHeaderBranch } from '../../context/BranchContext';

const getEmptyForm = () => ({ name: '', phone: '', debt_limit: '', loyalty_points: 0, card_number: '', cashback_percent: 0, price_type: 'sale', customer_type: 'retail', territory: '', branch_id: '', birth_date: '', debts: [{ amount: '', currency: 'UZS' }], ...emptyProfile() });
const emptyForm = getEmptyForm();

const TIERS = {
  Gold: { label: 'Gold', cls: 'bg-amber-100 text-amber-700' },
  Silver: { label: 'Silver', cls: 'bg-slate-200 text-slate-700' },
  Bronze: { label: 'Bronze', cls: 'bg-orange-100 text-orange-700' },
  Standard: { label: 'Standard', cls: 'bg-slate-100 text-slate-500' },
};

function tierOf(pts) {
  if (pts >= 10000) return 'Gold';
  if (pts >= 5000) return 'Silver';
  if (pts >= 1000) return 'Bronze';
  return 'Standard';
}

const fmt = (v) => Number(v || 0).toLocaleString('uz-UZ');

const Avatar = ({ name, size = 'sm' }) => {
  const sizes = { sm: 'w-8 h-8 text-sm', lg: 'w-12 h-12 text-lg' };
  const colors = ['bg-blue-100 text-blue-600', 'bg-emerald-100 text-emerald-600', 'bg-violet-100 text-violet-600', 'bg-blue-100 text-blue-600', 'bg-amber-100 text-amber-600'];
  const color = colors[(name?.charCodeAt(0) || 0) % colors.length];
  return (
    <div className={`${sizes[size]} ${color} rounded-full flex items-center justify-center font-bold shrink-0`}>
      {name?.charAt(0).toUpperCase()}
    </div>
  );
};

// Backend CUSTOMER_DEBT_ROLES / CUSTOMER_TERMS_ROLES bilan bir xil (T0.26)
const CUSTOMER_DEBT_ROLES = ['super_admin', 'admin', 'director', 'accountant'];
const CUSTOMER_TERMS_ROLES = ['super_admin', 'admin', 'director', 'manager', 'accountant'];

const inputCls = 'w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white';


function CustSearch({ customers, value, onChange, onAfterSelect }) {
  const { t } = useLang();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const selected = customers.find(c => c.id === value);
  const filtered = q.trim() ? customers.filter(c => matchesSearch(c.name, q) || (c.phone && c.phone.includes(q))).slice(0, 12) : customers.slice(0, 12);
  useEffect(() => { const h = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, []);
  const select = (c) => { onChange(c ? c.id : ''); setQ(''); setOpen(false); if (c) onAfterSelect?.(); };
  return (
    <div className="relative" ref={ref}>
      <div className="flex items-center border border-slate-200 rounded-lg bg-white overflow-hidden focus-within:ring-2 focus-within:ring-blue-400">
        <input value={open ? q : (selected ? selected.name : '')} onChange={e => { setQ(e.target.value); setOpen(true); if (!e.target.value) onChange(''); }} onFocus={() => setOpen(true)} placeholder={t('customer.searchNamePhonePlaceholder')} className="flex-1 px-3 py-1.5 text-sm outline-none bg-transparent min-w-0" />
        {selected && <button onClick={() => select(null)} className="px-2 text-slate-400 hover:text-red-400 text-lg leading-none">×</button>}
      </div>
      {open && (
        <div className="absolute top-full mt-1 left-0 right-0 bg-white border border-slate-200 rounded-xl shadow-2xl z-50 overflow-hidden max-h-64 overflow-y-auto">
          {filtered.length === 0 ? <div className="px-4 py-3 text-sm text-slate-400">{t('error.notFound')}</div> : filtered.map(c => (
            <button key={c.id} onMouseDown={() => select(c)} className="w-full text-left px-4 py-2.5 hover:bg-blue-50 border-b border-slate-50 last:border-0 flex items-center justify-between">
              <div><div className="text-sm font-medium text-slate-800">{c.name}</div>{c.phone && <div className="text-xs text-slate-400">{c.phone}</div>}</div>
              {hasAnyDebt(c) && (
                <span className="text-xs text-red-500 font-medium ml-2">
                  {t('common.debt')}: {getDebtEntries(c).map(({ currency, amount }) => `${fmt(amount)} ${currency}`).join(' + ')}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function RowMenu({ onEdit, onDelete, onPay, onPoints, onHistory, onPrintBarcode, hasDebt, canDebt = true }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, right: 0, visible: false });
  const { t } = useLang();
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  const openMenu = () => {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      setPos({ top: r.bottom + 4, right: window.innerWidth - r.right, visible: false });
    }
    setOpen(o => !o);
  };

  useLayoutEffect(() => {
    if (open && menuRef.current && btnRef.current) {
      const menuRect = menuRef.current.getBoundingClientRect();
      const btnRect = btnRef.current.getBoundingClientRect();
      if (menuRect.bottom > window.innerHeight - 8) {
        setPos({ top: btnRect.top - menuRect.height - 4, right: window.innerWidth - btnRect.right, visible: true });
      } else {
        setPos(p => ({ ...p, visible: true }));
      }
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target) && btnRef.current && !btnRef.current.contains(e.target))
        setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <div className="relative">
      <button
        ref={btnRef}
        onClick={openMenu}
        className="w-8 lg:w-10 cursor-pointer h-8 lg:h-10 flex items-center justify-center rounded-md lg:rounded-xl text-blue-600 hover:text-blue-800 bg-blue-50 transition-colors border border-blue-100"
        title={t('common.actions')}>
        <EllipsisVertical className="w-4 h-4 lg:w-5 lg:h-5" />
      </button>
      {open && (
        <div
          ref={menuRef}
          style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 9999, opacity: pos.visible ? 1 : 0, pointerEvents: pos.visible ? 'auto' : 'none' }}
          className="bg-white border border-slate-200 rounded-xl shadow-xl py-1.5 min-w-[200px]"
        >
          {hasDebt && (
            <button onClick={() => { onPay(); setOpen(false); }}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-emerald-600 hover:bg-emerald-50 transition-colors font-medium">
              <Banknote className="w-4 h-4" />
              {t('customer.payDebt')}
            </button>
          )}
          {canDebt && (
            <button onClick={() => { onPoints(); setOpen(false); }}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-amber-600 hover:bg-amber-50 transition-colors font-medium">
              <Star className="w-4 h-4" />
              {t('customer.adjustPoints')}
            </button>
          )}
          <button onClick={() => { onHistory(); setOpen(false); }}
            className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-blue-600 hover:bg-blue-50 transition-colors font-medium">
            <History className="w-4 h-4" />
            {t('customer.history')}
          </button>
          <button onClick={() => { onPrintBarcode(); setOpen(false); }}
            className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-violet-600 hover:bg-violet-50 transition-colors font-medium">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
            </svg>
            {t('customer.printBarcode')}
          </button>
          <div className="mx-3 my-1 border-t border-slate-100" />
          <button onClick={() => { onEdit(); setOpen(false); }}
            className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50 transition-colors">
            <svg className="w-4 h-4 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
            </svg>
            {t('common.edit')}
          </button>
          {canDebt && (
            <button onClick={() => { onDelete(); setOpen(false); }}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-red-500 hover:bg-red-50 transition-colors">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
              {t('common.delete')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const parseExcelNumeric = (val) => {
  if (val === undefined || val === null || val === '') return '';
  let s = String(val).trim().replace(/\s/g, '').replace(/\u00a0/g, ''); // remove spaces
  if (s.includes('.') && s.includes(',')) {
    if (s.indexOf(',') < s.indexOf('.')) {
      s = s.replace(/,/g, ''); // English format: 123,456.78 -> 123456.78
    } else {
      s = s.replace(/\./g, '').replace(',', '.'); // Russian/German format: 123.456,78 -> 123456.78
    }
  } else if (s.includes(',')) {
    const commaCount = (s.match(/,/g) || []).length;
    if (commaCount > 1) {
      s = s.replace(/,/g, ''); // 1,234,567 -> 1234567
    } else {
      const parts = s.split(',');
      if (parts[1].length === 3) {
        s = s.replace(',', ''); // thousands sep: 123,456 -> 123456
      } else {
        s = s.replace(',', '.'); // decimal: 123,45 -> 123.45
      }
    }
  } else if (s.includes('.')) {
    const dotCount = (s.match(/\./g) || []).length;
    if (dotCount > 1) {
      s = s.replace(/\./g, ''); // 1.234.567 -> 1234567
    }
  }
  return s;
};

export function SotuvMijozlar({ stats, reloadStats, customerType }) {
  const navigate = useNavigate();
  const { t, lang } = useLang();
  const tb = (key) => tBranch(t, lang, key);
  const { user: authUser } = useAuth();
  // T1.15: mijoz filialini belgilash — faqat admin/director/manager (backend CUSTOMER_BRANCH_ROLES)
  const canBranch = canAssignBranch(authUser?.role);
  // T0.26: qarz/ball/o'chirish — CUSTOMER_DEBT_ROLES; limit/keshbek/narx turi — CUSTOMER_TERMS_ROLES
  const canDebt = CUSTOMER_DEBT_ROLES.includes(authUser?.role);
  const canTerms = CUSTOMER_TERMS_ROLES.includes(authUser?.role);
  const features = useCompanyFeatures();
  const [customers, setCustomers] = useState([]);
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(null);
  const [selected, setSelected] = useState(null);
  const [barcodeCustomer, setBarcodeCustomer] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [pendingFiles, setPendingFiles] = useState({ photo: null, docs: [] });
  const [payWallet, setPayWallet] = useState('');
  const [payInfo, setPayInfo] = useState('');
  const [wallets, setWallets] = useState([]);
  const [pointsDelta, setPointsDelta] = useState('');
  const [pointsReason, setPointsReason] = useState('');
  const [adjustDebtOpen, setAdjustDebtOpen] = useState(false);
  const [adjustRows, setAdjustRows] = useState([{ currency: 'UZS', delta: '' }]);
  const [adjustReason, setAdjustReason] = useState('');
  const [totalRecords, setTotalRecords] = useState(0);
  const [limit, setLimit] = useState(() => Number(localStorage.getItem('customers_products_limit') || 50));
  const [page, setPage] = useState(1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [sortBy, setSortBy] = useState('name');
  const [sortOrder, setSortOrder] = useState('asc');

  const sortOptions = [
    { label: t('customer.sortDebtDesc'), sort_by: "debt_balance", sort_order: "desc" },
    { label: t('customer.sortDebtAsc'), sort_by: "debt_balance", sort_order: "asc" },
    { label: t('customer.sortNameDesc'), sort_by: "name", sort_order: "desc" },
    { label: t('customer.sortNameAsc'), sort_by: "name", sort_order: "asc" },
    { label: t('customer.sortCreatedDesc'), sort_by: "id", sort_order: "desc" },
    { label: t('customer.sortCreatedAsc'), sort_by: "id", sort_order: "asc" },
    { label: t('customer.sortSalesCountDesc'), sort_by: "sales_count", sort_order: "desc" },
    { label: t('customer.sortSalesCountAsc'), sort_by: "sales_count", sort_order: "asc" },
    { label: t('customer.sortSalesSumDesc'), sort_by: "sales_sum", sort_order: "desc" },
    { label: t('customer.sortSalesSumAsc'), sort_by: "sales_sum", sort_order: "asc" },
    { label: t('customer.sortDebtSalesDesc'), sort_by: "debt_sales", sort_order: "desc" },
    { label: t('customer.sortLastSaleDesc'), sort_by: "last_sale", sort_order: "desc" },
    { label: t('customer.sortLastSaleAsc'), sort_by: "last_sale", sort_order: "asc" },
  ];

  const currentSort = sortOptions.find(o => o.sort_by === sortBy && o.sort_order === sortOrder) || sortOptions[3];

  const [filterAmount, setFilterAmount] = useState('');
  const [filterType, setFilterType] = useState('all'); // all, eq, lt, gt

  const filterOptions = [
    { label: t('common.all'), key: "all" },
    { label: t('customer.filterDebtEq'), key: "eq" },
    { label: t('customer.filterDebtLt'), key: "lt" },
    { label: t('customer.filterDebtGt'), key: "gt" },
  ];

  const currentFilter = filterOptions.find(o => o.key === filterType) || filterOptions[0];

  // --- Import States ---
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importRows, setImportRows] = useState([]);
  const [colMap, setColMap] = useState({});
  const [importLoading, setImportLoading] = useState(false);
  const [importProgress, setImportProgress] = useState(0);
  const [importResult, setImportResult] = useState(null);
  const [importError, setImportError] = useState('');
  const [importPage, setImportPage] = useState(1);
  const [skipRows, setSkipRows] = useState(0);
  const [allowUpdate, setAllowUpdate] = useState(false);
  const [importDebtCurrency, setImportDebtCurrency] = useState('');
  const [importBranchId, setImportBranchId] = useState('');   // T4.5: barcha qatorlar uchun standart filial
  const [currencies, setCurrencies] = useState([]);

  const [branches, setBranches] = useState([]);
  const headerBranch = useHeaderBranch();
  const [branchFilter, setBranchFilter] = useState(headerBranch);
  const [debtRiskFilter, setDebtRiskFilter] = useState('');      // '' | green | yellow | red
  const [riskSettingsOpen, setRiskSettingsOpen] = useState(false);
  // Kartalar ro'yxat bilan bir xil filial bo'yicha
  useEffect(() => { reloadStats?.(branchFilter); }, [branchFilter]);  // eslint-disable-line react-hooks/exhaustive-deps
  const branchName = (id) => (id ? branches.find(b => b.id === id)?.name || '' : '');

  const IMPORT_LIMIT = 50;

  const IMPORT_FIELDS = [
    { key: '', label: t('customer.importSelectField') },
    { key: 'Ism', label: t('customer.importFieldName') },
    { key: 'Telefon', label: t('common.phone') },
    { key: 'Manzil', label: t('common.address') },
    { key: 'Viloyat', label: t('auth.region') },
    { key: 'Tuman', label: t('auth.district') },
    { key: 'Qarz', label: t('customer.importFieldCurrentDebt') },
    { key: 'Kredit limit', label: t('customer.creditLimit') },
    { key: 'Sodiqlik ballari', label: t('customer.loyaltyPoints') },
    { key: 'Karta raqami', label: t('customer.cardNumber') },
    { key: 'Cashback', label: t('customer.importFieldCashback') },
    { key: 'Bonus', label: t('customer.bonusBalance') },
    { key: 'Filial', label: tb('customer.branch') },
    { key: '__SKIP__', label: t('customer.importSkipField') },
  ];

  const resetImport = () => {
    setImportOpen(false); setImportRows([]); setImportFile(null);
    setImportResult(null); setImportError(''); setColMap({}); setImportPage(1);
    setSkipRows(0); setAllowUpdate(false); setImportProgress(0);
    setImportDebtCurrency(''); setImportBranchId('');
  };
  const openImport = () => { resetImport(); setImportOpen(true); };

  const getDebtCurrencyCode = () => {
    if (!importDebtCurrency) return 'UZS';
    const cur = currencies.find(c => String(c.id) === String(importDebtCurrency));
    return cur ? cur.code : 'UZS';
  };

  const IMPORT_HEADER_ALIASES = {
    'Ism': ['ism', 'f.i.o', 'fio', 'mijoz', 'mijoz ismi', 'name', 'full name', 'имя', 'фио', 'клиент'],
    'Telefon': ['telefon', 'telefon raqami', 'tel', 'phone', 'номер', 'телефон'],
    'Manzil': ['manzil', 'adres', 'address', 'адрес', 'uy manzili'],
    'Viloyat': ['viloyat', 'region', 'область', 'регион'],
    'Tuman': ['tuman', 'shahar', 'district', 'район', 'город'],
    'Qarz': ['qarz', 'joriy qarz', 'qarzdorlik', 'debt', 'долг', 'баланс долга'],
    'Kredit limit': ['kredit limit', 'kredit limiti', 'credit limit', 'лимит'],
    'Sodiqlik ballari': ['sodiqlik ballari', 'bonus ballar', 'ball', 'points', 'баллы'],
    'Karta raqami': ['karta raqami', 'karta', 'card', 'card number', 'карта', 'номер карты'],
    'Cashback': ['cashback', 'keshbek', 'кэшбэк', 'кешбэк'],
    'Bonus': ['bonus', 'bonus balansi', 'бонус', 'бонусный баланс'],
    'Filial': ['filial', 'branch', 'филиал'],
  };

  const autoMap = (rows) => {
    if (!rows.length) return;
    const cols = Object.keys(rows[0]);
    const map = {};
    const used = new Set();
    cols.forEach(col => {
      const lc = col.trim().toLowerCase();
      if (!lc || lc.startsWith('__empty')) {
        map[col] = '';
        return;
      }
      let matched = IMPORT_FIELDS.find(f =>
        f.key && f.key !== '__SKIP__' && !used.has(f.key) && (
          f.key.toLowerCase() === lc ||
          f.label.replace(/\s*\*$/, '').toLowerCase() === lc
        )
      )?.key || '';
      if (!matched) {
        matched = Object.keys(IMPORT_HEADER_ALIASES).find(key =>
          !used.has(key) && IMPORT_HEADER_ALIASES[key].some(alias => lc === alias || (lc.length >= 3 && alias.includes(lc)))
        ) || '';
      }
      if (matched) used.add(matched);
      map[col] = matched;
    });
    setColMap(map);
  };

  const parseExcel = async (file) => {
    setImportFile(file); setImportResult(null); setImportError(''); setImportPage(1);
    const XLSX = await loadXLSX();
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const wb = XLSX.read(e.target.result, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false });
        setImportRows(rows);
        autoMap(rows);
      } catch {
        setImportError(t('customer.importFileReadError'));
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const buildPayload = () => {
    const actualRows = skipRows > 0 ? importRows.slice(skipRows) : importRows;
    return actualRows.map((row, idx) => {
      const obj = {};
      Object.entries(colMap).forEach(([excelCol, fieldKey]) => {
        if (fieldKey && fieldKey !== '__SKIP__') {
          let val = row[excelCol];
          if (['Qarz', 'Kredit limit', 'Cashback', 'Bonus', 'Sodiqlik ballari'].includes(fieldKey)) {
            val = parseExcelNumeric(val);
          }
          obj[fieldKey] = val;
        }
      });
      if (obj['Qarz'] !== undefined && obj['Qarz'] !== '') {
        obj['__cur_Qarz'] = getDebtCurrencyCode();
      }
      obj.__row_index = skipRows + idx + 2;
      return obj;
    }).filter(r => r['Ism'] || r['Telefon'] || r['Karta raqami']);
  };

  const downloadTemplate = async () => {
    const [XLSX, saveAs] = await Promise.all([loadXLSX(), loadSaveAs()]);
    const ws = XLSX.utils.json_to_sheet([{
      'Ism': 'Javohir Toshmatov', 'Telefon': '+998901234567',
      'Manzil': 'Chilonzor tumani, 5-mavze, 12-uy', 'Viloyat': 'Toshkent sh.', 'Tuman': 'Chilonzor',
      'Qarz': 0, 'Kredit limit': 1000000, 'Sodiqlik ballari': 100,
      'Karta raqami': '8888 1234 5678 9012', 'Cashback': 3.5, 'Bonus': 0, 'Filial': ''
    }]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Mijozlar');
    saveAs(new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })]), 'mijozlar_shablon.xlsx');
  };

  const handleImport = async () => {
    const payload = buildPayload();
    if (!payload.length) return;
    setImportLoading(true); setImportResult(null); setImportError('');
    try {
      let totC = 0, totU = 0, totS = 0;
      let errs = [];
      let warns = [];
      const CHUNK_SIZE = 1000;

      for (let i = 0; i < payload.length; i += CHUNK_SIZE) {
        const chunk = payload.slice(i, i + CHUNK_SIZE);
        const { data } = await api.post(`/customers/bulk-import?allow_update=${allowUpdate}${importBranchId ? `&branch_id=${importBranchId}` : ''}`, chunk);
        totC += data.created || 0;
        totU += data.updated || 0;
        totS += data.skipped || 0;
        if (data.errors?.length && errs.length < 300) errs = [...errs, ...data.errors].slice(0, 300);
        if (data.warnings?.length && warns.length < 300) warns = [...warns, ...data.warnings].slice(0, 300);
        setImportProgress(Math.round(((i + chunk.length) / payload.length) * 100));
      }

      setImportResult({ created: totC, updated: totU, skipped: totS, errors: errs, warnings: warns });
      if (totC > 0 || totU > 0) { load(); reloadStats?.(branchFilter); }
    } catch (err) {
      setImportError(err.response?.data?.detail || t('error.serverError'));
    } finally { setImportLoading(false); }
  };

  const load = useCallback((q = search) => {
    const skip = (page - 1) * limit;
    let url = `/customers/paginated?limit=${limit}&skip=${skip}`;
    if (q) url += `&search=${encodeURIComponent(q)}`;
    if (sortBy) url += `&sort_by=${sortBy}`;
    if (sortOrder) url += `&sort_order=${sortOrder}`;
    if (customerType) url += `&customer_type=${customerType}`;
    if (branchFilter) url += `&branch_id=${branchFilter}`;
    if (debtRiskFilter) url += `&debt_risk=${debtRiskFilter}`;

    if (filterAmount && filterType !== 'all') {
      if (filterType === 'eq') url += `&exact_debt=${filterAmount}`;
      else if (filterType === 'lt') url += `&max_debt=${filterAmount}`;
      else if (filterType === 'gt') url += `&min_debt=${filterAmount}`;
    }

    api.get(url)
      .then(r => {
        setCustomers(r.data.items);
        setTotalRecords(r.data.total);
      })
      .catch((err) => { toast.error(err.response?.data?.detail || err.message || t('auth.errGeneral')) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, limit, sortBy, sortOrder, filterType, filterAmount, customerType, branchFilter, debtRiskFilter]);

  useEffect(() => {
    load();
    api.get('/currencies').then((d => {
      setCurrencies(d.data)
    }))
    api.get('/finance/wallets').then(r => {
      setWallets(r.data);
      if (r.data.length > 0) setPayWallet(String(r.data[0].id));
    }).catch(() => { });
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [search, limit, branchFilter, debtRiskFilter]);

  // Filiallar ro'yxati (ro'yxat filtri, ustun nomi va forma select'i uchun)
  useEffect(() => {
    api.get('/branches', { _suppressToast: true })
      .then(r => setBranches(Array.isArray(r.data) ? r.data : []))
      .catch(() => { });
  }, []);

  useEffect(() => {
    const t = setTimeout(() => load(search), 400);
    return () => clearTimeout(t);
  }, [search, load]);

  // T2.12: yagona format — bo'shliqsiz 13 xonali, "29" prefiksi (tarozi shtrix-kodlari 20/21/22 bilan to'qnashmaydi)
  const generateCard = () => {
    let n = '29';
    for (let i = 0; i < 11; i++) n += Math.floor(Math.random() * 10);
    return n;
  };
  // Kredit limit faqat distribyutorga qo'llansa, oddiy mijoz uchun maydon o'chiriladi (korxona sozlamasi)
  const tf = (key, fallback) => { const s = t(key); return s === key ? fallback : s; };
  const creditLimitIgnored = (features?.credit_limit_scope || 'distributor') === 'distributor' && form.customer_type !== 'distributor';

  const openAdd = () => { setForm({ ...getEmptyForm(), card_number: generateCard(), customer_type: customerType || 'retail', branch_id: authUser?.branch_id ? String(authUser.branch_id) : '' }); setPendingFiles({ photo: null, docs: [] }); setError(''); setModal('add'); };
  const openEdit = (c) => {
    let debts = [{ amount: '', currency: 'UZS' }];
    if (c.debt_balances && typeof c.debt_balances === 'object' && Object.keys(c.debt_balances).length > 0) {
      debts = Object.entries(c.debt_balances).map(([curr, amt]) => ({ amount: amt, currency: curr }));
    } else if (c.debt_balance > 0) {
      debts = [{ amount: c.debt_balance, currency: c.debt_currency || 'UZS' }];
    }
    setForm({
      name: c.name,
      phone: c.phone || '',
      debt_limit: c.debt_limit || 0,
      loyalty_points: c.loyalty_points || 0,
      card_number: c.card_number || '',
      cashback_percent: c.cashback_percent || 0,
      price_type: c.price_type || 'sale',
      customer_type: c.customer_type || 'retail',
      territory: c.territory || '',
      branch_id: c.branch_id ? String(c.branch_id) : '',
      birth_date: c.birth_date || '',
      debts,
      ...profileFromCustomer(c),
    });
    setPendingFiles({ photo: null, docs: [] });
    setSelected(c); setError(''); setModal('edit');
  };
  const openPay = (c) => {
    setSelected(c);
    setPayInfo('');
    setPayDebtLength([{ id: Date.now(), payType: '', payAmount: '', currencyType: 'UZS' }]);
    if (wallets.length > 0) setPayWallet(String(wallets[0].id));
    setError('');
    setModal('pay');
  };
  const openPoints = (c) => { setSelected(c); setPointsDelta(''); setPointsReason(''); setError(''); setModal('points'); };
  const openHistory = async (c) => {
    setSelected(c); setModal('history'); setError(''); setLoadingHistory(true); setHistory([]);
    try {
      const { data } = await api.get(`/customers/${c.id}/history`);
      setHistory(data);
    } catch {
      setError(t('customer.historyLoadError'));
    } finally {
      setLoadingHistory(false);
    }
  };
  const closeModal = () => { setModal(null); setSelected(null); setError(''); setHistory([]); };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true); setError('');
    try {
      const debtBalances = {};
      form.debts.forEach(d => {
        if (d.amount && !isNaN(Number(d.amount))) {
          const amt = Number(d.amount);
          debtBalances[d.currency] = (debtBalances[d.currency] || 0) + amt;
        }
      });

      let totalInUZS = 0;
      Object.entries(debtBalances).forEach(([curr, amt]) => {
        const rate = currencies.find(c => c.code === curr)?.rate || 1;
        totalInUZS += amt * rate;
      });

      const payload = {
        name: form.name,
        phone: form.phone ? (form.phone.length === 9 ? '998' + form.phone : form.phone) : null,
        card_number: form.card_number || null,
        customer_type: form.customer_type || 'retail',
        territory: form.customer_type === 'distributor' ? (form.territory || null) : null,
        birth_date: form.birth_date || null,
        ...profilePayload(form),
      };
      // T1.15: filial faqat vakolatli rollardan yuboriladi (boshqa rolda server mavjud filialni saqlaydi)
      if (canBranch) payload.branch_id = form.branch_id ? Number(form.branch_id) : null;
      // T0.26: qarz va ballar tahrirda hech qachon yuborilmaydi (faqat "Qarzni tuzatish" / "Ballarni sozlash"
      // orqali); yangi mijozda — faqat qarz-vakolatli rol. Shartlar — faqat canTerms.
      if (modal === 'add' && canDebt) {
        payload.debt_balance = totalInUZS;
        payload.debt_currency = 'UZS';
        payload.debt_balances = debtBalances;
        payload.loyalty_points = form.loyalty_points ? Number(form.loyalty_points) : 0;
      }
      if (canTerms) {
        payload.debt_limit = form.debt_limit ? Number(form.debt_limit) : 0;
        payload.cashback_percent = form.cashback_percent ? Number(form.cashback_percent) : 0;
        payload.price_type = form.price_type || 'sale';
      }
      if (modal === 'add') {
        const { data: created } = await api.post('/customers', payload);
        const fileErrors = await uploadPendingFiles(created.id, pendingFiles);
        if (fileErrors.length) toast.error(fileErrors.join(', '));
      }
      else await api.put(`/customers/${selected.id}`, payload);
      closeModal(); load(); reloadStats?.(branchFilter);
    } catch (err) {
      const detail = err.response?.data?.detail;
      if (Array.isArray(detail)) {
        setError(detail.map(d => d.msg || String(d)).join(', '));
      } else if (typeof detail === 'object' && detail !== null) {
        setError(JSON.stringify(detail));
      } else {
        setError(detail || t('customer.saveGenericError'));
      }
    } finally { setSaving(false); }
  };

  const handlePay = async (e) => {
    e.preventDefault();
    setSaving(true); setError('');
    try {
      const validPayments = payDebtLength.filter(
        item => item.payAmount && Number(item.payAmount) > 0 && item.payType
      );

      if (validPayments.length === 0) {
        setError(t('customer.paymentRequiredError'));
        setSaving(false);
        return;
      }

      for (const item of validPayments) {
        await api.post(`/customers/${selected.id}/pay-debt`, {
          amount: Number(item.payAmount),
          currency: item.currencyType || "UZS",
          payment_type: item.payType,
          reason: payInfo || t('customer.customerDebtPaymentReason'),
          wallet_id: payWallet ? Number(payWallet) : null,
        });
      }

      closeModal(); load(); reloadStats?.(branchFilter);
    } catch (err) {
      const detail = err.response?.data?.detail;
      if (Array.isArray(detail)) {
        setError(detail.map(d => d.msg || String(d)).join(', '));
      } else if (typeof detail === 'object' && detail !== null) {
        setError(JSON.stringify(detail));
      } else {
        setError(detail || t('customer.saveGenericError'));
      }
    } finally { setSaving(false); }
  };

  const handleAdjustPoints = async (e) => {
    e.preventDefault();
    setSaving(true); setError('');
    try {
      await api.post(`/customers/${selected.id}/adjust-points`, {
        delta: Number(pointsDelta),
        reason: pointsReason.trim(),
      });
      closeModal(); load(); reloadStats?.(branchFilter);
    } catch (err) {
      const detail = err.response?.data?.detail;
      setError(Array.isArray(detail) ? detail.map(d => d.msg || String(d)).join(', ') : (detail || t('auth.errGeneral')));
    } finally { setSaving(false); }
  };

  const openAdjustDebt = () => {
    setAdjustRows([{ currency: 'UZS', delta: '' }]);
    setAdjustReason('');
    setError('');
    setAdjustDebtOpen(true);
  };
  const closeAdjustDebt = () => { setAdjustDebtOpen(false); setError(''); };

  const handleAdjustDebt = async (e) => {
    e.preventDefault();
    setSaving(true); setError('');
    try {
      const changes = adjustRows
        .filter(r => r.delta !== '' && !isNaN(Number(r.delta)) && Number(r.delta) !== 0)
        .map(r => ({ currency: r.currency, delta: String(Number(r.delta)) }));
      const { data } = await api.post(`/customers/${selected.id}/adjust-debt`, {
        reason: adjustReason.trim(),
        changes,
      });
      // Serverdan kelgan yangi qarzni ko'rsatamiz (forma ro'yxatdagi qiymat bilan qolib ketmasin)
      setSelected(data);
      setForm(f => ({
        ...f,
        debts: Object.keys(data.debt_balances || {}).length
          ? Object.entries(data.debt_balances).map(([curr, amt]) => ({ amount: amt, currency: curr }))
          : [{ amount: '', currency: 'UZS' }],
      }));
      setAdjustDebtOpen(false);
      load(); reloadStats?.(branchFilter);
    } catch (err) {
      const detail = err.response?.data?.detail;
      setError(Array.isArray(detail) ? detail.map(d => d.msg || String(d)).join(', ') : (detail || t('auth.errGeneral')));
    } finally { setSaving(false); }
  };

  const handleZeroDebt = async () => {
    if (!selected) return;
    if (!window.confirm(`${selected.name} ning barcha qarzlarini 0 ga tenglashni (hisobdan chiqarishni) tasdiqlaysizmi?\n\n(Kassaga pul tushmaydi, qarz butunlay nollashtiriladi)`)) return;
    setSaving(true); setError('');
    try {
      const { data } = await api.post(`/customers/${selected.id}/adjust-debt`, {
        reason: "Qarz to'liq hisobdan chiqarildi (0 qilindi)",
        zero_debt: true,
        changes: [],
      });
      setSelected(data);
      setForm(f => ({
        ...f,
        debts: [{ amount: '0', currency: 'UZS' }],
      }));
      setAdjustDebtOpen(false);
      toast.success(t('customer.debtAdjusted') || "Qarz muvaffaqiyatli 0 qilindi");
      load(); reloadStats?.(branchFilter);
    } catch (err) {
      const detail = err.response?.data?.detail;
      setError(Array.isArray(detail) ? detail.map(d => d.msg || String(d)).join(', ') : (detail || t('auth.errGeneral')));
    } finally { setSaving(false); }
  };

  const deleteCustomer = async (id, custObj = null) => {
    const custName = custObj?.name || 'Mijoz';
    if (!confirm(`${custName}ni o'chirishni tasdiqlaysizmi?\n\n(Eslatma: Avvalgi barcha sotuv va operatsiyalarda mijoz ismi matn sifatida saqlanib qoladi)`)) return;
    try {
      await api.delete(`/customers/${id}`);
      toast.success(t('customer.deleted') || "Mijoz o'chirildi");
      load(); reloadStats?.(branchFilter);
    } catch (err) {
      const detail = err.response?.data?.detail;
      const isDebtBlocked = typeof detail === 'string' && detail.toLowerCase().includes('qarz');
      if (isDebtBlocked) {
        if (confirm(`${detail}\n\nUshbu mijozning qarzini hisobdan chiqarib (0 qilib), o'chirishni tasdiqlaysizmi?\n\n(Kassaga soxta pul kirmaydi, avvalgi sotuv va operatsiyalarda mijoz ismi saqlanadi)`)) {
          try {
            await api.delete(`/customers/${id}?force=true`);
            toast.success("Mijoz o'chirildi (qarz 0 qilindi, operatsiyalarda ismi saqlandi)");
            load(); reloadStats?.(branchFilter);
          } catch (forceErr) {
            toast.error(forceErr.response?.data?.detail || "O'chirishda xatolik");
          }
          return;
        }
      }
      toast.error((typeof detail === 'string' && detail) || t('customer.deleteBlockedDebt'));
    }
  };

  const totalDebt = stats?.total_debt || 0;

  const debtors = stats?.total_debtors || 0;

  // 1. Boshlang'ich state endi oddiy sonlar emas, ob'ektlar massivi bo'ladi:
  const [payDebtLength, setPayDebtLength] = useState([
    { id: Date.now(), payType: '', payAmount: '', currencyType: 'UZS' }
  ]);

  // 2. Qator qo'shish funksiyasi
  const handleAddRow = () => {
    if (payDebtLength.length < 4) {
      setPayDebtLength([
        ...payDebtLength,
        { id: Date.now() + Math.random(), payType: '', payAmount: '', currencyType: 'UZS' }
      ]);
    }
  };

  // 3. Qatorni o'chirish funksiyasi (Siz so'ragan qism)
  const handleRemoveRow = (indexToRemove) => {
    // Agar oxirgi bitta qator qolgan bo'lsa, o'chirmaslik tavsiya etiladi
    if (payDebtLength.length > 1) {
      setPayDebtLength(prev => prev.filter((_, index) => index !== indexToRemove));
    } else {
      // Agar oxirgi qator bo'lsa, shunchaki ichini tozalab qo'yish mumkin
      setPayDebtLength([{ id: Date.now(), payType: '', payAmount: '' }]);
    }
  };

  // 4. Inputlar o'zgarganda aynan o'sha qatorni yangilash funksiyasi
  const handleInputChange = (index, field, value) => {
    const updatedRows = [...payDebtLength];
    updatedRows[index][field] = value;
    setPayDebtLength(updatedRows);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-y-3 flex-wrap justify-between">
        <div>
          <h1 className="text-lg xl:text-2xl font-bold text-slate-800">{t('customer.title')}</h1>
          <p className="text-slate-500 leading-none text-xs xl:text-sm mt-0.5">{t('customer.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={async () => {
              const [XLSX, saveAs] = await Promise.all([loadXLSX(), loadSaveAs()]);
              const ws = XLSX.utils.json_to_sheet(customers.map(c => {
                let debtInUzs = 0;
                if (c.debt_balances && typeof c.debt_balances === 'object' && Object.keys(c.debt_balances).length > 0) {
                  Object.entries(c.debt_balances).forEach(([curr, amt]) => {
                    const rate = curr === 'UZS' ? 1 : (currencies.find(cur => cur.code === curr)?.rate || 1);
                    debtInUzs += (Number(amt) || 0) * rate;
                  });
                } else {
                  debtInUzs = Number(c.debt_balance || 0);
                }
                return {
                  [t('customer.fullName')]: c.name,
                  [t('common.phone')]: c.phone || '—',
                  [t('auth.region')]: c.region || '',
                  [t('auth.district')]: c.district || '',
                  [t('common.address')]: c.address || '',
                  [t('customer.exportDebtSumColumn')]: Number(debtInUzs),
                  [t('customer.creditLimit')]: Number(c.debt_limit || 0),
                  [t('customer.exportBonusPointColumn')]: c.loyalty_points || 0,
                  [t('customer.exportCashbackPercentColumn')]: c.cashback_percent || 0,
                  [tb('customer.branch')]: branchName(c.branch_id),
                };
              }));
              const wb = XLSX.utils.book_new();
              XLSX.utils.book_append_sheet(wb, ws, t('customer.customers'));
              saveAs(new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })]), `mijozlar_${new Date().toISOString().slice(0, 10)}.xlsx`);
            }}
            className="inline-flex items-center leading-none gap-1 xl:gap-2 px-2.5 xl:px-4 py-1.5 xl:py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs xl:text-sm font-semibold rounded-md xl:rounded-xl transition-colors border border-emerald-200"
          >
            <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            {t('customer.exportExcel')}
          </button>
          <button
            onClick={openImport}
            className="inline-flex items-center leading-none gap-1 xl:gap-2 px-2.5 xl:px-4 py-1.5 xl:py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs xl:text-sm font-semibold rounded-md xl:rounded-xl transition-colors border border-blue-200"
          >
            <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
            </svg>
            {t('customer.importFromExcel')}
          </button>
          <button
            onClick={openAdd}
            className="inline-flex items-center leading-none gap-1 xl:gap-2 px-2.5 xl:px-4 py-1.5 xl:py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs xl:text-sm font-semibold rounded-md xl:rounded-xl shadow-sm transition-colors"
          >
            <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
            </svg>
            {t('customer.newCustomer')}
          </button>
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

      {/* Stats — distribyutorlar tab'ida o'rniga DistributorsReport KPI'lari */}
      <div className={`grid sm:grid-cols-3 gap-4 ${customerType ? 'hidden' : ''}`}>
        <div className="bg-white rounded-lg lg:rounded-2xl shadow-sm border border-slate-100 p-2.25 lg:p-3 xl:p-5 flex items-center gap-4">
          <div className="w-10 h-10 xl:w-12 xl:h-12 rounded-lg lg:rounded-xl bg-blue-100 flex items-center justify-center shrink-0">
            <Users className="size-5 xl:size-6 text-blue-600" />
          </div>
          <div className='flex flex-col gap-1'>
            <div className="text-[10px] lg:text-xs leading-none font-semibold text-slate-400 uppercase tracking-wider">{t('customer.totalCustomers')}</div>
            <div className="text-[16px] leading-none lg:text-xl font-bold text-blue-600 mt-0.5">{(stats?.total_customers || 0).toLocaleString()}</div>
          </div>
        </div>
        <div className="bg-white rounded-lg lg:rounded-2xl shadow-sm border border-slate-100 p-2.25 lg:p-3 xl:p-5 flex items-center gap-4">
          <div className="w-10 h-10 xl:w-12 xl:h-12 rounded-lg lg:rounded-xl bg-red-100 flex items-center justify-center shrink-0">
            <CreditCard className="size-5 xl:size-6 text-red-500" />
          </div>
          <div className='flex flex-col gap-1'>
            <div className="text-[10px] lg:text-xs leading-none font-semibold text-slate-400 uppercase tracking-wider">{t('customer.totalDebt')}</div>
            {stats?.total_debts && Object.keys(stats.total_debts).length > 0 ? (
              Object.entries(stats.total_debts).map(([curr, amt]) => (
                <div key={curr} className="text-[16px] leading-none lg:text-xl font-bold text-red-500 mt-0.5">
                  {fmt(amt)} {curr === 'UZS' ? t('common.sum') : curr}
                </div>
              ))
            ) : (
              <div className="text-[16px] leading-none lg:text-xl font-bold text-red-500 mt-0.5">{fmt(totalDebt)} {t('common.sum')}</div>
            )}
          </div>
        </div>
        <div className="bg-white rounded-lg lg:rounded-2xl shadow-sm border border-slate-100 p-2.25 lg:p-3 xl:p-5 flex items-center gap-4">
          <div className="w-10 h-10 xl:w-12 xl:h-12 rounded-lg lg:rounded-xl bg-amber-100 flex items-center justify-center shrink-0">
            <AlertTriangle className="size-5 xl:size-6 text-amber-600" />
          </div>
          <div className='flex flex-col gap-1'>
            <div className="text-[10px] lg:text-xs leading-none font-semibold text-slate-400 uppercase tracking-wider">{t('customer.totalDebtors')}</div>
            <div className="text-[16px] leading-none lg:text-xl font-bold text-amber-600 mt-0.5">{debtors}</div>
          </div>
        </div>
      </div>

      {/* Search */}
      <div className="flex gap-2 flex-col sm:flex-row flex-wrap">
        <div className='flex border min-w-20 flex-1 border-slate-200 items-center bg-white gap-3 rounded-xl shadow-sm'>
          <svg className="w-4 xl:w-5 h-4 xl:h-5 text-slate-400 ml-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            className="w-full pr-4 py-2 xl:py-3 text-sm focus:outline-none"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={t('customer.searchPlaceholder')}
          />
        </div>

        <div className="w-full sm:w-auto min-w-[240px] flex-1 sm:flex-none">
          <Listbox value={currentSort} onChange={(val) => {
            setSortBy(val.sort_by);
            setSortOrder(val.sort_order);
          }}>
            <div className="relative">
              <ListboxButton className="w-full cursor-pointer flex items-center px-3 py-2 xl:px-4 xl:py-3 justify-between rounded-xl border border-slate-200 text-sm xl:text-base bg-white text-slate-800 outline-none focus:ring-2 focus:ring-blue-500 transition-all shadow-sm text-left">
                <span className="flex items-center gap-2">
                  <ListOrdered className="size-4 xl:size-5 shrink-0 text-slate-400" />
                  <span className="block truncate">
                    {currentSort.label}
                  </span>
                </span>
                <ChevronsUpDown aria-hidden="true" className="shrink-0 size-4 xl:size-5 text-slate-400" />
              </ListboxButton>
              <ListboxOptions transition className="absolute z-30 mt-2 max-h-72 w-full overflow-auto rounded-xl bg-white border border-slate-100 transition duration-100 ease-in data-[closed]:opacity-0 shadow-xl py-1">
                {sortOptions.map((opt, idx) => (
                  <ListboxOption key={idx} value={opt} className="group relative py-2 px-3 sm:px-4 select-none cursor-pointer text-slate-700 data-[focus]:bg-blue-50 data-[focus]:text-blue-700 outline-none">
                    <div className="flex items-center gap-2 sm:gap-3">
                      <CircleCheck className={`size-4 xl:size-5 shrink-0 ${currentSort.label === opt.label ? 'text-blue-600' : 'text-slate-300'}`} />
                      <span className={`text-xs sm:text-sm truncate ${currentSort.label === opt.label ? 'font-bold text-blue-700' : 'font-normal'}`}>
                        {opt.label}
                      </span>
                    </div>
                  </ListboxOption>
                ))}
              </ListboxOptions>
            </div>
          </Listbox>
        </div>

        {/* Filial filtri (faqat ma'lumot filtri — mijozlar bazasi korxona bo'yicha umumiy) */}
        {branches.length > 0 && (
          <div className="w-full sm:w-auto min-w-[180px] flex-1 sm:flex-none">
            <select
              value={branchFilter}
              onChange={e => setBranchFilter(e.target.value)}
              aria-label={tb('customer.branch')}
              className="w-full px-3 py-2 xl:px-4 xl:py-3 rounded-xl border border-slate-200 text-sm xl:text-base bg-white text-slate-800 outline-none focus:ring-2 focus:ring-blue-500 shadow-sm"
            >
              <option value="">{tb('customer.allBranches')}</option>
              {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
        )}

        {/* Qarz toifasi filtri + sozlamalar */}
        <div className="w-full sm:w-auto flex items-center gap-2 flex-1 sm:flex-none">
          <select
            value={debtRiskFilter}
            onChange={e => setDebtRiskFilter(e.target.value)}
            aria-label={t('debtRisk.filter')}
            className="w-full sm:w-auto px-3 py-2 xl:px-4 xl:py-3 rounded-xl border border-slate-200 text-sm xl:text-base bg-white text-slate-800 outline-none focus:ring-2 focus:ring-blue-500 shadow-sm"
          >
            <option value="">{t('debtRisk.all')}</option>
            <option value="green">{t('debtRisk.green')}</option>
            <option value="yellow">{t('debtRisk.yellow')}</option>
            <option value="red">{t('debtRisk.red')}</option>
          </select>
          <button type="button" onClick={() => setRiskSettingsOpen(true)} title={t('debtRisk.settings')}
            className="shrink-0 px-3 py-2 xl:py-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-600 hover:bg-slate-50 shadow-sm whitespace-nowrap">
            {t('debtRisk.settings')}
          </button>
        </div>

        {/* Debt Filter */}
        <div className="w-full sm:w-auto min-w-[300px] flex-1 sm:flex-none">
          <div className="flex items-center px-3 py-2 xl:px-4 xl:py-3 rounded-xl border border-slate-200 bg-white shadow-sm focus-within:ring-2 focus-within:ring-blue-500 transition-all">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <Banknote className="size-4 xl:size-5 shrink-0 text-slate-400" />
              <input
                type="number"
                value={filterAmount}
                onChange={e => setFilterAmount(e.target.value)}
                placeholder="0"
                className="w-16 sm:w-20 bg-transparent outline-none font-medium text-sm xl:text-base text-slate-800 placeholder:text-slate-300"
              />
              <span className="text-slate-400 text-[10px] xl:text-xs font-semibold uppercase shrink-0">{t('common.sum')}</span>

              <div className="h-4 w-[1px] bg-slate-200 mx-2 shrink-0" />

              <Listbox value={currentFilter} onChange={(val) => setFilterType(val.key)}>
                <div className="relative flex-1 min-w-0">
                  <ListboxButton className="w-full flex items-center justify-between outline-none cursor-pointer">
                    <span className="block truncate text-slate-600 text-xs sm:text-sm xl:text-base mr-1">
                      {currentFilter.label}
                    </span>
                    <ChevronsUpDown aria-hidden="true" className="shrink-0 size-4 text-slate-400" />
                  </ListboxButton>
                  <ListboxOptions transition className="absolute z-30 mt-3 max-h-72 w-56 -right-3 xl:-right-4 overflow-auto rounded-xl bg-white border border-slate-100 transition duration-100 ease-in data-[closed]:opacity-0 shadow-xl py-1">
                    {filterOptions.map((opt) => (
                      <ListboxOption key={opt.key} value={opt} className="group relative py-2.5 px-4 select-none cursor-pointer text-slate-700 data-[focus]:bg-blue-50 data-[focus]:text-blue-700 outline-none">
                        <div className="flex items-center gap-3">
                          <CircleCheck className={`size-4 shrink-0 ${filterType === opt.key ? 'text-blue-600' : 'text-slate-200'}`} />
                          <span className={`text-xs sm:text-sm truncate ${filterType === opt.key ? 'font-bold text-blue-700' : 'font-normal'}`}>
                            {opt.label}
                          </span>
                        </div>
                      </ListboxOption>
                    ))}
                  </ListboxOptions>
                </div>
              </Listbox>
            </div>
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="flex bg-white rounded-2xl flex-col h-full mb-10 border border-slate-100 shadow-sm ">
        <div className="overflow-x-auto table-fixed scrollbar-thin scrollbar-thumb-slate-200 rounded-t-2xl overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100">
                {[t('common.rowNumber'), t('common.name'), t('common.phone'), tb('customer.branch'), t('customer.salesCol'), t('customer.debtBalance'), t('customer.creditLimit'), `${t('customer.bonusBalance')} / ${t('customer.cashback')}`, t('common.actions')].map(h => (
                  <th key={h} className="px-6 py-3.5 text-left text-[10px] md:text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {customers.map((c, idx) => {
                const rowNumber = (page - 1) * limit + (idx + 1);
                return (
                  <tr key={c.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-6 py-4 text-xs md:text-sm text-center text-slate-500">{rowNumber}</td>
                    <td className="px-6 py-4">
                      <button
                        onClick={() => navigate(`/admin/customers/${c.id}`)}
                        className="flex items-center gap-3 hover:opacity-75 transition-opacity text-left"
                      >
                        <Avatar name={c.name} />
                        <span className="flex flex-col">
                          <span className="text-xs cursor-pointer md:text-sm font-medium text-blue-700 hover:underline">{c.name}</span>
                          {c.customer_type === 'distributor' && (
                            <span className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600">
                              <Truck className="size-3" />{t('distributor.typeDistributor')}{c.territory ? ` · ${c.territory}${c.region ? ` (${c.region})` : ''}` : ''}
                            </span>
                          )}
                          {(c.district || c.address || c.lat != null) && (
                            <span className="mt-0.5 text-[11px] text-slate-400 truncate max-w-[260px]">
                              {c.lat != null ? '📍 ' : ''}{[c.district, c.address].filter(Boolean).join(', ') || t('customerProfile.onMap')}
                            </span>
                          )}
                          {/* Qarz toifasi: ism tagida rangli belgi (yashil / sariq / qizil) */}
                          <DebtRiskBadge risk={c.debt_risk} days={c.debt_days} className="mt-1" />
                        </span>
                      </button>
                    </td>
                    <td className="px-6 py-4 text-xs md:text-sm text-slate-500">{c.phone || '—'}</td>
                    <td className="px-6 py-4 text-xs md:text-sm text-slate-500">{branchName(c.branch_id) || '—'}</td>
                    {/* Sotuvlar: soni, valyutalar bo'yicha alohida summa, qarzli sotuvlar, oxirgi xarid */}
                    <td className="px-6 py-4 text-xs md:text-sm">
                      <div className="flex flex-col gap-0.5 whitespace-nowrap">
                        <span className="font-semibold text-slate-700">{t('customer.salesCount', { n: c.sales_count || 0 })}</span>
                        {Object.entries(c.sales_by_currency || {})
                          .sort(([a], [b]) => (a === 'UZS') - (b === 'UZS') || a.localeCompare(b))
                          .map(([cur, amt]) => (
                            <span key={cur} className="text-slate-500">{fmt(amt)} {cur === 'UZS' ? t('common.sum') : cur}</span>
                          ))}
                        {c.debt_sales_count > 0 && (
                          <span className="text-[11px] font-semibold text-red-600">{t('customer.debtSalesCount', { n: c.debt_sales_count })}</span>
                        )}
                        {c.last_sale_at && (
                          <span className="text-[11px] text-slate-400">{t('customer.lastSale', { date: new Date(c.last_sale_at).toLocaleDateString('uz-UZ') })}</span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      {(() => {
                        const entries = getDebtEntries(c);
                        if (entries.length === 0) {
                          return <span className="text-sm font-bold text-emerald-700">0 {t('common.sum')}</span>;
                        }
                        return (
                          <div className="flex flex-col gap-1">
                            {entries.map(({ currency, amount }) => (
                              <span key={currency} className="text-sm font-bold text-red-700 whitespace-nowrap">
                                {fmt(amount)} {currency}
                              </span>
                            ))}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="px-6 py-4 text-xs md:text-sm text-slate-500">{fmt(c.debt_limit)} {t('common.sum')}</td>
                    <td className="px-6 py-4">
                      <div className="flex flex-col gap-1">
                        <span className="inline-flex items-center whitespace-nowrap gap-1 px-2.5 py-1 bg-amber-50 text-amber-600 text-xs md:text-sm font-semibold rounded-lg w-fit">
                          <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20">
                            <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                          </svg>
                          {fmt(c.bonus_balance || 0)} {t('common.sum')}
                        </span>
                        {(c.cashback_percent > 0) && (
                          <span className={`text-[10px] whitespace-nowrap md:text-xs font-semibold px-2 py-0.5 rounded-full w-fit bg-blue-100 text-blue-700`}>
                            {Number(c.cashback_percent)}% {t('customer.cashback')}
                          </span>
                        )}
                        {(c.loyalty_points > 0) && (
                          <span className={`text-[10px] whitespace-nowrap md:text-xs font-semibold px-2 py-0.5 rounded-full w-fit ${TIERS[tierOf(c.loyalty_points || 0)].cls}`}>
                            {TIERS[tierOf(c.loyalty_points || 0)].label} ({c.loyalty_points})
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <RowMenu
                        onEdit={() => openEdit(c)}
                        onDelete={() => deleteCustomer(c.id, c)}
                        onPay={() => openPay(c)}
                        onPoints={() => openPoints(c)}
                        onHistory={() => openHistory(c)}
                        onPrintBarcode={() => setBarcodeCustomer(c)}
                        canDebt={canDebt}
                        hasDebt={Number(c.debt_balance) > 0 || (c.debt_balances && typeof c.debt_balances === 'object' && Object.values(c.debt_balances).some(v => Number(v) > 0))}
                      />
                    </td>
                  </tr>)
              })}
              {customers.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-6 py-16 text-center">
                    <div className="flex flex-col items-center gap-2 text-slate-400">
                      <svg className="w-10 h-10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                      </svg>
                      <span className="text-sm">{search ? t('common.noData') : t('customer.noCustomers')}</span>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {customers.length > 0 && (
          <div className="px-6 py-3 border-t border-slate-100 flex items-center justify-between text-xs md:text-sm text-slate-500 bg-slate-50">
            <span>{t('common.total')} <strong className="text-slate-700">{totalRecords}</strong> {t('customer.customers').toLowerCase()}</span>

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

            <div className='flex gap-1 md:gap-3 text-right md:text-left items-center flex-col md:flex-row'>
              <span className='hidden md:block'>{t('customer.totalDebt')}:
                <strong className="text-red-500 ml-1">
                  {stats?.total_debts && Object.keys(stats.total_debts).length > 0
                    ? Object.entries(stats.total_debts).map(([c, a]) => `${fmt(a)} ${c === 'UZS' ? t('common.sum') : c}`).join(', ')
                    : `${fmt(totalDebt)} ${t('common.sum')}`}
                </strong>
              </span>

              {/* 5. LIMIT (PAGINATION) LISTBOX */}
              <div className="z-30 ml-auto md:ml-0">
                <Listbox
                  value={limit}
                  onChange={(val) => {
                    const v = Number(val);
                    localStorage.setItem('customers_products_limit', v);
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

      {/* ── ADD / EDIT MODAL ────────────────────────────────── */}
      {(modal === 'add' || modal === 'edit') && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm" onClick={closeModal}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 shrink-0">
              <h3 className="text-lg font-bold text-slate-800">
                {modal === 'add' ? t('customer.addCustomer') : t('customer.editCustomer')}
              </h3>
              <button onClick={closeModal} className="p-2 cursor-pointer hover:bg-slate-100 rounded-xl transition-colors text-slate-400">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <form onSubmit={handleSave} className="flex-1 min-h-0 flex flex-col">
              <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-6">
              <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('customer.fullName')} <span className="text-red-500">*</span></label>
                  <input
                    required
                    value={form.name}
                    onChange={e => setForm({ ...form, name: e.target.value })}
                    placeholder="Javohir Toshmatov"
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('common.phone')}</label>
                  <div className="bg-white text-sm px-3.5 flex border border-slate-200 gap-2 items-center rounded-xl">
                    <span>+998</span>
                    <input
                      value={form.phone}
                      maxLength={9}
                      onChange={e => setForm({ ...form, phone: e.target.value })}
                      placeholder="90 123 45 67"
                      className="w-full border-l border-slate-300 px-2 py-2.5 focus:outline-none"
                    />
                  </div>
                </div>
                {(modal === 'edit' || canDebt) && (
                <div className="col-span-2">
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold text-slate-600">{t('customer.initialCurrentDebt')}</label>
                    {modal === 'edit' ? (
                      canDebt && (
                        <button
                          type="button"
                          onClick={openAdjustDebt}
                          className="text-xs text-amber-700 hover:text-amber-800 font-bold flex items-center gap-1 bg-amber-50 px-2 py-1 rounded-lg"
                        >
                          {t('customer.adjustDebt')}
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, debts: [...form.debts, { amount: '', currency: 'UZS' }] })}
                        className="text-xs text-blue-600 hover:text-blue-700 font-bold flex items-center gap-1 bg-blue-50 px-2 py-1 rounded-lg"
                      >
                        <Plus className="size-3" /> {t('common.add')}
                      </button>
                    )}
                  </div>
                  {modal === 'edit' ? (
                    <div className="space-y-1.5">
                      {getDebtEntries(selected).length === 0 ? (
                        <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-500">0</div>
                      ) : getDebtEntries(selected).map(({ currency: curr, amount: amt }) => (
                        <div key={curr} className="flex items-center justify-between px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm">
                          <span className="font-semibold text-slate-600">{curr}</span>
                          <span className="font-bold text-red-500">{fmt(amt)}</span>
                        </div>
                      ))}
                      <p className="text-[11px] text-slate-400">{t('customer.debtReadOnlyHint')}</p>
                    </div>
                  ) : (
                  <div className="space-y-2">
                    {form.debts.map((debt, idx) => (
                      <div key={idx} className="flex gap-2 items-center group">
                        <div className="flex flex-1 cursor-pointer bg-white items-center border border-slate-200 rounded-xl focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500 transition-all">
                          <Listbox value={debt.currency} onChange={(val) => {
                            const newDebts = form.debts.map((d, i) => i === idx ? { ...d, currency: val } : d);
                            setForm({ ...form, debts: newDebts });
                          }}>
                            <div className="relative">
                              <ListboxButton className="h-[42px] px-3 flex items-center bg-slate-50 border-r border-slate-200 hover:bg-slate-100 rounded-l-xl transition-colors text-sm font-semibold text-slate-700 outline-none w-[85px] justify-between">
                                <span className="block truncate">{debt.currency}</span>
                                <ChevronsUpDown className="size-3.5 text-slate-400 shrink-0" />
                              </ListboxButton>
                              <ListboxOptions className="absolute z-[100] top-full mt-1 left-0 max-h-60 w-[120px] overflow-auto rounded-xl outline-none bg-white text-sm border border-slate-200 shadow-2xl p-1">
                                {currencies?.map((c) => (
                                  <ListboxOption key={c.code} value={c.code} className="group relative py-2 px-3 select-none cursor-pointer rounded-lg text-slate-700 data-[focus]:bg-blue-50 data-[focus]:text-blue-700 outline-none flex items-center justify-between transition-colors">
                                    <span className="block truncate font-medium group-data-[selected]:font-bold">{c.code}</span>
                                    <CheckIcon className="size-3.5 text-blue-600 invisible group-data-[selected]:visible" />
                                  </ListboxOption>
                                ))}
                              </ListboxOptions>
                            </div>
                          </Listbox>
                          <input
                            type="number" step="any"
                            value={debt.amount}
                            onChange={e => {
                              const newDebts = form.debts.map((d, i) => i === idx ? { ...d, amount: e.target.value } : d);
                              setForm({ ...form, debts: newDebts });
                            }}
                            placeholder={t('customer.debtAmountPlaceholder')}
                            className="h-[42px] flex-1 w-full px-3 rounded-r-xl text-sm outline-none bg-transparent"
                          />
                        </div>
                        {form.debts.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const newDebts = form.debts.filter((_, i) => i !== idx);
                              setForm({ ...form, debts: newDebts });
                            }}
                            className="p-2.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors"
                          >
                            <Minus className="size-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  )}
                </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('customer.creditLimit')} ({t('common.sum')})</label>
                  <input
                    type="number" min="0"
                    disabled={!canTerms || creditLimitIgnored}
                    title={!canTerms ? t('customer.noPermissionField') : undefined}
                    value={form.debt_limit}
                    onChange={e => setForm({ ...form, debt_limit: e.target.value })}
                    placeholder="1000000"
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-50 disabled:text-slate-400"
                  />
                  {creditLimitIgnored && (
                    <p className="mt-1 text-[11px] text-amber-600">{tf('customer.creditLimitDistributorOnly', "Kredit limit faqat distribyutor mijozlarga qo'llanadi (Sozlamalar → Sodiqlik dasturi)")}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('customer.initialBonusPoints')}</label>
                  <input
                    type="number" min="0"
                    disabled={modal === 'edit' || !canDebt}
                    title={modal === 'edit' || !canDebt ? t('customer.noPermissionField') : undefined}
                    value={form.loyalty_points}
                    onChange={e => setForm({ ...form, loyalty_points: e.target.value })}
                    placeholder="0"
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold text-slate-600">{t('customer.cardNumber')}</label>
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, card_number: generateCard() })}
                      className="text-xs text-blue-600 hover:text-blue-700 font-medium"
                    >
                      {t('customer.generateCard')}
                    </button>
                  </div>
                  <input
                    value={form.card_number}
                    inputMode="numeric"
                    onChange={e => setForm({ ...form, card_number: e.target.value.replace(/\D/g, '') })}
                    placeholder={t('customer.cardNumberPlaceholder')}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('customer.cashbackPercentLabel')}</label>
                  <input
                    type="number" min="0" max="100" step="0.1"
                    disabled={!canTerms}
                    title={!canTerms ? t('customer.noPermissionField') : undefined}
                    value={form.cashback_percent}
                    onChange={e => setForm({ ...form, cashback_percent: e.target.value })}
                    placeholder={t('customer.cashbackPlaceholderExample')}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('customer.birthDate')}</label>
                  <input
                    type="date"
                    max={new Date().toISOString().slice(0, 10)}
                    value={form.birth_date || ''}
                    onChange={e => setForm({ ...form, birth_date: e.target.value })}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {/* Mijoz turi va hudud (Distribyutorlar moduli yoqilgan bo'lsa) */}
              <div className={`grid grid-cols-1 sm:grid-cols-2 gap-4 ${features?.distribution || form.customer_type === 'distributor' ? '' : 'hidden'}`}>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('distributor.customerType')}</label>
                  <div className="flex gap-0.5 bg-slate-100 p-0.5 rounded-xl">
                    {[['retail', t('distributor.typeRetail')], ['distributor', t('distributor.typeDistributor')]].map(([val, label]) => (
                      <button key={val} type="button"
                        onClick={() => setForm(f => ({ ...f, customer_type: val }))}
                        className={`flex-1 py-2 text-sm font-semibold rounded-lg transition-all ${form.customer_type === val ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                {form.customer_type === 'distributor' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('distributor.territory')}</label>
                    <input
                      value={form.territory}
                      onChange={e => setForm({ ...form, territory: e.target.value })}
                      placeholder={t('distributor.territoryPlaceholder')}
                      className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <p className="mt-1 text-[11px] text-slate-400">{t('distributor.territoryRegionHint')}</p>
                  </div>
                )}
              </div>
              {form.customer_type === 'distributor' && (
                <p className="-mt-2 text-[11px] text-slate-400">{t('distributor.limitHint')}</p>
              )}

              {/* Filial (mijozning "uy filiali") — admin/director/manager */}
              {canBranch && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">{tb('customer.branch')}</label>
                  <select
                    value={form.branch_id}
                    onChange={e => setForm({ ...form, branch_id: e.target.value })}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">{tb('customer.noBranch')}</option>
                    {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </div>
              )}

              {/* Narx turi */}
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-2">{t('customer.priceTypeLabel')}</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    { val: 'sale', label: t('customer.priceTypeRetail'), desc: t('customer.priceTypeRetailDesc'), color: 'blue', icon: 'M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z' },
                    { val: 'wholesale', label: t('customer.priceTypeWholesale'), desc: t('customer.priceTypeWholesaleDesc'), color: 'emerald', icon: 'M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10' },
                    { val: 'cost', label: t('customer.priceTypeCost'), desc: t('customer.priceTypeCostDesc'), color: 'amber', icon: 'M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z' },
                  ].map(({ val, label, desc, color, icon }) => {
                    const isActive = form.price_type === val;
                    return (
                      <button key={val} type="button"
                        disabled={!canTerms}
                        title={!canTerms ? t('customer.noPermissionField') : undefined}
                        onClick={() => setForm(f => ({ ...f, price_type: val }))}
                        className={`relative p-3 rounded-xl border text-left transition-all overflow-hidden disabled:opacity-60 disabled:cursor-not-allowed ${isActive ? `border-${color}-500 bg-${color}-50 ring-4 ring-${color}-500/10` : 'border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300'}`}>
                        {isActive && <div className={`absolute top-0 left-0 w-1 h-full bg-${color}-500`} />}
                        <div className="flex items-start gap-2.5">
                          <div className={`mt-0.5 shrink-0 w-5 h-5 rounded-full flex items-center justify-center ${isActive ? `bg-${color}-500 text-white` : 'bg-slate-100 text-slate-400'}`}>
                            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d={isActive ? "M5 13l4 4L19 7" : icon} /></svg>
                          </div>
                          <div>
                            <div className={`font-bold text-sm leading-none ${isActive ? `text-${color}-700` : 'text-slate-700'}`}>{label}</div>
                            <div className={`text-[11px] mt-1 ${isActive ? `text-${color}-600/70` : 'text-slate-400'}`}>{desc}</div>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* T3.19: maxsus (individual) narxlar — faqat mavjud mijozni tahrirlashda */}
              {modal === 'edit' && selected?.id && (
                <CustomerPricesSection customerId={selected.id} canEdit={canTerms} />
              )}
              </div>
              <div className="lg:border-l lg:border-slate-100 lg:pl-8">
                <CustomerProfileSection
                  form={form}
                  setForm={setForm}
                  customer={modal === 'edit' ? selected : null}
                  pending={pendingFiles}
                  setPending={setPendingFiles}
                  onCustomerUpdated={() => load()}
                />
              </div>
              </div>
              <div className="shrink-0 border-t border-slate-100 px-6 py-4 space-y-3">
              {error && <div className="px-4 py-3 bg-red-50 border border-red-200 text-red-600 text-sm rounded-xl">{error}</div>}
              <div className="flex gap-3">
                <button type="button" onClick={closeModal} className="flex-1 cursor-pointer py-2.5 border border-slate-200 text-slate-600 font-medium text-sm rounded-xl hover:bg-slate-50 transition-colors">
                  {t('common.cancel')}
                </button>
                <button type="submit" disabled={saving} className="flex-1 cursor-pointer py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-semibold text-sm rounded-xl transition-colors">
                  {saving ? t('common.saving') : t('common.save')}
                </button>
              </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── PAY DEBT MODAL ──────────────────────────────────── */}
      {modal === 'pay' && selected && (() => {
        const debt = Number(selected.debt_balance) || 0;
        // Per-currency totals being paid
        const paidPerCurrency = payDebtLength.reduce((acc, item) => {
          const c = item.currencyType || 'UZS';
          acc[c] = (acc[c] || 0) + (Number(item.payAmount) || 0);
          return acc;
        }, {});
        // Total paid converted to UZS for aggregate remaining
        const paid = payDebtLength.reduce((sum, item) => {
          const currency = currencies.find(c => c.code === item.currencyType) || { rate: 1 };
          return sum + (Number(item.payAmount) || 0) * currency.rate;
        }, 0);
        const remaining = Math.max(0, debt - paid);
        const PAY_TYPES = [
          { key: 'cash', label: t('finance.cash') },
          { key: 'card', label: t('customer.payTypeCard') },
          { key: 'uzcard', label: 'Uzcard' },
          { key: 'humo', label: 'Humo' },
          { key: 'transfer', label: t('customer.payTypeTransfer') },
          { key: 'click', label: 'Click' },
          { key: 'payme', label: 'Payme' },
        ]

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-2 md:p-4 bg-slate-900/70 backdrop-blur-sm" onClick={closeModal}>
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[95vh] flex flex-col pointer-events-auto" onClick={e => e.stopPropagation()}>
              {/* Header */}
              <div className="flex items-center justify-between px-4 md:px-7 py-3 md:py-5 border-b border-slate-100 shrink-0">
                <div>
                  <h3 className="text-lg md:text-xl font-bold text-slate-800 tracking-tight">{t('customer.payFromCashierTitle')}</h3>
                  <p className="text-xs md:text-sm text-blue-500 font-medium mt-0.5">{new Date().toLocaleString('uz-UZ').replace(',', '')}</p>
                </div>
                <button onClick={closeModal} className="w-8 h-8 md:w-9 md:h-9 flex items-center justify-center rounded-full hover:bg-slate-100 text-slate-400 transition-colors">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>

              {/* Body */}
              <div className="p-4 md:p-7 overflow-y-auto space-y-5 md:space-y-7 custom-scrollbar">
                {/* Mijoz Info */}
                <div className="flex items-center gap-3 md:gap-4 p-3 md:p-4 bg-slate-50 rounded-xl border border-slate-100">
                  <Avatar name={selected.name} size="lg" />
                  <div className="min-w-0">
                    <div className="font-bold text-slate-800 text-sm md:text-base truncate">{selected.name}</div>
                    {selected.phone && <div className="text-xs md:text-sm text-slate-500 mt-0.5 truncate">{selected.phone}</div>}
                    <div className="text-sm md:text-base font-bold text-red-500 mt-1">
                      {t('customer.importFieldCurrentDebt')}: {fmt(debt)} {t('common.sum')}
                      {selected.debt_balances && Object.keys(selected.debt_balances).length > 0 && (
                        <div className="flex flex-wrap gap-x-2 mt-0.5">
                          {Object.entries(selected.debt_balances).map(([curr, amt]) => (
                            <span key={curr} className="text-[10px] md:text-xs text-slate-500 font-medium">
                              {curr}: {fmt(amt)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Kassa tanlash */}
                <div className="space-y-1.5 md:space-y-2">
                  <label className="text-xs md:text-sm font-semibold text-slate-700">{t('customer.cashierAccountLabel')}</label>
                  <select value={payWallet} onChange={e => setPayWallet(e.target.value)}
                    className="w-full h-11 md:h-12 px-3 md:px-4 border border-slate-200 rounded-xl bg-white text-xs md:text-sm font-medium focus:border-blue-500 outline-none transition-all">
                    <option value="">{t('customer.mainCashier')}</option>
                    {wallets.map(w => <option key={w.id} value={w.id}>{w.name}{w.balance !== undefined ? ` — ${fmt(w.balance)} ${t('common.sum')}` : ''}</option>)}
                  </select>
                </div>

                {/* To'lov miqdori */}
                <div className='flex flex-col gap-1.5'>
                  {payDebtLength.map((item, index) => (
                    <div key={item.id} className='flex w-full items-end gap-2'> {/* items-center dan items-end ga olindi, label tepada turishi uchun */}

                      {/* TO'LOV TURI (SELECT) */}
                      <div className="w-full sm:w-auto min-w-[160px] flex-1 sm:flex-none space-y-1.5 md:space-y-2">
                        <label className="text-xs md:text-sm font-semibold text-slate-700">{t('sale.paymentType')} *</label>
                        <Listbox
                          value={item.payType}
                          onChange={(val) => handleInputChange(index, 'payType', val)}
                        >
                          <div className="relative">
                            <ListboxButton className="w-full cursor-pointer flex items-center pl-4 pr-8 py-3 justify-between rounded-lg border border-slate-200 text-[14px] xl:text-[16px] bg-white text-slate-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors shadow-xs text-left font-medium h-11 md:h-12">
                              <span className="block truncate">
                                {PAY_TYPES.find(pt => pt.key === item.payType)?.label || t('common.selectDots')}
                              </span>
                              <span className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none text-slate-400">
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.5" stroke="currentColor" className="size-4 xl:size-5">
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 15 12 18.75 15.75 15m-7.5-6L12 5.25 15.75 9" />
                                </svg>
                              </span>
                              </ListboxButton>

                            <ListboxOptions className="absolute z-30 mt-1 max-h-60 w-full overflow-auto rounded-md outline-none bg-white text-[14px] xl:text-[16px] border border-slate-200 shadow-lg p-1">
                              {PAY_TYPES.map((pt) => (
                                <ListboxOption
                                  key={pt.key}
                                  value={pt.key}
                                  className="group relative py-1.5 xl:py-2 px-3 select-none cursor-pointer rounded-md text-slate-800 data-[focus]:bg-blue-600 data-[focus]:text-white outline-none transition-colors"
                                >
                                  <div className="flex items-center justify-between">
                                    <span className="block truncate font-normal group-data-[selected]:font-semibold">{pt.label}</span>
                                    <span className="text-blue-600 group-data-[focus]:text-white group-not-data-[selected]:hidden">
                                      <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="2.5" stroke="currentColor" className="size-4">
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                                      </svg>
                                    </span>
                                  </div>
                                </ListboxOption>
                              ))}
                            </ListboxOptions>
                          </div>
                        </Listbox>
                      </div>

                      {/* TO'LOV MIQDORI (INPUT) */}
                      <div className="space-y-1.5 flex-1 md:space-y-2">
                        <label className="text-xs md:text-sm font-semibold text-slate-700">{t('customer.paymentAmount')} *</label>
                        <div className="flex h-11 md:h-12">
                          <input
                            type="number"
                            value={item.payAmount}
                            onChange={e => handleInputChange(index, 'payAmount', e.target.value)}
                            className="flex-1 min-w-0 h-full border border-slate-200 rounded-l-xl px-3 md:px-4 text-sm md:text-base font-medium outline-none focus:border-blue-500 transition-all"
                            placeholder="0"
                          />
                          {/* <select
                            value={item.currencyType || 'UZS'}
                            onChange={(e) => handleInputChange(index, 'currencyType', e.target.value)}
                            className="px-2 md:px-3 flex items-center border-y border-slate-200 text-blue-600 text-xs md:text-sm font-bold bg-white">
                            {currencies.map((cur) => (
                              <option key={cur.code} value={cur.code}>{cur.code}</option>
                            ))}
                          </select> */}

                          <Listbox
                            value={item.currencyType || 'UZS'}
                            onChange={(val) => handleInputChange(index, 'currencyType', val)}
                          >
                            <div className="relative">
                              <ListboxButton className="w-full min-w-[100px] cursor-pointer flex items-center pl-4 pr-8 py-3 justify-between  border-l-0 border border-slate-200 text-[14px] xl:text-[16px] bg-white text-slate-900 outline-none transition-colors shadow-xs text-left font-medium h-11 md:h-12">
                                <span className="block truncate">
                                  {currencies.find(c => c.code === item.currencyType)?.code || t('common.selectDots')}
                                </span>
                                <span className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none text-slate-400">
                                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="1.5" stroke="currentColor" className="size-4 xl:size-5">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 15 12 18.75 15.75 15m-7.5-6L12 5.25 15.75 9" />
                                  </svg>
                                </span>
                              </ListboxButton>

                              <ListboxOptions className="absolute z-30 mt-1 max-h-60 w-full overflow-auto rounded-md outline-none bg-white text-[14px] xl:text-[16px] border border-slate-200 shadow-lg p-1">
                                {currencies.map((pt) => (
                                  <ListboxOption
                                    key={pt.code}
                                    value={pt.code}
                                    className="group relative py-1.5 xl:py-2 px-3 select-none cursor-pointer rounded-md text-slate-800 data-[focus]:bg-blue-600 data-[focus]:text-white outline-none transition-colors"
                                  >
                                    <div className="flex items-center justify-between">
                                      <span className="block truncate font-normal group-data-[selected]:font-semibold">{pt.code}</span>
                                      <span className="text-blue-600 group-data-[focus]:text-white group-not-data-[selected]:hidden">
                                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="2.5" stroke="currentColor" className="size-4">
                                          <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                                        </svg>
                                      </span>
                                    </div>
                                  </ListboxOption>
                                ))}
                              </ListboxOptions>
                            </div>
                          </Listbox>

                          <button
                            type="button"
                            onClick={() => {
                              const currDebt = item.currencyType === 'UZS'
                                ? ((selected.debt_balances && Object.keys(selected.debt_balances).length > 0) ? (selected.debt_balances['UZS'] || 0) : debt)
                                : (Number(selected.debt_balances?.[item.currencyType]) || 0);
                              handleInputChange(index, 'payAmount', String(currDebt));
                            }}
                            className="bg-blue-50 hover:bg-blue-100 text-blue-700 border border-slate-200 border-l-0 font-bold px-3 md:px-4 h-full rounded-r-xl transition-colors whitespace-nowrap text-xs md:text-sm"
                          >
                            {t('admin.dict.all2')}
                          </button>
                        </div>
                      </div>

                      {/* MINUS TUGMASI (O'CHIRISH) */}
                      <button
                        type="button"
                        onClick={() => handleRemoveRow(index)}
                        className='cursor-pointer p-3 bg-red-100 hover:bg-red-200 text-red-600 rounded-xl h-11 md:h-12 flex items-center justify-center shrink-0'
                      >
                        <Minus />
                      </button>

                    </div>
                  ))}

                  {/* QATOR QO'SHISH TUGMASI */}
                  <button
                    type="button"
                    onClick={handleAddRow}
                    className='cursor-pointer flex ml-auto items-center gap-1 hover:bg-blue-50 w-max px-2 py-0.5 rounded-xl'
                  >
                    <Plus className='size-5 text-blue-600' />
                    <span className='text-xs md:text-sm font-semibold text-blue-600'>{t('customer.addPayment')}</span>
                  </button>
                </div>

                {/* Izoh */}
                <div className="space-y-1.5 md:space-y-2">
                  <label className="text-xs md:text-sm font-semibold text-slate-700">{t('common.note')}</label>
                  <textarea rows={2} value={payInfo} onChange={e => setPayInfo(e.target.value)}
                    className="w-full p-3 md:p-4 border border-slate-200 rounded-xl text-xs md:text-sm leading-relaxed focus:ring-2 focus:ring-blue-500 outline-none resize-none transition-all"
                    placeholder={t('customer.optionalPlaceholder')} />
                </div>

                {error && <div className="px-4 py-3 bg-red-50 border border-red-200 text-red-600 text-xs md:text-sm rounded-xl animate-shake">{error}</div>}

                {/* Summary */}
                <div className="flex justify-end">
                  <div className="w-full md:w-auto min-w-64 space-y-2 bg-blue-50/50 rounded-xl p-4 border border-blue-100/50 backdrop-blur-sm">
                    <div className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">{t('customer.debtStatus')}</div>
                    {/* Per-currency debt and payment breakdown */}
                    {Object.entries(paidPerCurrency).map(([curr, payAmt]) => {
                      const currDebt = curr === 'UZS'
                        ? ((selected.debt_balances && Object.keys(selected.debt_balances).length > 0) ? (selected.debt_balances['UZS'] || 0) : debt)
                        : (Number(selected.debt_balances?.[curr]) || 0);
                      const currRemaining = Math.max(0, currDebt - payAmt);
                      const currChange = Math.max(0, payAmt - currDebt);
                      return (
                        <div key={curr} className="space-y-1 pb-2 border-b border-blue-100/50 last:border-0">
                          <div className="flex justify-between text-xs items-center">
                            <span className="text-slate-500 font-medium">{curr} {t('customer.debtSuffix')}:</span>
                            <span className="font-bold text-slate-700">{fmt(currDebt)} {curr}</span>
                          </div>
                          <div className="flex justify-between text-xs items-center">
                            <span className="text-slate-500 font-medium">{t('customer.payment')}:</span>
                            <span className="font-bold text-blue-600">{fmt(payAmt)} {curr}</span>
                          </div>
                          <div className="flex justify-between text-xs items-center">
                            <span className="text-slate-600 font-semibold">{t('customer.remaining')}:</span>
                            <span className={`font-bold ${currRemaining > 0 ? 'text-red-500' : 'text-emerald-600'}`}>
                              {fmt(currRemaining)} {curr}
                            </span>
                          </div>
                          {currChange > 0 && (
                            <div className="flex justify-between text-xs items-center">
                              <span className="text-amber-600 font-bold">{t('customer.change')}:</span>
                              <span className="font-bold text-amber-600">{fmt(currChange)} {curr}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {/* Aggregate UZS remaining for reference */}
                    {Object.keys(paidPerCurrency).length > 0 && (
                      <div className="flex justify-between text-xs items-center pt-1">
                        <span className="text-slate-400 font-medium">{t('customer.totalRemainingUZS')}:</span>
                        <span className={`font-semibold ${remaining > 0 ? 'text-red-400' : 'text-emerald-500'}`}>{fmt(remaining)} UZS</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Footer */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 px-4 md:px-7 py-4 md:py-5 border-t border-slate-100 bg-slate-50 shrink-0">
                <div className="text-xs md:text-sm text-slate-500 font-medium text-center sm:text-left">
                  <span className="font-semibold text-slate-600">{t('customer.remainingAfterPayment')}:</span>
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-0.5">
                    {selected.debt_balances && Object.entries(selected.debt_balances).map(([curr, amt]) => {
                      const willPay = paidPerCurrency[curr] || 0;
                      const afterPay = Math.max(0, Number(amt) - willPay);
                      return (
                        <span key={curr} className={`font-bold ${afterPay > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                          {fmt(afterPay)} {curr}
                        </span>
                      );
                    })}
                    {(!selected.debt_balances || Object.keys(selected.debt_balances).length === 0) && (
                      <span className={`font-bold ${remaining > 0 ? 'text-red-600' : 'text-emerald-600'}`}>{fmt(remaining)} UZS</span>
                    )}
                  </div>
                </div>
                <div className="flex gap-2 md:gap-3 w-full sm:w-auto">
                  <button onClick={closeModal} className="flex-1 sm:flex-none px-4 md:px-6 py-2 md:py-2.5 rounded-xl border border-slate-300 text-slate-600 text-sm font-bold bg-white hover:bg-slate-50 transition-all">
                    {t('common.cancel')}
                  </button>
                  <button disabled={
                    saving ||
                    !payDebtLength.some(item => item.payAmount && Number(item.payAmount) > 0 && item.payType)
                  } onClick={handlePay}
                    className="flex-1 cursor-pointer sm:flex-none px-6 md:px-8 py-2 md:py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold transition-all shadow-lg shadow-blue-200 disabled:opacity-50 disabled:shadow-none flex items-center justify-center gap-2">
                    {saving ? (
                      <span className="flex items-center gap-2"><svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" /></svg>...</span>
                    ) : (
                      <><svg className="w-4 h-4 md:w-5 md:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" /></svg>{t('common.save')}</>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── QARZNI TUZATISH MODALI (T0.26) ───────────────────── */}
      {adjustDebtOpen && selected && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm" onClick={closeAdjustDebt}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between p-6 border-b border-slate-100">
              <h3 className="text-lg font-bold text-slate-800">{t('customer.adjustDebt')}</h3>
              <button type="button" onClick={closeAdjustDebt} className="p-2 hover:bg-slate-100 rounded-xl transition-colors text-slate-400">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <form onSubmit={handleAdjustDebt} className="p-6 space-y-4">
              <div className="p-3 bg-slate-50 rounded-xl text-sm flex items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-slate-800">{selected.name}</div>
                  <div className="text-slate-500 mt-0.5">
                    {t('customer.importFieldCurrentDebt')}:{' '}
                    <span className="font-semibold text-red-500">
                      {getDebtEntries(selected).length
                        ? getDebtEntries(selected).map(d => `${fmt(d.amount)} ${d.currency}`).join(' + ')
                        : '0'}
                    </span>
                  </div>
                </div>
                {getDebtEntries(selected).length > 0 && (
                  <button
                    type="button"
                    onClick={handleZeroDebt}
                    disabled={saving}
                    className="px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 rounded-lg text-xs font-bold transition-all shadow-sm shrink-0"
                    title="Kassaga pul kiritmasdan, qarzni 0 qilish (hisobdan chiqarish)"
                  >
                    Qarzni 0 qilish
                  </button>
                )}
              </div>
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-600">{t('customer.adjustDebtDelta')}</label>
                {adjustRows.map((row, idx) => (
                  <div key={idx} className="flex gap-2 items-center">
                    <select
                      value={row.currency}
                      onChange={e => setAdjustRows(rs => rs.map((r, i) => i === idx ? { ...r, currency: e.target.value } : r))}
                      className="h-[42px] px-2 border border-slate-200 rounded-xl text-sm font-semibold bg-white"
                    >
                      {(currencies?.length ? currencies : [{ code: 'UZS' }]).map(c => <option key={c.code} value={c.code}>{c.code}</option>)}
                    </select>
                    <input
                      type="number" step="any" required={idx === 0}
                      value={row.delta}
                      onChange={e => setAdjustRows(rs => rs.map((r, i) => i === idx ? { ...r, delta: e.target.value } : r))}
                      placeholder="-50000"
                      className="h-[42px] flex-1 w-full px-3 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                    {adjustRows.length > 1 && (
                      <button type="button" onClick={() => setAdjustRows(rs => rs.filter((_, i) => i !== idx))}
                        className="p-2.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors">
                        <Minus className="size-4" />
                      </button>
                    )}
                  </div>
                ))}
                <button type="button" onClick={() => setAdjustRows(rs => [...rs, { currency: 'UZS', delta: '' }])}
                  className="text-xs text-blue-600 hover:text-blue-700 font-bold flex items-center gap-1 bg-blue-50 px-2 py-1 rounded-lg">
                  <Plus className="size-3" /> {t('common.add')}
                </button>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('customer.adjustDebtReason')}</label>
                <input
                  required minLength={3}
                  value={adjustReason}
                  onChange={e => setAdjustReason(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
              {error && <div className="px-4 py-3 bg-red-50 border border-red-200 text-red-600 text-sm rounded-xl">{error}</div>}
              <div className="flex gap-3">
                <button type="button" onClick={closeAdjustDebt} className="flex-1 py-2.5 border border-slate-200 text-slate-600 font-medium text-sm rounded-xl hover:bg-slate-50 transition-colors">
                  {t('common.cancel')}
                </button>
                <button type="submit" disabled={saving || adjustReason.trim().length < 3} className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white font-semibold text-sm rounded-xl transition-colors">
                  {saving ? '...' : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── LOYALTY POINTS MODAL ─────────────────────────────── */}
      {modal === 'points' && selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm" onClick={closeModal}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between p-6 border-b border-slate-100">
              <h3 className="text-lg font-bold text-slate-800">{t('customer.adjustPoints')}</h3>
              <button onClick={closeModal} className="p-2 hover:bg-slate-100 rounded-xl transition-colors text-slate-400">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="p-6 space-y-5">
              <div className="flex items-center gap-3 p-4 bg-amber-50 rounded-xl">
                <Avatar name={selected.name} size="lg" />
                <div>
                  <div className="font-bold text-slate-800">{selected.name}</div>
                  <div className="text-sm text-slate-500">{selected.phone || '—'}</div>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-sm font-bold text-amber-600">{t('customer.loyaltyPoints')}: {selected.loyalty_points || 0}</span>
                    <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${TIERS[tierOf(selected.loyalty_points || 0)].cls}`}>
                      {TIERS[tierOf(selected.loyalty_points || 0)].label}
                    </span>
                  </div>
                </div>
              </div>
              <form onSubmit={handleAdjustPoints} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t('customer.pointsDelta')} <span className="text-slate-400 font-normal">{t('customer.pointsDeltaHint')}</span>
                  </label>
                  <input
                    type="number" required autoFocus
                    value={pointsDelta}
                    onChange={e => setPointsDelta(e.target.value)}
                    placeholder={t('customer.pointsDeltaPlaceholderExample')}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  {pointsDelta && (
                    <p className="text-xs text-slate-500 mt-1.5">
                      {t('customer.resultLabel')}: <strong className="text-slate-700">{Math.max(0, (selected.loyalty_points || 0) + Number(pointsDelta))} {t('customer.pointUnit')}</strong>
                      {' → '}
                      <span className={`font-semibold ${TIERS[tierOf(Math.max(0, (selected.loyalty_points || 0) + Number(pointsDelta)))].cls.replace('bg-', 'text-').split(' ')[0]}`}>
                        {TIERS[tierOf(Math.max(0, (selected.loyalty_points || 0) + Number(pointsDelta)))].label}
                      </span>
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('customer.pointsReason')}</label>
                  <input
                    required minLength={3}
                    value={pointsReason}
                    onChange={e => setPointsReason(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                {error && <div className="px-4 py-3 bg-red-50 border border-red-200 text-red-600 text-sm rounded-xl">{error}</div>}
                <div className="flex gap-3">
                  <button type="button" onClick={closeModal} className="flex-1 py-2.5 border border-slate-200 text-slate-600 font-medium text-sm rounded-xl hover:bg-slate-50 transition-colors">
                    {t('common.cancel')}
                  </button>
                  <button type="submit" disabled={saving || !pointsDelta || pointsReason.trim().length < 3} className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white font-semibold text-sm rounded-xl transition-colors">
                    {saving ? '...' : t('common.save')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── HISTORY MODAL ────────────────────────────────────── */}
      {modal === 'history' && selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm" onClick={closeModal}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between p-6 border-b border-slate-100 shrink-0">
              <h3 className="text-lg font-bold text-slate-800">{t('customer.history')}</h3>
              <button onClick={closeModal} className="p-2 hover:bg-slate-100 rounded-xl transition-colors text-slate-400">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 bg-slate-50/50">
              <div className="flex items-center gap-3 p-4 bg-white border border-slate-100 rounded-xl mb-6 shadow-sm">
                <Avatar name={selected.name} size="lg" />
                <div>
                  <div className="font-bold text-slate-800">{selected.name}</div>
                  <div className="text-sm text-slate-500">{selected.phone || t('customer.noPhoneNumber')}</div>
                </div>
                <div className="ml-auto text-right">
                  <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{t('customer.importFieldCurrentDebt')}</div>
                  <div className={`text-lg font-bold ${Number(selected.debt_balance) > 0 ? 'text-red-500' : 'text-slate-700'}`}>
                    {fmt(selected.debt_balance)} {t('common.sum')}
                  </div>
                </div>
              </div>

              {loadingHistory ? (
                <div className="py-12 flex justify-center">
                  <div className="w-8 h-8 border-4 border-blue-200 border-t-blue-600 rounded-full animate-spin"></div>
                </div>
              ) : error ? (
                <div className="p-4 bg-red-50 text-red-600 rounded-xl text-center text-sm">{error}</div>
              ) : history.length === 0 ? (
                <div className="text-center py-12 text-slate-400">
                  <svg className="w-12 h-12 mx-auto mb-3 text-slate-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                  {t('customer.noHistory')}
                </div>
              ) : (
                <div className="space-y-4 relative before:absolute before:inset-0 before:ml-5 before:-translate-x-px md:before:mx-auto md:before:translate-x-0 before:h-full before:w-0.5 before:bg-slate-200">
                  {history.map((item, idx) => {
                    const isSale = item.type === 'sale';
                    const dateObj = new Date(item.date);
                    return (
                      <div key={idx} className="relative flex items-center justify-between md:justify-normal md:odd:flex-row-reverse group is-active">
                        <div className="flex items-center justify-center w-10 h-10 rounded-full border-4 border-white bg-slate-50 shrink-0 md:order-1 md:group-odd:-translate-x-1/2 md:group-even:translate-x-1/2 z-10 shadow-sm">
                          {isSale ? (
                            <svg className="w-4 h-4 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
                            </svg>
                          ) : (
                            <svg className="w-4 h-4 text-emerald-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
                            </svg>
                          )}
                        </div>
                        <div className="w-[calc(100%-4rem)] md:w-[calc(50%-2.5rem)] p-4 rounded-xl border border-slate-100 bg-white shadow-sm">
                          <div className="flex items-center justify-between mb-1">
                            <span className={`text-xs font-bold uppercase px-2 py-0.5 rounded-md ${isSale ? 'bg-blue-50 text-blue-600' : 'bg-emerald-50 text-emerald-600'}`}>
                              {isSale ? t('customer.purchase') : t('customer.payment')}
                            </span>
                            <span className="text-xs text-slate-400 font-medium">
                              {dateObj.toLocaleDateString('uz-UZ')} {dateObj.toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>
                          <div className="mt-2 text-slate-700">
                            {isSale ? (
                              <div className="space-y-1 text-sm">
                                <div className="flex justify-between">
                                  <span className="text-slate-500">{t('customer.totalAmountShort')}:</span>
                                  <span className="font-semibold">{fmt(item.amount)} {t('common.sum')}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-slate-500">{t('common.paid')}:</span>
                                  <span className="font-medium text-emerald-600">{fmt(item.paid)} {t('common.sum')}</span>
                                </div>
                                {item.debt > 0 && (
                                  <div className="flex justify-between border-t border-slate-100 pt-1 mt-1">
                                    <span className="text-slate-500">{t('customer.toDebt')}:</span>
                                    <span className="font-bold text-red-500">{fmt(item.debt)} {t('common.sum')}</span>
                                  </div>
                                )}
                                {item.cashier && (
                                  <div className="flex justify-between text-xs">
                                    <span className="text-slate-400">{tb('customer.cashier')}:</span>
                                    <span className="font-medium text-slate-600">{item.cashier}</span>
                                  </div>
                                )}
                                {(item.warehouse_name || item.branch_name) && (
                                  <div className="flex justify-between text-xs">
                                    <span className="text-slate-400">{tb('customer.warehouseBranch')}:</span>
                                    <span className="font-medium text-slate-600">{[item.warehouse_name, item.branch_name].filter(Boolean).join(' / ')}</span>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="flex justify-between items-center text-sm">
                                <span className="text-slate-500">{t('customer.paidAmount')}:</span>
                                <span className="font-bold text-emerald-600 text-base">+{fmt(item.amount)} {t('common.sum')}</span>
                              </div>
                            )}
                            {!isSale && (item.cashier || item.branch_name) && (
                              <div className="mt-1 flex justify-between text-xs">
                                <span className="text-slate-400">{item.cashier ? `${tb('customer.cashier')}: ${item.cashier}` : ''}</span>
                                <span className="font-medium text-slate-600">{item.branch_name || ''}</span>
                              </div>
                            )}
                            {item.op_type === 'debt_edit' && (item.edited_by || item.reason) && (
                              <div className="mt-2 pt-2 border-t border-slate-100 text-xs text-slate-500 space-y-0.5">
                                {item.edited_by && <div>{t('customer.historyEditedBy')}: <span className="font-semibold text-slate-700">{item.edited_by.name}</span></div>}
                                {item.reason && <div>{t('customer.historyReason')}: <span className="font-semibold text-slate-700">{item.reason}</span></div>}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="p-4 border-t border-slate-100 bg-white rounded-b-2xl shrink-0">
              <button onClick={closeModal} className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-colors">
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── IMPORT MODAL (Full screen) ────────────── */}
      {importOpen && (
        <div className="fixed inset-0 z-50 bg-slate-50 flex flex-col">
          {/* Top Bar */}
          <div className="flex items-center justify-between px-6 py-3 border-b border-slate-200 bg-white shadow-sm shrink-0">
            <div className="flex items-center gap-3">
              <button onClick={resetImport} className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 transition-colors">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
              <h2 className="text-xl font-bold text-slate-800">{t('customer.importCustomersFromExcelTitle')}</h2>
            </div>
            <div className="flex items-center gap-3">
              <button onClick={downloadTemplate} className="inline-flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold rounded-lg transition-colors">
                {t('customer.importTemplate')}
              </button>
              <label className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-50 hover:bg-slate-100 text-slate-600 text-sm font-semibold rounded-lg border border-slate-200 cursor-pointer">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                {t('customer.chooseFile')}
                <input type="file" accept=".xlsx,.xls" className="hidden" onChange={e => { const f = e.target.files[0]; e.target.value = ''; if (f) parseExcel(f); }} />
              </label>
              <button
                onClick={handleImport}
                disabled={!buildPayload().length || importLoading || !(Object.values(colMap).includes('Ism') || (allowUpdate && (Object.values(colMap).includes('Telefon') || Object.values(colMap).includes('Karta raqami'))))}
                className="inline-flex items-center gap-2 px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-bold rounded-lg transition-colors border border-transparent"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" /></svg>
                {importLoading ? `${t('common.saving')} ${importProgress}%` : t('common.save')}
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto flex flex-col">
            {!importFile ? (
              <div className="flex-1 flex flex-col items-center justify-center text-slate-400">
                <svg className="w-16 h-16 mb-4 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9 13h6m-3-3v6m5 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                <p className="text-lg font-medium">{t('customer.uploadExcelToStart')}</p>
              </div>
            ) : (
              <div className="flex-1 flex flex-col overflow-hidden animate-fadeIn">
                {/* Options Toolbar */}
                <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between shadow-sm bg-white shrink-0">
                  <div className="flex items-center gap-6">
                    <label className="flex items-center gap-2 cursor-pointer group" onClick={() => setAllowUpdate(a => !a)}>
                      <div className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${allowUpdate ? 'bg-blue-600' : 'bg-slate-200'}`}>
                        <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${allowUpdate ? 'translate-x-6' : 'translate-x-1'}`} />
                      </div>
                      <span className="text-sm font-semibold text-slate-700 group-hover:text-blue-600 transition-colors">{t('customer.updateCustomersIfExists')}</span>
                    </label>
                    {/* T4.5: barcha qatorlar uchun filial ("Filial" ustuni bo'lsa o'sha ustun ustun) */}
                    {branches.length > 0 && (
                      <label className="flex items-center gap-2 text-sm font-semibold text-slate-700" title={t('customer.importBranchHint')}>
                        {t('customer.importBranchLabel')}:
                        <select value={importBranchId} onChange={e => setImportBranchId(e.target.value)}
                          className="h-9 px-3 border border-slate-200 rounded-xl text-sm font-semibold bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500">
                          <option value="">{t('customer.importBranchNone')}</option>
                          {branches.filter(b => b.is_active !== false).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                        </select>
                      </label>
                    )}
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="flex items-center gap-3 bg-white border border-slate-200 px-3 py-1.5 rounded-xl">
                      <span className="text-sm font-medium text-slate-600">{t('customer.skipRowsLabel')}:</span>
                      <button onClick={() => setSkipRows(Math.max(0, skipRows - 1))} className="w-8 h-8 flex items-center justify-center bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors font-bold text-slate-600">−</button>
                      <span className="text-sm font-bold w-6 text-center">{skipRows}</span>
                      <button onClick={() => setSkipRows(skipRows + 1)} className="w-8 h-8 flex items-center justify-center bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors font-bold text-slate-600">+</button>
                    </div>
                  </div>
                </div>

                <div className="flex-1 flex flex-col overflow-hidden">
                  <div className="px-6 py-2.5 flex items-center justify-between border-b border-slate-100 shrink-0 bg-white">
                    <span className="text-sm text-slate-600 font-medium">
                      {t('customer.importCountLabel')}: <strong>{buildPayload().length} {t('common.item')}</strong>
                    </span>
                    {!(Object.values(colMap).includes('Ism') || (allowUpdate && (Object.values(colMap).includes('Telefon') || Object.values(colMap).includes('Karta raqami')))) && (
                      <span className="text-sm font-semibold text-red-500 animate-pulse">
                        * {allowUpdate ? t('customer.importRequiredColumnsUpdate') : t('customer.fullName')} {t('customer.importColumnRequiredSuffix')}
                      </span>
                    )}
                  </div>

                  <div className="flex-1 overflow-auto">
                    {importRows.length > 0 && (
                      <table className="min-w-full text-sm border-collapse bg-white">
                        <thead className="sticky top-0 z-10 bg-slate-50 shadow-sm animate-fadeIn">
                          {/* Row 1: Mappings & Currencies */}
                          <tr className="bg-slate-100">
                            <th className="px-3 py-2.5 text-left font-bold text-slate-500 border-b border-slate-200 w-12 text-sm bg-slate-100">#</th>
                            {Object.keys(importRows[0]).map(col => {
                              const mappedField = colMap[col] || '';
                              const isDebtField = mappedField === 'Qarz';
                              const selCurId = isDebtField ? (importDebtCurrency || '') : '';
                              return (
                                <th key={col} className="px-2 py-2 border-b border-slate-200 min-w-[180px] bg-slate-100 text-left">
                                  <select
                                    value={mappedField}
                                    onChange={e => {
                                      const oldField = colMap[col] || '';
                                      const newField = e.target.value;
                                      if (oldField === 'Qarz' && newField !== 'Qarz') {
                                        setImportDebtCurrency('');
                                      }
                                      setColMap(m => ({ ...m, [col]: newField }));
                                    }}
                                    className={`w-full px-2 py-1.5 text-xs font-bold rounded-lg border outline-none cursor-pointer transition-colors ${mappedField && mappedField !== '__SKIP__'
                                      ? 'border-blue-300 bg-blue-50 text-blue-700'
                                      : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300'
                                      }`}
                                  >
                                    {IMPORT_FIELDS.map(f => (
                                      <option key={f.key} value={f.key}>{f.label}</option>
                                    ))}
                                  </select>
                                  {isDebtField && (
                                    <div className="mt-1.5">
                                      <select
                                        value={selCurId}
                                        onChange={e => setImportDebtCurrency(e.target.value)}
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
                          {/* Row 2: Excel Headers */}
                          <tr className="bg-slate-700 text-white">
                            <th className="px-3 py-2.5 text-center text-sm font-bold w-12 bg-slate-700">№</th>
                            {Object.keys(importRows[0]).map(col => (
                              <th key={col} className="px-3 py-2.5 text-left text-sm font-semibold whitespace-nowrap bg-slate-700">{col}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white">
                          {importRows
                            .slice((importPage - 1) * IMPORT_LIMIT, importPage * IMPORT_LIMIT)
                            .map((row, i) => {
                              const absIdx = (importPage - 1) * IMPORT_LIMIT + i;
                              const skipped = absIdx < skipRows;
                              return (
                                <tr key={absIdx} className={`hover:bg-slate-50/50 transition-colors ${skipped ? 'opacity-40 bg-slate-50' : ''}`}>
                                  <td className="px-3 py-2 text-slate-400 font-bold border-r border-slate-100 bg-slate-50/80 text-center select-none w-12">
                                    {absIdx + 1}
                                    {skipped && <span className="text-[10px] text-amber-500 block leading-none font-semibold">{t('customer.importSkipBadge')}</span>}
                                  </td>
                                  {Object.keys(importRows[0]).map(col => (
                                    <td key={col} className={`p-0 border-x border-slate-100 min-w-[150px] ${skipped ? 'bg-slate-100/50' : ''}`}>
                                      <input
                                        type="text"
                                        value={String(row[col] ?? '')}
                                        onChange={(e) => {
                                          const newRows = [...importRows];
                                          newRows[absIdx] = { ...newRows[absIdx], [col]: e.target.value };
                                          setImportRows(newRows);
                                        }}
                                        className="w-full px-3 py-2 text-sm outline-none transition-all font-medium text-slate-700 bg-transparent focus:bg-blue-50/30 focus:shadow-inner"
                                      />
                                    </td>
                                  ))}
                                </tr>
                              );
                            })}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {/* Pagination Controls */}
                  {importRows.length > 0 && (
                    <div className="px-6 py-3 border-t border-slate-100 flex items-center justify-between bg-white shrink-0 shadow-inner">
                      <span className="text-sm text-slate-500">
                        {t('customer.importPaginationInfo', { total: importRows.length, from: Math.min((importPage - 1) * IMPORT_LIMIT + 1, importRows.length), to: Math.min(importPage * IMPORT_LIMIT, importRows.length) })}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setImportPage(p => Math.max(1, p - 1))}
                          disabled={importPage === 1}
                          className="px-3 py-1.5 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40 transition-colors"
                        >{t('common.prev')}</button>
                        {Array.from({ length: Math.ceil(importRows.length / IMPORT_LIMIT) }, (_, i) => i + 1).slice(
                          Math.max(0, importPage - 3), Math.min(Math.ceil(importRows.length / IMPORT_LIMIT), importPage + 2)
                        ).map(p => (
                          <button
                            key={p}
                            onClick={() => setImportPage(p)}
                            className={`w-9 h-9 rounded-lg text-sm font-semibold transition-colors ${p === importPage ? 'bg-blue-600 text-white font-bold' : 'border border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                          >{p}</button>
                        ))}
                        <button
                          onClick={() => setImportPage(p => Math.min(Math.ceil(importRows.length / IMPORT_LIMIT), p + 1))}
                          disabled={importPage >= Math.ceil(importRows.length / IMPORT_LIMIT)}
                          className="px-3 py-1.5 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40 transition-colors"
                        >{t('common.next')}</button>
                        <span className="text-sm text-slate-400 ml-2">{t('common.limit')}:</span>
                        <span className="px-2 py-1 border border-slate-200 rounded-lg text-sm font-bold text-slate-600">{IMPORT_LIMIT}</span>
                      </div>
                    </div>
                  )}

                </div>
              </div>
            )}

            {/* Progress bar */}
            {importLoading && (
              <div className="px-6 py-4 border-t border-slate-100 bg-white shrink-0 animate-fadeIn">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-slate-600">{t('common.loading')}</span>
                  <span className="text-sm font-bold text-blue-600">{importProgress}%</span>
                </div>
                <div className="w-full bg-slate-200 rounded-full h-3 overflow-hidden">
                  <div
                    className="bg-blue-500 h-3 rounded-full transition-all duration-300"
                    style={{ width: `${importProgress}%` }}
                  />
                </div>
                <p className="text-xs text-slate-400 mt-1.5">
                  {Math.round(buildPayload().length * importProgress / 100).toLocaleString()} / {buildPayload().length.toLocaleString()} {t('customer.customers').toLowerCase()}
                </p>
              </div>
            )}

            {/* Result panel */}
            {importResult && (
              <div className="px-6 py-4 bg-white border-t border-slate-100 animate-fadeIn">
                <div className="flex items-center gap-4 flex-wrap">
                  <div className="px-5 py-3 bg-emerald-50 rounded-xl text-center min-w-[120px]">
                    <div className="text-3xl font-black text-emerald-600">{importResult.created}</div>
                    <div className="text-sm font-semibold text-emerald-500">{t('customer.importCreatedLabel')}</div>
                  </div>
                  {importResult.updated > 0 && (
                    <div className="px-5 py-3 bg-blue-50 rounded-xl text-center min-w-[120px]">
                      <div className="text-3xl font-black text-blue-600">{importResult.updated}</div>
                      <div className="text-sm font-semibold text-blue-500">{t('customer.importUpdatedLabel')}</div>
                    </div>
                  )}
                  <div className={`px-5 py-3 rounded-xl text-center min-w-[120px] ${importResult.skipped > 0 ? 'bg-amber-50' : 'bg-slate-50'}`}>
                    <div className={`text-3xl font-black ${importResult.skipped > 0 ? 'text-amber-600' : 'text-slate-400'}`}>{importResult.skipped}</div>
                    <div className={`text-sm font-semibold ${importResult.skipped > 0 ? 'text-amber-500' : 'text-slate-400'}`}>{t('customer.importSkippedLabel')}</div>
                  </div>
                  <div className="flex-1 min-w-0 space-y-2">
                    {importResult.errors?.length > 0 && (
                      <div className="space-y-1 max-h-32 overflow-y-auto">
                        {importResult.errors.map((e, i) => (
                          <div key={`e-${i}`} className="flex items-start gap-2 px-3 py-2 bg-amber-50 border border-amber-100 rounded-lg text-sm bg-destructive/10 animate-shake">
                            <span className="font-bold text-amber-600 shrink-0">#{e.row}</span>
                            <span className="text-amber-700">{e.name && <span className="font-semibold">{e.name}: </span>}{e.error}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {importResult.warnings?.length > 0 && (
                      <div className="space-y-1 max-h-32 overflow-y-auto">
                        {importResult.warnings.map((w, i) => (
                          <div key={`w-${i}`} className="flex items-start gap-2 px-3 py-2 bg-blue-50 border border-blue-100 rounded-lg text-sm">
                            <span className="font-bold text-blue-600 shrink-0">#{w.row}</span>
                            <span className="text-blue-700">{w.warning}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
            {importError && (
              <div className="mx-6 mb-4 px-4 py-3 bg-red-50 border border-red-200 text-red-600 text-sm rounded-xl animate-shake">{importError}</div>
            )}
          </div>
        </div>
      )}

      {riskSettingsOpen && (
        <DebtRiskSettingsModal onClose={() => setRiskSettingsOpen(false)} onSaved={() => load()} />
      )}
      {barcodeCustomer && (
        <CustomerBarcodePrintModal customer={barcodeCustomer} onClose={() => setBarcodeCustomer(null)}
          onCustomerUpdated={(upd) => setCustomers(prev => prev.map(x => x.id === upd.id ? { ...x, card_number: upd.card_number } : x))} />
      )}
    </div>
  );
}

const PAY_TYPES_LIST = [
  { v: 'cash', lKey: 'finance.cash' },
  { v: 'card', lKey: 'customer.payTypeCard' },
  { v: 'uzcard', lKey: null, l: 'Uzcard' },
  { v: 'humo', lKey: null, l: 'Humo' },
  { v: 'bank', lKey: 'customer.payTypeTransfer' },
  { v: 'click', lKey: null, l: 'Click' },
  { v: 'payme', lKey: null, l: 'Payme' },
];

const parseAmt = (s) => {
  const clean = String(s || '').replace(/\s/g, '').replace(',', '.');
  // If dot appears as thousands separator (e.g. "4.700" or "54.700")
  // detect: dot followed by exactly 3 digits at end → thousands sep
  const thousandsDot = /^[\d.]+$/.test(clean) && /\.\d{3}$/.test(clean) && (clean.match(/\./g) || []).length === 1;
  return parseFloat(thousandsDot ? clean.replace('.', '') : clean) || 0;
};

function TolovTab({ customers, stats, reloadStats }) {
  const { t } = useLang();
  const [debtors, setDebtors] = useState([]);
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(false);
  const [sel, setSel] = useState(null);
  const [form, setForm] = useState({ description: '', wallet_id: '' });
  const [payments, setPayments] = useState([{ payType: 'cash', amount: '', currency: 'UZS' }]);
  const [saving, setSaving] = useState(false);
  const [currencies, setCurrencies] = useState([]);
  const [wallets, setWallets] = useState([]);
  const [err, setErr] = useState('');

  useEffect(() => {
    api.get('/currencies').then(r => setCurrencies(r.data)).catch(() => { });
    api.get('/finance/wallets').then(r => {
      setWallets(r.data);
      if (r.data.length > 0) setForm(f => ({ ...f, wallet_id: String(r.data[0].id) }));
    }).catch(() => { });
  }, []);

  const load = () => {
    api.get('/customers', { params: { limit: 500 }, _silent: true })
      .then(r => setDebtors((Array.isArray(r.data) ? r.data : []).filter(c => Number(c.debt_balance) > 0 || (c.debt_balances && typeof c.debt_balances === 'object' && Object.values(c.debt_balances).some(v => Number(v) > 0)))))
      .catch(e => toast.error(e.response?.data?.detail || e.message || t('auth.errGeneral')));
  };
  useEffect(() => { load(); }, []);

  const filtered = search.trim()
    ? debtors.filter(c =>
      c.name?.toLowerCase().includes(search.toLowerCase()) ||
      c.phone?.includes(search)
    )
    : [...debtors];

  filtered.sort((a, b) => Number(b.debt_balance) - Number(a.debt_balance));
  const totalDebt = stats?.total_debt || 0;

  const openModal = (c = null) => {
    setSel(c);
    setForm(f => ({ ...f, description: '' }));
    setPayments([{ payType: 'cash', amount: '', currency: 'UZS' }]);
    setErr('');
    setModal(true);
  };
  const close = () => { setModal(false); setSel(null); setErr(''); };

  const addPayment = () => setPayments(p => [...p, { payType: 'cash', amount: '', currency: 'UZS' }]);
  const removePayment = (i) => setPayments(p => p.filter((_, idx) => idx !== i));
  const updatePayment = (i, field, val) => {
    setPayments(p => p.map((x, idx) => idx === i ? { ...x, [field]: val } : x));
  };

  const handlePay = async (e) => {
    e.preventDefault();
    if (!sel) { setErr(t('customer.selectCustomerError')); return; }

    const validPayments = payments.map(p => ({
       ...p,
       amount: parseAmt(p.amount)
    })).filter(p => p.amount > 0);

    if (validPayments.length === 0) { setErr(t('customer.amountNotEnteredError')); return; }

    setSaving(true); setErr('');
    try {
      await api.post(`/customers/${sel.id}/pay-debt`, {
        wallet_id: form.wallet_id ? Number(form.wallet_id) : undefined,
        reason: form.description || `${t('customer.customerPaymentReason')}: ${sel.name}`,
        payments: validPayments.map(p => ({
          payment_type: p.payType,
          amount: p.amount,
          currency: p.currency,
          rate: p.currency === 'UZS' ? 1 : (currencies.find(c => c.code === p.currency)?.rate || 1)
        }))
      });
      toast.success(t('customer.paymentAcceptedSuccess'));
      close();
      load();
      reloadStats?.();
    } catch (e) {
      setErr(e.response?.data?.detail || t('auth.errGeneral'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 w-full gap-x-4 gap-y-2">
        <div className="bg-white rounded-lg w-full lg:rounded-2xl shadow-sm border border-slate-100 p-2.25 lg:p-3 xl:p-5 flex items-center gap-4">
          <div className="w-10 h-10 xl:w-12 xl:h-12 rounded-lg lg:rounded-xl bg-red-100 flex items-center justify-center shrink-0">
            <Users className="size-5 xl:size-6 text-red-500" />
          </div>
          <div className='flex flex-col gap-1'>
            <div className="text-[10px] lg:text-xs leading-none font-semibold text-slate-400 uppercase tracking-wider">{t('customer.totalDebtors')}</div>
            <div className="text-[16px] leading-none lg:text-xl font-bold text-red-500 mt-0.5">{(stats?.total_debtors || 0).toLocaleString()}</div>
          </div>
        </div>
        <div className="bg-white rounded-lg w-full lg:rounded-2xl shadow-sm border border-slate-100 p-2.25 lg:p-3 xl:p-5 flex items-center gap-4">
          <div className="w-10 h-10 xl:w-12 xl:h-12 rounded-lg lg:rounded-xl bg-red-100 flex items-center justify-center shrink-0">
            <CreditCard className="size-6 text-red-500" />
          </div>
          <div className='flex flex-col gap-1'>
            <div className="text-[10px] lg:text-xs leading-none font-semibold text-slate-400 uppercase tracking-wider">{t('customer.totalDebt')}</div>
            {stats?.total_debts && Object.keys(stats.total_debts).length > 0 ? (
              Object.entries(stats.total_debts).map(([curr, amt]) => (
                <div key={curr} className="text-[16px] leading-none lg:text-xl font-bold text-red-500 mt-0.5">
                  {fmt(amt)} {curr === 'UZS' ? t('common.sum') : curr}
                </div>
              ))
            ) : (
              <div className="text-[16px] leading-none lg:text-xl font-bold text-red-500 mt-0.5">{fmt(totalDebt)} {t('common.sum')}</div>
            )}
          </div>
        </div>
      </div>

      <div className="flex gap-3">
        <div className="relative flex-1">
          <svg className="absolute shrink-0 left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
          <input className="w-full pl-10 pr-4 py-2 md:py-2.5 border border-slate-200 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            placeholder={t('customer.searchNamePhonePlaceholder')} value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <button onClick={() => openModal()}
          className="px-3 md:px-4 h-max py-2.5 md:py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs md:text-sm font-semibold rounded-xl flex items-center gap-2 shadow-sm transition-all">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" /></svg>
          {t('customer.newPayment')}
        </button>
      </div>

      <div className="bg-white overflow-x-auto rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        <table className="min-w-full">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-100">
              {['#', t('common.name'), t('common.phone'), t('customer.debtBalance'), t('customer.creditLimit'), ''].map(h =>
                <th key={h} className="px-5 py-3.5 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">{h}</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {filtered.map((c, i) => (
              <tr key={c.id} className="hover:bg-slate-50 transition-colors">
                <td className="px-5 py-4 text-xs md:text-sm text-slate-400">{i + 1}</td>
                <td className="px-5 py-4">
                  <div className="flex items-center gap-2.5">
                    <Avatar name={c.name} />
                    <span className="text-xs md:text-sm font-semibold text-slate-800">{c.name}</span>
                  </div>
                </td>
                <td className="px-5 py-4 text-xs md:text-sm text-slate-500">{c.phone || '—'}</td>
                <td className="px-5 py-4">
                  {(() => {
                    const balances = c.debt_balances && typeof c.debt_balances === 'object' && Object.keys(c.debt_balances).length > 0
                      ? c.debt_balances
                      : { 'UZS': c.debt_balance };
                    const hasDebt = Object.values(balances).some(v => Number(v) > 0);
                    if (!hasDebt) return <span className="text-xs md:text-sm font-bold text-emerald-600">0 {t('common.sum')}</span>;
                    return (
                      <div className="flex flex-col gap-1">
                        {Object.entries(balances).map(([curr, amt]) => Number(amt) > 0 && (
                          <span key={curr} className="text-xs md:text-sm font-bold text-red-600 whitespace-nowrap">
                            {fmt(amt)} {curr}
                          </span>
                        ))}
                      </div>
                    );
                  })()}
                </td>
                <td className="px-5 py-4 text-xs md:text-sm text-slate-400">{fmt(c.debt_limit)} {t('common.sum')}</td>
                <td className="px-5 py-4">
                  <button onClick={() => openModal(c)}
                    className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 whitespace-nowrap cursor-pointer text-emerald-700 text-[10px] md:text-xs font-semibold rounded-lg border border-emerald-200 flex items-center gap-1.5 transition-all">
                    <svg className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" /></svg>
                    {t('customer.acceptPayment')}
                  </button>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={6} className="px-5 py-14 text-center text-slate-400 text-sm">
                {search ? t('error.notFound') : t('customer.allCustomersPaidDebt')}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm" onClick={close}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between p-6 border-b border-slate-100">
              <h3 className="text-lg font-bold text-slate-800">{t('customer.acceptPayment')}</h3>
              <button onClick={close} className="p-2 hover:bg-slate-100 rounded-xl text-slate-400">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            <form onSubmit={handlePay} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('customer.customerLabel')} *</label>
                <CustSearch customers={customers} value={sel?.id || ''} onChange={id => {
                  const c = customers.find(x => x.id === id);
                  setSel(c || null);
                }} />
              </div>
              {sel && (
                <div className="p-3 bg-red-50 border border-red-100 rounded-xl flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-slate-800 text-sm">{sel.name}</div>
                    {sel.phone && <div className="text-xs text-slate-400 mt-0.5">{sel.phone}</div>}
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-slate-400">{t('customer.currentDebtsLabel')}</div>
                    {(() => {
                      const balances = sel.debt_balances && typeof sel.debt_balances === 'object' && Object.keys(sel.debt_balances).length > 0
                        ? sel.debt_balances
                        : { 'UZS': sel.debt_balance };
                      return (
                        <div className="flex flex-col gap-1 items-end mt-1">
                          {Object.entries(balances).map(([curr, amt]) => Number(amt) > 0 && (
                            <span key={curr} className="text-sm font-bold text-red-600">
                              {fmt(amt)} {curr}
                            </span>
                          ))}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('customer.cashierWalletLabel')}</label>
                <select value={form.wallet_id} onChange={e => setForm(f => ({ ...f, wallet_id: e.target.value }))}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-blue-500">
                  {wallets.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-2 mt-2 uppercase tracking-wider">{t('customer.paymentsLabel')}</label>
                <div className="space-y-2">
                  {payments.map((p, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <select value={p.payType} onChange={e => updatePayment(i, 'payType', e.target.value)} className="w-1/3 min-w-24 border border-slate-200 rounded-xl px-2 py-2 text-sm bg-slate-50 outline-none">
                        {PAY_TYPES_LIST.filter(pt => pt.v !== 'mixed' && pt.v !== 'debt').map(pt => <option key={pt.v} value={pt.v}>{pt.lKey ? t(pt.lKey) : pt.l}</option>)}
                      </select>
                      <select value={p.currency} onChange={e => updatePayment(i, 'currency', e.target.value)} className="w-20 border border-slate-200 rounded-xl px-2 py-2 text-sm bg-slate-50 outline-none">
                        <option value="UZS">UZS</option>
                        {currencies.filter(c => c.code !== 'UZS').map(c => <option key={c.code} value={c.code}>{c.code}</option>)}
                      </select>
                      <input type="text" inputMode="decimal" placeholder="0.00" value={p.amount} onChange={e => updatePayment(i, 'amount', e.target.value)} className="w-1/3 flex-1 min-w-24 border border-slate-200 rounded-xl px-2 py-2 text-sm font-semibold outline-none" />
                      {payments.length > 1 && (
                        <button type="button" onClick={() => removePayment(i)} className="p-2 text-slate-300 hover:text-red-500 rounded-xl transition-colors">✕</button>
                      )}
                    </div>
                  ))}
                  <button type="button" onClick={addPayment} className="w-full mt-2 py-2 border-2 border-dashed border-blue-200 text-blue-600 hover:bg-blue-50 font-bold text-sm rounded-xl transition-all">
                    + {t('customer.addMore')}
                  </button>
                </div>
              </div>

              {sel && payments.some(p => parseAmt(p.amount) > 0) && (
                <div className="text-xs text-slate-500 mt-2 font-medium bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div className="mb-1 flex justify-between">
                    <span>{t('customer.totalUZSEquivalent')}:</span>
                    <span className="font-bold text-blue-700">
                      {fmt(payments.reduce((acc, p) => {
                        const r = p.currency === 'UZS' ? 1 : (currencies.find(c => c.code === p.currency)?.rate || 1);
                        return acc + (parseAmt(p.amount) * r);
                      }, 0))} s
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t('customer.debtAfterPayment')}:</span>
                    <span className="font-bold text-amber-600">
                      {fmt(Math.max(0, Number(sel.debt_balance) - payments.reduce((acc, p) => {
                        const r = p.currency === 'UZS' ? 1 : (currencies.find(c => c.code === p.currency)?.rate || 1);
                        return acc + (parseAmt(p.amount) * r);
                      }, 0)))} s
                    </span>
                  </div>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">{t('common.note')}</label>
                <input className={inputCls} value={form.description}
                  onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder={t('customer.optionalPlaceholder')} />
              </div>
              {err && <div className="px-4 py-3 bg-red-50 text-red-600 text-sm rounded-xl">{err}</div>}
              <div className="flex gap-3 pt-1">
                <button type="button" onClick={close} className="flex-1 py-2.5 border border-slate-200 text-slate-600 text-sm font-medium rounded-xl hover:bg-slate-50">{t('common.cancel')}</button>
                <button type="submit" disabled={saving || !sel} className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold rounded-xl">
                  {saving ? t('common.saving') : t('customer.acceptPaymentAction')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════
   MAIN PAGE
══════════════════════════════════════════════════ */
export default function Customers({ initialTab = 'mijozlar' }) {
  const { t } = useLang();
  // ?tab=buyurtmalar — yangi buyurtma xabaridagi "Ko'rish" tugmasi shu yorliqni ochadi
  const [searchParams] = useSearchParams();
  const urlTab = searchParams.get('tab');
  const [tab, setTab] = useState(urlTab || initialTab);
  const [prevUrlTab, setPrevUrlTab] = useState(urlTab);
  if (urlTab !== prevUrlTab) {   // sahifa ochiq turganda havola bosilsa ham yorliq almashadi
    setPrevUrlTab(urlTab);
    if (urlTab) setTab(urlTab);
  }
  const [distKey, setDistKey] = useState(0);
  const features = useCompanyFeatures();
  const TABS = [
    { id: 'mijozlar', label: t('customer.customers'), icon: <Users className='size-4 text-blue-600' /> },
    ...(features?.distribution ? [{ id: 'distributors', label: t('nav.distributors'), icon: <Truck className='size-4 text-indigo-600' /> }] : []),
    { id: 'tolov', label: t('customer.paymentTab'), icon: <CreditCard className='size-4 text-blue-600' /> },
    { id: 'buyurtmalar', label: t('customer.ordersTab'), icon: <Package className='size-4 text-blue-600' /> },
    { id: 'dostavchiklar', label: t('customer.couriersTab'), icon: <Truck className='size-4 text-blue-600' /> },
  ];
  const [customers, setCustomers] = useState([]);
  const [currencies, setCurrencies] = useState([]);
  const [stats, setStats] = useState({ total_customers: 0, total_debt: 0, total_debtors: 0 });

  // Kartalar (jami mijozlar, qarz, debitorlar) ro'yxatdagi filial filtri bilan bir xil doirada.
  // Argumentsiz chaqiruv — tepada tanlangan filial; '' — barcha filiallar.
  const headerBranch = useHeaderBranch();
  const loadStats = useCallback((bid) => {
    const b = bid === undefined ? headerBranch : bid;
    api.get('/customers/summary-stats', { params: b ? { branch_id: b } : {} })
      .then(r => setStats(r.data))
      .catch((err) => { console.error("Stats loading error:", err); });
  }, [headerBranch]);

  useEffect(() => {
    loadStats();
    api.get('/customers', { params: { limit: 300 }, _silent: true })
      .then(r => {
        const data = r.data;
        setCustomers(data);
      }).catch((err) => { toast.error(err.response?.data?.detail || err.message || t('auth.errGeneral')) });

    api.get('/currencies').then(r => setCurrencies(r.data)).catch(() => { });
  }, [loadStats]);

  const totalAllDebt = customers.reduce((s, c) => {
    let custTotal = 0;
    if (c.debt_balances && typeof c.debt_balances === 'object' && Object.keys(c.debt_balances).length > 0) {
      Object.entries(c.debt_balances).forEach(([curr, amt]) => {
        const rate = curr === 'UZS' ? 1 : (currencies.find(cur => cur.code === curr)?.rate || 1);
        custTotal += (Number(amt) || 0) * rate;
      });
    } else {
      custTotal = Number(c.debt_balance || 0);
    }
    return s + custTotal;
  }, 0);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex gap-0.5 bg-slate-100 p-0.5 rounded-lg">
          {TABS.map(tabItem => (
            <button key={tabItem.id} onClick={() => setTab(tabItem.id)}
              className={`px-4 py-1.5 cursor-pointer text-xs md:text-sm font-semibold rounded-md transition-all flex items-center gap-1.5 ${tab === tabItem.id ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
              <span className="text-xs">{tabItem.icon}</span>{tabItem.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'tolov' && <TolovTab customers={customers} totalAllDebt={totalAllDebt} stats={stats} reloadStats={loadStats} />}
      {tab === 'mijozlar' && <SotuvMijozlar stats={stats} reloadStats={loadStats} />}
      {tab === 'distributors' && (
        <>
          <DistributorsReport refreshKey={distKey} />
          <SotuvMijozlar key="dist" stats={stats} customerType="distributor"
            reloadStats={() => { loadStats(); setDistKey(k => k + 1); }} />
        </>
      )}
      {tab === 'buyurtmalar' && <Orders embedded />}
      {tab === 'dostavchiklar' && <Couriers />}
    </div>
  );
}