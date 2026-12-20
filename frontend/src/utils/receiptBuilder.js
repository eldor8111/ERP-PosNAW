// frontend/src/utils/receiptBuilder.js
export const RECEIPT_KEY = 'erp_receipt_settings';

/**
 * HTML ga qo'yishdan oldin matnni escape qiladi (XSS himoyasi).
 * Chek HTML i iframe orqali ota-origin da ochiladi, shuning uchun
 * barcha dinamik matn qiymatlari shu funksiyadan o'tishi shart.
 */
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

/**
 * Rasm manzili xavfsizmi: faqat data:image/(png|jpeg|gif|webp|svg+xml);base64 yoki https://.
 * Xavfsiz bo'lsa — atributga qo'yishga tayyor (escape qilingan) qiymat, aks holda ''.
 */
export const safeUrl = (u) => {
  const v = String(u ?? '').trim();
  if (!v) return '';
  if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(v) || /^https:\/\/[^\s"'<>]+$/i.test(v)) {
    return esc(v);
  }
  return '';
};

/** <script> ichiga JSON qo'yish uchun: `<` belgisini \u003c ga almashtiradi (</script> blokdan chiqarmasin). */
const safeJson = (v) => JSON.stringify(v)
  .replace(/</g, '\\u003c')
  .replace(/\u2028/g, '\\u2028')
  .replace(/\u2029/g, '\\u2029');

/**
 * Chekni shu brauzer oynasida iframe orqali chop etadi (yangi tab ochmaydi).
 */
export function printReceiptHtml(html) {
  const old = document.getElementById('__erp_receipt_iframe__');
  if (old) old.remove();
  const iframe = document.createElement('iframe');
  iframe.id = '__erp_receipt_iframe__';
  iframe.style.cssText = 'position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;border:none;';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow.document;
  doc.open(); doc.write(html); doc.close();
  // Tashqi resurslar (barcode/QR skriptlari) bo'lsa, ular yuklanib
  // bo'lgach chop etamiz; resurssiz chek uchun kechikish sezilmaydi.
  const w = iframe.contentWindow;
  let printed = false;
  const doPrint = () => {
    if (printed) return;
    printed = true;
    try { w.focus(); w.print(); } catch (e) { console.warn('Print error:', e); }
  };
  if (w.document.readyState === 'complete') {
    setTimeout(doPrint, 50);
  } else {
    w.addEventListener('load', () => setTimeout(doPrint, 50));
    setTimeout(doPrint, 1500);
  }
}

export function getReceiptSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECEIPT_KEY) || '{}');
    // ✅ Ko'p korxonali tizim: boshqa korxona keshi bo'lsa ishlatma
    const currentUser = JSON.parse(localStorage.getItem('user') || '{}');
    const currentCompanyId = currentUser?.company_id;
    if (currentCompanyId && raw._company_id && raw._company_id !== currentCompanyId) {
      return {};
    }
    return raw;
  } catch {
    return {};
  }
}

/**
 * Chek sozlamalarini company_id bilan birga saqlaydi.
 */
export function saveReceiptSettings(settings) {
  try {
    const currentUser = JSON.parse(localStorage.getItem('user') || '{}');
    const company_id = currentUser?.company_id;
    const toSave = company_id ? { ...settings, _company_id: company_id } : settings;
    localStorage.setItem(RECEIPT_KEY, JSON.stringify(toSave));
  } catch { /* ignore */ }
}

/**
 * Builds the HTML layout for a receipt/nakladnoy based on loaded settings templates.
 * @param {Object} sale - The sale metadata (number, created_at, cashier_name, total_amount, paid_amount, discount_amount, items)
 * @param {string} tpl - Template size: '58', '80', or 'nak'
 * @param {Object} cfg - The specific configuration template object (e.g. settings.r58) loaded from settings
 */
const STATUS_UZ = { completed: 'Yakunlangan', pending: 'Kutilmoqda', cancelled: 'Bekor qilingan', returned: 'Qaytarilgan', partially_returned: 'Qisman qaytarilgan', debt: 'Qarzga' };

