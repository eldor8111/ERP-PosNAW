// Qisman qaytarilgan sotuv hisobotdan tushib qolmasin, summasi esa qaytarilgani ayirilgan holda olinsin (ikkala ilova).
// Ishga tushirish: node tests/reports_partial_refund.test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
for (const app of ['dokon', 'dorixona']) {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', app, 'src/renderer/js/reports.js'), 'utf8');
  const R = vm.runInNewContext(src + ';Reports', {});
  const out = R.countable([
    { id: 1, status: 'completed', total_amount: 100, paid_cash: 100 },
    { id: 2, status: 'partial_refund', total_amount: '224000', paid_amount: '224000', paid_cash: '224000', currency_code: 'UZS', currency_breakdown: { sold: { UZS: 212000 } } },
    { id: 3, status: 'partial_refund', total_amount: 50, paid_card: 50 },      // eski jurnal yozuvi: sof summa yo'q
    { id: 4, status: 'refunded', total_amount: 70 }, { id: 5, status: 'pending', total_amount: 80 },
  ]);
  assert.deepStrictEqual(Array.from(out, s => [s.id, s.total_amount]), [[1, 100], [2, 212000], [3, 50]]);
  assert.strictEqual(Math.round(out[1].paid_cash), 212000);
  console.log('OK', app);
}
