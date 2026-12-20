// Dorixona ssenariylari (haqiqiy DOM). Natija: "__DONE__ <o'tdi> <xato>"
(async () => {
  let pass = 0, fail = 0;
  const ok = (c, m) => { if (c) { pass++; console.log('  ok   ' + m); } else { fail++; console.log('  FAIL ' + m); } };
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const key = (k) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const $ = (s) => document.querySelector(s);
  const byId = (id) => document.getElementById(id);
  const cart = () => POS.getCart();
  const lastToast = () => (byId('toast-container').lastElementChild || {}).textContent || '';
  const n = (x) => Number(x).toLocaleString('uz-UZ');
  const scan = async (code) => { await POS.handleScan(code); await sleep(30); };
  const GS = '\x1d';
  const isoIn = (days) => {
    const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const PH = { pharmacy: true, pharmacy_settings: { expiry_warn_days: 30, price_round: 100, rx_mode: 'warn' } };
  const OFF = { pharmacy: false, pharmacy_settings: {} };
  async function reset(features, products, extra) {
    Stub.reset(features, products, extra);
    Shift.reset();   // smena holati noma'lum: oldingi bo'limlar smenasiz sotadi
    if (typeof POS.cancelEdit === 'function') POS.cancelEdit();
    POS.clearCart();
    ['unit-pick-overlay', 'analog-overlay', 'rx-overlay', 'retlot-overlay'].forEach(id => byId(id)?.remove());
    byId('plu-close-x')?.click();
    byId('plu-overlay')?.remove();
    Modal.close();
    await POS.loadFromDB();
    await sleep(150);
    byId('mix-cash').value = '99999999';
  }
  async function sellNow() { await POS.sell(); await sleep(80); }

  const drug = (o) => ({
    id: 1, name: 'Paracetamol 500', unit: 'dona', sale_price: 1000, wholesale_price: 900, stock: 95, barcode: '4780000000011', sku: 'P1',
    units: [
      { id: 12, name: 'quti', ratio: 30, sale_price: 25000, price: 25000, barcode: '4780000000099' },
      { id: 11, name: 'blister', ratio: 10, sale_price: null, price: 8400, barcode: null },
    ],
    pack_ratio: 30, full_boxes: 3, loose_units: 5, stock_display: '3 quti 5 dona',
    substances: [{ id: 1, name_uz: 'Paratsetamol', name_ru: 'Парацетамол', name_lat: 'Paracetamolum' }],
    _subsStr: 'paratsetamol парацетамол paracetamolum',
    nearest_expiry: isoIn(10), expiry_warn: true, expired_qty: 5, is_rx: false, control_class: 'none', requires_marking: false,
    labels: [], ...(o || {}),
  });
  const bread = () => ({ id: 2, name: 'Non', unit: 'dona', sale_price: 3000, stock: 10, barcode: '111222333', sku: 'N1', labels: [] });
  const rxDrug = () => ({ id: 4, name: 'Amoksiklav', unit: 'dona', sale_price: 5000, stock: 50, barcode: '4780000000444', is_rx: true, control_class: 'none', labels: [] });
  const ctrlDrug = () => ({ id: 5, name: 'Tramadol', unit: 'dona', sale_price: 9000, stock: 10, barcode: '4780000000555', is_rx: true, control_class: 'narcotic', labels: [] });
  const markDrug = () => ({
    id: 6, name: 'Nurofen', unit: 'dona', sale_price: 2000, stock: 100, barcode: '4780000000666', requires_marking: true,
    units: [{ id: 61, name: 'quti', ratio: 20, sale_price: 40000, price: 40000, barcode: null }], pack_ratio: 20, full_boxes: 5, loose_units: 0, labels: [],
  });
  const zeroDrug = () => ({ id: 7, name: 'Analgin', unit: 'dona', sale_price: 700, stock: 0, barcode: '4780000000777', labels: [] });

  console.log('1) Skaner: eng katta birlik o\'zi (quti -> blister -> dona); qo\'lda tanlashda oyna');
  await reset(PH, [drug(), bread()]);
  await scan('4780000000011');
  ok(!byId('unit-pick-overlay') && cart().length === 1 && cart()[0].pack_unit_id === 12 && cart()[0].unit_price === 25000, 'skaner: 1 quti, 25 000 (oyna yo\'q)');
  await reset(PH, [drug({ full_boxes: 0, loose_units: 12 })]);
  await scan('4780000000011');
  ok(cart().length === 1 && cart()[0].pack_unit_id === 11 && cart()[0].unit_price === 8400, "butun quti yo'q: 1 blister, 8 400");
  await reset(PH, [drug({ units: [{ id: 11, name: 'blister', ratio: 10, sale_price: null, price: 8400, barcode: null }] })]);
  await scan('4780000000011');
  ok(cart().length === 1 && cart()[0].pack_unit_id === 11, 'qutisiz dori: blister');
  await reset(PH, [drug({ units: [] })]);
  await scan('4780000000011');
  ok(cart().length === 1 && !cart()[0].pack_unit_id && cart()[0].unit_price === 1000, 'qadoqsiz dori: dona');
  await reset(PH, [drug(), bread()]);
  POS.addToCart(1); await sleep(20);                                   // qo'lda (F3 / sevimlilar)
  ok(!!byId('unit-pick-overlay'), "qo'lda tanlashda oyna ochildi");
  const ovText = byId('unit-pick-overlay')?.textContent || '';
  ok(ovText.includes(n(25000)) && ovText.includes(n(8400)) && ovText.includes(n(1000)), 'narxlar: quti 25 000, blister 8 400, dona 1 000');
  key('ArrowDown'); key('Enter'); await sleep(30);
  ok(!byId('unit-pick-overlay') && cart().length === 1 && cart()[0].pack_unit_id === 11 && cart()[0].unit_price === 8400, 'Enter — 1 blister savatda');
  POS.addToCart(1); await sleep(20);
  for (const ch of '111222333') key(ch);
  key('Enter'); await sleep(60);
  ok(cart().some(i => i.pack_unit_id === 12) && cart().some(i => i.product_id === 2), "oyna ochiq paytida skaner: quti qo'shildi va yangi kod (Non) o'tdi");

  console.log('2) Savatda birlik tanlagich');
  await reset(PH, [drug()]);
  POS.addToCart(1); key('ArrowDown'); key('Enter'); await sleep(30);   // 1 blister (qo'lda)
  let sel = $('#cart-items .ph-unit-sel');
  ok(!!sel && sel.options.length === 3, 'qatorda tanlagich: quti / blister / dona');
  sel.value = '12'; sel.dispatchEvent(new Event('change', { bubbles: true })); await sleep(30);
  ok(cart()[0].pack_unit_id === 12 && cart()[0].quantity === 1 && cart()[0].unit_price === 25000, 'blister -> quti: 1 quti, 25 000');
  sel = $('#cart-items .ph-unit-sel');
  sel.value = ''; sel.dispatchEvent(new Event('change', { bubbles: true })); await sleep(30);
  ok(!cart()[0].pack_unit_id && cart()[0].quantity === 1 && cart()[0].unit_price === 1000, 'quti -> dona: 1 dona, 1 000 (soni saqlandi, narx donaniki)');
  await reset(PH, [drug({ units: [{ id: 12, name: 'quti', ratio: 30, sale_price: 25000, price: 25000, barcode: '4780000000099' }] })]);
  await scan('4780000000011');
  ok(!byId('unit-pick-overlay') && cart().length === 1 && cart()[0].pack_unit_id === 12, 'faqat qutili dori: skanerda quti');
  ok(($('#cart-items .ph-unit-sel')?.options.length || 0) === 2, 'lekin savatda quti / dona tanlash mumkin');

  console.log('3) Butun quti — cheklov yo\'q');
  await reset(PH, [drug({ full_boxes: 1, loose_units: 12 })]);
  await scan('4780000000099'); await scan('4780000000099');
  ok(cart().length === 1 && cart()[0].pack_unit_id === 12 && cart()[0].quantity === 2, 'butun quti 1 ta bo\'lsa ham 2 quti sotiladi');
  await reset(PH, [drug({ full_boxes: 0, loose_units: 12 })]);
  await scan('4780000000099');
  ok(cart().length === 1 && cart()[0].pack_unit_id === 12 && cart()[0].quantity === 1, "quti kodi, butun quti yo'q: baribir quti qo'shildi");
  await reset(PH, [drug({ full_boxes: 0, loose_units: 0, stock: 0 })]);
  await scan('4780000000011');
  ok(cart().length === 1 && cart()[0].pack_unit_id === 12, "qoldiq umuman yo'q: skanerda quti (eng katta birlik)");
  Stub.store.allowSellZeroStock = false;
  await reset(PH, [drug({ stock: 5 })]);
  await scan('4780000000099');
  ok(cart().length === 1 && cart()[0].pack_unit_id === 12, "qoldiq 5 dona, 'qoldiqdan ortiq sotish' o'chiq bo'lsa ham dorixonada quti qo'shildi");
  Stub.store.allowSellZeroStock = true;

  console.log('4) Kartochka va qidiruv');
  await reset(PH, [drug(), rxDrug(), ctrlDrug()]);
  POS.renderContent();
  let grid = byId('pos-content').innerHTML;
  ok(grid.includes('3 quti 5 dona') && grid.includes('Paratsetamol'), "kartochkada qoldiq '3 quti 5 dona' va modda nomi");
  ok(/ph-rx/.test(grid) && /Narkotik/.test(grid) && /ph-analog-btn/.test(grid), 'retsept, nazorat belgisi va Analog tugmasi');
  ok(/ph-exp-red/.test(grid) && /ph-exp-expired/.test(grid), 'muddat: qizil va miltillovchi');
  POS.onSearchInput('парацетамол'); await sleep(250);
  grid = byId('pos-content').innerHTML;
  ok(grid.includes('Paracetamol 500') && !grid.includes('Amoksiklav'), "modda nomi bo'yicha qidiruv (ruscha)");
  POS.clearSearch();

  console.log('5) Analoglar');
  await reset(PH, [drug(), zeroDrug()]);
  Stub.analogsImpl = () => [
    { id: 1, name: 'Paracetamol 500', unit: 'dona', sale_price: 1000, valid_quantity: 95, in_stock: true, manufacturer: 'Nobel' },
    { id: 99, name: 'Panadol', unit: 'dona', sale_price: 1500, valid_quantity: 40, in_stock: true, is_rx: false },
  ];
  POS.openAnalogs(7); await sleep(50);
  ok(!!byId('analog-overlay') && byId('analog-overlay').textContent.includes('Panadol') && Stub.calls.analogs[0] === 7, "analoglar oynasi (GET /products/7/analogs)");
  byId('analog-overlay').querySelectorAll('.an-row')[1].click(); await sleep(40);
  ok(!byId('analog-overlay') && cart().some(i => i.product_id === 99 && i.unit_price === 1500), "analog bir bosishda savatga (keshda yo'q tovar ham)");
  Stub.store.allowSellZeroStock = true; Stub.calls.analogs = [];
  await scan('4780000000777'); await sleep(50);
  ok(Stub.calls.analogs[0] === 7 && !!byId('analog-overlay') && /Qoldiq yo'q/.test(byId('analog-overlay').textContent), "qoldiq 0 — analoglar o'zi taklif qilindi");
  key('Escape'); await sleep(20);
  ok(!byId('analog-overlay'), 'Esc — yopildi');

  console.log('6) Retsept — ixtiyoriy');
  await reset(PH, [rxDrug(), ctrlDrug(), bread()]);
  await scan('4780000000444');
  ok(!!$('#cart-items button[onclick="POS.openRx()"]'), 'savat qatorida "Retsept" tugmasi');
  await sellNow();
  ok(!byId('rx-overlay') && Stub.calls.create.length === 1 && !Stub.calls.create[0].prescriptions && !Stub.calls.create[0].rx_override_reason,
    "retseptli dori retseptsiz sotildi (oyna majburiy emas)");
  await reset(PH, [rxDrug()]);
  await scan('4780000000444');
  POS.openRx(); await sleep(20);
  $('#rx-overlay .rx-ok').click(); await sleep(20);
  ok(!byId('rx-overlay'), "bo'sh oyna ham yopiladi (xato yo'q)");
  await sellNow();
  ok(Stub.calls.create.length === 1 && !Stub.calls.create[0].prescriptions, "bo'sh retsept yuborilmaydi");
  const noRxCase = async () => {
    await reset(PH, [rxDrug()]);
    await scan('4780000000444');
    POS.openRx(); await sleep(20);
    const noRx = $('#rx-overlay input[name="rx-mode-4"][value="norx"]');
    noRx.checked = true; noRx.dispatchEvent(new Event('change', { bubbles: true }));
    byId('rx-reason').value = 'Bemor iltimosi';
    $('#rx-overlay .rx-ok').click(); await sleep(20);
    await sellNow();
  };
  await noRxCase();
  ok(Stub.calls.create.length === 1 && Stub.calls.create[0].rx_override_reason === 'Bemor iltimosi' && !Stub.calls.create[0].prescriptions, 'retseptsiz sabab yozilsa yuboriladi');
  await reset(PH, [rxDrug(), ctrlDrug()]);
  await scan('4780000000555');
  POS.openRx(); await sleep(20);
  ok(!$('#rx-overlay input[name="rx-mode-5"]') && ![...$('#rx-overlay select[data-f="blank_type"]').options].some(o => o.value === 'simple'),
    "nazoratdagi dori: retseptsiz varianti va oddiy blank yo'q");
  const fill = (f, v) => { $(`#rx-overlay [data-f="${f}"]`).value = v; };
  fill('number', 'N-777'); fill('issued_at', isoIn(-2)); fill('doctor', 'Karimov A.'); fill('clinic', '3-poliklinika');
  $('#rx-overlay .rx-ok').click(); await sleep(20);
  await sellNow(); await sleep(40);
  const pr = (Stub.calls.create[0] || {}).prescriptions || [];
  ok(pr.length === 1 && pr[0].product_id === 5 && pr[0].number === 'N-777' && pr[0].blank_type === 'form_107', 'retsept yuborildi (form_107)');

  console.log('7) Server rad etishi');
  await reset(PH, [drug()]);
  await scan('4780000000011'); await sleep(30);   // 1 quti (skanerda o'zi)
  let first = true;
  Stub.createImpl = () => {
    if (first) { first = false; throw apiErr(400, { code: 'rx_required', message: 'Retseptli dori uchun retsept yoki retseptsiz sotish sababi kerak', mode: 'warn', override_allowed: true, products: [{ product_id: 1, name: 'Paracetamol 500', control_class: 'none' }] }); }
    return { id: 5, receipt_number: 'S-5', warnings: [{ code: 'rx_old', message: 'Retsept A-1 40 kun oldin berilgan' }] };
  };
  await sellNow();
  ok(!!byId('rx-overlay') && /Paracetamol 500/.test(byId('rx-overlay').textContent) && cart().length === 1, 'rx_required — retsept oynasi xabar bilan, savat saqlandi');
  fill('number', 'A-1'); fill('issued_at', isoIn(-40)); fill('doctor', 'Aliyev'); fill('clinic', '1-poliklinika');
  $('#rx-overlay .rx-ok').click(); await sleep(150);
  ok(Stub.calls.create.length === 2 && (Stub.calls.create[1].prescriptions || [])[0]?.number === 'A-1', 'qayta yuborildi retsept bilan');
  ok(cart().length === 0, 'sotuv yakunlandi');
  await reset(PH, [drug()]);
  await scan('4780000000099');
  Stub.createImpl = () => { throw apiErr(400, 'Paracetamol 500: butun quti 1 ta, ochilgan qutida 12 dona bor'); };
  await sellNow();
  ok(!byId('modal-overlay').classList.contains('hidden') && /butun quti 1 ta/.test(byId('modal-body').textContent), "butun quti xatosi to'liq ko'rsatildi");
  const boxBtn = [...byId('modal-actions').querySelectorAll('button')].find(b => /Dona qilib sotish/.test(b.textContent));
  ok(!!boxBtn, '"Dona qilib sotish" tugmasi');
  boxBtn && boxBtn.click(); await sleep(30);
  ok(!cart()[0].pack_unit_id && cart()[0].quantity === 30, '1 quti -> 30 dona');
  Stub.createImpl = () => { throw apiErr(400, "Paracetamol 500: yaroqli qoldiq 12, muddati o'tgan yoki yaroqsiz 5"); };
  await sellNow();
  ok(/yaroqli qoldiq 12/.test(byId('modal-body').textContent) && cart().length === 1, 'muddat xatosi to\'liq matn bilan, savat saqlandi');

  console.log('8) Markirovka');
  await reset(PH, [markDrug()]);
  await scan('0104780000000666' + '21SER0001' + GS + '93ab12');
  ok(cart().length === 1 && cart()[0].pack_unit_id === 61 && cart()[0].labels.length === 1 && cart()[0].unit_price === 40000, 'DataMatrix -> 1 quti, kod qatorda');
  await sellNow();
  ok((Stub.calls.create[0]?.items || [])[0]?.marking_codes?.length === 1 && Stub.calls.create[0].items[0].unit_id === 61, 'sotuvda unit_id va marking_codes');
  await reset(PH, [markDrug()]);
  await scan('4780000000666');   // dona
  const msel = $('#cart-items .ph-unit-sel'); msel.value = '61'; msel.dispatchEvent(new Event('change', { bubbles: true })); await sleep(20);
  ok(cart()[0].pack_unit_id === 61 && cart()[0].quantity === 1 && cart()[0].unit_price === 40000, 'dona -> quti: 1 quti, 40 000');
  await sellNow();
  ok(Stub.calls.create.length === 1 && !('marking_codes' in Stub.calls.create[0].items[0]), "kodsiz butun quti ham sotildi (markirovka majburiy emas)");
  await reset(PH, [markDrug()]);
  await scan('4780000000666');
  const msel2 = $('#cart-items .ph-unit-sel'); msel2.value = '61'; msel2.dispatchEvent(new Event('change', { bubbles: true })); await sleep(20);
  await scan('0104780000000666' + '21SER0002' + GS + '93cd34');
  ok(cart().length === 1 && cart()[0].quantity === 1 && cart()[0].labels.length === 1, 'skanerlangan kod mavjud qutiga yozildi (miqdor oshmadi)');
  await sellNow();
  ok(Stub.calls.create.length === 1 && Stub.calls.create[0].items[0].marking_codes.length === 1, 'kod bilan sotildi');
  await reset(PH, [markDrug()]);
  await scan('0104780000000666' + '21SER0005' + GS + '93ef56');
  POS.changeQty(0, 1); await sleep(20);
  ok(cart().length === 1 && cart()[0].quantity === 2 && cart()[0].labels.length === 1, "dorixona: markirovkali qatorda '+' ishlaydi (2 quti, 1 kod)");
  POS.setItemQty(0, '4'); await sleep(20);
  ok(cart()[0].quantity === 4 && /1\/4/.test($('#cart-items .mk-badge').textContent) && $('#cart-items .mk-badge').classList.contains('warn'),
    "miqdorni yozib ham oshadi: 4 quti, belgi '1/4'");
  await scan('0104780000000666' + '21SER0006' + GS + '93gh78');
  ok(cart()[0].quantity === 4 && cart()[0].labels.length === 2, 'keyingi kod bo\'sh qutiga yozildi (miqdor 4 qoldi)');
  await sellNow();
  ok(Stub.calls.create.length === 1 && Stub.calls.create[0].items[0].marking_codes.length === 2 && Stub.calls.create[0].items[0].unit_id === 61,
    '4 quti 2 kod bilan sotildi');
  await reset(OFF, [{ ...markDrug(), units: [] }]);
  await scan('0104780000000666' + '21SER0007' + GS + '93ij90');
  POS.changeQty(0, 1); await sleep(20);
  ok(cart().length === 1 && cart()[0].quantity === 1 && /skanerlang/.test(lastToast()), "oddiy do'kon: o'zgarmadi, har donaga kod kerak");

  console.log("9) Qaytarish (POS rejimi)");
  await reset(PH, [drug()]);
  POS.enterReturnMode();
  await scan('4780000000099');
  await POS.submitReturnFromPOS(); await sleep(30);
  ok(!!byId('retlot-overlay') && Stub.calls.ret.length === 0, 'seriya / muddat oynasi');
  $('#retlot-overlay .rl-ok').click(); await sleep(20);
  ok(/yaroqlilik muddatini/.test(byId('retlot-error').textContent), 'muddatsiz — xato');
  $('#retlot-overlay input[data-f="exp"]').value = isoIn(300);
  $('#retlot-overlay .rl-ok').click(); await sleep(150);
  const rb = (Stub.calls.ret[0] || {}).items || [];
  ok(rb.length === 1 && rb[0].quantity === 30 && /^RET-\d{8}$/.test(rb[0].lot_number) && rb[0].expiry_date === isoIn(300), '1 quti -> 30 dona, avto seriya va muddat bilan');
  ok(Stub.calls.refreshStock === 1, "POS rejimida qaytarishdan keyin ham qoldiq serverdan yangilandi");
  POS.exitReturnMode && POS.exitReturnMode();

  console.log('10) Sotuvdan qaytarish (Qaytarishlar sahifasi)');
  await reset(PH, [drug()]);
  Stub.saleGet = { id: 31, number: 'S-31', status: 'completed', total_amount: 50000, paid_amount: 50000, payment_type: 'cash',
    items: [{ id: 55, product_id: 1, name: 'Paracetamol 500', quantity: 60, unit_price: 833.33, unit: 'dona', returned_quantity: 0,
      unit_info: { unit_id: 12, unit_name: 'quti', unit_ratio: 30, unit_qty: 2 } }] };
  let firstRet = true;
  Stub.returnItemsImpl = () => {
    if (firstRet) { firstRet = false; throw new Error("'Paracetamol 500': asl sotuv partiyasi topilmadi — qaytarish uchun seriya raqami (lot_number) va yaroqlilik muddati (expiry_date) majburiy"); }
    return { id: 31 };
  };
  await Returns.openModal(31); await sleep(30);
  ok(/2 quti \(60 dona\)/.test(byId('modal-body').textContent), "qator '2 quti (60 dona)' ko'rinishida");
  ok(byId('ret-confirm')?.disabled === true && !!byId('ret-paytype') && byId('ret-print')?.checked === true,
    "web kabi: Tasdiqlash 0 da o'chiq, qaytarish turi va chek chop etish bor");
  byId('rqty-0').value = '999'; Returns._recalc();
  ok(byId('rqty-0').value === '60', "miqdor qolgan miqdordan oshmaydi (60)");
  byId('rqty-0').value = '30'; Returns._recalc();
  ok(byId('ret-confirm').disabled === false && /25/.test(byId('ret-total').textContent) && /25/.test(byId('rsum-0').textContent),
    'jonli summa: 30 x 833.33 = 25 000');
  await Returns.doReturn(); await sleep(60);
  ok(Stub.calls.returnItems[0]?.items?.[0]?.sale_item_id === 55 && Stub.calls.returnItems[0].items[0].quantity === 30
    && Stub.calls.returnItems[0].payment_type === 'cash', 'POST /sales/31/return-items: sale_item_id, miqdor donada, payment_type cash');
  ok(!!byId('rexp-0') && byId('rqty-0').value === '30', "server seriya so'radi — muddat maydoni chiqdi, miqdor saqlandi");
  byId('rexp-0').value = isoIn(200); byId('rlot-0').value = 'LOT-9';
  await Returns.doReturn(); await sleep(60);
  const ri = Stub.calls.returnItems[1]?.items?.[0] || {};
  ok(ri.lot_number === 'LOT-9' && ri.expiry_date === isoIn(200), 'qayta yuborildi seriya va muddat bilan');

  console.log("10b) Qisman qaytarilgan sotuvdan yana qaytarish, qarzdan chegirish");
  await reset(OFF, [bread()]);
  Stub.saleGet = { id: 40, number: 'S-40', status: 'partial_refund', total_amount: 9000, paid_amount: 0, payment_type: 'debt',
    items: [{ id: 70, product_id: 2, name: 'Non', quantity: 3, unit_price: 3000, subtotal: 8100, unit: 'dona', returned_quantity: 1 }] };
  Returns.render([{ id: 40, number: 'S-40', status: 'partial_refund', total_amount: 9000 },
    { id: 42, number: 'S-42', status: 'cancelled', total_amount: 100 }]);
  const retBtns = [...document.querySelectorAll('#ret-tbody button')].map(b => b.textContent.trim());
  ok(retBtns[0] === 'Qaytarish' && retBtns[1] !== 'Qaytarish', "ro'yxatda qaytarish tugmasi faqat qaytarish mumkin bo'lgan sotuvda");
  await Returns.openModal(40); await sleep(40);
  ok(!!byId('rqty-0') && byId('rqty-0').max === '2', "qisman qaytarilgan sotuv ochildi, qolgan 2 ta");
  byId('rqty-0').value = '2'; Returns._recalc();
  ok(/5[\s ,.]?400/.test(byId('ret-total').textContent), 'narx chegirmali: 8100 / 3 x 2 = 5 400');
  byId('ret-paytype').value = 'debt';
  await Returns.doReturn(); await sleep(60);
  ok(Stub.calls.returnItems[0]?.payment_type === 'debt' && Stub.calls.returnItems[0].items[0].quantity === 2, "qarzdan chegirish yuborildi");
  ok(Stub.calls.refreshStock === 1, "qaytarishdan keyin qoldiq serverdan yangilandi");

  console.log("10c) Sotuv oynasi: qaysi tovar qaytarilgani va qaytarish hujjati");
  await reset(OFF, [bread()]);
  Stub.saleGet = { id: 50, number: 'S-50', status: 'partial_refund', total_amount: 660000, paid_amount: 660000, payment_type: 'cash',
    items: [{ id: 81, product_id: 2, product_name: 'Duymovka', quantity: 12, returned_quantity: 12, unit_price: 40000, subtotal: 480000 },
            { id: 82, product_id: 3, product_name: 'Gipsakarton', quantity: 4, returned_quantity: 0, unit_price: 45000, subtotal: 180000 }],
    returns: [{ id: 51, number: 'R-0001', created_at: '2026-12-08T11:36:21', cashier_name: 'OZODBEK', total_amount: 480000,
      paid_amount: 480000, payment_type: 'cash', items: [{ product_id: 2, product_name: 'Duymovka', quantity: 12, subtotal: 480000 }] }] };
  await Sales.viewDetail(50); await sleep(30);
  const mb = byId('modal-body');
  const rows = [...mb.querySelectorAll('tbody tr')].map(tr => [...tr.children].map(td => td.textContent.trim()));
  ok(/Qaytarildi/.test(mb.querySelector('thead').textContent) && rows[0][2] === '12' && rows[1][2] === '—',
    "jadvalda 'Qaytarildi' ustuni: Duymovka 12, Gipsakarton —");
  const rb2 = byId('sale-returns');
  ok(!!rb2 && /R-0001/.test(rb2.textContent) && /OZODBEK/.test(rb2.textContent) && /Duymovka: 12/.test(rb2.textContent),
    'pastda qaytarish hujjati: raqam, kim, qaysi tovar');
  Modal.close();

  console.log("11) Yangi tovar (+ Yangi): dorixonada muddat ixtiyoriy");
  await reset(PH, [drug()]);
  await POS.openAddProductModal('4780000000888'); await sleep(50);
  ok(!!byId('apm-exp') && !!byId('apm-lot') && !!byId('apm-mfg'), "seriya, muddat va ishlab chiqarilgan sana maydonlari");
  ok(!/req/.test(byId('apm-exp').parentElement.innerHTML), "muddat majburiy belgisisiz");
  byId('apm-name').value = 'Yangi dori'; byId('apm-price').value = '12000'; byId('apm-stock').value = '10';
  const saveBtn = () => [...byId('modal-actions').querySelectorAll('button')].find(b => /Saqlash/.test(b.textContent));
  saveBtn().click(); await sleep(80);
  ok(Stub.calls.productCreate.length === 1 && !('initial_expiry_date' in Stub.calls.productCreate[0]), "muddatsiz ham saqlandi (muddat yuborilmaydi)");
  await POS.openAddProductModal('4780000000887'); await sleep(50);
  byId('apm-name').value = 'Yangi dori 2'; byId('apm-price').value = '12000'; byId('apm-stock').value = '10';
  byId('apm-exp').value = isoIn(500);
  saveBtn().click(); await sleep(80);
  ok(Stub.calls.productCreate[1]?.initial_expiry_date === isoIn(500), 'muddat berilsa initial_expiry_date yuborildi');

  console.log("12) Dorixona O'CHIQ korxona");
  await reset(OFF, [drug(), bread(), markDrug()]);
  await scan('4780000000011');
  ok(!byId('unit-pick-overlay') && cart().length === 1 && !cart()[0].pack_unit_id && cart()[0].unit_price === 1000, "oyna yo'q, dona");
  ok(!$('#cart-items .ph-unit-sel') && !/ph-exp|ph-analog-btn/.test(byId('cart-items').innerHTML), "savatda tanlagich, muddat va analog yo'q");
  POS.renderContent();
  ok(!/ph-exp|ph-rx|ph-analog-btn|pc-subs/.test(byId('pos-content').innerHTML) && byId('pos-content').innerHTML.includes('95 dona'), "kartochka avvalgidek");
  await sellNow();
  const b0 = Stub.calls.create[0] || {};
  ok(b0.items && b0.items.every(i => !('unit_id' in i)) && !('prescriptions' in b0) && !('rx_override_reason' in b0), "sotuvda dorixona maydonlari yo'q");
  POS.enterReturnMode(); await scan('111222333');
  await POS.submitReturnFromPOS(); await sleep(60);
  ok(!byId('retlot-overlay') && Stub.calls.ret.length === 1 && !('lot_number' in Stub.calls.ret[0].items[0]), "qaytarishda seriya so'ralmaydi");
  POS.exitReturnMode && POS.exitReturnMode();
  await POS.openAddProductModal('4780000000889'); await sleep(50);
  ok(!byId('apm-exp'), "+ Yangi oynasida muddat maydoni yo'q");
  Modal.close();

  console.log("13) Ixcham kassa: narx rejimi, ombor nomi, to'lov tugmasi");
  await reset(PH, [bread()]);
  POS.addToCart(2); await sleep(20);
  ok(!$('#cart-items .ci-wh'), "bitta omborda qatorda ombor nomi yo'q");
  const sb = byId('pos-sell-btn');
  ok(/Buyurtmani yakunlash/.test(sb.textContent) && sb.querySelector('.spc-sum')?.textContent === `${n(3000)} so'm`, "to'lov tugmasi: matn va summa alohida");
  await reset(PH, [bread()], { warehouses: [{ id: 1, name: 'Asosiy' }, { id: 2, name: 'Filial' }] });
  POS.addToCart(2); await sleep(20);
  ok($('#cart-items .ci-wh')?.textContent === 'Asosiy', "bir nechta omborda ombor nomi chiqadi");
  await reset(PH, [drug({ units: [] })]);
  POS.setPriceMode('wholesale');
  POS.addToCart(1); await sleep(20);
  POS.applyPriceModeVisibility(); await sleep(20);
  ok(cart()[0].unit_price === 900, "Sozlamada ulgurji tanlansa kassadagi tugma yashirin bo'lsa ham ulgurji narx");
  POS.setPriceMode('retail');

  console.log("14) Dorixona: mijozsiz sotuv va QR (Data Matrix) kodlari");
  const noCust = async (features, products) => { await reset(features, products, { activeCustId: null }); POS.custClear(); };
  await noCust(PH, [bread()]);
  await scan('111222333');
  ok(cart().length === 1, "mijoz tanlanmasa ham savatga qo'shildi");
  await sellNow();
  ok(Stub.calls.create.length === 1 && Stub.calls.create[0].customer_id === null && Stub.calls.create[0].debt_amount === 0, "mijozsiz sotildi (mijoz yo'q, qarz yo'q)");
  await noCust(PH, [bread()]);
  await scan('111222333');
  byId('mix-cash').value = '';
  await sellNow();
  ok(Stub.calls.create.length === 0 && /Qarzga sotish uchun mijozni tanlang/.test(lastToast()), "mijozsiz va to'lovsiz: qarzga sotilmaydi, ogohlantirish");
  await noCust(OFF, [bread()]);
  await scan('111222333');
  ok(cart().length === 0 && /Avval mijozni tanlang/.test(lastToast()), "oddiy korxonada mijoz avvalgidek majburiy");
  await noCust(PH, [markDrug()]);
  const SIG = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789+/AbCdEf';
  await scan('0104780000000666' + '21SER0003XYZ012' + '91EE1092' + SIG);   // Asl belgisi (dori), GS yo'qolgan
  ok(cart().length === 1 && cart()[0].pack_unit_id === 61 && cart()[0].labels[0] === `010478000000066621SER0003XYZ012${GS}91EE10${GS}92${SIG}`, 'dori Data Matrix (91/92): quti topildi, kod qatorda');
  await scan('0104780000000666' + '21ЫУК0004' + GS + '93фи12');   // kirill klaviaturada: SER0004 / ab12
  ok(cart().length === 1 && cart()[0].labels[1] === `010478000000066621SER0004${GS}93ab12`, 'kirill klaviaturadagi kod lotinga qaytdi');
  await reset(PH, [markDrug()]);
  await scan('0104780000000666' + '17270131' + '10LOT5');
  ok(cart().length === 1 && !(cart()[0].labels || []).length, "seriyasiz GS1 kod (GTIN, muddat, partiya): tovar qo'shildi, markirovka yozilmadi");

  console.log("15) Birlik almashtirish: soni saqlanadi, narx birlikniki");
  const cipro = () => ({
    id: 8, name: 'Siprofloksatsin 500', unit: 'dona', sale_price: 1000, stock: 300, barcode: '4780000000888', requires_marking: true,
    units: [{ id: 81, name: 'quti', ratio: 100, sale_price: 100000, price: 100000 }, { id: 82, name: 'blister', ratio: 10, sale_price: 10000, price: 10000 }],
    pack_ratio: 100, full_boxes: 3, loose_units: 0, labels: [],
  });
  const pickUnit = async (v) => { const el = $('#cart-items .ph-unit-sel'); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); await sleep(20); };
  await reset(PH, [cipro()]);
  await scan('0104780000000888' + '21SER0009' + GS + '93zz99');
  ok(cart()[0].pack_unit_id === 81 && cart()[0].quantity === 1 && cart()[0].unit_price === 100000, 'QR: 1 quti, 100 000');
  await pickUnit('82');
  ok(cart()[0].pack_unit_id === 82 && cart()[0].quantity === 1 && cart()[0].unit_price === 10000 && byId('cart-total').textContent.includes(n(10000)), 'blister tanlandi: 1 blister, 10 000 (jami ham 10 000)');
  await pickUnit('');
  ok(!cart()[0].pack_unit_id && cart()[0].quantity === 1 && cart()[0].unit_price === 1000 && cart()[0].labels.length === 1, 'dona tanlandi: 1 dona, 1 000, kod saqlandi');
  await pickUnit('81');
  ok(cart()[0].pack_unit_id === 81 && cart()[0].quantity === 1 && cart()[0].unit_price === 100000, 'yana quti: 1 quti, 100 000');

  console.log("16) + Yangi: tasnifdan qisqa nom");
  const pfName = async (features) => {
    await reset(features, []);
    await POS.openAddProductModal(''); await sleep(30);
    const bc = byId('apm-barcode'); bc.value = '4780000001234'; POS.pfBarcodeInput(bc);
    await sleep(650);
    const v = byId('apm-name').value;
    Modal.close();
    return v;
  };
  ok(await pfName(PH) === 'Ципрофлоксацин-Аджио 500 мг №100', "dorixonada nom qisqa (brend + doza + soni)");
  ok((await pfName(OFF)).startsWith('Ципрофлоксацин - J01MA02'), "oddiy korxonada to'liq nom avvalgidek");

  console.log("17) Miqdor yozilganda jami darhol yangilanadi");
  const typeIn = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  await reset(PH, [bread()]);
  await scan('111222333'); await sleep(20);
  const qIn = $('#cart-items .ci-qty');
  typeIn(qIn, '8');
  ok(byId('cart-total').textContent.includes(n(24000)) && $('#cart-items .ci-total').textContent === n(24000) && cart()[0].quantity === 1,
    "yozish paytida jami va To'lovga 24 000 (savatga hali yozilmagan)");
  qIn.dispatchEvent(new Event('change', { bubbles: true })); await sleep(20);
  ok(cart()[0].quantity === 8 && byId('cart-total').textContent.includes(n(24000)), 'maydondan chiqqach savatda 8 ta');
  typeIn($('#cart-items .ci-qty'), '10');
  await sellNow();
  ok(Stub.calls.create.length === 1 && Stub.calls.create[0].items[0].quantity === 10, "maydondan chiqmasdan to'lov: 10 ta sotildi");
  await reset(PH, [bread()]);
  await scan('111222333'); await sleep(20);
  typeIn($('#cart-items .ci-unit-price'), '3500');
  ok(byId('cart-total').textContent.includes(n(3500)), 'narx yozilganda ham jami darhol');
  await reset(PH, [bread()]);
  await scan('111222333'); await sleep(20);
  typeIn($('#cart-items .ci-qty'), '50');                                  // qoldiq 10 — dorixonada cheklov yo'q
  await sellNow();
  ok(Stub.calls.create.length === 1 && Stub.calls.create[0].items[0].quantity === 50, "qoldiqdan ko'p: dorixonada sotildi (cheklov yo'q)");

  console.log("18) Shtrix-kod boshidagi 0 lar farqi");
  await reset(PH, [drug({ barcode: '12345678905', units: [{ id: 12, name: 'quti', ratio: 30, price: 25000, barcode: '036000291452' }] }), bread()]);
  await scan('012345678905');                                       // Excel 0 ni o'chirgan, skaner 0 bilan
  ok(cart().length === 1 && cart()[0].product_id === 1 && cart()[0].pack_unit_id === 12, "boshida 0 qo'shilgan kod: dori topildi (skanerda quti)");
  await reset(PH, [drug({ barcode: '12345678905', units: [{ id: 12, name: 'quti', ratio: 30, price: 25000, barcode: '036000291452' }] })]);
  await scan('0036000291452');                                      // UPC-A quti kodi, skaner "0" qo'shgan
  ok(cart().length === 1 && cart()[0].pack_unit_id === 12, "quti kodi ham nollarsiz topildi");
  await reset(PH, [bread()]);
  await scan('00111222333');
  ok(cart().length === 1 && cart()[0].product_id === 2, '9 xonali kod oldiga 0 qo\'shilsa ham topildi');

  console.log("19) F3 qidiruv: serverdan topilgan dori bosiladi, qoldiq butun son");
  // Server Decimal ni satr qilib beradi; ma'lumotda ' belgisi bor (avval onclick buzilib, bosish ishlamasdi)
  const srvDrug = (o) => ({
    id: 30, name: 'Лефно 20 мг №30', unit: 'dona', sale_price: '6000.00', wholesale_price: '0.00', stock_quantity: '50.000',
    barcode: '8906002058990', category_name: "Dori-darmon (o'simlik)", mxik_name: "Leflunomid, qo'llash uchun", labels: [], ...(o || {}),
  });
  await reset(PH, [bread()]);
  Stub.listImpl = () => [srvDrug()];
  POS.openSearchModal();
  await POS.qaOnInput('лефно');
  let qaRow = $('#qa-dropdown .qa-item');
  ok(!!qaRow && /\| 50 dona bor/.test(qaRow.textContent), "server natijasida qoldiq '50 dona bor' (50.000 emas)");
  qaRow.click(); await sleep(20);
  ok(byId('qa-prod-name').textContent === 'Лефно 20 мг №30', "ma'lumotida ' bor dori bosilganda tanlandi");
  POS.qaAddToCart(); await sleep(20);
  ok(cart().length === 1 && cart()[0].product_id === 30 && cart()[0].unit_price === 6000, "savatga tushdi, narx 6 000");
  await reset(PH, [bread()]);
  Stub.listImpl = () => [srvDrug({ pharma: { pack_qty: 30 }, units: [
    { id: 301, name: 'blister', ratio: 10, sale_price: null, barcode: null },
    { id: 302, name: 'quti', ratio: 30, sale_price: 170000, barcode: null }] })];
  POS.openSearchModal();
  await POS.qaOnInput('лефно');
  $('#qa-dropdown .qa-item').click(); await sleep(20);
  POS.qaAddToCart(); await sleep(20);
  ok(!!byId('unit-pick-overlay'), "quti/blisterli server dorisi: birlik tanlash oynasi ochildi");
  key('Enter'); await sleep(20);
  ok(cart().length === 1 && cart()[0].pack_unit_id === 302 && cart()[0].unit_price === 170000, '1 quti, 170 000');
  // sinxronlangan (mahalliy) tovar ham satr bo'lib saqlangan bo'lishi mumkin (eski versiya)
  await reset(PH, [{ ...bread(), stock: '53.000', sale_price: '3000.00' }]);
  POS.openSearchModal();
  await POS.qaOnInput('non');
  ok(/\| 53 dona bor/.test($('#qa-dropdown .qa-item').textContent), "mahalliy qidiruvda '53 dona bor'");
  POS.closeSearchModal();
  POS.renderContent();
  ok(/53 dona/.test(byId('pos-content').textContent) && !/53\.000/.test(byId('pos-content').textContent), "kartochkada '53 dona'");
  await scan('111222333');
  ok(cart()[0].unit_price === 3000 && byId('cart-total').textContent.includes(n(3000)), 'narx son: jami 3 000');

  console.log("20) Smena: tepada tugma, yopiq smenada sotuv to'xtaydi, ochilgach sotiladi");
  const shBtn = () => byId('pos-shift-btn');
  const modalOpen = () => !byId('modal-overlay').classList.contains('hidden');
  await reset(PH, [bread()]);
  await Shift.load();                                                   // server: ochiq smena yo'q
  ok(Shift.needsOpen() && shBtn().style.display !== 'none' && /Smena ochish/.test(shBtn().textContent), "smena yopiq: tepada 'Smena ochish'");
  await scan('111222333');
  await sellNow();
  ok(Stub.calls.create.length === 0 && modalOpen() && byId('modal-title').textContent === 'Smena ochish' && cart().length === 1,
    "yopiq smenada sotuv to'xtadi, ochish oynasi chiqdi, savat saqlandi");
  byId('sh-opening-cash').value = '50000';
  await Shift.submitOpen(); await sleep(20);
  ok(Stub.calls.shiftOpen.length === 1 && Stub.calls.shiftOpen[0].opening_cash === 50000 && Shift.isOpen() && !modalOpen(), "smena ochildi (50 000)");
  ok(shBtn().classList.contains('is-open') && /Smenani yopish/.test(shBtn().textContent), "tepada 'Smenani yopish'");
  await sellNow();
  ok(Stub.calls.create.length === 1, 'smena ochilgach sotildi');

  await reset(PH, [bread()]);
  await Shift.load();
  Stub.shift = { id: 9, status: 'open', opened_at: '2026-10-27T03:00:00', opening_cash: '0', expected_cash: '0', balances: {}, handover_wallets: [] };
  await scan('111222333');
  await sellNow();
  ok(Stub.calls.create.length === 1 && byId('modal-title').textContent !== 'Smena ochish' && Shift.isOpen(),
    "boshqa joyda (web) ochilgan smena: qayta so'raldi, sotildi");

  await reset(PH, [bread()]);
  Stub.shiftErr = Object.assign(new Error('Server javob bermadi'), { network: true });
  await Shift.load();
  ok(!Shift.needsOpen() && shBtn().style.display === 'none', "holat noma'lum (oflayn): tugma yashirin");
  await scan('111222333');
  await sellNow();
  ok(Stub.calls.create.length === 1, "oflayn: sotuv to'xtamadi");

  await reset(PH, [bread()]);
  Stub.shift = { id: 7, status: 'open', opened_at: '2026-10-27T03:00:00', opening_cash: '100000.00', expected_cash: '150000.00',
    balances: { cash: { UZS: '50000.00' }, card: { UZS: '20000.00' } }, handover_wallets: [{ id: 3, name: 'Asosiy kassa', type: 'cash', balance: 0 }] };
  await Shift.load();
  shBtn().click(); await sleep(30);
  const shBody = byId('modal-body').textContent;
  ok(byId('modal-title').textContent === 'Smenani yopish' && shBody.includes(n(150000)) && shBody.includes(n(50000)) && /Karta sotuv/.test(shBody),
    "yopish oynasi: kassada 150 000 bo'lishi kerak, naqd va karta sotuv");
  await Shift.submitClose();
  ok(Stub.calls.shiftClose.length === 0 && /haqiqiy naqd/.test(byId('sh-close-err').textContent), "haqiqiy naqdsiz yopilmaydi");
  const shCash = byId('sh-closing-cash');
  shCash.value = '140000'; shCash.dispatchEvent(new Event('input', { bubbles: true }));
  ok(/Kamomad/.test(byId('sh-diff').textContent) && byId('sh-diff').textContent.includes(n(-10000)), 'kamomad -10 000 darhol');
  byId('sh-wallet').value = '3';
  Stub.closeDiff = -10000;
  let loggedOut = 0;
  App.logoutNow = () => { loggedOut++; };                 // stubs.js dagi App; haqiqiy chiqish app.js da
  await Shift.submitClose(); await sleep(20);
  ok(loggedOut === 1, "smena yopilgach kirish sahifasiga chiqildi");
  delete App.logoutNow;
  ok(Stub.calls.shiftClose.length === 1 && Stub.calls.shiftClose[0].closing_cash === 140000 && Stub.calls.shiftClose[0].wallet_id === 3
    && !Shift.isOpen() && !modalOpen(), "yopildi: 140 000, naqd kassaga topshirildi");
  ok(/Kamomad/.test(lastToast()) && /Smena ochish/.test(shBtn().textContent), "xabarda kamomad, tepada 'Smena ochish'");
  Shift.reset();

  console.log("21) Sevimli tovarlar: to'rtburchak kartochka, dori stikeri, narx");
  const favSyrup = { id: 31, name: 'Nurofen sirop 100 ml', unit: 'dona', sale_price: 39000, stock: 5, labels: [] };
  const favCaps = { id: 32, name: 'Omeprazol 20 mg', unit: 'dona', sale_price: 15000, stock: 5, labels: [], pharma: { dosage_form: 'capsule' } };
  await reset(PH, [drug(), bread(), favSyrup, favCaps], { favorites_full: [drug(), bread(), favSyrup, favCaps] });
  POS.renderContent();
  const favCards = [...document.querySelectorAll('#pos-fav-bar .soft-fav-card')];
  ok(favCards.length === 4 && favCards.every(c => c.querySelector('.sfc-img svg') && c.querySelector('.sfc-name') && c.querySelector('.sfc-price')),
    "4 ta kartochka: stiker, nomi, narxi");
  ok(favCards[0].querySelector('.sfc-price').textContent === `${n(25000)} so'm / quti` && favCards[1].querySelector('.sfc-price').textContent === `${n(3000)} so'm`,
    "dori: quti narxi, oddiy tovar: o'z narxi");
  ok(favCards[2].querySelector('.sfc-liq') && favCards[3].querySelector('.sfc-cap') && favCards[1].querySelector('.sfc-box'),
    "stiker shaklga mos: sirop (nomidan), kapsula (dori shakli), boshqasi quti");
  const favCss = getComputedStyle(document.getElementById('pos-fav-bar'));
  ok(favCss.gridAutoRows === '46px' && favCss.maxHeight === '202px' && favCards[0].getBoundingClientRect().height === 46,
    'ixcham kartochka 46px, 4 qatorgacha ko\'rinadi');
  favCards[1].click(); await sleep(20);
  ok(cart().length === 1 && cart()[0].product_id === 2, 'kartochka bosilsa savatga tushdi');

  console.log("22) Kassada xabar savat oynasi pastida (jami summa ochiq qoladi)");
  const posPg = byId('page-pos'); posPg.classList.add('active');
  const cartBox = document.createElement('div'); cartBox.className = 'soft-cart-card';
  cartBox.style.cssText = 'position:fixed; left:100px; top:80px; width:600px; height:400px'; posPg.appendChild(cartBox);
  const tc = byId('toast-container');
  Toast.success('sinov');
  ok(tc.classList.contains('at-cart') && tc.style.left === '400px' && tc.style.bottom === `${innerHeight - 480 + 14}px`,
    "xabar savat oynasining pastida, o'rtada");
  Modal.show('Oyna', 'x', []); Toast.info('oyna ochiq');
  ok(!tc.classList.contains('at-cart') && tc.style.left === '', 'oyna ochiq: xabar odatdagi joyida (oyna tugmalarini yopmaydi)');
  Modal.close(); cartBox.remove(); posPg.classList.remove('active');
  Toast.info('boshqa sahifa');
  ok(!tc.classList.contains('at-cart'), 'kassadan tashqarida: odatdagi joyida');

  console.log("23) Chek logotipi (Sozlamalar -> Chek shabloni)");
  const rcpt = { receipt_number: 'T-1', date: new Date().toISOString(), cashier: 'A', items: [{ name: 'X', quantity: 1, price: 1000, total: 1000 }],
    total: 1000, paid: 1000, change: 0, payment_type: 'cash' };
  DB.remove('receiptLogo'); DB.remove('receiptTemplates'); DB.remove('receiptBranch');
  ok(!/class="logo"/.test(POS.buildReceiptHtml(rcpt, null, '80mm')), "logo yo'q: chekda rasm yo'q");
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';
  // Eski kassa logotipi (saytda logo yo'q) hali ham chiqadi
  DB.set('receiptTemplate', { header: 'Dorixona' }); DB.set('receiptLogo', png); DB.set('receiptLogoSize', 'l');
  const lh = POS.buildReceiptHtml(rcpt, null, '80mm');
  ok(lh.includes(`<div class="logo"><img src="${png}" alt="" style="height:60px"/></div>`) && lh.indexOf('class="logo"') < lh.indexOf('class="hname"') && /Dorixona/.test(lh),
    'eski kassa logotipi va nomi: chek tepasida, sarlavhadan oldin');
  DB.set('receiptLogo', 'javascript:alert(1)');
  ok(!/class="logo"/.test(POS.buildReceiptHtml(rcpt, null, '80mm')), 'faqat rasm data URL qabul qilinadi');
  DB.remove('receiptLogo'); DB.remove('receiptLogoSize'); DB.remove('receiptTemplate');

  console.log("23b) Saytdagi chek sozlamalari (r58 / r80) kassa chekida");
  const site = { company: "Sayt do'koni", address: 'Toshkent', phone: '+998901112233', inn: '305000111', header: 'Bosh satr matni',
    footer: 'Sayt tagsozi', logo: png, logo_size: 48, show_number: false, show_employee: false, show_date: true, show_status: true,
    show_ordering_number: true, show_unit: true, show_price_per_unit: false, show_total: true, show_total_quantity: true,
    show_payment_type: false, show_cashier: true, show_barcode: true, show_qr: true, show_branch: true, copies: '2' };
  DB.set('receiptTemplates', { r58: { ...site, company: '58 nomi' }, r80: site, nak: {} });
  DB.set('receiptBranch', { id: 3, name: 'Chilonzor', phone: '+998711234567', receipt_templates: {} });
  const r2 = { ...rcpt, items: [{ name: 'Olma', quantity: 3, unit_price: 1000, total: 3000, unit: 'kg' }], total: 3000, paid: 3000, customer_name: 'Ali' };
  const h80 = POS.buildReceiptHtml(r2, null, '80mm');
  ok(/Sayt do'koni|Sayt do&#39;koni/.test(h80) && /Toshkent/.test(h80) && /STIR: 305000111/.test(h80) && /Bosh satr matni/.test(h80) && /Sayt tagsozi/.test(h80),
    'sarlavha: korxona nomi, manzil, STIR, bosh satr, tagso\'z saytdan');
  ok(/Filial: Chilonzor/.test(h80) && /Tel: \+998711234567/.test(h80), 'filial nomi va filial telefoni (filial rekvizitlari ustun)');
  ok(!/Chek:<\/span>/.test(h80) && !/Kassir:<\/span>/.test(h80) && /Holat:/.test(h80), "o'chirilgan: chek raqami, kassir; yoqilgan: holat");
  ok(/1\. Olma/.test(h80) && /3 kg</.test(h80) && !/× 1/.test(h80), "tartib raqami, o'lchov birligi; birlik narxi o'chirilgan");
  ok(/Jami miqdor:/.test(h80) && !/Naqd:/.test(h80), "jami miqdor bor, to'lov turi o'chirilgan");
  ok(/Kassir imzosi:/.test(h80) && /<rect /.test(h80) && (h80.match(/<svg/g) || []).length >= 2, 'imzo satri, shtrix-kod va QR');
  ok(h80.includes('style="height:48px"'), 'logo saytdagi hajmda (48px)');
  ok(/58 nomi/.test(POS.buildReceiptHtml(r2, null, '58mm')), '58mm printerda r58 shabloni');
  DB.set('receiptBranch', { id: 3, name: 'Chilonzor', legal_name: 'Filial MCHJ', receipt_templates: { r80: { footer: 'Filial tagsozi' } } });
  const hb = POS.buildReceiptHtml(r2, null, '80mm');
  ok(/Filial MCHJ/.test(hb) && /Filial tagsozi/.test(hb), "filial shabloni korxona shabloni ustidan");
  let prints = 0;
  const _pe = window.electron;
  window.electron = { print: { receipt: async () => { prints++; return { success: true }; } } };
  DB.set('printerWidth', '80mm');
  POS.printReceipt(r2); await sleep(30);
  window.electron = _pe;
  ok(prints === 2, 'nusxalar soni: 2 ta chek chiqarildi');
  DB.remove('receiptTemplates'); DB.remove('receiptBranch'); DB.remove('printerWidth');

  console.log("24) Kursor ochiq paytida skaner (avto qo'shish) va kiloli tovar miqdorini tahrirlash");
  const kgProd = () => ({ id: 9, name: 'Olma', unit: 'kg', sale_price: 12000, stock: 50, barcode: '4780000000999', sku: 'KG1', labels: [] });
  await reset(OFF, [bread(), kgProd()]);
  posPg.classList.add('active');
  await POS.init();
  await reset(OFF, [bread(), kgProd()]);
  // 24a: F3 qidiruv oynasi (kursor #qa-search-input da) ochiq paytda oddiy va kg tovar skanerlansa miqdor so'ramay savatga qo'shadi
  POS.openSearchModal();
  const qaIn = byId('qa-search-input');
  qaIn.focus(); qaIn.value = '111222333';
  POS.qaOnKey({ key: 'Enter', target: qaIn, preventDefault: () => {} });
  await sleep(40);
  ok(byId('search-modal').style.display === 'none' && byId('qa-details').style.display !== 'flex'
    && cart().length === 1 && cart()[0].product_id === 2 && cart()[0].quantity === 1,
    "F3 qidiruvda barkod + Enter: miqdor so'ramay 1 ta avtomatik qo'shildi");
  POS.openSearchModal();
  qaIn.focus(); qaIn.value = '4780000000999';
  POS.qaOnKey({ key: 'Enter', target: qaIn, preventDefault: () => {} });
  await sleep(40);
  ok(!byId('kg-dialog-overlay') && byId('search-modal').style.display === 'none'
    && cart().length === 2 && cart()[0].product_id === 9 && cart()[0].quantity === 1,
    "F3 qidiruvda kiloli tovar barkodi: miqdor so'ramay 1 kg avtomatik qo'shildi");

  // 24b: Savat miqdor inputida (kursor ochiq) turganda apparat skaneri bilan skanerlash
  const firstQtyInp = $('#cart-items .ci-qty');
  firstQtyInp.focus();
  firstQtyInp.value = '2';
  for (const ch of '111222333') {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true, cancelable: true }));
  }
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  await sleep(40);
  const nonItem = cart().find(i => i.product_id === 2);
  const olmaItem = cart().find(i => i.product_id === 9);
  ok(nonItem && nonItem.quantity === 2 && olmaItem && olmaItem.quantity === 1,
    "miqdor maydonida kursor ochiq paytda skaner: oldingi qiymat buzilmaydi va skanerlangan tovar qo'shildi");

  // 24c: Kiloli tovarda vergul (1,35) va tarozi modali (gramm -> kg) bilan miqdor tahrirlash
  const olmaRowIdx = cart().findIndex(i => i.product_id === 9);
  const olmaQtyEl = document.querySelectorAll('#cart-items .ci-qty')[olmaRowIdx];
  olmaQtyEl.value = '1,35';
  olmaQtyEl.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(20);
  ok(cart()[olmaRowIdx].quantity === 1.35, 'kiloli tovar vergulli miqdor (1,35 kg) qabul qilindi');
  const wBtn = document.querySelectorAll('#cart-items .ci-weight-btn')[0];
  ok(!!wBtn, 'kiloli tovar qatorida miqdor/summa tahrirlash tugmasi bor');
  wBtn.click(); await sleep(20);
  const gramTab = document.querySelector('#cq-unit-tabs .qa-unit-tab[data-unit="gramm"]');
  ok(!!byId('cart-qty-overlay') && !!gramTab, 'kiloli tahrir oynasi va gramm tabi ochildi');
  gramTab.click();
  const cqQty = byId('cq-qty-inp');
  cqQty.value = '750';
  cqQty.dispatchEvent(new Event('input', { bubbles: true }));
  byId('cq-save').click(); await sleep(20);
  ok(!byId('cart-qty-overlay') && cart().length === 2 && cart().find(i => i.product_id === 9)?.quantity === 0.75,
    'kiloli modalda 750 gramm kiritildi -> savatdagi qator 0.75 kg ga yangilandi');

  console.log("25) Sensor monoblok: bo'sh joyda Touch Keyboard chiqmaydi va Enter siz skaner avto qo'shadi");
  const agusha = () => ({ id: 10, name: 'AGUSHA 4', unit: 'dona', sale_price: 11000, stock: 20, barcode: '4600228028861', sku: 'AG4', labels: [] });
  await reset(OFF, [bread(), kgProd(), agusha()]);
  byId('pos-cust-input').focus();
  posPg.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  await sleep(20);
  ok(!byId('scan-cap') && document.activeElement?.tagName !== 'INPUT',
    "bo'sh joyga bosilganda yashirin scan-cap inputiga fokus tushmaydi (Touch Keyboard chiqmaydi)");

  // Kursor yo'q paytda apparat skaneri Enter bilan ham, Enter siz ham ishlaydi
  for (const ch of '111222333') {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true, cancelable: true }));
  }
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  await sleep(30);
  ok(cart().length === 1 && cart()[0].product_id === 2 && cart()[0].quantity === 1,
    "kursorsiz asosiy ekranda skaner + Enter: savatga darhol qo'shildi");

  // Enter siz tez skaner oqimi (165ms dan keyin avto qo'shiladi)
  for (const ch of '4780000000999') {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true, cancelable: true }));
  }
  await sleep(220);
  ok(cart().length === 2 && cart()[0].product_id === 9 && cart()[0].quantity === 1,
    "kursorsiz ekranda Enter siz skaner oqimi: kiloli tovar ham avto savatga qo'shildi");

  // F3 / Qidiruv oynasida Enter siz aniq barkod skanerlanganda (4600228028861) avto savatga tushadi
  POS.openSearchModal();
  const qaIn2 = byId('qa-search-input');
  qaIn2.focus();
  qaIn2.value = '4600228028861';
  await POS.qaOnInput('4600228028861');
  await sleep(210);
  ok(byId('search-modal').style.display === 'none' && cart().some(i => i.product_id === 10 && i.quantity === 1) && document.activeElement?.id !== 'qa-search-input',
    "Tovar qidirishga Enter siz barkod skanerlanganda: oyna yopiladi va savatga avto qo'shiladi");

  console.log("26) Qo'shimcha barkod, variant, server /barcode fallback va bir xil barkodda avto savat");
  const agushaExtra = () => ({
    id: 11, name: 'AGUSHA 4', unit: 'dona', sale_price: 11000, stock: 25,
    barcode: '4607022802886',
    extra_barcodes: ['4600228028861'],
    extra_product_codes: '["PC460022"]',
    labels: [],   // variants endi o'lcham (32-bo'lim): bu yerda faqat qo'shimcha kodlar
  });
  await reset(OFF, [agushaExtra()]);
  await scan('4600228028861');
  await scan('4607022802886');
  await scan('PC460022');
  ok(byId('search-modal').style.display === 'none' && cart().length === 1 && cart()[0].product_id === 11 && cart()[0].quantity === 3,
    "extra_barcodes, asosiy barkod va JSON extra_product_codes: qidiruv oynasisiz avto savatga qo'shildi");

  // Keshda yo'q tovar: server list faqat bitta extra_barcodes/raqamli barkod qaytarsa ham qidiruv oynasi ochilmaydi
  await reset(OFF, [bread()]);
  Stub.listImpl = () => [{ id: 11, name: 'AGUSHA 4', unit: 'dona', sale_price: 11000, stock_quantity: '25.000', barcode: '4607022802886', extra_barcodes: ['4600228028861'] }];
  await scan('4600228028861');
  ok(byId('search-modal').style.display === 'none' && cart().some(i => i.product_id === 11 && i.quantity === 1),
    "API fallback (extra_barcodes bilan kelgan tovar): qidiruv oynasi chiqmay avto savatga qo'shildi");

  // Server /products/barcode/{code} orqali topilganda avto savatga tushadi
  await reset(OFF, []);
  Stub.barcodeImpl = (bc) => (bc === '4600228028869' ? { id: 12, name: 'AGUSHA BARCODE', unit: 'dona', sale_price: 11000, stock_quantity: '10.000', barcode: '4607022802899' } : null);
  await scan('4600228028869');
  ok(byId('search-modal').style.display === 'none' && cart().some(i => i.product_id === 12 && i.quantity === 1),
    "/products/barcode endpointi orqali topilgan tovar darhol savatga qo'shildi");

  // Bir xil barkodli 2 tovar bo'lsa ham Tovar qidirish oynasida avto savatga qo'shiladi + do'kon 0 farqi
  await reset(OFF, [
    { id: 13, name: 'AGUSHA A', unit: 'dona', sale_price: 11000, stock: 5, barcode: '4601112223334', labels: [] },
    { id: 14, name: 'AGUSHA B', unit: 'dona', sale_price: 11000, stock: 5, barcode: '4601112223334', labels: [] },
    { id: 15, name: 'AGUSHA ZERO', unit: 'dona', sale_price: 11000, stock: 5, barcode: '460702280288', labels: [] },
  ]);
  await scan('0460702280288');
  ok(cart().some(i => i.product_id === 15 && i.quantity === 1), "do'kon rejimida boshidagi 0 farqi bilan ham avto qo'shildi");
  POS.openSearchModal();
  const qaIn3 = byId('qa-search-input');
  qaIn3.focus(); qaIn3.value = '4601112223334';
  await POS.qaOnInput('4601112223334');
  await sleep(210);
  ok(byId('search-modal').style.display === 'none' && cart().some(i => i.barcode === '4601112223334'),
    "bir xil barkodli tovarlarda ham qidiruv oynasidan avto savatga qo'shiladi");

  // Qidiruv oynasi ochiq paytda keshda yo'q tovar extra_barcodes bilan serverdan qaytsa ham avto qo'shiladi
  await reset(OFF, []);
  Stub.listImpl = () => [agushaExtra()];
  POS.openSearchModal();
  const qaIn4 = byId('qa-search-input');
  qaIn4.focus(); qaIn4.value = '4600228028861';
  await POS.qaOnInput('4600228028861');
  await sleep(170);
  ok(byId('search-modal').style.display === 'none' && cart().some(i => i.product_id === 11 && i.quantity === 1),
    "qidiruv oynasida serverdan extra_barcodes bilan topilgan tovar ham avto savatga qo'shildi");

  console.log("27) Onlayn sotuvda mijoz soati yuborilmaydi (vaqt cheklovi chiqmaydi); oflaynda saqlanadi");
  await reset(OFF, [bread()]);
  await scan('111222333');
  await sellNow();
  ok(Stub.calls.create.length === 1 && Stub.calls.create[0].created_at === undefined && Stub.calls.create[0].date === undefined,
    "onlayn sotuvda created_at/date yuborilmaydi -> 'Sotuv vaqti ruxsat etilgan oraliqdan tashqarida' xatosi chiqmaydi");
  await reset(OFF, [bread()]);
  await scan('111222333');
  Stub.createImpl = () => { const err = new Error('Tarmoq xatosi'); err.network = true; throw err; };
  await sellNow();
  ok(Stub.calls.offlineCreate.length === 1 && !!Stub.calls.offlineCreate[0].body.created_at,
    "tarmoq xatosida oflayn navbatga mahalliy created_at saqlanadi");

  console.log("28) Tarozidek tezkor PLU: pastki panel, sensor klaviatura, gramm/so'm, barkod & F3 & apm-plu");
  const wProds = () => [
    { id: 301, name: 'Shakar', unit: 'kg', sale_price: 15000, stock: 80, plu_code: 25, barcode: '999900025', sku: 'S-SH', labels: [] },
    { id: 302, name: 'Banan', unit: 'kg', sale_price: 22000, stock: 30, plu_code: 2, barcode: '4780000222', sku: 'S-BN', labels: [] },
    { id: 303, name: 'Yog', unit: 'litr', sale_price: 18000, stock: 25, plu_code: 108, barcode: '4780000108', sku: 'S-YG', labels: [] },
    { id: 304, name: 'Kartoshka', unit: 'kg', sale_price: 6000, stock: 120, plu_code: null, barcode: '4780000304', sku: 'S-KT', labels: [] },
  ];
  await reset(OFF, wProds());
  ok(byId('sec-tab-plu')?.style.display !== 'none' && byId('pos-plu-bar')?.style.display === 'grid' && byId('sec-plu-cnt')?.textContent === '4',
    "sevimlilar bo'sh bo'lganda Tarozili (PLU) bo'limi avto ochiladi va 4 ta tovarni ko'rsatadi");
  const pluBadges = [...document.querySelectorAll('#pos-plu-bar .spc-plu-num')].map(el => el.textContent.trim());
  ok(pluBadges[0] === '2' && pluBadges[1] === '25' && pluBadges[2] === '108',
    'pastki PLU kartochkalari PLU raqami bo\'yicha tartiblangan (#2, #25, #108)');

  // Yashirish / Ko'rsatish tugmasi: panel yig'iladi, tanlov saqlanadi, bo'lim bosilsa ochiladi
  byId('sec-collapse-btn').click();
  ok(byId('pos-plu-bar').style.display === 'none' && byId('pos-fav-bar').style.display === 'none' &&
     byId('sec-collapse-lbl').textContent === "Ko'rsatish" && DB.get('pos_bottom_collapsed') === true,
    "Yashirish tugmasi tarozili panelni yig'adi va tanlovni eslab qoladi");
  byId('sec-collapse-btn').click();
  ok(byId('pos-plu-bar').style.display === 'grid' && byId('sec-collapse-lbl').textContent === 'Yashirish',
    "Ko'rsatish tugmasi panelni qayta ochadi");
  byId('sec-collapse-btn').click(); POS.setBottomTab('plu');
  ok(byId('pos-plu-bar').style.display === 'grid' && DB.get('pos_bottom_collapsed') === false,
    "yig'ilgan panelda Tarozili bo'limi bosilsa panel ochiladi");

  // Kartochkani bosganda to'g'ridan-to'g'ri 2. Vazn bosqichida ochiladi va <input> fokuslanmaydi
  document.querySelector('#pos-plu-bar .soft-plu-card').click();
  await sleep(30);
  ok(!!byId('plu-overlay') && byId('plu-step-wt')?.classList.contains('active') && document.activeElement?.tagName !== 'INPUT',
    'PLU kartochkasi to\'g\'ridan-to\'g\'ri vazn bosqichini ochadi (sensor klaviatura chiqmaydi)');
  byId('plu-close-x').click();

  // Tarozidek PLU raqam + gramm + so'm hisob-kitobi
  POS.openPluModal();
  await sleep(20);
  const padKey = (k) => document.querySelector(`#plu-pad-grid [data-k="${k}"]`).click();
  padKey('2'); padKey('5');
  ok(byId('plu-screen').textContent.includes('Shakar') && byId('plu-screen').textContent.includes('#25'),
    'PLU raqami 25 kiritilganda Shakar topildi');
  byId('plu-ok-btn').click();
  ok(byId('plu-step-wt').classList.contains('active'), 'OK bosilganda 2. Vazn bosqichiga o\'tdi');
  document.querySelector('#plu-unit-tabs [data-mode="1"]').click(); // gramm
  padKey('5'); padKey('0'); padKey('0');
  byId('plu-ok-btn').click();
  await sleep(30);
  ok(!byId('plu-overlay') && cart().length === 1 && cart()[0].product_id === 301 && cart()[0].quantity === 0.5,
    'PLU #25 da 500 gramm -> savatga 0.5 kg qo\'shildi');

  // So'm rejimi: 30 000 so'm -> 2 kg
  POS.openPluModal('25');
  await sleep(20);
  document.querySelector('#plu-unit-tabs [data-mode="2"]').click(); // so'm
  ['3','0','0','0','0'].forEach(padKey);
  byId('plu-ok-btn').click();
  await sleep(30);
  ok(cart()[0].product_id === 301 && cart()[0].quantity === 2.5,
    'so\'m rejimida 30 000 so\'m -> +2 kg qo\'shildi (jami 2.5 kg)');

  // Tarozi barkodi (21 + 00025 + 01500 + check) PLU orqali mahsulot topadi (barkod/SKU mos kelmasa ham)
  await reset(OFF, wProds());
  await scan('2100025015000');
  ok(cart().length === 1 && cart()[0].product_id === 301 && Math.abs(cart()[0].quantity - 1.5) < 0.001,
    'tarozi barkodi (2100025015000) plu_code=25 orqali Shakarni topib 1.5 kg qo\'shdi');

  // F3 qidiruvda aniq PLU birinchi chiqadi va PLU nishoni ko'rinadi
  POS.openSearchModal();
  byId('qa-search-input').value = '25';
  await POS.qaOnInput('25');
  const firstQa = document.querySelector('#qa-dropdown .qa-item');
  ok(!!firstQa && firstQa.textContent.includes('Shakar') && firstQa.textContent.includes('PLU #25'),
    'F3 qidiruvda "25" terilganda PLU #25 Shakar birinchi chiqadi');
  POS.closeSearchModal();

  // Yangi mahsulot oynasida plu_code saqlash va tekshirish
  POS.openAddProductModal('');
  await sleep(40);
  byId('apm-name').value = 'Olma Red';
  byId('apm-price').value = '14000';
  byId('apm-unit').value = 'kg';
  byId('apm-plu').value = '42';
  await document.querySelector('#modal-actions .btn-primary').click();
  await sleep(60);
  ok(Stub.calls.productCreate.length === 1 && Stub.calls.productCreate[0].plu_code === 42,
    'yangi mahsulot qo\'shishda plu_code=42 serverga yuborildi');

  // 0 qoldiqli va plu_code=null bo'lgan kg tovar (SKU="00005", ALANGA GRUCH) ham PLU sifatida ishlaydi
  const zeroSkuWeightProds = () => [
    ...wProds(),
    { id: 305, name: 'ALANGA GRUCH', price: 18000, stock: 0, unit: 'kg', barcode: '88510656', sku: '00005', plu_code: null },
  ];
  await reset(OFF, zeroSkuWeightProds());
  ok(byId('sec-plu-cnt')?.textContent === '5' &&
     [...document.querySelectorAll('#pos-plu-bar .spc-plu-num')].some(el => el.textContent.trim() === '5'),
    '0 qoldiqli kg tovar (plu_code=null, sku="00005") Tarozili (PLU) ro\'yxatida #5 bo\'lib chiqadi');

  POS.openPluModal();
  await sleep(20);
  const padK = (k) => document.querySelector(`#plu-pad-grid [data-k="${k}"]`).click();
  padK('5');
  ok(byId('plu-screen').textContent.includes('ALANGA GRUCH') && byId('plu-screen').textContent.includes('#5'),
    'PLU "5" terilganda sku="00005" bo\'yicha ALANGA GRUCH topildi');
  padK('clear');
  ['0','0','0','0','5'].forEach(padK);
  ok(byId('plu-screen').textContent.includes('ALANGA GRUCH'),
    'PLU "00005" terilganda ham yetakchi nollarsiz #5 ALANGA GRUCH topildi');
  byId('plu-close-x').click();

  await scan('2100005012000');
  ok(cart().length === 1 && cart()[0].product_id === 305 && Math.abs(cart()[0].quantity - 1.2) < 0.001,
    'tarozi barkodi (2100005012000) sku="00005" orqali 0 qoldiqli ALANGA GRUCHni 1.2 kg qo\'shdi');

  POS.openSearchModal();
  byId('qa-search-input').value = '5';
  await POS.qaOnInput('5');
  const qaAlanga = document.querySelector('#qa-dropdown .qa-item');
  ok(!!qaAlanga && qaAlanga.textContent.includes('ALANGA GRUCH') && qaAlanga.textContent.includes('PLU #5'),
    'F3 qidiruvda "5" terilganda sku="00005" bo\'lgan ALANGA GRUCH PLU #5 bo\'lib birinchi chiqadi');
  POS.closeSearchModal();

  // ── 29) Do'kon: qutili mahsulotni quti / ichki quti / dona narxiga o'zgartirib sotish ──
  console.log('29) Do\'kon: qutili mahsulot (quti / ichki quti / dona)');
  await reset(OFF, [{
    id: 399, name: 'Snickers Super Box', barcode: '4607000399001', sku: 'SNK-399',
    unit: 'dona', sale_price: 2000, wholesale_price: 1800, stock: 100,
    attributes: [{
      key: 'pack_config',
      sale_price: 100000,
      cost_price: 80000,
      big_qty: '5',
      mid_qty: '10',
      pack_ratio: 50,
      units: [
        { id: 'ichki_quti', name: 'ichki quti', ratio: 10, sale_price: 20000, price: 20000 },
        { id: 'quti', name: 'quti', ratio: 50, sale_price: 100000, price: 100000 },
      ],
    }],
  }]);
  POS.custSelect(7);
  await scan('4607000399001');
  ok(cart().length === 1 && cart()[0].pack_unit_id === 'quti' && cart()[0].unit_price === 100000,
    'qutili mahsulot skanerlanganda 1 quti (100 000) bo\'lib tushdi');
  const boxSel = document.querySelector('#cart-items select.ph-unit-sel');
  ok(!!boxSel && boxSel.options.length === 3, 'savat qatorida quti / ichki quti / dona tanlagichi chiqdi');
  POS.switchUnit(0, 'ichki_quti');
  ok(cart()[0].pack_unit_id === 'ichki_quti' && cart()[0].unit_price === 20000 && cart()[0].quantity === 1,
    'ichki quti tanlanganda narx 20 000 ga o\'zgardi');
  POS.switchUnit(0, '');
  ok(!cart()[0].pack_unit_id && cart()[0].unit_price === 2000 && cart()[0].quantity === 1,
    'dona tanlanganda narx 2 000 ga o\'zgardi');
  POS.switchUnit(0, 'ichki_quti');
  POS.setItemQty(0, 2);
  byId('mix-cash').value = '40000';
  Stub.calls.create = [];
  await POS.sell();
  const boxSale = Stub.calls.create[0];
  ok(!!boxSale && boxSale.items[0].quantity === 20 && boxSale.items[0].unit_price === 2000 && !boxSale.items[0].unit_id,
    '2 ichki quti sotilganda serverga 20 dona × 2 000 = 40 000 (unit_id siz) yuborildi');

  posPg.classList.remove('active');

  console.log("30) Savatda tovar nomi oldida yumaloq rasm (rasm yo'q bo'lsa bosh harflar)");
  const thumbCalls = [];
  window.electron = { img: { thumb: async (u) => { thumbCalls.push(u); return 'data:image/png;base64,iVBORw0KGgo='; } } };
  await reset(OFF, [
    { id: 41, name: 'Hayot emulsiya eco', unit: 'dona', sale_price: 210000, stock: 5, labels: [], image_url: '/static/uploads/products/a.jpg' },
    { id: 42, name: 'Bosch ventilyator', unit: 'dona', sale_price: 180000, stock: 5, labels: [] },
  ]);
  POS.addToCart(42); await sleep(20);
  let avas = [...document.querySelectorAll('#cart-items .ci-ava')];
  ok(avas.length === 1 && avas[0].textContent.trim() === 'BV' && !avas[0].querySelector('img') && avas[0].style.background !== '',
    "rasmsiz tovar: rangli doirada bosh harflar (BV)");
  POS.addToCart(41); await sleep(40);
  avas = [...document.querySelectorAll('#cart-items .ci-ava')];
  const withImg = avas.find(a => a.querySelector('img'));
  ok(thumbCalls[0] === 'https://savdo.e-code.uz/static/uploads/products/a.jpg' && withImg
     && withImg.querySelector('img').src.startsWith('data:image/png') && withImg.classList.contains('has-img'),
    "rasmli tovar: to'liq manzil asosiy jarayondan so'raldi, doirada rasm ko'rindi");
  const r1 = withImg.getBoundingClientRect();
  ok(Math.round(r1.width) === 38 && Math.round(r1.height) === 38 && getComputedStyle(withImg).borderRadius === '50%',
    'doira 38x38, to\'liq yumaloq');
  POS.renderCart(); await sleep(20);
  ok(thumbCalls.length === 1 && document.querySelectorAll('#cart-items .ci-ava img').length === 1,
    "qayta chizilganda rasm keshdan (qayta so'ralmaydi)");
  delete window.electron;

  console.log("31) Sozlamalar -> Narx turi: chakana / ulgurji");
  await reset(OFF, [
    { id: 51, name: 'Sement M400', unit: 'qop', sale_price: 55000, wholesale_price: 50000, stock: 40, labels: [] },
    { id: 52, name: 'Ulgurjisiz tovar', unit: 'dona', sale_price: 7000, wholesale_price: 0, stock: 40, labels: [] },
  ]);
  POS.setPriceMode('wholesale');
  POS.addToCart(51); POS.addToCart(52); await sleep(20);
  ok(cart().find(i => i.product_id === 51)?.unit_price === 50000 && cart().find(i => i.product_id === 52)?.unit_price === 7000,
    "ulgurji: ulgurji narx (50 000), ulgurji narxi yo'q tovar chakanada (7 000)");
  ok(DB.get('priceMode') === 'wholesale', 'tanlov saqlandi');
  byId('mix-cash').value = '57000';
  Stub.calls.create = [];
  await sellNow();
  ok(Stub.calls.create[0]?.price_mode === 'wholesale' && Stub.calls.create[0]?.items.find(i => i.product_id === 51)?.unit_price === 50000,
    "sotuv serverga price_mode=wholesale bilan yuborildi");
  POS.addToCart(51); await sleep(20);
  POS.setPriceMode('retail'); await sleep(20);
  ok(cart()[0]?.unit_price === 55000 && DB.get('priceMode') === 'retail', "chakanaga qaytganda savatdagi narx 55 000");
  POS.clearCart();

  console.log("32) O'lchamli tovar: asosiy shtrix-kod -> o'lcham tanlash, o'lcham kodi -> darhol");
  const lin = () => ({ id: 61, name: 'Linoleum 4.0', unit: 'm', sale_price: 95000, wholesale_price: 0, stock: 83, barcode: '2009900000001', labels: [],
    variants: [
      { id: 601, name: '2,5 m', sale_price: 95000, wholesale_price: null, stock: 40, barcode: '2009900010001', sku: 'L-1' },
      { id: 602, name: '3 m', sale_price: 115000, wholesale_price: null, stock: 25, barcode: '2009900010002', sku: 'L-2' },
      { id: 603, name: '3,5 m', sale_price: 135000, wholesale_price: null, stock: 18, barcode: '2009900010003', sku: 'L-3' },
    ] });
  await reset(OFF, [lin()]);
  await POS.handleScan('2009900000001'); await sleep(30);
  ok(!!byId('variant-pick-overlay') && document.querySelectorAll('#variant-pick-overlay .vp-opt').length === 3 && cart().length === 0,
    "asosiy shtrix-kod: o'lcham tanlash oynasi (3 ta), savatga hali tushmadi");
  window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true })); await sleep(150);
  ok(!byId('variant-pick-overlay') && cart().length === 1 && cart()[0].variant_id === 602 && cart()[0].unit_price === 115000
     && cart()[0].name === 'Linoleum 4.0 · 3 m', "\"2\" bosildi: 3 m o'z narxida (115 000) savatga");
  await POS.handleScan('2009900010003'); await sleep(30);
  ok(!byId('variant-pick-overlay') && cart().length === 2 && cart()[0].variant_id === 603, "o'lchamning o'z kodi: oynasiz darhol (3,5 m)");
  byId('mix-cash').value = '250000';
  Stub.calls.create = [];
  await sellNow();
  const vs = Stub.calls.create[0]?.items || [];
  ok(vs.some(i => i.variant_id === 602 && i.unit_price === 115000) && vs.some(i => i.variant_id === 603 && i.unit_price === 135000),
    "sotuvda har qatorda variant_id va o'lcham narxi");
  // ikki o'lchamda bir xil kod -> oyna
  const dup = lin(); dup.variants[1].barcode = dup.variants[0].barcode;
  await reset(OFF, [dup]);
  await POS.handleScan('2009900010001'); await sleep(30);
  ok(!!byId('variant-pick-overlay') && cart().length === 0, "bir xil kodli o'lchamlar: tanlash oynasi");
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(80);
  ok(!byId('variant-pick-overlay'), 'Esc: oyna yopildi');
  // Chekdagi "Oldingi qarz": kassadagi mijoz qarzi eskirgan (0) bo'lsa ham serverdagi sotuv oldi qarzi chiqadi
  await reset(OFF, [bread()]);
  Stub.createImpl = () => ({ id: 301, receipt_number: 'S-301', before_debt_balances: { UZS: 1432470 } });
  DB.set('receiptTemplates', { r58: { show_before_debt: true }, r80: { show_before_debt: true }, nak: {} });
  await scan('111222333');
  byId('mix-cash').value = '';
  await sellNow();
  [...document.querySelectorAll('button')].find(x => /Ha, qarzga sotish/.test(x.textContent))?.click(); await sleep(150);
  let rcHtml = '';
  const _prevEl = window.electron;
  window.electron = { print: { receipt: async (h) => { rcHtml = h; return { success: true }; } } };
  [...document.querySelectorAll('#modal-actions button')].find(x => /Chop/.test(x.textContent))?.click(); await sleep(100);
  window.electron = _prevEl;
  ok(Stub.calls.create.length === 1 && /Oldingi qarz/.test(rcHtml) && /1[\s,.\u00a0]?432[\s,.\u00a0]?470/.test(rcHtml),
    "chekda oldingi qarz serverdan: 1 432 470 (kassadagi eskirgan qiymat emas)");
  DB.remove('receiptTemplates');
  // Doimiy mijoz: sotuv uchun boshqa mijozga almashtirilsa, sotuvdan keyin yana doimiy mijozga qaytadi
  await reset(OFF, [bread()], { defaultCustomerId: '7', defaultCustomer: { id: 7, name: 'Doimiy' }, activeCustId: '7',
    _customers: [{ id: 7, name: 'Doimiy' }, { id: 8, name: 'Boshqa mijoz' }] });
  POS.custSelect(8); await sleep(20);
  const custBefore = byId('pos-cust-input').value;
  await scan('111222333');
  await sellNow();
  await scan('111222333');            // keyingi xaridor darhol skanerlaydi
  await sleep(200);
  ok(custBefore === 'Boshqa mijoz' && Stub.calls.create.length === 1 && Stub.calls.create[0].customer_id == 8
    && byId('pos-cust-input').value === 'Doimiy' && String(Stub.store.activeCustId) === '7',
    'doimiy mijoz: sotuvdan keyin almashtirilgan mijozda qolmay doimiy mijozga qaytdi');
  POS.clearCart(); await POS.loadFromDB(); await sleep(150);
  ok(byId('pos-cust-input').value === 'Doimiy', "doimiy mijoz: kassa qayta ochilganda ham doimiy mijoz");
  // F3 qidiruv oynasidan tanlanganda ham son oynasi emas, o'lcham tanlash oynasi ochiladi
  await reset(OFF, [lin()]);
  POS.openSearchModal(); await sleep(20);
  POS.qaSelect(61); await sleep(30);
  ok(!!byId('variant-pick-overlay') && document.querySelectorAll('#variant-pick-overlay .vp-opt').length === 3
     && byId('search-modal').style.display === 'none' && cart().length === 0,
    "qidiruvdan tanlash: o'lcham tanlash oynasi (son oynasi ochilmadi)");
  window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true })); await sleep(150);
  ok(!byId('variant-pick-overlay') && cart().length === 1 && cart()[0].variant_id === 603 && cart()[0].unit_price === 135000,
    "\"3\" bosildi: 3,5 m o'z narxida savatga");

  console.log("27) Mijoz qidiruvi: bosh harf bo'yicha, ro'yxat Savat ustida ko'rinadi");
  const cm = (name, q, phone) => POS.custMatchRank({ name, phone }, q);
  ok(cm('Qodir Aliyev', 'q') === 0 && cm('Aliyev Qodir', 'q') === 1 && cm('Baqoyev', 'q') === -1 && cm('Shoqosim', 'qo') === -1,
    "1-2 harf: faqat ism yoki so'z boshidan (ichidagi harf hisobga olinmaydi)");
  ok(cm('Baqoyev', 'qoy') === 2 && cm("O\u02BBktam", "o'k") === 0 && cm('Ali', '+998 90', '+998901234567') === 2 && cm('Ali', '90', null) === -1,
    "3+ harf ism ichidan, o' belgilari bir xil, telefon raqami bo'yicha");
  // Haqiqiy index.html dagi kassa joylashuvi + main.css: ochilgan ro'yxat ustini Savat yopmasin
  const idx = await (await fetch('../../src/renderer/index.html')).text();
  const body = idx.slice(idx.indexOf('<div class="pos-body soft-layout">'), idx.indexOf('<!-- /soft-left -->'));
  const fr = document.createElement('iframe');
  fr.style.cssText = 'position:fixed;left:0;top:0;width:1400px;height:900px;border:0;background:#fff';
  fr.srcdoc = `<base href="${location.href}"><link rel="stylesheet" href="../../src/renderer/css/main.css"><div id="page-pos" class="page active" style="height:900px;display:flex;flex-direction:column">${body}</div></div>`;
  document.body.appendChild(fr);
  await new Promise(r => { fr.onload = r; setTimeout(r, 1500); }); await sleep(100);
  const fd = fr.contentDocument, dropEl = fd.getElementById('pos-cust-drop');
  dropEl.innerHTML = '<div class="cd-item">A</div>'.repeat(6);
  dropEl.style.display = 'block';
  const dr = dropEl.getBoundingClientRect();
  // skrinshotdagi holat: Savat jadvali sarlavhasi (NOMI, MIQDOR) ro'yxat ustiga chiqib qolgan edi
  const th = fd.querySelector('.scc-table thead th').getBoundingClientRect();
  const atDrop = fd.elementFromPoint(dr.left + 20, th.top + th.height / 2);
  ok(dr.top < th.top && dr.bottom > th.bottom && dropEl.contains(atDrop), "mijozlar ro'yxati ustida boshqa element yo'q (Savat ostida qolmaydi)");
  fr.remove();

  console.log("29) Qarz toifasi: mijoz ro'yxatida va tanlangan mijozda rangli belgi");
  await reset(OFF, [bread()], { _customers: [
    { id: 21, name: 'Qizil mijoz', debt_balance: 500000, debt_risk: 'red', debt_days: 45 },
    { id: 22, name: 'Sariq mijoz', debt_balance: 90000, debt_risk: 'yellow', debt_days: 12 },
    { id: 23, name: 'Toifasiz', debt_balance: 0, debt_risk: null }] });
  POS.custOnInput('mijoz'); await sleep(20);
  const riskChips = [...byId('pos-cust-drop').querySelectorAll('.cd-risk')].map(x => x.textContent);
  ok(riskChips.length === 2 && /Qizil/.test(riskChips[0]) && /45 kun/.test(riskChips[0]) && /Sariq/.test(riskChips[1]),
    "ro'yxatda: Qizil · 45 kun, Sariq · 12 kun; qarzsiz mijozda belgi yo'q");
  POS.custSelect(21); await sleep(20);
  ok(/Qizil/.test(byId('customer-debt-info').textContent), "tanlangan qizil mijoz: yuqorida Qizil belgisi");
  POS.custSelect(23); await sleep(20);
  ok(!byId('customer-debt-info').querySelector('.cd-risk'), "toifasiz mijozda belgi chiqmaydi");

  console.log(`\n${pass} ta o'tdi, ${fail} ta xato`);
  console.log(`__DONE__ ${pass} ${fail}`);
})().catch(e => { console.log('SINOV XATOSI: ' + (e && (e.stack || e.message) || e)); console.log('__DONE__ 0 1'); });