export function buildReceiptHtml(sale, tpl, cfg = {}) {
  const narrow = tpl === '58';
  const isNak = tpl === 'nak' || tpl === 'A4';
  const width = isNak ? '100%' : (narrow ? '320px' : '420px');

  sale = { ...sale };
  if (sale.items) {
    sale.items = sale.items.map(i => {
      const origQty = Number(i.quantity || i.qty_ordered || 0);
      const retQty = Number(i.returned_quantity || 0);
      const newQty = Math.max(0, origQty - retQty);
      const sub = origQty > 0 ? (Number(i.subtotal || 0) / origQty) * newQty : 0;
      
      let pName = i.product_name || i.product?.name || `ID=${i.product_id}`;
      if (retQty > 0) {
        if (newQty === 0) {
          pName += ` (To'liq vozvrat qilingan: ${retQty})`;
        } else {
          pName += ` (Qisman vozvrat: ${retQty})`;
        }
      }
      
      return { 
        ...i, 
        product_name: pName,
        quantity: newQty, 
        qty_ordered: newQty, 
        subtotal: sub 
      };
    }); // we do NOT filter out zero quantities, so they appear on the receipt as returned
  }

  // sh — cfg[key] qiymatini qaytaradi, aniqlanmagan bo'lsa def qaytaradi
  // isNak bloki ichida ham, tashqarida ham ishlatilishi mumkin
  const sh = (key, def = true) => cfg[key] !== undefined ? cfg[key] : def;

  // Termal chek sozlamalari ba'zi kalitlarni birlik shaklda saqlaydi
  // (show_debt), nakladnoy esa ko'plikda (show_debts) — ikkalasini ham
  // qo'llab-quvvatlaymiz, aks holda toggle chekka ta'sir qilmaydi.
  const sh2 = (key1, key2, def = true) =>
    cfg[key1] !== undefined ? cfg[key1] : (cfg[key2] !== undefined ? cfg[key2] : def);

  // T3.7: filial rekvizitlari sotuv javobidan (SaleOut.branch_*); filialda bo'sh bo'lsa shablon qiymati zaxira.
  // T4.2: yuridik nom va STIR ham filialdan (branch_legal_name / branch_stir); bo'sh bo'lsa korxona shabloni.
  const br = { name: sale.branch_name || sale.account_name, address: sale.branch_address, phone: sale.branch_phone };
  const hdr = {
    company: sale.branch_legal_name || cfg.company || sale.company_name,
    address: br.address || cfg.address,
    phone: br.phone || cfg.phone,
    inn: sale.branch_stir || cfg.inn,
  };
  // Eski saqlangan shablonlarda `show_account_name` ham filialni, ham mijozni boshqargan:
  // yangi kalitlar yo'q bo'lsa eskisiga tushamiz (chek oldingidek chiqadi).
  const showBranch = cfg.show_branch ?? cfg.show_account_name ?? true;
  const showCustomer = cfg.show_customer ?? cfg.show_account_name ?? true;

  const useCurrency = sale.currency_code && sale.currency_code !== 'UZS';
  const rate = Number(sale.exchange_rate) || 1.0;
  const currCode = sale.currency_code || 'UZS';

  // fmtVal: sotuv valyutasiga UZS qiymatini o'tkazib formatlash
  const fmtVal = (valUZS) => {
    const val = Number(valUZS || 0);
    if (useCurrency) {
      const converted = val / rate;
      const formatted = converted < 0.01 && converted > 0
        ? converted.toFixed(4)
        : converted.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      if (currCode === 'USD') return `$ ${formatted}`;
      if (currCode === 'RUB') return `₽ ${formatted}`;
      return `${formatted} ${esc(currCode)}`;
    }
    return val.toLocaleString('uz-UZ') + " so'm";
  };

  // fmtCurrencyAmt: belgilangan valyutada formatlash (konversiyasiz)
  const fmtCurrencyAmt = (val, code) => {
    const v = Number(val || 0);
    if (code === 'USD') return `$ ${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (code === 'RUB') return `₽ ${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    return `${v.toLocaleString('uz-UZ')} so'm`;
  };

  // JAMI: har bir item o'z valyutasida yig'iladi → alohida ko'rsatiladi
  // Masalan: UZS itemlar → "1,312,000 so'm", USD itemlar → "$ 27.36"
  const totalsByCurr = {};
  (sale.items || []).forEach(i => {
    const qty = Number(i.quantity || i.qty_ordered || 0);
    const up = Number(i.unit_price || 0);
    const disc = Number(i.discount || (i.discount_type === 'pct' ? (up * qty * (i.discount_val / 100)) : i.discount_val) || 0);
    const sub = Number(i.subtotal || (up * qty - disc));
    const curr = i.currency_code || 'UZS';
    totalsByCurr[curr] = (totalsByCurr[curr] || 0) + sub;
  });

  const jamiList = Object.keys(totalsByCurr).map(curr => fmtCurrencyAmt(totalsByCurr[curr], curr));
  const jamiStr = jamiList.length > 1
    ? jamiList.join('<br/>')
    : (jamiList.length === 1 ? jamiList[0] : fmtVal(sale.total_amount));

  const debt = Number(sale.total_amount) - Number(sale.paid_amount);
  const newDebt = Number(debt || 0);

  // ─── Oldingi qarz: har valyuta O'Z formatida ────────────────────────
  // before_debt_balances = { USD: 12.5, UZS: 140000 }
  // USD → "$ 12.50", UZS → "140,000 so'm" — ARALASHTIRILMAYDI
  const oldDebtsList = [];
  let rawBefore = sale.before_debt_balances;
  if (typeof rawBefore === 'string') { try { rawBefore = JSON.parse(rawBefore); } catch(e) { rawBefore = null; } }

  if (rawBefore && Object.keys(rawBefore).length > 0) {
    for (const [curr, amt] of Object.entries(rawBefore)) {
      const a = Number(amt || 0);
      if (Math.abs(a) > 0.01) {
        oldDebtsList.push({ currency: curr, amount: a });
      }
    }
  } else if (Number(sale.before_debt || 0) > 0.01) {
    oldDebtsList.push({ currency: 'UZS', amount: Number(sale.before_debt) });
  }


  // ─── Joriy sotuv qarzi: har valyuta O'Z formatida ───────────────────
  // debt_amounts = { USD: 5.5, UZS: 500000 }
  // USD → "$ 5.50", UZS → "500,000 so'm" — ARALASHTIRILMAYDI
  const currentDebtsList = [];
  let rawCurrent = sale.debt_amounts;
  if (typeof rawCurrent === 'string') { try { rawCurrent = JSON.parse(rawCurrent); } catch(e) { rawCurrent = null; } }

  if (rawCurrent && Object.keys(rawCurrent).length > 0) {
    // Backend dan to'g'ri qarz ma'lumoti bor
    for (const [curr, amt] of Object.entries(rawCurrent)) {
      const a = Number(amt || 0);
      if (Math.abs(a) > 0.001) {
        currentDebtsList.push({ currency: curr, amount: a });
      }
    }
  } else {
    // Fallback: items dan to'lovlarni ayirib, qolgan qarzni hisoblash
    // totalsByCurr allaqachon hisoblangan: { USD: 1116.42, UZS: 1437000 }
    const residByCurr = {};
    for (const [curr, amt] of Object.entries(totalsByCurr)) {
      residByCurr[curr] = Number(amt);
    }

    // payment_currencies: native valyutada to'lovlar
    // Masalan: [{ currency: 'USD', amount: 782.4, rate: 12578 }]
    const payCurrencies = sale.payment_currencies || [];
    if (payCurrencies.length > 0) {
      for (const p of payCurrencies) {
        const pCurr = p.currency || currCode || 'UZS';
        const pAmt = Number(p.amount || 0);
        if (pAmt > 0) {
          if (residByCurr[pCurr] !== undefined) {
            // Shu valyutadan to'landi
            residByCurr[pCurr] = residByCurr[pCurr] - pAmt;
          } else {
            // Boshqa valyutadan to'landi — UZS ga o'tkazib kamaytiramiz
            const pRate = Number(p.rate || 1);
            const pAmtUZS = pAmt * pRate;
            if (residByCurr['UZS'] !== undefined) {
              residByCurr['UZS'] = residByCurr['UZS'] - pAmtUZS;
            }
          }
        }
      }
    }

    // Qolgan (musbat) summalar — qarz
    for (const [curr, amt] of Object.entries(residByCurr)) {
      if (amt > 0.001) {
        currentDebtsList.push({ currency: curr, amount: amt });
      }
    }
  }

  // ─── Umumiy qarz = oldingi + joriy, har valyuta alohida ─────────────
  // { USD: oldUSD + currUSD, UZS: oldUZS + currUZS }
  const finalDebtsDict = {};
  for (const d of oldDebtsList) {
    finalDebtsDict[d.currency] = (finalDebtsDict[d.currency] || 0) + d.amount;
  }
  for (const d of currentDebtsList) {
    finalDebtsDict[d.currency] = (finalDebtsDict[d.currency] || 0) + d.amount;
  }
  const finalDebtsList = Object.entries(finalDebtsDict)
    .filter(([, amt]) => Math.abs(amt) > 0.001)
    .map(([currency, amount]) => ({ currency, amount }));

  const change = Math.max(0, Number(sale.paid_amount) - Number(sale.total_amount));

  const oldDebtStr = oldDebtsList.length > 0
    ? oldDebtsList.map(d => fmtCurrencyAmt(d.amount, d.currency)).join('<br/>')
    : fmtCurrencyAmt(0, 'UZS');

  const currentDebtStr = currentDebtsList.length > 0
    ? currentDebtsList.map(d => fmtCurrencyAmt(d.amount, d.currency)).join('<br/>')
    : fmtCurrencyAmt(0, 'UZS');

  const finalDebtStr = finalDebtsList.length > 0
    ? finalDebtsList.map(d => fmtCurrencyAmt(d.amount, d.currency)).join('<br/>')
    : fmtCurrencyAmt(0, 'UZS');

  if (isNak) {
    const c = cfg; // shorthand

    const nakLogoPos = c.logo_position || 'center';
    const nakLogoAlign = nakLogoPos === 'left' ? 'left' : nakLogoPos === 'right' ? 'right' : 'center';
    const nakLogoSz = Number(c.logo_size) || 50;
    const nakLogoSrc = safeUrl(c.logo);
    const nakLogoHtml = nakLogoSrc
      ? `<div style="text-align:${nakLogoAlign};margin-bottom:6px"><img src="${nakLogoSrc}" style="height:${nakLogoSz}px;max-width:${Math.round(nakLogoSz*3)}px;object-fit:contain" alt="logo"/></div>`
      : '';

    // Table columns
    const cols = [
      { key: 'show_ordering_number', label: '№',            align: 'center' },
      { key: 'show_item',            label: 'Mahsulot nomi',align: 'left',  always: true },
      { key: 'show_measurement',     label: "O'lchov",      align: 'center' },
      { key: 'item_qty',             label: 'Soni',         align: 'right', always: true },
      { key: 'show_price',           label: 'Narxi',        align: 'right'  },
      { key: 'show_discount',        label: 'Chegirma',     align: 'right'  },
      { key: 'show_price_with_discount', label: 'Chegirmali narx', align: 'right' },
      { key: 'show_net_price',       label: 'Sof narx',     align: 'right'  },
      { key: 'show_currency',        label: 'Valyuta',      align: 'center' },
      { key: 'show_warehouse',       label: 'Ombor',        align: 'left'   },
      { key: 'show_sku',             label: 'SKU',          align: 'left'   },
      { key: 'item_total',           label: 'Jami',         align: 'right', always: true },
    ];
    const visibleCols = cols.filter(col => col.always || sh(col.key, col.key === 'show_ordering_number' || col.key === 'show_price'));

    const headerRow = visibleCols.map(col => `<th style="text-align:${col.align}">${col.label}</th>`).join('');

    const itemRows = (sale.items || []).map((i, idx) => {
      const qty = Number(i.quantity || i.qty_ordered || 0);
      const up = Number(i.unit_price || 0);
      const disc = Number(i.discount || i.discount_val || 0);
      const sub = Number(i.subtotal || (up * qty - disc));
      const itemCurr = i.currency_code || 'UZS';
      const itemRate = Number(i.exchange_rate) || 1.0;
      const itemUseCur = itemCurr !== 'UZS';

      const cells = visibleCols.map(col => {
        let val = '';
        switch(col.key) {
          case 'show_ordering_number': val = idx + 1; break;
          case 'show_item':            val = i.product_name || i.product?.name || `ID=${i.product_id}`; break;
          case 'show_measurement':     val = i.measurement_name || i.unit || ''; break;
          case 'show_warehouse':       val = i.warehouse_name || ''; break;
          case 'show_sku':             val = i.sku || ''; break;
          case 'show_price':           val = itemUseCur ? up.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) : up.toLocaleString('uz-UZ'); break;
          case 'show_discount':        val = disc > 0 ? (itemUseCur ? `-${disc.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2})}` : `-${disc.toLocaleString('uz-UZ')}`) : ''; break;
          case 'show_price_with_discount': val = itemUseCur ? (up - (qty > 0 ? disc/qty : 0)).toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) : (up - (qty > 0 ? disc/qty : 0)).toLocaleString('uz-UZ'); break;
          case 'show_net_price':       val = itemUseCur ? sub.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) : sub.toLocaleString('uz-UZ'); break;
          case 'show_currency':        val = itemCurr === 'USD' ? '$' : (itemCurr === 'RUB' ? '₽' : (itemCurr === 'UZS' ? "so'm" : itemCurr)); break;
          case 'item_qty':             val = qty; break;
          case 'item_total':           val = itemUseCur ? sub.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) : sub.toLocaleString('uz-UZ'); break;
        }
        return `<td style="text-align:${col.align}">${esc(val)}</td>`;
      }).join('');
      return `<tr>${cells}</tr>`;
    }).join('');

    const totalColspan = visibleCols.length - 1;

    // Info rows (contractor, employee, etc.)
    const clientName = sale.contractor_name ||
      sale.customer_name ||
      (typeof sale.customer === 'string' ? sale.customer : sale.customer?.name) ||
      (typeof sale.contractor === 'string' ? sale.contractor : sale.contractor?.name) ||
      sale.client_name ||
      '';
      
    const contactInfo = sale.contractor_contacts?.length 
      ? sale.contractor_contacts.map(c=>c.value||c).join(', ') 
      : (sale.customer?.phone || '___');
      
    const infoLines = [
      sh('show_contractor_name') ? `<div><b>Mijoz:</b> ${esc(clientName || '___')}</div>` : '',
      showBranch && br.name ? `<div><b>Filial:</b> ${esc(br.name)}</div>` : '',
      sh('show_account_username') ? `<div><b>Foydalanuvchi:</b> ${esc(sale.account_username || '___')}</div>` : '',
      sh('show_employee') ? `<div><b>Xodim:</b> ${esc(sale.employee_name || sale.cashier_name || '___')}</div>` : '',
      sh('show_status') ? `<div><b>Holat:</b> ${esc(sale.status || '___')}</div>` : '',
      sh('show_contractor_contacts') ? `<div><b>Kontakt:</b> ${esc(contactInfo)}</div>` : '',
    ].filter(Boolean).join('');

    const totalQty = (sale.items || []).reduce((sum, i) => sum + Number(i.quantity || i.qty_ordered || 0), 0);

    // Totals section
    const totalsHtml = sh('show_totals') ? `
      <table class="totals" style="width: 100%; border-collapse: collapse; margin-top: 10px;">
        <tr style="border-bottom: 1px dashed #ccc;"><td style="vertical-align:top; padding:4px 0;">JAMI:</td><td style="padding:4px 0;"><b>${jamiStr}</b></td></tr>
        ${sh('show_total_national') ? `<tr style="border-bottom: 1px dashed #ccc;"><td style="padding:4px 0;">Milliy valyutada:</td><td style="padding:4px 0;">${esc(sale.total_national || '___')}</td></tr>` : ''}
        ${sh('show_total_quantity') ? `<tr style="border-bottom: 1px dashed #ccc;"><td style="padding:4px 0;">Jami miqdor:</td><td style="padding:4px 0;">${totalQty}</td></tr>` : ''}
        ${sh('show_exact_discounts') ? `<tr style="border-bottom: 1px dashed #ccc;"><td style="padding:4px 0;">Chegirma:</td><td style="padding:4px 0;">-${fmtVal(sale.discount_amount || 0)}</td></tr>` : ''}
        ${sh('show_percent_discount') ? `<tr style="border-bottom: 1px dashed #ccc;"><td style="padding:4px 0;">% Chegirma:</td><td style="padding:4px 0;">${esc(sale.percent_discount || '___')}%</td></tr>` : ''}
        ${sh('show_payment_amounts') ? (
          sale.payment_currencies && sale.payment_currencies.length > 0
            ? sale.payment_currencies.map(pt => `<tr style="border-bottom: 1px dashed #ccc;"><td style="padding:4px 0;">To'lov (${esc(pt.type || pt.currency)}):</td><td style="padding:4px 0;">${fmtCurrencyAmt(pt.amount, pt.currency || 'UZS')}</td></tr>`).join('')
            : (sale.payment_types_array && sale.payment_types_array.length > 0
              ? sale.payment_types_array.map(pt => `<tr style="border-bottom: 1px dashed #ccc;"><td style="padding:4px 0;">To'lov (${esc(pt.type)}):</td><td style="padding:4px 0;">${fmtVal(pt.amount)}</td></tr>`).join('')
              : `<tr style="border-bottom: 1px dashed #ccc;"><td style="padding:4px 0;">To'langan:</td><td style="padding:4px 0;">${fmtVal(sale.paid_amount)}</td></tr>`)
        ) : ''}

        ${sh('show_contractor_debts') ? `<tr style="border-bottom: 1px dashed #ccc;"><td style="color:red; vertical-align:top; padding:4px 0;">Joriy qarz:</td><td style="color:red; padding:4px 0;">${currentDebtStr}</td></tr>` : ''}
        ${sh('show_before_debts') ? `<tr style="border-bottom: 1px dashed #ccc;"><td style="vertical-align:top; padding:4px 0;">Oldingi qarz:</td><td style="padding:4px 0;">${oldDebtStr}</td></tr>` : ''}
        ${sh('show_debts') ? `<tr style="border-bottom: 1px dashed #ccc;"><td style="vertical-align:top; padding:4px 0;"><b>Umumiy qarz:</b></td><td style="padding:4px 0;"><b>${finalDebtStr}</b></td></tr>` : ''}
        ${sh('show_last_payment') ? `<tr style="border-bottom: 1px dashed #ccc;"><td style="padding:4px 0;">Oxirgi to'lov:</td><td style="padding:4px 0;">${sale.last_payment ? fmtVal(sale.last_payment) : '___'}</td></tr>` : ''}
        ${change > 0 ? `<tr style="border-bottom: 1px dashed #ccc;"><td style="color:green; padding:4px 0;">Qaytim:</td><td style="color:green; padding:4px 0;">${fmtVal(change)}</td></tr>` : ''}
      </table>` : '';

    // Signatures
    const sigsHtml = `<div class="sigs">
      ${sh('show_director') ? `<div>Direktor: ${esc(c.director || '___________')}</div>` : ''}
      ${sh('show_accountant') ? `<div>Buxgalter: ${esc(c.accountant || '___________')}</div>` : ''}
      ${sh('show_storekeeper') ? `<div>Omborchi: ${esc(c.storekeeper || '___________')}</div>` : ''}
    </div>`;

    const noteHtml = sh('show_note') ? `<div style="margin-top:6px;font-size:9px;color:#555">Izoh: ${esc(sale.note || '___')}</div>` : '';

    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Nakladnoy ${esc(sale.number || sale.id)}</title>
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body { font-family: Arial, sans-serif; font-size: 10px; padding: 15px; }
  .hdr { text-align:center; margin-bottom:10px; }
  .hdr h1 { font-size:13px; }
  .hdr p { font-size:9px; color:#555; }
  .info { font-size:9px; margin-bottom:6px; display:flex; flex-wrap:wrap; gap:4px 20px; }
  .title { text-align:center; font-size:12px; font-weight:bold; margin:8px 0; }
  table { width:100%; border-collapse:collapse; margin-bottom:6px; }
  th, td { border:1px solid #666; padding:3px 5px; font-size:9px; }
  th { background:#f0f0f0; font-weight:bold; text-align:center; }
  .totals { margin-top:4px; }
  .totals tr td { border:none; font-size:10px; padding:1px 3px; }
  .totals tr td:last-child { text-align:right; font-weight:bold; }
  .sigs { display:flex; justify-content:space-between; margin-top:14px; font-size:9px; flex-wrap:wrap; gap:8px; }
  @media print { body { padding:5px; } }
</style></head><body>
  ${nakLogoHtml}
  <div class="hdr">
    <h1>${esc(hdr.company || 'KORXONA NOMI')}</h1>
    ${hdr.address ? `<p>${esc(hdr.address)}</p>` : ''}
    ${hdr.phone ? `<p>Tel: ${esc(hdr.phone)}</p>` : ''}
    ${hdr.inn ? `<p>STIR: ${esc(hdr.inn)}</p>` : ''}
    ${c.bank ? `<p>Bank: ${esc(c.bank)}${c.account ? ` | H/r: ${esc(c.account)}` : ''}${c.mfo ? ` | MFO: ${esc(c.mfo)}` : ''}</p>` : ''}
  </div>
  <div class="title">NAKLADNOY № ${sh('show_number') ? esc(sale.number || sale.id) : '___'} ${sh('show_date') ? `/ ${new Date(sale.created_at || Date.now()).toLocaleDateString('uz-UZ')}` : ''}</div>
  ${infoLines ? `<div class="info">${infoLines}</div>` : ''}
  <table>
    <thead><tr>${headerRow}</tr></thead>
    <tbody>${itemRows}</tbody>
    <tfoot><tr><td colspan="${totalColspan}" style="text-align:right;font-weight:bold;vertical-align:top">JAMI:</td><td style="text-align:right;font-weight:bold">${jamiStr}</td></tr></tfoot>
  </table>
  ${totalsHtml}
  ${noteHtml}
  ${sigsHtml}
  ${c.footer_note ? `<div style="text-align:center;margin-top:8px;font-size:9px;color:#555;font-style:italic">${esc(c.footer_note)}</div>` : ''}
</body></html>`;
  }

  // Thermal Receipt (58mm or 80mm)
  const thermalSz = Number(cfg.logo_size) || 40;
  const thermalLogoSrc = safeUrl(cfg.logo);
  const thermalLogoHtml = thermalLogoSrc
    ? `<div style="text-align:center;margin-bottom:3px"><img src="${thermalLogoSrc}" style="height:${thermalSz}px;max-width:${Math.round(thermalSz*3)}px;object-fit:contain" alt="logo"/></div>`
    : '';

  const fsMid = narrow ? '12px' : '14px';
  // Termoprinterning bosib chiqaradigan kengligi qog'ozdan tor: 80 mm -> ~72 mm, 58 mm -> ~48 mm (printer chapdan
  // boshlaydi). Avval sahifa 78 mm deb berilardi va o'ng chetdagi summa oxiri / "so'm" qirqilardi.
  const printMm = Number(cfg.print_width_mm) || (narrow ? 46 : 70);
  const printFs = narrow ? '11px' : '13px';

  const xilMaxsulot = sale.items?.length || 0;
  const totalQtyAll = (sale.items || []).reduce((acc, i) => acc + Number(i.quantity || i.qty_ordered || 0), 0);
  
  const paidAmount = sale.payment_types_array 
    ? sale.payment_types_array.reduce((acc, curr) => acc + Number(curr.amount), 0)
    : Number(sale.paid_amount || 0);

  const sanaStr = new Date(sale.created_at || Date.now()).toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  }).replace(',', '');

  const rows = (sale.items || []).map((i, idx) => {
    const qty = Number(i.quantity || i.qty_ordered || 0);
    const up = Number(i.unit_price);
    const disc = Number(i.discount || (i.discount_type==='pct'?(up*qty*(i.discount_val/100)):i.discount_val) || 0);
    const sub = Number(i.subtotal || (up * qty - disc));

    const itemCurr = i.currency_code || 'UZS';
    const itemRate = Number(i.exchange_rate) || 1.0;
    const itemUseCur = itemCurr !== 'UZS';

    const printUp = itemUseCur ? (up / itemRate).toFixed(4).replace(/\.?0+$/, '') : up.toLocaleString('uz-UZ');
    const printSub = itemUseCur ? (sub / itemRate).toFixed(4).replace(/\.?0+$/, '') : sub.toLocaleString('uz-UZ');
    const printDisc = itemUseCur ? (disc / itemRate).toFixed(4).replace(/\.?0+$/, '') : disc.toLocaleString('uz-UZ');
    const displaySym = itemUseCur ? (itemCurr === 'USD' ? '$' : (itemCurr === 'RUB' ? '₽' : esc(itemCurr))) : "so'm";

    const orderNum = sh('show_ordering_number') ? `${idx + 1}. ` : '';
    const unitStr = sh('show_unit', false) && (i.unit || i.measurement_name) ? ` ${esc(i.unit || i.measurement_name)}` : '';
    // Valyuta nomi: o'chirilgan bo'lsa so'mdagi qatorlarda "so'm" yozilmaydi (boshqa valyuta belgisi qoladi)
    const showCur = sh('show_currency', false) || itemUseCur;
    const leftSide = sh('show_price_per_unit')
      ? `${qty}${unitStr} x ${printUp}${showCur ? ' ' + displaySym : ''}`
      : `${qty}${unitStr}`;
    const rightSide = sh('show_total') ? `${printSub}${showCur ? ' ' + displaySym : ''}` : '';
    const pkg = i.package_name || i.unit_info?.unit_name || '';
    const pkgQty = Number(i.quantity_in_package || i.unit_info?.unit_ratio || 0);
    const priceDisc = qty > 0 ? (up * qty - disc) / qty : up;
    const printPriceDisc = itemUseCur ? (priceDisc / itemRate).toFixed(4).replace(/\.?0+$/, '') : Math.round(priceDisc).toLocaleString('uz-UZ');

    return `
      <div>${orderNum}${esc(i.product_name || i.product?.name || `ID=${i.product_id}`)}</div>
      <div class="flex">
        <span>${leftSide}</span>
        <span>${rightSide}</span>
      </div>
      ${sh('show_package', false) && pkg ? `<div class="flex"><span>Qadoq:</span><span>${esc(pkg)}${pkgQty > 1 ? ` (${pkgQty})` : ''}</span></div>` : ''}
      ${sh('show_warehouse', false) && i.warehouse_name ? `<div class="flex"><span>Ombor:</span><span>${esc(i.warehouse_name)}</span></div>` : ''}
      ${sh('show_discount') && disc > 0 ? `<div class="flex"><span>Chegirma:</span><span>-${printDisc} ${displaySym}</span></div>` : ''}
      ${sh('show_price_with_discount', false) && disc > 0 ? `<div class="flex"><span>Chegirmali narx:</span><span>${printPriceDisc} ${displaySym}</span></div>` : ''}
      <hr class="dash"/>
    `;
  }).join('');

  // "Joriy qarzdorlik" (show_debt) — shu sotuvdagi qarz va jami qarz; "Oldingi qarz" alohida
  const showCurDebt = sh2('show_debt', 'show_contractor_debts');
  const showLastPay = sh('show_last_payment', false) && sale.last_payment != null;
  const debtSectionHtml = (sh2('show_before_debt', 'show_before_debts') || showCurDebt || showLastPay) ? `
  ${sh2('show_before_debt', 'show_before_debts') ? `<div class="flex">
    <span>Oldingi qarz:</span>
    <span style="text-align:right">${oldDebtStr}</span>
  </div>` : ''}
  ${showLastPay ? `<div class="flex"><span>Oxirgi to'lov:</span><span>${fmtVal(sale.last_payment)}</span></div>` : ''}
  ${showCurDebt ? `<div class="flex" style="align-items:flex-start;">
    <span>Qarzga:</span>
    <span style="text-align:right">${currentDebtStr}</span>
  </div>` : ''}
  <hr/>
  ${showCurDebt ? `<div class="flex">
    <span>Jami qarz:</span>
    <span style="text-align:right">${finalDebtStr}</span>
  </div>` : ''}` : '';

  const clientName = sale.contractor_name || sale.customer_name || (sale.customer && sale.customer.name) || '';

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Chek ${esc(sale.number || sale.id)}</title>
<style>
  * { margin:0; padding:0; box-sizing:border-box; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  body { font-family: 'Courier New', monospace; font-size: ${fsMid}; font-weight:bold; color:#000; width: ${width}; padding: 10px; line-height: 1.4; }
  div { overflow-wrap:anywhere; }
  .center { text-align:center; }
  .flex { display:flex; justify-content:space-between; align-items:flex-start; gap:6px; }
  .flex > span:first-child { flex:0 1 auto; min-width:0; overflow-wrap:break-word; }
  .flex > span:last-child { flex:0 0 auto; max-width:75%; text-align:right; overflow-wrap:break-word; }
  .flex > span:only-child { max-width:none; text-align:left; }
  hr { border:none; border-top:1.5px solid #000; margin:6px 0; }
  hr.dash { border-top:1.5px dashed #000; margin:6px 0; }
  @media print {
    @page { size: ${narrow ? '58mm' : '80mm'} auto; margin:0; }
    html, body { width:${printMm}mm; }
    body { margin:0; padding:1mm 0 2mm 1mm; font-size:${printFs}; }
  }
  .copy-break { page-break-after: always; break-after: page; }
</style></head><body>
<!--COPY_START-->
  ${thermalLogoHtml}
  ${hdr.company ? `<div class="center" style="margin-bottom:8px;font-size:16px;">${esc(hdr.company)}</div>` : ''}
  ${showBranch && br.name ? `<div class="center" style="margin-bottom:4px;">Filial: ${esc(br.name)}</div>` : ''}
  ${hdr.address ? `<div class="center" style="margin-bottom:4px;">${esc(hdr.address)}</div>` : ''}
  ${hdr.phone ? `<div class="center" style="margin-bottom:4px;">Tel: ${esc(hdr.phone)}</div>` : ''}
  ${hdr.inn ? `<div class="center" style="margin-bottom:6px;">STIR: ${esc(hdr.inn)}</div>` : ''}
  ${cfg.header ? `<div class="center" style="margin-bottom:6px;">${esc(cfg.header)}</div>` : ''}

  ${sh('show_number') ? `<div class="flex">
    <span>Chek:</span>
    <span>${esc(sale.number || sale.id || '---')}</span>
  </div>` : ''}
  ${sh2('show_employee', 'show_cashier') ? `<div class="flex">
    <span>Kassir:</span>
    <span>${esc(sale.cashier_name || sale.cashier?.name || 'Kassir')}</span>
  </div>` : ''}
  ${sh('show_date') ? `<div class="flex">
    <span>Sana:</span>
    <span>${sanaStr}</span>
  </div>` : ''}
  ${sh('show_status', false) && sale.status ? `<div class="flex">
    <span>Holat:</span>
    <span>${esc(STATUS_UZ[sale.status] || sale.status)}</span>
  </div>` : ''}
  <hr class="dash"/>

  ${showCustomer && clientName ? `<div class="flex"><span>Mijoz:</span><span style="text-transform:uppercase">${esc(clientName)}</span></div>` : ''}
  ${sh2('show_contractor_contact', 'show_contractor_contacts') && sale.contractor_contacts?.length ? `<div class="flex"><span>Tel:</span><span>${esc(sale.contractor_contacts.map(c => c.value || c).join(', '))}</span></div>` : ''}
  ${(showCustomer && clientName) || (sh2('show_contractor_contact', 'show_contractor_contacts') && sale.contractor_contacts?.length) ? `<hr class="dash"/>` : ''}

  ${rows}

  <div class="flex">
    <span>Jami:</span>
    <span>${xilMaxsulot} xil mahsulot</span>
  </div>
  ${sh('show_total_quantity', false) ? `<div class="flex"><span>Jami miqdor:</span><span>${+totalQtyAll.toFixed(3)}</span></div>` : ''}
  <hr/>
  ${sh('show_note') && sale.note ? `<div style="text-align:center;margin-top:4px;margin-bottom:4px;font-weight:bold;">Izoh: ${esc(sale.note)}</div><hr/>` : ''}

  ${sh('show_net_price', false) && Number(sale.discount_amount || 0) > 0 ? `<div class="flex"><span>Chegirmasiz:</span><span>${fmtVal(Number(sale.total_amount || 0) + Number(sale.discount_amount || 0))}</span></div>` : ''}
  ${sh('show_discount') && Number(sale.discount_amount || 0) > 0 ? `<div class="flex"><span>Chegirma:</span><span>-${fmtVal(sale.discount_amount)}</span></div>` : ''}
  <div class="flex" style="align-items:flex-start;">
    <span>JAMI:</span>
    <span style="text-align:right;">${jamiStr}</span>
  </div>
  ${sh('show_total_national', false) ? `<div class="flex"><span>Milliy valyutada:</span><span>${Number(sale.total_amount || 0).toLocaleString('uz-UZ')} so'm</span></div>` : ''}
  <hr class="dash"/>

  ${sh2('show_payment_type', 'show_payment_amounts') ? `${sale.payment_currencies && sale.payment_currencies.length > 0
    ? sale.payment_currencies.map(pt => `<div class="flex"><span>To'lov (${esc(pt.type || pt.currency)}):</span><span>${fmtCurrencyAmt(pt.amount, pt.currency || 'UZS')}</span></div>`).join('')
    : (sale.payment_types_array && sale.payment_types_array.length > 0
      ? sale.payment_types_array.map(pt => `<div class="flex"><span>To'lov (${esc(pt.type)}):</span><span>${fmtVal(pt.amount)}</span></div>`).join('')
      : `<div class="flex"><span>To'lov:</span><span>${fmtVal(paidAmount)}</span></div>`)
  }
  <hr class="dash"/>` : ''}

  ${debtSectionHtml}

  ${change > 0 ? `<div class="flex"><span>Qaytim:</span><span>${fmtVal(change)}</span></div><hr class="dash"/>` : ''}

  ${sh('show_barcode', false) ? `<div class="center" style="margin-top:8px"><svg class="__chek_barcode"></svg></div>` : ''}
  ${sh('show_qr', false) ? `<div class="center" style="margin-top:8px"><div class="__chek_qr" style="display:inline-block"></div></div>` : ''}

  ${sh('show_cashier') ? `<div style="margin-top:12px;">Kassir imzosi: ____________</div>` : ''}
    <div class="center" style="margin-top:15px;">${esc(cfg.footer || 'Xaridingiz uchun raxmat!')}</div>
<!--COPY_END-->
  ${sh('show_barcode', false) ? `<script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js"><\/script>` : ''}
  ${sh('show_qr', false) ? `<script src="https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js"><\/script>` : ''}
  ${sh('show_barcode', false) || sh('show_qr', false) ? `<script>
    try { if (window.JsBarcode && document.querySelector('.__chek_barcode')) JsBarcode('.__chek_barcode', ${safeJson(String(sale.number || sale.id || ''))}, { format: 'CODE128', width: 1.5, height: 38, displayValue: true, fontSize: 12, margin: 0 }); } catch (e) {}
    try {
      if (window.qrcode && document.querySelector('.__chek_qr')) {
        var __q = qrcode(0, 'M');
        __q.addData(${safeJson(`Chek: ${sale.number || sale.id || ''} | Jami: ${Number(sale.total_amount || 0).toLocaleString('uz-UZ')}`)});
        __q.make();
        var __img = __q.createImgTag(3, 2);
        document.querySelectorAll('.__chek_qr').forEach(function (el) { el.innerHTML = __img; });
      }
    } catch (e) {}
  <\/script>` : ''}
</body></html>`;
  // Nusxalar soni (Sozlamalar -> "Nusxalar soni"): chek mazmuni takrorlanadi, har nusxadan keyin sahifa (kesish)
  const copies = Math.min(3, Math.max(1, parseInt(cfg.copies, 10) || 1));
  const repeated = copies > 1
    ? html.replace(/<!--COPY_START-->([\s\S]*)<!--COPY_END-->/, (_, body) => Array.from({ length: copies }, (_x, n) => (n < copies - 1 ? `<div class="copy-break">${body}</div>` : body)).join(''))
    : html;
  // summa va valyuta bir qatorda qolsin ("1 250 000" + "so'm" ajralib ketmasin)
  return repeated.replace(/ so'm/g, () => "&nbsp;so'm").replace(/\$ /g, () => '$&nbsp;').replace(/₽ /g, () => '₽&nbsp;');
}

