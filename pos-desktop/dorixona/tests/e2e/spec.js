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
  byId('rqty-0').value = '30';
  await Returns.doReturn(); await sleep(60);
  ok(Stub.calls.returnItems[0]?.items?.[0]?.sale_item_id === 55 && Stub.calls.returnItems[0].items[0].quantity === 30, 'POST /sales/31/return-items: sale_item_id, miqdor donada');
  ok(!!byId('rexp-0') && byId('rqty-0').value === '30', "server seriya so'radi — muddat maydoni chiqdi, miqdor saqlandi");
  byId('rexp-0').value = isoIn(200); byId('rlot-0').value = 'LOT-9';
  await Returns.doReturn(); await sleep(60);
  const ri = Stub.calls.returnItems[1]?.items?.[0] || {};
  ok(ri.lot_number === 'LOT-9' && ri.expiry_date === isoIn(200), 'qayta yuborildi seriya va muddat bilan');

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
  ok(cart()[0].unit_price === 1000, "ulgurji rejim saqlangan bo'lsa ham narx chakanaga qaytadi");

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
  DB.remove('receiptLogo');
  ok(!/class="logo"/.test(POS.buildReceiptHtml(rcpt, { header: 'Dorixona' }, '80mm')), "logo yo'q: chekda rasm yo'q");
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';
  DB.set('receiptLogo', png); DB.set('receiptLogoSize', 'l');
  const lh = POS.buildReceiptHtml(rcpt, { header: 'Dorixona' }, '80mm');
  ok(lh.includes(`<div class="logo"><img src="${png}" alt="" style="width:85%"/></div>`) && lh.indexOf('class="logo"') < lh.indexOf('class="hname"'),
    'logo chek tepasida, sarlavhadan oldin, katta (85%)');
  DB.set('receiptLogo', 'javascript:alert(1)');
  ok(!/class="logo"/.test(POS.buildReceiptHtml(rcpt, {}, '80mm')), 'faqat rasm data URL qabul qilinadi');
  DB.remove('receiptLogo'); DB.remove('receiptLogoSize');

  console.log("24) Chegara: davlat belgilagan eng yuqori narxdan qimmat qator belgilanadi");
  await reset(PH, [drug({ max_retail_price: 800 }), bread()]);
  await scan('4780000000099');   // 1 quti = 30 dona, chegara 24 000 < 25 000
  let cartHtml = byId('cart-items').innerHTML;
  ok(/data-testid="over-max-price"/.test(cartHtml) && /24[\s ,.]?000/.test(cartHtml), 'quti 25 000 > 30 x 800: Chegara belgisi, chegara summasi bilan');
  await reset(PH, [drug({ max_retail_price: 900 })]);
  await scan('4780000000099');   // chegara 27 000 > 25 000
  ok(!/over-max-price/.test(byId('cart-items').innerHTML), "quti chegaradan arzon: belgi yo'q");
  await reset(PH, [drug({ max_retail_price: null }), bread()]);
  await scan('4780000000099');
  ok(!/over-max-price/.test(byId('cart-items').innerHTML), "chegara yo'q: belgi yo'q");

  console.log("25) Fiskal chek (Hippo Virtual kassa): tasnif o'ram kodlari tovar kartasidan");
  const uzSent = [];
  window.uzpos = {
    async ui(path) { return { ok: true, data: path.endsWith('version') ? { version: '1.0' } : { name: 'Dorixona', inn: '123456789' } }; },
    async call(method, body) { uzSent.push({ method, body }); return { ok: true, data: { error: false, message: { terminalId: 'T1', receiptSeq: '5', dateTime: '20261216120000', fiscalSign: 'FS1', qrCodeUrl: 'https://ofd.soliq.uz/check?t=T1&r=5&c=20261216120000&s=FS1' } } }; },
  };
  const fdrug = drug({ mxik_code: '03004028005001005', parent_code: null, unit_id: 23, package_code: null,
    fiscal_unit_code: 1791209, fiscal_packs: [{ code: 1791210, count: 10 }, { code: 1791212, count: 30 }] });
  await reset(PH, [fdrug]);
  Stub.store.hippo_enabled = true;
  const fline = { product_id: 1, name: 'Paracetamol 500', unit_price: 25000, quantity: 2, _ratio: 30, pack_unit_id: 12,
    spic: '03004028005001005', package_code: '23', labels: ['KM-A'] };
  const fr = await Fiscal.fiscalizeSale({ paid_cash: 50000, paid_card: 0, discount_amount: 0, debt_amount: 0 }, [fline]);
  const fit = (uzSent[0] && uzSent[0].body.params.items) || [];
  ok(fr.success && uzSent[0].method === 'fastSale', 'fastSale yuborildi, fiskal belgi olindi');
  ok(fit.length === 2 && fit[0].packageCode === '1791212' && fit[0].amount === 1000 && fit[0].label === 'KM-A',
    'markirovkali quti: 30 talik qadoq kodi, amount 1000, kod bilan');
  ok(fit[1] && fit[1].packageCode === '1791209' && fit[1].amount === 30000 && !fit[1].label,
    "kodsiz quti donada (30 000), asosiy o'ram kodi; unit_id (23) ishlatilmadi");
  uzSent.length = 0;
  await Fiscal.fiscalizeSale({ paid_cash: 8400, debt_amount: 0 }, [{ ...fline, quantity: 1, _ratio: 10, pack_unit_id: 11, unit_price: 8400, labels: [] }]);
  ok(uzSent[0].body.params.items.length === 1 && uzSent[0].body.params.items[0].amount === 10000
    && uzSent[0].body.params.items[0].packageCode === '1791209', 'blister: 10 dona, asosiy kod');
  Stub.store.hippo_enabled = false; delete window.uzpos;

  console.log(`\n${pass} ta o'tdi, ${fail} ta xato`);
  console.log(`__DONE__ ${pass} ${fail}`);
})().catch(e => { console.log('SINOV XATOSI: ' + (e && (e.stack || e.message) || e)); console.log('__DONE__ 0 1'); });
