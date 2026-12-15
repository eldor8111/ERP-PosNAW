// node tests/uzpos_build.test.js — Hippo Universal Communicator so'rovi qo'llanmadagi qoidalarga mosmi
const assert = require('assert');
const B = require('../src/renderer/js/uzpos_build.js');

const company = { name: '"PRINT LINE" MCHJ', inn: '311900685', address: 'Samarqand sh.' };
const net = (items) => items.reduce((s, x) => s + x.price - x.discount - x.other, 0);
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok -', name); };

test("14 000 so'm tovar -> 1 400 000 tiyin, 12% QQS = 150 000", () => {
  const { body, errors } = B.buildSale({ company, cart: [{ name: 'Bliss', unit_price: 14000, quantity: 1, spic: '02202002005019024', package_code: '1747663', vat_percent: 12 }] });
  assert.deepStrictEqual(errors, []);
  const it = body.params.items[0];
  assert.strictEqual(it.price, 1400000);
  assert.strictEqual(it.amount, 1000);
  assert.strictEqual(it.vat, 150000);
  assert.strictEqual(it.barcode, '0');
  assert.strictEqual(body.params.receivedCash, 1400000);
  assert.strictEqual(body.params.receivedCard, 0);
  assert.deepStrictEqual(body.extraInfo, {});
});

test('2 dona -> amount 2000, price = narx x miqdor', () => {
  const { body } = B.buildSale({ company, cart: [{ name: 'X', unit_price: 15000, quantity: 2, spic: '1', package_code: '1' }] });
  assert.strictEqual(body.params.items[0].amount, 2000);
  assert.strictEqual(body.params.items[0].price, 3000000);
});

test('0.655 kg -> amount 655', () => {
  const { body } = B.buildSale({ company, cart: [{ name: 'Go\'sht', unit_price: 100000, quantity: 0.655, spic: '1', package_code: '1' }] });
  assert.strictEqual(body.params.items[0].amount, 655);
  assert.strictEqual(body.params.items[0].price, 6550000);
});

test("qaytim: 14 000 ga 20 000 naqd -> receivedCash 1 400 000 (qaytimsiz)", () => {
  const { body } = B.buildSale({ company, cardPaid: 0, cart: [{ name: 'X', unit_price: 14000, quantity: 1, spic: '1', package_code: '1' }] });
  assert.strictEqual(body.params.receivedCash, 1400000);
});

test('aralash to\'lov: karta + naqd, cardType 2, tenglik tiyinigacha', () => {
  const { body } = B.buildSale({ company, cardPaid: 9000, cart: [{ name: 'X', unit_price: 14000, quantity: 1, spic: '1', package_code: '1' }] });
  assert.strictEqual(body.params.receivedCard, 900000);
  assert.strictEqual(body.params.receivedCash, 500000);
  assert.deepStrictEqual(body.extraInfo, { cardType: 2 });
  assert.strictEqual(body.params.receivedCash + body.params.receivedCard, net(body.params.items));
});

test('markirovka: 3 dona, 2 ta kod -> 2 ta alohida 1000 + 1 ta qoldiq qator, summa jamiga teng', () => {
  const { body } = B.buildSale({ company, cart: [{ name: 'Coca-Cola', unit_price: 9999.99, quantity: 3, spic: '1', package_code: '1',
    labels: ['01047800301120532170DjVxPIDkN55', '01047800301120532170DjVxPIDkN56'] }] });
  const items = body.params.items;
  assert.strictEqual(items.length, 3);
  assert.deepStrictEqual(items.map((x) => x.amount), [1000, 1000, 1000]);
  assert.strictEqual(items[0].label, '01047800301120532170DjVxPIDkN55');
  assert.strictEqual(items[2].label, undefined);
  assert.strictEqual(items.reduce((s, x) => s + x.price, 0), B.tiyin(9999.99 * 3));
});

test('umumiy chegirma qatorlarga taqsimlanadi va tenglik saqlanadi', () => {
  const { body } = B.buildSale({ company, discount: 1000, cardPaid: 3000, cart: [
    { name: 'A', unit_price: 3333, quantity: 1, spic: '1', package_code: '1' },
    { name: 'B', unit_price: 6667, quantity: 1, spic: '1', package_code: '1' },
  ] });
  const items = body.params.items;
  assert.strictEqual(items.reduce((s, x) => s + x.discount, 0), 100000);
  assert.strictEqual(body.params.receivedCash + body.params.receivedCard, net(items));
  assert.strictEqual(net(items), 900000);
  items.forEach((x) => assert.strictEqual(x.vat, B.vatOf(x.price, x.discount, 12)));
});

