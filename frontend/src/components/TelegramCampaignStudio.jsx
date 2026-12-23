import { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  Send, RefreshCw, Upload, Image as ImageIcon, AlignLeft,
  CheckCircle2, Plus, X, Search, Sparkles, FlaskConical,
  Users, Clock, Copy, Eye, AlertTriangle, FileText, Ban,
} from 'lucide-react';
import api from '../api/axios';

const fmt = (n) => Number(n || 0).toLocaleString('ru-RU');
const API_ORIGIN = (import.meta.env.VITE_API_URL || 'http://localhost:8000/api').replace(/\/api\/?$/, '');

export function resolveMediaUrl(url) {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('blob:')) {
    return url;
  }
  return `${API_ORIGIN}${url.startsWith('/') ? '' : '/'}${url}`;
}

/** Telegram HTML teglari (<b>, <i>, <s>, <u>) ni xavfsiz JSX ga aylantiradi. */
function renderSafeTelegramPreview(rawText, companyName) {
  const filled = (rawText || 'Xabar matni shu yerda ko\'rinadi...')
    .replace(/\{\{?ism\}?\}|\{\{?name\}?\}/g, 'Akmaljon')
    .replace(/\{\{?kompaniya\}?\}|\{\{?company\}?\}/g, companyName || 'Do\'kon');

  const tokens = filled.split(/(<\/?(?:b|strong|i|em|u|s|del)>)/gi);
  const stack = [];
  const out = [];

  tokens.forEach((tok, idx) => {
    if (!tok) return;
    const mOpen = tok.match(/^<(b|strong|i|em|u|s|del)>$/i);
    const mClose = tok.match(/^<\/(b|strong|i|em|u|s|del)>$/i);
    if (mOpen) {
      stack.push(mOpen[1].toLowerCase());
      return;
    }
    if (mClose) {
      const idxTag = stack.lastIndexOf(mClose[1].toLowerCase());
      if (idxTag >= 0) stack.splice(idxTag, 1);
      return;
    }
    const cls = [
      stack.some((t) => t === 'b' || t === 'strong') ? 'font-bold text-slate-900' : '',
      stack.some((t) => t === 'i' || t === 'em') ? 'italic' : '',
      stack.some((t) => t === 'u') ? 'underline' : '',
      stack.some((t) => t === 's' || t === 'del') ? 'line-through text-slate-400' : '',
    ].filter(Boolean).join(' ');
    out.push(
      cls ? <span key={idx} className={cls}>{tok}</span> : <span key={idx}>{tok}</span>
    );
  });
  return out;
}

const SEGMENT_LABELS = {
  all: 'Barcha faol Telegram mijozlar',
  vip: 'VIP mijozlar (30 kunda 2+ xarid)',
  churning: '14+ kun buyurtma bermaganlar',
  no_debt: 'Qarzi yo\'q mijozlar',
  with_debt: 'Qarzdor mijozlar',
  manual: 'Qo\'lda tanlangan mijozlar',
};

const STATUS_BADGE = {
  sent: { label: 'Yuborildi', cls: 'bg-emerald-50 text-emerald-700' },
  sending: { label: 'Yuborilmoqda...', cls: 'bg-blue-50 text-blue-700' },
  scheduled: { label: 'Rejalashtirilgan', cls: 'bg-indigo-50 text-indigo-700' },
  draft: { label: 'Qoralama', cls: 'bg-slate-100 text-slate-700' },
  cancelled: { label: 'Bekor qilingan', cls: 'bg-amber-50 text-amber-700' },
  failed: { label: 'Xatolik', cls: 'bg-rose-50 text-rose-700' },
};