test("qadoq (quti x 12): amount asosiy birlikda", () => {
  const { body } = B.buildSale({ company, cart: [{ name: 'Suv', unit_price: 60000, quantity: 2, _ratio: 12, spic: '1', package_code: '1' }] });
  assert.strictEqual(body.params.items[0].amount, 24000);
  assert.strictEqual(body.params.items[0].price, 12000000);
});

test("MXIK yo'q tovar xato ro'yxatida", () => {
  const { errors, body } = B.buildSale({ company, cart: [{ name: 'Nomalum', unit_price: 1000, quantity: 1 }] });
  assert.deepStrictEqual(errors, ['Nomalum']);
  assert.strictEqual(body.params.items.length, 0);
});

test("packageCode: 796 yoki bo'sh bo'lsa server kodi, chakana o'ram tanlanadi", () => {
  assert.ok(B.needsPackageLookup('796') && B.needsPackageLookup('') && !B.needsPackageLookup('1747663'));
  assert.strictEqual(B.pickRetailPackage([{ code: 1, nameLat: 'blok=10 dona' }, { code: 1747663, nameLat: 'dona' }]), '1747663');
  const { body } = B.buildSale({ company, packageFor: () => '1747663', cart: [{ name: 'X', unit_price: 1, quantity: 1, spic: '1', package_code: '796' }] });
  assert.strictEqual(body.params.items[0].packageCode, '1747663');
});

test('javob va QR dan qaytarish ma\'lumoti', () => {
  const r = B.parseResult({ error: false, message: { terminalId: 'YZ231006037826', receiptSeq: '16057', dateTime: '20261201195500', fiscalSign: '334999532402', qrCodeUrl: 'https://ofd.soliq.uz/check?t=YZ231006037826&r=16057&c=20261201195500&s=334999532402' } });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.date_time, '2026-12-01 19:55:00');
  assert.deepStrictEqual(B.refundInfoFromQr(r.qr_code_url), { terminalId: 'YZ231006037826', receiptSeq: '16057', dateTime: '20261201195500', fiscalSign: '334999532402' });
  assert.strictEqual(B.parseResult({ error: true, message: 'ERROR_ZREPORT_IS_NOT_OPEN' }).ok, false);
  assert.ok(B.isZNotOpen('ERROR_ZREPORT_IS_NOT_OPEN') && B.isZNotOpen('Z отчет не открыт'));
});

test("dorixona: 2 quti (30 dona) 2 ta kod bilan -> har quti alohida qator, qadoq kodi, amount 1000", () => {
  const { body } = B.buildSale({ company, cart: [{ name: 'Xolenzim', unit_price: 25000, quantity: 3, _ratio: 30, spic: '03004028005001005',
    package_code: '1791209', pack_code: '1791211', labels: ['KM1', 'KM2'] }] });
  const it = body.params.items;
  assert.strictEqual(it.length, 3);
  assert.deepStrictEqual(it.slice(0, 2).map(x => [x.amount, x.price, x.packageCode, x.label]),
    [[1000, 2500000, '1791211', 'KM1'], [1000, 2500000, '1791211', 'KM2']]);
  assert.deepStrictEqual([it[2].amount, it[2].price, it[2].packageCode, it[2].label], [30000, 2500000, '1791209', undefined]);
  assert.strictEqual(body.params.receivedCash, 7500000);
});

test("dorixona: qadoq kodi bo'lmasa quti qatori donada (90 dona), kod yo'q qatorlar o'zgarmaydi", () => {
  const { body } = B.buildSale({ company, cart: [{ name: 'X', unit_price: 25000, quantity: 3, _ratio: 30, spic: '1', package_code: '1791209' }] });
  assert.deepStrictEqual(body.params.items.map(x => [x.amount, x.price, x.packageCode]), [[90000, 7500000, '1791209']]);
});

test("getICPCPackage: asosiy birlik (isUnitPackage=1) olinadi, '10 dona' qadoq emas", () => {
  assert.strictEqual(B.pickRetailPackage([
    { code: 1791210, name: '10 дона (таблетка)', isUnitPackage: '0' },
    { code: 1791209, name: 'дона (таблетка)', isUnitPackage: '1' },
  ]), '1791209');
});

console.log(`\n${n} ta test o'tdi`);