export default function TelegramCampaignStudio({ companyName = 'Do\'kon', botUsername = null, ordersEnabled = true }) {
  const textareaRef = useRef(null);
  const [audience, setAudience] = useState(null);
  const [highDemand, setHighDemand] = useState([]);
  const [products, setProducts] = useState([]);
  const [productQuery, setProductQuery] = useState('');
  const [showPicker, setShowPicker] = useState(false);
  const [selectedProducts, setSelectedProducts] = useState([]);

  const [campaignType, setCampaignType] = useState('new_product');
  const [customNote, setCustomNote] = useState('');
  const [title, setTitle] = useState('');
  const [messageText, setMessageText] = useState('');
  const [imageMode, setImageMode] = useState('product'); // 'product' | 'custom' | 'none'
  const [selectedImgProdId, setSelectedImgProdId] = useState(null);
  const [customImageUrl, setCustomImageUrl] = useState('');
  const [uploadingImg, setUploadingImg] = useState(false);

  const [segment, setSegment] = useState('all');
  const [manualCustomers, setManualCustomers] = useState([]);
  const [custQuery, setCustQuery] = useState('');
  const [custResults, setCustResults] = useState([]);
  const [segPreview, setSegPreview] = useState({ count: 0, preview: [] });
  const [showAudienceList, setShowAudienceList] = useState(false);

  const [ctaMode, setCtaMode] = useState('order_and_shop');
  const [sendMode, setSendMode] = useState('now'); // 'now' | 'scheduled' | 'draft'
  const [scheduledAt, setScheduledAt] = useState('');

  const [sendSmsUnlinked, setSendSmsUnlinked] = useState(false);
  const [smsText, setSmsText] = useState('');

  const [campaigns, setCampaigns] = useState([]);
  const [generating, setGenerating] = useState(false);
  const [sending, setSending] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testTargetCustId, setTestTargetCustId] = useState('');
  const [detailModal, setDetailModal] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [audRes, hdRes, campRes, prodRes, custRes] = await Promise.all([
        api.get('/tg-marketing/audience'),
        api.get('/tg-marketing/high-demand-products'),
        api.get('/tg-marketing/campaigns'),
        api.get('/products/paginated', { params: { limit: 30, skip: 0 } }),
        api.get('/tg-marketing/customers', { params: { limit: 50 } }),
      ]);
      setAudience(audRes.data);
      setHighDemand(hdRes.data || []);
      setCampaigns(campRes.data || []);
      setProducts(prodRes.data?.items || prodRes.data || []);
      setCustResults(custRes.data || []);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Ma'lumotlarni yuklashda xatolik");
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Jonli sending kampaniya bo'lsa har 4 soniyada yangilab turish
  useEffect(() => {
    const hasSending = campaigns.some((c) => c.status === 'sending');
    if (!hasSending) return undefined;
    const t = setInterval(loadAll, 4000);
    return () => clearInterval(t);
  }, [campaigns, loadAll]);

  // Tanlangan segment auditoriyasini jonli sanash
  useEffect(() => {
    let alive = true;
    const params = { segment };
    if (segment === 'manual') {
      params.target_ids = manualCustomers.map((c) => c.id).join(',');
    }
    api.get('/tg-marketing/audience-preview', { params })
      .then((r) => { if (alive) setSegPreview(r.data || { count: 0, preview: [] }); })
      .catch(() => {});
    return () => { alive = false; };
  }, [segment, manualCustomers]);

  const searchProducts = async (q) => {
    setProductQuery(q);
    try {
      const res = await api.get('/products/paginated', {
        params: { limit: 30, skip: 0, search: q || undefined },
      });
      setProducts(res.data?.items || res.data || []);
    } catch {
      // ignore transient typing errors
    }
  };

  const searchCustomers = async (q) => {
    setCustQuery(q);
    try {
      const res = await api.get('/tg-marketing/customers', {
        params: { q: q || undefined, limit: 40 },
      });
      setCustResults(res.data || []);
    } catch {
      // ignore
    }
  };

  const toggleProduct = (prod) => {
    setSelectedProducts((prev) => {
      const exists = prev.some((x) => x.id === prod.id);
      const next = exists ? prev.filter((x) => x.id !== prod.id) : [...prev, prod];
      if (!exists && prod.image_url && !selectedImgProdId) {
        setSelectedImgProdId(prod.id);
      } else if (exists && selectedImgProdId === prod.id) {
        const alt = next.find((x) => x.image_url);
        setSelectedImgProdId(alt ? alt.id : null);
      }
      return next;
    });
  };

  const toggleManualCustomer = (cust) => {
    setManualCustomers((prev) => {
      const exists = prev.some((x) => x.id === cust.id);
      return exists ? prev.filter((x) => x.id !== cust.id) : [...prev, cust];
    });
  };

  const pickedImgProd = selectedProducts.find((p) => p.id === selectedImgProdId && p.image_url);
  const productImageUrl = pickedImgProd?.image_url || selectedProducts.find((p) => p.image_url)?.image_url || '';
  const activeImageUrl =
    imageMode === 'none'
      ? ''
      : imageMode === 'custom'
      ? customImageUrl
      : productImageUrl || customImageUrl;

  const insertSnippet = (before, after = '') => {
    const el = textareaRef.current;
    if (!el) {
      setMessageText((v) => `${v}${before}${after}`);
      return;
    }
    const start = el.selectionStart ?? messageText.length;
    const end = el.selectionEnd ?? messageText.length;
    const selected = messageText.slice(start, end);
    const next = `${messageText.slice(0, start)}${before}${selected}${after}${messageText.slice(end)}`;
    setMessageText(next);
    setTimeout(() => {
      el.focus();
      const cursor = start + before.length + selected.length + (selected ? after.length : 0);
      el.setSelectionRange(cursor, cursor);
    }, 0);
  };

  const handleImageUpload = async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    setUploadingImg(true);
    try {
      const res = await api.post('/uploads/product-image', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setCustomImageUrl(res.data?.url || '');
      setImageMode('custom');
      toast.success('Rasm yuklandi');
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Rasm yuklashda xatolik');
    } finally {
      setUploadingImg(false);
      ev.target.value = '';
    }
  };

  const handleGenerateCopy = async (nextType = campaignType) => {
    setGenerating(true);
    try {
      const res = await api.post('/tg-marketing/generate-copy', {
        campaign_type: nextType,
        product_ids: selectedProducts.map((p) => p.id),
        custom_note: customNote || undefined,
      });
      setTitle(res.data.title || '');
      setMessageText(res.data.message_text || '');
      setSmsText(res.data.sms_text || '');
      toast.success('Shablon tayyorlandi');
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Matn yaratishda xatolik');
    } finally {
      setGenerating(false);
    }
  };

  const handleSelectMode = (mode) => {
    setCampaignType(mode);
    if (!messageText.trim()) {
      handleGenerateCopy(mode);
    }
  };

  const handleTestSend = async () => {
    if (!messageText.trim()) {
      toast.error('Avval xabar matnini yozing yoki shablon yarating');
      return;
    }
    setTesting(true);
    try {
      const { data } = await api.post('/tg-marketing/campaigns/test', {
        title: title.trim() || 'Test reklama',
        message_text: messageText.trim(),
        image_url: activeImageUrl || null,
        product_ids: selectedProducts.map((p) => p.id),
        cta_mode: ctaMode,
        target_customer_id: testTargetCustId ? Number(testTargetCustId) : null,
      });
      toast.success(
        data.channel === 'customer_bot'
          ? `Test xabar mijoz (${data.target_name}) Telegramiga yuborildi`
          : `Test xabar Admin Telegram botiga yuborildi (${data.sent_count} ta)`
      );
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Test yuborib bo\'lmadi');
    } finally {
      setTesting(false);
    }
  };

  const handleSendCampaign = async () => {
    if (!title.trim() || !messageText.trim()) {
      toast.error('Sarlavha va xabar matnini kiriting');
      return;
    }
    if (segment === 'manual' && manualCustomers.length === 0) {
      toast.error('Qo\'lda tanlash rejimida kamida 1 ta mijoz belgilang');
      return;
    }
    if (sendMode === 'scheduled' && !scheduledAt) {
      toast.error('Rejalashtirish sanasi va soatini tanlang');
      return;
    }
    setSending(true);
    try {
      await api.post('/tg-marketing/campaigns', {
        campaign_type: campaignType,
        title: title.trim(),
        message_text: messageText.trim(),
        image_url: activeImageUrl || null,
        product_ids: selectedProducts.map((p) => p.id),
        segment,
        target_customer_ids: segment === 'manual' ? manualCustomers.map((c) => c.id) : null,
        cta_mode: ctaMode,
        scheduled_at: sendMode === 'scheduled' ? scheduledAt : null,
        send_sms_unlinked: segment === 'all' ? sendSmsUnlinked : false,
        sms_text: smsText.trim() || undefined,
        send_now: sendMode === 'now',
      });
      toast.success(
        sendMode === 'now'
          ? 'Kampaniya yuborishga navbatga qo‘yildi'
          : sendMode === 'scheduled'
          ? 'Kampaniya belgilangan vaqtga rejalashtirildi'
          : 'Qoralama saqlandi'
      );
      setTitle('');
      setMessageText('');
      setSmsText('');
      setSelectedProducts([]);
      setScheduledAt('');
      setTimeout(loadAll, 900);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Yuborishda xatolik');
    } finally {
      setSending(false);
    }
  };

  const handleSendDraft = async (campId) => {
    try {
      await api.post(`/tg-marketing/campaigns/${campId}/send`);
      toast.success('Kampaniya yuborilmoqda');
      loadAll();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Yuborishda xatolik');
    }
  };

  const handleCancelCampaign = async (campId) => {
    try {
      await api.post(`/tg-marketing/campaigns/${campId}/cancel`);
      toast.success('Kampaniya bekor qilindi');
      loadAll();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Bekor qilib bo\'lmadi');
    }
  };

  const handleDuplicate = async (camp) => {
    try {
      await api.post(`/tg-marketing/campaigns/${camp.id}/duplicate`);
      setCampaignType(camp.campaign_type || 'new_product');
      setTitle(`${camp.title} (nusxa)`);
      setMessageText(camp.message_text || '');
      if (camp.image_url) {
        setCustomImageUrl(camp.image_url);
        setImageMode('custom');
      }
      setCtaMode(camp.cta_mode || 'order_and_shop');
      toast.success('Nusxa qoralama yaratildi va muharrirga yuklandi');
      loadAll();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Nusxa olishda xatolik');
    }
  };

  const openCampaignDetail = async (campId) => {
    setDetailLoading(true);
    try {
      const { data } = await api.get(`/tg-marketing/campaigns/${campId}`);
      setDetailModal(data);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Tafsilot yuklanmadi');
    } finally {
      setDetailLoading(false);
    }
  };

  const visibleProducts = campaignType === 'high_demand' && !productQuery && highDemand.length > 0
    ? highDemand
    : products;

  const displayBot = audience?.bot_username || botUsername;
  const targetCount = segPreview?.count ?? audience?.tg_linked_count ?? 0;
  const charLimit = activeImageUrl ? 1024 : 4096;
  const nearPhotoLimit = Boolean(activeImageUrl && messageText.length > 1000);

  return (
    <div className="space-y-6">
      {audience && !audience.bot_connected && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <b>Mijoz Telegram boti ulanmagan.</b> Reklamalarni Telegramda tarqatish uchun avval bot tokenini ulang.
            </span>
          </div>
          <Link
            to="/admin/settings?tab=tgbot"
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
          >
            Botni ulash →
          </Link>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Composer */}
        <div className="lg:col-span-7 bg-white border border-slate-200/80 rounded-2xl p-5 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">Yangi reklama kampaniyasi</h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Telegramda {fmt(audience?.tg_linked_count)} ta faol mijoz · Telefoni bor {fmt(audience?.sms_unlinked_count)} ta mijoz
              </p>
            </div>
            <button
              type="button"
              onClick={loadAll}
              className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 cursor-pointer"
              title="Yangilash"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Segmented Mode Control (3 modes) */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-700">Reklama formati</label>
            <div className="grid grid-cols-1 sm:grid-cols-3 p-1 rounded-xl bg-slate-100 border border-slate-200/70 gap-1">
              {[
                { id: 'new_product', title: 'Yangi mahsulot', sub: "Do'kon rastasi taklifi" },
                { id: 'high_demand', title: 'Talab yuqori', sub: 'Sotuvda mavjud xit' },
                { id: 'promo', title: 'Aksiya / Chegirma', sub: 'Bonus va maxsus narx' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleSelectMode(m.id)}
                  className={`py-2 px-3 rounded-lg text-xs text-left transition-all cursor-pointer ${
                    campaignType === m.id
                      ? 'bg-white text-slate-900 shadow-sm border border-slate-200/80 font-semibold'
                      : 'text-slate-500 hover:text-slate-800 font-medium'
                  }`}
                >
                  <div>{m.title}</div>
                  <div className="text-[11px] text-slate-400 font-normal">{m.sub}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Audience Segmentation */}
          <div className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-blue-600" />
                Kimga yuborilsin (Segment)
              </label>
              <button
                type="button"
                onClick={() => setShowAudienceList((v) => !v)}
                className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
              >
                {fmt(targetCount)} ta mijoz tanlandi {showAudienceList ? '▲' : '▼'}
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'all', label: 'Barchasi' },
                { id: 'vip', label: 'VIP (2+ xarid)' },
                { id: 'churning', label: '14+ kun kelmagan' },
                { id: 'no_debt', label: 'Qarzsizlar' },
                { id: 'with_debt', label: 'Qarzdorlar' },
                { id: 'manual', label: "Qo'lda tanlash" },
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSegment(s.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer ${
                    segment === s.id
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {s.label}
                </button>
              ))}
              {(audience?.branches || []).map((b) => {
                const bid = `branch:${b.id}`;
                return (
                  <button
                    key={bid}
                    type="button"
                    onClick={() => setSegment(bid)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer ${
                      segment === bid
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    📍 {b.name}
                  </button>
                );
              })}
            </div>

            {segment === 'manual' && (
              <div className="pt-2 space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={custQuery}
                    onChange={(e) => searchCustomers(e.target.value)}
                    placeholder="Mijoz ismi yoki telefoni bo'yicha qidirish..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white rounded-lg border border-slate-200"
                  />
                </div>
                <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 bg-white rounded-lg border border-slate-200">
                  {custResults.map((c) => {
                    const checked = manualCustomers.some((x) => x.id === c.id);
                    return (
                      <label key={c.id} className="flex items-center justify-between px-3 py-1.5 text-xs cursor-pointer hover:bg-slate-50">
                        <div className="flex items-center gap-2 min-w-0">
                          <input type="checkbox" checked={checked} onChange={() => toggleManualCustomer(c)} />
                          <span className="font-medium text-slate-700 truncate">{c.name}</span>
                        </div>
                        <span className="text-slate-400 text-[11px] tabular-nums">{c.phone || ''}</span>
                      </label>
                    );
                  })}
                  {custResults.length === 0 && (
                    <div className="p-3 text-center text-xs text-slate-400">Telegram ulangan mijoz topilmadi</div>
                  )}
                </div>
              </div>
            )}

            {showAudienceList && (segPreview?.preview || []).length > 0 && (
              <div className="mt-2 max-h-32 overflow-y-auto bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-[11px]">
                {segPreview.preview.map((c) => (
                  <div key={c.id} className="px-2.5 py-1.5 flex items-center justify-between">
                    <span className="font-medium text-slate-700">{c.name} <span className="text-slate-400">({c.phone || '—'})</span></span>
                    <span className="text-slate-500">
                      {c.branch_name ? `${c.branch_name} • ` : ''}
                      {c.last_sale_days != null ? `${c.last_sale_days} kun oldin` : 'Yangi'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Product Picker */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700">Tanlangan mahsulotlar</span>
              <button
                type="button"
                onClick={() => setShowPicker((v) => !v)}
                className="inline-flex items-center gap-1 text-blue-600 font-medium hover:underline cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {showPicker ? 'Ro‘yxatni yopish' : 'Katalogdan tanlash'}
              </button>
            </div>

            {selectedProducts.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {selectedProducts.map((p) => {
                  const price = p.wholesale_price > 0 ? p.wholesale_price : p.sale_price;
                  const isActiveImg = imageMode === 'product' && p.image_url && (pickedImgProd?.id === p.id || (!pickedImgProd && selectedProducts.find((x) => x.image_url)?.id === p.id));
                  return (
                    <span
                      key={p.id}
                      className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
                        isActiveImg ? 'bg-blue-50/70 border-blue-300' : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      {p.image_url && (
                        <button
                          type="button"
                          onClick={() => { setImageMode('product'); setSelectedImgProdId(p.id); }}
                          title="Shu mahsulot rasmini tanlash"
                          className="w-5 h-5 rounded overflow-hidden border border-slate-200 shrink-0 cursor-pointer"
                        >
                          <img src={resolveMediaUrl(p.image_url)} alt="" className="w-full h-full object-cover" />
                        </button>
                      )}
                      <span className="font-medium text-slate-800">{p.name}</span>
                      <span className="text-slate-400 tabular-nums">{fmt(price)} so'm</span>
                      <button
                        type="button"
                        onClick={() => toggleProduct(p)}
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            {showPicker && (
              <div className="border border-slate-200 rounded-xl p-2.5 bg-slate-50/50 space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={productQuery}
                    onChange={(e) => searchProducts(e.target.value)}
                    placeholder="Mahsulot nomi bo'yicha qidirish..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white rounded-lg border border-slate-200 focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 bg-white rounded-lg border border-slate-200/70">
                  {visibleProducts.map((p) => {
                    const checked = selectedProducts.some((x) => x.id === p.id);
                    const price = p.wholesale_price > 0 ? p.wholesale_price : p.sale_price;
                    return (
                      <label
                        key={p.id}
                        className={`flex items-center justify-between px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 ${
                          checked ? 'bg-blue-50/50' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleProduct(p)}
                            className="rounded border-slate-300"
                          />
                          <span className="font-medium text-slate-700 truncate">{p.name}</span>
                          {p.sold_qty > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200/60 text-[10px] font-medium shrink-0">
                              {fmt(p.sold_qty)} ta sotilgan
                            </span>
                          )}
                        </div>
                        <span className="text-slate-500 tabular-nums shrink-0 ml-2">{fmt(price)} so'm</span>
                      </label>
                    );
                  })}
                  {visibleProducts.length === 0 && (
                    <p className="p-3 text-center text-xs text-slate-400">Mahsulot topilmadi</p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Image Picker & Custom Upload */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700">Reklama rasmi</label>
              <span className="text-[11px] text-slate-400">JPG / PNG / WebP · Max 5 MB</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setImageMode('product')}
                className={`p-2 rounded-xl border text-left flex items-center gap-2.5 cursor-pointer transition-all ${
                  imageMode === 'product'
                    ? 'border-blue-600 bg-blue-50/40 ring-1 ring-blue-600/20'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="w-9 h-9 rounded-lg overflow-hidden shrink-0 border border-slate-200 bg-slate-100 flex items-center justify-center text-slate-400">
                  {productImageUrl ? (
                    <img src={resolveMediaUrl(productImageUrl)} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <ImageIcon className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-800 truncate">Mahsulot rasmi</div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {productImageUrl ? 'Katalogdan olindi' : 'Rasm tanlanmagan'}
                  </div>
                </div>
              </button>

              <label
                className={`p-2 rounded-xl border border-dashed flex items-center gap-2.5 cursor-pointer transition-all ${
                  imageMode === 'custom' && customImageUrl
                    ? 'border-blue-600 bg-blue-50/40'
                    : 'border-slate-300 hover:border-blue-500 bg-slate-50/50'
                }`}
              >
                <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} disabled={uploadingImg} />
                <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0 text-slate-500 overflow-hidden">
                  {customImageUrl && imageMode === 'custom' ? (
                    <img src={resolveMediaUrl(customImageUrl)} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-800 truncate">
                    {uploadingImg ? 'Yuklanmoqda...' : 'Rasm yuklash'}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">Qurilmadan</div>
                </div>
              </label>

              <button
                type="button"
                onClick={() => setImageMode('none')}
                className={`p-2 rounded-xl border text-left flex items-center gap-2.5 cursor-pointer transition-all ${
                  imageMode === 'none'
                    ? 'border-blue-600 bg-blue-50/40 ring-1 ring-blue-600/20'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="w-9 h-9 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 text-slate-500">
                  <AlignLeft className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-800 truncate">Rasmsiz</div>
                  <div className="text-[11px] text-slate-400 truncate">Faqat matn</div>
                </div>
              </button>
            </div>
          </div>

          {/* Note + Title + HTML Toolbar + Message */}
          <div className="space-y-3">
            <div className="flex gap-2">
              <input
                type="text"
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder="Qo'shimcha izoh (masalan: 10 qutiga +1 bonus)"
                className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                disabled={generating}
                onClick={() => handleGenerateCopy(campaignType)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium disabled:opacity-60 cursor-pointer shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {generating ? 'Tayyorlanmoqda...' : 'Matn tuzish'}
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Sarlavha</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Kampaniya nomi (ichki hisobot uchun)"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <label className="text-xs font-semibold text-slate-700">Xabar matni</label>
                <div className="flex flex-wrap items-center gap-1">
                  <button type="button" onClick={() => insertSnippet('<b>', '</b>')} className="px-2 py-0.5 text-[11px] font-bold rounded border border-slate-200 hover:bg-slate-50 cursor-pointer" title="Qalin">B</button>
                  <button type="button" onClick={() => insertSnippet('<i>', '</i>')} className="px-2 py-0.5 text-[11px] italic rounded border border-slate-200 hover:bg-slate-50 cursor-pointer" title="Kursiv">I</button>
                  <button type="button" onClick={() => insertSnippet('<s>', '</s>')} className="px-2 py-0.5 text-[11px] line-through rounded border border-slate-200 hover:bg-slate-50 cursor-pointer" title="Chizilgan">S</button>
                  <button type="button" onClick={() => insertSnippet('{ism}')} className="px-2 py-0.5 text-[11px] rounded border border-blue-200 bg-blue-50 text-blue-700 font-medium hover:bg-blue-100 cursor-pointer" title="Mijoz ismi">{'{ism}'}</button>
                  {['🔥', '🆕', '🎁', '✅'].map((em) => (
                    <button key={em} type="button" onClick={() => insertSnippet(em)} className="px-1.5 py-0.5 text-xs rounded border border-slate-200 hover:bg-slate-50 cursor-pointer">{em}</button>
                  ))}
                </div>
              </div>
              <textarea
                ref={textareaRef}
                rows={6}
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                placeholder="Matn tuzish tugmasini bosing yoki bu yerga yozing..."
                className="w-full px-3 py-2.5 text-xs rounded-xl border border-slate-200 leading-relaxed focus:outline-none focus:border-blue-500"
              />
              <div className="flex items-center justify-between text-[11px] mt-1">
                <span className={nearPhotoLimit ? 'text-amber-600 font-medium' : 'text-slate-400'}>
                  {nearPhotoLimit
                    ? 'Eslatma: 1000 belgidan uzun matn rasmdan alohida 2-xabar sifatida ketadi'
                    : "Shaxsiylashtirish uchun {ism} yozsangiz har bir mijozga o'z ismi qo'yiladi"}
                </span>
                <span className={`tabular-nums ${nearPhotoLimit ? 'text-amber-600 font-semibold' : 'text-slate-400'}`}>
                  {messageText.length} / {charLimit}
                </span>
              </div>
            </div>

            {/* CTA Buttons selection */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="text-xs font-semibold text-slate-700">Xabar ostidagi tugma</label>
              <select
                value={ctaMode}
                onChange={(e) => setCtaMode(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white text-slate-700"
              >
                <option value="order_and_shop">🛒 Buyurtma + 🛍 Katalog (Mini App)</option>
                <option value="shop_only">🛍 Faqat Katalogda ochish (Mini App)</option>
                <option value="order_only">🛒 Faqat Tezkor buyurtma tugmasi</option>
                <option value="none">Tugmasiz (faqat obunani boshqarish)</option>
              </select>
            </div>
          </div>

          {/* Schedule, SMS & Test/Send controls */}
          <div className="pt-3 border-t border-slate-100 space-y-3">
            {segment === 'all' && (
              <>
                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sendSmsUnlinked}
                    onChange={(e) => setSendSmsUnlinked(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300"
                  />
                  <span>
                    Botda yo'q <b>{fmt(audience?.sms_unlinked_count)}</b> ta mijozga Eskiz SMS taklif yuborilsin
                    <span className="block text-[11px] text-slate-400">
                      Mijoz havolani bosib kirsa, reklama xabari Telegramda avtomatik yetkaziladi.
                    </span>
                  </span>
                </label>
                {sendSmsUnlinked && (
                  <input
                    type="text"
                    maxLength={160}
                    value={smsText}
                    onChange={(e) => setSmsText(e.target.value)}
                    placeholder="SMS matni (bot havolasi avtomatik qo'shiladi)"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50"
                  />
                )}
              </>
            )}

            {/* Schedule mode selector */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {[
                { id: 'now', label: 'Hoziroq yuborish', icon: Send },
                { id: 'scheduled', label: 'Vaqtga rejalashtirish', icon: Clock },
                { id: 'draft', label: 'Qoralama saqlash', icon: FileText },
              ].map((m) => {
                const Icon = m.icon;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSendMode(m.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
                      sendMode === m.id
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {m.label}
                  </button>
                );
              })}
              {sendMode === 'scheduled' && (
                <input
                  type="datetime-local"
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-blue-300 bg-white text-xs text-slate-800"
                />
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                <select
                  value={testTargetCustId}
                  onChange={(e) => setTestTargetCustId(e.target.value)}
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50 text-slate-700 max-w-[180px]"
                  title="Test xabar qabul qiluvchisi"
                >
                  <option value="">Admin Telegramiga test</option>
                  {custResults.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={testing}
                  onClick={handleTestSend}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium disabled:opacity-60 cursor-pointer"
                >
                  <FlaskConical className="w-3.5 h-3.5 text-indigo-600" />
                  {testing ? 'Sinov...' : 'Test yuborish'}
                </button>
              </div>

              <button
                type="button"
                disabled={sending}
                onClick={handleSendCampaign}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                {sendMode === 'scheduled' ? <Clock className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
                {sending
                  ? 'Saqlanmoqda...'
                  : sendMode === 'draft'
                  ? 'Qoralamani saqlash'
                  : sendMode === 'scheduled'
                  ? `${fmt(targetCount)} ta mijozga rejalashtirish`
                  : `${fmt(targetCount)} ta mijozga yuborish`}
              </button>
            </div>
          </div>
        </div>

        {/* Right Live Telegram Preview */}
        <div className="lg:col-span-5 bg-white border border-slate-200/80 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800">Telegramda ko'rinishi</span>
            <span className="text-[11px] text-slate-400">Jonli HTML ko'rinish</span>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-100/70 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 bg-white flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs font-semibold">
                {(companyName || 'EC').slice(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-800 truncate">{companyName}</div>
                <div className="text-[11px] text-slate-400 truncate">
                  {displayBot ? `@${displayBot}` : 'bot'}
                </div>
              </div>
            </div>

            <div
              className="p-4 space-y-2 min-h-[300px] flex flex-col justify-end"
              style={{
                backgroundImage: 'radial-gradient(rgba(100,116,139,0.14) 1px, transparent 1px)',
                backgroundSize: '16px 16px',
              }}
            >
              <div className="rounded-2xl rounded-tl-sm bg-white border border-slate-200/80 shadow-sm overflow-hidden max-w-[94%]">
                {activeImageUrl && (
                  <img
                    src={resolveMediaUrl(activeImageUrl)}
                    alt="Reklama rasmi"
                    className="w-full h-44 object-cover border-b border-slate-100"
                  />
                )}
                <div className="p-3 space-y-1.5">
                  <div className="text-xs text-slate-700 whitespace-pre-line leading-relaxed">
                    {renderSafeTelegramPreview(messageText, companyName)}
                  </div>
                  <div className="text-right text-[10px] text-slate-400 tabular-nums">14:55</div>
                </div>
              </div>

              <div className="max-w-[94%] space-y-1.5">
                {ordersEnabled && selectedProducts.length > 0 && (ctaMode === 'order_and_shop' || ctaMode === 'order_only') && (
                  <div className="py-2 px-3 rounded-xl bg-white border border-slate-200/80 text-center text-xs font-medium text-slate-700 shadow-sm">
                    🛒 Buyurtma berish
                  </div>
                )}
                {(ctaMode === 'order_and_shop' || ctaMode === 'shop_only') && (
                  <div className="py-2 px-3 rounded-xl bg-white border border-slate-200/80 text-center text-xs font-medium text-blue-600 shadow-sm">
                    🛍 Katalogda ochish
                  </div>
                )}
                <div className="py-2 px-3 rounded-xl bg-white border border-slate-200/80 text-center text-xs text-slate-500 shadow-sm">
                  🔕 Reklamalarni o'chirish
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* History */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3">
          <h4 className="font-semibold text-slate-800 text-sm">Yuborilgan reklamalar tarixi va natijasi</h4>
          {campaigns.length > 0 && (
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
              <span>
                Jami bosish: <strong className="text-slate-800 tabular-nums">{fmt(campaigns.reduce((s, c) => s + (c.clicks_count || 0), 0))}</strong>
              </span>
              <span>
                Buyurtmalar: <strong className="text-slate-800 tabular-nums">{fmt(campaigns.reduce((s, c) => s + (c.orders_count || 0), 0))} ta</strong>
              </span>
              <span>
                Tushum: <strong className="text-emerald-700 tabular-nums">{fmt(campaigns.reduce((s, c) => s + (c.orders_revenue || 0), 0))} so'm</strong>
              </span>
            </div>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-400 border-b border-slate-100">
                <th className="py-2 pr-3 font-medium">Sarlavha</th>
                <th className="py-2 pr-3 font-medium">Format / Segment</th>
                <th className="py-2 pr-3 font-medium">Telegram</th>
                <th className="py-2 pr-3 font-medium">SMS</th>
                <th className="py-2 pr-3 font-medium">Bosish</th>
                <th className="py-2 pr-3 font-medium">Buyurtma</th>
                <th className="py-2 pr-3 font-medium">Tushum</th>
                <th className="py-2 pr-3 font-medium">Holat</th>
                <th className="py-2 text-right font-medium">Amal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {campaigns.map((c) => {
                const st = STATUS_BADGE[c.status] || { label: c.status, cls: 'bg-slate-100 text-slate-700' };
                const segLabel = c.segment?.startsWith('branch:') ? 'Filial' : (SEGMENT_LABELS[c.segment || 'all'] || c.segment);
                return (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-3 font-medium text-slate-700">
                      <div>{c.title}</div>
                      {c.status === 'scheduled' && c.scheduled_at && (
                        <div className="text-[10px] text-indigo-600">{c.scheduled_at.slice(0, 16).replace('T', ' ')} UTC</div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-500">
                      <div>{c.campaign_type === 'high_demand' ? 'Talab yuqori' : c.campaign_type === 'promo' ? 'Aksiya' : 'Yangi mahsulot'}</div>
                      <div className="text-[10px] text-slate-400">{segLabel}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600 tabular-nums">
                      <span>{c.sent_tg_count} / {c.total_tg_targets}</span>
                      {c.failed_tg_count > 0 && (
                        <span className="ml-1 text-[10px] text-rose-600">({c.failed_tg_count} xato)</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600 tabular-nums">
                      {c.send_sms_unlinked ? `${c.sent_sms_count} / ${c.total_sms_targets}` : '—'}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600 tabular-nums">
                      {c.clicks_count || 0}
                    </td>
                    <td className="py-2.5 pr-3 font-semibold text-slate-800 tabular-nums">
                      {c.orders_count ? `${c.orders_count} ta` : '—'}
                    </td>
                    <td className="py-2.5 pr-3 font-semibold text-emerald-700 tabular-nums">
                      {c.orders_revenue ? `${fmt(c.orders_revenue)} so'm` : '—'}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium ${st.cls}`}>
                        <CheckCircle2 className="w-3 h-3" /> {st.label}
                      </span>
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                      {c.status === 'draft' && (
                        <button
                          type="button"
                          onClick={() => handleSendDraft(c.id)}
                          className="px-2 py-1 rounded-md bg-blue-600 text-white text-[11px] font-medium hover:bg-blue-700 cursor-pointer"
                        >
                          Yuborish
                        </button>
                      )}
                      {(c.status === 'draft' || c.status === 'scheduled') && (
                        <button
                          type="button"
                          onClick={() => handleCancelCampaign(c.id)}
                          className="p-1 rounded-md text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="Bekor qilish"
                        >
                          <Ban className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDuplicate(c)}
                        className="p-1 rounded-md text-slate-500 hover:bg-slate-100 cursor-pointer"
                        title="Nusxa olish"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={detailLoading}
                        onClick={() => openCampaignDetail(c.id)}
                        className="p-1 rounded-md text-indigo-600 hover:bg-indigo-50 cursor-pointer"
                        title="Tafsilotlar va xatolar"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {campaigns.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-6 text-center text-slate-400">
                    Hozircha reklama kampaniyalari yuborilmagan
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Campaign Detail Modal */}
      {detailModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setDetailModal(null)}>
          <div className="bg-white rounded-2xl max-w-xl w-full max-h-[85vh] overflow-y-auto p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h4 className="font-bold text-slate-900 text-sm">{detailModal.title}</h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Telegram: {detailModal.sent_tg_count}/{detailModal.total_tg_targets} • Bosish: {detailModal.clicks_count} • Buyurtma: {detailModal.orders_count} ta
                </p>
              </div>
              <button onClick={() => setDetailModal(null)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 whitespace-pre-line">
              {renderSafeTelegramPreview(detailModal.message_text, companyName)}
            </div>

            {(detailModal.failed_deliveries || []).length > 0 && (
              <div className="space-y-2">
                <h5 className="text-xs font-semibold text-rose-700">Yetkazilmagan mijozlar ({detailModal.failed_deliveries.length})</h5>
                <div className="max-h-40 overflow-y-auto border border-rose-100 rounded-xl divide-y divide-rose-50 text-xs">
                  {detailModal.failed_deliveries.map((f, i) => (
                    <div key={i} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-medium text-slate-800">{f.customer_name}</span>
                        <span className="text-slate-400 ml-1">({f.customer_phone || '—'})</span>
                      </div>
                      <span className="text-rose-600 text-[11px] truncate max-w-[220px]">{f.error || 'Yuborilmadi'}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(detailModal.recent_orders || []).length > 0 && (
              <div className="space-y-2">
                <h5 className="text-xs font-semibold text-emerald-700">Ushbu reklamadan tushgan buyurtmalar</h5>
                <div className="max-h-40 overflow-y-auto border border-emerald-100 rounded-xl divide-y divide-emerald-50 text-xs">
                  {detailModal.recent_orders.map((o) => (
                    <div key={o.id} className="px-3 py-2 flex items-center justify-between">
                      <span className="font-medium text-slate-800">{o.customer_name}</span>
                      <span className="font-semibold text-emerald-700 tabular-nums">{fmt(o.total_amount)} so'm ({o.status})</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
